using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Application.Features.Queue.Services;

public sealed class QueueNotificationDispatcher : IQueueNotificationDispatcher
{
    private readonly IRepository<FacilitySettings> _settingsRepository;
    private readonly IRepository<QueueItem> _queueRepository;
    private readonly IRepository<Patient> _patientRepository;
    private readonly IInteropPublisher _publisher;
    private readonly ILogger<QueueNotificationDispatcher> _logger;

    public QueueNotificationDispatcher(
        IRepository<FacilitySettings> settingsRepository,
        IRepository<QueueItem> queueRepository,
        IRepository<Patient> patientRepository,
        IInteropPublisher publisher,
        ILogger<QueueNotificationDispatcher> logger)
    {
        _settingsRepository = settingsRepository;
        _queueRepository = queueRepository;
        _patientRepository = patientRepository;
        _publisher = publisher;
        _logger = logger;
    }

    public async Task DispatchTicketIssuedAlertAsync(QueueItem item, CancellationToken ct)
    {
        if (IsSilentDirectVisit(item))
        {
            return;
        }

        var aheadInLine = await CountAheadInLineAsync(item, ct);
        await DispatchTicketIssuedAlertAsync(item, aheadInLine, ct);
    }

    public async Task DispatchTicketIssuedAlertAsync(QueueItem item, int aheadInLine, CancellationToken ct)
    {
        if (IsSilentDirectVisit(item))
        {
            return;
        }

        var settings = await LoadSettingsAsync(item.ClinicId, ct);
        if (settings != null && !settings.EnableQueuePushNotifications)
        {
            _logger.LogInformation(
                "Queue push notifications disabled for clinic {ClinicId}. Suppressing {AlertKind} alert for ticket {QueueNumber}.",
                item.ClinicId, QueueAlertKinds.TicketIssued, item.QueueNumber);
            return;
        }

        var syncPatientId = await ResolveCloudPatientIdAsync(item, ct);
        if (!syncPatientId.HasValue)
        {
            _logger.LogInformation(
                "Ticket {QueueNumber} patient {PatientId} is not linked to mobile app account. Skipping push notification.",
                item.QueueNumber, item.PatientId);
            return;
        }

        int effectiveAhead = Math.Max(0, aheadInLine);
        int threshold = Math.Clamp(settings?.QueuePushNotificationThreshold ?? 2, 1, 5);

        string message;
        if (effectiveAhead == 0)
        {
            message = $"You are checked in with ticket {item.QueueNumber}. You are next in line! Please stay nearby.";
        }
        else if (effectiveAhead <= threshold)
        {
            message = $"You are checked in with ticket {item.QueueNumber}. You are {effectiveAhead} patient{(effectiveAhead == 1 ? "" : "s")} away in line. Please be ready.";
        }
        else
        {
            message = $"You are checked in with ticket {item.QueueNumber}. There {(effectiveAhead == 1 ? "is" : "are")} {effectiveAhead} patient{(effectiveAhead == 1 ? "" : "s")} ahead of you.";
        }

        EnqueueAlert(
            item,
            syncPatientId.Value,
            QueueAlertKinds.TicketIssued,
            message,
            item.DoctorName,
            item.RoomOrStation,
            effectiveAhead);

        if (effectiveAhead <= threshold)
        {
            item.ApproachingNotificationSent = true;
        }

        _logger.LogInformation(
            "Enqueued {AlertKind} push alert for ticket {QueueNumber} (ahead: {AheadInLine}) to patient {CloudPatientId}.",
            QueueAlertKinds.TicketIssued, item.QueueNumber, effectiveAhead, syncPatientId.Value);
    }

    public async Task DispatchCalledAlertAsync(QueueItem item, string? doctorName, string? roomOrStation, CancellationToken ct)
    {
        if (item.CalledNotificationSent)
        {
            _logger.LogDebug("Called alert already sent for ticket {QueueNumber}.", item.QueueNumber);
            return;
        }

        var effectiveRoom = !string.IsNullOrWhiteSpace(roomOrStation) ? roomOrStation.Trim() : item.RoomOrStation;
        var effectiveDoctor = !string.IsNullOrWhiteSpace(doctorName) ? doctorName.Trim() : item.DoctorName;

        var sent = await TryEnqueuePatientAlertAsync(
            item,
            alertKind: QueueAlertKinds.Called,
            message: $"Ticket {item.QueueNumber} has been called to {effectiveRoom ?? "the clinic"}.",
            doctorName: effectiveDoctor,
            roomOrStation: effectiveRoom,
            aheadInLine: 0,
            ct: ct);

        if (sent)
        {
            item.CalledNotificationSent = true;
        }
    }

    public Task DispatchCancelledAlertAsync(QueueItem item, string? reason, CancellationToken ct)
    {
        var sanitizedReason = QueueAppointmentSyncHelper.SanitizeReason(reason);
        var message = !string.IsNullOrWhiteSpace(sanitizedReason)
            ? $"Your visit for ticket {item.QueueNumber} has been cancelled ({sanitizedReason}). Please contact the front desk for assistance."
            : $"Your visit for ticket {item.QueueNumber} has been cancelled. Please check with the front desk for assistance.";

        return TryEnqueuePatientAlertAsync(
            item,
            alertKind: QueueAlertKinds.TicketCancelled,
            message: message,
            doctorName: item.DoctorName,
            roomOrStation: item.RoomOrStation,
            aheadInLine: null,
            ct: ct);
    }

    public Task DispatchNoShowAlertAsync(QueueItem item, CancellationToken ct)
    {
        var message = $"Ticket {item.QueueNumber} was marked as no-show. Please check with the front desk if you still need to be seen.";

        return TryEnqueuePatientAlertAsync(
            item,
            alertKind: QueueAlertKinds.TicketNoShow,
            message: message,
            doctorName: item.DoctorName,
            roomOrStation: item.RoomOrStation,
            aheadInLine: null,
            ct: ct);
    }

    public Task DispatchOnHoldAlertAsync(QueueItem item, CancellationToken ct)
    {
        var message = $"Your ticket {item.QueueNumber} has been placed on hold. Please check with the front desk when you are ready to proceed.";

        return TryEnqueuePatientAlertAsync(
            item,
            alertKind: QueueAlertKinds.TicketOnHold,
            message: message,
            doctorName: item.DoctorName,
            roomOrStation: item.RoomOrStation,
            aheadInLine: null,
            ct: ct);
    }

    public async Task EvaluateAndDispatchApproachingAlertsAsync(Guid clinicId, DateOnly queueDate, CancellationToken ct)
    {
        var settings = await LoadSettingsAsync(clinicId, ct);

        if (settings != null && !settings.EnableQueuePushNotifications)
        {
            return;
        }

        int threshold = settings?.QueuePushNotificationThreshold ?? 2;
        threshold = Math.Clamp(threshold, 1, 5);

        var waitingCandidates = await _queueRepository.Query(q =>
            !q.IsDeleted &&
            q.ClinicId == clinicId &&
            q.QueueDate == queueDate &&
            !q.IsDirectVisit &&
            (q.Status == QueueStatus.Waiting || q.Status == QueueStatus.Triaged),
            ignoreQueryFilters: true)
            .OrderByDescending(q => q.Priority)
            .ThenBy(q => q.SequenceNumber)
            .ToListAsync(ct);

        // Exclude any tracked items whose status was already transitioned in memory before SaveChangesAsync.
        var waitingLine = waitingCandidates
            .Where(q => q.Status == QueueStatus.Waiting || q.Status == QueueStatus.Triaged)
            .ToList();

        for (int i = 0; i < waitingLine.Count; i++)
        {
            var ticket = waitingLine[i];
            int aheadInLine = i;

            if (aheadInLine <= threshold && !ticket.ApproachingNotificationSent)
            {
                var syncPatientId = await ResolveCloudPatientIdAsync(ticket, ct);
                if (!syncPatientId.HasValue)
                {
                    continue;
                }

                string message = aheadInLine == 0
                    ? "You are next in line! Please proceed near the examination rooms."
                    : $"You are {aheadInLine} patient{(aheadInLine > 1 ? "s" : "")} away in line. Please be ready.";

                EnqueueAlert(ticket, syncPatientId.Value, QueueAlertKinds.ApproachingTurn, message, ticket.DoctorName, ticket.RoomOrStation, aheadInLine);
                ticket.ApproachingNotificationSent = true;
                _queueRepository.Update(ticket);
                _logger.LogInformation("Enqueued approaching turn alert for ticket {QueueNumber} (ahead: {AheadInLine}) to patient {CloudPatientId}.", ticket.QueueNumber, aheadInLine, syncPatientId.Value);
            }
        }
    }

    private async Task<bool> TryEnqueuePatientAlertAsync(
        QueueItem item,
        string alertKind,
        string message,
        string? doctorName,
        string? roomOrStation,
        int? aheadInLine,
        CancellationToken ct)
    {
        if (IsSilentDirectVisit(item))
        {
            return false;
        }

        var settings = await LoadSettingsAsync(item.ClinicId, ct);

        if (settings != null && !settings.EnableQueuePushNotifications)
        {
            _logger.LogInformation("Queue push notifications disabled for clinic {ClinicId}. Suppressing {AlertKind} alert for ticket {QueueNumber}.", item.ClinicId, alertKind, item.QueueNumber);
            return false;
        }

        var syncPatientId = await ResolveCloudPatientIdAsync(item, ct);
        if (!syncPatientId.HasValue)
        {
            _logger.LogInformation("Ticket {QueueNumber} patient {PatientId} is not linked to mobile app account. Skipping push notification.", item.QueueNumber, item.PatientId);
            return false;
        }

        EnqueueAlert(item, syncPatientId.Value, alertKind, message, doctorName, roomOrStation, aheadInLine);
        _logger.LogInformation("Enqueued {AlertKind} push alert for ticket {QueueNumber} to patient {CloudPatientId}.", alertKind, item.QueueNumber, syncPatientId.Value);
        return true;
    }

    private static bool IsSilentDirectVisit(QueueItem item) =>
        item.IsDirectVisit || item.QueueNumber.StartsWith("DV-", StringComparison.OrdinalIgnoreCase);

    private Task<FacilitySettings?> LoadSettingsAsync(Guid clinicId, CancellationToken ct) =>
        _settingsRepository.Query(s => !s.IsDeleted && s.ClinicId == clinicId, ignoreQueryFilters: true)
            .FirstOrDefaultAsync(ct);

    private async Task<Guid?> ResolveCloudPatientIdAsync(QueueItem item, CancellationToken ct)
    {
        var syncPatientId = item.CloudPatientId;
        if (!syncPatientId.HasValue || syncPatientId.Value == Guid.Empty)
        {
            syncPatientId = await _patientRepository.Query(
                    p => !p.IsDeleted && p.Id == item.PatientId && p.ClinicId == item.ClinicId,
                    ignoreQueryFilters: true)
                .Select(p => p.CloudPatientId)
                .FirstOrDefaultAsync(ct);

            if (syncPatientId.HasValue && syncPatientId.Value != Guid.Empty)
            {
                item.CloudPatientId = syncPatientId;
            }
        }

        return syncPatientId.HasValue && syncPatientId.Value != Guid.Empty ? syncPatientId : null;
    }

    private Task<int> CountAheadInLineAsync(QueueItem item, CancellationToken ct) =>
        _queueRepository.Query(q =>
                !q.IsDeleted &&
                q.ClinicId == item.ClinicId &&
                q.QueueDate == item.QueueDate &&
                !q.IsDirectVisit &&
                q.Id != item.Id &&
                (q.Status == QueueStatus.Waiting || q.Status == QueueStatus.Triaged) &&
                (q.Priority > item.Priority ||
                 (q.Priority == item.Priority &&
                  (q.SequenceNumber < item.SequenceNumber ||
                   (q.SequenceNumber == item.SequenceNumber && q.CheckInTime < item.CheckInTime)))),
                ignoreQueryFilters: true)
            .CountAsync(ct);

    private void EnqueueAlert(
        QueueItem item,
        Guid syncPatientId,
        string alertKind,
        string message,
        string? doctorName,
        string? roomOrStation,
        int? aheadInLine)
    {
        var payload = new PatientQueueAlertPayload(
            QueueTicketId: item.Id,
            TicketNumber: item.QueueNumber,
            AlertKind: alertKind,
            Message: message,
            DoctorName: doctorName,
            RoomOrStation: roomOrStation,
            AheadInLine: aheadInLine,
            TimestampUtc: DateTime.UtcNow);

        var from = Party.ForFacility(item.TenantId, item.ClinicId.ToString(), FacilityType.Clinic);
        var to = Party.ForPatient(syncPatientId.ToString());

        _publisher.Enqueue(InteropTypes.PatientQueueAlert, from, to, item.Id, payload);
    }
}
