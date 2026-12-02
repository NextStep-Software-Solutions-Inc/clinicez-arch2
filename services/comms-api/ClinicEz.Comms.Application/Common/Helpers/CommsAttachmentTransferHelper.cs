using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Application.Models;
using ClinicEz.Comms.Domain.Entities;
using ClinicEz.Comms.Domain.Enums;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Security;

namespace ClinicEz.Comms.Application.Common.Helpers;

public static class CommsAttachmentTransferHelper
{
    /// <summary>
    /// Encrypts a single inbound staging chunk under the designated tenant and clinic's CMK,
    /// binds <paramref name="attachmentKey"/> and <paramref name="chunkIndex"/> inside the AEAD payload,
    /// frames it in a <see cref="SealedChunkEnvelope"/>, and stores it strictly within that clinic's partition.
    /// </summary>
    public static async Task SealAndSaveChunkAsync(
        ICommsStorageService storage,
        IAttachmentCryptoService crypto,
        string tenantId,
        string facilityId,
        string attachmentKey,
        int chunkIndex,
        byte[] plaintextChunk,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(storage);
        ArgumentNullException.ThrowIfNull(crypto);
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        ArgumentException.ThrowIfNullOrWhiteSpace(facilityId);
        ArgumentException.ThrowIfNullOrWhiteSpace(attachmentKey);
        ArgumentNullException.ThrowIfNull(plaintextChunk);

        var innerPayload = SealedChunkEnvelope.BuildInnerPayload(attachmentKey, chunkIndex, plaintextChunk);
        var encrypted = await crypto.EncryptAsync(innerPayload, tenantId, facilityId, ct);
        var sealedBytes = SealedChunkEnvelope.Pack(
            encrypted.Metadata.Algorithm,
            encrypted.Metadata.KeyId,
            encrypted.Metadata.IvBase64,
            encrypted.Metadata.TagBase64,
            encrypted.Metadata.WrappedKeyJson,
            encrypted.Ciphertext);

        await storage.SaveChunkAsync(tenantId, facilityId, attachmentKey, chunkIndex, sealedBytes, ct);
    }

    /// <summary>
    /// Reads, unseals, decrypts, and verifies all <paramref name="totalChunks"/> staged chunks for the
    /// designated tenant and clinic, reassembling the plaintext in memory. Returns null if any chunk is
    /// missing, corrupted, belongs to a different attachment/clinic/index, or fails AEAD authentication.
    /// </summary>
    public static async Task<byte[]?> TryReadAndDecryptChunksAsync(
        ICommsStorageService storage,
        IAttachmentCryptoService crypto,
        string tenantId,
        string facilityId,
        string attachmentKey,
        int totalChunks,
        CancellationToken ct,
        int? inMemoryChunkIndex = null,
        byte[]? inMemoryPlaintext = null)
    {
        if (totalChunks <= 0)
        {
            return null;
        }

        using var assembled = new MemoryStream();
        for (var i = 0; i < totalChunks; i++)
        {
            if (inMemoryChunkIndex == i && inMemoryPlaintext != null)
            {
                await assembled.WriteAsync(inMemoryPlaintext, ct);
                continue;
            }

            var sealedChunk = await storage.ReadChunkAsync(tenantId, facilityId, attachmentKey, i, ct);
            if (sealedChunk == null || sealedChunk.Length == 0)
            {
                return null;
            }

            if (!SealedChunkEnvelope.TryUnseal(sealedChunk, out var parts))
            {
                return null;
            }

            byte[] innerPayload;
            try
            {
                var metadata = new AttachmentCryptoMetadata(
                    Algorithm: parts.Algorithm,
                    KeyId: parts.KeyId ?? string.Empty,
                    IvBase64: parts.IvBase64,
                    TagBase64: parts.TagBase64,
                    WrappedKeyJson: parts.WrappedKeyJson);

                innerPayload = await crypto.DecryptAsync(parts.Ciphertext, metadata, tenantId, facilityId, ct);
            }
            catch (CryptographicException)
            {
                return null;
            }

            if (!SealedChunkEnvelope.TryExtractInnerPayload(innerPayload, attachmentKey, i, out var chunkPlaintext))
            {
                return null;
            }

            await assembled.WriteAsync(chunkPlaintext, ct);
        }

        return assembled.ToArray();
    }

    public static async Task<bool> TryMaterializeFromStagedChunksAsync(
        MessageAttachment attachment,
        string attachmentKey,
        int maxProbeChunks,
        ICommsStorageService? storage,
        IAttachmentCryptoService? crypto,
        CancellationToken ct)
    {
        if (storage == null ||
            crypto == null ||
            string.IsNullOrWhiteSpace(attachmentKey) ||
            string.IsNullOrWhiteSpace(attachment.TenantId) ||
            string.IsNullOrWhiteSpace(attachment.FacilityId))
        {
            return false;
        }

        var stagedIndices = await storage.ListChunkIndicesAsync(
            attachment.TenantId,
            attachment.FacilityId,
            attachmentKey,
            ct);

        if (stagedIndices.Count == 0)
        {
            return false;
        }

        var maxContiguous = 0;
        foreach (var idx in stagedIndices)
        {
            if (idx == maxContiguous)
            {
                maxContiguous++;
                if (maxProbeChunks > 0 && maxContiguous >= maxProbeChunks)
                {
                    break;
                }
            }
            else if (idx > maxContiguous)
            {
                break;
            }
        }

        if (maxContiguous == 0)
        {
            return false;
        }

        // Probe descending so multi-chunk staged files assemble completely before single-chunk subsets.
        for (var totalChunks = maxContiguous; totalChunks >= 1; totalChunks--)
        {
            var assembled = await TryReadAndDecryptChunksAsync(
                storage,
                crypto,
                attachment.TenantId,
                attachment.FacilityId,
                attachmentKey,
                totalChunks,
                ct);

            if (assembled == null)
            {
                continue;
            }

            if (assembled.Length == 0 ||
                (attachment.OriginalSizeBytes > 0 && assembled.Length != attachment.OriginalSizeBytes))
            {
                continue;
            }

            var actualHash = Convert.ToHexString(SHA256.HashData(assembled)).ToLowerInvariant();
            if (!string.IsNullOrWhiteSpace(attachment.SHA256Checksum) &&
                !string.Equals(actualHash, attachment.SHA256Checksum.Trim(), StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            await EncryptAndSaveAsync(attachment, assembled, actualHash, storage, crypto, ct);
            await storage.DeleteChunksAsync(attachment.TenantId, attachment.FacilityId, attachmentKey, totalChunks, ct);
            return true;
        }

        return false;
    }

    public static async Task EncryptAndSaveAsync(
        MessageAttachment attachment,
        byte[] plaintextBytes,
        string actualHash,
        ICommsStorageService storage,
        IAttachmentCryptoService crypto,
        CancellationToken ct)
    {
        var encrypted = await crypto.EncryptAsync(plaintextBytes, attachment.TenantId, attachment.FacilityId, ct);
        var storagePath = await storage.SaveEncryptedAttachmentAsync(
            attachment.TenantId,
            attachment.FacilityId,
            attachment.Id,
            encrypted.Ciphertext,
            ct);

        attachment.StoragePath = storagePath;
        attachment.SanitizedSizeBytes = plaintextBytes.Length;
        attachment.SHA256Checksum = actualHash;
        attachment.EncryptionAlgorithm = encrypted.Metadata.Algorithm;
        attachment.EncryptionKeyId = encrypted.Metadata.KeyId;
        attachment.EncryptionIvBase64 = encrypted.Metadata.IvBase64;
        attachment.EncryptionTagBase64 = encrypted.Metadata.TagBase64;
        attachment.WrappedKeyJson = encrypted.Metadata.WrappedKeyJson;
        attachment.Status = AttachmentStatus.Clean;
        attachment.ScannedAtUtc = DateTime.UtcNow;
    }

    public static async Task EnqueueAttachmentChunksToPatientAsync(
        IInteropPublisher publisher,
        ICommsStorageService? storage,
        IAttachmentCryptoService? crypto,
        Conversation conversation,
        Message message,
        MessageAttachment attachment,
        CancellationToken ct,
        string? facilityType = null)
    {
        if (storage == null ||
            crypto == null ||
            conversation.IsLocalOnly ||
            conversation.Scope != ConversationScope.PatientFacility ||
            conversation.PatientId is not { } patientId ||
            patientId == Guid.Empty ||
            message.Visibility != MessageVisibility.Public ||
            string.IsNullOrWhiteSpace(attachment.StoragePath) ||
            string.IsNullOrWhiteSpace(attachment.EncryptionIvBase64) ||
            string.IsNullOrWhiteSpace(attachment.EncryptionTagBase64) ||
            string.IsNullOrWhiteSpace(attachment.WrappedKeyJson))
        {
            return;
        }

        var ciphertext = await storage.ReadEncryptedAttachmentAsync(attachment.StoragePath, ct);
        if (ciphertext == null || ciphertext.Length == 0)
        {
            return;
        }

        var metadata = new AttachmentCryptoMetadata(
            attachment.EncryptionAlgorithm,
            attachment.EncryptionKeyId,
            attachment.EncryptionIvBase64,
            attachment.EncryptionTagBase64,
            attachment.WrappedKeyJson);

        var plaintext = await crypto.DecryptAsync(ciphertext, metadata, attachment.TenantId, attachment.FacilityId, ct);
        if (plaintext.Length == 0)
        {
            return;
        }

        var fType = CommsPatientReplicationHelper.ResolveFacilityType(facilityType);
        var from = Party.ForFacility(conversation.TenantId, conversation.FacilityId, fType, service: InteropServices.Comms);
        var to = Party.ForPatient(patientId.ToString());

        var maxChunk = CommsAttachmentTransferLimits.MaxChunkRawBytes;
        var totalChunks = (plaintext.Length + maxChunk - 1) / maxChunk;

        for (var chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++)
        {
            var offset = chunkIndex * maxChunk;
            var count = Math.Min(maxChunk, plaintext.Length - offset);
            var base64 = Convert.ToBase64String(plaintext, offset, count);

            var chunkPayload = new CommsAttachmentChunkPayload(
                AttachmentKey: attachment.StoragePath,
                ConversationId: conversation.Id,
                MessageId: message.Id,
                TenantId: conversation.TenantId,
                FacilityId: conversation.FacilityId,
                FacilityType: fType.ToString(),
                PatientId: patientId,
                FileName: attachment.SafeFileName,
                ContentType: attachment.ContentType,
                TotalSizeBytes: plaintext.Length,
                HashSha256: attachment.SHA256Checksum,
                ChunkIndex: chunkIndex,
                TotalChunks: totalChunks,
                ContentBase64: base64);

            publisher.Enqueue(
                InteropTypes.CommsAttachmentChunk,
                from,
                to,
                conversation.Id,
                chunkPayload);
        }
    }

    private static readonly Regex ValidExtensionRegex =
        new(@"^\.[A-Za-z0-9]{1,10}$", RegexOptions.Compiled);

    private static readonly Regex IllegalDisplayCharsRegex =
        new(@"[\\/:*?""<>|\x00-\x1F\x7F]+", RegexOptions.Compiled);

    /// <summary>
    /// Sanitizes an inbound attachment display filename while preserving spaces and
    /// readable punctuation and capping total length (120 chars for SafeFileName)
    /// without truncating the file extension.
    /// </summary>
    public static string SanitizeInboundFileName(string? fileName, int maxLength = 120)
    {
        var trimmed = (fileName ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(trimmed))
        {
            return "attachment";
        }

        var extension = string.Empty;
        var baseName = trimmed;
        var lastDot = trimmed.LastIndexOf('.');
        if (lastDot > 0 && lastDot < trimmed.Length - 1)
        {
            var candidateExt = trimmed[lastDot..];
            if (ValidExtensionRegex.IsMatch(candidateExt))
            {
                extension = candidateExt;
                baseName = trimmed[..lastDot];
            }
        }

        var cleanedBase = Regex.Replace(baseName, @"\.{2,}", " ");
        cleanedBase = IllegalDisplayCharsRegex.Replace(cleanedBase, " ");
        cleanedBase = Regex.Replace(cleanedBase, @"\s+", " ").Trim(' ', '.');
        if (string.IsNullOrEmpty(cleanedBase))
        {
            cleanedBase = "attachment";
        }

        var safeMaxLength = Math.Max(extension.Length + 1, maxLength);
        var maxBaseLength = Math.Max(1, safeMaxLength - extension.Length);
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

    public static ConversationDto MapConversationDto(
        Conversation c,
        string? lastMessageSenderId = null,
        int unreadCount = 0) => new(
        c.Id,
        c.TenantId,
        c.FacilityId,
        c.BranchId,
        c.Scope,
        c.Kind,
        c.Title,
        c.ContextType,
        c.ContextId,
        c.Category,
        c.Status,
        c.TriageDisposition,
        c.DeclineReasonCode,
        c.AssignedStaffId,
        c.AssignedStaffName,
        c.Priority,
        c.IsEmergencyConfirmed,
        c.IsLocalOnly,
        c.ReopenCount,
        c.HomeCellId,
        c.LastMessageAtUtc,
        c.LastMessageSnippet,
        c.MessageCount,
        c.LastSeq,
        c.CreatedAtUtc,
        c.CreatedBy,
        c.ClosedAtUtc,
        c.ClosedBy,
        c.Participants.Select(p => new ParticipantDto(
            p.Id, p.ConversationId, p.TenantId, p.ParticipantType, p.ParticipantId,
            p.DisplayName, p.Role, p.JoinedAtUtc, p.LeftAtUtc, p.LastReadMessageId,
            p.LastReadAtUtc, p.IsMuted)).ToList(),
        c.PatientId,
        c.SubmittingAccountId,
        c.Relationship,
        c.GrantId,
        c.GrantWindowEndUtc,
        c.IsOffHoursSubmission,
        c.TriageDueAtUtc,
        c.TriagedAtUtc,
        c.TriagedByStaffId,
        c.TriagedByStaffName,
        c.IdleDeadlineUtc,
        c.SlaBreached,
        c.SupervisorAlertedAtUtc,
        unreadCount,
        lastMessageSenderId);
}
