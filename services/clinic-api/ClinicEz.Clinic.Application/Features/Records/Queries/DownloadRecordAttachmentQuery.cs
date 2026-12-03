using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using MediatR;

namespace ClinicEz.Clinic.Application.Features.Records.Queries;

public sealed record DownloadRecordAttachmentResult(
    byte[] FileBytes,
    string ContentType,
    string FileName,
    string? ExternalRedirectUrl = null
);

public sealed record DownloadRecordAttachmentQuery(Guid AttachmentId) : IRequest<DownloadRecordAttachmentResult?>;

public sealed class DownloadRecordAttachmentQueryHandler : IRequestHandler<DownloadRecordAttachmentQuery, DownloadRecordAttachmentResult?>
{
    public const string InlineAesGcmStoragePrefix = "encrypted:aes-256-gcm;base64,";

    private static readonly System.Collections.Generic.HashSet<string> AllowedLegacyExternalHosts =
        new(StringComparer.OrdinalIgnoreCase)
        {
            "clinicezstorage.blob.core.windows.net",
            "clinicez.blob.core.windows.net",
            "drive.google.com",
            "docs.google.com",
            "lh3.googleusercontent.com"
        };

    private readonly IRepository<RecordAttachment> _attachmentRepo;
    private readonly IClinicContext _clinicContext;
    private readonly IClinicEncryptionService _encryptionService;
    private readonly IClinicStorageService _storageService;

    public DownloadRecordAttachmentQueryHandler(
        IRepository<RecordAttachment> attachmentRepo,
        IClinicContext clinicContext,
        IClinicEncryptionService encryptionService,
        IClinicStorageService storageService)
    {
        _attachmentRepo = attachmentRepo;
        _clinicContext = clinicContext;
        _encryptionService = encryptionService;
        _storageService = storageService;
    }

    public async Task<DownloadRecordAttachmentResult?> Handle(DownloadRecordAttachmentQuery request, CancellationToken ct)
    {
        var attachment = await _attachmentRepo.GetByIdAsync(request.AttachmentId, ct);
        if (attachment == null)
        {
            return null;
        }

        // Clinic isolation validation
        if (_clinicContext.ClinicId != Guid.Empty && attachment.ClinicId != _clinicContext.ClinicId)
        {
            return null;
        }

        var contentType = string.IsNullOrWhiteSpace(attachment.ContentType)
            ? "application/octet-stream"
            : attachment.ContentType;

        // Legacy external URL passthrough (EncryptionAlgorithm == "NONE" on allowlisted HTTPS hosts)
        if (IsAllowedLegacyExternalUrl(attachment.EncryptionAlgorithm, attachment.StorageUri))
        {
            return new DownloadRecordAttachmentResult(
                Array.Empty<byte>(),
                contentType,
                attachment.FileName,
                attachment.StorageUri.Trim()
            );
        }

        var tenantId = !string.IsNullOrWhiteSpace(attachment.TenantId)
            ? attachment.TenantId.Trim()
            : (!string.IsNullOrWhiteSpace(_clinicContext.TenantId) ? _clinicContext.TenantId.Trim() : "default");
        var clinicId = attachment.ClinicId != Guid.Empty ? attachment.ClinicId : _clinicContext.ClinicId;

        // Inline AES-256-GCM encrypted payload (fallback transcript storage format)
        if (!string.IsNullOrWhiteSpace(attachment.StorageUri) &&
            attachment.StorageUri.StartsWith(InlineAesGcmStoragePrefix, StringComparison.Ordinal))
        {
            var inlinePlaintext = DecryptInlineAesGcmPayload(attachment.StorageUri, tenantId, clinicId);
            return new DownloadRecordAttachmentResult(
                inlinePlaintext,
                contentType,
                attachment.FileName
            );
        }

        // Check if file exists in storage
        var exists = await _storageService.FileExistsAsync(attachment.StorageUri, ct);
        if (!exists)
        {
            return null;
        }

        var hasEnvelopeMetadata =
            !string.IsNullOrWhiteSpace(attachment.EncryptionIvBase64) &&
            !string.IsNullOrWhiteSpace(attachment.EncryptionTagBase64) &&
            !string.IsNullOrWhiteSpace(attachment.WrappedKeyJson);

        if (!hasEnvelopeMetadata && RequiresEnvelopeDecryption(attachment.EncryptionAlgorithm, attachment.StorageUri))
        {
            throw new ConflictException(
                "This encrypted attachment is missing its decryption key metadata and cannot be decrypted. Please re-archive or re-upload the document.");
        }

        var ciphertext = await _storageService.ReadEncryptedFileAsync(attachment.StorageUri, ct);

        byte[] plaintextBytes;
        // If encrypted with CMK envelope encryption, decrypt
        if (hasEnvelopeMetadata)
        {
            plaintextBytes = await _encryptionService.DecryptAsync(
                ciphertext,
                attachment.EncryptionIvBase64!,
                attachment.EncryptionTagBase64!,
                attachment.WrappedKeyJson!,
                tenantId,
                clinicId,
                ct);
        }
        else
        {
            // Plaintext fallback only for explicitly unencrypted legacy files (EncryptionAlgorithm == "NONE" / empty, non-.cez)
            plaintextBytes = ciphertext;
        }

        return new DownloadRecordAttachmentResult(
            plaintextBytes,
            contentType,
            attachment.FileName
        );
    }

    private static bool RequiresEnvelopeDecryption(string? encryptionAlgorithm, string? storageUri)
    {
        if (!string.IsNullOrWhiteSpace(storageUri) &&
            storageUri.Trim().EndsWith(".cez", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return !string.IsNullOrWhiteSpace(encryptionAlgorithm) &&
               !string.Equals(encryptionAlgorithm.Trim(), "NONE", StringComparison.OrdinalIgnoreCase);
    }

    private static byte[] DecryptInlineAesGcmPayload(string storageUri, string tenantId, Guid clinicId)
    {
        var base64 = storageUri[InlineAesGcmStoragePrefix.Length..];
        byte[] payload;
        try
        {
            payload = Convert.FromBase64String(base64);
        }
        catch (FormatException ex)
        {
            throw new ConflictException("Encrypted attachment payload is malformed and cannot be decrypted.", ex);
        }

        const int nonceLength = 12;
        const int tagLength = 16;
        if (payload.Length < nonceLength + tagLength)
        {
            throw new ConflictException("Encrypted attachment payload is truncated and cannot be decrypted.");
        }

        var nonce = payload.AsSpan(0, nonceLength);
        var tag = payload.AsSpan(nonceLength, tagLength);
        var ciphertext = payload.AsSpan(nonceLength + tagLength);
        var plaintext = new byte[ciphertext.Length];

        var key = SHA256.HashData(Encoding.UTF8.GetBytes($"{tenantId}:{clinicId}:transcript-protection"));
        try
        {
            using var aesGcm = new AesGcm(key, tagLength);
            aesGcm.Decrypt(nonce, ciphertext, tag, plaintext);
            return plaintext;
        }
        catch (CryptographicException ex)
        {
            throw new ConflictException("Encrypted attachment failed integrity verification and cannot be decrypted.", ex);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
        }
    }

    public static bool IsAllowedLegacyExternalUrl(string? encryptionAlgorithm, string? storageUri)
    {
        if (!string.Equals(encryptionAlgorithm, "NONE", StringComparison.OrdinalIgnoreCase) ||
            string.IsNullOrWhiteSpace(storageUri))
        {
            return false;
        }

        if (!Uri.TryCreate(storageUri.Trim(), UriKind.Absolute, out var uri))
        {
            return false;
        }

        return string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)
               && AllowedLegacyExternalHosts.Contains(uri.Host);
    }
}
