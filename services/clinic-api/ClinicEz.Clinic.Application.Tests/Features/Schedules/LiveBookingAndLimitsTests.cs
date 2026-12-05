using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.ServicesCatalog.Commands;
using ClinicEz.Clinic.Application.Features.Settings.Commands;
using ClinicEz.Clinic.Application.Features.Settings.Services;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Messaging.Responders;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Licensing;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Sieve.Services;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Schedules;

public sealed class LiveBookingAndLimitsTests
{
    private const string TenantId = "tenant_live_test";

    private static FacilityLicensePayload ValidLicensePayload(Guid clinicId, string tenantId, params string[] features) =>
        new()
        {
            FacilityId = clinicId,
            TenantId = tenantId,
            FacilityName = "Test Clinic",
            EnabledFeatures = features.ToList()
        };

    [Fact]
    public void TeleconsultEntitlementHelper_RequiresBothWorkspaceEntitlementAndClinicToggle()
    {
        var clinicId = Guid.NewGuid();
        var validator = Substitute.For<IFacilityLicenseValidator>();

        var settings = new FacilitySettings
        {
            Id = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = TenantId,
            ClinicName = "Telehealth Test Clinic",
            EnableTeleconsultation = true,
            LicenseToken = "signed-token"
        };

        validator.Validate("signed-token", clinicId, TenantId)
            .Returns(LicenseValidationResult.Success(ValidLicensePayload(clinicId, TenantId)));

        ClinicTeleconsultEntitlementHelper.IsWorkspaceEntitled(settings, validator).Should().BeFalse();
        ClinicTeleconsultEntitlementHelper.IsEffectivelyEnabled(settings, validator).Should().BeFalse();

        validator.Validate("signed-token", clinicId, TenantId)
            .Returns(LicenseValidationResult.Success(ValidLicensePayload(clinicId, TenantId, FacilityFeatureKeys.Teleconsultation)));

        ClinicTeleconsultEntitlementHelper.IsWorkspaceEntitled(settings, validator).Should().BeTrue();
        ClinicTeleconsultEntitlementHelper.IsEffectivelyEnabled(settings, validator).Should().BeTrue();

        settings.EnableTeleconsultation = false;
        ClinicTeleconsultEntitlementHelper.IsEffectivelyEnabled(settings, validator).Should().BeFalse();
    }

    [Fact]
    public async Task CapabilitiesResponder_ReturnsLiveTeleconsultAndMaxLimitAndSlots()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var settings = MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Capability Clinic");
        settings.IsWorkspaceEligible = true;
        settings.IsDirectoryPublished = true;
        settings.PlatformVerificationStatus = PlatformVerificationStatus.Verified;
        settings.EnableTeleconsultation = false;
        settings.MaxActiveBookingsPerPatient = 3;
        settings.TimeZoneId = "Asia/Manila";

        var doctorId = Guid.NewGuid();
        db.StaffMembers.Add(new StaffMember
        {
            Id = doctorId,
            ClinicId = clinicId,
            TenantId = TenantId,
            FirstName = "Elena",
            LastName = "Mendoza",
            Role = StaffRole.Doctor,
            IsActive = true,
            IsDirectoryOptIn = true
        });

        var futureDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(3));
        db.DoctorScheduleTemplates.Add(new DoctorScheduleTemplate
        {
            Id = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = TenantId,
            DoctorId = doctorId,
            DoctorName = "Dr. Elena Mendoza",
            DayOfWeek = futureDate.DayOfWeek,
            StartTime = new TimeOnly(9, 0),
            EndTime = new TimeOnly(11, 0),
            SlotDurationMinutes = 30,
            EffectiveStartDate = futureDate.AddDays(-7),
            IsActive = true
        });
        await db.SaveChangesAsync();

        var responder = new ClinicBookingCapabilitiesResponder(db);
        var context = MessagingTestKit.Delivered(
            InteropTypes.ClinicBookingCapabilitiesRequested,
            Party.ForPatient(Guid.NewGuid().ToString()),
            MessagingTestKit.ClinicParty(TenantId, clinicId),
            Guid.NewGuid(),
            new ClinicBookingCapabilitiesRequestedPayload(clinicId, doctorId, futureDate, DateTime.UtcNow));

        var reply = await responder.RespondAsync(
            new ClinicBookingCapabilitiesRequestedPayload(clinicId, doctorId, futureDate, DateTime.UtcNow),
            context,
            CancellationToken.None);

        reply.ClinicFound.Should().BeTrue();
        reply.IsOnlineBookingEnabled.Should().BeTrue();
        reply.SupportsTeleconsult.Should().BeFalse();
        reply.MaxActiveBookingsPerPatient.Should().Be(3);
        reply.IsDoctorOnDuty.Should().BeTrue();
        reply.Slots.Should().HaveCount(4);
    }

    [Fact]
    public async Task ValidationResponder_RejectsTeleconsultWhenDisabledOrUnentitled()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var settings = MessagingTestKit.SeedClinic(db, clinicId, TenantId, "No Telehealth Clinic");
        settings.IsWorkspaceEligible = true;
        settings.IsDirectoryPublished = true;
        settings.PlatformVerificationStatus = PlatformVerificationStatus.Verified;
        settings.EnableTeleconsultation = true;
        settings.LicenseToken = "signed-token";
        await db.SaveChangesAsync();

        var validator = Substitute.For<IFacilityLicenseValidator>();
        validator.Validate("signed-token", clinicId, TenantId)
            .Returns(LicenseValidationResult.Success(ValidLicensePayload(clinicId, TenantId)));

        var responder = new ClinicBookingValidationResponder(db, validator);
        var req = new ClinicBookingValidationRequestedPayload(
            clinicId, null, DateOnly.FromDateTime(DateTime.UtcNow.AddDays(3)), "09:00", "Teleconsult", Guid.NewGuid());
        var ctx = MessagingTestKit.Delivered(
            InteropTypes.ClinicBookingValidationRequested,
            Party.ForPatient(req.PatientId.ToString()),
            MessagingTestKit.ClinicParty(TenantId, clinicId),
            Guid.NewGuid(),
            req);

        var reply = await responder.RespondAsync(req, ctx, CancellationToken.None);

        reply.IsAllowed.Should().BeFalse();
        reply.ErrorCode.Should().Be("TELECONSULT_DISABLED");
        reply.SupportsTeleconsult.Should().BeFalse();
    }

    [Fact]
    public async Task AppointmentBookedHandler_RejectsUnauthorizedTeleconsultAndPersistsChiefComplaintAndTerms()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var settings = MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Hybrid Clinic");
        settings.EnableTeleconsultation = false;
        await db.SaveChangesAsync();

        var handler = new AppointmentBookedHandler(
            db, MessagingTestKit.Recipient(db), new InteropPublisher(db), NullLogger<AppointmentBookedHandler>.Instance);

        var teleEvent = new AppointmentBookedEvent
        {
            Id = Guid.NewGuid(),
            DraftId = Guid.NewGuid(),
            PatientId = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(4)),
            PreferredTime = "10:00",
            AppointmentType = "Teleconsult",
            Reason = "Routine Checkup",
            TermsAccepted = true,
            TermsAcceptedAtUtc = DateTime.UtcNow,
            CreatedAt = DateTime.UtcNow
        };
        await handler.HandleAsync(
            teleEvent,
            MessagingTestKit.Delivered(InteropTypes.PatientAppointmentBooked, Party.ForPatient(teleEvent.PatientId.ToString()), MessagingTestKit.ClinicParty(TenantId, clinicId), teleEvent.DraftId, teleEvent),
            CancellationToken.None);

        (await db.Appointments.IgnoreQueryFilters().CountAsync()).Should().Be(0);

        var acceptedAt = new DateTime(2026, 12, 5, 1, 0, 0, DateTimeKind.Utc);
        var inPersonEvent = teleEvent with
        {
            Id = Guid.NewGuid(),
            DraftId = Guid.NewGuid(),
            AppointmentType = "InPerson",
            ChiefComplaint = "Persistent cough for 3 days",
            TermsAccepted = true,
            TermsAcceptedAtUtc = acceptedAt
        };
        await handler.HandleAsync(
            inPersonEvent,
            MessagingTestKit.Delivered(InteropTypes.PatientAppointmentBooked, Party.ForPatient(inPersonEvent.PatientId.ToString()), MessagingTestKit.ClinicParty(TenantId, clinicId), inPersonEvent.DraftId, inPersonEvent),
            CancellationToken.None);

        var stored = await db.Appointments.IgnoreQueryFilters().SingleAsync();
        stored.AppointmentType.Should().Be(AppointmentType.InPerson);
        stored.ChiefComplaint.Should().Be("Persistent cough for 3 days");
        stored.TermsAccepted.Should().BeTrue();
        stored.TermsAcceptedAtUtc.Should().Be(acceptedAt);
    }

    [Fact]
    public async Task CreateClinicServiceItemCommand_EnqueuesDirectoryUpdateWhenPublishedAndVerified()
    {
        var clinicId = Guid.NewGuid();
        var clinicCtx = Substitute.For<IClinicContext>();
        clinicCtx.ClinicId.Returns(clinicId);
        clinicCtx.TenantId.Returns(TenantId);

        using var db = MessagingTestKit.CreateDbContext(clinicCtx);
        var settings = MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Published Clinic");
        settings.PlatformVerificationStatus = PlatformVerificationStatus.Verified;
        settings.IsDirectoryPublished = true;
        await db.SaveChangesAsync();

        var sieve = Substitute.For<ISieveProcessor>();
        var realServiceRepo = new ClinicEz.Clinic.Infrastructure.Persistence.Repositories.Repository<ServiceItem>(db, sieve);
        var realSettingsRepo = new ClinicEz.Clinic.Infrastructure.Persistence.Repositories.Repository<FacilitySettings>(db, sieve);
        var realUow = Substitute.For<IUnitOfWork>();
        realUow.SaveChangesAsync(Arg.Any<CancellationToken>()).Returns(1);
        var syncService = Substitute.For<IClinicDirectorySyncService>();

        var cmdHandler = new CreateClinicServiceItemCommandHandler(realServiceRepo, realUow, clinicCtx, realSettingsRepo, syncService);
        await cmdHandler.Handle(new CreateClinicServiceItemCommand("CBC", "Complete Blood Count", "Laboratory", 350m), CancellationToken.None);

        await syncService.Received(1).EnqueueDirectoryUpdateAsync(Arg.Is<FacilitySettings>(s => s.ClinicId == clinicId), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task MaxAdvanceBookingDays_ValidatedInSettings_ReturnedInCapabilities_AndEnforcedInResponders()
    {
        var clinicId = Guid.NewGuid();
        var clinicCtx = Substitute.For<IClinicContext>();
        clinicCtx.ClinicId.Returns(clinicId);
        clinicCtx.TenantId.Returns(TenantId);

        using var db = MessagingTestKit.CreateDbContext(clinicCtx);
        var settings = MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Horizon Clinic");
        settings.IsWorkspaceEligible = true;
        settings.IsDirectoryPublished = true;
        settings.PlatformVerificationStatus = PlatformVerificationStatus.Verified;
        settings.TimeZoneId = "Asia/Manila";

        var doctorId = Guid.NewGuid();
        db.StaffMembers.Add(new StaffMember
        {
            Id = doctorId,
            ClinicId = clinicId,
            TenantId = TenantId,
            FirstName = "Test",
            LastName = "Doctor",
            Role = StaffRole.Doctor,
            IsActive = true,
            IsDirectoryOptIn = true
        });
        await db.SaveChangesAsync();

        var sieve = Substitute.For<ISieveProcessor>();
        var settingsRepo = new ClinicEz.Clinic.Infrastructure.Persistence.Repositories.Repository<FacilitySettings>(db, sieve);
        var uow = Substitute.For<IUnitOfWork>();
        uow.SaveChangesAsync(Arg.Any<CancellationToken>()).Returns(ci => db.SaveChangesAsync(ci.Arg<CancellationToken>()));
        var syncService = Substitute.For<IClinicDirectorySyncService>();
        var updateHandler = new UpdateClinicSettingsCommandHandler(settingsRepo, clinicCtx, uow, directorySyncService: syncService);

        await FluentActions.Invoking(() =>
                updateHandler.Handle(new UpdateClinicSettingsCommand(MaxAdvanceBookingDays: 0), CancellationToken.None))
            .Should().ThrowAsync<ValidationException>();
        await FluentActions.Invoking(() =>
                updateHandler.Handle(new UpdateClinicSettingsCommand(MaxAdvanceBookingDays: 366), CancellationToken.None))
            .Should().ThrowAsync<ValidationException>();

        var updatedDto = await updateHandler.Handle(
            new UpdateClinicSettingsCommand(MaxAdvanceBookingDays: 14),
            CancellationToken.None);
        updatedDto.MaxAdvanceBookingDays.Should().Be(14);
        await syncService.Received(1).EnqueueDirectoryUpdateAsync(
            Arg.Is<FacilitySettings>(s => s.ClinicId == clinicId && s.MaxAdvanceBookingDays == 14),
            Arg.Any<CancellationToken>());

        var capResponder = new ClinicBookingCapabilitiesResponder(db);
        var outOfWindowDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(20));
        var capReply = await capResponder.RespondAsync(
            new ClinicBookingCapabilitiesRequestedPayload(clinicId, doctorId, outOfWindowDate, DateTime.UtcNow),
            MessagingTestKit.Delivered(InteropTypes.ClinicBookingCapabilitiesRequested, Party.ForPatient(Guid.NewGuid().ToString()), MessagingTestKit.ClinicParty(TenantId, clinicId), Guid.NewGuid(), new ClinicBookingCapabilitiesRequestedPayload(clinicId, doctorId, outOfWindowDate, DateTime.UtcNow)),
            CancellationToken.None);
        capReply.MaxAdvanceBookingDays.Should().Be(14);
        capReply.Slots.Should().BeEmpty();
        capReply.NonAvailabilityReason.Should().Contain("14 days");

        var valResponder = new ClinicBookingValidationResponder(db);
        var valReq = new ClinicBookingValidationRequestedPayload(clinicId, doctorId, outOfWindowDate, "09:00", "InPerson", Guid.NewGuid());
        var valReply = await valResponder.RespondAsync(
            valReq,
            MessagingTestKit.Delivered(InteropTypes.ClinicBookingValidationRequested, Party.ForPatient(valReq.PatientId.ToString()), MessagingTestKit.ClinicParty(TenantId, clinicId), Guid.NewGuid(), valReq),
            CancellationToken.None);
        valReply.IsAllowed.Should().BeFalse();
        valReply.ErrorCode.Should().Be("ADVANCE_BOOKING_LIMIT");
        valReply.MaxAdvanceBookingDays.Should().Be(14);
    }
}
