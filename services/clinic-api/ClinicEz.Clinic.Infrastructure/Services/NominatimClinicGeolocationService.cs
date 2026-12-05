using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;

namespace ClinicEz.Clinic.Infrastructure.Services;

public sealed class NominatimClinicGeolocationService : IClinicGeolocationService
{
    public const string HttpClientName = "ClinicGeolocation";

    private readonly IHttpClientFactory _httpClientFactory;

    public NominatimClinicGeolocationService(IHttpClientFactory httpClientFactory)
    {
        _httpClientFactory = httpClientFactory;
    }

    public async Task<ClinicGeocodeResultDto> ReverseGeocodeAsync(
        double latitude,
        double longitude,
        CancellationToken ct = default)
    {
        var lat = Math.Round(Math.Clamp(latitude, -90, 90), 6);
        var lng = Math.Round(Math.Clamp(longitude, -180, 180), 6);

        try
        {
            var client = _httpClientFactory.CreateClient(HttpClientName);
            var url = string.Format(
                CultureInfo.InvariantCulture,
                "https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat={0:F6}&lon={1:F6}&addressdetails=1",
                lat,
                lng);

            using var response = await client.GetAsync(url, ct);
            if (!response.IsSuccessStatusCode)
            {
                return BuildFallbackResult(lat, lng);
            }

            var json = await response.Content.ReadAsStringAsync(ct);
            return ParseNominatimReverseJson(json, lat, lng) ?? BuildFallbackResult(lat, lng);
        }
        catch
        {
            return BuildFallbackResult(lat, lng);
        }
    }

    public async Task<IReadOnlyList<ClinicGeocodeSearchResultDto>> SearchAsync(
        string query,
        int limit = 6,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(query))
            return [];

        var clampedLimit = Math.Clamp(limit, 1, 8);
        try
        {
            var client = _httpClientFactory.CreateClient(HttpClientName);
            var url = string.Format(
                CultureInfo.InvariantCulture,
                "https://nominatim.openstreetmap.org/search?format=jsonv2&q={0}&addressdetails=1&countrycodes=ph&limit={1}",
                Uri.EscapeDataString(query.Trim()),
                clampedLimit);

            using var response = await client.GetAsync(url, ct);
            if (!response.IsSuccessStatusCode)
                return [];

            var json = await response.Content.ReadAsStringAsync(ct);
            return ParseNominatimSearchJson(json);
        }
        catch
        {
            return [];
        }
    }

    public async Task<byte[]?> GetMapTilePngAsync(int z, int x, int y, CancellationToken ct = default)
    {
        if (z < 3 || z > 19) return null;
        var maxCoord = 1 << z;
        if (x < 0 || x >= maxCoord || y < 0 || y >= maxCoord) return null;

        try
        {
            var client = _httpClientFactory.CreateClient(HttpClientName);
            var url = string.Format(
                CultureInfo.InvariantCulture,
                "https://tile.openstreetmap.org/{0}/{1}/{2}.png",
                z,
                x,
                y);

            using var response = await client.GetAsync(url, ct);
            if (!response.IsSuccessStatusCode)
                return null;

            return await response.Content.ReadAsByteArrayAsync(ct);
        }
        catch
        {
            return null;
        }
    }

    public static ClinicGeocodeResultDto BuildFallbackResult(double lat, double lng)
    {
        var coords = string.Format(CultureInfo.InvariantCulture, "{0:F5}, {1:F5}", lat, lng);
        return new ClinicGeocodeResultDto(
            Latitude: lat,
            Longitude: lng,
            FormattedAddress: coords,
            SuggestedName: null,
            DisplayName: coords,
            Street: null,
            City: null,
            Province: null,
            Region: null,
            PostalCode: null,
            Country: null,
            Source: "offline_fallback");
    }

    public static ClinicGeocodeResultDto? ParseNominatimReverseJson(string json, double fallbackLat, double fallbackLng)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;

        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object) return null;

        var lat = TryParseDoubleProperty(root, "lat") ?? fallbackLat;
        var lng = TryParseDoubleProperty(root, "lon") ?? fallbackLng;
        var displayName = TryGetStringProperty(root, "display_name");
        var topName = TryGetStringProperty(root, "name");

        var address = root.TryGetProperty("address", out var addrEl) && addrEl.ValueKind == JsonValueKind.Object
            ? addrEl
            : default;

        var street = ExtractStreet(address);
        var district = FirstNonEmpty(
            TryGetStringProperty(address, "neighbourhood"),
            TryGetStringProperty(address, "suburb"),
            TryGetStringProperty(address, "quarter"),
            TryGetStringProperty(address, "village"));
        var city = FirstNonEmpty(
            TryGetStringProperty(address, "city"),
            TryGetStringProperty(address, "town"),
            TryGetStringProperty(address, "municipality"));
        var province = FirstNonEmpty(
            TryGetStringProperty(address, "province"),
            TryGetStringProperty(address, "state_district"),
            TryGetStringProperty(address, "county"));
        var region = FirstNonEmpty(
            TryGetStringProperty(address, "region"),
            TryGetStringProperty(address, "state"));
        var postalCode = TryGetStringProperty(address, "postcode");
        var country = TryGetStringProperty(address, "country");

        var formattedAddress = JoinUniqueParts(street, district, city, province ?? region);
        if (string.IsNullOrWhiteSpace(formattedAddress))
        {
            formattedAddress = displayName ?? string.Format(CultureInfo.InvariantCulture, "{0:F5}, {1:F5}", lat, lng);
        }

        var suggestedName = FirstNonEmpty(
            topName,
            TryGetStringProperty(address, "amenity"),
            TryGetStringProperty(address, "building"),
            street);

        return new ClinicGeocodeResultDto(
            Latitude: Math.Round(lat, 6),
            Longitude: Math.Round(lng, 6),
            FormattedAddress: formattedAddress,
            SuggestedName: suggestedName,
            DisplayName: displayName,
            Street: street,
            City: city,
            Province: province,
            Region: region,
            PostalCode: postalCode,
            Country: country,
            Source: "nominatim");
    }

    public static IReadOnlyList<ClinicGeocodeSearchResultDto> ParseNominatimSearchJson(string json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];

        using var doc = JsonDocument.Parse(json);
        if (doc.RootElement.ValueKind != JsonValueKind.Array) return [];

        var results = new List<ClinicGeocodeSearchResultDto>();
        foreach (var item in doc.RootElement.EnumerateArray())
        {
            var lat = TryParseDoubleProperty(item, "lat");
            var lng = TryParseDoubleProperty(item, "lon");
            var displayName = TryGetStringProperty(item, "display_name");
            if (!lat.HasValue || !lng.HasValue || string.IsNullOrWhiteSpace(displayName))
                continue;

            var topName = TryGetStringProperty(item, "name");
            var address = item.TryGetProperty("address", out var addrEl) && addrEl.ValueKind == JsonValueKind.Object
                ? addrEl
                : default;

            var street = ExtractStreet(address);
            var district = FirstNonEmpty(
                TryGetStringProperty(address, "suburb"),
                TryGetStringProperty(address, "quarter"),
                TryGetStringProperty(address, "village"));
            var city = FirstNonEmpty(
                TryGetStringProperty(address, "city"),
                TryGetStringProperty(address, "town"),
                TryGetStringProperty(address, "municipality"));
            var region = FirstNonEmpty(
                TryGetStringProperty(address, "state"),
                TryGetStringProperty(address, "province"),
                TryGetStringProperty(address, "region"));

            var formatted = JoinUniqueParts(topName, street, district, city, region);
            if (string.IsNullOrWhiteSpace(formatted))
                formatted = displayName;

            results.Add(new ClinicGeocodeSearchResultDto(
                DisplayName: displayName,
                FormattedAddress: formatted,
                SuggestedName: FirstNonEmpty(topName, street, city),
                Latitude: Math.Round(lat.Value, 6),
                Longitude: Math.Round(lng.Value, 6)));
        }

        return results;
    }

    private static string? ExtractStreet(JsonElement address)
    {
        if (address.ValueKind != JsonValueKind.Object) return null;
        var number = TryGetStringProperty(address, "house_number");
        var road = FirstNonEmpty(
            TryGetStringProperty(address, "road"),
            TryGetStringProperty(address, "pedestrian"),
            TryGetStringProperty(address, "footway"));
        return string.IsNullOrWhiteSpace(number)
            ? road
            : string.IsNullOrWhiteSpace(road) ? number : $"{number} {road}";
    }

    private static string JoinUniqueParts(params string?[] parts)
    {
        var list = new List<string>();
        foreach (var part in parts)
        {
            if (string.IsNullOrWhiteSpace(part)) continue;
            var trimmed = part.Trim();
            if (!list.Any(existing => string.Equals(existing, trimmed, StringComparison.OrdinalIgnoreCase)))
                list.Add(trimmed);
        }
        return string.Join(", ", list);
    }

    private static string? FirstNonEmpty(params string?[] values) =>
        values.FirstOrDefault(v => !string.IsNullOrWhiteSpace(v))?.Trim();

    private static string? TryGetStringProperty(JsonElement el, string prop)
    {
        if (el.ValueKind != JsonValueKind.Object) return null;
        if (!el.TryGetProperty(prop, out var value) || value.ValueKind != JsonValueKind.String)
            return null;
        var s = value.GetString();
        return string.IsNullOrWhiteSpace(s) ? null : s.Trim();
    }

    private static double? TryParseDoubleProperty(JsonElement el, string prop)
    {
        if (el.ValueKind != JsonValueKind.Object || !el.TryGetProperty(prop, out var value))
            return null;
        if (value.ValueKind == JsonValueKind.Number && value.TryGetDouble(out var n))
            return n;
        if (value.ValueKind == JsonValueKind.String &&
            double.TryParse(value.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed))
            return parsed;
        return null;
    }
}
