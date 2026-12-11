using System;

namespace ClinicEz.Shared.Auditing;

/// <summary>
/// Canonical column length constraints and safe truncation helpers for WORM audit tables.
/// </summary>
public static class AuditFieldLimits
{
    public const int TenantId = 100;
    public const int Category = 50;
    public const int Severity = 50;
    public const int Action = 100;
    public const int ActorName = 150;
    public const int ActorRole = 100;
    public const int ClientIpAddress = 50;
    public const int UserAgent = 500;
    public const int TargetEntityType = 100;
    public const int TargetEntityId = 100;
    public const int PatientNameMasked = 150;
    public const int PatientPinMasked = 50;
    public const int Outcome = 50;
    public const int Description = 1000;
    public const int CorrelationId = 100;
    public const int TraceId = 100;
    public const int Hash = 64;

    public static string? Truncate(string? value, int maxLength)
    {
        if (value == null) return null;
        if (maxLength <= 0) return string.Empty;
        if (value.Length <= maxLength) return value;
        if (maxLength <= 3) return value[..maxLength];
        return string.Concat(value.AsSpan(0, maxLength - 3), "...");
    }

    public static string TruncateRequired(string? value, int maxLength, string fallback)
    {
        var candidate = string.IsNullOrWhiteSpace(value) ? fallback : value;
        return Truncate(candidate, maxLength) ?? string.Empty;
    }
}
