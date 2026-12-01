using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Records.Queries;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Messaging.Handlers;
using ClinicEz.Clinic.Infrastructure.Services.Storage;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Records;

public sealed class CommsTranscriptDecryptionTests
{
    private const string TenantId = "nextstep";
    private const string MasterSecret = "issue-339-test-clinic-master-secret-at-least-32-chars!";

    private readonly ClinicEncryptionService _encryptionService;

    public CommsTranscriptDecryptionTests()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                [ClinicEncryptionKeyRing.MasterSecretKey] = MasterSecret
            })
            .Build();
        _encryptionService = new ClinicEncryptionService(ClinicEncryptionKeyRing.FromConfiguration(config));
    }

    private sealed class InMemoryClinicStorage : IClinicStorageService
    {
        public ConcurrentDictionary<string, byte[]> Files { get; } = new(StringComparer.Ordinal);

        public Task<string> SaveEncryptedFileAsync(string storageKey, byte[] ciphertext, CancellationToken cancellationToken = default)
        {
            Files[storageKey] = ciphertext.ToArray();
            return Task.FromResult(storageKey);
        }

        public async Task<string> SaveEncryptedStreamAsync(string storageKey, Stream ciphertextStream, CancellationToken cancellationToken = default)
        {
            using var ms = new MemoryStream();
            await ciphertextStream.CopyToAsync(ms, cancellationToken);
            Files[storageKey] = ms.ToArray();
            return storageKey;
        }

        public Task<byte[]> ReadEncryptedFileAsync(string storageKey, CancellationToken cancellationToken = default)
        {
            if (!Files.TryGetValue(storageKey, out var data))
            {
                throw new FileNotFoundException($"Missing key {storageKey}", storageKey);
            }
            return Task.FromResult(data.ToArray());
        }

        public async Task<Stream> OpenReadEncryptedStreamAsync(string storageKey, CancellationToken cancellationToken = default)
        {
            var bytes = await ReadEncryptedFileAsync(storageKey, cancellationToken);
            return new MemoryStream(bytes);
        }

        public Task DeleteEncryptedFileAsync(string storageKey, CancellationToken cancellationToken = default)
        {
            Files.TryRemove(storageKey, out _);
            return Task.CompletedTask;
        }

        public Task<bool> FileExistsAsync(string storageKey, CancellationToken cancellationToken = default)
        {
            return Task.FromResult(Files.ContainsKey(storageKey));
        }
    }

    private static (CommsTranscriptArchivedPayload Payload, InteropMessageContext Context, string TranscriptJson)
        BuildTranscriptMessage(Guid clinicId, Guid patientId, Guid convId, string? transcriptJsonOverride = null)
    {
        var now = DateTime.UtcNow;
        var transcriptJson = transcriptJsonOverride ?? JsonSerializer.Serialize(new
        {
            conversationId = convId,
            patientName = "Tabasan, Justine Mae",
            messages = new[]
            {
                new { seq = 1, sender = "Patient", content = "Good morning, asking about my lab results." },
                new { seq = 2, sender = "Staff", content = "Your CBC results are ready for pickup." }
            }
        });
        var sha256 = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(transcriptJson))).ToLowerInvariant();

        var payload = new CommsTranscriptArchivedPayload(
            ConversationId: convId,
            TenantId: TenantId,
            FacilityId: clinicId.ToString(),
            FacilityType: "Clinic",
            PatientId: patientId,
            ContextType: "Appointment",
            ContextId: "appt-339",
            Category: MessageCategory.PostVisitFollowUp,
            Title: "Post-Visit Follow-Up Transcript",
            OpenedAtUtc: now.AddMinutes(-20),
            ClosedAtUtc: now,
            ClosedByStaffId: "staff-1",
            ClosedByStaffName: "Dr. Maria Santos",
            TriageDisposition: TriageDisposition.Answered,
            DeclineReasonCode: null,
            TotalMessageCount: 2,
            PublicMessageCount: 2,
            TranscriptJson: transcriptJson,
            TranscriptMarkdown: "# Transcript",
            TranscriptSha256: sha256,
            Attachments: Array.Empty<CommsAttachmentReference>(),
            Version: 1,
            ArchivedAtUtc: now);

        var ctx = new InteropMessageContext(new InteropEnvelope
        {
            MessageId = Guid.NewGuid(),
            Type = InteropTypes.CommsTranscriptArchived,
            From = Party.ForFacility(TenantId, clinicId.ToString(), FacilityType.Clinic, service: InteropServices.Comms),
            To = Party.ForFacility(TenantId, clinicId.ToString(), FacilityType.Clinic),
            CorrelationId = convId,
            SentAtUtc = now
        });

        return (payload, ctx, transcriptJson);
    }

    [Fact]
    public async Task ArchiveAndDownload_WithCmkEncryption_PersistsEnvelopeMetadataAndDecryptsToReadableJson()
    {
        var clinicId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var convId = Guid.NewGuid();

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(TenantId);

        var (db, _, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        db.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = TenantId,
            ClinicId = clinicId,
            ClinicName = "NextStep Clinic",
            IsDeleted = false
        });
        await db.SaveChangesAsync();

        var storage = new InMemoryClinicStorage();
        var resolver = new ClinicRecipientResolver(db, NullLogger<ClinicRecipientResolver>.Instance);
        var archiveHandler = new CommsTranscriptArchivedHandler(
            db,
            resolver,
            NullLogger<CommsTranscriptArchivedHandler>.Instance,
            _encryptionService,
            storage);

        var (payload, ctx, expectedJson) = BuildTranscriptMessage(clinicId, patientId, convId);

        // Act 1: Archive transcript into clinic Doc Vault with CMK encryption
        await archiveHandler.HandleAsync(payload, ctx, CancellationToken.None);

        // Assert 1: Envelope metadata is persisted and ciphertext at rest is genuinely encrypted
        var saved = await db.RecordAttachments.IgnoreQueryFilters().SingleAsync();
        saved.RecordType.Should().Be("CommunicationTranscript");
        saved.FileName.Should().Be($"transcript-{convId}.json");
        saved.ContentType.Should().Be("application/json");
        saved.EncryptionAlgorithm.Should().Be("AES-256-GCM");
        saved.EncryptionKeyId.Should().Be("cmk-v1");
        saved.EncryptionIvBase64.Should().NotBeNullOrWhiteSpace();
        saved.EncryptionTagBase64.Should().NotBeNullOrWhiteSpace();
        saved.WrappedKeyJson.Should().NotBeNullOrWhiteSpace();
        saved.EncryptedSizeBytes.Should().Be(Encoding.UTF8.GetByteCount(expectedJson));

        storage.Files.Should().ContainKey(saved.StorageUri);
        var storedCiphertext = storage.Files[saved.StorageUri];
        storedCiphertext.Should().NotEqual(Encoding.UTF8.GetBytes(expectedJson));
        saved.EncryptedHash.Should().Be(Convert.ToHexString(SHA256.HashData(storedCiphertext)).ToLowerInvariant());

        // Act 2: Download via Doc Vault query handler
        var repo = TestDbHelper.CreateRepository<RecordAttachment>(db, sieve);
        var downloadHandler = new DownloadRecordAttachmentQueryHandler(repo, clinicContext, _encryptionService, storage);
        var downloaded = await downloadHandler.Handle(new DownloadRecordAttachmentQuery(saved.Id), CancellationToken.None);

        // Assert 2: Downloaded payload is decrypted, human-readable JSON matching the original transcript
        downloaded.Should().NotBeNull();
        downloaded!.ContentType.Should().Be("application/json");
        downloaded.FileName.Should().Be($"transcript-{convId}.json");
        var decodedJson = Encoding.UTF8.GetString(downloaded.FileBytes);
        decodedJson.Should().Be(expectedJson);

        using var parsedDoc = JsonDocument.Parse(decodedJson);
        parsedDoc.RootElement.GetProperty("patientName").GetString().Should().Be("Tabasan, Justine Mae");
    }

    [Fact]
    public async Task Archive_DuplicateDeliveryWithValidMetadata_IsIdempotentWithoutCreatingDuplicateAttachments()
    {
        var clinicId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var convId = Guid.NewGuid();

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(TenantId);

        var (db, _, _) = TestDbHelper.CreateTestContext(clinicContext);
        db.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = TenantId,
            ClinicId = clinicId,
            ClinicName = "NextStep Clinic"
        });
        await db.SaveChangesAsync();

        var storage = new InMemoryClinicStorage();
        var resolver = new ClinicRecipientResolver(db, NullLogger<ClinicRecipientResolver>.Instance);
        var archiveHandler = new CommsTranscriptArchivedHandler(
            db,
            resolver,
            NullLogger<CommsTranscriptArchivedHandler>.Instance,
            _encryptionService,
            storage);

        var (payload, ctx, _) = BuildTranscriptMessage(clinicId, patientId, convId);

        await archiveHandler.HandleAsync(payload, ctx, CancellationToken.None);
        await archiveHandler.HandleAsync(payload, ctx, CancellationToken.None);

        var count = await db.RecordAttachments.IgnoreQueryFilters().CountAsync();
        count.Should().Be(1);
    }

    [Fact]
    public async Task Archive_WhenExistingRecordLacksEnvelopeMetadata_HealsRecordInPlaceForDecryption()
    {
        var clinicId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var convId = Guid.NewGuid();

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(TenantId);

        var (db, _, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        db.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = TenantId,
            ClinicId = clinicId,
            ClinicName = "NextStep Clinic"
        });

        var storageKey = $"tenants/{TenantId}/clinics/{clinicId}/transcripts/{convId}.cez";
        var brokenAttachment = new RecordAttachment
        {
            Id = Guid.NewGuid(),
            TenantId = TenantId,
            ClinicId = clinicId,
            PatientId = patientId,
            RecordType = "CommunicationTranscript",
            Title = "Broken Pre-Fix Transcript",
            FileName = $"transcript-{convId}.json",
            ContentType = "application/json",
            FileSizeBytes = 128,
            StorageUri = storageKey,
            VerificationStatus = "Verified",
            EncryptionAlgorithm = "AES-256-GCM",
            EncryptionIvBase64 = null,
            EncryptionTagBase64 = null,
            WrappedKeyJson = null
        };
        db.RecordAttachments.Add(brokenAttachment);
        await db.SaveChangesAsync();

        var storage = new InMemoryClinicStorage();
        storage.Files[storageKey] = new byte[] { 0xDE, 0xAD, 0xBE, 0xEF };

        var resolver = new ClinicRecipientResolver(db, NullLogger<ClinicRecipientResolver>.Instance);
        var archiveHandler = new CommsTranscriptArchivedHandler(
            db,
            resolver,
            NullLogger<CommsTranscriptArchivedHandler>.Instance,
            _encryptionService,
            storage);

        var (payload, ctx, expectedJson) = BuildTranscriptMessage(clinicId, patientId, convId);

        // Act: Re-delivering comms.transcript.archived heals the broken row in-place
        await archiveHandler.HandleAsync(payload, ctx, CancellationToken.None);

        var attachments = await db.RecordAttachments.IgnoreQueryFilters().ToListAsync();
        attachments.Should().HaveCount(1);
        attachments[0].Id.Should().Be(brokenAttachment.Id);
        attachments[0].EncryptionIvBase64.Should().NotBeNullOrWhiteSpace();
        attachments[0].EncryptionTagBase64.Should().NotBeNullOrWhiteSpace();
        attachments[0].WrappedKeyJson.Should().NotBeNullOrWhiteSpace();

        var repo = TestDbHelper.CreateRepository<RecordAttachment>(db, sieve);
        var downloadHandler = new DownloadRecordAttachmentQueryHandler(repo, clinicContext, _encryptionService, storage);
        var downloaded = await downloadHandler.Handle(new DownloadRecordAttachmentQuery(brokenAttachment.Id), CancellationToken.None);

        downloaded.Should().NotBeNull();
        Encoding.UTF8.GetString(downloaded!.FileBytes).Should().Be(expectedJson);
    }

    [Fact]
    public async Task ArchiveAndDownload_InlineFallbackStorageUri_DecryptsToReadableJson()
    {
        var clinicId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var convId = Guid.NewGuid();

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(TenantId);

        var (db, _, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        db.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = TenantId,
            ClinicId = clinicId,
            ClinicName = "NextStep Clinic"
        });
        await db.SaveChangesAsync();

        var resolver = new ClinicRecipientResolver(db, NullLogger<ClinicRecipientResolver>.Instance);
        // No encryption/storage services injected -> inline encrypted:aes-256-gcm;base64,... fallback
        var archiveHandler = new CommsTranscriptArchivedHandler(db, resolver, NullLogger<CommsTranscriptArchivedHandler>.Instance);

        var (payload, ctx, expectedJson) = BuildTranscriptMessage(clinicId, patientId, convId);
        await archiveHandler.HandleAsync(payload, ctx, CancellationToken.None);

        var saved = await db.RecordAttachments.IgnoreQueryFilters().SingleAsync();
        saved.StorageUri.Should().StartWith(DownloadRecordAttachmentQueryHandler.InlineAesGcmStoragePrefix);

        var storage = new InMemoryClinicStorage();
        var repo = TestDbHelper.CreateRepository<RecordAttachment>(db, sieve);
        var downloadHandler = new DownloadRecordAttachmentQueryHandler(repo, clinicContext, _encryptionService, storage);

        var downloaded = await downloadHandler.Handle(new DownloadRecordAttachmentQuery(saved.Id), CancellationToken.None);

        downloaded.Should().NotBeNull();
        downloaded!.ContentType.Should().Be("application/json");
        Encoding.UTF8.GetString(downloaded.FileBytes).Should().Be(expectedJson);
    }

    [Fact]
    public async Task Download_EncryptedCezMissingEnvelopeMetadata_FailsClosedWithConflictInsteadOfLeakingCiphertext()
    {
        var clinicId = Guid.NewGuid();
        var attachmentId = Guid.NewGuid();
        var storageKey = $"tenants/{TenantId}/clinics/{clinicId}/transcripts/{Guid.NewGuid()}.cez";

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(TenantId);

        var (db, _, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        db.RecordAttachments.Add(new RecordAttachment
        {
            Id = attachmentId,
            TenantId = TenantId,
            ClinicId = clinicId,
            PatientId = Guid.NewGuid(),
            RecordType = "CommunicationTranscript",
            Title = "Pre-fix Broken Transcript",
            FileName = "transcript-broken.json",
            ContentType = "application/json",
            FileSizeBytes = 64,
            StorageUri = storageKey,
            VerificationStatus = "Verified",
            EncryptionAlgorithm = "AES-256-GCM",
            EncryptionIvBase64 = null,
            EncryptionTagBase64 = null,
            WrappedKeyJson = null
        });
        await db.SaveChangesAsync();

        var storage = new InMemoryClinicStorage();
        storage.Files[storageKey] = RandomNumberGenerator.GetBytes(64);

        var repo = TestDbHelper.CreateRepository<RecordAttachment>(db, sieve);
        var downloadHandler = new DownloadRecordAttachmentQueryHandler(repo, clinicContext, _encryptionService, storage);

        var act = () => downloadHandler.Handle(new DownloadRecordAttachmentQuery(attachmentId), CancellationToken.None);

        await act.Should().ThrowAsync<ConflictException>()
            .WithMessage("*missing its decryption key metadata*");
    }

    [Fact]
    public async Task Download_ExplicitlyUnencryptedLegacyFile_StillReturnsPlaintextBytes()
    {
        var clinicId = Guid.NewGuid();
        var attachmentId = Guid.NewGuid();
        var storageKey = $"tenants/{TenantId}/clinics/{clinicId}/records/legacy.txt";
        var plaintext = Encoding.UTF8.GetBytes("Legacy unencrypted clinic note");

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(TenantId);

        var (db, _, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        db.RecordAttachments.Add(new RecordAttachment
        {
            Id = attachmentId,
            TenantId = TenantId,
            ClinicId = clinicId,
            PatientId = Guid.NewGuid(),
            RecordType = "Other",
            Title = "Legacy Note",
            FileName = "legacy.txt",
            ContentType = "text/plain",
            FileSizeBytes = plaintext.Length,
            StorageUri = storageKey,
            VerificationStatus = "Verified",
            EncryptionAlgorithm = "NONE"
        });
        await db.SaveChangesAsync();

        var storage = new InMemoryClinicStorage();
        storage.Files[storageKey] = plaintext;

        var repo = TestDbHelper.CreateRepository<RecordAttachment>(db, sieve);
        var downloadHandler = new DownloadRecordAttachmentQueryHandler(repo, clinicContext, _encryptionService, storage);

        var downloaded = await downloadHandler.Handle(new DownloadRecordAttachmentQuery(attachmentId), CancellationToken.None);

        downloaded.Should().NotBeNull();
        downloaded!.FileBytes.Should().Equal(plaintext);
    }
}
