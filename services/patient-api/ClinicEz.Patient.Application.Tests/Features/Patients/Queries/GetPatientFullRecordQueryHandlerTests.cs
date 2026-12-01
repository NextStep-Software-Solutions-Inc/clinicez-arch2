using System.Reflection;
using System.Text.Json;
using ClinicEz.Patient.Application.Common.Constants;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Patients.Queries.GetPatientFullRecord;
using ClinicEz.Patient.Application.Features.Sync.Commands.PushSyncPayload;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Patient.Infrastructure.Persistence;
using ClinicEz.Patient.Infrastructure.Persistence.Repositories;
using ClinicEz.Patient.Infrastructure.Services.Jobs;
using ClinicEz.Shared.Exceptions;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;

namespace ClinicEz.Patient.Application.Tests.Features.Patients.Queries;

using Patient = ClinicEz.Patient.Domain.Entities.Patient;

public sealed class GetPatientFullRecordQueryHandlerTests
{
    private static ApplicationDbContext CreateInMemoryDbContext()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new ApplicationDbContext(options);
    }

    private static ISyncEntityProcessor CreateGovernmentIdSyncProcessor(ApplicationDbContext db)
    {
        var processorType = typeof(SyncPayloadProcessor).Assembly
            .GetType("ClinicEz.Patient.Infrastructure.Services.Jobs.Processors.PatientGovernmentIdSyncProcessor")
            ?? throw new InvalidOperationException("PatientGovernmentIdSyncProcessor type not found.");

        return (ISyncEntityProcessor)(Activator.CreateInstance(
            processorType,
            BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic,
            binder: null,
            args: [db],
            culture: null)
            ?? throw new InvalidOperationException("Failed to instantiate PatientGovernmentIdSyncProcessor."));
    }

    private static ISyncEntityProcessor CreateAddressSyncProcessor(ApplicationDbContext db)
    {
        var processorType = typeof(SyncPayloadProcessor).Assembly
            .GetType("ClinicEz.Patient.Infrastructure.Services.Jobs.Processors.PatientAddressSyncProcessor")
            ?? throw new InvalidOperationException("PatientAddressSyncProcessor type not found.");

        return (ISyncEntityProcessor)(Activator.CreateInstance(
            processorType,
            BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic,
            binder: null,
            args: [db],
            culture: null)
            ?? throw new InvalidOperationException("Failed to instantiate PatientAddressSyncProcessor."));
    }

    [Fact]
    public async Task Handle_WhenGovernmentIdsExist_PreservesPhilhealthCategoryAndSponsorDetails()
    {
        using var db = CreateInMemoryDbContext();
        var patientId = Guid.NewGuid();
        var philhealthId = Guid.NewGuid();
        var philhealthClientId = Guid.NewGuid();
        var sssId = Guid.NewGuid();
        var tinId = Guid.NewGuid();

        var patient = new Patient
        {
            Id = patientId,
            ClinicEzId = "CE-TEST-152",
            FirstName = "Marianne",
            LastName = "Dela Cruz",
            ConsentToShareInfo = true,
            GovernmentIds =
            [
                new PatientGovernmentId
                {
                    Id = philhealthId,
                    ClientId = philhealthClientId,
                    PatientId = patientId,
                    IdType = GovernmentIdType.PhilHealth,
                    IdNumber = "12-345678901-2",
                    PhilhealthCategory = "DD",
                    SponsorPin = "12-987654321-0",
                    SponsorLastName = "Dela Cruz",
                    SponsorFirstName = "Juan",
                    SponsorMiddleName = "Santos",
                    SponsorSuffix = "Jr.",
                    SponsorDob = new DateOnly(1980, 5, 15),
                    SponsorRelationship = "S",
                    UpdatedAt = new DateTime(2026, 11, 10, 8, 0, 0, DateTimeKind.Utc),
                },
                new PatientGovernmentId
                {
                    Id = sssId,
                    ClientId = Guid.NewGuid(),
                    PatientId = patientId,
                    IdType = GovernmentIdType.SSS,
                    IdNumber = "34-1234567-8",
                },
                new PatientGovernmentId
                {
                    Id = tinId,
                    ClientId = Guid.NewGuid(),
                    PatientId = patientId,
                    IdType = GovernmentIdType.TIN,
                    IdNumber = "123-456-789-000",
                },
                new PatientGovernmentId
                {
                    Id = Guid.NewGuid(),
                    ClientId = Guid.NewGuid(),
                    PatientId = patientId,
                    IdType = GovernmentIdType.GSIS,
                    IdNumber = "99-999999999-9",
                    IsDeleted = true,
                },
            ],
        };

        await db.Patients.AddAsync(patient);
        await db.SaveChangesAsync();

        var handler = new GetPatientFullRecordQueryHandler(new PatientRepository(db));

        var result = await handler.Handle(new GetPatientFullRecordQuery(patientId), CancellationToken.None);

        result.GovernmentIds.Should().HaveCount(3);

        var phic = result.GovernmentIds.Single(g => g.IdType == "PhilHealth");
        phic.Id.Should().Be(philhealthId);
        phic.ClientId.Should().Be(philhealthClientId);
        phic.IdNumber.Should().Be("12-345678901-2");
        phic.PhilhealthCategory.Should().Be("DD");
        phic.SponsorPin.Should().Be("12-987654321-0");
        phic.SponsorLastName.Should().Be("Dela Cruz");
        phic.SponsorFirstName.Should().Be("Juan");
        phic.SponsorMiddleName.Should().Be("Santos");
        phic.SponsorSuffix.Should().Be("Jr.");
        phic.SponsorDob.Should().Be(new DateOnly(1980, 5, 15));
        phic.SponsorRelationship.Should().Be("S");

        result.GovernmentIds.Single(g => g.IdType == "SSS").IdNumber.Should().Be("34-1234567-8");
        result.GovernmentIds.Single(g => g.IdType == "TIN").IdNumber.Should().Be("123-456-789-000");
        result.GovernmentIds.Should().NotContain(g => g.IdType == "GSIS");
    }

    [Fact]
    public async Task Handle_AfterSyncProcessorAppliesGovernmentIds_FullRecordReturnsAllFields()
    {
        using var db = CreateInMemoryDbContext();
        var patientId = Guid.NewGuid();

        await db.Patients.AddAsync(new Patient
        {
            Id = patientId,
            ClinicEzId = "CE-SYNC-152",
            FirstName = "Marianne",
            LastName = "Dela Cruz",
            ConsentToShareInfo = true,
        });
        await db.SaveChangesAsync();

        var patientRepo = new PatientRepository(db);
        var syncLogRepo = new SyncLogRepository(db);
        var uow = new UnitOfWork(db);
        var notifications = Substitute.For<ISyncNotificationService>();
        var batchProcessor = new SyncPayloadProcessor(
            uow,
            notifications,
            [CreateGovernmentIdSyncProcessor(db)],
            NullLogger<SyncPayloadProcessor>.Instance);

        var pushHandler = new PushSyncPayloadCommandHandler(
            patientRepo,
            syncLogRepo,
            Substitute.For<IBackgroundJobEnqueuer>(),
            uow,
            batchProcessor);

        var now = DateTime.UtcNow;
        var phicClientId = Guid.NewGuid();
        var sssClientId = Guid.NewGuid();
        var tinClientId = Guid.NewGuid();

        var items = new[]
        {
            new SyncItemRequest(
                Guid.NewGuid(),
                SyncableEntityTypes.PatientGovernmentId,
                SyncOperation.Create,
                now,
                JsonSerializer.Serialize(new
                {
                    patientId,
                    idType = "PhilHealth",
                    idNumber = "12-555666777-8",
                    clientId = phicClientId,
                    updatedAt = now,
                    philhealthCategory = "DD",
                    sponsorPin = "12-111222333-4",
                    sponsorLastName = "Dela Cruz",
                    sponsorFirstName = "Roberto",
                    sponsorMiddleName = "M",
                    sponsorSuffix = "Sr.",
                    sponsorDob = "1978-03-22",
                    sponsorRelationship = "S",
                })),
            new SyncItemRequest(
                Guid.NewGuid(),
                SyncableEntityTypes.PatientGovernmentId,
                SyncOperation.Create,
                now,
                JsonSerializer.Serialize(new
                {
                    patientId,
                    idType = "SSS",
                    idNumber = "34-7654321-0",
                    clientId = sssClientId,
                    updatedAt = now,
                })),
            new SyncItemRequest(
                Guid.NewGuid(),
                SyncableEntityTypes.PatientGovernmentId,
                SyncOperation.Create,
                now,
                JsonSerializer.Serialize(new
                {
                    patientId,
                    idType = "TIN",
                    idNumber = "987-654-321-000",
                    clientId = tinClientId,
                    updatedAt = now,
                })),
        };

        var pushResult = await pushHandler.Handle(new PushSyncPayloadCommand(patientId, items), CancellationToken.None);
        pushResult.Applied.Should().Be(3);
        pushResult.Rejected.Should().Be(0);

        var fullRecordHandler = new GetPatientFullRecordQueryHandler(patientRepo);
        var fullRecord = await fullRecordHandler.Handle(new GetPatientFullRecordQuery(patientId), CancellationToken.None);

        var phic = fullRecord.GovernmentIds.Single(g => g.IdType == "PhilHealth");
        phic.IdNumber.Should().Be("12-555666777-8");
        phic.ClientId.Should().Be(phicClientId);
        phic.PhilhealthCategory.Should().Be("DD");
        phic.SponsorPin.Should().Be("12-111222333-4");
        phic.SponsorLastName.Should().Be("Dela Cruz");
        phic.SponsorFirstName.Should().Be("Roberto");
        phic.SponsorMiddleName.Should().Be("M");
        phic.SponsorSuffix.Should().Be("Sr.");
        phic.SponsorDob.Should().Be(new DateOnly(1978, 3, 22));
        phic.SponsorRelationship.Should().Be("S");

        fullRecord.GovernmentIds.Single(g => g.IdType == "SSS").IdNumber.Should().Be("34-7654321-0");
        fullRecord.GovernmentIds.Single(g => g.IdType == "TIN").IdNumber.Should().Be("987-654-321-000");
    }

    [Fact]
    public async Task Handle_WhenPatientDoesNotExist_ThrowsNotFoundException()
    {
        using var db = CreateInMemoryDbContext();
        var handler = new GetPatientFullRecordQueryHandler(new PatientRepository(db));

        Func<Task> act = () => handler.Handle(new GetPatientFullRecordQuery(Guid.NewGuid()), CancellationToken.None);

        await act.Should().ThrowAsync<NotFoundException>();
    }

    [Fact]
    public async Task AddressSync_EnforcesSingleSecondarySlot_CopiesPrimaryWhenSameAsPermanent_AndFullRecordPreservesPsgcFields()
    {
        using var db = CreateInMemoryDbContext();
        var patientId = Guid.NewGuid();

        await db.Patients.AddAsync(new Patient
        {
            Id = patientId,
            ClinicEzId = "CE-ADDR-321",
            FirstName = "Justine",
            LastName = "Mae",
            ConsentToShareInfo = true,
        });
        await db.SaveChangesAsync();

        var patientRepo = new PatientRepository(db);
        var syncLogRepo = new SyncLogRepository(db);
        var uow = new UnitOfWork(db);
        var notifications = Substitute.For<ISyncNotificationService>();
        var batchProcessor = new SyncPayloadProcessor(
            uow,
            notifications,
            [CreateAddressSyncProcessor(db)],
            NullLogger<SyncPayloadProcessor>.Instance);
        var pushHandler = new PushSyncPayloadCommandHandler(
            patientRepo,
            syncLogRepo,
            Substitute.For<IBackgroundJobEnqueuer>(),
            uow,
            batchProcessor);

        var t0 = DateTime.UtcNow;

        // 1. Offline batch: Primary + Secondary (Same as Permanent with empty incoming fields)
        var batch1 = new[]
        {
            new SyncItemRequest(
                Guid.NewGuid(),
                SyncableEntityTypes.PatientAddress,
                SyncOperation.Create,
                t0,
                JsonSerializer.Serialize(new
                {
                    patientId,
                    clientId = Guid.NewGuid(),
                    type = "primary",
                    isPrimary = true,
                    isSameAsPermanent = false,
                    houseStreet = "Unit 402, 123 Ayala Ave",
                    barangay = "Bel-Air",
                    cityMunicipality = "City of Makati",
                    region = "National Capital Region (NCR)",
                    zipCode = "1209",
                    regionPsgc = "1300000000",
                    cityMunicipalityPsgc = "1376020000",
                    barangayPsgc = "137602002",
                    regionName = "National Capital Region (NCR)",
                    cityMunicipalityName = "City of Makati",
                    barangayName = "Bel-Air",
                    updatedAt = t0,
                })),
            new SyncItemRequest(
                Guid.NewGuid(),
                SyncableEntityTypes.PatientAddress,
                SyncOperation.Create,
                t0.AddSeconds(1),
                JsonSerializer.Serialize(new
                {
                    patientId,
                    clientId = Guid.NewGuid(),
                    type = "secondary",
                    isPrimary = false,
                    isSameAsPermanent = true,
                    updatedAt = t0.AddSeconds(1),
                })),
        };

        var result1 = await pushHandler.Handle(new PushSyncPayloadCommand(patientId, batch1), CancellationToken.None);
        result1.Applied.Should().Be(2);
        result1.Rejected.Should().Be(0);

        var fullRecordHandler = new GetPatientFullRecordQueryHandler(patientRepo);
        var record1 = await fullRecordHandler.Handle(new GetPatientFullRecordQuery(patientId), CancellationToken.None);

        record1.Addresses.Should().HaveCount(2);
        var primaryDto = record1.Addresses.Single(a => a.IsPrimary);
        var secondaryDto = record1.Addresses.Single(a => !a.IsPrimary);

        // FullRecord must preserve all PSGC & IsSameAsPermanent fields
        primaryDto.RegionPsgc.Should().Be("1300000000");
        primaryDto.CityMunicipalityPsgc.Should().Be("1376020000");
        primaryDto.BarangayPsgc.Should().Be("137602002");
        primaryDto.IsSameAsPermanent.Should().BeFalse();

        secondaryDto.IsSameAsPermanent.Should().BeTrue();
        secondaryDto.RegionPsgc.Should().Be("1300000000");
        secondaryDto.CityMunicipalityPsgc.Should().Be("1376020000");
        secondaryDto.BarangayPsgc.Should().Be("137602002");
        secondaryDto.HouseStreet.Should().Be("Unit 402, 123 Ayala Ave");
        secondaryDto.ZipCode.Should().Be("1209");

        // 2. Creating another Secondary with a brand-new clientId MUST update the existing Secondary (no duplicates!)
        var t1 = t0.AddMinutes(1);
        var batch2 = new[]
        {
            new SyncItemRequest(
                Guid.NewGuid(),
                SyncableEntityTypes.PatientAddress,
                SyncOperation.Create,
                t1,
                JsonSerializer.Serialize(new
                {
                    patientId,
                    clientId = Guid.NewGuid(),
                    type = "secondary",
                    isPrimary = false,
                    isSameAsPermanent = false,
                    houseStreet = "Lot 8, Aguinaldo Hwy",
                    barangay = "Alapan I-A",
                    cityMunicipality = "City of Imus",
                    province = "Cavite",
                    region = "Region IV-A (CALABARZON)",
                    zipCode = "4103",
                    regionPsgc = "0400000000",
                    provincePsgc = "0421000000",
                    cityMunicipalityPsgc = "0421080000",
                    barangayPsgc = "042108001",
                    regionName = "Region IV-A (CALABARZON)",
                    provinceName = "Cavite",
                    cityMunicipalityName = "City of Imus",
                    barangayName = "Alapan I-A",
                    updatedAt = t1,
                })),
        };

        var result2 = await pushHandler.Handle(new PushSyncPayloadCommand(patientId, batch2), CancellationToken.None);
        result2.Applied.Should().Be(1);

        var record2 = await fullRecordHandler.Handle(new GetPatientFullRecordQuery(patientId), CancellationToken.None);
        record2.Addresses.Should().HaveCount(2);
        var updatedSecondary = record2.Addresses.Single(a => !a.IsPrimary);
        updatedSecondary.Id.Should().Be(secondaryDto.Id);
        updatedSecondary.IsSameAsPermanent.Should().BeFalse();
        updatedSecondary.CityMunicipality.Should().Be("City of Imus");
        updatedSecondary.ProvincePsgc.Should().Be("0421000000");

        // 3. Re-linking Secondary as SameAsPermanent & updating Primary propagates updated Primary fields to Secondary
        var t2 = t1.AddMinutes(1);
        var batch3 = new[]
        {
            new SyncItemRequest(
                Guid.NewGuid(),
                SyncableEntityTypes.PatientAddress,
                SyncOperation.Update,
                t2,
                JsonSerializer.Serialize(new
                {
                    patientId,
                    clientId = updatedSecondary.ClientId,
                    type = "secondary",
                    isPrimary = false,
                    isSameAsPermanent = true,
                    updatedAt = t2,
                }),
                updatedSecondary.Id),
            new SyncItemRequest(
                Guid.NewGuid(),
                SyncableEntityTypes.PatientAddress,
                SyncOperation.Update,
                t2.AddSeconds(2),
                JsonSerializer.Serialize(new
                {
                    patientId,
                    clientId = primaryDto.ClientId,
                    type = "primary",
                    isPrimary = true,
                    isSameAsPermanent = false,
                    houseStreet = "99 Bonifacio High St",
                    barangay = "Fort Bonifacio",
                    cityMunicipality = "City of Taguig",
                    region = "National Capital Region (NCR)",
                    zipCode = "1630",
                    regionPsgc = "1300000000",
                    cityMunicipalityPsgc = "1376070000",
                    barangayPsgc = "137607001",
                    regionName = "National Capital Region (NCR)",
                    cityMunicipalityName = "City of Taguig",
                    barangayName = "Fort Bonifacio",
                    updatedAt = t2.AddSeconds(2),
                }),
                primaryDto.Id),
        };

        var result3 = await pushHandler.Handle(new PushSyncPayloadCommand(patientId, batch3), CancellationToken.None);
        result3.Applied.Should().Be(2);

        var record3 = await fullRecordHandler.Handle(new GetPatientFullRecordQuery(patientId), CancellationToken.None);
        record3.Addresses.Should().HaveCount(2);
        var syncedSecondary = record3.Addresses.Single(a => !a.IsPrimary);
        syncedSecondary.IsSameAsPermanent.Should().BeTrue();
        syncedSecondary.HouseStreet.Should().Be("99 Bonifacio High St");
        syncedSecondary.CityMunicipality.Should().Be("City of Taguig");
        syncedSecondary.Province.Should().BeNull();
        syncedSecondary.ProvincePsgc.Should().BeNull();
    }

    [Fact]
    public async Task AddressSync_RejectsBlankAddressAndSameAsPermanentWithoutPrimary()
    {
        using var db = CreateInMemoryDbContext();
        var patientId = Guid.NewGuid();

        await db.Patients.AddAsync(new Patient
        {
            Id = patientId,
            ClinicEzId = "CE-BLANK-321",
            FirstName = "Blank",
            LastName = "Check",
            ConsentToShareInfo = true,
        });
        await db.SaveChangesAsync();

        var patientRepo = new PatientRepository(db);
        var syncLogRepo = new SyncLogRepository(db);
        var uow = new UnitOfWork(db);
        var batchProcessor = new SyncPayloadProcessor(
            uow,
            Substitute.For<ISyncNotificationService>(),
            [CreateAddressSyncProcessor(db)],
            NullLogger<SyncPayloadProcessor>.Instance);
        var pushHandler = new PushSyncPayloadCommandHandler(
            patientRepo,
            syncLogRepo,
            Substitute.For<IBackgroundJobEnqueuer>(),
            uow,
            batchProcessor);

        var now = DateTime.UtcNow;
        var items = new[]
        {
            new SyncItemRequest(
                Guid.NewGuid(),
                SyncableEntityTypes.PatientAddress,
                SyncOperation.Create,
                now,
                JsonSerializer.Serialize(new
                {
                    patientId,
                    clientId = Guid.NewGuid(),
                    type = "secondary",
                    isPrimary = false,
                    isSameAsPermanent = true,
                    updatedAt = now,
                })),
            new SyncItemRequest(
                Guid.NewGuid(),
                SyncableEntityTypes.PatientAddress,
                SyncOperation.Create,
                now.AddSeconds(1),
                JsonSerializer.Serialize(new
                {
                    patientId,
                    clientId = Guid.NewGuid(),
                    type = "primary",
                    isPrimary = true,
                    isSameAsPermanent = false,
                    houseStreet = "",
                    cityMunicipality = "",
                    updatedAt = now.AddSeconds(1),
                })),
        };

        var result = await pushHandler.Handle(new PushSyncPayloadCommand(patientId, items), CancellationToken.None);
        result.Applied.Should().Be(0);
        result.Rejected.Should().Be(2);

        (await db.PatientAddresses.Where(a => a.PatientId == patientId).ToListAsync()).Should().BeEmpty();
    }
}
