using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.BookingDrafts;
using ClinicEz.Patient.Application.Features.Clinics;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Requests;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace ClinicEz.Patient.Infrastructure.Interop;

public sealed class LiveClinicBookingGateway : ILiveClinicBookingGateway
{
    private readonly IInteropRequestClient? _requestClient;
    private readonly ApplicationDbContext _dbContext;
    private readonly InteropOptions _interopOptions;
    private readonly BookingLimitOptions _limitOptions;
    private readonly TimeProvider _timeProvider;
    private readonly ILogger<LiveClinicBookingGateway> _logger;

    public LiveClinicBookingGateway(
        ApplicationDbContext dbContext,
        IOptions<InteropOptions> interopOptions,
        IOptions<BookingLimitOptions> limitOptions,
        TimeProvider timeProvider,
        ILogger<LiveClinicBookingGateway> logger,
        IInteropRequestClient? requestClient = null)
    {
        _dbContext = dbContext;
        _interopOptions = interopOptions.Value;
        _limitOptions = limitOptions.Value;
        _timeProvider = timeProvider;
        _logger = logger;
        _requestClient = requestClient;
    }

    public async Task<LiveClinicCapabilitiesResult> GetCapabilitiesAndSlotsAsync(
        Clinic clinic,
        Guid? providerId,
        DateOnly? date,
        Guid? forPatientId,
        CancellationToken ct = default)
    {
        var utcNow = _timeProvider.GetUtcNow().UtcDateTime;

        if (string.IsNullOrWhiteSpace(clinic.TenantId))
        {
            return new LiveClinicCapabilitiesResult(
                IsOnline: false,
                ClinicFound: false,
                IsOnlineBookingEnabled: false,
                UnavailableReason: $"Online booking at {clinic.Name} is currently unavailable. Please check back later or contact the clinic directly.",
                SupportsInPerson: true,
                SupportsTeleconsult: false,
                TeleconsultDefaultFee: null,
                TeleconsultPaymentPolicy: null,
                DefaultSlotDurationMinutes: 30,
                MaxActiveBookingsPerPatient: ResolveFallbackMaxBookings(clinic),
                TimeZoneId: "Asia/Manila",
                DoctorFound: false,
                DoctorIsBookable: false,
                IsDoctorOnDuty: false,
                NonAvailabilityReason: null,
                ActiveServices: [],
                Slots: [],
                EvaluatedAtUtc: utcNow,
                MaxAdvanceBookingDays: ResolveFallbackMaxAdvanceDays(clinic));
        }

        // In isolated test harnesses where the background relay/poller is disabled, evaluate from synced directory state.
        if (_requestClient is null || !_interopOptions.Enabled)
        {
            var directoryOnline = IsDirectoryOnline(clinic, utcNow);
            return new LiveClinicCapabilitiesResult(
                IsOnline: directoryOnline,
                ClinicFound: true,
                IsOnlineBookingEnabled: directoryOnline && clinic.SupportsAppointments,
                UnavailableReason: !directoryOnline
                    ? "This clinic is currently offline and cannot accept online bookings right now."
                    : !clinic.SupportsAppointments
                        ? "Online booking is currently paused for this clinic."
                        : null,
                SupportsInPerson: true,
                SupportsTeleconsult: clinic.SupportsTeleconsult,
                TeleconsultDefaultFee: null,
                TeleconsultPaymentPolicy: null,
                DefaultSlotDurationMinutes: 30,
                MaxActiveBookingsPerPatient: ResolveFallbackMaxBookings(clinic),
                TimeZoneId: "Asia/Manila",
                DoctorFound: providerId.HasValue,
                DoctorIsBookable: providerId.HasValue && clinic.SupportsAppointments && directoryOnline,
                IsDoctorOnDuty: directoryOnline && clinic.SupportsAppointments,
                NonAvailabilityReason: null,
                ActiveServices: [],
                Slots: [],
                EvaluatedAtUtc: utcNow,
                MaxAdvanceBookingDays: ResolveFallbackMaxAdvanceDays(clinic));
        }

        var timeout = TimeSpan.FromSeconds(Math.Clamp(_limitOptions.ClinicLiveCheckTimeoutSeconds, 2, 15));
        var from = forPatientId.HasValue && forPatientId.Value != Guid.Empty
            ? Party.ForPatient(forPatientId.Value.ToString())
            : Party.PatientPlane;
        var to = Party.ForFacility(clinic.TenantId, clinic.Id.ToString(), FacilityType.Clinic);

        try
        {
            var reply = await _requestClient.RequestAsync<ClinicBookingCapabilitiesRequestedPayload, ClinicBookingCapabilitiesRespondedPayload>(
                requestType: InteropTypes.ClinicBookingCapabilitiesRequested,
                replyType: InteropTypes.ClinicBookingCapabilitiesResponded,
                from: from,
                to: to,
                payload: new ClinicBookingCapabilitiesRequestedPayload(clinic.Id, providerId, date, utcNow),
                timeout: timeout,
                ct: ct);

            var resolvedAdvanceDays = reply.MaxAdvanceBookingDays is >= 1 and <= 365
                ? reply.MaxAdvanceBookingDays
                : ResolveFallbackMaxAdvanceDays(clinic);

            await TrySyncClinicStateAsync(
                clinic.Id,
                supportsTeleconsult: reply.SupportsTeleconsult,
                supportsAppointments: reply.IsOnlineBookingEnabled,
                maxActiveBookings: reply.MaxActiveBookingsPerPatient,
                maxAdvanceBookingDays: resolvedAdvanceDays,
                isOnline: true,
                utcNow: utcNow);

            return new LiveClinicCapabilitiesResult(
                IsOnline: true,
                ClinicFound: reply.ClinicFound,
                IsOnlineBookingEnabled: reply.IsOnlineBookingEnabled,
                UnavailableReason: reply.BookingUnavailableReason,
                SupportsInPerson: reply.SupportsInPerson,
                SupportsTeleconsult: reply.SupportsTeleconsult,
                TeleconsultDefaultFee: reply.TeleconsultDefaultFee,
                TeleconsultPaymentPolicy: reply.TeleconsultPaymentPolicy,
                DefaultSlotDurationMinutes: reply.DefaultSlotDurationMinutes > 0 ? reply.DefaultSlotDurationMinutes : 30,
                MaxActiveBookingsPerPatient: reply.MaxActiveBookingsPerPatient is >= 1 and <= 20
                    ? reply.MaxActiveBookingsPerPatient
                    : ResolveFallbackMaxBookings(clinic),
                TimeZoneId: reply.TimeZoneId ?? "Asia/Manila",
                DoctorFound: reply.DoctorFound,
                DoctorIsBookable: reply.DoctorIsBookable,
                IsDoctorOnDuty: reply.IsDoctorOnDuty,
                NonAvailabilityReason: reply.NonAvailabilityReason,
                ActiveServices: reply.ActiveServices,
                Slots: reply.Slots,
                EvaluatedAtUtc: reply.EvaluatedAtUtc,
                MaxAdvanceBookingDays: resolvedAdvanceDays);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(
                ex,
                "[LiveClinicBookingGateway] Clinic {ClinicId} (Tenant: {TenantId}) did not reply to capabilities check within {Timeout}s; treating clinic as offline.",
                clinic.Id, clinic.TenantId, timeout.TotalSeconds);

            await TryMarkClinicOfflineAsync(clinic.Id, utcNow);

            return new LiveClinicCapabilitiesResult(
                IsOnline: false,
                ClinicFound: true,
                IsOnlineBookingEnabled: false,
                UnavailableReason: "This clinic is currently offline and cannot accept online bookings right now.",
                SupportsInPerson: true,
                SupportsTeleconsult: clinic.SupportsTeleconsult,
                TeleconsultDefaultFee: null,
                TeleconsultPaymentPolicy: null,
                DefaultSlotDurationMinutes: 30,
                MaxActiveBookingsPerPatient: ResolveFallbackMaxBookings(clinic),
                TimeZoneId: "Asia/Manila",
                DoctorFound: false,
                DoctorIsBookable: false,
                IsDoctorOnDuty: false,
                NonAvailabilityReason: "Clinic is currently offline.",
                ActiveServices: [],
                Slots: [],
                EvaluatedAtUtc: utcNow,
                MaxAdvanceBookingDays: ResolveFallbackMaxAdvanceDays(clinic));
        }
    }

    public async Task<LiveClinicValidationResult> ValidateBookingAsync(
        Clinic clinic,
        ClinicBookingValidationRequestedPayload request,
        CancellationToken ct = default)
    {
        var utcNow = _timeProvider.GetUtcNow().UtcDateTime;

        if (string.IsNullOrWhiteSpace(clinic.TenantId))
        {
            return new LiveClinicValidationResult(
                IsOnline: false,
                IsAllowed: false,
                ErrorCode: "CLINIC_NOT_REGISTERED",
                ErrorMessage: $"Online booking at {clinic.Name} is currently unavailable. Please check back later or contact the clinic directly.",
                SupportsTeleconsult: false,
                IsOnlineBookingEnabled: false,
                MaxActiveBookingsPerPatient: ResolveFallbackMaxBookings(clinic),
                SlotDurationMinutes: 30,
                MaxAdvanceBookingDays: ResolveFallbackMaxAdvanceDays(clinic));
        }

        if (_requestClient is null || !_interopOptions.Enabled)
        {
            var directoryOnline = IsDirectoryOnline(clinic, utcNow);
            if (!directoryOnline)
            {
                return new LiveClinicValidationResult(
                    IsOnline: false,
                    IsAllowed: false,
                    ErrorCode: "CLINIC_OFFLINE",
                    ErrorMessage: "This clinic is currently offline and cannot accept online bookings right now.",
                    SupportsTeleconsult: clinic.SupportsTeleconsult,
                    IsOnlineBookingEnabled: false,
                    MaxActiveBookingsPerPatient: ResolveFallbackMaxBookings(clinic),
                    SlotDurationMinutes: 30,
                    MaxAdvanceBookingDays: ResolveFallbackMaxAdvanceDays(clinic));
            }

            if (!clinic.SupportsAppointments)
            {
                return new LiveClinicValidationResult(
                    IsOnline: true,
                    IsAllowed: false,
                    ErrorCode: "BOOKING_PAUSED",
                    ErrorMessage: "Online booking is currently paused for this clinic.",
                    SupportsTeleconsult: clinic.SupportsTeleconsult,
                    IsOnlineBookingEnabled: false,
                    MaxActiveBookingsPerPatient: ResolveFallbackMaxBookings(clinic),
                    SlotDurationMinutes: 30,
                    MaxAdvanceBookingDays: ResolveFallbackMaxAdvanceDays(clinic));
            }

            var wantsTeleconsult = string.Equals(request.AppointmentType, "Teleconsult", StringComparison.OrdinalIgnoreCase);
            if (wantsTeleconsult && !clinic.SupportsTeleconsult)
            {
                return new LiveClinicValidationResult(
                    IsOnline: true,
                    IsAllowed: false,
                    ErrorCode: "TELECONSULT_DISABLED",
                    ErrorMessage: "Teleconsultation is not enabled for this clinic.",
                    SupportsTeleconsult: false,
                    IsOnlineBookingEnabled: true,
                    MaxActiveBookingsPerPatient: ResolveFallbackMaxBookings(clinic),
                    SlotDurationMinutes: 30,
                    MaxAdvanceBookingDays: ResolveFallbackMaxAdvanceDays(clinic));
            }

            return new LiveClinicValidationResult(
                IsOnline: true,
                IsAllowed: true,
                ErrorCode: null,
                ErrorMessage: null,
                SupportsTeleconsult: clinic.SupportsTeleconsult,
                IsOnlineBookingEnabled: true,
                MaxActiveBookingsPerPatient: ResolveFallbackMaxBookings(clinic),
                SlotDurationMinutes: 30,
                MaxAdvanceBookingDays: ResolveFallbackMaxAdvanceDays(clinic));
        }

        var timeout = TimeSpan.FromSeconds(Math.Clamp(_limitOptions.ClinicLiveCheckTimeoutSeconds, 2, 15));
        var from = request.PatientId != Guid.Empty
            ? Party.ForPatient(request.PatientId.ToString())
            : Party.PatientPlane;
        var to = Party.ForFacility(clinic.TenantId, clinic.Id.ToString(), FacilityType.Clinic);

        try
        {
            var reply = await _requestClient.RequestAsync<ClinicBookingValidationRequestedPayload, ClinicBookingValidationRespondedPayload>(
                requestType: InteropTypes.ClinicBookingValidationRequested,
                replyType: InteropTypes.ClinicBookingValidationResponded,
                from: from,
                to: to,
                payload: request,
                timeout: timeout,
                ct: ct);

            var resolvedAdvanceDays = reply.MaxAdvanceBookingDays is >= 1 and <= 365
                ? reply.MaxAdvanceBookingDays
                : ResolveFallbackMaxAdvanceDays(clinic);

            await TrySyncClinicStateAsync(
                clinic.Id,
                supportsTeleconsult: reply.SupportsTeleconsult,
                supportsAppointments: reply.IsOnlineBookingEnabled,
                maxActiveBookings: reply.MaxActiveBookingsPerPatient,
                maxAdvanceBookingDays: resolvedAdvanceDays,
                isOnline: true,
                utcNow: utcNow);

            return new LiveClinicValidationResult(
                IsOnline: true,
                IsAllowed: reply.IsAllowed,
                ErrorCode: reply.ErrorCode,
                ErrorMessage: reply.ErrorMessage,
                SupportsTeleconsult: reply.SupportsTeleconsult,
                IsOnlineBookingEnabled: reply.IsOnlineBookingEnabled,
                MaxActiveBookingsPerPatient: reply.MaxActiveBookingsPerPatient is >= 1 and <= 20
                    ? reply.MaxActiveBookingsPerPatient
                    : ResolveFallbackMaxBookings(clinic),
                SlotDurationMinutes: reply.SlotDurationMinutes > 0 ? reply.SlotDurationMinutes : 30,
                MaxAdvanceBookingDays: resolvedAdvanceDays);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(
                ex,
                "[LiveClinicBookingGateway] Clinic {ClinicId} (Tenant: {TenantId}) did not reply to booking validation within {Timeout}s; blocking booking because clinic is offline.",
                clinic.Id, clinic.TenantId, timeout.TotalSeconds);

            await TryMarkClinicOfflineAsync(clinic.Id, utcNow);

            return new LiveClinicValidationResult(
                IsOnline: false,
                IsAllowed: false,
                ErrorCode: "CLINIC_OFFLINE",
                ErrorMessage: "This clinic is currently offline and cannot accept online bookings right now.",
                SupportsTeleconsult: clinic.SupportsTeleconsult,
                IsOnlineBookingEnabled: false,
                MaxActiveBookingsPerPatient: ResolveFallbackMaxBookings(clinic),
                SlotDurationMinutes: 30,
                MaxAdvanceBookingDays: ResolveFallbackMaxAdvanceDays(clinic));
        }
    }

    private int ResolveFallbackMaxBookings(Clinic clinic)
    {
        if (clinic.MaxActiveBookingsPerPatient is >= 1 and <= 20)
        {
            return clinic.MaxActiveBookingsPerPatient;
        }

        return _limitOptions.DefaultMaxActivePerClinic > 0 ? _limitOptions.DefaultMaxActivePerClinic : 2;
    }

    private static int ResolveFallbackMaxAdvanceDays(Clinic clinic) =>
        clinic.MaxAdvanceBookingDays is >= 1 and <= 365 ? clinic.MaxAdvanceBookingDays : 30;

    private static bool IsDirectoryOnline(Clinic clinic, DateTime utcNow) =>
        ClinicAccessHelper.IsClinicEffectivelyOnline(clinic, utcNow);

    private async Task TrySyncClinicStateAsync(
        Guid clinicId,
        bool supportsTeleconsult,
        bool supportsAppointments,
        int maxActiveBookings,
        int maxAdvanceBookingDays,
        bool isOnline,
        DateTime utcNow)
    {
        if (!_dbContext.Database.IsRelational())
        {
            return;
        }

        try
        {
            var clampedMax = maxActiveBookings is >= 1 and <= 20 ? maxActiveBookings : 2;
            var clampedAdvanceDays = maxAdvanceBookingDays is >= 1 and <= 365 ? maxAdvanceBookingDays : 30;
            await _dbContext.Clinics
                .Where(c => c.Id == clinicId)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(c => c.SupportsTeleconsult, supportsTeleconsult)
                    .SetProperty(c => c.SupportsAppointments, supportsAppointments)
                    .SetProperty(c => c.MaxActiveBookingsPerPatient, clampedMax)
                    .SetProperty(c => c.MaxAdvanceBookingDays, clampedAdvanceDays)
                    .SetProperty(c => c.IsClinicOnline, isOnline)
                    .SetProperty(c => c.LastHeartbeatAtUtc, utcNow)
                    .SetProperty(c => c.UpdatedAt, utcNow),
                    CancellationToken.None);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Best-effort live clinic state sync skipped for clinic {ClinicId}.", clinicId);
        }
    }

    private async Task TryMarkClinicOfflineAsync(Guid clinicId, DateTime utcNow)
    {
        if (!_dbContext.Database.IsRelational())
        {
            return;
        }

        try
        {
            await _dbContext.Clinics
                .Where(c => c.Id == clinicId)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(c => c.IsClinicOnline, false)
                    .SetProperty(c => c.UpdatedAt, utcNow),
                    CancellationToken.None);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Best-effort offline marker update skipped for clinic {ClinicId}.", clinicId);
        }
    }
}
