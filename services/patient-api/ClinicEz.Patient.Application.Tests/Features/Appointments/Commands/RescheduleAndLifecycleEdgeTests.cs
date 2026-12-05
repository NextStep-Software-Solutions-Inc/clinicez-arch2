using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Appointments.Commands.CancelAppointment;
using ClinicEz.Patient.Application.Features.Appointments.Commands.RescheduleAppointment;
using ClinicEz.Patient.Application.Features.BookingDrafts;
using ClinicEz.Patient.Application.Features.Clinics;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Patient.Application.Tests.Features.Appointments.Commands;

public sealed class RescheduleAndLifecycleEdgeTests
{
    private readonly IAppointmentRepository _appointmentRepo = Substitute.For<IAppointmentRepository>();
    private readonly IBookingDraftRepository _draftRepo = Substitute.For<IBookingDraftRepository>();
    private readonly IClinicRepository _clinicRepo = Substitute.For<IClinicRepository>();
    private readonly IPatientRepository _patientRepo = Substitute.For<IPatientRepository>();
    private readonly IInteropPublisher _publisher = Substitute.For<IInteropPublisher>();
    private readonly IUnitOfWork _uow = Substitute.For<IUnitOfWork>();
    private readonly ILiveClinicBookingGateway _liveGateway = Substitute.For<ILiveClinicBookingGateway>();
    private readonly IPatientBookingQuotaService _quotaService = Substitute.For<IPatientBookingQuotaService>();

    private static readonly DateTimeOffset FixedNow = new(2026, 12, 5, 0, 0, 0, TimeSpan.Zero);

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    public RescheduleAndLifecycleEdgeTests()
    {
        _uow.SaveChangesAsync(Arg.Any<CancellationToken>()).Returns(1);
    }

    [Fact]
    public async Task CancelAppointment_PublishesInteropEventAndRejectsCompletedAppointment()
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        var apptId = Guid.NewGuid();

        _patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new Domain.Entities.Patient { Id = patientId, FirstName = "Maria", LastName = "Clara" });
        _clinicRepo.GetByIdAsync(clinicId, Arg.Any<CancellationToken>())
            .Returns(new Clinic { Id = clinicId, Name = "Demo Family Clinic", TenantId = "tenant-demo" });

        var confirmed = new Appointment
        {
            Id = apptId,
            PatientId = patientId,
            ClinicId = clinicId,
            Status = AppointmentStatus.Confirmed,
            ScheduledAt = FixedNow.UtcDateTime.AddDays(2),
            DurationMinutes = 30,
            RawJson = JsonSerializer.Serialize(new
            {
                Id = apptId.ToString(),
                ClinicId = clinicId.ToString(),
                ClinicName = "Demo Family Clinic",
                DraftId = draftId,
                PatientId = patientId,
                ScheduledAt = DateTime.UtcNow.AddDays(2).ToString("O"),
                DurationMinutes = 30,
                Status = "Confirmed"
            })
        };
        _appointmentRepo.GetByIdAsync(apptId, Arg.Any<CancellationToken>()).Returns(confirmed);

        var handler = new CancelAppointmentCommandHandler(
            _appointmentRepo, _draftRepo, _clinicRepo, _patientRepo, _uow, _publisher, new FixedClock(FixedNow));

        var res = await handler.Handle(new CancelAppointmentCommand(patientId, apptId, "Need to move"), CancellationToken.None);
        res.Status.Should().Be("Cancelled");

        _publisher.Received(1).Enqueue(
            InteropTypes.PatientAppointmentCancelled,
            Arg.Is<Party>(p => p.PatientId == patientId.ToString()),
            Arg.Is<Party>(p => p.FacilityId == clinicId.ToString() && p.TenantId == "tenant-demo"),
            apptId,
            Arg.Is<AppointmentCancelledEvent>(e =>
                e.AppointmentId == apptId &&
                e.DraftId == draftId &&
                e.PatientId == patientId &&
                e.ClinicId == clinicId &&
                e.TenantId == "tenant-demo" &&
                e.Reason == "Need to move"));

        var completed = new Appointment
        {
            Id = Guid.NewGuid(),
            PatientId = patientId,
            ClinicId = clinicId,
            Status = AppointmentStatus.Completed,
            ScheduledAt = FixedNow.UtcDateTime.AddDays(-1)
        };
        _appointmentRepo.GetByIdAsync(completed.Id, Arg.Any<CancellationToken>()).Returns(completed);

        await Assert.ThrowsAsync<ConflictException>(() =>
            handler.Handle(new CancelAppointmentCommand(patientId, completed.Id, "Late cancel"), CancellationToken.None));
    }

    [Fact]
    public async Task RescheduleAppointment_ValidatesLiveGatewayAndQuotaExcludesSelfAndPreservesComplaint()
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var providerId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        var apptId = Guid.NewGuid();
        var nextTime = FixedNow.UtcDateTime.AddDays(3).AddHours(2);

        _patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new Domain.Entities.Patient { Id = patientId, FirstName = "Maria", LastName = "Clara", Mobile = "+639171234567" });
        var clinic = new Clinic { Id = clinicId, Name = "Demo Family Clinic", TenantId = "tenant-demo", SupportsAppointments = true };
        _clinicRepo.GetByIdAsync(clinicId, Arg.Any<CancellationToken>()).Returns(clinic);

        var appt = new Appointment
        {
            Id = apptId,
            PatientId = patientId,
            ClinicId = clinicId,
            ProviderId = providerId,
            Status = AppointmentStatus.Confirmed,
            ScheduledAt = FixedNow.UtcDateTime.AddDays(1),
            DurationMinutes = 30,
            Subject = "Routine Checkup",
            ChiefComplaint = "Persistent cough for 2 days",
            RawJson = JsonSerializer.Serialize(new
            {
                Id = apptId.ToString(),
                ClinicId = clinicId.ToString(),
                ClinicName = "Demo Family Clinic",
                DraftId = draftId,
                PatientId = patientId,
                Provider = new { Id = providerId.ToString(), Name = "Dr. Elena Mendoza" },
                ScheduledAt = DateTime.UtcNow.AddDays(1).ToString("O"),
                DurationMinutes = 30,
                Status = "Confirmed",
                Subject = "Routine Checkup",
                AppointmentType = "InPerson",
                ChiefComplaint = "Persistent cough for 2 days"
            })
        };
        _appointmentRepo.GetByIdAsync(apptId, Arg.Any<CancellationToken>()).Returns(appt);

        _liveGateway.ValidateBookingAsync(clinic, Arg.Any<ClinicBookingValidationRequestedPayload>(), Arg.Any<CancellationToken>())
            .Returns(new LiveClinicValidationResult(true, true, null, null, false, true, 2, 30));

        var handler = new RescheduleAppointmentCommandHandler(
            _appointmentRepo, _draftRepo, _clinicRepo, _patientRepo, _publisher, _uow,
            new FixedClock(FixedNow), _liveGateway, _quotaService);

        var result = await handler.Handle(
            new RescheduleAppointmentCommand(patientId, apptId, nextTime, "Prefer later day"),
            CancellationToken.None);

        result.Status.Should().Be("Pending");
        result.ChiefComplaint.Should().Be("Persistent cough for 2 days");

        await _liveGateway.Received(1).ValidateBookingAsync(
            clinic,
            Arg.Is<ClinicBookingValidationRequestedPayload>(p =>
                p.ClinicId == clinicId &&
                p.RescheduledAppointmentId == apptId),
            Arg.Any<CancellationToken>());

        await _quotaService.Received(1).ValidateBookingLimitsAsync(
            patientId,
            clinic,
            Arg.Any<DateOnly>(),
            Arg.Any<string>(),
            Arg.Any<int>(),
            Arg.Any<int?>(),
            excludeDraftId: null,
            ct: Arg.Any<CancellationToken>(),
            excludeAppointmentId: apptId);

        _publisher.Received(1).Enqueue(
            InteropTypes.PatientAppointmentBooked,
            Arg.Any<Party>(),
            Arg.Any<Party>(),
            draftId,
            Arg.Is<AppointmentBookedEvent>(e =>
                e.RescheduledAppointmentId == apptId &&
                e.AppointmentType == "InPerson" &&
                e.ChiefComplaint == "Persistent cough for 2 days"));
    }

    [Fact]
    public void ClinicAccessHelper_IsClinicEffectivelyOnline_RespectsOfflineFlagTenantAndHeartbeat()
    {
        var utcNow = FixedNow.UtcDateTime;

        ClinicAccessHelper.IsClinicEffectivelyOnline(
            new Clinic { Id = Guid.NewGuid(), Name = "Unconnected Seed Clinic", TenantId = null, IsClinicOnline = true }, utcNow)
            .Should().BeFalse();

        ClinicAccessHelper.IsClinicEffectivelyOnline(
            new Clinic { Id = Guid.NewGuid(), Name = "Offline Clinic", TenantId = "tenant-offline", IsClinicOnline = false }, utcNow)
            .Should().BeFalse();

        ClinicAccessHelper.IsClinicEffectivelyOnline(
            new Clinic
            {
                Id = Guid.NewGuid(),
                Name = "Stale Local Node",
                TenantId = "tenant-stale",
                DeploymentMode = "OnPremise",
                IsClinicOnline = true,
                LastHeartbeatAtUtc = utcNow.AddMinutes(-60),
            }, utcNow)
            .Should().BeFalse();

        ClinicAccessHelper.IsClinicEffectivelyOnline(
            new Clinic
            {
                Id = Guid.NewGuid(),
                Name = "Active Local Node",
                TenantId = "tenant-active",
                DeploymentMode = "OnPremise",
                IsClinicOnline = true,
                LastHeartbeatAtUtc = utcNow.AddSeconds(-30),
            }, utcNow)
            .Should().BeTrue();
    }

    [Fact]
    public async Task RescheduleAppointment_PreservesTeleconsultMetadataAndSupportsUnassignedProviderDateOnly()
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var apptId = Guid.NewGuid();
        var callId = Guid.NewGuid();
        var nextTime = FixedNow.UtcDateTime.AddDays(4).AddHours(1);

        _patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new Domain.Entities.Patient { Id = patientId, FirstName = "Maria", LastName = "Clara" });
        var clinic = new Clinic
        {
            Id = clinicId,
            Name = "Metro Multi-Specialty Clinic",
            Address = "Ayala Ave., Makati, Metro Manila",
            TenantId = "demo-health",
            SupportsAppointments = true,
            SupportsTeleconsult = true
        };
        _clinicRepo.GetByIdAsync(clinicId, Arg.Any<CancellationToken>()).Returns(clinic);

        var appt = new Appointment
        {
            Id = apptId,
            PatientId = patientId,
            ClinicId = clinicId,
            ProviderId = Guid.Empty,
            Status = AppointmentStatus.Pending,
            ScheduledAt = FixedNow.UtcDateTime.AddDays(2),
            DurationMinutes = 30,
            ServiceType = "Teleconsult",
            Subject = "Video Checkup",
            RawJson = JsonSerializer.Serialize(new
            {
                Id = apptId.ToString(),
                ClinicId = clinicId.ToString(),
                ClinicName = "Metro Multi-Specialty Clinic",
                Provider = new { Id = Guid.Empty.ToString(), Name = "Clinic Assigns" },
                ScheduledAt = FixedNow.UtcDateTime.AddDays(2).ToString("O"),
                DurationMinutes = 30,
                Status = "Pending",
                AppointmentType = "Teleconsult",
                IsTeleconsult = true,
                CallId = callId,
                PaymentPolicy = "Prepaid",
                PaymentStatus = "Paid",
                IsTimeSlotUnassigned = true
            })
        };
        _appointmentRepo.GetByIdAsync(apptId, Arg.Any<CancellationToken>()).Returns(appt);

        _liveGateway.ValidateBookingAsync(clinic, Arg.Any<ClinicBookingValidationRequestedPayload>(), Arg.Any<CancellationToken>())
            .Returns(new LiveClinicValidationResult(true, true, null, null, false, true, 2, 30));

        var handler = new RescheduleAppointmentCommandHandler(
            _appointmentRepo, _draftRepo, _clinicRepo, _patientRepo, _publisher, _uow,
            new FixedClock(FixedNow), _liveGateway, _quotaService);

        var result = await handler.Handle(
            new RescheduleAppointmentCommand(patientId, apptId, nextTime, "Need later day", IsTimeSlotUnassigned: true),
            CancellationToken.None);

        result.AppointmentType.Should().Be("Teleconsult");
        result.IsTeleconsult.Should().BeTrue();
        result.CallId.Should().Be(callId);
        result.PaymentPolicy.Should().Be("Prepaid");
        result.PaymentStatus.Should().Be("Paid");
        result.IsTimeSlotUnassigned.Should().BeTrue();
        result.ClinicAddress.Should().Be("Ayala Ave., Makati, Metro Manila");

        _publisher.Received(1).Enqueue(
            InteropTypes.PatientAppointmentBooked,
            Arg.Any<Party>(),
            Arg.Any<Party>(),
            apptId,
            Arg.Is<AppointmentBookedEvent>(e =>
                e.RescheduledAppointmentId == apptId &&
                e.AppointmentType == "Teleconsult" &&
                e.PreferredTime == null));
    }
}
