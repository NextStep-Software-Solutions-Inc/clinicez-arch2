using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.DTOs;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Appointments;
using ClinicEz.Clinic.Application.Features.Appointments.Services;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Schedules;

public sealed class BookingLifecycleEdgeCasesTests
{
    private const string TenantId = "tenant_lifecycle_test";

    [Fact]
    public async Task ConfirmAppointmentCommand_ConfirmsPendingAndPreventsDoctorCollision()
    {
        var clinicId = Guid.NewGuid();
        var doctorId = Guid.NewGuid();
        var clinicCtx = Substitute.For<IClinicContext>();
        clinicCtx.ClinicId.Returns(clinicId);
        clinicCtx.TenantId.Returns(TenantId);
        clinicCtx.StaffName.Returns("Front Desk");

        var (db, uow, sieve) = TestDbHelper.CreateTestContext(clinicCtx);
        var repo = TestDbHelper.CreateRepository<Appointment>(db, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(db, sieve);

        var start = new DateTime(2026, 12, 10, 2, 0, 0, DateTimeKind.Utc);
        var pending = new Appointment
        {
            Id = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = TenantId,
            PatientId = Guid.NewGuid(),
            PatientName = "Maria Clara",
            DoctorId = doctorId,
            DoctorName = "Dr. Elena Mendoza",
            ScheduledAt = start,
            EndTimeUtc = start.AddMinutes(30),
            DurationMinutes = 30,
            Status = AppointmentStatus.Pending,
            Reason = "Follow-up Visit",
            ChiefComplaint = "Cough persisting 3 days",
        };
        await repo.AddAsync(pending);
        await db.SaveChangesAsync();

        var dispatcher = Substitute.For<IAppointmentNotificationDispatcher>();
        var syncPub = Substitute.For<IPatientAppointmentPublisher>();
        var handler = new ConfirmAppointmentCommandHandler(
            repo, uow, clinicCtx, dispatcher, null, patientRepo, null, syncPub);

        var confirmed = await handler.Handle(new ConfirmAppointmentCommand(pending.Id), CancellationToken.None);
        confirmed.Status.Should().Be(AppointmentStatus.Confirmed);
        confirmed.ChiefComplaint.Should().Be("Cough persisting 3 days");

        await dispatcher.Received(1).DispatchAlertAsync(
            Arg.Is<Appointment>(a => a.Id == pending.Id && a.Status == AppointmentStatus.Confirmed),
            AppointmentAlertKinds.Booked,
            Arg.Any<CancellationToken>());
        await syncPub.Received(1).PublishAppointmentUpdatedAsync(
            Arg.Is<ClinicPushAppointmentsPayload>(p =>
                p.Appointments.Any(a => a.Status == "Confirmed" && a.ChiefComplaint == "Cough persisting 3 days")),
            Arg.Any<CancellationToken>());

        // Second overlapping Pending appointment for the same doctor cannot be confirmed
        var overlapping = new Appointment
        {
            Id = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = TenantId,
            PatientId = Guid.NewGuid(),
            PatientName = "Juan Dela Cruz",
            DoctorId = doctorId,
            DoctorName = "Dr. Elena Mendoza",
            ScheduledAt = start,
            EndTimeUtc = start.AddMinutes(30),
            DurationMinutes = 30,
            Status = AppointmentStatus.Pending,
        };
        await repo.AddAsync(overlapping);
        await db.SaveChangesAsync();

        await Assert.ThrowsAsync<ConflictException>(() =>
            handler.Handle(new ConfirmAppointmentCommand(overlapping.Id), CancellationToken.None));
    }

    [Fact]
    public async Task AppointmentCancelledHandler_UpdatesStatusQueuesSyncAndDispatchesNotifications()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var clinicPatientId = Guid.NewGuid();
        var appointmentId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Demo Family Clinic");

        db.Patients.Add(new Patient
        {
            Id = clinicPatientId,
            ClinicId = clinicId,
            TenantId = TenantId,
            FirstName = "Maria",
            LastName = "Clara",
            PatientCode = "P-200",
            DateOfBirth = new DateOnly(1995, 4, 1),
            ContactNumber = "+639171234567",
            CloudPatientId = patientId,
        });
        db.Appointments.Add(new Appointment
        {
            Id = appointmentId,
            DraftId = draftId,
            ClinicId = clinicId,
            TenantId = TenantId,
            PatientId = clinicPatientId,
            PatientName = "Maria Clara",
            DoctorName = "Dr. Elena Mendoza",
            ScheduledAt = DateTime.UtcNow.AddDays(2),
            EndTimeUtc = DateTime.UtcNow.AddDays(2).AddMinutes(30),
            DurationMinutes = 30,
            Status = AppointmentStatus.Confirmed,
            Reason = "Routine Checkup",
        });
        await db.SaveChangesAsync();

        var dispatcher = Substitute.For<IAppointmentNotificationDispatcher>();
        var handler = new AppointmentCancelledHandler(
            db, MessagingTestKit.Recipient(db), new InteropPublisher(db), NullLogger<AppointmentCancelledHandler>.Instance, dispatcher);

        var evt = new AppointmentCancelledEvent
        {
            AppointmentId = appointmentId,
            DraftId = draftId,
            PatientId = patientId,
            ClinicId = clinicId,
            TenantId = TenantId,
            Reason = "Schedule conflict",
            CancelledAtUtc = DateTime.UtcNow,
        };

        await handler.HandleAsync(
            evt,
            MessagingTestKit.Delivered(
                InteropTypes.PatientAppointmentCancelled,
                Party.ForPatient(patientId.ToString()),
                MessagingTestKit.ClinicParty(TenantId, clinicId),
                draftId,
                evt),
            CancellationToken.None);

        var stored = await db.Appointments.IgnoreQueryFilters().SingleAsync(a => a.Id == appointmentId);
        stored.Status.Should().Be(AppointmentStatus.Cancelled);
        stored.Notes.Should().Contain("Schedule conflict");

        (await db.InteropOutbox.AsNoTracking().AnyAsync(m => m.Type == InteropTypes.ClinicAppointmentUpdated))
            .Should().BeTrue();
        await dispatcher.Received(1).DispatchStaffNotificationAsync(
            Arg.Is<Appointment>(a => a.Id == appointmentId),
            "cancelled",
            Arg.Any<CancellationToken>());
        await dispatcher.Received(1).DispatchAlertAsync(
            Arg.Is<Appointment>(a => a.Id == appointmentId),
            AppointmentAlertKinds.Cancelled,
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task AppointmentBookedHandler_PreventsSlotCollisionAndDispatchesStaffAndPatientNotifications()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var doctorId = Guid.NewGuid();
        var settings = MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Demo Family Clinic");
        settings.EnableAppointmentReminders = true;
        settings.EnableStaffAppointmentNotifications = true;

        var patientAId = Guid.NewGuid();
        var patientBId = Guid.NewGuid();
        var day = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(5));

        db.StaffMembers.Add(new StaffMember
        {
            Id = doctorId,
            ClinicId = clinicId,
            TenantId = TenantId,
            FirstName = "Elena",
            LastName = "Mendoza",
            Role = StaffRole.Doctor,
            IsActive = true,
            IsDirectoryOptIn = true,
        });
        await db.SaveChangesAsync();

        var dispatcher = Substitute.For<IAppointmentNotificationDispatcher>();
        var handler = new AppointmentBookedHandler(
            db, MessagingTestKit.Recipient(db), new InteropPublisher(db), NullLogger<AppointmentBookedHandler>.Instance, dispatcher: dispatcher);

        var firstEvent = new AppointmentBookedEvent
        {
            Id = Guid.NewGuid(),
            DraftId = Guid.NewGuid(),
            PatientId = patientAId,
            PatientFirstName = "Maria",
            PatientLastName = "Clara",
            ProviderId = doctorId,
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = day,
            PreferredTime = "10:00",
            AppointmentType = "InPerson",
            Reason = "Routine Checkup",
            TermsAccepted = true,
            TermsAcceptedAtUtc = DateTime.UtcNow,
            CreatedAt = DateTime.UtcNow,
        };

        await handler.HandleAsync(
            firstEvent,
            MessagingTestKit.Delivered(
                InteropTypes.PatientAppointmentBooked,
                Party.ForPatient(patientAId.ToString()),
                MessagingTestKit.ClinicParty(TenantId, clinicId),
                firstEvent.DraftId,
                firstEvent),
            CancellationToken.None);

        (await db.Appointments.IgnoreQueryFilters().CountAsync()).Should().Be(1);
        await dispatcher.Received(1).DispatchStaffNotificationAsync(
            Arg.Any<Appointment>(),
            "booked",
            Arg.Any<CancellationToken>());
        await dispatcher.Received(1).DispatchAlertAsync(
            Arg.Any<Appointment>(),
            AppointmentAlertKinds.Booked,
            Arg.Any<CancellationToken>());

        // Second patient attempts to book the exact same occupied slot -> must reject & cancel back to patient
        var collidingEvent = firstEvent with
        {
            Id = Guid.NewGuid(),
            DraftId = Guid.NewGuid(),
            PatientId = patientBId,
            PatientFirstName = "Pedro",
            PatientLastName = "Santos",
        };
        await handler.HandleAsync(
            collidingEvent,
            MessagingTestKit.Delivered(
                InteropTypes.PatientAppointmentBooked,
                Party.ForPatient(patientBId.ToString()),
                MessagingTestKit.ClinicParty(TenantId, clinicId),
                collidingEvent.DraftId,
                collidingEvent),
            CancellationToken.None);

        (await db.Appointments.IgnoreQueryFilters().CountAsync()).Should().Be(1);
        (await db.InteropOutbox.AsNoTracking().AnyAsync(m =>
            m.Type == InteropTypes.ClinicAppointmentUpdated &&
            m.CorrelationId == collidingEvent.DraftId &&
            m.EnvelopeJson.Contains("Cancelled"))).Should().BeTrue();
    }

    [Fact]
    public async Task UnassignedPatientBooking_IngestsAsPending_AndConfirmRequiresAndAssignsDoctorAndSlot()
    {
        var clinicId = Guid.NewGuid();
        var doctorId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var clinicCtx = Substitute.For<IClinicContext>();
        clinicCtx.ClinicId.Returns(clinicId);
        clinicCtx.TenantId.Returns(TenantId);
        clinicCtx.StaffName.Returns("Front Desk");

        var (db, uow, sieve) = TestDbHelper.CreateTestContext(clinicCtx);
        MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Demo Family Clinic");
        db.StaffMembers.Add(new StaffMember
        {
            Id = doctorId,
            ClinicId = clinicId,
            TenantId = TenantId,
            FirstName = "Elena",
            LastName = "Mendoza",
            Role = StaffRole.Doctor,
            IsActive = true,
            IsDirectoryOptIn = true,
        });
        await db.SaveChangesAsync();

        var preferredDate = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(8).AddDays(4));
        var dispatcher = Substitute.For<IAppointmentNotificationDispatcher>();
        var bookedHandler = new AppointmentBookedHandler(
            db, MessagingTestKit.Recipient(db), new InteropPublisher(db), NullLogger<AppointmentBookedHandler>.Instance, dispatcher: dispatcher);

        var bookedEvent = new AppointmentBookedEvent
        {
            Id = Guid.NewGuid(),
            DraftId = Guid.NewGuid(),
            PatientId = patientId,
            PatientFirstName = "Ana",
            PatientLastName = "Reyes",
            ProviderId = null,
            ProviderName = null,
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = preferredDate,
            PreferredTime = null,
            RequiresClinicAssignment = true,
            AppointmentType = "InPerson",
            Reason = "General Consultation",
            TermsAccepted = true,
            TermsAcceptedAtUtc = DateTime.UtcNow,
            CreatedAt = DateTime.UtcNow,
        };

        await bookedHandler.HandleAsync(
            bookedEvent,
            MessagingTestKit.Delivered(
                InteropTypes.PatientAppointmentBooked,
                Party.ForPatient(patientId.ToString()),
                MessagingTestKit.ClinicParty(TenantId, clinicId),
                bookedEvent.DraftId,
                bookedEvent),
            CancellationToken.None);

        var ingested = await db.Appointments.IgnoreQueryFilters().SingleAsync();
        ingested.Status.Should().Be(AppointmentStatus.Pending);
        ingested.DoctorId.Should().BeNull();
        ingested.IsTimeSlotUnassigned.Should().BeTrue();

        var outboxSnap = await db.InteropOutbox.AsNoTracking()
            .SingleAsync(m => m.Type == InteropTypes.ClinicAppointmentUpdated && m.CorrelationId == bookedEvent.DraftId);
        var emitted = InteropEnvelope.FromJson(outboxSnap.EnvelopeJson).GetPayload<ClinicAppointmentUpdatedEvent>();
        emitted.Should().NotBeNull();
        emitted!.Appointments.Single().IsTimeSlotUnassigned.Should().BeTrue();
        emitted.Appointments.Single().Status.Should().Be("Pending");
        emitted.Appointments.Single().Provider.Name.Should().Be("To be assigned");

        var repo = TestDbHelper.CreateRepository<Appointment>(db, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(db, sieve);
        var staffRepo = TestDbHelper.CreateRepository<StaffMember>(db, sieve);
        var syncPub = Substitute.For<IPatientAppointmentPublisher>();
        var confirmHandler = new ConfirmAppointmentCommandHandler(
            repo, uow, clinicCtx, dispatcher, null, patientRepo, null, syncPub, staffRepo: staffRepo);

        // Confirming without assigning a doctor or time slot must throw ConflictException.
        await Assert.ThrowsAsync<ConflictException>(() =>
            confirmHandler.Handle(new ConfirmAppointmentCommand(ingested.Id), CancellationToken.None));

        // Assigning doctor only while leaving time unassigned must still throw ConflictException.
        await Assert.ThrowsAsync<ConflictException>(() =>
            confirmHandler.Handle(new ConfirmAppointmentCommand(ingested.Id, DoctorId: doctorId), CancellationToken.None));

        // Assign doctor AND move to closest available date/time -> confirms & clears IsTimeSlotUnassigned.
        var assignedDate = preferredDate.AddDays(1);
        var assignedSlotUtc = assignedDate.ToDateTime(new TimeOnly(6, 30), DateTimeKind.Utc); // 14:30 Manila
        var confirmed = await confirmHandler.Handle(
            new ConfirmAppointmentCommand(
                ingested.Id,
                DoctorId: doctorId,
                ScheduledAt: assignedSlotUtc,
                DurationMinutes: 30,
                AssignmentNote: "Moved to closest available date."),
            CancellationToken.None);

        confirmed.Status.Should().Be(AppointmentStatus.Confirmed);
        confirmed.DoctorId.Should().Be(doctorId);
        confirmed.DoctorName.Should().Be("Dr. Elena Mendoza");
        confirmed.IsTimeSlotUnassigned.Should().BeFalse();
        confirmed.ScheduledAt.Should().Be(assignedSlotUtc);
        confirmed.Notes.Should().Contain("Moved to closest available date.");

        await syncPub.Received(1).PublishAppointmentUpdatedAsync(
            Arg.Is<ClinicPushAppointmentsPayload>(p =>
                p.Appointments.Any(a =>
                    a.Status == "Confirmed" &&
                    !a.IsTimeSlotUnassigned &&
                    a.Provider.Id == doctorId.ToString() &&
                    a.Provider.Name == "Dr. Elena Mendoza")),
            Arg.Any<CancellationToken>());
    }
}
