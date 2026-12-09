using System;
using System.Collections.Concurrent;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.Helpers;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using NSubstitute;
using Xunit;

namespace ClinicEz.Patient.Application.Tests.Interop;

public sealed class FacilityPublicMediaPropagationTests
{
    private static readonly byte[] ValidPngBytes =
        [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52];

    private static InteropEnvelope DirectoryUpdate(Party from, FacilityCreatedEvent payload) =>
        InteropEnvelope.Create(
            InteropTypes.FacilityDirectoryUpdated,
            from,
            new Party { Kind = PartyKind.ControlPlane, Service = InteropServices.Patient },
            Guid.NewGuid(),
            payload);

    [Fact]
    public async Task FacilityDirectoryUpdated_PersistsUploadedClinicLogo_ProviderAvatar_LinkedPractitioner_AndClears()
    {
        using var h = new PatientInteropHarness();
        var uploadedBlobs = new ConcurrentDictionary<string, byte[]>(StringComparer.Ordinal);
        h.Storage.UploadAsync(Arg.Any<Stream>(), Arg.Any<string>(), Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(async call =>
            {
                var stream = call.ArgAt<Stream>(0);
                var key = call.ArgAt<string>(1);
                using var ms = new MemoryStream();
                await stream.CopyToAsync(ms);
                uploadedBlobs[key] = ms.ToArray();
                return key;
            });
        h.Storage.DeleteAsync(Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(call =>
            {
                uploadedBlobs.TryRemove(call.ArgAt<string>(0), out _);
                return Task.CompletedTask;
            });

        var clinicId = Guid.NewGuid();
        var staffId = Guid.NewGuid();
        var practitionerId = Guid.NewGuid();

        await h.WithDbAsync(async db =>
        {
            db.Practitioners.Add(new Practitioner
            {
                Id = practitionerId,
                ProfessionKind = "Doctor",
                NormalizedPrcLicenseNo = "0123456",
                DisplayPrcLicenseNo = "0123456",
                Name = "Dr. Elena Mendoza",
                FirstName = "Elena",
                LastName = "Mendoza",
                PrimarySpecialty = "Family Medicine",
            });
            await db.SaveChangesAsync();
        });

        var pngBase64 = Convert.ToBase64String(ValidPngBytes);

        // 1. Clinic publishes its own LogoImage + Doctor AvatarImage
        await h.DeliverAsync(DirectoryUpdate(
            PatientInteropHarness.Clinic(clinicId, PatientInteropHarness.TenantA),
            new FacilityCreatedEvent
            {
                ResourceId = clinicId,
                TenantId = PatientInteropHarness.TenantA,
                FacilityType = FacilityType.Clinic,
                Name = "Media Test Clinic",
                Slug = "media-test-clinic",
                LogoImage = new PublicImagePayload("image/png", pngBase64, "logo12345678"),
                Providers =
                [
                    new FacilityProviderDto(
                        Id: staffId,
                        Name: "Dr. Elena Mendoza",
                        Specialty: "Family Medicine",
                        ProfessionalLicenseNo: "0123456",
                        CanonicalProviderId: practitionerId,
                        AvatarImage: new PublicImagePayload("image/png", pngBase64, "avt123456789")),
                ],
            }));

        var clinic = await h.WithDbAsync(db => db.Clinics.AsNoTracking().SingleAsync(c => c.Id == clinicId));
        clinic.LogoUrl.Should().Be(PublicDirectoryMediaHelper.ClinicLogoUrl(clinicId, "logo12345678"));
        uploadedBlobs.Should().ContainKey(PublicDirectoryMediaHelper.ClinicLogoKey(clinicId));
        uploadedBlobs[PublicDirectoryMediaHelper.ClinicLogoKey(clinicId)].Should().Equal(ValidPngBytes);

        var provider = await h.WithDbAsync(db => db.ClinicHealthcareProviders.AsNoTracking().SingleAsync(p => p.Id == staffId));
        provider.AvatarUrl.Should().Be(PublicDirectoryMediaHelper.ProviderAvatarUrl(staffId, "avt123456789"));
        uploadedBlobs.Should().ContainKey(PublicDirectoryMediaHelper.ProviderAvatarKey(staffId));

        var practitioner = await h.WithDbAsync(db => db.Practitioners.AsNoTracking().SingleAsync(p => p.Id == practitionerId));
        practitioner.AvatarUrl.Should().Be(PublicDirectoryMediaHelper.ProviderAvatarUrl(staffId, "avt123456789"));

        // 2. Portal workspace fallback HTTPS LogoUrl must NOT overwrite a clinic-uploaded logo
        await h.DeliverAsync(DirectoryUpdate(
            PatientInteropHarness.Portal,
            new FacilityCreatedEvent
            {
                ResourceId = clinicId,
                TenantId = PatientInteropHarness.TenantA,
                FacilityType = FacilityType.Clinic,
                Name = "Media Test Clinic",
                Slug = "media-test-clinic",
                LogoUrl = "https://cdn.workspace.ph/fallback-logo.png",
            }));

        var afterPortalFallback = await h.WithDbAsync(db => db.Clinics.AsNoTracking().SingleAsync(c => c.Id == clinicId));
        afterPortalFallback.LogoUrl.Should().Be(PublicDirectoryMediaHelper.ClinicLogoUrl(clinicId, "logo12345678"));

        // 3. Authoritative Clinic clear deletes stored logo & avatar cleanly
        await h.DeliverAsync(DirectoryUpdate(
            PatientInteropHarness.Clinic(clinicId, PatientInteropHarness.TenantA),
            new FacilityCreatedEvent
            {
                ResourceId = clinicId,
                TenantId = PatientInteropHarness.TenantA,
                FacilityType = FacilityType.Clinic,
                Name = "Media Test Clinic",
                Slug = "media-test-clinic",
                ClearLogo = true,
                Providers =
                [
                    new FacilityProviderDto(
                        Id: staffId,
                        Name: "Dr. Elena Mendoza",
                        Specialty: "Family Medicine",
                        ProfessionalLicenseNo: "0123456",
                        CanonicalProviderId: practitionerId,
                        ClearAvatar: true),
                ],
            }));

        var clearedClinic = await h.WithDbAsync(db => db.Clinics.AsNoTracking().SingleAsync(c => c.Id == clinicId));
        clearedClinic.LogoUrl.Should().BeNull();
        uploadedBlobs.Should().NotContainKey(PublicDirectoryMediaHelper.ClinicLogoKey(clinicId));

        var clearedProvider = await h.WithDbAsync(db => db.ClinicHealthcareProviders.AsNoTracking().SingleAsync(p => p.Id == staffId));
        clearedProvider.AvatarUrl.Should().BeNull();
        uploadedBlobs.Should().NotContainKey(PublicDirectoryMediaHelper.ProviderAvatarKey(staffId));

        var clearedPractitioner = await h.WithDbAsync(db => db.Practitioners.AsNoTracking().SingleAsync(p => p.Id == practitionerId));
        clearedPractitioner.AvatarUrl.Should().BeNull();
    }
}
