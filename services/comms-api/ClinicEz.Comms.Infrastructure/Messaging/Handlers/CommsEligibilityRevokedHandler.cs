using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Domain.Entities;
using ClinicEz.Comms.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Comms.Infrastructure.Messaging.Handlers;

/// <summary>
/// Ingests <c>comms.eligibility.revoked</c> events from facilities.
/// Enforces monotonic version ordering and forwards revocation sync to the patient mailbox.
/// Supports both single-grant revocation (<c>GrantId != Guid.Empty</c>) and relationship-wide
/// revocation (<c>GrantId == Guid.Empty</c>) when a clinic unlinks a patient's mobile account.
/// </summary>
public sealed class CommsEligibilityRevokedHandler : IInteropHandler<CommsEligibilityRevokedPayload>
{
    private readonly CommsDbContext _db;
    private readonly IInteropPublisher _publisher;
    private readonly ILogger<CommsEligibilityRevokedHandler> _logger;

    public CommsEligibilityRevokedHandler(
        CommsDbContext db,
        IInteropPublisher publisher,
        ILogger<CommsEligibilityRevokedHandler> logger)
    {
        _db = db;
        _publisher = publisher;
        _logger = logger;
    }

    public async Task HandleAsync(CommsEligibilityRevokedPayload message, InteropMessageContext context, CancellationToken ct)
    {
        if (message.GrantId == Guid.Empty)
        {
            await HandleRelationshipWideRevocationAsync(message, context, ct);
            return;
        }

        _logger.LogInformation(
            "[CommsEligibilityRevokedHandler] Revoking grant {GrantId} for Patient {PatientId} ({TenantId}/{FacilityId}, Reason: {Reason}, Version: {Version})",
            message.GrantId, message.PatientId, message.TenantId, message.FacilityId, message.Reason, message.Version);

        var existing = await _db.EligibilityGrants
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(g => g.Id == message.GrantId, ct);

        if (existing != null)
        {
            if (existing.Version >= message.Version)
            {
                _logger.LogInformation(
                    "[CommsEligibilityRevokedHandler] Dropping stale revocation for grant {GrantId} (Current: {CurrentVersion}, Inbound: {InboundVersion})",
                    message.GrantId, existing.Version, message.Version);
                return;
            }

            existing.IsActive = false;
            existing.RevokedAtUtc = message.RevokedAtUtc;
            existing.RevokeReason = message.Reason;
            existing.Version = message.Version;
        }
        else
        {
            // Tombstone entry to ensure out-of-order previous grants do not resurrect
            var grant = new EligibilityGrant
            {
                Id = message.GrantId,
                TenantId = message.TenantId,
                FacilityId = message.FacilityId,
                FacilityType = "Clinic",
                PatientId = message.PatientId,
                ContextType = string.Empty,
                ContextId = string.Empty,
                WindowStartUtc = message.RevokedAtUtc,
                WindowEndUtc = message.RevokedAtUtc,
                IsActive = false,
                RevokedAtUtc = message.RevokedAtUtc,
                RevokeReason = message.Reason,
                Version = message.Version,
                CreatedAtUtc = DateTime.UtcNow
            };
            _db.EligibilityGrants.Add(grant);
        }

        await _db.SaveChangesAsync(ct);

        if (message.PatientId != Guid.Empty)
        {
            var facilityType = existing?.FacilityType ?? "Clinic";
            var syncPayload = new CommsEligibilitySyncedPayload(
                GrantId: message.GrantId,
                TenantId: message.TenantId,
                FacilityId: message.FacilityId,
                FacilityType: facilityType,
                PatientId: message.PatientId,
                ContextType: existing?.ContextType ?? string.Empty,
                ContextId: existing?.ContextId ?? string.Empty,
                IsActive: false,
                WindowEndUtc: existing?.WindowEndUtc,
                Version: message.Version);

            if (!Enum.TryParse<FacilityType>(facilityType, ignoreCase: true, out var fType))
            {
                fType = FacilityType.Clinic;
            }

            var from = Party.ForFacility(message.TenantId, message.FacilityId, fType, service: InteropServices.Comms);
            var to = Party.ForPatient(message.PatientId.ToString());

            _publisher.Enqueue(
                InteropTypes.CommsEligibilitySynced,
                from,
                to,
                correlationId: message.GrantId,
                syncPayload);

            await _db.SaveChangesAsync(ct);
        }
    }

    private async Task HandleRelationshipWideRevocationAsync(
        CommsEligibilityRevokedPayload message,
        InteropMessageContext context,
        CancellationToken ct)
    {
        if (message.PatientId == Guid.Empty
            || string.IsNullOrWhiteSpace(message.TenantId)
            || string.IsNullOrWhiteSpace(message.FacilityId))
        {
            _logger.LogWarning(
                "[CommsEligibilityRevokedHandler] Ignoring relationship-wide revocation {MessageId}: missing PatientId/TenantId/FacilityId.",
                context.MessageId);
            return;
        }

        if (context.From.Kind != PartyKind.Facility
            || !string.Equals(context.From.TenantId, message.TenantId, StringComparison.Ordinal)
            || !string.Equals(context.From.FacilityId, message.FacilityId, StringComparison.OrdinalIgnoreCase))
        {
            _logger.LogWarning(
                "[CommsEligibilityRevokedHandler] Ignoring relationship-wide revocation {MessageId}: sender {From} does not match {TenantId}/{FacilityId}.",
                context.MessageId, context.From.Address, message.TenantId, message.FacilityId);
            return;
        }

        var activeGrants = await _db.EligibilityGrants
            .IgnoreQueryFilters()
            .Where(g => g.TenantId == message.TenantId
                     && g.FacilityId == message.FacilityId
                     && g.PatientId == message.PatientId
                     && g.IsActive)
            .ToListAsync(ct);

        if (activeGrants.Count == 0)
        {
            _logger.LogInformation(
                "[CommsEligibilityRevokedHandler] No active grants to revoke for Patient {PatientId} at {TenantId}/{FacilityId}.",
                message.PatientId, message.TenantId, message.FacilityId);
            return;
        }

        var revokedCount = 0;
        var to = Party.ForPatient(message.PatientId.ToString());

        foreach (var grant in activeGrants)
        {
            if (grant.Version >= message.Version)
            {
                continue;
            }

            grant.IsActive = false;
            grant.RevokedAtUtc = message.RevokedAtUtc;
            grant.RevokeReason = message.Reason;
            grant.Version = message.Version;
            revokedCount++;

            var facilityType = string.IsNullOrWhiteSpace(grant.FacilityType) ? "Clinic" : grant.FacilityType;
            if (!Enum.TryParse<FacilityType>(facilityType, ignoreCase: true, out var fType))
            {
                fType = FacilityType.Clinic;
            }

            var from = Party.ForFacility(grant.TenantId, grant.FacilityId, fType, service: InteropServices.Comms);
            var syncPayload = new CommsEligibilitySyncedPayload(
                GrantId: grant.Id,
                TenantId: grant.TenantId,
                FacilityId: grant.FacilityId,
                FacilityType: facilityType,
                PatientId: grant.PatientId,
                ContextType: grant.ContextType,
                ContextId: grant.ContextId,
                IsActive: false,
                WindowEndUtc: grant.WindowEndUtc,
                Version: grant.Version);

            _publisher.Enqueue(
                InteropTypes.CommsEligibilitySynced,
                from,
                to,
                correlationId: grant.Id,
                syncPayload);
        }

        if (revokedCount > 0)
        {
            await _db.SaveChangesAsync(ct);
        }

        _logger.LogInformation(
            "[CommsEligibilityRevokedHandler] Revoked {RevokedCount} active grant(s) for Patient {PatientId} at {TenantId}/{FacilityId} (Reason: {Reason}).",
            revokedCount, message.PatientId, message.TenantId, message.FacilityId, message.Reason);
    }
}
