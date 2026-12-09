using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Messaging.Responders;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Messaging;

public sealed class PatientJoinStatusResponderTests
{
    private const string TenantId = "tenant_test";

    [Fact]
    public async Task RespondAsync_WhenPatientAndQueueExist_ReturnsRealCodeAndQueueNumber()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId);

        var trackingId = Guid.NewGuid();
        var patient = new Patient
        {
            Id = trackingId,
            TenantId = TenantId,
            ClinicId = clinicId,
            PatientCode = "PAT-2026-01129",
            FirstName = "Anna",
            LastName = "Rizal",
            ContactNumber = "09171234567",
            VerificationStatus = PatientVerificationStatus.PendingVerification,
            CreatedAt = DateTime.UtcNow,
        };
        db.Patients.Add(patient);
        db.QueueItems.Add(new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = TenantId,
            ClinicId = clinicId,
            PatientId = trackingId,
            PatientName = "Rizal, Anna",
            QueueNumber = "Q-004",
            SequenceNumber = 4,
            QueueDate = DateOnly.FromDateTime(DateTime.UtcNow),
            Status = QueueStatus.Waiting,
            Priority = QueuePriority.Routine,
            CheckInTime = DateTime.UtcNow,
            CreatedAt = DateTime.UtcNow,
        });
        await db.SaveChangesAsync();

        var responder = new PatientJoinStatusResponder(
            db,
            MessagingTestKit.Recipient(db),
            NullLogger<PatientJoinStatusResponder>.Instance);

        var request = new PatientJoinStatusRequestedPayload { TrackingId = trackingId };
        var ctx = MessagingTestKit.Delivered(
            InteropTypes.PatientJoinStatusRequested,
            Party.Portal,
            MessagingTestKit.ClinicParty(TenantId, clinicId),
            trackingId,
            request);

        var reply = await responder.RespondAsync(request, ctx, CancellationToken.None);

        reply.Found.Should().BeTrue();
        reply.PatientCode.Should().Be("PAT-2026-01129");
        reply.QueueNumber.Should().Be("Q-004");
        reply.VerificationStatus.Should().Be("PendingVerification");
    }

    [Fact]
    public async Task RespondAsync_WhenMatchedViaCustomFieldsTrackingId_ReturnsFound()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId);

        var trackingId = Guid.NewGuid();
        var regeneratedPatientId = Guid.NewGuid();
        db.Patients.Add(new Patient
        {
            Id = regeneratedPatientId,
            TenantId = TenantId,
            ClinicId = clinicId,
            PatientCode = "PAT-2026-01130",
            FirstName = "Juan",
            LastName = "Luna",
            ContactNumber = "09170000001",
            VerificationStatus = PatientVerificationStatus.PendingVerification,
            CustomFields = new Dictionary<string, object?>
            {
                ["join_request_id"] = trackingId.ToString(),
                ["join_tracking_id"] = trackingId.ToString(),
            },
        });
        await db.SaveChangesAsync();

        var responder = new PatientJoinStatusResponder(
            db,
            MessagingTestKit.Recipient(db),
            NullLogger<PatientJoinStatusResponder>.Instance);

        var request = new PatientJoinStatusRequestedPayload { TrackingId = trackingId };
        var ctx = MessagingTestKit.Delivered(
            InteropTypes.PatientJoinStatusRequested,
            Party.Portal,
            MessagingTestKit.ClinicParty(TenantId, clinicId),
            trackingId,
            request);

        var reply = await responder.RespondAsync(request, ctx, CancellationToken.None);

        reply.Found.Should().BeTrue();
        reply.PatientCode.Should().Be("PAT-2026-01130");
    }

    [Fact]
    public async Task RespondAsync_WhenNotFoundOrUnauthorizedSender_ReturnsNotFound()
    {
        using var db = MessagingTestKit.CreateDbContext();
        var clinicId = Guid.NewGuid();
        MessagingTestKit.SeedClinic(db, clinicId, TenantId);

        var responder = new PatientJoinStatusResponder(
            db,
            MessagingTestKit.Recipient(db),
            NullLogger<PatientJoinStatusResponder>.Instance);

        var request = new PatientJoinStatusRequestedPayload { TrackingId = Guid.NewGuid() };
        var validCtx = MessagingTestKit.Delivered(
            InteropTypes.PatientJoinStatusRequested,
            Party.Portal,
            MessagingTestKit.ClinicParty(TenantId, clinicId),
            request.TrackingId,
            request);

        var missingReply = await responder.RespondAsync(request, validCtx, CancellationToken.None);
        missingReply.Found.Should().BeFalse();

        var nonPortalCtx = MessagingTestKit.Delivered(
            InteropTypes.PatientJoinStatusRequested,
            Party.ForPatient(Guid.NewGuid().ToString()),
            MessagingTestKit.ClinicParty(TenantId, clinicId),
            request.TrackingId,
            request);

        var unauthorizedReply = await responder.RespondAsync(request, nonPortalCtx, CancellationToken.None);
        unauthorizedReply.Found.Should().BeFalse();
    }
}
