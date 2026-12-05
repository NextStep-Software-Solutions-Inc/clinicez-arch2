using ClinicEz.Shared.Common;

namespace ClinicEz.Shared.Interop.Contracts;

public sealed record LiveClinicSlotDto(
    string Time,
    string EndTime,
    string DisplayTime,
    string Period,
    bool Available,
    string Status,
    int DurationMinutes);

/// <summary>
/// Patient-api -&gt; clinic request (<see cref="InteropTypes.ClinicBookingCapabilitiesRequested"/>)
/// to check real-time clinic online status, teleconsultation support, active services, and live doctor slots.
/// </summary>
public sealed record ClinicBookingCapabilitiesRequestedPayload(
    Guid ClinicId,
    Guid? ProviderId,
    DateOnly? Date,
    DateTime RequestedAtUtc);

/// <summary>
/// Clinic -&gt; patient-api reply (<see cref="InteropTypes.ClinicBookingCapabilitiesResponded"/>)
/// carrying real-time clinic capabilities, doctor duty status, active services, and available time slots.
/// </summary>
public sealed record ClinicBookingCapabilitiesRespondedPayload
{
    public bool ClinicFound { get; init; }
    public bool IsOnlineBookingEnabled { get; init; }
    public string? BookingUnavailableReason { get; init; }
    public bool SupportsInPerson { get; init; } = true;
    public bool SupportsTeleconsult { get; init; }
    public decimal? TeleconsultDefaultFee { get; init; }
    public string? TeleconsultPaymentPolicy { get; init; }
    public int DefaultSlotDurationMinutes { get; init; } = 30;
    public int MaxActiveBookingsPerPatient { get; init; } = 2;
    public int MaxAdvanceBookingDays { get; init; } = 30;
    public string? TimeZoneId { get; init; }
    public bool DoctorFound { get; init; }
    public bool DoctorIsBookable { get; init; }
    public bool IsDoctorOnDuty { get; init; }
    public string? NonAvailabilityReason { get; init; }
    public IReadOnlyList<ClinicServiceDto> ActiveServices { get; init; } = [];
    public IReadOnlyList<LiveClinicSlotDto> Slots { get; init; } = [];
    public DateTime EvaluatedAtUtc { get; init; } = DateTime.UtcNow;
}

/// <summary>
/// Patient-api -&gt; clinic request (<see cref="InteropTypes.ClinicBookingValidationRequested"/>)
/// verifying live booking eligibility before accepting a booking draft or submission.
/// </summary>
public sealed record ClinicBookingValidationRequestedPayload(
    Guid ClinicId,
    Guid? ProviderId,
    DateOnly? PreferredDate,
    string? PreferredTime,
    string AppointmentType,
    Guid PatientId,
    Guid? RescheduledAppointmentId = null);

/// <summary>
/// Clinic -&gt; patient-api reply (<see cref="InteropTypes.ClinicBookingValidationResponded"/>).
/// </summary>
public sealed record ClinicBookingValidationRespondedPayload(
    bool IsAllowed,
    string? ErrorCode,
    string? ErrorMessage,
    bool SupportsTeleconsult,
    bool IsOnlineBookingEnabled,
    int MaxActiveBookingsPerPatient,
    int SlotDurationMinutes,
    int MaxAdvanceBookingDays = 30);
