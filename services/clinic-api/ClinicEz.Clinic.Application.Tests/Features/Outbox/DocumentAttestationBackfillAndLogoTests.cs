using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Controllers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Common;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Persistence.Interceptors;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Documents.Security;
using ClinicEz.Shared.Interop;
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
    public async Task Backfill_Attests_Migrated_V1_MedCerts_OlderThan365Days_And_Beyond500Rows_With_ClinicLogoUrl_Idempotently()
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

        // Assert 1: All 520 certificates are attested with 1 outbox message each and ClinicLogoUrl populated
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var attestationMessages = await db.InteropOutbox
                .Where(m => m.Type == InteropTypes.DocumentAttestationPublished)
                .ToListAsync();

            attestationMessages.Should().HaveCount(520, "all 520 historical v1 certificates (>365 days and >500 cap) must be attested exactly once");

            var legacyOutbox = attestationMessages.Single(m => m.CorrelationId == legacyCertId);
            var legacyPayload = InteropEnvelope.FromJson(legacyOutbox.EnvelopeJson).GetPayload<DocumentAttestationPublishedPayload>();
            legacyPayload.SecurityDigest.Should().Be(legacyHexDigest, "existing non-empty digest on already-migrated rows must be preserved for printed QR codes");
            legacyPayload.ClinicLogoUrl.Should().Be(ValidOnePixelPngDataUri);
            legacyPayload.DocumentNumber.Should().Be("V1-MC-000001");

            var nullDigestOutbox = attestationMessages.Single(m => m.CorrelationId == nullDigestOldCertId);
            var nullDigestPayload = InteropEnvelope.FromJson(nullDigestOutbox.EnvelopeJson).GetPayload<DocumentAttestationPublishedPayload>();
            nullDigestPayload.SecurityDigest.Should().StartWith(DocumentSecurityService.SecurityDigestPrefix);
            nullDigestPayload.ClinicLogoUrl.Should().Be(ValidOnePixelPngDataUri);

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
    public async Task Updating_PrimaryLogoUrl_Resets_PortalAttestedAt_So_Next_Sweep_Republishes_Updated_Logo()
    {
        var dbName = $"LogoUpdate_Reattest_{Guid.NewGuid():N}";
        var clinicId = Guid.NewGuid();
        var tenantId = Guid.NewGuid().ToString();
        var securityService = new DocumentSecurityService();

        await using var provider = BuildServiceProvider(dbName, clinicId, tenantId, securityService);

        Guid certId;
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var settings = new FacilitySettings
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                ClinicName = "Dynamic Logo Clinic",
                PrimaryLogoUrl = "https://cdn.clinic.ph/logo-v1.png"
            };
            var cert = new MedicalCertificate
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                CertificateNumber = "MC-LOGO-0001",
                PatientId = Guid.NewGuid(),
                PatientName = "Jane Doe",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. Maria Reyes",
                PrcLicenseNumber = "PRC-44444",
                Diagnosis = "Cleared",
                IsSigned = true,
                SignedAt = DateTime.UtcNow
            };
            certId = cert.Id;
            db.Settings.Add(settings);
            db.MedicalCertificates.Add(cert);
            await db.SaveChangesAsync();

            cert.PortalAttestedAt.Should().NotBeNull();
        }

        // Update PrimaryLogoUrl through tracked FacilitySettings save
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var settings = await db.Settings.IgnoreQueryFilters().SingleAsync(s => s.ClinicId == clinicId);
            settings.PrimaryLogoUrl = "https://cdn.clinic.ph/logo-v2.png";
            await db.SaveChangesAsync();

            var cert = await db.MedicalCertificates.IgnoreQueryFilters().SingleAsync(c => c.Id == certId);
            cert.PortalAttestedAt.Should().BeNull("changing PrimaryLogoUrl must clear PortalAttestedAt so existing attestations are refreshed");
        }

        // Sweep republishes with new logo
        var hostedService = new ClinicPortalStartupBackfillHostedService(
            provider,
            NullLogger<ClinicPortalStartupBackfillHostedService>.Instance);
        var refreshed = await hostedService.BackfillPendingDocumentAttestationsAsync(CancellationToken.None);
        refreshed.Should().Be(1);

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var messages = await db.InteropOutbox
                .Where(m => m.Type == InteropTypes.DocumentAttestationPublished && m.CorrelationId == certId)
                .OrderBy(m => m.CreatedAtUtc)
                .ToListAsync();

            messages.Should().HaveCount(2);
            var latestPayload = InteropEnvelope.FromJson(messages.Last().EnvelopeJson).GetPayload<DocumentAttestationPublishedPayload>();
            latestPayload.ClinicLogoUrl.Should().Be("https://cdn.clinic.ph/logo-v2.png");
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
}
