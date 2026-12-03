using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Security;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Amazon.S3;
using Amazon.S3.Model;
using ClinicEz.Comms.Api.Controllers;
using ClinicEz.Comms.Application.Common.Helpers;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Application.Features.Attachments.Commands;
using ClinicEz.Comms.Application.Features.Messages.Commands;
using ClinicEz.Comms.Application.Models;
using ClinicEz.Comms.Domain.Entities;
using ClinicEz.Comms.Domain.Enums;
using ClinicEz.Comms.Infrastructure.Messaging.Handlers;
using ClinicEz.Comms.Infrastructure.Security;
using ClinicEz.Comms.Infrastructure.Services;
using ClinicEz.Comms.Infrastructure.Storage;
using ClinicEz.Comms.Tests.Support;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Security;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicEz.Comms.Tests;

public sealed class CommsAttachmentStorageEncryptionTests : IDisposable
{
    private const string MasterSecretA = "primary-clinic-master-secret-key-at-least-32-chars!";
    private const string MasterSecretB = "rotated-clinic-master-secret-key-at-least-32-chars!";
    private readonly string _tempRoot;

    public CommsAttachmentStorageEncryptionTests()
    {
        _tempRoot = Path.Combine(Path.GetTempPath(), "clinicez-comms-enc-tests-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_tempRoot);
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempRoot))
        {
            try { Directory.Delete(_tempRoot, recursive: true); } catch { /* best-effort cleanup */ }
        }
    }

    private LocalCommsStorageService CreateLocalStorage(string? subDir = null)
    {
        var dir = string.IsNullOrWhiteSpace(subDir) ? _tempRoot : Path.Combine(_tempRoot, subDir);
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Storage:BasePath"] = dir })
            .Build();
        return new LocalCommsStorageService(config, NullLogger<LocalCommsStorageService>.Instance);
    }

    // =========================================================================
    // 1. KEY RING VALIDATION, ROTATION & LEGACY COMPATIBILITY
    // =========================================================================

    [Fact]
    public void KeyRing_MissingOrTooShortMasterSecret_FailsClosed()
    {
        var emptyConfig = new ConfigurationBuilder().Build();
        Assert.Throws<InvalidOperationException>(() => CommsEncryptionKeyRing.FromConfiguration(emptyConfig));

        var shortConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ClinicEncryption:MasterSecret"] = "too-short-secret"
            })
            .Build();
        Assert.Throws<InvalidOperationException>(() => CommsEncryptionKeyRing.FromConfiguration(shortConfig));
    }

    [Fact]
    public async Task KeyRing_RotationWithPreviousMasterSecrets_DecryptsOldAndEncryptsWithCurrent()
    {
        var tenantId = "tenant-stjude";
        var clinicId = Guid.NewGuid().ToString("D");
        var plaintext = Encoding.UTF8.GetBytes("Confidential chest X-ray diagnostic notes");

        // Encrypt with secret A
        var configA = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ClinicEncryption:MasterSecret"] = MasterSecretA
            })
            .Build();
        var cryptoA = AttachmentCryptoService.FromConfiguration(configA);
        var encOld = await cryptoA.EncryptAsync(plaintext, tenantId, clinicId);

        // Rotate to secret B, keeping A in PreviousMasterSecrets:0
        var configRotated = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ClinicEncryption:MasterSecret"] = MasterSecretB,
                ["ClinicEncryption:PreviousMasterSecrets:0"] = MasterSecretA
            })
            .Build();
        var cryptoRotated = AttachmentCryptoService.FromConfiguration(configRotated);

        // Old ciphertext remains readable
        var decryptedOld = await cryptoRotated.DecryptAsync(encOld.Ciphertext, encOld.Metadata, tenantId, clinicId);
        Assert.Equal(plaintext, decryptedOld);

        // New encryptions use new KeyId
        var encNew = await cryptoRotated.EncryptAsync(plaintext, tenantId, clinicId);
        Assert.NotEqual(encOld.Metadata.KeyId, encNew.Metadata.KeyId);

        // Removing secret A from PreviousMasterSecrets prevents decrypting old ciphertext
        var configBOnly = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ClinicEncryption:MasterSecret"] = MasterSecretB
            })
            .Build();
        var cryptoBOnly = AttachmentCryptoService.FromConfiguration(configBOnly);
        await Assert.ThrowsAsync<CryptographicException>(() =>
            cryptoBOnly.DecryptAsync(encOld.Ciphertext, encOld.Metadata, tenantId, clinicId));
    }

    [Fact]
    public async Task CryptoService_DecryptsLegacyCmkV1Attachments_ButRejectsRawUnwrappedDek()
    {
        var tenantId = "tenant-legacy";
        var facilityId = "clinic-legacy-1";
        var plaintext = Encoding.UTF8.GetBytes("Legacy pre-parity attachment bytes");

        // Simulate legacy comms HKDF derivation (salt=null, info="clinicez:cmk:v1:{tenant}:{facility}", kid="cmk-v1")
        var masterBytes = Encoding.UTF8.GetBytes(MasterSecretA);
        var legacyCmk = HKDF.DeriveKey(
            HashAlgorithmName.SHA256,
            masterBytes,
            32,
            null,
            Encoding.UTF8.GetBytes($"clinicez:cmk:v1:{tenantId}:{facilityId}"));

        var dek = RandomNumberGenerator.GetBytes(32);
        var iv = RandomNumberGenerator.GetBytes(12);
        var tag = new byte[16];
        var ciphertext = new byte[plaintext.Length];
        using (var aes = new AesGcm(dek, 16))
        {
            aes.Encrypt(iv, plaintext, ciphertext, tag);
        }

        var wrapIv = RandomNumberGenerator.GetBytes(12);
        var wrapTag = new byte[16];
        var wrappedDek = new byte[32];
        using (var wrapAes = new AesGcm(legacyCmk, 16))
        {
            wrapAes.Encrypt(wrapIv, dek, wrappedDek, wrapTag);
        }

        var legacyWrappedJson = JsonSerializer.Serialize(new
        {
            Alg = "AES-256-GCM",
            Kid = "cmk-v1",
            Iv = Convert.ToBase64String(wrapIv),
            Tag = Convert.ToBase64String(wrapTag),
            CipherText = Convert.ToBase64String(wrappedDek)
        });

        var crypto = new AttachmentCryptoService(MasterSecretA);
        var legacyMeta = new AttachmentCryptoMetadata("AES-256-GCM", "cmk-v1", Convert.ToBase64String(iv), Convert.ToBase64String(tag), legacyWrappedJson);
        var recovered = await crypto.DecryptAsync(ciphertext, legacyMeta, tenantId, facilityId);
        Assert.Equal(plaintext, recovered);

        // Raw Base64 DEK in WrappedKeyJson MUST be strictly rejected
        var rawDekMeta = new AttachmentCryptoMetadata("AES-256-GCM", "raw", Convert.ToBase64String(iv), Convert.ToBase64String(tag), Convert.ToBase64String(dek));
        await Assert.ThrowsAsync<CryptographicException>(() =>
            crypto.DecryptAsync(ciphertext, rawDekMeta, tenantId, facilityId));
    }

    // =========================================================================
    // 2. CROSS-TENANT AND CROSS-CLINIC CRYPTOGRAPHIC ISOLATION
    // =========================================================================

    [Fact]
    public async Task CryptoService_EnforcesStrictPerTenantAndPerClinicIsolation()
    {
        var crypto = new AttachmentCryptoService(MasterSecretA);
        var clinicA = Guid.NewGuid().ToString("D");
        var clinicB = Guid.NewGuid().ToString("D");
        var plaintext = Encoding.UTF8.GetBytes("Strictly isolated clinical attachment payload");

        var encrypted = await crypto.EncryptAsync(plaintext, "tenant-1", clinicA);

        // Same tenant + same clinic (even in compact GUID format) decrypts cleanly
        var ok = await crypto.DecryptAsync(encrypted.Ciphertext, encrypted.Metadata, "tenant-1", Guid.Parse(clinicA).ToString("N"));
        Assert.Equal(plaintext, ok);

        // Same tenant, DIFFERENT clinic MUST fail
        await Assert.ThrowsAsync<CryptographicException>(() =>
            crypto.DecryptAsync(encrypted.Ciphertext, encrypted.Metadata, "tenant-1", clinicB));

        // DIFFERENT tenant, same clinic MUST fail
        await Assert.ThrowsAsync<CryptographicException>(() =>
            crypto.DecryptAsync(encrypted.Ciphertext, encrypted.Metadata, "tenant-2", clinicA));
    }

    // =========================================================================
    // 3. LOCAL STORAGE ISOLATION, PATH TRAVERSAL & PLAINTEXT CHUNK REJECTION
    // =========================================================================

    [Fact]
    public async Task LocalStorage_EnforcesClinicPartition_RejectsPlaintextChunks_AndBlocksTraversal()
    {
        var storage = CreateLocalStorage();
        var tenantId = "tenant-alpha";
        var clinicId = Guid.NewGuid().ToString("D");
        var attachmentId = Guid.NewGuid();

        var key = await storage.SaveEncryptedAttachmentAsync(tenantId, clinicId, attachmentId, [0x11, 0x22, 0x33]);
        Assert.StartsWith($"tenants/{tenantId}/clinics/{clinicId}/comms/attachments/", key);
        Assert.EndsWith($"{attachmentId:N}.cez", key);

        // Plaintext chunk MUST be rejected before touching disk
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            storage.SaveChunkAsync(tenantId, clinicId, "att-key-1", 0, Encoding.UTF8.GetBytes("RAW PLAINTEXT PHI")));

        // Blank tenant or facility MUST be rejected (never silently collapse to "default")
        await Assert.ThrowsAsync<ArgumentException>(() =>
            storage.SaveEncryptedAttachmentAsync("", clinicId, attachmentId, [0x01]));
        await Assert.ThrowsAsync<ArgumentException>(() =>
            storage.SaveEncryptedAttachmentAsync(tenantId, "   ", attachmentId, [0x01]));

        // Path traversal on read/delete MUST throw SecurityException
        await Assert.ThrowsAsync<SecurityException>(() => storage.ReadEncryptedAttachmentAsync("../secrets.txt"));
        await Assert.ThrowsAsync<SecurityException>(() => storage.ReadEncryptedAttachmentAsync("tenants/a/%2e%2e/b/file.cez"));
        await Assert.ThrowsAsync<SecurityException>(() => storage.DeleteAttachmentAsync("tenants/a/../../etc/passwd"));
    }

    // =========================================================================
    // 4. MULTI-CLINIC PATIENT MESSAGING ISOLATION (ZERO PLAINTEXT AT REST)
    // =========================================================================

    [Fact]
    public async Task SamePatientMessagingTwoClinics_IsolatesEncryptedChunksAndBlobsPerDesignatedClinic()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var storage = CreateLocalStorage("multi-clinic");
        var crypto = new AttachmentCryptoService(MasterSecretA);
        var notifier = new Mock<ICommsRealtimeNotifier>();
        var publisher = new Mock<IInteropPublisher>();

        const string tenantId = "tenant-shared-network";
        var clinicA = Guid.NewGuid().ToString("D");
        var clinicB = Guid.NewGuid().ToString("D");
        var patientId = Guid.NewGuid();
        var convA = Guid.NewGuid();
        var convB = Guid.NewGuid();

        db.Conversations.AddRange(
            new Conversation
            {
                Id = convA,
                TenantId = tenantId,
                FacilityId = clinicA,
                Scope = ConversationScope.PatientFacility,
                Kind = ConversationKind.PatientTriage,
                PatientId = patientId,
                Status = RequestStatus.WithTriage,
                LastSeq = 1,
                MessageCount = 1
            },
            new Conversation
            {
                Id = convB,
                TenantId = tenantId,
                FacilityId = clinicB,
                Scope = ConversationScope.PatientFacility,
                Kind = ConversationKind.PatientTriage,
                PatientId = patientId,
                Status = RequestStatus.WithTriage,
                LastSeq = 1,
                MessageCount = 1
            });
        await db.SaveChangesAsync();

        var chunkHandler = new CommsAttachmentChunkHandler(db, storage, crypto, NullLogger<CommsAttachmentChunkHandler>.Instance);
        var submitHandler = new CommsMessageSubmitHandler(db, notifier.Object, publisher.Object, NullLogger<CommsMessageSubmitHandler>.Instance, storage, crypto);

        // Same patient uploads the EXACT SAME file & attachmentKey to Clinic A and Clinic B
        const string sharedAttachmentKey = "comms/attachments/patient/shared-id/lab-cbc.pdf";
        const string sentinelA = "SECRET_PHI_FOR_CLINIC_A_DIAGNOSIS";
        const string sentinelB = "SECRET_PHI_FOR_CLINIC_B_PRESCRIPTION";
        var fileBytesA = Encoding.UTF8.GetBytes($"{sentinelA}--PART2_CLINIC_A_CONTENT");
        var fileBytesB = Encoding.UTF8.GetBytes($"{sentinelB}--PART2_CLINIC_B_CONTENT");
        var shaA = Convert.ToHexString(SHA256.HashData(fileBytesA)).ToLowerInvariant();
        var shaB = Convert.ToHexString(SHA256.HashData(fileBytesB)).ToLowerInvariant();

        var ctxA = new InteropMessageContext(new InteropEnvelope
        {
            MessageId = Guid.NewGuid(),
            Type = InteropTypes.CommsAttachmentChunk,
            From = Party.ForPatient(patientId.ToString()),
            To = Party.ForFacility(tenantId, clinicA, FacilityType.Clinic, InteropServices.Comms),
            CorrelationId = convA
        });
        var ctxB = new InteropMessageContext(new InteropEnvelope
        {
            MessageId = Guid.NewGuid(),
            Type = InteropTypes.CommsAttachmentChunk,
            From = Party.ForPatient(patientId.ToString()),
            To = Party.ForFacility(tenantId, clinicB, FacilityType.Clinic, InteropServices.Comms),
            CorrelationId = convB
        });

        // Step 1: Send chunk 0 of 2 for BOTH clinics (multi-chunk mid-transfer state)
        await chunkHandler.HandleAsync(new CommsAttachmentChunkPayload(
            sharedAttachmentKey, convA, null, tenantId, clinicA, "Clinic", patientId,
            "lab-cbc.pdf", "application/pdf", fileBytesA.Length, shaA, 0, 2,
            Convert.ToBase64String(fileBytesA[..28])), ctxA, CancellationToken.None);

        await chunkHandler.HandleAsync(new CommsAttachmentChunkPayload(
            sharedAttachmentKey, convB, null, tenantId, clinicB, "Clinic", patientId,
            "lab-cbc.pdf", "application/pdf", fileBytesB.Length, shaB, 0, 2,
            Convert.ToBase64String(fileBytesB[..28])), ctxB, CancellationToken.None);

        // ASSERT MID-TRANSFER: Zero plaintext bytes anywhere on disk, zero global _chunks dir,
        // and each clinic's staged chunk lives strictly inside its own tenants/{tenant}/clinics/{clinic}/comms/chunks/ partition!
        var storageRoot = Path.Combine(_tempRoot, "multi-clinic");
        Assert.False(Directory.Exists(Path.Combine(storageRoot, "_chunks")));
        var stagedFiles = Directory.GetFiles(storageRoot, "*", SearchOption.AllDirectories);
        Assert.Equal(2, stagedFiles.Length);
        Assert.Contains(stagedFiles, f => f.Replace('\\', '/').Contains($"tenants/{tenantId}/clinics/{clinicA}/comms/chunks/") && f.EndsWith(".part.cez"));
        Assert.Contains(stagedFiles, f => f.Replace('\\', '/').Contains($"tenants/{tenantId}/clinics/{clinicB}/comms/chunks/") && f.EndsWith(".part.cez"));

        foreach (var stagedFile in stagedFiles)
        {
            var rawBytes = await File.ReadAllBytesAsync(stagedFile);
            Assert.True(SealedChunkEnvelope.IsSealed(rawBytes));
            var rawAscii = Encoding.UTF8.GetString(rawBytes);
            Assert.DoesNotContain(sentinelA, rawAscii);
            Assert.DoesNotContain(sentinelB, rawAscii);
        }

        // Step 2: Spoofed envelope addressed to Clinic A carrying Clinic B payload MUST be dropped
        await chunkHandler.HandleAsync(new CommsAttachmentChunkPayload(
            sharedAttachmentKey, convB, null, tenantId, clinicB, "Clinic", patientId,
            "lab-cbc.pdf", "application/pdf", fileBytesB.Length, shaB, 1, 2,
            Convert.ToBase64String(fileBytesB[28..])), ctxA, CancellationToken.None);
        Assert.Equal(new[] { 0 }, await storage.ListChunkIndicesAsync(tenantId, clinicB, sharedAttachmentKey));

        // Step 3: Complete chunk 1 for Clinic A and Clinic B, then deliver message envelopes
        await chunkHandler.HandleAsync(new CommsAttachmentChunkPayload(
            sharedAttachmentKey, convA, null, tenantId, clinicA, "Clinic", patientId,
            "lab-cbc.pdf", "application/pdf", fileBytesA.Length, shaA, 1, 2,
            Convert.ToBase64String(fileBytesA[28..])), ctxA, CancellationToken.None);

        await chunkHandler.HandleAsync(new CommsAttachmentChunkPayload(
            sharedAttachmentKey, convB, null, tenantId, clinicB, "Clinic", patientId,
            "lab-cbc.pdf", "application/pdf", fileBytesB.Length, shaB, 1, 2,
            Convert.ToBase64String(fileBytesB[28..])), ctxB, CancellationToken.None);

        await submitHandler.HandleAsync(new CommsMessageSubmitPayload(
            Guid.NewGuid(), convA, tenantId, clinicA, "Patient", patientId, "Juan", "Lab for Clinic A",
            MessageVisibility.Public, false,
            [new CommsAttachmentReference(sharedAttachmentKey, "lab-cbc.pdf", "application/pdf", fileBytesA.Length, shaA)],
            DateTime.UtcNow, DateTime.UtcNow.AddDays(7)), ctxA, CancellationToken.None);

        await submitHandler.HandleAsync(new CommsMessageSubmitPayload(
            Guid.NewGuid(), convB, tenantId, clinicB, "Patient", patientId, "Juan", "Lab for Clinic B",
            MessageVisibility.Public, false,
            [new CommsAttachmentReference(sharedAttachmentKey, "lab-cbc.pdf", "application/pdf", fileBytesB.Length, shaB)],
            DateTime.UtcNow, DateTime.UtcNow.AddDays(7)), ctxB, CancellationToken.None);

        var attA = await db.MessageAttachments.SingleAsync(a => a.FacilityId == clinicA);
        var attB = await db.MessageAttachments.SingleAsync(a => a.FacilityId == clinicB);

        Assert.StartsWith($"tenants/{tenantId}/clinics/{clinicA}/comms/attachments/", attA.StoragePath);
        Assert.EndsWith(".cez", attA.StoragePath);
        Assert.StartsWith($"tenants/{tenantId}/clinics/{clinicB}/comms/attachments/", attB.StoragePath);
        Assert.EndsWith(".cez", attB.StoragePath);

        // Staged chunks cleaned up after materialization
        Assert.Empty(await storage.ListChunkIndicesAsync(tenantId, clinicA, sharedAttachmentKey));
        Assert.Empty(await storage.ListChunkIndicesAsync(tenantId, clinicB, sharedAttachmentKey));

        // Clinic A decrypts ONLY with Clinic A CMK; Clinic B decrypts ONLY with Clinic B CMK
        var cipherA = await storage.ReadEncryptedAttachmentAsync(attA.StoragePath);
        var cipherB = await storage.ReadEncryptedAttachmentAsync(attB.StoragePath);
        Assert.NotNull(cipherA);
        Assert.NotNull(cipherB);
        Assert.DoesNotContain(sentinelA, Encoding.UTF8.GetString(cipherA!));
        Assert.DoesNotContain(sentinelB, Encoding.UTF8.GetString(cipherB!));

        var metaA = new AttachmentCryptoMetadata(attA.EncryptionAlgorithm, attA.EncryptionKeyId, attA.EncryptionIvBase64, attA.EncryptionTagBase64, attA.WrappedKeyJson);
        var metaB = new AttachmentCryptoMetadata(attB.EncryptionAlgorithm, attB.EncryptionKeyId, attB.EncryptionIvBase64, attB.EncryptionTagBase64, attB.WrappedKeyJson);

        Assert.Equal(fileBytesA, await crypto.DecryptAsync(cipherA!, metaA, tenantId, clinicA));
        Assert.Equal(fileBytesB, await crypto.DecryptAsync(cipherB!, metaB, tenantId, clinicB));

        await Assert.ThrowsAsync<CryptographicException>(() => crypto.DecryptAsync(cipherA!, metaA, tenantId, clinicB));
        await Assert.ThrowsAsync<CryptographicException>(() => crypto.DecryptAsync(cipherB!, metaB, tenantId, clinicA));
    }

    [Fact]
    public async Task SingleChunkPreArrival_StagesEncryptedChunkWithZeroPlaintextOnDisk()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var storage = CreateLocalStorage("single-chunk-pre");
        var crypto = new AttachmentCryptoService(MasterSecretA);
        var notifier = new Mock<ICommsRealtimeNotifier>();
        var publisher = new Mock<IInteropPublisher>();

        const string tenantId = "tenant-pre";
        var clinicId = Guid.NewGuid().ToString("D");
        var convId = Guid.NewGuid();
        var patientId = Guid.NewGuid();

        db.Conversations.Add(new Conversation
        {
            Id = convId,
            TenantId = tenantId,
            FacilityId = clinicId,
            Scope = ConversationScope.PatientFacility,
            Kind = ConversationKind.PatientTriage,
            PatientId = patientId,
            Status = RequestStatus.WithTriage,
            LastSeq = 1,
            MessageCount = 1
        });
        await db.SaveChangesAsync();

        const string secretText = "PRE_ARRIVAL_SINGLE_CHUNK_SENSITIVE_PATIENT_REPORT";
        var payloadBytes = Encoding.UTF8.GetBytes(secretText);
        var sha = Convert.ToHexString(SHA256.HashData(payloadBytes)).ToLowerInvariant();
        const string fileKey = "comms/attachments/patient/single/report.pdf";

        var ctx = new InteropMessageContext(new InteropEnvelope
        {
            MessageId = Guid.NewGuid(),
            Type = InteropTypes.CommsAttachmentChunk,
            From = Party.ForPatient(patientId.ToString()),
            To = Party.ForFacility(tenantId, clinicId, FacilityType.Clinic, InteropServices.Comms),
            CorrelationId = convId
        });

        var chunkHandler = new CommsAttachmentChunkHandler(db, storage, crypto, NullLogger<CommsAttachmentChunkHandler>.Instance);
        await chunkHandler.HandleAsync(new CommsAttachmentChunkPayload(
            fileKey, convId, null, tenantId, clinicId, "Clinic", patientId,
            "report.pdf", "application/pdf", payloadBytes.Length, sha, 0, 1,
            Convert.ToBase64String(payloadBytes)), ctx, CancellationToken.None);

        // Verify staged chunk 0 is encrypted on disk with zero plaintext leakage
        var stagedFiles = Directory.GetFiles(Path.Combine(_tempRoot, "single-chunk-pre"), "*", SearchOption.AllDirectories);
        var stagedPath = Assert.Single(stagedFiles);
        Assert.EndsWith("0000.part.cez", stagedPath);
        var diskBytes = await File.ReadAllBytesAsync(stagedPath);
        Assert.True(SealedChunkEnvelope.IsSealed(diskBytes));
        Assert.DoesNotContain(secretText, Encoding.UTF8.GetString(diskBytes));

        // Now deliver the message envelope -> materializes into final .cez and deletes staged chunk
        var submitHandler = new CommsMessageSubmitHandler(db, notifier.Object, publisher.Object, NullLogger<CommsMessageSubmitHandler>.Instance, storage, crypto);
        await submitHandler.HandleAsync(new CommsMessageSubmitPayload(
            Guid.NewGuid(), convId, tenantId, clinicId, "Patient", patientId, "Maria", "Attached report",
            MessageVisibility.Public, false,
            [new CommsAttachmentReference(fileKey, "report.pdf", "application/pdf", payloadBytes.Length, sha)],
            DateTime.UtcNow, DateTime.UtcNow.AddDays(7)), ctx, CancellationToken.None);

        var saved = await db.MessageAttachments.SingleAsync();
        Assert.StartsWith($"tenants/{tenantId}/clinics/{clinicId}/comms/attachments/", saved.StoragePath);
        Assert.EndsWith(".cez", saved.StoragePath);
        Assert.Empty(await storage.ListChunkIndicesAsync(tenantId, clinicId, fileKey));
    }

    // =========================================================================
    // 5. S3/R2 & FALLBACK STORAGE ADAPTERS
    // =========================================================================

    [Fact]
    public async Task S3CommsStorageService_EnforcesHeadersMetadataSealedChunksAndChunkLifecycle()
    {
        var s3Store = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        PutObjectRequest? lastPut = null;

        var s3Mock = new Mock<IAmazonS3>();
        s3Mock.Setup(c => c.PutObjectAsync(It.IsAny<PutObjectRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((PutObjectRequest req, CancellationToken _) =>
            {
                lastPut = req;
                using var ms = new MemoryStream();
                req.InputStream.CopyTo(ms);
                s3Store[req.Key] = ms.ToArray();
                return new PutObjectResponse { HttpStatusCode = HttpStatusCode.OK };
            });

        s3Mock.Setup(c => c.GetObjectAsync(It.IsAny<GetObjectRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((GetObjectRequest req, CancellationToken _) =>
            {
                if (!s3Store.TryGetValue(req.Key, out var data))
                {
                    throw new AmazonS3Exception("Not found") { StatusCode = HttpStatusCode.NotFound, ErrorCode = "NoSuchKey" };
                }

                return new GetObjectResponse { ResponseStream = new MemoryStream(data) };
            });

        s3Mock.Setup(c => c.ListObjectsV2Async(It.IsAny<ListObjectsV2Request>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((ListObjectsV2Request req, CancellationToken _) => new ListObjectsV2Response
            {
                S3Objects = s3Store.Keys
                    .Where(k => k.StartsWith(req.Prefix, StringComparison.Ordinal))
                    .Select(k => new S3Object { Key = k })
                    .ToList(),
                IsTruncated = false
            });

        s3Mock.Setup(c => c.DeleteObjectAsync(It.IsAny<DeleteObjectRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((DeleteObjectRequest req, CancellationToken _) =>
            {
                s3Store.Remove(req.Key);
                return new DeleteObjectResponse { HttpStatusCode = HttpStatusCode.NoContent };
            });

        var s3Storage = new S3CommsStorageService(s3Mock.Object, "clinicez-clinic-records", NullLogger<S3CommsStorageService>.Instance);
        var tenantId = "tenant-r2";
        var clinicId = Guid.NewGuid().ToString("D");
        var attId = Guid.NewGuid();
        var cipher = new byte[] { 0xDE, 0xAD, 0xBE, 0xEF };

        var key = await s3Storage.SaveEncryptedAttachmentAsync(tenantId, clinicId, attId, cipher);
        Assert.StartsWith($"tenants/{tenantId}/clinics/{clinicId}/comms/attachments/", key);
        Assert.EndsWith(".cez", key);
        Assert.NotNull(lastPut);
        Assert.Equal("application/octet-stream", lastPut!.ContentType);
        Assert.True(lastPut.DisablePayloadSigning);
        Assert.False(lastPut.UseChunkEncoding);
        Assert.True(lastPut.DisableDefaultChecksumValidation);
        Assert.Equal("AES-256-GCM", lastPut.Metadata["x-amz-meta-encryption"]);
        Assert.Equal("cmk-v1", lastPut.Metadata["x-amz-meta-key-scheme"]);

        var readBack = await s3Storage.ReadEncryptedAttachmentAsync(key);
        Assert.Equal(cipher, readBack);
        Assert.Null(await s3Storage.ReadEncryptedAttachmentAsync($"tenants/{tenantId}/clinics/{clinicId}/comms/attachments/missing.cez"));

        // Unsealed chunk rejected
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            s3Storage.SaveChunkAsync(tenantId, clinicId, "att-r2", 0, Encoding.UTF8.GetBytes("plaintext")));

        // Sealed chunk save -> list -> read -> delete
        var sealedChunk = SealedChunkEnvelope.Pack(
            "AES-256-GCM",
            "kid12345",
            Convert.ToBase64String(new byte[12]),
            Convert.ToBase64String(new byte[16]),
            "{\"Kid\":\"kid12345\"}",
            [1, 2, 3]);
        await s3Storage.SaveChunkAsync(tenantId, clinicId, "att-r2", 0, sealedChunk);
        Assert.Equal(new[] { 0 }, await s3Storage.ListChunkIndicesAsync(tenantId, clinicId, "att-r2"));
        Assert.Equal(sealedChunk, await s3Storage.ReadChunkAsync(tenantId, clinicId, "att-r2", 0));

        await s3Storage.DeleteChunksAsync(tenantId, clinicId, "att-r2", 1);
        Assert.Empty(await s3Storage.ListChunkIndicesAsync(tenantId, clinicId, "att-r2"));
    }

    [Fact]
    public async Task FallbackCommsStorageService_WritesPrimary_ReadsFallbackOnMiss_DeletesBoth()
    {
        var primary = CreateLocalStorage("fb-primary");
        var local = CreateLocalStorage("fb-local");
        var fallbackService = new FallbackCommsStorageService(primary, local, NullLogger<FallbackCommsStorageService>.Instance);

        var tenantId = "tenant-fb";
        var clinicId = Guid.NewGuid().ToString("D");

        // Pre-existing legacy file only in local fallback
        var legacyKey = await local.SaveEncryptedAttachmentAsync(tenantId, clinicId, Guid.NewGuid(), [0xAA, 0xBB]);
        var readFromFallback = await fallbackService.ReadEncryptedAttachmentAsync(legacyKey);
        Assert.Equal(new byte[] { 0xAA, 0xBB }, readFromFallback);

        // New writes go strictly to primary, not fallback
        var newKey = await fallbackService.SaveEncryptedAttachmentAsync(tenantId, clinicId, Guid.NewGuid(), [0xCC, 0xDD]);
        Assert.NotNull(await primary.ReadEncryptedAttachmentAsync(newKey));
        Assert.Null(await local.ReadEncryptedAttachmentAsync(newKey));

        // Delete removes from both
        Assert.True(await fallbackService.DeleteAttachmentAsync(legacyKey));
        Assert.Null(await local.ReadEncryptedAttachmentAsync(legacyKey));
    }

    // =========================================================================
    // 6. HTTP CONTROLLER ISOLATION, FAIL-CLOSED DECRYPTION & SEND MESSAGE IDOR
    // =========================================================================

    [Fact]
    public async Task AttachmentsController_EnforcesTenantAndClinicIsolation_AndFailsClosedOnMissingMetadata()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var storage = CreateLocalStorage("ctrl-isolation");
        var crypto = new AttachmentCryptoService(MasterSecretA);
        var publisher = new Mock<IInteropPublisher>();

        const string tenantId = "tenant-iso";
        var clinicA = Guid.NewGuid().ToString("D");
        var clinicB = Guid.NewGuid().ToString("D");

        var pdfBytes = Encoding.ASCII.GetBytes("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF");
        var uploadHandler = new UploadAttachmentCommandHandler(db, new AttachmentPipeline(), storage, crypto);

        CommsAttachmentDto uploadedA;
        using (var ms = new MemoryStream(pdfBytes))
        {
            uploadedA = await uploadHandler.Handle(
                new UploadAttachmentCommand(ms, "clinic-a-chart.pdf", "application/pdf", pdfBytes.Length, tenantId, clinicA),
                CancellationToken.None);
        }

        // Upload without facility_id claim MUST return 401 Unauthorized (never default to "default")
        var controller = new AttachmentsController(new Mock<IMediator>().Object, db, storage, crypto, publisher.Object);
        controller.ControllerContext = BuildContext(tenantId, facilityId: null);
        using (var ms = new MemoryStream(pdfBytes))
        {
            var formFile = new FormFile(ms, 0, pdfBytes.Length, "file", "test.pdf")
            {
                Headers = new HeaderDictionary(),
                ContentType = "application/pdf"
            };
            var noFacUpload = await controller.Upload(formFile, ct: CancellationToken.None);
            Assert.IsType<UnauthorizedObjectResult>(noFacUpload.Result);
        }

        // Clinic B staff within the SAME tenant CANNOT download, create view-link, or file Clinic A's attachment
        controller.ControllerContext = BuildContext(tenantId, clinicB, staffId: "staff-b");
        Assert.IsType<NotFoundResult>(await controller.Download(uploadedA.AttachmentId, CancellationToken.None));
        Assert.IsType<NotFoundResult>(await controller.CreateViewLink(uploadedA.AttachmentId, CancellationToken.None));
        Assert.IsType<NotFoundResult>(await controller.FileToChart(uploadedA.AttachmentId, new FileToChartRequest(), CancellationToken.None));

        // Clinic A staff CAN download and FileToChart, and payload carries full encryption metadata
        controller.ControllerContext = BuildContext(tenantId, clinicA, staffId: "staff-a");
        var dlResult = Assert.IsType<FileContentResult>(await controller.Download(uploadedA.AttachmentId, CancellationToken.None));
        Assert.Equal(pdfBytes, dlResult.FileContents);

        CommsAttachmentFiledPayload? filedPayload = null;
        publisher.Setup(p => p.Enqueue(
                InteropTypes.CommsAttachmentFiled,
                It.IsAny<Party>(),
                It.IsAny<Party>(),
                It.IsAny<Guid>(),
                It.IsAny<CommsAttachmentFiledPayload>(),
                It.IsAny<int>(),
                It.IsAny<TimeSpan?>()))
            .Callback<string, Party, Party, Guid, CommsAttachmentFiledPayload, int, TimeSpan?>((_, _, _, _, payload, _, _) => filedPayload = payload);

        var fileRes = await controller.FileToChart(uploadedA.AttachmentId, new FileToChartRequest(Title: "Clinic A Chart"), CancellationToken.None);
        Assert.IsType<OkObjectResult>(fileRes);
        Assert.NotNull(filedPayload);
        Assert.Equal("AES-256-GCM", filedPayload!.EncryptionAlgorithm);
        Assert.False(string.IsNullOrWhiteSpace(filedPayload.EncryptionKeyId));
        Assert.False(string.IsNullOrWhiteSpace(filedPayload.EncryptionIvBase64));
        Assert.False(string.IsNullOrWhiteSpace(filedPayload.EncryptionTagBase64));
        Assert.False(string.IsNullOrWhiteSpace(filedPayload.WrappedKeyJson));
        Assert.Equal(pdfBytes.Length, filedPayload.EncryptedSizeBytes);

        // Fail-closed: corrupt/missing crypto metadata on a .cez file MUST return 409 Conflict (NEVER raw bytes!)
        var entity = await db.MessageAttachments.FindAsync(uploadedA.AttachmentId);
        entity!.WrappedKeyJson = string.Empty;
        await db.SaveChangesAsync();

        var conflictRes = await controller.Download(uploadedA.AttachmentId, CancellationToken.None);
        Assert.IsType<ConflictObjectResult>(conflictRes);

        // Fail-closed: unmaterialized attachment (non-scoped inbound key, empty metadata) MUST return 404 NotFound
        var unmaterialized = new MessageAttachment
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            FacilityId = clinicA,
            OriginalFileName = "pending.pdf",
            SafeFileName = "pending.pdf",
            ContentType = "application/pdf",
            StoragePath = "comms/attachments/patient/pending/file.pdf",
            Status = AttachmentStatus.Clean
        };
        db.MessageAttachments.Add(unmaterialized);
        await db.SaveChangesAsync();

        var notFoundRes = await controller.Download(unmaterialized.Id, CancellationToken.None);
        Assert.IsType<NotFoundObjectResult>(notFoundRes);
    }

    [Fact]
    public async Task SendMessageCommand_RefusesLinkingAttachmentFromAnotherClinicOrTenant()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var storage = CreateLocalStorage("send-idor");
        var crypto = new AttachmentCryptoService(MasterSecretA);
        var notifier = new Mock<ICommsRealtimeNotifier>();

        const string tenantId = "tenant-idor";
        var clinicA = Guid.NewGuid().ToString("D");
        var clinicB = Guid.NewGuid().ToString("D");

        // Clinic A uploads an encrypted attachment
        var uploadHandler = new UploadAttachmentCommandHandler(db, new AttachmentPipeline(), storage, crypto);
        var pdfBytes = Encoding.ASCII.GetBytes("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF");
        CommsAttachmentDto clinicAAtt;
        using (var ms = new MemoryStream(pdfBytes))
        {
            clinicAAtt = await uploadHandler.Handle(
                new UploadAttachmentCommand(ms, "secret-a.pdf", "application/pdf", pdfBytes.Length, tenantId, clinicA),
                CancellationToken.None);
        }

        // Clinic B creates a conversation and attempts to link Clinic A's attachment by AttachmentId & FileKey
        var convB = new Conversation
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            FacilityId = clinicB,
            Scope = ConversationScope.Facility,
            Kind = ConversationKind.General,
            Status = RequestStatus.Routed
        };
        db.Conversations.Add(convB);
        await db.SaveChangesAsync();

        var sendHandler = new SendMessageCommandHandler(db, notifier.Object, null, storage, crypto);
        await sendHandler.Handle(new SendMessageCommand(
            convB.Id,
            tenantId,
            clinicB,
            "Staff",
            "staff-b",
            "Staff B",
            "Attempting cross-clinic attachment hijack",
            MessageVisibility.Public,
            false,
            [new CommsAttachmentReference(clinicAAtt.FileKey, "secret-a.pdf", "application/pdf", pdfBytes.Length, clinicAAtt.Sha256Checksum, clinicAAtt.AttachmentId)]),
            CancellationToken.None);

        var untouchedClinicAAtt = await db.MessageAttachments.FindAsync(clinicAAtt.AttachmentId);
        Assert.NotNull(untouchedClinicAAtt);
        Assert.Null(untouchedClinicAAtt!.MessageId);
        Assert.Equal(clinicA, untouchedClinicAAtt.FacilityId);
    }

    private static ControllerContext BuildContext(string? tenantId, string? facilityId, string staffId = "staff-1")
    {
        var claims = new List<Claim> { new("sub", staffId) };
        if (!string.IsNullOrWhiteSpace(tenantId))
            claims.Add(new Claim("tenant_id", tenantId));
        if (!string.IsNullOrWhiteSpace(facilityId))
            claims.Add(new Claim("facility_id", facilityId));

        return new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"))
            }
        };
    }
}
