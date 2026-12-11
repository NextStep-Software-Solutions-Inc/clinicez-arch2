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

namespace ClinicEz.Clinic.Infrastructure.Messaging.Handlers;

/// <summary>
/// Handles <c>notification.email.status</c> callbacks from Portal after Hangfire completes or permanently fails
/// an outbound patient document email. Emits an idempotent <see cref="StaffNotification"/> for the requesting staff
/// member without persisting any sent state onto clinical documents.
/// </summary>
public sealed class NotificationEmailStatusHandler : IInteropHandler<NotificationEmailStatusPayload>
{
    public const string DocumentEmailSourceType = "DocumentEmail";

    private readonly ApplicationDbContext _dbContext;
    private readonly ClinicRecipientResolver _recipient;
    private readonly ILogger<NotificationEmailStatusHandler> _logger;

    public NotificationEmailStatusHandler(
        ApplicationDbContext dbContext,
        ClinicRecipientResolver recipient,
        ILogger<NotificationEmailStatusHandler> logger)
    {
        _dbContext = dbContext;
        _recipient = recipient;
        _logger = logger;
    }

    public async Task HandleAsync(NotificationEmailStatusPayload message, InteropMessageContext context, CancellationToken ct)
    {
        if (!DirectoryInteropSyncHelper.IsAuthorizedPortalSender(context, _logger, InteropTypes.NotificationEmailStatus))
        {
            return;
        }

        var clinic = await _recipient.ResolveAsync(context, ct);
        if (clinic == null)
        {
            return;
        }

        var correlationId = message.RequestCorrelationId != Guid.Empty
            ? message.RequestCorrelationId
            : context.CorrelationId;
        var sourceId = correlationId.ToString();

        var isFailed = string.Equals(message.Status?.Trim(), "Failed", StringComparison.OrdinalIgnoreCase);
        var title = isFailed ? "Document email delivery failed" : "Document email sent";

        var alreadyRecorded = await _dbContext.StaffNotifications
            .IgnoreQueryFilters()
            .AnyAsync(n => !n.IsDeleted
                           && n.ClinicId == clinic.ClinicId
                           && n.SourceType == DocumentEmailSourceType
                           && n.SourceId == sourceId
                           && n.Title == title, ct);

        if (alreadyRecorded)
        {
            _logger.LogDebug(
                "[ClinicEz.Clinic] Skipping duplicate notification.email.status {MessageId} for correlation {CorrelationId}.",
                context.MessageId, correlationId);
            return;
        }

        var summary = !string.IsNullOrWhiteSpace(message.DeliveryContext?.DocumentSummary)
            ? message.DeliveryContext.DocumentSummary.Trim()
            : "clinical document copy";
        var recipient = !string.IsNullOrWhiteSpace(message.RecipientEmail)
            ? message.RecipientEmail.Trim()
            : "patient email";

        string body;
        if (isFailed)
        {
            var reason = !string.IsNullOrWhiteSpace(message.ErrorMessage)
                ? message.ErrorMessage.Trim()
                : "Email delivery service could not complete sending.";
            body = $"Failed to send {summary} to {recipient}: {reason}";
        }
        else
        {
            body = $"Successfully sent {summary} to {recipient}.";
        }

        var patientId = message.DeliveryContext?.PatientId;
        var staffId = message.DeliveryContext?.RequestedByStaffId;

        var notification = new StaffNotification
        {
            Id = Guid.NewGuid(),
            TenantId = clinic.TenantId,
            ClinicId = clinic.ClinicId,
            RecipientStaffId = staffId,
            RecipientRole = staffId.HasValue ? null : "Doctor",
            Title = title,
            Body = body,
            Category = StaffNotificationCategory.System,
            Urgency = isFailed ? NotificationUrgency.Urgent : NotificationUrgency.Routine,
            ActionRoute = patientId.HasValue ? "Patients" : null,
            ActionParamsJson = patientId.HasValue
                ? JsonSerializer.Serialize(new
                {
                    patientId = patientId.Value,
                    sourceType = message.DeliveryContext?.SourceType,
                    sourceId = message.DeliveryContext?.SourceId
                })
                : null,
            SourceType = DocumentEmailSourceType,
            SourceId = sourceId,
            IsRead = false,
            CreatedAt = DateTime.UtcNow,
            CreatedBy = "PortalEmailStatusCallback"
        };

        _dbContext.StaffNotifications.Add(notification);

        _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
            tenantId: clinic.TenantId,
            clinicId: clinic.ClinicId,
            category: ClinicAuditCategories.Operations,
            severity: isFailed ? ClinicAuditSeverities.Urgent : ClinicAuditSeverities.Routine,
            action: "operations.email_notification.status_updated",
            targetEntityType: "StaffNotification",
            targetEntityId: notification.Id.ToString("D"),
            outcome: isFailed ? ClinicAuditOutcomes.Failure : ClinicAuditOutcomes.Success,
            description: isFailed
                ? $"Document email delivery failed for {summary}."
                : $"Document email delivery confirmed for {summary}.",
            sourceService: "portal",
            messageId: context.MessageId,
            correlationId: correlationId,
            patientId: patientId,
            metadata: new
            {
                Status = message.Status,
                RecipientEmail = message.RecipientEmail,
                ErrorMessage = isFailed ? message.ErrorMessage : null,
                SourceType = message.DeliveryContext?.SourceType,
                SourceId = message.DeliveryContext?.SourceId
            }));

        await _dbContext.SaveChangesAsync(ct);

        _logger.LogInformation(
            "[ClinicEz.Clinic] Recorded {Status} document email staff notification for clinic {ClinicId} (Correlation={CorrelationId}, StaffId={StaffId}).",
            isFailed ? "Failed" : "Sent",
            clinic.ClinicId,
            correlationId,
            staffId);
    }
}
