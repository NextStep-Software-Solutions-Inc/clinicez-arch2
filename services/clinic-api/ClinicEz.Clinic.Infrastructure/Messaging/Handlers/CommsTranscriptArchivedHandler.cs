using System;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Messaging.Handlers;

/// <summary>
/// Ingests <c>comms.transcript.archived</c> events into the addressed clinic's chart.
/// Creates a Verified ClinicRecordAttachment and writes a WORM audit entry.
/// </summary>
public sealed class CommsTranscriptArchivedHandler : IInteropHandler<CommsTranscriptArchivedPayload>
{
    private readonly ApplicationDbContext _db;
    private readonly ClinicRecipientResolver _recipient;
    private readonly ILogger<CommsTranscriptArchivedHandler> _logger;
    private readonly IClinicEncryptionService? _encryption;
    private readonly IClinicStorageService? _storage;

    public CommsTranscriptArchivedHandler(
        ApplicationDbContext db,
        ClinicRecipientResolver recipient,
        ILogger<CommsTranscriptArchivedHandler> logger,
        IClinicEncryptionService? encryption = null,
        IClinicStorageService? storage = null)
    {
        _db = db;
        _recipient = recipient;
        _logger = logger;
        _encryption = encryption;
        _storage = storage;
    }

    public async Task HandleAsync(CommsTranscriptArchivedPayload message, InteropMessageContext context, CancellationToken ct)
    {
        var clinic = await _recipient.ResolveAsync(context, ct);
        if (clinic == null) return;

        _logger.LogInformation(
            "[CommsTranscriptArchivedHandler] Ingesting transcript for Conversation {ConversationId} (Patient: {PatientId}, SHA256: {Sha256}) into Clinic {ClinicId}",
            message.ConversationId, message.PatientId, message.TranscriptSha256, clinic.ClinicId);

        var patient = await _db.Patients
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(p => !p.IsDeleted && p.ClinicId == clinic.ClinicId && (p.CloudPatientId == message.PatientId || p.Id == message.PatientId), ct);

        var resolvedPatientId = patient?.Id ?? message.PatientId;

        var effectiveTenantId = !string.IsNullOrWhiteSpace(clinic.TenantId)
            ? clinic.TenantId.Trim()
            : message.TenantId.Trim();
        var fileName = $"transcript-{message.ConversationId}.json";
        var notes = $"Transcript SHA-256: {message.TranscriptSha256}; Disposition: {message.TriageDisposition}; Messages: {message.PublicMessageCount}/{message.TotalMessageCount}";
        var title = string.IsNullOrWhiteSpace(message.Title) ? "Communication Transcript" : message.Title.Trim();
        var actorName = message.ClosedByStaffName ?? "Comms Triage";
        var contentBytes = Encoding.UTF8.GetBytes(message.TranscriptJson);

        var deterministicStorageKey = $"tenants/{effectiveTenantId}/clinics/{clinic.ClinicId}/transcripts/{message.ConversationId}.cez";

        var existing = await _db.RecordAttachments
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(
                a => !a.IsDeleted
                     && a.ClinicId == clinic.ClinicId
                     && a.RecordType == "CommunicationTranscript"
                     && (a.StorageUri == deterministicStorageKey || a.FileName == fileName),
                ct);

        if (existing != null
            && !string.IsNullOrWhiteSpace(existing.EncryptionIvBase64)
            && !string.IsNullOrWhiteSpace(existing.EncryptionTagBase64)
            && !string.IsNullOrWhiteSpace(existing.WrappedKeyJson)
            && !string.IsNullOrWhiteSpace(existing.Notes)
            && existing.Notes.Contains($"Transcript SHA-256: {message.TranscriptSha256}", StringComparison.OrdinalIgnoreCase))
        {
            _logger.LogInformation(
                "[CommsTranscriptArchivedHandler] Transcript for Conversation {ConversationId} already archived with valid encryption metadata (Attachment {AttachmentId}). Skipping duplicate.",
                message.ConversationId, existing.Id);
            return;
        }

        string storageUri;
        string encryptionAlgorithm;
        string? encryptionKeyId = null;
        string? encryptionIvBase64 = null;
        string? encryptionTagBase64 = null;
        long? encryptedSizeBytes = null;
        string? encryptedHash;
        string? wrappedKeyJson = null;

        if (_encryption != null && _storage != null)
        {
            var encrypted = await _encryption.EncryptAsync(contentBytes, effectiveTenantId, clinic.ClinicId, ct);
            await _storage.SaveEncryptedFileAsync(deterministicStorageKey, encrypted.Ciphertext, ct);
            storageUri = deterministicStorageKey;
            encryptionAlgorithm = encrypted.EncryptionAlgorithm;
            encryptionKeyId = "cmk-v1";
            encryptionIvBase64 = encrypted.IvBase64;
            encryptionTagBase64 = encrypted.TagBase64;
            encryptedSizeBytes = encrypted.EncryptedSizeBytes;
            encryptedHash = encrypted.EncryptedHash;
            wrappedKeyJson = encrypted.WrappedKeyJson;
        }
        else
        {
            // Cryptographic encryption at rest fallback using AES-256-GCM
            var key = SHA256.HashData(Encoding.UTF8.GetBytes($"{effectiveTenantId}:{clinic.ClinicId}:transcript-protection"));
            try
            {
                var nonce = new byte[12];
                RandomNumberGenerator.Fill(nonce);
                var ciphertext = new byte[contentBytes.Length];
                var tag = new byte[16];
                using (var aesGcm = new AesGcm(key, 16))
                {
                    aesGcm.Encrypt(nonce, contentBytes, ciphertext, tag);
                }
                var payload = new byte[12 + 16 + ciphertext.Length];
                Buffer.BlockCopy(nonce, 0, payload, 0, 12);
                Buffer.BlockCopy(tag, 0, payload, 12, 16);
                Buffer.BlockCopy(ciphertext, 0, payload, 28, ciphertext.Length);
                storageUri = $"encrypted:aes-256-gcm;base64,{Convert.ToBase64String(payload)}";
                encryptionAlgorithm = "AES-256-GCM";
                encryptedSizeBytes = ciphertext.Length;
                encryptedHash = message.TranscriptSha256;
            }
            finally
            {
                CryptographicOperations.ZeroMemory(key);
            }
        }

        var now = DateTime.UtcNow;
        RecordAttachment attachment;
        if (existing != null)
        {
            attachment = existing;
            attachment.TenantId = effectiveTenantId;
            attachment.PatientId = resolvedPatientId;
            attachment.Title = title;
            attachment.FileName = fileName;
            attachment.ContentType = "application/json";
            attachment.FileSizeBytes = contentBytes.Length;
            attachment.StorageUri = storageUri;
            attachment.DocumentDate = DateOnly.FromDateTime(message.ClosedAtUtc);
            attachment.Notes = notes;
            attachment.UploadedByStaffName = actorName;
            attachment.VerificationStatus = "Verified";
            attachment.VerifiedAt = now;
            attachment.EncryptionAlgorithm = encryptionAlgorithm;
            attachment.EncryptionKeyId = encryptionKeyId;
            attachment.EncryptionIvBase64 = encryptionIvBase64;
            attachment.EncryptionTagBase64 = encryptionTagBase64;
            attachment.EncryptedSizeBytes = encryptedSizeBytes;
            attachment.EncryptedHash = encryptedHash;
            attachment.WrappedKeyJson = wrappedKeyJson;
            attachment.UpdatedAt = now;
            attachment.UpdatedBy = "System:CommsTranscriptArchived";
        }
        else
        {
            attachment = new RecordAttachment
            {
                TenantId = effectiveTenantId,
                ClinicId = clinic.ClinicId,
                PatientId = resolvedPatientId,
                RecordType = "CommunicationTranscript",
                Title = title,
                FileName = fileName,
                ContentType = "application/json",
                FileSizeBytes = contentBytes.Length,
                StorageUri = storageUri,
                DocumentDate = DateOnly.FromDateTime(message.ClosedAtUtc),
                Notes = notes,
                UploadedByStaffName = actorName,
                VerificationStatus = "Verified",
                VerifiedAt = now,
                EncryptionAlgorithm = encryptionAlgorithm,
                EncryptionKeyId = encryptionKeyId,
                EncryptionIvBase64 = encryptionIvBase64,
                EncryptionTagBase64 = encryptionTagBase64,
                EncryptedSizeBytes = encryptedSizeBytes,
                EncryptedHash = encryptedHash,
                WrappedKeyJson = wrappedKeyJson,
                CreatedAt = now,
                CreatedBy = "System:CommsTranscriptArchived"
            };

            _db.RecordAttachments.Add(attachment);
        }

        var audit = new AuditEntry
        {
            TenantId = effectiveTenantId,
            ClinicId = clinic.ClinicId,
            Timestamp = now,
            Category = ClinicAuditCategories.Clinical,
            Severity = ClinicAuditSeverities.Routine,
            Action = "comms.transcript.archived",
            ActorName = actorName,
            ActorRole = "System",
            TargetEntityType = "RecordAttachment",
            TargetEntityId = attachment.Id.ToString(),
            PatientId = resolvedPatientId,
            Outcome = ClinicAuditOutcomes.Success,
            Description = $"Archived communication transcript for conversation {message.ConversationId} with SHA256: {message.TranscriptSha256}",
            MetadataJson = JsonSerializer.Serialize(new
            {
                message.ConversationId,
                message.TranscriptSha256,
                message.Category,
                message.TriageDisposition,
                message.DeclineReasonCode,
                message.TotalMessageCount,
                message.PublicMessageCount
            }, InteropJson.Options)
        };

        _db.AuditEntries.Add(audit);

        await _db.SaveChangesAsync(ct);
    }
}
