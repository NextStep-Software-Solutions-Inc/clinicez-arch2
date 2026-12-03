using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Patients.Commands;
using ClinicEz.Clinic.Application.Features.Patients.Queries;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using FluentAssertions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Patients;

public sealed class UpdatePatientSocialHistoryCommandTests
{
    private readonly Guid _clinicId = Guid.NewGuid();
    private readonly string _tenantId = "tenant-test";
    private readonly Guid _staffId = Guid.NewGuid();
    private readonly IClinicContext _clinicContext;

    public UpdatePatientSocialHistoryCommandTests()
    {
        _clinicContext = Substitute.For<IClinicContext>();
        _clinicContext.ClinicId.Returns(_clinicId);
        _clinicContext.TenantId.Returns(_tenantId);
        _clinicContext.StaffId.Returns(_staffId);
    }

    private static Patient CreatePatient(Guid patientId, Guid clinicId, string tenantId) => new()
    {
        Id = patientId,
        TenantId = tenantId,
        ClinicId = clinicId,
        PatientCode = "PAT-2026-0352",
        FirstName = "Roberto",
        LastName = "Santos",
        ContactNumber = "09171234567",
        DateOfBirth = new DateOnly(1978, 4, 15)
    };

    [Fact]
    public async Task UpdateSocialHistory_PreservesDirectImportedPackYears_AndRawV1Status_OnUnrelatedEdit()
    {
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var socialRepo = TestDbHelper.CreateRepository<PatientSocialHistory>(context, sieve);

        var patientId = Guid.NewGuid();
        await patientRepo.AddAsync(CreatePatient(patientId, _clinicId, _tenantId));
        await socialRepo.AddAsync(new PatientSocialHistory
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            IsSmoker = true,
            SmokingStatus = "CURRENT",
            SmokingPackYears = 5m,
            IsAlcoholDrinker = false,
            AlcoholStatus = "NO",
            CreatedAt = DateTime.UtcNow.AddDays(-1),
            CreatedBy = "v1-sync"
        });
        await uow.SaveChangesAsync();

        var handler = new UpdatePatientSocialHistoryCommandHandler(patientRepo, socialRepo, uow, _clinicContext);

        // Simulate unrelated Remarks update with SmokingPackYears = 5 preserved and null PacksPerDay/YearsSmoking
        var updated = await handler.Handle(new UpdatePatientSocialHistoryCommand(
            PatientId: patientId,
            IsSmoker: true,
            PacksPerDay: null,
            CigarettesPerDay: null,
            YearsSmoking: null,
            SmokingPackYears: 5m,
            SmokingStoppedDate: null,
            IsAlcoholDrinker: false,
            Remarks: "Counselled on cessation",
            SmokingStatus: "current",
            AlcoholStatus: "never"), CancellationToken.None);

        updated.SmokingPackYears.Should().Be(5m);
        updated.SmokingStatus.Should().Be("CURRENT", "Unchanged tri-state preserves raw v1 status to avoid false V2_MODIFIED sync conflicts");
        updated.AlcoholStatus.Should().Be("NO");
        updated.Remarks.Should().Be("Counselled on cessation");

        var reloaded = await new GetPatientSocialHistoryQueryHandler(socialRepo)
            .Handle(new GetPatientSocialHistoryQuery(patientId), CancellationToken.None);
        reloaded.Should().NotBeNull();
        reloaded!.SmokingPackYears.Should().Be(5m);
    }

    [Fact]
    public async Task UpdateSocialHistory_RecalculatesPackYears_AndRetainsPriorPacksPerDay_ForFormerSmoker()
    {
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var socialRepo = TestDbHelper.CreateRepository<PatientSocialHistory>(context, sieve);

        var patientId = Guid.NewGuid();
        await patientRepo.AddAsync(CreatePatient(patientId, _clinicId, _tenantId));
        await uow.SaveChangesAsync();

        var handler = new UpdatePatientSocialHistoryCommandHandler(patientRepo, socialRepo, uow, _clinicContext);

        var result = await handler.Handle(new UpdatePatientSocialHistoryCommand(
            PatientId: patientId,
            IsSmoker: false,
            PacksPerDay: 1.5m,
            CigarettesPerDay: 30,
            YearsSmoking: 8,
            SmokingPackYears: null,
            SmokingStoppedDate: new DateOnly(2024, 6, 1),
            SmokingStatus: "quit"), CancellationToken.None);

        result.IsSmoker.Should().BeFalse();
        result.SmokingStatus.Should().Be("quit");
        result.PacksPerDay.Should().Be(1.5m);
        result.YearsSmoking.Should().Be(8);
        result.SmokingPackYears.Should().Be(12m);
    }

    [Fact]
    public async Task UpdateSocialHistory_SwitchingToNever_UpdatesV1StatusAndClearsAllSmokingMetrics()
    {
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var socialRepo = TestDbHelper.CreateRepository<PatientSocialHistory>(context, sieve);

        var patientId = Guid.NewGuid();
        await patientRepo.AddAsync(CreatePatient(patientId, _clinicId, _tenantId));
        await socialRepo.AddAsync(new PatientSocialHistory
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            IsSmoker = true,
            SmokingStatus = "CURRENT",
            SmokingPackYears = 5m,
            CreatedAt = DateTime.UtcNow.AddDays(-1),
            CreatedBy = "v1-sync"
        });
        await uow.SaveChangesAsync();

        var handler = new UpdatePatientSocialHistoryCommandHandler(patientRepo, socialRepo, uow, _clinicContext);

        // Even if stale smoking metrics are passed alongside SmokingStatus = "never", all must be cleared
        var updated = await handler.Handle(new UpdatePatientSocialHistoryCommand(
            PatientId: patientId,
            IsSmoker: false,
            PacksPerDay: 1m,
            CigarettesPerDay: 20,
            YearsSmoking: 5,
            SmokingPackYears: 5m,
            SmokingStoppedDate: new DateOnly(2025, 1, 1),
            SmokingStatus: "never"), CancellationToken.None);

        updated.IsSmoker.Should().BeFalse();
        updated.SmokingStatus.Should().Be("never");
        updated.PacksPerDay.Should().BeNull();
        updated.CigarettesPerDay.Should().BeNull();
        updated.YearsSmoking.Should().BeNull();
        updated.SmokingPackYears.Should().BeNull();
        updated.SmokingStoppedDate.Should().BeNull();
    }

    [Theory]
    [InlineData(-0.1, false)]
    [InlineData(0, true)]
    [InlineData(5, true)]
    [InlineData(999.99, true)]
    [InlineData(1000.0, false)]
    public void Validator_EnforcesSmokingPackYearsRange(double packYears, bool expectedValid)
    {
        var validator = new UpdatePatientSocialHistoryCommandValidator();
        var result = validator.Validate(new UpdatePatientSocialHistoryCommand(
            PatientId: Guid.NewGuid(),
            IsSmoker: true,
            SmokingPackYears: (decimal)packYears,
            SmokingStatus: "current"));

        result.IsValid.Should().Be(expectedValid);
    }
}
