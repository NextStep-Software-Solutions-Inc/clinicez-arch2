using System.Globalization;
using Microsoft.EntityFrameworkCore;
using ClinicEz.Patient.Application.Common.Constants;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Infrastructure.Persistence;

namespace ClinicEz.Patient.Infrastructure.Services.Jobs.Processors;

// Mobile schema is a single-row record with all government IDs as separate fields:
// philhealthId, philhealthCategory, sssNumber, gsisNumber, pagibigId, tin,
// seniorCitizenId, isPwd, pwdIdNumber, disabilityType,
// hmoProvider, hmoPolicyNumber, hmoPlanType, hmoCoverageStart, hmoCoverageEnd
// Backend entity: one row per ID type (IdType enum + IdNumber)
// Strategy: expand each non-null ID on the mobile into a separate backend record
internal sealed class GovernmentIdPayload
{
    public Guid ClientId { get; set; }
    public Guid PatientId { get; set; }
    // The mobile sends one-row-per-entity type from the sync queue
    // So we accept both the flat record AND the simple IdType+IdNumber pattern
    public string? IdType { get; set; }     // used when mobile sends a per-row record
    public string? IdNumber { get; set; }
    public DateOnly? IssuedAt { get; set; }
    public DateOnly? ExpiresAt { get; set; }
    // Flat PhilHealth / multi-ID fields (when mobile sends the whole row)
    public string? PhilhealthId { get; set; }
    public string? PhilhealthCategory { get; set; }
    public string? SssNumber { get; set; }
    public string? GsisNumber { get; set; }
    public string? PagibigId { get; set; }
    public string? Tin { get; set; }
    public string? SeniorCitizenId { get; set; }
    public string? PwdIdNumber { get; set; }
    public string? DisabilityType { get; set; }
    public string? HmoProvider { get; set; }
    public string? HmoPolicyNumber { get; set; }
    public string? HmoPlanType { get; set; }
    public string? HmoCoverageStart { get; set; }
    public string? HmoCoverageEnd { get; set; }
    public string? SponsorPin { get; set; }
    public string? SponsorLastName { get; set; }
    public string? SponsorFirstName { get; set; }
    public string? SponsorMiddleName { get; set; }
    public string? SponsorSuffix { get; set; }
    public DateOnly? SponsorDob { get; set; }
    public string? SponsorRelationship { get; set; }
    public DateTime UpdatedAt { get; set; }
}

internal sealed class PatientGovernmentIdSyncProcessor
    : SimpleListSyncProcessor<PatientGovernmentId, GovernmentIdPayload>
{
    public PatientGovernmentIdSyncProcessor(ApplicationDbContext ctx) : base(ctx) { }
    public override string EntityType => SyncableEntityTypes.PatientGovernmentId;

    protected override async Task<PatientGovernmentId?> FindExistingAsync(GovernmentIdPayload p, Guid? id, CancellationToken ct)
    {
        if (id.HasValue)
        {
            var found = await Context.PatientGovernmentIds.FindAsync([id.Value], ct);
            if (found is not null) return found;
        }

        if (p.ClientId != Guid.Empty)
        {
            var foundByClient = await Context.PatientGovernmentIds
                .FirstOrDefaultAsync(e => e.PatientId == p.PatientId && e.ClientId == p.ClientId, ct);
            if (foundByClient is not null) return foundByClient;
        }

        // De-duplicate: A patient has at most ONE record per GovernmentIdType
        GovernmentIdType? targetType = null;
        if (!string.IsNullOrWhiteSpace(p.IdType) && Enum.TryParse<GovernmentIdType>(p.IdType, true, out var parsedType))
        {
            targetType = parsedType;
        }
        else
        {
            var (resolvedType, _) = ResolveFirstId(p);
            targetType = resolvedType;
        }

        if (targetType.HasValue)
        {
            var foundByType = await Context.PatientGovernmentIds
                .FirstOrDefaultAsync(e => e.PatientId == p.PatientId && e.IdType == targetType.Value, ct);
            if (foundByType is not null) return foundByType;
        }

        return null;
    }

    protected override PatientGovernmentId CreateFromPayload(GovernmentIdPayload p)
    {
        var issuedAt = p.IssuedAt ?? ParseDate(p.HmoCoverageStart);
        var expiresAt = p.ExpiresAt ?? ParseDate(p.HmoCoverageEnd);

        // If mobile sends explicit IdType+IdNumber, use that directly
        if (p.IdType is not null && p.IdNumber is not null)
        {
            var explicitType = Enum.TryParse<GovernmentIdType>(p.IdType, true, out var t) ? t : GovernmentIdType.PhilSys;
            return new()
            {
                ClientId = p.ClientId, PatientId = p.PatientId,
                IdType = explicitType,
                IdNumber = p.IdNumber, IssuedAt = issuedAt, ExpiresAt = expiresAt,
                PhilhealthCategory = explicitType == GovernmentIdType.PhilHealth ? p.PhilhealthCategory : null,
                SponsorPin = explicitType == GovernmentIdType.PhilHealth ? p.SponsorPin : null,
                SponsorLastName = explicitType == GovernmentIdType.PhilHealth ? p.SponsorLastName : null,
                SponsorFirstName = explicitType == GovernmentIdType.PhilHealth ? p.SponsorFirstName : null,
                SponsorMiddleName = explicitType == GovernmentIdType.PhilHealth ? p.SponsorMiddleName : null,
                SponsorSuffix = explicitType == GovernmentIdType.PhilHealth ? p.SponsorSuffix : null,
                SponsorDob = explicitType == GovernmentIdType.PhilHealth ? p.SponsorDob : null,
                SponsorRelationship = explicitType == GovernmentIdType.PhilHealth ? p.SponsorRelationship : null,
                DisabilityType = explicitType == GovernmentIdType.PWD ? p.DisabilityType : null,
                HmoProvider = explicitType == GovernmentIdType.HMO ? p.HmoProvider : null,
                HmoPlanType = explicitType == GovernmentIdType.HMO ? p.HmoPlanType : null,
            };
        }
        // Otherwise use the first non-null ID from the flat record
        var (type, number) = ResolveFirstId(p);
        return new()
        {
            ClientId = p.ClientId, PatientId = p.PatientId,
            IdType = type, IdNumber = number ?? string.Empty,
            IssuedAt = type == GovernmentIdType.HMO ? issuedAt : null,
            ExpiresAt = type == GovernmentIdType.HMO ? expiresAt : null,
            PhilhealthCategory = type == GovernmentIdType.PhilHealth ? p.PhilhealthCategory : null,
            SponsorPin = type == GovernmentIdType.PhilHealth ? p.SponsorPin : null,
            SponsorLastName = type == GovernmentIdType.PhilHealth ? p.SponsorLastName : null,
            SponsorFirstName = type == GovernmentIdType.PhilHealth ? p.SponsorFirstName : null,
            SponsorMiddleName = type == GovernmentIdType.PhilHealth ? p.SponsorMiddleName : null,
            SponsorSuffix = type == GovernmentIdType.PhilHealth ? p.SponsorSuffix : null,
            SponsorDob = type == GovernmentIdType.PhilHealth ? p.SponsorDob : null,
            SponsorRelationship = type == GovernmentIdType.PhilHealth ? p.SponsorRelationship : null,
            DisabilityType = type == GovernmentIdType.PWD ? p.DisabilityType : null,
            HmoProvider = type == GovernmentIdType.HMO ? p.HmoProvider : null,
            HmoPlanType = type == GovernmentIdType.HMO ? p.HmoPlanType : null,
        };
    }

    protected override void ApplyUpdate(PatientGovernmentId e, GovernmentIdPayload p)
    {
        var issuedAt = p.IssuedAt ?? ParseDate(p.HmoCoverageStart);
        var expiresAt = p.ExpiresAt ?? ParseDate(p.HmoCoverageEnd);

        if (p.IdType is not null && p.IdNumber is not null)
        {
            e.IdType = Enum.TryParse<GovernmentIdType>(p.IdType, true, out var t) ? t : e.IdType;
            e.IdNumber = p.IdNumber;
            e.IssuedAt = issuedAt;
            e.ExpiresAt = expiresAt;
            if (e.IdType == GovernmentIdType.PhilHealth)
            {
                e.PhilhealthCategory = p.PhilhealthCategory;
                e.SponsorPin = p.SponsorPin;
                e.SponsorLastName = p.SponsorLastName;
                e.SponsorFirstName = p.SponsorFirstName;
                e.SponsorMiddleName = p.SponsorMiddleName;
                e.SponsorSuffix = p.SponsorSuffix;
                e.SponsorDob = p.SponsorDob;
                e.SponsorRelationship = p.SponsorRelationship;
            }
            else if (e.IdType == GovernmentIdType.PWD)
            {
                e.DisabilityType = p.DisabilityType;
            }
            else if (e.IdType == GovernmentIdType.HMO)
            {
                e.HmoProvider = p.HmoProvider;
                e.HmoPlanType = p.HmoPlanType;
            }
            return;
        }
        var (type, number) = ResolveFirstId(p);
        e.IdType = type;
        e.IdNumber = number ?? e.IdNumber;
        if (type == GovernmentIdType.PhilHealth)
        {
            e.PhilhealthCategory = p.PhilhealthCategory;
            e.SponsorPin = p.SponsorPin;
            e.SponsorLastName = p.SponsorLastName;
            e.SponsorFirstName = p.SponsorFirstName;
            e.SponsorMiddleName = p.SponsorMiddleName;
            e.SponsorSuffix = p.SponsorSuffix;
            e.SponsorDob = p.SponsorDob;
            e.SponsorRelationship = p.SponsorRelationship;
        }
        else if (type == GovernmentIdType.PWD)
        {
            e.DisabilityType = p.DisabilityType;
        }
        else if (type == GovernmentIdType.HMO)
        {
            e.IssuedAt = issuedAt;
            e.ExpiresAt = expiresAt;
            e.HmoProvider = p.HmoProvider;
            e.HmoPlanType = p.HmoPlanType;
        }
    }

    private static DateOnly? ParseDate(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var trimmed = raw.Trim();
        if (DateOnly.TryParseExact(trimmed, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var iso))
            return iso;
        return DateOnly.TryParse(trimmed, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed)
            ? parsed
            : null;
    }

    private static (GovernmentIdType type, string? number) ResolveFirstId(GovernmentIdPayload p)
    {
        if (p.PhilhealthId is not null) return (GovernmentIdType.PhilHealth, p.PhilhealthId);
        if (p.SssNumber is not null) return (GovernmentIdType.SSS, p.SssNumber);
        if (p.GsisNumber is not null) return (GovernmentIdType.GSIS, p.GsisNumber);
        if (p.PagibigId is not null) return (GovernmentIdType.PagIbig, p.PagibigId);
        if (p.Tin is not null) return (GovernmentIdType.TIN, p.Tin);
        if (p.SeniorCitizenId is not null) return (GovernmentIdType.SeniorCitizen, p.SeniorCitizenId);
        if (p.PwdIdNumber is not null) return (GovernmentIdType.PWD, p.PwdIdNumber);
        if (p.HmoPolicyNumber is not null) return (GovernmentIdType.HMO, p.HmoPolicyNumber);
        return (GovernmentIdType.PhilSys, null);
    }

    protected override DateTime GetPayloadTimestamp(GovernmentIdPayload p) => p.UpdatedAt;
    protected override void SetEntityId(SyncLog log, PatientGovernmentId e) => log.EntityId = e.Id;
}
