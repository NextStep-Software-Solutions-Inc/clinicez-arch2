namespace ClinicEz.Clinic.Application.Common.Audit;

using System;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Auditing;
using ClinicEz.Shared.Interop;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;

/// <summary>
/// Shared forensic audit helpers for controllers, auth services, and transactional Interop handlers.
/// </summary>
public static class ClinicAuditHelper
{
    public static ResolvedHttpAuditContext ResolveActorContext(
        IClinicContext? clinicContext,
        HttpContext? httpContext,
        string defaultActorName = "System",
        string defaultActorRole = "System",
        string defaultUserAgent = "Internal/ClinicApi")
    {
        return AuditHttpContextResolver.Resolve(
            httpContext: httpContext,
            contextTenantId: clinicContext?.TenantId,
            contextFacilityId: clinicContext?.ClinicId ?? Guid.Empty,
            contextActorId: clinicContext?.StaffId,
            contextActorName: clinicContext?.StaffName,
            contextActorRole: clinicContext?.StaffRole,
            defaultActorName: defaultActorName,
            defaultActorRole: defaultActorRole,
            defaultUserAgent: defaultUserAgent);
    }

    public static AuditEntry CreateInteropEntry(
        string tenantId,
        Guid clinicId,
        string category,
        string severity,
        string action,
        string targetEntityType,
        string? targetEntityId,
        string outcome,
        string description,
        string sourceService,
        Guid? messageId = null,
        Guid? correlationId = null,
        Guid? patientId = null,
        string? patientName = null,
        string? patientPin = null,
        string? actorName = null,
        string? actorRole = null,
        object? metadata = null)
    {
        var maskedName = !string.IsNullOrWhiteSpace(patientName)
            ? AuditRedactionEngine.MaskPatientName(patientName)
            : null;
        var maskedPin = !string.IsNullOrWhiteSpace(patientPin)
            ? AuditRedactionEngine.MaskPhilHealthPin(patientPin)
            : null;

        string metadataJson;
        try
        {
            var rawJson = metadata is null ? "{}" : JsonSerializer.Serialize(metadata, InteropJson.Options);
            metadataJson = AuditRedactionEngine.RedactPayloadJson(rawJson);
        }
        catch
        {
            metadataJson = "{}";
        }

        var resolvedActorName = string.IsNullOrWhiteSpace(actorName) ? $"Interop:{sourceService}" : actorName;
        var resolvedActorRole = string.IsNullOrWhiteSpace(actorRole) ? "InteropService" : actorRole;
        var resolvedCorrelation = correlationId.HasValue && correlationId.Value != Guid.Empty
            ? correlationId.Value.ToString("D")
            : (messageId.HasValue && messageId.Value != Guid.Empty ? messageId.Value.ToString("D") : null);

        return new AuditEntry
        {
            Id = Guid.NewGuid(),
            TenantId = AuditFieldLimits.TruncateRequired(tenantId, AuditFieldLimits.TenantId, "tenant_default"),
            ClinicId = clinicId,
            Timestamp = DateTime.UtcNow,
            Category = AuditFieldLimits.TruncateRequired(category, AuditFieldLimits.Category, ClinicAuditCategories.Operations),
            Severity = AuditFieldLimits.TruncateRequired(severity, AuditFieldLimits.Severity, ClinicAuditSeverities.Routine),
            Action = AuditFieldLimits.TruncateRequired(action, AuditFieldLimits.Action, "interop.event"),
            ActorName = AuditFieldLimits.TruncateRequired(resolvedActorName, AuditFieldLimits.ActorName, "InteropService"),
            ActorRole = AuditFieldLimits.TruncateRequired(resolvedActorRole, AuditFieldLimits.ActorRole, "InteropService"),
            ClientIpAddress = "interop",
            UserAgent = AuditFieldLimits.Truncate($"Interop/{sourceService}", AuditFieldLimits.UserAgent),
            TargetEntityType = AuditFieldLimits.TruncateRequired(targetEntityType, AuditFieldLimits.TargetEntityType, "Entity"),
            TargetEntityId = AuditFieldLimits.Truncate(targetEntityId, AuditFieldLimits.TargetEntityId),
            PatientId = patientId,
            PatientNameMasked = AuditFieldLimits.Truncate(maskedName, AuditFieldLimits.PatientNameMasked),
            PatientPinMasked = AuditFieldLimits.Truncate(maskedPin, AuditFieldLimits.PatientPinMasked),
            Outcome = AuditFieldLimits.TruncateRequired(outcome, AuditFieldLimits.Outcome, ClinicAuditOutcomes.Success),
            Description = AuditFieldLimits.TruncateRequired(description, AuditFieldLimits.Description, $"Processed interop message {action}"),
            MetadataJson = metadataJson,
            CorrelationId = AuditFieldLimits.Truncate(resolvedCorrelation, AuditFieldLimits.CorrelationId),
            TraceId = AuditFieldLimits.Truncate(messageId?.ToString("D"), AuditFieldLimits.TraceId)
        };
    }

    public static void TryEnqueueNonBlocking(
        IAuditLogQueue? queue,
        AuditLogMessage message,
        ILogger? logger = null)
    {
        if (queue == null || message == null) return;

        try
        {
            if (queue.TryEnqueue(message)) return;

            _ = Task.Run(async () =>
            {
                try
                {
                    using var timeoutCts = new CancellationTokenSource(TimeSpan.FromSeconds(2));
                    await queue.EnqueueAsync(message, timeoutCts.Token);
                }
                catch (Exception ex)
                {
                    logger?.LogWarning(ex,
                        "Audit log channel capacity exceeded; dropped audit message {Action} for clinic {ClinicId}",
                        message.Action,
                        message.ClinicId);
                }
            });
        }
        catch (Exception ex)
        {
            logger?.LogError(ex, "Unexpected error enqueueing audit message {Action}", message.Action);
        }
    }
}
