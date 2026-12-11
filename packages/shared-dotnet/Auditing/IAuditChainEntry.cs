using System;

namespace ClinicEz.Shared.Auditing;

/// <summary>
/// Minimal contract for immutable, hash-chained WORM audit entries across ClinicEZ services.
/// </summary>
public interface IAuditChainEntry
{
    Guid Id { get; }
    string TenantId { get; }
    Guid FacilityId { get; }
    DateTime Timestamp { get; }
    string Category { get; }
    string Severity { get; }
    string Action { get; }
    Guid? ActorId { get; }
    string ActorName { get; }
    string ActorRole { get; }
    string TargetEntityType { get; }
    string? TargetEntityId { get; }
    string Outcome { get; }
    string Description { get; }
    string MetadataJson { get; }
    long? SequenceNumber { get; }
    string? PreviousHash { get; }
    string? EntryHash { get; }
}
