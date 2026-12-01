using System;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Application.Models;
using ClinicEz.Comms.Domain.Entities;
using ClinicEz.Comms.Domain.Enums;
using ClinicEz.Shared.Exceptions;
using MediatR;

namespace ClinicEz.Comms.Application.Features.Attachments.Commands;

public sealed record UploadAttachmentCommand(
    Stream ContentStream,
    string FileName,
    string ContentType,
    long FileSizeBytes,
    string TenantId,
    string FacilityId,
    string? Category = null) : IRequest<CommsAttachmentDto>;

public sealed class UploadAttachmentCommandHandler : IRequestHandler<UploadAttachmentCommand, CommsAttachmentDto>
{
    public const long MaxImageSizeBytes = 5 * 1024 * 1024;    // 5 MB max for clinical images
    public const long MaxAudioSizeBytes = 5 * 1024 * 1024;    // 5 MB max for voice messages
    public const long MaxDocumentSizeBytes = 10 * 1024 * 1024; // 10 MB max for PDF documents

    private readonly ICommsDbContext _db;
    private readonly IAttachmentPipeline _pipeline;
    private readonly ICommsStorageService _storage;
    private readonly IAttachmentCryptoService? _crypto;

    public UploadAttachmentCommandHandler(
        ICommsDbContext db,
        IAttachmentPipeline pipeline,
        ICommsStorageService storage,
        IAttachmentCryptoService? crypto = null)
    {
        _db = db;
        _pipeline = pipeline;
        _storage = storage;
        _crypto = crypto;
    }

    public static long ResolveMaxSizeBytes(string? category, string? contentType)
    {
        var cat = category?.Trim().ToLowerInvariant();
        if (cat == "image") return MaxImageSizeBytes;
        if (cat == "audio") return MaxAudioSizeBytes;
        if (cat == "document") return MaxDocumentSizeBytes;

        var mime = contentType?.Trim().ToLowerInvariant() ?? string.Empty;
        if (mime.StartsWith("image/", StringComparison.Ordinal)) return MaxImageSizeBytes;
        if (mime.StartsWith("audio/", StringComparison.Ordinal)) return MaxAudioSizeBytes;
        return MaxDocumentSizeBytes;
    }

    public async Task<CommsAttachmentDto> Handle(UploadAttachmentCommand request, CancellationToken ct)
    {
        var effectiveLength = request.ContentStream.CanSeek
            ? Math.Max(request.FileSizeBytes, request.ContentStream.Length)
            : request.FileSizeBytes;

        if (effectiveLength <= 0)
        {
            throw new ValidationException("Attachment file cannot be empty.");
        }

        if (effectiveLength > MaxDocumentSizeBytes)
        {
            throw new ValidationException("Attachment exceeds maximum allowed size of 10MB.");
        }

        var declaredCap = ResolveMaxSizeBytes(request.Category, request.ContentType);
        if (effectiveLength > declaredCap)
        {
            var capMb = declaredCap / (1024 * 1024);
            var label = string.Equals(request.Category, "audio", StringComparison.OrdinalIgnoreCase)
                ? "Voice recording"
                : string.Equals(request.Category, "image", StringComparison.OrdinalIgnoreCase)
                    ? "Image attachment"
                    : "Attachment";
            throw new ValidationException($"{label} exceeds maximum allowed size of {capMb} MB.");
        }

        var processResult = await _pipeline.ProcessAsync(
            request.ContentStream,
            request.FileName,
            request.ContentType,
            ct);

        if (processResult.IsClean)
        {
            var verifiedCap = ResolveMaxSizeBytes(request.Category, processResult.ContentType);
            var actualSize = Math.Max(effectiveLength, processResult.SanitizedBytes.LongLength);
            if (actualSize > verifiedCap)
            {
                var capMb = verifiedCap / (1024 * 1024);
                var label = processResult.ContentType.StartsWith("audio/", StringComparison.OrdinalIgnoreCase)
                    ? "Voice recording"
                    : processResult.ContentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase)
                        ? "Image attachment"
                        : "Attachment";
                throw new ValidationException($"{label} exceeds maximum allowed size of {capMb} MB.");
            }
        }

        if (!string.IsNullOrWhiteSpace(request.Category))
        {
            var normalizedCategory = request.Category.Trim().ToLowerInvariant();
            if (normalizedCategory is not ("image" or "document" or "audio"))
            {
                throw new ValidationException("Invalid attachment category. Supported categories: image, document, audio.");
            }

            if (!processResult.IsClean)
            {
                throw new ValidationException(processResult.QuarantineReason ?? "Unsupported or unsafe attachment file.");
            }

            var ctLower = processResult.ContentType.ToLowerInvariant();
            var matchesCategory = normalizedCategory switch
            {
                "image" => ctLower is "image/png" or "image/jpeg" or "image/webp",
                "document" => ctLower is "application/pdf"
                    or "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    or "application/msword"
                    or "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    or "application/vnd.ms-excel"
                    or "text/csv"
                    or "text/plain",
                "audio" => ctLower is "audio/webm" or "audio/ogg" or "audio/wav" or "audio/mp4" or "audio/mpeg",
                _ => false
            };

            if (!matchesCategory)
            {
                var expectedDesc = normalizedCategory switch
                {
                    "image" => "a supported image (PNG, JPG, WebP)",
                    "document" => "a supported document (PDF, DOCX, DOC, XLSX, XLS, CSV, TXT)",
                    "audio" => "a supported voice recording (WebM, OGG, WAV, M4A, MP3)",
                    _ => "a supported file"
                };
                throw new ValidationException($"Uploaded file does not match the selected attachment type. Please choose {expectedDesc}.");
            }
        }

        var attachmentId = Guid.NewGuid();
        var attachment = new MessageAttachment
        {
            Id = attachmentId,
            TenantId = request.TenantId,
            FacilityId = request.FacilityId,
            OriginalFileName = request.FileName,
            SafeFileName = processResult.SafeFileName,
            ContentType = processResult.ContentType,
            OriginalSizeBytes = request.FileSizeBytes,
            SanitizedSizeBytes = processResult.SanitizedBytes.Length,
            SHA256Checksum = processResult.Sha256Hash,
            StrippedExif = processResult.StrippedExif,
            CreatedAtUtc = DateTime.UtcNow,
            ScannedAtUtc = DateTime.UtcNow
        };

        if (!processResult.IsClean)
        {
            attachment.Status = AttachmentStatus.Quarantined;
            attachment.QuarantineReason = processResult.QuarantineReason ?? "Security violation detected.";
            attachment.StoragePath = string.Empty;
        }
        else
        {
            attachment.Status = AttachmentStatus.Clean;

            if (_crypto != null)
            {
                var encrypted = await _crypto.EncryptAsync(
                    processResult.SanitizedBytes,
                    request.TenantId,
                    request.FacilityId,
                    ct);
                var storagePath = await _storage.SaveEncryptedAttachmentAsync(
                    request.TenantId,
                    request.FacilityId,
                    attachmentId,
                    encrypted.Ciphertext,
                    ct);

                attachment.StoragePath = storagePath;
                attachment.EncryptionAlgorithm = encrypted.Metadata.Algorithm;
                attachment.EncryptionKeyId = encrypted.Metadata.KeyId;
                attachment.EncryptionIvBase64 = encrypted.Metadata.IvBase64;
                attachment.EncryptionTagBase64 = encrypted.Metadata.TagBase64;
                attachment.WrappedKeyJson = encrypted.Metadata.WrappedKeyJson;
            }
            else
            {
                // Generate ephemeral DEK and encrypt with AES-256-GCM
                var dek = RandomNumberGenerator.GetBytes(32);
                var iv = RandomNumberGenerator.GetBytes(12);
                var ciphertext = new byte[processResult.SanitizedBytes.Length];
                var tag = new byte[16];

                using (var aesGcm = new AesGcm(dek, 16))
                {
                    aesGcm.Encrypt(iv, processResult.SanitizedBytes, ciphertext, tag);
                }

                // Save encrypted ciphertext
                var storagePath = await _storage.SaveEncryptedAttachmentAsync(
                    request.TenantId,
                    request.FacilityId,
                    attachmentId,
                    ciphertext,
                    ct);

                attachment.StoragePath = storagePath;
                attachment.EncryptionIvBase64 = Convert.ToBase64String(iv);
                attachment.EncryptionTagBase64 = Convert.ToBase64String(tag);
                attachment.WrappedKeyJson = Convert.ToBase64String(dek); // Mock wrap for test/local
            }
        }

        _db.MessageAttachments.Add(attachment);
        await _db.SaveChangesAsync(ct);

        return new CommsAttachmentDto(
            attachment.Id,
            attachment.StoragePath,
            attachment.SafeFileName,
            attachment.ContentType,
            attachment.SanitizedSizeBytes,
            attachment.SHA256Checksum,
            attachment.Status,
            attachment.QuarantineReason,
            attachment.StrippedExif);
    }
}
