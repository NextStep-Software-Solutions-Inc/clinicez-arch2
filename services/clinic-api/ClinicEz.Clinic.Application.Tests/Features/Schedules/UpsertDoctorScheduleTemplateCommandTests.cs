using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Schedules.Commands;
using ClinicEz.Clinic.Application.Features.Schedules.DTOs;
using ClinicEz.Clinic.Application.Features.Schedules.Queries;
using ClinicEz.Clinic.Application.Features.Schedules.Services;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Persistence.Interceptors;
using FluentAssertions;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using NSubstitute;
using Sieve.Services;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Schedules;

public sealed class UpsertDoctorScheduleTemplateCommandTests
{
    private const string TenantId = "tenant-issue-325";
    private readonly Guid _clinicId = Guid.NewGuid();
    private readonly Guid _doctorId = Guid.NewGuid();
    private readonly IClinicContext _clinicContext;

    public UpsertDoctorScheduleTemplateCommandTests()
    {
        _clinicContext = Substitute.For<IClinicContext>();
        _clinicContext.ClinicId.Returns(_clinicId);
        _clinicContext.TenantId.Returns(TenantId);
    }

    private async Task<(
        SqliteConnection Connection,
        ApplicationDbContext Db,
        UnitOfWork Uow,
        ISieveProcessor Sieve,
        UpsertDoctorScheduleTemplateCommandHandler Handler,
        GetDoctorScheduleTemplatesQueryHandler QueryHandler,
        SlotAvailabilityService AvailabilityService)> CreateRelationalHarnessAsync()
    {
        var connection = new SqliteConnection("DataSource=:memory:");
        await connection.OpenAsync();

        await using (var pragmaCmd = connection.CreateCommand())
        {
            pragmaCmd.CommandText = "PRAGMA foreign_keys = ON;";
            await pragmaCmd.ExecuteNonQueryAsync();
        }

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new[]
            {
                new KeyValuePair<string, string?>("DbSchema", "public")
            })
            .Build();

        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseSqlite(connection)
            .AddInterceptors(
                new SoftDeleteSaveChangesInterceptor(),
                new ClinicPortalProjectionInterceptor(),
                new DomainEventDispatchSaveChangesInterceptor(Substitute.For<IServiceProvider>()))
            .Options;

        var db = new ApplicationDbContext(options, config, _clinicContext);
        await db.Database.EnsureCreatedAsync();

        var sieve = Substitute.For<ISieveProcessor>();
        var productRepo = Substitute.For<IProductRepository>();
        var uow = new UnitOfWork(db, sieve, productRepo);

        var templateRepo = TestDbHelper.CreateRepository<DoctorScheduleTemplate>(db, sieve);
        var breakRepo = TestDbHelper.CreateRepository<DoctorBreakTime>(db, sieve);
        var staffRepo = TestDbHelper.CreateRepository<StaffMember>(db, sieve);
        var leaveRepo = TestDbHelper.CreateRepository<DoctorLeave>(db, sieve);
        var overrideRepo = TestDbHelper.CreateRepository<DoctorScheduleOverride>(db, sieve);
        var appointmentRepo = TestDbHelper.CreateRepository<Appointment>(db, sieve);

        var handler = new UpsertDoctorScheduleTemplateCommandHandler(
            templateRepo,
            breakRepo,
            staffRepo,
            uow,
            _clinicContext);

        var queryHandler = new GetDoctorScheduleTemplatesQueryHandler(templateRepo, _clinicContext);
        var availabilityService = new SlotAvailabilityService(
            templateRepo,
            leaveRepo,
            overrideRepo,
            appointmentRepo,
            staffRepo);

        return (connection, db, uow, sieve, handler, queryHandler, availabilityService);
    }

    private static DateOnly GetNextMonday()
    {
        var date = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(7));
        while (date.DayOfWeek != DayOfWeek.Monday)
        {
            date = date.AddDays(1);
        }

        return date;
    }

    [Fact]
    public async Task Handle_NewTemplateWithBreaks_PersistsTemplateAndBreaksWithTenantAndClinicScope()
    {
        var (connection, db, _, _, handler, queryHandler, _) = await CreateRelationalHarnessAsync();
        await using var _ = connection;
        await using var __ = db;

        var saved = await handler.Handle(new UpsertDoctorScheduleTemplateCommand(
            DoctorId: _doctorId,
            DoctorName: "Dr. Lovely Jean Maureal",
            DayOfWeek: DayOfWeek.Monday,
            StartTime: new TimeOnly(8, 0),
            EndTime: new TimeOnly(17, 0),
            SlotDurationMinutes: 30,
            Breaks: new List<DoctorBreakTimeDto>
            {
                new(null, "Lunch Break", new TimeOnly(12, 0), new TimeOnly(13, 0))
            }), CancellationToken.None);

        saved.Breaks.Should().ContainSingle();
        saved.Breaks[0].Id.Should().NotBeNull();
        saved.Breaks[0].Id!.Value.Should().NotBe(Guid.Empty);
        saved.Breaks[0].Description.Should().Be("Lunch Break");
        saved.Breaks[0].StartTime.Should().Be(new TimeOnly(12, 0));
        saved.Breaks[0].EndTime.Should().Be(new TimeOnly(13, 0));

        db.ChangeTracker.Clear();

        var persistedBreak = await db.DoctorBreakTimes
            .IgnoreQueryFilters()
            .SingleAsync(b => b.TemplateId == saved.Id);

        persistedBreak.Id.Should().Be(saved.Breaks[0].Id!.Value);
        persistedBreak.TenantId.Should().Be(TenantId);
        persistedBreak.ClinicId.Should().Be(_clinicId);
        persistedBreak.IsDeleted.Should().BeFalse();

        var loadedTemplates = await queryHandler.Handle(new GetDoctorScheduleTemplatesQuery(_doctorId), CancellationToken.None);
        loadedTemplates.Should().ContainSingle();
        loadedTemplates[0].Breaks.Should().ContainSingle(b =>
            b.Description == "Lunch Break" &&
            b.StartTime == new TimeOnly(12, 0) &&
            b.EndTime == new TimeOnly(13, 0));
    }

    [Fact]
    public async Task Handle_ExistingTemplateWithoutBreaks_AddingBreak_PersistsWithoutConcurrencyConflict()
    {
        var (connection, db, _, _, handler, queryHandler, _) = await CreateRelationalHarnessAsync();
        await using var _ = connection;
        await using var __ = db;

        // 1. Save an initial Monday template with no breaks.
        var initial = await handler.Handle(new UpsertDoctorScheduleTemplateCommand(
            DoctorId: _doctorId,
            DoctorName: "Dr. Lovely Jean Maureal",
            DayOfWeek: DayOfWeek.Monday,
            StartTime: new TimeOnly(8, 0),
            EndTime: new TimeOnly(17, 0),
            SlotDurationMinutes: 30,
            Breaks: null), CancellationToken.None);

        initial.Breaks.Should().BeEmpty();

        // Simulate a subsequent HTTP request with a fresh ChangeTracker.
        db.ChangeTracker.Clear();

        // 2. Add Lunch Break (12:00-13:00) to the existing tracked template.
        var updated = await handler.Handle(new UpsertDoctorScheduleTemplateCommand(
            DoctorId: _doctorId,
            DoctorName: "Dr. Lovely Jean Maureal",
            DayOfWeek: DayOfWeek.Monday,
            StartTime: new TimeOnly(8, 0),
            EndTime: new TimeOnly(17, 0),
            SlotDurationMinutes: 30,
            Breaks: new List<DoctorBreakTimeDto>
            {
                new(null, "Lunch Break", new TimeOnly(12, 0), new TimeOnly(13, 0))
            }), CancellationToken.None);

        updated.Id.Should().Be(initial.Id);
        updated.Breaks.Should().ContainSingle(b =>
            b.Description == "Lunch Break" &&
            b.StartTime == new TimeOnly(12, 0) &&
            b.EndTime == new TimeOnly(13, 0));

        db.ChangeTracker.Clear();

        var persistedBreak = await db.DoctorBreakTimes
            .IgnoreQueryFilters()
            .SingleAsync(b => b.TemplateId == initial.Id);

        persistedBreak.TenantId.Should().Be(TenantId);
        persistedBreak.ClinicId.Should().Be(_clinicId);
        persistedBreak.IsDeleted.Should().BeFalse();

        var loadedTemplates = await queryHandler.Handle(new GetDoctorScheduleTemplatesQuery(_doctorId), CancellationToken.None);
        loadedTemplates.Should().ContainSingle();
        loadedTemplates[0].Breaks.Should().ContainSingle(b =>
            b.Description == "Lunch Break" &&
            b.StartTime == new TimeOnly(12, 0) &&
            b.EndTime == new TimeOnly(13, 0));
    }

    [Fact]
    public async Task Handle_ExistingTemplate_EditingAndReplacingBreaks_SoftDeletesOldBreaksAndInsertsNewBreaks()
    {
        var (connection, db, _, _, handler, queryHandler, _) = await CreateRelationalHarnessAsync();
        await using var _ = connection;
        await using var __ = db;

        var initial = await handler.Handle(new UpsertDoctorScheduleTemplateCommand(
            DoctorId: _doctorId,
            DoctorName: "Dr. Lovely Jean Maureal",
            DayOfWeek: DayOfWeek.Monday,
            StartTime: new TimeOnly(8, 0),
            EndTime: new TimeOnly(17, 0),
            SlotDurationMinutes: 30,
            Breaks: new List<DoctorBreakTimeDto>
            {
                new(null, "Lunch Break", new TimeOnly(12, 0), new TimeOnly(13, 0))
            }), CancellationToken.None);

        var originalBreakId = initial.Breaks.Single().Id!.Value;
        db.ChangeTracker.Clear();

        // Replace with two breaks in a subsequent request.
        var edited = await handler.Handle(new UpsertDoctorScheduleTemplateCommand(
            DoctorId: _doctorId,
            DoctorName: "Dr. Lovely Jean Maureal",
            DayOfWeek: DayOfWeek.Monday,
            StartTime: new TimeOnly(8, 0),
            EndTime: new TimeOnly(17, 0),
            SlotDurationMinutes: 30,
            Breaks: new List<DoctorBreakTimeDto>
            {
                new(null, "Morning Coffee", new TimeOnly(10, 0), new TimeOnly(10, 30)),
                new(null, "Afternoon Lunch", new TimeOnly(12, 30), new TimeOnly(13, 30))
            }), CancellationToken.None);

        edited.Breaks.Should().HaveCount(2);
        edited.Breaks.Select(b => b.Description).Should().BeEquivalentTo(["Morning Coffee", "Afternoon Lunch"]);

        // Perform another edit within the same DbContext to ensure already soft-deleted breaks remain untouched.
        var editedAgain = await handler.Handle(new UpsertDoctorScheduleTemplateCommand(
            DoctorId: _doctorId,
            DoctorName: "Dr. Lovely Jean Maureal",
            DayOfWeek: DayOfWeek.Monday,
            StartTime: new TimeOnly(8, 0),
            EndTime: new TimeOnly(17, 0),
            SlotDurationMinutes: 30,
            Breaks: new List<DoctorBreakTimeDto>
            {
                new(null, "Ward Rounds", new TimeOnly(14, 0), new TimeOnly(15, 0))
            }), CancellationToken.None);

        editedAgain.Breaks.Should().ContainSingle(b => b.Description == "Ward Rounds");

        db.ChangeTracker.Clear();

        var allBreaks = await db.DoctorBreakTimes
            .IgnoreQueryFilters()
            .Where(b => b.TemplateId == initial.Id)
            .ToListAsync();

        allBreaks.Should().HaveCount(4);
        allBreaks.Count(b => b.IsDeleted).Should().Be(3);
        allBreaks.Where(b => b.IsDeleted).Should().AllSatisfy(b =>
        {
            b.DeletedAt.Should().NotBeNull();
            b.DeletedBy.Should().Be("ClinicStaff");
        });
        allBreaks.Single(b => b.Id == originalBreakId).IsDeleted.Should().BeTrue();
        allBreaks.Single(b => !b.IsDeleted).Description.Should().Be("Ward Rounds");

        var loadedTemplates = await queryHandler.Handle(new GetDoctorScheduleTemplatesQuery(_doctorId), CancellationToken.None);
        loadedTemplates.Should().ContainSingle();
        loadedTemplates[0].Breaks.Should().ContainSingle(b =>
            b.Description == "Ward Rounds" &&
            b.StartTime == new TimeOnly(14, 0) &&
            b.EndTime == new TimeOnly(15, 0));
    }

    [Fact]
    public async Task Handle_ExistingTemplate_RemovingAllBreaks_SoftDeletesBreaksAndUpdatesSlotAvailability()
    {
        var (connection, db, _, _, handler, queryHandler, availabilityService) = await CreateRelationalHarnessAsync();
        await using var _ = connection;
        await using var __ = db;

        var targetMonday = GetNextMonday();

        var initial = await handler.Handle(new UpsertDoctorScheduleTemplateCommand(
            DoctorId: _doctorId,
            DoctorName: "Dr. Lovely Jean Maureal",
            DayOfWeek: DayOfWeek.Monday,
            StartTime: new TimeOnly(8, 0),
            EndTime: new TimeOnly(17, 0),
            SlotDurationMinutes: 30,
            EffectiveStartDate: targetMonday.AddDays(-7),
            Breaks: new List<DoctorBreakTimeDto>
            {
                new(null, "Lunch Break", new TimeOnly(12, 0), new TimeOnly(13, 0))
            }), CancellationToken.None);

        db.ChangeTracker.Clear();

        var availabilityWithBreak = await availabilityService.GetDoctorAvailabilityAsync(
            _clinicId,
            _doctorId,
            targetMonday);

        availabilityWithBreak.Slots
            .Where(s => s.StartTime >= new TimeOnly(12, 0) && s.StartTime < new TimeOnly(13, 0))
            .Should()
            .HaveCount(2)
            .And.AllSatisfy(s =>
            {
                s.Status.Should().Be("Break");
                s.IsAvailable.Should().BeFalse();
            });

        db.ChangeTracker.Clear();

        // Remove all breaks.
        var cleared = await handler.Handle(new UpsertDoctorScheduleTemplateCommand(
            DoctorId: _doctorId,
            DoctorName: "Dr. Lovely Jean Maureal",
            DayOfWeek: DayOfWeek.Monday,
            StartTime: new TimeOnly(8, 0),
            EndTime: new TimeOnly(17, 0),
            SlotDurationMinutes: 30,
            EffectiveStartDate: targetMonday.AddDays(-7),
            Breaks: new List<DoctorBreakTimeDto>()), CancellationToken.None);

        cleared.Id.Should().Be(initial.Id);
        cleared.Breaks.Should().BeEmpty();

        db.ChangeTracker.Clear();

        var loadedTemplates = await queryHandler.Handle(new GetDoctorScheduleTemplatesQuery(_doctorId), CancellationToken.None);
        loadedTemplates.Should().ContainSingle();
        loadedTemplates[0].Breaks.Should().BeEmpty();

        var storedBreak = await db.DoctorBreakTimes
            .IgnoreQueryFilters()
            .SingleAsync(b => b.TemplateId == initial.Id);
        storedBreak.IsDeleted.Should().BeTrue();
        storedBreak.DeletedAt.Should().NotBeNull();
        storedBreak.DeletedBy.Should().Be("ClinicStaff");

        var availabilityAfterRemoval = await availabilityService.GetDoctorAvailabilityAsync(
            _clinicId,
            _doctorId,
            targetMonday);

        availabilityAfterRemoval.Slots
            .Where(s => s.StartTime >= new TimeOnly(12, 0) && s.StartTime < new TimeOnly(13, 0))
            .Should()
            .HaveCount(2)
            .And.AllSatisfy(s =>
            {
                s.Status.Should().Be("Available");
                s.IsAvailable.Should().BeTrue();
            });
    }
}
