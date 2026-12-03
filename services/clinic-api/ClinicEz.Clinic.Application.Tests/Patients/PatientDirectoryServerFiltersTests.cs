using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Patients.Queries;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using FluentAssertions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Patients;

public class PatientDirectoryServerFiltersTests
{
    private readonly Guid _clinicId = Guid.NewGuid();
    private readonly string _tenantId = "tenant_patient_server_filters";
    private readonly IClinicContext _clinicContext;

    public PatientDirectoryServerFiltersTests()
    {
        _clinicContext = Substitute.For<IClinicContext>();
        _clinicContext.TenantId.Returns(_tenantId);
        _clinicContext.ClinicId.Returns(_clinicId);
        _clinicContext.StaffId.Returns(Guid.NewGuid());
    }

    private Patient CreatePatient(
        string code,
        string firstName,
        string lastName,
        DateOnly? dob,
        BiologicalSex sex,
        string? philHealth = null,
        string? seniorId = null,
        string? pwdId = null)
    {
        return new Patient
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = _tenantId,
            PatientCode = code,
            FirstName = firstName,
            LastName = lastName,
            DateOfBirth = dob,
            Sex = sex,
            ContactNumber = "09170000000",
            PhilHealthNumber = philHealth,
            SeniorCitizenId = seniorId,
            PwdId = pwdId,
        };
    }

    [Fact]
    public async Task GetClinicPatients_And_Counts_ShouldFilterServerSide_ByAgeRange_Sex_Coverage_QueueStatus_AndPaginate()
    {
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var queueRepo = TestDbHelper.CreateRepository<QueueItem>(context, sieve);
        var encounterRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);

        var today = new DateOnly(2026, 11, 27);

        var infant = CreatePatient("PAT-001", "Baby", "Alvarez", new DateOnly(2026, 7, 10), BiologicalSex.Male); // 4 mos -> age 0
        var toddler = CreatePatient("PAT-002", "Mia", "Bautista", new DateOnly(2025, 11, 27), BiologicalSex.Female); // exact 1 yr -> age 1
        var child = CreatePatient("PAT-003", "Lucas", "Castro", new DateOnly(2019, 8, 22), BiologicalSex.Female, pwdId: "PWD-003"); // age 7
        var adult = CreatePatient("PAT-004", "Rosa", "Dela Cruz", new DateOnly(1992, 5, 14), BiologicalSex.Female, philHealth: "12-121212121-7"); // age 34
        var seniorF = CreatePatient("PAT-005", "Elena", "Mendoza", new DateOnly(1962, 6, 10), BiologicalSex.Female, seniorId: "SC-005", philHealth: "12-987654321-0"); // age 64
        var seniorM = CreatePatient("PAT-006", "Roberto", "Reyes", new DateOnly(1959, 3, 15), BiologicalSex.Male, seniorId: "SC-006"); // age 67
        var centenarian = CreatePatient("PAT-007", "Lola", "Santos", new DateOnly(1920, 1, 10), BiologicalSex.Female, seniorId: "SC-106"); // age 106

        context.Patients.AddRange(infant, toddler, child, adult, seniorF, seniorM, centenarian);

        // Active queue ticket for adult & seniorF; completed ticket for seniorM
        context.QueueItems.AddRange(
            new QueueItem
            {
                Id = Guid.NewGuid(),
                ClinicId = _clinicId,
                TenantId = _tenantId,
                QueueNumber = "Q-001",
                SequenceNumber = 1,
                QueueDate = today,
                PatientId = adult.Id,
                PatientName = "Rosa Dela Cruz",
                Status = QueueStatus.Waiting
            },
            new QueueItem
            {
                Id = Guid.NewGuid(),
                ClinicId = _clinicId,
                TenantId = _tenantId,
                QueueNumber = "SQ-002",
                SequenceNumber = 2,
                QueueDate = today,
                PatientId = seniorF.Id,
                PatientName = "Elena Mendoza",
                Status = QueueStatus.Triaged
            },
            new QueueItem
            {
                Id = Guid.NewGuid(),
                ClinicId = _clinicId,
                TenantId = _tenantId,
                QueueNumber = "SQ-003",
                SequenceNumber = 3,
                QueueDate = today,
                PatientId = seniorM.Id,
                PatientName = "Roberto Reyes",
                Status = QueueStatus.Completed
            });

        await uow.SaveChangesAsync();

        var listHandler = new GetClinicPatientsQueryHandler(patientRepo, queueRepo, encounterRepo, invoiceRepo);
        var countsHandler = new GetClinicPatientCountsQueryHandler(patientRepo, queueRepo, encounterRepo, invoiceRepo);

        // 1. Infant (<1 yr): minAge=0, maxAge=0 includes 4-month-old and excludes 1-year-old
        var infants = await listHandler.Handle(new GetClinicPatientsQuery(
            QueueDate: today,
            MinAge: 0,
            MaxAge: 0), CancellationToken.None);
        infants.Select(p => p.PatientCode).Should().Equal("PAT-001");

        // 2. Open-ended 100+ includes centenarian (age 106)
        var centenarians = await listHandler.Handle(new GetClinicPatientsQuery(
            QueueDate: today,
            MinAge: 100,
            MaxAge: null), CancellationToken.None);
        centenarians.Select(p => p.PatientCode).Should().Equal("PAT-007");

        // 3. Inverted age bounds normalize safely (45..25 -> 25..45)
        var adults = await listHandler.Handle(new GetClinicPatientsQuery(
            QueueDate: today,
            MinAge: 45,
            MaxAge: 25), CancellationToken.None);
        adults.Select(p => p.PatientCode).Should().Equal("PAT-004");

        // 4. Combined: Senior (60+) + Female + In queue -> only Elena Mendoza
        var seniorFemaleQueued = await listHandler.Handle(new GetClinicPatientsQuery(
            QueueDate: today,
            MinAge: 60,
            Sex: "Female",
            QueueStatus: "QUEUED"), CancellationToken.None);
        seniorFemaleQueued.Select(p => p.PatientCode).Should().Equal("PAT-005");

        var seniorFemaleQueuedCounts = await countsHandler.Handle(new GetClinicPatientCountsQuery(
            QueueDate: today,
            MinAge: 60,
            Sex: "Female",
            QueueStatus: "QUEUED"), CancellationToken.None);
        seniorFemaleQueuedCounts.All.Should().Be(1);
        seniorFemaleQueuedCounts.SeniorPwd.Should().Be(1);

        // 5. QueueStatus = NOT_QUEUED includes completed ticket patient (PAT-006) and excludes active (PAT-004, PAT-005)
        var notQueuedSeniors = await listHandler.Handle(new GetClinicPatientsQuery(
            QueueDate: today,
            MinAge: 60,
            QueueStatus: "NOT_QUEUED"), CancellationToken.None);
        notQueuedSeniors.Select(p => p.PatientCode).Should().BeEquivalentTo(new[] { "PAT-006", "PAT-007" });

        // 6. Coverage filters: PHILHEALTH, PWD_ID, SENIOR_ID
        var philHealth = await listHandler.Handle(new GetClinicPatientsQuery(
            QueueDate: today,
            Coverage: "PHILHEALTH"), CancellationToken.None);
        philHealth.Select(p => p.PatientCode).Should().BeEquivalentTo(new[] { "PAT-004", "PAT-005" });

        var pwd = await listHandler.Handle(new GetClinicPatientsQuery(
            QueueDate: today,
            Coverage: "PWD_ID"), CancellationToken.None);
        pwd.Select(p => p.PatientCode).Should().Equal("PAT-003");

        // 7. Pagination works cleanly with server-side Female filter (5 female patients -> page 1 of 2, page 2 of 2, page 3 of 1)
        var femaleCounts = await countsHandler.Handle(new GetClinicPatientCountsQuery(
            QueueDate: today,
            Sex: "Female"), CancellationToken.None);
        femaleCounts.All.Should().Be(5);

        var page1 = await listHandler.Handle(new GetClinicPatientsQuery(
            QueueDate: today,
            Sex: "Female",
            PageNumber: 1,
            PageSize: 2), CancellationToken.None);
        var page2 = await listHandler.Handle(new GetClinicPatientsQuery(
            QueueDate: today,
            Sex: "Female",
            PageNumber: 2,
            PageSize: 2), CancellationToken.None);
        var page3 = await listHandler.Handle(new GetClinicPatientsQuery(
            QueueDate: today,
            Sex: "Female",
            PageNumber: 3,
            PageSize: 2), CancellationToken.None);

        page1.Should().HaveCount(2);
        page2.Should().HaveCount(2);
        page3.Should().HaveCount(1);
        page1.Concat(page2).Concat(page3).Select(p => p.PatientCode).Distinct().Should().HaveCount(5);
    }
}
