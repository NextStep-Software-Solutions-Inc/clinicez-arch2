using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Exceptions;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Patients.Commands;
using ClinicEz.Clinic.Application.Features.Patients.Queries;
using ClinicEz.Clinic.Application.Features.Queue.Commands;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interoperability;
using ClinicEz.Shared.Workspace;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Queue;

public class QueueDuplicatePreventionIssue407Tests
{
    private readonly IClinicContext _clinicContext;
    private readonly Guid _clinicId = Guid.NewGuid();
    private readonly string _tenantId = "tenant_issue_407";

    public QueueDuplicatePreventionIssue407Tests()
    {
        _clinicContext = Substitute.For<IClinicContext>();
        _clinicContext.ClinicId.Returns(_clinicId);
        _clinicContext.TenantId.Returns(_tenantId);
        _clinicContext.StaffId.Returns(Guid.NewGuid());
    }

    private Patient BuildPatient(
        string code,
        string firstName,
        string lastName,
        Guid? cloudPatientId = null,
        string? clinicEzId = null,
        string contactNumber = "09171234567") =>
        new()
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = code,
            FirstName = firstName,
            LastName = lastName,
            DateOfBirth = new DateOnly(1992, 4, 15),
            ContactNumber = contactNumber,
            CloudPatientId = cloudPatientId,
            ClinicEzId = clinicEzId,
            VerificationStatus = PatientVerificationStatus.Verified,
            CreatedAt = DateTime.UtcNow,
            CreatedBy = "test"
        };

    // =========================================================================
    // 1. CheckInPatientCommand: Cross-chart CloudPatientId conflict guard
    // =========================================================================

    [Fact]
    public async Task CheckIn_WhenSiblingChartWithSameCloudPatientIdHasActiveTicketToday_ThrowsActiveQueueTicketConflictException()
    {
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(context, sieve);
        var apptRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var identity = Substitute.For<IClinicIdentityProvider>();
        var publisher = Substitute.For<IPatientAppointmentPublisher>();

        var sharedCloudId = Guid.NewGuid();
        var chartA = BuildPatient("PAT-2026-00001", "Maria", "Santos", cloudPatientId: sharedCloudId);
        var chartB = BuildPatient("PAT-2026-00002", "Maria", "Santos", cloudPatientId: sharedCloudId);
        await context.Patients.AddRangeAsync(chartA, chartB);

        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        await context.QueueItems.AddAsync(new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            QueueNumber = "Q-009",
            SequenceNumber = 9,
            QueueDate = today,
            PatientId = chartA.Id,
            CloudPatientId = sharedCloudId,
            PatientName = "Santos, Maria",
            Status = QueueStatus.Waiting,
            VisitType = VisitType.RoutineCheckup,
            CheckInTime = DateTime.UtcNow
        });
        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new CheckInPatientCommandHandler(
            queueRepo,
            apptRepo,
            uow,
            _clinicContext,
            identity,
            publisher,
            patientRepository: patientRepo);

        var act = () => handler.Handle(
            new CheckInPatientCommand(
                PatientId: chartB.Id,
                PatientName: "Santos, Maria",
                QueueDate: today,
                AllowDuplicateActive: false),
            CancellationToken.None);

        var ex = await act.Should().ThrowAsync<ActiveQueueTicketConflictException>();
        ex.Which.QueueNumber.Should().Be("Q-009");
        ex.Which.Status.Should().Be(QueueStatus.Waiting.ToString());
    }

    [Fact]
    public async Task CheckIn_WhenSiblingChartHasActiveTicket_AndAllowDuplicateActiveTrue_Succeeds()
    {
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(context, sieve);
        var apptRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var identity = Substitute.For<IClinicIdentityProvider>();
        var publisher = Substitute.For<IPatientAppointmentPublisher>();

        var sharedCloudId = Guid.NewGuid();
        var chartA = BuildPatient("PAT-2026-00001", "Maria", "Santos", cloudPatientId: sharedCloudId);
        var chartB = BuildPatient("PAT-2026-00002", "Maria", "Santos", cloudPatientId: sharedCloudId);
        await context.Patients.AddRangeAsync(chartA, chartB);

        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        await context.QueueItems.AddAsync(new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            QueueNumber = "Q-009",
            SequenceNumber = 9,
            QueueDate = today,
            PatientId = chartA.Id,
            CloudPatientId = sharedCloudId,
            PatientName = "Santos, Maria",
            Status = QueueStatus.Waiting,
            VisitType = VisitType.RoutineCheckup,
            CheckInTime = DateTime.UtcNow
        });
        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new CheckInPatientCommandHandler(
            queueRepo,
            apptRepo,
            uow,
            _clinicContext,
            identity,
            publisher,
            patientRepository: patientRepo);

        var result = await handler.Handle(
            new CheckInPatientCommand(
                PatientId: chartB.Id,
                PatientName: "Santos, Maria",
                QueueDate: today,
                AllowDuplicateActive: true),
            CancellationToken.None);

        result.QueueNumber.Should().Be("Q-010");
    }

    [Fact]
    public async Task CheckIn_WhenSiblingChartHasOnlyTerminalTicketToday_DoesNotConflict()
    {
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(context, sieve);
        var apptRepo = TestDbHelper.CreateRepository<Appointment>(context, sieve);
        var identity = Substitute.For<IClinicIdentityProvider>();
        var publisher = Substitute.For<IPatientAppointmentPublisher>();

        var sharedCloudId = Guid.NewGuid();
        var chartA = BuildPatient("PAT-2026-00001", "Maria", "Santos", cloudPatientId: sharedCloudId);
        var chartB = BuildPatient("PAT-2026-00002", "Maria", "Santos", cloudPatientId: sharedCloudId);
        await context.Patients.AddRangeAsync(chartA, chartB);

        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        await context.QueueItems.AddAsync(new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            QueueNumber = "Q-009",
            SequenceNumber = 9,
            QueueDate = today,
            PatientId = chartA.Id,
            CloudPatientId = sharedCloudId,
            PatientName = "Santos, Maria",
            Status = QueueStatus.Completed,
            VisitType = VisitType.RoutineCheckup,
            CheckInTime = DateTime.UtcNow.AddHours(-2)
        });
        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new CheckInPatientCommandHandler(
            queueRepo,
            apptRepo,
            uow,
            _clinicContext,
            identity,
            publisher,
            patientRepository: patientRepo);

        var result = await handler.Handle(
            new CheckInPatientCommand(
                PatientId: chartB.Id,
                PatientName: "Santos, Maria",
                QueueDate: today),
            CancellationToken.None);

        result.QueueNumber.Should().Be("Q-010");
    }

    // =========================================================================
    // 2. RegisterClinicPatientCommand: SendToTriage active-ticket guard
    // =========================================================================

    [Fact]
    public async Task RegisterWithSendToTriage_WhenCloudPatientIdHasActiveTicketToday_ThrowsConflictAndDoesNotPersist()
    {
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(context, sieve);

        var sharedCloudId = Guid.NewGuid();
        var existingChart = BuildPatient("PAT-2026-00001", "Juan", "Dela Cruz", cloudPatientId: sharedCloudId);
        await context.Patients.AddAsync(existingChart);

        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        await context.QueueItems.AddAsync(new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            QueueNumber = "Q-005",
            SequenceNumber = 5,
            QueueDate = today,
            PatientId = existingChart.Id,
            CloudPatientId = sharedCloudId,
            PatientName = "Dela Cruz, Juan",
            Status = QueueStatus.Triaged,
            VisitType = VisitType.RoutineCheckup,
            CheckInTime = DateTime.UtcNow
        });
        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new RegisterClinicPatientCommandHandler(patientRepo, uow, _clinicContext, queueRepo: queueRepo);

        var act = () => handler.Handle(
            new RegisterClinicPatientCommand(
                FirstName: "Juan",
                LastName: "Dela Cruz",
                MiddleName: null,
                Suffix: null,
                DateOfBirth: new DateOnly(1992, 4, 15),
                Sex: "Male",
                CivilStatus: null,
                ContactNumber: "09171234567",
                Email: null,
                AddressLine: null,
                Barangay: null,
                City: null,
                Province: null,
                EmergencyContactName: null,
                EmergencyContactPhone: null,
                EmergencyContactRelationship: null,
                PhilHealthNumber: null,
                SeniorCitizenId: null,
                PwdId: null,
                BloodType: null,
                Allergies: null,
                ChronicConditions: null,
                Alerts: null,
                CloudPatientId: sharedCloudId,
                SendToTriage: true,
                QueueDate: today),
            CancellationToken.None);

        var ex = await act.Should().ThrowAsync<ActiveQueueTicketConflictException>();
        ex.Which.QueueNumber.Should().Be("Q-005");

        (await context.Patients.IgnoreQueryFilters().CountAsync()).Should().Be(1);
        (await context.QueueItems.IgnoreQueryFilters().CountAsync()).Should().Be(1);
    }

    // =========================================================================
    // 3. PatientShareSnapshotHandler: Reuse active ticket, local date, concurrency
    // =========================================================================

    [Fact]
    public async Task ShareSnapshot_WithAddToQueue_ReusesExistingActiveTicketToday()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinic = MessagingTestKit.SeedClinic(db, _clinicId, _tenantId);
        clinic.TimeZoneId = "Asia/Manila";

        var cloudId = Guid.NewGuid();
        var patient = BuildPatient("PAT-2026-00010", "Elena", "Reyes", cloudPatientId: cloudId, clinicEzId: "CEZ-9001");
        db.Patients.Add(patient);

        var tz = ClinicTimeZoneResolver.ResolveTimeZone("Asia/Manila");
        var localToday = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, tz));
        var existingQueueItem = new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            QueueNumber = "Q-009",
            SequenceNumber = 9,
            QueueDate = localToday,
            PatientId = patient.Id,
            CloudPatientId = cloudId,
            PatientName = "Elena Reyes",
            Priority = QueuePriority.Routine,
            Status = QueueStatus.Waiting,
            VisitType = VisitType.RoutineCheckup,
            CheckInTime = DateTime.UtcNow.AddMinutes(-15)
        };
        db.QueueItems.Add(existingQueueItem);

        var import = new ShareImport
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            AddToQueue = true,
            ChiefComplaint = "Follow-up"
        };
        db.ShareImports.Add(import);
        await db.SaveChangesAsync();

        var handler = new PatientShareSnapshotHandler(
            db,
            MessagingTestKit.Recipient(db),
            NullLogger<PatientShareSnapshotHandler>.Instance);

        var payload = new PatientShareSnapshotPayload
        {
            Granted = true,
            GrantId = Guid.NewGuid(),
            PatientId = cloudId,
            ClinicEzId = "CEZ-9001",
            Scopes = SharingScopes.Demographics,
            ExpiresAtUtc = DateTime.UtcNow.AddHours(1),
            IsRefresh = true,
            Demographics = new ShareDemographicsDto
            {
                FirstName = "Elena",
                LastName = "Reyes",
                FullName = "Elena Reyes",
                DateOfBirth = "1992-04-15",
                Sex = "Female",
                MobileNumber = "09171234567"
            },
            Items = new List<ShareItemDto>()
        };

        await handler.HandleAsync(
            payload,
            MessagingTestKit.Delivered(
                InteropTypes.PatientShareSnapshot,
                Party.ForPatient(cloudId.ToString()),
                MessagingTestKit.ClinicParty(_tenantId, _clinicId),
                import.Id,
                payload),
            CancellationToken.None);

        var savedImport = await db.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == import.Id);
        savedImport.Status.Should().Be(ShareImportStatus.Imported);
        savedImport.QueueItemId.Should().Be(existingQueueItem.Id);
        savedImport.QueueNumber.Should().Be("Q-009");

        (await db.QueueItems.IgnoreQueryFilters().CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task ShareSnapshot_WithAddToQueue_ReusesActiveTicketOnSiblingChartWithSameCloudPatientId()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinic = MessagingTestKit.SeedClinic(db, _clinicId, _tenantId);
        clinic.TimeZoneId = "Asia/Manila";

        var cloudId = Guid.NewGuid();
        var chartA = BuildPatient("PAT-2026-00011", "Carlos", "Mendoza", cloudPatientId: cloudId, clinicEzId: null);
        var chartB = BuildPatient("PAT-2026-00012", "Carlos", "Mendoza", cloudPatientId: cloudId, clinicEzId: "CEZ-9002");
        db.Patients.AddRange(chartA, chartB);

        var tz = ClinicTimeZoneResolver.ResolveTimeZone("Asia/Manila");
        var localToday = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, tz));
        var activeOnChartA = new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            QueueNumber = "Q-004",
            SequenceNumber = 4,
            QueueDate = localToday,
            PatientId = chartA.Id,
            CloudPatientId = null,
            PatientName = "Carlos Mendoza",
            Priority = QueuePriority.Routine,
            Status = QueueStatus.InConsultation,
            VisitType = VisitType.RoutineCheckup,
            CheckInTime = DateTime.UtcNow.AddMinutes(-20)
        };
        db.QueueItems.Add(activeOnChartA);

        var import = new ShareImport
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            AddToQueue = true
        };
        db.ShareImports.Add(import);
        await db.SaveChangesAsync();

        var handler = new PatientShareSnapshotHandler(
            db,
            MessagingTestKit.Recipient(db),
            NullLogger<PatientShareSnapshotHandler>.Instance);

        var payload = new PatientShareSnapshotPayload
        {
            Granted = true,
            GrantId = Guid.NewGuid(),
            PatientId = cloudId,
            ClinicEzId = "CEZ-9002",
            Scopes = SharingScopes.Demographics,
            ExpiresAtUtc = DateTime.UtcNow.AddHours(1),
            Demographics = new ShareDemographicsDto
            {
                FirstName = "Carlos",
                LastName = "Mendoza",
                FullName = "Carlos Mendoza",
                DateOfBirth = "1992-04-15",
                Sex = "Male",
                MobileNumber = "09171234567"
            },
            Items = new List<ShareItemDto>()
        };

        await handler.HandleAsync(
            payload,
            MessagingTestKit.Delivered(
                InteropTypes.PatientShareSnapshot,
                Party.ForPatient(cloudId.ToString()),
                MessagingTestKit.ClinicParty(_tenantId, _clinicId),
                import.Id,
                payload),
            CancellationToken.None);

        var savedImport = await db.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == import.Id);
        savedImport.PatientId.Should().Be(chartB.Id);
        savedImport.QueueItemId.Should().Be(activeOnChartA.Id);
        savedImport.QueueNumber.Should().Be("Q-004");
        (await db.QueueItems.IgnoreQueryFilters().CountAsync()).Should().Be(1);
    }

    [Fact]
    public async Task ShareSnapshot_WithAddToQueue_UsesClinicLocalQueueDateFromTimeZone()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinic = MessagingTestKit.SeedClinic(db, _clinicId, _tenantId);
        // Pick a timezone guaranteed to differ in calendar date from UTC at some hours, or verify exact TimeZoneInfo conversion
        const string tzId = "Pacific/Kiritimati";
        clinic.TimeZoneId = tzId;
        var expectedLocalDate = DateOnly.FromDateTime(
            TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, ClinicTimeZoneResolver.ResolveTimeZone(tzId)));

        var import = new ShareImport
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            AddToQueue = true
        };
        db.ShareImports.Add(import);
        await db.SaveChangesAsync();

        var cloudId = Guid.NewGuid();
        var handler = new PatientShareSnapshotHandler(
            db,
            MessagingTestKit.Recipient(db),
            NullLogger<PatientShareSnapshotHandler>.Instance);

        var payload = new PatientShareSnapshotPayload
        {
            Granted = true,
            GrantId = Guid.NewGuid(),
            PatientId = cloudId,
            ClinicEzId = "CEZ-TZ01",
            Scopes = SharingScopes.Demographics,
            ExpiresAtUtc = DateTime.UtcNow.AddHours(1),
            Demographics = new ShareDemographicsDto
            {
                FirstName = "Lina",
                LastName = "Cruz",
                FullName = "Lina Cruz",
                DateOfBirth = "1990-01-10",
                Sex = "Female"
            },
            Items = new List<ShareItemDto>()
        };

        await handler.HandleAsync(
            payload,
            MessagingTestKit.Delivered(
                InteropTypes.PatientShareSnapshot,
                Party.ForPatient(cloudId.ToString()),
                MessagingTestKit.ClinicParty(_tenantId, _clinicId),
                import.Id,
                payload),
            CancellationToken.None);

        var queued = await db.QueueItems.IgnoreQueryFilters().SingleAsync();
        queued.QueueDate.Should().Be(expectedLocalDate);
    }

    [Fact]
    public async Task ShareSnapshot_ConcurrentImportsForSamePatient_SerializesViaConcurrencyGateWithoutDuplicateTicket()
    {
        var dbName = $"ClinicEz_ShareConcurrency_{Guid.NewGuid()}";
        var cloudId = Guid.NewGuid();

        using (var seedDb = MessagingTestKit.CreateDbContext())
        {
            // Use shared database name across contexts
            var ctxTuple = TestDbHelper.CreateSharedTestContext(dbName, _clinicContext);
            var clinic = MessagingTestKit.SeedClinic(ctxTuple.Context, _clinicId, _tenantId);
            clinic.TimeZoneId = "Asia/Manila";
            var existingPatient = BuildPatient("PAT-2026-00050", "Rosa", "Bautista", cloudPatientId: cloudId, clinicEzId: "CEZ-5050");
            ctxTuple.Context.Patients.Add(existingPatient);
            var import1 = new ShareImport { Id = Guid.NewGuid(), TenantId = _tenantId, ClinicId = _clinicId, AddToQueue = true };
            var import2 = new ShareImport { Id = Guid.NewGuid(), TenantId = _tenantId, ClinicId = _clinicId, AddToQueue = true };
            ctxTuple.Context.ShareImports.AddRange(import1, import2);
            await ctxTuple.Context.SaveChangesAsync();

            var ctx1 = TestDbHelper.CreateSharedTestContext(dbName, _clinicContext).Context;
            var ctx2 = TestDbHelper.CreateSharedTestContext(dbName, _clinicContext).Context;

            var payload = new PatientShareSnapshotPayload
            {
                Granted = true,
                GrantId = Guid.NewGuid(),
                PatientId = cloudId,
                ClinicEzId = "CEZ-5050",
                Scopes = SharingScopes.Demographics,
                ExpiresAtUtc = DateTime.UtcNow.AddHours(1),
                Demographics = new ShareDemographicsDto
                {
                    FirstName = "Rosa",
                    LastName = "Bautista",
                    FullName = "Rosa Bautista",
                    DateOfBirth = "1992-04-15",
                    Sex = "Female"
                },
                Items = new List<ShareItemDto>()
            };

            var h1 = new PatientShareSnapshotHandler(ctx1, MessagingTestKit.Recipient(ctx1), NullLogger<PatientShareSnapshotHandler>.Instance);
            var h2 = new PatientShareSnapshotHandler(ctx2, MessagingTestKit.Recipient(ctx2), NullLogger<PatientShareSnapshotHandler>.Instance);

            await Task.WhenAll(
                h1.HandleAsync(payload, MessagingTestKit.Delivered(InteropTypes.PatientShareSnapshot, Party.ForPatient(cloudId.ToString()), MessagingTestKit.ClinicParty(_tenantId, _clinicId), import1.Id, payload), CancellationToken.None),
                h2.HandleAsync(payload, MessagingTestKit.Delivered(InteropTypes.PatientShareSnapshot, Party.ForPatient(cloudId.ToString()), MessagingTestKit.ClinicParty(_tenantId, _clinicId), import2.Id, payload), CancellationToken.None));

            var verifyCtx = TestDbHelper.CreateSharedTestContext(dbName, _clinicContext).Context;
            var tickets = await verifyCtx.QueueItems.IgnoreQueryFilters().Where(q => q.ClinicId == _clinicId).ToListAsync();
            tickets.Should().ContainSingle("concurrent share imports for the same patient must produce/reuse exactly one active ticket");

            var saved1 = await verifyCtx.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == import1.Id);
            var saved2 = await verifyCtx.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == import2.Id);
            saved1.QueueItemId.Should().Be(tickets[0].Id);
            saved2.QueueItemId.Should().Be(tickets[0].Id);
            saved1.QueueNumber.Should().Be("Q-001");
            saved2.QueueNumber.Should().Be("Q-001");
        }
    }

    // =========================================================================
    // 4. CheckPatientDuplicatesQuery: Active queue ticket enrichment
    // =========================================================================

    [Fact]
    public async Task CheckPatientDuplicates_EnrichesMatchedCardsWithActiveQueueTicketToday()
    {
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(context, sieve);

        var sharedCloudId = Guid.NewGuid();
        var activePatient = BuildPatient("PAT-2026-00101", "Ana", "Villanueva", cloudPatientId: sharedCloudId, contactNumber: "09175550101");
        var terminalPatient = BuildPatient("PAT-2026-00102", "Ana", "Villanueva", cloudPatientId: null, contactNumber: "09175550102");
        await context.Patients.AddRangeAsync(activePatient, terminalPatient);

        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        await context.QueueItems.AddRangeAsync(
            new QueueItem
            {
                Id = Guid.NewGuid(),
                TenantId = _tenantId,
                ClinicId = _clinicId,
                QueueNumber = "Q-009",
                SequenceNumber = 9,
                QueueDate = today,
                PatientId = activePatient.Id,
                CloudPatientId = sharedCloudId,
                PatientName = "Villanueva, Ana",
                Status = QueueStatus.Waiting,
                VisitType = VisitType.RoutineCheckup,
                CheckInTime = DateTime.UtcNow
            },
            new QueueItem
            {
                Id = Guid.NewGuid(),
                TenantId = _tenantId,
                ClinicId = _clinicId,
                QueueNumber = "Q-002",
                SequenceNumber = 2,
                QueueDate = today,
                PatientId = terminalPatient.Id,
                PatientName = "Villanueva, Ana",
                Status = QueueStatus.Completed,
                VisitType = VisitType.RoutineCheckup,
                CheckInTime = DateTime.UtcNow.AddHours(-3)
            });
        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new CheckPatientDuplicatesQueryHandler(patientRepo, queueRepo, clinicContext: _clinicContext);

        var result = await handler.Handle(
            new CheckPatientDuplicatesQuery(
                FirstName: "Ana",
                LastName: "Villanueva",
                DateOfBirth: new DateOnly(1992, 4, 15)),
            CancellationToken.None);

        result.HasDuplicates.Should().BeTrue();
        result.Matches.Should().HaveCount(2);

        var activeMatch = result.Matches.Single(m => m.PatientId == activePatient.Id);
        activeMatch.ActiveQueueTicket.Should().Be("Q-009");
        activeMatch.ActiveQueueStatus.Should().Be("Waiting");

        var terminalMatch = result.Matches.Single(m => m.PatientId == terminalPatient.Id);
        terminalMatch.ActiveQueueTicket.Should().BeNull();
        terminalMatch.ActiveQueueStatus.Should().BeNull();
    }

    // =========================================================================
    // 5. PatientJoinRequestedHandler: Local date + active ticket reuse
    // =========================================================================

    [Fact]
    public async Task PatientJoinRequested_WhenClinicTimeZoneConfigured_UsesLocalDateAndAllocatesNextSequenceViaGate()
    {
        using var db = MessagingTestKit.CreateDbContext();
        const string tzId = "Pacific/Kiritimati";
        var clinic = MessagingTestKit.SeedClinic(db, _clinicId, _tenantId);
        clinic.FacilitySlug = "main-clinic";
        clinic.IsJoinEnabled = true;
        clinic.JoinCode = "JOIN2026";
        clinic.TimeZoneId = tzId;

        var expectedLocalDate = DateOnly.FromDateTime(
            TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, ClinicTimeZoneResolver.ResolveTimeZone(tzId)));

        var joinRequestId = Guid.NewGuid();
        var existingPatient = BuildPatient("PAT-2026-00200", "Liza", "Mabini", cloudPatientId: joinRequestId);
        db.Patients.Add(existingPatient);
        db.QueueItems.Add(new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            QueueNumber = "Q-007",
            SequenceNumber = 7,
            QueueDate = expectedLocalDate,
            PatientId = existingPatient.Id,
            CloudPatientId = joinRequestId,
            PatientName = "Mabini, Liza",
            Status = QueueStatus.Waiting,
            VisitType = VisitType.RoutineCheckup,
            CheckInTime = DateTime.UtcNow.AddMinutes(-10)
        });
        await db.SaveChangesAsync();

        var newCorrelationId = Guid.NewGuid();
        var payload = new PatientJoinRequestedPayload
        {
            JoinRequestId = newCorrelationId,
            TenantSlug = "test-tenant",
            FacilitySlug = "main-clinic",
            JoinCode = "JOIN2026",
            FirstName = "Liza",
            LastName = "Mabini",
            DateOfBirth = new DateOnly(1992, 4, 15),
            Sex = "Female",
            ContactNumber = "09171234567"
        };

        var handler = new PatientJoinRequestedHandler(
            db,
            MessagingTestKit.Recipient(db),
            NullLogger<PatientJoinRequestedHandler>.Instance);

        await handler.HandleAsync(
            payload,
            MessagingTestKit.Delivered(
                InteropTypes.PatientJoinRequested,
                Party.Portal,
                MessagingTestKit.ClinicParty(_tenantId, _clinicId),
                newCorrelationId,
                payload),
            CancellationToken.None);

        var createdQueueItems = await db.QueueItems.IgnoreQueryFilters()
            .Where(q => q.ClinicId == _clinicId && q.QueueDate == expectedLocalDate)
            .ToListAsync();
        createdQueueItems.Should().HaveCount(2); // New quarantined patient gets Q-008 via QueueSeriesHelper on local date
        createdQueueItems.Select(q => q.QueueNumber).Should().BeEquivalentTo(["Q-007", "Q-008"]);
    }
}
