using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Infrastructure.Persistence;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Patient.Infrastructure.Interop;

/// <summary>
/// Handles <see cref="InteropTypes.ClinicPatientCloudUnlinked"/> from a clinic once authorized staff
/// explicitly unlink a patient's ClinicEZ account from their clinic chart. Soft-deletes the clinic
/// membership, deactivates clinic comms eligibility grants, and notifies the patient idempotently.
/// </summary>
public sealed class ClinicPatientCloudUnlinkedInteropHandler : IInteropHandler<ClinicPatientCloudUnlinkedPayload>
{
    private readonly ApplicationDbContext _dbContext;
    private readonly ILogger<ClinicPatientCloudUnlinkedInteropHandler> _logger;
    private readonly ISyncNotificationService? _syncNotificationService;

    public ClinicPatientCloudUnlinkedInteropHandler(
        ApplicationDbContext dbContext,
        ILogger<ClinicPatientCloudUnlinkedInteropHandler> logger,
        ISyncNotificationService? syncNotificationService = null)
    {
        _dbContext = dbContext;
        _logger = logger;
        _syncNotificationService = syncNotificationService;
    }

    public async Task HandleAsync(ClinicPatientCloudUnlinkedPayload message, InteropMessageContext context, CancellationToken ct)
    {
        if (context.From.Kind != PartyKind.Facility
            || !string.Equals(context.From.TenantId, message.TenantId, StringComparison.Ordinal)
            || !Guid.TryParse(context.From.FacilityId, out var fromClinicId)
            || fromClinicId != message.ClinicId
            || context.To.Kind != PartyKind.Patient
            || !string.Equals(context.To.PatientId, message.PatientId.ToString(), StringComparison.OrdinalIgnoreCase))
        {
            _logger.LogWarning(
                "Ignoring clinic.patient.cloud-unlinked {MessageId}: sender {From} or recipient {To} does not match payload.",
                context.MessageId, context.From.Address, context.To.Address);
            return;
        }

        var now = DateTime.UtcNow;
        var clinic = await _dbContext.Clinics
            .FirstOrDefaultAsync(c => c.Id == message.ClinicId, ct);

        var membership = await _dbContext.ClinicMemberships
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(m => m.PatientId == message.PatientId && m.ClinicId == message.ClinicId, ct);

        if (membership is not null && !membership.IsDeleted)
        {
            if (membership.Status == ClinicMembershipStatus.Active && clinic is not null)
            {
                clinic.ActiveMemberCount = Math.Max(0, clinic.ActiveMemberCount - 1);
            }

            membership.IsDeleted = true;
            membership.DeletedAt = now;
            membership.DeletedBy = "System:ClinicPatientCloudUnlinked";
            membership.UpdatedAt = now;
            membership.UpdatedBy = "System:ClinicPatientCloudUnlinked";
        }

        var facilityIdStr = message.ClinicId.ToString();
        var activeGrants = await _dbContext.PatientEligibilityGrants
            .Where(g => g.PatientId == message.PatientId
                     && g.FacilityId == facilityIdStr
                     && g.IsActive)
            .ToListAsync(ct);

        foreach (var grant in activeGrants)
        {
            grant.IsActive = false;
            grant.SyncedAtUtc = now;
            grant.UpdatedAt = now;
        }

        var sourceId = message.UnlinkEventId.ToString();
        var payloadJson = $"{{\"unlinkEventId\":\"{message.UnlinkEventId}\",\"clinicId\":\"{message.ClinicId}\",\"status\":\"Unlinked\"}}";
        var alreadyNotified = await _dbContext.Notifications.AnyAsync(
            n => n.PatientId == message.PatientId && n.SourceId == sourceId && n.Payload == payloadJson, ct);

        if (!alreadyNotified)
        {
            var clinicDisplayName = !string.IsNullOrWhiteSpace(clinic?.Name) ? clinic!.Name : "your clinic";
            await _dbContext.Notifications.AddAsync(new Notification
            {
                Id = Guid.NewGuid(),
                PatientId = message.PatientId,
                Type = NotificationType.System,
                Category = NotificationCategory.Clinic,
                Title = "Clinic Account Unlinked",
                Body = $"Your ClinicEZ patient account was unlinked from your chart at {clinicDisplayName}. Your personal health records remain safe in your account.",
                IsRead = false,
                SourceId = sourceId,
                Payload = payloadJson,
                CreatedAt = now
            }, ct);
        }

        await _dbContext.SaveChangesAsync(ct);

        if (_syncNotificationService is not null)
        {
            try
            {
                await _syncNotificationService.NotifyCommsEventAsync(
                    message.PatientId,
                    "ClinicUnlinked",
                    new
                    {
                        clinicId = facilityIdStr,
                        unlinkEventId = message.UnlinkEventId
                    },
                    ct);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex,
                    "[ClinicEz.Patient] Failed to broadcast ClinicUnlinked sync notification for patient {PatientId}.",
                    message.PatientId);
            }
        }

        _logger.LogInformation(
            "[ClinicEz.Patient] Processed clinic.patient.cloud-unlinked for patient {PatientId}, clinic {ClinicId} (deactivated {GrantCount} grant(s)).",
            message.PatientId, message.ClinicId, activeGrants.Count);
    }
}
