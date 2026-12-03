using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Notifications.Commands;

public sealed record MarkAllStaffNotificationsReadCommand() : IRequest<int>;

public sealed class MarkAllStaffNotificationsReadCommandHandler : IRequestHandler<MarkAllStaffNotificationsReadCommand, int>
{
    private readonly IRepository<StaffNotification> _notificationRepo;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IRepository<StaffNotificationReadReceipt>? _receiptRepo;

    public MarkAllStaffNotificationsReadCommandHandler(
        IRepository<StaffNotification> notificationRepo,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork,
        IRepository<StaffNotificationReadReceipt>? receiptRepo = null)
    {
        _notificationRepo = notificationRepo;
        _clinicContext = clinicContext;
        _unitOfWork = unitOfWork;
        _receiptRepo = receiptRepo;
    }

    public async Task<int> Handle(MarkAllStaffNotificationsReadCommand request, CancellationToken ct)
    {
        var clinicId = _clinicContext.ClinicId;
        var staffId = _clinicContext.StaffId;
        var hasStaffId = staffId.HasValue && staffId.Value != Guid.Empty;
        var effectiveStaffId = hasStaffId ? staffId!.Value : Guid.Empty;
        var normalizedRole = string.IsNullOrWhiteSpace(_clinicContext.StaffRole)
            ? null
            : _clinicContext.StaffRole.Trim().ToLowerInvariant();

        var unread = await _notificationRepo.Query(n =>
            n.ClinicId == clinicId &&
            !n.IsDeleted &&
            !n.IsRead &&
            ((hasStaffId && n.RecipientStaffId == effectiveStaffId) ||
             (n.RecipientStaffId == null &&
              (n.RecipientRole == null ||
               n.RecipientRole == "" ||
               (normalizedRole != null && n.RecipientRole.ToLower() == normalizedRole)))))
            .ToListAsync(ct);

        if (unread.Count == 0) return 0;

        var now = DateTime.UtcNow;

        if (_receiptRepo != null && hasStaffId)
        {
            var broadcastIds = unread
                .Where(n => n.RecipientStaffId == null)
                .Select(n => n.Id)
                .ToList();

            var existingReceiptIds = new HashSet<Guid>();
            if (broadcastIds.Count > 0)
            {
                var existing = await _receiptRepo.Query(r =>
                        r.ClinicId == clinicId &&
                        !r.IsDeleted &&
                        r.StaffId == effectiveStaffId &&
                        broadcastIds.Contains(r.NotificationId))
                    .Select(r => r.NotificationId)
                    .ToListAsync(ct);

                existingReceiptIds = existing.ToHashSet();
            }

            var markedCount = 0;
            foreach (var notification in unread)
            {
                if (notification.RecipientStaffId == null)
                {
                    if (!existingReceiptIds.Add(notification.Id))
                    {
                        continue;
                    }

                    await _receiptRepo.AddAsync(new StaffNotificationReadReceipt
                    {
                        Id = Guid.NewGuid(),
                        TenantId = string.IsNullOrWhiteSpace(notification.TenantId)
                            ? (_clinicContext.TenantId ?? "default")
                            : notification.TenantId,
                        ClinicId = notification.ClinicId,
                        NotificationId = notification.Id,
                        StaffId = effectiveStaffId,
                        ReadAtUtc = now,
                        CreatedAt = now
                    }, ct);
                    markedCount++;
                }
                else
                {
                    notification.IsRead = true;
                    notification.ReadAt = now;
                    notification.UpdatedAt = now;
                    _notificationRepo.Update(notification);
                    markedCount++;
                }
            }

            if (markedCount > 0)
            {
                await _unitOfWork.SaveChangesAsync(ct);
            }

            return markedCount;
        }

        foreach (var notification in unread)
        {
            notification.IsRead = true;
            notification.ReadAt = now;
            notification.UpdatedAt = now;
            _notificationRepo.Update(notification);
        }

        await _unitOfWork.SaveChangesAsync(ct);
        return unread.Count;
    }
}
