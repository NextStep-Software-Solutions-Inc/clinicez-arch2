using System;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Messaging;

/// <summary>
/// Flags a clinic lab order with a laboratory's critical (panic) finding (<c>lab.result.panic</c>). Only an order
/// the clinic itself issued, identified by the envelope correlation id, can be flagged: an alert for an unknown
/// requisition is logged and dropped, never turned into a new order.
/// </summary>
public sealed class LabPanicResultAlertHandler : IInteropHandler<LabPanicResultAlertEvent>
{
    private readonly ApplicationDbContext _dbContext;
    private readonly ClinicRecipientResolver _recipient;
    private readonly ILogger<LabPanicResultAlertHandler> _logger;

    public LabPanicResultAlertHandler(
        ApplicationDbContext dbContext,
        ClinicRecipientResolver recipient,
        ILogger<LabPanicResultAlertHandler> logger)
    {
        _dbContext = dbContext;
        _recipient = recipient;
        _logger = logger;
    }

    public async Task HandleAsync(LabPanicResultAlertEvent message, InteropMessageContext context, CancellationToken ct)
    {
        var clinic = await _recipient.ResolveAsync(context, ct);
        if (clinic == null) return;

        var requisitionId = context.CorrelationId;
        if (message.RequisitionId != Guid.Empty && message.RequisitionId != requisitionId)
        {
            _logger.LogWarning(
                "[ClinicEz.Clinic] Ignoring panic alert {MessageId}: requisition {PayloadRequisitionId} does not match correlation {CorrelationId}.",
                context.MessageId, message.RequisitionId, requisitionId);
            return;
        }

        _logger.LogWarning(
            "[ClinicEz.Clinic] STAT CRITICAL PANIC ALERT received for requisition {RequisitionId}. TriggeredAt: {TriggeredAt}",
            requisitionId, message.TriggeredAt);

        var order = await _dbContext.LabOrders
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(o => !o.IsDeleted && o.ClinicId == clinic.ClinicId && o.Id == requisitionId, ct);

        if (order == null)
        {
            _logger.LogWarning(
                "[ClinicEz.Clinic] Panic alert for requisition {RequisitionId} matches no order of clinic {ClinicId}. Dropping it.",
                requisitionId, clinic.ClinicId);
            return;
        }

        order.HasCriticalPanicAlert = true;
        order.PanicAlertTriggeredAt = message.TriggeredAt;
        if (message.CriticalFindings != null)
        {
            foreach (var finding in message.CriticalFindings)
            {
                var labObs = new LabObservation
                {
                    TenantId = order.TenantId ?? clinic.TenantId.ToString(),
                    ClinicId = clinic.ClinicId,
                    LabOrderId = order.Id,
                    AnalyteCode = !string.IsNullOrWhiteSpace(finding.AnalyteCode) ? finding.AnalyteCode : "PANIC",
                    AnalyteName = !string.IsNullOrWhiteSpace(finding.AnalyteName) ? finding.AnalyteName : "Critical Finding",
                    ValueText = finding.ObservedValue ?? string.Empty,
                    Unit = finding.Unit,
                    ReferenceRangeText = finding.ReferenceInterval,
                    AbnormalFlag = "Critical",
                    IsCriticalPanic = true,
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = "LabPanicResultAlert"
                };
                if (decimal.TryParse(finding.ObservedValue, out var numVal))
                {
                    labObs.NumericValue = numVal;
                }
                _dbContext.LabObservations.Add(labObs);
            }
        }

        var staffNotification = new StaffNotification
        {
            Id = Guid.NewGuid(),
            TenantId = order.TenantId ?? clinic.TenantId.ToString(),
            ClinicId = clinic.ClinicId,
            RecipientStaffId = order.OrderedByDoctorId,
            RecipientRole = "Doctor",
            Title = $"STAT Panic Result: {order.PatientName}",
            Body = $"Critical diagnostic findings reported for Order #{order.OrderNumber}. Immediate clinical review required.",
            Category = StaffNotificationCategory.LabResult,
            Urgency = NotificationUrgency.Stat,
            ActionRoute = "ResultReview",
            ActionParamsJson = JsonSerializer.Serialize(new { orderId = order.Id, patientId = order.PatientId }),
            SourceType = "LabOrder",
            SourceId = order.Id.ToString(),
            IsRead = false,
            CreatedAt = DateTime.UtcNow
        };
        _dbContext.StaffNotifications.Add(staffNotification);

        _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
            tenantId: clinic.TenantId,
            clinicId: clinic.ClinicId,
            category: ClinicAuditCategories.Clinical,
            severity: ClinicAuditSeverities.Emergency,
            action: "clinical.panic_alert.received",
            targetEntityType: "LabOrder",
            targetEntityId: order.Id.ToString("D"),
            outcome: ClinicAuditOutcomes.Warning,
            description: $"STAT critical panic laboratory alert received for order {order.OrderNumber} ({message.CriticalFindings?.Count ?? 0} finding(s)).",
            sourceService: "laboratory",
            messageId: context.MessageId,
            correlationId: context.CorrelationId,
            patientId: order.PatientId,
            patientName: order.PatientName,
            metadata: new
            {
                OrderNumber = order.OrderNumber,
                TriggeredAt = message.TriggeredAt,
                FindingCount = message.CriticalFindings?.Count ?? 0
            }));

        await _dbContext.SaveChangesAsync(ct);

        _logger.LogInformation(
            "[ClinicEz.Clinic] Successfully registered STAT critical panic alert for requisition {RequisitionId}", requisitionId);
    }
}
