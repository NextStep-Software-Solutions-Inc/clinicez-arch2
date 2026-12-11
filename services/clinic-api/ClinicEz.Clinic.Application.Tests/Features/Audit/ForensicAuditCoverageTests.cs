namespace ClinicEz.Clinic.Application.Tests.Features.Audit;

using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Controllers;
using ClinicEz.Clinic.Application.Behaviors;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Common.Privacy;
using ClinicEz.Clinic.Application.Features.Audit.DTOs;
using ClinicEz.Clinic.Application.Features.Audit.Queries;
using ClinicEz.Clinic.Application.Features.Auth.DTOs;
using ClinicEz.Clinic.Application.Features.Billing.Commands;
using ClinicEz.Clinic.Application.Features.Documents.Queries;
using ClinicEz.Clinic.Application.Features.LabOrders.Queries;
using ClinicEz.Clinic.Application.Features.LabResults.Queries;
using ClinicEz.Clinic.Application.Features.Patients.Queries;
using ClinicEz.Clinic.Application.Features.Prescriptions.Queries;
using ClinicEz.Clinic.Application.Features.Records.Queries;
using ClinicEz.Clinic.Application.Features.Reports.Queries;
using ClinicEz.Clinic.Application.Features.Settings.Queries;
using ClinicEz.Clinic.Application.Features.Staff.Queries;
using ClinicEz.Clinic.Application.Features.Yakap.Commands;
using ClinicEz.Clinic.Application.Features.Yakap.DTOs;
using ClinicEz.Clinic.Application.Features.Yakap.Queries;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Audit;
using ClinicEz.Clinic.Infrastructure.Auth;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Messaging.Responders;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.PhilHealth.Auditing;
using ClinicEz.Clinic.Infrastructure.Privacy;
using ClinicEz.Shared.Auditing;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Documents.Configuration;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Persistence;
using ClinicEz.Shared.Interop.Requests;
using ClinicEz.Shared.Interoperability;
using ClinicEz.Shared.Licensing;
using ClinicEz.Shared.LocalAuth;
using ClinicEz.Shared.Security;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using NSubstitute;
using Xunit;

public sealed record SoftFailResultDto(bool Success, string? Message);

public sealed record ForensicSoftFailTestCommand(Guid Id, Guid PatientId) : IRequest<SoftFailResultDto>;

public sealed record ForensicApiFailTestCommand(Guid Id) : IRequest<ApiResponse<Guid>>;

public class ForensicAuditCoverageTests
{
    private static readonly HashSet<string> ValidCategories = new(StringComparer.Ordinal)
    {
        ClinicAuditCategories.Clinical,
        ClinicAuditCategories.Patient,
        ClinicAuditCategories.Billing,
        ClinicAuditCategories.Appointments,
        ClinicAuditCategories.Queue,
        ClinicAuditCategories.PhilHealth,
        ClinicAuditCategories.Operations,
        ClinicAuditCategories.Security,
        ClinicAuditCategories.Audit
    };

    private static readonly HashSet<string> ValidSeverities = new(StringComparer.Ordinal)
    {
        ClinicAuditSeverities.Routine,
        ClinicAuditSeverities.Urgent,
        ClinicAuditSeverities.Emergency
    };

    private static readonly string[] ExpectedAuditableQueryNames =
    {
        nameof(GetPatientChartQuery),
        nameof(GetAuditLogsQuery),
        nameof(GetAuditLogDetailQuery),
        nameof(ExportAuditLogsQuery),
        nameof(VerifyAuditChainIntegrityQuery),
        nameof(GetLabResultFileQuery),
        nameof(GetLabOrderReportFileQuery),
        nameof(GetYakapAvailmentSlipQuery),
        nameof(DownloadRecordAttachmentQuery),
        nameof(GetClinicLabOrderSlipQuery),
        nameof(GetPrescriptionSlipQuery),
        nameof(GetLtoProofEvidenceQuery),
        nameof(GetStaffPrcProofEvidenceQuery),
        nameof(VerifyPhilHealthPinQuery),
        nameof(GetDailyEodReportQuery),
        nameof(GetMorbidityReportQuery),
        nameof(GetTaxDiscountAuditReportQuery),
        nameof(GetDoctorSharesReportQuery),
        nameof(GetClinicAnalyticsQuery),
        nameof(GetClinicCensusReportQuery)
    };

    private static IClinicContext CreateClinicContext(Guid clinicId, string tenantId = "tenant_forensic", Guid? staffId = null)
    {
        var ctx = Substitute.For<IClinicContext>();
        ctx.ClinicId.Returns(clinicId);
        ctx.TenantId.Returns(tenantId);
        ctx.StaffId.Returns(staffId ?? Guid.NewGuid());
        ctx.StaffName.Returns("Dr. Elena Santos");
        ctx.StaffRole.Returns("Administrator");
        ctx.HasPermission(Arg.Any<string>()).Returns(true);
        return ctx;
    }

    private static DefaultHttpContext CreateHttpContext(Guid clinicId, string tenantId, Guid staffId, string correlationId = "corr-forensic-1", string ip = "203.177.88.12")
    {
        var http = new DefaultHttpContext();
        http.Request.Headers["X-Forwarded-For"] = ip;
        http.Request.Headers["X-Correlation-Id"] = correlationId;
        http.Request.Headers.UserAgent = "ForensicSuite/1.0";
        http.TraceIdentifier = "trace-forensic-1";
        http.Connection.RemoteIpAddress = IPAddress.Parse("127.0.0.1");
        http.User = new ClaimsPrincipal(new ClaimsIdentity(new[]
        {
            new Claim("sub", staffId.ToString()),
            new Claim("name", "Dr. Elena Santos"),
            new Claim("staff_role", "Administrator"),
            new Claim("tenant_id", tenantId),
            new Claim("clinic_id", clinicId.ToString())
        }, "TestAuth"));
        return http;
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 1. Metadata Registry Completeness Guards
    // ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public void ReflectionGuard_AllApplicationCommands_HaveExplicitAuditMetadataMappings()
    {
        var assembly = typeof(AuditRequestMetadataRegistry).Assembly;

        var commandTypes = assembly.GetTypes()
            .Where(t => t is { IsClass: true, IsAbstract: false }
                        && t.Name.EndsWith("Command", StringComparison.Ordinal)
                        && (typeof(IBaseRequest).IsAssignableFrom(t)))
            .OrderBy(t => t.Name, StringComparer.Ordinal)
            .ToList();

        commandTypes.Should().NotBeEmpty();

        var unmapped = new List<string>();
        foreach (var cmdType in commandTypes)
        {
            if (!AuditRequestMetadataRegistry.HasExplicitMapping(cmdType))
            {
                unmapped.Add(cmdType.Name);
            }

            var descriptor = AuditRequestMetadataRegistry.GetDescriptor(cmdType);
            descriptor.IsAuditable.Should().BeTrue($"{cmdType.Name} must be auditable");
            ValidCategories.Should().Contain(descriptor.Category, $"for {cmdType.Name}");
            ValidSeverities.Should().Contain(descriptor.Severity, $"for {cmdType.Name}");
            descriptor.Action.Should().NotBeNullOrWhiteSpace($"for {cmdType.Name}");
            descriptor.TargetEntityType.Should().NotBeNullOrWhiteSpace($"for {cmdType.Name}");
        }

        unmapped.Should().BeEmpty("every MediatR Command in ClinicEz.Clinic.Application must be explicitly mapped in AuditRequestMetadataRegistry");
    }

    [Fact]
    public void AuditableQueries_All20SensitiveAndExportQueries_AreAuditableWithValidMetadata()
    {
        var assembly = typeof(AuditRequestMetadataRegistry).Assembly;

        foreach (var queryName in ExpectedAuditableQueryNames)
        {
            var queryType = assembly.GetTypes().SingleOrDefault(t => t.Name == queryName);
            queryType.Should().NotBeNull($"query type '{queryName}' should exist in Application assembly");

            var descriptor = AuditRequestMetadataRegistry.GetDescriptor(queryType!);
            descriptor.IsAuditable.Should().BeTrue($"query '{queryName}' must be audited");
            ValidCategories.Should().Contain(descriptor.Category, $"for {queryName}");
            ValidSeverities.Should().Contain(descriptor.Severity, $"for {queryName}");
            descriptor.Action.Should().NotBeNullOrWhiteSpace($"for {queryName}");
        }
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 2. Soft-Failure Detection & Correlation in AuditLoggingBehavior
    // ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task AuditLoggingBehavior_DetectsSoftFailure_ForApiResponseFailAndBooleanSuccessFalseDto()
    {
        var clinicId = Guid.NewGuid();
        var staffId = Guid.NewGuid();
        var tenantId = "tenant_soft_fail";
        var queue = new AuditLogQueue(capacity: 50);
        var clinicContext = CreateClinicContext(clinicId, tenantId, staffId);
        var httpAccessor = new HttpContextAccessor { HttpContext = CreateHttpContext(clinicId, tenantId, staffId, correlationId: "corr-soft-1") };

        // Case A: ApiResponse<Guid>.Fail(...)
        var behaviorApi = new AuditLoggingBehavior<ForensicApiFailTestCommand, ApiResponse<Guid>>(
            queue, clinicContext, httpAccessor, NullLogger<AuditLoggingBehavior<ForensicApiFailTestCommand, ApiResponse<Guid>>>.Instance);

        var apiResult = await behaviorApi.Handle(
            new ForensicApiFailTestCommand(Guid.NewGuid()),
            _ => Task.FromResult(ApiResponse<Guid>.Fail("Stock insufficient")),
            CancellationToken.None);

        apiResult.Succeeded.Should().BeFalse();
        queue.TryDequeue(out var msg1).Should().BeTrue();
        msg1!.Outcome.Should().Be(ClinicAuditOutcomes.Failure);
        msg1.Severity.Should().Be(ClinicAuditSeverities.Urgent);
        msg1.Description.Should().Contain("Stock insufficient");
        msg1.CorrelationId.Should().Be("corr-soft-1");
        msg1.TraceId.Should().Be("trace-forensic-1");

        // Case B: Custom DTO with bool Success == false
        var behaviorDto = new AuditLoggingBehavior<ForensicSoftFailTestCommand, SoftFailResultDto>(
            queue, clinicContext, httpAccessor, NullLogger<AuditLoggingBehavior<ForensicSoftFailTestCommand, SoftFailResultDto>>.Instance);

        var dtoResult = await behaviorDto.Handle(
            new ForensicSoftFailTestCommand(Guid.NewGuid(), Guid.NewGuid()),
            _ => Task.FromResult(new SoftFailResultDto(false, "Upstream declined")),
            CancellationToken.None);

        dtoResult.Success.Should().BeFalse();
        queue.TryDequeue(out var msg2).Should().BeTrue();
        msg2!.Outcome.Should().Be(ClinicAuditOutcomes.Failure);
        msg2.Severity.Should().Be(ClinicAuditSeverities.Urgent);
        msg2.Description.Should().Contain("Upstream declined");
        msg2.MetadataJson.Should().Contain("SoftFailure");
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 3. Worker Durability: Field Truncation & Single-Entry Poison Isolation
    // ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task AuditLogBackgroundWorker_TruncatesOversizedFields_AndIsolatesPoisonMessages()
    {
        var clinicId = Guid.NewGuid();
        var dbName = $"ClinicEz_WorkerDurability_{Guid.NewGuid():N}";
        var services = new ServiceCollection();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new[] { new KeyValuePair<string, string?>("DbSchema", "public") })
            .Build();

        services.AddDbContext<ApplicationDbContext>(opts => opts.UseInMemoryDatabase(dbName));
        services.AddSingleton<IConfiguration>(config);
        services.AddSingleton<IPhiRedactionService, PhiRedactionService>();
        services.AddSingleton<IAuditLogQueue>(new AuditLogQueue(capacity: 100));

        var provider = services.BuildServiceProvider();
        var scopeFactory = provider.GetRequiredService<IServiceScopeFactory>();
        var queue = provider.GetRequiredService<IAuditLogQueue>();
        var worker = new AuditLogBackgroundWorker(queue, scopeFactory, NullLogger<AuditLogBackgroundWorker>.Instance);

        // Seed an entry with a fixed Id to force a duplicate-PK poison collision
        var duplicateId = Guid.NewGuid();
        using (var seedScope = scopeFactory.CreateScope())
        {
            var seedDb = seedScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            seedDb.AuditEntries.Add(new AuditEntry
            {
                Id = duplicateId,
                TenantId = "tenant_worker",
                ClinicId = clinicId,
                Timestamp = DateTime.UtcNow,
                Category = ClinicAuditCategories.Operations,
                Severity = ClinicAuditSeverities.Routine,
                Action = "seed.existing",
                ActorName = "Seeder",
                ActorRole = "System",
                TargetEntityType = "Seed",
                Outcome = ClinicAuditOutcomes.Success,
                Description = "Existing entry",
                MetadataJson = "{}"
            });
            await seedDb.SaveChangesAsync();
        }

        var oversizedId = Guid.NewGuid();
        var oversizedMsg = new AuditLogMessage
        {
            Id = oversizedId,
            TenantId = "tenant_worker",
            ClinicId = clinicId,
            Timestamp = DateTime.UtcNow,
            Category = ClinicAuditCategories.Clinical,
            Severity = ClinicAuditSeverities.Routine,
            Action = "clinical.note.updated",
            ActorName = new string('A', 220),
            ActorRole = "Doctor",
            ClientIpAddress = "192.168.1.10",
            UserAgent = new string('U', 700),
            TargetEntityType = "Consultation",
            TargetEntityId = new string('T', 180),
            Outcome = ClinicAuditOutcomes.Success,
            Description = new string('D', 1500),
            MetadataJson = "{}"
        };

        var poisonDuplicateMsg = new AuditLogMessage
        {
            Id = duplicateId, // Same PK as seeded row -> AddAsync/SaveChanges throws!
            TenantId = "tenant_worker",
            ClinicId = clinicId,
            Timestamp = DateTime.UtcNow,
            Category = ClinicAuditCategories.Operations,
            Severity = ClinicAuditSeverities.Routine,
            Action = "poison.duplicate",
            ActorName = "Poison",
            ActorRole = "System",
            TargetEntityType = "Poison",
            Outcome = ClinicAuditOutcomes.Failure,
            Description = "Should be isolated",
            MetadataJson = "{}"
        };

        var thirdValidId = Guid.NewGuid();
        var thirdValidMsg = new AuditLogMessage
        {
            Id = thirdValidId,
            TenantId = "tenant_worker",
            ClinicId = clinicId,
            Timestamp = DateTime.UtcNow,
            Category = ClinicAuditCategories.Billing,
            Severity = ClinicAuditSeverities.Routine,
            Action = "billing.invoice.created",
            ActorName = "Cashier",
            ActorRole = "Cashier",
            TargetEntityType = "Invoice",
            Outcome = ClinicAuditOutcomes.Success,
            Description = "Third valid entry",
            MetadataJson = "{}"
        };

        // Process mixed batch -> batch fails on duplicateId, then poison isolation saves oversizedMsg & thirdValidMsg!
        var ok = await worker.ProcessBatchAsync(new[] { oversizedMsg, poisonDuplicateMsg, thirdValidMsg });
        ok.Should().BeTrue();

        using var verifyScope = scopeFactory.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var saved = await verifyDb.AuditEntries.IgnoreQueryFilters()
            .Where(e => e.ClinicId == clinicId)
            .OrderBy(e => e.SequenceNumber)
            .ToListAsync();

        saved.Select(s => s.Id).Should().Contain(new[] { duplicateId, oversizedId, thirdValidId });
        var oversizedEntity = saved.Single(s => s.Id == oversizedId);
        oversizedEntity.Description.Length.Should().BeLessThanOrEqualTo(AuditFieldLimits.Description);
        oversizedEntity.UserAgent!.Length.Should().BeLessThanOrEqualTo(AuditFieldLimits.UserAgent);
        oversizedEntity.TargetEntityId!.Length.Should().BeLessThanOrEqualTo(AuditFieldLimits.TargetEntityId);
        oversizedEntity.ActorName.Length.Should().BeLessThanOrEqualTo(AuditFieldLimits.ActorName);
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 4. Auto Hash-Chaining, Multi-Clinic Isolation & Integrity Verification
    // ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task DbContextAndVerifyIntegrityQuery_AutoChainsPerClinic_AndDetectsTampering()
    {
        var clinicA = Guid.NewGuid();
        var clinicB = Guid.NewGuid();
        var tenantId = "tenant_chain";
        var dbName = $"ClinicEz_HashChain_{Guid.NewGuid():N}";

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new[] { new KeyValuePair<string, string?>("DbSchema", "public") })
            .Build();
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(dbName)
            .Options;

        var ctxA = CreateClinicContext(clinicA, tenantId);
        await using var dbA = new ApplicationDbContext(options, config, ctxA);

        for (var i = 1; i <= 3; i++)
        {
            dbA.AuditEntries.Add(new AuditEntry
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicA,
                Timestamp = DateTime.UtcNow.AddSeconds(i),
                Category = ClinicAuditCategories.Clinical,
                Severity = ClinicAuditSeverities.Routine,
                Action = $"clinical.step.{i}",
                ActorName = "Dr. Santos",
                ActorRole = "Doctor",
                TargetEntityType = "Consultation",
                TargetEntityId = $"c-{i}",
                Outcome = ClinicAuditOutcomes.Success,
                Description = $"Chain step {i}",
                MetadataJson = "{}"
            });
        }
        await dbA.SaveChangesAsync();

        // Separate clinic should start its own independent SequenceNumber = 1 chain
        var ctxB = CreateClinicContext(clinicB, tenantId);
        await using var dbB = new ApplicationDbContext(options, config, ctxB);
        dbB.AuditEntries.Add(new AuditEntry
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicB,
            Timestamp = DateTime.UtcNow,
            Category = ClinicAuditCategories.Operations,
            Severity = ClinicAuditSeverities.Routine,
            Action = "operations.clinic_b.event",
            ActorName = "Admin B",
            ActorRole = "Admin",
            TargetEntityType = "Clinic",
            Outcome = ClinicAuditOutcomes.Success,
            Description = "Clinic B independent chain",
            MetadataJson = "{}"
        });
        await dbB.SaveChangesAsync();

        var chainA = await dbA.AuditEntries.IgnoreQueryFilters()
            .Where(e => e.ClinicId == clinicA)
            .OrderBy(e => e.SequenceNumber)
            .ToListAsync();

        chainA.Should().HaveCount(3);
        chainA.Select(e => e.SequenceNumber).Should().ContainInOrder(1L, 2L, 3L);
        chainA[0].PreviousHash.Should().Be(AuditHashChain.GenesisHash);
        chainA[1].PreviousHash.Should().Be(chainA[0].EntryHash);
        chainA[2].PreviousHash.Should().Be(chainA[1].EntryHash);

        var clinicBEntry = await dbB.AuditEntries.IgnoreQueryFilters().SingleAsync(e => e.ClinicId == clinicB);
        clinicBEntry.SequenceNumber.Should().Be(1);
        clinicBEntry.PreviousHash.Should().Be(AuditHashChain.GenesisHash);

        var repoA = TestDbHelper.CreateRepository<AuditEntry>(dbA, null!);
        var verifier = new VerifyAuditChainIntegrityQueryHandler(repoA);
        var validReport = await verifier.Handle(new VerifyAuditChainIntegrityQuery(), CancellationToken.None);

        validReport.IsValid.Should().BeTrue();
        validReport.CheckedCount.Should().Be(3);
        validReport.FirstSequenceNumber.Should().Be(1);
        validReport.LastSequenceNumber.Should().Be(3);
        validReport.Violations.Should().BeEmpty();

        // Insert a pre-hashed entry whose EntryHash does not match its content (simulates DB tampering)
        dbA.AuditEntries.Add(new AuditEntry
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicA,
            Timestamp = DateTime.UtcNow.AddSeconds(10),
            Category = ClinicAuditCategories.Security,
            Severity = ClinicAuditSeverities.Emergency,
            Action = "security.tampered",
            ActorName = "Attacker",
            ActorRole = "Unknown",
            TargetEntityType = "AuditEntry",
            Outcome = ClinicAuditOutcomes.Success,
            Description = "Tampered row",
            MetadataJson = "{}",
            SequenceNumber = 4,
            PreviousHash = chainA[2].EntryHash,
            EntryHash = new string('f', 64)
        });
        await dbA.SaveChangesAsync();

        var tamperedReport = await verifier.Handle(new VerifyAuditChainIntegrityQuery(), CancellationToken.None);
        tamperedReport.IsValid.Should().BeFalse();
        tamperedReport.Violations.Should().Contain(v => v.ViolationType == "ENTRY_HASH_MISMATCH" && v.SequenceNumber == 4);
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 5. Expanded Filters, CSV Formula Neutralization & X-Audit-Export-Sha256
    // ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task QueryExportAndController_FilterByNewDimensions_NeutralizeCsvFormulas_AndSetSha256Header()
    {
        var clinicId = Guid.NewGuid();
        var staffId = Guid.NewGuid();
        var targetPatientId = Guid.NewGuid();
        var tenantId = "tenant_export_filters";

        var clinicCtx = CreateClinicContext(clinicId, tenantId, staffId);
        var (db, _, _) = TestDbHelper.CreateTestContext(clinicCtx);

        db.AuditEntries.AddRange(
            new AuditEntry
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                Timestamp = DateTime.UtcNow.AddMinutes(-5),
                Category = ClinicAuditCategories.Billing,
                Severity = ClinicAuditSeverities.Urgent,
                Action = "billing.payment.failed",
                ActorName = "Cashier One",
                ActorRole = "Cashier",
                ClientIpAddress = "198.51.100.77",
                UserAgent = "POS/2.0",
                TargetEntityType = "Invoice",
                TargetEntityId = "inv-fail-1",
                PatientId = targetPatientId,
                Outcome = ClinicAuditOutcomes.Failure,
                Description = "=HYPERLINK(\"http://evil.example\",\"Click\")",
                MetadataJson = "{}",
                CorrelationId = "corr-target-99",
                TraceId = "trace-99"
            },
            new AuditEntry
            {
                Id = Guid.NewGuid(),
                TenantId = tenantId,
                ClinicId = clinicId,
                Timestamp = DateTime.UtcNow.AddMinutes(-2),
                Category = ClinicAuditCategories.Clinical,
                Severity = ClinicAuditSeverities.Routine,
                Action = "clinical.consultation.created",
                ActorName = "Dr. Two",
                ActorRole = "Doctor",
                ClientIpAddress = "198.51.100.10",
                UserAgent = "ClinicWeb/1.0",
                TargetEntityType = "Consultation",
                TargetEntityId = "con-ok-1",
                PatientId = Guid.NewGuid(),
                Outcome = ClinicAuditOutcomes.Success,
                Description = "Routine note",
                MetadataJson = "{}",
                CorrelationId = "corr-other-11",
                TraceId = "trace-11"
            });
        await db.SaveChangesAsync();

        var repo = TestDbHelper.CreateRepository<AuditEntry>(db, null!);
        var listHandler = new GetAuditLogsQueryHandler(repo);

        var filtered = await listHandler.Handle(new GetAuditLogsQuery(
            PatientId: targetPatientId,
            Outcome: ClinicAuditOutcomes.Failure,
            ClientIp: "198.51.100.77",
            TargetEntityType: "Invoice",
            CorrelationId: "corr-target-99"), CancellationToken.None);

        filtered.Items.Should().ContainSingle();
        filtered.Items[0].TargetEntityId.Should().Be("inv-fail-1");
        filtered.Items[0].CorrelationId.Should().Be("corr-target-99");
        filtered.Items[0].SequenceNumber.Should().Be(1);
        filtered.Items[0].EntryHash.Should().HaveLength(64);

        var exportHandler = new ExportAuditLogsQueryHandler(repo, clinicCtx);
        var exportResult = await exportHandler.Handle(new ExportAuditLogsQuery(
            Format: "csv",
            Outcome: ClinicAuditOutcomes.Failure,
            CorrelationId: "corr-target-99"), CancellationToken.None);

        exportResult.RowCount.Should().Be(1);
        exportResult.ContentSha256.Should().Be(AuditHashChain.ComputePayloadSha256(exportResult.ContentBytes));
        var csv = Encoding.UTF8.GetString(exportResult.ContentBytes);
        csv.Should().Contain("UserAgent,CorrelationId,TraceId,SequenceNumber,EntryHash");
        csv.Should().Contain("'=HYPERLINK(");
        csv.Should().NotContain(",=HYPERLINK(");

        // Verify AuditController sets X-Audit-Export-Sha256 and routes verify-integrity
        var sender = Substitute.For<ISender>();
        sender.Send(Arg.Any<ExportAuditLogsQuery>(), Arg.Any<CancellationToken>()).Returns(exportResult);
        sender.Send(Arg.Any<VerifyAuditChainIntegrityQuery>(), Arg.Any<CancellationToken>())
            .Returns(new AuditChainIntegrityDto(true, 2, 0, 1, 2, DateTime.UtcNow, Array.Empty<AuditChainViolation>()));

        var queue = Substitute.For<IAuditLogQueue>();
        var controller = new AuditController(sender, clinicCtx, queue)
        {
            ControllerContext = new ControllerContext { HttpContext = CreateHttpContext(clinicId, tenantId, staffId) }
        };

        var exportActionResult = await controller.ExportAuditLogs(format: "csv", outcome: ClinicAuditOutcomes.Failure, correlationId: "corr-target-99");
        exportActionResult.Should().BeOfType<FileContentResult>();
        controller.Response.Headers["X-Audit-Export-Sha256"].ToString().Should().Be(exportResult.ContentSha256);

        var integrityAction = await controller.VerifyAuditIntegrity();
        var okIntegrity = integrityAction.Result.Should().BeOfType<OkObjectResult>().Subject;
        var payload = okIntegrity.Value.Should().BeOfType<ApiResponse<AuditChainIntegrityDto>>().Subject;
        payload.Succeeded.Should().BeTrue();
        payload.Data!.IsValid.Should().BeTrue();
        payload.Data.CheckedCount.Should().Be(2);
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 6. Facility-Local Auth & Credential Auditing (No Secret Leakage)
    // ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task ClinicAuthService_AuditsLoginFailureLockoutRefreshUnlockPasswordAndRevoke_WithZeroSecrets()
    {
        var clinicId = Guid.NewGuid();
        var tenantId = "tenant_auth_audit";
        var clinicCtx = CreateClinicContext(clinicId, tenantId);
        var (db, _, _) = TestDbHelper.CreateTestContext(clinicCtx);

        var ownerEmail = "owner@forensic-clinic.test";
        var license = new FacilityLicenseSigner().SignLicense(new FacilityLicensePayload
        {
            FacilityId = clinicId,
            TenantId = tenantId,
            TenantSlug = "forensic-clinic",
            FacilityName = "Forensic Clinic",
            FacilityType = "Clinic",
            OwnerEmail = ownerEmail,
            OwnerName = "Olivia Owner",
            PlanTier = "Community",
            Limits = PlanTierDefaults.GetLimitsForTier("Community"),
            EnabledFeatures = PlanTierDefaults.GetFeaturesForTier("Community"),
            IssuedAtUtc = DateTime.UtcNow,
            ExpiresAtUtc = DateTime.UtcNow.AddYears(1)
        });

        db.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            ClinicName = "Forensic Clinic",
            LicenseToken = license,
            CreatedAt = DateTime.UtcNow,
            CreatedBy = "test"
        });
        await db.SaveChangesAsync();

        var tokens = new FacilityTokenService(
            Options.Create(new FacilityJwtOptions
            {
                Issuer = "clinicez-clinic",
                Audience = "clinicez-clinic",
                SigningKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(64))
            }),
            NullLogger<FacilityTokenService>.Instance);

        var hasher = new FacilityPasswordHasher();
        var workspaces = new WorkspaceResolver(db, Substitute.For<ITenantLookupService>(), new ConfigurationBuilder().Build(), NullLogger<WorkspaceResolver>.Instance);
        var captured = new List<AuditLogMessage>();
        var queue = Substitute.For<IAuditLogQueue>();
        queue.TryEnqueue(Arg.Do<AuditLogMessage>(m => captured.Add(m))).Returns(true);

        var httpAccessor = new HttpContextAccessor { HttpContext = CreateHttpContext(clinicId, tenantId, Guid.NewGuid()) };
        var auth = new ClinicAuthService(
            db,
            workspaces,
            new FacilityLicenseValidator(),
            tokens,
            hasher,
            Substitute.For<IStaffAccessCache>(),
            NullLogger<ClinicAuthService>.Instance,
            queue,
            httpAccessor);

        const string initialPass = "InitPass!12345";
        const string newPass = "ChangedPass!12345";
        const string tempPass = "TempResetPass!999";

        var bootstrap = await auth.BootstrapAsync(new BootstrapRequest(null, license, null, initialPass, "Olivia Owner"));
        bootstrap.Ok.Should().BeTrue();
        var ownerId = bootstrap.Tokens!.User.Id;

        // Wrong password failure
        var badLogin = await auth.LoginAsync(new LoginRequest(null, ownerEmail, "WrongPassword!99", "Chrome"));
        badLogin.Ok.Should().BeFalse();

        // Successful login + refresh token failure + unlock PIN failure + change password + temp password + revoke sessions
        var goodLogin = await auth.LoginAsync(new LoginRequest(null, ownerEmail, initialPass, "Chrome"));
        goodLogin.Ok.Should().BeTrue();

        var badRefresh = await auth.RefreshAsync("bogus-refresh-token-secret-xyz");
        badRefresh.Ok.Should().BeFalse();

        var pinSet = await auth.SetQuickUnlockPinAsync(ownerId, new SetQuickUnlockPinRequest(initialPass, "482910"));
        pinSet.Failure.Should().Be(AuthFailure.None);

        var badPinUnlock = await auth.UnlockWithPinAsync(goodLogin.Tokens!.RefreshToken, "000000");
        badPinUnlock.Ok.Should().BeFalse();

        var pwChanged = await auth.ChangePasswordAsync(ownerId, new ChangePasswordRequest(initialPass, newPass), "Chrome");
        pwChanged.Ok.Should().BeTrue();

        var tempSet = await auth.SetTemporaryPasswordAsync(ownerId, tempPass);
        tempSet.Ok.Should().BeTrue();

        var revoked = await auth.RevokeSessionsAsync(ownerId);
        revoked.Should().BeTrue();

        var actions = captured.Select(c => c.Action).ToList();
        actions.Should().Contain(new[]
        {
            "security.admin.bootstrapped",
            "auth.login.failed",
            "auth.login.succeeded",
            "auth.token.refresh_failed",
            "auth.pin.configured",
            "auth.pin.failed",
            "auth.password.changed",
            "security.staff_credentials.temporary_password_set",
            "security.staff_sessions.revoked"
        });
        captured.Should().OnlyContain(c => c.Category == ClinicAuditCategories.Security);

        // Strict secret leak check across all descriptions & metadata
        var serialized = string.Join("\n", captured.Select(c => $"{c.Description}|{c.MetadataJson}"));
        serialized.Should().NotContain(initialPass);
        serialized.Should().NotContain(newPass);
        serialized.Should().NotContain(tempPass);
        serialized.Should().NotContain("482910");
        serialized.Should().NotContain("WrongPassword!99");
        serialized.Should().NotContain("bogus-refresh-token-secret-xyz");
        serialized.Should().NotContain(license);
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 7. Non-MediatR Controllers & GAMOT Gateway UPSC Interception
    // ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task NonMediatRControllers_And_GamotUpscGateway_EmitForensicAuditMessagesWithoutSecrets()
    {
        var clinicId = Guid.NewGuid();
        var staffId = Guid.NewGuid();
        var tenantId = "tenant_controllers";
        var clinicCtx = CreateClinicContext(clinicId, tenantId, staffId);
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(clinicCtx);

        var captured = new List<AuditLogMessage>();
        var queue = Substitute.For<IAuditLogQueue>();
        queue.TryEnqueue(Arg.Do<AuditLogMessage>(m => captured.Add(m))).Returns(true);

        var http = CreateHttpContext(clinicId, tenantId, staffId);

        // 1) LicenseController: tampered token + valid license apply
        var signer = new FacilityLicenseSigner();
        var validLicense = signer.SignLicense(new FacilityLicensePayload
        {
            FacilityId = clinicId,
            TenantId = tenantId,
            TenantSlug = "ctrl-clinic",
            FacilityName = "Controller Clinic",
            FacilityType = "Clinic",
            PlanTier = "Community",
            Limits = PlanTierDefaults.GetLimitsForTier("Community"),
            EnabledFeatures = PlanTierDefaults.GetFeaturesForTier("Community"),
            IssuedAtUtc = DateTime.UtcNow,
            ExpiresAtUtc = DateTime.UtcNow.AddYears(1)
        });

        var licenseController = new LicenseController(
            TestDbHelper.CreateRepository<FacilitySettings>(db, sieve),
            TestDbHelper.CreateRepository<StaffMember>(db, sieve),
            new FacilityLicenseValidator(),
            clinicCtx,
            uow,
            Substitute.For<ITenantLookupService>(),
            queue)
        {
            ControllerContext = new ControllerContext { HttpContext = http }
        };

        await licenseController.ApplyLicense(new ApplyLicenseRequest("tampered.license.sig"), CancellationToken.None);
        await licenseController.ApplyLicense(new ApplyLicenseRequest(validLicense), CancellationToken.None);

        captured.Should().Contain(m => m.Action == "security.license.applied" && m.Outcome == ClinicAuditOutcomes.Failure && m.Severity == ClinicAuditSeverities.Emergency);
        captured.Should().Contain(m => m.Action == "security.license.applied" && m.Outcome == ClinicAuditOutcomes.Success);
        captured.Where(m => m.Action == "security.license.applied")
            .Select(m => m.MetadataJson)
            .Should().OnlyContain(json => !json.Contains(validLicense) && !json.Contains("tampered.license.sig"));

        // 2) CommsTicketController: IssueTicket (zero ticket leakage)
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var privatePem = ecdsa.ExportECPrivateKeyPem();
        var commsController = new CommsTicketController(
            Options.Create(new InteropOptions { ClientId = "clinic-1", SigningKey = privatePem }),
            clinicCtx,
            new ConfigurationBuilder().Build(),
            queue)
        {
            ControllerContext = new ControllerContext { HttpContext = http }
        };

        var ticketResult = commsController.IssueTicket();
        var ticketOk = ticketResult.Result.Should().BeOfType<OkObjectResult>().Subject;
        var ticketDto = ((ApiResponse<CommsTicketResponseDto>)ticketOk.Value!).Data!;
        captured.Should().Contain(m =>
            m.Action == "security.comms_ticket.issued" &&
            !m.MetadataJson.Contains(ticketDto.Ticket));

        // 3) DocumentsController: DownloadMedicalCertificatePdf
        var patientId = Guid.NewGuid();
        var doctorId = Guid.NewGuid();
        var certId = Guid.NewGuid();
        db.Patients.Add(new Patient
        {
            Id = patientId,
            TenantId = tenantId,
            ClinicId = clinicId,
            PatientCode = "PT-100",
            FirstName = "Juan",
            LastName = "Dela Cruz",
            Sex = BiologicalSex.Male,
            ContactNumber = "09171234567",
            CreatedAt = DateTime.UtcNow,
            CreatedBy = "test"
        });
        db.StaffMembers.Add(new StaffMember
        {
            Id = doctorId,
            TenantId = tenantId,
            ClinicId = clinicId,
            FirstName = "Elena",
            LastName = "Santos",
            Role = StaffRole.Doctor,
            Email = "doc@clinic.test",
            CreatedAt = DateTime.UtcNow,
            CreatedBy = "test"
        });
        db.MedicalCertificates.Add(new MedicalCertificate
        {
            Id = certId,
            TenantId = tenantId,
            ClinicId = clinicId,
            PatientId = patientId,
            PatientName = "Juan Dela Cruz",
            DoctorId = doctorId,
            DoctorName = "Dr. Elena Santos",
            PrcLicenseNumber = "PRC-12345",
            Diagnosis = "Acute URI",
            CertificateNumber = "MC-001",
            IsSigned = true,
            SecurityDigest = "digest-ok",
            PortalAttestedAt = DateTime.UtcNow,
            CreatedAt = DateTime.UtcNow,
            CreatedBy = "test"
        });

        // Seed invoice for BillingController
        var invoiceId = Guid.NewGuid();
        db.Invoices.Add(new Invoice
        {
            Id = invoiceId,
            TenantId = tenantId,
            ClinicId = clinicId,
            InvoiceNumber = "INV-777",
            PatientId = patientId,
            PatientName = "Juan Dela Cruz",
            GrossAmount = 500m,
            NetAmount = 500m,
            BalanceDue = 500m,
            Status = InvoiceStatus.Draft,
            CreatedAt = DateTime.UtcNow,
            CreatedBy = "test"
        });
        await db.SaveChangesAsync();

        var pdfSvc = Substitute.For<IClinicDocumentPdfService>();
        pdfSvc.GenerateMedicalCertificatePdf(Arg.Any<MedicalCertificate>(), Arg.Any<FacilitySettings>(), Arg.Any<Patient?>(), Arg.Any<StaffMember?>(), Arg.Any<SignatureMode?>())
            .Returns("%PDF-1.4"u8.ToArray());
        pdfSvc.GenerateInvoicePdf(Arg.Any<Invoice>(), Arg.Any<FacilitySettings>(), Arg.Any<StaffMember?>(), Arg.Any<Patient?>(), Arg.Any<string?>())
            .Returns("%PDF-1.4"u8.ToArray());

        var docsController = new DocumentsController(
            Substitute.For<ISender>(),
            pdfSvc,
            TestDbHelper.CreateRepository<MedicalCertificate>(db, sieve),
            TestDbHelper.CreateRepository<ReferralLetter>(db, sieve),
            TestDbHelper.CreateRepository<StaffMember>(db, sieve),
            TestDbHelper.CreateRepository<FacilitySettings>(db, sieve),
            TestDbHelper.CreateRepository<Patient>(db, sieve),
            uow,
            clinicCtx,
            queue)
        {
            ControllerContext = new ControllerContext { HttpContext = http }
        };

        await docsController.DownloadMedicalCertificatePdf(certId, null, CancellationToken.None);
        captured.Should().Contain(m =>
            m.Action == "clinical.medical_certificate.downloaded" &&
            m.PatientId == patientId &&
            m.PatientNameMasked == AuditRedactionEngine.MaskPatientName("Juan Dela Cruz"));

        // 4) BillingController: DownloadInvoicePdf
        var billingController = new BillingController(
            Substitute.For<ISender>(),
            pdfSvc,
            TestDbHelper.CreateRepository<Invoice>(db, sieve),
            TestDbHelper.CreateRepository<FacilitySettings>(db, sieve),
            TestDbHelper.CreateRepository<Patient>(db, sieve),
            TestDbHelper.CreateRepository<StaffMember>(db, sieve),
            TestDbHelper.CreateRepository<QueueItem>(db, sieve),
            clinicCtx,
            queue)
        {
            ControllerContext = new ControllerContext { HttpContext = http }
        };

        await billingController.DownloadInvoicePdf(invoiceId, null, CancellationToken.None);
        captured.Should().Contain(m => m.Action == "billing.invoice.pdf_downloaded" && m.TargetEntityId == invoiceId.ToString("D"));

        // 5) YakapPatientProfileController: UpdateProfile
        var yakapController = new YakapPatientProfileController(
            TestDbHelper.CreateRepository<Patient>(db, sieve),
            TestDbHelper.CreateRepository<PatientVitals>(db, sieve),
            TestDbHelper.CreateRepository<PatientMedicalHistory>(db, sieve),
            TestDbHelper.CreateRepository<PatientFamilyHistory>(db, sieve),
            TestDbHelper.CreateRepository<PatientImmunization>(db, sieve),
            TestDbHelper.CreateRepository<PatientSocialHistory>(db, sieve),
            TestDbHelper.CreateRepository<PatientReproductiveHistory>(db, sieve),
            TestDbHelper.CreateRepository<NcdRiskAssessment>(db, sieve),
            uow,
            clinicCtx,
            Substitute.For<IPhilHealthCatalogLookup>(),
            auditQueue: queue)
        {
            ControllerContext = new ControllerContext { HttpContext = http }
        };

        await yakapController.UpdateProfile(patientId, new PhilHealthPatientProfileDto { Pin = "123456789012" }, CancellationToken.None);
        captured.Should().Contain(m => m.Action == "philhealth.patient_profile.updated" && m.PatientId == patientId && !m.Description.Contains("Dela Cruz"));

        // 6) AuditablePharmacyGamotGateway: upsc/validate & upsc/generate
        var innerGamot = Substitute.For<IPharmacyGamotGateway>();
        innerGamot.SendAsync(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<string>(), Arg.Any<string?>(), Arg.Any<CancellationToken>())
            .Returns(new GamotGatewayResult(200, "application/json", """{"upsc":"UPSC-2026-001","valid":true}"""));

        var gamotGateway = new AuditablePharmacyGamotGateway(
            innerGamot,
            queue,
            clinicCtx,
            new PhiRedactionService(),
            new HttpContextAccessor { HttpContext = http },
            NullLogger<AuditablePharmacyGamotGateway>.Instance);

        await gamotGateway.SendAsync("POST", "upsc/validate", "", """{"pin":"123456789012","upsc":"UPSC-2026-001"}""", CancellationToken.None);
        await gamotGateway.SendAsync("POST", "upsc/generate", "", """{"pin":"123456789012"}""", CancellationToken.None);

        captured.Should().Contain(m => m.Action == PhilHealthAuditEvents.GamotUpscValidated && m.TargetEntityId == "UPSC-2026-001");
        captured.Should().Contain(m => m.Action == PhilHealthAuditEvents.GamotUpscGenerated && m.Outcome == ClinicAuditOutcomes.Success);
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 8. Transactional Interop Handlers Emit Hash-Chained WORM AuditEntries
    // ──────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task InteropHandlers_PersistTransactionalHashChainedAuditEntries_WithoutPlaintextPhi()
    {
        var clinicId = Guid.NewGuid();
        const string tenant = "tenant_interop_audit";
        using var db = MessagingTestKit.CreateDbContext();
        MessagingTestKit.SeedClinic(db, clinicId, tenant, "Interop Forensic Clinic");

        var patientId = Guid.NewGuid();
        var patient = new Patient
        {
            Id = patientId,
            TenantId = tenant,
            ClinicId = clinicId,
            PatientCode = "PT-INTEROP-1",
            FirstName = "Maria",
            LastName = "Clara",
            Sex = BiologicalSex.Female,
            ContactNumber = "09171234568",
            CreatedAt = DateTime.UtcNow,
            CreatedBy = "test"
        };
        db.Patients.Add(patient);

        var invoice = new Invoice
        {
            Id = Guid.NewGuid(),
            TenantId = tenant,
            ClinicId = clinicId,
            InvoiceNumber = "INV-INTEROP-1",
            PatientId = patientId,
            PatientName = "Maria Clara",
            GrossAmount = 1200m,
            NetAmount = 1200m,
            BalanceDue = 1200m,
            Status = InvoiceStatus.Draft
        };
        var voidInvoice = new Invoice
        {
            Id = Guid.NewGuid(),
            TenantId = tenant,
            ClinicId = clinicId,
            InvoiceNumber = "INV-INTEROP-VOID",
            PatientId = patientId,
            PatientName = "Maria Clara",
            GrossAmount = 800m,
            NetAmount = 800m,
            BalanceDue = 800m,
            Status = InvoiceStatus.Draft
        };
        var labOrder = new LabOrder
        {
            Id = Guid.NewGuid(),
            TenantId = tenant,
            ClinicId = clinicId,
            PatientId = patientId,
            PatientName = "Maria Clara",
            OrderNumber = "LAB-1",
            OrderedByDoctorName = "Dr. Santos",
            Status = LabOrderStatus.Ordered,
            CreatedAt = DateTime.UtcNow,
            CreatedBy = "test"
        };
        var consultation = new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = tenant,
            ClinicId = clinicId,
            PatientId = patientId,
            PatientName = "Maria Clara",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Santos",
            RxStage = RxStage.Issued,
            CreatedAt = DateTime.UtcNow,
            CreatedBy = "test"
        };
        var appointment = new Appointment
        {
            Id = Guid.NewGuid(),
            TenantId = tenant,
            ClinicId = clinicId,
            PatientId = patientId,
            PatientName = "Maria Clara",
            ScheduledAt = DateTime.UtcNow.AddDays(1),
            DurationMinutes = 30,
            Status = AppointmentStatus.Confirmed,
            CreatedAt = DateTime.UtcNow,
            CreatedBy = "test"
        };
        db.Invoices.AddRange(invoice, voidInvoice);
        db.LabOrders.Add(labOrder);
        db.Consultations.Add(consultation);
        db.Appointments.Add(appointment);
        await db.SaveChangesAsync();

        var recipient = MessagingTestKit.Recipient(db);
        var clinicParty = MessagingTestKit.ClinicParty(tenant, clinicId);
        var billingParty = Party.ForFacility(tenant, clinicId.ToString(), FacilityType.Clinic, InteropServices.Billing);
        var publisher = Substitute.For<IInteropPublisher>();

        // 1) BillingPaymentConfirmedHandler
        var payPayload = new BillingPaymentConfirmedPayload
        {
            InvoiceRequestId = invoice.Id,
            InvoiceId = Guid.NewGuid(),
            AmountDue = 1200m,
            AmountPaid = 1200m,
            FullyPaid = true,
            PaymentMethod = "Cash",
            ReceiptNumber = "OR-INTEROP-1"
        };
        await new BillingPaymentConfirmedHandler(db, recipient, NullLogger<BillingPaymentConfirmedHandler>.Instance)
            .HandleAsync(payPayload, MessagingTestKit.Delivered(InteropTypes.BillingPaymentConfirmed, billingParty, clinicParty, invoice.Id, payPayload), CancellationToken.None);

        // 2) BillingInvoiceVoidedHandler
        var voidPayload = new BillingInvoiceVoidedPayload
        {
            TenantId = tenant,
            FacilityId = clinicId.ToString(),
            FacilityType = FacilityType.Clinic,
            InvoiceRequestId = voidInvoice.Id,
            InvoiceId = Guid.NewGuid(),
            Kind = BillingCorrectionKind.Void,
            Total = 800m,
            AmountReversed = 0m
        };
        await new BillingInvoiceVoidedHandler(db, recipient, NullLogger<BillingInvoiceVoidedHandler>.Instance)
            .HandleAsync(voidPayload, MessagingTestKit.Delivered(InteropTypes.BillingInvoiceVoided, billingParty, clinicParty, voidInvoice.Id, voidPayload), CancellationToken.None);

        // 3) LabPanicResultAlertHandler
        var panicPayload = new LabPanicResultAlertEvent
        {
            RequisitionId = labOrder.Id,
            AccessionNumber = "ACC-99",
            PatientId = patientId,
            PatientName = "Maria Clara",
            OrderingFacilityId = clinicId.ToString(),
            OrderingTenantId = tenant,
            OrderingFacilityName = "Interop Forensic Clinic",
            OrderingDoctorName = "Dr. Santos",
            CriticalFindings = new List<CriticalFindingDto>
            {
                new() { AnalyteCode = "K", AnalyteName = "Potassium", ObservedValue = "6.8", Unit = "mmol/L", AlertDescription = "Hyperkalemia" }
            }
        };
        await new LabPanicResultAlertHandler(db, recipient, NullLogger<LabPanicResultAlertHandler>.Instance)
            .HandleAsync(panicPayload, MessagingTestKit.Delivered(InteropTypes.LabResultPanic, MessagingTestKit.LabParty(), clinicParty, labOrder.Id, panicPayload), CancellationToken.None);

        // 4) PrescriptionDispensedHandler
        var rxPayload = new PrescriptionDispensedEvent
        {
            PrescriptionId = consultation.Id,
            PrescriptionNumber = "RX-100",
            PharmacyFacilityId = Guid.NewGuid().ToString(),
            PharmacyFacilityName = "Partner Pharmacy",
            PharmacyTenantId = "ph-tenant",
            DispensingPharmacistName = "RPh Reyes",
            DispensingPharmacistPrcLicense = "PRC-9988"
        };
        await new PrescriptionDispensedHandler(db, recipient, NullLogger<PrescriptionDispensedHandler>.Instance)
            .HandleAsync(rxPayload, MessagingTestKit.Delivered(InteropTypes.RxDispensed, MessagingTestKit.PharmacyParty(), clinicParty, consultation.Id, rxPayload), CancellationToken.None);

        // 5) AppointmentBookedHandler + AppointmentCancelledHandler
        var draftId = Guid.NewGuid();
        var bookedPayload = new AppointmentBookedEvent
        {
            DraftId = draftId,
            PatientId = patientId,
            ClinicId = clinicId,
            TenantId = tenant,
            PreferredDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(3)),
            PreferredTime = "10:00",
            PatientFirstName = "Maria",
            PatientLastName = "Clara",
            ChiefComplaint = "Follow-up",
            ShareFieldsJson = "[]"
        };
        await new AppointmentBookedHandler(db, recipient, publisher, NullLogger<AppointmentBookedHandler>.Instance)
            .HandleAsync(bookedPayload, MessagingTestKit.Delivered(InteropTypes.PatientAppointmentBooked, Party.ForPatient(patientId.ToString()), clinicParty, draftId, bookedPayload), CancellationToken.None);

        var cancelPayload = new AppointmentCancelledEvent
        {
            AppointmentId = appointment.Id,
            PatientId = patientId,
            ClinicId = clinicId,
            TenantId = tenant,
            Reason = "Schedule conflict"
        };
        await new AppointmentCancelledHandler(db, recipient, publisher, NullLogger<AppointmentCancelledHandler>.Instance)
            .HandleAsync(cancelPayload, MessagingTestKit.Delivered(InteropTypes.PatientAppointmentCancelled, Party.ForPatient(patientId.ToString()), clinicParty, appointment.Id, cancelPayload), CancellationToken.None);

        // 6) FacilityCreatedHandler
        var signer = new FacilityLicenseSigner();
        var facLicense = signer.SignLicense(new FacilityLicensePayload
        {
            FacilityId = clinicId,
            TenantId = tenant,
            TenantSlug = "interop-forensic",
            FacilityName = "Interop Forensic Clinic",
            FacilityType = "Clinic",
            PlanTier = "Growth",
            Limits = PlanTierDefaults.GetLimitsForTier("Growth"),
            EnabledFeatures = PlanTierDefaults.GetFeaturesForTier("Growth"),
            IssuedAtUtc = DateTime.UtcNow,
            ExpiresAtUtc = DateTime.UtcNow.AddYears(1)
        });
        var facPayload = new FacilityCreatedEvent
        {
            TenantId = tenant,
            FacilityType = FacilityType.Clinic,
            ResourceId = clinicId,
            Name = "Interop Forensic Clinic",
            LicenseToken = facLicense,
            PlanTier = "Growth"
        };
        await new FacilityCreatedHandler(db, publisher, new FacilityLicenseValidator(), NullLogger<FacilityCreatedHandler>.Instance)
            .HandleAsync(facPayload, MessagingTestKit.Delivered(InteropTypes.FacilityLicenseIssued, Party.Portal, clinicParty, facPayload.Id, facPayload), CancellationToken.None);

        var auditEntries = await db.AuditEntries.IgnoreQueryFilters()
            .Where(e => e.ClinicId == clinicId)
            .OrderBy(e => e.SequenceNumber)
            .ToListAsync();

        auditEntries.Should().HaveCountGreaterThanOrEqualTo(6);
        auditEntries.Select(e => e.Action).Should().Contain(new[]
        {
            "billing.payment.confirmed",
            "billing.invoice.voided",
            "clinical.panic_alert.received",
            "clinical.prescription.dispensed",
            "appointments.interop.booked",
            "appointments.interop.cancelled",
            "operations.facility.provisioned"
        });

        // Verify hash-chain integrity across all persisted interop audit entries
        var verification = AuditHashChain.VerifyChain(auditEntries);
        verification.IsValid.Should().BeTrue();
        verification.Violations.Should().BeEmpty();

        // Ensure plaintext patient name & license token do not leak into persisted audit descriptions
        foreach (var entry in auditEntries)
        {
            entry.Description.Should().NotContain("Maria Clara");
            entry.MetadataJson.Should().NotContain(facLicense);
        }
    }
}
