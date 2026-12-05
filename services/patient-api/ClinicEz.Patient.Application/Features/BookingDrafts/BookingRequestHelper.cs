using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop.Contracts;

namespace ClinicEz.Patient.Application.Features.BookingDrafts;

/// <summary>
/// Shared normalization, live clinic capability/online validation, and quota enforcement helper
/// used by both <c>CreateBookingDraftCommandHandler</c> and <c>SubmitBookingDraftCommandHandler</c>.
/// </summary>
internal static class BookingRequestHelper
{
    public static string NormalizeAppointmentType(string? appointmentType, string? notes = null, string? reason = null)
    {
        if (!string.IsNullOrWhiteSpace(appointmentType) &&
            appointmentType.Contains("tele", StringComparison.OrdinalIgnoreCase))
        {
            return "Teleconsult";
        }

        if (!string.IsNullOrWhiteSpace(notes) &&
            (notes.Contains("Mode: Telehealth", StringComparison.OrdinalIgnoreCase) ||
             notes.Contains("Telehealth Video", StringComparison.OrdinalIgnoreCase)))
        {
            return "Teleconsult";
        }

        if (string.Equals(reason, "Teleconsult", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(reason, "Teleconsultation", StringComparison.OrdinalIgnoreCase))
        {
            return "Teleconsult";
        }

        return "InPerson";
    }

    public static string ResolveConsultationModeDisplay(string? appointmentType, string? notes = null, string? reason = null) =>
        NormalizeAppointmentType(appointmentType, notes, reason) == "Teleconsult"
            ? "Telehealth Video"
            : "In-Person Visit";

    public static async Task<LiveClinicValidationResult?> ValidateLiveAndQuotaAsync(
        ILiveClinicBookingGateway? liveGateway,
        IPatientBookingQuotaService? quotaService,
        Clinic clinic,
        Guid patientId,
        Guid? providerId,
        DateOnly? preferredDate,
        string? preferredTime,
        string normalizedAppointmentType,
        Guid? excludeDraftId,
        CancellationToken cancellationToken,
        Guid? rescheduledAppointmentId = null)
    {
        LiveClinicValidationResult? live = null;
        if (liveGateway is not null)
        {
            live = await liveGateway.ValidateBookingAsync(
                clinic,
                new ClinicBookingValidationRequestedPayload(
                    ClinicId: clinic.Id,
                    ProviderId: providerId,
                    PreferredDate: preferredDate,
                    PreferredTime: preferredTime,
                    AppointmentType: normalizedAppointmentType,
                    PatientId: patientId,
                    RescheduledAppointmentId: rescheduledAppointmentId),
                cancellationToken);

            if (!live.IsOnline)
            {
                throw new ServiceUnavailableException(
                    live.ErrorMessage ?? "This clinic is currently offline and cannot accept online bookings right now.");
            }

            if (!live.IsOnlineBookingEnabled)
            {
                throw new ConflictException(
                    live.ErrorMessage ?? "Online booking is currently paused for this clinic.");
            }

            if (!live.IsAllowed)
            {
                throw new ConflictException(
                    live.ErrorMessage ?? "This booking request cannot be completed at this clinic.");
            }
        }
        else if (string.Equals(normalizedAppointmentType, "Teleconsult", StringComparison.OrdinalIgnoreCase) &&
                 !clinic.SupportsTeleconsult)
        {
            throw new ConflictException("Teleconsultation is not enabled for this clinic.");
        }

        if (quotaService is not null)
        {
            await quotaService.ValidateBookingLimitsAsync(
                patientId,
                clinic,
                preferredDate,
                preferredTime,
                slotDurationMinutes: live?.SlotDurationMinutes ?? 30,
                liveMaxClinicBookings: live?.MaxActiveBookingsPerPatient,
                excludeDraftId: excludeDraftId,
                ct: cancellationToken,
                excludeAppointmentId: rescheduledAppointmentId);
        }

        return live;
    }
}
