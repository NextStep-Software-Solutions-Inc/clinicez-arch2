using System;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Controllers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Settings.DTOs;
using ClinicEz.Clinic.Application.Features.Settings.Queries;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Persistence.Repositories;
using ClinicEz.Shared.Common;
using MediatR;
using Microsoft.AspNetCore.Mvc;
using NSubstitute;
using FluentAssertions;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests;

public class SettingsControllerTests
{
    private readonly ISender _sender = Substitute.For<ISender>();
    private readonly IClinicDocumentPdfService _pdfService = Substitute.For<IClinicDocumentPdfService>();
    private readonly ISampleDocumentGenerator _sampleGenerator = Substitute.For<ISampleDocumentGenerator>();

    [Fact]
    public async Task DownloadSampleDocumentPdf_WhenGeneratorAvailable_ReturnsFileResult()
    {
        var sampleBytes = Encoding.UTF8.GetBytes("%PDF-1.4 sample");
        _sampleGenerator.GenerateSamplePdf(
            Arg.Any<string>(),
            Arg.Any<bool>(),
            Arg.Any<string?>(),
            Arg.Any<FacilitySettings>())
            .Returns((sampleBytes, "Sample-MedicalCertificate.pdf"));

        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.TenantId.Returns("test-tenant");
        clinicContext.ClinicId.Returns(Guid.NewGuid());

        var (context, _, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var settingsRepo = new Repository<FacilitySettings>(context, sieve);

        var controller = new SettingsController(_sender, _pdfService, settingsRepo, _sampleGenerator);

        var result = await controller.DownloadSampleDocumentPdf("Medical Certificate", false, "Letter", CancellationToken.None);

        var fileResult = result.Should().BeOfType<FileContentResult>().Subject;
        fileResult.ContentType.Should().Be("application/pdf");
        fileResult.FileDownloadName.Should().Be("Sample-MedicalCertificate.pdf");
        fileResult.FileContents.Should().Equal(sampleBytes);
    }

    [Fact]
    public async Task DownloadSampleDocumentPdf_WhenGeneratorMissing_Returns503()
    {
        var controller = new SettingsController(_sender, _pdfService, null, null);

        var result = await controller.DownloadSampleDocumentPdf("Medical Certificate", false, null, CancellationToken.None);

        var statusResult = result.Should().BeOfType<ObjectResult>().Subject;
        statusResult.StatusCode.Should().Be(503);
    }

    [Fact]
    public async Task DownloadReceptionPlacardPdf_WhenPdfServiceAvailable_ReturnsFileResult_AndNeverForwardsUntrustedQrUrl()
    {
        var placardBytes = Encoding.UTF8.GetBytes("%PDF-1.4 placard");
        _pdfService.GenerateReceptionPlacardPdf(
            Arg.Any<FacilitySettings>(),
            Arg.Any<string>(),
            Arg.Any<string?>(),
            Arg.Any<string?>(),
            Arg.Any<bool?>())
            .Returns(placardBytes);

        var controller = new SettingsController(_sender, _pdfService, null, _sampleGenerator);

        var result = await controller.DownloadReceptionPlacardPdf("https://example.com/qr", "1234", "Tomorrow", null, null, CancellationToken.None);

        var fileResult = result.Should().BeOfType<FileContentResult>().Subject;
        fileResult.ContentType.Should().Be("application/pdf");
        fileResult.FileDownloadName.Should().Be("ReceptionPlacard.pdf");
        fileResult.FileContents.Should().Equal(placardBytes);

        _pdfService.Received(1).GenerateReceptionPlacardPdf(
            Arg.Any<FacilitySettings>(),
            string.Empty,
            null,
            null,
            Arg.Any<bool?>());
    }

    [Fact]
    public async Task DownloadReceptionPlacardPdf_WithoutSettingsManage_IgnoresQrUrlAndJoinOverrides_UsesPersistedSettings()
    {
        var clinicId = Guid.NewGuid();
        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.TenantId.Returns("test-tenant");
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.HasPermission(ClinicPermissions.SettingsManage).Returns(false);

        var (context, _, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        context.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = "test-tenant",
            ClinicId = clinicId,
            ClinicName = "Authoritative Clinic",
            JoinCode = "AUTH2026",
            JoinCodeExpiresAt = new DateTime(2026, 12, 31, 4, 0, 0, DateTimeKind.Utc),
            TimeZoneId = "Asia/Manila",
            DateFormat = "MMM d, yyyy",
            TimeFormat = "12h"
        });
        await context.SaveChangesAsync();

        var settingsRepo = new Repository<FacilitySettings>(context, sieve);
        var placardBytes = Encoding.UTF8.GetBytes("%PDF-1.4 placard");
        _pdfService.GenerateReceptionPlacardPdf(
            Arg.Any<FacilitySettings>(),
            Arg.Any<string>(),
            Arg.Any<string?>(),
            Arg.Any<string?>(),
            Arg.Any<bool?>())
            .Returns(placardBytes);

        var controller = new SettingsController(_sender, _pdfService, settingsRepo, _sampleGenerator, clinicContext);

        var result = await controller.DownloadReceptionPlacardPdf(
            "https://phishing.example.com/fake-checkin",
            "SPOOFED",
            "Never Expires",
            false,
            false,
            CancellationToken.None);

        result.Should().BeOfType<FileContentResult>();
        _pdfService.Received(1).GenerateReceptionPlacardPdf(
            Arg.Is<FacilitySettings>(s => s.ClinicName == "Authoritative Clinic" && s.JoinCode == "AUTH2026"),
            string.Empty,
            null,
            null,
            true);
    }

    [Fact]
    public async Task DownloadReceptionPlacardPdf_WithSettingsManage_AllowsJoinOverrides_ButStillIgnoresUntrustedQrUrl()
    {
        var clinicId = Guid.NewGuid();
        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.TenantId.Returns("test-tenant");
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.HasPermission(ClinicPermissions.SettingsManage).Returns(true);

        var (context, _, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        context.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = "test-tenant",
            ClinicId = clinicId,
            ClinicName = "Authoritative Clinic",
            JoinCode = "OLD2026"
        });
        await context.SaveChangesAsync();

        var settingsRepo = new Repository<FacilitySettings>(context, sieve);
        var placardBytes = Encoding.UTF8.GetBytes("%PDF-1.4 placard");
        _pdfService.GenerateReceptionPlacardPdf(
            Arg.Any<FacilitySettings>(),
            Arg.Any<string>(),
            Arg.Any<string?>(),
            Arg.Any<string?>(),
            Arg.Any<bool?>())
            .Returns(placardBytes);

        var controller = new SettingsController(_sender, _pdfService, settingsRepo, _sampleGenerator, clinicContext);

        var result = await controller.DownloadReceptionPlacardPdf(
            "https://phishing.example.com/fake-checkin",
            "DRAFT99",
            "Jan 15, 2027 5:00 PM",
            isMembersOnly: true,
            requiresPasscode: true,
            CancellationToken.None);

        result.Should().BeOfType<FileContentResult>();
        _pdfService.Received(1).GenerateReceptionPlacardPdf(
            Arg.Is<FacilitySettings>(s => s.ClinicName == "Authoritative Clinic"),
            string.Empty,
            null,
            null,
            true);
    }

    [Fact]
    public async Task DownloadReceptionPlacardPdf_WhenPdfServiceMissing_Returns503()
    {
        var controller = new SettingsController(_sender, null, null, _sampleGenerator);

        var result = await controller.DownloadReceptionPlacardPdf(null, null, null, null, null, CancellationToken.None);

        var statusResult = result.Should().BeOfType<ObjectResult>().Subject;
        statusResult.StatusCode.Should().Be(503);
    }

    [Fact]
    public async Task GetOperationsSummary_ReturnsOkApiResponseWithNonSensitiveSummary()
    {
        var clinicId = Guid.NewGuid();
        var expected = new ClinicOperationsSummaryDto(
            ClinicId: clinicId,
            TenantId: "tenant-alpha",
            ClinicName: "Alpha Medical Clinic",
            TenantSlug: "alpha",
            FacilitySlug: "main",
            IsJoinEnabled: true,
            JoinCode: "ALPHA1",
            IsPhilHealthConfigured: true,
            AccreditationNumber: "H10000001");

        _sender.Send(Arg.Any<GetClinicOperationsSummaryQuery>(), Arg.Any<CancellationToken>())
            .Returns(expected);

        var controller = new SettingsController(_sender, _pdfService, null, _sampleGenerator);

        var actionResult = await controller.GetOperationsSummary(CancellationToken.None);

        var okResult = actionResult.Result.Should().BeOfType<OkObjectResult>().Subject;
        var apiResponse = okResult.Value.Should().BeOfType<ApiResponse<ClinicOperationsSummaryDto>>().Subject;
        apiResponse.Succeeded.Should().BeTrue();
        apiResponse.Data.Should().Be(expected);
    }

    [Fact]
    public async Task DownloadReceptionPlacardPdf_WhenFacilityTimeZoneNull_FallsBackToWorkspaceProfileTimeZone()
    {
        var clinicId = Guid.NewGuid();
        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.TenantId.Returns("test-tenant-tz");
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.HasPermission(ClinicPermissions.SettingsManage).Returns(false);

        var (context, _, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        context.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = "test-tenant-tz",
            ClinicId = clinicId,
            ClinicName = "Workspace TZ Clinic",
            JoinCode = "TZ2026",
            JoinCodeExpiresAt = new DateTime(2026, 12, 31, 4, 0, 0, DateTimeKind.Utc),
            TimeZoneId = null, // Must inherit from WorkspaceProfile!
            DateFormat = null,
            TimeFormat = "24h"
        });
        await context.SaveChangesAsync();

        var workspaceProfiles = Substitute.For<ClinicEz.Shared.Workspace.IWorkspaceProfileProvider>();
        workspaceProfiles.GetAsync("test-tenant-tz", Arg.Any<CancellationToken>())
            .Returns(new ClinicEz.Shared.Workspace.WorkspaceProfile(
                TenantSlug: "test-tenant-tz",
                Version: 1,
                DisplayName: "Workspace TZ Clinic",
                LogoUrl: null,
                AccentColorHex: null,
                TimeZoneId: "Asia/Tokyo", // UTC+9 -> 04:00 UTC == 13:00 JST
                Locale: "en-PH",
                DateFormat: "yyyy-MM-dd",
                CurrencyCode: "PHP"));

        var settingsRepo = new Repository<FacilitySettings>(context, sieve);
        var placardBytes = Encoding.UTF8.GetBytes("%PDF-1.4 placard");
        _pdfService.GenerateReceptionPlacardPdf(
            Arg.Any<FacilitySettings>(),
            Arg.Any<string>(),
            Arg.Any<string?>(),
            Arg.Any<string?>(),
            Arg.Any<bool?>())
            .Returns(placardBytes);

        var controller = new SettingsController(_sender, _pdfService, settingsRepo, _sampleGenerator, clinicContext, workspaceProfiles);

        var result = await controller.DownloadReceptionPlacardPdf(null, null, null, null, null, CancellationToken.None);

        result.Should().BeOfType<FileContentResult>();
        _pdfService.Received(1).GenerateReceptionPlacardPdf(
            Arg.Is<FacilitySettings>(s => s.ClinicName == "Workspace TZ Clinic"),
            string.Empty,
            null,
            null,
            true);
    }
}
