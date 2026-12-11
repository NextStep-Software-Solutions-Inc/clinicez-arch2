using System;
using System.Linq;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;

namespace ClinicEz.Shared.Auditing;

/// <summary>
/// Application-layer and PostgreSQL database-layer Write-Once-Read-Many (WORM) enforcement helpers
/// for immutable audit tables across ClinicEZ services.
/// </summary>
public static class WormAuditDbGuard
{
    private static readonly Regex SafeIdentifierRegex = new("^[A-Za-z_][A-Za-z0-9_]*$", RegexOptions.Compiled);

    public static void EnforceAppendOnly<TAuditEntry>(ChangeTracker changeTracker, string? entityLabel = null)
        where TAuditEntry : class
    {
        ArgumentNullException.ThrowIfNull(changeTracker);

        var isDeletedProp = typeof(TAuditEntry).GetProperty("IsDeleted");
        var auditMutations = changeTracker.Entries<TAuditEntry>()
            .Where(e => e.State is EntityState.Modified or EntityState.Deleted ||
                       (e.State is EntityState.Added && isDeletedProp?.GetValue(e.Entity) is true))
            .ToList();

        if (auditMutations.Count == 0) return;

        var sample = auditMutations[0];
        var label = string.IsNullOrWhiteSpace(entityLabel) ? typeof(TAuditEntry).Name : entityLabel;
        var idProp = typeof(TAuditEntry).GetProperty("Id")?.GetValue(sample.Entity);

        throw new InvalidOperationException(
            $"{label} is append-only (WORM). {typeof(TAuditEntry).Name} is append-only (WORM). " +
            $"{sample.State} operation on audit entry '{idProp}' is strictly prohibited by Philippine Data Privacy Act (RA 10173) and compliance policy.");
    }

    public static string BuildPostgresWormTriggerSql(string schema, string tableName)
    {
        ValidateIdentifier(schema, nameof(schema));
        ValidateIdentifier(tableName, nameof(tableName));

        var tableLower = tableName.ToLowerInvariant();
        var fnName = $"prevent_{tableLower}_mutation";
        var trgName = $"trg_{tableLower}_worm";

        return $"""
            CREATE OR REPLACE FUNCTION {schema}.{fnName}()
            RETURNS trigger
            LANGUAGE plpgsql
            AS $$
            BEGIN
                RAISE EXCEPTION '{tableName} is append-only (WORM). % operations are strictly prohibited by compliance policy.', TG_OP
                    USING ERRCODE = '42501';
            END;
            $$;

            DROP TRIGGER IF EXISTS {trgName} ON {schema}."{tableName}";
            CREATE TRIGGER {trgName}
                BEFORE UPDATE OR DELETE ON {schema}."{tableName}"
                FOR EACH ROW
                EXECUTE FUNCTION {schema}.{fnName}();
            """;
    }

    public static string BuildDropPostgresWormTriggerSql(string schema, string tableName)
    {
        ValidateIdentifier(schema, nameof(schema));
        ValidateIdentifier(tableName, nameof(tableName));

        var tableLower = tableName.ToLowerInvariant();
        var fnName = $"prevent_{tableLower}_mutation";
        var trgName = $"trg_{tableLower}_worm";

        return $"""
            DROP TRIGGER IF EXISTS {trgName} ON {schema}."{tableName}";
            DROP FUNCTION IF EXISTS {schema}.{fnName}();
            """;
    }

    private static void ValidateIdentifier(string identifier, string paramName)
    {
        if (string.IsNullOrWhiteSpace(identifier) || !SafeIdentifierRegex.IsMatch(identifier))
        {
            throw new ArgumentException($"Invalid SQL identifier '{identifier}'.", paramName);
        }
    }
}
