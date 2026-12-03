using ClinicEz.Clinic.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace ClinicEz.Clinic.Infrastructure.Persistence.Configurations;

public sealed class StaffNotificationReadReceiptConfiguration : IEntityTypeConfiguration<StaffNotificationReadReceipt>
{
    public void Configure(EntityTypeBuilder<StaffNotificationReadReceipt> entity)
    {
        entity.ToTable("StaffNotificationReadReceipts");
        entity.HasKey(r => r.Id);
        entity.Property(r => r.TenantId).IsRequired().HasMaxLength(100);
        entity.Property(r => r.NotificationId).IsRequired();
        entity.Property(r => r.StaffId).IsRequired();
        entity.Property(r => r.ReadAtUtc).IsRequired();

        entity.HasIndex(r => new { r.ClinicId, r.NotificationId, r.StaffId })
            .IsUnique();
        entity.HasIndex(r => new { r.ClinicId, r.StaffId });

        entity.HasOne(r => r.Notification)
            .WithMany()
            .HasForeignKey(r => r.NotificationId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
