using System;

namespace ClinicEz.Clinic.Application.Common.Exceptions;

/// <summary>
/// Thrown when an optimistic concurrency check detects that a record was modified
/// by another user or session after the caller loaded it. Mapped to HTTP 409 Conflict.
/// </summary>
public sealed class ConcurrencyConflictException : Exception
{
    public const string ErrorCode = "CONCURRENCY_CONFLICT";

    public string EntityType { get; }
    public Guid EntityId { get; }
    public DateTime? CurrentUpdatedAt { get; }

    public ConcurrencyConflictException(
        string entityType,
        Guid entityId,
        DateTime? currentUpdatedAt,
        string? message = null)
        : base(message ?? "This record was updated by another user. Reload the latest version and try again.")
    {
        EntityType = entityType;
        EntityId = entityId;
        CurrentUpdatedAt = currentUpdatedAt;
    }
}

public sealed record ConcurrencyConflictData(
    string EntityType,
    Guid EntityId,
    DateTime? CurrentUpdatedAt);
