using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Controllers;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Settings.Commands;
using ClinicEz.Clinic.Application.Features.Settings.Services;
using ClinicEz.Clinic.Application.Features.Staff;
using ClinicEz.Clinic.Application.Features.Staff.Commands;
using ClinicEz.Clinic.Application.Features.Staff.DTOs;
using ClinicEz.Clinic.Application.Features.Staff.Queries;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using NSubstitute;
using Xunit;
using ValidationException = ClinicEz.Shared.Exceptions.ValidationException;

namespace ClinicEz.Clinic.Application.Tests.Staff;

public sealed class StaffAvatarTests
{
    private static byte[] CreateValidJpegBytes() =>
        [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0xFF, 0xD9];

    private static byte[] CreateValidPngBytes() =>
        [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52];

    private static byte[] CreateValidWebpBytes() =>
        [0x52, 0x49, 0x46, 0x46, 0x1A, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20];

    private sealed class InMemoryClinicStorageService : IClinicStorageService
    {
        public ConcurrentDictionary<string, byte[]> Files { get; } = new(StringComparer.Ordinal);
        public List<string> DeletedKeys { get; } = new();
        public bool ThrowOnDelete { get; set; }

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
                throw new FileNotFoundException($"Missing key {storageKey}");
            }

            return Task.FromResult(data.ToArray());
        }

        public Task<Stream> OpenReadEncryptedStreamAsync(string storageKey, CancellationToken cancellationToken = default)
        {
            if (!Files.TryGetValue(storageKey, out var data))
            {
                throw new FileNotFoundException($"Missing key {storageKey}");
            }

            return Task.FromResult<Stream>(new MemoryStream(data.ToArray()));
        }

        public Task DeleteEncryptedFileAsync(string storageKey, CancellationToken cancellationToken = default)
        {
            DeletedKeys.Add(storageKey);
            if (ThrowOnDelete)
            {
                throw new IOException("Simulated storage deletion failure.");
            }

            Files.TryRemove(storageKey, out _);
            return Task.CompletedTask;
        }

        public Task<bool> FileExistsAsync(string storageKey, CancellationToken cancellationToken = default) =>
            Task.FromResult(Files.ContainsKey(storageKey));
    }

    private sealed class XorTestEncryptionService : IClinicEncryptionService
    {
        private static byte[] Transform(byte[] data, string tenantId, Guid clinicId)
        {
            var mask = SHA256.HashData(Encoding.UTF8.GetBytes($"{tenantId}:{clinicId:D}"));
            var output = new byte[data.Length];
            for (var i = 0; i < data.Length; i++)
            {
                output[i] = (byte)(data[i] ^ mask[i % mask.Length]);
            }

            return output;
        }

        public async Task<ClinicEncryptedPayload> EncryptAsync(Stream plaintextStream, string tenantId, Guid clinicId, CancellationToken cancellationToken = default)
        {
            using var ms = new MemoryStream();
            await plaintextStream.CopyToAsync(ms, cancellationToken);
            return await EncryptAsync(ms.ToArray(), tenantId, clinicId, cancellationToken);
        }

        public Task<ClinicEncryptedPayload> EncryptAsync(byte[] plaintextBytes, string tenantId, Guid clinicId, CancellationToken cancellationToken = default)
        {
            var ciphertext = Transform(plaintextBytes, tenantId, clinicId);
            var hash = Convert.ToHexString(SHA256.HashData(ciphertext)).ToLowerInvariant();
            return Task.FromResult(new ClinicEncryptedPayload(
                ciphertext,
                Convert.ToBase64String(Encoding.UTF8.GetBytes("test-iv-1234")),
                Convert.ToBase64String(Encoding.UTF8.GetBytes("test-tag-1234567")),
                hash,
                ciphertext.LongLength,
                "{\"wrapped\":\"key\"}"));
        }

        public Task<byte[]> DecryptAsync(
            byte[] ciphertext,
            string ivBase64,
            string tagBase64,
            string wrappedKeyJson,
            string tenantId,
            Guid clinicId,
            CancellationToken cancellationToken = default)
        {
            return Task.FromResult(Transform(ciphertext, tenantId, clinicId));
        }

        public async Task<MemoryStream> DecryptToStreamAsync(
            Stream encryptedStream,
            string ivBase64,
            string tagBase64,
            string wrappedKeyJson,
            string tenantId,
            Guid clinicId,
            CancellationToken cancellationToken = default)
        {
            using var ms = new MemoryStream();
            await encryptedStream.CopyToAsync(ms, cancellationToken);
            var plain = await DecryptAsync(ms.ToArray(), ivBase64, tagBase64, wrappedKeyJson, tenantId, clinicId, cancellationToken);
            return new MemoryStream(plain);
        }
    }

    private static (IClinicContext Context, IRepository<StaffMember> StaffRepo, IRepository<AuditEntry> AuditRepo, IRepository<Role> RoleRepo, IUnitOfWork Uow, StaffMember SeededStaff)
        CreateStaffTestFixture(Guid? clinicIdOverride = null, string? initialAvatarUrl = null)
    {
        var clinicId = clinicIdOverride ?? Guid.NewGuid();
        var staffId = Guid.NewGuid();
        const string tenantId = "tenant-avatar-test";

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(tenantId);
        clinicContext.StaffId.Returns(staffId);
        clinicContext.StaffName.Returns("Dr. Clara Reyes");
        clinicContext.StaffRole.Returns("Doctor");

        var (dbContext, uow, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var staffRepo = TestDbHelper.CreateRepository<StaffMember>(dbContext, sieve);
        var auditRepo = TestDbHelper.CreateRepository<AuditEntry>(dbContext, sieve);
        var roleRepo = TestDbHelper.CreateRepository<Role>(dbContext, sieve);

        var staff = new StaffMember
        {
            Id = staffId,
            TenantId = tenantId,
            ClinicId = clinicId,
            FirstName = "Clara",
            LastName = "Reyes",
            Title = "Dr.",
            Role = StaffRole.Doctor,
            PrcLicenseNumber = "0123456",
            Email = "clara.reyes@clinicez.ph",
            IsActive = true,
            Status = StaffAccountStatus.Active,
            AvatarUrl = initialAvatarUrl
        };

        staffRepo.AddAsync(staff).GetAwaiter().GetResult();
        uow.SaveChangesAsync().GetAwaiter().GetResult();

        return (clinicContext, staffRepo, auditRepo, roleRepo, uow, staff);
    }

    [Theory]
    [InlineData("webp", "avatar.webp", "image/webp", ".webp")]
    [InlineData("jpeg", "portrait.jpg", "image/jpeg", ".jpg")]
    [InlineData("png", "headshot.png", "image/png", ".png")]
    public async Task UploadMyStaffAvatar_ValidWebpJpegPng_EncryptsPersistsStorageKeyAndResolvesDtoRoute(
        string format,
        string fileName,
        string contentType,
        string expectedExtension)
    {
        var (ctx, staffRepo, auditRepo, _, uow, staff) = CreateStaffTestFixture();
        var storage = new InMemoryClinicStorageService();
        var encryption = new XorTestEncryptionService();
        var accessCache = Substitute.For<IStaffAccessInvalidator>();

        var payload = format switch
        {
            "webp" => CreateValidWebpBytes(),
            "jpeg" => CreateValidJpegBytes(),
            "png" => CreateValidPngBytes(),
            _ => throw new ArgumentOutOfRangeException(nameof(format))
        };

        var handler = new UploadMyStaffAvatarCommandHandler(
            staffRepo,
            storage,
            ctx,
            uow,
            encryption,
            auditRepo,
            accessCache);

        var dto = await handler.Handle(
            new UploadMyStaffAvatarCommand(staff.Id, fileName, contentType, payload.LongLength, payload),
            CancellationToken.None);

        var persisted = await staffRepo.Query(s => s.Id == staff.Id).FirstAsync();
        StaffAvatarUrlResolver.IsStoredAvatarKey(persisted.AvatarUrl).Should().BeTrue();
        var objectKey = StaffAvatarUrlResolver.ExtractStorageKey(persisted.AvatarUrl);
        objectKey.Should().NotBeNull();
        objectKey!.Should().StartWith($"tenants/{staff.TenantId}/clinics/{staff.ClinicId:D}/staff-avatars/{staff.Id:D}/");
        objectKey.Should().EndWith(".cez");
        objectKey.Should().NotContain(expectedExtension);

        storage.Files.Should().ContainKey(objectKey);
        storage.Files.Should().ContainKey(objectKey + VerificationEvidenceHelper.SidecarSuffix);
        storage.Files[objectKey].Should().NotEqual(payload, "stored object must be encrypted at rest");

        dto.AvatarUrl.Should().NotBeNullOrWhiteSpace();
        dto.AvatarUrl!.Should().StartWith($"/api/v1/staff/{staff.Id:D}/avatar?v=");
        StaffAvatarUrlResolver.IsResolvedStaffAvatarRoute(dto.AvatarUrl).Should().BeTrue();

        accessCache.Received(1).Invalidate(staff.Id);

        var audit = await auditRepo.Query(a => a.TargetEntityId == staff.Id.ToString()).SingleAsync();
        audit.Category.Should().Be(ClinicAuditCategories.Security);
        audit.Severity.Should().Be(ClinicAuditSeverities.Routine);
        audit.Action.Should().Be("staff.avatar.updated");
        audit.Outcome.Should().Be(ClinicAuditOutcomes.Success);
        audit.PatientId.Should().BeNull();
        audit.PatientNameMasked.Should().BeNull();
    }

    [Fact]
    public async Task UploadMyStaffAvatar_RejectsMagicByteSpoofsDisallowedTypesAndOversizePayloads()
    {
        var (ctx, staffRepo, auditRepo, _, uow, staff) = CreateStaffTestFixture();
        var storage = new InMemoryClinicStorageService();
        var encryption = new XorTestEncryptionService();

        var handler = new UploadMyStaffAvatarCommandHandler(
            staffRepo,
            storage,
            ctx,
            uow,
            encryption,
            auditRepo);

        var svgBytes = Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>");
        var htmlBytes = Encoding.UTF8.GetBytes("<!DOCTYPE html><html><body>xss</body></html>");
        var pdfBytes = Encoding.ASCII.GetBytes("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");
        var jpegBytes = CreateValidJpegBytes();
        var oversizePng = new byte[StaffAvatarUrlResolver.MaxAvatarSizeBytes + 1];
        CreateValidPngBytes().CopyTo(oversizePng, 0);

        var invalidUploads = new[]
        {
            new UploadMyStaffAvatarCommand(staff.Id, "avatar.png", "image/png", svgBytes.Length, svgBytes),
            new UploadMyStaffAvatarCommand(staff.Id, "avatar.svg", "image/svg+xml", svgBytes.Length, svgBytes),
            new UploadMyStaffAvatarCommand(staff.Id, "avatar.jpg", "image/jpeg", htmlBytes.Length, htmlBytes),
            new UploadMyStaffAvatarCommand(staff.Id, "avatar.webp", "image/webp", pdfBytes.Length, pdfBytes),
            new UploadMyStaffAvatarCommand(staff.Id, "spoof.png", "image/png", jpegBytes.Length, jpegBytes),
            new UploadMyStaffAvatarCommand(staff.Id, "evil.svg", "image/jpeg", jpegBytes.Length, jpegBytes),
            new UploadMyStaffAvatarCommand(staff.Id, "huge.png", "image/png", oversizePng.Length, oversizePng),
            new UploadMyStaffAvatarCommand(staff.Id, "empty.png", "image/png", 0, Array.Empty<byte>())
        };

        foreach (var cmd in invalidUploads)
        {
            var act = () => handler.Handle(cmd, CancellationToken.None);
            await act.Should().ThrowAsync<ValidationException>();
        }

        storage.Files.Should().BeEmpty();
        var persisted = await staffRepo.Query(s => s.Id == staff.Id).FirstAsync();
        persisted.AvatarUrl.Should().BeNull();
    }

    [Fact]
    public async Task DownloadStaffAvatar_DecryptsOriginalBytesWithContentTypeAndETag_AndEnforcesClinicIsolation()
    {
        var (ctx, staffRepo, _, _, uow, staff) = CreateStaffTestFixture();
        var storage = new InMemoryClinicStorageService();
        var encryption = new XorTestEncryptionService();
        var webpBytes = CreateValidWebpBytes();

        var uploadHandler = new UploadMyStaffAvatarCommandHandler(staffRepo, storage, ctx, uow, encryption);
        await uploadHandler.Handle(
            new UploadMyStaffAvatarCommand(staff.Id, "avatar.webp", "image/webp", webpBytes.LongLength, webpBytes),
            CancellationToken.None);

        var downloadHandler = new DownloadStaffAvatarQueryHandler(staffRepo, ctx, storage, encryption);
        var downloaded = await downloadHandler.Handle(new DownloadStaffAvatarQuery(staff.Id), CancellationToken.None);

        downloaded.Should().NotBeNull();
        downloaded!.FileBytes.Should().Equal(webpBytes);
        downloaded.ContentType.Should().Be("image/webp");
        downloaded.ETag.Should().NotBeNullOrWhiteSpace();
        downloaded.ExternalRedirectUrl.Should().BeNull();

        var downloadedAgain = await downloadHandler.Handle(new DownloadStaffAvatarQuery(staff.Id), CancellationToken.None);
        downloadedAgain!.ETag.Should().Be(downloaded.ETag, "ETag must be stable for the same stored object");

        // Cross-clinic isolation check
        var otherClinicContext = Substitute.For<IClinicContext>();
        otherClinicContext.ClinicId.Returns(Guid.NewGuid());
        otherClinicContext.TenantId.Returns("other-tenant");

        var crossClinicHandler = new DownloadStaffAvatarQueryHandler(staffRepo, otherClinicContext, storage, encryption);
        var crossClinicResult = await crossClinicHandler.Handle(new DownloadStaffAvatarQuery(staff.Id), CancellationToken.None);
        crossClinicResult.Should().BeNull();
    }

    [Fact]
    public async Task ReuploadReplacesAvatarAndDeletesOldObject_AndDeleteClearsAvatarAndRemovesStoredObject()
    {
        var (ctx, staffRepo, auditRepo, _, uow, staff) = CreateStaffTestFixture();
        var storage = new InMemoryClinicStorageService();
        var encryption = new XorTestEncryptionService();
        var accessCache = Substitute.For<IStaffAccessInvalidator>();

        var uploadHandler = new UploadMyStaffAvatarCommandHandler(staffRepo, storage, ctx, uow, encryption, auditRepo, accessCache);

        var firstDto = await uploadHandler.Handle(
            new UploadMyStaffAvatarCommand(staff.Id, "first.png", "image/png", CreateValidPngBytes().Length, CreateValidPngBytes()),
            CancellationToken.None);
        var firstKey = StaffAvatarUrlResolver.ExtractStorageKey((await staffRepo.Query(s => s.Id == staff.Id).FirstAsync()).AvatarUrl)!;

        var secondDto = await uploadHandler.Handle(
            new UploadMyStaffAvatarCommand(staff.Id, "second.webp", "image/webp", CreateValidWebpBytes().Length, CreateValidWebpBytes()),
            CancellationToken.None);
        var secondKey = StaffAvatarUrlResolver.ExtractStorageKey((await staffRepo.Query(s => s.Id == staff.Id).FirstAsync()).AvatarUrl)!;

        secondKey.Should().NotBe(firstKey);
        secondDto.AvatarUrl.Should().NotBe(firstDto.AvatarUrl);
        storage.Files.Should().NotContainKey(firstKey);
        storage.Files.Should().NotContainKey(firstKey + VerificationEvidenceHelper.SidecarSuffix);
        storage.DeletedKeys.Should().Contain(firstKey);
        storage.Files.Should().ContainKey(secondKey);

        // Delete avatar
        var deleteHandler = new DeleteMyStaffAvatarCommandHandler(staffRepo, storage, ctx, uow, auditRepo, accessCache);
        var deletedDto = await deleteHandler.Handle(new DeleteMyStaffAvatarCommand(staff.Id), CancellationToken.None);

        deletedDto.AvatarUrl.Should().BeNull();
        (await staffRepo.Query(s => s.Id == staff.Id).FirstAsync()).AvatarUrl.Should().BeNull();
        storage.Files.Should().NotContainKey(secondKey);
        storage.Files.Should().NotContainKey(secondKey + VerificationEvidenceHelper.SidecarSuffix);
        storage.DeletedKeys.Should().Contain(secondKey);

        var deleteAudit = await auditRepo.Query(a => a.Action == "staff.avatar.removed").SingleAsync();
        deleteAudit.Category.Should().Be(ClinicAuditCategories.Security);
        deleteAudit.Severity.Should().Be(ClinicAuditSeverities.Routine);
        deleteAudit.Outcome.Should().Be(ClinicAuditOutcomes.Success);
    }

    [Fact]
    public async Task ReuploadAndDelete_BestEffortCleanupFailure_DoesNotFailRequest()
    {
        var (ctx, staffRepo, _, _, uow, staff) = CreateStaffTestFixture();
        var storage = new InMemoryClinicStorageService();
        var encryption = new XorTestEncryptionService();

        var uploadHandler = new UploadMyStaffAvatarCommandHandler(staffRepo, storage, ctx, uow, encryption);
        await uploadHandler.Handle(
            new UploadMyStaffAvatarCommand(staff.Id, "v1.jpg", "image/jpeg", CreateValidJpegBytes().Length, CreateValidJpegBytes()),
            CancellationToken.None);

        storage.ThrowOnDelete = true;

        var reuploadDto = await uploadHandler.Handle(
            new UploadMyStaffAvatarCommand(staff.Id, "v2.png", "image/png", CreateValidPngBytes().Length, CreateValidPngBytes()),
            CancellationToken.None);
        reuploadDto.AvatarUrl.Should().StartWith($"/api/v1/staff/{staff.Id:D}/avatar?v=");

        var deleteHandler = new DeleteMyStaffAvatarCommandHandler(staffRepo, storage, ctx, uow);
        var deletedDto = await deleteHandler.Handle(new DeleteMyStaffAvatarCommand(staff.Id), CancellationToken.None);
        deletedDto.AvatarUrl.Should().BeNull();
    }

    [Fact]
    public async Task UpdateMyProfileAndUpdateStaffMember_PreserveStoredAvatarKeyOnResolvedRouteRoundTrip()
    {
        var (ctx, staffRepo, _, roleRepo, uow, staff) = CreateStaffTestFixture();
        var storage = new InMemoryClinicStorageService();
        var encryption = new XorTestEncryptionService();

        var uploadHandler = new UploadMyStaffAvatarCommandHandler(staffRepo, storage, ctx, uow, encryption);
        var uploadedDto = await uploadHandler.Handle(
            new UploadMyStaffAvatarCommand(staff.Id, "avatar.webp", "image/webp", CreateValidWebpBytes().Length, CreateValidWebpBytes()),
            CancellationToken.None);

        var persistedStorageValue = (await staffRepo.Query(s => s.Id == staff.Id).FirstAsync()).AvatarUrl!;
        persistedStorageValue.Should().StartWith(StaffAvatarUrlResolver.StoragePrefix);

        // Round-trip via UpdateMyProfileCommand with the DTO's resolved /api/v1/staff/{id}/avatar?v=... URL
        var updateMyProfileHandler = new UpdateMyProfileCommandHandler(staffRepo, uow, ctx);
        var updatedMyProfile = await updateMyProfileHandler.Handle(
            new UpdateMyProfileCommand(
                StaffId: staff.Id,
                FirstName: "Clara",
                LastName: "Reyes-Santos",
                MiddleName: null,
                Title: "Dr.",
                PhoneNumber: "09171234567",
                PrcLicenseNumber: "0123456",
                PtrNumber: null,
                S2LicenseNumber: null,
                Specialty: "Internal Medicine",
                AvatarUrl: uploadedDto.AvatarUrl),
            CancellationToken.None);

        (await staffRepo.Query(s => s.Id == staff.Id).FirstAsync()).AvatarUrl.Should().Be(persistedStorageValue);
        updatedMyProfile.AvatarUrl.Should().Be(uploadedDto.AvatarUrl);

        // Round-trip via UpdateStaffMemberCommand as admin
        var updateStaffHandler = new UpdateStaffMemberCommandHandler(staffRepo, roleRepo, uow, ctx);
        var updatedByAdmin = await updateStaffHandler.Handle(
            new UpdateStaffMemberCommand(
                Id: staff.Id,
                FirstName: "Clara",
                LastName: "Reyes-Santos",
                MiddleName: null,
                Title: "Dr.",
                Role: StaffRole.Doctor,
                ClinicRoleId: null,
                Email: staff.Email,
                PhoneNumber: "09171234567",
                PrcLicenseNumber: "0123456",
                PtrNumber: null,
                S2LicenseNumber: null,
                Specialty: "Internal Medicine",
                IsActive: true,
                AvatarUrl: uploadedDto.AvatarUrl),
            CancellationToken.None);

        (await staffRepo.Query(s => s.Id == staff.Id).FirstAsync()).AvatarUrl.Should().Be(persistedStorageValue);
        updatedByAdmin.AvatarUrl.Should().Be(uploadedDto.AvatarUrl);

        // Explicitly setting an external HTTPS URL still works
        var updatedExternal = await updateMyProfileHandler.Handle(
            new UpdateMyProfileCommand(
                StaffId: staff.Id,
                FirstName: "Clara",
                LastName: "Reyes-Santos",
                MiddleName: null,
                Title: "Dr.",
                PhoneNumber: "09171234567",
                PrcLicenseNumber: "0123456",
                PtrNumber: null,
                S2LicenseNumber: null,
                Specialty: "Internal Medicine",
                AvatarUrl: "https://cdn.example/clara.jpg"),
            CancellationToken.None);

        (await staffRepo.Query(s => s.Id == staff.Id).FirstAsync()).AvatarUrl.Should().Be("https://cdn.example/clara.jpg");
        updatedExternal.AvatarUrl.Should().Be("https://cdn.example/clara.jpg");

        // Explicitly passing empty string clears AvatarUrl
        var cleared = await updateMyProfileHandler.Handle(
            new UpdateMyProfileCommand(
                StaffId: staff.Id,
                FirstName: "Clara",
                LastName: "Reyes-Santos",
                MiddleName: null,
                Title: "Dr.",
                PhoneNumber: "09171234567",
                PrcLicenseNumber: "0123456",
                PtrNumber: null,
                S2LicenseNumber: null,
                Specialty: "Internal Medicine",
                AvatarUrl: ""),
            CancellationToken.None);

        (await staffRepo.Query(s => s.Id == staff.Id).FirstAsync()).AvatarUrl.Should().BeNull();
        cleared.AvatarUrl.Should().BeNull();
    }

    [Fact]
    public void ResolveForPublicDirectoryAndDirectorySnapshots_StripStorageAndApiUrls_PreserveHttpsUrls()
    {
        var staffId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var storageValue = $"storage:tenants/t1/clinics/{clinicId:D}/staff-avatars/{staffId:D}/avatar_abc123def456.webp";
        const string externalHttps = "https://cdn.example/provider.jpg";

        StaffAvatarUrlResolver.ResolveForDto(staffId, storageValue)
            .Should().Be($"/api/v1/staff/{staffId:D}/avatar?v=abc123def456");

        StaffAvatarUrlResolver.ResolveForPublicDirectory(storageValue).Should().BeNull();
        StaffAvatarUrlResolver.ResolveForPublicDirectory($"/api/v1/staff/{staffId:D}/avatar?v=abc123def456").Should().BeNull();
        StaffAvatarUrlResolver.ResolveForPublicDirectory("   ").Should().BeNull();
        StaffAvatarUrlResolver.ResolveForPublicDirectory(externalHttps).Should().Be(externalHttps);

        var settings = new FacilitySettings
        {
            TenantId = "t1",
            ClinicId = clinicId,
            ClinicName = "NextStep Medical",
            TenantSlug = "nextstep",
            FacilitySlug = "nextstep-main",
            IsWorkspaceEligible = true,
            IsDirectoryPublished = true,
            PlatformVerificationStatus = PlatformVerificationStatus.Verified
        };

        var privateAvatarDoc = new StaffMember
        {
            Id = staffId,
            TenantId = "t1",
            ClinicId = clinicId,
            FirstName = "Ana",
            LastName = "Bautista",
            Role = StaffRole.Doctor,
            PrcLicenseNumber = "0123456",
            IsActive = true,
            IsDirectoryOptIn = true,
            AvatarUrl = storageValue
        };

        var externalAvatarDoc = new StaffMember
        {
            Id = Guid.NewGuid(),
            TenantId = "t1",
            ClinicId = clinicId,
            FirstName = "Ben",
            LastName = "Cruz",
            Role = StaffRole.Doctor,
            PrcLicenseNumber = "0654321",
            IsActive = true,
            IsDirectoryOptIn = true,
            AvatarUrl = externalHttps
        };

        var directoryEvent = ClinicDirectorySnapshotBuilder.BuildFacilityDirectoryEvent(
            settings,
            [privateAvatarDoc, externalAvatarDoc],
            Array.Empty<ServiceItem>(),
            Array.Empty<DoctorScheduleTemplate>());

        directoryEvent.Providers.Should().NotBeNull();
        directoryEvent.Providers!.Single(p => p.Id == privateAvatarDoc.Id).AvatarUrl.Should().BeNull();
        directoryEvent.Providers!.Single(p => p.Id == externalAvatarDoc.Id).AvatarUrl.Should().Be(externalHttps);

        var practitionerPayload = ClinicDirectorySnapshotBuilder.BuildPractitionerVerificationPayload(
            settings,
            privateAvatarDoc,
            Array.Empty<DoctorScheduleTemplate>(),
            "Initial",
            staffId.ToString(),
            DateTime.UtcNow);
        practitionerPayload.AvatarUrl.Should().BeNull();

        var updatePayload = ClinicDirectorySnapshotBuilder.BuildPractitionerUpdatePayload(
            settings,
            privateAvatarDoc,
            Array.Empty<DoctorScheduleTemplate>(),
            staffId.ToString(),
            "Dr. Ana Bautista",
            DateTime.UtcNow);
        updatePayload.AvatarUrl.Should().BeNull();
    }

    [Fact]
    public async Task DownloadStaffAvatar_ExternalAllowedUrlRedirects_AndDisallowedUrlReturnsNull()
    {
        var (ctx, staffRepo, _, _, uow, staff) = CreateStaffTestFixture(
            initialAvatarUrl: "https://images.clerk.dev/oauth_google/img_staff_1");
        var storage = new InMemoryClinicStorageService();

        var handler = new DownloadStaffAvatarQueryHandler(staffRepo, ctx, storage);
        var allowed = await handler.Handle(new DownloadStaffAvatarQuery(staff.Id), CancellationToken.None);

        allowed.Should().NotBeNull();
        allowed!.ExternalRedirectUrl.Should().Be("https://images.clerk.dev/oauth_google/img_staff_1");
        allowed.FileBytes.Should().BeEmpty();

        staff.AvatarUrl = "https://evil.untrusted.example/ssrf.png";
        staffRepo.Update(staff);
        await uow.SaveChangesAsync();

        var disallowed = await handler.Handle(new DownloadStaffAvatarQuery(staff.Id), CancellationToken.None);
        disallowed.Should().BeNull();
    }

    [Fact]
    public async Task StaffController_UploadAndDeleteMyAvatar_RequireAuthenticatedStaffSession()
    {
        var sender = Substitute.For<ISender>();
        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.StaffId.Returns((Guid?)null);

        var controller = new StaffController(sender, clinicContext)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext()
            }
        };

        var pngBytes = CreateValidPngBytes();
        IFormFile formFile = new FormFile(new MemoryStream(pngBytes), 0, pngBytes.Length, "file", "avatar.png")
        {
            Headers = new HeaderDictionary(),
            ContentType = "image/png"
        };

        var unauthUpload = await controller.UploadMyAvatar(formFile, CancellationToken.None);
        unauthUpload.Result.Should().BeOfType<UnauthorizedObjectResult>();

        var unauthDelete = await controller.DeleteMyAvatar(CancellationToken.None);
        unauthDelete.Result.Should().BeOfType<UnauthorizedObjectResult>();

        // Authenticated upload & delete
        var staffId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        clinicContext.StaffId.Returns(staffId);

        var expectedDto = new StaffMemberDto(
            staffId,
            "t1",
            clinicId,
            null,
            "Doctor",
            "Clara",
            "Reyes",
            null,
            "Dr.",
            StaffRole.Doctor,
            "clara@clinicez.ph",
            null,
            "0123456",
            null,
            null,
            null,
            true,
            DateTime.UtcNow,
            AvatarUrl: $"/api/v1/staff/{staffId:D}/avatar?v=abc123def456");

        sender.Send(Arg.Is<UploadMyStaffAvatarCommand>(c => c.StaffId == staffId && c.FileBytes.SequenceEqual(pngBytes)), Arg.Any<CancellationToken>())
            .Returns(expectedDto);
        sender.Send(Arg.Is<DeleteMyStaffAvatarCommand>(c => c.StaffId == staffId), Arg.Any<CancellationToken>())
            .Returns(expectedDto with { AvatarUrl = null });

        var okUpload = await controller.UploadMyAvatar(formFile, CancellationToken.None);
        var uploadPayload = okUpload.Result.Should().BeOfType<OkObjectResult>().Subject.Value.Should().BeOfType<ApiResponse<StaffMemberDto>>().Subject;
        uploadPayload.Succeeded.Should().BeTrue();
        uploadPayload.Data!.AvatarUrl.Should().Be($"/api/v1/staff/{staffId:D}/avatar?v=abc123def456");

        var okDelete = await controller.DeleteMyAvatar(CancellationToken.None);
        var deletePayload = okDelete.Result.Should().BeOfType<OkObjectResult>().Subject.Value.Should().BeOfType<ApiResponse<StaffMemberDto>>().Subject;
        deletePayload.Succeeded.Should().BeTrue();
        deletePayload.Data!.AvatarUrl.Should().BeNull();
    }

    [Fact]
    public async Task StaffController_GetStaffAvatar_SetsSecurityCachingHeadersAndHonorsIfNoneMatch304()
    {
        var staffId = Guid.NewGuid();
        var webpBytes = CreateValidWebpBytes();
        const string etag = "0123456789abcdef01234567";

        var sender = Substitute.For<ISender>();
        sender.Send(Arg.Is<DownloadStaffAvatarQuery>(q => q.StaffId == staffId), Arg.Any<CancellationToken>())
            .Returns(new DownloadStaffAvatarResult(webpBytes, "image/webp", ETag: etag));

        var clinicContext = Substitute.For<IClinicContext>();
        var controller = new StaffController(sender, clinicContext)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext()
            }
        };

        // First request: 200 OK with headers
        var okResult = await controller.GetStaffAvatar(staffId, CancellationToken.None);
        var fileResult = okResult.Should().BeOfType<FileContentResult>().Subject;
        fileResult.ContentType.Should().Be("image/webp");
        fileResult.FileContents.Should().Equal(webpBytes);
        controller.Response.Headers.CacheControl.ToString().Should().Be("private, max-age=3600");
        controller.Response.Headers.XContentTypeOptions.ToString().Should().Be("nosniff");
        controller.Response.Headers.ETag.ToString().Should().Be($"\"{etag}\"");

        // Second request with matching If-None-Match: 304 Not Modified
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext()
        };
        controller.Request.Headers.IfNoneMatch = $"\"{etag}\"";

        var notModifiedResult = await controller.GetStaffAvatar(staffId, CancellationToken.None);
        notModifiedResult.Should().BeOfType<StatusCodeResult>()
            .Which.StatusCode.Should().Be(StatusCodes.Status304NotModified);
        controller.Response.Headers.ETag.ToString().Should().Be($"\"{etag}\"");
    }

    [Fact]
    public async Task PublicDirectoryMediaEncoder_And_ClinicDirectorySyncService_PropagateClinicLogoAndStoredStaffAvatar()
    {
        var clinicId = Guid.NewGuid();
        var staffId = Guid.NewGuid();
        const string tenantId = "tenant-avatar-test";

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(tenantId);
        clinicContext.StaffId.Returns(staffId);
        clinicContext.StaffName.Returns("Dr. Clara Reyes");
        clinicContext.StaffRole.Returns("Doctor");

        var (dbContext, uow, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var staffRepo = TestDbHelper.CreateRepository<StaffMember>(dbContext, sieve);
        var auditRepo = TestDbHelper.CreateRepository<AuditEntry>(dbContext, sieve);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(dbContext, sieve);
        var servicesRepo = TestDbHelper.CreateRepository<ServiceItem>(dbContext, sieve);

        var staff = new StaffMember
        {
            Id = staffId,
            TenantId = tenantId,
            ClinicId = clinicId,
            FirstName = "Clara",
            LastName = "Reyes",
            Title = "Dr.",
            Role = StaffRole.Doctor,
            PrcLicenseNumber = "0123456",
            Email = "clara.reyes@clinicez.ph",
            IsActive = true,
            IsDirectoryOptIn = true,
            Status = StaffAccountStatus.Active,
        };
        await staffRepo.AddAsync(staff);

        var pngBytes = CreateValidPngBytes();
        var dataUriLogo = $"data:image/png;base64,{Convert.ToBase64String(pngBytes)}";

        var settings = new FacilitySettings
        {
            Id = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = tenantId,
            ClinicName = "Media Sync Clinic",
            PrimaryLogoUrl = dataUriLogo,
            PlatformVerificationStatus = PlatformVerificationStatus.Verified,
            IsDirectoryPublished = true,
            IsWorkspaceEligible = true,
        };
        await settingsRepo.AddAsync(settings);
        await uow.SaveChangesAsync();

        var storage = new InMemoryClinicStorageService();
        var encryption = new XorTestEncryptionService();
        var interopPublisher = Substitute.For<IInteropPublisher>();
        FacilityCreatedEvent? publishedEvent = null;
        interopPublisher
            .When(p => p.Enqueue(
                Arg.Is<string>(t => t == InteropTypes.FacilityDirectoryUpdated),
                Arg.Any<Party>(),
                Arg.Any<Party>(),
                Arg.Any<Guid>(),
                Arg.Any<object>()))
            .Do(call => publishedEvent = call.ArgAt<object>(4) as FacilityCreatedEvent);

        var directorySync = new ClinicDirectorySyncService(
            staffRepo,
            servicesRepo,
            interopPublisher,
            scheduleRepo: null,
            settingsRepo: settingsRepo,
            interopRequestClient: null,
            unitOfWork: uow,
            clinicContext: clinicContext,
            logger: null,
            licenseValidator: null,
            storageService: storage,
            encryptionService: encryption);

        var uploadHandler = new UploadMyStaffAvatarCommandHandler(
            staffRepo,
            storage,
            clinicContext,
            uow,
            encryption,
            auditRepo,
            roomRepository: null,
            settingsRepository: settingsRepo,
            directorySyncService: directorySync);

        await uploadHandler.Handle(
            new UploadMyStaffAvatarCommand(staff.Id, "avatar.png", "image/png", pngBytes.Length, pngBytes),
            CancellationToken.None);

        // StaffAvatarUrlResolver continues hiding internal storage keys from external URL strings
        StaffAvatarUrlResolver.ResolveForPublicDirectory(staff.AvatarUrl).Should().BeNull();

        publishedEvent.Should().NotBeNull();
        publishedEvent!.LogoUrl.Should().BeNull();
        publishedEvent.ClearLogo.Should().BeFalse();
        publishedEvent.LogoImage.Should().NotBeNull();
        publishedEvent.LogoImage!.ContentType.Should().Be("image/png");
        Convert.FromBase64String(publishedEvent.LogoImage.Base64Data).Should().Equal(pngBytes);

        var syncedProvider = publishedEvent.Providers.Should().ContainSingle(p => p.Id == staff.Id).Subject;
        syncedProvider.AvatarUrl.Should().BeNull();
        syncedProvider.ClearAvatar.Should().BeFalse();
        syncedProvider.AvatarImage.Should().NotBeNull();
        syncedProvider.AvatarImage!.ContentType.Should().Be("image/png");
        Convert.FromBase64String(syncedProvider.AvatarImage.Base64Data).Should().Equal(pngBytes);

        // HTTPS logo URLs pass cleanly without LogoImage bytes, and ClearLogo is set when PrimaryLogoUrl is empty
        var (httpsUrl, httpsImg) = PublicDirectoryMediaEncoder.ResolveLogoForPublicDirectory("https://cdn.example.ph/clinic.png");
        httpsUrl.Should().Be("https://cdn.example.ph/clinic.png");
        httpsImg.Should().BeNull();

        var clearEvt = ClinicDirectorySnapshotBuilder.BuildFacilityDirectoryEvent(
            new FacilitySettings
            {
                ClinicId = settings.ClinicId,
                TenantId = settings.TenantId,
                ClinicName = settings.ClinicName,
                PrimaryLogoUrl = null,
            },
            new[] { staff },
            Array.Empty<ServiceItem>(),
            Array.Empty<DoctorScheduleTemplate>());
        clearEvt.ClearLogo.Should().BeTrue();
    }
}
