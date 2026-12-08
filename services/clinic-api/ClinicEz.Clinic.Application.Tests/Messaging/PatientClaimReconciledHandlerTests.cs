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
            CloudPatientId = joinRequestId,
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
}
