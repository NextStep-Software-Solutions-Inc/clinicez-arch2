using System;
using System.Text;
using System.Text.Json;

namespace ClinicEz.Patient.Infrastructure.Interop;

/// <summary>
/// Pure, zero-secret inspector for LiveKit JWT <c>exp</c> claims.
/// Used by <c>patient-api</c> to detect expired or near-expiry cached join tokens without holding LiveKit signing secrets.
/// </summary>
public static class LiveKitTokenExpiryInspector
{
    public static readonly TimeSpan DefaultRefreshBuffer = TimeSpan.FromMinutes(5);

    public static bool IsFallbackToken(string? token) =>
        !string.IsNullOrWhiteSpace(token) &&
        token.StartsWith("fallback-token-", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Attempts to extract the UTC expiration timestamp from a JWT's <c>exp</c> claim.
    /// Returns <c>false</c> for malformed or non-JWT strings (such as opaque unit-test placeholders).
    /// </summary>
    public static bool TryGetExpirationUtc(string? token, out DateTime expiresAtUtc)
    {
        expiresAtUtc = default;
        if (string.IsNullOrWhiteSpace(token))
        {
            return false;
        }

        var parts = token.Split('.');
        if (parts.Length != 3 || string.IsNullOrWhiteSpace(parts[1]))
        {
            return false;
        }

        try
        {
            var payloadBytes = DecodeBase64Url(parts[1]);
            using var doc = JsonDocument.Parse(payloadBytes);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            if (!doc.RootElement.TryGetProperty("exp", out var expProp))
            {
                return false;
            }

            if (expProp.ValueKind == JsonValueKind.Number && expProp.TryGetInt64(out var expSeconds))
            {
                expiresAtUtc = DateTimeOffset.FromUnixTimeSeconds(expSeconds).UtcDateTime;
                return true;
            }

            return false;
        }
        catch
        {
            return false;
        }
    }

    /// <summary>
    /// Returns <c>true</c> when a cached join token on an active/admitted teleconsultation should be refreshed:
    /// missing/whitespace, a fallback placeholder token, or a JWT whose <c>exp</c> is already past or within
    /// <paramref name="refreshBuffer"/> of <paramref name="utcNow"/>.
    /// </summary>
    public static bool NeedsRefresh(string? token, DateTime utcNow, TimeSpan? refreshBuffer = null)
    {
        if (string.IsNullOrWhiteSpace(token) || IsFallbackToken(token))
        {
            return true;
        }

        if (!TryGetExpirationUtc(token, out var expiresAtUtc))
        {
            return false;
        }

        var buffer = refreshBuffer ?? DefaultRefreshBuffer;
        return expiresAtUtc <= utcNow.Add(buffer);
    }

    /// <summary>
    /// Returns <c>true</c> when <paramref name="incomingToken"/> is an unexpired JWT with a strictly newer expiration
    /// than <paramref name="existingToken"/> (or when <paramref name="existingToken"/> is missing, fallback, or expired).
    /// </summary>
    public static bool IsFresherToken(string? incomingToken, string? existingToken, DateTime utcNow)
    {
        if (!TryGetExpirationUtc(incomingToken, out var incomingExp) || incomingExp <= utcNow)
        {
            return false;
        }

        if (string.IsNullOrWhiteSpace(existingToken) || IsFallbackToken(existingToken))
        {
            return true;
        }

        if (!TryGetExpirationUtc(existingToken, out var existingExp))
        {
            return true;
        }

        return existingExp <= utcNow || incomingExp > existingExp;
    }

    public static bool IsActiveJoinableStatus(string? status) =>
        string.Equals(status, "Admitted", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(status, "Active", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(status, "InCall", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(status, "Connected", StringComparison.OrdinalIgnoreCase);

    private static byte[] DecodeBase64Url(string input)
    {
        var padded = input.Replace('-', '+').Replace('_', '/');
        switch (padded.Length % 4)
        {
            case 2: padded += "=="; break;
            case 3: padded += "="; break;
        }

        return Convert.FromBase64String(padded);
    }
}
