using System;
using System.Threading.Tasks;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace ClinicEz.Patient.Application.Tests.Interop;

public sealed class FacilityCoordinatesInteropTests
{
    private static InteropEnvelope DirectoryUpdate(Party from, FacilityCreatedEvent payload) =>
        InteropEnvelope.Create(
            InteropTypes.FacilityDirectoryUpdated,
            from,
            new Party { Kind = PartyKind.ControlPlane, Service = InteropServices.Patient },
            Guid.NewGuid(),
            payload);

    [Fact]
    public async Task FacilityDirectoryUpdated_PersistsAndClearsOptionalClinicCoordinates()
    {
        using var h = new PatientInteropHarness();
        var resourceId = Guid.NewGuid();

        var initial = new FacilityCreatedEvent
        {
            ResourceId = resourceId,
            TenantId = PatientInteropHarness.TenantA,
            FacilityType = FacilityType.Clinic,
            Name = "Makati Pin Clinic",
            Slug = "makati-pin",
            Address = "Ayala Ave, Makati",
            Latitude = 14.554729,
            Longitude = 121.024419,
        };

        await h.DeliverAsync(DirectoryUpdate(PatientInteropHarness.Portal, initial));

        var clinic = await h.WithDbAsync(db => db.Clinics.AsNoTracking().SingleAsync(c => c.Id == resourceId));
        clinic.Latitude.Should().Be(14.554729);
        clinic.Longitude.Should().Be(121.024419);

        // Partial Portal governance updates with null coordinates should preserve Clinic's pinned coordinates
        await h.DeliverAsync(DirectoryUpdate(
            PatientInteropHarness.Portal,
            initial with { Latitude = null, Longitude = null, IsWorkspaceEligible = true }));

        var afterPortalToggle = await h.WithDbAsync(db => db.Clinics.AsNoTracking().SingleAsync(c => c.Id == resourceId));
        afterPortalToggle.Latitude.Should().Be(14.554729);
        afterPortalToggle.Longitude.Should().Be(121.024419);

        // Authoritative Clinic snapshot with null coordinates clears the pin
        await h.DeliverAsync(DirectoryUpdate(
            PatientInteropHarness.Clinic(resourceId),
            initial with { Latitude = null, Longitude = null }));

        var cleared = await h.WithDbAsync(db => db.Clinics.AsNoTracking().SingleAsync(c => c.Id == resourceId));
        cleared.Latitude.Should().BeNull();
        cleared.Longitude.Should().BeNull();
    }

    [Fact]
    public async Task Organization_Entity_SupportsOptionalLocationCoordinates()
    {
        using var h = new PatientInteropHarness();
        var orgId = Guid.NewGuid();

        await h.WithDbAsync(async db =>
        {
            db.Organizations.Add(new Organization
            {
                Id = orgId,
                Slug = "pin-network-org",
                Name = "Philippine Health Network",
                Description = "Multi-clinic network",
                AddressHint = "Bonifacio Global City, Taguig",
                Latitude = 14.5515,
                Longitude = 121.0507,
                IsPublic = true,
            });
            await db.SaveChangesAsync();
        });

        var stored = await h.WithDbAsync(db => db.Organizations.AsNoTracking().SingleAsync(o => o.Id == orgId));
        stored.Latitude.Should().Be(14.5515);
        stored.Longitude.Should().Be(121.0507);
    }
}
