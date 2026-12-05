using System;

namespace ClinicEz.Shared.Common;

/// <summary>
/// Interop event published when a patient cancels a previously submitted booking or scheduled appointment.
/// </summary>
public sealed record AppointmentCancelledEvent
{
    public Guid AppointmentId { get; init; }
    public Guid? DraftId { get; init; }
    public Guid PatientId { get; init; }
    public Guid ClinicId { get; init; }
    public string? TenantId { get; init; }
    public string? Reason { get; init; }
    public DateTime CancelledAtUtc { get; init; } = DateTime.UtcNow;
}
