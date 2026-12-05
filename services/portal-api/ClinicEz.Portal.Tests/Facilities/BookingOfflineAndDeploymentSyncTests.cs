using System;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Portal.Application.Features.Admin.Consumers;
using ClinicEz.Portal.Domain.Entities;
using ClinicEz.Portal.Infrastructure.Persistence;
using ClinicEz.Portal.Tests.Support;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace ClinicEz.Portal.Tests.Facilities;

public sealed class BookingOfflineAndDeploymentSyncTests : IDisposable
{
    private readonly ApplicationDbContext _context = TestSupport.NewContext();

    public void Dispose()
    {
        _context.Database.EnsureDeleted();
        _context.Dispose();
    }

    private static FacilityCreatedEvent ExtractPayload(string envelopeJson)
    {
        var envelope = JsonSerializer.Deserialize<InteropEnvelope>(envelopeJson, InteropJson.Options)!;
        return envelope.Payload.Deserialize<FacilityCreatedEvent>(InteropJson.Options)!;
    }

    [Fact]
    public async Task StageDirectoryUpdate_PopulatesDeploymentModeAndOnlineStatusCorrectly()
    {
        var nowUtc = DateTime.UtcNow;
        var tenant = new Tenant { Id = Guid.NewGuid(), TenantSlug = "onprem", Name = "OnPrem Clinic", OwnerId = "owner", Email = "o@clinic.ph" };
        var offlineOnPrem = new Facility
        {
            Id = Guid.NewGuid(),
            TenantId = tenant.Id,
            Name = "Air-Gapped On-Premises Clinic",
            FacilityType = FacilityType.Clinic,
            DeploymentMode = FacilityDeploymentMode.OnPremise,
            Status = FacilityStatus.Active,
            LastSeenAt = nowUtc.AddHours(-3),
            IsPatientDiscoveryEligible = true,
            PlatformVerificationStatus = PlatformVerificationStatus.Verified,
        };
        var sharedCloud = new Facility
        {
            Id = Guid.NewGuid(),
            TenantId = tenant.Id,
            Name = "Shared Cloud Clinic",
            FacilityType = FacilityType.Clinic,
            DeploymentMode = FacilityDeploymentMode.SharedCloud,
            Status = FacilityStatus.Active,
            IsPatientDiscoveryEligible = true,
            PlatformVerificationStatus = PlatformVerificationStatus.Verified,
        };

        _context.Tenants.Add(tenant);
        _context.Facilities.AddRange(offlineOnPrem, sharedCloud);
        await _context.SaveChangesAsync();

        var publisher = TestSupport.ProvisioningPublisher(_context);
        await publisher.StageDirectoryUpdateAsync(tenant, offlineOnPrem, CancellationToken.None);
        await publisher.StageDirectoryUpdateAsync(tenant, sharedCloud, CancellationToken.None);
        await _context.SaveChangesAsync();

        var outboxRows = await _context.InteropOutbox
            .AsNoTracking()
            .Where(m => m.Type == InteropTypes.FacilityDirectoryUpdated)
            .ToListAsync();

        var events = outboxRows.Select(r => ExtractPayload(r.EnvelopeJson)).ToList();
        var onPremEvt = events.First(e => e.ResourceId == offlineOnPrem.Id);
        Assert.Equal("OnPremise", onPremEvt.DeploymentMode);
        Assert.False(onPremEvt.IsClinicOnline);

        var cloudEvt = events.First(e => e.ResourceId == sharedCloud.Id);
        Assert.Equal("SharedCloud", cloudEvt.DeploymentMode);
        Assert.True(cloudEvt.IsClinicOnline);
    }

    [Fact]
    public async Task HeartbeatFromPreviouslyOfflineOnPremClinic_TriggersDirectoryUpdateSync()
    {
        var nowUtc = new DateTimeOffset(DateTime.UtcNow, TimeSpan.Zero);
        var tenant = new Tenant { Id = Guid.NewGuid(), TenantSlug = "reconnect", Name = "Reconnect Clinic", OwnerId = "owner", Email = "o@r.ph" };
        var onPrem = new Facility
        {
            Id = Guid.NewGuid(),
            TenantId = tenant.Id,
            Name = "Reconnecting On-Premise",
            FacilityType = FacilityType.Clinic,
            DeploymentMode = FacilityDeploymentMode.OnPremise,
            Status = FacilityStatus.Active,
            LastSeenAt = nowUtc.UtcDateTime.AddHours(-2),
        };
        _context.Tenants.Add(tenant);
        _context.Facilities.Add(onPrem);
        await _context.SaveChangesAsync();

        var clock = new TestClock(nowUtc);
        var publisher = TestSupport.ProvisioningPublisher(_context);
        var payload = new FacilityHeartbeatPayload { AppVersion = "2.1.0" };
        var from = Party.ForFacility(tenant.Id.ToString(), onPrem.Id.ToString(), FacilityType.Clinic);

        await new FacilityHeartbeatHandler(_context, clock, publisher, NullLogger<FacilityHeartbeatHandler>.Instance)
            .HandleAsync(payload, new InteropMessageContext(InteropEnvelope.Create(InteropTypes.FacilityHeartbeat, from, Party.Portal, Guid.NewGuid(), payload)), CancellationToken.None);

        // StageDirectoryUpdateAsync emits one copy to patient-api and one to the facility mailbox.
        var outboxCount = await _context.InteropOutbox
            .CountAsync(m => m.Type == InteropTypes.FacilityDirectoryUpdated);
        Assert.Equal(2, outboxCount);
    }
}
