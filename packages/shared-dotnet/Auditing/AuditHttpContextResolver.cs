using System;
using System.Diagnostics;
using System.Security.Claims;
using Microsoft.AspNetCore.Http;

namespace ClinicEz.Shared.Auditing;

public sealed record ResolvedHttpAuditContext(
    string TenantId,
    Guid FacilityId,
    Guid? ActorId,
    string ActorName,
    string ActorRole,
    string ClientIpAddress,
    string UserAgent,
    string? CorrelationId,
    string? TraceId);

/// <summary>
/// Extracts consistent tenant, facility, actor, client IP, User-Agent, CorrelationId, and TraceId metadata
/// from an active <see cref="HttpContext"/> and optional ambient facility context.
/// </summary>
public static class AuditHttpContextResolver
{
    public static ResolvedHttpAuditContext Resolve(
        HttpContext? httpContext,
        string? contextTenantId = null,
        Guid contextFacilityId = default,
        Guid? contextActorId = null,
        string? contextActorName = null,
        string? contextActorRole = null,
        string defaultActorName = "System",
        string defaultActorRole = "System",
        string defaultUserAgent = "Internal/ClinicEz")
    {
        var user = httpContext?.User;

        var tenantId = !string.IsNullOrWhiteSpace(contextTenantId) &&
                       !string.Equals(contextTenantId, "tenant_default", StringComparison.OrdinalIgnoreCase)
            ? contextTenantId
            : user?.FindFirst("tenant_id")?.Value
              ?? (!string.IsNullOrWhiteSpace(contextTenantId) ? contextTenantId : "tenant_default");

        var facilityId = contextFacilityId != Guid.Empty
            ? contextFacilityId
            : (Guid.TryParse(user?.FindFirst("clinic_id")?.Value ?? user?.FindFirst("facility_id")?.Value, out var fid)
                ? fid
                : Guid.Empty);

        var actorId = contextActorId;
        if (!actorId.HasValue && user != null)
        {
            if (Guid.TryParse(user.FindFirst("sub")?.Value ?? user.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var sid))
            {
                actorId = sid;
            }
        }

        var actorName = !string.IsNullOrWhiteSpace(contextActorName)
            ? contextActorName
            : user?.FindFirst("name")?.Value
              ?? user?.Identity?.Name
              ?? (actorId.HasValue ? $"Staff:{actorId.Value:N}" : defaultActorName);

        var actorRole = !string.IsNullOrWhiteSpace(contextActorRole)
            ? contextActorRole
            : user?.FindFirst("staff_role")?.Value
              ?? user?.FindFirst(ClaimTypes.Role)?.Value
              ?? (user?.Identity?.IsAuthenticated == true ? "Staff" : defaultActorRole);

        string? clientIp = null;
        if (httpContext != null)
        {
            if (httpContext.Request.Headers.TryGetValue("X-Forwarded-For", out var forwarded) &&
                !string.IsNullOrWhiteSpace(forwarded))
            {
                clientIp = forwarded.ToString().Split(',')[0].Trim();
            }

            clientIp ??= httpContext.Connection.RemoteIpAddress?.ToString();
        }
        clientIp = AuditFieldLimits.TruncateRequired(clientIp, AuditFieldLimits.ClientIpAddress, "127.0.0.1");

        var rawUa = httpContext?.Request.Headers.UserAgent.ToString();
        var userAgent = AuditFieldLimits.TruncateRequired(rawUa, AuditFieldLimits.UserAgent, defaultUserAgent);

        string? correlationId = null;
        if (httpContext != null &&
            httpContext.Request.Headers.TryGetValue("X-Correlation-Id", out var corrHeader) &&
            !string.IsNullOrWhiteSpace(corrHeader))
        {
            correlationId = AuditFieldLimits.Truncate(corrHeader.ToString().Trim(), AuditFieldLimits.CorrelationId);
        }

        var traceId = AuditFieldLimits.Truncate(
            Activity.Current?.TraceId.ToString() ?? httpContext?.TraceIdentifier,
            AuditFieldLimits.TraceId);

        return new ResolvedHttpAuditContext(
            TenantId: AuditFieldLimits.TruncateRequired(tenantId, AuditFieldLimits.TenantId, "tenant_default"),
            FacilityId: facilityId,
            ActorId: actorId,
            ActorName: AuditFieldLimits.TruncateRequired(actorName, AuditFieldLimits.ActorName, defaultActorName),
            ActorRole: AuditFieldLimits.TruncateRequired(actorRole, AuditFieldLimits.ActorRole, defaultActorRole),
            ClientIpAddress: clientIp,
            UserAgent: userAgent,
            CorrelationId: correlationId,
            TraceId: traceId);
    }
}
