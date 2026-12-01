using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Appointments.Services;
using ClinicEz.Clinic.Application.Features.Notifications.Commands;
using ClinicEz.Clinic.Application.Features.Notifications.Queries;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.BackgroundServices;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Persistence.Repositories;
using ClinicEz.Shared.Interop;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Sieve.Services;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Notifications;

public class StaffNotificationTests
{
    private readonly Guid _clinicId = Guid.NewGuid();
    private readonly Guid _staffId = Guid.NewGuid();
    private readonly Guid _otherStaffId = Guid.NewGuid();
    private readonly string _tenantId = "tenant-test-01";
    private readonly ISieveProcessor _sieveProcessor = Substitute.For<ISieveProcessor>();
    private readonly IProductRepository _productRepo = Substitute.For<IProductRepository>();

    private IClinicContext CreateClinicContext(Guid? clinicId = null, Guid? staffId = null, string? staffRole = null)
    {
        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId ?? _clinicId);
        clinicContext.TenantId.Returns(_tenantId);
        clinicContext.StaffId.Returns(staffId ?? _staffId);
        clinicContext.StaffRole.Returns(staffRole);
        return clinicContext;
    }

    private ApplicationDbContext CreateInMemoryDbContext(string dbName, IClinicContext? clinicContext = null)
    {
        var ctx = clinicContext ?? CreateClinicContext();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new[] { new KeyValuePair<string, string?>("DbSchema", "public") })
            .Build();

        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(databaseName: dbName)
            .Options;

        return new ApplicationDbContext(options, config, ctx);
    }

    [Fact]
    public async Task GetStaffNotificationsQuery_FiltersByClinicAndRecipient_OrdersStatFirst()
    {
        var dbName = Guid.NewGuid().ToString();
        using var db = CreateInMemoryDbContext(dbName);
        var clinicContext = CreateClinicContext();

        // 1. Broadcast Routine Notification (unread)
        var n1 = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = null,
            Title = "Routine Alert",
            Body = "General update",
            Category = StaffNotificationCategory.System,
            Urgency = NotificationUrgency.Routine,
            IsRead = false,
            CreatedAt = DateTime.UtcNow.AddMinutes(-30)
        };

        // 2. Direct STAT Panic Result for this staff (unread)
        var n2 = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = _staffId,
            Title = "CRITICAL: Potassium 6.8 mmol/L",
            Body = "STAT panic result",
            Category = StaffNotificationCategory.LabResult,
            Urgency = NotificationUrgency.Stat,
            IsRead = false,
            CreatedAt = DateTime.UtcNow.AddMinutes(-10)
        };

        // 3. Notification for OTHER staff (unread) -> should NOT be visible
        var n3 = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = _otherStaffId,
            Title = "Private Alert Other",
            Body = "Not for current staff",
            Category = StaffNotificationCategory.Queue,
            Urgency = NotificationUrgency.Urgent,
            IsRead = false,
            CreatedAt = DateTime.UtcNow.AddMinutes(-5)
        };

        // 4. Soft-deleted notification -> should NOT be visible
        var n4 = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = _staffId,
            Title = "Deleted Alert",
            Body = "Already deleted",
            Category = StaffNotificationCategory.System,
            Urgency = NotificationUrgency.Routine,
            IsRead = false,
            IsDeleted = true,
            CreatedAt = DateTime.UtcNow.AddMinutes(-1)
        };

        db.StaffNotifications.AddRange(n1, n2, n3, n4);
        await db.SaveChangesAsync();

        var repo = new Repository<StaffNotification>(db, _sieveProcessor);
        var handler = new GetStaffNotificationsQueryHandler(repo, clinicContext);

        // Act
        var result = await handler.Handle(new GetStaffNotificationsQuery(), CancellationToken.None);

        // Assert
        result.Should().NotBeNull();
        result.UnreadCount.Should().Be(2); // n1 and n2
        result.HasStatAlert.Should().BeTrue(); // n2 is STAT and unread
        result.Items.Should().HaveCount(2);

        // n2 (STAT unread) must be first even though n1 was created earlier/later
        result.Items[0].Id.Should().Be(n2.Id);
        result.Items[0].Urgency.Should().Be(NotificationUrgency.Stat);
        result.Items[1].Id.Should().Be(n1.Id);
    }

    [Fact]
    public async Task MarkStaffNotificationReadCommand_MarksSingleNotificationRead()
    {
        var dbName = Guid.NewGuid().ToString();
        using var db = CreateInMemoryDbContext(dbName);
        var clinicContext = CreateClinicContext();

        var notification = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = _staffId,
            Title = "Urgent Queue Alert",
            Body = "Queue depth threshold reached",
            Category = StaffNotificationCategory.Queue,
            Urgency = NotificationUrgency.Urgent,
            IsRead = false,
            CreatedAt = DateTime.UtcNow.AddMinutes(-5)
        };

        db.StaffNotifications.Add(notification);
        await db.SaveChangesAsync();

        var repo = new Repository<StaffNotification>(db, _sieveProcessor);
        var uow = new UnitOfWork(db, _sieveProcessor, _productRepo);
        var handler = new MarkStaffNotificationReadCommandHandler(repo, clinicContext, uow);

        // Act
        var success = await handler.Handle(new MarkStaffNotificationReadCommand(notification.Id), CancellationToken.None);

        // Assert
        success.Should().BeTrue();

        var updated = await db.StaffNotifications.FindAsync(notification.Id);
        updated!.IsRead.Should().BeTrue();
        updated.ReadAt.Should().NotBeNull();
    }

    [Fact]
    public async Task MarkAllStaffNotificationsReadCommand_MarksAllUnreadForStaff()
    {
        var dbName = Guid.NewGuid().ToString();
        var staffAContext = CreateClinicContext(staffId: _staffId);
        var staffBContext = CreateClinicContext(staffId: _otherStaffId);
        using var db = CreateInMemoryDbContext(dbName, staffAContext);

        var n1 = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = _staffId,
            Title = "Alert 1",
            Body = "Body 1",
            Category = StaffNotificationCategory.System,
            Urgency = NotificationUrgency.Routine,
            IsRead = false,
            CreatedAt = DateTime.UtcNow
        };

        var n2 = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = null, // broadcast
            Title = "Alert 2",
            Body = "Body 2",
            Category = StaffNotificationCategory.System,
            Urgency = NotificationUrgency.Routine,
            IsRead = false,
            CreatedAt = DateTime.UtcNow
        };

        var nOther = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = _otherStaffId,
            Title = "Other Staff Alert",
            Body = "Not mine",
            Category = StaffNotificationCategory.System,
            Urgency = NotificationUrgency.Routine,
            IsRead = false,
            CreatedAt = DateTime.UtcNow
        };

        db.StaffNotifications.AddRange(n1, n2, nOther);
        await db.SaveChangesAsync();

        var repo = new Repository<StaffNotification>(db, _sieveProcessor);
        var receiptRepo = new Repository<StaffNotificationReadReceipt>(db, _sieveProcessor);
        var uow = new UnitOfWork(db, _sieveProcessor, _productRepo);
        var handler = new MarkAllStaffNotificationsReadCommandHandler(repo, staffAContext, uow, receiptRepo);

        // Act
        var markedCount = await handler.Handle(new MarkAllStaffNotificationsReadCommand(), CancellationToken.None);

        // Assert
        markedCount.Should().Be(2);

        var updated1 = await db.StaffNotifications.FindAsync(n1.Id);
        var updated2 = await db.StaffNotifications.FindAsync(n2.Id);
        var other = await db.StaffNotifications.FindAsync(nOther.Id);

        updated1!.IsRead.Should().BeTrue();
        updated1.ReadAt.Should().NotBeNull();
        // Broadcast row itself stays unread globally; per-staff receipt records Staff A's read state
        updated2!.IsRead.Should().BeFalse();
        updated2.ReadAt.Should().BeNull();
        other!.IsRead.Should().BeFalse(); // Untouched

        var receipts = await db.StaffNotificationReadReceipts.ToListAsync();
        receipts.Should().ContainSingle(r =>
            r.ClinicId == _clinicId &&
            r.NotificationId == n2.Id &&
            r.StaffId == _staffId);

        // Staff A sees both as read (UnreadCount = 0)
        var staffAQuery = new GetStaffNotificationsQueryHandler(repo, staffAContext, receiptRepo);
        var staffAResult = await staffAQuery.Handle(new GetStaffNotificationsQuery(), CancellationToken.None);
        staffAResult.UnreadCount.Should().Be(0);
        staffAResult.Items.Should().OnlyContain(i => i.IsRead);

        // Staff B still sees the broadcast (and their direct alert) as unread
        var staffBQuery = new GetStaffNotificationsQueryHandler(repo, staffBContext, receiptRepo);
        var staffBResult = await staffBQuery.Handle(new GetStaffNotificationsQuery(), CancellationToken.None);
        staffBResult.UnreadCount.Should().Be(2);
        staffBResult.Items.Single(i => i.Id == n2.Id).IsRead.Should().BeFalse();
    }

    [Fact]
    public async Task MarkStaffNotificationReadCommand_BroadcastStatNotification_MarksReadOnlyForCaller_OtherStaffStillSeesUnreadStat()
    {
        var dbName = Guid.NewGuid().ToString();
        var staffAContext = CreateClinicContext(staffId: _staffId, staffRole: "Doctor");
        var staffBContext = CreateClinicContext(staffId: _otherStaffId, staffRole: "Doctor");

        using var db = CreateInMemoryDbContext(dbName, staffAContext);

        var broadcastStat = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = null, // Broadcast
            RecipientRole = null,
            Title = "STAT: Critical Troponin I",
            Body = "Immediate physician review required",
            Category = StaffNotificationCategory.LabResult,
            Urgency = NotificationUrgency.Stat,
            IsRead = false,
            CreatedAt = DateTime.UtcNow.AddMinutes(-5)
        };

        db.StaffNotifications.Add(broadcastStat);
        await db.SaveChangesAsync();

        var repo = new Repository<StaffNotification>(db, _sieveProcessor);
        var receiptRepo = new Repository<StaffNotificationReadReceipt>(db, _sieveProcessor);
        var uow = new UnitOfWork(db, _sieveProcessor, _productRepo);

        var staffAMarkRead = new MarkStaffNotificationReadCommandHandler(repo, staffAContext, uow, receiptRepo);

        // Act: Staff A marks broadcast read
        var marked = await staffAMarkRead.Handle(new MarkStaffNotificationReadCommand(broadcastStat.Id), CancellationToken.None);
        marked.Should().BeTrue();

        // Idempotent second call for Staff A does not create duplicate receipt
        var markedAgain = await staffAMarkRead.Handle(new MarkStaffNotificationReadCommand(broadcastStat.Id), CancellationToken.None);
        markedAgain.Should().BeTrue();

        // Assert: shared broadcast row was NOT mutated
        var sharedRow = await db.StaffNotifications.FindAsync(broadcastStat.Id);
        sharedRow!.IsRead.Should().BeFalse();
        sharedRow.ReadAt.Should().BeNull();

        var receipts = await db.StaffNotificationReadReceipts.ToListAsync();
        receipts.Should().HaveCount(1);
        receipts[0].NotificationId.Should().Be(broadcastStat.Id);
        receipts[0].StaffId.Should().Be(_staffId);

        // Staff A sees IsRead = true, UnreadCount = 0, HasStatAlert = false
        var staffAQuery = new GetStaffNotificationsQueryHandler(repo, staffAContext, receiptRepo);
        var staffAResult = await staffAQuery.Handle(new GetStaffNotificationsQuery(), CancellationToken.None);
        staffAResult.UnreadCount.Should().Be(0);
        staffAResult.HasStatAlert.Should().BeFalse();
        staffAResult.Items.Should().ContainSingle(i => i.Id == broadcastStat.Id && i.IsRead && i.ReadAt != null);

        var staffAUnreadOnly = await staffAQuery.Handle(new GetStaffNotificationsQuery(UnreadOnly: true), CancellationToken.None);
        staffAUnreadOnly.Items.Should().BeEmpty();

        // Staff B in the same clinic STILL sees it as unread STAT
        var staffBQuery = new GetStaffNotificationsQueryHandler(repo, staffBContext, receiptRepo);
        var staffBResult = await staffBQuery.Handle(new GetStaffNotificationsQuery(), CancellationToken.None);
        staffBResult.UnreadCount.Should().Be(1);
        staffBResult.HasStatAlert.Should().BeTrue();
        staffBResult.Items.Should().ContainSingle(i => i.Id == broadcastStat.Id && !i.IsRead && i.ReadAt == null);
    }

    [Fact]
    public async Task MarkAllStaffNotificationsReadCommand_BroadcastStatNotification_MarksReadOnlyForCallerAndRespectsRole()
    {
        var dbName = Guid.NewGuid().ToString();
        var doctorAContext = CreateClinicContext(staffId: _staffId, staffRole: "Doctor");
        var doctorBContext = CreateClinicContext(staffId: _otherStaffId, staffRole: "Doctor");
        var receptionistId = Guid.NewGuid();
        var receptionistContext = CreateClinicContext(staffId: receptionistId, staffRole: "Receptionist");

        using var db = CreateInMemoryDbContext(dbName, doctorAContext);

        var directDoctorA = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = _staffId,
            RecipientRole = "Doctor",
            Title = "Direct Appointment Reminder",
            Body = "Starts in 15m",
            Category = StaffNotificationCategory.Appointment,
            Urgency = NotificationUrgency.Routine,
            IsRead = false,
            CreatedAt = DateTime.UtcNow.AddMinutes(-1)
        };

        var clinicWideStat = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = null,
            RecipientRole = null,
            Title = "Clinic-Wide STAT Alert",
            Body = "Emergency protocol active",
            Category = StaffNotificationCategory.ClinicalAlert,
            Urgency = NotificationUrgency.Stat,
            IsRead = false,
            CreatedAt = DateTime.UtcNow.AddMinutes(-10)
        };

        var doctorOnlyBroadcast = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = null,
            RecipientRole = "Doctor",
            Title = "Doctor Broadcast",
            Body = "New clinical guideline",
            Category = StaffNotificationCategory.System,
            Urgency = NotificationUrgency.Routine,
            IsRead = false,
            CreatedAt = DateTime.UtcNow.AddMinutes(-5)
        };

        var receptionistOnlyBroadcast = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = null,
            RecipientRole = "Receptionist",
            Title = "Front Desk Broadcast",
            Body = "Printer paper restocked",
            Category = StaffNotificationCategory.Queue,
            Urgency = NotificationUrgency.Routine,
            IsRead = false,
            CreatedAt = DateTime.UtcNow.AddMinutes(-3)
        };

        db.StaffNotifications.AddRange(directDoctorA, clinicWideStat, doctorOnlyBroadcast, receptionistOnlyBroadcast);
        await db.SaveChangesAsync();

        var repo = new Repository<StaffNotification>(db, _sieveProcessor);
        var receiptRepo = new Repository<StaffNotificationReadReceipt>(db, _sieveProcessor);
        var uow = new UnitOfWork(db, _sieveProcessor, _productRepo);

        // Act: Doctor A marks all read
        var doctorAMarkAll = new MarkAllStaffNotificationsReadCommandHandler(repo, doctorAContext, uow, receiptRepo);
        var markedCount = await doctorAMarkAll.Handle(new MarkAllStaffNotificationsReadCommand(), CancellationToken.None);
        var secondRunCount = await doctorAMarkAll.Handle(new MarkAllStaffNotificationsReadCommand(), CancellationToken.None);

        // Assert: Doctor A marked 3 (direct + clinic-wide + doctor-only) and skipped receptionist-only
        markedCount.Should().Be(3);
        secondRunCount.Should().Be(0);

        var receipts = await db.StaffNotificationReadReceipts.ToListAsync();
        receipts.Should().HaveCount(2);
        receipts.Should().OnlyContain(r => r.StaffId == _staffId);
        receipts.Select(r => r.NotificationId).Should().BeEquivalentTo(new[] { clinicWideStat.Id, doctorOnlyBroadcast.Id });

        // Doctor A sees UnreadCount = 0, HasStatAlert = false
        var doctorAQuery = new GetStaffNotificationsQueryHandler(repo, doctorAContext, receiptRepo);
        var doctorAResult = await doctorAQuery.Handle(new GetStaffNotificationsQuery(), CancellationToken.None);
        doctorAResult.UnreadCount.Should().Be(0);
        doctorAResult.HasStatAlert.Should().BeFalse();
        doctorAResult.Items.Should().HaveCount(3);
        doctorAResult.Items.Should().OnlyContain(i => i.IsRead);

        // Doctor B in the same clinic STILL sees both broadcasts as unread (including STAT)
        var doctorBQuery = new GetStaffNotificationsQueryHandler(repo, doctorBContext, receiptRepo);
        var doctorBResult = await doctorBQuery.Handle(new GetStaffNotificationsQuery(), CancellationToken.None);
        doctorBResult.UnreadCount.Should().Be(2);
        doctorBResult.HasStatAlert.Should().BeTrue();
        doctorBResult.Items.Should().HaveCount(2);
        doctorBResult.Items[0].Id.Should().Be(clinicWideStat.Id);
        doctorBResult.Items[0].IsRead.Should().BeFalse();
        doctorBResult.Items[1].Id.Should().Be(doctorOnlyBroadcast.Id);
        doctorBResult.Items[1].IsRead.Should().BeFalse();

        // Receptionist sees clinic-wide STAT + receptionist-only, and NOT doctor-only
        var receptionistQuery = new GetStaffNotificationsQueryHandler(repo, receptionistContext, receiptRepo);
        var receptionistResult = await receptionistQuery.Handle(new GetStaffNotificationsQuery(), CancellationToken.None);
        receptionistResult.UnreadCount.Should().Be(2);
        receptionistResult.HasStatAlert.Should().BeTrue();
        receptionistResult.Items.Select(i => i.Id).Should().Equal(clinicWideStat.Id, receptionistOnlyBroadcast.Id);
    }

    [Fact]
    public async Task GetStaffNotificationsQuery_RoleTargetedBroadcast_ShownToDoctorsAndHiddenFromReceptionists()
    {
        var dbName = Guid.NewGuid().ToString();
        var doctorContext = CreateClinicContext(staffId: _staffId, staffRole: "doctor"); // case-insensitive check
        var receptionistContext = CreateClinicContext(staffId: _otherStaffId, staffRole: "Receptionist");

        using var db = CreateInMemoryDbContext(dbName, doctorContext);

        var doctorBroadcast = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = null,
            RecipientRole = "Doctor",
            Title = "Doctor-Only Lab Protocol",
            Body = "Review updated critical thresholds",
            Category = StaffNotificationCategory.LabResult,
            Urgency = NotificationUrgency.Urgent,
            IsRead = false,
            CreatedAt = DateTime.UtcNow
        };

        var generalBroadcast = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = null,
            RecipientRole = "",
            Title = "All-Staff Announcement",
            Body = "Clinic hours updated",
            Category = StaffNotificationCategory.System,
            Urgency = NotificationUrgency.Routine,
            IsRead = false,
            CreatedAt = DateTime.UtcNow.AddMinutes(-2)
        };

        db.StaffNotifications.AddRange(doctorBroadcast, generalBroadcast);
        await db.SaveChangesAsync();

        var repo = new Repository<StaffNotification>(db, _sieveProcessor);
        var receiptRepo = new Repository<StaffNotificationReadReceipt>(db, _sieveProcessor);
        var uow = new UnitOfWork(db, _sieveProcessor, _productRepo);

        // Doctor sees both doctor-targeted and general broadcasts
        var doctorResult = await new GetStaffNotificationsQueryHandler(repo, doctorContext, receiptRepo)
            .Handle(new GetStaffNotificationsQuery(), CancellationToken.None);
        doctorResult.UnreadCount.Should().Be(2);
        doctorResult.Items.Select(i => i.Id).Should().BeEquivalentTo(new[] { doctorBroadcast.Id, generalBroadcast.Id });

        // Receptionist only sees general broadcast, never doctor-only broadcast
        var receptionistResult = await new GetStaffNotificationsQueryHandler(repo, receptionistContext, receiptRepo)
            .Handle(new GetStaffNotificationsQuery(), CancellationToken.None);
        receptionistResult.UnreadCount.Should().Be(1);
        receptionistResult.Items.Should().ContainSingle(i => i.Id == generalBroadcast.Id);

        // Receptionist cannot mark doctor-only broadcast as read
        var markResult = await new MarkStaffNotificationReadCommandHandler(repo, receptionistContext, uow, receiptRepo)
            .Handle(new MarkStaffNotificationReadCommand(doctorBroadcast.Id), CancellationToken.None);
        markResult.Should().BeFalse();
        (await db.StaffNotificationReadReceipts.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task DirectAndBroadcastNotifications_RemainStrictlyClinicIsolated()
    {
        var dbName = Guid.NewGuid().ToString();
        var clinicBId = Guid.NewGuid();
        var clinicAContext = CreateClinicContext(clinicId: _clinicId, staffId: _staffId, staffRole: "Doctor");
        var clinicBContext = CreateClinicContext(clinicId: clinicBId, staffId: _staffId, staffRole: "Doctor");

        var clinicADirect = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            RecipientStaffId = _staffId,
            Title = "Clinic A Direct",
            Body = "For Clinic A staff",
            Category = StaffNotificationCategory.Appointment,
            Urgency = NotificationUrgency.Routine,
            IsRead = false,
            CreatedAt = DateTime.UtcNow
        };

        var clinicBDirect = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = clinicBId,
            TenantId = _tenantId,
            RecipientStaffId = _staffId,
            Title = "Clinic B Direct",
            Body = "For Clinic B staff",
            Category = StaffNotificationCategory.Appointment,
            Urgency = NotificationUrgency.Stat,
            IsRead = false,
            CreatedAt = DateTime.UtcNow
        };

        var clinicBBroadcast = new StaffNotification
        {
            Id = Guid.NewGuid(),
            ClinicId = clinicBId,
            TenantId = _tenantId,
            RecipientStaffId = null,
            Title = "Clinic B Broadcast",
            Body = "For Clinic B only",
            Category = StaffNotificationCategory.System,
            Urgency = NotificationUrgency.Stat,
            IsRead = false,
            CreatedAt = DateTime.UtcNow
        };

        using (var seedDb = CreateInMemoryDbContext(dbName, clinicAContext))
        {
            seedDb.StaffNotifications.AddRange(clinicADirect, clinicBDirect, clinicBBroadcast);
            await seedDb.SaveChangesAsync();
        }

        using var dbA = CreateInMemoryDbContext(dbName, clinicAContext);
        var repoA = new Repository<StaffNotification>(dbA, _sieveProcessor);
        var receiptRepoA = new Repository<StaffNotificationReadReceipt>(dbA, _sieveProcessor);
        var uowA = new UnitOfWork(dbA, _sieveProcessor, _productRepo);

        // Clinic A query must NEVER see Clinic B direct or broadcast alerts
        var queryResultA = await new GetStaffNotificationsQueryHandler(repoA, clinicAContext, receiptRepoA)
            .Handle(new GetStaffNotificationsQuery(), CancellationToken.None);
        queryResultA.UnreadCount.Should().Be(1);
        queryResultA.HasStatAlert.Should().BeFalse();
        queryResultA.Items.Should().ContainSingle(i => i.Id == clinicADirect.Id);

        // Clinic A cannot mark Clinic B notifications read
        var markHandlerA = new MarkStaffNotificationReadCommandHandler(repoA, clinicAContext, uowA, receiptRepoA);
        (await markHandlerA.Handle(new MarkStaffNotificationReadCommand(clinicBDirect.Id), CancellationToken.None)).Should().BeFalse();
        (await markHandlerA.Handle(new MarkStaffNotificationReadCommand(clinicBBroadcast.Id), CancellationToken.None)).Should().BeFalse();

        // Direct notification in Clinic A marks IsRead directly without inserting a broadcast read receipt
        (await markHandlerA.Handle(new MarkStaffNotificationReadCommand(clinicADirect.Id), CancellationToken.None)).Should().BeTrue();
        var updatedDirect = await dbA.StaffNotifications.FindAsync(clinicADirect.Id);
        updatedDirect!.IsRead.Should().BeTrue();
        updatedDirect.ReadAt.Should().NotBeNull();
        (await dbA.StaffNotificationReadReceipts.IgnoreQueryFilters().CountAsync()).Should().Be(0);

        // Clinic B notifications remain completely untouched
        using var dbB = CreateInMemoryDbContext(dbName, clinicBContext);
        var repoB = new Repository<StaffNotification>(dbB, _sieveProcessor);
        var receiptRepoB = new Repository<StaffNotificationReadReceipt>(dbB, _sieveProcessor);
        var queryResultB = await new GetStaffNotificationsQueryHandler(repoB, clinicBContext, receiptRepoB)
            .Handle(new GetStaffNotificationsQuery(), CancellationToken.None);
        queryResultB.UnreadCount.Should().Be(2);
        queryResultB.HasStatAlert.Should().BeTrue();
    }

    [Fact]
    public async Task NotificationRetentionCleanupBackgroundService_PurgesExpiredReadNotifications_AndRespectsRetentionPolicy()
    {
        var dbName = Guid.NewGuid().ToString();
        var services = new ServiceCollection();

        var clinic1Id = Guid.NewGuid();
        var clinic2Id = Guid.NewGuid(); // Indefinite retention (0 days)
        var clinic3Id = Guid.NewGuid();

        services.AddScoped<ApplicationDbContext>(_ =>
        {
            var clinicContext = Substitute.For<IClinicContext>();
            clinicContext.ClinicId.Returns(clinic1Id);
            clinicContext.TenantId.Returns(_tenantId);

            var config = new ConfigurationBuilder()
                .AddInMemoryCollection(new[] { new KeyValuePair<string, string?>("DbSchema", "public") })
                .Build();

            var options = new DbContextOptionsBuilder<ApplicationDbContext>()
                .UseInMemoryDatabase(databaseName: dbName)
                .Options;

            return new ApplicationDbContext(options, config, clinicContext);
        });

        var serviceProvider = services.BuildServiceProvider();

        var expiredBroadcastId = Guid.NewGuid();
        var recentBroadcastId = Guid.NewGuid();

        using (var setupScope = serviceProvider.CreateScope())
        {
            var db = setupScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();

            // Setup Clinic Settings
            db.Settings.AddRange(
                new FacilitySettings
                {
                    ClinicId = clinic1Id,
                    TenantId = _tenantId,
                    ClinicName = "Clinic 1 - 14 Days Retention",
                    StaffNotificationRetentionDays = 14,
                    IsDeleted = false
                },
                new FacilitySettings
                {
                    ClinicId = clinic2Id,
                    TenantId = _tenantId,
                    ClinicName = "Clinic 2 - Indefinite Retention",
                    StaffNotificationRetentionDays = 0, // 0 = Keep indefinitely
                    IsDeleted = false
                },
                new FacilitySettings
                {
                    ClinicId = clinic3Id,
                    TenantId = _tenantId,
                    ClinicName = "Clinic 3 - 7 Days Retention",
                    StaffNotificationRetentionDays = 7,
                    IsDeleted = false
                }
            );

            // Clinic 1 Direct Notifications:
            // Expired direct: Read 20 days ago (threshold 14) -> should be purged
            db.StaffNotifications.Add(new StaffNotification
            {
                Id = Guid.NewGuid(),
                ClinicId = clinic1Id,
                TenantId = _tenantId,
                RecipientStaffId = _staffId,
                Title = "Old read alert",
                Body = "Read 20 days ago",
                Category = StaffNotificationCategory.LabResult,
                Urgency = NotificationUrgency.Routine,
                IsRead = true,
                ReadAt = DateTime.UtcNow.AddDays(-20),
                IsDeleted = false,
                CreatedAt = DateTime.UtcNow.AddDays(-21)
            });

            // Active direct: Read 5 days ago (threshold 14) -> should NOT be purged
            db.StaffNotifications.Add(new StaffNotification
            {
                Id = Guid.NewGuid(),
                ClinicId = clinic1Id,
                TenantId = _tenantId,
                RecipientStaffId = _staffId,
                Title = "Recent read alert",
                Body = "Read 5 days ago",
                Category = StaffNotificationCategory.LabResult,
                Urgency = NotificationUrgency.Routine,
                IsRead = true,
                ReadAt = DateTime.UtcNow.AddDays(-5),
                IsDeleted = false,
                CreatedAt = DateTime.UtcNow.AddDays(-6)
            });

            // Active direct: Unread created 30 days ago -> should NEVER be purged because unread
            db.StaffNotifications.Add(new StaffNotification
            {
                Id = Guid.NewGuid(),
                ClinicId = clinic1Id,
                TenantId = _tenantId,
                RecipientStaffId = _staffId,
                Title = "Old unread alert",
                Body = "Still unread",
                Category = StaffNotificationCategory.LabResult,
                Urgency = NotificationUrgency.Stat,
                IsRead = false,
                IsDeleted = false,
                CreatedAt = DateTime.UtcNow.AddDays(-30)
            });

            // Clinic 1 Broadcasts:
            // Expired broadcast: Created 20 days ago (threshold 14) -> should be purged along with its read receipts
            db.StaffNotifications.Add(new StaffNotification
            {
                Id = expiredBroadcastId,
                ClinicId = clinic1Id,
                TenantId = _tenantId,
                RecipientStaffId = null,
                Title = "Old broadcast alert",
                Body = "Created 20 days ago",
                Category = StaffNotificationCategory.System,
                Urgency = NotificationUrgency.Routine,
                IsRead = false,
                IsDeleted = false,
                CreatedAt = DateTime.UtcNow.AddDays(-20)
            });

            db.StaffNotificationReadReceipts.Add(new StaffNotificationReadReceipt
            {
                Id = Guid.NewGuid(),
                ClinicId = clinic1Id,
                TenantId = _tenantId,
                NotificationId = expiredBroadcastId,
                StaffId = _staffId,
                ReadAtUtc = DateTime.UtcNow.AddDays(-19),
                CreatedAt = DateTime.UtcNow.AddDays(-19),
                IsDeleted = false
            });

            // Recent broadcast: Created 3 days ago (threshold 14) -> should NOT be purged
            db.StaffNotifications.Add(new StaffNotification
            {
                Id = recentBroadcastId,
                ClinicId = clinic1Id,
                TenantId = _tenantId,
                RecipientStaffId = null,
                Title = "Recent broadcast alert",
                Body = "Created 3 days ago",
                Category = StaffNotificationCategory.System,
                Urgency = NotificationUrgency.Routine,
                IsRead = false,
                IsDeleted = false,
                CreatedAt = DateTime.UtcNow.AddDays(-3)
            });

            db.StaffNotificationReadReceipts.Add(new StaffNotificationReadReceipt
            {
                Id = Guid.NewGuid(),
                ClinicId = clinic1Id,
                TenantId = _tenantId,
                NotificationId = recentBroadcastId,
                StaffId = _staffId,
                ReadAtUtc = DateTime.UtcNow.AddDays(-2),
                CreatedAt = DateTime.UtcNow.AddDays(-2),
                IsDeleted = false
            });

            // Clinic 2 Notifications:
            // Indefinite retention: Read 100 days ago -> should NOT be purged
            db.StaffNotifications.Add(new StaffNotification
            {
                Id = Guid.NewGuid(),
                ClinicId = clinic2Id,
                TenantId = _tenantId,
                RecipientStaffId = _staffId,
                Title = "Very old read alert",
                Body = "Read 100 days ago",
                Category = StaffNotificationCategory.System,
                Urgency = NotificationUrgency.Routine,
                IsRead = true,
                ReadAt = DateTime.UtcNow.AddDays(-100),
                IsDeleted = false,
                CreatedAt = DateTime.UtcNow.AddDays(-105)
            });

            // Indefinite retention: Old broadcast 100 days ago -> should NOT be purged
            db.StaffNotifications.Add(new StaffNotification
            {
                Id = Guid.NewGuid(),
                ClinicId = clinic2Id,
                TenantId = _tenantId,
                RecipientStaffId = null,
                Title = "Very old indefinite broadcast",
                Body = "Created 100 days ago",
                Category = StaffNotificationCategory.System,
                Urgency = NotificationUrgency.Routine,
                IsRead = false,
                IsDeleted = false,
                CreatedAt = DateTime.UtcNow.AddDays(-100)
            });

            // Clinic 3 Notifications:
            // Expired direct: Read 10 days ago (threshold 7) -> should be purged
            db.StaffNotifications.Add(new StaffNotification
            {
                Id = Guid.NewGuid(),
                ClinicId = clinic3Id,
                TenantId = _tenantId,
                RecipientStaffId = _staffId,
                Title = "Expired 10 days ago alert",
                Body = "Threshold is 7",
                Category = StaffNotificationCategory.Queue,
                Urgency = NotificationUrgency.Routine,
                IsRead = true,
                ReadAt = DateTime.UtcNow.AddDays(-10),
                IsDeleted = false,
                CreatedAt = DateTime.UtcNow.AddDays(-12)
            });

            await db.SaveChangesAsync();
        }

        var backgroundService = new NotificationRetentionCleanupBackgroundService(
            serviceProvider,
            NullLogger<NotificationRetentionCleanupBackgroundService>.Instance);

        // Act
        var purgedCount = await backgroundService.RunCleanupCycleAsync(CancellationToken.None);

        // Assert
        purgedCount.Should().Be(3); // 1 direct + 1 broadcast from Clinic 1, 1 direct from Clinic 3

        using (var verifyScope = serviceProvider.CreateScope())
        {
            var db = verifyScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();

            // All remaining active notifications
            var activeNotifications = await db.StaffNotifications
                .IgnoreQueryFilters()
                .Where(n => !n.IsDeleted)
                .ToListAsync();

            activeNotifications.Should().HaveCount(5);
            activeNotifications.Should().Contain(n => n.ClinicId == clinic1Id && n.IsRead && n.Title == "Recent read alert");
            activeNotifications.Should().Contain(n => n.ClinicId == clinic1Id && !n.IsRead && n.Title == "Old unread alert");
            activeNotifications.Should().Contain(n => n.ClinicId == clinic1Id && n.Id == recentBroadcastId);
            activeNotifications.Should().Contain(n => n.ClinicId == clinic2Id && n.IsRead && n.Title == "Very old read alert");
            activeNotifications.Should().Contain(n => n.ClinicId == clinic2Id && n.Title == "Very old indefinite broadcast");

            // Verify soft-deletion metadata on purged notifications
            var softDeleted = await db.StaffNotifications
                .IgnoreQueryFilters()
                .Where(n => n.IsDeleted)
                .ToListAsync();

            softDeleted.Should().HaveCount(3);
            softDeleted.Should().Contain(n => n.Id == expiredBroadcastId);
            softDeleted.Should().OnlyContain(n => n.DeletedBy == "NotificationRetentionCleanupWorker" && n.DeletedAt != null);

            // Verify receipts for expired broadcast were also soft-deleted while recent receipt stayed active
            var activeReceipts = await db.StaffNotificationReadReceipts
                .IgnoreQueryFilters()
                .Where(r => !r.IsDeleted)
                .ToListAsync();
            activeReceipts.Should().ContainSingle(r => r.NotificationId == recentBroadcastId);

            var deletedReceipts = await db.StaffNotificationReadReceipts
                .IgnoreQueryFilters()
                .Where(r => r.IsDeleted)
                .ToListAsync();
            deletedReceipts.Should().ContainSingle(r =>
                r.NotificationId == expiredBroadcastId &&
                r.DeletedBy == "NotificationRetentionCleanupWorker" &&
                r.DeletedAt != null);
        }
    }

    [Theory]
    [InlineData(AppointmentStatus.Pending, "Pending")]
    [InlineData(AppointmentStatus.Confirmed, "Confirmed")]
    [InlineData(AppointmentStatus.CheckedIn, "Checked In")]
    [InlineData(AppointmentStatus.InConsultation, "In Consultation")]
    [InlineData(AppointmentStatus.Completed, "Completed")]
    [InlineData(AppointmentStatus.Cancelled, "Cancelled")]
    [InlineData(AppointmentStatus.NoShow, "No-Show")]
    public void AppointmentNotificationDispatcher_FormatAppointmentStatus_ReturnsHumanReadableLabel(
        AppointmentStatus status,
        string expectedLabel)
    {
        AppointmentNotificationDispatcher.FormatAppointmentStatus(status).Should().Be(expectedLabel);
    }

    [Theory]
    [InlineData(AppointmentStatus.CheckedIn, "Checked In", "CheckedIn")]
    [InlineData(AppointmentStatus.InConsultation, "In Consultation", "InConsultation")]
    [InlineData(AppointmentStatus.NoShow, "No-Show", "NoShow")]
    public async Task AppointmentNotificationDispatcher_OverdueStaffNotification_UsesHumanizedStatusLabel(
        AppointmentStatus status,
        string expectedHumanized,
        string disallowedRawEnum)
    {
        var dbName = Guid.NewGuid().ToString();
        using var db = CreateInMemoryDbContext(dbName);

        var patientRepo = new Repository<Patient>(db, _sieveProcessor);
        var settingsRepo = new Repository<FacilitySettings>(db, _sieveProcessor);
        var notificationRepo = new Repository<StaffNotification>(db, _sieveProcessor);
        var publisher = Substitute.For<IInteropPublisher>();

        db.Settings.Add(new FacilitySettings
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            ClinicName = "Humanized Clinic",
            TimeZoneId = "Asia/Manila",
            EnableStaffAppointmentNotifications = true,
            EnableStaffOverdueAlerts = true
        });
        await db.SaveChangesAsync();

        var doctorId = Guid.NewGuid();
        var appointment = new Appointment
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            PatientId = Guid.NewGuid(),
            PatientName = "Juan Dela Cruz",
            DoctorId = doctorId,
            ScheduledAt = new DateTime(2026, 12, 1, 2, 0, 0, DateTimeKind.Utc),
            Status = status
        };

        var dispatcher = new AppointmentNotificationDispatcher(
            patientRepo,
            settingsRepo,
            notificationRepo,
            publisher,
            NullLogger<AppointmentNotificationDispatcher>.Instance);

        await dispatcher.DispatchStaffNotificationAsync(
            appointment,
            AppointmentNotificationDispatcher.StaffEventOverdue,
            CancellationToken.None);
        await db.SaveChangesAsync();

        var created = await db.StaffNotifications.FirstOrDefaultAsync(n => n.RecipientStaffId == doctorId);
        created.Should().NotBeNull();
        created!.Body.Should().Contain($"({expectedHumanized})");
        created.Body.Should().NotContain($"({disallowedRawEnum})");
    }
}
