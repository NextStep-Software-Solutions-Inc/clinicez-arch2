using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using ClinicEz.Patient.Api.Endpoints.Patients;
using ClinicEz.Patient.Api.Infrastructure;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using FluentAssertions;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace ClinicEz.Patient.Api.Tests.Integration;

public sealed class PatientAddressesEndpointsTests : IAsyncLifetime
{
    private WebApplication _app = null!;
    private HttpClient _client = null!;
    private Guid _patientId;

    public async Task InitializeAsync()
    {
        var dbName = $"patient-addresses-tests-{Guid.NewGuid()}";
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.ConfigureHttpJsonOptions(o => ApiJson.Configure(o.SerializerOptions));
        builder.Services.AddDbContext<ApplicationDbContext>(o => o.UseInMemoryDatabase(dbName));
        builder.Services
            .AddAuthentication(AlwaysAuthHandler.SchemeName)
            .AddScheme<AuthenticationSchemeOptions, AlwaysAuthHandler>(AlwaysAuthHandler.SchemeName, _ => { });
        builder.Services.AddAuthorization();

        _app = builder.Build();
        _app.UseAuthentication();
        _app.UseAuthorization();

        var apiGroup = _app.MapGroup("/api/v1");
        new PatientAddressesEndpoints().MapEndpoint(apiGroup);

        await _app.StartAsync();
        _client = _app.GetTestClient();

        using var scope = _app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        _patientId = Guid.NewGuid();
        db.Patients.Add(new Domain.Entities.Patient
        {
            Id = _patientId,
            ClinicEzId = "CE-API-321",
            FirstName = "Justine",
            LastName = "Mae",
            ConsentToShareInfo = true,
        });
        await db.SaveChangesAsync();
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _app.StopAsync();
        await _app.DisposeAsync();
    }

    [Fact]
    public async Task PostAddresses_RejectsBlankAndSameAsPermanentWithoutPrimary()
    {
        // Blank address must be rejected with 400
        var blankResp = await _client.PostAsJsonAsync($"/api/v1/patients/{_patientId}/addresses", new
        {
            type = "primary",
            isPrimary = true,
            cityMunicipality = "",
            houseStreet = "",
            isSameAsPermanent = false,
        });
        blankResp.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        // Secondary with isSameAsPermanent=true before a Primary exists must be rejected with 400
        var noPrimaryResp = await _client.PostAsJsonAsync($"/api/v1/patients/{_patientId}/addresses", new
        {
            type = "secondary",
            isPrimary = false,
            isSameAsPermanent = true,
        });
        noPrimaryResp.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task PostAndPutAddresses_EnforceOnePrimaryOneSecondary_AndSyncSameAsPermanent()
    {
        // 1. Create Primary (NCR)
        var createPrimary = await _client.PostAsJsonAsync($"/api/v1/patients/{_patientId}/addresses", new
        {
            type = "primary",
            isPrimary = true,
            houseStreet = "Unit 402, 123 Ayala Ave",
            barangay = "Bel-Air",
            cityMunicipality = "City of Makati",
            region = "National Capital Region (NCR)",
            zipCode = "1209",
            regionPsgc = "1300000000",
            cityMunicipalityPsgc = "1376020000",
            barangayPsgc = "137602002",
            regionName = "National Capital Region (NCR)",
            cityMunicipalityName = "City of Makati",
            barangayName = "Bel-Air",
        });
        createPrimary.StatusCode.Should().Be(HttpStatusCode.Created);
        var primary = (await createPrimary.Content.ReadFromJsonAsync<ApiResponse<PatientAddressDto>>())!.Data!;
        primary.IsPrimary.Should().BeTrue();

        // 2. Create Secondary with IsSameAsPermanent=true -> copies full Primary PSGC & street/ZIP
        var createSec1 = await _client.PostAsJsonAsync($"/api/v1/patients/{_patientId}/addresses", new
        {
            type = "secondary",
            isPrimary = false,
            isSameAsPermanent = true,
        });
        createSec1.StatusCode.Should().Be(HttpStatusCode.Created);
        var sec1 = (await createSec1.Content.ReadFromJsonAsync<ApiResponse<PatientAddressDto>>())!.Data!;
        sec1.IsPrimary.Should().BeFalse();
        sec1.IsSameAsPermanent.Should().BeTrue();
        sec1.RegionPsgc.Should().Be("1300000000");
        sec1.CityMunicipalityPsgc.Should().Be("1376020000");
        sec1.BarangayPsgc.Should().Be("137602002");
        sec1.HouseStreet.Should().Be("Unit 402, 123 Ayala Ave");

        // 3. POST another Secondary -> updates existing Secondary instead of creating duplicate
        var createSec2 = await _client.PostAsJsonAsync($"/api/v1/patients/{_patientId}/addresses", new
        {
            type = "secondary",
            isPrimary = false,
            isSameAsPermanent = false,
            houseStreet = "Lot 8, Aguinaldo Hwy",
            barangay = "Alapan I-A",
            cityMunicipality = "City of Imus",
            province = "Cavite",
            region = "Region IV-A (CALABARZON)",
            zipCode = "4103",
            regionPsgc = "0400000000",
            provincePsgc = "0421000000",
            cityMunicipalityPsgc = "0421080000",
            barangayPsgc = "042108001",
            regionName = "Region IV-A (CALABARZON)",
            provinceName = "Cavite",
            cityMunicipalityName = "City of Imus",
            barangayName = "Alapan I-A",
        });
        createSec2.StatusCode.Should().Be(HttpStatusCode.OK);
        var sec2 = (await createSec2.Content.ReadFromJsonAsync<ApiResponse<PatientAddressDto>>())!.Data!;
        sec2.Id.Should().Be(sec1.Id);
        sec2.CityMunicipality.Should().Be("City of Imus");
        sec2.IsSameAsPermanent.Should().BeFalse();

        // 4. POST another Primary -> updates existing Primary without demoting old Primary into a 2nd Secondary
        var createPrimary2 = await _client.PostAsJsonAsync($"/api/v1/patients/{_patientId}/addresses", new
        {
            type = "primary",
            isPrimary = true,
            houseStreet = "88 Rockwell Dr",
            barangay = "Poblacion",
            cityMunicipality = "City of Makati",
            region = "National Capital Region (NCR)",
            zipCode = "1210",
            regionPsgc = "1300000000",
            cityMunicipalityPsgc = "1376020000",
            barangayPsgc = "137602023",
            regionName = "National Capital Region (NCR)",
            cityMunicipalityName = "City of Makati",
            barangayName = "Poblacion",
        });
        createPrimary2.StatusCode.Should().Be(HttpStatusCode.OK);
        var primary2 = (await createPrimary2.Content.ReadFromJsonAsync<ApiResponse<PatientAddressDto>>())!.Data!;
        primary2.Id.Should().Be(primary.Id);

        // 5. PUT switching Secondary -> Primary while Primary exists returns 409 Conflict
        var slotConflict = await _client.PutAsJsonAsync($"/api/v1/patients/{_patientId}/addresses/{sec2.Id}", new
        {
            type = "primary",
            isPrimary = true,
            cityMunicipality = "City of Imus",
        });
        slotConflict.StatusCode.Should().Be(HttpStatusCode.Conflict);

        // 6. Verify list still has strictly 1 Primary + 1 Secondary
        var listResp = await _client.GetFromJsonAsync<ApiResponse<IReadOnlyList<PatientAddressDto>>>(
            $"/api/v1/patients/{_patientId}/addresses");
        listResp!.Data.Should().HaveCount(2);
        listResp.Data!.Count(a => a.IsPrimary).Should().Be(1);
        listResp.Data!.Count(a => !a.IsPrimary).Should().Be(1);
    }

    private sealed class AlwaysAuthHandler : AuthenticationHandler<AuthenticationSchemeOptions>
    {
        public const string SchemeName = "TestAlwaysAuth";

        public AlwaysAuthHandler(
            IOptionsMonitor<AuthenticationSchemeOptions> options,
            ILoggerFactory logger,
            UrlEncoder encoder)
            : base(options, logger, encoder) { }

        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, "user_test")], SchemeName);
            var ticket = new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName);
            return Task.FromResult(AuthenticateResult.Success(ticket));
        }
    }
}
