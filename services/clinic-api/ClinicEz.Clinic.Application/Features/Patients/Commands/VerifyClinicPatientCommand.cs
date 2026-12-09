using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.DTOs;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Patients.DTOs;
using ClinicEz.Clinic.Application.Features.Queue.Services;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Patients.Commands;

public sealed record VerifyClinicPatientCommand(
    Guid PatientId,
    bool Approve = true,
    string? RejectionReason = null,
    Guid? AttachToExistingPatientId = null,
    DuplicateActiveQueueHandling DuplicateQueueHandling = DuplicateActiveQueueHandling.Reject) : IRequest<ClinicPatientDto>;

public sealed class VerifyClinicPatientCommandHandler : IRequestHandler<VerifyClinicPatientCommand, ClinicPatientDto>
{
    private readonly IRepository<Patient> _patientRepo;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IRepository<PatientLinkRequest>? _linkRequestRepo;
    private readonly IPatientLinkResolutionPublisher? _linkResolutionPublisher;
    private readonly IPatientChartMergeService? _chartMergeService;
    private readonly IRepository<QueueItem>? _queueRepo;
    private readonly IQueueNotificationDispatcher? _notificationDispatcher;
    private readonly IPatientAppointmentPublisher? _appointmentPublisher;
    private readonly IClinicIdentityProvider? _clinicIdentity;
    private readonly ICommsEligibilityPublisher? _eligibilityPublisher;
    private readonly IRepository<Appointment>? _appointmentRepo;

    public VerifyClinicPatientCommandHandler(
        IRepository<Patient> patientRepo,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork,
        IRepository<PatientLinkRequest>? linkRequestRepo = null,
        IPatientLinkResolutionPublisher? linkResolutionPublisher = null,
        IPatientChartMergeService? chartMergeService = null,
        IRepository<QueueItem>? queueRepo = null,
        IQueueNotificationDispatcher? notificationDispatcher = null,
        IPatientAppointmentPublisher? appointmentPublisher = null,
        IClinicIdentityProvider? clinicIdentity = null,
        ICommsEligibilityPublisher? eligibilityPublisher = null,
        IRepository<Appointment>? appointmentRepo = null)
    {
        _patientRepo = patientRepo;
        _clinicContext = clinicContext;
        _unitOfWork = unitOfWork;
        _linkRequestRepo = linkRequestRepo;
        _linkResolutionPublisher = linkResolutionPublisher;
        _chartMergeService = chartMergeService;
        _queueRepo = queueRepo;
        _notificationDispatcher = notificationDispatcher;
        _appointmentPublisher = appointmentPublisher;
        _clinicIdentity = clinicIdentity;
        _eligibilityPublisher = eligibilityPublisher;
        _appointmentRepo = appointmentRepo;
    }

    public async Task<ClinicPatientDto> Handle(VerifyClinicPatientCommand request, CancellationToken ct)
    {
        if (!request.Approve && string.IsNullOrWhiteSpace(request.RejectionReason))
        {
            throw new BadRequestException("A reason is required when declining verification.");
        }

        var patient = await _patientRepo.Query()
            .Include(p => p.MedicalHistories)
            .Include(p => p.Alerts)
            .Include(p => p.Allergies)
            .Include(p => p.Addresses)
            .Include(p => p.Guardians)
            .Include(p => p.PhilHealthMembership)
            .FirstOrDefaultAsync(p => p.Id == request.PatientId && !p.IsDeleted, ct)
            ?? throw new NotFoundException($"Patient '{request.PatientId}' was not found.");

        if (_clinicContext.ClinicId != Guid.Empty && patient.ClinicId != _clinicContext.ClinicId)
        {
            throw new NotFoundException($"Patient '{request.PatientId}' was not found.");
        }

        var now = DateTime.UtcNow;
        var staffName = !string.IsNullOrWhiteSpace(_clinicContext.StaffName)
            ? _clinicContext.StaffName!.Trim()
            : _clinicContext.StaffId?.ToString() ?? "Clinic Staff";
        var reason = request.RejectionReason?.Trim();
        Patient resultingPatient = patient;

        var repoProvider = _unitOfWork as IRepositoryProvider;
        var queueRepo = _queueRepo ?? repoProvider?.GetRepository<QueueItem>();
        var appointmentRepo = _appointmentRepo ?? repoProvider?.GetRepository<Appointment>();

        var candidateQueueIds = new HashSet<Guid>();
        if (request.Approve && queueRepo != null)
        {
            var pendingTickets = await queueRepo.Query(ignoreQueryFilters: true)
                .Where(q => !q.IsDeleted &&
                            q.ClinicId == patient.ClinicId &&
                            q.PatientId == patient.Id &&
                            (q.Status == QueueStatus.Waiting || q.Status == QueueStatus.Triaged) &&
                            !q.IsDirectVisit)
                .Select(q => new { q.Id, q.QueueNumber })
                .ToListAsync(ct);

            foreach (var ticket in pendingTickets)
            {
                if (!ticket.QueueNumber.StartsWith("DV-", StringComparison.OrdinalIgnoreCase))
                {
                    candidateQueueIds.Add(ticket.Id);
                }
            }
        }

        var fallbackMerged = false;

        if (request.Approve && request.AttachToExistingPatientId.HasValue && request.AttachToExistingPatientId.Value != Guid.Empty)
        {
            var existingId = request.AttachToExistingPatientId.Value;
            if (existingId == patient.Id)
            {
                throw new BadRequestException("Cannot attach a pending chart to itself.");
            }

            var existingTarget = await _patientRepo.Query()
                .FirstOrDefaultAsync(p => p.Id == existingId && p.ClinicId == patient.ClinicId && !p.IsDeleted, ct)
                ?? throw new NotFoundException($"Target patient '{existingId}' was not found.");

            if (existingTarget.IsArchived)
            {
                throw new ConflictException($"Target patient chart '{existingTarget.PatientCode}' is archived and cannot receive this visit.");
            }

            if (existingTarget.CloudPatientId.HasValue &&
                patient.CloudPatientId.HasValue &&
                existingTarget.CloudPatientId.Value != patient.CloudPatientId.Value)
            {
                throw new ConflictException("The selected existing chart is already linked to a different ClinicEZ mobile account.");
            }

            // If the target chart was unlinked and receives a CloudPatientId from the pending stub,
            // also consider any existing unlinked waiting/triaged tickets on the target chart.
            if (queueRepo != null &&
                (!existingTarget.CloudPatientId.HasValue || existingTarget.CloudPatientId.Value == Guid.Empty) &&
                patient.CloudPatientId is { } stubCloud && stubCloud != Guid.Empty)
            {
                var existingUnlinkedTickets = await queueRepo.Query(ignoreQueryFilters: true)
                    .Where(q => !q.IsDeleted &&
                                q.ClinicId == existingTarget.ClinicId &&
                                q.PatientId == existingTarget.Id &&
                                (!q.CloudPatientId.HasValue || q.CloudPatientId == Guid.Empty) &&
                                (q.Status == QueueStatus.Waiting || q.Status == QueueStatus.Triaged) &&
                                !q.IsDirectVisit)
                    .Select(q => new { q.Id, q.QueueNumber })
                    .ToListAsync(ct);

                foreach (var ticket in existingUnlinkedTickets)
                {
                    if (!ticket.QueueNumber.StartsWith("DV-", StringComparison.OrdinalIgnoreCase))
                    {
                        candidateQueueIds.Add(ticket.Id);
                    }
                }
            }

            if (_chartMergeService != null)
            {
                await _chartMergeService.MergeAsync(
                    existingTarget.Id,
                    new[] { patient.Id },
                    "Attached pending reception join request onto existing active clinic chart.",
                    ct,
                    request.DuplicateQueueHandling);

                existingTarget = await _patientRepo.Query()
                    .Include(p => p.MedicalHistories)
                    .Include(p => p.Alerts)
                    .Include(p => p.Allergies)
                    .Include(p => p.Addresses)
                    .Include(p => p.Guardians)
                    .Include(p => p.PhilHealthMembership)
                    .FirstOrDefaultAsync(p => p.Id == existingId && !p.IsDeleted, ct)
                    ?? existingTarget;
            }
            else
            {
                var effectiveCloudId = (existingTarget.CloudPatientId is { } tc && tc != Guid.Empty)
                    ? tc
                    : patient.CloudPatientId;

                QueueMergeHelper.PreparedQueueMerge? preparedQueue = null;
                if (queueRepo != null)
                {
                    preparedQueue = await QueueMergeHelper.PrepareAsync(
                        queueRepo.Query(ignoreQueryFilters: true),
                        _patientRepo.Query(ignoreQueryFilters: true),
                        patient.ClinicId,
                        existingTarget.Id,
                        effectiveCloudId,
                        new[] { patient.Id },
                        request.DuplicateQueueHandling,
                        ct);
                }

                if (patient.CloudPatientId.HasValue && (!existingTarget.CloudPatientId.HasValue || existingTarget.CloudPatientId.Value == Guid.Empty))
                {
                    var cloudId = patient.CloudPatientId.Value;
                    var ezId = patient.ClinicEzId;
                    patient.CloudPatientId = null;
                    patient.ClinicEzId = null;
                    await _unitOfWork.SaveChangesAsync(ct);
                    existingTarget.LinkCloudAccount(cloudId, ezId);
                }

                if (queueRepo != null && preparedQueue != null)
                {
                    QueueMergeHelper.Apply(
                        preparedQueue,
                        existingTarget.Id,
                        effectiveCloudId,
                        request.DuplicateQueueHandling,
                        staffName,
                        _clinicContext.StaffId,
                        now,
                        q => queueRepo.Update(q));
                }

                var attachmentRepo = repoProvider?.GetRepository<RecordAttachment>();
                if (attachmentRepo != null)
                {
                    var atts = await attachmentRepo.Query()
                        .Where(a => !a.IsDeleted && a.ClinicId == patient.ClinicId && a.PatientId == patient.Id)
                        .ToListAsync(ct);
                    foreach (var a in atts)
                    {
                        a.PatientId = existingTarget.Id;
                        a.UpdatedAt = now;
                        a.UpdatedBy = staffName;
                    }
                }

                patient.IsArchived = true;
                patient.ArchivedAt = now;
                patient.ArchivedByStaffId = _clinicContext.StaffId;
                patient.ArchivedByStaffName = staffName;
                patient.ArchiveReason = "DuplicateMerged";
                patient.MergedIntoPatientId = existingTarget.Id;
                patient.UpdatedAt = now;
                patient.UpdatedBy = staffName;
                fallbackMerged = true;
            }

            existingTarget.VerificationStatus = PatientVerificationStatus.Verified;
            existingTarget.VerifiedAt = now;
            existingTarget.VerifiedByStaffId = _clinicContext.StaffId;
            existingTarget.VerifiedByStaffName = staffName;
            existingTarget.UpdatedAt = now;
            existingTarget.UpdatedBy = staffName;
            resultingPatient = existingTarget;
        }
        else
        {
            // Preserve patient.CreatedBy untouched as self-registration/origin audit trail; record verifier on dedicated columns.
            patient.VerificationStatus = request.Approve
                ? PatientVerificationStatus.Verified
                : PatientVerificationStatus.Rejected;
            patient.VerifiedAt = now;
            patient.VerifiedByStaffId = _clinicContext.StaffId;
            patient.VerifiedByStaffName = staffName;
            patient.UpdatedAt = now;
            patient.UpdatedBy = staffName;
        }

        if (request.Approve &&
            queueRepo != null &&
            candidateQueueIds.Count > 0 &&
            resultingPatient.CloudPatientId is { } linkedCloudId &&
            linkedCloudId != Guid.Empty)
        {
            await DispatchAttachedQueueNotificationsAsync(
                resultingPatient,
                linkedCloudId,
                candidateQueueIds,
                fallbackMerged,
                queueRepo,
                appointmentRepo,
                staffName,
                now,
                ct);
        }

        PatientLinkRequest? linkReq = null;
        var resolvedCloudId = resultingPatient.CloudPatientId ?? patient.CloudPatientId;
        if (_linkRequestRepo != null && resolvedCloudId.HasValue && resolvedCloudId.Value != Guid.Empty)
        {
            linkReq = await _linkRequestRepo.Query()
                .Where(r => !r.IsDeleted &&
                            r.ClinicId == resultingPatient.ClinicId &&
                            r.CloudPatientId == resolvedCloudId.Value &&
                            r.Status == PatientLinkRequestStatus.PendingReview)
                .OrderByDescending(r => r.RequestedAtUtc)
                .FirstOrDefaultAsync(ct);

            if (linkReq != null)
            {
                linkReq.Status = request.Approve ? PatientLinkRequestStatus.Approved : PatientLinkRequestStatus.Rejected;
                linkReq.MatchedPatientId = request.Approve ? resultingPatient.Id : null;
                linkReq.RejectionReason = request.Approve ? null : reason;
                linkReq.ReviewedByStaffId = _clinicContext.StaffId;
                linkReq.ReviewedByStaffName = staffName;
                linkReq.ReviewedAtUtc = now;
                linkReq.UpdatedAt = now;
                linkReq.UpdatedBy = staffName;
            }
        }

        if (_linkResolutionPublisher != null && resolvedCloudId.HasValue && resolvedCloudId.Value != Guid.Empty)
        {
            await _linkResolutionPublisher.PublishResolvedAsync(
                linkReq?.Id ?? resultingPatient.Id,
                resolvedCloudId.Value,
                linkReq?.ClinicEzId ?? resultingPatient.ClinicEzId ?? string.Empty,
                request.Approve ? resultingPatient.Id : null,
                request.Approve ? "Approved" : "Rejected",
                request.Approve ? null : reason,
                staffName,
                ct);
        }

        await _unitOfWork.SaveChangesAsync(ct);
        return RegisterClinicPatientCommandHandler.MapToDto(resultingPatient);
    }

    private async Task DispatchAttachedQueueNotificationsAsync(
        Patient resultingPatient,
        Guid linkedCloudId,
        HashSet<Guid> candidateQueueIds,
        bool flushPendingChangesFirst,
        IRepository<QueueItem> queueRepo,
        IRepository<Appointment>? appointmentRepo,
        string staffName,
        DateTime now,
        CancellationToken ct)
    {
        if (flushPendingChangesFirst)
        {
            // Persist fallback merge mutations (PatientId repointing & CloudPatientId transfer) so LINQ queries and AsNoTracking() resolvers see them.
            await _unitOfWork.SaveChangesAsync(ct);
        }

        var activeTickets = await queueRepo.Query(ignoreQueryFilters: true)
            .Where(q => !q.IsDeleted &&
                        q.ClinicId == resultingPatient.ClinicId &&
                        q.PatientId == resultingPatient.Id &&
                        candidateQueueIds.Contains(q.Id) &&
                        (q.Status == QueueStatus.Waiting || q.Status == QueueStatus.Triaged) &&
                        !q.IsDirectVisit)
            .ToListAsync(ct);

        var eligibleTickets = activeTickets
            .Where(q => !q.QueueNumber.StartsWith("DV-", StringComparison.OrdinalIgnoreCase))
            .ToList();

        if (eligibleTickets.Count == 0)
        {
            return;
        }

        var clinic = _clinicIdentity != null ? await _clinicIdentity.GetAsync(ct) : null;
        var grantTenantId = !string.IsNullOrWhiteSpace(clinic?.TenantId)
            ? clinic!.TenantId
            : (!string.IsNullOrWhiteSpace(resultingPatient.TenantId) ? resultingPatient.TenantId : _clinicContext.TenantId);

        foreach (var queueItem in eligibleTickets)
        {
            if (!queueItem.CloudPatientId.HasValue || queueItem.CloudPatientId.Value == Guid.Empty)
            {
                queueItem.CloudPatientId = linkedCloudId;
                queueItem.UpdatedAt = now;
                queueItem.UpdatedBy = staffName;
            }

            if (_notificationDispatcher != null)
            {
                await _notificationDispatcher.DispatchTicketIssuedAlertAsync(queueItem, ct);
            }

            queueRepo.Update(queueItem);

            if (_appointmentPublisher != null && clinic != null)
            {
                Appointment? appointment = null;
                if (queueItem.AppointmentId.HasValue && appointmentRepo != null)
                {
                    appointment = await appointmentRepo.Query(
                            a => !a.IsDeleted && a.Id == queueItem.AppointmentId.Value && a.ClinicId == resultingPatient.ClinicId,
                            ignoreQueryFilters: true)
                        .FirstOrDefaultAsync(ct);

                    if (appointment != null &&
                        appointment.Status != AppointmentStatus.CheckedIn &&
                        appointment.Status != AppointmentStatus.Completed)
                    {
                        appointment.Status = AppointmentStatus.CheckedIn;
                        appointment.UpdatedAt = now;
                        appointment.UpdatedBy = staffName;
                        appointmentRepo.Update(appointment);
                    }
                }

                var apptId = appointment?.Id ?? queueItem.Id;
                var scheduledAtUtc = appointment?.ScheduledAt ?? queueItem.CheckInTime;
                if (scheduledAtUtc.Kind != DateTimeKind.Utc)
                {
                    scheduledAtUtc = scheduledAtUtc.Kind == DateTimeKind.Local
                        ? scheduledAtUtc.ToUniversalTime()
                        : DateTime.SpecifyKind(scheduledAtUtc, DateTimeKind.Utc);
                }

                var pushPayload = new ClinicPushAppointmentsPayload(
                    resultingPatient.ClinicId,
                    resultingPatient.Id,
                    new List<ClinicAppointmentWebhookDto>
                    {
                        new(
                            apptId.ToString(),
                            resultingPatient.ClinicId.ToString(),
                            clinic.Name,
                            new ClinicProviderSnapshotDto(
                                (queueItem.DoctorId ?? Guid.Empty).ToString(),
                                !string.IsNullOrWhiteSpace(queueItem.DoctorName) ? queueItem.DoctorName.Trim() : "Attending Physician",
                                null,
                                null),
                            appointment?.ServiceType ?? "Consultation",
                            scheduledAtUtc.ToString("O"),
                            appointment?.DurationMinutes ?? 30,
                            AppointmentStatus.CheckedIn.ToString(),
                            $"Checked in at {queueItem.CheckInTime:HH:mm} (Queue {queueItem.QueueNumber})",
                            !string.IsNullOrWhiteSpace(queueItem.DoctorName) ? queueItem.DoctorName.Trim() : "Consultation",
                            queueItem.ChiefComplaint,
                            DraftId: appointment?.DraftId)
                    });

                await _appointmentPublisher.PublishAppointmentUpdatedAsync(pushPayload, ct);
            }

            if (_eligibilityPublisher != null && !string.IsNullOrWhiteSpace(grantTenantId))
            {
                await _eligibilityPublisher.EnqueueGrantAsync(
                    grantTenantId,
                    resultingPatient.ClinicId,
                    resultingPatient.Id,
                    "QueueVisit",
                    queueItem.Id.ToString(),
                    now,
                    now.AddDays(7),
                    CommsEligibilityVersions.Initial,
                    cloudPatientIdOverride: linkedCloudId,
                    ct: ct);
            }
        }
    }
}
