using System;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace ClinicEz.Comms.Application.Common.Helpers;

/// <summary>
/// Canonical tenant + clinic (facility) isolated storage key builder and scope validator
/// for ClinicEZ messaging attachments and encrypted staging chunks.
/// Aligns with clinic-api's <c>tenants/{tenantId}/clinics/{clinicId}/...</c> partition hierarchy
/// and <c>.cez</c> encrypted blob extension.
/// </summary>
public static partial class CommsStoragePathHelper
{
    public const string EncryptedExtension = ".cez";
    public const string SealedChunkSuffix = ".part.cez";

    /// <summary>
    /// Validates and normalizes a tenant or clinic/facility identifier for use as a single storage path segment.
    /// Rejects blank identifiers and traversal markers rather than collapsing to a shared fallback segment.
    /// </summary>
    public static string SanitizePathSegment(string input, string paramName = "segment")
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(input, paramName);

        var trimmed = input.Trim();
        if (trimmed.Contains("..", StringComparison.Ordinal) ||
            trimmed.Contains('/') ||
            trimmed.Contains('\\') ||
            trimmed.Contains('\0'))
        {
            throw new ArgumentException($"Storage path segment '{paramName}' contains disallowed path characters.", paramName);
        }

        if (Guid.TryParse(trimmed, out var parsedGuid))
        {
            return parsedGuid.ToString("D");
        }

        var cleaned = DisallowedSegmentCharsRegex().Replace(trimmed, "_");
        if (cleaned.Length > 64)
        {
            cleaned = cleaned[..64];
        }

        if (string.IsNullOrWhiteSpace(cleaned))
        {
            throw new ArgumentException($"Storage path segment '{paramName}' is empty after sanitization.", paramName);
        }

        return cleaned;
    }

    /// <summary>
    /// Builds the canonical encrypted attachment object key under the designated tenant and clinic partition:
    /// <c>tenants/{tenant}/clinics/{clinic}/comms/attachments/{yyyy}/{MM}/{attachmentId:N}.cez</c>.
    /// </summary>
    public static string BuildAttachmentStorageKey(
        string tenantId,
        string facilityId,
        Guid attachmentId,
        DateTime? utcNow = null)
    {
        if (attachmentId == Guid.Empty)
        {
            throw new ArgumentException("Attachment ID cannot be empty.", nameof(attachmentId));
        }

        var sanitizedTenant = SanitizePathSegment(tenantId, nameof(tenantId));
        var sanitizedClinic = SanitizePathSegment(facilityId, nameof(facilityId));
        var timestamp = utcNow ?? DateTime.UtcNow;

        return $"tenants/{sanitizedTenant}/clinics/{sanitizedClinic}/comms/attachments/{timestamp:yyyy}/{timestamp:MM}/{attachmentId:N}{EncryptedExtension}";
    }

    /// <summary>
    /// Builds the tenant + clinic isolated prefix for sealed staging chunks:
    /// <c>tenants/{tenant}/clinics/{clinic}/comms/chunks/{sha256Prefix24}</c>.
    /// </summary>
    public static string BuildChunkPrefix(string tenantId, string facilityId, string attachmentKey)
    {
        var sanitizedTenant = SanitizePathSegment(tenantId, nameof(tenantId));
        var sanitizedClinic = SanitizePathSegment(facilityId, nameof(facilityId));
        ArgumentException.ThrowIfNullOrWhiteSpace(attachmentKey);

        var keyHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(attachmentKey)))[..24].ToLowerInvariant();
        return $"tenants/{sanitizedTenant}/clinics/{sanitizedClinic}/comms/chunks/{keyHash}";
    }

    /// <summary>
    /// Builds the full object key for an individual sealed staging chunk:
    /// <c>tenants/{tenant}/clinics/{clinic}/comms/chunks/{sha256Prefix24}/{chunkIndex:D4}.part.cez</c>.
    /// </summary>
    public static string BuildChunkStorageKey(string tenantId, string facilityId, string attachmentKey, int chunkIndex)
    {
        if (chunkIndex < 0)
        {
            throw new ArgumentOutOfRangeException(nameof(chunkIndex), "Chunk index cannot be negative.");
        }

        return $"{BuildChunkPrefix(tenantId, facilityId, attachmentKey)}/{chunkIndex:D4}{SealedChunkSuffix}";
    }

    /// <summary>
    /// Attempts to extract the non-negative chunk index from a staged sealed chunk filename or storage key.
    /// </summary>
    public static bool TryParseChunkIndex(string? fileNameOrKey, out int chunkIndex)
    {
        chunkIndex = -1;
        if (string.IsNullOrWhiteSpace(fileNameOrKey))
        {
            return false;
        }

        var lastSlash = fileNameOrKey.LastIndexOfAny(['/', '\\']);
        var leaf = lastSlash >= 0 ? fileNameOrKey[(lastSlash + 1)..] : fileNameOrKey;
        if (!leaf.EndsWith(SealedChunkSuffix, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var stem = leaf[..^SealedChunkSuffix.Length];
        return int.TryParse(stem, NumberStyles.None, CultureInfo.InvariantCulture, out chunkIndex) && chunkIndex >= 0;
    }

    /// <summary>
    /// Verifies that <paramref name="storagePath"/> has no path traversal markers and resides strictly
    /// within the designated tenant and clinic partition (supporting both canonical <c>clinics/{id}</c>
    /// and legacy read-only <c>facilities/{id}</c> prefixes).
    /// </summary>
    public static bool IsPathWithinScope(string? storagePath, string? tenantId, string? facilityId)
    {
        if (string.IsNullOrWhiteSpace(storagePath) ||
            string.IsNullOrWhiteSpace(tenantId) ||
            string.IsNullOrWhiteSpace(facilityId))
        {
            return false;
        }

        string unescaped;
        try
        {
            unescaped = Uri.UnescapeDataString(storagePath);
        }
        catch (UriFormatException)
        {
            return false;
        }

        if (storagePath.Contains("..", StringComparison.Ordinal) ||
            unescaped.Contains("..", StringComparison.Ordinal) ||
            storagePath.Contains("%2e", StringComparison.OrdinalIgnoreCase) ||
            unescaped.Contains("%2e", StringComparison.OrdinalIgnoreCase) ||
            storagePath.Contains("%00", StringComparison.OrdinalIgnoreCase) ||
            unescaped.Contains('\0'))
        {
            return false;
        }

        string sanitizedTenant;
        string sanitizedClinic;
        try
        {
            sanitizedTenant = SanitizePathSegment(tenantId, nameof(tenantId));
            sanitizedClinic = SanitizePathSegment(facilityId, nameof(facilityId));
        }
        catch (ArgumentException)
        {
            return false;
        }

        var normalized = unescaped.Replace('\\', '/').TrimStart('/');

        if (MatchesPrefix(normalized, sanitizedTenant, sanitizedClinic))
        {
            return true;
        }

        // Also allow legacy N-format GUID segments if a pre-migration row stored a compact GUID.
        if (Guid.TryParse(facilityId.Trim(), out var parsedFacility))
        {
            var compactFacility = parsedFacility.ToString("N");
            if (MatchesPrefix(normalized, sanitizedTenant, compactFacility))
            {
                return true;
            }
        }

        return false;
    }

    private static bool MatchesPrefix(string normalizedPath, string tenantSegment, string clinicSegment)
    {
        var canonicalPrefix = $"tenants/{tenantSegment}/clinics/{clinicSegment}/";
        var legacyPrefix = $"tenants/{tenantSegment}/facilities/{clinicSegment}/";

        return normalizedPath.StartsWith(canonicalPrefix, StringComparison.OrdinalIgnoreCase) ||
               normalizedPath.StartsWith(legacyPrefix, StringComparison.OrdinalIgnoreCase);
    }

    [GeneratedRegex(@"[^\w\-]")]
    private static partial Regex DisallowedSegmentCharsRegex();
}
