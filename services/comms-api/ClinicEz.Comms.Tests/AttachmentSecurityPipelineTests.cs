using System;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Application.Features.Attachments.Commands;
using ClinicEz.Comms.Domain.Enums;
using ClinicEz.Comms.Infrastructure.Security;
using ClinicEz.Comms.Infrastructure.Storage;
using ClinicEz.Comms.Tests.Support;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace ClinicEz.Comms.Tests;

public class AttachmentSecurityPipelineTests
{
    [Fact]
    public async Task JpegExifStripper_RemovesApp1Exif_AndPreservesImageStream()
    {
        // Build synthetic JPEG with SOI, APP1 (EXIF), and SOS/EOI
        using var ms = new MemoryStream();
        // SOI
        ms.Write([0xFF, 0xD8]);

        // APP1 (EXIF): 0xFF 0xE1, 2-byte big-endian length = 10, payload = 8 bytes
        ms.Write([0xFF, 0xE1, 0x00, 0x0A]);
        ms.Write(Encoding.ASCII.GetBytes("Exif\0\0\x01\x02"));

        // DQT: 0xFF 0xDB, length = 6, payload = 4 bytes
        ms.Write([0xFF, 0xDB, 0x00, 0x06, 0x01, 0x02, 0x03, 0x04]);

        // SOS: 0xFF 0xDA
        ms.Write([0xFF, 0xDA]);
        // Image entropy bytes
        ms.Write([0x12, 0x34, 0x56, 0x78]);
        // EOI: 0xFF 0xD9
        ms.Write([0xFF, 0xD9]);

        ms.Position = 0;

        var (stripped, sanitizedBytes) = await JpegExifStripper.StripExifAsync(ms);

        Assert.True(stripped);
        Assert.NotNull(sanitizedBytes);

        // Verify SOI is present
        Assert.Equal(0xFF, sanitizedBytes[0]);
        Assert.Equal(0xD8, sanitizedBytes[1]);

        // Verify APP1 marker 0xFF 0xE1 is NOT in sanitized output
        var rawString = Encoding.Latin1.GetString(sanitizedBytes);
        Assert.DoesNotContain("\xFF\xE1", rawString);

        // Verify DQT 0xFF 0xDB and SOS 0xFF 0xDA are present
        Assert.Contains("\xFF\xDB", rawString);
        Assert.Contains("\xFF\xDA", rawString);
    }

    [Fact]
    public async Task PngExifStripper_RemovesTextAndExifChunks_AndPreservesIhdrAndIdat()
    {
        // Build synthetic PNG
        using var ms = new MemoryStream();
        // Signature (8 bytes)
        ms.Write([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

        // IHDR chunk: 13 bytes data + 4 bytes type + 4 bytes length + 4 bytes CRC
        WritePngChunk(ms, "IHDR", new byte[13]);

        // tEXt chunk: metadata to strip
        WritePngChunk(ms, "tEXt", Encoding.ASCII.GetBytes("Author=Dr. Santos"));

        // IDAT chunk: image data
        WritePngChunk(ms, "IDAT", [0x01, 0x02, 0x03, 0x04]);

        // IEND chunk
        WritePngChunk(ms, "IEND", []);

        ms.Position = 0;

        var (stripped, sanitizedBytes) = await PngExifStripper.StripMetadataAsync(ms);

        Assert.True(stripped);
        var rawText = Encoding.ASCII.GetString(sanitizedBytes);
        Assert.Contains("IHDR", rawText);
        Assert.Contains("IDAT", rawText);
        Assert.Contains("IEND", rawText);
        Assert.DoesNotContain("tEXt", rawText);
        Assert.DoesNotContain("Dr. Santos", rawText);
    }

    [Fact]
    public async Task PdfSecurityScanner_CleanPdf_PassesVerdict()
    {
        var cleanPdf = "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF";
        using var stream = new MemoryStream(Encoding.ASCII.GetBytes(cleanPdf));

        var (isClean, quarantineReason) = await PdfSecurityScanner.ScanPdfAsync(stream);

        Assert.True(isClean);
        Assert.Null(quarantineReason);
    }

    [Theory]
    [InlineData("/JavaScript")]
    [InlineData("/JS")]
    [InlineData("/Launch")]
    [InlineData("/EmbeddedFiles")]
    [InlineData("/SubmitForm")]
    [InlineData("/GoToR")]
    public async Task PdfSecurityScanner_DangerousTokens_AreQuarantined(string dangerousToken)
    {
        var maliciousPdf = $"%PDF-1.7\n1 0 obj\n<< /Type /Action {dangerousToken} (app.alert('pwned')) >>\nendobj\n%%EOF";
        using var stream = new MemoryStream(Encoding.ASCII.GetBytes(maliciousPdf));

        var (isClean, quarantineReason) = await PdfSecurityScanner.ScanPdfAsync(stream);

        Assert.False(isClean);
        Assert.NotNull(quarantineReason);
        Assert.Contains(dangerousToken, quarantineReason);
    }

    [Fact]
    public async Task PdfSecurityScanner_DetectsScript_HiddenInFlateDecodeStream()
    {
        // Create compressed stream containing /JavaScript
        byte[] compressedPayload;
        using (var compressMs = new MemoryStream())
        {
            using (var zlib = new ZLibStream(compressMs, CompressionLevel.Optimal, leaveOpen: true))
            {
                var payload = Encoding.ASCII.GetBytes("<< /Type /Action /JavaScript (malicious.payload()) >>");
                zlib.Write(payload);
            }
            compressedPayload = compressMs.ToArray();
        }

        using var ms = new MemoryStream();
        var header = Encoding.ASCII.GetBytes("%PDF-1.7\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n");
        ms.Write(header);
        ms.Write(compressedPayload);
        var trailer = Encoding.ASCII.GetBytes("\nendstream\nendobj\n%%EOF");
        ms.Write(trailer);

        ms.Position = 0;

        var (isClean, quarantineReason) = await PdfSecurityScanner.ScanPdfAsync(ms);

        Assert.False(isClean);
        Assert.NotNull(quarantineReason);
        Assert.Contains("/JavaScript", quarantineReason);
    }

    [Fact]
    public void MagicByteValidator_RejectsDangerousExtensions()
    {
        Assert.True(MagicByteValidator.HasDangerousExtension("report.pdf.exe"));
        Assert.True(MagicByteValidator.HasDangerousExtension("scan.bat"));
        Assert.True(MagicByteValidator.HasDangerousExtension("image.png.vbs"));
        Assert.False(MagicByteValidator.HasDangerousExtension("lab_results.pdf"));
        Assert.False(MagicByteValidator.HasDangerousExtension("chest_xray.jpg"));
    }

    [Fact]
    public async Task UploadAttachmentCommand_SanitizesAndEncrypts_CleanUpload()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var pipeline = new AttachmentPipeline();
        var inMemoryConfig = new ConfigurationBuilder().AddInMemoryCollection().Build();
        var storage = new LocalCommsStorageService(inMemoryConfig);
        var crypto = new ClinicEz.Comms.Infrastructure.Services.AttachmentCryptoService("pipeline-test-master-secret-at-least-32-chars!");

        var handler = new UploadAttachmentCommandHandler(db, pipeline, storage, crypto);

        // Build small clean JPEG
        using var ms = new MemoryStream();
        ms.Write([0xFF, 0xD8]); // SOI
        ms.Write([0xFF, 0xDB, 0x00, 0x06, 0x01, 0x02, 0x03, 0x04]); // DQT
        ms.Write([0xFF, 0xDA, 0xAA, 0xBB]); // SOS
        ms.Write([0xFF, 0xD9]); // EOI
        ms.Position = 0;

        var command = new UploadAttachmentCommand(
            ms,
            "xray.jpg",
            "image/jpeg",
            ms.Length,
            "tenant-1",
            "facility-1");

        var result = await handler.Handle(command, CancellationToken.None);

        Assert.Equal(AttachmentStatus.Clean, result.Status);
        Assert.NotEmpty(result.FileKey);
        Assert.NotEmpty(result.Sha256Checksum);

        var savedEntity = await db.MessageAttachments.FindAsync(result.AttachmentId);
        Assert.NotNull(savedEntity);
        Assert.Equal(AttachmentStatus.Clean, savedEntity.Status);
        Assert.NotEmpty(savedEntity.EncryptionIvBase64);
        Assert.NotEmpty(savedEntity.EncryptionTagBase64);
    }

    [Fact]
    public async Task UploadAttachmentCommand_Quarantines_MaliciousPdf()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var pipeline = new AttachmentPipeline();
        var inMemoryConfig = new ConfigurationBuilder().AddInMemoryCollection().Build();
        var storage = new LocalCommsStorageService(inMemoryConfig);
        var crypto = new ClinicEz.Comms.Infrastructure.Services.AttachmentCryptoService("pipeline-test-master-secret-at-least-32-chars!");

        var handler = new UploadAttachmentCommandHandler(db, pipeline, storage, crypto);

        var maliciousPdf = "%PDF-1.7\n<< /JS (alert(1)) >>\n%%EOF";
        using var ms = new MemoryStream(Encoding.ASCII.GetBytes(maliciousPdf));

        var command = new UploadAttachmentCommand(
            ms,
            "infected.pdf",
            "application/pdf",
            ms.Length,
            "tenant-1",
            "facility-1");

        var result = await handler.Handle(command, CancellationToken.None);

        Assert.Equal(AttachmentStatus.Quarantined, result.Status);
        Assert.NotNull(result.QuarantineReason);
        Assert.Contains("/JS", result.QuarantineReason);

        var savedEntity = await db.MessageAttachments.FindAsync(result.AttachmentId);
        Assert.NotNull(savedEntity);
        Assert.Equal(AttachmentStatus.Quarantined, savedEntity.Status);
    }

    [Fact]
    public async Task AttachmentPipeline_ValidVoiceAudioFormats_PassMagicByteValidation()
    {
        var pipeline = new AttachmentPipeline();

        byte[] webmBytes = [0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81, 0x01, 0x42, 0xF7, 0x81];
        using (var ms = new MemoryStream(webmBytes))
        {
            var res = await pipeline.ProcessAsync(ms, "voice-note.webm", "audio/webm");
            Assert.True(res.IsClean);
            Assert.Equal("audio/webm", res.ContentType);
        }

        byte[] oggBytes = [0x4F, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00];
        using (var ms = new MemoryStream(oggBytes))
        {
            var res = await pipeline.ProcessAsync(ms, "voice-note.ogg", "audio/ogg");
            Assert.True(res.IsClean);
            Assert.Equal("audio/ogg", res.ContentType);
        }

        byte[] wavBytes = [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45];
        using (var ms = new MemoryStream(wavBytes))
        {
            var res = await pipeline.ProcessAsync(ms, "voice-note.wav", "audio/wav");
            Assert.True(res.IsClean);
            Assert.Equal("audio/wav", res.ContentType);
        }

        byte[] m4aBytes = [0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4D, 0x34, 0x41, 0x20];
        using (var ms = new MemoryStream(m4aBytes))
        {
            var res = await pipeline.ProcessAsync(ms, "voice-note.m4a", "audio/mp4");
            Assert.True(res.IsClean);
            Assert.Equal("audio/mp4", res.ContentType);
        }

        // Spoofed .webm containing plain text must be rejected
        byte[] spoofedBytes = Encoding.ASCII.GetBytes("not a real webm audio stream");
        using (var ms = new MemoryStream(spoofedBytes))
        {
            var res = await pipeline.ProcessAsync(ms, "spoofed.webm", "audio/webm");
            Assert.False(res.IsClean);
            Assert.Contains("Magic bytes mismatch", res.QuarantineReason ?? string.Empty);
        }
    }

    [Fact]
    public async Task UploadAttachmentCommand_EnforcesServerSideCategoryValidation()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var pipeline = new AttachmentPipeline();
        var inMemoryConfig = new ConfigurationBuilder().AddInMemoryCollection().Build();
        var storage = new LocalCommsStorageService(inMemoryConfig);
        var crypto = new ClinicEz.Comms.Infrastructure.Services.AttachmentCryptoService("pipeline-test-master-secret-at-least-32-chars!");
        var handler = new UploadAttachmentCommandHandler(db, pipeline, storage, crypto);

        // Clean PDF uploaded under "image" category MUST be rejected server-side
        var cleanPdf = "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF";
        using (var ms = new MemoryStream(Encoding.ASCII.GetBytes(cleanPdf)))
        {
            var ex = await Assert.ThrowsAsync<ClinicEz.Shared.Exceptions.ValidationException>(() =>
                handler.Handle(
                    new UploadAttachmentCommand(ms, "report.pdf", "application/pdf", ms.Length, "tenant-1", "facility-1", "image"),
                    CancellationToken.None));
            Assert.Contains("supported image", ex.Message, StringComparison.OrdinalIgnoreCase);
        }

        // Clean PDF uploaded under "document" category MUST succeed
        using (var ms = new MemoryStream(Encoding.ASCII.GetBytes(cleanPdf)))
        {
            var res = await handler.Handle(
                new UploadAttachmentCommand(ms, "report.pdf", "application/pdf", ms.Length, "tenant-1", "facility-1", "document"),
                CancellationToken.None);
            Assert.Equal(AttachmentStatus.Clean, res.Status);
            Assert.Equal("application/pdf", res.ContentType);
        }

        // Valid PNG uploaded under "document" category MUST be rejected server-side
        using var pngStream = new MemoryStream();
        pngStream.Write([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
        WritePngChunk(pngStream, "IHDR", new byte[13]);
        WritePngChunk(pngStream, "IEND", []);
        var pngBytes = pngStream.ToArray();

        using (var ms = new MemoryStream(pngBytes))
        {
            var ex = await Assert.ThrowsAsync<ClinicEz.Shared.Exceptions.ValidationException>(() =>
                handler.Handle(
                    new UploadAttachmentCommand(ms, "scan.png", "image/png", ms.Length, "tenant-1", "facility-1", "document"),
                    CancellationToken.None));
            Assert.Contains("supported document", ex.Message, StringComparison.OrdinalIgnoreCase);
        }

        // Valid PNG uploaded under "image" category MUST succeed
        using (var ms = new MemoryStream(pngBytes))
        {
            var res = await handler.Handle(
                new UploadAttachmentCommand(ms, "scan.png", "image/png", ms.Length, "tenant-1", "facility-1", "image"),
                CancellationToken.None);
            Assert.Equal(AttachmentStatus.Clean, res.Status);
            Assert.Equal("image/png", res.ContentType);
        }

        // Unrecognized category MUST be rejected server-side
        using (var ms = new MemoryStream(pngBytes))
        {
            await Assert.ThrowsAsync<ClinicEz.Shared.Exceptions.ValidationException>(() =>
                handler.Handle(
                    new UploadAttachmentCommand(ms, "scan.png", "image/png", ms.Length, "tenant-1", "facility-1", "executable"),
                    CancellationToken.None));
        }
    }

    [Fact]
    public async Task UploadAttachmentCommand_EnforcesServerSidePerCategoryFileSizeLimits()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var pipeline = new AttachmentPipeline();
        var inMemoryConfig = new ConfigurationBuilder().AddInMemoryCollection().Build();
        var storage = new LocalCommsStorageService(inMemoryConfig);
        var crypto = new ClinicEz.Comms.Infrastructure.Services.AttachmentCryptoService("pipeline-test-master-secret-at-least-32-chars!");
        var handler = new UploadAttachmentCommandHandler(db, pipeline, storage, crypto);

        // Image > 5 MB must be rejected server-side
        using (var ms = new MemoryStream([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))
        {
            var ex = await Assert.ThrowsAsync<ClinicEz.Shared.Exceptions.ValidationException>(() =>
                handler.Handle(
                    new UploadAttachmentCommand(
                        ms,
                        "large-photo.png",
                        "image/png",
                        UploadAttachmentCommandHandler.MaxImageSizeBytes + 1,
                        "tenant-1",
                        "facility-1",
                        "image"),
                    CancellationToken.None));
            Assert.Contains("5 MB", ex.Message);
        }

        // Voice audio > 5 MB must be rejected server-side
        using (var ms = new MemoryStream([0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81]))
        {
            var ex = await Assert.ThrowsAsync<ClinicEz.Shared.Exceptions.ValidationException>(() =>
                handler.Handle(
                    new UploadAttachmentCommand(
                        ms,
                        "long-voice.webm",
                        "audio/webm",
                        UploadAttachmentCommandHandler.MaxAudioSizeBytes + 1,
                        "tenant-1",
                        "facility-1",
                        "audio"),
                    CancellationToken.None));
            Assert.Contains("5 MB", ex.Message);
        }

        // PDF document > 10 MB must be rejected server-side
        using (var ms = new MemoryStream(Encoding.ASCII.GetBytes("%PDF-1.4\n%%EOF")))
        {
            var ex = await Assert.ThrowsAsync<ClinicEz.Shared.Exceptions.ValidationException>(() =>
                handler.Handle(
                    new UploadAttachmentCommand(
                        ms,
                        "huge.pdf",
                        "application/pdf",
                        UploadAttachmentCommandHandler.MaxDocumentSizeBytes + 1,
                        "tenant-1",
                        "facility-1",
                        "document"),
                    CancellationToken.None));
            Assert.Contains("10MB", ex.Message);
        }
    }

    [Fact]
    public void AttachmentsController_TryGenerateThumbnail_DownscalesLargeImageToCompactWebp()
    {
        using var srcImage = new SixLabors.ImageSharp.Image<SixLabors.ImageSharp.PixelFormats.Rgba32>(1200, 900);
        using var srcStream = new MemoryStream();
        SixLabors.ImageSharp.ImageExtensions.SaveAsPng(srcImage, srcStream);
        var srcBytes = srcStream.ToArray();

        var ok = ClinicEz.Comms.Api.Controllers.AttachmentsController.TryGenerateThumbnail(
            srcBytes,
            "image/png",
            360,
            out var thumbBytes,
            out var thumbMime);

        Assert.True(ok);
        Assert.Equal("image/webp", thumbMime);
        Assert.NotEmpty(thumbBytes);

        using var decodedThumb = SixLabors.ImageSharp.Image.Load(thumbBytes);
        Assert.Equal(360, decodedThumb.Width);
        Assert.Equal(270, decodedThumb.Height);
    }

    [Fact]
    public async Task GetConversationMessagesQuery_CursorPagination_ReturnsLatestFirstAndLoadsEarlierChronologically()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var convId = Guid.NewGuid();
        var conv = new ClinicEz.Comms.Domain.Entities.Conversation
        {
            Id = convId,
            TenantId = "tenant-1",
            FacilityId = "facility-1",
            Scope = ClinicEz.Shared.Interop.Contracts.ConversationScope.Direct,
            Title = "Dr. Santos",
            CreatedBy = "staff-1",
            CreatedAtUtc = DateTime.UtcNow,
            LastSeq = 45,
            MessageCount = 45,
        };
        conv.Participants.Add(new ClinicEz.Comms.Domain.Entities.Participant
        {
            Id = Guid.NewGuid(),
            ConversationId = convId,
            TenantId = "tenant-1",
            ParticipantType = "Staff",
            ParticipantId = "staff-1",
            DisplayName = "Dr. Alice",
            Role = "Owner",
            JoinedAtUtc = DateTime.UtcNow,
        });
        db.Conversations.Add(conv);

        for (var seq = 1; seq <= 45; seq++)
        {
            db.Messages.Add(new ClinicEz.Comms.Domain.Entities.Message
            {
                Id = Guid.NewGuid(),
                ConversationId = convId,
                TenantId = "tenant-1",
                FacilityId = "facility-1",
                Seq = seq,
                SenderType = "Staff",
                SenderId = "staff-1",
                SenderDisplayName = "Dr. Alice",
                ContentText = $"Message #{seq}",
                Visibility = ClinicEz.Shared.Interop.Contracts.MessageVisibility.Public,
                State = ClinicEz.Shared.Interop.Contracts.DeliveryState.Received,
                ClientSentAtUtc = DateTime.UtcNow.AddMinutes(seq),
                ServerReceivedAtUtc = DateTime.UtcNow.AddMinutes(seq),
                RetentionDeadlineUtc = DateTime.UtcNow.AddYears(10),
            });
        }
        await db.SaveChangesAsync();

        var handler = new ClinicEz.Comms.Application.Features.Messages.Queries.GetConversationMessagesQueryHandler(db);

        // Page 1: Latest 20 messages (seq 26..45)
        var page1 = await handler.Handle(
            new ClinicEz.Comms.Application.Features.Messages.Queries.GetConversationMessagesQuery(
                convId, "tenant-1", BeforeSeq: null, Limit: 20, StaffId: "staff-1", FacilityId: "facility-1"),
            CancellationToken.None);
        Assert.NotNull(page1);
        Assert.Equal(20, page1!.Items.Count);
        Assert.True(page1.HasMore);
        Assert.Equal(26, page1.Items[0].Seq);
        Assert.Equal(45, page1.Items[^1].Seq);
        Assert.Equal(26, page1.NextBeforeSeq);

        // Page 2: Cursor beforeSeq=26 -> seq 6..25
        var page2 = await handler.Handle(
            new ClinicEz.Comms.Application.Features.Messages.Queries.GetConversationMessagesQuery(
                convId, "tenant-1", BeforeSeq: page1.NextBeforeSeq, Limit: 20, StaffId: "staff-1", FacilityId: "facility-1"),
            CancellationToken.None);
        Assert.NotNull(page2);
        Assert.Equal(20, page2!.Items.Count);
        Assert.True(page2.HasMore);
        Assert.Equal(6, page2.Items[0].Seq);
        Assert.Equal(25, page2.Items[^1].Seq);
        Assert.Equal(6, page2.NextBeforeSeq);

        // Page 3: Cursor beforeSeq=6 -> seq 1..5, HasMore = false
        var page3 = await handler.Handle(
            new ClinicEz.Comms.Application.Features.Messages.Queries.GetConversationMessagesQuery(
                convId, "tenant-1", BeforeSeq: page2.NextBeforeSeq, Limit: 20, StaffId: "staff-1", FacilityId: "facility-1"),
            CancellationToken.None);
        Assert.NotNull(page3);
        Assert.Equal(5, page3!.Items.Count);
        Assert.False(page3.HasMore);
        Assert.Equal(1, page3.Items[0].Seq);
        Assert.Equal(5, page3.Items[^1].Seq);
        Assert.Null(page3.NextBeforeSeq);

        // Unauthorized outsider on Direct conversation gets null
        var outsider = await handler.Handle(
            new ClinicEz.Comms.Application.Features.Messages.Queries.GetConversationMessagesQuery(
                convId, "tenant-1", BeforeSeq: null, Limit: 20, StaffId: "outsider-99", FacilityId: "facility-1"),
            CancellationToken.None);
        Assert.Null(outsider);
    }

    [Fact]
    public async Task SignedInlineViewLink_ValidatesHmacExpiryTenantAndQuarantine()
    {
        var db = TestDbContextFactory.CreateInMemory();

        var cleanId = Guid.NewGuid();
        var quarantinedId = Guid.NewGuid();
        var pngBytes = new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x01, 0x02 };
        var crypto = new ClinicEz.Comms.Infrastructure.Services.AttachmentCryptoService("pipeline-viewlink-test-master-secret-32chars!");
        var encrypted = await crypto.EncryptAsync(pngBytes, "tenant-1", "facility-1");
        var cleanStoragePath = $"tenants/tenant-1/clinics/facility-1/comms/attachments/2026/12/{cleanId:N}.cez";
        var quarantinedStoragePath = $"tenants/tenant-1/clinics/facility-1/comms/attachments/2026/12/{quarantinedId:N}.cez";

        db.MessageAttachments.Add(new ClinicEz.Comms.Domain.Entities.MessageAttachment
        {
            Id = cleanId,
            TenantId = "tenant-1",
            FacilityId = "facility-1",
            SafeFileName = "yakap.png",
            ContentType = "image/png",
            OriginalSizeBytes = pngBytes.Length,
            SanitizedSizeBytes = pngBytes.Length,
            StoragePath = cleanStoragePath,
            EncryptionAlgorithm = encrypted.Metadata.Algorithm,
            EncryptionKeyId = encrypted.Metadata.KeyId,
            EncryptionIvBase64 = encrypted.Metadata.IvBase64,
            EncryptionTagBase64 = encrypted.Metadata.TagBase64,
            WrappedKeyJson = encrypted.Metadata.WrappedKeyJson,
            Status = ClinicEz.Comms.Domain.Enums.AttachmentStatus.Clean
        });
        db.MessageAttachments.Add(new ClinicEz.Comms.Domain.Entities.MessageAttachment
        {
            Id = quarantinedId,
            TenantId = "tenant-1",
            FacilityId = "facility-1",
            SafeFileName = "bad.pdf",
            ContentType = "application/pdf",
            OriginalSizeBytes = 10,
            SanitizedSizeBytes = 10,
            StoragePath = quarantinedStoragePath,
            Status = ClinicEz.Comms.Domain.Enums.AttachmentStatus.Quarantined
        });
        await db.SaveChangesAsync();

        var storageMock = new Moq.Mock<ClinicEz.Comms.Application.Common.Interfaces.ICommsStorageService>();
        storageMock.Setup(s => s.ReadEncryptedAttachmentAsync(cleanStoragePath, Moq.It.IsAny<CancellationToken>()))
            .Returns(Task.FromResult<byte[]?>(encrypted.Ciphertext));
        var mediatorMock = new Moq.Mock<MediatR.IMediator>();

        var controller = new ClinicEz.Comms.Api.Controllers.AttachmentsController(
            mediatorMock.Object,
            db,
            storageMock.Object,
            crypto);

        var httpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        httpContext.User = new System.Security.Claims.ClaimsPrincipal(new System.Security.Claims.ClaimsIdentity(new[]
        {
            new System.Security.Claims.Claim("tenant_id", "tenant-1"),
            new System.Security.Claims.Claim("facility_id", "facility-1"),
            new System.Security.Claims.Claim("sub", "staff-user-1")
        }, "TestAuth"));
        controller.ControllerContext = new Microsoft.AspNetCore.Mvc.ControllerContext { HttpContext = httpContext };

        // 1. CreateViewLink succeeds for Clean attachment and mints an HttpOnly session-binding cookie
        var linkAction = await controller.CreateViewLink(cleanId, CancellationToken.None);
        var okObj = Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(linkAction);
        var viewUrlProp = okObj.Value!.GetType().GetProperty("viewUrl");
        var viewUrl = Assert.IsType<string>(viewUrlProp!.GetValue(okObj.Value));
        Assert.Contains($"/api/v1/comms/attachments/{cleanId}/view?", viewUrl);

        var setCookieHeader = httpContext.Response.Headers["Set-Cookie"].ToString();
        Assert.Contains(ClinicEz.Comms.Api.Controllers.AttachmentsController.ViewSessionCookieName + "=", setCookieHeader);
        Assert.Contains("httponly", setCookieHeader, StringComparison.OrdinalIgnoreCase);

        // Extract the minted session cookie value
        var cookiePrefix = ClinicEz.Comms.Api.Controllers.AttachmentsController.ViewSessionCookieName + "=";
        var startIdx = setCookieHeader.IndexOf(cookiePrefix, StringComparison.Ordinal) + cookiePrefix.Length;
        var endIdx = setCookieHeader.IndexOf(';', startIdx);
        var mintedCookie = endIdx > startIdx ? setCookieHeader[startIdx..endIdx] : setCookieHeader[startIdx..];
        Assert.True(mintedCookie.Length >= 32);

        var query = Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(new Uri("http://test" + viewUrl).Query);
        var t = query["t"].ToString();
        var f = query["f"].ToString();
        var u = query["u"].ToString();
        var exp = long.Parse(query["exp"].ToString());
        var sig = query["sig"].ToString();
        Assert.Equal("facility-1", f);

        // 2. Opening the copied URL WITHOUT the active browser session cookie is strictly rejected (401)
        var unsharedCtx = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        controller.ControllerContext = new Microsoft.AspNetCore.Mvc.ControllerContext { HttpContext = unsharedCtx };
        var noCookieResult = await controller.ViewInline(cleanId, t, f, u, exp, sig, CancellationToken.None);
        Assert.IsType<Microsoft.AspNetCore.Mvc.UnauthorizedObjectResult>(noCookieResult);

        // 3. Opening the copied URL from a DIFFERENT session cookie is strictly rejected (401)
        var otherSessCtx = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        otherSessCtx.Request.Headers["Cookie"] = $"{ClinicEz.Comms.Api.Controllers.AttachmentsController.ViewSessionCookieName}=different-session-token-12345678901234567890";
        controller.ControllerContext = new Microsoft.AspNetCore.Mvc.ControllerContext { HttpContext = otherSessCtx };
        var wrongCookieResult = await controller.ViewInline(cleanId, t, f, u, exp, sig, CancellationToken.None);
        Assert.IsType<Microsoft.AspNetCore.Mvc.UnauthorizedObjectResult>(wrongCookieResult);

        // 4. Opening within the SAME active browser session succeeds with inline + no-store + noindex headers
        var activeSessCtx = new Microsoft.AspNetCore.Http.DefaultHttpContext();
        activeSessCtx.Request.Headers["Cookie"] = $"{ClinicEz.Comms.Api.Controllers.AttachmentsController.ViewSessionCookieName}={mintedCookie}";
        controller.ControllerContext = new Microsoft.AspNetCore.Mvc.ControllerContext { HttpContext = activeSessCtx };
        var viewResult = await controller.ViewInline(cleanId, t, f, u, exp, sig, CancellationToken.None);
        var fileResult = Assert.IsType<Microsoft.AspNetCore.Mvc.FileContentResult>(viewResult);
        Assert.Equal("image/png", fileResult.ContentType);
        Assert.Equal(pngBytes, fileResult.FileContents);
        Assert.Contains("inline", activeSessCtx.Response.Headers["Content-Disposition"].ToString());
        Assert.Equal("private, no-store, max-age=0", activeSessCtx.Response.Headers["Cache-Control"].ToString());
        Assert.Equal("noindex, nofollow", activeSessCtx.Response.Headers["X-Robots-Tag"].ToString());

        // 5. Tampered signature rejected with 401
        var badSig = await controller.ViewInline(cleanId, t, f, u, exp, sig + "x", CancellationToken.None);
        Assert.IsType<Microsoft.AspNetCore.Mvc.UnauthorizedObjectResult>(badSig);

        // 6. Cross-tenant, cross-clinic, or cross-user query rejected with 401
        var crossTenant = await controller.ViewInline(cleanId, "tenant-other", f, u, exp, sig, CancellationToken.None);
        Assert.IsType<Microsoft.AspNetCore.Mvc.UnauthorizedObjectResult>(crossTenant);
        var crossClinic = await controller.ViewInline(cleanId, t, "facility-other", u, exp, sig, CancellationToken.None);
        Assert.IsType<Microsoft.AspNetCore.Mvc.UnauthorizedObjectResult>(crossClinic);
        var crossUser = await controller.ViewInline(cleanId, t, f, "staff-user-other", exp, sig, CancellationToken.None);
        Assert.IsType<Microsoft.AspNetCore.Mvc.UnauthorizedObjectResult>(crossUser);

        // 7. Expired timestamp rejected with 401
        var expired = await controller.ViewInline(cleanId, t, f, u, DateTimeOffset.UtcNow.AddMinutes(-5).ToUnixTimeSeconds(), sig, CancellationToken.None);
        Assert.IsType<Microsoft.AspNetCore.Mvc.UnauthorizedObjectResult>(expired);

        // 8. Quarantined attachment rejected with 403 on CreateViewLink
        controller.ControllerContext = new Microsoft.AspNetCore.Mvc.ControllerContext { HttpContext = httpContext };
        var qRes = await controller.CreateViewLink(quarantinedId, CancellationToken.None);
        var qObj = Assert.IsType<Microsoft.AspNetCore.Mvc.ObjectResult>(qRes);
        Assert.Equal(403, qObj.StatusCode);
    }

    private static void WritePngChunk(Stream stream, string type, byte[] data)
    {
        // 4 bytes length
        var lenBytes = BitConverter.GetBytes((uint)data.Length);
        if (BitConverter.IsLittleEndian) Array.Reverse(lenBytes);
        stream.Write(lenBytes);

        // 4 bytes type
        var typeBytes = Encoding.ASCII.GetBytes(type);
        stream.Write(typeBytes);

        // Data
        if (data.Length > 0)
        {
            stream.Write(data);
        }

        // 4 bytes dummy CRC
        stream.Write([0x00, 0x00, 0x00, 0x00]);
    }
}
