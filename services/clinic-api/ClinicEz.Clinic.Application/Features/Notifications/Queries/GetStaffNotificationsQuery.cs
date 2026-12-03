using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Notifications.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Notifications.Queries;

public sealed record GetStaffNotificationsQuery(
    bool? UnreadOnly = null,
    StaffNotificationCategory? Category = null,
    NotificationUrgency? Urgency = null,
    int Limit = 50) : IRequest<StaffNotificationListDto>;

public sealed class GetStaffNotificationsQueryHandler : IRequestHandler<GetStaffNotificationsQuery, StaffNotificationListDto>
{
    private readonly IRepository<StaffNotification> _notificationRepo;
    private readonly IClinicContext _clinicContext;
    private readonly IRepository<StaffNotificationReadReceipt>? _receiptRepo;

    public GetStaffNotificationsQueryHandler(
        IRepository<StaffNotification> notificationRepo,
        IClinicContext clinicContext,
        IRepository<StaffNotificationReadReceipt>? receiptRepo = null)
    {
        _notificationRepo = notificationRepo;
        _clinicContext = clinicContext;
        _receiptRepo = receiptRepo;
    }

    public async Task<StaffNotificationListDto> Handle(GetStaffNotificationsQuery request, CancellationToken ct)
    {
        var clinicId = _clinicContext.ClinicId;
        var staffId = _clinicContext.StaffId;
        var hasStaffId = staffId.HasValue && staffId.Value != Guid.Empty;
        var effectiveStaffId = hasStaffId ? staffId!.Value : Guid.Empty;
        var normalizedRole = string.IsNullOrWhiteSpace(_clinicContext.StaffRole)
            ? null
            : _clinicContext.StaffRole.Trim().ToLowerInvariant();

        var query = _notificationRepo.Query(n =>
            n.ClinicId == clinicId &&
            !n.IsDeleted &&
            ((hasStaffId && n.RecipientStaffId == effectiveStaffId) ||
             (n.RecipientStaffId == null &&
              (n.RecipientRole == null ||
               n.RecipientRole == "" ||
               (normalizedRole != null && n.RecipientRole.ToLower() == normalizedRole)))));

        Dictionary<Guid, DateTime> broadcastReadMap;
        if (_receiptRepo != null && hasStaffId)
        {
            var receipts = await _receiptRepo.Query(r =>
                    r.ClinicId == clinicId &&
                    !r.IsDeleted &&
                    r.StaffId == effectiveStaffId)
                .Select(r => new { r.NotificationId, r.ReadAtUtc })
                .ToListAsync(ct);

            broadcastReadMap = receipts
                .GroupBy(r => r.NotificationId)
                .ToDictionary(g => g.Key, g => g.Max(x => x.ReadAtUtc));
        }
        else
        {
            broadcastReadMap = new Dictionary<Guid, DateTime>();
        }

        var readBroadcastIds = broadcastReadMap.Keys.ToList();

        int unreadCount;
        bool hasStatAlert;
        if (readBroadcastIds.Count > 0)
        {
            unreadCount = await query.CountAsync(
                n => !n.IsRead && (n.RecipientStaffId != null || !readBroadcastIds.Contains(n.Id)),
                ct);
            hasStatAlert = await query.AnyAsync(
                n => !n.IsRead &&
                     (n.RecipientStaffId != null || !readBroadcastIds.Contains(n.Id)) &&
                     n.Urgency == NotificationUrgency.Stat,
                ct);
        }
        else
        {
            unreadCount = await query.CountAsync(n => !n.IsRead, ct);
            hasStatAlert = await query.AnyAsync(
                n => !n.IsRead && n.Urgency == NotificationUrgency.Stat,
                ct);
        }

        if (request.UnreadOnly == true)
        {
            query = readBroadcastIds.Count > 0
                ? query.Where(n => !n.IsRead && (n.RecipientStaffId != null || !readBroadcastIds.Contains(n.Id)))
                : query.Where(n => !n.IsRead);
        }

        if (request.Category.HasValue)
        {
            query = query.Where(n => n.Category == request.Category.Value);
        }

        if (request.Urgency.HasValue)
        {
            query = query.Where(n => n.Urgency == request.Urgency.Value);
        }

        var limit = Math.Clamp(request.Limit, 1, 100);

        var orderedQuery = readBroadcastIds.Count > 0
            ? query
                .OrderByDescending(n =>
                    n.Urgency == NotificationUrgency.Stat &&
                    !n.IsRead &&
                    (n.RecipientStaffId != null || !readBroadcastIds.Contains(n.Id)))
                .ThenByDescending(n => n.CreatedAt)
            : query
                .OrderByDescending(n => n.Urgency == NotificationUrgency.Stat && !n.IsRead)
                .ThenByDescending(n => n.CreatedAt);

        var rows = await orderedQuery
            .Take(limit)
            .ToListAsync(ct);

        var items = rows.Select(n =>
        {
            DateTime receiptReadAt = default;
            var hasReceipt = n.RecipientStaffId == null && broadcastReadMap.TryGetValue(n.Id, out receiptReadAt);
            var effectiveIsRead = n.IsRead || hasReceipt;
            var effectiveReadAt = hasReceipt ? receiptReadAt : n.ReadAt;

            return new ClinicStaffNotificationDto(
                n.Id,
                n.ClinicId,
                n.RecipientStaffId,
                n.RecipientRole,
                n.Title,
                n.Body,
                n.Category,
                n.Urgency,
                n.ActionRoute,
                n.ActionParamsJson,
                n.SourceType,
                n.SourceId,
                effectiveIsRead,
                effectiveReadAt,
                n.CreatedAt);
        }).ToList();

        return new StaffNotificationListDto(items, unreadCount, hasStatAlert);
    }
}
