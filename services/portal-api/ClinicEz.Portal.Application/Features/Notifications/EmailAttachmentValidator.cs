using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using ClinicEz.Shared.Interoperability;

namespace ClinicEz.Portal.Application.Features.Notifications;

/// <summary>
/// Validates and decodes binary attachments attached to a <see cref="NotificationEmailRequestedPayload"/>.
/// Enforces template allowlists, MIME allowlists, attachment count, total raw byte ceiling (5 MiB so base64
/// envelopes remain well below interop-hub's 8 MiB limit), and header-safe filenames.
/// </summary>
public static class EmailAttachmentValidator
{
    public const int MaxAttachmentCount = 10;
    public const long MaxTotalDecodedBytes = 5L * 1024 * 1024; // 5 MiB
    public const int MaxFileNameLength = 160;

    private static readonly HashSet<string> AttachmentAllowedTemplates = new(StringComparer.OrdinalIgnoreCase)
    {
        NotificationEmailTemplates.ClinicPatientDocuments
    };

    private static readonly HashSet<string> AllowedContentTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "application/pdf",
        "image/jpeg",
        "image/png"
    };

    public static bool TryValidateAndDecode(
        string templateKey,
        IReadOnlyList<EmailAttachmentDto>? rawAttachments,
        out IReadOnlyList<EmailAttachment>? decoded,
        out string? errorReason)
    {
        decoded = null;
        errorReason = null;

        if (rawAttachments is null || rawAttachments.Count == 0)
        {
            return true;
        }

        if (!AttachmentAllowedTemplates.Contains(templateKey ?? string.Empty))
        {
            errorReason = $"Email template '{templateKey}' does not permit attachments.";
            return false;
        }

        if (rawAttachments.Count > MaxAttachmentCount)
        {
            errorReason = $"Email contains {rawAttachments.Count} attachments; maximum allowed is {MaxAttachmentCount}.";
            return false;
        }

        var result = new List<EmailAttachment>(rawAttachments.Count);
        long totalBytes = 0;

        for (int i = 0; i < rawAttachments.Count; i++)
        {
            var item = rawAttachments[i];
            if (item is null)
            {
                errorReason = $"Attachment #{i + 1} is null.";
                return false;
            }

            var contentType = NormalizeContentType(item.ContentType);
            if (!AllowedContentTypes.Contains(contentType))
            {
                errorReason = $"Attachment content type '{item.ContentType}' is not allowed. Allowed: application/pdf, image/jpeg, image/png.";
                return false;
            }

            var fileName = SanitizeFileName(item.FileName, contentType, i + 1);
            if (string.IsNullOrWhiteSpace(item.ContentBase64))
            {
                errorReason = $"Attachment '{fileName}' has empty content.";
                return false;
            }

            // Fast pre-check before allocating decoded byte array (base64 expands by 4/3).
            var estimatedBytes = (item.ContentBase64.Length / 4L) * 3L;
            if (estimatedBytes > MaxTotalDecodedBytes + 4 || totalBytes + estimatedBytes > MaxTotalDecodedBytes + 4)
            {
                errorReason = $"Total attachment size exceeds the {MaxTotalDecodedBytes / (1024 * 1024)} MB limit.";
                return false;
            }

            byte[] bytes;
            try
            {
                bytes = Convert.FromBase64String(item.ContentBase64);
            }
            catch (FormatException)
            {
                errorReason = $"Attachment '{fileName}' contains invalid base64 content.";
                return false;
            }

            if (bytes.Length == 0)
            {
                errorReason = $"Attachment '{fileName}' is empty.";
                return false;
            }

            totalBytes += bytes.Length;
            if (totalBytes > MaxTotalDecodedBytes)
            {
                errorReason = $"Total attachment size ({totalBytes} bytes) exceeds the {MaxTotalDecodedBytes / (1024 * 1024)} MB limit.";
                return false;
            }

            result.Add(new EmailAttachment(fileName, contentType, bytes));
        }

        decoded = result;
        return true;
    }

    public static string NormalizeContentType(string? contentType)
    {
        var bare = contentType?.Split(';')[0].Trim().ToLowerInvariant();
        return string.IsNullOrWhiteSpace(bare) ? string.Empty : bare;
    }

    public static string SanitizeFileName(string? rawFileName, string contentType, int index)
    {
        var fallbackExt = contentType switch
        {
            "image/jpeg" => ".jpg",
            "image/png" => ".png",
            _ => ".pdf"
        };

        var candidate = string.IsNullOrWhiteSpace(rawFileName)
            ? $"Document-{index}{fallbackExt}"
            : Path.GetFileName(rawFileName.Trim());

        var invalidChars = Path.GetInvalidFileNameChars();
        var cleaned = new string(candidate
            .Where(c => !char.IsControl(c) && c is not ('"' or '\'' or '<' or '>' or '\\' or '/' or ';' or '\r' or '\n'))
            .Select(c => invalidChars.Contains(c) ? '_' : c)
            .ToArray())
            .Trim();

        if (string.IsNullOrWhiteSpace(cleaned) || cleaned is "." or "..")
        {
            cleaned = $"Document-{index}{fallbackExt}";
        }

        if (cleaned.Length > MaxFileNameLength)
        {
            var ext = Path.GetExtension(cleaned);
            if (ext.Length > 10) ext = fallbackExt;
            var stemLen = Math.Max(1, MaxFileNameLength - ext.Length);
            cleaned = cleaned[..stemLen] + ext;
        }

        return cleaned;
    }
}
