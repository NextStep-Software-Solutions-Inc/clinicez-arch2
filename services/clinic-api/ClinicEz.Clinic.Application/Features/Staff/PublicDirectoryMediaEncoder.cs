using System;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Shared.Common;

namespace ClinicEz.Clinic.Application.Features.Staff;

/// <summary>
/// Prepares safe public-directory logo and clinician avatar metadata/bytes for interop events
/// without leaking internal <c>storage:</c> keys or clinic-authenticated <c>/api/...</c> paths.
/// </summary>
public static partial class PublicDirectoryMediaEncoder
{
    public const int MaxPublicImageBytes = StaffAvatarUrlResolver.MaxAvatarSizeBytes; // 2 MB
    public const int MaxPublicUrlLength = 500;

    [GeneratedRegex(@"^data:(image/(?:png|jpeg|jpg|webp|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex DataImageUriRegex();

    [GeneratedRegex(@"<\s*(script|foreignObject)\b|javascript\s*:|\bon[a-z]+\s*=", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex UnsafeSvgPatternRegex();

    public static (string? LogoUrl, PublicImagePayload? LogoImage) ResolveLogoForPublicDirectory(string? primaryLogoUrl)
    {
        if (string.IsNullOrWhiteSpace(primaryLogoUrl))
        {
            return (null, null);
        }

        var trimmed = primaryLogoUrl.Trim();
        if (trimmed.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
        {
            var payload = TryParseDataUri(trimmed);
            return (null, payload);
        }

        if (trimmed.Length <= MaxPublicUrlLength &&
            Uri.TryCreate(trimmed, UriKind.Absolute, out var uri) &&
            (string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) ||
             string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)))
        {
            return (trimmed, null);
        }

        return (null, null);
    }

    public static async Task<PublicImagePayload?> TryBuildAvatarPayloadAsync(
        StaffMember staff,
        IClinicStorageService? storage,
        IClinicEncryptionService? encryption,
        CancellationToken ct)
    {
        if (storage == null)
        {
            return null;
        }

        var objectKey = StaffAvatarUrlResolver.ExtractStorageKey(staff.AvatarUrl);
        if (objectKey is null)
        {
            return null;
        }

        try
        {
            var tenantId = string.IsNullOrWhiteSpace(staff.TenantId) ? "default" : staff.TenantId;
            var evidence = await VerificationEvidenceHelper.ReadDecryptedEvidenceAsync(
                storage,
                encryption,
                tenantId,
                staff.ClinicId,
                objectKey,
                ct);

            if (evidence == null || evidence.Bytes.Length == 0 || evidence.Bytes.Length > MaxPublicImageBytes)
            {
                return null;
            }

            var detected = StaffAvatarUrlResolver.DetectImageFormat(evidence.Bytes);
            if (detected is null)
            {
                return null;
            }

            var version = StaffAvatarUrlResolver.ExtractVersionToken(objectKey) ?? ComputeShortVersion(evidence.Bytes);
            return new PublicImagePayload(
                detected.Value.ContentType,
                Convert.ToBase64String(evidence.Bytes),
                version);
        }
        catch
        {
            return null;
        }
    }

    public static async Task<IReadOnlyDictionary<Guid, PublicImagePayload>> BuildAvatarPayloadsAsync(
        IEnumerable<StaffMember> staffMembers,
        IClinicStorageService? storage,
        IClinicEncryptionService? encryption,
        CancellationToken ct)
    {
        var result = new Dictionary<Guid, PublicImagePayload>();
        if (storage == null)
        {
            return result;
        }

        foreach (var staff in staffMembers)
        {
            if (StaffAvatarUrlResolver.ExtractStorageKey(staff.AvatarUrl) is null)
            {
                continue;
            }

            var payload = await TryBuildAvatarPayloadAsync(staff, storage, encryption, ct);
            if (payload is not null)
            {
                result[staff.Id] = payload;
            }
        }

        return result;
    }

    private static PublicImagePayload? TryParseDataUri(string dataUri)
    {
        var match = DataImageUriRegex().Match(dataUri);
        if (!match.Success)
        {
            return null;
        }

        var declaredMime = match.Groups[1].Value.ToLowerInvariant();
        if (declaredMime == "image/jpg")
        {
            declaredMime = "image/jpeg";
        }

        var rawBase64 = Regex.Replace(match.Groups[2].Value, @"\s+", string.Empty);
        if (rawBase64.Length == 0)
        {
            return null;
        }

        byte[] bytes;
        try
        {
            bytes = Convert.FromBase64String(rawBase64);
        }
        catch (FormatException)
        {
            return null;
        }

        if (bytes.Length == 0 || bytes.Length > MaxPublicImageBytes)
        {
            return null;
        }

        string canonicalMime;
        if (declaredMime == "image/svg+xml")
        {
            if (!IsSafeSvg(bytes))
            {
                return null;
            }

            canonicalMime = "image/svg+xml";
        }
        else
        {
            var detected = StaffAvatarUrlResolver.DetectImageFormat(bytes);
            if (detected is null)
            {
                return null;
            }

            canonicalMime = detected.Value.ContentType;
        }

        return new PublicImagePayload(
            canonicalMime,
            Convert.ToBase64String(bytes),
            ComputeShortVersion(bytes));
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

    private static string ComputeShortVersion(byte[] bytes)
    {
        var hash = SHA256.HashData(bytes);
        return Convert.ToHexString(hash)[..12].ToLowerInvariant();
    }
}
