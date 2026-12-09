using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.DTOs;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Appointments;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Queue.Services;

/// <summary>
/// Synchronizes linked appointments (and walk-in check-in placeholders) when a queue ticket reaches a terminal status.
/// </summary>
internal static class QueueAppointmentSyncHelper
{
    private const int MaxReasonLength = 200;

    /// <summary>
    /// Strips control characters, collapses consecutive whitespace, and truncates to <see cref="MaxReasonLength"/>.
    /// </summary>
    public static string? SanitizeReason(string? rawReason)
    {
        if (string.IsNullOrWhiteSpace(rawReason))
        {
            return null;
        }

        var sb = new StringBuilder(rawReason.Length);
        var lastWasSpace = true;

        foreach (var ch in rawReason)
        {
            if (char.IsControl(ch) || char.IsWhiteSpace(ch))
            {
                if (!lastWasSpace)
                {
                    sb.Append(' ');
                    lastWasSpace = true;
                }
                continue;
            }

            sb.Append(ch);
            lastWasSpace = false;
        }

        var cleaned = sb.ToString().Trim();
        if (string.IsNullOrEmpty(cleaned))
        {
            return null;
        }

        return cleaned.Length > MaxReasonLength ? cleaned[..MaxReasonLength].TrimEnd() : cleaned;
    }

    public static async Task SyncTerminalStatusAsync(
        QueueItem item,
        AppointmentStatus targetStatus,
        string? reason,
        string updatedBy,
        IRepository<Appointment>? appointmentRepository,
        IUnitOfWork unitOfWork,
        IPatientAppointmentPublisher? appointmentPublisher,
        CancellationToken ct)
    {
        var apptRepo = appointmentRepository ?? (unitOfWork as IRepositoryProvider)?.GetRepository<Appointment>();
        Appointment? appointment = null;

        if (item.AppointmentId.HasValue && apptRepo != null)
        {
            appointment = await apptRepo
                .Query(a => a.Id == item.AppointmentId.Value && a.ClinicId == item.ClinicId)
                .FirstOrDefaultAsync(ct);

            if (appointment != null)
            {
                appointment.Status = targetStatus;
                if (targetStatus == AppointmentStatus.Cancelled)
                {
                    var sanitizedReason = SanitizeReason(reason);
                    if (!string.IsNullOrWhiteSpace(sanitizedReason))
                    {
                        appointment.Notes = string.IsNullOrWhiteSpace(appointment.Notes)
                            ? $"Cancelled: {sanitizedReason}"
                            : $"{appointment.Notes} | Cancelled: {sanitizedReason}";
                    }
                }

                appointment.UpdatedAt = DateTime.UtcNow;
                appointment.UpdatedBy = updatedBy;
                apptRepo.Update(appointment);
            }
        }

        if (item.IsDirectVisit || appointmentPublisher == null)
        {
            return;
        }

        if (appointment != null)
        {
            await appointmentPublisher.PublishAppointmentUpdatedAsync(
                AppointmentSyncPayloadFactory.Create(appointment),
                ct);
            return;
        }

        // CheckInPatientCommand publishes a cached appointment entry keyed by queueItem.Id for walk-in tickets.
        // Publish the terminal status for that same id so the Patient App does not remain stuck on CheckedIn.
        if (!item.AppointmentId.HasValue)
        {
            var scheduledUtc = item.CheckInTime.Kind switch
            {
                DateTimeKind.Utc => item.CheckInTime,
                DateTimeKind.Local => item.CheckInTime.ToUniversalTime(),
                _ => DateTime.SpecifyKind(item.CheckInTime, DateTimeKind.Utc)
            };

            var note = targetStatus == AppointmentStatus.Cancelled
                ? $"Cancelled (Queue {item.QueueNumber})"
                : $"No-Show (Queue {item.QueueNumber})";

            var dto = new ClinicAppointmentWebhookDto(
                Id: item.Id.ToString(),
                ClinicId: item.ClinicId.ToString(),
                ClinicName: string.Empty,
                Provider: new ClinicProviderSnapshotDto(
                    Id: (item.DoctorId ?? Guid.Empty).ToString(),
                    Name: !string.IsNullOrWhiteSpace(item.DoctorName) ? item.DoctorName.Trim() : "Attending Physician",
                    Specialty: null,
                    AvatarUrl: null),
                ServiceType: "Consultation",
                ScheduledAt: scheduledUtc.ToString("O"),
                DurationMinutes: 30,
                Status: targetStatus.ToString(),
                Notes: note,
                Subject: !string.IsNullOrWhiteSpace(item.DoctorName) ? item.DoctorName.Trim() : "Consultation",
                ChiefComplaint: item.ChiefComplaint);

            await appointmentPublisher.PublishAppointmentUpdatedAsync(
                new ClinicPushAppointmentsPayload(
                    item.ClinicId,
                    item.PatientId,
                    new List<ClinicAppointmentWebhookDto> { dto }),
                ct);
        }
    }
}
