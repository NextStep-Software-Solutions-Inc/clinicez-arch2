using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using ClinicEz.Patient.Application.Common.Constants;
using ClinicEz.Patient.Application.Common.Helpers;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Infrastructure.Persistence;

namespace ClinicEz.Patient.Infrastructure.Services.Jobs.Processors;

internal sealed class PatientAddressPayload
{
    public Guid ClientId { get; set; }
    public Guid PatientId { get; set; }
    // Mobile type enum: "primary" | "secondary" — drives IsPrimary, not AddressType
    public string? Type { get; set; }
    // Mobile schema field names
    public string? HouseStreet { get; set; }       // house_street column
    public string? StreetAddress { get; set; }
    public string? Barangay { get; set; }
    public string? CityMunicipality { get; set; }  // city_municipality column
    public string? Province { get; set; }
    public string? Region { get; set; }
    public string? ZipCode { get; set; }
    public string? Country { get; set; }
    public bool IsPrimary { get; set; }
    public bool IsSameAsPermanent { get; set; }

    // 10-Digit PSGC hierarchy
    public string? RegionPsgc { get; set; }
    public string? ProvincePsgc { get; set; }
    public string? CityMunicipalityPsgc { get; set; }
    public string? BarangayPsgc { get; set; }

    public string? RegionName { get; set; }
    public string? ProvinceName { get; set; }
    public string? CityMunicipalityName { get; set; }
    public string? BarangayName { get; set; }

    public DateTime UpdatedAt { get; set; }
}

internal sealed class PatientAddressSyncProcessor : ISyncEntityProcessor
{
    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true };

    private readonly ApplicationDbContext _context;

    public PatientAddressSyncProcessor(ApplicationDbContext ctx) => _context = ctx;
    public string EntityType => SyncableEntityTypes.PatientAddress;

    public async Task<SyncProcessResult> ProcessAsync(SyncLog log, CancellationToken ct)
    {
        if (log.Operation == SyncOperation.Delete)
        {
            if (!log.EntityId.HasValue)
                return SyncProcessResult.Rejected("EntityId required for Delete.");

            var toDelete = await FindTrackedOrStoredByIdAsync(log.EntityId.Value, ct);
            if (toDelete is not null)
            {
                var deletedWasPrimary = toDelete.IsPrimary;
                var deletedPatientId = toDelete.PatientId;
                _context.PatientAddresses.Remove(toDelete);

                if (deletedWasPrimary)
                {
                    var remainingActive = await LoadActiveAddressesAsync(deletedPatientId, ct);
                    var now = DateTime.UtcNow;
                    foreach (var sec in remainingActive.Where(a => a.Id != toDelete.Id && !a.IsPrimary && a.IsSameAsPermanent))
                    {
                        sec.IsSameAsPermanent = false;
                        sec.UpdatedAt = now;
                    }
                }
            }

            return SyncProcessResult.Success();
        }

        if (string.IsNullOrWhiteSpace(log.PayloadJson))
            return SyncProcessResult.Rejected("PayloadJson required for Create/Update.");

        var payload = JsonSerializer.Deserialize<PatientAddressPayload>(log.PayloadJson, JsonOpts);
        if (payload is null)
            return SyncProcessResult.Rejected("Failed to deserialize payload.");

        var patientId = payload.PatientId != Guid.Empty ? payload.PatientId : log.PatientId;
        if (patientId == Guid.Empty)
            return SyncProcessResult.Rejected("PatientId is required.");

        payload.PatientId = patientId;

        var isPrimary = PatientAddressHelper.ResolveIsPrimary(payload.Type, payload.IsPrimary);
        var effectiveSameAsPermanent = !isPrimary && payload.IsSameAsPermanent;

        var activeAddresses = await LoadActiveAddressesAsync(patientId, ct);
        var existing = FindExisting(activeAddresses, payload, log.EntityId, isPrimary);

        if (log.Operation == SyncOperation.Update)
        {
            if (existing is null)
                return SyncProcessResult.Conflict("Entity no longer exists on the server.");

            var serverTs = existing.UpdatedAt ?? existing.CreatedAt;
            var clientTs = payload.UpdatedAt;
            if (clientTs < serverTs)
                return SyncProcessResult.Conflict($"Server version is newer. Client={clientTs:O}, Server={serverTs:O}.");
        }

        PatientAddress? primaryAddress = null;
        if (effectiveSameAsPermanent)
        {
            primaryAddress = activeAddresses
                .Where(a => a.IsPrimary && (existing is null || a.Id != existing.Id))
                .OrderByDescending(a => a.UpdatedAt ?? a.CreatedAt)
                .FirstOrDefault();

            if (!PatientAddressHelper.HasLocationDetails(primaryAddress))
            {
                return SyncProcessResult.Rejected(
                    "A primary home address is required before using Same as Permanent Address.");
            }
        }
        else if (!PatientAddressHelper.HasLocationDetails(
                     payload.RegionPsgc,
                     payload.RegionName,
                     payload.Region,
                     payload.CityMunicipalityPsgc,
                     payload.CityMunicipalityName,
                     payload.CityMunicipality,
                     payload.BarangayPsgc,
                     payload.BarangayName,
                     payload.Barangay,
                     payload.HouseStreet,
                     payload.StreetAddress))
        {
            return SyncProcessResult.Rejected(
                "Address must include at least region, city/municipality, barangay, or street details.");
        }

        var nowUtc = DateTime.UtcNow;
        PatientAddress target;

        if (existing is not null)
        {
            ApplyPayload(existing, payload, isPrimary, effectiveSameAsPermanent, primaryAddress, nowUtc);
            if (_context.Entry(existing).State == EntityState.Detached)
                _context.PatientAddresses.Update(existing);
            target = existing;
        }
        else
        {
            target = new PatientAddress
            {
                ClientId = payload.ClientId != Guid.Empty ? payload.ClientId : Guid.NewGuid(),
                PatientId = patientId,
                Type = AddressType.Home,
                CreatedAt = nowUtc,
            };
            ApplyPayload(target, payload, isPrimary, effectiveSameAsPermanent, primaryAddress, nowUtc);
            await _context.PatientAddresses.AddAsync(target, ct);
        }

        // Enforce max 1 active Primary and 1 active Secondary per patient:
        // soft-delete any surplus rows in the same slot (also self-heals legacy duplicates).
        foreach (var duplicate in activeAddresses.Where(a => a.Id != target.Id && a.IsPrimary == isPrimary))
        {
            duplicate.IsDeleted = true;
            duplicate.DeletedAt = nowUtc;
            duplicate.UpdatedAt = nowUtc;
        }

        // Keep linked Secondary address synchronized whenever Primary is created or updated.
        if (isPrimary)
        {
            foreach (var linkedSecondary in activeAddresses.Where(a => a.Id != target.Id && !a.IsPrimary && !a.IsDeleted && a.IsSameAsPermanent))
            {
                PatientAddressHelper.CopyLocationFrom(linkedSecondary, target);
                linkedSecondary.UpdatedAt = nowUtc;
            }
        }

        log.EntityId = target.Id;
        return SyncProcessResult.Success();
    }

    private async Task<PatientAddress?> FindTrackedOrStoredByIdAsync(Guid idOrClientId, CancellationToken ct)
    {
        var found = await _context.PatientAddresses.FindAsync([idOrClientId], ct);
        if (found is not null)
            return found;

        var localByClient = _context.PatientAddresses.Local
            .FirstOrDefault(e => e.ClientId == idOrClientId && _context.Entry(e).State != EntityState.Deleted);
        if (localByClient is not null)
            return localByClient;

        return await _context.PatientAddresses
            .FirstOrDefaultAsync(e => e.ClientId == idOrClientId, ct);
    }

    private async Task<List<PatientAddress>> LoadActiveAddressesAsync(Guid patientId, CancellationToken ct)
    {
        var dbRows = await _context.PatientAddresses
            .Where(e => e.PatientId == patientId && !e.IsDeleted)
            .ToListAsync(ct);

        var merged = new Dictionary<Guid, PatientAddress>();
        foreach (var row in dbRows)
        {
            if (_context.Entry(row).State != EntityState.Deleted && !row.IsDeleted)
                merged[row.Id] = row;
        }

        foreach (var local in _context.PatientAddresses.Local)
        {
            if (local.PatientId != patientId)
                continue;

            var state = _context.Entry(local).State;
            if (state == EntityState.Deleted || local.IsDeleted)
            {
                merged.Remove(local.Id);
                continue;
            }

            merged[local.Id] = local;
        }

        return merged.Values.ToList();
    }

    private static PatientAddress? FindExisting(
        IReadOnlyList<PatientAddress> activeAddresses,
        PatientAddressPayload payload,
        Guid? entityId,
        bool isPrimary)
    {
        if (entityId.HasValue)
        {
            var foundById = activeAddresses.FirstOrDefault(e => e.Id == entityId.Value);
            if (foundById is not null)
                return foundById;
        }

        if (payload.ClientId != Guid.Empty)
        {
            var foundByClient = activeAddresses.FirstOrDefault(e => e.ClientId == payload.ClientId);
            if (foundByClient is not null)
                return foundByClient;
        }

        // Enforce 1 Primary + 1 Secondary slot upsert consistently for both slots
        return activeAddresses
            .Where(e => e.IsPrimary == isPrimary)
            .OrderByDescending(e => e.UpdatedAt ?? e.CreatedAt)
            .FirstOrDefault();
    }

    private static void ApplyPayload(
        PatientAddress target,
        PatientAddressPayload payload,
        bool isPrimary,
        bool effectiveSameAsPermanent,
        PatientAddress? primaryAddress,
        DateTime nowUtc)
    {
        target.IsPrimary = isPrimary;
        target.IsSameAsPermanent = effectiveSameAsPermanent;

        if (effectiveSameAsPermanent && primaryAddress is not null)
        {
            PatientAddressHelper.CopyLocationFrom(target, primaryAddress);
        }
        else
        {
            PatientAddressHelper.ApplyLocationFields(
                target,
                payload.HouseStreet,
                payload.StreetAddress,
                payload.Barangay,
                payload.BarangayName,
                payload.CityMunicipality,
                payload.CityMunicipalityName,
                payload.Province,
                payload.ProvinceName,
                payload.Region,
                payload.RegionName,
                payload.ZipCode,
                payload.Country,
                payload.RegionPsgc,
                payload.ProvincePsgc,
                payload.CityMunicipalityPsgc,
                payload.BarangayPsgc);
        }

        target.UpdatedAt = payload.UpdatedAt != default ? payload.UpdatedAt : nowUtc;
    }
}
