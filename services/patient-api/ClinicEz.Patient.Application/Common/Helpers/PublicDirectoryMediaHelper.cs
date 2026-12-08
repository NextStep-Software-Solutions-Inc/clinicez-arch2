using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using ClinicEz.Shared.Common;

namespace ClinicEz.Patient.Application.Common.Helpers;

public sealed record DecodedPublicImage(
    byte[] Bytes,
    string ContentType,
    string Version);

/// <summary>
/// Validates, stores key paths for, and serves public facility logos and clinician avatars
/// without exposing private internal storage keys.
/// </summary>
public static partial class PublicDirectoryMediaHelper
{
    public const int MaxPublicImageBytes = 2 * 1024 * 1024; // 2 MB
    public const int MaxPublicUrlLength = 500;

    [GeneratedRegex(@"<\s*(script|foreignObject)\b|javascript\s*:|\bon[a-z]+\s*=", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex UnsafeSvgPatternRegex();

    public static string ClinicLogoKey(Guid clinicId) =>
        $"public-media/clinics/{clinicId:D}/logo";

    public static string OrganizationLogoKey(Guid organizationId) =>
        $"public-media/organizations/{organizationId:D}/logo";

    public static string ProviderAvatarKey(Guid providerId) =>
        $"public-media/providers/{providerId:D}/avatar";

    public static string ClinicLogoUrl(Guid clinicId, string? version = null) =>
        string.IsNullOrWhiteSpace(version)
            ? $"/api/v1/clinics/{clinicId:D}/logo"
            : $"/api/v1/clinics/{clinicId:D}/logo?v={Uri.EscapeDataString(version.Trim())}";

    public static string OrganizationLogoUrl(Guid organizationId, string? version = null) =>
        string.IsNullOrWhiteSpace(version)
            ? $"/api/v1/organizations/{organizationId:D}/logo"
            : $"/api/v1/organizations/{organizationId:D}/logo?v={Uri.EscapeDataString(version.Trim())}";

    public static string ProviderAvatarUrl(Guid providerId, string? version = null) =>
        string.IsNullOrWhiteSpace(version)
            ? $"/api/v1/providers/{providerId:D}/avatar"
            : $"/api/v1/providers/{providerId:D}/avatar?v={Uri.EscapeDataString(version.Trim())}";

    public static bool IsManagedClinicLogoPath(string? url) =>
        !string.IsNullOrWhiteSpace(url) &&
        url.Trim().StartsWith("/api/v1/clinics/", StringComparison.OrdinalIgnoreCase);

    public static bool IsManagedOrganizationLogoPath(string? url) =>
        !string.IsNullOrWhiteSpace(url) &&
        url.Trim().StartsWith("/api/v1/organizations/", StringComparison.OrdinalIgnoreCase);

    public static bool IsManagedProviderAvatarPath(string? url) =>
        !string.IsNullOrWhiteSpace(url) &&
        url.Trim().StartsWith("/api/v1/providers/", StringComparison.OrdinalIgnoreCase);

    public static bool IsValidPublicHttpUrl(string? url)
    {
        if (string.IsNullOrWhiteSpace(url))
        {
            return false;
        }

        var trimmed = url.Trim();
        if (trimmed.Length > MaxPublicUrlLength)
        {
            return false;
        }

        return Uri.TryCreate(trimmed, UriKind.Absolute, out var uri) &&
               (string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase));
    }

    public static DecodedPublicImage? TryDecodeAndValidate(PublicImagePayload? payload)
    {
        if (payload == null || string.IsNullOrWhiteSpace(payload.Base64Data))
        {
            return null;
        }

        byte[] bytes;
        try
        {
            bytes = Convert.FromBase64String(payload.Base64Data.Trim());
        }
        catch (FormatException)
        {
            return null;
        }

        if (bytes.Length == 0 || bytes.Length > MaxPublicImageBytes)
        {
            return null;
        }

        var declaredMime = NormalizeMime(payload.ContentType);
        string? detectedMime = DetectContentType(bytes);
        if (detectedMime is null)
        {
            return null;
        }

        if (detectedMime == "image/svg+xml" &&
            !string.Equals(declaredMime, "image/svg+xml", StringComparison.OrdinalIgnoreCase))
        {
            // Only treat bytes as SVG if both content and declared type indicate SVG.
            return null;
        }

        var rawVersion = payload.Version?.Trim();
        var version = !string.IsNullOrWhiteSpace(rawVersion) && rawVersion.Length <= 32
            ? rawVersion
            : ComputeShortVersion(bytes);

        return new DecodedPublicImage(bytes, detectedMime, version);
    }

    public static string? DetectContentType(byte[]? bytes)
    {
        if (bytes == null || bytes.Length == 0)
        {
            return null;
        }

        // JPEG: FF D8 FF
        if (bytes.Length >= 3 &&
            bytes[0] == 0xFF &&
            bytes[1] == 0xD8 &&
            bytes[2] == 0xFF)
        {
            return "image/jpeg";
        }

        // PNG: 89 50 4E 47 0D 0A 1A 0A
        if (bytes.Length >= 8 &&
            bytes[0] == 0x89 &&
            bytes[1] == 0x50 &&
            bytes[2] == 0x4E &&
            bytes[3] == 0x47 &&
            bytes[4] == 0x0D &&
            bytes[5] == 0x0A &&
            bytes[6] == 0x1A &&
            bytes[7] == 0x0A)
        {
            return "image/png";
        }

        // WebP: RIFF....WEBP
        if (bytes.Length >= 12 &&
            bytes[0] == 0x52 && bytes[1] == 0x49 && bytes[2] == 0x46 && bytes[3] == 0x46 &&
            bytes[8] == 0x57 && bytes[9] == 0x45 && bytes[10] == 0x42 && bytes[11] == 0x50)
        {
            return "image/webp";
        }

        if (IsSafeSvg(bytes))
        {
            return "image/svg+xml";
        }

        return null;
    }

    public static string ComputeETag(byte[] bytes)
    {
        var hash = SHA256.HashData(bytes);
        return Convert.ToHexString(hash)[..24].ToLowerInvariant();
    }

    private static string ComputeShortVersion(byte[] bytes)
    {
        var hash = SHA256.HashData(bytes);
        return Convert.ToHexString(hash)[..12].ToLowerInvariant();
    }

    private static bool IsSafeSvg(byte[] bytes)
    {
        try
        {
            var text = Encoding.UTF8.GetString(bytes);
            if (!text.Contains("<svg", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            return !UnsafeSvgPatternRegex().IsMatch(text);
        }
        catch
        {
            return false;
        }
    }

    private static string NormalizeMime(string? contentType)
    {
        if (string.IsNullOrWhiteSpace(contentType))
        {
            return string.Empty;
        }

        var semi = contentType.IndexOf(';');
        return (semi >= 0 ? contentType[..semi] : contentType).Trim().ToLowerInvariant();
    }
}
