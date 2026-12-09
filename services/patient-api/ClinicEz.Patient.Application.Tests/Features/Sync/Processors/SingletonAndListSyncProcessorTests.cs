using System.Text.Json;
using ClinicEz.Patient.Application.Common.Constants;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Infrastructure.Persistence;
using ClinicEz.Patient.Infrastructure.Services.Jobs.Processors;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Patient.Application.Tests.Features.Sync.Processors;

public sealed class SingletonAndListSyncProcessorTests
{
    private static ApplicationDbContext CreateDb() =>
        new(new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options);

    private static SyncLog MakeLog(Guid patientId, string entityType, SyncOperation op, Guid? entityId, object payload) => new()
    {
        PatientId = patientId,
        EntityType = entityType,
        IdempotencyKey = Guid.NewGuid(),
        Operation = op,
        ClientTimestamp = DateTime.UtcNow,
        ServerTimestamp = DateTime.UtcNow,
        Status = SyncStatus.Pending,
        EntityId = entityId,
        PayloadJson = JsonSerializer.Serialize(payload),
    };

    private static async Task<Guid> SeedPatientAsync(ApplicationDbContext db)
    {
        var patient = new Domain.Entities.Patient
        {
            Id = Guid.NewGuid(),
            ClerkUserId = $"clerk_{Guid.NewGuid():N}",
            FirstName = "Ana",
            LastName = "Reyes",
        };
        db.Patients.Add(patient);
        await db.SaveChangesAsync();
        return patient.Id;
    }

    [Fact]
    public async Task AllSixSingletonProcessors_UpdateWithClientUuid_FallsBackToPatientIdWhenServerRowExists()
    {
        await using var db = CreateDb();
        var patientId = await SeedPatientAsync(db);
        var futureTs = DateTime.UtcNow.AddMinutes(5);

        var obs = new PatientObstetricProfile { Id = Guid.NewGuid(), PatientId = patientId, ClientId = Guid.NewGuid(), Gravida = 1 };
        var dv = new PatientDentalVision { Id = Guid.NewGuid(), PatientId = patientId, ClientId = Guid.NewGuid(), DentistName = "Old Dentist" };
        var occ = new PatientOccupation { Id = Guid.NewGuid(), PatientId = patientId, ClientId = Guid.NewGuid(), Occupation = "Old Job" };
        var sh = new PatientSocialHistory { Id = Guid.NewGuid(), PatientId = patientId, ClientId = Guid.NewGuid(), SmokingStatus = SmokingStatus.NeverSmoked };
        var mr = new PatientMaleReproductive { Id = Guid.NewGuid(), PatientId = patientId, ClientId = Guid.NewGuid(), HasVasectomy = false };
        var mh = new PatientMentalHealthProfile { Id = Guid.NewGuid(), PatientId = patientId, ClientId = Guid.NewGuid(), HasDiagnosis = false };

        db.AddRange(obs, dv, occ, sh, mr, mh);
        await db.SaveChangesAsync();

        var bogusClientEntityId = Guid.NewGuid();

        var obsLog = MakeLog(patientId, SyncableEntityTypes.PatientObstetricProfile, SyncOperation.Update, bogusClientEntityId,
            new { clientId = Guid.NewGuid(), patientId, gravida = 3, updatedAt = futureTs });
        var dvLog = MakeLog(patientId, SyncableEntityTypes.PatientDentalVision, SyncOperation.Update, bogusClientEntityId,
            new { clientId = Guid.NewGuid(), patientId, dentistName = "Dr. Santos", updatedAt = futureTs });
        var occLog = MakeLog(patientId, SyncableEntityTypes.PatientOccupation, SyncOperation.Update, bogusClientEntityId,
            new { clientId = Guid.NewGuid(), patientId, occupation = "Nurse", updatedAt = futureTs });
        var shLog = MakeLog(patientId, SyncableEntityTypes.PatientSocialHistory, SyncOperation.Update, bogusClientEntityId,
            new { clientId = Guid.NewGuid(), patientId, tobaccoStatus = "Former", updatedAt = futureTs });
        var mrLog = MakeLog(patientId, SyncableEntityTypes.PatientMaleReproductive, SyncOperation.Update, bogusClientEntityId,
            new { clientId = Guid.NewGuid(), patientId, hasVasectomy = true, updatedAt = futureTs });
        var mhLog = MakeLog(patientId, SyncableEntityTypes.PatientMentalHealthProfile, SyncOperation.Update, bogusClientEntityId,
            new { clientId = Guid.NewGuid(), patientId, hasPriorDiagnosis = true, providerName = "Dr. Cruz", updatedAt = futureTs });

        (await new PatientObstetricProfileSyncProcessor(db).ProcessAsync(obsLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await new PatientDentalVisionSyncProcessor(db).ProcessAsync(dvLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await new PatientOccupationSyncProcessor(db).ProcessAsync(occLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await new PatientSocialHistorySyncProcessor(db).ProcessAsync(shLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await new PatientMaleReproductiveSyncProcessor(db).ProcessAsync(mrLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await new PatientMentalHealthProfileSyncProcessor(db).ProcessAsync(mhLog, CancellationToken.None)).Applied.Should().BeTrue();

        await db.SaveChangesAsync();

        obsLog.EntityId.Should().Be(obs.Id);
        dvLog.EntityId.Should().Be(dv.Id);
        occLog.EntityId.Should().Be(occ.Id);
        shLog.EntityId.Should().Be(sh.Id);
        mrLog.EntityId.Should().Be(mr.Id);
        mhLog.EntityId.Should().Be(mh.Id);

        (await db.PatientObstetricProfiles.SingleAsync(x => x.PatientId == patientId)).Gravida.Should().Be(3);
        (await db.PatientDentalVisions.SingleAsync(x => x.PatientId == patientId)).DentistName.Should().Be("Dr. Santos");
        (await db.PatientOccupations.SingleAsync(x => x.PatientId == patientId)).Occupation.Should().Be("Nurse");
        (await db.PatientSocialHistories.SingleAsync(x => x.PatientId == patientId)).SmokingStatus.Should().Be(SmokingStatus.FormerSmoker);
        (await db.PatientMaleReproductives.SingleAsync(x => x.PatientId == patientId)).HasVasectomy.Should().BeTrue();
        (await db.PatientMentalHealthProfiles.SingleAsync(x => x.PatientId == patientId)).TherapistName.Should().Be("Dr. Cruz");
    }

    [Fact]
    public async Task AllSixSingletonProcessors_UpdateWhenServerRowMissing_UpsertsInsteadOfConflicting()
    {
        await using var db = CreateDb();
        var patientId = await SeedPatientAsync(db);
        var ts = DateTime.UtcNow;

        var obsLog = MakeLog(patientId, SyncableEntityTypes.PatientObstetricProfile, SyncOperation.Update, Guid.NewGuid(),
            new { clientId = Guid.NewGuid(), patientId, gravida = 2, updatedAt = ts });
        var dvLog = MakeLog(patientId, SyncableEntityTypes.PatientDentalVision, SyncOperation.Update, Guid.NewGuid(),
            new { clientId = Guid.NewGuid(), patientId, dentistName = "Dr. Lim", updatedAt = ts });
        var occLog = MakeLog(patientId, SyncableEntityTypes.PatientOccupation, SyncOperation.Update, Guid.NewGuid(),
            new { clientId = Guid.NewGuid(), patientId, occupation = "Teacher", updatedAt = ts });
        var shLog = MakeLog(patientId, SyncableEntityTypes.PatientSocialHistory, SyncOperation.Update, Guid.NewGuid(),
            new { clientId = Guid.NewGuid(), patientId, tobaccoStatus = "Never", updatedAt = ts });
        var mrLog = MakeLog(patientId, SyncableEntityTypes.PatientMaleReproductive, SyncOperation.Update, Guid.NewGuid(),
            new { clientId = Guid.NewGuid(), patientId, conditions = "None", updatedAt = ts });
        var mhLog = MakeLog(patientId, SyncableEntityTypes.PatientMentalHealthProfile, SyncOperation.Update, Guid.NewGuid(),
            new { clientId = Guid.NewGuid(), patientId, hasPriorDiagnosis = false, psychotherapyStatus = "None", updatedAt = ts });

        (await new PatientObstetricProfileSyncProcessor(db).ProcessAsync(obsLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await new PatientDentalVisionSyncProcessor(db).ProcessAsync(dvLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await new PatientOccupationSyncProcessor(db).ProcessAsync(occLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await new PatientSocialHistorySyncProcessor(db).ProcessAsync(shLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await new PatientMaleReproductiveSyncProcessor(db).ProcessAsync(mrLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await new PatientMentalHealthProfileSyncProcessor(db).ProcessAsync(mhLog, CancellationToken.None)).Applied.Should().BeTrue();

        await db.SaveChangesAsync();

        (await db.PatientObstetricProfiles.CountAsync(x => x.PatientId == patientId)).Should().Be(1);
        (await db.PatientDentalVisions.CountAsync(x => x.PatientId == patientId)).Should().Be(1);
        (await db.PatientOccupations.CountAsync(x => x.PatientId == patientId)).Should().Be(1);
        (await db.PatientSocialHistories.CountAsync(x => x.PatientId == patientId)).Should().Be(1);
        (await db.PatientMaleReproductives.CountAsync(x => x.PatientId == patientId)).Should().Be(1);
        (await db.PatientMentalHealthProfiles.CountAsync(x => x.PatientId == patientId)).Should().Be(1);
    }

    [Fact]
    public async Task SingletonProcessor_UpdateWithStaleTimestamp_StillReturnsConflict()
    {
        await using var db = CreateDb();
        var patientId = await SeedPatientAsync(db);
        var dv = new PatientDentalVision { Id = Guid.NewGuid(), PatientId = patientId, ClientId = Guid.NewGuid(), DentistName = "Dr. Server" };
        db.PatientDentalVisions.Add(dv);
        await db.SaveChangesAsync();

        var staleLog = MakeLog(patientId, SyncableEntityTypes.PatientDentalVision, SyncOperation.Update, dv.Id,
            new { clientId = dv.ClientId, patientId, dentistName = "Dr. Stale", updatedAt = DateTime.UtcNow.AddMinutes(-10) });

        var result = await new PatientDentalVisionSyncProcessor(db).ProcessAsync(staleLog, CancellationToken.None);
        result.IsConflict.Should().BeTrue();
        result.Applied.Should().BeFalse();
    }

    [Fact]
    public async Task ObstetricListProcessors_UpdateWithClientUuid_FallsBackToPatientAndClientId_AndConflictsWhenMissing()
    {
        await using var db = CreateDb();
        var patientId = await SeedPatientAsync(db);
        var pregClientId = Guid.NewGuid();
        var contraClientId = Guid.NewGuid();

        var preg = new PatientPregnancy { Id = Guid.NewGuid(), PatientId = patientId, ClientId = pregClientId, Year = 2022, Outcome = "LiveBirth" };
        var contra = new PatientContraceptiveHistory { Id = Guid.NewGuid(), PatientId = patientId, ClientId = contraClientId, Method = "Pills", IsCurrent = true };
        db.AddRange(preg, contra);
        await db.SaveChangesAsync();

        var futureTs = DateTime.UtcNow.AddMinutes(5);
        var pregLog = MakeLog(patientId, SyncableEntityTypes.PatientPregnancy, SyncOperation.Update, Guid.NewGuid(),
            new { clientId = pregClientId, patientId, year = 2023, outcome = "LiveBirth", updatedAt = futureTs });
        var contraLog = MakeLog(patientId, SyncableEntityTypes.PatientContraceptiveHistory, SyncOperation.Update, Guid.NewGuid(),
            new { clientId = contraClientId, patientId, method = "IUD", isCurrent = false, updatedAt = futureTs });

        (await new PatientPregnancySyncProcessor(db).ProcessAsync(pregLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await new PatientContraceptiveHistorySyncProcessor(db).ProcessAsync(contraLog, CancellationToken.None)).Applied.Should().BeTrue();
        await db.SaveChangesAsync();

        (await db.PatientPregnancies.SingleAsync(x => x.Id == preg.Id)).Year.Should().Be(2023);
        (await db.PatientContraceptiveHistories.SingleAsync(x => x.Id == contra.Id)).Method.Should().Be("IUD");

        // Non-existent list item on Update still conflicts (UpsertOnMissingUpdate == false)
        var missingPregLog = MakeLog(patientId, SyncableEntityTypes.PatientPregnancy, SyncOperation.Update, Guid.NewGuid(),
            new { clientId = Guid.NewGuid(), patientId, year = 2025, updatedAt = futureTs });
        var missingResult = await new PatientPregnancySyncProcessor(db).ProcessAsync(missingPregLog, CancellationToken.None);
        missingResult.IsConflict.Should().BeTrue();
    }

    [Fact]
    public async Task Issue304_DentalVisionAndSocialHistoryAndObstetric_PreserveEhrLabelsAndExtendedFields()
    {
        await using var db = CreateDb();
        var patientId = await SeedPatientAsync(db);
        var ts = DateTime.UtcNow;

        var dvLog = MakeLog(patientId, SyncableEntityTypes.PatientDentalVision, SyncOperation.Create, null, new
        {
            clientId = Guid.NewGuid(),
            patientId,
            dentistName = "Dr. Dela Cruz",
            dentistClinic = "Manila Dental",
            orthodonticDevice = "Retainer",
            eyeDoctorName = "Dr. Reyes",
            correctiveLenses = "Eyeglasses",
            updatedAt = ts,
        });

        var shLog = MakeLog(patientId, SyncableEntityTypes.PatientSocialHistory, SyncOperation.Create, null, new
        {
            clientId = Guid.NewGuid(),
            patientId,
            tobaccoStatus = "Former Smoker (Quit)",
            activityLevel = "Moderate Activity (≥150 mins/week)",
            dietPattern = "Vegetarian",
            sleepAvgHours = 7m,
            sleepQuality = "Restful / Adequate (7–9 hrs/night)",
            waterIntake = "8",
            caffeineUse = "2 cups coffee/day",
            dailyScreenTime = "6 hours",
            updatedAt = ts,
        });

        var obsLog = MakeLog(patientId, SyncableEntityTypes.PatientObstetricProfile, SyncOperation.Create, null, new
        {
            clientId = Guid.NewGuid(),
            patientId,
            ageAtMenarche = 12,
            cycleLength = 28,
            cycleDuration = 5,
            dysmenorrheaSeverity = "Severe",
            ageAtMenopause = 51,
            gravida = 2,
            para = 2,
            abortion = 0,
            livingChildren = 2,
            lmp = "2026-10-01",
            updatedAt = ts,
        });

        (await new PatientDentalVisionSyncProcessor(db).ProcessAsync(dvLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await new PatientSocialHistorySyncProcessor(db).ProcessAsync(shLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await new PatientObstetricProfileSyncProcessor(db).ProcessAsync(obsLog, CancellationToken.None)).Applied.Should().BeTrue();
        await db.SaveChangesAsync();

        var dv = await db.PatientDentalVisions.SingleAsync(x => x.PatientId == patientId);
        dv.CorrectiveLenses.Should().Be(CorrectiveLenses.Glasses);
        dv.DentistName.Should().Be("Dr. Dela Cruz");

        // Update with Contact Lenses label
        var dvUpdateLog = MakeLog(patientId, SyncableEntityTypes.PatientDentalVision, SyncOperation.Update, dv.Id, new
        {
            clientId = dv.ClientId,
            patientId,
            dentistName = "Dr. Dela Cruz",
            correctiveLenses = "Contact Lenses",
            updatedAt = ts.AddMinutes(1),
        });
        (await new PatientDentalVisionSyncProcessor(db).ProcessAsync(dvUpdateLog, CancellationToken.None)).Applied.Should().BeTrue();
        await db.SaveChangesAsync();
        (await db.PatientDentalVisions.SingleAsync(x => x.PatientId == patientId)).CorrectiveLenses.Should().Be(CorrectiveLenses.Contacts);

        var sh = await db.PatientSocialHistories.SingleAsync(x => x.PatientId == patientId);
        sh.SmokingStatus.Should().Be(SmokingStatus.FormerSmoker);
        sh.ActivityLevel.Should().Be(ActivityLevel.ModeratelyActive);
        sh.SleepQuality.Should().Be(SleepQuality.Good);
        sh.DietPattern.Should().Be("Vegetarian");
        sh.SleepAvgHours.Should().Be(7m);
        sh.WaterIntake.Should().Be("8");
        sh.OccupationalHazards.Should().Contain("Caffeine: 2 cups coffee/day");
        sh.OccupationalHazards.Should().Contain("Screen time: 6 hours");

        var obs = await db.PatientObstetricProfiles.SingleAsync(x => x.PatientId == patientId);
        obs.Gravida.Should().Be(2);
        obs.Para.Should().Be(2);
        obs.HasDysmenorrhea.Should().BeTrue();
        obs.Notes.Should().Contain("Age at menarche: 12");
        obs.Notes.Should().Contain("Cycle duration: 5");
        obs.Notes.Should().Contain("Age at menopause: 51");
        obs.Notes.Should().Contain("Dysmenorrhea: Severe");
    }

    [Fact]
    public async Task PatientGovernmentIdSyncProcessor_RoundTripsHmoAndPwdMetadata()
    {
        await using var db = CreateDb();
        var patientId = await SeedPatientAsync(db);
        var ts = DateTime.UtcNow;

        var hmoClientId = Guid.NewGuid();
        var hmoLog = MakeLog(patientId, SyncableEntityTypes.PatientGovernmentId, SyncOperation.Create, null, new
        {
            clientId = hmoClientId,
            patientId,
            idType = "HMO",
            idNumber = "MX-9001",
            hmoProvider = "Maxicare",
            hmoPlanType = "Platinum",
            hmoCoverageStart = "2026-01-01",
            hmoCoverageEnd = "2026-12-31",
            updatedAt = ts,
        });

        var pwdClientId = Guid.NewGuid();
        var pwdLog = MakeLog(patientId, SyncableEntityTypes.PatientGovernmentId, SyncOperation.Create, null, new
        {
            clientId = pwdClientId,
            patientId,
            idType = "PWD",
            idNumber = "PWD-2026-42",
            disabilityType = "Visual",
            updatedAt = ts,
        });

        var processor = new PatientGovernmentIdSyncProcessor(db);
        (await processor.ProcessAsync(hmoLog, CancellationToken.None)).Applied.Should().BeTrue();
        (await processor.ProcessAsync(pwdLog, CancellationToken.None)).Applied.Should().BeTrue();
        await db.SaveChangesAsync();

        var hmo = await db.PatientGovernmentIds.SingleAsync(x => x.PatientId == patientId && x.IdType == GovernmentIdType.HMO);
        hmo.IdNumber.Should().Be("MX-9001");
        hmo.HmoProvider.Should().Be("Maxicare");
        hmo.HmoPlanType.Should().Be("Platinum");
        hmo.IssuedAt.Should().Be(new DateOnly(2026, 1, 1));
        hmo.ExpiresAt.Should().Be(new DateOnly(2026, 12, 31));

        var pwd = await db.PatientGovernmentIds.SingleAsync(x => x.PatientId == patientId && x.IdType == GovernmentIdType.PWD);
        pwd.IdNumber.Should().Be("PWD-2026-42");
        pwd.DisabilityType.Should().Be("Visual");

        // Update HMO + clear PWD disabilityType
        var hmoUpdate = MakeLog(patientId, SyncableEntityTypes.PatientGovernmentId, SyncOperation.Update, hmo.Id, new
        {
            clientId = hmoClientId,
            patientId,
            idType = "HMO",
            idNumber = "MX-9002",
            hmoProvider = "Medicard",
            hmoPlanType = "VIP",
            hmoCoverageStart = "2027-01-01",
            hmoCoverageEnd = "2027-12-31",
            updatedAt = ts.AddMinutes(1),
        });
        var pwdUpdate = MakeLog(patientId, SyncableEntityTypes.PatientGovernmentId, SyncOperation.Update, pwd.Id, new
        {
            clientId = pwdClientId,
            patientId,
            idType = "PWD",
            idNumber = "PWD-2026-42",
            disabilityType = (string?)null,
            updatedAt = ts.AddMinutes(1),
        });

        (await processor.ProcessAsync(hmoUpdate, CancellationToken.None)).Applied.Should().BeTrue();
        (await processor.ProcessAsync(pwdUpdate, CancellationToken.None)).Applied.Should().BeTrue();
        await db.SaveChangesAsync();

        var updatedHmo = await db.PatientGovernmentIds.SingleAsync(x => x.Id == hmo.Id);
        updatedHmo.IdNumber.Should().Be("MX-9002");
        updatedHmo.HmoProvider.Should().Be("Medicard");
        updatedHmo.HmoPlanType.Should().Be("VIP");
        updatedHmo.IssuedAt.Should().Be(new DateOnly(2027, 1, 1));
        updatedHmo.ExpiresAt.Should().Be(new DateOnly(2027, 12, 31));

        var updatedPwd = await db.PatientGovernmentIds.SingleAsync(x => x.Id == pwd.Id);
        updatedPwd.DisabilityType.Should().BeNull();
    }
}
