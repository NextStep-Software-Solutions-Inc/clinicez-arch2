using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Notifications.Commands;

public sealed record MarkStaffNotificationReadCommand(Guid NotificationId) : IRequest<bool>;

public sealed class MarkStaffNotificationReadCommandHandler : IRequestHandler<MarkStaffNotificationReadCommand, bool>
{
    private readonly IRepository<StaffNotification> _notificationRepo;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IRepository<StaffNotificationReadReceipt>? _receiptRepo;

    public MarkStaffNotificationReadCommandHandler(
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

    public async Task<bool> Handle(MarkStaffNotificationReadCommand request, CancellationToken ct)
    {
        var clinicId = _clinicContext.ClinicId;
        var staffId = _clinicContext.StaffId;
        var hasStaffId = staffId.HasValue && staffId.Value != Guid.Empty;
        var effectiveStaffId = hasStaffId ? staffId!.Value : Guid.Empty;
        var normalizedRole = string.IsNullOrWhiteSpace(_clinicContext.StaffRole)
            ? null
            : _clinicContext.StaffRole.Trim().ToLowerInvariant();

        var notification = await _notificationRepo.Query(n =>
            n.Id == request.NotificationId &&
            n.ClinicId == clinicId &&
            !n.IsDeleted &&
            ((hasStaffId && n.RecipientStaffId == effectiveStaffId) ||
             (n.RecipientStaffId == null &&
              (n.RecipientRole == null ||
               n.RecipientRole == "" ||
               (normalizedRole != null && n.RecipientRole.ToLower() == normalizedRole)))))
            .FirstOrDefaultAsync(ct);

        if (notification == null) return false;

        if (notification.RecipientStaffId == null && _receiptRepo != null && hasStaffId)
        {
            if (!notification.IsRead)
            {
                var receiptExists = await _receiptRepo.Query(r =>
                        r.ClinicId == notification.ClinicId &&
                        !r.IsDeleted &&
                        r.NotificationId == notification.Id &&
                        r.StaffId == effectiveStaffId)
                    .AnyAsync(ct);

                if (!receiptExists)
                {
                    var now = DateTime.UtcNow;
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
                    await _unitOfWork.SaveChangesAsync(ct);
                }
            }

            return true;
        }

        if (!notification.IsRead)
        {
            var now = DateTime.UtcNow;
            notification.IsRead = true;
            notification.ReadAt = now;
            notification.UpdatedAt = now;
            _notificationRepo.Update(notification);
            await _unitOfWork.SaveChangesAsync(ct);
        }

        return true;
    }
}
