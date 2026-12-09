using System;
using System.Collections.Generic;
using System.IO;
using ClinicEz.Shared.Exceptions;

namespace ClinicEz.Patient.Application.Common.Helpers;

public sealed record ValidatedAvatarUpload(
    string Extension,
    string ContentType,
    string SafeFileName);

public static class PatientAvatarUrlResolver
{
    public const int MaxAvatarSizeBytes = 2 * 1024 * 1024; // 2 MB

    private static readonly HashSet<string> AllowedExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".jpg",
        ".jpeg",
        ".png",
        ".webp"
    };

    private static readonly HashSet<string> AllowedContentTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "image/jpeg",
        "image/png",
        "image/webp"
    };

    private static readonly HashSet<string> AllowedExactHosts = new(StringComparer.OrdinalIgnoreCase)
    {
        "clinicezstorage.blob.core.windows.net",
        "images.clerk.dev",
        "img.clerk.com",
        "www.gravatar.com",
        "gravatar.com"
    };

    public static string? Resolve(Domain.Entities.Patient patient) =>
        Resolve(patient.Id, patient.AvatarUrl, patient.AvatarEncryptionAlgorithm, patient.AvatarEncryptedHash);

    public static string? Resolve(
        Guid patientId,
        string? avatarUrl,
        string? encryptionAlgorithm,
        string? encryptedHash)
    {
        if (string.IsNullOrWhiteSpace(avatarUrl))
        {
            return null;
        }

        if (string.Equals(encryptionAlgorithm, "AES-256-GCM", StringComparison.OrdinalIgnoreCase))
        {
            var version = !string.IsNullOrWhiteSpace(encryptedHash)
                ? (encryptedHash.Length > 12 ? encryptedHash[..12] : encryptedHash)
                : null;
            return version is not null
                ? $"/api/v1/patients/{patientId:D}/avatar?v={version}"
                : $"/api/v1/patients/{patientId:D}/avatar";
        }

        return avatarUrl.Trim();
    }

    public static ValidatedAvatarUpload ValidateAvatarUpload(string? fileName, string? contentType, byte[]? bytes)
    {
        if (bytes == null || bytes.Length == 0)
        {
            throw new ValidationException("Avatar image file is required and cannot be empty.");
        }

        if (bytes.Length > MaxAvatarSizeBytes)
        {
            throw new ValidationException("Avatar image exceeds the maximum allowed size of 2 MB.");
        }

        var detected = DetectImageFormat(bytes)
            ?? throw new ValidationException("Unsupported or corrupt image file. Only JPEG, PNG, and WebP images are allowed.");

        var (detectedExtension, detectedMime) = detected;

        var normalizedMime = NormalizeContentType(contentType);
        if (!string.IsNullOrWhiteSpace(normalizedMime) &&
            !string.Equals(normalizedMime, "application/octet-stream", StringComparison.OrdinalIgnoreCase))
        {
            if (string.Equals(normalizedMime, "image/jpg", StringComparison.OrdinalIgnoreCase))
            {
                normalizedMime = "image/jpeg";
            }

            if (!AllowedContentTypes.Contains(normalizedMime))
            {
                throw new ValidationException("Only JPEG, PNG, and WebP avatar images are supported.");
            }

            if (!string.Equals(normalizedMime, detectedMime, StringComparison.OrdinalIgnoreCase))
            {
                throw new ValidationException("Uploaded avatar file content does not match its declared image type.");
            }
        }

        var rawExtension = Path.GetExtension(fileName?.Trim() ?? string.Empty);
        if (!string.IsNullOrWhiteSpace(rawExtension) && !AllowedExtensions.Contains(rawExtension))
        {
            throw new ValidationException("Only JPEG, PNG, and WebP avatar images are supported.");
        }

        return new ValidatedAvatarUpload(
            detectedExtension,
            detectedMime,
            $"avatar{detectedExtension}");
    }

    public static (string Extension, string ContentType)? DetectImageFormat(byte[] bytes)
    {
        // JPEG: FF D8 FF
        if (bytes.Length >= 3 &&
            bytes[0] == 0xFF &&
            bytes[1] == 0xD8 &&
            bytes[2] == 0xFF)
        {
            return (".jpg", "image/jpeg");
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
            return (".png", "image/png");
        }

        // WebP: "RIFF" at 0..3 and "WEBP" at 8..11
        if (bytes.Length >= 12 &&
            bytes[0] == 0x52 && bytes[1] == 0x49 && bytes[2] == 0x46 && bytes[3] == 0x46 &&
            bytes[8] == 0x57 && bytes[9] == 0x45 && bytes[10] == 0x42 && bytes[11] == 0x50)
        {
            return (".webp", "image/webp");
        }

        return null;
    }

    public static bool IsETagMatch(IEnumerable<string?>? ifNoneMatchValues, string? currentETag)
    {
        if (ifNoneMatchValues is null || string.IsNullOrWhiteSpace(currentETag))
        {
            return false;
        }

        var normalizedCurrent = currentETag.Trim().Trim('"');
        foreach (var headerValue in ifNoneMatchValues)
        {
            if (string.IsNullOrWhiteSpace(headerValue))
            {
                continue;
            }

            foreach (var rawTag in headerValue.Split(',', StringSplitOptions.RemoveEmptyEntries))
            {
                var candidate = rawTag.Trim();
                if (candidate == "*")
                {
                    return true;
                }

                if (candidate.StartsWith("W/", StringComparison.OrdinalIgnoreCase))
                {
                    candidate = candidate[2..].Trim();
                }

                candidate = candidate.Trim('"');
                if (string.Equals(candidate, normalizedCurrent, StringComparison.Ordinal))
                {
                    return true;
                }
            }
        }

        return false;
    }

    public static string NormalizeContentType(string? contentType)
    {
        if (string.IsNullOrWhiteSpace(contentType))
        {
            return string.Empty;
        }

        var semiIdx = contentType.IndexOf(';');
        return (semiIdx >= 0 ? contentType[..semiIdx] : contentType).Trim();
    }

    public static bool IsAllowedExternalAvatarUrl(string? avatarUrl)
    {
        if (string.IsNullOrWhiteSpace(avatarUrl) ||
            !Uri.TryCreate(avatarUrl.Trim(), UriKind.Absolute, out var uri) ||
            !string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) ||
            !string.IsNullOrEmpty(uri.UserInfo) ||
            !uri.IsDefaultPort)
        {
            return false;
        }

        var host = uri.Host.Trim().ToLowerInvariant();
        if (AllowedExactHosts.Contains(host))
        {
            return true;
        }

        const string vercelSuffix = ".public.blob.vercel-storage.com";
        if (host.EndsWith(vercelSuffix, StringComparison.Ordinal))
        {
            var prefix = host[..^vercelSuffix.Length];
            return prefix.Length > 0 && !prefix.Contains('.');
        }

        return false;
    }
}
