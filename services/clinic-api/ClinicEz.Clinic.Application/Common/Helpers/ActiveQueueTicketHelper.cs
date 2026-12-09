using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Common.Helpers;

/// <summary>
/// Shared lookup helpers for resolving active (non-terminal) queue tickets across a patient chart,
/// sibling clinic charts sharing the same <c>CloudPatientId</c>, and tickets tagged with <c>CloudPatientId</c>.
/// </summary>
public static class ActiveQueueTicketHelper
{
    public static readonly QueueStatus[] ActiveStatuses =
    [
        QueueStatus.Waiting,
        QueueStatus.Triaged,
        QueueStatus.InConsultation,
        QueueStatus.PendingProcedure,
        QueueStatus.ReEvaluation,
        QueueStatus.OnHold
    ];

    public static async Task<QueueItem?> FindActiveTicketAsync(
        IQueryable<QueueItem> queueItems,
        IQueryable<Patient>? patients,
        Guid clinicId,
        DateOnly queueDate,
        Guid? patientId,
        Guid? cloudPatientId,
        CancellationToken ct = default)
    {
        var relatedPatientIds = new List<Guid>();
        if (patientId is { } pid && pid != Guid.Empty)
        {
            relatedPatientIds.Add(pid);
        }

        var hasCloud = cloudPatientId is { } cid && cid != Guid.Empty;
        var cloudVal = hasCloud ? cloudPatientId!.Value : Guid.Empty;

        if (hasCloud && patients != null)
        {
            var siblingIds = await patients
                .Where(p => !p.IsDeleted && p.ClinicId == clinicId && p.CloudPatientId == cloudVal)
                .Select(p => p.Id)
                .ToListAsync(ct);

            foreach (var siblingId in siblingIds)
            {
                if (!relatedPatientIds.Contains(siblingId))
                {
                    relatedPatientIds.Add(siblingId);
                }
            }
        }

        if (relatedPatientIds.Count == 0 && !hasCloud)
        {
            return null;
        }

        var candidates = await queueItems
            .Where(q =>
                !q.IsDeleted &&
                q.ClinicId == clinicId &&
                q.QueueDate == queueDate &&
                ActiveStatuses.Contains(q.Status) &&
                (relatedPatientIds.Contains(q.PatientId) || (hasCloud && q.CloudPatientId == cloudVal)))
            .OrderByDescending(q => q.CheckInTime)
            .ToListAsync(ct);

        return candidates
            .Where(q => Enum.IsDefined(q.VisitType))
            .OrderBy(q => patientId.HasValue && q.PatientId == patientId.Value ? 0 : 1)
            .ThenByDescending(q => q.CheckInTime)
            .FirstOrDefault();
    }

    public static async Task<Dictionary<Guid, (string QueueNumber, QueueStatus Status)>> FindActiveTicketsByPatientAsync(
        IQueryable<QueueItem> queueItems,
        IQueryable<Patient>? patients,
        Guid? clinicId,
        DateOnly queueDate,
        IReadOnlyCollection<Patient> matchedPatients,
        CancellationToken ct = default)
    {
        var result = new Dictionary<Guid, (string QueueNumber, QueueStatus Status)>();
        if (matchedPatients.Count == 0)
        {
            return result;
        }

        var matchedIds = matchedPatients.Select(p => p.Id).Distinct().ToList();
        var cloudIds = matchedPatients
            .Where(p => p.CloudPatientId.HasValue && p.CloudPatientId.Value != Guid.Empty)
            .Select(p => p.CloudPatientId!.Value)
            .Distinct()
            .ToList();

        var allPatientIds = new HashSet<Guid>(matchedIds);
        var siblingCloudByPatientId = new Dictionary<Guid, Guid>();
        var hasClinicScope = clinicId is { } scopeClinicId && scopeClinicId != Guid.Empty;
        var scopedClinicId = clinicId ?? Guid.Empty;

        if (cloudIds.Count > 0 && patients != null)
        {
            var siblingQuery = patients.AsNoTracking()
                .Where(p => !p.IsDeleted && p.CloudPatientId.HasValue && cloudIds.Contains(p.CloudPatientId.Value));

            if (hasClinicScope)
            {
                siblingQuery = siblingQuery.Where(p => p.ClinicId == scopedClinicId);
            }

            var siblings = await siblingQuery
                .Select(p => new { p.Id, CloudPatientId = p.CloudPatientId!.Value })
                .ToListAsync(ct);

            foreach (var sibling in siblings)
            {
                allPatientIds.Add(sibling.Id);
                siblingCloudByPatientId[sibling.Id] = sibling.CloudPatientId;
            }
        }

        var allPatientIdList = allPatientIds.ToList();
        var baseQueueQuery = queueItems.AsNoTracking()
            .Where(q =>
                !q.IsDeleted &&
                q.QueueDate == queueDate &&
                ActiveStatuses.Contains(q.Status) &&
                (allPatientIdList.Contains(q.PatientId) ||
                 (q.CloudPatientId.HasValue && cloudIds.Contains(q.CloudPatientId.Value))));

        if (hasClinicScope)
        {
            baseQueueQuery = baseQueueQuery.Where(q => q.ClinicId == scopedClinicId);
        }

        var rawTickets = await baseQueueQuery
            .OrderByDescending(q => q.CheckInTime)
            .Select(q => new
            {
                q.PatientId,
                q.CloudPatientId,
                q.QueueNumber,
                q.Status,
                q.VisitType,
                q.CheckInTime
            })
            .ToListAsync(ct);

        var eligibleTickets = rawTickets
            .Where(t => Enum.IsDefined(t.VisitType))
            .ToList();

        if (eligibleTickets.Count == 0)
        {
            return result;
        }

        var directByPatientId = eligibleTickets
            .GroupBy(t => t.PatientId)
            .ToDictionary(g => g.Key, g => g.First());

        var byCloudPatientId = new Dictionary<Guid, (string QueueNumber, QueueStatus Status, DateTime CheckInTime)>();
        foreach (var ticket in eligibleTickets)
        {
            Guid? effectiveCloudId = ticket.CloudPatientId is { } tCloud && tCloud != Guid.Empty
                ? tCloud
                : siblingCloudByPatientId.TryGetValue(ticket.PatientId, out var mappedCloud)
                    ? mappedCloud
                    : null;

            if (effectiveCloudId.HasValue)
            {
                if (!byCloudPatientId.TryGetValue(effectiveCloudId.Value, out var existing) ||
                    ticket.CheckInTime > existing.CheckInTime)
                {
                    byCloudPatientId[effectiveCloudId.Value] = (ticket.QueueNumber, ticket.Status, ticket.CheckInTime);
                }
            }
        }

        foreach (var patient in matchedPatients)
        {
            if (directByPatientId.TryGetValue(patient.Id, out var direct))
            {
                result[patient.Id] = (direct.QueueNumber, direct.Status);
            }
            else if (patient.CloudPatientId is { } pCloud &&
                     pCloud != Guid.Empty &&
                     byCloudPatientId.TryGetValue(pCloud, out var cloudMatch))
            {
                result[patient.Id] = (cloudMatch.QueueNumber, cloudMatch.Status);
            }
        }

        return result;
    }
}
