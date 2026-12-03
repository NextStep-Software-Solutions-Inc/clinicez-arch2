using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Authorization;
using ClinicEz.Clinic.Api.Controllers;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.LabOrders.Commands;
using ClinicEz.Clinic.Application.Features.LabOrders.Queries;
using ClinicEz.Clinic.Application.Features.LabResults.Commands;
using ClinicEz.Clinic.Application.Features.LabResults.Queries;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests;

public class ResultReviewHardeningTests
{
    private const string Tenant = "tenant-hardening";
    private readonly Guid _clinicId = Guid.NewGuid();
    private readonly IClinicContext _clinicContext = Substitute.For<IClinicContext>();

    public ResultReviewHardeningTests()
    {
        _clinicContext.ClinicId.Returns(_clinicId);
        _clinicContext.TenantId.Returns(Tenant);
    }

    private static DiagnosticReportFinalizedHandler NewFinalizedHandler(ApplicationDbContext db) =>
        new(db, MessagingTestKit.Recipient(db), new Phase3TestKit.InMemoryFileStore(), Phase3TestKit.Documents(db),
            NullLogger<DiagnosticReportFinalizedHandler>.Instance);

    private static LabPanicResultAlertHandler NewPanicHandler(ApplicationDbContext db) =>
        new(db, MessagingTestKit.Recipient(db), NullLogger<LabPanicResultAlertHandler>.Instance);

    private static InteropMessageContext FromLab<T>(string type, Guid correlationId, T payload, Guid clinicId) =>
        MessagingTestKit.Delivered(type, MessagingTestKit.LabParty(), MessagingTestKit.ClinicParty(Tenant, clinicId), correlationId, payload);

    // ----- 1. DiagnosticReportFinalizedHandler clinical accuracy & deduplication -----

    [Fact]
    public async Task FinalizedHandler_WhenReportIsCritical_OnlyFlagsCriticalAnalytesAndSetsOrderPanicAlert()
    {
        using var db = MessagingTestKit.CreateDbContext();
        MessagingTestKit.SeedClinic(db, _clinicId, Tenant);
        var order = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-CRIT-01");
        db.LabOrders.Add(order);
        await db.SaveChangesAsync();

        var report = new DiagnosticReportFinalizedEvent
        {
            RequisitionId = order.Id,
            LaboratoryName = "Central Lab",
            PathologistName = "Dr. Santos",
            PathologistPrcLicense = "0088123",
            IsCriticalResult = true,
            Observations = new List<AnalyteObservationDto>
            {
                new() { AnalyteCode = "K", AnalyteName = "Potassium", Value = "6.9", Unit = "mmol/L", ReferenceInterval = "3.5-5.1", Flag = "Critical", Interpretation = "Severe hyperkalemia" },
                new() { AnalyteCode = "GLU", AnalyteName = "Glucose", Value = "520", Unit = "mg/dL", Flag = "HH" },
                new() { AnalyteCode = "CA", AnalyteName = "Calcium", Value = "5.8", Unit = "mg/dL", Flag = "ll" },
                new() { AnalyteCode = "PLT", AnalyteName = "Platelets", Value = "18", Unit = "x10^9/L", Flag = "Panic" },
                new() { AnalyteCode = "HGB", AnalyteName = "Hemoglobin", Value = "13.8", Unit = "g/dL", ReferenceInterval = "12.0-16.0", Flag = "Normal" },
                new() { AnalyteCode = "WBC", AnalyteName = "WBC", Value = "12.2", Unit = "x10^9/L", Flag = "High" }
            }
        };

        await NewFinalizedHandler(db).HandleAsync(
            report, FromLab(InteropTypes.LabResultFinalized, order.Id, report, _clinicId), CancellationToken.None);

        var saved = await db.LabOrders.IgnoreQueryFilters().Include(o => o.Observations).SingleAsync(o => o.Id == order.Id);
        saved.HasCriticalPanicAlert.Should().BeTrue();
        saved.PanicAlertTriggeredAt.Should().NotBeNull();

        saved.Observations.Should().HaveCount(6);
        saved.Observations.Single(o => o.AnalyteCode == "K").IsCriticalPanic.Should().BeTrue();
        saved.Observations.Single(o => o.AnalyteCode == "K").Remarks.Should().Be("Severe hyperkalemia");
        saved.Observations.Single(o => o.AnalyteCode == "GLU").IsCriticalPanic.Should().BeTrue();
        saved.Observations.Single(o => o.AnalyteCode == "CA").IsCriticalPanic.Should().BeTrue();
        saved.Observations.Single(o => o.AnalyteCode == "PLT").IsCriticalPanic.Should().BeTrue();
        saved.Observations.Single(o => o.AnalyteCode == "HGB").IsCriticalPanic.Should().BeFalse("normal analytes must never inherit report-level IsCriticalResult");
        saved.Observations.Single(o => o.AnalyteCode == "WBC").IsCriticalPanic.Should().BeFalse("non-critical high flags must not be stamped as panic");
    }

    [Fact]
    public async Task FinalizedHandler_WhenPanicAlertArrivedFirst_DeduplicatesObservationAndPreservesOriginalTriggerTimestamp()
    {
        using var db = MessagingTestKit.CreateDbContext();
        MessagingTestKit.SeedClinic(db, _clinicId, Tenant);
        var order = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-DEDUP-01");
        db.LabOrders.Add(order);
        await db.SaveChangesAsync();

        var originalTriggerTime = new DateTime(2026, 12, 1, 8, 30, 0, DateTimeKind.Utc);
        var panic = new LabPanicResultAlertEvent
        {
            RequisitionId = order.Id,
            TriggeredAt = originalTriggerTime,
            CriticalFindings = new List<CriticalFindingDto>
            {
                new() { AnalyteCode = "K", AnalyteName = "Potassium", ObservedValue = "6.9", Unit = "mmol/L", ReferenceInterval = "3.5-5.1" }
            }
        };
        await NewPanicHandler(db).HandleAsync(
            panic, FromLab(InteropTypes.LabResultPanic, order.Id, panic, _clinicId), CancellationToken.None);

        var report = new DiagnosticReportFinalizedEvent
        {
            RequisitionId = order.Id,
            LaboratoryName = "Central Lab",
            PathologistName = "Dr. Santos",
            IsCriticalResult = true,
            Observations = new List<AnalyteObservationDto>
            {
                new() { AnalyteCode = "k", AnalyteName = "Serum Potassium", Value = "6.9", Unit = "mmol/L", ReferenceInterval = "3.5-5.1", Flag = "Critical", Interpretation = "Confirmed on repeat run" },
                new() { AnalyteCode = "NA", AnalyteName = "Sodium", Value = "140", Unit = "mmol/L", ReferenceInterval = "136-145", Flag = "Normal" }
            }
        };
        await NewFinalizedHandler(db).HandleAsync(
            report, FromLab(InteropTypes.LabResultFinalized, order.Id, report, _clinicId), CancellationToken.None);

        var saved = await db.LabOrders.IgnoreQueryFilters().Include(o => o.Observations).SingleAsync(o => o.Id == order.Id);
        saved.HasCriticalPanicAlert.Should().BeTrue();
        saved.PanicAlertTriggeredAt.Should().Be(originalTriggerTime);
        saved.Observations.Should().HaveCount(2, "existing panic-alert observation for K should be updated in place rather than duplicated");

        var potassium = saved.Observations.Single(o => string.Equals(o.AnalyteCode, "K", StringComparison.OrdinalIgnoreCase));
        potassium.AnalyteName.Should().Be("Serum Potassium");
        potassium.IsCriticalPanic.Should().BeTrue();
        potassium.Remarks.Should().Be("Confirmed on repeat run");

        var sodium = saved.Observations.Single(o => o.AnalyteCode == "NA");
        sodium.IsCriticalPanic.Should().BeFalse();
    }

    // ----- 2. LabOrder queries include Observations with full metadata -----

    [Fact]
    public async Task ActivePanicAlertsAndLabOrdersQueries_IncludeFullOrderedObservations()
    {
        var (db, _, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var order = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-OBS-01");
        order.HasCriticalPanicAlert = true;
        order.PanicAlertTriggeredAt = DateTime.UtcNow;
        order.Observations.Add(new LabObservation
        {
            TenantId = Tenant, ClinicId = _clinicId, LabOrderId = order.Id,
            AnalyteCode = "HGB", AnalyteName = "Hemoglobin", ValueText = "13.5", Unit = "g/dL",
            ReferenceRangeText = "12.0-16.0", AbnormalFlag = "Normal", IsCriticalPanic = false,
            Method = "Cyanmethemoglobin", Remarks = "Within reference limits"
        });
        order.Observations.Add(new LabObservation
        {
            TenantId = Tenant, ClinicId = _clinicId, LabOrderId = order.Id,
            AnalyteCode = "K", AnalyteName = "Potassium", ValueText = "6.8", Unit = "mmol/L",
            ReferenceRangeText = "3.5-5.1", AbnormalFlag = "Critical", IsCriticalPanic = true,
            Method = "ISE", Remarks = "STAT callback completed"
        });
        db.LabOrders.Add(order);
        await db.SaveChangesAsync();

        var orderRepo = TestDbHelper.CreateRepository<LabOrder>(db, sieve);
        var resultRepo = TestDbHelper.CreateRepository<LabResult>(db, sieve);

        var activePanics = await new GetActivePanicAlertsQueryHandler(orderRepo).Handle(new GetActivePanicAlertsQuery(), CancellationToken.None);
        activePanics.Should().ContainSingle();
        activePanics[0].Observations.Should().HaveCount(2);
        activePanics[0].Observations![0].AnalyteCode.Should().Be("K");
        activePanics[0].Observations![0].ReferenceRangeText.Should().Be("3.5-5.1");
        activePanics[0].Observations![0].Method.Should().Be("ISE");
        activePanics[0].Observations![0].Remarks.Should().Be("STAT callback completed");

        var clinicOrders = await new GetClinicLabOrdersQueryHandler(orderRepo, resultRepo, _clinicContext)
            .Handle(new GetClinicLabOrdersQuery(), CancellationToken.None);
        clinicOrders.Should().ContainSingle();
        clinicOrders[0].Observations.Should().HaveCount(2);
        clinicOrders[0].Observations![0].IsCriticalPanic.Should().BeTrue();
        clinicOrders[0].Observations![1].Method.Should().Be("Cyanmethemoglobin");
    }

    // ----- 3. Enriched DTO, SQL filtering/pagination, OrderId lookup & Summary -----

    [Fact]
    public async Task ReviewQueue_EnrichesClinicalContext_FiltersInSql_Paginates_AndSupportsDeepLinkByOrderId()
    {
        var (db, _, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var doctorA = Phase3TestKit.NewDoctor(_clinicId, Tenant);
        var doctorBId = Guid.NewGuid();
        _clinicContext.StaffId.Returns(doctorA.Id);
        db.StaffMembers.Add(doctorA);

        var now = DateTime.UtcNow;
        var consultationId = Guid.NewGuid();

        var order1 = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-2026-001");
        order1.PatientName = "Elena Ramos";
        order1.OrderedByDoctorId = doctorA.Id;
        order1.OrderedByDoctorName = "Dr. Ana Cruz";
        order1.ConsultationId = consultationId;
        order1.ClinicalDiagnosis = "Type 2 Diabetes Mellitus";
        order1.PathologistImpression = "Elevated HbA1c";
        order1.VerifiedByPathologist = "Dr. Patho";
        order1.PathologistPrcLicense = "PRC-777";
        order1.Items.Add(new LabOrderItem { TestName = "HbA1c", Category = "Chemistry" });
        order1.Observations.Add(new LabObservation
        {
            TenantId = Tenant, ClinicId = _clinicId, LabOrderId = order1.Id,
            AnalyteCode = "HBA1C", AnalyteName = "HbA1c", ValueText = "8.4", Unit = "%",
            ReferenceRangeText = "4.0-5.6", AbnormalFlag = "High", IsCriticalPanic = false
        });
        order1.Observations.Add(new LabObservation
        {
            TenantId = Tenant, ClinicId = _clinicId, LabOrderId = order1.Id,
            AnalyteCode = "GLU", AnalyteName = "Fasting Glucose", ValueText = "480", Unit = "mg/dL",
            ReferenceRangeText = "70-99", AbnormalFlag = "Critical", IsCriticalPanic = true
        });
        order1.HasCriticalPanicAlert = true;
        order1.PanicAlertTriggeredAt = now.AddMinutes(-15);

        var result1 = new LabResult
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = order1.Id,
            Source = ResultSource.ExternalLab, Verification = VerificationState.Unverified,
            ExternalLabName = "Hi-Precision Makati", Notes = "Fasting sample confirmed",
            StorageKey = "tenants/t/clinics/c/lab-results/1.cez", FileSizeBytes = 2048,
            FileName = "hba1c.pdf", ContentType = "application/pdf",
            SubmittedAt = now.AddMinutes(-30)
        };

        var order2 = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-2026-002");
        order2.PatientName = "Carlos Mendoza";
        order2.OrderedByDoctorId = doctorA.Id;
        order2.Items.Add(new LabOrderItem { TestName = "Lipid Profile", Category = "Chemistry" });
        var result2 = new LabResult
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = order2.Id,
            Source = ResultSource.PatientUploaded, Verification = VerificationState.Unverified,
            ExternalLabName = "Patient Portal Upload",
            SubmittedAt = now.AddMinutes(-5)
        };

        var order3 = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-2026-003");
        order3.PatientName = "Liza Bautista";
        order3.OrderedByDoctorId = doctorBId;
        order3.HasCriticalPanicAlert = true;
        order3.PanicAlertTriggeredAt = now.AddHours(-1);
        order3.PanicAcknowledgedAt = now.AddMinutes(-20);
        order3.PanicAcknowledgedBy = "Dr. B";
        var result3 = new LabResult
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = order3.Id,
            Source = ResultSource.ClinicEzLab, Verification = VerificationState.Verified,
            VerifiedByName = "Dr. Patho", VerifiedByPrc = "PRC-777",
            SubmittedAt = now.AddMinutes(-10)
        };

        var foreignOrder = Phase3TestKit.NewLabOrder(Guid.NewGuid(), Tenant, Guid.NewGuid(), "LAB-FOREIGN");
        var foreignResult = new LabResult
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = foreignOrder.ClinicId, LabOrderId = foreignOrder.Id,
            Source = ResultSource.ExternalLab, Verification = VerificationState.Unverified, SubmittedAt = now
        };

        db.LabOrders.AddRange(order1, order2, order3, foreignOrder);
        db.LabResults.AddRange(result1, result2, result3, foreignResult);
        await db.SaveChangesAsync();

        var handler = new GetLabResultReviewQueueQueryHandler(
            TestDbHelper.CreateRepository<LabResult>(db, sieve),
            TestDbHelper.CreateRepository<LabOrder>(db, sieve),
            _clinicContext);

        // Unacknowledged panic floats to top even though result2 is newer, and clinical fields are enriched
        var page1 = await handler.Handle(new GetLabResultReviewQueueQuery(Page: 1, PageSize: 1), CancellationToken.None);
        page1.Should().ContainSingle();
        var top = page1[0];
        top.Id.Should().Be(result1.Id);
        top.HasFile.Should().BeTrue();
        top.Notes.Should().Be("Fasting sample confirmed");
        top.ClinicalDiagnosis.Should().Be("Type 2 Diabetes Mellitus");
        top.PathologistImpression.Should().Be("Elevated HbA1c");
        top.VerifiedByPathologist.Should().Be("Dr. Patho");
        top.PathologistPrcLicense.Should().Be("PRC-777");
        top.ConsultationId.Should().Be(consultationId);
        top.PanicAlertTriggeredAtUtc.Should().Be(order1.PanicAlertTriggeredAt);
        top.Observations.Should().HaveCount(2);
        top.Observations![0].AnalyteCode.Should().Be("GLU", "critical observations must sort first");

        var page2 = await handler.Handle(new GetLabResultReviewQueueQuery(Page: 2, PageSize: 1), CancellationToken.None);
        page2.Should().ContainSingle().Which.Id.Should().Be(result2.Id);
        page2[0].HasFile.Should().BeFalse();

        // Search by patient, order number, external lab, and test name
        (await handler.Handle(new GetLabResultReviewQueueQuery(Search: "lipid"), CancellationToken.None))
            .Select(x => x.Id).Should().Equal(result2.Id);
        (await handler.Handle(new GetLabResultReviewQueueQuery(Search: "hi-precision"), CancellationToken.None))
            .Select(x => x.Id).Should().Equal(result1.Id);
        (await handler.Handle(new GetLabResultReviewQueueQuery(Search: "LAB-2026-002"), CancellationToken.None))
            .Select(x => x.Id).Should().Equal(result2.Id);

        // Source & PanicOnly filters
        (await handler.Handle(new GetLabResultReviewQueueQuery(Source: ResultSource.PatientUploaded), CancellationToken.None))
            .Select(x => x.Id).Should().Equal(result2.Id);
        (await handler.Handle(new GetLabResultReviewQueueQuery(MineOnly: false, PanicOnly: true), CancellationToken.None))
            .Select(x => x.Id).Should().Equal(result1.Id);

        // OrderId deep-link finds a Verified result belonging to another doctor in same clinic cleanly, but never foreign clinic
        var deepLink = await handler.Handle(new GetLabResultReviewQueueQuery(OrderId: order3.Id), CancellationToken.None);
        deepLink.Should().ContainSingle().Which.Id.Should().Be(result3.Id);
        deepLink[0].VerifiedByPrc.Should().Be("PRC-777");
        deepLink[0].PanicAcknowledgedBy.Should().Be("Dr. B");

        var foreignDeepLink = await handler.Handle(new GetLabResultReviewQueueQuery(OrderId: foreignOrder.Id), CancellationToken.None);
        foreignDeepLink.Should().BeEmpty();
    }

    [Fact]
    public async Task ReviewSummary_AggregatesScopedStateCountsAndUnacknowledgedPanics()
    {
        var (db, _, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var doctorAId = Guid.NewGuid();
        var doctorBId = Guid.NewGuid();
        _clinicContext.StaffId.Returns(doctorAId);

        var myPanicOrder = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-S1");
        myPanicOrder.OrderedByDoctorId = doctorAId;
        myPanicOrder.HasCriticalPanicAlert = true;

        var myAckOrder = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-S2");
        myAckOrder.OrderedByDoctorId = doctorAId;
        myAckOrder.HasCriticalPanicAlert = true;
        myAckOrder.PanicAcknowledgedAt = DateTime.UtcNow;

        var otherPanicOrder = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-S3");
        otherPanicOrder.OrderedByDoctorId = doctorBId;
        otherPanicOrder.HasCriticalPanicAlert = true;

        var foreignOrder = Phase3TestKit.NewLabOrder(Guid.NewGuid(), Tenant, Guid.NewGuid(), "LAB-SF");
        foreignOrder.HasCriticalPanicAlert = true;

        db.LabOrders.AddRange(myPanicOrder, myAckOrder, otherPanicOrder, foreignOrder);
        db.LabResults.AddRange(
            new LabResult { Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = myPanicOrder.Id, Source = ResultSource.ExternalLab, Verification = VerificationState.Unverified },
            new LabResult { Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = myAckOrder.Id, Source = ResultSource.ExternalLab, Verification = VerificationState.Verified },
            new LabResult { Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = myAckOrder.Id, Source = ResultSource.PatientUploaded, Verification = VerificationState.Rejected },
            new LabResult { Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = otherPanicOrder.Id, Source = ResultSource.ExternalLab, Verification = VerificationState.Unverified },
            new LabResult { Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = foreignOrder.ClinicId, LabOrderId = foreignOrder.Id, Source = ResultSource.ExternalLab, Verification = VerificationState.Unverified }
        );
        await db.SaveChangesAsync();

        var handler = new GetLabResultReviewSummaryQueryHandler(
            TestDbHelper.CreateRepository<LabResult>(db, sieve),
            TestDbHelper.CreateRepository<LabOrder>(db, sieve),
            _clinicContext);

        var mine = await handler.Handle(new GetLabResultReviewSummaryQuery(MineOnly: true), CancellationToken.None);
        mine.UnverifiedCount.Should().Be(1);
        mine.VerifiedCount.Should().Be(1);
        mine.RejectedCount.Should().Be(1);
        mine.UnacknowledgedPanicCount.Should().Be(1);

        var all = await handler.Handle(new GetLabResultReviewSummaryQuery(MineOnly: false), CancellationToken.None);
        all.UnverifiedCount.Should().Be(2);
        all.VerifiedCount.Should().Be(1);
        all.RejectedCount.Should().Be(1);
        all.UnacknowledgedPanicCount.Should().Be(2);
    }

    [Fact]
    public void LabResultsController_GetReviewSummary_RequiresLabOrdersReadPermission()
    {
        var action = typeof(LabResultsController).GetMethod(nameof(LabResultsController.GetReviewSummary));
        action.Should().NotBeNull();
        action!.GetCustomAttributes<HasPermissionAttribute>(true).Select(a => a.Permission)
            .Should().Equal(ClinicPermissions.LabOrdersRead);
        action.GetCustomAttribute<HttpGetAttribute>()?.Template.Should().Be("review/summary");
    }

    // ----- 4. Missing file 404 & PHI download auditing -----

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task MissingEncryptedFileInStorage_ReturnsNullFromStore_AndThrowsNotFoundException(bool directoryMissing)
    {
        var (db, _, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var order = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-404");
        var result = new LabResult
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = order.Id,
            Source = ResultSource.ExternalLab, Verification = VerificationState.Unverified,
            StorageKey = "tenants/t/clinics/c/lab-results/missing.cez",
            EncryptionIvBase64 = "aXY=", EncryptionTagBase64 = "dGFn", WrappedKeyJson = "{}"
        };
        db.LabOrders.Add(order);
        db.LabResults.Add(result);
        await db.SaveChangesAsync();

        var encryption = Substitute.For<IClinicEncryptionService>();
        var storage = Substitute.For<IClinicStorageService>();
        Exception missingException = directoryMissing
            ? new DirectoryNotFoundException("Missing directory")
            : new FileNotFoundException("Missing blob");
        storage.ReadEncryptedFileAsync(result.StorageKey, Arg.Any<CancellationToken>())
            .Returns<Task<byte[]>>(_ => Task.FromException<byte[]>(missingException));

        var fileStore = new LabResultFileStore(encryption, storage);
        (await fileStore.ReadAsync(result, CancellationToken.None)).Should().BeNull();

        var queryHandler = new GetLabResultFileQueryHandler(
            TestDbHelper.CreateRepository<LabResult>(db, sieve),
            TestDbHelper.CreateRepository<LabOrder>(db, sieve),
            fileStore);

        var act = () => queryHandler.Handle(new GetLabResultFileQuery(result.Id), CancellationToken.None);
        await act.Should().ThrowAsync<NotFoundException>();
    }

    [Fact]
    public void AuditRequestMetadataRegistry_MarksLabFileDownloadQueriesAsAuditableWithTargetIds()
    {
        var resultId = Guid.NewGuid();
        var orderId = Guid.NewGuid();

        var resultFileDesc = AuditRequestMetadataRegistry.GetDescriptor<GetLabResultFileQuery>();
        resultFileDesc.IsAuditable.Should().BeTrue();
        resultFileDesc.Category.Should().Be(ClinicAuditCategories.Clinical);
        resultFileDesc.TargetEntityType.Should().Be("LabResult");
        resultFileDesc.TargetEntityIdGetter(new GetLabResultFileQuery(resultId)).Should().Be(resultId.ToString());

        var reportFileDesc = AuditRequestMetadataRegistry.GetDescriptor<GetLabOrderReportFileQuery>();
        reportFileDesc.IsAuditable.Should().BeTrue();
        reportFileDesc.Category.Should().Be(ClinicAuditCategories.Clinical);
        reportFileDesc.TargetEntityType.Should().Be("LabOrder");
        reportFileDesc.TargetEntityIdGetter(new GetLabOrderReportFileQuery(orderId)).Should().Be(orderId.ToString());
    }

    // ----- 5. ReviewLabResultCommand remarks, multi-result stage safety & concurrency -----

    [Fact]
    public async Task ReviewLabResult_ValidatesMaxRemarksLength_AndTruncatesOrderStageReasonTo500Chars()
    {
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        MessagingTestKit.SeedClinic(db, _clinicId, Tenant);
        var doctor = Phase3TestKit.NewDoctor(_clinicId, Tenant);
        var order = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-REM-01");
        var result = new LabResult
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = order.Id,
            Source = ResultSource.ExternalLab, Verification = VerificationState.Unverified
        };
        db.StaffMembers.Add(doctor);
        db.LabOrders.Add(order);
        db.LabResults.Add(result);
        await db.SaveChangesAsync();
        _clinicContext.StaffId.Returns(doctor.Id);

        var handler = new ReviewLabResultCommandHandler(
            TestDbHelper.CreateRepository<LabResult>(db, sieve),
            TestDbHelper.CreateRepository<LabOrder>(db, sieve),
            TestDbHelper.CreateRepository<StaffMember>(db, sieve),
            uow, _clinicContext, Phase3TestKit.Reviewed(db), Phase3TestKit.Documents(db));

        var tooLong = new string('a', 1001);
        var actTooLong = () => handler.Handle(new ReviewLabResultCommand(result.Id, false, tooLong), CancellationToken.None);
        await actTooLong.Should().ThrowAsync<BadRequestException>();

        var validLongRemarks = new string('r', 750);
        var dto = await handler.Handle(new ReviewLabResultCommand(result.Id, false, validLongRemarks), CancellationToken.None);

        dto.Remarks.Should().HaveLength(750);
        var savedOrder = await db.LabOrders.IgnoreQueryFilters().SingleAsync(o => o.Id == order.Id);
        savedOrder.Stage.Should().Be(LabOrderStage.Rejected);
        savedOrder.StageReason.Should().HaveLength(500);
        var savedResult = await db.LabResults.IgnoreQueryFilters().SingleAsync(r => r.Id == result.Id);
        savedResult.ReviewRemarks.Should().HaveLength(750);
    }

    [Fact]
    public async Task ReviewLabResult_DoesNotRegressOrderStage_WhenAnotherVerifiedOrFinalizedResultExists()
    {
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        MessagingTestKit.SeedClinic(db, _clinicId, Tenant);
        var doctor = Phase3TestKit.NewDoctor(_clinicId, Tenant);
        _clinicContext.StaffId.Returns(doctor.Id);

        // Case A: order already has a Verified external result -> rejecting duplicate upload must NOT regress stage to Rejected
        var reviewedOrder = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-MULTI-1");
        reviewedOrder.Stage = LabOrderStage.Reviewed;
        var verifiedExisting = new LabResult
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = reviewedOrder.Id,
            Source = ResultSource.ExternalLab, Verification = VerificationState.Verified
        };
        var duplicateUpload = new LabResult
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = reviewedOrder.Id,
            Source = ResultSource.PatientUploaded, Verification = VerificationState.Unverified
        };

        // Case B: order already has a finalized ClinicEZ Lab report -> accepting or rejecting external upload must NOT regress ResultFinalized
        var finalizedOrder = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-MULTI-2");
        finalizedOrder.Stage = LabOrderStage.ResultFinalized;
        var clinicEzReport = new LabResult
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = finalizedOrder.Id,
            Source = ResultSource.ClinicEzLab, Verification = VerificationState.Verified
        };
        var extraExternal = new LabResult
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = finalizedOrder.Id,
            Source = ResultSource.ExternalLab, Verification = VerificationState.Unverified
        };

        db.StaffMembers.Add(doctor);
        db.LabOrders.AddRange(reviewedOrder, finalizedOrder);
        db.LabResults.AddRange(verifiedExisting, duplicateUpload, clinicEzReport, extraExternal);
        await db.SaveChangesAsync();

        var handler = new ReviewLabResultCommandHandler(
            TestDbHelper.CreateRepository<LabResult>(db, sieve),
            TestDbHelper.CreateRepository<LabOrder>(db, sieve),
            TestDbHelper.CreateRepository<StaffMember>(db, sieve),
            uow, _clinicContext, Phase3TestKit.Reviewed(db), Phase3TestKit.Documents(db));

        await handler.Handle(new ReviewLabResultCommand(duplicateUpload.Id, false, "Duplicate photo"), CancellationToken.None);
        (await db.LabOrders.IgnoreQueryFilters().SingleAsync(o => o.Id == reviewedOrder.Id))
            .Stage.Should().Be(LabOrderStage.Reviewed);

        await handler.Handle(new ReviewLabResultCommand(extraExternal.Id, true, "Noted"), CancellationToken.None);
        (await db.LabOrders.IgnoreQueryFilters().SingleAsync(o => o.Id == finalizedOrder.Id))
            .Stage.Should().Be(LabOrderStage.ResultFinalized);
    }

    [Fact]
    public async Task ReviewLabResult_WhenConcurrentSaveThrowsConcurrencyException_ThrowsConflictException()
    {
        var (db, _, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        MessagingTestKit.SeedClinic(db, _clinicId, Tenant);
        var doctor = Phase3TestKit.NewDoctor(_clinicId, Tenant);
        var order = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-RACE-01");
        var result = new LabResult
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = order.Id,
            Source = ResultSource.ExternalLab, Verification = VerificationState.Unverified
        };
        db.StaffMembers.Add(doctor);
        db.LabOrders.Add(order);
        db.LabResults.Add(result);
        await db.SaveChangesAsync();
        _clinicContext.StaffId.Returns(doctor.Id);

        var racingUow = Substitute.For<IUnitOfWork>();
        racingUow.SaveChangesAsync(Arg.Any<CancellationToken>())
            .Returns<Task<int>>(_ => Task.FromException<int>(new DbUpdateConcurrencyException("Concurrent update")));

        var handler = new ReviewLabResultCommandHandler(
            TestDbHelper.CreateRepository<LabResult>(db, sieve),
            TestDbHelper.CreateRepository<LabOrder>(db, sieve),
            TestDbHelper.CreateRepository<StaffMember>(db, sieve),
            racingUow, _clinicContext, Phase3TestKit.Reviewed(db), Phase3TestKit.Documents(db));

        var act = () => handler.Handle(new ReviewLabResultCommand(result.Id, true, "OK"), CancellationToken.None);
        await act.Should().ThrowAsync<ConflictException>();
    }

    // ----- 6. AcknowledgePanicAlertCommand hardening -----

    [Fact]
    public async Task AcknowledgePanicAlert_WhenOrderMissing_ThrowsNotFoundException()
    {
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var handler = new AcknowledgePanicAlertCommandHandler(
            TestDbHelper.CreateRepository<LabOrder>(db, sieve),
            uow,
            _clinicContext,
            TestDbHelper.CreateRepository<StaffMember>(db, sieve));

        var act = () => handler.Handle(new AcknowledgePanicAlertCommand(Guid.NewGuid(), "Dr. Any"), CancellationToken.None);
        await act.Should().ThrowAsync<NotFoundException>();
    }

    [Fact]
    public async Task AcknowledgePanicAlert_UsesAuthenticatedStaffName_IgnoringSpoofedRequestName()
    {
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var doctor = Phase3TestKit.NewDoctor(_clinicId, Tenant);
        var order = Phase3TestKit.NewLabOrder(_clinicId, Tenant, Guid.NewGuid(), "LAB-ACK-01");
        order.HasCriticalPanicAlert = true;
        order.PanicAlertTriggeredAt = DateTime.UtcNow.AddMinutes(-10);
        db.StaffMembers.Add(doctor);
        db.LabOrders.Add(order);
        await db.SaveChangesAsync();

        _clinicContext.StaffId.Returns(doctor.Id);

        var handler = new AcknowledgePanicAlertCommandHandler(
            TestDbHelper.CreateRepository<LabOrder>(db, sieve),
            uow,
            _clinicContext,
            TestDbHelper.CreateRepository<StaffMember>(db, sieve));

        var dto = await handler.Handle(
            new AcknowledgePanicAlertCommand(order.Id, "Dr. Spoofed Impostor", "Called patient"),
            CancellationToken.None);

        dto.PanicAcknowledgedBy.Should().Be("Dr. Ana Cruz");
        dto.PanicAcknowledgedAt.Should().NotBeNull();
    }
}
