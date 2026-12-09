using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Common;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Infrastructure.Services;

public sealed class PatientChartMergeService : IPatientChartMergeService
{
    private readonly ApplicationDbContext _dbContext;
    private readonly IClinicContext _clinicContext;
    private readonly IAuditLogQueue? _auditLogQueue;

    public PatientChartMergeService(
        ApplicationDbContext dbContext,
        IClinicContext clinicContext,
        IAuditLogQueue? auditLogQueue = null)
    {
        _dbContext = dbContext;
        _clinicContext = clinicContext;
        _auditLogQueue = auditLogQueue;
    }

    public async Task<bool> HasClinicalOrBillingRecordsAsync(Guid patientId, CancellationToken ct = default)
    {
        var clinicId = _clinicContext.ClinicId;

        return await _dbContext.QueueItems.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.Consultations.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.Appointments.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.Invoices.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.LabOrders.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.Procedures.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.MedicalCertificates.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.ReferralLetters.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.RecordAttachments.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.PatientVitals.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.HealthScreenings.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.DentalToothRecords.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.NcdRiskAssessments.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.YakapSubmissions.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.ClinicDispensingLogs.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.TeleconsultRecordingSessions.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct)
            || await _dbContext.PatientBpMonitoringLogs.IgnoreQueryFilters().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct);
    }

    public async Task<MergeClinicPatientsResultDto> MergeAsync(
        Guid survivorPatientId,
        IReadOnlyList<Guid> sourcePatientIds,
        string? notes,
        CancellationToken ct = default,
        DuplicateActiveQueueHandling duplicateQueueHandling = DuplicateActiveQueueHandling.Reject)
    {
        if (sourcePatientIds is null || sourcePatientIds.Count == 0)
        {
            throw new BadRequestException("At least one source duplicate patient chart must be selected.");
        }

        var distinctSourceIds = sourcePatientIds
            .Where(id => id != Guid.Empty && id != survivorPatientId)
            .Distinct()
            .ToList();

        if (distinctSourceIds.Count == 0)
        {
            throw new BadRequestException("Source duplicate patient IDs cannot match the survivor chart.");
        }

        var clinicId = _clinicContext.ClinicId;
        var staffName = !string.IsNullOrWhiteSpace(_clinicContext.StaffName)
            ? _clinicContext.StaffName!.Trim()
            : _clinicContext.StaffId?.ToString() ?? "Clinic Staff";
        var now = DateTime.UtcNow;

        var useTransaction = _dbContext.Database.IsRelational();
        await using var transaction = useTransaction
            ? await _dbContext.Database.BeginTransactionAsync(ct)
            : null;

        var survivor = await _dbContext.Patients
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(p => p.Id == survivorPatientId && p.ClinicId == clinicId && !p.IsDeleted, ct);

        if (survivor is null)
        {
            throw new NotFoundException($"Survivor patient '{survivorPatientId}' was not found.");
        }

        if (survivor.IsArchived)
        {
            throw new ConflictException($"Survivor chart '{survivor.PatientCode}' is archived. Restore it before merging duplicates into it.");
        }

        var sources = await _dbContext.Patients
            .IgnoreQueryFilters()
            .Where(p => distinctSourceIds.Contains(p.Id) && p.ClinicId == clinicId && !p.IsDeleted)
            .ToListAsync(ct);

        if (sources.Count != distinctSourceIds.Count)
        {
            throw new NotFoundException("One or more source duplicate patient charts were not found in this clinic.");
        }

        var alreadyMergedSource = sources.FirstOrDefault(s =>
            s.MergedIntoPatientId.HasValue ||
            string.Equals(s.ArchiveReason, "DuplicateMerged", StringComparison.OrdinalIgnoreCase));
        if (alreadyMergedSource != null)
        {
            throw new ConflictException($"Source chart '{alreadyMergedSource.PatientCode}' has already been merged into another chart.");
        }

        // Validate cloud link ownership across survivor and sources
        var cloudIds = new HashSet<Guid>();
        if (survivor.CloudPatientId.HasValue && survivor.CloudPatientId.Value != Guid.Empty)
        {
            cloudIds.Add(survivor.CloudPatientId.Value);
        }

        foreach (var src in sources)
        {
            if (src.CloudPatientId.HasValue && src.CloudPatientId.Value != Guid.Empty)
            {
                cloudIds.Add(src.CloudPatientId.Value);
            }
        }

        if (cloudIds.Count > 1)
        {
            throw new ConflictException("Cannot merge charts linked to different verified ClinicEZ patient accounts.");
        }

        Guid? transferredCloudId = null;
        string? transferredClinicEzId = null;
        if (!survivor.CloudPatientId.HasValue || survivor.CloudPatientId.Value == Guid.Empty)
        {
            var cloudSource = sources.FirstOrDefault(s => s.CloudPatientId.HasValue && s.CloudPatientId.Value != Guid.Empty);
            if (cloudSource != null)
            {
                transferredCloudId = cloudSource.CloudPatientId;
                transferredClinicEzId = cloudSource.ClinicEzId;
            }
        }

        var sourceIdSet = distinctSourceIds.ToHashSet();
        var effectiveCloudId = (survivor.CloudPatientId is { } sc && sc != Guid.Empty)
            ? sc
            : transferredCloudId;

        // Check duplicate active queue ticket conflicts BEFORE mutating source CloudPatientId / saving early
        var preparedQueueMerge = await QueueMergeHelper.PrepareAsync(
            _dbContext.QueueItems.IgnoreQueryFilters(),
            _dbContext.Patients.IgnoreQueryFilters(),
            clinicId,
            survivor.Id,
            effectiveCloudId,
            sourceIdSet,
            duplicateQueueHandling,
            ct);

        // Release unique (ClinicId, CloudPatientId) index before setting CloudPatientId on survivor
        var releasedAnyCloudId = false;
        foreach (var src in sources)
        {
            if (src.CloudPatientId.HasValue || !string.IsNullOrWhiteSpace(src.ClinicEzId))
            {
                src.CloudPatientId = null;
                src.ClinicEzId = null;
                src.UpdatedAt = now;
                src.UpdatedBy = staffName;
                releasedAnyCloudId = true;
            }
        }

        if (releasedAnyCloudId)
        {
            await _dbContext.SaveChangesAsync(ct);
        }

        var transferredCloudLink = false;
        if (transferredCloudId.HasValue && transferredCloudId.Value != Guid.Empty)
        {
            survivor.LinkCloudAccount(transferredCloudId.Value, transferredClinicEzId);
            transferredCloudLink = true;
        }
        else if (string.IsNullOrWhiteSpace(survivor.ClinicEzId))
        {
            var ezSource = sources.FirstOrDefault(s => !string.IsNullOrWhiteSpace(s.ClinicEzId));
            if (ezSource != null)
            {
                survivor.ClinicEzId = ezSource.ClinicEzId;
            }
        }

        BackfillDemographics(survivor, sources);

        var repointedCount = 0;

        // Multi-record child entities
        repointedCount += await RepointWhereAsync(_dbContext.Appointments, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += QueueMergeHelper.Apply(
            preparedQueueMerge,
            survivor.Id,
            effectiveCloudId,
            duplicateQueueHandling,
            staffName,
            _clinicContext.StaffId,
            now);
        repointedCount += await RepointWhereAsync(_dbContext.PatientVitals, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.HealthScreenings, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.Consultations, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.ClinicDispensingLogs, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.Invoices, e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId.HasValue && sourceIdSet.Contains(e.PatientId.Value), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.Procedures, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.LabOrders, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.MedicalCertificates, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.ReferralLetters, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.RecordAttachments, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientAlerts, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientAllergies, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientMedicalHistories, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientPhysicalExams, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientImmunizations, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientFamilyHistories, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientSurgicalHistories, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.NcdRiskAssessments, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.DentalToothRecords, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientGuardians, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientIdentityVerifications, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientHospitalizationHistories, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientInjuryHistories, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientHomeMedications, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientBpMonitoringLogs, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.YakapSubmissions, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.TeleconsultRecordingSessions, e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.ShareImports, e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId.HasValue && sourceIdSet.Contains(e.PatientId.Value), e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await RepointWhereAsync(_dbContext.PatientLinkRequests, e => !e.IsDeleted && e.ClinicId == clinicId && e.MatchedPatientId.HasValue && sourceIdSet.Contains(e.MatchedPatientId.Value), e => e.MatchedPatientId = survivor.Id, staffName, now, ct);

        // Unique-indexed 1:N tables
        repointedCount += await MergeAddressesAsync(clinicId, survivor.Id, sourceIdSet, staffName, now, ct);
        repointedCount += await MergePhilHealthMembershipsAsync(clinicId, survivor.Id, sourceIdSet, staffName, now, ct);
        repointedCount += await MergeYakapEnlistmentsAsync(clinicId, survivor.Id, sourceIdSet, staffName, now, ct);

        // Strict 1:1 tables (unique on PatientId without !IsDeleted filter)
        repointedCount += await MergeOneToOneIfMissingAsync(_dbContext.PatientSocialHistories, clinicId, survivor.Id, sourceIdSet, e => e.PatientId, e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await MergeOneToOneIfMissingAsync(_dbContext.PatientReproductiveHistories, clinicId, survivor.Id, sourceIdSet, e => e.PatientId, e => e.PatientId = survivor.Id, staffName, now, ct);
        repointedCount += await MergeOneToOneIfMissingAsync(_dbContext.PatientSexualHistories, clinicId, survivor.Id, sourceIdSet, e => e.PatientId, e => e.PatientId = survivor.Id, staffName, now, ct);

        // Refresh safety alert flag cleanly
        if (sources.Any(s => s.HasActiveSafetyAlert))
        {
            survivor.HasActiveSafetyAlert = true;
        }

        survivor.UpdatedAt = now;
        survivor.UpdatedBy = staffName;

        // Tombstone duplicate sources
        foreach (var src in sources)
        {
            src.IsArchived = true;
            src.ArchivedAt = now;
            src.ArchivedByStaffId = _clinicContext.StaffId;
            src.ArchivedByStaffName = staffName;
            src.ArchiveReason = "DuplicateMerged";
            src.MergedIntoPatientId = survivor.Id;
            src.UpdatedAt = now;
            src.UpdatedBy = staffName;
        }

        await _dbContext.SaveChangesAsync(ct);

        if (transaction != null)
        {
            await transaction.CommitAsync(ct);
        }

        if (_auditLogQueue != null)
        {
            var metadataJson = JsonSerializer.Serialize(new
            {
                survivorPatientId = survivor.Id,
                survivorPatientCode = survivor.PatientCode,
                sourcePatientIds = distinctSourceIds,
                repointedRecordCount = repointedCount,
                transferredCloudLink,
                notes = string.IsNullOrWhiteSpace(notes) ? null : notes.Trim()
            });

            await _auditLogQueue.EnqueueAsync(new AuditLogMessage
            {
                TenantId = _clinicContext.TenantId,
                ClinicId = clinicId,
                Category = "Patient",
                Severity = "Urgent",
                Action = "patient.chart.merged",
                ActorStaffId = _clinicContext.StaffId,
                ActorName = staffName,
                ActorRole = _clinicContext.StaffRole ?? "Staff",
                TargetEntityType = "Patient",
                TargetEntityId = survivor.Id.ToString(),
                PatientId = survivor.Id,
                PatientName = $"{survivor.LastName}, {survivor.FirstName}",
                Outcome = "Success",
                Description = $"Merged {distinctSourceIds.Count} duplicate chart(s) into {survivor.PatientCode} ({repointedCount} record(s) repointed).",
                MetadataJson = metadataJson
            }, ct);
        }

        return new MergeClinicPatientsResultDto(
            survivor.Id,
            survivor.PatientCode,
            distinctSourceIds,
            repointedCount,
            transferredCloudLink,
            now);
    }

    private async Task<int> RepointWhereAsync<TEntity>(
        DbSet<TEntity> set,
        System.Linq.Expressions.Expression<Func<TEntity, bool>> predicate,
        Action<TEntity> applySurvivor,
        string staffName,
        DateTime now,
        CancellationToken ct) where TEntity : ClinicScopedEntity
    {
        var items = await set.IgnoreQueryFilters().Where(predicate).ToListAsync(ct);
        foreach (var item in items)
        {
            applySurvivor(item);
            item.UpdatedAt = now;
            item.UpdatedBy = staffName;
        }
        return items.Count;
    }

    private async Task<int> MergeAddressesAsync(
        Guid clinicId,
        Guid survivorId,
        HashSet<Guid> sourceIdSet,
        string staffName,
        DateTime now,
        CancellationToken ct)
    {
        var existingTypes = await _dbContext.PatientAddresses
            .IgnoreQueryFilters()
            .AsNoTracking()
            .Where(a => !a.IsDeleted && a.ClinicId == clinicId && a.PatientId == survivorId)
            .Select(a => a.AddressType)
            .ToListAsync(ct);
        var coveredTypes = existingTypes.ToHashSet();

        var sourceAddresses = await _dbContext.PatientAddresses
            .IgnoreQueryFilters()
            .Where(a => !a.IsDeleted && a.ClinicId == clinicId && sourceIdSet.Contains(a.PatientId))
            .ToListAsync(ct);

        var repointed = 0;
        foreach (var addr in sourceAddresses)
        {
            if (coveredTypes.Add(addr.AddressType))
            {
                addr.PatientId = survivorId;
                repointed++;
            }
            else
            {
                addr.IsDeleted = true;
            }
            addr.UpdatedAt = now;
            addr.UpdatedBy = staffName;
        }
        return repointed;
    }

    private async Task<int> MergePhilHealthMembershipsAsync(
        Guid clinicId,
        Guid survivorId,
        HashSet<Guid> sourceIdSet,
        string staffName,
        DateTime now,
        CancellationToken ct)
    {
        var survivorMembership = await _dbContext.PatientPhilHealthMemberships
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(m => !m.IsDeleted && m.ClinicId == clinicId && m.PatientId == survivorId, ct);

        var sourceMemberships = await _dbContext.PatientPhilHealthMemberships
            .IgnoreQueryFilters()
            .Where(m => !m.IsDeleted && m.ClinicId == clinicId && sourceIdSet.Contains(m.PatientId))
            .ToListAsync(ct);

        var repointed = 0;
        foreach (var membership in sourceMemberships)
        {
            if (survivorMembership is null)
            {
                membership.PatientId = survivorId;
                survivorMembership = membership;
                repointed++;
            }
            else
            {
                if (string.IsNullOrWhiteSpace(survivorMembership.MemberPin) && !string.IsNullOrWhiteSpace(membership.MemberPin))
                {
                    survivorMembership.MemberPin = membership.MemberPin;
                    survivorMembership.UpdatedAt = now;
                    survivorMembership.UpdatedBy = staffName;
                }
                membership.IsDeleted = true;
            }
            membership.UpdatedAt = now;
            membership.UpdatedBy = staffName;
        }
        return repointed;
    }

    private async Task<int> MergeYakapEnlistmentsAsync(
        Guid clinicId,
        Guid survivorId,
        HashSet<Guid> sourceIdSet,
        string staffName,
        DateTime now,
        CancellationToken ct)
    {
        var existingYears = await _dbContext.PatientYakapEnlistments
            .IgnoreQueryFilters()
            .AsNoTracking()
            .Where(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == survivorId)
            .Select(e => e.EffectiveYear)
            .ToListAsync(ct);
        var coveredYears = existingYears.ToHashSet();

        var sourceEnlistments = await _dbContext.PatientYakapEnlistments
            .IgnoreQueryFilters()
            .Where(e => !e.IsDeleted && e.ClinicId == clinicId && sourceIdSet.Contains(e.PatientId))
            .ToListAsync(ct);

        var repointed = 0;
        foreach (var enlistment in sourceEnlistments)
        {
            if (coveredYears.Add(enlistment.EffectiveYear))
            {
                enlistment.PatientId = survivorId;
                repointed++;
            }
            else
            {
                enlistment.IsDeleted = true;
            }
            enlistment.UpdatedAt = now;
            enlistment.UpdatedBy = staffName;
        }
        return repointed;
    }

    private async Task<int> MergeOneToOneIfMissingAsync<TEntity>(
        DbSet<TEntity> set,
        Guid clinicId,
        Guid survivorId,
        HashSet<Guid> sourceIdSet,
        System.Linq.Expressions.Expression<Func<TEntity, Guid>> getPatientId,
        Action<TEntity> setPatientId,
        string staffName,
        DateTime now,
        CancellationToken ct) where TEntity : ClinicScopedEntity
    {
        var compiledGet = getPatientId.Compile();
        var candidates = await set
            .IgnoreQueryFilters()
            .Where(e => !e.IsDeleted &&
                        e.ClinicId == clinicId &&
                        (EF.Property<Guid>(e, "PatientId") == survivorId ||
                         sourceIdSet.Contains(EF.Property<Guid>(e, "PatientId"))))
            .ToListAsync(ct);

        if (candidates.Any(e => compiledGet(e) == survivorId))
        {
            return 0;
        }

        var firstSource = candidates.FirstOrDefault(e => sourceIdSet.Contains(compiledGet(e)));
        if (firstSource is null)
        {
            return 0;
        }

        setPatientId(firstSource);
        firstSource.UpdatedAt = now;
        firstSource.UpdatedBy = staffName;
        return 1;
    }

    private static void BackfillDemographics(Patient survivor, IReadOnlyList<Patient> sources)
    {
        foreach (var src in sources)
        {
            survivor.MiddleName ??= NullIfWhiteSpace(src.MiddleName);
            survivor.Suffix ??= NullIfWhiteSpace(src.Suffix);
            survivor.DateOfBirth ??= src.DateOfBirth;
            if (string.IsNullOrWhiteSpace(survivor.ContactNumber) && !string.IsNullOrWhiteSpace(src.ContactNumber))
            {
                survivor.ContactNumber = src.ContactNumber;
            }
            survivor.LandlineNumber ??= NullIfWhiteSpace(src.LandlineNumber);
            survivor.Email ??= NullIfWhiteSpace(src.Email);
            survivor.PhilHealthNumber ??= NullIfWhiteSpace(src.PhilHealthNumber);
            survivor.SeniorCitizenId ??= NullIfWhiteSpace(src.SeniorCitizenId);
            survivor.PwdId ??= NullIfWhiteSpace(src.PwdId);
            survivor.MaidenLastName ??= NullIfWhiteSpace(src.MaidenLastName);
            survivor.PreferredName ??= NullIfWhiteSpace(src.PreferredName);
            survivor.Nationality ??= NullIfWhiteSpace(src.Nationality);
            survivor.Religion ??= NullIfWhiteSpace(src.Religion);
            survivor.GenderIdentity ??= NullIfWhiteSpace(src.GenderIdentity);
            survivor.BloodType ??= src.BloodType;
            survivor.CivilStatus ??= src.CivilStatus;
            survivor.AvatarUrl ??= NullIfWhiteSpace(src.AvatarUrl);

            if (src.CustomFields != null && src.CustomFields.Count > 0)
            {
                survivor.CustomFields ??= new Dictionary<string, object?>();
                foreach (var (k, v) in src.CustomFields)
                {
                    if (string.Equals(k, "potential_duplicate_matches", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }
                    if (!survivor.CustomFields.ContainsKey(k) || survivor.CustomFields[k] is null)
                    {
                        survivor.CustomFields[k] = v;
                    }
                }
            }
        }
    }

    private static string? NullIfWhiteSpace(string? val) =>
        string.IsNullOrWhiteSpace(val) ? null : val.Trim();
}
