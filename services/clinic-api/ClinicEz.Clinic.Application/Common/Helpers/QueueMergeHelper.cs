using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Exceptions;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Common.Helpers;

/// <summary>
/// Shared queue-item conflict detection, reconciliation, repointing, and CloudPatientId backfill
/// used across both <c>PatientChartMergeService</c> and <c>VerifyClinicPatientCommandHandler</c>.
/// </summary>
public static class QueueMergeHelper
{
    public sealed record PreparedQueueMerge(
        List<QueueItem> SourceQueueItems,
        Dictionary<DateOnly, QueueItem> ConflictsByDate);

    public static async Task<PreparedQueueMerge> PrepareAsync(
        IQueryable<QueueItem> allQueueItems,
        IQueryable<Patient>? allPatients,
        Guid clinicId,
        Guid survivorId,
        Guid? effectiveCloudPatientId,
        IReadOnlyCollection<Guid> sourcePatientIds,
        DuplicateActiveQueueHandling duplicateQueueHandling,
        CancellationToken ct = default)
    {
        var sourceIdSet = sourcePatientIds.ToHashSet();

        var sourceQueueItems = await allQueueItems
            .Where(q => !q.IsDeleted && q.ClinicId == clinicId && sourceIdSet.Contains(q.PatientId))
            .ToListAsync(ct);

        var activeSourceDates = sourceQueueItems
            .Where(q => ActiveQueueTicketHelper.ActiveStatuses.Contains(q.Status) && Enum.IsDefined(q.VisitType))
            .Select(q => q.QueueDate)
            .Distinct()
            .ToList();

        var conflictsByDate = new Dictionary<DateOnly, QueueItem>();
        if (activeSourceDates.Count > 0)
        {
            var nonSourceQueueItems = allQueueItems.Where(q => !sourceIdSet.Contains(q.PatientId));

            foreach (var queueDate in activeSourceDates)
            {
                var existingActive = await ActiveQueueTicketHelper.FindActiveTicketAsync(
                    nonSourceQueueItems,
                    allPatients,
                    clinicId,
                    queueDate,
                    survivorId,
                    effectiveCloudPatientId,
                    ct);

                if (existingActive == null)
                {
                    continue;
                }

                if (duplicateQueueHandling == DuplicateActiveQueueHandling.Reject)
                {
                    throw new ActiveQueueTicketConflictException(
                        existingActive.Id,
                        existingActive.QueueNumber,
                        existingActive.Status,
                        existingActive.PatientName);
                }

                conflictsByDate[queueDate] = existingActive;
            }
        }

        return new PreparedQueueMerge(sourceQueueItems, conflictsByDate);
    }

    public static int Apply(
        PreparedQueueMerge prepared,
        Guid survivorId,
        Guid? effectiveCloudPatientId,
        DuplicateActiveQueueHandling duplicateQueueHandling,
        string staffName,
        Guid? staffId,
        DateTime now,
        Action<QueueItem>? markUpdated = null)
    {
        var hasCloudId = effectiveCloudPatientId is { } cid && cid != Guid.Empty;
        var cloudIdVal = hasCloudId ? effectiveCloudPatientId!.Value : Guid.Empty;

        if (duplicateQueueHandling == DuplicateActiveQueueHandling.ConsolidateKeepExisting && hasCloudId)
        {
            foreach (var existingActive in prepared.ConflictsByDate.Values)
            {
                if (!existingActive.CloudPatientId.HasValue || existingActive.CloudPatientId.Value == Guid.Empty)
                {
                    existingActive.CloudPatientId = cloudIdVal;
                    existingActive.UpdatedAt = now;
                    existingActive.UpdatedBy = staffName;
                    markUpdated?.Invoke(existingActive);
                }
            }
        }

        foreach (var item in prepared.SourceQueueItems)
        {
            if (duplicateQueueHandling == DuplicateActiveQueueHandling.ConsolidateKeepExisting &&
                ActiveQueueTicketHelper.ActiveStatuses.Contains(item.Status) &&
                Enum.IsDefined(item.VisitType) &&
                prepared.ConflictsByDate.TryGetValue(item.QueueDate, out var existingActive))
            {
                item.Status = QueueStatus.Cancelled;
                item.CompletedTime = now;
                item.DischargedAt = now;
                item.DischargedByStaffId = staffId;
                item.DischargeNotes = $"Consolidated into existing active ticket {existingActive.QueueNumber} during chart merge.";
            }

            item.PatientId = survivorId;
            if (hasCloudId && (!item.CloudPatientId.HasValue || item.CloudPatientId.Value == Guid.Empty))
            {
                item.CloudPatientId = cloudIdVal;
            }

            item.UpdatedAt = now;
            item.UpdatedBy = staffName;
            markUpdated?.Invoke(item);
        }

        return prepared.SourceQueueItems.Count;
    }
}
