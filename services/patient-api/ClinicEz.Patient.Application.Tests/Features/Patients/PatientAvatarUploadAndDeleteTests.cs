using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.Helpers;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Patients.Commands.DeletePatientAvatar;
using ClinicEz.Patient.Application.Features.Patients.Commands.UploadPatientAvatar;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interfaces;
using FluentAssertions;
using NSubstitute;
using Xunit;
using PatientEntity = ClinicEz.Patient.Domain.Entities.Patient;

namespace ClinicEz.Patient.Application.Tests.Features.Patients;

public sealed class PatientAvatarUploadAndDeleteTests
{
    private static byte[] ValidJpegBytes() =>
        [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0xFF, 0xD9];

    private static byte[] ValidPngBytes() =>
        [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52];

    private static byte[] ValidWebpBytes() =>
        [0x52, 0x49, 0x46, 0x46, 0x1A, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20];

    [Fact]
    public void ValidateAvatarUpload_AcceptsValidFormats_AndCompressedWebpWithPngFilename()
    {
        var jpeg = PatientAvatarUrlResolver.ValidateAvatarUpload("photo.jpg", "image/jpg", ValidJpegBytes());
        jpeg.Extension.Should().Be(".jpg");
        jpeg.ContentType.Should().Be("image/jpeg");

        var png = PatientAvatarUrlResolver.ValidateAvatarUpload("avatar.png", "image/png; charset=utf-8", ValidPngBytes());
        png.Extension.Should().Be(".png");
        png.ContentType.Should().Be("image/png");

        // Web compression converts PNG to WebP while preserving the original .png filename
        var compressedWebp = PatientAvatarUrlResolver.ValidateAvatarUpload("avatar.png", "image/webp", ValidWebpBytes());
        compressedWebp.Extension.Should().Be(".webp");
        compressedWebp.ContentType.Should().Be("image/webp");

        var octetStream = PatientAvatarUrlResolver.ValidateAvatarUpload("blob", "application/octet-stream", ValidJpegBytes());
        octetStream.Extension.Should().Be(".jpg");
        octetStream.ContentType.Should().Be("image/jpeg");
    }

    [Fact]
    public void ValidateAvatarUpload_RejectsInvalidPayloads()
    {
        Action empty = () => PatientAvatarUrlResolver.ValidateAvatarUpload("a.jpg", "image/jpeg", []);
        empty.Should().Throw<ValidationException>();

        Action oversized = () => PatientAvatarUrlResolver.ValidateAvatarUpload(
            "big.jpg", "image/jpeg", new byte[PatientAvatarUrlResolver.MaxAvatarSizeBytes + 1]);
        oversized.Should().Throw<ValidationException>();

        Action corrupt = () => PatientAvatarUrlResolver.ValidateAvatarUpload(
            "bad.jpg", "image/jpeg", [0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x34]); // PDF header
        corrupt.Should().Throw<ValidationException>();

        Action mimeMismatch = () => PatientAvatarUrlResolver.ValidateAvatarUpload(
            "bad.png", "image/png", ValidJpegBytes());
        mimeMismatch.Should().Throw<ValidationException>();

        Action badMime = () => PatientAvatarUrlResolver.ValidateAvatarUpload(
            "bad.svg", "image/svg+xml", ValidPngBytes());
        badMime.Should().Throw<ValidationException>();

        Action badExt = () => PatientAvatarUrlResolver.ValidateAvatarUpload(
            "bad.svg", "image/png", ValidPngBytes());
        badExt.Should().Throw<ValidationException>();
    }

    [Fact]
    public async Task UploadPatientAvatar_EncryptsSavesVersionedKeyUpdatesPatientAndDeletesOldR2Key()
    {
        var pid = Guid.NewGuid();
        var oldKey = $"patients/{pid:D}/avatar/{pid:D}.cez";
        var patient = new PatientEntity
        {
            Id = pid,
            ClinicEzId = "CE-AVTR-0001",
            FirstName = "Maria",
            LastName = "Clara",
            AvatarUrl = oldKey,
            AvatarContentType = "image/jpeg",
            AvatarEncryptionAlgorithm = "AES-256-GCM",
            AvatarEncryptedHash = "oldhash1234567890"
        };

        var repo = Substitute.For<IPatientRepository>();
        repo.GetByIdAsync(pid, Arg.Any<CancellationToken>()).Returns(patient);

        var encryptedPayload = new PatientEncryptedPayload(
            Ciphertext: [1, 2, 3, 4],
            IvBase64: "iv-new",
            TagBase64: "tag-new",
            EncryptedHash: "abcdef1234567890abcdef1234567890",
            EncryptedSizeBytes: 4,
            WrappedKeyJson: "{\"Alg\":\"AES-256-GCM\",\"Kid\":\"key-v2\",\"Iv\":\"x\",\"Tag\":\"y\",\"CipherText\":\"z\"}");

        var crypto = Substitute.For<IPatientEncryptionService>();
        crypto.EncryptAsync(pid, Arg.Any<byte[]>(), Arg.Any<CancellationToken>()).Returns(encryptedPayload);

        var storage = Substitute.For<IStorageService>();
        storage.SaveEncryptedAsync(Arg.Any<string>(), Arg.Any<byte[]>(), Arg.Any<CancellationToken>())
            .Returns(call => call.ArgAt<string>(0));

        var uow = Substitute.For<IUnitOfWork>();
        var currentUser = Substitute.For<ICurrentUserService>();
        currentUser.UserId.Returns("user_clerk_123");

        var handler = new UploadPatientAvatarCommandHandler(repo, crypto, storage, uow, currentUser);
        var png = ValidPngBytes();
        var dto = await handler.Handle(
            new UploadPatientAvatarCommand(pid, "avatar.png", "image/png", png.Length, png),
            CancellationToken.None);

        dto.Id.Should().Be(pid);
        dto.AvatarUrl.Should().Be($"/api/v1/patients/{pid:D}/avatar?v=abcdef123456");

        patient.AvatarUrl.Should().StartWith($"patients/{pid:D}/avatar/");
        patient.AvatarUrl.Should().EndWith(".cez");
        patient.AvatarUrl.Should().NotBe(oldKey);
        patient.AvatarContentType.Should().Be("image/png");
        patient.AvatarEncryptionAlgorithm.Should().Be("AES-256-GCM");
        patient.AvatarEncryptionKeyId.Should().Be("key-v2");
        patient.AvatarEncryptionIvBase64.Should().Be("iv-new");
        patient.AvatarEncryptionTagBase64.Should().Be("tag-new");
        patient.AvatarEncryptedSizeBytes.Should().Be(4);
        patient.AvatarEncryptedHash.Should().Be("abcdef1234567890abcdef1234567890");
        patient.UpdatedBy.Should().Be("user_clerk_123");

        repo.Received(1).Update(patient);
        await uow.Received(1).SaveChangesAsync(Arg.Any<CancellationToken>());
        await storage.Received(1).DeleteAsync(oldKey, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task UploadPatientAvatar_DoesNotDeleteExternalLegacyUrl_AndCleansUpNewObjectIfSaveFails()
    {
        var pid = Guid.NewGuid();
        var patient = new PatientEntity
        {
            Id = pid,
            ClinicEzId = "CE-AVTR-0002",
            FirstName = "Jose",
            LastName = "Rizal",
            AvatarUrl = "https://images.clerk.dev/uploaded/img_legacy",
            AvatarEncryptionAlgorithm = null
        };

        var repo = Substitute.For<IPatientRepository>();
        repo.GetByIdAsync(pid, Arg.Any<CancellationToken>()).Returns(patient);

        var encryptedPayload = new PatientEncryptedPayload(
            Ciphertext: [5, 6, 7],
            IvBase64: "iv",
            TagBase64: "tag",
            EncryptedHash: "1122334455667788",
            EncryptedSizeBytes: 3,
            WrappedKeyJson: "{\"Kid\":\"pmk-v1\"}");

        var crypto = Substitute.For<IPatientEncryptionService>();
        crypto.EncryptAsync(pid, Arg.Any<byte[]>(), Arg.Any<CancellationToken>()).Returns(encryptedPayload);

        var storage = Substitute.For<IStorageService>();
        string? savedNewKey = null;
        storage.SaveEncryptedAsync(Arg.Any<string>(), Arg.Any<byte[]>(), Arg.Any<CancellationToken>())
            .Returns(call =>
            {
                savedNewKey = call.ArgAt<string>(0);
                return savedNewKey;
            });

        var uow = Substitute.For<IUnitOfWork>();
        uow.SaveChangesAsync(Arg.Any<CancellationToken>())
            .Returns<Task<int>>(_ => throw new InvalidOperationException("DB write failed"));

        var handler = new UploadPatientAvatarCommandHandler(repo, crypto, storage, uow);
        var jpeg = ValidJpegBytes();

        var act = () => handler.Handle(
            new UploadPatientAvatarCommand(pid, "photo.jpg", "image/jpeg", jpeg.Length, jpeg),
            CancellationToken.None);

        await act.Should().ThrowAsync<InvalidOperationException>();
        savedNewKey.Should().NotBeNullOrWhiteSpace();
        await storage.Received(1).DeleteAsync(savedNewKey!, Arg.Any<CancellationToken>());
        await storage.DidNotReceive().DeleteAsync("https://images.clerk.dev/uploaded/img_legacy", Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task UploadPatientAvatar_ThrowsNotFoundWhenPatientMissing()
    {
        var pid = Guid.NewGuid();
        var repo = Substitute.For<IPatientRepository>();
        repo.GetByIdAsync(pid, Arg.Any<CancellationToken>()).Returns((PatientEntity?)null);

        var handler = new UploadPatientAvatarCommandHandler(
            repo,
            Substitute.For<IPatientEncryptionService>(),
            Substitute.For<IStorageService>(),
            Substitute.For<IUnitOfWork>());

        var jpeg = ValidJpegBytes();
        var act = () => handler.Handle(
            new UploadPatientAvatarCommand(pid, "photo.jpg", "image/jpeg", jpeg.Length, jpeg),
            CancellationToken.None);

        await act.Should().ThrowAsync<NotFoundException>();
    }

    [Fact]
    public async Task DeletePatientAvatar_ClearsMetadataAndDeletesEncryptedObject()
    {
        var pid = Guid.NewGuid();
        var storedKey = $"patients/{pid:D}/avatar/abc123.cez";
        var patient = new PatientEntity
        {
            Id = pid,
            ClinicEzId = "CE-AVTR-0003",
            FirstName = "Ana",
            LastName = "Reyes",
            AvatarUrl = storedKey,
            AvatarContentType = "image/png",
            AvatarEncryptionAlgorithm = "AES-256-GCM",
            AvatarEncryptionKeyId = "pmk-v1",
            AvatarEncryptionIvBase64 = "iv",
            AvatarEncryptionTagBase64 = "tag",
            AvatarEncryptedSizeBytes = 128,
            AvatarEncryptedHash = "hash1234",
            AvatarWrappedKeyJson = "{}"
        };

        var repo = Substitute.For<IPatientRepository>();
        repo.GetByIdAsync(pid, Arg.Any<CancellationToken>()).Returns(patient);

        var storage = Substitute.For<IStorageService>();
        var uow = Substitute.For<IUnitOfWork>();

        var handler = new DeletePatientAvatarCommandHandler(repo, storage, uow);
        var dto = await handler.Handle(new DeletePatientAvatarCommand(pid), CancellationToken.None);

        dto.AvatarUrl.Should().BeNull();
        patient.AvatarUrl.Should().BeNull();
        patient.AvatarContentType.Should().BeNull();
        patient.AvatarEncryptionAlgorithm.Should().BeNull();
        patient.AvatarEncryptionKeyId.Should().BeNull();
        patient.AvatarEncryptionIvBase64.Should().BeNull();
        patient.AvatarEncryptionTagBase64.Should().BeNull();
        patient.AvatarEncryptedSizeBytes.Should().BeNull();
        patient.AvatarEncryptedHash.Should().BeNull();
        patient.AvatarWrappedKeyJson.Should().BeNull();

        await uow.Received(1).SaveChangesAsync(Arg.Any<CancellationToken>());
        await storage.Received(1).DeleteAsync(storedKey, Arg.Any<CancellationToken>());
    }
}
