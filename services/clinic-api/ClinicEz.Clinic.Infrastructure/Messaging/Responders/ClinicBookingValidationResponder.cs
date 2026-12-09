using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interop.Requests;
using ClinicEz.Shared.Licensing;
using ClinicEz.Shared.Workspace;

namespace ClinicEz.Clinic.Infrastructure.Messaging.Responders;

/// <summary>
/// Validates a patient appointment draft, submission, or reschedule against live clinic rules,
/// teleconsultation entitlement/toggle, active doctor status, and real-time slot availability.
/// </summary>
public sealed class ClinicBookingValidationResponder :
    IInteropResponder<ClinicBookingValidationRequestedPayload, ClinicBookingValidationRespondedPayload>
{
    private readonly ApplicationDbContext _dbContext;
    private readonly IFacilityLicenseValidator? _licenseValidator;
    private readonly IWorkspaceProfileProvider? _workspaceProfiles;

    public ClinicBookingValidationResponder(
        ApplicationDbContext dbContext,
        IFacilityLicenseValidator? licenseValidator = null,
        IWorkspaceProfileProvider? workspaceProfiles = null)
    {
        _dbContext = dbContext;
        _licenseValidator = licenseValidator;
        _workspaceProfiles = workspaceProfiles;
    }

    public async Task<ClinicBookingValidationRespondedPayload> RespondAsync(
        ClinicBookingValidationRequestedPayload request,
        InteropMessageContext context,
        CancellationToken ct)
    {
        if (!ClinicLiveBookingEvaluator.IsAuthorizedPatientPlaneSender(context, request.ClinicId))
        {
            return new ClinicBookingValidationRespondedPayload(
                IsAllowed: false,
                ErrorCode: "UNAUTHORIZED",
                ErrorMessage: "Unauthorized sender.",
                SupportsTeleconsult: false,
                IsOnlineBookingEnabled: false,
                MaxActiveBookingsPerPatient: 2,
                SlotDurationMinutes: 30);
        }

        var settings = await ClinicLiveBookingEvaluator.LoadClinicSettingsAsync(_dbContext, request.ClinicId, ct);
        if (settings is null)
        {
            return new ClinicBookingValidationRespondedPayload(
                IsAllowed: false,
                ErrorCode: "CLINIC_NOT_FOUND",
                ErrorMessage: "Clinic was not found.",
                SupportsTeleconsult: false,
                IsOnlineBookingEnabled: false,
                MaxActiveBookingsPerPatient: 2,
                SlotDurationMinutes: 30);
        }

        var (isOnlineBookingEnabled, unavailableReason) = ClinicLiveBookingEvaluator.EvaluateOnlineBookingStatus(settings);
        var supportsTeleconsult = ClinicLiveBookingEvaluator.IsTeleconsultEffective(settings, _licenseValidator);
        var maxPerPatient = settings.MaxActiveBookingsPerPatient is >= 1 and <= 20 ? settings.MaxActiveBookingsPerPatient : 2;
        var defaultDuration = settings.DefaultSlotDurationMinutes > 0 ? settings.DefaultSlotDurationMinutes : 30;
        var maxAdvanceBookingDays = ClinicLiveBookingEvaluator.ClampMaxAdvanceBookingDays(settings.MaxAdvanceBookingDays);

        ClinicBookingValidationRespondedPayload Reject(string code, string message, int slotDuration = 0) =>
            new(
                IsAllowed: false,
                ErrorCode: code,
                ErrorMessage: message,
                SupportsTeleconsult: supportsTeleconsult,
                IsOnlineBookingEnabled: isOnlineBookingEnabled,
                MaxActiveBookingsPerPatient: maxPerPatient,
                SlotDurationMinutes: slotDuration > 0 ? slotDuration : defaultDuration,
                MaxAdvanceBookingDays: maxAdvanceBookingDays);

        if (!isOnlineBookingEnabled)
        {
            return Reject("BOOKING_PAUSED", unavailableReason ?? "Online booking is currently paused for this clinic.");
        }

        var wantsTeleconsult =
            string.Equals(request.AppointmentType, "Teleconsult", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(request.AppointmentType, "Teleconsultation", StringComparison.OrdinalIgnoreCase);

        if (wantsTeleconsult && !supportsTeleconsult)
        {
            return Reject("TELECONSULT_DISABLED", "Teleconsultation is not enabled for this clinic.");
        }

        var timeZoneId = await ClinicLiveBookingEvaluator.ResolveClinicTimeZoneIdAsync(settings, _workspaceProfiles, ct);
        if (request.PreferredDate.HasValue &&
            !ClinicLiveBookingEvaluator.IsWithinAdvanceBookingWindow(request.PreferredDate.Value, timeZoneId, maxAdvanceBookingDays))
        {
            return Reject("ADVANCE_BOOKING_LIMIT", ClinicLiveBookingEvaluator.FormatAdvanceBookingLimitMessage(maxAdvanceBookingDays));
        }

        var resolvedDuration = defaultDuration;

        if (request.ProviderId.HasValue && request.ProviderId.Value != Guid.Empty)
        {
            var (clinician, doctorIsBookable) = await ClinicLiveBookingEvaluator.ResolveClinicianAsync(
                _dbContext,
                settings.ClinicId,
                request.ProviderId,
                ct);

            if (clinician is null || !doctorIsBookable)
            {
                return Reject("DOCTOR_UNAVAILABLE", "The selected healthcare provider is no longer available for online booking.");
            }

            if (request.PreferredDate.HasValue && !string.IsNullOrWhiteSpace(request.PreferredTime))
            {
                if (!ClinicTimeZoneResolver.TryParseClinicWallClockTime(request.PreferredTime, out var requestedTime))
                {
                    return Reject("INVALID_TIME", "Preferred appointment time format is invalid.");
                }

                var availability = await ClinicLiveBookingEvaluator.EvaluateDoctorSlotsAsync(
                    _dbContext,
                    settings.ClinicId,
                    clinician,
                    request.PreferredDate.Value,
                    defaultDuration,
                    timeZoneId,
                    ignoreAppointmentId: request.RescheduledAppointmentId,
                    ct: ct);

                if (!availability.IsOnDuty || availability.Slots.Count == 0)
                {
                    return Reject(
                        "SLOT_UNAVAILABLE",
                        !string.IsNullOrWhiteSpace(availability.NonAvailabilityReason)
                            ? availability.NonAvailabilityReason
                            : "The selected healthcare provider is not on duty on this date.");
                }

                var matchedSlot = availability.Slots.FirstOrDefault(s =>
                    s.StartTime == requestedTime ||
                    (s.StartTime <= requestedTime && requestedTime < s.EndTime));

                if (matchedSlot is null)
                {
                    return Reject(
                        "SLOT_UNAVAILABLE",
                        "The selected time is outside the healthcare provider's schedule. Please choose an available slot.");
                }

                var slotMinutes = Math.Max(1, (int)Math.Round((matchedSlot.SlotEndUtc - matchedSlot.SlotStartUtc).TotalMinutes));
                resolvedDuration = slotMinutes;

                if (!matchedSlot.IsAvailable)
                {
                    var slotError = matchedSlot.Status switch
                    {
                        "Booked" => "This time slot has just been booked. Please select another available time.",
                        "Break" => "This time slot falls during the healthcare provider's scheduled break.",
                        "OnLeave" => "The healthcare provider is on leave during this time.",
                        "Past" => "This time slot has already passed. Please select an upcoming time slot.",
                        _ => "This time slot is unavailable. Please select another time."
                    };
                    return Reject("SLOT_UNAVAILABLE", slotError, resolvedDuration);
                }
            }
        }

        return new ClinicBookingValidationRespondedPayload(
            IsAllowed: true,
            ErrorCode: null,
            ErrorMessage: null,
            SupportsTeleconsult: supportsTeleconsult,
            IsOnlineBookingEnabled: isOnlineBookingEnabled,
            MaxActiveBookingsPerPatient: maxPerPatient,
            SlotDurationMinutes: resolvedDuration,
            MaxAdvanceBookingDays: maxAdvanceBookingDays);
    }
}
