using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Communications;
using ClinicEz.Patient.Application.Features.Communications.Commands;
using ClinicEz.Patient.Application.Features.Communications.Queries;
using ClinicEz.Patient.Application.Tests.Interop;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Patient.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NSubstitute;
using Xunit;

namespace ClinicEz.Patient.Application.Tests.Comms;

public class Issue302AttachmentRenameTests
{
    private const string TenantId = "tenant-nextstep";
    private const string FacilityId = "11111111-1111-1111-1111-111111111111";

    private static ConcurrentDictionary<string, byte[]> WireInMemoryStorage(IStorageService storage)
    {
        var store = new ConcurrentDictionary<string, byte[]>(StringComparer.Ordinal);
        storage.SaveEncryptedAsync(Arg.Any<string>(), Arg.Any<byte[]>(), Arg.Any<CancellationToken>())
            .Returns(call =>
            {
                var key = call.ArgAt<string>(0);
                store[key] = call.ArgAt<byte[]>(1);
                return Task.FromResult(key);
            });
        storage.DownloadAsync(Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(call =>
            {
                var key = call.ArgAt<string>(0);
                if (!store.TryGetValue(key, out var data))
                    throw new KeyNotFoundException($"Missing key {key}");
                return Task.FromResult(data);
            });
        return store;
    }

    [Theory]
    [InlineData("Lab Result - Nov 2026.pdf", "EPRESS_YNXTSTP_TP1003883120261100001.pdf", "Lab Result - Nov 2026.pdf")]
    [InlineData("Lab Result - Nov 2026", "EPRESS_YNXTSTP_TP1003883120261100001.pdf", "Lab Result - Nov 2026.pdf")]
    [InlineData("Lab Result.PDF", "scan.pdf", "Lab Result.pdf")]
    [InlineData("../../etc/passwd.exe", "IMG_20261130_123456.jpg", "etc passwd.jpg")]
    [InlineData("   ", "IMG_20261130_123456.jpg", "IMG_20261130_123456.jpg")]
    public void ResolveRenamedFileName_SanitizesAndPreservesOriginalValidatedExtension(
        string requested,
        string original,
        string expected)
    {
        CommsAttachmentHelpers.ResolveRenamedFileName(requested, original).Should().Be(expected);
    }

    [Fact]
    public void ResolveRenamedFileName_Enforces120CharLimitWithoutTruncatingExtension()
    {
        var requested = new string('X', 200) + ".pdf";
        var resolved = CommsAttachmentHelpers.ResolveRenamedFileName(requested, "raw.pdf");
        resolved.Length.Should().Be(120);
        resolved.Should().EndWith(".pdf");
    }

    [Fact]
    public async Task SubmitInquiryAndMessage_PersistsRenamedFileNameOnStagedAttachment_AndPropagatesToInterop()
    {
        using var harness = new PatientInteropHarness();
        WireInMemoryStorage(harness.Storage);

        var patientId = Guid.NewGuid();
        const string clerkUserId = "user_issue302_rename";
        var pdfBytes = Encoding.UTF8.GetBytes("%PDF-1.7\nLab Result PDF\n%%EOF");
        var pdfSha = Convert.ToHexString(SHA256.HashData(pdfBytes)).ToLowerInvariant();
        var jpgBytes = Encoding.UTF8.GetBytes("JPEG bytes");
        var jpgSha = Convert.ToHexString(SHA256.HashData(jpgBytes)).ToLowerInvariant();

        using var scope = harness.Provider.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var patientRepo = scope.ServiceProvider.GetRequiredService<IPatientRepository>();
        var commsRepo = scope.ServiceProvider.GetRequiredService<IPatientCommunicationsRepository>();
        var uow = scope.ServiceProvider.GetRequiredService<IUnitOfWork>();
        var enc = scope.ServiceProvider.GetRequiredService<IPatientEncryptionService>();

        db.Patients.Add(new Domain.Entities.Patient
        {
            Id = patientId,
            ClerkUserId = clerkUserId,
            FirstName = "Justine Mae",
            LastName = "Tabasan",
            ClinicEzId = "CE-JMT-302"
        });
        db.PatientEligibilityGrants.Add(new PatientEligibilityGrant
        {
            Id = Guid.NewGuid(),
            PatientId = patientId,
            TenantId = TenantId,
            FacilityId = FacilityId,
            FacilityType = "Clinic",
            FacilityName = "Nextstep OPD",
            ContextType = "Appointment",
            ContextId = Guid.NewGuid().ToString(),
            IsActive = true,
            WindowStartUtc = DateTime.UtcNow.AddDays(-1),
            WindowEndUtc = DateTime.UtcNow.AddDays(14)
        });

        var attId1 = Guid.NewGuid();
        var key1 = $"comms/attachments/{patientId}/{attId1:N}/EPRESS_YNXTSTP_TP1003883120261100001.pdf";
        var enc1 = await enc.EncryptAsync(pdfBytes, patientId);
        await harness.Storage.SaveEncryptedAsync(key1, enc1.Ciphertext);
        db.PatientMessageAttachments.Add(new PatientMessageAttachment
        {
            Id = attId1,
            MessageId = null,
            PatientId = patientId,
            FileName = "EPRESS_YNXTSTP_TP1003883120261100001.pdf",
            ContentType = "application/pdf",
            FileSizeBytes = pdfBytes.Length,
            StorageKey = key1,
            IsClean = true,
            ScanStatus = "Clean",
            HashSha256 = pdfSha,
            EncryptionAlgorithm = enc1.EncryptionAlgorithm,
            EncryptionIvBase64 = enc1.IvBase64,
            EncryptionTagBase64 = enc1.TagBase64,
            WrappedKeyJson = enc1.WrappedKeyJson
        });

        var attId2 = Guid.NewGuid();
        var key2 = $"comms/attachments/{patientId}/{attId2:N}/IMG_20261130_123456.jpg";
        var enc2 = await enc.EncryptAsync(jpgBytes, patientId);
        await harness.Storage.SaveEncryptedAsync(key2, enc2.Ciphertext);
        db.PatientMessageAttachments.Add(new PatientMessageAttachment
        {
            Id = attId2,
            MessageId = null,
            PatientId = patientId,
            FileName = "IMG_20261130_123456.jpg",
            ContentType = "image/jpeg",
            FileSizeBytes = jpgBytes.Length,
            StorageKey = key2,
            IsClean = true,
            ScanStatus = "Clean",
            HashSha256 = jpgSha,
            EncryptionAlgorithm = enc2.EncryptionAlgorithm,
            EncryptionIvBase64 = enc2.IvBase64,
            EncryptionTagBase64 = enc2.TagBase64,
            WrappedKeyJson = enc2.WrappedKeyJson
        });
        await db.SaveChangesAsync();

        var publisher = Substitute.For<IInteropPublisher>();
        var inquiryHandler = new SubmitPatientInquiryCommandHandler(
            patientRepo, commsRepo, uow, publisher, harness.Storage, enc);

        var inquiryRes = await inquiryHandler.Handle(new SubmitPatientInquiryCommand(
            clerkUserId,
            patientId,
            TenantId,
            FacilityId,
            "Clinic",
            "Nextstep OPD",
            MessageCategory.LabResultQuestion,
            "Attached my lab result",
            IsEmergencyConfirmed: false,
            Attachments: [new CommsAttachmentReference(key1, "Lab Result - Nov 2026.pdf", "application/pdf", pdfBytes.Length, pdfSha, attId1)]),
            CancellationToken.None);

        var convId = inquiryRes.ConversationId!.Value;
        var persistedAtt1 = await db.PatientMessageAttachments.FirstAsync(a => a.Id == attId1);
        persistedAtt1.FileName.Should().Be("Lab Result - Nov 2026.pdf");
        persistedAtt1.StorageKey.Should().Be(key1);

        publisher.Received().Enqueue(
            InteropTypes.CommsRequestSubmit,
            Arg.Any<Party>(),
            Arg.Any<Party>(),
            convId,
            Arg.Is<CommsRequestSubmitPayload>(p =>
                p.Attachments != null &&
                p.Attachments.Count == 1 &&
                p.Attachments[0].FileName == "Lab Result - Nov 2026.pdf"));

        publisher.Received().Enqueue(
            InteropTypes.CommsAttachmentChunk,
            Arg.Any<Party>(),
            Arg.Any<Party>(),
            convId,
            Arg.Is<CommsAttachmentChunkPayload>(p =>
                p.AttachmentKey == key1 &&
                p.FileName == "Lab Result - Nov 2026.pdf"));

        publisher.ClearReceivedCalls();

        var msgHandler = new SubmitPatientMessageCommandHandler(
            patientRepo, commsRepo, uow, publisher, harness.Storage, enc);

        var msgDto = await msgHandler.Handle(new SubmitPatientMessageCommand(
            convId,
            clerkUserId,
            "Follow-up photo",
            Attachments: [new CommsAttachmentReference(key2, "Prescription Bottle.exe", "image/jpeg", jpgBytes.Length, jpgSha, attId2)]),
            CancellationToken.None);

        // Spoofed .exe extension is stripped and original .jpg extension preserved
        msgDto.Attachments.Should().HaveCount(1);
        msgDto.Attachments[0].FileName.Should().Be("Prescription Bottle.jpg");

        var persistedAtt2 = await db.PatientMessageAttachments.FirstAsync(a => a.Id == attId2);
        persistedAtt2.FileName.Should().Be("Prescription Bottle.jpg");
        persistedAtt2.StorageKey.Should().Be(key2);

        publisher.Received().Enqueue(
            InteropTypes.CommsMessageSubmit,
            Arg.Any<Party>(),
            Arg.Any<Party>(),
            convId,
            Arg.Is<CommsMessageSubmitPayload>(p =>
                p.Attachments != null &&
                p.Attachments.Count == 1 &&
                p.Attachments[0].FileName == "Prescription Bottle.jpg"));

        // Conversation detail query returns both renamed filenames
        var detailHandler = new GetPatientConversationDetailQueryHandler(patientRepo, commsRepo, uow);
        var detail = await detailHandler.Handle(new GetPatientConversationDetailQuery(convId, clerkUserId), CancellationToken.None);
        var allFileNames = detail.Messages.SelectMany(m => m.Attachments).Select(a => a.FileName).ToList();
        allFileNames.Should().Contain("Lab Result - Nov 2026.pdf");
        allFileNames.Should().Contain("Prescription Bottle.jpg");
    }
}
