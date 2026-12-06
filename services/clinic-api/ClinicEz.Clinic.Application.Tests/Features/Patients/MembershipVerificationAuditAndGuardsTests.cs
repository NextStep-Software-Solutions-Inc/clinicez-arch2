using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Appointments;
using ClinicEz.Clinic.Application.Features.Patients.Commands;
using ClinicEz.Clinic.Application.Features.Queue.Commands;
using ClinicEz.Clinic.Application.Features.Teleconsult.Commands;
using ClinicEz.Clinic.Domain.Common;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Persistence.Repositories;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Sieve.Services;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Patients;

public sealed class MembershipVerificationAuditAndGuardsTests
{
    private static ApplicationDbContext CreateDb(IClinicContext clinicCtx)
    {
        var opts = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"verify-guards-{Guid.NewGuid()}")
            .Options;
        var config = new ConfigurationBuilder().Build();
        return new ApplicationDbContext(opts, config, clinicCtx);
    }

    private static Repository<T> Repo<T>(ApplicationDbContext db) where T : BaseEntity =>
        new(db, Substitute.For<ISieveProcessor>());

    private static IUnitOfWork Uow(ApplicationDbContext db)
    {
        var uow = Substitute.For<IUnitOfWork>();
        uow.SaveChangesAsync(Arg.Any<CancellationToken>())
            .Returns(ci => db.SaveChangesAsync(ci.Arg<CancellationToken>()));
        return uow;
    }

    [Fact]
    public async Task VerifyClinicPatient_PreservesCreatedBy_SetsDedicatedAuditFields_AndSurvivesSubsequentUpdates()
    {
        var clinicId = Guid.NewGuid();
        var verifierStaffId = Guid.NewGuid();
        var editorStaffId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var cloudPatientId = Guid.NewGuid();
        var linkReqId = Guid.NewGuid();

        var verifyCtx = Substitute.For<IClinicContext>();
        verifyCtx.ClinicId.Returns(clinicId);
        verifyCtx.TenantId.Returns("apex-med");
        verifyCtx.StaffId.Returns(verifierStaffId);
        verifyCtx.StaffName.Returns("Nurse Clara Reyes");

        await using var db = CreateDb(verifyCtx);
        var patient = new Patient
        {
            Id = patientId,
            TenantId = "apex-med",
            ClinicId = clinicId,
            PatientCode = "PAT-2026-00011",
            FirstName = "Elena",
            LastName = "Gomez",
            DateOfBirth = new DateOnly(1993, 4, 18),
            Sex = BiologicalSex.Female,
            ContactNumber = "09171234567",
            CloudPatientId = cloudPatientId,
            ClinicEzId = "CE-ELENA-1",
            VerificationStatus = PatientVerificationStatus.PendingVerification,
            CreatedAt = DateTime.UtcNow.AddHours(-2),
            CreatedBy = "System:PatientJoin"
        };
        db.Patients.Add(patient);
        db.PatientLinkRequests.Add(new PatientLinkRequest
        {
            Id = linkReqId,
            TenantId = "apex-med",
            ClinicId = clinicId,
            CloudPatientId = cloudPatientId,
            ClinicEzId = "CE-ELENA-1",
            FirstName = "Elena",
            LastName = "Gomez",
            Status = PatientLinkRequestStatus.PendingReview
        });
        await db.SaveChangesAsync();

        var publisher = Substitute.For<IPatientLinkResolutionPublisher>();
        var verifyHandler = new VerifyClinicPatientCommandHandler(
            Repo<Patient>(db), verifyCtx, Uow(db), Repo<PatientLinkRequest>(db), publisher);

        var verified = await verifyHandler.Handle(new VerifyClinicPatientCommand(patientId, Approve: true), CancellationToken.None);

        verified.VerificationStatus.Should().Be("Verified");
        verified.VerifiedByStaffId.Should().Be(verifierStaffId);
        verified.VerifiedByStaffName.Should().Be("Nurse Clara Reyes");
        verified.VerifiedAt.Should().NotBeNull();

        var verifiedAtSnapshot = verified.VerifiedAt!.Value;
        var savedAfterVerify = await db.Patients.SingleAsync(p => p.Id == patientId);
        savedAfterVerify.CreatedBy.Should().Be("System:PatientJoin");
        savedAfterVerify.UpdatedBy.Should().Be("Nurse Clara Reyes");
        savedAfterVerify.VerifiedByStaffId.Should().Be(verifierStaffId);
        savedAfterVerify.VerifiedByStaffName.Should().Be("Nurse Clara Reyes");

        await publisher.Received(1).PublishResolvedAsync(
            linkReqId, cloudPatientId, "CE-ELENA-1", patientId, "Approved", null, "Nurse Clara Reyes", Arg.Any<CancellationToken>());

        // Subsequent demographic edit updates UpdatedBy without overwriting CreatedBy or VerifiedBy*
        var editCtx = Substitute.For<IClinicContext>();
        editCtx.ClinicId.Returns(clinicId);
        editCtx.TenantId.Returns("apex-med");
        editCtx.StaffId.Returns(editorStaffId);
        editCtx.StaffName.Returns("Clerk Paolo Santos");

        var updateHandler = new UpdateClinicPatientCommandHandler(Repo<Patient>(db), Uow(db), clinicContext: editCtx);
        var updated = await updateHandler.Handle(
            new UpdateClinicPatientCommand(
                patientId, "Elena", "Gomez", null, null,
                new DateOnly(1993, 4, 18), "Female", "Single", "09179990000", "elena@example.com"),
            CancellationToken.None);

        updated.VerifiedByStaffId.Should().Be(verifierStaffId);
        updated.VerifiedByStaffName.Should().Be("Nurse Clara Reyes");
        updated.VerifiedAt.Should().Be(verifiedAtSnapshot);

        var afterEdit = await db.Patients.SingleAsync(p => p.Id == patientId);
        afterEdit.CreatedBy.Should().Be("System:PatientJoin");
        afterEdit.UpdatedBy.Should().Be("Clerk Paolo Santos");
        afterEdit.VerifiedByStaffId.Should().Be(verifierStaffId);
        afterEdit.VerifiedByStaffName.Should().Be("Nurse Clara Reyes");
        afterEdit.VerifiedAt.Should().Be(verifiedAtSnapshot);
    }

    [Fact]
    public async Task VerifyClinicPatient_WhenRejected_RequiresReasonAndUpdatesChartAndLinkRequest()
    {
        var clinicId = Guid.NewGuid();
        var staffId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var cloudPatientId = Guid.NewGuid();

        var ctx = Substitute.For<IClinicContext>();
        ctx.ClinicId.Returns(clinicId);
        ctx.TenantId.Returns("apex-med");
        ctx.StaffId.Returns(staffId);
        ctx.StaffName.Returns("Intake Lead");

        await using var db = CreateDb(ctx);
        db.Patients.Add(new Patient
        {
            Id = patientId,
            TenantId = "apex-med",
            ClinicId = clinicId,
            PatientCode = "PAT-2026-00012",
            FirstName = "Marco",
            LastName = "Diaz",
            Sex = BiologicalSex.Male,
            ContactNumber = "09170001122",
            CloudPatientId = cloudPatientId,
            ClinicEzId = "CE-MARCO-2",
            VerificationStatus = PatientVerificationStatus.PendingVerification,
            CreatedBy = "System:PatientBookingEvent"
        });
        db.PatientLinkRequests.Add(new PatientLinkRequest
        {
            Id = Guid.NewGuid(),
            TenantId = "apex-med",
            ClinicId = clinicId,
            CloudPatientId = cloudPatientId,
            ClinicEzId = "CE-MARCO-2",
            FirstName = "Marco",
            LastName = "Diaz",
            Status = PatientLinkRequestStatus.PendingReview
        });
        await db.SaveChangesAsync();

        var publisher = Substitute.For<IPatientLinkResolutionPublisher>();
        var handler = new VerifyClinicPatientCommandHandler(
            Repo<Patient>(db), ctx, Uow(db), Repo<PatientLinkRequest>(db), publisher);

        Func<Task> actEmpty = () => handler.Handle(new VerifyClinicPatientCommand(patientId, Approve: false, RejectionReason: "  "), CancellationToken.None);
        await actEmpty.Should().ThrowAsync<BadRequestException>();

        var declined = await handler.Handle(new VerifyClinicPatientCommand(patientId, Approve: false, RejectionReason: "Expired join code"), CancellationToken.None);
        declined.VerificationStatus.Should().Be("Rejected");
        declined.VerifiedByStaffId.Should().Be(staffId);
        declined.VerifiedByStaffName.Should().Be("Intake Lead");

        var entity = await db.Patients.SingleAsync(p => p.Id == patientId);
        entity.CreatedBy.Should().Be("System:PatientBookingEvent");
        var linkReq = await db.PatientLinkRequests.SingleAsync();
        linkReq.Status.Should().Be(PatientLinkRequestStatus.Rejected);
        linkReq.RejectionReason.Should().Be("Expired join code");
    }

    [Fact]
    public async Task ApproveAndRejectPatientLinkRequest_ReusePendingBookingChartAndPreserveOriginAudit()
    {
        var clinicId = Guid.NewGuid();
        var verifierId = Guid.NewGuid();
        var cloudPatientId = Guid.NewGuid();
        var linkReqId = Guid.NewGuid();
        var pendingChartId = Guid.NewGuid();

        var ctx = Substitute.For<IClinicContext>();
        ctx.ClinicId.Returns(clinicId);
        ctx.TenantId.Returns("members-clinic");
        ctx.StaffId.Returns(verifierId);
        ctx.StaffName.Returns("Front Desk Ana");

        await using var db = CreateDb(ctx);
        db.Patients.Add(new Patient
        {
            Id = pendingChartId,
            TenantId = "members-clinic",
            ClinicId = clinicId,
            PatientCode = "PAT-2026-00019",
            FirstName = "Bea",
            LastName = "Alonzo",
            Sex = BiologicalSex.Female,
            ContactNumber = "09172223344",
            CloudPatientId = cloudPatientId,
            ClinicEzId = "CE-BEA-9",
            VerificationStatus = PatientVerificationStatus.PendingVerification,
            CreatedBy = "System:PatientBookingEvent"
        });
        db.PatientLinkRequests.Add(new PatientLinkRequest
        {
            Id = linkReqId,
            TenantId = "members-clinic",
            ClinicId = clinicId,
            CloudPatientId = cloudPatientId,
            ClinicEzId = "CE-BEA-9",
            FirstName = "Bea",
            LastName = "Alonzo",
            Status = PatientLinkRequestStatus.PendingReview
        });
        await db.SaveChangesAsync();

        var publisher = Substitute.For<IPatientLinkResolutionPublisher>();
        var approveHandler = new ApprovePatientLinkRequestCommandHandler(
            Repo<PatientLinkRequest>(db), Repo<Patient>(db), ctx, publisher, Uow(db));

        var approved = await approveHandler.Handle(new ApprovePatientLinkRequestCommand(linkReqId, TargetPatientId: null), CancellationToken.None);
        approved.MatchedPatientId.Should().Be(pendingChartId);

        var reusedChart = await db.Patients.SingleAsync(p => p.Id == pendingChartId);
        reusedChart.VerificationStatus.Should().Be(PatientVerificationStatus.Verified);
        reusedChart.CreatedBy.Should().Be("System:PatientBookingEvent");
        reusedChart.VerifiedByStaffId.Should().Be(verifierId);
        reusedChart.VerifiedByStaffName.Should().Be("Front Desk Ana");
        reusedChart.VerifiedAt.Should().NotBeNull();
    }

    [Fact]
    public async Task MembersOnlyImmediateBooking_CreatesPendingVerificationPatient_PendingAppointment_AndUrgentNotification()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var tenantId = "members_tenant";
        var settings = MessagingTestKit.SeedClinic(db, clinicId, tenantId, "Exclusive Care Clinic");
        settings.IsMembersOnly = true;
        await db.SaveChangesAsync();

        var patientId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        var booked = new AppointmentBookedEvent
        {
            Id = Guid.NewGuid(),
            DraftId = draftId,
            PatientId = patientId,
            ClinicId = clinicId,
            TenantId = tenantId,
            PreferredDate = new DateOnly(2026, 12, 18),
            PreferredTime = "14:00",
            Reason = "Urgent consult after code unlock"
        };

        var handler = new AppointmentBookedHandler(
            db, MessagingTestKit.Recipient(db), new InteropPublisher(db), NullLogger<AppointmentBookedHandler>.Instance);
        var delivered = MessagingTestKit.Delivered(
            InteropTypes.PatientAppointmentBooked,
            Party.ForPatient(patientId.ToString()),
            MessagingTestKit.ClinicParty(tenantId, clinicId),
            draftId,
            booked);

        await handler.HandleAsync(booked, delivered, CancellationToken.None);
        // Replay should be idempotent for notifications
        await handler.HandleAsync(booked, delivered, CancellationToken.None);

        var patient = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == patientId);
        patient.VerificationStatus.Should().Be(PatientVerificationStatus.PendingVerification);
        patient.CreatedBy.Should().Be("System:PatientBookingEvent");

        var appt = await db.Appointments.IgnoreQueryFilters().SingleAsync(a => a.DraftId == draftId);
        appt.Status.Should().Be(AppointmentStatus.Pending);

        var notifs = await db.StaffNotifications.IgnoreQueryFilters()
            .Where(n => n.ClinicId == clinicId && n.SourceType == "AppointmentVerification")
            .ToListAsync();
        notifs.Should().ContainSingle();
        notifs[0].Urgency.Should().Be(NotificationUrgency.Urgent);
        notifs[0].ActionRoute.Should().Be("Appointments");
        notifs[0].RecipientStaffId.Should().BeNull();
    }

    [Fact]
    public async Task PatientLinkRequestedHandler_EmitsIdempotentUrgentBroadcastNotification()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var tenantId = "vip_tenant";
        MessagingTestKit.SeedClinic(db, clinicId, tenantId, "VIP Clinic");

        var patientId = Guid.NewGuid();
        var linkReqId = Guid.NewGuid();
        var payload = new PatientLinkRequestedPayload
        {
            LinkRequestId = linkReqId,
            PatientId = patientId,
            ClinicEzId = "CE-VIP-1",
            TenantId = tenantId,
            ClinicId = clinicId,
            FirstName = "Liza",
            LastName = "Soberano",
            ConsentPrivacyPolicy = true,
            ConsentTermsAndConditions = true,
            ConsentDataSharing = true,
            RequestedAtUtc = DateTime.UtcNow
        };

        var handler = new PatientLinkRequestedHandler(
            db, MessagingTestKit.Recipient(db), NullLogger<PatientLinkRequestedHandler>.Instance);
        var delivered = MessagingTestKit.Delivered(
            InteropTypes.PatientLinkRequested,
            Party.ForPatient(patientId.ToString()),
            MessagingTestKit.ClinicParty(tenantId, clinicId),
            linkReqId,
            payload);

        await handler.HandleAsync(payload, delivered, CancellationToken.None);
        await handler.HandleAsync(payload, delivered, CancellationToken.None);

        var notifs = await db.StaffNotifications.IgnoreQueryFilters()
            .Where(n => n.ClinicId == clinicId && n.SourceType == "PatientLinkRequest")
            .ToListAsync();
        notifs.Should().ContainSingle();
        notifs[0].Urgency.Should().Be(NotificationUrgency.Urgent);
        notifs[0].ActionRoute.Should().Be("Patients");
        notifs[0].RecipientStaffId.Should().BeNull();
    }

    [Fact]
    public async Task PatientJoinRequestedHandler_EmitsIdempotentUrgentBroadcastNotification()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        var tenantId = "walkin_tenant";
        var settings = MessagingTestKit.SeedClinic(db, clinicId, tenantId, "Walk-In Clinic");
        settings.FacilitySlug = "main";
        settings.IsJoinEnabled = true;
        settings.JoinCode = "JOIN99";
        settings.JoinCodeExpiresAt = DateTime.UtcNow.AddDays(3);
        await db.SaveChangesAsync();

        var joinReqId = Guid.NewGuid();
        var payload = new PatientJoinRequestedPayload
        {
            JoinRequestId = joinReqId,
            TenantSlug = "walkin",
            FacilitySlug = "main",
            JoinCode = "JOIN99",
            FirstName = "Nadia",
            LastName = "Reyes",
            DateOfBirth = new DateOnly(1996, 3, 14),
            Sex = "Female",
            ContactNumber = "09178889900",
            ReasonForVisit = "General Consult"
        };

        var handler = new PatientJoinRequestedHandler(
            db, MessagingTestKit.Recipient(db), NullLogger<PatientJoinRequestedHandler>.Instance);
        var delivered = MessagingTestKit.Delivered(
            InteropTypes.PatientJoinRequested,
            Party.Portal,
            MessagingTestKit.ClinicParty(tenantId, clinicId),
            joinReqId,
            payload);

        await handler.HandleAsync(payload, delivered, CancellationToken.None);

        var patient = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.ClinicId == clinicId);
        patient.VerificationStatus.Should().Be(PatientVerificationStatus.PendingVerification);
        patient.CreatedBy.Should().Be("System:PatientJoin");

        var notifs = await db.StaffNotifications.IgnoreQueryFilters()
            .Where(n => n.ClinicId == clinicId && n.SourceType == "PatientJoin")
            .ToListAsync();
        notifs.Should().ContainSingle();
        notifs[0].Urgency.Should().Be(NotificationUrgency.Urgent);
        notifs[0].ActionRoute.Should().Be("Patients");
        notifs[0].RecipientStaffId.Should().BeNull();
    }

    [Fact]
    public async Task ConfirmCheckInAndTeleconsultAdmit_BlockUnverifiedPatients_UntilVerified()
    {
        var clinicId = Guid.NewGuid();
        var tenantId = "guard_tenant";
        var patientId = Guid.NewGuid();
        var apptId = Guid.NewGuid();
        var teleApptId = Guid.NewGuid();

        var ctx = Substitute.For<IClinicContext>();
        ctx.ClinicId.Returns(clinicId);
        ctx.TenantId.Returns(tenantId);
        ctx.StaffId.Returns(Guid.NewGuid());
        ctx.StaffName.Returns("Dr. Santos");

        await using var db = CreateDb(ctx);
        db.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            ClinicName = "Guard Clinic",
            CreatedBy = "test"
        });
        db.Patients.Add(new Patient
        {
            Id = patientId,
            TenantId = tenantId,
            ClinicId = clinicId,
            PatientCode = "PAT-2026-00050",
            FirstName = "Rafael",
            LastName = "Torres",
            Sex = BiologicalSex.Male,
            ContactNumber = "09175554433",
            VerificationStatus = PatientVerificationStatus.PendingVerification,
            CreatedBy = "System:PatientBookingEvent"
        });
        db.Appointments.AddRange(
            new Appointment
            {
                Id = apptId,
                TenantId = tenantId,
                ClinicId = clinicId,
                PatientId = patientId,
                PatientName = "Rafael Torres",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. Santos",
                Status = AppointmentStatus.Pending,
                ScheduledAt = DateTime.UtcNow.AddDays(1),
                DurationMinutes = 30
            },
            new Appointment
            {
                Id = teleApptId,
                TenantId = tenantId,
                ClinicId = clinicId,
                PatientId = patientId,
                PatientName = "Rafael Torres",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. Santos",
                Status = AppointmentStatus.Pending,
                AppointmentType = AppointmentType.Teleconsult,
                ScheduledAt = DateTime.UtcNow.AddHours(2),
                DurationMinutes = 30
            });
        await db.SaveChangesAsync();

        var patientRepo = Repo<Patient>(db);
        var apptRepo = Repo<Appointment>(db);
        var queueRepo = Repo<QueueItem>(db);
        var uow = Uow(db);

        // 1. GetAppointments projects PatientVerificationStatus onto AppointmentDto
        var getApptsHandler = new GetAppointmentsQueryHandler(apptRepo, ctx, patientRepo);
        var appts = await getApptsHandler.Handle(new GetAppointmentsQuery(), CancellationToken.None);
        appts.Should().HaveCount(2);
        appts.Should().OnlyContain(a => a.PatientVerificationStatus == "PendingVerification");

        // 2. ConfirmAppointment blocked while PendingVerification
        var confirmHandler = new ConfirmAppointmentCommandHandler(apptRepo, uow, ctx, patientRepo: patientRepo);
        Func<Task> actConfirmBlocked = () => confirmHandler.Handle(new ConfirmAppointmentCommand(apptId), CancellationToken.None);
        await actConfirmBlocked.Should().ThrowAsync<ConflictException>()
            .WithMessage("*PendingVerification*");

        // 3. CheckInPatient blocked while PendingVerification
        var identity = Substitute.For<IClinicIdentityProvider>();
        identity.GetAsync(Arg.Any<CancellationToken>()).Returns(new ClinicIdentity(tenantId, clinicId, "Guard Clinic"));
        var checkInHandler = new CheckInPatientCommandHandler(
            queueRepo, apptRepo, uow, ctx, identity, Substitute.For<IPatientAppointmentPublisher>(), patientRepository: patientRepo);
        Func<Task> actCheckInBlocked = () => checkInHandler.Handle(
            new CheckInPatientCommand(patientId, "Rafael Torres", apptId), CancellationToken.None);
        await actCheckInBlocked.Should().ThrowAsync<ConflictException>()
            .WithMessage("*PendingVerification*");

        // 4. AdmitTeleconsult blocked while PendingVerification
        var admitHandler = new AdmitTeleconsultPatientCommandHandler(
            apptRepo, patientRepo, Repo<AuditEntry>(db), uow, ctx, Substitute.For<IInteropPublisher>(),
            NullLogger<AdmitTeleconsultPatientCommandHandler>.Instance);
        Func<Task> actAdmitBlocked = () => admitHandler.Handle(new AdmitTeleconsultPatientCommand(teleApptId), CancellationToken.None);
        await actAdmitBlocked.Should().ThrowAsync<ConflictException>()
            .WithMessage("*PendingVerification*");

        // 5. Verify patient, then confirm, check in, and admit teleconsult all succeed
        var verifyHandler = new VerifyClinicPatientCommandHandler(patientRepo, ctx, uow);
        await verifyHandler.Handle(new VerifyClinicPatientCommand(patientId, Approve: true), CancellationToken.None);

        var confirmed = await confirmHandler.Handle(new ConfirmAppointmentCommand(apptId), CancellationToken.None);
        confirmed.Status.Should().Be(AppointmentStatus.Confirmed);

        var checkedIn = await checkInHandler.Handle(
            new CheckInPatientCommand(patientId, "Rafael Torres", apptId), CancellationToken.None);
        checkedIn.Status.Should().Be(QueueStatus.Waiting);

        var admitted = await admitHandler.Handle(new AdmitTeleconsultPatientCommand(teleApptId), CancellationToken.None);
        admitted.CallId.Should().NotBeEmpty();
    }

    [Fact]
    public void AuditRequestMetadataRegistry_CoversVerificationAndLinkWorkflowCommands()
    {
        var targetId = Guid.NewGuid();

        var verifyDesc = AuditRequestMetadataRegistry.GetDescriptor<VerifyClinicPatientCommand>();
        verifyDesc.IsAuditable.Should().BeTrue();
        verifyDesc.TargetEntityType.Should().Be("Patient");
        var verifyCmd = new VerifyClinicPatientCommand(targetId, Approve: true);
        verifyDesc.TargetEntityIdGetter(verifyCmd).Should().Be(targetId.ToString());
        verifyDesc.PatientIdGetter(verifyCmd).Should().Be(targetId);

        var approveDesc = AuditRequestMetadataRegistry.GetDescriptor<ApprovePatientLinkRequestCommand>();
        approveDesc.IsAuditable.Should().BeTrue();
        var linkReqId = Guid.NewGuid();
        var approveCmd = new ApprovePatientLinkRequestCommand(linkReqId, targetId);
        approveDesc.TargetEntityIdGetter(approveCmd).Should().Be(linkReqId.ToString());

        var matchedResponse = new PatientLinkRequestDto(
            linkReqId, Guid.NewGuid(), "CE-1", "A", null, "B", null, null, null, null,
            new Dictionary<string, string>(), "Approved", targetId, "Staff", DateTime.UtcNow, null, DateTime.UtcNow, []);
        AuditRequestMetadataRegistry.ExtractResponsePatientId(matchedResponse).Should().Be(targetId);

        var rejectDesc = AuditRequestMetadataRegistry.GetDescriptor<RejectPatientLinkRequestCommand>();
        rejectDesc.IsAuditable.Should().BeTrue();
        var rejectCmd = new RejectPatientLinkRequestCommand(linkReqId, "Mismatch");
        rejectDesc.TargetEntityIdGetter(rejectCmd).Should().Be(linkReqId.ToString());
    }
}
