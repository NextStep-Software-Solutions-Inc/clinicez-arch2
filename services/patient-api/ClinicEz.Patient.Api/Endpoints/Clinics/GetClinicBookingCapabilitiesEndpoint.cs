using ClinicEz.Patient.Api.Abstractions;
using ClinicEz.Patient.Application.Features.Clinics.Queries.GetClinicBookingCapabilities;
using ClinicEz.Shared.Common;
using MediatR;
using Microsoft.AspNetCore.Mvc;

namespace ClinicEz.Patient.Api.Endpoints.Clinics;

public sealed class GetClinicBookingCapabilitiesEndpoint : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapGet("/clinics/{clinicId:guid}/booking-capabilities", async (
                Guid clinicId,
                ISender sender,
                CancellationToken ct,
                [FromQuery] Guid? providerId = null,
                [FromQuery] DateOnly? date = null,
                [FromQuery] Guid? forPatientId = null) =>
            {
                var result = await sender.Send(
                    new GetClinicBookingCapabilitiesQuery(clinicId, providerId, date, forPatientId),
                    ct);
                return Results.Ok(ApiResponse<ClinicBookingCapabilitiesDto>.Success(result));
            })
            .WithTags("Discovery")
            .WithName("GetClinicBookingCapabilities")
            .WithSummary("Get real-time clinic booking capabilities, teleconsult support, limits, and slots")
            .WithDescription("Performs a live capability check with the destination clinic via the interop hub, returning clinic online status, membership access, teleconsult support, active booking quota, and available slots.")
            .Produces<ApiResponse<ClinicBookingCapabilitiesDto>>(StatusCodes.Status200OK)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound);
    }
}
