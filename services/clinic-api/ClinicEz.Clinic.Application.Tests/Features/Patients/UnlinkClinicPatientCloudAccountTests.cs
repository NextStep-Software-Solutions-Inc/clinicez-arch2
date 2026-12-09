using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Authorization;
using ClinicEz.Clinic.Api.Controllers;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Patients.Commands;
using ClinicEz.Clinic.Application.Features.Patients.Queries;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Patients;

public sealed class UnlinkClinicPatientCloudAccountTests
{
    private static IClinicContext CreateClinicContext(
        Guid clinicId,
        string tenantId = "tenant-392",
        params string[] permissions)
    {
        var effectivePerms = permissions.Length > 0
            ? permissions
            : new[] { ClinicPermissions.PatientsRead, ClinicPermissions.PatientsWrite, ClinicPermissions.PatientsUnlinkCloudAccount };

        var ctx = Substitute.For<IClinicContext>();
        ctx.ClinicId.Returns(clinicId);
        ctx.TenantId.Returns(tenantId);
        ctx.StaffId.Returns(Guid.NewGuid());
        ctx.StaffName.Returns("Admin Supervisor");
        ctx.StaffRole.Returns("Clinic Administrator");
        ctx.Permissions.Returns(effectivePerms);
        ctx.HasPermission(Arg.Any<string>())
            .Returns(ci => effectivePerms.Contains(ci.Arg<string>(), StringComparer.OrdinalIgnoreCase));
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

    [Fact]
    public async Task Unlink_ClearsLinkFields_RevokesCommsEligibility_NotifiesPatientApi_AndLogsAudit()
    {
        var clinicId = Guid.NewGuid();
        var cloudPatientId = Guid.NewGuid();
        var ctx = CreateClinicContext(clinicId);
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(ctx);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(db, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(db, sieve);
        var linkReqRepo = TestDbHelper.CreateRepository<PatientLinkRequest>(db, sieve);
        var auditQueue = Substitute.For<IAuditLogQueue>();
        var interopPublisher = Substitute.For<IInteropPublisher>();

        await db.Settings.AddAsync(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-392",
            ClinicId = clinicId,
            ClinicName = "ClinicEZ Test Clinic"
        });

        var patient = new Patient
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-392",
            ClinicId = clinicId,
            PatientCode = "PAT-2026-00392",
            FirstName = "Maria",
            LastName = "Santos",
            ContactNumber = "09171112233",
            Sex = BiologicalSex.Female,
            CloudPatientId = cloudPatientId,
            ClinicEzId = "CE-TEST-3920",
            ShareGrantId = Guid.NewGuid(),
            ShareGrantScopes = SharingScopes.Demographics | SharingScopes.Allergies,
            ShareGrantExpiresAt = DateTime.UtcNow.AddHours(2),
            CreatedAt = DateTime.UtcNow.AddDays(-10),
            CreatedBy = "FrontDesk"
        };
        await db.Patients.AddAsync(patient);

        var appt = new Appointment
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-392",
            ClinicId = clinicId,
            PatientId = patient.Id,
            PatientName = "Santos, Maria",
            ScheduledAt = DateTime.UtcNow.AddDays(1),
            Status = AppointmentStatus.Confirmed
        };
        await db.Appointments.AddAsync(appt);

        var queueItem = new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-392",
            ClinicId = clinicId,
            PatientId = patient.Id,
            PatientName = "Santos, Maria",
            QueueNumber = "Q-392",
            SequenceNumber = 1,
            QueueDate = DateOnly.FromDateTime(DateTime.UtcNow),
            CheckInTime = DateTime.UtcNow,
            Status = QueueStatus.Waiting,
            CloudPatientId = cloudPatientId
        };
        await db.QueueItems.AddAsync(queueItem);

        var consult = new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-392",
            ClinicId = clinicId,
            PatientId = patient.Id,
            PatientName = "Santos, Maria",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Cruz",
            EncounterDate = DateTime.UtcNow,
            IsSigned = true
        };
        await db.Consultations.AddAsync(consult);

        var linkReq = new PatientLinkRequest
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-392",
            ClinicId = clinicId,
            CloudPatientId = cloudPatientId,
            ClinicEzId = "CE-TEST-3920",
            FirstName = "Maria",
            LastName = "Santos",
            Status = PatientLinkRequestStatus.Approved,
            MatchedPatientId = patient.Id,
            RequestedAtUtc = DateTime.UtcNow.AddDays(-3)
        };
        await db.PatientLinkRequests.AddAsync(linkReq);
        await db.SaveChangesAsync();

        var eligibilityPublisher = new CommsEligibilityPublisher(
            db, interopPublisher, NullLogger<CommsEligibilityPublisher>.Instance);
        var clinicIdentity = new ClinicIdentityProvider(db, ctx);
        var unlinkPublisher = new PatientCloudUnlinkPublisher(clinicIdentity, interopPublisher);

        var handler = new UnlinkClinicPatientCloudAccountCommandHandler(
            patientRepo,
            ctx,
            uow,
            eligibilityPublisher,
            unlinkPublisher,
            linkReqRepo,
            auditQueue,
            interopPublisher,
            queueRepo);

        var result = await handler.Handle(
            new UnlinkClinicPatientCloudAccountCommand(patient.Id, "  Linked to wrong mobile account  "),
            CancellationToken.None);

        result.SyncPatientId.Should().BeNull();
        result.ClinicEzId.Should().BeNull();

        var reloadedPatient = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == patient.Id);
        reloadedPatient.CloudPatientId.Should().BeNull();
        reloadedPatient.ClinicEzId.Should().BeNull();
        reloadedPatient.ShareGrantId.Should().BeNull();
        reloadedPatient.ShareGrantScopes.Should().Be(SharingScopes.None);
        reloadedPatient.ShareGrantExpiresAt.Should().BeNull();

        var reloadedQueue = await db.QueueItems.IgnoreQueryFilters().SingleAsync(q => q.Id == queueItem.Id);
        reloadedQueue.CloudPatientId.Should().BeNull();

        var reloadedLinkReq = await db.PatientLinkRequests.IgnoreQueryFilters().SingleAsync(r => r.Id == linkReq.Id);
        reloadedLinkReq.Status.Should().Be(PatientLinkRequestStatus.Rejected);
        reloadedLinkReq.MatchedPatientId.Should().BeNull();
        reloadedLinkReq.RejectionReason.Should().Contain("Linked to wrong mobile account");

        // Verify Comms eligibility revocation envelopes (per-context + relationship-wide)
        var expectedApptGrant = CommsGrantIdGenerator.Create("tenant-392", clinicId.ToString(), "Appointment", appt.Id.ToString());
        var expectedQueueGrant = CommsGrantIdGenerator.Create("tenant-392", clinicId.ToString(), "QueueVisit", queueItem.Id.ToString());
        var expectedEncounterGrant = CommsGrantIdGenerator.Create("tenant-392", clinicId.ToString(), "Encounter", consult.Id.ToString());

        interopPublisher.Received(1).Enqueue(
            InteropTypes.CommsEligibilityRevoked,
            Arg.Any<Party>(),
            Arg.Is<Party>(p => p.Service == InteropServices.Comms),
            expectedApptGrant,
            Arg.Is<CommsEligibilityRevokedPayload>(p => p.GrantId == expectedApptGrant && p.PatientId == cloudPatientId));

        interopPublisher.Received(1).Enqueue(
            InteropTypes.CommsEligibilityRevoked,
            Arg.Any<Party>(),
            Arg.Is<Party>(p => p.Service == InteropServices.Comms),
            expectedQueueGrant,
            Arg.Is<CommsEligibilityRevokedPayload>(p => p.GrantId == expectedQueueGrant && p.PatientId == cloudPatientId));

        interopPublisher.Received(1).Enqueue(
            InteropTypes.CommsEligibilityRevoked,
            Arg.Any<Party>(),
            Arg.Is<Party>(p => p.Service == InteropServices.Comms),
            expectedEncounterGrant,
            Arg.Is<CommsEligibilityRevokedPayload>(p => p.GrantId == expectedEncounterGrant && p.PatientId == cloudPatientId));

        interopPublisher.Received(1).Enqueue(
            InteropTypes.CommsEligibilityRevoked,
            Arg.Any<Party>(),
            Arg.Is<Party>(p => p.Service == InteropServices.Comms),
            Arg.Any<Guid>(),
            Arg.Is<CommsEligibilityRevokedPayload>(p => p.GrantId == Guid.Empty && p.PatientId == cloudPatientId));

        // Verify patient-api unlink notification
        interopPublisher.Received(1).Enqueue(
            InteropTypes.ClinicPatientCloudUnlinked,
            Arg.Any<Party>(),
            Arg.Is<Party>(p => p.Kind == PartyKind.Patient && p.PatientId == cloudPatientId.ToString()),
            Arg.Any<Guid>(),
            Arg.Is<ClinicPatientCloudUnlinkedPayload>(p =>
                p.PatientId == cloudPatientId &&
                p.ClinicId == clinicId &&
                p.ClinicPatientId == patient.Id &&
                p.ClinicEzId == "CE-TEST-3920" &&
                p.Reason == "Linked to wrong mobile account"));

        // Verify audit log entry
        await auditQueue.Received(1).EnqueueAsync(
            Arg.Is<AuditLogMessage>(m =>
                m.Action == "patient.cloud_account.unlinked" &&
                m.Category == "Patient" &&
                m.Severity == "Urgent" &&
                m.PatientId == patient.Id &&
                m.ClinicId == clinicId &&
                m.MetadataJson != null &&
                m.MetadataJson.Contains(cloudPatientId.ToString()) &&
                m.MetadataJson.Contains("CE-TEST-3920") &&
                m.MetadataJson.Contains("Linked to wrong mobile account")),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Unlink_ValidatesReason_AlreadyUnlinked_CrossClinic_AndPermission()
    {
        var clinicId = Guid.NewGuid();
        var otherClinicId = Guid.NewGuid();
        var ctx = CreateClinicContext(clinicId);
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(ctx);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(db, sieve);

        var unlinked = new Patient
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-392",
            ClinicId = clinicId,
            PatientCode = "PAT-UNLINKED",
            FirstName = "Pedro",
            LastName = "Reyes",
            ContactNumber = "09170000001",
            Sex = BiologicalSex.Male
        };
        var otherClinicPatient = new Patient
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-other",
            ClinicId = otherClinicId,
            PatientCode = "PAT-OTHER",
            FirstName = "Liza",
            LastName = "Gomez",
            ContactNumber = "09170000002",
            Sex = BiologicalSex.Female,
            CloudPatientId = Guid.NewGuid()
        };
        await db.Patients.AddRangeAsync(unlinked, otherClinicPatient);
        await db.SaveChangesAsync();

        var handler = new UnlinkClinicPatientCloudAccountCommandHandler(patientRepo, ctx, uow);

        // Blank reason -> 400 BadRequestException
        var blankAct = () => handler.Handle(new UnlinkClinicPatientCloudAccountCommand(unlinked.Id, "   "), CancellationToken.None);
        await blankAct.Should().ThrowAsync<BadRequestException>();

        // Already unlinked -> 409 ConflictException
        var alreadyUnlinkedAct = () => handler.Handle(new UnlinkClinicPatientCloudAccountCommand(unlinked.Id, "Cleanup"), CancellationToken.None);
        await alreadyUnlinkedAct.Should().ThrowAsync<ConflictException>();

        // Cross-clinic -> 404 NotFoundException
        var crossClinicAct = () => handler.Handle(new UnlinkClinicPatientCloudAccountCommand(otherClinicPatient.Id, "Cleanup"), CancellationToken.None);
        await crossClinicAct.Should().ThrowAsync<NotFoundException>();

        // Missing permission at handler level -> 403 ForbiddenException
        var restrictedCtx = CreateClinicContext(clinicId, "tenant-392", ClinicPermissions.PatientsRead, ClinicPermissions.PatientsWrite);
        var restrictedHandler = new UnlinkClinicPatientCloudAccountCommandHandler(patientRepo, restrictedCtx, uow);
        var forbiddenAct = () => restrictedHandler.Handle(new UnlinkClinicPatientCloudAccountCommand(unlinked.Id, "Cleanup"), CancellationToken.None);
        await forbiddenAct.Should().ThrowAsync<ForbiddenException>();
    }

    [Fact]
    public async Task PatientsController_UnlinkCloudAccount_EnforcesElevatedPermission_AndRejectsStandardRolesWith403()
    {
        var method = typeof(PatientsController).GetMethod(nameof(PatientsController.UnlinkCloudAccount))!;
        method.Should().NotBeNull();

        var attr = method.GetCustomAttribute<HasPermissionAttribute>();
        attr.Should().NotBeNull();
        attr!.Permission.Should().Be(ClinicPermissions.PatientsUnlinkCloudAccount);

        var templates = ClinicRoleSeeder.GetCanonicalSystemRoleTemplates();

        var adminPerms = templates.Single(t => t.Name == ClinicRoleSeeder.SystemAdminRoleName).Permissions.ToArray();
        adminPerms.Should().Contain(ClinicPermissions.PatientsUnlinkCloudAccount);
        (await ExecuteFilterAsync(attr, CreateClinicContext(Guid.NewGuid(), "t", adminPerms))).Executed.Should().BeTrue();

        // Elevated custom role (e.g., Reception Supervisor) granted PatientsUnlinkCloudAccount
        (await ExecuteFilterAsync(attr, CreateClinicContext(Guid.NewGuid(), "t", ClinicPermissions.PatientsRead, ClinicPermissions.PatientsUnlinkCloudAccount)))
            .Executed.Should().BeTrue();

        // Standard clinical & front-desk roles must be rejected with 403 Forbidden
        var restrictedRoles = new[]
        {
            ClinicRoleSeeder.DoctorRoleName,
            ClinicRoleSeeder.NurseRoleName,
            ClinicRoleSeeder.ReceptionistRoleName,
            ClinicRoleSeeder.CashierRoleName,
            ClinicRoleSeeder.DpoRoleName
        };

        foreach (var roleName in restrictedRoles)
        {
            var perms = templates.Single(t => t.Name == roleName).Permissions.ToArray();
            perms.Should().NotContain(ClinicPermissions.PatientsUnlinkCloudAccount, $"{roleName} must not hold unlink permission");
            var res = await ExecuteFilterAsync(attr, CreateClinicContext(Guid.NewGuid(), "t", perms));
            res.Executed.Should().BeFalse($"{roleName} must be blocked");
            res.StatusCode.Should().Be(StatusCodes.Status403Forbidden);
        }
    }

    [Fact]
    public async Task Unlink_UnblocksSubsequentArchiveAndMergeFlows_WithoutConflict()
    {
        var clinicId = Guid.NewGuid();
        var ctx = CreateClinicContext(clinicId);
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(ctx);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(db, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(db, sieve);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(db, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(db, sieve);
        var auditQueue = Substitute.For<IAuditLogQueue>();
        var mergeService = new PatientChartMergeService(db, ctx, auditQueue);

        var cloudA = Guid.NewGuid();
        var cloudB = Guid.NewGuid();

        var survivorChart = new Patient
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-392",
            ClinicId = clinicId,
            PatientCode = "PAT-SURVIVOR",
            FirstName = "Elena",
            LastName = "Torres",
            ContactNumber = "09171110001",
            Sex = BiologicalSex.Female,
            CloudPatientId = cloudA,
            ClinicEzId = "CE-AAAA-1111"
        };
        var duplicateChartToMerge = new Patient
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-392",
            ClinicId = clinicId,
            PatientCode = "PAT-DUP-B",
            FirstName = "Elena",
            LastName = "Torres",
            ContactNumber = "09171110002",
            Sex = BiologicalSex.Female,
            CloudPatientId = cloudB,
            ClinicEzId = "CE-BBBB-2222"
        };
        var chartToArchive = new Patient
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-392",
            ClinicId = clinicId,
            PatientCode = "PAT-ARCHIVE",
            FirstName = "Carlos",
            LastName = "Mendoza",
            ContactNumber = "09171110003",
            Sex = BiologicalSex.Male,
            CloudPatientId = Guid.NewGuid(),
            ClinicEzId = "CE-CCCC-3333"
        };
        await db.Patients.AddRangeAsync(survivorChart, duplicateChartToMerge, chartToArchive);
        await db.SaveChangesAsync();

        var unlinkHandler = new UnlinkClinicPatientCloudAccountCommandHandler(patientRepo, ctx, uow, auditLogQueue: auditQueue);
        var archiveHandler = new ArchiveClinicPatientCommandHandler(patientRepo, ctx, uow, queueRepo, consultRepo, invoiceRepo, auditQueue);

        // 1. Archive initially blocked with 409 Conflict -> unlink -> archive succeeds
        var blockedArchive = () => archiveHandler.Handle(new ArchiveClinicPatientCommand(chartToArchive.Id, "Created in error"), CancellationToken.None);
        await blockedArchive.Should().ThrowAsync<ConflictException>();

        await unlinkHandler.Handle(new UnlinkClinicPatientCloudAccountCommand(chartToArchive.Id, "Prepare for archive"), CancellationToken.None);
        var archived = await archiveHandler.Handle(new ArchiveClinicPatientCommand(chartToArchive.Id, "Created in error"), CancellationToken.None);
        archived.IsArchived.Should().BeTrue();
        archived.SyncPatientId.Should().BeNull();

        // 2. Merge of two differently-linked charts initially blocked -> unlink source -> merge succeeds and preserves survivor link
        var blockedMerge = () => mergeService.MergeAsync(survivorChart.Id, new[] { duplicateChartToMerge.Id }, "Attempt before unlink");
        await blockedMerge.Should().ThrowAsync<ConflictException>();

        await unlinkHandler.Handle(new UnlinkClinicPatientCloudAccountCommand(duplicateChartToMerge.Id, "Detach erroneous duplicate mobile account"), CancellationToken.None);
        var mergeResult = await mergeService.MergeAsync(survivorChart.Id, new[] { duplicateChartToMerge.Id }, "Merged after unlink");
        mergeResult.MergedSourcePatientIds.Should().ContainSingle().Which.Should().Be(duplicateChartToMerge.Id);

        var reloadedSurvivor = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == survivorChart.Id);
        reloadedSurvivor.CloudPatientId.Should().Be(cloudA);
        reloadedSurvivor.ClinicEzId.Should().Be("CE-AAAA-1111");

        var tombstoned = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == duplicateChartToMerge.Id);
        tombstoned.IsArchived.Should().BeTrue();
        tombstoned.MergedIntoPatientId.Should().Be(survivorChart.Id);
    }

    [Fact]
    public async Task GetPatientChartQuery_IncludesClinicEzIdAndSyncPatientId_AndClearsAfterUnlink()
    {
        var clinicId = Guid.NewGuid();
        var cloudId = Guid.NewGuid();
        var ctx = CreateClinicContext(clinicId);
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(ctx);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(db, sieve);

        var patient = new Patient
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-392",
            ClinicId = clinicId,
            PatientCode = "PAT-CHART-392",
            FirstName = "Marco",
            LastName = "Reyes",
            ContactNumber = "09171234567",
            Sex = BiologicalSex.Male,
            CloudPatientId = cloudId,
            ClinicEzId = "CE-3920-ABCD"
        };
        await db.Patients.AddAsync(patient);
        await db.SaveChangesAsync();

        var chartHandler = new GetPatientChartQueryHandler(
            TestDbHelper.CreateRepository<ConsultationEncounter>(db, sieve),
            TestDbHelper.CreateRepository<PatientVitals>(db, sieve),
            TestDbHelper.CreateRepository<Procedure>(db, sieve),
            TestDbHelper.CreateRepository<LabOrder>(db, sieve),
            TestDbHelper.CreateRepository<Invoice>(db, sieve),
            ctx,
            patientRepo: patientRepo);

        var linkedChart = await chartHandler.Handle(new GetPatientChartQuery(patient.Id), CancellationToken.None);
        linkedChart.Demographics.Should().NotBeNull();
        linkedChart.Demographics!.ClinicEzId.Should().Be("CE-3920-ABCD");
        linkedChart.Demographics.SyncPatientId.Should().Be(cloudId);

        var unlinkHandler = new UnlinkClinicPatientCloudAccountCommandHandler(patientRepo, ctx, uow);
        await unlinkHandler.Handle(new UnlinkClinicPatientCloudAccountCommand(patient.Id, "Unlink test"), CancellationToken.None);

        var unlinkedChart = await chartHandler.Handle(new GetPatientChartQuery(patient.Id), CancellationToken.None);
        unlinkedChart.Demographics!.ClinicEzId.Should().BeNull();
        unlinkedChart.Demographics.SyncPatientId.Should().BeNull();
    }
}
