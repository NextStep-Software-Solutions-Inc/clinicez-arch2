using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Appointments;
using ClinicEz.Patient.Application.Features.Appointments.Queries.GetAvailableSlots;
using ClinicEz.Patient.Application.Features.BookingDrafts;
using ClinicEz.Patient.Application.Features.BookingDrafts.Commands.CreateBookingDraft;
using ClinicEz.Patient.Application.Features.BookingDrafts.Commands.SubmitBookingDraft;
using ClinicEz.Patient.Application.Features.Clinics.Queries.GetClinicBookingCapabilities;
using ClinicEz.Patient.Application.Features.Sharing;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.Extensions.Options;
using NSubstitute;
using Xunit;

namespace ClinicEz.Patient.Application.Tests.Features.BookingDrafts;

using PatientEntity = ClinicEz.Patient.Domain.Entities.Patient;

public sealed class BookingCapabilitiesLimitsAndConsentTests
{
    private readonly IPatientRepository _patientRepo = Substitute.For<IPatientRepository>();
    private readonly IClinicRepository _clinicRepo = Substitute.For<IClinicRepository>();
    private readonly IClinicMembershipRepository _membershipRepo = Substitute.For<IClinicMembershipRepository>();
    private readonly IOrganizationMembershipRepository _orgMembershipRepo = Substitute.For<IOrganizationMembershipRepository>();
    private readonly IAppointmentRepository _appointmentRepo = Substitute.For<IAppointmentRepository>();
    private readonly IBookingDraftRepository _draftRepo = Substitute.For<IBookingDraftRepository>();
    private readonly IProviderAvailabilityRepository _availabilityRepo = Substitute.For<IProviderAvailabilityRepository>();
    private readonly ILiveClinicBookingGateway _liveGateway = Substitute.For<ILiveClinicBookingGateway>();
    private readonly IUnitOfWork _uow = Substitute.For<IUnitOfWork>();

    private readonly DateTimeOffset _fixedNow = new(2026, 12, 5, 0, 0, 0, TimeSpan.Zero); // 08:00 AM PHT

    private static DateTime ManilaToUtc(DateOnly d, TimeOnly t) =>
        BookingScheduleValidation.ToManilaDateTimeOffset(d, t).UtcDateTime;

    [Fact]
    public async Task QuotaService_EnforcesPerClinicAndGlobalAndOverlapWithDraftDeduplication()
    {
        var patientId = Guid.NewGuid();
        var clinicA = new Clinic { Id = Guid.NewGuid(), Name = "Clinic A", MaxActiveBookingsPerPatient = 2 };
        var clinicB = new Clinic { Id = Guid.NewGuid(), Name = "Clinic B", MaxActiveBookingsPerPatient = 1 };
        var day = new DateOnly(2026, 12, 10);

        var syncedDraftId = Guid.NewGuid();
        _appointmentRepo.GetByPatientAsync(patientId, Arg.Any<CancellationToken>()).Returns(new List<Appointment>
        {
            new()
            {
                Id = Guid.NewGuid(),
                PatientId = patientId,
                ClinicId = clinicA.Id,
                Status = AppointmentStatus.Confirmed,
                ScheduledAt = ManilaToUtc(day, new TimeOnly(9, 0)),
                DurationMinutes = 30,
                RawJson = JsonSerializer.Serialize(new { DraftId = syncedDraftId })
            }
        });
        _draftRepo.GetByPatientAsync(patientId, BookingDraftStatus.Ready, Arg.Any<CancellationToken>()).Returns(new List<BookingDraft>
        {
            // Should be deduplicated because RawJson references the same DraftId
            new()
            {
                Id = syncedDraftId,
                PatientId = patientId,
                ClinicId = clinicA.Id,
                PreferredDate = day,
                PreferredTime = "09:00",
                Status = BookingDraftStatus.Ready
            },
            new()
            {
                Id = Guid.NewGuid(),
                PatientId = patientId,
                ClinicId = clinicB.Id,
                PreferredDate = day,
                PreferredTime = "14:00",
                Status = BookingDraftStatus.Ready
            }
        });

        var clock = new FixedTimeProvider(_fixedNow);
        var quotaSvc = new PatientBookingQuotaService(
            _appointmentRepo,
            _draftRepo,
            Options.Create(new BookingLimitOptions { MaxActivePerPatient = 5, DefaultMaxActivePerClinic = 2 }),
            clock);

        var quotaA = await quotaSvc.GetQuotaAsync(patientId, clinicA);
        quotaA.ActiveGlobalCount.Should().Be(2);
        quotaA.ActiveClinicCount.Should().Be(1);
        quotaA.CanBookAtClinic.Should().BeTrue();

        var quotaB = await quotaSvc.GetQuotaAsync(patientId, clinicB);
        quotaB.ActiveClinicCount.Should().Be(1);
        quotaB.CanBookAtClinic.Should().BeFalse("Clinic B limit is 1");

        // Overlapping 09:00 at Clinic A collides with existing 09:00 appointment at Clinic A
        await Assert.ThrowsAsync<ConflictException>(() =>
            quotaSvc.ValidateBookingLimitsAsync(patientId, clinicA, day, "09:15"));
    }

    [Fact]
    public async Task GetAvailableSlotsWithCapabilities_DoesNotHideSlotsWhenLimitReached_AndMarksOfflineAndGatedClinics()
    {
        var clinicId = Guid.NewGuid();
        var practitionerId = Guid.NewGuid();
        var clinicProviderId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var date = new DateOnly(2026, 12, 10);

        var clinic = new Clinic
        {
            Id = clinicId,
            Name = "Demo Clinic",
            TenantId = "tenant_demo",
            IsGated = true,
            SupportsTeleconsult = false,
            HealthcareProviders =
            [
                new ClinicHealthcareProvider { Id = clinicProviderId, ClinicId = clinicId, PractitionerId = practitionerId, Name = "Dr. Mendoza" }
            ]
        };

        _clinicRepo.GetByIdAsync(clinicId, Arg.Any<CancellationToken>()).Returns(clinic);
        _membershipRepo.GetByPatientAndClinicAsync(patientId, clinicId, Arg.Any<CancellationToken>())
            .Returns(new ClinicMembership { ClinicId = clinicId, PatientId = patientId, Status = ClinicMembershipStatus.Rejected });

        var clock = new FixedTimeProvider(_fixedNow);
        var quotaSvc = new PatientBookingQuotaService(_appointmentRepo, _draftRepo, Options.Create(new BookingLimitOptions()), clock);
        var handler = new GetAvailableSlotsWithCapabilitiesQueryHandler(
            _availabilityRepo, _appointmentRepo, _clinicRepo, _membershipRepo, _orgMembershipRepo, _liveGateway, quotaSvc, clock);

        // 1a. Rejected / missing membership at gated clinic blocks slot listing with explicit join-code reason
        var gatedLocked = await handler.Handle(new GetAvailableSlotsWithCapabilitiesQuery(clinicId, practitionerId, date, patientId), CancellationToken.None);
        gatedLocked.IsUnlocked.Should().BeFalse();
        gatedLocked.MembershipStatus.Should().Be("Rejected");
        gatedLocked.Slots.Should().BeEmpty();
        gatedLocked.UnavailableReason.Should().Contain("join code");

        // 1b. Pending membership (valid join code entered) unlocks slot browsing while awaiting staff verification
        _membershipRepo.GetByPatientAndClinicAsync(patientId, clinicId, Arg.Any<CancellationToken>())
            .Returns(new ClinicMembership { ClinicId = clinicId, PatientId = patientId, Status = ClinicMembershipStatus.Pending });
        _liveGateway.GetCapabilitiesAndSlotsAsync(clinic, clinicProviderId, date, patientId, Arg.Any<CancellationToken>())
            .Returns(new LiveClinicCapabilitiesResult(
                IsOnline: true, ClinicFound: true, IsOnlineBookingEnabled: true, UnavailableReason: null,
                SupportsInPerson: true, SupportsTeleconsult: false, TeleconsultDefaultFee: null, TeleconsultPaymentPolicy: null,
                DefaultSlotDurationMinutes: 30, MaxActiveBookingsPerPatient: 2, TimeZoneId: "Asia/Manila",
                DoctorFound: true, DoctorIsBookable: true, IsDoctorOnDuty: true, NonAvailabilityReason: null,
                ActiveServices: [],
                Slots: [new LiveClinicSlotDto("09:00", "09:30", "9:00 AM", "morning", true, "Available", 30)],
                EvaluatedAtUtc: _fixedNow.UtcDateTime,
                MaxAdvanceBookingDays: 21));
        _appointmentRepo.GetByPatientAsync(patientId, Arg.Any<CancellationToken>()).Returns(new List<Appointment>());
        _draftRepo.GetByPatientAsync(patientId, BookingDraftStatus.Ready, Arg.Any<CancellationToken>()).Returns(new List<BookingDraft>());

        var gatedPending = await handler.Handle(new GetAvailableSlotsWithCapabilitiesQuery(clinicId, practitionerId, date, patientId), CancellationToken.None);
        gatedPending.IsUnlocked.Should().BeTrue();
        gatedPending.MembershipStatus.Should().Be("Pending");
        gatedPending.Slots.Should().HaveCount(1);
        gatedPending.CanBookAtClinic.Should().BeTrue();

        // 2. Approved active member sees slots EVEN WHEN per-clinic booking quota is reached
        _membershipRepo.GetByPatientAndClinicAsync(patientId, clinicId, Arg.Any<CancellationToken>())
            .Returns(new ClinicMembership { ClinicId = clinicId, PatientId = patientId, Status = ClinicMembershipStatus.Active });
        _liveGateway.GetCapabilitiesAndSlotsAsync(clinic, clinicProviderId, date, patientId, Arg.Any<CancellationToken>())
            .Returns(new LiveClinicCapabilitiesResult(
                IsOnline: true, ClinicFound: true, IsOnlineBookingEnabled: true, UnavailableReason: null,
                SupportsInPerson: true, SupportsTeleconsult: false, TeleconsultDefaultFee: null, TeleconsultPaymentPolicy: null,
                DefaultSlotDurationMinutes: 30, MaxActiveBookingsPerPatient: 1, TimeZoneId: "Asia/Manila",
                DoctorFound: true, DoctorIsBookable: true, IsDoctorOnDuty: true, NonAvailabilityReason: null,
                ActiveServices: [],
                Slots: [new LiveClinicSlotDto("09:00", "09:30", "9:00 AM", "morning", true, "Available", 30)],
                EvaluatedAtUtc: _fixedNow.UtcDateTime,
                MaxAdvanceBookingDays: 21));
        _appointmentRepo.GetByPatientAsync(patientId, Arg.Any<CancellationToken>()).Returns(new List<Appointment>
        {
            new() { Id = Guid.NewGuid(), PatientId = patientId, ClinicId = clinicId, Status = AppointmentStatus.Confirmed, ScheduledAt = ManilaToUtc(date.AddDays(1), new TimeOnly(10, 0)) }
        });
        _draftRepo.GetByPatientAsync(patientId, BookingDraftStatus.Ready, Arg.Any<CancellationToken>()).Returns(new List<BookingDraft>());

        var unlockedLimited = await handler.Handle(new GetAvailableSlotsWithCapabilitiesQuery(clinicId, practitionerId, date, patientId), CancellationToken.None);
        unlockedLimited.IsUnlocked.Should().BeTrue();
        unlockedLimited.Slots.Should().HaveCount(1, "quota limits block submission, never slot browsing");
        unlockedLimited.CanBookAtClinic.Should().BeFalse();
        unlockedLimited.LimitReason.Should().Contain("clinic limit: 1");
        unlockedLimited.MaxAdvanceBookingDays.Should().Be(21);

        // 3. Offline clinic never falls back to local DB slots
        _liveGateway.GetCapabilitiesAndSlotsAsync(clinic, clinicProviderId, date, patientId, Arg.Any<CancellationToken>())
            .Returns(new LiveClinicCapabilitiesResult(
                IsOnline: false, ClinicFound: false, IsOnlineBookingEnabled: false, UnavailableReason: "Clinic offline",
                SupportsInPerson: true, SupportsTeleconsult: false, TeleconsultDefaultFee: null, TeleconsultPaymentPolicy: null,
                DefaultSlotDurationMinutes: 30, MaxActiveBookingsPerPatient: 1, TimeZoneId: "Asia/Manila",
                DoctorFound: false, DoctorIsBookable: false, IsDoctorOnDuty: false, NonAvailabilityReason: null,
                ActiveServices: [], Slots: [], EvaluatedAtUtc: _fixedNow.UtcDateTime));

        var offline = await handler.Handle(new GetAvailableSlotsWithCapabilitiesQuery(clinicId, practitionerId, date, patientId), CancellationToken.None);
        offline.IsClinicOnline.Should().BeFalse();
        offline.Slots.Should().BeEmpty();
    }

    [Fact]
    public async Task CreateAndSubmitDraft_RejectsOfflineAndMissingTermsAndPersistsChiefComplaint()
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var futureDate = new DateOnly(2026, 12, 12);

        _patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new PatientEntity { Id = patientId, FirstName = "Juan", LastName = "Cruz" });
        _patientRepo.GetWithProfileAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new PatientEntity { Id = patientId, FirstName = "Juan", LastName = "Cruz" });
        var clinic = new Clinic { Id = clinicId, Name = "Online Clinic", TenantId = "t1", SupportsAppointments = true, IsGated = false };
        _clinicRepo.GetByIdAsync(clinicId, Arg.Any<CancellationToken>()).Returns(clinic);
        _draftRepo.GetByPatientAsync(patientId, Arg.Any<BookingDraftStatus?>(), Arg.Any<CancellationToken>())
            .Returns(new List<BookingDraft>());
        _uow.SaveChangesAsync(Arg.Any<CancellationToken>()).Returns(1);

        var clock = new FixedTimeProvider(_fixedNow);
        var createHandler = new CreateBookingDraftCommandHandler(
            _patientRepo, _draftRepo, _uow, _clinicRepo, clock, _membershipRepo, _orgMembershipRepo, _liveGateway);

        // Explicit termsAccepted: false throws BadRequestException
        await Assert.ThrowsAsync<BadRequestException>(() => createHandler.Handle(
            new CreateBookingDraftCommand(patientId, clinicId, null, futureDate, "10:00", "Routine Checkup", null, "[]", "[]", TermsAccepted: false),
            CancellationToken.None));

        // Offline gateway reply throws 503 ServiceUnavailableException
        _liveGateway.ValidateBookingAsync(clinic, Arg.Any<ClinicBookingValidationRequestedPayload>(), Arg.Any<CancellationToken>())
            .Returns(new LiveClinicValidationResult(false, false, "CLINIC_OFFLINE", "Clinic is offline", false, false, 2, 30));

        await Assert.ThrowsAsync<ServiceUnavailableException>(() => createHandler.Handle(
            new CreateBookingDraftCommand(patientId, clinicId, null, futureDate, "10:00", "Routine Checkup", null, "[]", "[]", TermsAccepted: true),
            CancellationToken.None));

        // Valid request saves ChiefComplaint + TermsAccepted
        BookingDraft? savedDraft = null;
        await _draftRepo.AddAsync(Arg.Do<BookingDraft>(d => savedDraft = d), Arg.Any<CancellationToken>());
        _liveGateway.ValidateBookingAsync(clinic, Arg.Any<ClinicBookingValidationRequestedPayload>(), Arg.Any<CancellationToken>())
            .Returns(new LiveClinicValidationResult(true, true, null, null, false, true, 2, 30));

        var draftId = await createHandler.Handle(
            new CreateBookingDraftCommand(
                patientId, clinicId, null, futureDate, "10:00", "Routine Checkup", "Notes", "[]", "[]",
                AppointmentType: "InPerson", ChiefComplaint: "Mild fever and cough", TermsAccepted: true),
            CancellationToken.None);

        savedDraft.Should().NotBeNull();
        savedDraft!.ChiefComplaint.Should().Be("Mild fever and cough");
        savedDraft.TermsAccepted.Should().BeTrue();
        savedDraft.TermsAcceptedAtUtc.Should().Be(_fixedNow.UtcDateTime);
        savedDraft.AppointmentType.Should().Be("InPerson");
    }

    [Fact]
    public async Task QuotaService_UnassignedTimeSlotAppointment_StaysActiveThroughDayEndWithoutNineAmOverlap()
    {
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var today = new DateOnly(2026, 12, 5);
        // 13:00 PHT same day -> after 9:00 AM PHT placeholder
        var afternoonNow = new DateTimeOffset(2026, 12, 5, 5, 0, 0, TimeSpan.Zero);

        var clinic = new Clinic { Id = clinicId, Name = "Multi Doc Clinic", TenantId = "t1", MaxActiveBookingsPerPatient = 3 };
        var unassignedSnapshotJson = JsonSerializer.Serialize(new ClinicAppointmentSnapshotDto
        {
            Id = Guid.NewGuid().ToString(),
            ClinicId = clinicId.ToString(),
            ClinicName = "Multi Doc Clinic",
            Provider = new ClinicAppointmentProviderDto { Id = Guid.Empty.ToString(), Name = "To be assigned" },
            ScheduledAt = ManilaToUtc(today, new TimeOnly(9, 0)).ToString("O"),
            DurationMinutes = 30,
            Status = "Pending",
            IsTimeSlotUnassigned = true
        });

        _appointmentRepo.GetByPatientAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(
            [
                new Appointment
                {
                    Id = Guid.NewGuid(),
                    PatientId = patientId,
                    ClinicId = clinicId,
                    ProviderId = Guid.Empty,
                    ScheduledAt = ManilaToUtc(today, new TimeOnly(9, 0)),
                    DurationMinutes = 30,
                    Status = AppointmentStatus.Pending,
                    RawJson = unassignedSnapshotJson
                }
            ]);
        _draftRepo.GetByPatientAsync(patientId, BookingDraftStatus.Ready, Arg.Any<CancellationToken>())
            .Returns([]);

        var service = new PatientBookingQuotaService(
            _appointmentRepo,
            _draftRepo,
            Options.Create(new BookingLimitOptions { MaxActivePerPatient = 5, DefaultMaxActivePerClinic = 2 }),
            new FixedTimeProvider(afternoonNow));

        // Even at 13:00 PHT (after the 09:00 placeholder), the unassigned same-day booking stays counted toward quota.
        var quota = await service.GetQuotaAsync(patientId, clinic);
        quota.ActiveClinicCount.Should().Be(1);
        quota.ActiveWindows.Single().StartUtc.Should().BeNull();

        // Requesting another booking with a 09:00 preferred time on the same day must NOT collide with the unassigned 09:00 placeholder.
        await service.ValidateBookingLimitsAsync(patientId, clinic, today, "09:00");
    }

    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}
