using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Appointments.Services;
using ClinicEz.Clinic.Application.Features.Settings.Services;
using ClinicEz.Clinic.Application.Features.Staff;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Messaging;

/// <summary>
/// Applies a patient-initiated cancellation (<c>patient.appointment.cancelled</c>) to the matching clinic appointment,
/// releases the slot, revokes communication eligibility, and pushes the authoritative status back to patient-api.
/// </summary>
public sealed class AppointmentCancelledHandler : IInteropHandler<AppointmentCancelledEvent>
{
    private readonly ApplicationDbContext _dbContext;
    private readonly ClinicRecipientResolver _recipient;
    private readonly IInteropPublisher _publisher;
    private readonly ILogger<AppointmentCancelledHandler> _logger;
    private readonly IAppointmentNotificationDispatcher? _dispatcher;

    public AppointmentCancelledHandler(
        ApplicationDbContext dbContext,
        ClinicRecipientResolver recipient,
        IInteropPublisher publisher,
        ILogger<AppointmentCancelledHandler> logger,
        IAppointmentNotificationDispatcher? dispatcher = null)
    {
        _dbContext = dbContext;
        _recipient = recipient;
        _publisher = publisher;
        _logger = logger;
        _dispatcher = dispatcher;
    }

    public async Task HandleAsync(AppointmentCancelledEvent message, InteropMessageContext context, CancellationToken ct)
    {
        var clinic = await _recipient.ResolveAsync(context, ct);
        if (clinic is null) return;

        if (message.ClinicId != clinic.ClinicId ||
            (!string.IsNullOrWhiteSpace(message.TenantId) &&
             !string.Equals(message.TenantId, clinic.TenantId, StringComparison.OrdinalIgnoreCase)))
        {
            _logger.LogWarning(
                "[AppointmentCancelledHandler] Ignoring cancellation for clinic {MessageClinicId}: does not match addressed clinic {ClinicId}.",
                message.ClinicId, clinic.ClinicId);
            return;
        }

        if (context.From.Kind != PartyKind.Patient ||
            !Guid.TryParse(context.From.PatientId, out var senderPatientId) ||
            senderPatientId != message.PatientId)
        {
            _logger.LogWarning(
                "[AppointmentCancelledHandler] Ignoring cancellation {MessageId}: sender {Sender} does not match patient {PatientId}.",
                context.MessageId, context.From.Address, message.PatientId);
            return;
        }

        var appointment = await _dbContext.Appointments
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(a =>
                !a.IsDeleted &&
                a.ClinicId == clinic.ClinicId &&
                ((message.AppointmentId != Guid.Empty && a.Id == message.AppointmentId) ||
                 (message.DraftId.HasValue && message.DraftId.Value != Guid.Empty && a.DraftId == message.DraftId.Value)),
                ct);

        if (appointment is null)
        {
            _logger.LogInformation(
                "[AppointmentCancelledHandler] No matching clinic appointment found for AppointmentId={AppointmentId}, DraftId={DraftId} at clinic {ClinicId}.",
                message.AppointmentId, message.DraftId, clinic.ClinicId);
            return;
        }

        var ownsPatient = await _dbContext.Patients
            .IgnoreQueryFilters()
            .AsNoTracking()
            .AnyAsync(p =>
                !p.IsDeleted &&
                p.ClinicId == clinic.ClinicId &&
                p.Id == appointment.PatientId &&
                (p.Id == message.PatientId || p.CloudPatientId == message.PatientId),
                ct);

        if (!ownsPatient)
        {
            _logger.LogWarning(
                "[AppointmentCancelledHandler] Ownership mismatch: appointment {AppointmentId} does not belong to patient {PatientId}.",
                appointment.Id, message.PatientId);
            return;
        }

        var providerSnapshot = await ResolveProviderSnapshotAsync(clinic.ClinicId, appointment.DoctorId, appointment.DoctorName, ct);

        if (appointment.Status is AppointmentStatus.Completed or AppointmentStatus.InConsultation or AppointmentStatus.CheckedIn or AppointmentStatus.NoShow)
        {
            _logger.LogInformation(
                "[AppointmentCancelledHandler] Ignoring patient cancellation for appointment {AppointmentId} in status {Status}; pushing authoritative status back.",
                appointment.Id, appointment.Status);

            EnqueuePatientSync(clinic, message.PatientId, appointment, providerSnapshot);
            await _dbContext.SaveChangesAsync(ct);
            return;
        }

        if (appointment.Status == AppointmentStatus.Cancelled)
        {
            return;
        }

        var cancelNote = !string.IsNullOrWhiteSpace(message.Reason)
            ? $"Cancelled by patient: {message.Reason.Trim()}"
            : "Cancelled by patient";
        appointment.Status = AppointmentStatus.Cancelled;
        appointment.Notes = string.IsNullOrWhiteSpace(appointment.Notes)
            ? cancelNote
            : $"{appointment.Notes} | {cancelNote}";
        appointment.UpdatedAt = DateTime.UtcNow;
        appointment.UpdatedBy = "Patient";

        _dbContext.Appointments.Update(appointment);

        EnqueuePatientSync(clinic, message.PatientId, appointment, providerSnapshot);

        var revokeNow = DateTime.UtcNow;
        CommsEligibilityOutboxHelper.EnqueueRevoke(
            _publisher,
            clinic.TenantId,
            clinic.ClinicId,
            message.PatientId,
            "Appointment",
            appointment.Id.ToString(),
            !string.IsNullOrWhiteSpace(message.Reason) ? message.Reason.Trim() : "Cancelled by patient",
            revokeNow,
            CommsEligibilityVersions.ForRevoke(revokeNow));

        _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
            tenantId: clinic.TenantId,
            clinicId: clinic.ClinicId,
            category: ClinicAuditCategories.Appointments,
            severity: ClinicAuditSeverities.Urgent,
            action: "appointments.interop.cancelled",
            targetEntityType: "Appointment",
            targetEntityId: appointment.Id.ToString("D"),
            outcome: ClinicAuditOutcomes.Success,
            description: $"Patient cancelled appointment {appointment.Id} via portal.",
            sourceService: "patient",
            messageId: context.MessageId,
            correlationId: context.CorrelationId,
            patientId: appointment.PatientId,
            patientName: appointment.PatientName,
            metadata: new
            {
                AppointmentId = appointment.Id,
                DraftId = appointment.DraftId,
                Reason = message.Reason
            }));

        await _dbContext.SaveChangesAsync(ct);

        if (_dispatcher != null)
        {
            await _dispatcher.DispatchStaffNotificationAsync(appointment, "cancelled", ct);
            await _dispatcher.DispatchAlertAsync(appointment, AppointmentAlertKinds.Cancelled, ct);
            _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
            tenantId: clinic.TenantId,
            clinicId: clinic.ClinicId,
            category: ClinicAuditCategories.Appointments,
            severity: ClinicAuditSeverities.Urgent,
            action: "appointments.interop.cancelled",
            targetEntityType: "Appointment",
            targetEntityId: appointment.Id.ToString("D"),
            outcome: ClinicAuditOutcomes.Success,
            description: $"Patient cancelled appointment {appointment.Id} via portal.",
            sourceService: "patient",
            messageId: context.MessageId,
            correlationId: context.CorrelationId,
            patientId: appointment.PatientId,
            patientName: appointment.PatientName,
            metadata: new
            {
                AppointmentId = appointment.Id,
                DraftId = appointment.DraftId,
                Reason = message.Reason
            }));

        await _dbContext.SaveChangesAsync(ct);
        }

        _logger.LogInformation(
            "[AppointmentCancelledHandler] Cancelled clinic appointment {AppointmentId} per patient {PatientId} request.",
            appointment.Id, message.PatientId);
    }

    private void EnqueuePatientSync(
        Domain.Entities.FacilitySettings clinic,
        Guid cloudPatientId,
        Domain.Entities.Appointment appointment,
        ClinicAppointmentProviderDto provider)
    {
        var scheduledUtc = appointment.ScheduledAt.Kind switch
        {
            DateTimeKind.Utc => appointment.ScheduledAt,
            DateTimeKind.Local => appointment.ScheduledAt.ToUniversalTime(),
            _ => DateTime.SpecifyKind(appointment.ScheduledAt, DateTimeKind.Utc)
        };

        _publisher.Enqueue(
            InteropTypes.ClinicAppointmentUpdated,
            ClinicParties.Clinic(clinic.TenantId, clinic.ClinicId.ToString()),
            Party.ForPatient(cloudPatientId.ToString()),
            appointment.DraftId ?? appointment.Id,
            new ClinicAppointmentUpdatedEvent
            {
                ClinicId = clinic.ClinicId,
                TenantId = clinic.TenantId,
                PatientId = cloudPatientId,
                Appointments =
                {
                    new ClinicAppointmentSnapshotDto
                    {
                        Id = appointment.Id.ToString(),
                        ClinicId = clinic.ClinicId.ToString(),
                        ClinicName = clinic.ClinicName,
                        Provider = provider,
                        ServiceType = !string.IsNullOrWhiteSpace(appointment.ServiceType)
                            ? appointment.ServiceType
                            : (appointment.IsTeleconsult ? "Teleconsult" : "Consultation"),
                        ScheduledAt = scheduledUtc.ToString("O"),
                        DurationMinutes = appointment.DurationMinutes > 0 ? appointment.DurationMinutes : 30,
                        Status = appointment.Status.ToString(),
                        Notes = appointment.Notes,
                        Subject = appointment.Reason,
                        ChiefComplaint = !string.IsNullOrWhiteSpace(appointment.ChiefComplaint)
                            ? appointment.ChiefComplaint
                            : appointment.Reason,
                        DraftId = appointment.DraftId,
                        AppointmentType = appointment.AppointmentType.ToString(),
                        IsTeleconsult = appointment.IsTeleconsult,
                        CallId = appointment.CallId,
                        PaymentPolicy = appointment.PaymentPolicy.ToString(),
                        PaymentStatus = appointment.PaymentStatus.ToString()
                    }
                }
            });
    }

    private async Task<ClinicAppointmentProviderDto> ResolveProviderSnapshotAsync(
        Guid clinicId,
        Guid? doctorId,
        string? doctorName,
        CancellationToken ct)
    {
        var staff = doctorId.HasValue && doctorId.Value != Guid.Empty
            ? await _dbContext.StaffMembers
                .IgnoreQueryFilters()
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.ClinicId == clinicId && !s.IsDeleted && s.Id == doctorId.Value, ct)
            : null;

        return new ClinicAppointmentProviderDto
        {
            Id = (doctorId ?? Guid.Empty).ToString(),
            Name = !string.IsNullOrWhiteSpace(doctorName)
                ? doctorName.Trim()
                : (staff is not null ? ClinicDirectorySnapshotBuilder.FormatProviderName(staff) : "Attending Physician"),
            Specialty = staff is not null ? ClinicDirectorySnapshotBuilder.ResolveSpecialty(staff) : null,
            AvatarUrl = StaffAvatarUrlResolver.ResolveForPublicDirectory(staff?.AvatarUrl)
        };
    }
}
