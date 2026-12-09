using System;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;

namespace ClinicEz.Patient.Application.Features.Communications;

public static class CommsAttachmentHelpers
{
    private static readonly HashSet<string> GenericStaffNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "Staff",
        "Staff Member",
        "Clinic Staff",
        "Attending Clinician",
        "Facility",
        "Clinician"
    };

    public static string ResolveSenderDisplayName(
        string? senderType,
        string? rawSenderName,
        string? facilityName,
        string? patientFullName,
        string? submittingAccountName = null)
    {
        var isPatientSide = string.Equals(senderType, "Patient", StringComparison.OrdinalIgnoreCase)
            || string.Equals(senderType, "Guardian", StringComparison.OrdinalIgnoreCase);

        if (isPatientSide)
        {
            return string.IsNullOrWhiteSpace(rawSenderName) ? "Patient" : rawSenderName.Trim();
        }

        var trimmedSender = rawSenderName?.Trim() ?? string.Empty;
        var resolvedFacility = string.IsNullOrWhiteSpace(facilityName) ? "Clinic" : facilityName.Trim();

        if (string.IsNullOrWhiteSpace(trimmedSender) || GenericStaffNames.Contains(trimmedSender))
        {
            return resolvedFacility;
        }

        if (!string.IsNullOrWhiteSpace(patientFullName) &&
            string.Equals(trimmedSender, patientFullName.Trim(), StringComparison.OrdinalIgnoreCase))
        {
            return resolvedFacility;
        }

        if (!string.IsNullOrWhiteSpace(submittingAccountName) &&
            string.Equals(trimmedSender, submittingAccountName.Trim(), StringComparison.OrdinalIgnoreCase))
        {
            return resolvedFacility;
        }

        return trimmedSender;
    }

    public const string EncryptedExtension = ".cez";
    public const string SealedChunkSuffix = ".part.cez";

    public static string ComputeStagedStorageKey(Guid patientId, Guid attachmentId) =>
        $"comms/attachments/{patientId}/{attachmentId:N}{EncryptedExtension}";

    public static string ComputeInboundStorageKey(Guid patientId, string attachmentKey, string? fileName = null)
    {
        var hashBytes = SHA256.HashData(Encoding.UTF8.GetBytes(attachmentKey ?? string.Empty));
        var hashPrefix = Convert.ToHexString(hashBytes)[..16].ToLowerInvariant();
        return $"comms/attachments/{patientId}/{hashPrefix}{EncryptedExtension}";
    }

    public static string ComputeChunkStorageKey(Guid patientId, string attachmentKey, int chunkIndex)
    {
        var hashBytes = SHA256.HashData(Encoding.UTF8.GetBytes(attachmentKey ?? string.Empty));
        var hashPrefix = Convert.ToHexString(hashBytes)[..24].ToLowerInvariant();
        return $"comms/chunks/{patientId}/{hashPrefix}/{chunkIndex:D4}{SealedChunkSuffix}";
    }

    public const int MaxAttachmentFileNameLength = 120;

    private static readonly Regex ValidExtensionRegex =
        new(@"^\.[A-Za-z0-9]{1,10}$", RegexOptions.Compiled);

    private static readonly Regex IllegalDisplayCharsRegex =
        new(@"[\\/:*?""<>|\x00-\x1F\x7F]+", RegexOptions.Compiled);

    private static readonly Regex DangerousExtensionSegmentRegex =
        new(@"\.(?:exe|bat|cmd|vbs|ps1|sh|msi|scr|jar|js|com|pif|wsf|hta)(?=$|\.)", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    public static string SanitizeFileName(string? fileName)
    {
        if (string.IsNullOrWhiteSpace(fileName)) return "attachment.bin";
        var name = System.IO.Path.GetFileName(fileName.Trim());
        name = Regex.Replace(name, @"[^\w\.\-_]", "_");
        return name.Length > 120 ? name[^120..] : name;
    }

    /// <summary>
    /// Resolves a user-supplied attachment filename while strictly preserving the
    /// server-validated extension from <paramref name="originalSafeFileName"/>,
    /// stripping unsafe characters and dangerous extension segments, and capping
    /// length to <paramref name="maxLength"/> (matching comms-api's 120-char SafeFileName limit).
    /// </summary>
    public static string ResolveRenamedFileName(
        string? requestedFileName,
        string? originalSafeFileName,
        int maxLength = MaxAttachmentFileNameLength)
    {
        var fallbackOriginal = string.IsNullOrWhiteSpace(originalSafeFileName)
            ? "attachment.bin"
            : originalSafeFileName.Trim();

        var (originalBase, extension) = SplitFileName(fallbackOriginal);
        var safeMaxLength = Math.Max(extension.Length + 1, maxLength);
        var maxBaseLength = Math.Max(1, safeMaxLength - extension.Length);

        var candidate = (requestedFileName ?? string.Empty).Trim();
        if (!string.IsNullOrEmpty(extension) &&
            candidate.EndsWith(extension, StringComparison.OrdinalIgnoreCase))
        {
            candidate = candidate[..^extension.Length];
        }

        var cleanedBase = SanitizeDisplayBaseName(candidate);
        if (!string.IsNullOrEmpty(extension) &&
            cleanedBase.EndsWith(extension, StringComparison.OrdinalIgnoreCase))
        {
            cleanedBase = SanitizeDisplayBaseName(cleanedBase[..^extension.Length]);
        }

        if (string.IsNullOrEmpty(cleanedBase))
        {
            cleanedBase = SanitizeDisplayBaseName(originalBase);
            if (string.IsNullOrEmpty(cleanedBase))
            {
                cleanedBase = "attachment";
            }
        }

        if (cleanedBase.Length > maxBaseLength)
        {
            cleanedBase = cleanedBase[..maxBaseLength].TrimEnd(' ', '.');
            if (string.IsNullOrEmpty(cleanedBase))
            {
                cleanedBase = "attachment";
            }
        }

        return $"{cleanedBase}{extension}";
    }

    private static (string BaseName, string Extension) SplitFileName(string fileName)
    {
        var trimmed = fileName.Trim();
        var lastDot = trimmed.LastIndexOf('.');
        if (lastDot > 0 && lastDot < trimmed.Length - 1)
        {
            var ext = trimmed[lastDot..];
            if (ValidExtensionRegex.IsMatch(ext))
            {
                return (trimmed[..lastDot], ext);
            }
        }

        return (trimmed, string.Empty);
    }

    private static string SanitizeDisplayBaseName(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
        var s = Regex.Replace(raw, @"\.{2,}", " ");
        s = IllegalDisplayCharsRegex.Replace(s, " ");
        s = DangerousExtensionSegmentRegex.Replace(s, string.Empty);
        s = Regex.Replace(s, @"\s+", " ");
        return s.Trim(' ', '.');
    }

    public static void EnqueueAttachmentChunks(
        IInteropPublisher publisher,
        Guid patientId,
        string tenantId,
        string facilityId,
        FacilityType targetFacilityType,
        string facilityTypeString,
        Guid conversationId,
        Guid? messageId,
        PatientMessageAttachment attachment,
        byte[] plaintextBytes)
    {
        if (plaintextBytes.Length == 0)
        {
            return;
        }

        var maxChunk = CommsAttachmentTransferLimits.MaxChunkRawBytes;
        var totalChunks = (plaintextBytes.Length + maxChunk - 1) / maxChunk;
        var from = Party.ForPatient(patientId.ToString());
        var to = Party.ForFacility(tenantId, facilityId, targetFacilityType, InteropServices.Comms);

        for (var chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++)
        {
            var offset = chunkIndex * maxChunk;
            var count = Math.Min(maxChunk, plaintextBytes.Length - offset);
            var base64 = Convert.ToBase64String(plaintextBytes, offset, count);

            var chunkPayload = new CommsAttachmentChunkPayload(
                AttachmentKey: attachment.StorageKey,
                ConversationId: conversationId,
                MessageId: messageId,
                TenantId: tenantId,
                FacilityId: facilityId,
                FacilityType: facilityTypeString,
                PatientId: patientId,
                FileName: attachment.FileName,
                ContentType: attachment.ContentType,
                TotalSizeBytes: plaintextBytes.Length,
                HashSha256: attachment.HashSha256,
                ChunkIndex: chunkIndex,
                TotalChunks: totalChunks,
                ContentBase64: base64);

            publisher.Enqueue(
                InteropTypes.CommsAttachmentChunk,
                from,
                to,
                conversationId,
                chunkPayload);
        }
    }
}
