using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.DTOs;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Queue.Commands;
using ClinicEz.Clinic.Application.Features.Queue.Services;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Queue;

public class QueueTerminalAndHoldNotificationTests
{
    private readonly IClinicContext _clinicContext;
    private readonly Guid _clinicId = Guid.NewGuid();
    private readonly string _tenantId = "tenant_queue_notif_test";
    private readonly DateOnly _today = DateOnly.FromDateTime(DateTime.UtcNow);

    public QueueTerminalAndHoldNotificationTests()
    {
        _clinicContext = Substitute.For<IClinicContext>();
        _clinicContext.ClinicId.Returns(_clinicId);
        _clinicContext.TenantId.Returns(_tenantId);
        _clinicContext.StaffId.Returns(Guid.NewGuid());
    }

    private sealed class TestFixture
    {
        public required ClinicEz.Clinic.Infrastructure.Persistence.ApplicationDbContext Db { get; init; }
        public required IUnitOfWork UnitOfWork { get; init; }
        public required IRepository<QueueItem> QueueRepo { get; init; }
        public required IRepository<Appointment> AppointmentRepo { get; init; }
        public required IRepository<Patient> PatientRepo { get; init; }
        public required IRepository<FacilitySettings> SettingsRepo { get; init; }
        public required IInteropPublisher InteropPublisher { get; init; }
        public required IPatientAppointmentPublisher AppointmentPublisher { get; init; }
        public required QueueNotificationDispatcher Dispatcher { get; init; }
    }

    private async Task<TestFixture> CreateFixtureAsync(bool enableQueuePushNotifications = true, int threshold = 2)
    {
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(db, sieve);
        var apptRepo = TestDbHelper.CreateRepository<Appointment>(db, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(db, sieve);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(db, sieve);

        await settingsRepo.AddAsync(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            ClinicName = "Test Health Clinic",
            EnableQueuePushNotifications = enableQueuePushNotifications,
            QueuePushNotificationThreshold = threshold
        }, CancellationToken.None);
        await uow.SaveChangesAsync(CancellationToken.None);

        var interopPublisher = Substitute.For<IInteropPublisher>();
        var appointmentPublisher = Substitute.For<IPatientAppointmentPublisher>();
        appointmentPublisher
            .PublishAppointmentUpdatedAsync(Arg.Any<ClinicPushAppointmentsPayload>(), Arg.Any<CancellationToken>())
            .Returns(true);

        var dispatcher = new QueueNotificationDispatcher(
            settingsRepo,
            queueRepo,
            patientRepo,
            interopPublisher,
            NullLogger<QueueNotificationDispatcher>.Instance);

        return new TestFixture
        {
            Db = db,
            UnitOfWork = uow,
            QueueRepo = queueRepo,
            AppointmentRepo = apptRepo,
            PatientRepo = patientRepo,
            SettingsRepo = settingsRepo,
            InteropPublisher = interopPublisher,
            AppointmentPublisher = appointmentPublisher,
            Dispatcher = dispatcher
        };
    }

    private async Task<(Patient Patient, QueueItem Ticket, Appointment? Appointment)> SeedTicketAsync(
        TestFixture f,
        string queueNumber = "Q-001",
        int sequence = 1,
        Guid? cloudPatientId = null,
        bool isDirectVisit = false,
        bool withAppointment = true,
        QueueStatus status = QueueStatus.Waiting)
    {
        var patient = new Patient
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = $"PAT-{queueNumber}",
            FirstName = "Maria",
            LastName = "Santos",
            DateOfBirth = new DateOnly(1992, 5, 10),
            ContactNumber = "+639171234567",
            CloudPatientId = cloudPatientId
        };
        await f.PatientRepo.AddAsync(patient, CancellationToken.None);

        Appointment? appointment = null;
        if (withAppointment)
        {
            appointment = new Appointment
            {
                Id = Guid.NewGuid(),
                TenantId = _tenantId,
                ClinicId = _clinicId,
                PatientId = patient.Id,
                PatientName = "Maria Santos",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. Reyes",
                ServiceType = "Consultation",
                ScheduledAt = DateTime.UtcNow.AddHours(1),
                DurationMinutes = 30,
                Status = AppointmentStatus.CheckedIn
            };
            await f.AppointmentRepo.AddAsync(appointment, CancellationToken.None);
        }

        var ticket = new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            QueueNumber = queueNumber,
            SequenceNumber = sequence,
            QueueDate = _today,
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            CloudPatientId = cloudPatientId,
            AppointmentId = appointment?.Id,
            DoctorId = appointment?.DoctorId,
            DoctorName = "Dr. Reyes",
            RoomOrStation = "Room 2",
            IsDirectVisit = isDirectVisit,
            Status = status,
            CheckInTime = DateTime.UtcNow.AddMinutes(-15)
        };
        await f.QueueRepo.AddAsync(ticket, CancellationToken.None);
        await f.UnitOfWork.SaveChangesAsync(CancellationToken.None);

        return (patient, ticket, appointment);
    }

    [Fact]
    public async Task CancelQueueTicket_NotifiesLinkedPatientWithSanitizedReason_AndSyncsLinkedAppointmentToCancelled()
    {
        var f = await CreateFixtureAsync();
        var cloudPatientId = Guid.NewGuid();
        var (_, ticket, appointment) = await SeedTicketAsync(f, "Q-010", 1, cloudPatientId, withAppointment: true);

        var handler = new CancelQueueTicketCommandHandler(
            f.QueueRepo,
            f.UnitOfWork,
            _clinicContext,
            notificationDispatcher: f.Dispatcher,
            appointmentRepository: f.AppointmentRepo,
            appointmentPublisher: f.AppointmentPublisher);

        var rawReason = "  Patient\tleft\r\n\0early   due to emergency  ";
        var result = await handler.Handle(new CancelQueueTicketCommand(ticket.Id, rawReason), CancellationToken.None);

        result.Status.Should().Be(QueueStatus.Cancelled);

        // 1. Outbox alert enqueued for ticket_cancelled with sanitized reason
        f.InteropPublisher.Received(1).Enqueue(
            InteropTypes.PatientQueueAlert,
            Arg.Is<Party>(p => p.Kind == PartyKind.Facility && p.FacilityId == _clinicId.ToString()),
            Arg.Is<Party>(p => p.Kind == PartyKind.Patient && p.PatientId == cloudPatientId.ToString()),
            ticket.Id,
            Arg.Is<PatientQueueAlertPayload>(p =>
                p.QueueTicketId == ticket.Id &&
                p.TicketNumber == "Q-010" &&
                p.AlertKind == QueueAlertKinds.TicketCancelled &&
                p.Message.Contains("Patient left early due to emergency") &&
                !p.Message.Contains('\r') &&
                !p.Message.Contains('\n') &&
                !p.Message.Contains('\0')),
            Arg.Any<int>(),
            Arg.Any<TimeSpan?>());

        // 2. Linked appointment updated locally and synced via IPatientAppointmentPublisher
        var updatedAppt = await f.AppointmentRepo.Query(a => a.Id == appointment!.Id).FirstAsync();
        updatedAppt.Status.Should().Be(AppointmentStatus.Cancelled);

        await f.AppointmentPublisher.Received(1).PublishAppointmentUpdatedAsync(
            Arg.Is<ClinicPushAppointmentsPayload>(p =>
                p.ClinicId == _clinicId &&
                p.PatientId == ticket.PatientId &&
                p.Appointments.Count == 1 &&
                p.Appointments[0].Id == appointment!.Id.ToString() &&
                p.Appointments[0].Status == nameof(AppointmentStatus.Cancelled)),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task CancelQueueTicket_WithBlankReason_UsesFollowUpFallback_AndSyncsWalkInCheckIn()
    {
        var f = await CreateFixtureAsync();
        var cloudPatientId = Guid.NewGuid();
        var (_, ticket, _) = await SeedTicketAsync(f, "Q-011", 1, cloudPatientId, withAppointment: false);

        var handler = new CancelQueueTicketCommandHandler(
            f.QueueRepo,
            f.UnitOfWork,
            _clinicContext,
            notificationDispatcher: f.Dispatcher,
            appointmentRepository: f.AppointmentRepo,
            appointmentPublisher: f.AppointmentPublisher);

        await handler.Handle(new CancelQueueTicketCommand(ticket.Id, " \r\n\t "), CancellationToken.None);

        f.InteropPublisher.Received(1).Enqueue(
            InteropTypes.PatientQueueAlert,
            Arg.Any<Party>(),
            Arg.Is<Party>(p => p.PatientId == cloudPatientId.ToString()),
            ticket.Id,
            Arg.Is<PatientQueueAlertPayload>(p =>
                p.AlertKind == QueueAlertKinds.TicketCancelled &&
                p.Message.Contains("front desk")),
            Arg.Any<int>(),
            Arg.Any<TimeSpan?>());

        // Walk-in check-in created a cached appointment keyed by ticket.Id; cancelling must sync it out of CheckedIn.
        await f.AppointmentPublisher.Received(1).PublishAppointmentUpdatedAsync(
            Arg.Is<ClinicPushAppointmentsPayload>(p =>
                p.Appointments.Count == 1 &&
                p.Appointments[0].Id == ticket.Id.ToString() &&
                p.Appointments[0].Status == nameof(AppointmentStatus.Cancelled)),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task CancelQueueTicket_WhenAlreadyCancelled_IsIdempotent_DoesNotDuplicateAlertsOrSync()
    {
        var f = await CreateFixtureAsync();
        var cloudPatientId = Guid.NewGuid();
        var (_, ticket, _) = await SeedTicketAsync(f, "Q-012", 1, cloudPatientId, withAppointment: true);

        var handler = new CancelQueueTicketCommandHandler(
            f.QueueRepo,
            f.UnitOfWork,
            _clinicContext,
            notificationDispatcher: f.Dispatcher,
            appointmentRepository: f.AppointmentRepo,
            appointmentPublisher: f.AppointmentPublisher);

        await handler.Handle(new CancelQueueTicketCommand(ticket.Id, "Duplicate test"), CancellationToken.None);
        await handler.Handle(new CancelQueueTicketCommand(ticket.Id, "Duplicate test"), CancellationToken.None);

        f.InteropPublisher.Received(1).Enqueue(
            InteropTypes.PatientQueueAlert,
            Arg.Any<Party>(),
            Arg.Any<Party>(),
            ticket.Id,
            Arg.Is<PatientQueueAlertPayload>(p => p.AlertKind == QueueAlertKinds.TicketCancelled),
            Arg.Any<int>(),
            Arg.Any<TimeSpan?>());

        await f.AppointmentPublisher.Received(1).PublishAppointmentUpdatedAsync(
            Arg.Any<ClinicPushAppointmentsPayload>(),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task MarkQueueItemNoShow_NotifiesLinkedPatient_SyncsAppointmentToNoShow_AndIsIdempotent()
    {
        var f = await CreateFixtureAsync();
        var cloudPatientId = Guid.NewGuid();
        var (_, ticket, appointment) = await SeedTicketAsync(f, "Q-020", 1, cloudPatientId, withAppointment: true);

        var handler = new MarkQueueItemNoShowCommandHandler(
            f.QueueRepo,
            f.UnitOfWork,
            _clinicContext,
            notificationDispatcher: f.Dispatcher,
            appointmentRepository: f.AppointmentRepo,
            appointmentPublisher: f.AppointmentPublisher);

        var result = await handler.Handle(new MarkQueueItemNoShowCommand(ticket.Id), CancellationToken.None);
        result.Status.Should().Be(QueueStatus.NoShow);

        // Second call should be idempotent
        await handler.Handle(new MarkQueueItemNoShowCommand(ticket.Id), CancellationToken.None);

        f.InteropPublisher.Received(1).Enqueue(
            InteropTypes.PatientQueueAlert,
            Arg.Any<Party>(),
            Arg.Is<Party>(p => p.PatientId == cloudPatientId.ToString()),
            ticket.Id,
            Arg.Is<PatientQueueAlertPayload>(p =>
                p.QueueTicketId == ticket.Id &&
                p.TicketNumber == "Q-020" &&
                p.AlertKind == QueueAlertKinds.TicketNoShow),
            Arg.Any<int>(),
            Arg.Any<TimeSpan?>());

        var updatedAppt = await f.AppointmentRepo.Query(a => a.Id == appointment!.Id).FirstAsync();
        updatedAppt.Status.Should().Be(AppointmentStatus.NoShow);

        await f.AppointmentPublisher.Received(1).PublishAppointmentUpdatedAsync(
            Arg.Is<ClinicPushAppointmentsPayload>(p =>
                p.Appointments.Count == 1 &&
                p.Appointments[0].Id == appointment!.Id.ToString() &&
                p.Appointments[0].Status == nameof(AppointmentStatus.NoShow)),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task PutQueueItemOnHold_NotifiesLinkedPatient_EvaluatesApproachingBehind_AndIsIdempotent()
    {
        var f = await CreateFixtureAsync(enableQueuePushNotifications: true, threshold: 0);
        var heldCloudId = Guid.NewGuid();
        var waitingCloudId = Guid.NewGuid();

        var (_, heldTicket, _) = await SeedTicketAsync(f, "Q-030", 1, heldCloudId, withAppointment: false, status: QueueStatus.Waiting);
        var (_, waitingTicket, _) = await SeedTicketAsync(f, "Q-031", 2, waitingCloudId, withAppointment: false, status: QueueStatus.Waiting);

        var handler = new PutQueueItemOnHoldCommandHandler(
            f.QueueRepo,
            f.UnitOfWork,
            _clinicContext,
            notificationDispatcher: f.Dispatcher);

        var result = await handler.Handle(new PutQueueItemOnHoldCommand(heldTicket.Id), CancellationToken.None);
        result.Status.Should().Be(QueueStatus.OnHold);

        // Repeat hold should be idempotent for ticket_on_hold alert
        await handler.Handle(new PutQueueItemOnHoldCommand(heldTicket.Id), CancellationToken.None);

        // Held patient received ticket_on_hold once
        f.InteropPublisher.Received(1).Enqueue(
            InteropTypes.PatientQueueAlert,
            Arg.Any<Party>(),
            Arg.Is<Party>(p => p.PatientId == heldCloudId.ToString()),
            heldTicket.Id,
            Arg.Is<PatientQueueAlertPayload>(p =>
                p.QueueTicketId == heldTicket.Id &&
                p.TicketNumber == "Q-030" &&
                p.AlertKind == QueueAlertKinds.TicketOnHold),
            Arg.Any<int>(),
            Arg.Any<TimeSpan?>());

        // Waiting patient behind held ticket is now next in line (AheadInLine == 0) because heldTicket was excluded!
        f.InteropPublisher.Received(1).Enqueue(
            InteropTypes.PatientQueueAlert,
            Arg.Any<Party>(),
            Arg.Is<Party>(p => p.PatientId == waitingCloudId.ToString()),
            waitingTicket.Id,
            Arg.Is<PatientQueueAlertPayload>(p =>
                p.QueueTicketId == waitingTicket.Id &&
                p.AlertKind == QueueAlertKinds.ApproachingTurn &&
                p.AheadInLine == 0),
            Arg.Any<int>(),
            Arg.Any<TimeSpan?>());
    }

    [Fact]
    public async Task DirectVisitAndUnlinkedPatients_RemainSilentOnCancelNoShowAndHold()
    {
        var f = await CreateFixtureAsync();
        var directCloudId = Guid.NewGuid();

        var (_, directCancel, _) = await SeedTicketAsync(f, "DV-001", 0, directCloudId, isDirectVisit: true, withAppointment: false);
        var (_, directNoShow, _) = await SeedTicketAsync(f, "DV-002", 0, directCloudId, isDirectVisit: true, withAppointment: false);
        var (_, directHold, _) = await SeedTicketAsync(f, "DV-003", 0, directCloudId, isDirectVisit: true, withAppointment: false);

        var (_, unlinkedCancel, _) = await SeedTicketAsync(f, "Q-040", 1, cloudPatientId: null, isDirectVisit: false, withAppointment: false);
        var (_, unlinkedNoShow, _) = await SeedTicketAsync(f, "Q-041", 2, cloudPatientId: null, isDirectVisit: false, withAppointment: false);
        var (_, unlinkedHold, _) = await SeedTicketAsync(f, "Q-042", 3, cloudPatientId: null, isDirectVisit: false, withAppointment: false);

        var cancelHandler = new CancelQueueTicketCommandHandler(
            f.QueueRepo, f.UnitOfWork, _clinicContext,
            notificationDispatcher: f.Dispatcher,
            appointmentRepository: f.AppointmentRepo,
            appointmentPublisher: f.AppointmentPublisher);
        var noShowHandler = new MarkQueueItemNoShowCommandHandler(
            f.QueueRepo, f.UnitOfWork, _clinicContext,
            notificationDispatcher: f.Dispatcher,
            appointmentRepository: f.AppointmentRepo,
            appointmentPublisher: f.AppointmentPublisher);
        var holdHandler = new PutQueueItemOnHoldCommandHandler(
            f.QueueRepo, f.UnitOfWork, _clinicContext,
            notificationDispatcher: f.Dispatcher);

        await cancelHandler.Handle(new CancelQueueTicketCommand(directCancel.Id, "Test"), CancellationToken.None);
        await noShowHandler.Handle(new MarkQueueItemNoShowCommand(directNoShow.Id), CancellationToken.None);
        await holdHandler.Handle(new PutQueueItemOnHoldCommand(directHold.Id), CancellationToken.None);

        await cancelHandler.Handle(new CancelQueueTicketCommand(unlinkedCancel.Id, "Test"), CancellationToken.None);
        await noShowHandler.Handle(new MarkQueueItemNoShowCommand(unlinkedNoShow.Id), CancellationToken.None);
        await holdHandler.Handle(new PutQueueItemOnHoldCommand(unlinkedHold.Id), CancellationToken.None);

        f.InteropPublisher.DidNotReceiveWithAnyArgs().Enqueue(
            default!,
            default!,
            default!,
            default(Guid),
            default(PatientQueueAlertPayload)!,
            default,
            default);

        // Direct visits also never call PublishAppointmentUpdatedAsync
        await f.AppointmentPublisher.DidNotReceive().PublishAppointmentUpdatedAsync(
            Arg.Is<ClinicPushAppointmentsPayload>(p =>
                p.Appointments.Count == 1 &&
                (p.Appointments[0].Id == directCancel.Id.ToString() ||
                 p.Appointments[0].Id == directNoShow.Id.ToString())),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task QueuePushNotificationsDisabled_SuppressesCancelNoShowAndHoldAlerts()
    {
        var f = await CreateFixtureAsync(enableQueuePushNotifications: false);
        var cloudPatientId = Guid.NewGuid();
        var (_, t1, _) = await SeedTicketAsync(f, "Q-050", 1, cloudPatientId, withAppointment: false);
        var (_, t2, _) = await SeedTicketAsync(f, "Q-051", 2, cloudPatientId, withAppointment: false);
        var (_, t3, _) = await SeedTicketAsync(f, "Q-052", 3, cloudPatientId, withAppointment: false);

        var cancelHandler = new CancelQueueTicketCommandHandler(f.QueueRepo, f.UnitOfWork, _clinicContext, notificationDispatcher: f.Dispatcher);
        var noShowHandler = new MarkQueueItemNoShowCommandHandler(f.QueueRepo, f.UnitOfWork, _clinicContext, notificationDispatcher: f.Dispatcher);
        var holdHandler = new PutQueueItemOnHoldCommandHandler(f.QueueRepo, f.UnitOfWork, _clinicContext, notificationDispatcher: f.Dispatcher);

        await cancelHandler.Handle(new CancelQueueTicketCommand(t1.Id), CancellationToken.None);
        await noShowHandler.Handle(new MarkQueueItemNoShowCommand(t2.Id), CancellationToken.None);
        await holdHandler.Handle(new PutQueueItemOnHoldCommand(t3.Id), CancellationToken.None);

        f.InteropPublisher.DidNotReceiveWithAnyArgs().Enqueue(
            default!,
            default!,
            default!,
            default(Guid),
            default(PatientQueueAlertPayload)!,
            default,
            default);
    }
}
