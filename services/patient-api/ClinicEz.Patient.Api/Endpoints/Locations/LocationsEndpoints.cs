using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Api.Abstractions;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Shared.Common;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;

namespace ClinicEz.Patient.Api.Endpoints.Locations;

public sealed class LocationsEndpoints : IEndpoint
{
    private const string CacheControlHeaderValue = "public, max-age=86400, stale-while-revalidate=604800";

    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/locations/psgc").WithTags("Locations");

        // GET /api/v1/locations/psgc/regions
        group.MapGet("/regions", async ([FromServices] IPsgcLocationService psgcService, HttpContext context, CancellationToken ct) =>
        {
            context.Response.Headers.CacheControl = CacheControlHeaderValue;
            var regions = await psgcService.GetRegionsAsync(ct);
            return Results.Ok(ApiResponse<IReadOnlyList<PsgcLocationDto>>.Success(regions));
        })
        .AllowAnonymous()
        .WithName("GetPatientPsgcRegions")
        .WithSummary("Returns all 17 Philippine Standard Geographic Code (PSGC) regions.");

        // GET /api/v1/locations/psgc/provinces
        group.MapGet("/provinces", async (string? regionPsgc, [FromServices] IPsgcLocationService psgcService, HttpContext context, CancellationToken ct) =>
        {
            context.Response.Headers.CacheControl = CacheControlHeaderValue;
            var provinces = await psgcService.GetProvincesAsync(regionPsgc, ct);
            return Results.Ok(ApiResponse<IReadOnlyList<PsgcLocationDto>>.Success(provinces));
        })
        .AllowAnonymous()
        .WithName("GetPatientPsgcProvinces")
        .WithSummary("Returns provinces under a specific region or all provinces.");

        // GET /api/v1/locations/psgc/cities
        group.MapGet("/cities", async (string? provincePsgc, string? regionPsgc, [FromServices] IPsgcLocationService psgcService, HttpContext context, CancellationToken ct) =>
        {
            context.Response.Headers.CacheControl = CacheControlHeaderValue;
            var cities = await psgcService.GetCitiesMunicipalitiesAsync(provincePsgc, regionPsgc, ct);
            return Results.Ok(ApiResponse<IReadOnlyList<PsgcLocationDto>>.Success(cities));
        })
        .AllowAnonymous()
        .WithName("GetPatientPsgcCities")
        .WithSummary("Returns cities and municipalities under a province or region.");

        // GET /api/v1/locations/psgc/barangays
        group.MapGet("/barangays", async (string? cityMunicipalityPsgc, [FromServices] IPsgcLocationService psgcService, HttpContext context, CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(cityMunicipalityPsgc))
            {
                return Results.BadRequest(ApiResponse<object>.Fail("cityMunicipalityPsgc query parameter is required."));
            }

            context.Response.Headers.CacheControl = CacheControlHeaderValue;
            var barangays = await psgcService.GetBarangaysAsync(cityMunicipalityPsgc, ct);
            return Results.Ok(ApiResponse<IReadOnlyList<PsgcLocationDto>>.Success(barangays));
        })
        .AllowAnonymous()
        .WithName("GetPatientPsgcBarangays")
        .WithSummary("Returns barangays under a specific city or municipality.");

        // GET /api/v1/locations/psgc/search
        group.MapGet("/search", async (string? q, int? limit, [FromServices] IPsgcLocationService psgcService, HttpContext context, CancellationToken ct) =>
        {
            context.Response.Headers.CacheControl = CacheControlHeaderValue;
            if (string.IsNullOrWhiteSpace(q))
            {
                return Results.Ok(ApiResponse<IReadOnlyList<PsgcLocationDto>>.Success(Array.Empty<PsgcLocationDto>()));
            }

            var results = await psgcService.SearchLocationsAsync(q, limit ?? 50, ct);
            return Results.Ok(ApiResponse<IReadOnlyList<PsgcLocationDto>>.Success(results));
        })
        .AllowAnonymous()
        .WithName("SearchPatientPsgcLocations")
        .WithSummary("Searches PSGC locations by name or code prefix.");

        var rootGroup = app.MapGroup("/locations").WithTags("Locations");

        // GET /api/v1/locations/geocode
        rootGroup.MapGet("/geocode", async (string? q, int? limit, IHttpClientFactory httpClientFactory, HttpContext context, CancellationToken ct) =>
        {
            context.Response.Headers.CacheControl = CacheControlHeaderValue;
            var trimmed = (q ?? string.Empty).Trim();
            if (trimmed.Length < 2)
            {
                return Results.Ok(ApiResponse<IReadOnlyList<GeocodeLocationDto>>.Success(Array.Empty<GeocodeLocationDto>()));
            }

            var safeLimit = Math.Clamp(limit ?? 5, 1, 10);
            try
            {
                var client = httpClientFactory.CreateClient("PatientGeolocation");
                var url = $"search?format=jsonv2&addressdetails=1&countrycodes=ph&limit={safeLimit}&q={Uri.EscapeDataString(trimmed)}";
                using var response = await client.GetAsync(url, ct);
                if (!response.IsSuccessStatusCode)
                {
                    return Results.Ok(ApiResponse<IReadOnlyList<GeocodeLocationDto>>.Success(Array.Empty<GeocodeLocationDto>()));
                }

                var json = await response.Content.ReadAsStringAsync(ct);
                var parsed = ParseGeocodeResults(json);
                return Results.Ok(ApiResponse<IReadOnlyList<GeocodeLocationDto>>.Success(parsed));
            }
            catch
            {
                return Results.Ok(ApiResponse<IReadOnlyList<GeocodeLocationDto>>.Success(Array.Empty<GeocodeLocationDto>()));
            }
        })
        .AllowAnonymous()
        .WithName("GeocodePatientSearchOrigin")
        .WithSummary("Resolves a Philippine place name into optional search origin coordinates.");
    }

    public static IReadOnlyList<GeocodeLocationDto> ParseGeocodeResults(string json)
    {
        if (string.IsNullOrWhiteSpace(json)) return Array.Empty<GeocodeLocationDto>();
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Array) return Array.Empty<GeocodeLocationDto>();

            var list = new List<GeocodeLocationDto>();
            foreach (var item in doc.RootElement.EnumerateArray())
            {
                if (!item.TryGetProperty("lat", out var latEl) || !item.TryGetProperty("lon", out var lonEl))
                    continue;
                var latStr = latEl.ValueKind == JsonValueKind.String ? latEl.GetString() : latEl.ToString();
                var lonStr = lonEl.ValueKind == JsonValueKind.String ? lonEl.GetString() : lonEl.ToString();
                if (!double.TryParse(latStr, NumberStyles.Float, CultureInfo.InvariantCulture, out var lat) ||
                    !double.TryParse(lonStr, NumberStyles.Float, CultureInfo.InvariantCulture, out var lng))
                    continue;
                if (!double.IsFinite(lat) || !double.IsFinite(lng))
                    continue;

                var displayName = item.TryGetProperty("display_name", out var dnEl) && dnEl.ValueKind == JsonValueKind.String
                    ? dnEl.GetString() ?? string.Empty
                    : string.Empty;
                var name = item.TryGetProperty("name", out var nEl) && nEl.ValueKind == JsonValueKind.String
                    ? nEl.GetString()
                    : null;

                list.Add(new GeocodeLocationDto(
                    DisplayName: string.IsNullOrWhiteSpace(displayName) ? (name ?? string.Empty) : displayName,
                    Name: name,
                    Latitude: Math.Round(lat, 6),
                    Longitude: Math.Round(lng, 6)));
            }
            return list;
        }
        catch
        {
            return Array.Empty<GeocodeLocationDto>();
        }
    }
}

public sealed record GeocodeLocationDto(
    string DisplayName,
    string? Name,
    double Latitude,
    double Longitude);
