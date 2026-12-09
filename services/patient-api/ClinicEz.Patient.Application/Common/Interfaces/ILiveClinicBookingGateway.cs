using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop.Contracts;

namespace ClinicEz.Patient.Application.Common.Interfaces;

public sealed record LiveClinicCapabilitiesResult(
    bool IsOnline,
    bool ClinicFound,
    bool IsOnlineBookingEnabled,
    string? UnavailableReason,
    bool SupportsInPerson,
    bool SupportsTeleconsult,
    decimal? TeleconsultDefaultFee,
    string? TeleconsultPaymentPolicy,
    int DefaultSlotDurationMinutes,
    int MaxActiveBookingsPerPatient,
    string? TimeZoneId,
    bool DoctorFound,
    bool DoctorIsBookable,
    bool IsDoctorOnDuty,
    string? NonAvailabilityReason,
    IReadOnlyList<ClinicServiceDto> ActiveServices,
    IReadOnlyList<LiveClinicSlotDto> Slots,
    DateTime EvaluatedAtUtc,
    int MaxAdvanceBookingDays = 30);

public sealed record LiveClinicValidationResult(
    bool IsOnline,
    bool IsAllowed,
    string? ErrorCode,
    string? ErrorMessage,
    bool SupportsTeleconsult,
    bool IsOnlineBookingEnabled,
    int MaxActiveBookingsPerPatient,
    int SlotDurationMinutes,
    int MaxAdvanceBookingDays = 30);

/// <summary>
/// Queries the destination clinic service in real time via <c>interop-hub</c> for live booking
/// capabilities (online reachability, teleconsult support, active doctors/services, and open slots)
/// and validates booking requests prior to acceptance.
/// </summary>
public interface ILiveClinicBookingGateway
{
    Task<LiveClinicCapabilitiesResult> GetCapabilitiesAndSlotsAsync(
        Clinic clinic,
        Guid? providerId,
        DateOnly? date,
        Guid? forPatientId,
        CancellationToken ct = default);

    Task<LiveClinicValidationResult> ValidateBookingAsync(
        Clinic clinic,
        ClinicBookingValidationRequestedPayload request,
        CancellationToken ct = default);
}
