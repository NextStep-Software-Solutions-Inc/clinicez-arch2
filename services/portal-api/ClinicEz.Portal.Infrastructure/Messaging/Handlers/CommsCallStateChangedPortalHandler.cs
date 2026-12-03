using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Portal.Application.Interfaces;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Portal.Infrastructure.Messaging.Handlers;

/// <summary>
/// Handles <c>comms.call.state.changed</c> (<c>InteropTypes.CommsCallStateChanged</c>) from facilities.
/// Updates clinician admission state (or revocation on End) for active guest teleconsultation invites.
/// </summary>
public sealed class CommsCallStateChangedPortalHandler(
    IGuestVerificationService verificationService,
    ILogger<CommsCallStateChangedPortalHandler> logger) : IInteropHandler<CommsCallStateChangedPayload>
{
    public Task HandleAsync(CommsCallStateChangedPayload payload, InteropMessageContext context, CancellationToken ct)
    {
        if (payload is null)
        {
            logger.LogWarning("[CommsCallStateChangedPortalHandler] Received null payload. Skipping.");
            return Task.CompletedTask;
        }

        if (string.Equals(payload.Status, "Admitted", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(payload.Status, "Active", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(payload.Status, "InCall", StringComparison.OrdinalIgnoreCase))
        {
            logger.LogInformation(
                "[CommsCallStateChangedPortalHandler] Marking guest invite admitted for CallId {CallId} (Status={Status}).",
                payload.CallId, payload.Status);
            verificationService.MarkInviteAdmittedByCall(payload.CallId, payload.ChangedAtUtc);
        }
        else if (string.Equals(payload.Status, "Ended", StringComparison.OrdinalIgnoreCase))
        {
            logger.LogInformation(
                "[CommsCallStateChangedPortalHandler] Revoking guest invite for ended CallId {CallId}.",
                payload.CallId);
            verificationService.RevokeInviteByCall(payload.CallId, "Ended by clinician", payload.ChangedAtUtc);
        }

        return Task.CompletedTask;
    }
}
