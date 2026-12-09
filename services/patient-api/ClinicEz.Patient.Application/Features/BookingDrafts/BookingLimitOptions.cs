namespace ClinicEz.Patient.Application.Features.BookingDrafts;

public sealed class BookingLimitOptions
{
    public const string SectionName = "BookingLimits";

    /// <summary>Global maximum active upcoming appointments + submitted pending bookings allowed per patient.</summary>
    public int MaxActivePerPatient { get; set; } = 5;

    /// <summary>Fallback per-clinic active booking cap when the clinic has not overridden it.</summary>
    public int DefaultMaxActivePerClinic { get; set; } = 2;

    /// <summary>Seconds to wait for a clinic to reply to live capability/slot/validation RPCs before treating it as offline.</summary>
    public int ClinicLiveCheckTimeoutSeconds { get; set; } = 8;
}
