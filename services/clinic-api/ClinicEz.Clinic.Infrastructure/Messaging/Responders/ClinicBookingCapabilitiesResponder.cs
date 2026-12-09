using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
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
/// Answers live capability and doctor slot queries from <c>patient-api</c>
/// (<see cref="InteropTypes.ClinicBookingCapabilitiesRequested"/>).
/// Only succeeds when this clinic facility instance is online and reachable via the hub.
/// </summary>
public sealed class ClinicBookingCapabilitiesResponder :
    IInteropResponder<ClinicBookingCapabilitiesRequestedPayload, ClinicBookingCapabilitiesRespondedPayload>
{
    private readonly ApplicationDbContext _dbContext;
    private readonly IFacilityLicenseValidator? _licenseValidator;
    private readonly IWorkspaceProfileProvider? _workspaceProfiles;

    public ClinicBookingCapabilitiesResponder(
        ApplicationDbContext dbContext,
        IFacilityLicenseValidator? licenseValidator = null,
        IWorkspaceProfileProvider? workspaceProfiles = null)
    {
        _dbContext = dbContext;
        _licenseValidator = licenseValidator;
        _workspaceProfiles = workspaceProfiles;
    }

    public async Task<ClinicBookingCapabilitiesRespondedPayload> RespondAsync(
        ClinicBookingCapabilitiesRequestedPayload request,
        InteropMessageContext context,
        CancellationToken ct)
    {
        if (!ClinicLiveBookingEvaluator.IsAuthorizedPatientPlaneSender(context, request.ClinicId))
        {
            return new ClinicBookingCapabilitiesRespondedPayload
            {
                ClinicFound = false,
                IsOnlineBookingEnabled = false,
                BookingUnavailableReason = "Unauthorized sender.",
                EvaluatedAtUtc = DateTime.UtcNow
            };
        }

        var settings = await ClinicLiveBookingEvaluator.LoadClinicSettingsAsync(_dbContext, request.ClinicId, ct);
        if (settings is null)
        {
            return new ClinicBookingCapabilitiesRespondedPayload
            {
                ClinicFound = false,
                IsOnlineBookingEnabled = false,
                BookingUnavailableReason = "Clinic settings not found.",
                EvaluatedAtUtc = DateTime.UtcNow
            };
        }

        var (isOnlineBookingEnabled, unavailableReason) = ClinicLiveBookingEvaluator.EvaluateOnlineBookingStatus(settings);
        var supportsTeleconsult = ClinicLiveBookingEvaluator.IsTeleconsultEffective(settings, _licenseValidator);
        var maxAdvanceBookingDays = ClinicLiveBookingEvaluator.ClampMaxAdvanceBookingDays(settings.MaxAdvanceBookingDays);
        var timeZoneId = await ClinicLiveBookingEvaluator.ResolveClinicTimeZoneIdAsync(settings, _workspaceProfiles, ct);
        var services = await ClinicLiveBookingEvaluator.LoadActiveServicesAsync(_dbContext, settings.ClinicId, ct);

        var (clinician, doctorIsBookable) = await ClinicLiveBookingEvaluator.ResolveClinicianAsync(
            _dbContext,
            settings.ClinicId,
            request.ProviderId,
            ct);

        var isDoctorOnDuty = false;
        string? nonAvailabilityReason = null;
        IReadOnlyList<LiveClinicSlotDto> slots = [];

        if (request.ProviderId.HasValue && request.ProviderId.Value != Guid.Empty)
        {
            if (clinician is null || !doctorIsBookable)
            {
                nonAvailabilityReason = "The selected healthcare provider is no longer available for online booking.";
            }
            else if (request.Date.HasValue)
            {
                if (!ClinicLiveBookingEvaluator.IsWithinAdvanceBookingWindow(request.Date.Value, timeZoneId, maxAdvanceBookingDays))
                {
                    nonAvailabilityReason = ClinicLiveBookingEvaluator.FormatAdvanceBookingLimitMessage(maxAdvanceBookingDays);
                }
                else
                {
                    var availability = await ClinicLiveBookingEvaluator.EvaluateDoctorSlotsAsync(
                        _dbContext,
                        settings.ClinicId,
                        clinician,
                        request.Date.Value,
                        settings.DefaultSlotDurationMinutes,
                        timeZoneId,
                        ct: ct);

                    isDoctorOnDuty = availability.IsOnDuty;
                    nonAvailabilityReason = availability.NonAvailabilityReason;
                    slots = ClinicLiveBookingEvaluator.MapLiveSlots(availability.Slots);
                }
            }
        }

        return new ClinicBookingCapabilitiesRespondedPayload
        {
            ClinicFound = true,
            IsOnlineBookingEnabled = isOnlineBookingEnabled,
            BookingUnavailableReason = unavailableReason,
            SupportsInPerson = true,
            SupportsTeleconsult = supportsTeleconsult,
            TeleconsultDefaultFee = supportsTeleconsult ? settings.TeleconsultDefaultFee : null,
            TeleconsultPaymentPolicy = supportsTeleconsult
                ? (string.Equals(settings.TeleconsultPaymentPolicy, "Exempt", StringComparison.OrdinalIgnoreCase)
                    ? "Postpaid"
                    : settings.TeleconsultPaymentPolicy)
                : null,
            DefaultSlotDurationMinutes = settings.DefaultSlotDurationMinutes > 0 ? settings.DefaultSlotDurationMinutes : 30,
            MaxActiveBookingsPerPatient = settings.MaxActiveBookingsPerPatient is >= 1 and <= 20
                ? settings.MaxActiveBookingsPerPatient
                : 2,
            MaxAdvanceBookingDays = maxAdvanceBookingDays,
            TimeZoneId = timeZoneId,
            DoctorFound = clinician is not null,
            DoctorIsBookable = doctorIsBookable,
            IsDoctorOnDuty = isDoctorOnDuty,
            NonAvailabilityReason = nonAvailabilityReason,
            ActiveServices = services,
            Slots = slots,
            EvaluatedAtUtc = DateTime.UtcNow
        };
    }
}
