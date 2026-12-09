using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Appointments;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests;

public class AppointmentBookedHandlerTests
{
    private const string TenantId = "tenant_test";

    private static AppointmentBookedHandler CreateHandler(ApplicationDbContext db) =>
        new(db, MessagingTestKit.Recipient(db), new InteropPublisher(db), NullLogger<AppointmentBookedHandler>.Instance);

    private static InteropMessageContext Delivered(AppointmentBookedEvent booked, Party to) =>
        MessagingTestKit.Delivered(
            InteropTypes.PatientAppointmentBooked, Party.ForPatient(booked.PatientId.ToString()), to, booked.DraftId, booked);

    [Fact]
    public async Task Handle_MatchingClinic_IngestsAppointmentSuccessfully()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId);
        var patientId = Guid.NewGuid();
        var draftId = Guid.NewGuid();

        var booked = new AppointmentBookedEvent
        {
            Id = Guid.NewGuid(),
            DraftId = draftId,
            PatientId = patientId,
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 9, 25),
            PreferredTime = "10:30",
            Reason = "Follow-up consultation",
            Notes = "Patient has persistent headache",
            CreatedAt = DateTime.UtcNow
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var appt = await db.Appointments.IgnoreQueryFilters().FirstOrDefaultAsync(a => a.DraftId == draftId);
        appt.Should().NotBeNull();
        appt!.ClinicId.Should().Be(clinicId);
        appt.TenantId.Should().Be(TenantId);
        appt.PatientId.Should().Be(patientId);
        appt.Status.Should().Be(AppointmentStatus.Confirmed);
        appt.Reason.Should().Be("Follow-up consultation");
        // 10:30 Asia/Manila (UTC+8) -> 02:30 UTC
        appt.ScheduledAt.Should().Be(new DateTime(2026, 9, 25, 2, 30, 0, DateTimeKind.Utc));
        appt.ScheduledAt.Kind.Should().Be(DateTimeKind.Utc);
        appt.EndTimeUtc.Should().Be(new DateTime(2026, 9, 25, 3, 0, 0, DateTimeKind.Utc));
    }

    [Fact]
    public async Task Handle_StoresTheScopesAndItemsThePatientSharedWithTheBooking()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId);
        var booked = new AppointmentBookedEvent
        {
            DraftId = Guid.NewGuid(),
            PatientId = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 9, 25),
            SharedScopes = SharingScopes.Demographics | SharingScopes.Allergies,
            SharedItems = [new ShareItemDto { Kind = "allergy", Name = "Penicillin", Detail = "Rash" }]
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var appt = await db.Appointments.IgnoreQueryFilters().SingleAsync();
        appt.SharedScopes.Should().Be(SharingScopes.Demographics | SharingScopes.Allergies);
        var dto = AppointmentDto.From(appt);
        dto.SharedScopes.Should().BeEquivalentTo("Demographics", "Allergies");
        dto.SharedItems.Should().ContainSingle()
            .Which.Should().Match<ShareItemDto>(i => i.Kind == "allergy" && i.Name == "Penicillin" && i.Detail == "Rash");
    }

    [Fact]
    public async Task Handle_ABookingFromAnOlderPublisherSharesNothing()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId);
        var booked = new AppointmentBookedEvent
        {
            DraftId = Guid.NewGuid(),
            PatientId = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 9, 25)
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var dto = AppointmentDto.From(await db.Appointments.IgnoreQueryFilters().SingleAsync());
        dto.SharedScopes.Should().BeEmpty();
        dto.SharedItems.Should().BeEmpty();
    }

    [Fact]
    public async Task Handle_MatchingClinic_ConfirmsBookingToPatientThroughOutbox()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Apex Clinic");
        var booked = new AppointmentBookedEvent
        {
            DraftId = Guid.NewGuid(),
            PatientId = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 9, 25)
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var outbox = await db.InteropOutbox
            .SingleAsync(o => o.Type == InteropTypes.ClinicAppointmentUpdated);
        outbox.Type.Should().Be(InteropTypes.ClinicAppointmentUpdated);
        outbox.CorrelationId.Should().Be(booked.DraftId);
        var envelope = InteropEnvelope.FromJson(outbox.EnvelopeJson);
        envelope.To.Kind.Should().Be(PartyKind.Patient);
        envelope.To.PatientId.Should().Be(booked.PatientId.ToString());
        envelope.From.FacilityId.Should().Be(clinicId.ToString());
        var update = envelope.GetPayload<ClinicAppointmentUpdatedEvent>();
        update.PatientId.Should().Be(booked.PatientId);
        update.Appointments.Should().ContainSingle();
        update.Appointments[0].Status.Should().Be("Confirmed");
        update.Appointments[0].ClinicName.Should().Be("Apex Clinic");
        update.Appointments[0].DraftId.Should().Be(booked.DraftId);

        var grantOutbox = await db.InteropOutbox
            .SingleAsync(o => o.Type == InteropTypes.CommsEligibilityGranted);
        var grantEnvelope = InteropEnvelope.FromJson(grantOutbox.EnvelopeJson);
        var grant = grantEnvelope.GetPayload<ClinicEz.Shared.Interop.Contracts.CommsEligibilityGrantedPayload>();
        grant.PatientId.Should().Be(booked.PatientId);
        grant.FacilityId.Should().Be(clinicId.ToString());
        grant.ContextType.Should().Be("Appointment");
    }

    [Fact]
    public async Task Handle_RedeliveredBooking_CreatesOneAppointmentAndOneConfirmation()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId);
        var booked = new AppointmentBookedEvent
        {
            DraftId = Guid.NewGuid(),
            PatientId = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 9, 25)
        };
        var context = Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId));
        var handler = CreateHandler(db);

        await handler.HandleAsync(booked, context, CancellationToken.None);
        await handler.HandleAsync(booked, context, CancellationToken.None);

        (await db.Appointments.IgnoreQueryFilters().CountAsync()).Should().Be(1);
        (await db.Patients.IgnoreQueryFilters().CountAsync()).Should().Be(1);
        (await db.InteropOutbox.CountAsync(o => o.Type == InteropTypes.ClinicAppointmentUpdated)).Should().Be(1);
        (await db.InteropOutbox.CountAsync(o => o.Type == InteropTypes.CommsEligibilityGranted)).Should().Be(1);
    }

    [Fact]
    public async Task Handle_BookingForAnotherClinicOnThisServer_IsIgnored()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var thisClinicId = Guid.NewGuid();
        var otherClinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, thisClinicId, TenantId);
        MessagingTestKit.SeedClinic(db, otherClinicId, TenantId);

        var booked = new AppointmentBookedEvent
        {
            DraftId = Guid.NewGuid(),
            PatientId = Guid.NewGuid(),
            ClinicId = otherClinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 9, 25)
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, thisClinicId)), CancellationToken.None);

        (await db.Appointments.IgnoreQueryFilters().CountAsync()).Should().Be(0);
        (await db.InteropOutbox.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task Handle_MessageAddressedToAnotherTenantsFacility_IsIgnored()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId);

        var booked = new AppointmentBookedEvent
        {
            DraftId = Guid.NewGuid(),
            PatientId = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 9, 25)
        };

        // Same facility id, different tenant: not this clinic.
        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty("another_tenant", clinicId)), CancellationToken.None);

        (await db.Appointments.IgnoreQueryFilters().CountAsync()).Should().Be(0);
        (await db.Patients.IgnoreQueryFilters().CountAsync()).Should().Be(0);
        (await db.InteropOutbox.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task Handle_PayloadTenantDiffersFromAddressedClinic_IsIgnored()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId);

        var booked = new AppointmentBookedEvent
        {
            DraftId = Guid.NewGuid(),
            PatientId = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = "another_tenant",
            PreferredDate = new DateOnly(2026, 9, 25)
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        (await db.Appointments.IgnoreQueryFilters().CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task Handle_WithPhilHealthDependentSponsor_ProvisionsPatientWithProfile()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId);
        var patientId = Guid.NewGuid();
        var draftId = Guid.NewGuid();

        var booked = new AppointmentBookedEvent
        {
            Id = Guid.NewGuid(),
            DraftId = draftId,
            PatientId = patientId,
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 10, 20),
            PreferredTime = "11:00",
            Reason = "Checkup for cough",
            PatientFirstName = "Maria",
            PatientLastName = "Santos",
            ContactNumber = "09181234567",
            DateOfBirth = new DateOnly(1995, 5, 12),
            Gender = "Female",
            PhilHealthNumber = "12-345678901-2",
            PhilHealthCategory = "DD",
            SponsorPin = "11-987654321-0",
            SponsorFirstName = "Jose",
            SponsorLastName = "Santos",
            SponsorDob = new DateOnly(1992, 3, 15),
            SponsorRelationship = "Spouse",
            CreatedAt = DateTime.UtcNow
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var patient = await db.Patients.IgnoreQueryFilters().FirstOrDefaultAsync(p => p.Id == patientId);
        patient.Should().NotBeNull();
        patient!.FirstName.Should().Be("Maria");
        patient.LastName.Should().Be("Santos");
        patient.CloudPatientId.Should().Be(patientId);

        var membership = await db.PatientPhilHealthMemberships.IgnoreQueryFilters().FirstOrDefaultAsync(m => m.PatientId == patientId);
        membership.Should().NotBeNull();
        membership!.MemberPin.Should().Be("12-345678901-2");
        membership.PrincipalMemberPin.Should().Be("11-987654321-0");
        membership.MemberType.Should().Be(ClinicEz.Clinic.Domain.Enums.PhilHealthMemberType.DD);
        membership.PrincipalFirstName.Should().Be("Jose");
        membership.PrincipalLastName.Should().Be("Santos");
        membership.PrincipalDateOfBirth.Should().Be(new DateOnly(1992, 3, 15));
        membership.DependentRelationship.Should().Be(ClinicEz.Clinic.Domain.Enums.PhilHealthDependentRelationship.S);

        var appt = await db.Appointments.IgnoreQueryFilters().FirstOrDefaultAsync(a => a.DraftId == draftId);
        appt.Should().NotBeNull();
        appt!.PatientName.Should().Be("Maria Santos");
    }

    [Fact]
    public async Task Handle_WithAttachedFiles_CreatesPendingVerificationRecordAttachments()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId);
        var patientId = Guid.NewGuid();
        var xrayFileId = Guid.NewGuid();
        var labFileId = Guid.NewGuid();

        var booked = new AppointmentBookedEvent
        {
            Id = Guid.NewGuid(),
            DraftId = Guid.NewGuid(),
            PatientId = patientId,
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 11, 1),
            PreferredTime = "14:00",
            Reason = "Chest X-Ray and CBC follow-up",
            PatientFirstName = "Juan",
            PatientLastName = "Dela Cruz",
            AttachedFiles = new List<BookedAttachmentItem>
            {
                new()
                {
                    FileId = xrayFileId,
                    FileName = "chest_xray_2026.pdf",
                    DocumentTypeCode = "xray",
                    MimeType = "application/pdf",
                    SizeBytes = 2048576
                },
                new()
                {
                    FileId = labFileId,
                    FileName = "blood_test.pdf",
                    DocumentTypeCode = "lab-result",
                    MimeType = "application/pdf",
                    SizeBytes = 512000
                }
            }
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var attachments = await db.RecordAttachments.IgnoreQueryFilters().ToListAsync();
        attachments.Should().HaveCount(2);

        var xray = attachments.FirstOrDefault(a => a.Id == xrayFileId);
        xray.Should().NotBeNull();
        xray!.PatientId.Should().Be(patientId);
        xray.ClinicId.Should().Be(clinicId);
        xray.TenantId.Should().Be(TenantId);
        xray.RecordType.Should().Be("OutsideChestXRay");
        xray.FileName.Should().Be("chest_xray_2026.pdf");
        xray.VerificationStatus.Should().Be("PendingVerification");
        xray.EncryptionAlgorithm.Should().Be("AES-256-GCM");
        xray.EncryptionKeyId.Should().Be("cmk-v1");
        xray.StorageUri.Should().Be($"tenants/{TenantId}/clinics/{clinicId}/records/{xrayFileId}.cez");

        var lab = attachments.FirstOrDefault(a => a.Id == labFileId);
        lab.Should().NotBeNull();
        lab!.RecordType.Should().Be("LabResult");
        lab.FileName.Should().Be("blood_test.pdf");
        lab.VerificationStatus.Should().Be("PendingVerification");
    }

    [Fact]
    public async Task Handle_BookingWithSelectedDoctor_PersistsDoctorOnAppointmentAndConfirmationSnapshot()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var staffDoctorId = Guid.NewGuid();
        var canonicalProviderId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Nextstep OPD");
        db.StaffMembers.Add(new StaffMember
        {
            Id = staffDoctorId,
            TenantId = TenantId,
            ClinicId = clinicId,
            FirstName = "Justine Mae",
            LastName = "Tabasan",
            Role = StaffRole.Doctor,
            Specialty = "Internal Medicine",
            CanonicalProviderId = canonicalProviderId,
            AvatarUrl = "https://cdn.clinicez.net/avatars/tabasan.jpg"
        });
        await db.SaveChangesAsync();

        var booked = new AppointmentBookedEvent
        {
            DraftId = Guid.NewGuid(),
            PatientId = Guid.NewGuid(),
            ClinicId = clinicId,
            ProviderId = staffDoctorId,
            ProviderName = "Dr. Justine Mae Tabasan",
            CanonicalProviderId = canonicalProviderId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 12, 2),
            PreferredTime = "17:30",
            Reason = "General Consultation"
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var appt = await db.Appointments.IgnoreQueryFilters().SingleAsync();
        appt.DoctorId.Should().Be(staffDoctorId);
        appt.DoctorName.Should().Be("Dr. Justine Mae Tabasan");

        var outbox = await db.InteropOutbox.SingleAsync(o => o.Type == InteropTypes.ClinicAppointmentUpdated);
        var update = InteropEnvelope.FromJson(outbox.EnvelopeJson).GetPayload<ClinicAppointmentUpdatedEvent>();
        var snapshot = update.Appointments.Should().ContainSingle().Subject;
        snapshot.Provider.Id.Should().Be(staffDoctorId.ToString());
        snapshot.Provider.Name.Should().Be("Dr. Justine Mae Tabasan");
        snapshot.Provider.Specialty.Should().Be("Internal Medicine");
        snapshot.Provider.AvatarUrl.Should().Be("https://cdn.clinicez.net/avatars/tabasan.jpg");
    }

    [Fact]
    public async Task Handle_BookingWithCanonicalProviderIdOnly_ResolvesStaffNameAndSpecialty()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var staffDoctorId = Guid.NewGuid();
        var canonicalProviderId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Nextstep OPD");
        db.StaffMembers.Add(new StaffMember
        {
            Id = staffDoctorId,
            TenantId = TenantId,
            ClinicId = clinicId,
            FirstName = "Justine Mae",
            LastName = "Tabasan",
            Role = StaffRole.Doctor,
            Specialty = "Family Medicine",
            CanonicalProviderId = canonicalProviderId
        });
        await db.SaveChangesAsync();

        var booked = new AppointmentBookedEvent
        {
            DraftId = Guid.NewGuid(),
            PatientId = Guid.NewGuid(),
            ClinicId = clinicId,
            CanonicalProviderId = canonicalProviderId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 12, 2),
            PreferredTime = "17:30"
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var appt = await db.Appointments.IgnoreQueryFilters().SingleAsync();
        appt.DoctorId.Should().Be(staffDoctorId);
        appt.DoctorName.Should().Be("Dr. Justine Mae Tabasan");

        var outbox = await db.InteropOutbox.SingleAsync(o => o.Type == InteropTypes.ClinicAppointmentUpdated);
        var update = InteropEnvelope.FromJson(outbox.EnvelopeJson).GetPayload<ClinicAppointmentUpdatedEvent>();
        update.Appointments[0].Provider.Id.Should().Be(staffDoctorId.ToString());
        update.Appointments[0].Provider.Name.Should().Be("Dr. Justine Mae Tabasan");
        update.Appointments[0].Provider.Specialty.Should().Be("Family Medicine");
    }

    [Fact]
    public async Task Handle_BookingWithProviderNameWithoutStaffRow_PreservesProviderNameInsteadOfFallback()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var providerId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Nextstep OPD");

        var booked = new AppointmentBookedEvent
        {
            DraftId = Guid.NewGuid(),
            PatientId = Guid.NewGuid(),
            ClinicId = clinicId,
            ProviderId = providerId,
            ProviderName = "Dr. Justine Mae Tabasan",
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 12, 2),
            PreferredTime = "17:30"
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var appt = await db.Appointments.IgnoreQueryFilters().SingleAsync();
        appt.DoctorId.Should().Be(providerId);
        appt.DoctorName.Should().Be("Dr. Justine Mae Tabasan");

        var outbox = await db.InteropOutbox.SingleAsync(o => o.Type == InteropTypes.ClinicAppointmentUpdated);
        var update = InteropEnvelope.FromJson(outbox.EnvelopeJson).GetPayload<ClinicAppointmentUpdatedEvent>();
        update.Appointments[0].Provider.Id.Should().Be(providerId.ToString());
        update.Appointments[0].Provider.Name.Should().Be("Dr. Justine Mae Tabasan");
    }

    [Fact]
    public async Task Handle_RescheduleBooking_PreservesAssignedDoctorAndEmitsDoctorInConfirmationSnapshot()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var staffDoctorId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Nextstep OPD");
        db.StaffMembers.Add(new StaffMember
        {
            Id = staffDoctorId,
            TenantId = TenantId,
            ClinicId = clinicId,
            FirstName = "Justine Mae",
            LastName = "Tabasan",
            Role = StaffRole.Doctor,
            Specialty = "Internal Medicine"
        });
        await db.SaveChangesAsync();

        var initialBooked = new AppointmentBookedEvent
        {
            DraftId = draftId,
            PatientId = patientId,
            ClinicId = clinicId,
            ProviderId = staffDoctorId,
            ProviderName = "Dr. Justine Mae Tabasan",
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 12, 2),
            PreferredTime = "17:30"
        };

        var handler = CreateHandler(db);
        await handler.HandleAsync(initialBooked, Delivered(initialBooked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);
        var appt = await db.Appointments.IgnoreQueryFilters().SingleAsync();

        var rescheduled = new AppointmentBookedEvent
        {
            DraftId = draftId,
            RescheduledAppointmentId = appt.Id,
            PatientId = patientId,
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 12, 3),
            PreferredTime = "10:00",
            Notes = "Rescheduled by patient"
        };

        await handler.HandleAsync(rescheduled, Delivered(rescheduled, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var outboxRows = await db.InteropOutbox
            .Where(o => o.Type == InteropTypes.ClinicAppointmentUpdated)
            .ToListAsync();
        outboxRows.Should().HaveCount(2);

        var rescheduleUpdate = outboxRows
            .Select(r => InteropEnvelope.FromJson(r.EnvelopeJson).GetPayload<ClinicAppointmentUpdatedEvent>())
            .Single(u => u.Appointments[0].Status == "Pending");
        rescheduleUpdate.Appointments[0].Provider.Id.Should().Be(staffDoctorId.ToString());
        rescheduleUpdate.Appointments[0].Provider.Name.Should().Be("Dr. Justine Mae Tabasan");
        rescheduleUpdate.Appointments[0].Provider.Specialty.Should().Be("Internal Medicine");
    }

    [Fact]
    public async Task Handle_BookingWithPrivateStorageAvatar_RedactsInternalAvatarKeyInConfirmationSnapshot()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var staffDoctorId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Nextstep OPD");
        db.StaffMembers.Add(new StaffMember
        {
            Id = staffDoctorId,
            TenantId = TenantId,
            ClinicId = clinicId,
            FirstName = "Justine Mae",
            LastName = "Tabasan",
            Role = StaffRole.Doctor,
            Specialty = "Internal Medicine",
            AvatarUrl = "storage:clinics/123/staff/avatar.webp"
        });
        await db.SaveChangesAsync();

        var booked = new AppointmentBookedEvent
        {
            DraftId = Guid.NewGuid(),
            PatientId = Guid.NewGuid(),
            ClinicId = clinicId,
            ProviderId = staffDoctorId,
            ProviderName = "Dr. Justine Mae Tabasan",
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 12, 2),
            PreferredTime = "17:30"
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var outbox = await db.InteropOutbox.SingleAsync(o => o.Type == InteropTypes.ClinicAppointmentUpdated);
        var update = InteropEnvelope.FromJson(outbox.EnvelopeJson).GetPayload<ClinicAppointmentUpdatedEvent>();
        update.Appointments[0].Provider.Name.Should().Be("Dr. Justine Mae Tabasan");
        update.Appointments[0].Provider.AvatarUrl.Should().BeNull();
    }

    [Theory]
    [InlineData(2026, 12, 5, "10:00", 2026, 12, 5, 2, 0)]
    [InlineData(2026, 12, 5, "11:00", 2026, 12, 5, 3, 0)]
    [InlineData(2026, 12, 5, "11:00 AM", 2026, 12, 5, 3, 0)]
    [InlineData(2026, 12, 5, "07:30", 2026, 12, 4, 23, 30)] // Early morning rolls back UTC calendar day
    [InlineData(2026, 12, 5, null, 2026, 12, 5, 1, 0)]      // Default 09:00 Asia/Manila -> 01:00 UTC
    public async Task Handle_InitialBooking_ConvertsManilaWallClockToUtcAndEmitsUtcSnapshot(
        int prefYear, int prefMonth, int prefDay, string? prefTime,
        int expYear, int expMonth, int expDay, int expHour, int expMinute)
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Nextstep OPD");
        var draftId = Guid.NewGuid();

        var booked = new AppointmentBookedEvent
        {
            DraftId = draftId,
            PatientId = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(prefYear, prefMonth, prefDay),
            PreferredTime = prefTime,
            Reason = "General Consultation"
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var expectedUtc = new DateTime(expYear, expMonth, expDay, expHour, expMinute, 0, DateTimeKind.Utc);
        var appt = await db.Appointments.IgnoreQueryFilters().SingleAsync(a => a.DraftId == draftId);
        appt.ScheduledAt.Should().Be(expectedUtc);
        appt.ScheduledAt.Kind.Should().Be(DateTimeKind.Utc);
        appt.EndTimeUtc.Should().Be(expectedUtc.AddMinutes(30));

        var outbox = await db.InteropOutbox.SingleAsync(o => o.Type == InteropTypes.ClinicAppointmentUpdated);
        var update = InteropEnvelope.FromJson(outbox.EnvelopeJson).GetPayload<ClinicAppointmentUpdatedEvent>();
        var snapshot = update.Appointments.Should().ContainSingle().Subject;
        snapshot.DraftId.Should().Be(draftId);
        DateTime.Parse(snapshot.ScheduledAt, null, System.Globalization.DateTimeStyles.RoundtripKind)
            .Should().Be(expectedUtc);
    }

    [Fact]
    public async Task Handle_InitialBooking_UsesFacilityTimeZoneOverrideWhenConfigured()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Tokyo Clinic");
        var settings = await db.Settings.IgnoreQueryFilters().SingleAsync(s => s.ClinicId == clinicId);
        settings.TimeZoneId = "Asia/Tokyo"; // UTC+9
        await db.SaveChangesAsync();

        var draftId = Guid.NewGuid();
        var booked = new AppointmentBookedEvent
        {
            DraftId = draftId,
            PatientId = Guid.NewGuid(),
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 12, 5),
            PreferredTime = "11:00"
        };

        await CreateHandler(db).HandleAsync(booked, Delivered(booked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var appt = await db.Appointments.IgnoreQueryFilters().SingleAsync(a => a.DraftId == draftId);
        // 11:00 Asia/Tokyo (UTC+9) -> 02:00 UTC
        appt.ScheduledAt.Should().Be(new DateTime(2026, 12, 5, 2, 0, 0, DateTimeKind.Utc));
        appt.ScheduledAt.Kind.Should().Be(DateTimeKind.Utc);
    }

    [Fact]
    public async Task Handle_RescheduleBooking_ConvertsManilaWallClockToUtcAndUpdatesEndTimeUtc()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId, "Nextstep OPD");

        var initialBooked = new AppointmentBookedEvent
        {
            DraftId = draftId,
            PatientId = patientId,
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 12, 5),
            PreferredTime = "10:00"
        };

        var handler = CreateHandler(db);
        await handler.HandleAsync(initialBooked, Delivered(initialBooked, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);
        var appt = await db.Appointments.IgnoreQueryFilters().SingleAsync();
        appt.ScheduledAt.Should().Be(new DateTime(2026, 12, 5, 2, 0, 0, DateTimeKind.Utc));

        var rescheduled = new AppointmentBookedEvent
        {
            DraftId = draftId,
            RescheduledAppointmentId = appt.Id,
            PatientId = patientId,
            ClinicId = clinicId,
            TenantId = TenantId,
            PreferredDate = new DateOnly(2026, 12, 6),
            PreferredTime = "11:00",
            Notes = "Rescheduled to 11:00 AM PHT"
        };

        await handler.HandleAsync(rescheduled, Delivered(rescheduled, MessagingTestKit.ClinicParty(TenantId, clinicId)), CancellationToken.None);

        var updatedAppt = await db.Appointments.IgnoreQueryFilters().SingleAsync(a => a.Id == appt.Id);
        var expectedRescheduleUtc = new DateTime(2026, 12, 6, 3, 0, 0, DateTimeKind.Utc);
        updatedAppt.ScheduledAt.Should().Be(expectedRescheduleUtc);
        updatedAppt.ScheduledAt.Kind.Should().Be(DateTimeKind.Utc);
        updatedAppt.EndTimeUtc.Should().Be(expectedRescheduleUtc.AddMinutes(30));

        var outboxRows = await db.InteropOutbox
            .Where(o => o.Type == InteropTypes.ClinicAppointmentUpdated)
            .ToListAsync();
        var rescheduleUpdate = outboxRows
            .Select(r => InteropEnvelope.FromJson(r.EnvelopeJson).GetPayload<ClinicAppointmentUpdatedEvent>())
            .Single(u => u.Appointments[0].Status == "Pending");
        DateTime.Parse(rescheduleUpdate.Appointments[0].ScheduledAt, null, System.Globalization.DateTimeStyles.RoundtripKind)
            .Should().Be(expectedRescheduleUtc);
        rescheduleUpdate.Appointments[0].DraftId.Should().Be(draftId);
    }
}
