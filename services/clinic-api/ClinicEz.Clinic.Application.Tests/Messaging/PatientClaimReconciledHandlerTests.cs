using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Messaging;

public sealed class PatientClaimReconciledHandlerTests
{
    [Fact]
    public async Task HandleAsync_BindsCloudPatientIdAndClinicEzId_AndIsIdempotent()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"claim-reconcile-{Guid.NewGuid()}")
            .Options;

        await using var db = new ApplicationDbContext(options, new ConfigurationBuilder().Build(), null);

        var clinicId = Guid.NewGuid();
        var joinRequestId = Guid.NewGuid();
        var cloudPatientId = Guid.NewGuid();

        db.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-a",
            ClinicId = clinicId,
            ClinicName = "Main Clinic",
            FacilitySlug = "main-clinic",
            IsJoinEnabled = true,
        });

        db.Patients.Add(new Patient
        {
            Id = joinRequestId,
            TenantId = "tenant-a",
            ClinicId = clinicId,
            CloudPatientId = null,
            PatientCode = "PAT-2026-00001",
            FirstName = "Juan",
            LastName = "Rizal",
            ContactNumber = "09171234567",
            VerificationStatus = PatientVerificationStatus.PendingVerification,
        });
        await db.SaveChangesAsync();

        var handler = new PatientClaimReconciledHandler(
            db,
            MessagingTestKit.Recipient(db),
            NullLogger<PatientClaimReconciledHandler>.Instance);

        var payload = new PatientClaimReconciledPayload
        {
            JoinRequestId = joinRequestId,
            CloudPatientId = cloudPatientId,
            ClinicEzId = "CE-998877",
            TenantId = "tenant-a",
            ClinicId = clinicId,
            VerifiedEmail = "juan.rizal@example.ph",
        };

        var ctx = MessagingTestKit.Delivered(
            InteropTypes.PatientClaimReconciled,
            Party.ForPatient(cloudPatientId.ToString()),
            Party.ForFacility("tenant-a", clinicId.ToString(), FacilityType.Clinic),
            joinRequestId,
            payload);

        await handler.HandleAsync(payload, ctx, CancellationToken.None);
        await handler.HandleAsync(payload, ctx, CancellationToken.None); // idempotent redelivery

        var updated = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == joinRequestId);
        updated.CloudPatientId.Should().Be(cloudPatientId);
        updated.ClinicEzId.Should().Be("CE-998877");
        updated.Email.Should().Be("juan.rizal@example.ph");
        updated.UpdatedBy.Should().Be("System:PatientClaimReconciled");
    }

    [Fact]
    public async Task HandleAsync_PrioritizesJoinRequestIdOverCloudPatientId_AndGuardsUniqueCollision()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"claim-reconcile-precedence-{Guid.NewGuid()}")
            .Options;

        await using var db = new ApplicationDbContext(options, new ConfigurationBuilder().Build(), null);

        var clinicId = Guid.NewGuid();
        var earlierChartId = Guid.NewGuid();
        var newerJoinRequestId = Guid.NewGuid();
        var sharedCloudPatientId = Guid.NewGuid();

        db.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-a",
            ClinicId = clinicId,
            ClinicName = "Main Clinic",
            FacilitySlug = "main-clinic",
            IsJoinEnabled = true,
        });

        // Earlier chart already linked to sharedCloudPatientId
        db.Patients.Add(new Patient
        {
            Id = earlierChartId,
            TenantId = "tenant-a",
            ClinicId = clinicId,
            CloudPatientId = sharedCloudPatientId,
            ClinicEzId = "CE-1111-2222",
            PatientCode = "PAT-2026-00001",
            FirstName = "Anna",
            LastName = "Rizal",
            ContactNumber = "09171234567",
            VerificationStatus = PatientVerificationStatus.Verified,
        });

        // Newer unclaimed chart for another JoinRequestId
        db.Patients.Add(new Patient
        {
            Id = newerJoinRequestId,
            TenantId = "tenant-a",
            ClinicId = clinicId,
            CloudPatientId = null,
            PatientCode = "PAT-2026-00002",
            FirstName = "Anna",
            LastName = "Rizal",
            ContactNumber = "09171234567",
            VerificationStatus = PatientVerificationStatus.PendingVerification,
        });
        await db.SaveChangesAsync();

        var handler = new PatientClaimReconciledHandler(
            db,
            MessagingTestKit.Recipient(db),
            NullLogger<PatientClaimReconciledHandler>.Instance);

        // Case 1: Reconciling a DIFFERENT cloudPatientId must target newerJoinRequestId via JoinRequestId
        var otherCloudPatientId = Guid.NewGuid();
        var payloadDistinct = new PatientClaimReconciledPayload
        {
            JoinRequestId = newerJoinRequestId,
            CloudPatientId = otherCloudPatientId,
            ClinicEzId = "CE-3333-4444",
            TenantId = "tenant-a",
            ClinicId = clinicId,
        };
        var ctxDistinct = MessagingTestKit.Delivered(
            InteropTypes.PatientClaimReconciled,
            Party.ForPatient(otherCloudPatientId.ToString()),
            Party.ForFacility("tenant-a", clinicId.ToString(), FacilityType.Clinic),
            newerJoinRequestId,
            payloadDistinct);

        await handler.HandleAsync(payloadDistinct, ctxDistinct, CancellationToken.None);

        var targeted = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == newerJoinRequestId);
        targeted.CloudPatientId.Should().Be(otherCloudPatientId);
        targeted.ClinicEzId.Should().Be("CE-3333-4444");

        // Case 2: If a third unclaimed chart collides with sharedCloudPatientId already on earlierChartId,
        // handler logs warning and skips binding cleanly rather than throwing unique index violation.
        var thirdJoinRequestId = Guid.NewGuid();
        db.Patients.Add(new Patient
        {
            Id = thirdJoinRequestId,
            TenantId = "tenant-a",
            ClinicId = clinicId,
            CloudPatientId = null,
            PatientCode = "PAT-2026-00003",
            FirstName = "Anna",
            LastName = "Rizal",
            ContactNumber = "09171234567",
            VerificationStatus = PatientVerificationStatus.PendingVerification,
        });
        await db.SaveChangesAsync();

        var payloadCollision = new PatientClaimReconciledPayload
        {
            JoinRequestId = thirdJoinRequestId,
            CloudPatientId = sharedCloudPatientId,
            ClinicEzId = "CE-1111-2222",
            TenantId = "tenant-a",
            ClinicId = clinicId,
        };
        var ctxCollision = MessagingTestKit.Delivered(
            InteropTypes.PatientClaimReconciled,
            Party.ForPatient(sharedCloudPatientId.ToString()),
            Party.ForFacility("tenant-a", clinicId.ToString(), FacilityType.Clinic),
            thirdJoinRequestId,
            payloadCollision);

        await handler.HandleAsync(payloadCollision, ctxCollision, CancellationToken.None);

        var thirdChart = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == thirdJoinRequestId);
        thirdChart.CloudPatientId.Should().BeNull("unique CloudPatientId per clinic must not be violated");
    }
}
