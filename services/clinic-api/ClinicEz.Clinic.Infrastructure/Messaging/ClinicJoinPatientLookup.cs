using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Infrastructure.Messaging;

/// <summary>
/// Shared lookup helper for locating quarantined or claimed clinic patient charts by
/// <c>JoinRequestId</c> / <c>join_tracking_id</c> without overloading <see cref="Patient.CloudPatientId"/>.
/// </summary>
internal static class ClinicJoinPatientLookup
{
    public static async Task<Patient?> FindByJoinIdentifiersAsync(
        ApplicationDbContext dbContext,
        Guid clinicId,
        Guid? joinRequestId,
        Guid? correlationId,
        CancellationToken ct)
    {
        var hasJoinRequestId = joinRequestId.HasValue && joinRequestId.Value != Guid.Empty;
        var hasCorrelationId = correlationId.HasValue && correlationId.Value != Guid.Empty;

        if (!hasJoinRequestId && !hasCorrelationId)
        {
            return null;
        }

        // 1. Primary lookup by Patient.Id (fast indexed lookup)
        if (hasJoinRequestId)
        {
            var reqId = joinRequestId!.Value;
            var byJoinId = await dbContext.Patients
                .IgnoreQueryFilters()
                .FirstOrDefaultAsync(p => !p.IsDeleted && p.ClinicId == clinicId && p.Id == reqId, ct);
            if (byJoinId != null)
            {
                return byJoinId;
            }
        }

        if (hasCorrelationId && (!hasJoinRequestId || correlationId!.Value != joinRequestId!.Value))
        {
            var corrId = correlationId!.Value;
            var byCorrId = await dbContext.Patients
                .IgnoreQueryFilters()
                .FirstOrDefaultAsync(p => !p.IsDeleted && p.ClinicId == clinicId && p.Id == corrId, ct);
            if (byCorrId != null)
            {
                return byCorrId;
            }
        }

        // 2. Secondary lookup via CustomFields["join_request_id"] / CustomFields["join_tracking_id"]
        if (dbContext.Database.IsNpgsql())
        {
            if (hasJoinRequestId)
            {
                var reqJson = JsonSerializer.Serialize(new Dictionary<string, string>
                {
                    ["join_request_id"] = joinRequestId!.Value.ToString()
                });
                var byCustomJoinId = await dbContext.Patients
                    .IgnoreQueryFilters()
                    .FirstOrDefaultAsync(p =>
                        !p.IsDeleted &&
                        p.ClinicId == clinicId &&
                        EF.Functions.JsonContains(p.CustomFields, reqJson),
                        ct);
                if (byCustomJoinId != null)
                {
                    return byCustomJoinId;
                }

                var reqTrackingJson = JsonSerializer.Serialize(new Dictionary<string, string>
                {
                    ["join_tracking_id"] = joinRequestId.Value.ToString()
                });
                var byCustomJoinTracking = await dbContext.Patients
                    .IgnoreQueryFilters()
                    .FirstOrDefaultAsync(p =>
                        !p.IsDeleted &&
                        p.ClinicId == clinicId &&
                        EF.Functions.JsonContains(p.CustomFields, reqTrackingJson),
                        ct);
                if (byCustomJoinTracking != null)
                {
                    return byCustomJoinTracking;
                }
            }

            if (hasCorrelationId)
            {
                var corrJson = JsonSerializer.Serialize(new Dictionary<string, string>
                {
                    ["join_tracking_id"] = correlationId!.Value.ToString()
                });
                var byCustomTracking = await dbContext.Patients
                    .IgnoreQueryFilters()
                    .FirstOrDefaultAsync(p =>
                        !p.IsDeleted &&
                        p.ClinicId == clinicId &&
                        EF.Functions.JsonContains(p.CustomFields, corrJson),
                        ct);
                if (byCustomTracking != null)
                {
                    return byCustomTracking;
                }
            }

            return null;
        }

        // EF InMemory / non-Npgsql fallback
        var candidates = await dbContext.Patients
            .IgnoreQueryFilters()
            .Where(p => !p.IsDeleted && p.ClinicId == clinicId)
            .ToListAsync(ct);

        if (hasJoinRequestId)
        {
            var reqStr = joinRequestId!.Value.ToString();
            var match = candidates.FirstOrDefault(p =>
                MatchesCustomField(p.CustomFields, "join_request_id", reqStr) ||
                MatchesCustomField(p.CustomFields, "join_tracking_id", reqStr));
            if (match != null)
            {
                return match;
            }
        }

        if (hasCorrelationId)
        {
            var corrStr = correlationId!.Value.ToString();
            var match = candidates.FirstOrDefault(p =>
                MatchesCustomField(p.CustomFields, "join_tracking_id", corrStr));
            if (match != null)
            {
                return match;
            }
        }

        return null;
    }

    private static bool MatchesCustomField(
        Dictionary<string, object?>? customFields,
        string key,
        string expectedValue)
    {
        if (customFields == null || !customFields.TryGetValue(key, out var raw) || raw == null)
        {
            return false;
        }

        var actual = raw is JsonElement je
            ? (je.ValueKind == JsonValueKind.String ? je.GetString() : je.ToString())
            : raw.ToString();

        return !string.IsNullOrWhiteSpace(actual) &&
               string.Equals(actual.Trim(), expectedValue, StringComparison.OrdinalIgnoreCase);
    }
}
