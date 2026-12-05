using System;
using System.Collections.Generic;
using ClinicEz.Clinic.Application.Common.DTOs;
using ClinicEz.Clinic.Domain.Entities;

namespace ClinicEz.Clinic.Application.Features.Appointments;

internal static class AppointmentSyncPayloadFactory
{
    public static ClinicPushAppointmentsPayload Create(Appointment appointment, string? clinicName = null)
    {
        var scheduledUtc = appointment.ScheduledAt.Kind switch
        {
            DateTimeKind.Utc => appointment.ScheduledAt,
            DateTimeKind.Local => appointment.ScheduledAt.ToUniversalTime(),
            _ => DateTime.SpecifyKind(appointment.ScheduledAt, DateTimeKind.Utc)
        };

        var dto = new ClinicAppointmentWebhookDto(
            Id: appointment.Id.ToString(),
            ClinicId: appointment.ClinicId.ToString(),
            ClinicName: !string.IsNullOrWhiteSpace(clinicName) ? clinicName.Trim() : string.Empty,
            Provider: new ClinicProviderSnapshotDto(
                Id: (appointment.DoctorId ?? Guid.Empty).ToString(),
                Name: !string.IsNullOrWhiteSpace(appointment.DoctorName)
                    ? appointment.DoctorName.Trim()
                    : (appointment.Status == Domain.Enums.AppointmentStatus.Pending ? "To be assigned" : "Attending Physician"),
                Specialty: null,
                AvatarUrl: null),
            ServiceType: !string.IsNullOrWhiteSpace(appointment.ServiceType)
                ? appointment.ServiceType.Trim()
                : (appointment.IsTeleconsult ? "Teleconsult" : "Consultation"),
            ScheduledAt: scheduledUtc.ToString("O"),
            DurationMinutes: appointment.DurationMinutes > 0 ? appointment.DurationMinutes : 30,
            Status: appointment.Status.ToString(),
            Notes: appointment.Notes,
            Subject: appointment.Reason,
            ChiefComplaint: !string.IsNullOrWhiteSpace(appointment.ChiefComplaint)
                ? appointment.ChiefComplaint
                : appointment.Reason,
            DraftId: appointment.DraftId,
            AppointmentType: appointment.AppointmentType.ToString(),
            IsTeleconsult: appointment.IsTeleconsult,
            CallId: appointment.CallId,
            PaymentPolicy: appointment.PaymentPolicy.ToString(),
            PaymentStatus: appointment.PaymentStatus.ToString(),
            IsTimeSlotUnassigned: appointment.IsTimeSlotUnassigned);

        return new ClinicPushAppointmentsPayload(
            appointment.ClinicId,
            appointment.PatientId,
            new List<ClinicAppointmentWebhookDto> { dto });
    }
}
