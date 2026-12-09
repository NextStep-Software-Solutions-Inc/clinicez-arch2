using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace ClinicEz.Clinic.Application.Common.Interfaces;

public sealed record ClinicGeocodeResultDto(
    double Latitude,
    double Longitude,
    string FormattedAddress,
    string? SuggestedName,
    string? DisplayName,
    string? Street,
    string? City,
    string? Province,
    string? Region,
    string? PostalCode,
    string? Country,
    string Source);

public sealed record ClinicGeocodeSearchResultDto(
    string DisplayName,
    string FormattedAddress,
    string? SuggestedName,
    double Latitude,
    double Longitude);

public interface IClinicGeolocationService
{
    Task<ClinicGeocodeResultDto> ReverseGeocodeAsync(double latitude, double longitude, CancellationToken ct = default);
    Task<IReadOnlyList<ClinicGeocodeSearchResultDto>> SearchAsync(string query, int limit = 6, CancellationToken ct = default);
    Task<byte[]?> GetMapTilePngAsync(int z, int x, int y, CancellationToken ct = default);
}
