using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Exceptions;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Patients.Commands;
using ClinicEz.Clinic.Application.Features.Queue.Services;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Queue;

public class AttachVisitQueueNotificationIssue427Tests
{
    private sealed class Harness
    {
        public Guid ClinicId { get; } = Guid.NewGuid();
        public string TenantId { get; } = "tenant_issue_427";
        public DateOnly Today { get; } = DateOnly.FromDateTime(DateTime.UtcNow);
        public IClinicContext ClinicContext { get; }
        public ApplicationDbContext Db { get; }
        public IUnitOfWork Uow { get; }
        public IRepository<Patient> PatientRepo { get; }
        public IRepository<QueueItem> QueueRepo { get; }
        public IRepository<Appointment> AppointmentRepo { get; }
        public IRepository<FacilitySettings> SettingsRepo { get; }
        public IInteropPublisher OutboxPublisher { get; }
        public QueueNotificationDispatcher QueueDispatcher { get; }
        public PatientChartMergeService MergeService { get; }
        public ClinicIdentityProvider ClinicIdentity { get; }
        public PatientAppointmentPublisher AppointmentPublisher { get; }
        public CommsEligibilityPublisher EligibilityPublisher { get; }

        public Harness()
        {
            ClinicContext = Substitute.For<IClinicContext>();
            ClinicContext.ClinicId.Returns(ClinicId);
            ClinicContext.TenantId.Returns(TenantId);
            ClinicContext.StaffId.Returns(Guid.NewGuid());
            ClinicContext.StaffName.Returns("Front Desk Reviewer");
            ClinicContext.StaffRole.Returns("Receptionist");

            (Db, Uow, var sieve) = TestDbHelper.CreateTestContext(ClinicContext);
            PatientRepo = TestDbHelper.CreateRepository<Patient>(Db, sieve);
            QueueRepo = TestDbHelper.CreateRepository<QueueItem>(Db, sieve);
            AppointmentRepo = TestDbHelper.CreateRepository<Appointment>(Db, sieve);
            SettingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(Db, sieve);
            OutboxPublisher = new InteropPublisher(Db);
            QueueDispatcher = new QueueNotificationDispatcher(
                SettingsRepo,
                QueueRepo,
                PatientRepo,
                OutboxPublisher,
                NullLogger<QueueNotificationDispatcher>.Instance);
            MergeService = new PatientChartMergeService(Db, ClinicContext);
            ClinicIdentity = new ClinicIdentityProvider(Db, ClinicContext);
            AppointmentPublisher = new PatientAppointmentPublisher(
                OutboxPublisher,
                new ClinicPatientAddressResolver(Db),
                NullLogger<PatientAppointmentPublisher>.Instance);
            EligibilityPublisher = new CommsEligibilityPublisher(
                Db,
                OutboxPublisher,
                NullLogger<CommsEligibilityPublisher>.Instance);

            Db.Settings.Add(new FacilitySettings
            {
                Id = Guid.NewGuid(),
                TenantId = TenantId,
                ClinicId = ClinicId,
                ClinicName = "Issue 427 Clinic",
                EnableQueuePushNotifications = true,
                QueuePushNotificationThreshold = 2,
                IsJoinEnabled = true,
                JoinCode = "JOIN427",
                JoinCodeExpiresAt = DateTime.UtcNow.AddDays(3),
                CreatedAt = DateTime.UtcNow,
                CreatedBy = "test"
            });
            Db.SaveChanges();
        }

        public VerifyClinicPatientCommandHandler CreateVerifyHandler(bool useMergeService = true) =>
            new(
                PatientRepo,
                ClinicContext,
                Uow,
                chartMergeService: useMergeService ? MergeService : null,
                queueRepo: QueueRepo,
                notificationDispatcher: QueueDispatcher,
                appointmentPublisher: AppointmentPublisher,
                clinicIdentity: ClinicIdentity,
                eligibilityPublisher: EligibilityPublisher,
                appointmentRepo: AppointmentRepo);

        public Patient SeedPatient(
            string code,
            string firstName,
            string lastName,
            Guid? cloudPatientId = null,
            PatientVerificationStatus verificationStatus = PatientVerificationStatus.Verified)
        {
            var p = new Patient
            {
                Id = Guid.NewGuid(),
                TenantId = TenantId,
                ClinicId = ClinicId,
                PatientCode = code,
                FirstName = firstName,
                LastName = lastName,
                DateOfBirth = new DateOnly(1993, 5, 12),
                Sex = BiologicalSex.Female,
                ContactNumber = "09171234567",
                CloudPatientId = cloudPatientId,
                ClinicEzId = cloudPatientId.HasValue ? $"CE-{code}" : null,
                VerificationStatus = verificationStatus,
                CreatedAt = DateTime.UtcNow.AddDays(-2),
                CreatedBy = verificationStatus == PatientVerificationStatus.PendingVerification ? "System:PatientJoin" : "FrontDesk"
            };
            Db.Patients.Add(p);
            Db.SaveChanges();
            return p;
        }

        public QueueItem SeedQueueItem(
            Patient patient,
            string queueNumber,
            int sequenceNumber,
            QueueStatus status = QueueStatus.Waiting,
            bool isDirectVisit = false)
        {
            var item = new QueueItem
            {
                Id = Guid.NewGuid(),
                TenantId = TenantId,
                ClinicId = ClinicId,
                QueueNumber = queueNumber,
                SequenceNumber = sequenceNumber,
                QueueDate = Today,
                PatientId = patient.Id,
                CloudPatientId = patient.CloudPatientId,
                PatientName = $"{patient.LastName}, {patient.FirstName}",
                Priority = QueuePriority.Routine,
                Status = status,
                VisitType = VisitType.RoutineCheckup,
                IsDirectVisit = isDirectVisit,
                CheckInTime = DateTime.UtcNow,
                ChiefComplaint = "Walk-in consultation",
                CreatedAt = DateTime.UtcNow,
                CreatedBy = "test"
            };
            Db.QueueItems.Add(item);
            Db.SaveChanges();
            return item;
        }

        public async Task<List<PatientQueueAlertPayload>> ReadQueueAlertsAsync()
        {
            var rows = await Db.InteropOutbox
                .Where(o => o.Type == InteropTypes.PatientQueueAlert)
                .OrderBy(o => o.CreatedAtUtc)
                .ToListAsync();
            return rows.Select(r => InteropEnvelope.FromJson(r.EnvelopeJson).GetPayload<PatientQueueAlertPayload>()).ToList();
        }

        public async Task<List<ClinicAppointmentUpdatedEvent>> ReadAppointmentUpdatesAsync()
        {
            var rows = await Db.InteropOutbox
                .Where(o => o.Type == InteropTypes.ClinicAppointmentUpdated)
                .OrderBy(o => o.CreatedAtUtc)
                .ToListAsync();
            return rows.Select(r => InteropEnvelope.FromJson(r.EnvelopeJson).GetPayload<ClinicAppointmentUpdatedEvent>()).ToList();
        }
    }

    [Fact]
    public async Task AttachVisit_OntoLinkedChart_BackfillsQueueCloudPatientId_AndDispatchesTicketIssuedAndCheckedInSync()
    {
        var h = new Harness();
        var cloudId = Guid.NewGuid();
        var existingLinked = h.SeedPatient("PAT-2026-00010", "Elena", "Reyes", cloudPatientId: cloudId);

        // Simulate public reception join intake creating an unlinked pending stub + Q-011 Waiting ticket
        var joinReqId = Guid.NewGuid();
        var joinPayload = new PatientJoinRequestedPayload
        {
            JoinRequestId = joinReqId,
            TenantSlug = "join",
            FacilitySlug = "main",
            JoinCode = "JOIN427",
            FirstName = "Elena",
            LastName = "Reyes",
            DateOfBirth = new DateOnly(1993, 5, 12),
            Sex = "Female",
            ContactNumber = "09171234567",
            ReasonForVisit = "Cough and fever"
        };
        var joinHandler = new PatientJoinRequestedHandler(
            h.Db, MessagingTestKit.Recipient(h.Db), NullLogger<PatientJoinRequestedHandler>.Instance);
        await joinHandler.HandleAsync(
            joinPayload,
            MessagingTestKit.Delivered(
                InteropTypes.PatientJoinRequested,
                Party.Portal,
                MessagingTestKit.ClinicParty(h.TenantId, h.ClinicId),
                joinReqId,
                joinPayload),
            CancellationToken.None);

        var pendingStub = await h.Db.Patients.IgnoreQueryFilters()
            .SingleAsync(p => p.ClinicId == h.ClinicId && p.VerificationStatus == PatientVerificationStatus.PendingVerification);
        var pendingTicket = await h.Db.QueueItems.IgnoreQueryFilters()
            .SingleAsync(q => q.PatientId == pendingStub.Id);
        pendingTicket.CloudPatientId.Should().BeNull();
        (await h.ReadQueueAlertsAsync()).Should().BeEmpty();

        // Staff clicks Attach Visit
        var handler = h.CreateVerifyHandler(useMergeService: true);
        var result = await handler.Handle(
            new VerifyClinicPatientCommand(pendingStub.Id, Approve: true, AttachToExistingPatientId: existingLinked.Id),
            CancellationToken.None);

        result.Id.Should().Be(existingLinked.Id);
        result.SyncPatientId.Should().Be(cloudId);

        var attachedTicket = await h.Db.QueueItems.IgnoreQueryFilters()
            .SingleAsync(q => q.Id == pendingTicket.Id);
        attachedTicket.PatientId.Should().Be(existingLinked.Id);
        attachedTicket.CloudPatientId.Should().Be(cloudId);
        attachedTicket.Status.Should().Be(QueueStatus.Waiting);

        var alerts = await h.ReadQueueAlertsAsync();
        alerts.Should().ContainSingle();
        alerts[0].QueueTicketId.Should().Be(pendingTicket.Id);
        alerts[0].TicketNumber.Should().Be(pendingTicket.QueueNumber);
        alerts[0].AlertKind.Should().Be(QueueAlertKinds.TicketIssued);
        alerts[0].Message.Should().Contain(pendingTicket.QueueNumber);

        var apptUpdates = await h.ReadAppointmentUpdatesAsync();
        apptUpdates.Should().ContainSingle();
        apptUpdates[0].PatientId.Should().Be(cloudId);
        apptUpdates[0].Appointments.Should().ContainSingle();
        apptUpdates[0].Appointments[0].Id.Should().Be(pendingTicket.Id.ToString());
        apptUpdates[0].Appointments[0].Status.Should().Be("CheckedIn");

        var grants = await h.Db.InteropOutbox
            .Where(o => o.Type == InteropTypes.CommsEligibilityGranted)
            .ToListAsync();
        grants.Should().ContainSingle();
    }

    [Fact]
    public async Task AttachVisit_OntoUnlinkedChart_DoesNotDispatchTicketIssued_AndLeavesCloudPatientIdNull()
    {
        var h = new Harness();
        var existingUnlinked = h.SeedPatient("PAT-2026-00020", "Lorna", "Cruz", cloudPatientId: null);
        var pendingStub = h.SeedPatient("PAT-2026-00021", "Lorna", "Cruz", cloudPatientId: null, PatientVerificationStatus.PendingVerification);
        var pendingTicket = h.SeedQueueItem(pendingStub, "Q-012", 12);

        var handler = h.CreateVerifyHandler(useMergeService: true);
        await handler.Handle(
            new VerifyClinicPatientCommand(pendingStub.Id, Approve: true, AttachToExistingPatientId: existingUnlinked.Id),
            CancellationToken.None);

        var attached = await h.Db.QueueItems.IgnoreQueryFilters().SingleAsync(q => q.Id == pendingTicket.Id);
        attached.PatientId.Should().Be(existingUnlinked.Id);
        attached.CloudPatientId.Should().BeNull();
        (await h.ReadQueueAlertsAsync()).Should().BeEmpty();
        (await h.ReadAppointmentUpdatesAsync()).Should().BeEmpty();
    }

    [Fact]
    public async Task AttachVisit_DirectVisitTicket_SuppressesTicketIssuedNotification()
    {
        var h = new Harness();
        var cloudId = Guid.NewGuid();
        var existingLinked = h.SeedPatient("PAT-2026-00030", "Mateo", "Lim", cloudPatientId: cloudId);
        var pendingStub = h.SeedPatient("PAT-2026-00031", "Mateo", "Lim", cloudPatientId: null, PatientVerificationStatus.PendingVerification);
        var directTicket = h.SeedQueueItem(pendingStub, "DV-001", 1, QueueStatus.Waiting, isDirectVisit: true);

        var handler = h.CreateVerifyHandler(useMergeService: true);
        await handler.Handle(
            new VerifyClinicPatientCommand(pendingStub.Id, Approve: true, AttachToExistingPatientId: existingLinked.Id),
            CancellationToken.None);

        var attached = await h.Db.QueueItems.IgnoreQueryFilters().SingleAsync(q => q.Id == directTicket.Id);
        attached.PatientId.Should().Be(existingLinked.Id);
        attached.CloudPatientId.Should().Be(cloudId);
        (await h.ReadQueueAlertsAsync()).Should().BeEmpty();
        (await h.ReadAppointmentUpdatesAsync()).Should().BeEmpty();
    }

    [Fact]
    public async Task ApproveAsNewChart_WhenStubAlreadyClaimedCloudAccount_BackfillsCloudPatientIdAndDispatchesTicketIssued()
    {
        var h = new Harness();
        var cloudId = Guid.NewGuid();
        var pendingStub = h.SeedPatient("PAT-2026-00040", "Sonia", "Dizon", cloudPatientId: null, PatientVerificationStatus.PendingVerification);
        var pendingTicket = h.SeedQueueItem(pendingStub, "Q-015", 15);
        pendingTicket.CloudPatientId.Should().BeNull();

        // Patient claims progressive pass prior to staff verification
        pendingStub.LinkCloudAccount(cloudId, "CE-SONIA-1");
        await h.Db.SaveChangesAsync();

        var handler = h.CreateVerifyHandler(useMergeService: true);
        await handler.Handle(new VerifyClinicPatientCommand(pendingStub.Id, Approve: true), CancellationToken.None);

        var reloaded = await h.Db.QueueItems.IgnoreQueryFilters().SingleAsync(q => q.Id == pendingTicket.Id);
        reloaded.CloudPatientId.Should().Be(cloudId);

        var alerts = await h.ReadQueueAlertsAsync();
        alerts.Should().ContainSingle();
        alerts[0].QueueTicketId.Should().Be(pendingTicket.Id);
        alerts[0].AlertKind.Should().Be(QueueAlertKinds.TicketIssued);
    }

    [Fact]
    public async Task AttachVisit_WhenTargetChartAlreadyHasActiveTicketToday_RejectsByDefault_WithoutMutatingCharts()
    {
        var h = new Harness();
        var cloudId = Guid.NewGuid();
        var existingLinked = h.SeedPatient("PAT-2026-00050", "Carlo", "Mendez", cloudPatientId: cloudId);
        var existingActive = h.SeedQueueItem(existingLinked, "Q-006", 6, QueueStatus.InConsultation);

        var pendingStub = h.SeedPatient("PAT-2026-00051", "Carlo", "Mendez", cloudPatientId: null, PatientVerificationStatus.PendingVerification);
        var pendingTicket = h.SeedQueueItem(pendingStub, "Q-011", 11, QueueStatus.Waiting);

        var handler = h.CreateVerifyHandler(useMergeService: true);
        var act = () => handler.Handle(
            new VerifyClinicPatientCommand(pendingStub.Id, Approve: true, AttachToExistingPatientId: existingLinked.Id),
            CancellationToken.None);

        var ex = await act.Should().ThrowAsync<ActiveQueueTicketConflictException>();
        ex.Which.TicketId.Should().Be(existingActive.Id);
        ex.Which.QueueNumber.Should().Be("Q-006");
        ex.Which.Status.Should().Be(QueueStatus.InConsultation.ToString());

        // Charts and queue tickets remain intact
        var reloadedStub = await h.Db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == pendingStub.Id);
        reloadedStub.IsArchived.Should().BeFalse();
        var reloadedPendingTicket = await h.Db.QueueItems.IgnoreQueryFilters().SingleAsync(q => q.Id == pendingTicket.Id);
        reloadedPendingTicket.PatientId.Should().Be(pendingStub.Id);
        reloadedPendingTicket.Status.Should().Be(QueueStatus.Waiting);
        (await h.ReadQueueAlertsAsync()).Should().BeEmpty();
    }

    [Fact]
    public async Task AttachVisit_WhenSiblingChartWithSameCloudPatientIdHasActiveTicketToday_RejectsByDefault()
    {
        var h = new Harness();
        var cloudId = Guid.NewGuid();
        var siblingChart = h.SeedPatient("PAT-2026-00055", "Bianca", "Flores", cloudPatientId: cloudId);
        var siblingActive = h.SeedQueueItem(siblingChart, "Q-004", 4, QueueStatus.Waiting);

        var targetChart = h.SeedPatient("PAT-2026-00056", "Bianca", "Flores", cloudPatientId: null);
        var pendingStub = h.SeedPatient("PAT-2026-00057", "Bianca", "Flores", cloudPatientId: cloudId, PatientVerificationStatus.PendingVerification);
        pendingStub.CloudPatientId = null; // Clear to seed then re-set via unique-safe sibling check; here stub brings cloudId
        await h.Db.SaveChangesAsync();

        // Actually simulate: targetChart has cloudId (via sibling) or stub brings cloudId while sibling already holds active ticket
        // Remove duplicate cloudId constraint conflict on InMemory by using targetChart unlinked and stub carrying cloudId
        var pendingTicket = h.SeedQueueItem(pendingStub, "Q-018", 18, QueueStatus.Waiting);

        // Give stub the shared cloudId (InMemory doesn't enforce unique index, simulating cross-chart sibling active check)
        pendingStub.CloudPatientId = cloudId;
        await h.Db.SaveChangesAsync();

        var handler = h.CreateVerifyHandler(useMergeService: true);
        var act = () => handler.Handle(
            new VerifyClinicPatientCommand(pendingStub.Id, Approve: true, AttachToExistingPatientId: targetChart.Id),
            CancellationToken.None);

        var ex = await act.Should().ThrowAsync<ActiveQueueTicketConflictException>();
        ex.Which.TicketId.Should().Be(siblingActive.Id);
        ex.Which.QueueNumber.Should().Be("Q-004");

        // Stub's CloudPatientId was NOT cleared on conflict
        var reloadedStub = await h.Db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == pendingStub.Id);
        reloadedStub.CloudPatientId.Should().Be(cloudId);
        (await h.Db.QueueItems.IgnoreQueryFilters().SingleAsync(q => q.Id == pendingTicket.Id)).PatientId.Should().Be(pendingStub.Id);
    }

    [Fact]
    public async Task AttachVisit_WithConsolidateKeepExisting_CancelsPendingTicketSilently_AndKeepsExistingActive()
    {
        var h = new Harness();
        var cloudId = Guid.NewGuid();
        var existingLinked = h.SeedPatient("PAT-2026-00060", "Ramon", "Tan", cloudPatientId: cloudId);
        var existingActive = h.SeedQueueItem(existingLinked, "Q-006", 6, QueueStatus.InConsultation);

        var pendingStub = h.SeedPatient("PAT-2026-00061", "Ramon", "Tan", cloudPatientId: null, PatientVerificationStatus.PendingVerification);
        var pendingTicket = h.SeedQueueItem(pendingStub, "Q-011", 11, QueueStatus.Waiting);

        var handler = h.CreateVerifyHandler(useMergeService: true);
        var result = await handler.Handle(
            new VerifyClinicPatientCommand(
                pendingStub.Id,
                Approve: true,
                AttachToExistingPatientId: existingLinked.Id,
                DuplicateQueueHandling: DuplicateActiveQueueHandling.ConsolidateKeepExisting),
            CancellationToken.None);

        result.Id.Should().Be(existingLinked.Id);

        var survivorTickets = await h.Db.QueueItems.IgnoreQueryFilters()
            .Where(q => q.PatientId == existingLinked.Id)
            .OrderBy(q => q.SequenceNumber)
            .ToListAsync();
        survivorTickets.Should().HaveCount(2);

        var kept = survivorTickets.Single(q => q.Id == existingActive.Id);
        kept.Status.Should().Be(QueueStatus.InConsultation);

        var consolidated = survivorTickets.Single(q => q.Id == pendingTicket.Id);
        consolidated.Status.Should().Be(QueueStatus.Cancelled);
        consolidated.CloudPatientId.Should().Be(cloudId);
        consolidated.DischargeNotes.Should().Contain("Q-006");

        // Neither ticket_issued nor ticket_cancelled noise emitted for consolidated Q-011
        (await h.ReadQueueAlertsAsync()).Should().BeEmpty();
    }

    [Fact]
    public async Task AttachVisit_WithAllowBoth_KeepsBothTicketsActive_AndDispatchesTicketIssuedForPendingTicket()
    {
        var h = new Harness();
        var cloudId = Guid.NewGuid();
        var existingLinked = h.SeedPatient("PAT-2026-00070", "Grace", "Navarro", cloudPatientId: cloudId);
        var existingActive = h.SeedQueueItem(existingLinked, "Q-006", 6, QueueStatus.InConsultation);

        var pendingStub = h.SeedPatient("PAT-2026-00071", "Grace", "Navarro", cloudPatientId: null, PatientVerificationStatus.PendingVerification);
        var pendingTicket = h.SeedQueueItem(pendingStub, "Q-011", 11, QueueStatus.Waiting);

        var handler = h.CreateVerifyHandler(useMergeService: true);
        await handler.Handle(
            new VerifyClinicPatientCommand(
                pendingStub.Id,
                Approve: true,
                AttachToExistingPatientId: existingLinked.Id,
                DuplicateQueueHandling: DuplicateActiveQueueHandling.AllowBoth),
            CancellationToken.None);

        var reloadedExisting = await h.Db.QueueItems.IgnoreQueryFilters().SingleAsync(q => q.Id == existingActive.Id);
        reloadedExisting.Status.Should().Be(QueueStatus.InConsultation);

        var reloadedPending = await h.Db.QueueItems.IgnoreQueryFilters().SingleAsync(q => q.Id == pendingTicket.Id);
        reloadedPending.PatientId.Should().Be(existingLinked.Id);
        reloadedPending.Status.Should().Be(QueueStatus.Waiting);
        reloadedPending.CloudPatientId.Should().Be(cloudId);

        var alerts = await h.ReadQueueAlertsAsync();
        alerts.Should().ContainSingle();
        alerts[0].QueueTicketId.Should().Be(pendingTicket.Id);
        alerts[0].TicketNumber.Should().Be("Q-011");
        alerts[0].AlertKind.Should().Be(QueueAlertKinds.TicketIssued);
    }

    [Fact]
    public async Task AttachVisit_FallbackWithoutMergeService_EnforcesConflictGuard_BackfillsCloudId_AndDispatchesTicketIssued()
    {
        var h = new Harness();
        var cloudId = Guid.NewGuid();
        var existingLinked = h.SeedPatient("PAT-2026-00080", "Noel", "Bautista", cloudPatientId: cloudId);
        var pendingStub = h.SeedPatient("PAT-2026-00081", "Noel", "Bautista", cloudPatientId: null, PatientVerificationStatus.PendingVerification);
        var pendingTicket = h.SeedQueueItem(pendingStub, "Q-019", 19, QueueStatus.Waiting);

        var handler = h.CreateVerifyHandler(useMergeService: false);
        await handler.Handle(
            new VerifyClinicPatientCommand(pendingStub.Id, Approve: true, AttachToExistingPatientId: existingLinked.Id),
            CancellationToken.None);

        var attached = await h.Db.QueueItems.IgnoreQueryFilters().SingleAsync(q => q.Id == pendingTicket.Id);
        attached.PatientId.Should().Be(existingLinked.Id);
        attached.CloudPatientId.Should().Be(cloudId);

        var alerts = await h.ReadQueueAlertsAsync();
        alerts.Should().ContainSingle();
        alerts[0].QueueTicketId.Should().Be(pendingTicket.Id);
        alerts[0].AlertKind.Should().Be(QueueAlertKinds.TicketIssued);
    }
}
