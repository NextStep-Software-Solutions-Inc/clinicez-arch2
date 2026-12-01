using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Shared.Exceptions;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Primitives;

namespace ClinicEz.Clinic.Application.Features.Staff;

public sealed record ValidatedAvatarUpload(
    string Extension,
    string ContentType,
    string SafeFileName);

/// <summary>
/// Resolves, validates, and protects staff profile picture (avatar) storage references
/// without requiring any schema changes on <c>StaffMember.AvatarUrl</c>.
/// </summary>
public static partial class StaffAvatarUrlResolver
{
    public const string StoragePrefix = "storage:";
    public const int MaxAvatarSizeBytes = 2 * 1024 * 1024; // 2 MB

    private static readonly HashSet<string> AllowedExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".jpg",
        ".jpeg",
        ".png",
        ".webp"
    };

    private static readonly Dictionary<string, string> ExtensionToMime = new(StringComparer.OrdinalIgnoreCase)
    {
        [".jpg"] = "image/jpeg",
        [".jpeg"] = "image/jpeg",
        [".png"] = "image/png",
        [".webp"] = "image/webp"
    };

    private static readonly HashSet<string> AllowedContentTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "image/jpeg",
        "image/png",
        "image/webp"
    };

    [GeneratedRegex(@"^/api/v1/staff/[^/\s?#]+/avatar(?:\?[^#\s]*)?$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex ResolvedStaffAvatarRouteRegex();

    public static bool IsStoredAvatarKey(string? raw) => ExtractStorageKey(raw) is not null;

    public static string? ExtractStorageKey(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var trimmed = raw.Trim();
        if (!trimmed.StartsWith(StoragePrefix, StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var key = trimmed[StoragePrefix.Length..].Trim();
        return string.IsNullOrWhiteSpace(key) ? null : key;
    }

    public static string ToStoredAvatarKey(string objectKey)
    {
        if (string.IsNullOrWhiteSpace(objectKey))
        {
            throw new ArgumentException("Avatar storage object key cannot be empty.", nameof(objectKey));
        }

        var trimmed = objectKey.Trim();
        return trimmed.StartsWith(StoragePrefix, StringComparison.OrdinalIgnoreCase)
            ? trimmed
            : $"{StoragePrefix}{trimmed}";
    }

    public static bool IsResolvedStaffAvatarRoute(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        return ResolvedStaffAvatarRouteRegex().IsMatch(raw.Trim());
    }

    public static string? ResolveForDto(Guid staffId, string? storedAvatarUrl)
    {
        if (string.IsNullOrWhiteSpace(storedAvatarUrl))
        {
            return null;
        }

        var objectKey = ExtractStorageKey(storedAvatarUrl);
        if (objectKey is not null)
        {
            var version = ExtractVersionToken(objectKey);
            return !string.IsNullOrWhiteSpace(version)
                ? $"/api/v1/staff/{staffId:D}/avatar?v={Uri.EscapeDataString(version)}"
                : $"/api/v1/staff/{staffId:D}/avatar";
        }

        return storedAvatarUrl.Trim();
    }

    public static string? ResolveForPublicDirectory(string? storedAvatarUrl)
    {
        if (string.IsNullOrWhiteSpace(storedAvatarUrl))
        {
            return null;
        }

        var trimmed = storedAvatarUrl.Trim();
        if (trimmed.StartsWith(StoragePrefix, StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("/api/", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        return trimmed;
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

        var detected = DetectImageFormat(bytes);
        if (detected is null)
        {
            throw new ValidationException("Unsupported or corrupt image file. Only JPEG, PNG, and WebP images are allowed.");
        }

        var (detectedExtension, detectedMime) = detected.Value;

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

    public static async Task<(string FileName, string ContentType, long Length, byte[] Bytes)> ReadAvatarFormFileAsync(
        IFormFile? file,
        CancellationToken ct)
    {
        if (file == null || file.Length <= 0)
        {
            throw new ValidationException("Avatar image file is required and cannot be empty.");
        }

        if (file.Length > MaxAvatarSizeBytes)
        {
            throw new ValidationException("Avatar image exceeds the maximum allowed size of 2 MB.");
        }

        using var memoryStream = new MemoryStream((int)Math.Min(file.Length, MaxAvatarSizeBytes));
        await using var sourceStream = file.OpenReadStream();
        var buffer = new byte[16 * 1024];
        int totalRead = 0;

        while (true)
        {
            var read = await sourceStream.ReadAsync(buffer.AsMemory(0, buffer.Length), ct);
            if (read == 0)
            {
                break;
            }

            totalRead += read;
            if (totalRead > MaxAvatarSizeBytes)
            {
                throw new ValidationException("Avatar image exceeds the maximum allowed size of 2 MB.");
            }

            memoryStream.Write(buffer, 0, read);
        }

        var bytes = memoryStream.ToArray();
        var validated = ValidateAvatarUpload(file.FileName, file.ContentType, bytes);

        return (
            string.IsNullOrWhiteSpace(file.FileName) ? validated.SafeFileName : file.FileName,
            string.IsNullOrWhiteSpace(file.ContentType) ? validated.ContentType : file.ContentType,
            bytes.LongLength,
            bytes);
    }

    public static string ResolveContentType(string? objectKey, byte[]? bytes, string? fallbackContentType = null)
    {
        if (bytes is { Length: > 0 } && DetectImageFormat(bytes) is { } detected)
        {
            return detected.ContentType;
        }

        var normalizedFallback = NormalizeContentType(fallbackContentType);
        if (string.Equals(normalizedFallback, "image/jpg", StringComparison.OrdinalIgnoreCase))
        {
            normalizedFallback = "image/jpeg";
        }

        if (!string.IsNullOrWhiteSpace(normalizedFallback) && AllowedContentTypes.Contains(normalizedFallback))
        {
            return normalizedFallback.ToLowerInvariant();
        }

        var ext = Path.GetExtension(objectKey ?? string.Empty);
        if (!string.IsNullOrWhiteSpace(ext) && ExtensionToMime.TryGetValue(ext, out var mime))
        {
            return mime;
        }

        return "application/octet-stream";
    }

    public static string ComputeETag(string objectKey)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(objectKey.Trim()));
        return Convert.ToHexString(hash)[..24].ToLowerInvariant();
    }

    public static bool IsETagMatch(StringValues ifNoneMatchValues, string currentETag)
    {
        if (StringValues.IsNullOrEmpty(ifNoneMatchValues) || string.IsNullOrWhiteSpace(currentETag))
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

    private static string? ExtractVersionToken(string objectKey)
    {
        var normalizedPath = objectKey.Replace('\\', '/');
        var fileName = Path.GetFileName(normalizedPath);
        if (string.IsNullOrWhiteSpace(fileName))
        {
            return null;
        }

        var stem = Path.GetFileNameWithoutExtension(fileName);
        if (string.IsNullOrWhiteSpace(stem))
        {
            return null;
        }

        const string avatarPrefix = "avatar_";
        if (stem.StartsWith(avatarPrefix, StringComparison.OrdinalIgnoreCase) && stem.Length > avatarPrefix.Length)
        {
            stem = stem[avatarPrefix.Length..];
        }

        return string.IsNullOrWhiteSpace(stem) ? null : stem;
    }

    private static (string Extension, string ContentType)? DetectImageFormat(byte[] bytes)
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

    private static string NormalizeContentType(string? contentType)
    {
        if (string.IsNullOrWhiteSpace(contentType))
        {
            return string.Empty;
        }

        var semiIdx = contentType.IndexOf(';');
        return (semiIdx >= 0 ? contentType[..semiIdx] : contentType).Trim();
    }
}
