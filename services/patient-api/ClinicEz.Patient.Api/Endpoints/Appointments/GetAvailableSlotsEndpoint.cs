using ClinicEz.Shared.Common;
using MediatR;
using Microsoft.AspNetCore.Mvc;
using ClinicEz.Patient.Api.Abstractions;
using ClinicEz.Patient.Application.Features.Appointments.Queries.GetAvailableSlots;

namespace ClinicEz.Patient.Api.Endpoints.Appointments;

public sealed class GetAvailableSlotsEndpoint : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapGet("/clinics/{clinicId:guid}/providers/{providerId:guid}/slots", async (
            Guid clinicId,
            Guid providerId,
            [FromQuery] DateOnly date,
            ISender sender,
            CancellationToken ct,
            [FromQuery] Guid? forPatientId = null) =>
        {
            var query = new GetAvailableSlotsWithCapabilitiesQuery(clinicId, providerId, date, forPatientId);
            var result = await sender.Send(query, ct);

            return Results.Ok(ApiResponse<object>.Success(new
            {
                date = date.ToString("yyyy-MM-dd"),
                slots = result.Slots,
                isClinicOnline = result.IsClinicOnline,
                isOnlineBookingEnabled = result.IsOnlineBookingEnabled,
                isGated = result.IsGated,
                isUnlocked = result.IsUnlocked,
                membershipStatus = result.MembershipStatus,
                unavailableReason = result.UnavailableReason,
                supportsTeleconsult = result.SupportsTeleconsult,
                defaultSlotDurationMinutes = result.DefaultSlotDurationMinutes,
                maxActiveBookingsPerPatient = result.MaxActiveBookingsPerPatient,
                maxAdvanceBookingDays = result.MaxAdvanceBookingDays,
                doctorIsOnDuty = result.DoctorIsOnDuty,
                nonAvailabilityReason = result.NonAvailabilityReason,
                activeGlobalBookings = result.ActiveGlobalBookings,
                maxGlobalBookings = result.MaxGlobalBookings,
                activeClinicBookings = result.ActiveClinicBookings,
                canBookAtClinic = result.CanBookAtClinic,
                limitReason = result.LimitReason,
            }));
        })
        .WithTags("Appointments")
        .WithName("GetAvailableSlots")
        .WithSummary("Get available appointment slots for a specific provider on a given date.")
        .WithDescription("Fetches a list of available time slots for a specified provider at a clinic on a particular date. If the clinic has gated access, forPatientId must be provided with active clinic or linked organization membership.")
        .Produces<ApiResponse<object>>(StatusCodes.Status200OK);
    }
}
