using System.Text.Json;
using ClinicEz.Patient.Application.Features.Appointments;
using ClinicEz.Patient.Application.Features.Appointments.Commands.RescheduleAppointment;
using ClinicEz.Patient.Application.Features.Appointments.Interop;
using ClinicEz.Patient.Application.Features.Appointments.Queries.GetAppointments;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Patient.Infrastructure.Persistence;
using ClinicEz.Patient.Infrastructure.Services.Home;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;

namespace ClinicEz.Patient.Application.Tests.Features.Appointments;

public sealed class Issue333AppointmentProviderAttributionTests
{
    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    [Fact]
    public async Task GetAppointments_SelfHealsLegacyAttendingPhysicianSnapshotFromLinkedBookingDraft()
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var providerId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        var appointmentId = Guid.NewGuid();

        var patientRepo = Substitute.For<IPatientRepository>();
        var appointmentRepo = Substitute.For<IAppointmentRepository>();
        var clinicRepo = Substitute.For<IClinicRepository>();
        var draftRepo = Substitute.For<IBookingDraftRepository>();

        patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new Domain.Entities.Patient { Id = patientId, FirstName = "Juan", LastName = "Dela Cruz" });

        var clinic = new Clinic
        {
            Id = clinicId,
            Name = "Nextstep OPD",
            TenantId = "tenant_a",
            HealthcareProviders =
            [
                new ClinicHealthcareProvider
                {
                    Id = providerId,
                    ClinicId = clinicId,
                    Name = "Dr. Justine Mae Tabasan",
                    Specialty = "Internal Medicine",
                    AvatarUrl = "https://cdn.clinicez.net/tabasan.jpg"
                }
            ]
        };
        clinicRepo.GetByIdsAsync(Arg.Any<IEnumerable<Guid>>(), Arg.Any<CancellationToken>())
            .Returns([clinic]);

        var legacySnapshot = new ClinicAppointmentSnapshotDto
        {
            Id = appointmentId.ToString(),
            ClinicId = clinicId.ToString(),
            ClinicName = "Nextstep OPD",
            Provider = new ClinicAppointmentProviderDto
            {
                Id = Guid.Empty.ToString(),
                Name = "Attending Physician"
            },
            ScheduledAt = new DateTime(2026, 12, 2, 9, 30, 0, DateTimeKind.Utc).ToString("O"),
            DurationMinutes = 30,
            Status = "Confirmed",
            DraftId = draftId
        };

        appointmentRepo.GetByPatientAsync(patientId, Arg.Any<CancellationToken>())
            .Returns([
                new Appointment
                {
                    Id = appointmentId,
                    PatientId = patientId,
                    ClinicId = clinicId,
                    ProviderId = Guid.Empty,
                    Status = AppointmentStatus.Confirmed,
                    ScheduledAt = new DateTime(2026, 12, 2, 9, 30, 0, DateTimeKind.Utc),
                    DurationMinutes = 30,
                    RawJson = JsonSerializer.Serialize(legacySnapshot)
                }
            ]);

        draftRepo.GetByPatientAsync(patientId, null, Arg.Any<CancellationToken>())
            .Returns([
                new BookingDraft
                {
                    Id = draftId,
                    PatientId = patientId,
                    ClinicId = clinicId,
                    ProviderId = providerId,
                    ProviderName = "Dr. Justine Mae Tabasan",
                    Status = BookingDraftStatus.Ready
                }
            ]);

        var handler = new GetAppointmentsQueryHandler(patientRepo, appointmentRepo, clinicRepo, draftRepo);
        var result = await handler.Handle(new GetAppointmentsQuery(patientId), CancellationToken.None);

        var dto = result.Items.Should().ContainSingle().Subject;
        dto.Provider.Id.Should().Be(providerId);
        dto.Provider.Name.Should().Be("Dr. Justine Mae Tabasan");
        dto.Provider.Specialty.Should().Be("Internal Medicine");
        dto.Provider.AvatarUrl.Should().Be("https://cdn.clinicez.net/tabasan.jpg");
    }

    [Fact]
    public async Task GetAppointments_MatchesClinicProviderByPractitionerIdAndFallsBackCleanlyWhenUnassigned()
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var providerId = Guid.NewGuid();
        var practitionerId = Guid.NewGuid();

        var patientRepo = Substitute.For<IPatientRepository>();
        var appointmentRepo = Substitute.For<IAppointmentRepository>();
        var clinicRepo = Substitute.For<IClinicRepository>();

        patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new Domain.Entities.Patient { Id = patientId, FirstName = "Juan", LastName = "Dela Cruz" });

        clinicRepo.GetByIdsAsync(Arg.Any<IEnumerable<Guid>>(), Arg.Any<CancellationToken>())
            .Returns([
                new Clinic
                {
                    Id = clinicId,
                    Name = "Nextstep OPD",
                    HealthcareProviders =
                    [
                        new ClinicHealthcareProvider
                        {
                            Id = providerId,
                            PractitionerId = practitionerId,
                            ClinicId = clinicId,
                            Name = "Dr. Justine Mae Tabasan",
                            Specialty = "Cardiology"
                        }
                    ]
                }
            ]);

        var emptyProviderSnapshot = JsonSerializer.Serialize(new ClinicAppointmentSnapshotDto
        {
            Id = Guid.NewGuid().ToString(),
            ClinicId = clinicId.ToString(),
            ClinicName = "Nextstep OPD",
            Provider = new ClinicAppointmentProviderDto { Id = "", Name = "" },
            Status = "Confirmed"
        });

        appointmentRepo.GetByPatientAsync(patientId, Arg.Any<CancellationToken>())
            .Returns([
                new Appointment
                {
                    Id = Guid.NewGuid(),
                    PatientId = patientId,
                    ClinicId = clinicId,
                    ProviderId = practitionerId,
                    Status = AppointmentStatus.Confirmed,
                    ScheduledAt = new DateTime(2026, 12, 2, 9, 30, 0, DateTimeKind.Utc),
                    DurationMinutes = 30,
                    RawJson = "{}"
                },
                new Appointment
                {
                    Id = Guid.NewGuid(),
                    PatientId = patientId,
                    ClinicId = clinicId,
                    ProviderId = Guid.Empty,
                    Status = AppointmentStatus.Confirmed,
                    ScheduledAt = new DateTime(2026, 12, 3, 9, 30, 0, DateTimeKind.Utc),
                    DurationMinutes = 30,
                    RawJson = emptyProviderSnapshot
                },
                new Appointment
                {
                    Id = Guid.NewGuid(),
                    PatientId = patientId,
                    ClinicId = clinicId,
                    ProviderId = Guid.Empty,
                    Status = AppointmentStatus.Pending,
                    ScheduledAt = new DateTime(2026, 12, 4, 9, 30, 0, DateTimeKind.Utc),
                    DurationMinutes = 30,
                    RawJson = emptyProviderSnapshot
                }
            ]);

        var handler = new GetAppointmentsQueryHandler(patientRepo, appointmentRepo, clinicRepo);
        var result = await handler.Handle(new GetAppointmentsQuery(patientId), CancellationToken.None);

        result.Items.Should().HaveCount(3);
        result.Items[0].Provider.Id.Should().Be(providerId);
        result.Items[0].Provider.Name.Should().Be("Dr. Justine Mae Tabasan");
        result.Items[1].Provider.Name.Should().Be("Attending Physician");
        result.Items[2].Provider.Name.Should().Be("To be assigned");
    }

    [Fact]
    public async Task ClinicAppointmentUpdatedInteropHandler_EnrichesGenericProviderFromOwnedBookingDraft()
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var providerId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        var appointmentId = Guid.NewGuid();

        var apptRepo = Substitute.For<IAppointmentRepository>();
        var clinicRepo = Substitute.For<IClinicRepository>();
        var patientRepo = Substitute.For<IPatientRepository>();
        var draftRepo = Substitute.For<IBookingDraftRepository>();
        var uow = Substitute.For<IUnitOfWork>();

        clinicRepo.GetByIdAsync(clinicId, Arg.Any<CancellationToken>())
            .Returns(new Clinic
            {
                Id = clinicId,
                TenantId = "tenant_a",
                Name = "Nextstep OPD",
                HealthcareProviders =
                [
                    new ClinicHealthcareProvider
                    {
                        Id = providerId,
                        ClinicId = clinicId,
                        Name = "Dr. Justine Mae Tabasan",
                        Specialty = "Internal Medicine"
                    }
                ]
            });

        patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new Domain.Entities.Patient { Id = patientId, FirstName = "Juan", LastName = "Dela Cruz" });

        draftRepo.GetByIdAsync(draftId, Arg.Any<CancellationToken>())
            .Returns(new BookingDraft
            {
                Id = draftId,
                PatientId = patientId,
                ClinicId = clinicId,
                ProviderId = providerId,
                ProviderName = "Dr. Justine Mae Tabasan",
                Status = BookingDraftStatus.Ready
            });

        Appointment? persisted = null;
        apptRepo.AddAsync(Arg.Do<Appointment>(a => persisted = a), Arg.Any<CancellationToken>())
            .Returns(Task.CompletedTask);

        var payload = new ClinicAppointmentUpdatedEvent
        {
            ClinicId = clinicId,
            TenantId = "tenant_a",
            PatientId = patientId,
            Appointments =
            [
                new ClinicAppointmentSnapshotDto
                {
                    Id = appointmentId.ToString(),
                    ClinicId = clinicId.ToString(),
                    ClinicName = "Nextstep OPD",
                    Provider = new ClinicAppointmentProviderDto
                    {
                        Id = Guid.Empty.ToString(),
                        Name = "Attending Physician"
                    },
                    ScheduledAt = new DateTime(2026, 12, 2, 9, 30, 0, DateTimeKind.Utc).ToString("O"),
                    DurationMinutes = 30,
                    Status = "Confirmed",
                    Subject = "Annual Physical",
                    DraftId = draftId
                }
            ]
        };

        var envelope = InteropEnvelope.Create(
            InteropTypes.ClinicAppointmentUpdated,
            Party.ForFacility("tenant_a", clinicId.ToString(), FacilityType.Clinic),
            Party.ForPatient(patientId.ToString()),
            Guid.NewGuid(),
            payload);

        var handler = new ClinicAppointmentUpdatedInteropHandler(
            apptRepo, clinicRepo, patientRepo, uow, NullLogger<ClinicAppointmentUpdatedInteropHandler>.Instance, draftRepo);
        await handler.HandleAsync(payload, new InteropMessageContext(envelope), CancellationToken.None);

        persisted.Should().NotBeNull();
        persisted!.ProviderId.Should().Be(providerId);
        persisted.Subject.Should().Be("Annual Physical");

        var savedSnapshot = AppointmentProviderResolver.TryDeserializeSnapshot(persisted.RawJson);
        savedSnapshot!.Provider.Id.Should().Be(providerId.ToString());
        savedSnapshot.Provider.Name.Should().Be("Dr. Justine Mae Tabasan");
    }

    [Fact]
    public async Task RescheduleAppointment_PreservesProviderAttributionOnAppointmentBookedEvent()
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var providerId = Guid.NewGuid();
        var practitionerId = Guid.NewGuid();
        var appointmentId = Guid.NewGuid();
        var now = new DateTimeOffset(2026, 12, 1, 8, 0, 0, TimeSpan.Zero);

        var apptRepo = Substitute.For<IAppointmentRepository>();
        var draftRepo = Substitute.For<IBookingDraftRepository>();
        var clinicRepo = Substitute.For<IClinicRepository>();
        var patientRepo = Substitute.For<IPatientRepository>();
        var publisher = Substitute.For<IInteropPublisher>();
        var uow = Substitute.For<IUnitOfWork>();

        patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new Domain.Entities.Patient { Id = patientId, FirstName = "Juan", LastName = "Dela Cruz", Mobile = "09171234567" });

        clinicRepo.GetByIdAsync(clinicId, Arg.Any<CancellationToken>())
            .Returns(new Clinic
            {
                Id = clinicId,
                TenantId = "tenant_a",
                Name = "Nextstep OPD",
                HealthcareProviders =
                [
                    new ClinicHealthcareProvider
                    {
                        Id = providerId,
                        PractitionerId = practitionerId,
                        ClinicId = clinicId,
                        Name = "Dr. Justine Mae Tabasan",
                        Specialty = "Internal Medicine"
                    }
                ]
            });

        apptRepo.GetByIdAsync(appointmentId, Arg.Any<CancellationToken>())
            .Returns(new Appointment
            {
                Id = appointmentId,
                PatientId = patientId,
                ClinicId = clinicId,
                ProviderId = providerId,
                Status = AppointmentStatus.Confirmed,
                ScheduledAt = now.UtcDateTime.AddDays(1),
                DurationMinutes = 30,
                RawJson = JsonSerializer.Serialize(new ClinicAppointmentSnapshotDto
                {
                    Id = appointmentId.ToString(),
                    ClinicId = clinicId.ToString(),
                    ClinicName = "Nextstep OPD",
                    Provider = new ClinicAppointmentProviderDto { Id = providerId.ToString(), Name = "Dr. Justine Mae Tabasan" },
                    Status = "Confirmed"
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

        var handler = new RescheduleAppointmentCommandHandler(
            apptRepo, draftRepo, clinicRepo, patientRepo, publisher, uow, new FixedTimeProvider(now));

        var result = await handler.Handle(
            new RescheduleAppointmentCommand(patientId, appointmentId, now.UtcDateTime.AddDays(3), "Conflict"),
            CancellationToken.None);

        result.Provider.Id.Should().Be(providerId);
        result.Provider.Name.Should().Be("Dr. Justine Mae Tabasan");
        published.Should().NotBeNull();
        published!.ProviderId.Should().Be(providerId);
        published.ProviderName.Should().Be("Dr. Justine Mae Tabasan");
        published.CanonicalProviderId.Should().Be(practitionerId);
    }

    [Fact]
    public async Task PatientHomeService_ResolvesNestedSnapshotProviderAndDraftFallback()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"HomeProvider_{Guid.NewGuid():N}")
            .Options;
        await using var db = new ApplicationDbContext(options);

        var now = new DateTimeOffset(2026, 12, 1, 8, 0, 0, TimeSpan.Zero);
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        var apptId = Guid.NewGuid();

        db.Patients.Add(new Domain.Entities.Patient
        {
            Id = patientId,
            FirstName = "Juan",
            LastName = "Dela Cruz",
            ClinicEzId = "PC-3330-01"
        });
        db.Clinics.Add(new Clinic
        {
            Id = clinicId,
            Name = "Nextstep OPD",
            IsPublic = true
        });
        db.BookingDrafts.Add(new BookingDraft
        {
            Id = draftId,
            ClientId = Guid.NewGuid(),
            PatientId = patientId,
            ClinicId = clinicId,
            ProviderId = Guid.NewGuid(),
            ProviderName = "Dr. Justine Mae Tabasan",
            Status = BookingDraftStatus.Ready
        });
        db.Appointments.Add(new Appointment
        {
            Id = apptId,
            PatientId = patientId,
            ClinicId = clinicId,
            ProviderId = Guid.Empty,
            Status = AppointmentStatus.Confirmed,
            ScheduledAt = now.UtcDateTime.AddDays(1),
            DurationMinutes = 30,
            RawJson = JsonSerializer.Serialize(new ClinicAppointmentSnapshotDto
            {
                Id = apptId.ToString(),
                ClinicId = clinicId.ToString(),
                ClinicName = "Nextstep OPD",
                Provider = new ClinicAppointmentProviderDto { Id = Guid.Empty.ToString(), Name = "Attending Physician" },
                Status = "Confirmed",
                DraftId = draftId
            })
        });
        await db.SaveChangesAsync();

        var service = new PatientHomeService(db, new FixedTimeProvider(now));
        var dash = await service.GetHomeDashboardAsync(patientId);

        dash.Appointments.UpcomingItems.Should().ContainSingle();
        dash.Appointments.UpcomingItems[0].ProviderName.Should().Be("Dr. Justine Mae Tabasan");

        var checkIn = await service.CheckInAppointmentAsync(patientId, apptId);
        checkIn.ProviderName.Should().Be("Dr. Justine Mae Tabasan");
    }

    [Fact]
    public async Task ClinicAppointmentUpdatedInteropHandler_TracksIsTimeSlotUnassignedLifecycleAcrossPendingAndConfirmed()
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var doctorId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        var appointmentId = Guid.NewGuid();

        var apptRepo = Substitute.For<IAppointmentRepository>();
        var clinicRepo = Substitute.For<IClinicRepository>();
        var patientRepo = Substitute.For<IPatientRepository>();
        var draftRepo = Substitute.For<IBookingDraftRepository>();
        var uow = Substitute.For<IUnitOfWork>();

        clinicRepo.GetByIdAsync(clinicId, Arg.Any<CancellationToken>())
            .Returns(new Clinic
            {
                Id = clinicId,
                TenantId = "tenant_a",
                Name = "Multi-Doc Clinic",
                HealthcareProviders =
                [
                    new ClinicHealthcareProvider
                    {
                        Id = doctorId,
                        ClinicId = clinicId,
                        Name = "Dr. Elena Mendoza",
                        Specialty = "Family Medicine"
                    }
                ]
            });
        clinicRepo.GetByIdsAsync(Arg.Any<IEnumerable<Guid>>(), Arg.Any<CancellationToken>())
            .Returns([new Clinic { Id = clinicId, TenantId = "tenant_a", Name = "Multi-Doc Clinic" }]);

        var patient = new Domain.Entities.Patient { Id = patientId, FirstName = "Juan", LastName = "Dela Cruz" };
        patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>()).Returns(patient);

        Appointment? stored = null;
        apptRepo.GetByIdAsync(appointmentId, Arg.Any<CancellationToken>()).Returns(_ => stored);
        apptRepo.AddAsync(Arg.Do<Appointment>(a => stored = a), Arg.Any<CancellationToken>())
            .Returns(Task.CompletedTask);
        apptRepo.GetByPatientAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(_ => stored is null ? [] : [stored]);

        var interopHandler = new ClinicAppointmentUpdatedInteropHandler(
            apptRepo, clinicRepo, patientRepo, uow, NullLogger<ClinicAppointmentUpdatedInteropHandler>.Instance, draftRepo);
        var queryHandler = new GetAppointmentsQueryHandler(patientRepo, apptRepo, clinicRepo, draftRepo);

        var pendingPayload = new ClinicAppointmentUpdatedEvent
        {
            ClinicId = clinicId,
            TenantId = "tenant_a",
            PatientId = patientId,
            Appointments =
            [
                new ClinicAppointmentSnapshotDto
                {
                    Id = appointmentId.ToString(),
                    ClinicId = clinicId.ToString(),
                    ClinicName = "Multi-Doc Clinic",
                    Provider = new ClinicAppointmentProviderDto { Id = Guid.Empty.ToString(), Name = "To be assigned" },
                    ScheduledAt = new DateTime(2026, 12, 10, 1, 0, 0, DateTimeKind.Utc).ToString("O"),
                    DurationMinutes = 30,
                    Status = "Pending",
                    DraftId = draftId,
                    IsTimeSlotUnassigned = true
                }
            ]
        };
        var envelope1 = InteropEnvelope.Create(
            InteropTypes.ClinicAppointmentUpdated,
            Party.ForFacility("tenant_a", clinicId.ToString(), FacilityType.Clinic),
            Party.ForPatient(patientId.ToString()),
            Guid.NewGuid(),
            pendingPayload);

        await interopHandler.HandleAsync(pendingPayload, new InteropMessageContext(envelope1), CancellationToken.None);

        var pendingList = await queryHandler.Handle(new GetAppointmentsQuery(patientId), CancellationToken.None);
        pendingList.Items.Should().ContainSingle();
        pendingList.Items[0].Status.Should().Be("Pending");
        pendingList.Items[0].IsTimeSlotUnassigned.Should().BeTrue();
        pendingList.Items[0].Provider.Name.Should().Be("To be assigned");

        // Now clinic assigns doctor + slot and confirms
        var confirmedPayload = pendingPayload with
        {
            Appointments =
            [
                new ClinicAppointmentSnapshotDto
                {
                    Id = appointmentId.ToString(),
                    ClinicId = clinicId.ToString(),
                    ClinicName = "Multi-Doc Clinic",
                    Provider = new ClinicAppointmentProviderDto
                    {
                        Id = doctorId.ToString(),
                        Name = "Dr. Elena Mendoza",
                        Specialty = "Family Medicine"
                    },
                    ScheduledAt = new DateTime(2026, 12, 11, 6, 30, 0, DateTimeKind.Utc).ToString("O"),
                    DurationMinutes = 30,
                    Status = "Confirmed",
                    DraftId = draftId,
                    IsTimeSlotUnassigned = false
                }
            ]
        };
        var envelope2 = InteropEnvelope.Create(
            InteropTypes.ClinicAppointmentUpdated,
            Party.ForFacility("tenant_a", clinicId.ToString(), FacilityType.Clinic),
            Party.ForPatient(patientId.ToString()),
            Guid.NewGuid(),
            confirmedPayload);

        await interopHandler.HandleAsync(confirmedPayload, new InteropMessageContext(envelope2), CancellationToken.None);

        var confirmedList = await queryHandler.Handle(new GetAppointmentsQuery(patientId), CancellationToken.None);
        confirmedList.Items.Should().ContainSingle();
        confirmedList.Items[0].Status.Should().Be("Confirmed");
        confirmedList.Items[0].IsTimeSlotUnassigned.Should().BeFalse();
        confirmedList.Items[0].Provider.Id.Should().Be(doctorId);
        confirmedList.Items[0].Provider.Name.Should().Be("Dr. Elena Mendoza");
    }

    [Fact]
    public async Task ClinicAppointmentUpdatedInteropHandler_OpenClinicBooking_ActivatesAutoMembershipWithoutOverridingExplicitJoin()
    {
        var clinicId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var doctorId = Guid.NewGuid();
        var appointmentId = Guid.NewGuid();

        var apptRepo = Substitute.For<IAppointmentRepository>();
        var clinicRepo = Substitute.For<IClinicRepository>();
        var patientRepo = Substitute.For<IPatientRepository>();
        var uow = Substitute.For<IUnitOfWork>();
        var draftRepo = Substitute.For<IBookingDraftRepository>();
        var membershipRepo = Substitute.For<IClinicMembershipRepository>();

        var openClinic = new Clinic
        {
            Id = clinicId,
            TenantId = "tenant_a",
            Name = "Open Care Clinic",
            IsPublic = true,
            IsGated = false,
            HealthcareProviders = []
        };
        clinicRepo.GetByIdAsync(clinicId, Arg.Any<CancellationToken>()).Returns(openClinic);
        patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new Domain.Entities.Patient { Id = patientId, FirstName = "Juan", LastName = "Dela Cruz" });
        apptRepo.GetByIdAsync(appointmentId, Arg.Any<CancellationToken>()).Returns((Appointment?)null);

        var payload = new ClinicAppointmentUpdatedEvent
        {
            ClinicId = clinicId,
            TenantId = "tenant_a",
            PatientId = patientId,
            Appointments =
            [
                new ClinicAppointmentSnapshotDto
                {
                    Id = appointmentId.ToString(),
                    ClinicId = clinicId.ToString(),
                    ClinicName = "Open Care Clinic",
                    Provider = new ClinicAppointmentProviderDto { Id = doctorId.ToString(), Name = "Dr. Ana Cruz" },
                    ScheduledAt = new DateTime(2026, 12, 11, 6, 30, 0, DateTimeKind.Utc).ToString("O"),
                    DurationMinutes = 30,
                    Status = "Confirmed"
                }
            ]
        };
        var envelope = InteropEnvelope.Create(
            InteropTypes.ClinicAppointmentUpdated,
            Party.ForFacility("tenant_a", clinicId.ToString(), FacilityType.Clinic),
            Party.ForPatient(patientId.ToString()),
            Guid.NewGuid(),
            payload);

        var handler = new ClinicAppointmentUpdatedInteropHandler(
            apptRepo, clinicRepo, patientRepo, uow, NullLogger<ClinicAppointmentUpdatedInteropHandler>.Instance, draftRepo, membershipRepo);

        // 1. Missing membership -> creates Active membership
        membershipRepo.GetByPatientAndClinicAsync(patientId, clinicId, Arg.Any<CancellationToken>())
            .Returns((ClinicMembership?)null);
        await handler.HandleAsync(payload, new InteropMessageContext(envelope), CancellationToken.None);
        await membershipRepo.Received(1).AddAsync(
            Arg.Is<ClinicMembership>(m => m.PatientId == patientId && m.ClinicId == clinicId && m.Status == ClinicMembershipStatus.Active),
            Arg.Any<CancellationToken>());

        // 2. Legacy auto-created Pending membership (ConsentedAt == null) -> promotes to Active
        var legacyMembership = new ClinicMembership
        {
            PatientId = patientId,
            ClinicId = clinicId,
            Status = ClinicMembershipStatus.Pending,
            ConsentedAt = null
        };
        membershipRepo.GetByPatientAndClinicAsync(patientId, clinicId, Arg.Any<CancellationToken>())
            .Returns(legacyMembership);
        await handler.HandleAsync(payload, new InteropMessageContext(envelope), CancellationToken.None);
        legacyMembership.Status.Should().Be(ClinicMembershipStatus.Active);
        membershipRepo.Received(1).Update(legacyMembership);

        // 3. Explicit JoinClinic Pending membership (ConsentedAt != null) -> stays Pending
        var explicitJoin = new ClinicMembership
        {
            PatientId = patientId,
            ClinicId = clinicId,
            Status = ClinicMembershipStatus.Pending,
            ConsentedAt = DateTime.UtcNow
        };
        membershipRepo.GetByPatientAndClinicAsync(patientId, clinicId, Arg.Any<CancellationToken>())
            .Returns(explicitJoin);
        await handler.HandleAsync(payload, new InteropMessageContext(envelope), CancellationToken.None);
        explicitJoin.Status.Should().Be(ClinicMembershipStatus.Pending);

        // 4. Gated clinic -> never auto-promotes
        openClinic.IsGated = true;
        var gatedPending = new ClinicMembership
        {
            PatientId = patientId,
            ClinicId = clinicId,
            Status = ClinicMembershipStatus.Pending,
            ConsentedAt = null
        };
        membershipRepo.GetByPatientAndClinicAsync(patientId, clinicId, Arg.Any<CancellationToken>())
            .Returns(gatedPending);
        await handler.HandleAsync(payload, new InteropMessageContext(envelope), CancellationToken.None);
        gatedPending.Status.Should().Be(ClinicMembershipStatus.Pending);
    }
}
