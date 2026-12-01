using System;
using ClinicEz.Clinic.Domain.Common;

namespace ClinicEz.Clinic.Domain.Entities;

public sealed class StaffNotificationReadReceipt : ClinicScopedEntity
{
    public Guid NotificationId { get; set; }
    public StaffNotification? Notification { get; set; }
    public Guid StaffId { get; set; }
    public DateTime ReadAtUtc { get; set; }
}
