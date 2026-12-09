using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Domain.Entities;
using ClinicEz.Comms.Infrastructure.Messaging.Handlers;
using ClinicEz.Comms.Tests.Support;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Moq;
using Xunit;

namespace ClinicEz.Comms.Tests;

public sealed class CommsEligibilityRelationshipRevokeTests
{
    [Fact]
    public async Task RelationshipWideRevoke_RevokesAllActiveGrantsForPatientAtFacility_AndSyncsPatient()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var publisherMock = new Mock<IInteropPublisher>();
        var loggerMock = new Mock<ILogger<CommsEligibilityRevokedHandler>>();
        var handler = new CommsEligibilityRevokedHandler(db, publisherMock.Object, loggerMock.Object);

        const string tenantId = "tenant-392";
        var clinicId = Guid.NewGuid().ToString();
        var otherClinicId = Guid.NewGuid().ToString();
        var patientId = Guid.NewGuid();
        var otherPatientId = Guid.NewGuid();
        var now = DateTime.UtcNow;

        var grant1 = new EligibilityGrant
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            FacilityId = clinicId,
            FacilityType = "Clinic",
            PatientId = patientId,
            ContextType = "Appointment",
            ContextId = "appt-1",
            WindowStartUtc = now.AddDays(-1),
            WindowEndUtc = now.AddDays(6),
            IsActive = true,
            Version = 1
        };
        var grant2 = new EligibilityGrant
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            FacilityId = clinicId,
            FacilityType = "Clinic",
            PatientId = patientId,
            ContextType = "Encounter",
            ContextId = "enc-1",
            WindowStartUtc = now.AddDays(-2),
            WindowEndUtc = now.AddDays(12),
            IsActive = true,
            Version = 2
        };
        var otherClinicGrant = new EligibilityGrant
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            FacilityId = otherClinicId,
            FacilityType = "Clinic",
            PatientId = patientId,
            ContextType = "Appointment",
            ContextId = "appt-other-clinic",
            WindowStartUtc = now.AddDays(-1),
            WindowEndUtc = now.AddDays(6),
            IsActive = true,
            Version = 1
        };
        var otherPatientGrant = new EligibilityGrant
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            FacilityId = clinicId,
            FacilityType = "Clinic",
            PatientId = otherPatientId,
            ContextType = "QueueVisit",
            ContextId = "q-other-patient",
            WindowStartUtc = now.AddDays(-1),
            WindowEndUtc = now.AddDays(6),
            IsActive = true,
            Version = 1
        };

        db.EligibilityGrants.AddRange(grant1, grant2, otherClinicGrant, otherPatientGrant);
        await db.SaveChangesAsync();

        var revokeVersion = 100;
        var payload = new CommsEligibilityRevokedPayload(
            GrantId: Guid.Empty,
            TenantId: tenantId,
            FacilityId: clinicId,
            PatientId: patientId,
            Reason: "PatientCloudAccountUnlinked: Duplicate account",
            RevokedAtUtc: now,
            Version: revokeVersion);

        var env = InteropEnvelope.Create(
            InteropTypes.CommsEligibilityRevoked,
            Party.ForFacility(tenantId, clinicId, FacilityType.Clinic),
            Party.ForFacility(tenantId, clinicId, FacilityType.Clinic, service: InteropServices.Comms),
            Guid.NewGuid(),
            payload);

        await handler.HandleAsync(payload, new InteropMessageContext(env), CancellationToken.None);

        Assert.False((await db.EligibilityGrants.SingleAsync(g => g.Id == grant1.Id)).IsActive);
        Assert.False((await db.EligibilityGrants.SingleAsync(g => g.Id == grant2.Id)).IsActive);
        Assert.True((await db.EligibilityGrants.SingleAsync(g => g.Id == otherClinicGrant.Id)).IsActive);
        Assert.True((await db.EligibilityGrants.SingleAsync(g => g.Id == otherPatientGrant.Id)).IsActive);

        publisherMock.Verify(
            p => p.Enqueue(
                InteropTypes.CommsEligibilitySynced,
                It.IsAny<Party>(),
                It.Is<Party>(to => to.Kind == PartyKind.Patient && to.PatientId == patientId.ToString()),
                grant1.Id,
                It.Is<CommsEligibilitySyncedPayload>(s => !s.IsActive && s.GrantId == grant1.Id && s.Version == revokeVersion)),
            Times.Once);

        publisherMock.Verify(
            p => p.Enqueue(
                InteropTypes.CommsEligibilitySynced,
                It.IsAny<Party>(),
                It.Is<Party>(to => to.Kind == PartyKind.Patient && to.PatientId == patientId.ToString()),
                grant2.Id,
                It.Is<CommsEligibilitySyncedPayload>(s => !s.IsActive && s.GrantId == grant2.Id && s.Version == revokeVersion)),
            Times.Once);
    }
}
