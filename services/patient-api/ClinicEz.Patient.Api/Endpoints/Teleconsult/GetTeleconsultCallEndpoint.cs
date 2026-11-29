using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Api.Abstractions;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Infrastructure.Interop;
using ClinicEz.Patient.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interfaces;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Requests;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Patient.Api.Endpoints.Teleconsult;

public sealed record PatientTeleconsultCallDto(
    Guid CallId,
    string Status,
    string? RoomName,
    string? RelayUrl,
    string? JoinToken);

public sealed class GetTeleconsultCallEndpoint : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapGet("/patient/teleconsult/calls/{callId:guid}", HandleAsync)
            .RequireAuthorization()
            .WithName("GetPatientTeleconsultCall")
            .WithSummary("Retrieves teleconsultation call status, room name, relay URL, and join token for patient")
            .WithTags("Teleconsultation")
            .Produces<ApiResponse<PatientTeleconsultCallDto>>(StatusCodes.Status200OK)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound);
    }

    public static async Task<IResult> HandleAsync(
        Guid callId,
        ApplicationDbContext dbContext,
        ICurrentUserService currentUser,
        IConfiguration configuration,
        IServiceProvider serviceProvider,
        CancellationToken ct)
    {
        var session = await dbContext.PatientCallSessions
            .FirstOrDefaultAsync(s => s.CallId == callId, ct);

        if (session is null)
        {
            return Results.NotFound(ApiResponse<object>.Fail($"Teleconsultation call {callId} not found.", [], "CALL_NOT_FOUND"));
        }

        string? refreshedRelayUrl = null;
        var now = DateTime.UtcNow;

        if (LiveKitTokenExpiryInspector.IsActiveJoinableStatus(session.Status) &&
            LiveKitTokenExpiryInspector.NeedsRefresh(session.LiveKitToken, now) &&
            !string.IsNullOrWhiteSpace(session.TenantId) &&
            !string.IsNullOrWhiteSpace(session.FacilityId))
        {
            var requestClient = serviceProvider.GetService<IInteropRequestClient>();
            var logger = serviceProvider.GetService<ILogger<GetTeleconsultCallEndpoint>>();

            if (requestClient is not null)
            {
                try
                {
                    var reply = await requestClient.RequestAsync<CommsCallTokenRefreshRequestedPayload, CommsCallTokenRefreshRespondedPayload>(
                        requestType: InteropTypes.CommsCallTokenRefreshRequested,
                        replyType: InteropTypes.CommsCallTokenRefreshResponded,
                        from: Party.ForPatient(session.PatientId.ToString()),
                        to: Party.ForFacility(session.TenantId, session.FacilityId, FacilityType.Clinic),
                        payload: new CommsCallTokenRefreshRequestedPayload(
                            CallId: session.CallId,
                            TenantId: session.TenantId,
                            FacilityId: session.FacilityId,
                            PatientId: session.PatientId,
                            RequestedAtUtc: now),
                        timeout: TimeSpan.FromSeconds(5),
                        ct: ct);

                    if (reply is not null && reply.CallEnded)
                    {
                        session.Status = "Ended";
                        session.LiveKitToken = null;
                        session.EndedAtUtc ??= now;
                        session.UpdatedAt = now;
                        await dbContext.SaveChangesAsync(ct);

                        logger?.LogInformation(
                            "[PatientTeleconsult] Call {CallId} marked Ended during token refresh check.",
                            callId);
                    }
                    else if (reply is not null && reply.Success && !string.IsNullOrWhiteSpace(reply.JoinToken))
                    {
                        session.LiveKitToken = reply.JoinToken;
                        if (!string.IsNullOrWhiteSpace(reply.RoomName))
                        {
                            session.RoomName = reply.RoomName;
                        }
                        session.UpdatedAt = now;
                        if (!string.IsNullOrWhiteSpace(reply.RelayUrl))
                        {
                            refreshedRelayUrl = reply.RelayUrl;
                            CommsCallStateChangedInteropHandler.SetRelayUrl(callId, reply.RelayUrl);
                        }
                        await dbContext.SaveChangesAsync(ct);

                        logger?.LogInformation(
                            "[PatientTeleconsult] Refreshed expired/near-expiry LiveKit join token for Call {CallId}.",
                            callId);
                    }
                    else if (reply is not null)
                    {
                        logger?.LogWarning(
                            "[PatientTeleconsult] Token refresh declined for Call {CallId}: {Error}",
                            callId, reply.ErrorMessage ?? "Unknown error");
                    }
                }
                catch (Exception ex)
                {
                    logger?.LogWarning(
                        ex,
                        "[PatientTeleconsult] Could not refresh LiveKit join token for Call {CallId}; falling back to cached session.",
                        callId);
                }
            }
        }

        var relayUrl = refreshedRelayUrl
            ?? CommsCallStateChangedInteropHandler.GetRelayUrl(callId)
            ?? configuration["LIVEKIT_URL"]
            ?? "wss://media.clinicez.internal";

        var response = new PatientTeleconsultCallDto(
            CallId: session.CallId,
            Status: session.Status,
            RoomName: session.RoomName,
            RelayUrl: relayUrl,
            JoinToken: session.LiveKitToken);

        return Results.Ok(ApiResponse<PatientTeleconsultCallDto>.Success(response));
    }
}
