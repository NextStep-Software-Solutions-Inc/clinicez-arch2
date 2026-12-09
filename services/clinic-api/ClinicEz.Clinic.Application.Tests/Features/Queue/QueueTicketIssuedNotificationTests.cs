using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Patients.Commands;
using ClinicEz.Clinic.Application.Features.Queue.Commands;
using ClinicEz.Clinic.Application.Features.Queue.Services;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Queue;

public class QueueTicketIssuedNotificationTests
{
    private sealed class TestSetup
    {
        public Guid ClinicId { get; } = Guid.NewGuid();
        public string TenantId { get; } = "tenant_ticket_issued";
        public DateOnly Today { get; } = DateOnly.FromDateTime(DateTime.UtcNow);
        public IClinicContext ClinicContext { get; }
        public ApplicationDbContext Db { get; }
        public IUnitOfWork Uow { get; }
        public IRepository<FacilitySettings> SettingsRepo { get; }
        public IRepository<QueueItem> QueueRepo { get; }
        public IRepository<Patient> PatientRepo { get; }
        public IRepository<Appointment> ApptRepo { get; }
        public IInteropPublisher OutboxPublisher { get; }
        public QueueNotificationDispatcher Dispatcher { get; }

        public TestSetup(bool interopEmptyContext = false, bool enablePush = true, int threshold = 2)
        {
            ClinicContext = Substitute.For<IClinicContext>();
            ClinicContext.ClinicId.Returns(interopEmptyContext ? Guid.Empty : ClinicId);
            ClinicContext.TenantId.Returns(interopEmptyContext ? string.Empty : TenantId);

            (Db, Uow, var sieve) = TestDbHelper.CreateTestContext(ClinicContext);
            SettingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(Db, sieve);
            QueueRepo = TestDbHelper.CreateRepository<QueueItem>(Db, sieve);
            PatientRepo = TestDbHelper.CreateRepository<Patient>(Db, sieve);
            ApptRepo = TestDbHelper.CreateRepository<Appointment>(Db, sieve);
            OutboxPublisher = new InteropPublisher(Db);
            Dispatcher = new QueueNotificationDispatcher(
                SettingsRepo,
                QueueRepo,
                PatientRepo,
                OutboxPublisher,
                NullLogger<QueueNotificationDispatcher>.Instance);

            Db.Settings.Add(new FacilitySettings
            {
                Id = Guid.NewGuid(),
                TenantId = TenantId,
                ClinicId = ClinicId,
                ClinicName = "Ticket Issued Clinic",
                EnableQueuePushNotifications = enablePush,
                QueuePushNotificationThreshold = threshold,
                CreatedAt = DateTime.UtcNow,
                CreatedBy = "test"
            });
            Db.SaveChanges();
        }

        public Patient SeedPatient(Guid? cloudPatientId, string firstName = "Maria", string lastName = "Santos")
        {
            var patient = new Patient
            {
                Id = Guid.NewGuid(),
                TenantId = TenantId,
                ClinicId = ClinicId,
                CloudPatientId = cloudPatientId,
                PatientCode = $"PAT-{Guid.NewGuid():N}"[..12],
                FirstName = firstName,
                LastName = lastName,
                DateOfBirth = new DateOnly(1992, 4, 10),
                ContactNumber = "09171234567"
            };
            Db.Patients.Add(patient);
            Db.SaveChanges();
            return patient;
        }

        public async Task<List<PatientQueueAlertPayload>> ReadQueueAlertsAsync()
        {
            var rows = await Db.InteropOutbox
                .Where(o => o.Type == InteropTypes.PatientQueueAlert)
                .OrderBy(o => o.CreatedAtUtc)
                .ToListAsync();
            return rows.Select(r => InteropEnvelope.FromJson(r.EnvelopeJson).GetPayload<PatientQueueAlertPayload>()).ToList();
        }
    }

    [Fact]
    public async Task DispatchTicketIssuedAlertAsync_LinkedPatient_EnqueuesTicketIssuedWithPositionContext()
    {
        var s = new TestSetup(threshold: 2);
        var cloudId = Guid.NewGuid();
        var patient = s.SeedPatient(cloudId);

        var ticket = new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = s.TenantId,
            ClinicId = s.ClinicId,
            QueueNumber = "SQ-007",
            SequenceNumber = 7,
            QueueDate = s.Today,
            PatientId = patient.Id,
            CloudPatientId = cloudId,
            PatientName = "Maria Santos",
            DoctorName = "Dr. Reyes",
            RoomOrStation = "Room 1",
            Status = QueueStatus.Waiting
        };

        await s.Dispatcher.DispatchTicketIssuedAlertAsync(ticket, aheadInLine: 4, CancellationToken.None);
        await s.Uow.SaveChangesAsync();

        var alerts = await s.ReadQueueAlertsAsync();
        alerts.Should().ContainSingle();
        alerts[0].QueueTicketId.Should().Be(ticket.Id);
        alerts[0].TicketNumber.Should().Be("SQ-007");
        alerts[0].AlertKind.Should().Be(QueueAlertKinds.TicketIssued);
        alerts[0].AheadInLine.Should().Be(4);
        alerts[0].DoctorName.Should().Be("Dr. Reyes");
        alerts[0].RoomOrStation.Should().Be("Room 1");
        alerts[0].Message.Should().Contain("SQ-007").And.Contain("4 patients ahead of you");
        ticket.ApproachingNotificationSent.Should().BeFalse();
    }

    [Theory]
    [InlineData(true, "DV-001")]
    [InlineData(false, "DV-002")]
    public async Task DispatchTicketIssuedAlertAsync_DirectVisit_IsSuppressed(bool isDirectFlag, string queueNumber)
    {
        var s = new TestSetup();
        var cloudId = Guid.NewGuid();
        var patient = s.SeedPatient(cloudId);

        var ticket = new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = s.TenantId,
            ClinicId = s.ClinicId,
            QueueNumber = queueNumber,
            SequenceNumber = 1,
            QueueDate = s.Today,
            PatientId = patient.Id,
            CloudPatientId = cloudId,
            PatientName = "Direct Visit",
            IsDirectVisit = isDirectFlag,
            Status = QueueStatus.InConsultation
        };

        await s.Dispatcher.DispatchTicketIssuedAlertAsync(ticket, aheadInLine: 0, CancellationToken.None);
        await s.Uow.SaveChangesAsync();

        (await s.ReadQueueAlertsAsync()).Should().BeEmpty();
        ticket.ApproachingNotificationSent.Should().BeFalse();
    }

    [Fact]
    public async Task DispatchTicketIssuedAlertAsync_UnlinkedPatient_IsSafelySkipped()
    {
        var s = new TestSetup();
        var unlinked = s.SeedPatient(cloudPatientId: null);

        var ticket = new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = s.TenantId,
            ClinicId = s.ClinicId,
            QueueNumber = "Q-001",
            SequenceNumber = 1,
            QueueDate = s.Today,
            PatientId = unlinked.Id,
            CloudPatientId = null,
            PatientName = "Walk-in Patient",
            Status = QueueStatus.Waiting
        };

        await s.Dispatcher.DispatchTicketIssuedAlertAsync(ticket, aheadInLine: 0, CancellationToken.None);
        await s.Uow.SaveChangesAsync();

        (await s.ReadQueueAlertsAsync()).Should().BeEmpty();
        ticket.ApproachingNotificationSent.Should().BeFalse();
    }

    [Fact]
    public async Task DispatchTicketIssuedAlertAsync_WhenNotificationsDisabled_SuppressesEvenInInteropContext()
    {
        var s = new TestSetup(interopEmptyContext: true, enablePush: false);
        var cloudId = Guid.NewGuid();
        var patient = s.SeedPatient(cloudId);

        var ticket = new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = s.TenantId,
            ClinicId = s.ClinicId,
            QueueNumber = "Q-001",
            SequenceNumber = 1,
            QueueDate = s.Today,
            PatientId = patient.Id,
            CloudPatientId = cloudId,
            PatientName = "Maria Santos",
            Status = QueueStatus.Waiting
        };

        await s.Dispatcher.DispatchTicketIssuedAlertAsync(ticket, aheadInLine: 0, CancellationToken.None);
        await s.Uow.SaveChangesAsync();

        (await s.ReadQueueAlertsAsync()).Should().BeEmpty();
    }

    [Theory]
    [InlineData(0, "next in line")]
    [InlineData(2, "2 patients away")]
    public async Task DispatchTicketIssuedAlertAsync_ShortQueue_SuppressesRedundantBackToBackApproachingAlert(
        int aheadInLine, string expectedPhrase)
    {
        var s = new TestSetup(threshold: 2);
        var cloudId = Guid.NewGuid();
        var patient = s.SeedPatient(cloudId);

        for (int i = 1; i <= aheadInLine; i++)
        {
            var priorPatient = s.SeedPatient(cloudPatientId: null, firstName: $"Prior{i}");
            s.Db.QueueItems.Add(new QueueItem
            {
                Id = Guid.NewGuid(),
                TenantId = s.TenantId,
                ClinicId = s.ClinicId,
                QueueNumber = $"Q-{i:D3}",
                SequenceNumber = i,
                QueueDate = s.Today,
                PatientId = priorPatient.Id,
                PatientName = $"Prior {i}",
                Status = QueueStatus.Waiting,
                CheckInTime = DateTime.UtcNow.AddMinutes(-10 + i)
            });
        }
        await s.Uow.SaveChangesAsync();

        var ticket = new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = s.TenantId,
            ClinicId = s.ClinicId,
            QueueNumber = $"Q-{aheadInLine + 1:D3}",
            SequenceNumber = aheadInLine + 1,
            QueueDate = s.Today,
            PatientId = patient.Id,
            CloudPatientId = cloudId,
            PatientName = "Maria Santos",
            Status = QueueStatus.Waiting,
            CheckInTime = DateTime.UtcNow
        };
        s.Db.QueueItems.Add(ticket);

        await s.Dispatcher.DispatchTicketIssuedAlertAsync(ticket, CancellationToken.None);
        await s.Uow.SaveChangesAsync();

        // Subsequent approaching evaluation must not emit a duplicate back-to-back approaching_turn alert
        await s.Dispatcher.EvaluateAndDispatchApproachingAlertsAsync(s.ClinicId, s.Today, CancellationToken.None);
        await s.Uow.SaveChangesAsync();

        var alerts = await s.ReadQueueAlertsAsync();
        alerts.Should().ContainSingle();
        alerts[0].AlertKind.Should().Be(QueueAlertKinds.TicketIssued);
        alerts[0].AheadInLine.Should().Be(aheadInLine);
        alerts[0].Message.Should().Contain(expectedPhrase);
        ticket.ApproachingNotificationSent.Should().BeTrue();
    }

    [Fact]
    public async Task DispatchTicketIssuedAlertAsync_LongQueue_ThenAdvancingIntoThreshold_SendsApproachingTurnLater()
    {
        var s = new TestSetup(threshold: 1);
        var cloudId = Guid.NewGuid();
        var patient = s.SeedPatient(cloudId);

        var priorIds = new List<Guid>();
        for (int i = 1; i <= 3; i++)
        {
            var priorPatient = s.SeedPatient(cloudPatientId: null, firstName: $"Prior{i}");
            var q = new QueueItem
            {
                Id = Guid.NewGuid(),
                TenantId = s.TenantId,
                ClinicId = s.ClinicId,
                QueueNumber = $"Q-{i:D3}",
                SequenceNumber = i,
                QueueDate = s.Today,
                PatientId = priorPatient.Id,
                PatientName = $"Prior {i}",
                Status = QueueStatus.Waiting,
                CheckInTime = DateTime.UtcNow.AddMinutes(-10 + i)
            };
            s.Db.QueueItems.Add(q);
            priorIds.Add(q.Id);
        }
        await s.Uow.SaveChangesAsync();

        var ticket = new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = s.TenantId,
            ClinicId = s.ClinicId,
            QueueNumber = "Q-004",
            SequenceNumber = 4,
            QueueDate = s.Today,
            PatientId = patient.Id,
            CloudPatientId = cloudId,
            PatientName = "Maria Santos",
            Status = QueueStatus.Waiting,
            CheckInTime = DateTime.UtcNow
        };
        s.Db.QueueItems.Add(ticket);

        await s.Dispatcher.DispatchTicketIssuedAlertAsync(ticket, CancellationToken.None);
        await s.Uow.SaveChangesAsync();
        ticket.ApproachingNotificationSent.Should().BeFalse();

        // Advance queue so 2 prior patients leave waiting line -> 1 ahead (within threshold)
        var leaving = await s.Db.QueueItems.Where(q => q.Id == priorIds[0] || q.Id == priorIds[1]).ToListAsync();
        foreach (var q in leaving) q.Status = QueueStatus.Completed;
        await s.Uow.SaveChangesAsync();

        await s.Dispatcher.EvaluateAndDispatchApproachingAlertsAsync(s.ClinicId, s.Today, CancellationToken.None);
        await s.Uow.SaveChangesAsync();

        var alerts = await s.ReadQueueAlertsAsync();
        alerts.Select(a => a.AlertKind).Should().Equal(QueueAlertKinds.TicketIssued, QueueAlertKinds.ApproachingTurn);
    }

    [Fact]
    public async Task CheckInPatientCommand_LinkedPatient_CommitsTicketIssuedAtomicallyWithCheckIn()
    {
        var s = new TestSetup();
        var cloudId = Guid.NewGuid();
        var patient = s.SeedPatient(cloudId);

        var probe = new MessagingTestKit.SaveProbe();
        var apptPublisher = new PatientAppointmentPublisher(
            s.OutboxPublisher, MessagingTestKit.Addresses(s.Db), NullLogger<PatientAppointmentPublisher>.Instance);
        var identity = Substitute.For<IClinicIdentityProvider>();
        identity.GetAsync(Arg.Any<CancellationToken>()).Returns(new ClinicIdentity(s.TenantId, s.ClinicId, "Ticket Issued Clinic"));

        var handler = new CheckInPatientCommandHandler(
            s.QueueRepo,
            s.ApptRepo,
            probe.Wrap(s.Db, s.Uow),
            s.ClinicContext,
            identity,
            apptPublisher,
            settingsRepository: s.SettingsRepo,
            patientRepository: s.PatientRepo,
            notificationDispatcher: s.Dispatcher);

        var result = await handler.Handle(
            new CheckInPatientCommand(patient.Id, "Maria Santos", QueueDate: s.Today, ChiefComplaint: "Cough"),
            CancellationToken.None);

        probe.Saves.Should().ContainSingle();
        probe.Saves[0].PendingOutbox.Should().Be(2); // ClinicAppointmentUpdated + PatientQueueAlert

        var alerts = await s.ReadQueueAlertsAsync();
        alerts.Should().ContainSingle();
        alerts[0].QueueTicketId.Should().Be(result.Id);
        alerts[0].TicketNumber.Should().Be(result.QueueNumber);
        alerts[0].AlertKind.Should().Be(QueueAlertKinds.TicketIssued);
    }

    [Fact]
    public async Task CheckInPatientCommand_UnlinkedPatient_DoesNotEnqueueTicketIssuedAlert()
    {
        var s = new TestSetup();
        var unlinked = s.SeedPatient(cloudPatientId: null);

        var apptPublisher = Substitute.For<IPatientAppointmentPublisher>();
        var identity = Substitute.For<IClinicIdentityProvider>();
        identity.GetAsync(Arg.Any<CancellationToken>()).Returns(new ClinicIdentity(s.TenantId, s.ClinicId, "Ticket Issued Clinic"));

        var handler = new CheckInPatientCommandHandler(
            s.QueueRepo,
            s.ApptRepo,
            s.Uow,
            s.ClinicContext,
            identity,
            apptPublisher,
            settingsRepository: s.SettingsRepo,
            patientRepository: s.PatientRepo,
            notificationDispatcher: s.Dispatcher);

        await handler.Handle(
            new CheckInPatientCommand(unlinked.Id, "Walk In", QueueDate: s.Today),
            CancellationToken.None);

        (await s.ReadQueueAlertsAsync()).Should().BeEmpty();
    }

    [Fact]
    public async Task RegisterClinicPatientCommand_SendToTriage_LinkedPatient_EnqueuesTicketIssuedBeforeSave()
    {
        var s = new TestSetup();
        var cloudId = Guid.NewGuid();
        var handler = new RegisterClinicPatientCommandHandler(
            s.PatientRepo,
            s.Uow,
            s.ClinicContext,
            queueRepo: s.QueueRepo,
            settingsRepo: s.SettingsRepo,
            notificationDispatcher: s.Dispatcher);

        var dto = await handler.Handle(new RegisterClinicPatientCommand(
            FirstName: "Juan",
            LastName: "Reyes",
            MiddleName: null,
            Suffix: null,
            DateOfBirth: new DateOnly(1990, 1, 1),
            Sex: "Male",
            CivilStatus: null,
            ContactNumber: "09170000001",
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
            CloudPatientId: cloudId,
            SendToTriage: true,
            QueueDate: s.Today), CancellationToken.None);

        var alerts = await s.ReadQueueAlertsAsync();
        alerts.Should().ContainSingle();
        alerts[0].QueueTicketId.Should().Be(dto.ActiveQueueItemId!.Value);
        alerts[0].TicketNumber.Should().Be(dto.ActiveQueueTicket);
        alerts[0].AlertKind.Should().Be(QueueAlertKinds.TicketIssued);

        var outboxRow = await s.Db.InteropOutbox.SingleAsync(o => o.Type == InteropTypes.PatientQueueAlert);
        InteropEnvelope.FromJson(outboxRow.EnvelopeJson).To.PatientId.Should().Be(cloudId.ToString());
    }

    [Fact]
    public async Task RegisterClinicPatientCommand_SendToTriage_UnlinkedPatient_SkipsTicketIssued()
    {
        var s = new TestSetup();
        var handler = new RegisterClinicPatientCommandHandler(
            s.PatientRepo,
            s.Uow,
            s.ClinicContext,
            queueRepo: s.QueueRepo,
            settingsRepo: s.SettingsRepo,
            notificationDispatcher: s.Dispatcher);

        var dto = await handler.Handle(new RegisterClinicPatientCommand(
            FirstName: "Walk",
            LastName: "In",
            MiddleName: null,
            Suffix: null,
            DateOfBirth: new DateOnly(1990, 1, 1),
            Sex: "Male",
            CivilStatus: null,
            ContactNumber: "09170000002",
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
            CloudPatientId: null,
            SendToTriage: true,
            QueueDate: s.Today), CancellationToken.None);

        dto.ActiveQueueTicket.Should().NotBeNullOrWhiteSpace();
        (await s.ReadQueueAlertsAsync()).Should().BeEmpty();
    }

    [Theory]
    [InlineData(true, true)]
    [InlineData(false, false)]
    public async Task PatientShareSnapshotHandler_AddToQueue_RespectsClinicSettingsUnderInteropContext(
        bool enablePush, bool expectAlert)
    {
        var s = new TestSetup(interopEmptyContext: true, enablePush: enablePush);
        var cloudPatientId = Guid.NewGuid();
        var import = new ShareImport
        {
            Id = Guid.NewGuid(),
            TenantId = s.TenantId,
            ClinicId = s.ClinicId,
            Status = ShareImportStatus.Pending,
            AddToQueue = true,
            ChiefComplaint = "Fever"
        };
        s.Db.ShareImports.Add(import);
        await s.Db.SaveChangesAsync();

        var handler = new PatientShareSnapshotHandler(
            s.Db,
            MessagingTestKit.Recipient(s.Db),
            NullLogger<PatientShareSnapshotHandler>.Instance,
            queueNotificationDispatcher: s.Dispatcher);

        var snapshot = new PatientShareSnapshotPayload
        {
            Granted = true,
            GrantId = Guid.NewGuid(),
            PatientId = cloudPatientId,
            ClinicEzId = "CEZ-408",
            Scopes = SharingScopes.Demographics,
            ExpiresAtUtc = DateTime.UtcNow.AddHours(1),
            Demographics = new ShareDemographicsDto
            {
                FirstName = "Ana",
                LastName = "Lim",
                DateOfBirth = "1995-03-15",
                Sex = "F",
                MobileNumber = "09179998888"
            }
        };

        var delivered = MessagingTestKit.Delivered(
            InteropTypes.PatientShareSnapshot,
            Party.ForPatient(cloudPatientId.ToString()),
            MessagingTestKit.ClinicParty(s.TenantId, s.ClinicId),
            import.Id,
            snapshot);

        await handler.HandleAsync(snapshot, delivered, CancellationToken.None);
        // Replay of the same snapshot (import is no longer Pending) must not emit duplicate alerts
        await handler.HandleAsync(snapshot, delivered, CancellationToken.None);

        var alerts = await s.ReadQueueAlertsAsync();
        if (expectAlert)
        {
            var savedImport = await s.Db.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == import.Id);
            alerts.Should().ContainSingle();
            alerts[0].QueueTicketId.Should().Be(savedImport.QueueItemId!.Value);
            alerts[0].TicketNumber.Should().Be(savedImport.QueueNumber);
            alerts[0].AlertKind.Should().Be(QueueAlertKinds.TicketIssued);
        }
        else
        {
            alerts.Should().BeEmpty();
        }
    }
}
