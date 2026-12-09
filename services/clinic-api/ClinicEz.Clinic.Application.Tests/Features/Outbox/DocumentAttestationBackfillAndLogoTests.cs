using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Controllers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Common;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Persistence.Interceptors;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Documents.Security;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Persistence;
using ClinicEz.Shared.Interoperability;
using ClinicEz.Shared.Workspace;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Outbox;

public sealed class DocumentAttestationBackfillAndLogoTests
{
    private const string ValidOnePixelPngBase64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    private static readonly byte[] ValidOnePixelPngBytes = Convert.FromBase64String(ValidOnePixelPngBase64);
    private const string ValidOnePixelPngDataUri = "data:image/png;base64," + ValidOnePixelPngBase64;

    private static ServiceProvider BuildServiceProvider(
        string dbName,
        Guid clinicId,
        string tenantId,
        IDocumentSecurityService securityService)
    {
        var services = new ServiceCollection();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new[]
            {
                new KeyValuePair<string, string?>("DbSchema", "public")
            })
            .Build();

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(tenantId);

        services.AddSingleton<IConfiguration>(config);
        services.AddSingleton(clinicContext);
        services.AddSingleton(securityService);
        services.AddScoped(_ => new ClinicPortalProjectionInterceptor(securityService));
        services.AddDbContext<ApplicationDbContext>((sp, options) =>
        {
            options.UseInMemoryDatabase(dbName);
            options.AddInterceptors(sp.GetRequiredService<ClinicPortalProjectionInterceptor>());
        });

        return services.BuildServiceProvider();
    }

    [Fact]
    public async Task Backfill_Attests_Migrated_V1_MedCerts_OlderThan365Days_And_Beyond500Rows_With_CanonicalTenantGuid_Idempotently()
    {
        var dbName = $"Backfill_V1_MedCerts_{Guid.NewGuid():N}";
        var clinicId = Guid.NewGuid();
        var tenantId = Guid.NewGuid().ToString();
        var securityService = new DocumentSecurityService();

        await using var provider = BuildServiceProvider(dbName, clinicId, tenantId, securityService);

        // Seed clinic settings + 520 historical v1 medical certificates (directly bypassing interceptor via raw context)
        var rawConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new[] { new KeyValuePair<string, string?>("DbSchema", "public") })
            .Build();
        var rawClinicCtx = Substitute.For<IClinicContext>();
        rawClinicCtx.ClinicId.Returns(clinicId);
        rawClinicCtx.TenantId.Returns(tenantId);
        var rawOptions = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(dbName)
            .Options;

        var legacyHexDigest = new string('a', 64);
        Guid legacyCertId;
        Guid nullDigestOldCertId;

        await using (var rawDb = new ApplicationDbContext(rawOptions, rawConfig, rawClinicCtx))
        {
            rawDb.Settings.Add(new FacilitySettings
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                ClinicName = "St. Raphael Migrated Clinic",
                LetterheadAddress = "123 Rizal Ave, Cebu City",
                PrimaryLogoUrl = ValidOnePixelPngDataUri,
                CreatedAt = DateTime.UtcNow.AddYears(-3)
            });

            var oldIssuedAt = DateTime.UtcNow.AddDays(-800);
            var certs = new List<MedicalCertificate>(520);

            var legacyCert = new MedicalCertificate
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                CertificateNumber = "V1-MC-000001",
                PatientId = Guid.NewGuid(),
                PatientName = "Historical Patient 1",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. Legacy Cruz",
                PrcLicenseNumber = "PRC-11111",
                Diagnosis = "Viral Fever",
                IsSigned = true,
                SignedAt = oldIssuedAt,
                CreatedAt = oldIssuedAt,
                SecurityDigest = legacyHexDigest,
                PortalAttestedAt = null
            };
            legacyCertId = legacyCert.Id;
            certs.Add(legacyCert);

            var nullDigestOldCert = new MedicalCertificate
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                CertificateNumber = "V1-MC-000002",
                PatientId = Guid.NewGuid(),
                PatientName = "Historical Patient 2",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. Legacy Santos",
                PrcLicenseNumber = "PRC-22222",
                Diagnosis = "Acute URI",
                IsSigned = true,
                SignedAt = oldIssuedAt.AddDays(-100),
                CreatedAt = oldIssuedAt.AddDays(-100),
                SecurityDigest = null,
                PortalAttestedAt = null
            };
            nullDigestOldCertId = nullDigestOldCert.Id;
            certs.Add(nullDigestOldCert);

            for (var i = 3; i <= 520; i++)
            {
                var issued = DateTime.UtcNow.AddDays(-400 - i);
                certs.Add(new MedicalCertificate
                {
                    Id = Guid.NewGuid(),
                    TenantId = tenantId,
                    ClinicId = clinicId,
                    CertificateNumber = $"V1-MC-{i:D6}",
                    PatientId = Guid.NewGuid(),
                    PatientName = $"Historical Patient {i}",
                    DoctorId = Guid.NewGuid(),
                    DoctorName = "Dr. Historical MD",
                    PrcLicenseNumber = "PRC-33333",
                    Diagnosis = "Clearance",
                    IsSigned = true,
                    SignedAt = issued,
                    CreatedAt = issued,
                    SecurityDigest = null,
                    PortalAttestedAt = null
                });
            }

            rawDb.MedicalCertificates.AddRange(certs);
            await rawDb.SaveChangesAsync();
        }

        // Act 1: Run startup backfill with batch size 100 (forces 6 batches across 520 rows)
        var hostedService = new ClinicPortalStartupBackfillHostedService(
            provider,
            NullLogger<ClinicPortalStartupBackfillHostedService>.Instance,
            attestationBatchSize: 100);

        await hostedService.BackfillAsync(CancellationToken.None);

        // Assert 1: All 520 certificates are attested with 1 outbox message each and canonical GUID TenantId
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var attestationMessages = await db.InteropOutbox
                .Where(m => m.Type == InteropTypes.DocumentAttestationPublished)
                .ToListAsync();

            attestationMessages.Should().HaveCount(520, "all 520 historical v1 certificates (>365 days and >500 cap) must be attested exactly once");

            var legacyOutbox = attestationMessages.Single(m => m.CorrelationId == legacyCertId);
            var legacyEnvelope = InteropEnvelope.FromJson(legacyOutbox.EnvelopeJson);
            var legacyPayload = legacyEnvelope.GetPayload<DocumentAttestationPublishedPayload>();
            legacyEnvelope.From.TenantId.Should().Be(tenantId);
            legacyPayload.TenantId.Should().Be(tenantId);
            legacyPayload.SecurityDigest.Should().Be(legacyHexDigest, "existing non-empty digest on already-migrated rows must be preserved for printed QR codes");
            legacyPayload.DocumentNumber.Should().Be("V1-MC-000001");

            var nullDigestOutbox = attestationMessages.Single(m => m.CorrelationId == nullDigestOldCertId);
            var nullDigestPayload = InteropEnvelope.FromJson(nullDigestOutbox.EnvelopeJson).GetPayload<DocumentAttestationPublishedPayload>();
            nullDigestPayload.SecurityDigest.Should().StartWith(DocumentSecurityService.SecurityDigestPrefix);

            var unattestedRemaining = await db.MedicalCertificates.IgnoreQueryFilters()
                .CountAsync(m => m.PortalAttestedAt == null);
            unattestedRemaining.Should().Be(0);
        }

        // Act 2: Re-running backfill must be idempotent and enqueue 0 additional messages
        var secondRunCount = await hostedService.BackfillPendingDocumentAttestationsAsync(CancellationToken.None);
        secondRunCount.Should().Be(0);

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var totalOutbox = await db.InteropOutbox
                .CountAsync(m => m.Type == InteropTypes.DocumentAttestationPublished);
            totalOutbox.Should().Be(520);
        }
    }

    [Fact]
    public async Task Backfill_And_Interceptor_Resolve_Canonical_TenantGuid_When_Migrated_V1_Documents_Store_TenantSlug()
    {
        var dbName = $"SlugToGuid_Attest_{Guid.NewGuid():N}";
        var clinicId = Guid.NewGuid();
        var canonicalTenantGuid = Guid.NewGuid().ToString("D");
        const string legacyTenantSlug = "ustp-cdo";
        var securityService = new DocumentSecurityService();

        await using var provider = BuildServiceProvider(dbName, clinicId, canonicalTenantGuid, securityService);

        var v1CertId = Guid.NewGuid();
        var v1LabOrderId = Guid.NewGuid();
        const string existingHexDigest = "0e2af9d2a26b44556677889900aabbccddeeff00112233445566778899aabbcc";

        // Seed clinic with canonical GUID TenantId and migrated v1 rows stamped with tenant slug "ustp-cdo"
        var rawConfig = new ConfigurationBuilder()
            .AddInMemoryCollection(new[] { new KeyValuePair<string, string?>("DbSchema", "public") })
            .Build();
        var rawClinicCtx = Substitute.For<IClinicContext>();
        rawClinicCtx.ClinicId.Returns(clinicId);
        rawClinicCtx.TenantId.Returns(canonicalTenantGuid);
        var rawOptions = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(dbName)
            .Options;

        await using (var rawDb = new ApplicationDbContext(rawOptions, rawConfig, rawClinicCtx))
        {
            rawDb.Settings.Add(new FacilitySettings
            {
                Id = Guid.NewGuid(),
                TenantId = canonicalTenantGuid,
                TenantSlug = legacyTenantSlug,
                ClinicId = clinicId,
                ClinicName = "USTP CDO Medical Clinic"
            });

            rawDb.MedicalCertificates.Add(new MedicalCertificate
            {
                Id = v1CertId,
                TenantId = legacyTenantSlug,
                ClinicId = clinicId,
                CertificateNumber = "EZC470QH5-V1-5",
                PatientId = Guid.NewGuid(),
                PatientName = "Juan Dela Cruz",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. Maria Reyes",
                PrcLicenseNumber = "PRC-55555",
                Diagnosis = "Fit for school",
                IsSigned = true,
                SignedAt = DateTime.UtcNow.AddDays(-400),
                CreatedAt = DateTime.UtcNow.AddDays(-400),
                SecurityDigest = existingHexDigest,
                PortalAttestedAt = null
            });

            rawDb.LabOrders.Add(new LabOrder
            {
                Id = v1LabOrderId,
                TenantId = legacyTenantSlug,
                ClinicId = clinicId,
                OrderNumber = "V1-LAB-1005",
                PatientId = Guid.NewGuid(),
                PatientName = "Juan Dela Cruz",
                OrderedByDoctorName = "Dr. Maria Reyes",
                OrderDate = DateTime.UtcNow.AddDays(-400),
                IsSigned = true,
                PortalAttestedAt = null
            });

            await rawDb.SaveChangesAsync();
        }

        // Act 1: Backfill drains migrated slug-stamped records using canonical GUID TenantId
        var hostedService = new ClinicPortalStartupBackfillHostedService(
            provider,
            NullLogger<ClinicPortalStartupBackfillHostedService>.Instance);

        var attestedCount = await hostedService.BackfillPendingDocumentAttestationsAsync(CancellationToken.None);
        attestedCount.Should().Be(2);

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var certOutbox = await db.InteropOutbox.SingleAsync(m =>
                m.Type == InteropTypes.DocumentAttestationPublished && m.CorrelationId == v1CertId);
            var certEnvelope = InteropEnvelope.FromJson(certOutbox.EnvelopeJson);
            var certPayload = certEnvelope.GetPayload<DocumentAttestationPublishedPayload>();

            certEnvelope.From.TenantId.Should().Be(canonicalTenantGuid, "interop-hub OwnershipValidator requires canonical Tenant GUID");
            certPayload.TenantId.Should().Be(canonicalTenantGuid, "portal-api DocumentAttestationPublishedHandler requires canonical Tenant GUID");
            certPayload.DocumentNumber.Should().Be("EZC470QH5-V1-5");
            certPayload.SecurityDigest.Should().Be(existingHexDigest);
            DocumentSecurityService.VerifyShortSignature(certPayload.SecurityDigest, "0e2af9d2a26b").Should().BeTrue();

            var labOutbox = await db.InteropOutbox.SingleAsync(m =>
                m.Type == InteropTypes.DocumentAttestationPublished && m.CorrelationId == v1LabOrderId);
            var labEnvelope = InteropEnvelope.FromJson(labOutbox.EnvelopeJson);
            var labPayload = labEnvelope.GetPayload<DocumentAttestationPublishedPayload>();
            labEnvelope.From.TenantId.Should().Be(canonicalTenantGuid);
            labPayload.TenantId.Should().Be(canonicalTenantGuid);
        }

        // Act 2: Real-time SaveChanges interceptor also resolves canonical GUID when saving a slug-stamped certificate
        var liveCertId = Guid.NewGuid();
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            db.MedicalCertificates.Add(new MedicalCertificate
            {
                Id = liveCertId,
                TenantId = legacyTenantSlug,
                ClinicId = clinicId,
                CertificateNumber = "EZC470QH5-V1-6",
                PatientId = Guid.NewGuid(),
                PatientName = "Maria Santos",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. Maria Reyes",
                PrcLicenseNumber = "PRC-55555",
                Diagnosis = "Cleared",
                IsSigned = true,
                SignedAt = DateTime.UtcNow
            });
            await db.SaveChangesAsync();

            var liveOutbox = await db.InteropOutbox.SingleAsync(m =>
                m.Type == InteropTypes.DocumentAttestationPublished && m.CorrelationId == liveCertId);
            var liveEnvelope = InteropEnvelope.FromJson(liveOutbox.EnvelopeJson);
            var livePayload = liveEnvelope.GetPayload<DocumentAttestationPublishedPayload>();

            liveEnvelope.From.TenantId.Should().Be(canonicalTenantGuid);
            livePayload.TenantId.Should().Be(canonicalTenantGuid);
        }
    }

    [Fact]
    public async Task DocumentsController_DownloadMedicalCertificatePdf_Saves_When_Unattested_Even_If_SecurityDigest_PrePopulated()
    {
        var clinicId = Guid.NewGuid();
        var tenantId = Guid.NewGuid().ToString();
        var cert = new MedicalCertificate
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            CertificateNumber = "V1-MC-PREPOP-01",
            PatientId = Guid.NewGuid(),
            PatientName = "Juan Dela Cruz",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Jose Rizal",
            PrcLicenseNumber = "PRC-77777",
            Diagnosis = "Fit",
            IsSigned = true,
            SignedAt = DateTime.UtcNow.AddDays(-500),
            SecurityDigest = new string('b', 64),
            PortalAttestedAt = null
        };

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(tenantId);

        var (db, uow, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var medCertRepo = TestDbHelper.CreateRepository<MedicalCertificate>(db, sieve);
        var referralRepo = TestDbHelper.CreateRepository<ReferralLetter>(db, sieve);
        var staffRepo = TestDbHelper.CreateRepository<StaffMember>(db, sieve);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(db, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(db, sieve);

        await settingsRepo.AddAsync(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            ClinicName = "Download Test Clinic"
        });
        await medCertRepo.AddAsync(cert);
        await uow.SaveChangesAsync();

        var spyUow = Substitute.For<IUnitOfWork>();
        spyUow.SaveChangesAsync(Arg.Any<CancellationToken>()).Returns(1);

        var controller = new DocumentsController(
            Substitute.For<ISender>(),
            new ClinicDocumentPdfService(),
            medCertRepo,
            referralRepo,
            staffRepo,
            settingsRepo,
            patientRepo,
            spyUow);

        var result = await controller.DownloadMedicalCertificatePdf(cert.Id);
        result.Should().BeOfType<FileContentResult>();
        await spyUow.Received(1).SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Theory]
    [InlineData("http://cdn.clinic.ph/logo.png")]
    [InlineData("https://localhost/logo.png")]
    [InlineData("https://127.0.0.1/logo.png")]
    [InlineData("https://169.254.169.254/latest/meta-data")]
    [InlineData("https://10.0.0.5/logo.png")]
    [InlineData("https://192.168.1.10/logo.png")]
    [InlineData("https://internal/logo.png")]
    [InlineData("https://user:pass@cdn.clinic.ph/logo.png")]
    public void ImageDecoderHelper_TryDecodeOrFetch_Blocks_Unsafe_Urls_Without_Invoking_Fetcher(string blockedUrl)
    {
        var fetcherCalled = false;
        var bytes = ImageDecoderHelper.TryDecodeOrFetch(blockedUrl, _ =>
        {
            fetcherCalled = true;
            return ValidOnePixelPngBytes;
        });

        bytes.Should().BeNull();
        fetcherCalled.Should().BeFalse("SSRF-blocked or non-HTTPS URLs must never trigger an outbound request");
    }

    [Fact]
    public void ClinicDocumentPdfService_Loads_Https_PrimaryLogo_And_Falls_Back_To_WorkspaceProfile_LogoUrl()
    {
        var tenantId = Guid.NewGuid().ToString();
        var workspaceProfiles = Substitute.For<IWorkspaceProfileProvider>();
        workspaceProfiles.TryGetCached(tenantId).Returns(new WorkspaceProfile(
            TenantSlug: "metro-clinic",
            Version: 1,
            DisplayName: "Metro Clinic",
            LogoUrl: "https://cdn.metro.ph/workspace-logo.png",
            AccentColorHex: "#0D6963",
            TimeZoneId: "Asia/Manila",
            Locale: "en-PH",
            DateFormat: "MMM d, yyyy",
            CurrencyCode: "PHP"));

        var fetchedUris = new List<Uri>();
        var pdfService = new ClinicDocumentPdfService(
            securityService: new DocumentSecurityService(),
            qrCodeService: null,
            configuration: null,
            workspaceProfiles: workspaceProfiles,
            remoteLogoFetcher: uri =>
            {
                fetchedUris.Add(uri);
                return ValidOnePixelPngBytes;
            });

        var settings = new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = Guid.NewGuid(),
            ClinicName = "Metro Clinic Makati",
            PrimaryLogoUrl = null
        };
        var cert = new MedicalCertificate
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = settings.ClinicId,
            CertificateNumber = "MC-HTTPS-0001",
            PatientId = Guid.NewGuid(),
            PatientName = "Patient One",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Demo",
            PrcLicenseNumber = "PRC-55555",
            Diagnosis = "Fit to Work",
            IsSigned = true,
            SignedAt = DateTime.UtcNow
        };

        var pdfBytes = pdfService.GenerateMedicalCertificatePdf(cert, settings);
        Encoding.ASCII.GetString(pdfBytes).Should().StartWith("%PDF-");
        fetchedUris.Should().ContainSingle(u => u.AbsoluteUri == "https://cdn.metro.ph/workspace-logo.png");
    }

    [Fact]
    public async Task Backfill_AttestsDispensedUnsignedV1DraftAndMultipleDistinctRxSerials()
    {
        var dbName = $"Issue344_MultiSerial_Rx_{Guid.NewGuid():N}";
        var clinicId = Guid.NewGuid();
        var tenantId = Guid.NewGuid().ToString("D");
        var securityService = new DocumentSecurityService();

        await using var provider = BuildServiceProvider(dbName, clinicId, tenantId, securityService);

        var consultId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var dispensedAt = new DateTime(2026, 9, 21, 9, 0, 0, DateTimeKind.Utc);

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            db.Settings.Add(new FacilitySettings
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                ClinicName = "USTP Medical Clinic - CDO"
            });

            var encounter = new ConsultationEncounter
            {
                Id = consultId,
                TenantId = tenantId,
                ClinicId = clinicId,
                PatientId = patientId,
                PatientName = "Z, Clinic",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. USTP",
                DoctorPrcLicense = "PRC-77777",
                EncounterDate = new DateTime(2026, 9, 9, 8, 10, 0, DateTimeKind.Utc),
                PrescriptionNumber = "EZDN83DH1",
                RxDispenseStatus = PrescriptionDispenseStatus.DispensedExternally,
                RxDispensedAt = dispensedAt,
                IsSigned = false, // Historical In Progress v1 ticket with already-dispensed Rx
                PortalAttestedAt = null
            };
            encounter.Prescriptions.Add(new PrescriptionItem
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                ConsultationEncounterId = consultId,
                GenericName = "VITAMINS INTRAVENOUS",
                Dosage = "1 mL",
                Form = "VIAL",
                Sig = "1 mL OD",
                Quantity = 1,
                UniquePrescriptionSecurityCode = "EZDN83DH1",
                IsDispensed = true,
                IsClinicDispensed = true,
                ClinicDispensedAt = dispensedAt
            });
            encounter.Prescriptions.Add(new PrescriptionItem
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                ConsultationEncounterId = consultId,
                GenericName = "PARACETAMOL",
                Dosage = "250 mg",
                Form = "SUPPOSITORY",
                Sig = "250 mg q6h PRN",
                Quantity = 4,
                UniquePrescriptionSecurityCode = "EZ4E7JDH4",
                IsDispensed = true,
                IsClinicDispensed = true,
                ClinicDispensedAt = new DateTime(2026, 9, 9, 11, 0, 0, DateTimeKind.Utc)
            });

            db.Consultations.Add(encounter);
            await db.SaveChangesAsync();
        }

        // Act
        var hostedService = new ClinicPortalStartupBackfillHostedService(
            provider,
            NullLogger<ClinicPortalStartupBackfillHostedService>.Instance);

        var attestedCount = await hostedService.BackfillPendingDocumentAttestationsAsync(CancellationToken.None);

        // Assert: BOTH #EZDN83DH1 and #EZ4E7JDH4 are attested with distinct SourceDocumentIds and DISPENSED status
        attestedCount.Should().Be(2);

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var outboxRows = await db.InteropOutbox
                .Where(m => m.Type == InteropTypes.DocumentAttestationPublished)
                .ToListAsync();

            outboxRows.Should().HaveCount(2);
            var payloads = outboxRows
                .Select(m => InteropEnvelope.FromJson(m.EnvelopeJson).GetPayload<DocumentAttestationPublishedPayload>())
                .ToList();

            payloads.Select(p => p.DocumentNumber).Should().BeEquivalentTo(["EZDN83DH1", "EZ4E7JDH4"]);
            payloads.Select(p => p.SourceDocumentId).Distinct().Should().HaveCount(2);
            payloads.Should().OnlyContain(p =>
                p.DocumentKind == "rx" &&
                p.Status == "DISPENSED" &&
                p.IsAlreadyDispensed &&
                p.TenantId == tenantId &&
                p.SecurityDigest.StartsWith(DocumentSecurityService.SecurityDigestPrefix));

            var updated = await db.Consultations.IgnoreQueryFilters().SingleAsync(c => c.Id == consultId);
            updated.PortalAttestedAt.Should().NotBeNull();
        }

        // Idempotent second run enqueues 0 more messages
        (await hostedService.BackfillPendingDocumentAttestationsAsync(CancellationToken.None)).Should().Be(0);
    }

    [Fact]
    public async Task BackfillPendingPatientDocuments_GeneratesOfficialPdfsForLinkedPatients_SkipsUnlinked_AndIsIdempotent()
    {
        var dbName = $"Issue398_PatientDocBackfill_{Guid.NewGuid():N}";
        var clinicId = Guid.NewGuid();
        var tenantId = Guid.NewGuid().ToString("D");
        var securityService = new DocumentSecurityService();

        var services = new ServiceCollection();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new[] { new KeyValuePair<string, string?>("DbSchema", "public") })
            .Build();

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(tenantId);

        services.AddSingleton<IConfiguration>(config);
        services.AddSingleton(clinicContext);
        services.AddSingleton<IDocumentSecurityService>(securityService);
        services.AddScoped(_ => new ClinicPortalProjectionInterceptor(securityService));
        services.AddDbContext<ApplicationDbContext>((sp, options) =>
        {
            options.UseInMemoryDatabase(dbName);
            options.AddInterceptors(sp.GetRequiredService<ClinicPortalProjectionInterceptor>());
        });
        services.AddScoped<IInteropDbContext>(sp => sp.GetRequiredService<ApplicationDbContext>());
        services.AddScoped<IClinicDocumentPdfService>(_ => new ClinicDocumentPdfService());
        services.AddScoped<ClinicPatientAddressResolver>();
        services.AddScoped<IInteropPublisher, InteropPublisher>();
        services.AddScoped<IPatientDocumentPublisher, PatientDocumentPublisher>();

        await using var provider = services.BuildServiceProvider();

        var linkedPatientId = Guid.NewGuid();
        var linkedCloudPatientId = Guid.NewGuid();
        var walkInPatientId = Guid.NewGuid();
        var doctorId = Guid.NewGuid();
        var consultId = Guid.NewGuid();
        var certId = Guid.NewGuid();
        var referralId = Guid.NewGuid();
        var labOrderId = Guid.NewGuid();
        var walkInConsultId = Guid.NewGuid();

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            db.Settings.Add(new FacilitySettings
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                ClinicName = "Grace Medical Clinic & Diagnostic Center",
                LetterheadAddress = "123 Bonifacio St, Davao City",
                PrimaryLogoUrl = ValidOnePixelPngDataUri
            });

            db.Patients.AddRange(
                new Patient
                {
                    Id = linkedPatientId,
                    TenantId = tenantId,
                    ClinicId = clinicId,
                    FirstName = "Maria",
                    LastName = "Clara",
                    ContactNumber = "0917-123-4567",
                    CloudPatientId = linkedCloudPatientId,
                    PatientCode = "PAT-LINKED"
                },
                new Patient
                {
                    Id = walkInPatientId,
                    TenantId = tenantId,
                    ClinicId = clinicId,
                    FirstName = "WalkIn",
                    LastName = "Patient",
                    ContactNumber = "0917-765-4321",
                    CloudPatientId = null,
                    PatientCode = "PAT-WALKIN"
                });

            db.StaffMembers.Add(new StaffMember
            {
                Id = doctorId,
                TenantId = tenantId,
                ClinicId = clinicId,
                FirstName = "Elena",
                LastName = "Reyes",
                Title = "Dr.",
                PrcLicenseNumber = "0099887",
                PtrNumber = "PTR-77665",
                Role = StaffRole.Doctor
            });

            var linkedConsult = new ConsultationEncounter
            {
                Id = consultId,
                TenantId = tenantId,
                ClinicId = clinicId,
                PatientId = linkedPatientId,
                PatientName = "Maria Clara",
                DoctorId = doctorId,
                DoctorName = "Dr. Elena Reyes",
                DoctorPrcLicense = "0099887",
                EncounterDate = new DateTime(2026, 9, 1, 9, 0, 0, DateTimeKind.Utc),
                PrescriptionNumber = "EZN3LIZH0",
                IsSigned = true,
                SignedAt = new DateTime(2026, 9, 1, 9, 5, 0, DateTimeKind.Utc)
            };
            linkedConsult.Prescriptions.Add(new PrescriptionItem
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                ConsultationEncounterId = consultId,
                GenericName = "Losartan",
                Dosage = "50 mg",
                Form = "tablet",
                Sig = "50 mg As directed",
                Quantity = 30
            });
            db.Consultations.Add(linkedConsult);

            var walkInConsult = new ConsultationEncounter
            {
                Id = walkInConsultId,
                TenantId = tenantId,
                ClinicId = clinicId,
                PatientId = walkInPatientId,
                PatientName = "WalkIn Patient",
                DoctorId = doctorId,
                DoctorName = "Dr. Elena Reyes",
                DoctorPrcLicense = "0099887",
                EncounterDate = DateTime.UtcNow,
                PrescriptionNumber = "RX-WALKIN-1",
                IsSigned = true,
                SignedAt = DateTime.UtcNow
            };
            walkInConsult.Prescriptions.Add(new PrescriptionItem
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                ConsultationEncounterId = walkInConsultId,
                GenericName = "Paracetamol",
                Dosage = "500 mg",
                Form = "tablet",
                Sig = "500 mg q6h PRN",
                Quantity = 10
            });
            db.Consultations.Add(walkInConsult);

            db.MedicalCertificates.Add(new MedicalCertificate
            {
                Id = certId,
                TenantId = tenantId,
                ClinicId = clinicId,
                CertificateNumber = "MC-V1-001",
                PatientId = linkedPatientId,
                PatientName = "Maria Clara",
                DoctorId = doctorId,
                DoctorName = "Dr. Elena Reyes",
                PrcLicenseNumber = "0099887",
                Diagnosis = "Acute upper respiratory infection",
                FitnessStatus = "UnfitForWork",
                RecommendedRestDays = 2,
                IsSigned = true,
                SignedAt = DateTime.UtcNow.AddDays(-10)
            });

            db.ReferralLetters.Add(new ReferralLetter
            {
                Id = referralId,
                TenantId = tenantId,
                ClinicId = clinicId,
                ReferralNumber = "REF-V1-001",
                PatientId = linkedPatientId,
                PatientName = "Maria Clara",
                ReferringDoctorId = doctorId,
                ReferringDoctorName = "Dr. Elena Reyes",
                ReferringDoctorPrcNumber = "0099887",
                ReferredToFacility = "Regional Medical Center",
                ReferredDepartment = "Internal Medicine",
                Urgency = "Routine",
                ReasonForReferral = "Further cardiopulmonary workup",
                ProvisionalDiagnosis = "Hypertension",
                ClinicalSummary = "Elevated BP on repeat visits",
                IsSigned = true,
                SignedAt = DateTime.UtcNow.AddDays(-10)
            });

            var labOrder = new LabOrder
            {
                Id = labOrderId,
                TenantId = tenantId,
                ClinicId = clinicId,
                OrderNumber = "LAB-V1-001",
                PatientId = linkedPatientId,
                PatientName = "Maria Clara",
                OrderedByDoctorId = doctorId,
                OrderedByDoctorName = "Dr. Elena Reyes",
                RequestingPhysicianPrcNo = "0099887",
                ClinicalDiagnosis = "Routine metabolic screening",
                OrderDate = DateTime.UtcNow.AddDays(-10),
                IsSigned = true,
                Stage = LabOrderStage.Issued,
                StageChangedAt = DateTime.UtcNow.AddDays(-10)
            };
            labOrder.Items.Add(new LabOrderItem
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                LabOrderId = labOrderId,
                TestName = "Lipid Profile",
                Category = "Chemistry"
            });
            db.LabOrders.Add(labOrder);

            await db.SaveChangesAsync();
        }

        var hostedService = new ClinicPortalStartupBackfillHostedService(
            provider,
            NullLogger<ClinicPortalStartupBackfillHostedService>.Instance);

        var syncedCount = await hostedService.BackfillPendingPatientDocumentsAsync(CancellationToken.None);
        syncedCount.Should().Be(4);

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var docMessages = await db.InteropOutbox
                .Where(m => m.Type == InteropTypes.PatientDocumentIssued)
                .ToListAsync();

            docMessages.Should().HaveCount(4);
            var payloads = docMessages
                .Select(m => InteropEnvelope.FromJson(m.EnvelopeJson).GetPayload<PatientDocumentIssuedPayload>())
                .ToList();

            payloads.Select(p => p.DocumentId).Should().BeEquivalentTo(new[] { consultId, certId, referralId, labOrderId });
            payloads.Should().OnlyContain(p =>
                p.PatientId == linkedCloudPatientId &&
                !string.IsNullOrWhiteSpace(p.OfficialPdfBase64) &&
                Encoding.ASCII.GetString(Convert.FromBase64String(p.OfficialPdfBase64!)).StartsWith("%PDF-", StringComparison.Ordinal));

            (await db.Consultations.IgnoreQueryFilters().SingleAsync(c => c.Id == walkInConsultId))
                .PatientDocumentSyncedAt.Should().BeNull("walk-in patient without CloudPatientId must wait until linked");
        }

        // Second run is strictly idempotent
        (await hostedService.BackfillPendingPatientDocumentsAsync(CancellationToken.None)).Should().Be(0);

        // Linking the walk-in patient later unblocks backfill on the next sweep
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var walkIn = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == walkInPatientId);
            walkIn.CloudPatientId = Guid.NewGuid();
            await db.SaveChangesAsync();
        }

        (await hostedService.BackfillPendingPatientDocumentsAsync(CancellationToken.None)).Should().Be(1);
    }
}
