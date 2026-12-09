using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Consultations.Commands;
using ClinicEz.Clinic.Application.Features.Patients.Commands;
using ClinicEz.Clinic.Application.Features.Patients.Queries;
using ClinicEz.Clinic.Application.Features.Patients.Search;
using ClinicEz.Clinic.Application.Features.Queue.Commands;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Sieve.Services;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Patients;

public sealed class PatientArchivingAndDuplicateHandlingTests
{
    private static IClinicContext CreateClinicContext(Guid clinicId, string tenantId = "tenant-378")
    {
        var ctx = Substitute.For<IClinicContext>();
        ctx.ClinicId.Returns(clinicId);
        ctx.TenantId.Returns(tenantId);
        ctx.StaffId.Returns(Guid.NewGuid());
        ctx.StaffName.Returns("Nurse Reviewer");
        ctx.StaffRole.Returns("Nurse");
        return ctx;
    }

    private static Patient MakePatient(
        Guid clinicId,
        string code,
        string firstName = "Juan",
        string lastName = "Dela Cruz",
        string contact = "09171234567",
        DateOnly? dob = null,
        string? pin = null,
        bool isArchived = false,
        Guid? cloudPatientId = null) => new()
    {
        Id = Guid.NewGuid(),
        TenantId = "tenant-378",
        ClinicId = clinicId,
        PatientCode = code,
        FirstName = firstName,
        LastName = lastName,
        ContactNumber = contact,
        DateOfBirth = dob ?? new DateOnly(1992, 4, 15),
        PhilHealthNumber = pin,
        Sex = BiologicalSex.Male,
        IsArchived = isArchived,
        CloudPatientId = cloudPatientId,
        CreatedAt = DateTime.UtcNow.AddDays(-5),
        CreatedBy = "FrontDesk"
    };

    [Fact]
    public async Task ArchiveAndUnarchive_EnforceGuardrails_AndAllowSignedConsultationsAndPaidInvoices()
    {
        var clinicId = Guid.NewGuid();
        var ctx = CreateClinicContext(clinicId);
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(ctx);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(db, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(db, sieve);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(db, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(db, sieve);
        var auditQueue = Substitute.For<IAuditLogQueue>();

        var archiveHandler = new ArchiveClinicPatientCommandHandler(
            patientRepo, ctx, uow, queueRepo, consultRepo, invoiceRepo, auditQueue);
        var unarchiveHandler = new UnarchiveClinicPatientCommandHandler(
            patientRepo, ctx, uow, auditQueue);

        // 1. Blank reason rejected
        var emptyReasonAct = () => archiveHandler.Handle(new ArchiveClinicPatientCommand(Guid.NewGuid(), "   "), CancellationToken.None);
        await emptyReasonAct.Should().ThrowAsync<BadRequestException>();

        // 2. Cloud-linked patient blocked
        var cloudPatient = MakePatient(clinicId, "PAT-CLOUD", cloudPatientId: Guid.NewGuid());
        await db.Patients.AddAsync(cloudPatient);

        // 3. Active queue blocks
        var queuedPatient = MakePatient(clinicId, "PAT-QUEUE");
        await db.Patients.AddAsync(queuedPatient);
        await db.QueueItems.AddAsync(new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-378",
            ClinicId = clinicId,
            PatientId = queuedPatient.Id,
            PatientName = "Queued Patient",
            QueueNumber = "Q-001",
            SequenceNumber = 1,
            QueueDate = DateOnly.FromDateTime(DateTime.UtcNow),
            Status = QueueStatus.Waiting
        });

        // 4. Unsigned consultation blocks
        var unsignedPatient = MakePatient(clinicId, "PAT-UNSIGN");
        await db.Patients.AddAsync(unsignedPatient);
        await db.Consultations.AddAsync(new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-378",
            ClinicId = clinicId,
            PatientId = unsignedPatient.Id,
            PatientName = "Unsigned Patient",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Santos",
            IsSigned = false
        });

        // 5. Unpaid invoice blocks
        var unpaidPatient = MakePatient(clinicId, "PAT-UNPAID");
        await db.Patients.AddAsync(unpaidPatient);
        await db.Invoices.AddAsync(new Invoice
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-378",
            ClinicId = clinicId,
            InvoiceNumber = "INV-001",
            PatientId = unpaidPatient.Id,
            PatientName = "Unpaid Patient",
            Status = InvoiceStatus.PartiallyPaid,
            NetAmount = 500,
            AmountPaid = 100,
            BalanceDue = 400
        });

        // 6. Signed consultation + Paid invoice + Completed queue -> ALLOWED
        var eligiblePatient = MakePatient(clinicId, "PAT-OK");
        await db.Patients.AddAsync(eligiblePatient);
        await db.QueueItems.AddAsync(new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-378",
            ClinicId = clinicId,
            PatientId = eligiblePatient.Id,
            PatientName = "Eligible Patient",
            QueueNumber = "Q-002",
            SequenceNumber = 2,
            QueueDate = DateOnly.FromDateTime(DateTime.UtcNow),
            Status = QueueStatus.Completed
        });
        await db.Consultations.AddAsync(new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-378",
            ClinicId = clinicId,
            PatientId = eligiblePatient.Id,
            PatientName = "Eligible Patient",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Santos",
            IsSigned = true,
            SignedAt = DateTime.UtcNow.AddDays(-2)
        });
        await db.Invoices.AddAsync(new Invoice
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-378",
            ClinicId = clinicId,
            InvoiceNumber = "INV-002",
            PatientId = eligiblePatient.Id,
            PatientName = "Eligible Patient",
            Status = InvoiceStatus.Paid,
            NetAmount = 500,
            AmountPaid = 500,
            BalanceDue = 0
        });

        await db.SaveChangesAsync();

        await ((Func<Task>)(() => archiveHandler.Handle(new ArchiveClinicPatientCommand(cloudPatient.Id, "Inactive"), CancellationToken.None)))
            .Should().ThrowAsync<ConflictException>();
        await ((Func<Task>)(() => archiveHandler.Handle(new ArchiveClinicPatientCommand(queuedPatient.Id, "Inactive"), CancellationToken.None)))
            .Should().ThrowAsync<ConflictException>();
        await ((Func<Task>)(() => archiveHandler.Handle(new ArchiveClinicPatientCommand(unsignedPatient.Id, "Inactive"), CancellationToken.None)))
            .Should().ThrowAsync<ConflictException>();
        await ((Func<Task>)(() => archiveHandler.Handle(new ArchiveClinicPatientCommand(unpaidPatient.Id, "Inactive"), CancellationToken.None)))
            .Should().ThrowAsync<ConflictException>();

        var archivedDto = await archiveHandler.Handle(
            new ArchiveClinicPatientCommand(eligiblePatient.Id, "Patient transferred"),
            CancellationToken.None);
        archivedDto.IsArchived.Should().BeTrue();
        archivedDto.ArchiveReason.Should().Be("Patient transferred");
        archivedDto.ArchivedByStaffName.Should().Be("Nurse Reviewer");

        // Regular archive can be unarchived
        var restoredDto = await unarchiveHandler.Handle(new UnarchiveClinicPatientCommand(eligiblePatient.Id), CancellationToken.None);
        restoredDto.IsArchived.Should().BeFalse();
        restoredDto.ArchiveReason.Should().BeNull();

        // Merged tombstone cannot be unarchived
        var tombstone = MakePatient(clinicId, "PAT-MERGED", isArchived: true);
        tombstone.ArchiveReason = "DuplicateMerged";
        tombstone.MergedIntoPatientId = eligiblePatient.Id;
        await db.Patients.AddAsync(tombstone);
        await db.SaveChangesAsync();

        await ((Func<Task>)(() => unarchiveHandler.Handle(new UnarchiveClinicPatientCommand(tombstone.Id), CancellationToken.None)))
            .Should().ThrowAsync<ConflictException>();
    }

    [Fact]
    public async Task QueriesSearchDuplicatesCheckInAndConsultation_FilterAndBlockArchivedCharts()
    {
        var clinicId = Guid.NewGuid();
        var ctx = CreateClinicContext(clinicId);
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(ctx);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(db, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(db, sieve);
        var apptRepo = TestDbHelper.CreateRepository<Appointment>(db, sieve);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(db, sieve);

        var active = MakePatient(clinicId, "PAT-ACT", "Juan", "Reyes", "09179998888", new DateOnly(1991, 6, 1), "12-345678901-2");
        var archived = MakePatient(clinicId, "PAT-ARC", "Juan", "Reyes", "09179998888", new DateOnly(1991, 6, 1), "12-345678901-2", isArchived: true);
        archived.ArchiveReason = "Duplicate chart (empty)";

        await db.Patients.AddRangeAsync(active, archived);
        await db.SaveChangesAsync();

        var patientsQueryHandler = new GetClinicPatientsQueryHandler(patientRepo, queueRepo, consultRepo);
        var activeList = await patientsQueryHandler.Handle(new GetClinicPatientsQuery(), CancellationToken.None);
        activeList.Select(p => p.Id).Should().ContainSingle().Which.Should().Be(active.Id);

        var archivedList = await patientsQueryHandler.Handle(new GetClinicPatientsQuery(FilterMode: "ARCHIVED"), CancellationToken.None);
        archivedList.Select(p => p.Id).Should().ContainSingle().Which.Should().Be(archived.Id);

        var bothList = await patientsQueryHandler.Handle(new GetClinicPatientsQuery(IncludeArchived: true), CancellationToken.None);
        bothList.Should().HaveCount(2);

        var countsHandler = new GetClinicPatientCountsQueryHandler(patientRepo);
        var counts = await countsHandler.Handle(new GetClinicPatientCountsQuery(), CancellationToken.None);
        counts.All.Should().Be(1);
        counts.ArchivedCount.Should().Be(1);

        var searchProvider = new PatientSearchProvider(patientRepo);
        var searchResults = await searchProvider.SearchAsync("Reyes", clinicId, 10, CancellationToken.None);
        searchResults.Should().ContainSingle(r => r.Id == active.Id.ToString());

        var dupHandler = new CheckPatientDuplicatesQueryHandler(patientRepo);
        var dupResult = await dupHandler.Handle(
            new CheckPatientDuplicatesQuery("12-345678901-2", "09179998888", "Juan", "Reyes", new DateOnly(1991, 6, 1)),
            CancellationToken.None);
        dupResult.Matches.Select(m => m.PatientId).Should().ContainSingle().Which.Should().Be(active.Id);

        // Guardrails: Check-in and Consultation creation reject archived charts
        var checkInHandler = new CheckInPatientCommandHandler(
            queueRepo,
            apptRepo,
            uow,
            ctx,
            Substitute.For<IClinicIdentityProvider>(),
            Substitute.For<IPatientAppointmentPublisher>(),
            patientRepository: patientRepo);

        await ((Func<Task>)(() => checkInHandler.Handle(
            new CheckInPatientCommand(archived.Id, "Reyes, Juan", QueueDate: DateOnly.FromDateTime(DateTime.UtcNow)),
            CancellationToken.None)))
            .Should().ThrowAsync<ConflictException>();

        var createConsultHandler = new CreateConsultationCommandHandler(consultRepo, queueRepo, uow, ctx);
        await ((Func<Task>)(() => createConsultHandler.Handle(
            new CreateConsultationCommand(archived.Id, "Reyes, Juan", Guid.NewGuid(), "Dr. Cruz"),
            CancellationToken.None)))
            .Should().ThrowAsync<ConflictException>();
    }

    [Fact]
    public async Task LinkRequests_EnrichClinicalContext_AndArchiveOnlyStrictlyEmptyDuplicates()
    {
        var clinicId = Guid.NewGuid();
        var ctx = CreateClinicContext(clinicId);
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(ctx);
        var linkRepo = TestDbHelper.CreateRepository<PatientLinkRequest>(db, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(db, sieve);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(db, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(db, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(db, sieve);
        var mergeService = new PatientChartMergeService(db, ctx);

        var activeWithConsult = MakePatient(clinicId, "PAT-PRIM", "Elena", "Cruz");
        var emptyDup = MakePatient(clinicId, "PAT-EMPTY", "Elena", "Cruz");
        var busyDup = MakePatient(clinicId, "PAT-BUSY", "Elena", "Cruz");

        await db.Patients.AddRangeAsync(activeWithConsult, emptyDup, busyDup);
        await db.Consultations.AddAsync(new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-378",
            ClinicId = clinicId,
            PatientId = activeWithConsult.Id,
            PatientName = "Cruz, Elena",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Diaz",
            EncounterDate = DateTime.UtcNow.AddDays(-1),
            IsSigned = true
        });
        await db.QueueItems.AddAsync(new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-378",
            ClinicId = clinicId,
            PatientId = busyDup.Id,
            PatientName = "Cruz, Elena",
            QueueNumber = "Q-010",
            SequenceNumber = 10,
            QueueDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-3)),
            Status = QueueStatus.Completed
        });

        var req = new PatientLinkRequest
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-378",
            ClinicId = clinicId,
            CloudPatientId = Guid.NewGuid(),
            ClinicEzId = "CEZ-9901",
            FirstName = "Elena",
            LastName = "Cruz",
            ContactNumber = "09171234567",
            Status = PatientLinkRequestStatus.PendingReview,
            RequestedAtUtc = DateTime.UtcNow,
            CandidateMatches =
            [
                new PatientLinkCandidateMatch(activeWithConsult.Id, activeWithConsult.PatientCode, "Cruz, Elena", activeWithConsult.DateOfBirth, null, activeWithConsult.ContactNumber, 85, ["Full Name + DOB"]),
                new PatientLinkCandidateMatch(emptyDup.Id, emptyDup.PatientCode, "Cruz, Elena", emptyDup.DateOfBirth, null, emptyDup.ContactNumber, 70, ["Full Name + DOB"]),
                new PatientLinkCandidateMatch(busyDup.Id, busyDup.PatientCode, "Cruz, Elena", busyDup.DateOfBirth, null, busyDup.ContactNumber, 70, ["Full Name + DOB"]),
            ]
        };
        await db.PatientLinkRequests.AddAsync(req);
        await db.SaveChangesAsync();

        var getHandler = new GetPatientLinkRequestsQueryHandler(
            linkRepo, ctx, patientRepo, consultRepo, queueRepo, invoiceRepo, mergeService);
        var requests = await getHandler.Handle(new GetPatientLinkRequestsQuery(), CancellationToken.None);
        requests.Should().ContainSingle();
        var candidates = requests[0].Candidates;
        candidates.First(c => c.PatientId == activeWithConsult.Id).ConsultationCount.Should().Be(1);
        candidates.First(c => c.PatientId == emptyDup.Id).IsEmptyDuplicate.Should().BeTrue();
        candidates.First(c => c.PatientId == busyDup.Id).HasClinicalRecords.Should().BeTrue();
        candidates.First(c => c.PatientId == busyDup.Id).IsEmptyDuplicate.Should().BeFalse();

        var publisher = Substitute.For<IPatientLinkResolutionPublisher>();
        var approveHandler = new ApprovePatientLinkRequestCommandHandler(
            linkRepo, patientRepo, ctx, publisher, uow, chartMergeService: mergeService);

        // Attempting to quick-archive busyDup must fail
        await ((Func<Task>)(() => approveHandler.Handle(
            new ApprovePatientLinkRequestCommand(req.Id, activeWithConsult.Id, new[] { busyDup.Id }),
            CancellationToken.None)))
            .Should().ThrowAsync<ConflictException>();

        // Archiving emptyDup while approving primary chart succeeds
        await approveHandler.Handle(
            new ApprovePatientLinkRequestCommand(req.Id, activeWithConsult.Id, new[] { emptyDup.Id }),
            CancellationToken.None);

        var archivedEmpty = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == emptyDup.Id);
        archivedEmpty.IsArchived.Should().BeTrue();
        archivedEmpty.ArchiveReason.Should().Be("DuplicateEmptyChart");
    }

    [Fact]
    public async Task PatientJoinDuplicateDetection_AndAttachToExistingPatient_AndPhase2Merge_WorkTransactionally()
    {
        var clinicId = Guid.NewGuid();
        var tenantId = "join_dup_tenant";
        var ctx = CreateClinicContext(clinicId, tenantId);
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(ctx);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(db, sieve);
        var mergeService = new PatientChartMergeService(db, ctx);

        var settings = MessagingTestKit.SeedClinic(db, clinicId, tenantId, "Test Clinic");
        settings.FacilitySlug = "main";
        settings.IsJoinEnabled = true;
        settings.JoinCode = "JOIN378";
        settings.JoinCodeExpiresAt = DateTime.UtcNow.AddDays(3);

        var existingPatient = new Patient
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            PatientCode = "PAT-2026-00001",
            FirstName = "Marco",
            LastName = "Villanueva",
            DateOfBirth = new DateOnly(1994, 9, 20),
            ContactNumber = "09175551122",
            PhilHealthNumber = "12-111222333-4",
            Sex = BiologicalSex.Male,
            VerificationStatus = PatientVerificationStatus.Verified,
            CreatedAt = DateTime.UtcNow.AddMonths(-1),
            CreatedBy = "FrontDesk"
        };
        await db.Patients.AddAsync(existingPatient);
        await db.SaveChangesAsync();

        var joinReqId = Guid.NewGuid();
        var payload = new PatientJoinRequestedPayload
        {
            JoinRequestId = joinReqId,
            TenantSlug = "join",
            FacilitySlug = "main",
            JoinCode = "JOIN378",
            FirstName = "Marco",
            LastName = "Villanueva",
            MiddleName = "Santos",
            DateOfBirth = new DateOnly(1994, 9, 20),
            Sex = "Male",
            ContactNumber = "09175551122",
            PhilHealthPin = "12-111222333-4",
            ReasonForVisit = "Follow-up"
        };

        var joinHandler = new PatientJoinRequestedHandler(
            db, MessagingTestKit.Recipient(db), NullLogger<PatientJoinRequestedHandler>.Instance);
        var delivered = MessagingTestKit.Delivered(
            InteropTypes.PatientJoinRequested,
            Party.Portal,
            MessagingTestKit.ClinicParty(tenantId, clinicId),
            joinReqId,
            payload);

        await joinHandler.HandleAsync(payload, delivered, CancellationToken.None);

        var stub = await db.Patients.IgnoreQueryFilters()
            .SingleAsync(p => p.ClinicId == clinicId && p.VerificationStatus == PatientVerificationStatus.PendingVerification);
        stub.CloudPatientId.Should().BeNull("unclaimed join stub must not overload CloudPatientId with JoinRequestId");
        stub.CustomFields.Should().ContainKey("potential_duplicate_matches");
        var notif = await db.StaffNotifications.IgnoreQueryFilters()
            .SingleAsync(n => n.ClinicId == clinicId && n.SourceType == "PatientJoin");
        notif.Title.Should().Contain("possible duplicate");

        // Staff chooses "Attach Visit to Existing Chart" instead of verifying as a new duplicate chart
        var verifyHandler = new VerifyClinicPatientCommandHandler(
            patientRepo, ctx, uow, chartMergeService: mergeService);
        var attachedResult = await verifyHandler.Handle(
            new VerifyClinicPatientCommand(stub.Id, Approve: true, AttachToExistingPatientId: existingPatient.Id),
            CancellationToken.None);

        attachedResult.Id.Should().Be(existingPatient.Id);
        attachedResult.MiddleName.Should().Be("Santos");
        attachedResult.SyncPatientId.Should().BeNull("unclaimed join stub must not transfer JoinRequestId as CloudPatientId");

        // Subsequent claim reconciliation for the archived stub must follow MergedIntoPatientId onto existingPatient
        var realCloudPatientId = Guid.NewGuid();
        var reconcileHandler = new PatientClaimReconciledHandler(
            db, MessagingTestKit.Recipient(db), NullLogger<PatientClaimReconciledHandler>.Instance);
        var reconcilePayload = new PatientClaimReconciledPayload
        {
            JoinRequestId = joinReqId,
            CloudPatientId = realCloudPatientId,
            ClinicEzId = "CE-MARCO-01",
            TenantId = tenantId,
            ClinicId = clinicId,
        };
        await reconcileHandler.HandleAsync(
            reconcilePayload,
            MessagingTestKit.Delivered(
                InteropTypes.PatientClaimReconciled,
                Party.ForPatient(realCloudPatientId.ToString()),
                MessagingTestKit.ClinicParty(tenantId, clinicId),
                joinReqId,
                reconcilePayload),
            CancellationToken.None);

        var surviving = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == existingPatient.Id);
        surviving.CloudPatientId.Should().Be(realCloudPatientId);
        surviving.ClinicEzId.Should().Be("CE-MARCO-01");

        var stubReloaded = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == stub.Id);
        stubReloaded.IsArchived.Should().BeTrue();
        stubReloaded.ArchiveReason.Should().Be("DuplicateMerged");
        stubReloaded.MergedIntoPatientId.Should().Be(existingPatient.Id);
        stubReloaded.CloudPatientId.Should().BeNull();

        var movedQueue = await db.QueueItems.IgnoreQueryFilters().SingleAsync(q => q.ClinicId == clinicId);
        movedQueue.PatientId.Should().Be(existingPatient.Id);

        // Additional Phase 2 merge check with invoice + consultation + allergy repointing
        var secondDup = MakePatient(clinicId, "PAT-2026-00099", "Marco", "Villanueva");
        secondDup.TenantId = tenantId;
        secondDup.Email = "marco@example.com";
        await db.Patients.AddAsync(secondDup);
        await db.Consultations.AddAsync(new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            PatientId = secondDup.Id,
            PatientName = "Villanueva, Marco",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Uy",
            IsSigned = true
        });
        await db.Invoices.AddAsync(new Invoice
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            InvoiceNumber = "INV-MERGE-1",
            PatientId = secondDup.Id,
            PatientName = "Villanueva, Marco",
            Status = InvoiceStatus.Paid,
            NetAmount = 300,
            AmountPaid = 300,
            BalanceDue = 0
        });
        await db.SaveChangesAsync();

        var mergeResult = await mergeService.MergeAsync(existingPatient.Id, new[] { secondDup.Id }, "Manual dedup");
        mergeResult.RepointedRecordCount.Should().BeGreaterThanOrEqualTo(2);

        (await db.Consultations.IgnoreQueryFilters().SingleAsync(c => c.ClinicId == clinicId)).PatientId.Should().Be(existingPatient.Id);
        (await db.Invoices.IgnoreQueryFilters().SingleAsync(i => i.ClinicId == clinicId)).PatientId.Should().Be(existingPatient.Id);
        var updatedSurvivor = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == existingPatient.Id);
        updatedSurvivor.Email.Should().Be("marco@example.com");
    }
}
