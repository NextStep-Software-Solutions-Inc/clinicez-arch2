using System;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Domain.Entities;

namespace ClinicEz.Patient.Application.Common.Helpers;

/// <summary>
/// Canonical mapping, slot resolution, validation, and Primary-to-Secondary
/// synchronization helpers for <see cref="PatientAddress"/>.
/// </summary>
public static class PatientAddressHelper
{
    public const string NcrRegionPsgc = "1300000000";

    public static PatientAddressDto ToDto(PatientAddress address) => new(
        address.Id,
        address.ClientId,
        address.Type.ToString(),
        address.HouseStreet,
        address.Barangay,
        address.CityMunicipality,
        address.Province,
        address.Region,
        address.ZipCode,
        address.Country,
        address.IsPrimary,
        address.UpdatedAt,
        address.StreetAddress,
        address.RegionPsgc,
        address.ProvincePsgc,
        address.CityMunicipalityPsgc,
        address.BarangayPsgc,
        address.RegionName,
        address.ProvinceName,
        address.CityMunicipalityName,
        address.BarangayName,
        address.IsSameAsPermanent);

    public static bool ResolveIsPrimary(string? type, bool isPrimary)
    {
        var normalized = type?.Trim();
        if (string.Equals(normalized, "primary", StringComparison.OrdinalIgnoreCase))
            return true;
        if (string.Equals(normalized, "secondary", StringComparison.OrdinalIgnoreCase))
            return false;
        return isPrimary;
    }

    public static bool IsNcrRegion(string? regionPsgc, string? regionName)
    {
        if (string.Equals(regionPsgc?.Trim(), NcrRegionPsgc, StringComparison.Ordinal))
            return true;

        var normalized = regionName?.Trim();
        if (string.IsNullOrEmpty(normalized))
            return false;

        return normalized.Contains("ncr", StringComparison.OrdinalIgnoreCase)
            || normalized.Contains("national capital", StringComparison.OrdinalIgnoreCase);
    }

    public static string? NormalizeTrim(string? value)
        => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    public static string? FirstNonEmpty(params string?[] values)
    {
        foreach (var value in values)
        {
            if (!string.IsNullOrWhiteSpace(value))
                return value.Trim();
        }
        return null;
    }

    public static bool HasLocationDetails(PatientAddress? address)
    {
        if (address is null)
            return false;

        return HasLocationDetails(
            address.RegionPsgc,
            address.RegionName,
            address.Region,
            address.CityMunicipalityPsgc,
            address.CityMunicipalityName,
            address.CityMunicipality,
            address.BarangayPsgc,
            address.BarangayName,
            address.Barangay,
            address.HouseStreet,
            address.StreetAddress);
    }

    public static bool HasLocationDetails(
        string? regionPsgc,
        string? regionName,
        string? region,
        string? cityMunicipalityPsgc,
        string? cityMunicipalityName,
        string? cityMunicipality,
        string? barangayPsgc,
        string? barangayName,
        string? barangay,
        string? houseStreet,
        string? streetAddress)
    {
        return FirstNonEmpty(
            regionPsgc,
            regionName,
            region,
            cityMunicipalityPsgc,
            cityMunicipalityName,
            cityMunicipality,
            barangayPsgc,
            barangayName,
            barangay,
            houseStreet,
            streetAddress) is not null;
    }

    /// <summary>
    /// Applies normalized location, street/ZIP, and PSGC fields onto a target
    /// <see cref="PatientAddress"/>, nullifying Province fields for NCR.
    /// </summary>
    public static void ApplyLocationFields(
        PatientAddress target,
        string? houseStreet,
        string? streetAddress,
        string? barangay,
        string? barangayName,
        string? cityMunicipality,
        string? cityMunicipalityName,
        string? province,
        string? provinceName,
        string? region,
        string? regionName,
        string? zipCode,
        string? country,
        string? regionPsgc,
        string? provincePsgc,
        string? cityMunicipalityPsgc,
        string? barangayPsgc)
    {
        var resolvedRegionPsgc = NormalizeTrim(regionPsgc);
        var resolvedRegionName = FirstNonEmpty(regionName, region);
        var isNcr = IsNcrRegion(resolvedRegionPsgc, resolvedRegionName);
        var resolvedProvinceName = isNcr ? null : FirstNonEmpty(provinceName, province);
        var resolvedProvincePsgc = isNcr ? null : NormalizeTrim(provincePsgc);
        var resolvedCity = FirstNonEmpty(cityMunicipalityName, cityMunicipality);
        var resolvedBarangay = FirstNonEmpty(barangayName, barangay);
        var resolvedHouseStreet = FirstNonEmpty(houseStreet, streetAddress);
        var resolvedStreetAddress = FirstNonEmpty(streetAddress, houseStreet);

        target.HouseStreet = resolvedHouseStreet;
        target.StreetAddress = resolvedStreetAddress;
        target.Barangay = resolvedBarangay;
        target.CityMunicipality = resolvedCity ?? string.Empty;
        target.Province = resolvedProvinceName;
        target.Region = resolvedRegionName;
        target.ZipCode = NormalizeTrim(zipCode);
        target.Country = FirstNonEmpty(country, target.Country) ?? "Philippines";
        target.RegionPsgc = resolvedRegionPsgc;
        target.ProvincePsgc = resolvedProvincePsgc;
        target.CityMunicipalityPsgc = NormalizeTrim(cityMunicipalityPsgc);
        target.BarangayPsgc = NormalizeTrim(barangayPsgc);
        target.RegionName = resolvedRegionName;
        target.ProvinceName = resolvedProvinceName;
        target.CityMunicipalityName = resolvedCity;
        target.BarangayName = resolvedBarangay;
    }

    /// <summary>
    /// Copies all descriptive, street/ZIP, and PSGC hierarchy fields from a
    /// Primary address onto a target Secondary address.
    /// </summary>
    public static void CopyLocationFrom(PatientAddress target, PatientAddress source)
    {
        ApplyLocationFields(
            target,
            source.HouseStreet,
            source.StreetAddress,
            source.Barangay,
            source.BarangayName,
            source.CityMunicipality,
            source.CityMunicipalityName,
            source.Province,
            source.ProvinceName,
            source.Region,
            source.RegionName,
            source.ZipCode,
            source.Country,
            source.RegionPsgc,
            source.ProvincePsgc,
            source.CityMunicipalityPsgc,
            source.BarangayPsgc);
    }
}
