using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Authorization;
using ClinicEz.Clinic.Api.Controllers;
using ClinicEz.Clinic.Application.Features.Settings.DTOs;
using ClinicEz.Clinic.Application.Features.Settings.Queries;
using ClinicEz.Clinic.Application.Features.Yakap.Commands;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests;

public class ToolsBackendHardeningTests
{
    private static IClinicContext CreateClinicContext(Guid clinicId, string tenantId = "tenant-test", params string[] permissions)
    {
        var ctx = Substitute.For<IClinicContext>();
        ctx.TenantId.Returns(tenantId);
        ctx.ClinicId.Returns(clinicId);
        ctx.Permissions.Returns(permissions);
        ctx.HasPermission(Arg.Any<string>())
            .Returns(ci => permissions.Contains(ci.Arg<string>(), StringComparer.OrdinalIgnoreCase));
        return ctx;
    }

    private static async Task<(bool Executed, int? StatusCode)> ExecuteFilterAsync(
        IAsyncActionFilter filter,
        IClinicContext clinicContext)
    {
        var services = new ServiceCollection()
            .AddSingleton(clinicContext)
            .BuildServiceProvider();

        var httpContext = new DefaultHttpContext { RequestServices = services };
        var actionContext = new ActionContext(httpContext, new RouteData(), new ActionDescriptor());
        var executingContext = new ActionExecutingContext(
            actionContext,
            new List<IFilterMetadata>(),
            new Dictionary<string, object?>(),
            controller: new object());

        var executed = false;
        await filter.OnActionExecutionAsync(executingContext, () =>
        {
            executed = true;
            return Task.FromResult(new ActionExecutedContext(actionContext, new List<IFilterMetadata>(), new object()));
        });

        var statusCode = (executingContext.Result as ObjectResult)?.StatusCode;
        return (executed, statusCode);
    }

    // ── 1. Non-Sensitive Operations Summary ──────────────────────────────────

    [Fact]
    public void ClinicOperationsSummaryDto_ContainsExactNonSensitiveOperationalFieldsOnly()
    {
        var expectedProperties = new[]
        {
            nameof(ClinicOperationsSummaryDto.ClinicId),
            nameof(ClinicOperationsSummaryDto.TenantId),
            nameof(ClinicOperationsSummaryDto.ClinicName),
            nameof(ClinicOperationsSummaryDto.TenantSlug),
            nameof(ClinicOperationsSummaryDto.FacilitySlug),
            nameof(ClinicOperationsSummaryDto.IsJoinEnabled),
            nameof(ClinicOperationsSummaryDto.IsMembersOnly),
            nameof(ClinicOperationsSummaryDto.JoinCode),
            nameof(ClinicOperationsSummaryDto.JoinCodeExpiresAt),
            nameof(ClinicOperationsSummaryDto.TvDisplayMaskPatientNames),
            nameof(ClinicOperationsSummaryDto.TvDisplayPin),
            nameof(ClinicOperationsSummaryDto.TvDisplayShowPhysicianName),
            nameof(ClinicOperationsSummaryDto.TvDisplaySoundTheme),
            nameof(ClinicOperationsSummaryDto.TvDisplayVoiceEnabled),
            nameof(ClinicOperationsSummaryDto.IsKioskIntakeEnabled),
            nameof(ClinicOperationsSummaryDto.IsPhilHealthConfigured),
            nameof(ClinicOperationsSummaryDto.AccreditationNumber),
            nameof(ClinicOperationsSummaryDto.PrimaryColorHex),
            nameof(ClinicOperationsSummaryDto.PrimaryLogoUrl),
            nameof(ClinicOperationsSummaryDto.LetterheadHeader),
            nameof(ClinicOperationsSummaryDto.LetterheadSubHeader),
            nameof(ClinicOperationsSummaryDto.LetterheadAddress),
            nameof(ClinicOperationsSummaryDto.LetterheadContact),
            nameof(ClinicOperationsSummaryDto.LetterheadFooter),
            nameof(ClinicOperationsSummaryDto.LetterheadDohLto),
            nameof(ClinicOperationsSummaryDto.LetterheadAccentColorHex)
        };

        var actualProperties = typeof(ClinicOperationsSummaryDto)
            .GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Select(p => p.Name)
            .ToArray();

        actualProperties.Should().BeEquivalentTo(expectedProperties);

        var forbiddenSensitiveNames = new[]
        {
            "LicenseToken",
            "PmccNumber",
            "SoftwareCertificateId",
            "PhilHealthBaseUrl",
            "PhilHealthSecretKey",
            "BranchPhilHealthSecretKey",
            "BranchPmccNumber",
            "BranchSoftwareCertificateId",
            "BranchPhilHealthBaseUrl",
            "TaxIdentificationNumber",
            "DefaultConsultationFee",
            "VatRate",
            "DefaultDoctorSharePercentage",
            "TeleconsultDefaultFee"
        };

        actualProperties.Should().NotContain(forbiddenSensitiveNames);
    }

    [Fact]
    public async Task GetClinicOperationsSummaryQuery_WhenSettingsExist_ReturnsOperationalFieldsAndOmitsSecrets()
    {
        var clinicId = Guid.NewGuid();
        var ctx = CreateClinicContext(clinicId, "tenant-ops");
        var (db, _, sieve) = TestDbHelper.CreateTestContext(ctx);

        var joinExpiry = new DateTime(2026, 12, 25, 16, 0, 0, DateTimeKind.Utc);
        db.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-ops",
            ClinicId = clinicId,
            ClinicName = "St. Jude Family Clinic",
            TenantSlug = "st-jude",
            FacilitySlug = "makati-branch",
            IsJoinEnabled = true,
            JoinCode = "JUDE2026",
            JoinCodeExpiresAt = joinExpiry,
            TvDisplayMaskPatientNames = false,
            TvDisplayPin = "4821",
            TvDisplayShowPhysicianName = false,
            TvDisplaySoundTheme = "marimba",
            TvDisplayVoiceEnabled = true,
            IsKioskIntakeEnabled = true,
            IsPhilHealthConfigured = true,
            AccreditationNumber = "H10009999",
            PrimaryColorHex = "#0F766E",
            PrimaryLogoUrl = "https://cdn.example.com/logo.png",
            LetterheadHeader = "ST. JUDE FAMILY CLINIC",
            LetterheadSubHeader = "Outpatient Primary Care",
            LetterheadAddress = "100 Ayala Ave, Makati",
            LetterheadContact = "(02) 8123-4567",
            LetterheadFooter = "Compassionate Care",
            LetterheadDohLto = "DOH-LTO-2026-001",
            LetterheadAccentColorHex = "#115E59",
            // Sensitive fields that MUST NOT leak
            LicenseToken = "SUPER-SECRET-LICENSE-TOKEN-XYZ",
            PmccNumber = "PMCC-SECRET-999",
            SoftwareCertificateId = "SWCERT-SECRET-888",
            PhilHealthBaseUrl = "https://secret-philhealth.internal/api",
            PhilHealthSecretKey = "CIPHER-KEY-DO-NOT-LEAK",
            TaxIdentificationNumber = "123-456-789-000",
            DefaultConsultationFee = 950.00m,
            VatRate = 0.12m,
            DefaultDoctorSharePercentage = 0.65m
        });
        await db.SaveChangesAsync();

        var repo = TestDbHelper.CreateRepository<FacilitySettings>(db, sieve);
        var handler = new GetClinicOperationsSummaryQueryHandler(repo, ctx);

        var dto = await handler.Handle(new GetClinicOperationsSummaryQuery(), CancellationToken.None);

        dto.ClinicId.Should().Be(clinicId);
        dto.TenantId.Should().Be("tenant-ops");
        dto.ClinicName.Should().Be("St. Jude Family Clinic");
        dto.TenantSlug.Should().Be("st-jude");
        dto.FacilitySlug.Should().Be("makati-branch");
        dto.IsJoinEnabled.Should().BeTrue();
        dto.JoinCode.Should().Be("JUDE2026");
        dto.JoinCodeExpiresAt.Should().Be(joinExpiry);
        dto.TvDisplayMaskPatientNames.Should().BeFalse();
        dto.TvDisplayPin.Should().Be("4821");
        dto.TvDisplayShowPhysicianName.Should().BeFalse();
        dto.TvDisplaySoundTheme.Should().Be("marimba");
        dto.TvDisplayVoiceEnabled.Should().BeTrue();
        dto.IsKioskIntakeEnabled.Should().BeTrue();
        dto.IsPhilHealthConfigured.Should().BeTrue();
        dto.AccreditationNumber.Should().Be("H10009999");
        dto.PrimaryColorHex.Should().Be("#0F766E");
        dto.PrimaryLogoUrl.Should().Be("https://cdn.example.com/logo.png");
        dto.LetterheadHeader.Should().Be("ST. JUDE FAMILY CLINIC");
        dto.LetterheadSubHeader.Should().Be("Outpatient Primary Care");
        dto.LetterheadAddress.Should().Be("100 Ayala Ave, Makati");
        dto.LetterheadContact.Should().Be("(02) 8123-4567");
        dto.LetterheadFooter.Should().Be("Compassionate Care");
        dto.LetterheadDohLto.Should().Be("DOH-LTO-2026-001");
        dto.LetterheadAccentColorHex.Should().Be("#115E59");

        var json = JsonSerializer.Serialize(dto);
        json.Should().NotContain("SUPER-SECRET-LICENSE-TOKEN-XYZ");
        json.Should().NotContain("PMCC-SECRET-999");
        json.Should().NotContain("SWCERT-SECRET-888");
        json.Should().NotContain("secret-philhealth.internal");
        json.Should().NotContain("CIPHER-KEY-DO-NOT-LEAK");
        json.Should().NotContain("123-456-789-000");
    }

    [Fact]
    public async Task GetClinicOperationsSummaryQuery_WhenSettingsMissing_ReturnsSensibleDefaultsWithoutThrowingOrWriting()
    {
        var clinicId = Guid.NewGuid();
        var ctx = CreateClinicContext(clinicId, "tenant-empty");
        var (db, _, sieve) = TestDbHelper.CreateTestContext(ctx);
        var repo = TestDbHelper.CreateRepository<FacilitySettings>(db, sieve);

        var handler = new GetClinicOperationsSummaryQueryHandler(repo, ctx);
        var dto = await handler.Handle(new GetClinicOperationsSummaryQuery(), CancellationToken.None);

        dto.ClinicId.Should().Be(clinicId);
        dto.TenantId.Should().Be("tenant-empty");
        dto.ClinicName.Should().Be("Clinic Facility");
        dto.IsJoinEnabled.Should().BeTrue();
        dto.TvDisplayMaskPatientNames.Should().BeTrue();
        dto.TvDisplayShowPhysicianName.Should().BeTrue();
        dto.TvDisplaySoundTheme.Should().Be("classicChime");
        dto.TvDisplayVoiceEnabled.Should().BeFalse();
        dto.IsKioskIntakeEnabled.Should().BeFalse();
        dto.IsPhilHealthConfigured.Should().BeFalse();
        dto.PrimaryColorHex.Should().Be("#0284C7");

        // Must remain purely read-only (does not auto-insert a row).
        (await db.Settings.CountAsync()).Should().Be(0);
    }

    // ── 2. RBAC Hardening (SettingsController & YakapTransmittalsController) ─

    [Fact]
    public void SettingsController_OperationsSummary_And_ReceptionPlacard_HaveExpectedAuthAttributes()
    {
        var opsMethod = typeof(SettingsController).GetMethod(nameof(SettingsController.GetOperationsSummary))!;
        opsMethod.GetCustomAttribute<HttpGetAttribute>()!.Template.Should().Be("operations-summary");
        opsMethod.GetCustomAttribute<AuthorizeAttribute>().Should().NotBeNull();
        opsMethod.GetCustomAttribute<AllowAnonymousAttribute>().Should().BeNull();
        opsMethod.GetCustomAttributes<HasPermissionAttribute>(true).Should().BeEmpty();
        opsMethod.GetCustomAttributes<HasAnyPermissionAttribute>(true).Should().BeEmpty();

        var placardMethod = typeof(SettingsController).GetMethod(nameof(SettingsController.DownloadReceptionPlacardPdf))!;
        placardMethod.GetCustomAttribute<HttpGetAttribute>()!.Template.Should().Be("reception-placard-pdf");
        placardMethod.GetCustomAttributes<HasPermissionAttribute>(true).Should().BeEmpty();
        var anyPerm = placardMethod.GetCustomAttribute<HasAnyPermissionAttribute>()!;
        anyPerm.Should().NotBeNull();
        anyPerm.Permissions.Should().BeEquivalentTo(new[]
        {
            ClinicPermissions.SettingsRead,
            ClinicPermissions.QueueCheckIn,
            ClinicPermissions.QueueRead,
            ClinicPermissions.PatientsWrite
        });
    }

    [Fact]
    public async Task SettingsController_ReceptionPlacard_AllowsFrontDeskRoles_AndBlocksUnprivilegedStaff()
    {
        var placardMethod = typeof(SettingsController).GetMethod(nameof(SettingsController.DownloadReceptionPlacardPdf))!;
        var filter = placardMethod.GetCustomAttribute<HasAnyPermissionAttribute>()!;
        var templates = ClinicRoleSeeder.GetCanonicalSystemRoleTemplates();

        var receptionistPerms = templates.Single(t => t.Name == ClinicRoleSeeder.ReceptionistRoleName).Permissions.ToArray();
        var nursePerms = templates.Single(t => t.Name == ClinicRoleSeeder.NurseRoleName).Permissions.ToArray();
        var adminPerms = templates.Single(t => t.Name == ClinicRoleSeeder.SystemAdminRoleName).Permissions.ToArray();

        (await ExecuteFilterAsync(filter, CreateClinicContext(Guid.NewGuid(), "t", receptionistPerms))).Executed.Should().BeTrue();
        (await ExecuteFilterAsync(filter, CreateClinicContext(Guid.NewGuid(), "t", nursePerms))).Executed.Should().BeTrue();
        (await ExecuteFilterAsync(filter, CreateClinicContext(Guid.NewGuid(), "t", adminPerms))).Executed.Should().BeTrue();

        var unprivileged = await ExecuteFilterAsync(filter, CreateClinicContext(Guid.NewGuid(), "t", ClinicPermissions.StaffRead));
        unprivileged.Executed.Should().BeFalse();
        unprivileged.StatusCode.Should().Be(StatusCodes.Status403Forbidden);
    }

    [Fact]
    public async Task YakapTransmittalsController_MutationsRequireYakapWriteOrSubmit_WhileReadsRemainOnYakapRead()
    {
        var controllerType = typeof(YakapTransmittalsController);

        // Reads stay on YakapRead
        var summaryMethod = controllerType.GetMethod(nameof(YakapTransmittalsController.GetSubmissionsSummary))!;
        summaryMethod.GetCustomAttribute<HasPermissionAttribute>()!.Permission.Should().Be(ClinicPermissions.YakapRead);

        var listMethod = controllerType.GetMethod(nameof(YakapTransmittalsController.GetSubmissions))!;
        listMethod.GetCustomAttribute<HasPermissionAttribute>()!.Permission.Should().Be(ClinicPermissions.YakapRead);

        // Mutations upgraded to HasAnyPermission(YakapWrite, YakapSubmit)
        var mutationMethods = new[]
        {
            controllerType.GetMethod(nameof(YakapTransmittalsController.PollSubmissionStatus))!,
            controllerType.GetMethod(nameof(YakapTransmittalsController.RetrySubmission))!,
            controllerType.GetMethod(nameof(YakapTransmittalsController.SyncMasterlist))!
        };

        foreach (var method in mutationMethods)
        {
            method.GetCustomAttributes<HasPermissionAttribute>(true).Should().BeEmpty(
                $"{method.Name} must no longer allow read-only YakapRead access");

            var anyAttr = method.GetCustomAttribute<HasAnyPermissionAttribute>();
            anyAttr.Should().NotBeNull($"{method.Name} must require YakapWrite or YakapSubmit");
            anyAttr!.Permissions.Should().BeEquivalentTo(new[]
            {
                ClinicPermissions.YakapWrite,
                ClinicPermissions.YakapSubmit
            });

            // Read-only YakapRead caller must be rejected with 403
            var readOnlyResult = await ExecuteFilterAsync(anyAttr, CreateClinicContext(Guid.NewGuid(), "t", ClinicPermissions.YakapRead));
            readOnlyResult.Executed.Should().BeFalse();
            readOnlyResult.StatusCode.Should().Be(StatusCodes.Status403Forbidden);

            // YakapWrite caller is allowed
            var writeResult = await ExecuteFilterAsync(anyAttr, CreateClinicContext(Guid.NewGuid(), "t", ClinicPermissions.YakapWrite));
            writeResult.Executed.Should().BeTrue();

            // YakapSubmit caller is allowed
            var submitResult = await ExecuteFilterAsync(anyAttr, CreateClinicContext(Guid.NewGuid(), "t", ClinicPermissions.YakapSubmit));
            submitResult.Executed.Should().BeTrue();
        }

        // Confirm canonical admin role & internal service hold YakapWrite and YakapSubmit
        var adminPerms = ClinicRoleSeeder.GetCanonicalSystemRoleTemplates()
            .Single(t => t.Name == ClinicRoleSeeder.SystemAdminRoleName).Permissions;
        adminPerms.Should().Contain(ClinicPermissions.YakapWrite);
        adminPerms.Should().Contain(ClinicPermissions.YakapSubmit);
        ClinicPermissions.InternalService.Should().Contain(ClinicPermissions.YakapWrite);
        ClinicPermissions.InternalService.Should().Contain(ClinicPermissions.YakapSubmit);
    }

    // ── 3. SQL Aggregation Optimization (GetYakapSubmissionsSummaryQuery) ────

    [Fact]
    public async Task GetYakapSubmissionsSummaryQuery_SqlAggregation_ComputesExactCountsAndTimestamps()
    {
        var clinicId = Guid.NewGuid();
        var otherClinicId = Guid.NewGuid();
        var branchId = Guid.NewGuid();
        var ctx = CreateClinicContext(clinicId, "tenant-yakap");
        var (db, _, sieve) = TestDbHelper.CreateTestContext(ctx);

        db.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-yakap",
            ClinicId = clinicId,
            BranchId = branchId,
            ClinicName = "Yakap Clinic",
            AccreditationNumber = "H10001234"
        });

        var patientId = Guid.NewGuid();
        db.Patients.Add(new Patient
        {
            Id = patientId,
            TenantId = "tenant-yakap",
            ClinicId = clinicId,
            PatientCode = "PAT-001",
            FirstName = "Juan",
            LastName = "Dela Cruz",
            DateOfBirth = new DateOnly(1990, 1, 1),
            Sex = BiologicalSex.Male,
            ContactNumber = "09171234567"
        });

        // Submissions across all statuses and types (plus deleted & other-clinic rows that must be excluded)
        db.YakapSubmissions.AddRange(
            new YakapSubmission { Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = clinicId, PatientId = patientId, SubmissionType = YakapSubmissionType.Empanelment, ProcessingStatus = YakapProcessingStatus.Accepted },
            new YakapSubmission { Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = clinicId, PatientId = patientId, SubmissionType = YakapSubmissionType.Fpe, ProcessingStatus = YakapProcessingStatus.Accepted },
            new YakapSubmission { Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = clinicId, PatientId = patientId, SubmissionType = YakapSubmissionType.Fpe, ProcessingStatus = YakapProcessingStatus.Queued },
            new YakapSubmission { Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = clinicId, PatientId = patientId, SubmissionType = YakapSubmissionType.Consultation, ProcessingStatus = YakapProcessingStatus.Pending },
            new YakapSubmission { Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = clinicId, PatientId = patientId, SubmissionType = YakapSubmissionType.Consultation, ProcessingStatus = YakapProcessingStatus.Processing },
            new YakapSubmission { Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = clinicId, PatientId = patientId, SubmissionType = YakapSubmissionType.Consultation, ProcessingStatus = YakapProcessingStatus.Rejected },
            new YakapSubmission { Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = clinicId, PatientId = patientId, SubmissionType = YakapSubmissionType.Empanelment, ProcessingStatus = YakapProcessingStatus.Failed },
            // Soft-deleted row: must NOT be counted
            new YakapSubmission { Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = clinicId, PatientId = patientId, SubmissionType = YakapSubmissionType.Empanelment, ProcessingStatus = YakapProcessingStatus.Accepted, IsDeleted = true },
            // Another clinic's row: must NOT be counted
            new YakapSubmission { Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = otherClinicId, PatientId = patientId, SubmissionType = YakapSubmissionType.Empanelment, ProcessingStatus = YakapProcessingStatus.Accepted }
        );

        var t1 = new DateTime(2026, 6, 1, 8, 0, 0, DateTimeKind.Utc);
        var t2 = new DateTime(2026, 6, 10, 12, 30, 0, DateTimeKind.Utc);
        var tLaterNonMasterlist = new DateTime(2026, 7, 1, 0, 0, 0, DateTimeKind.Utc);

        db.PatientYakapEnlistments.AddRange(
            // Empaneled via YesReferenceNo, Active, Masterlist (UpdatedAt wins over CreatedAt -> t2)
            new PatientYakapEnlistment
            {
                Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = clinicId, PatientId = patientId, EffectiveYear = 2026,
                YesReferenceNo = "MCA0000001", McaFlag = false, Status = YakapEnlistmentStatus.Active,
                Source = YakapEnlistmentSource.PhilHealthMasterlist, CreatedAt = t1, UpdatedAt = t2
            },
            // Empaneled via McaFlag only (whitespace YesReferenceNo ignored), ProfilingCompleted, Masterlist (CreatedAt = t1)
            new PatientYakapEnlistment
            {
                Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = clinicId, PatientId = patientId, EffectiveYear = 2025,
                YesReferenceNo = "   ", McaFlag = true, Status = YakapEnlistmentStatus.ProfilingCompleted,
                Source = YakapEnlistmentSource.PhilHealthMasterlist, CreatedAt = t1, UpdatedAt = null
            },
            // Not empaneled (whitespace YesReferenceNo + McaFlag false), Transmitted, AssistedIntake (later timestamp must NOT affect LastMasterlistSyncAtUtc)
            new PatientYakapEnlistment
            {
                Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = clinicId, PatientId = patientId, EffectiveYear = 2024,
                YesReferenceNo = "  ", McaFlag = false, Status = YakapEnlistmentStatus.Transmitted,
                Source = YakapEnlistmentSource.AssistedIntake, CreatedAt = tLaterNonMasterlist, UpdatedAt = tLaterNonMasterlist
            },
            // Suspended (not selected), not empaneled, AssistedIntake
            new PatientYakapEnlistment
            {
                Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = clinicId, PatientId = patientId, EffectiveYear = 2023,
                YesReferenceNo = null, McaFlag = false, Status = YakapEnlistmentStatus.Suspended,
                Source = YakapEnlistmentSource.AssistedIntake, CreatedAt = t1
            },
            // Soft-deleted masterlist row: must NOT be counted
            new PatientYakapEnlistment
            {
                Id = Guid.NewGuid(), TenantId = "tenant-yakap", ClinicId = clinicId, PatientId = patientId, EffectiveYear = 2022,
                YesReferenceNo = "MCA9999999", McaFlag = true, Status = YakapEnlistmentStatus.Active,
                Source = YakapEnlistmentSource.PhilHealthMasterlist, CreatedAt = tLaterNonMasterlist, IsDeleted = true
            }
        );

        await db.SaveChangesAsync();

        var handler = new GetYakapSubmissionsSummaryQueryHandler(
            TestDbHelper.CreateRepository<YakapSubmission>(db, sieve),
            TestDbHelper.CreateRepository<PatientYakapEnlistment>(db, sieve),
            TestDbHelper.CreateRepository<FacilitySettings>(db, sieve),
            ctx);

        var summary = await handler.Handle(new GetYakapSubmissionsSummaryQuery(), CancellationToken.None);

        summary.BranchId.Should().Be(branchId);
        summary.AccreditationNo.Should().Be("H10001234");
        summary.EmpaneledCount.Should().Be(2);
        summary.SelectedCount.Should().Be(3);
        summary.AcceptedUploadsCount.Should().Be(2);
        summary.PendingPollingCount.Should().Be(3);
        summary.RejectedOrFailedCount.Should().Be(2);
        summary.MasterlistTotalCount.Should().Be(2);
        summary.LastMasterlistSyncAtUtc.Should().Be(t2);
        summary.SubmissionsByType.Should().BeEquivalentTo(new Dictionary<string, int>
        {
            ["Empanelment"] = 2,
            ["Fpe"] = 2,
            ["Consultation"] = 3
        });
    }

    [Fact]
    public async Task GetYakapSubmissionsSummaryQuery_WhenEmptyOrNoMasterlistRecords_ReturnsZeroCountsAndNullLastSync()
    {
        var clinicId = Guid.NewGuid();
        var ctx = CreateClinicContext(clinicId, "tenant-empty");
        var (db, _, sieve) = TestDbHelper.CreateTestContext(ctx);

        var handler = new GetYakapSubmissionsSummaryQueryHandler(
            TestDbHelper.CreateRepository<YakapSubmission>(db, sieve),
            TestDbHelper.CreateRepository<PatientYakapEnlistment>(db, sieve),
            TestDbHelper.CreateRepository<FacilitySettings>(db, sieve),
            ctx);

        var emptySummary = await handler.Handle(new GetYakapSubmissionsSummaryQuery(), CancellationToken.None);
        emptySummary.BranchId.Should().Be(clinicId);
        emptySummary.EmpaneledCount.Should().Be(0);
        emptySummary.SelectedCount.Should().Be(0);
        emptySummary.AcceptedUploadsCount.Should().Be(0);
        emptySummary.PendingPollingCount.Should().Be(0);
        emptySummary.RejectedOrFailedCount.Should().Be(0);
        emptySummary.SubmissionsByType.Should().BeEmpty();
        emptySummary.MasterlistTotalCount.Should().Be(0);
        emptySummary.LastMasterlistSyncAtUtc.Should().BeNull();

        // Add a non-masterlist enlistment and verify LastMasterlistSyncAtUtc stays null
        db.PatientYakapEnlistments.Add(new PatientYakapEnlistment
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-empty",
            ClinicId = clinicId,
            PatientId = Guid.NewGuid(),
            EffectiveYear = 2026,
            McaFlag = true,
            Status = YakapEnlistmentStatus.Active,
            Source = YakapEnlistmentSource.AssistedIntake,
            CreatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var nonMasterlistSummary = await handler.Handle(new GetYakapSubmissionsSummaryQuery(), CancellationToken.None);
        nonMasterlistSummary.EmpaneledCount.Should().Be(1);
        nonMasterlistSummary.SelectedCount.Should().Be(1);
        nonMasterlistSummary.MasterlistTotalCount.Should().Be(0);
        nonMasterlistSummary.LastMasterlistSyncAtUtc.Should().BeNull();
    }

    [Fact]
    public void GetYakapSubmissionsSummaryQuery_NpgsqlSqlTranslation_TranslatesToSqlAggregationsCleanly()
    {
        var clinicId = Guid.NewGuid();
        var ctx = CreateClinicContext(clinicId, "tenant-sql");
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new[] { new KeyValuePair<string, string?>("DbSchema", "public") })
            .Build();
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql("Host=localhost;Database=test;Username=postgres;Password=postgres")
            .Options;

        using var npgsqlContext = new ApplicationDbContext(options, config, ctx);

        var submissionsSql = GetYakapSubmissionsSummaryQueryHandler
            .BuildSubmissionGroupsQuery(npgsqlContext.YakapSubmissions.AsNoTracking().Where(s => s.ClinicId == clinicId && !s.IsDeleted))
            .ToQueryString();

        submissionsSql.Should().NotBeNullOrWhiteSpace();
        submissionsSql.Should().Contain("GROUP BY");
        submissionsSql.Should().Contain("count(*)");

        var enlistmentsSql = GetYakapSubmissionsSummaryQueryHandler
            .BuildEnlistmentStatsQuery(npgsqlContext.PatientYakapEnlistments.AsNoTracking().Where(e => e.ClinicId == clinicId && !e.IsDeleted))
            .ToQueryString();

        enlistmentsSql.Should().NotBeNullOrWhiteSpace();
        enlistmentsSql.Should().Contain("GROUP BY");
        enlistmentsSql.Should().Contain("FILTER (WHERE");
        enlistmentsSql.Should().Contain("max(");
        enlistmentsSql.Should().Contain("COALESCE(");
    }

    [Fact]
    public async Task GetYakapSubmissionsSummaryQuery_ExcludesInactiveEnlistments_AndIncludesActiveMasterlistRegisteredVerified()
    {
        var clinicId = Guid.NewGuid();
        var ctx = CreateClinicContext(clinicId, "tenant-active-filter");
        var (db, _, sieve) = TestDbHelper.CreateTestContext(ctx);

        var patientId = Guid.NewGuid();
        var tSync = new DateTime(2026, 8, 15, 9, 0, 0, DateTimeKind.Utc);

        db.PatientYakapEnlistments.AddRange(
            // Active PhilHealthMasterlist without McaFlag/YesReferenceNo -> MUST count in Empaneled, Selected, Masterlist
            new PatientYakapEnlistment
            {
                Id = Guid.NewGuid(), TenantId = "tenant-active-filter", ClinicId = clinicId, PatientId = patientId, EffectiveYear = 2026,
                McaFlag = false, YesReferenceNo = null, Status = YakapEnlistmentStatus.Active,
                Source = YakapEnlistmentSource.PhilHealthMasterlist, CreatedAt = tSync
            },
            // Registered AssistedIntake -> MUST count in SelectedCount (not Empaneled, not Masterlist)
            new PatientYakapEnlistment
            {
                Id = Guid.NewGuid(), TenantId = "tenant-active-filter", ClinicId = clinicId, PatientId = patientId, EffectiveYear = 2025,
                McaFlag = false, YesReferenceNo = null, Status = YakapEnlistmentStatus.Registered,
                Source = YakapEnlistmentSource.AssistedIntake, CreatedAt = tSync
            },
            // Verified WalkIn -> MUST count in SelectedCount (not Empaneled, not Masterlist)
            new PatientYakapEnlistment
            {
                Id = Guid.NewGuid(), TenantId = "tenant-active-filter", ClinicId = clinicId, PatientId = patientId, EffectiveYear = 2024,
                McaFlag = false, YesReferenceNo = null, Status = YakapEnlistmentStatus.Verified,
                Source = YakapEnlistmentSource.WalkIn, CreatedAt = tSync
            },
            // Inactive statuses with McaFlag/YesReferenceNo/PhilHealthMasterlist -> MUST ALL be excluded from active counts!
            new PatientYakapEnlistment
            {
                Id = Guid.NewGuid(), TenantId = "tenant-active-filter", ClinicId = clinicId, PatientId = patientId, EffectiveYear = 2023,
                McaFlag = true, YesReferenceNo = "MCA-XFER", Status = YakapEnlistmentStatus.Transferred,
                Source = YakapEnlistmentSource.PhilHealthMasterlist, CreatedAt = tSync
            },
            new PatientYakapEnlistment
            {
                Id = Guid.NewGuid(), TenantId = "tenant-active-filter", ClinicId = clinicId, PatientId = patientId, EffectiveYear = 2022,
                McaFlag = true, YesReferenceNo = "MCA-EXP", Status = YakapEnlistmentStatus.Expired,
                Source = YakapEnlistmentSource.PhilHealthMasterlist, CreatedAt = tSync
            },
            new PatientYakapEnlistment
            {
                Id = Guid.NewGuid(), TenantId = "tenant-active-filter", ClinicId = clinicId, PatientId = patientId, EffectiveYear = 2021,
                McaFlag = true, YesReferenceNo = "MCA-CAN", Status = YakapEnlistmentStatus.Cancelled,
                Source = YakapEnlistmentSource.MasterlistSync, CreatedAt = tSync
            },
            new PatientYakapEnlistment
            {
                Id = Guid.NewGuid(), TenantId = "tenant-active-filter", ClinicId = clinicId, PatientId = patientId, EffectiveYear = 2020,
                McaFlag = true, YesReferenceNo = "MCA-SUSP", Status = YakapEnlistmentStatus.Suspended,
                Source = YakapEnlistmentSource.PhilHealthMasterlist, CreatedAt = tSync
            }
        );

        await db.SaveChangesAsync();

        var handler = new GetYakapSubmissionsSummaryQueryHandler(
            TestDbHelper.CreateRepository<YakapSubmission>(db, sieve),
            TestDbHelper.CreateRepository<PatientYakapEnlistment>(db, sieve),
            TestDbHelper.CreateRepository<FacilitySettings>(db, sieve),
            ctx);

        var summary = await handler.Handle(new GetYakapSubmissionsSummaryQuery(), CancellationToken.None);

        summary.EmpaneledCount.Should().Be(1);
        summary.SelectedCount.Should().Be(3);
        summary.MasterlistTotalCount.Should().Be(1);
        summary.LastMasterlistSyncAtUtc.Should().Be(tSync);
    }
}
