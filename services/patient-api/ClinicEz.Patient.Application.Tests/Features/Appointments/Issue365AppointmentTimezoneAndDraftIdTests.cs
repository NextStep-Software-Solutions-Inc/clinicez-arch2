using System.Globalization;
using System.Linq.Expressions;
using System.Text.Json;
using ClinicEz.Patient.Application.Features.Appointments.Commands.CancelAppointment;
using ClinicEz.Patient.Application.Features.Appointments.Commands.RescheduleAppointment;
using ClinicEz.Patient.Application.Features.Appointments.Queries.GetAppointments;
using ClinicEz.Patient.Application.Features.Appointments.Queries.GetAvailableSlots;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using NSubstitute;

namespace ClinicEz.Patient.Application.Tests.Features.Appointments;

public sealed class Issue365AppointmentTimezoneAndDraftIdTests
{
    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    [Fact]
    public async Task GetAppointments_ExposesDraftIdFromRawJsonSnapshot()
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var providerId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        var syncedApptId = Guid.NewGuid();
        var directApptId = Guid.NewGuid();

        var patientRepo = Substitute.For<IPatientRepository>();
        var appointmentRepo = Substitute.For<IAppointmentRepository>();
        var clinicRepo = Substitute.For<IClinicRepository>();

        patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new Domain.Entities.Patient { Id = patientId, FirstName = "Juan", LastName = "Dela Cruz" });
        clinicRepo.GetByIdsAsync(Arg.Any<IEnumerable<Guid>>(), Arg.Any<CancellationToken>())
            .Returns([new Clinic { Id = clinicId, Name = "Nextstep OPD" }]);

        appointmentRepo.GetByPatientAsync(patientId, Arg.Any<CancellationToken>())
            .Returns([
                new Appointment
                {
                    Id = syncedApptId,
                    PatientId = patientId,
                    ClinicId = clinicId,
                    ProviderId = providerId,
                    Status = AppointmentStatus.Confirmed,
                    ScheduledAt = new DateTime(2026, 12, 5, 3, 0, 0, DateTimeKind.Utc),
                    DurationMinutes = 30,
                    RawJson = JsonSerializer.Serialize(new ClinicAppointmentSnapshotDto
                    {
                        Id = syncedApptId.ToString(),
                        ClinicId = clinicId.ToString(),
                        ClinicName = "Nextstep OPD",
                        Provider = new ClinicAppointmentProviderDto { Id = providerId.ToString(), Name = "Dr. Lovely Jean Maureal" },
                        ScheduledAt = new DateTime(2026, 12, 5, 3, 0, 0, DateTimeKind.Utc).ToString("O"),
                        DurationMinutes = 30,
                        Status = "Confirmed",
                        DraftId = draftId
                    })
                },
                new Appointment
                {
                    Id = directApptId,
                    PatientId = patientId,
                    ClinicId = clinicId,
                    ProviderId = providerId,
                    Status = AppointmentStatus.Confirmed,
                    ScheduledAt = new DateTime(2026, 12, 6, 3, 0, 0, DateTimeKind.Utc),
                    DurationMinutes = 30,
                    RawJson = JsonSerializer.Serialize(new ClinicAppointmentSnapshotDto
                    {
                        Id = directApptId.ToString(),
                        ClinicId = clinicId.ToString(),
                        ClinicName = "Nextstep OPD",
                        Provider = new ClinicAppointmentProviderDto { Id = providerId.ToString(), Name = "Dr. Lovely Jean Maureal" },
                        ScheduledAt = new DateTime(2026, 12, 6, 3, 0, 0, DateTimeKind.Utc).ToString("O"),
                        DurationMinutes = 30,
                        Status = "Confirmed",
                        DraftId = null
                    })
                }
            ]);

        var handler = new GetAppointmentsQueryHandler(patientRepo, appointmentRepo, clinicRepo);
        var result = await handler.Handle(new GetAppointmentsQuery(patientId), CancellationToken.None);

        result.Items.Should().HaveCount(2);
        result.Items.Single(a => a.Id == syncedApptId).DraftId.Should().Be(draftId);
        result.Items.Single(a => a.Id == directApptId).DraftId.Should().BeNull();
    }

    [Theory]
    [InlineData(2026, 12, 6, 3, 0, 2026, 12, 6, "11:00")]   // 11:00 AM PHT == 03:00 UTC same day
    [InlineData(2026, 12, 5, 23, 30, 2026, 12, 6, "07:30")] // 07:30 AM PHT == 23:30 UTC previous day
    public async Task RescheduleAppointment_SyncedAppointment_EmitsManilaWallClockPreferredDateAndTime(
        int utcYear, int utcMonth, int utcDay, int utcHour, int utcMinute,
        int expYear, int expMonth, int expDay, string expTime)
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var providerId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        var appointmentId = Guid.NewGuid();
        var now = new DateTimeOffset(2026, 12, 1, 0, 0, 0, TimeSpan.Zero);

        var apptRepo = Substitute.For<IAppointmentRepository>();
        var draftRepo = Substitute.For<IBookingDraftRepository>();
        var clinicRepo = Substitute.For<IClinicRepository>();
        var patientRepo = Substitute.For<IPatientRepository>();
        var publisher = Substitute.For<IInteropPublisher>();
        var uow = Substitute.For<IUnitOfWork>();

        patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new Domain.Entities.Patient { Id = patientId, FirstName = "Juan", LastName = "Dela Cruz", Mobile = "09171234567" });
        clinicRepo.GetByIdAsync(clinicId, Arg.Any<CancellationToken>())
            .Returns(new Clinic { Id = clinicId, TenantId = "tenant_a", Name = "Nextstep OPD" });

        apptRepo.GetByIdAsync(appointmentId, Arg.Any<CancellationToken>())
            .Returns(new Appointment
            {
                Id = appointmentId,
                PatientId = patientId,
                ClinicId = clinicId,
                ProviderId = providerId,
                Status = AppointmentStatus.Confirmed,
                ScheduledAt = new DateTime(2026, 12, 5, 2, 0, 0, DateTimeKind.Utc),
                DurationMinutes = 30,
                RawJson = JsonSerializer.Serialize(new ClinicAppointmentSnapshotDto
                {
                    Id = appointmentId.ToString(),
                    ClinicId = clinicId.ToString(),
                    ClinicName = "Nextstep OPD",
                    Provider = new ClinicAppointmentProviderDto { Id = providerId.ToString(), Name = "Dr. Lovely Jean Maureal" },
                    Status = "Confirmed",
                    DraftId = draftId
                })
            });

        AppointmentBookedEvent? published = null;
        publisher.Enqueue(
            Arg.Any<string>(),
            Arg.Any<Party>(),
            Arg.Any<Party>(),
            Arg.Any<Guid>(),
            Arg.Do<AppointmentBookedEvent>(e => published = e),
            Arg.Any<int>(),
            Arg.Any<TimeSpan?>());

        var requestedUtc = new DateTime(utcYear, utcMonth, utcDay, utcHour, utcMinute, 0, DateTimeKind.Utc);
        var handler = new RescheduleAppointmentCommandHandler(
            apptRepo, draftRepo, clinicRepo, patientRepo, publisher, uow, new FixedTimeProvider(now));

        var result = await handler.Handle(
            new RescheduleAppointmentCommand(patientId, appointmentId, requestedUtc, "Schedule conflict"),
            CancellationToken.None);

        result.DraftId.Should().Be(draftId);
        DateTime.Parse(result.ScheduledAt, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind)
            .Should().Be(requestedUtc);
        published.Should().NotBeNull();
        published!.PreferredDate.Should().Be(new DateOnly(expYear, expMonth, expDay));
        published.PreferredTime.Should().Be(expTime);
    }

    [Fact]
    public async Task RescheduleAppointment_UnsyncedDraft_UpdatesDraftInManilaWallClockAndReturnsDraftId()
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        var now = new DateTimeOffset(2026, 12, 1, 0, 0, 0, TimeSpan.Zero);

        var apptRepo = Substitute.For<IAppointmentRepository>();
        var draftRepo = Substitute.For<IBookingDraftRepository>();
        var clinicRepo = Substitute.For<IClinicRepository>();
        var patientRepo = Substitute.For<IPatientRepository>();
        var publisher = Substitute.For<IInteropPublisher>();
        var uow = Substitute.For<IUnitOfWork>();

        patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new Domain.Entities.Patient { Id = patientId, FirstName = "Juan", LastName = "Dela Cruz", Mobile = "09171234567" });
        apptRepo.GetByIdAsync(draftId, Arg.Any<CancellationToken>()).Returns((Appointment?)null);
        clinicRepo.GetByIdAsync(clinicId, Arg.Any<CancellationToken>())
            .Returns(new Clinic { Id = clinicId, TenantId = "tenant_a", Name = "Nextstep OPD" });

        var draft = new BookingDraft
        {
            Id = draftId,
            PatientId = patientId,
            ClinicId = clinicId,
            Status = BookingDraftStatus.Ready,
            PreferredDate = new DateOnly(2026, 12, 5),
            PreferredTime = "10:00",
            Reason = "General Consultation"
        };
        draftRepo.GetByIdAsync(draftId, Arg.Any<CancellationToken>()).Returns(draft);

        var requestedUtc = new DateTime(2026, 12, 6, 3, 0, 0, DateTimeKind.Utc); // 11:00 AM PHT
        var handler = new RescheduleAppointmentCommandHandler(
            apptRepo, draftRepo, clinicRepo, patientRepo, publisher, uow, new FixedTimeProvider(now));

        var result = await handler.Handle(
            new RescheduleAppointmentCommand(patientId, draftId, requestedUtc, "Prefer 11 AM"),
            CancellationToken.None);

        draft.PreferredDate.Should().Be(new DateOnly(2026, 12, 6));
        draft.PreferredTime.Should().Be("11:00");
        result.DraftId.Should().Be(draftId);
        DateTime.Parse(result.ScheduledAt, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind)
            .Should().Be(requestedUtc);
    }

    [Fact]
    public async Task GetAvailableSlots_BlocksUtcStoredManilaAppointmentsAndIgnoresCancelled()
    {
        var clinicId = Guid.NewGuid();
        var providerId = Guid.NewGuid();
        var targetDate = new DateOnly(2026, 12, 7); // Monday
        var now = new DateTimeOffset(2026, 12, 6, 0, 0, 0, TimeSpan.Zero);

        var availabilityRepo = Substitute.For<IProviderAvailabilityRepository>();
        var appointmentRepo = Substitute.For<IAppointmentRepository>();
        var clinicRepo = Substitute.For<IClinicRepository>();

        clinicRepo.GetByIdAsync(clinicId, Arg.Any<CancellationToken>())
            .Returns(new Clinic { Id = clinicId, IsGated = false });

        availabilityRepo.FindAsync(Arg.Any<Expression<Func<ProviderAvailability, bool>>>(), Arg.Any<CancellationToken>())
            .Returns([
                new ProviderAvailability
                {
                    ClinicHealthcareProviderId = providerId,
                    DayOfWeek = DayOfWeek.Monday,
                    StartTime = new TimeSpan(7, 0, 0),
                    EndTime = new TimeSpan(12, 0, 0),
                    IsActive = true
                }
            ]);

        var storedAppointments = new List<Appointment>
        {
            // 07:30 AM PHT on Dec 7 == 23:30 UTC on Dec 6 (crosses UTC midnight!)
            new()
            {
                Id = Guid.NewGuid(),
                ClinicId = clinicId,
                ProviderId = providerId,
                Status = AppointmentStatus.Confirmed,
                ScheduledAt = new DateTime(2026, 12, 6, 23, 30, 0, DateTimeKind.Utc),
                DurationMinutes = 30
            },
            // 10:00 AM PHT on Dec 7 == 02:00 UTC on Dec 7 (Cancelled -> should NOT block)
            new()
            {
                Id = Guid.NewGuid(),
                ClinicId = clinicId,
                ProviderId = providerId,
                Status = AppointmentStatus.Cancelled,
                ScheduledAt = new DateTime(2026, 12, 7, 2, 0, 0, DateTimeKind.Utc),
                DurationMinutes = 30
            },
            // 11:00 AM PHT on Dec 7 == 03:00 UTC on Dec 7 (Confirmed -> MUST block 11:00)
            new()
            {
                Id = Guid.NewGuid(),
                ClinicId = clinicId,
                ProviderId = providerId,
                Status = AppointmentStatus.Confirmed,
                ScheduledAt = new DateTime(2026, 12, 7, 3, 0, 0, DateTimeKind.Utc),
                DurationMinutes = 30
            }
        };

        // Evaluate the actual repository predicate against the in-memory appointment set
        appointmentRepo.FindAsync(Arg.Any<Expression<Func<Appointment, bool>>>(), Arg.Any<CancellationToken>())
            .Returns(call =>
            {
                var predicate = call.Arg<Expression<Func<Appointment, bool>>>().Compile();
                return storedAppointments.Where(predicate).ToList();
            });

        var handler = new GetAvailableSlotsQueryHandler(
            availabilityRepo, appointmentRepo, clinicRepo, timeProvider: new FixedTimeProvider(now));

        var slots = await handler.Handle(new GetAvailableSlotsQuery(clinicId, providerId, targetDate), CancellationToken.None);

        slots.Single(s => s.Time == "07:00").Available.Should().BeTrue();
        slots.Single(s => s.Time == "07:30").Available.Should().BeFalse("07:30 AM PHT (23:30Z prior UTC day) is booked");
        slots.Single(s => s.Time == "10:00").Available.Should().BeTrue("cancelled appointment must not block slot");
        slots.Single(s => s.Time == "11:00").Available.Should().BeFalse("11:00 AM PHT (03:00Z) is booked");
        slots.Single(s => s.Time == "11:30").Available.Should().BeTrue();
    }

    [Fact]
    public async Task CancelAppointment_UnsyncedDraft_ConvertsManilaTimeToUtcAndIncludesDraftId()
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var draftId = Guid.NewGuid();

        var apptRepo = Substitute.For<IAppointmentRepository>();
        var draftRepo = Substitute.For<IBookingDraftRepository>();
        var clinicRepo = Substitute.For<IClinicRepository>();
        var patientRepo = Substitute.For<IPatientRepository>();
        var uow = Substitute.For<IUnitOfWork>();

        patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new Domain.Entities.Patient { Id = patientId, FirstName = "Juan", LastName = "Dela Cruz" });
        apptRepo.GetByIdAsync(draftId, Arg.Any<CancellationToken>()).Returns((Appointment?)null);
        draftRepo.GetByIdAsync(draftId, Arg.Any<CancellationToken>())
            .Returns(new BookingDraft
            {
                Id = draftId,
                PatientId = patientId,
                ClinicId = clinicId,
                PreferredDate = new DateOnly(2026, 12, 5),
                PreferredTime = "11:00",
                Reason = "General Consultation"
            });
        clinicRepo.GetByIdAsync(clinicId, Arg.Any<CancellationToken>())
            .Returns(new Clinic { Id = clinicId, Name = "Nextstep OPD" });

        var handler = new CancelAppointmentCommandHandler(apptRepo, draftRepo, clinicRepo, patientRepo, uow);
        var result = await handler.Handle(new CancelAppointmentCommand(patientId, draftId, "Plans changed"), CancellationToken.None);

        result.DraftId.Should().Be(draftId);
        DateTime.Parse(result.ScheduledAt, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind)
            .Should().Be(new DateTime(2026, 12, 5, 3, 0, 0, DateTimeKind.Utc));
    }
}
