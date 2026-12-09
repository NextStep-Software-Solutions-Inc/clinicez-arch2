using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Settings.Commands;
using ClinicEz.Clinic.Application.Features.Settings.Services;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Services;
using FluentAssertions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Settings;

public sealed class ClinicLocationCoordinatesAndGeolocationTests
{
    [Fact]
    public async Task UpdateClinicSettings_SavesRoundsAndClearsCoordinates()
    {
        var clinicId = Guid.NewGuid();
        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns("tenant-geo-test");

        var (context, uow, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);

        var seed = new FacilitySettings
        {
            TenantId = "tenant-geo-test",
            ClinicId = clinicId,
            ClinicName = "BGC Health Clinic",
            OperatingHours = "Mon-Sat 08:00 - 17:00",
        };
        await settingsRepo.AddAsync(seed, CancellationToken.None);
        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new UpdateClinicSettingsCommandHandler(settingsRepo, clinicContext, uow);

        var saved = await handler.Handle(
            new UpdateClinicSettingsCommand(
                Latitude: 14.5547291234,
                Longitude: 121.0244189876),
            CancellationToken.None);

        saved.Latitude.Should().Be(14.554729);
        saved.Longitude.Should().Be(121.024419);

        var cleared = await handler.Handle(
            new UpdateClinicSettingsCommand(ClearCoordinates: true),
            CancellationToken.None);

        cleared.Latitude.Should().BeNull();
        cleared.Longitude.Should().BeNull();
    }

    [Theory]
    [InlineData(14.55, null)]
    [InlineData(null, 121.02)]
    [InlineData(95.0, 121.02)]
    [InlineData(14.55, 185.0)]
    public void UpdateClinicSettingsValidator_RejectsInvalidCoordinateCombinations(double? lat, double? lng)
    {
        var validator = new UpdateClinicSettingsCommandValidator();
        var result = validator.Validate(new UpdateClinicSettingsCommand(Latitude: lat, Longitude: lng));

        result.IsValid.Should().BeFalse();
    }

    [Fact]
    public void ClinicDirectorySnapshotBuilder_IncludesOptionalCoordinatesOnFacilityCreatedEvent()
    {
        var settings = new FacilitySettings
        {
            TenantId = "tenant-geo",
            ClinicId = Guid.NewGuid(),
            ClinicName = "Cebu Medical Hub",
            LetterheadAddress = "Ayala Center Cebu",
            Latitude = 10.317347,
            Longitude = 123.905672,
        };

        var evt = ClinicDirectorySnapshotBuilder.BuildFacilityDirectoryEvent(
            settings,
            Array.Empty<StaffMember>(),
            Array.Empty<ServiceItem>(),
            Array.Empty<DoctorScheduleTemplate>());

        evt.Latitude.Should().Be(10.317347);
        evt.Longitude.Should().Be(123.905672);
    }

    [Fact]
    public void NominatimGeolocationParser_ExtractsFormattedAddressAndSuggestedName()
    {
        const string reverseJson = """
        {
          "lat": "14.554729",
          "lon": "121.024419",
          "name": "Greenbelt Medical Plaza",
          "display_name": "Greenbelt Medical Plaza, Paseo de Roxas, Makati, Metro Manila, Philippines",
          "address": {
            "road": "Paseo de Roxas",
            "suburb": "San Lorenzo",
            "city": "Makati",
            "region": "Metro Manila",
            "postcode": "1223",
            "country": "Philippines"
          }
        }
        """;

        var parsed = NominatimClinicGeolocationService.ParseNominatimReverseJson(reverseJson, 14.0, 121.0);
        parsed.Should().NotBeNull();
        parsed!.Latitude.Should().Be(14.554729);
        parsed.Longitude.Should().Be(121.024419);
        parsed.SuggestedName.Should().Be("Greenbelt Medical Plaza");
        parsed.FormattedAddress.Should().Contain("Paseo de Roxas").And.Contain("Makati");
        parsed.Source.Should().Be("nominatim");

        const string searchJson = """
        [
          {
            "lat": "8.454200",
            "lon": "124.631900",
            "name": "Divisoria Wellness Center",
            "display_name": "Divisoria Wellness Center, Hayes Street, Cagayan de Oro, Northern Mindanao, Philippines",
            "address": {
              "road": "Hayes Street",
              "city": "Cagayan de Oro",
              "region": "Northern Mindanao"
            }
          }
        ]
        """;

        var searchResults = NominatimClinicGeolocationService.ParseNominatimSearchJson(searchJson);
        searchResults.Should().ContainSingle();
        searchResults[0].SuggestedName.Should().Be("Divisoria Wellness Center");
        searchResults[0].Latitude.Should().Be(8.4542);
        searchResults[0].Longitude.Should().Be(124.6319);

        NominatimClinicGeolocationService.ParseNominatimReverseJson(string.Empty, 14.0, 121.0).Should().BeNull();
        NominatimClinicGeolocationService.ParseNominatimSearchJson("[]").Should().BeEmpty();
    }
}
