using ClinicEz.Clinic.Application.Features.Patients.Commands;
using ClinicEz.Clinic.Application.Features.Queue.Commands;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Interop.E2E.Support;
using ClinicEz.Patient.Application.Features.Sharing.Commands.CreateShareCode;
using ClinicEz.Patient.Application.Features.Sharing.Commands.CreateShareToken;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Interop.E2E;

/// <summary>
/// Flow E: the patient app mints a share token, the clinic redeems it over the hub, and what comes back is limited to the
/// scopes the patient ticked.
/// </summary>
public class PatientShareFlowTests
{
    [Fact]
    public async Task Redeem_WithDemographicsOnly_CreatesTheChartWithoutTheAllergies()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a"));
        var accountId = await PatientSeed.AccountAsync(cell.Patient, allergy: "Penicillin");

        var import = await RedeemAsync(cell, clinic, accountId, "demographics");

        import.Status.Should().Be(ShareImportStatus.Imported);
        import.Scopes.Should().Be(SharingScopes.Demographics);
        var chart = await ChartAsync(cell, import);
        chart.CloudPatientId.Should().Be(accountId);
        chart.FirstName.Should().Be("Maria");
        chart.LastName.Should().Be("Santos");
        chart.Allergies.Should().BeNullOrEmpty("the patient did not share allergies");

        var grant = (await cell.Patient.DbAsync(db => db.PatientAccessGrants.IgnoreQueryFilters().Where(g => g.PatientId == accountId).ToListAsync())).Should().ContainSingle().Subject;
        grant.TenantId.Should().Be(clinic.Tenant);
        grant.FacilityId.Should().Be(clinic.Id);
        grant.Scopes.Should().Be(AccessScopes.Demographics);

        foreach (var host in cell.Hosts) await host.AssertNothingStuckAsync();
    }

    [Fact]
    public async Task Redeem_WithAllergiesGranted_ImportsThem()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a"));
        var accountId = await PatientSeed.AccountAsync(cell.Patient, allergy: "Penicillin");

        var import = await RedeemAsync(cell, clinic, accountId, "demographics", "allergies");

        import.Status.Should().Be(ShareImportStatus.Imported);
        import.Scopes.Should().Be(SharingScopes.Demographics | SharingScopes.Allergies);
        (await ChartAsync(cell, import)).Allergies.Should().Contain(a => a.Allergen == "Penicillin");
    }

    [Fact]
    public async Task Redeem_OfATokenAlreadyUsed_IsDenied_AndTheSecondClinicGetsNoChart()
    {
        await using var cell = new TestCell();
        var firstClinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a", "First Clinic"));
        var secondClinic = await cell.ProvisionAsync(Fac.Clinic("tenant-b", "Second Clinic"));
        var accountId = await PatientSeed.AccountAsync(cell.Patient);
        var token = await cell.Patient.SendAsync(new CreateShareTokenCommand(accountId, ["demographics"], null));

        var first = await RedeemTokenAsync(cell, firstClinic, token.Token);
        var second = await RedeemTokenAsync(cell, secondClinic, token.Token);

        first.Status.Should().Be(ShareImportStatus.Imported);
        second.Status.Should().Be(ShareImportStatus.Denied);
        second.PatientId.Should().BeNull();
        (await cell.Clinic.DbAsync(db => db.Patients.IgnoreQueryFilters().CountAsync(p => p.ClinicId == secondClinic.Id))).Should().Be(0);
    }

    [Fact]
    public async Task Redeem_OfAnInvalidToken_IsAnsweredWithADenial()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a"));

        var import = await RedeemTokenAsync(cell, clinic, "not-a-real-token");

        import.Status.Should().Be(ShareImportStatus.Denied);
        import.DenialReason.Should().NotBeNullOrWhiteSpace();
    }

    [Fact]
    public async Task Redeem_WithClinicEzIdAndCode_ImportsTheChartSuccessfully()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a"));
        var accountId = await PatientSeed.AccountAsync(cell.Patient, allergy: "Amoxicillin");

        var codeDto = await cell.Patient.SendAsync(new CreateShareCodeCommand(accountId, ["demographics", "allergies"], "Consultation"));
        codeDto.Code.Should().NotBeNullOrWhiteSpace();
        codeDto.ClinicEzId.Should().StartWith("CE-");

        var accepted = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new RedeemPatientShareCommand(
            ShareToken: null,
            Purpose: "Consultation",
            AddToQueue: false,
            ChiefComplaint: null,
            ClinicEzId: codeDto.ClinicEzId,
            Code: codeDto.Code));

        await cell.PumpAsync();

        var import = await cell.Clinic.DbAsync(db => db.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == accepted.CorrelationId));
        import.Status.Should().Be(ShareImportStatus.Imported);
        import.Scopes.Should().Be(SharingScopes.Demographics | SharingScopes.Allergies);

        var chart = await ChartAsync(cell, import);
        chart.CloudPatientId.Should().Be(accountId);
        chart.FirstName.Should().Be("Maria");
        chart.LastName.Should().Be("Santos");
        chart.Allergies.Should().Contain(a => a.Allergen == "Amoxicillin");

        var grant = (await cell.Patient.DbAsync(db => db.PatientAccessGrants.IgnoreQueryFilters().Where(g => g.PatientId == accountId).ToListAsync())).Should().ContainSingle().Subject;
        grant.TenantId.Should().Be(clinic.Tenant);
        grant.FacilityId.Should().Be(clinic.Id);
        grant.Scopes.Should().Be(AccessScopes.Demographics | AccessScopes.Allergies);
        grant.Source.Should().Be(AccessGrantSource.Manual);

        // A second attempt with the same one-time code must be denied
        var secondAccepted = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new RedeemPatientShareCommand(
            ShareToken: null,
            Purpose: "Consultation",
            AddToQueue: false,
            ChiefComplaint: null,
            ClinicEzId: codeDto.ClinicEzId,
            Code: codeDto.Code));

        await cell.PumpAsync();

        var secondImport = await cell.Clinic.DbAsync(db => db.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == secondAccepted.CorrelationId));
        secondImport.Status.Should().Be(ShareImportStatus.Denied);
        secondImport.DenialReason.Should().NotBeNullOrWhiteSpace();

        foreach (var host in cell.Hosts) await host.AssertNothingStuckAsync();
    }

    [Fact]
    public async Task Redeem_WithInvalidCode_IsAnsweredWithADenial()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a"));
        var accountId = await PatientSeed.AccountAsync(cell.Patient);
        var patient = await cell.Patient.DbAsync(db => db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == accountId));

        var accepted = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new RedeemPatientShareCommand(
            ShareToken: null,
            Purpose: "Consultation",
            AddToQueue: false,
            ChiefComplaint: null,
            ClinicEzId: patient.ClinicEzId,
            Code: "WRONGCOD"));

        await cell.PumpAsync();

        var import = await cell.Clinic.DbAsync(db => db.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == accepted.CorrelationId));
        import.Status.Should().Be(ShareImportStatus.Denied);
        import.DenialReason.Should().NotBeNullOrWhiteSpace();
    }

    [Fact]
    public async Task Redeem_WithAlternativeFormattingOfClinicEzIdAndCode_ImportsTheChartSuccessfully()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a"));
        var accountId = await PatientSeed.AccountAsync(cell.Patient);

        var codeDto = await cell.Patient.SendAsync(new CreateShareCodeCommand(accountId, ["demographics"], "Consultation"));

        // Format ClinicEzId as unhyphenated lowercase (e.g. ceabcd1234) and Code with space (e.g. abcd efgh)
        var unhyphenatedId = codeDto.ClinicEzId.Replace("-", "").ToLowerInvariant();
        var spacedCode = codeDto.Code.Replace("-", " ").ToLowerInvariant();

        var accepted = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new RedeemPatientShareCommand(
            ShareToken: null,
            Purpose: "Consultation",
            AddToQueue: false,
            ChiefComplaint: null,
            ClinicEzId: unhyphenatedId,
            Code: spacedCode));

        await cell.PumpAsync();

        var import = await cell.Clinic.DbAsync(db => db.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == accepted.CorrelationId));
        import.Status.Should().Be(ShareImportStatus.Imported);

        var chart = await ChartAsync(cell, import);
        chart.CloudPatientId.Should().Be(accountId);
        chart.FirstName.Should().Be("Maria");

        foreach (var host in cell.Hosts) await host.AssertNothingStuckAsync();
    }

    [Fact]
    public async Task TwoStepImport_QrTokenVerifyThenContinueWithVisit_DefersQueueUntilCheckIn()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a"));
        var accountId = await PatientSeed.AccountAsync(cell.Patient, allergy: "Penicillin");

        var token = await cell.Patient.SendAsync(new CreateShareTokenCommand(accountId, ["demographics", "allergies"], "Consultation"));

        // Step 1: Auto-verify patient identity without queueing yet
        var accepted = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new RedeemPatientShareCommand(
            ShareToken: token.Token,
            Purpose: "Consultation",
            AddToQueue: false));

        await cell.PumpAsync();

        var import = await cell.Clinic.DbAsync(db => db.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == accepted.CorrelationId));
        import.Status.Should().Be(ShareImportStatus.Imported);
        import.PatientId.Should().NotBeNull();
        import.QueueItemId.Should().BeNull();
        import.QueueNumber.Should().BeNull();
        (await cell.Clinic.DbAsync(db => db.QueueItems.IgnoreQueryFilters().CountAsync(q => q.ClinicId == clinic.Id))).Should().Be(0);

        var chart = await ChartAsync(cell, import);
        chart.FirstName.Should().Be("Maria");
        chart.LastName.Should().Be("Santos");
        chart.Allergies.Should().Contain(a => a.Allergen == "Penicillin");

        // Step 2: Staff confirms patient identity and clicks "Continue with Visit"
        var ticket = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new CheckInPatientCommand(
            PatientId: chart.Id,
            PatientName: $"{chart.FirstName} {chart.LastName}",
            Priority: QueuePriority.Routine,
            ChiefComplaint: "Annual screening",
            VisitType: VisitType.PreventiveHealthAssessment,
            SeriesPrefix: "S"));

        ticket.QueueNumber.Should().StartWith("S");
        ticket.PatientId.Should().Be(chart.Id);
        ticket.VisitType.Should().Be(VisitType.PreventiveHealthAssessment);
        ticket.ChiefComplaint.Should().Be("Annual screening");
        (await cell.Clinic.DbAsync(db => db.QueueItems.IgnoreQueryFilters().CountAsync(q => q.ClinicId == clinic.Id))).Should().Be(1);

        await cell.PumpAsync();

        foreach (var host in cell.Hosts) await host.AssertNothingStuckAsync();
    }

    [Fact]
    public async Task TwoStepImport_OneTimeCodeVerifyThenJustImport_SavesChartWithoutQueueEntry()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a"));
        var accountId = await PatientSeed.AccountAsync(cell.Patient, allergy: "Sulfa");

        var codeDto = await cell.Patient.SendAsync(new CreateShareCodeCommand(accountId, ["demographics", "allergies"], "Consultation"));

        // Step 1: Auto-verify via Clinic EZ ID + One-Time Code with AddToQueue=false
        var accepted = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new RedeemPatientShareCommand(
            ShareToken: null,
            Purpose: "Consultation",
            AddToQueue: false,
            ChiefComplaint: null,
            ClinicEzId: codeDto.ClinicEzId,
            Code: codeDto.Code));

        await cell.PumpAsync();

        var import = await cell.Clinic.DbAsync(db => db.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == accepted.CorrelationId));
        import.Status.Should().Be(ShareImportStatus.Imported);
        import.PatientId.Should().NotBeNull();
        import.QueueItemId.Should().BeNull();
        import.QueueNumber.Should().BeNull();

        // Step 2 ("Just Import · Open Chart"): Chart is persisted, no queue ticket created
        var chart = await ChartAsync(cell, import);
        chart.CloudPatientId.Should().Be(accountId);
        chart.Allergies.Should().Contain(a => a.Allergen == "Sulfa");
        (await cell.Clinic.DbAsync(db => db.QueueItems.IgnoreQueryFilters().CountAsync(q => q.ClinicId == clinic.Id))).Should().Be(0);

        foreach (var host in cell.Hosts) await host.AssertNothingStuckAsync();
    }

    [Fact]
    public async Task AllScopesShare_EndToEnd_CopiesBloodTypeMedicationsAndHistoriesIntoClinicChart()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a"));
        var accountId = await PatientSeed.AccountAsync(cell.Patient, allergy: "Penicillin");

        await cell.Patient.DbAsync(async db =>
        {
            var pat = await db.Patients.SingleAsync(p => p.Id == accountId);
            pat.BloodType = ClinicEz.Patient.Domain.Enums.BloodType.BPositive;
            pat.CivilStatus = ClinicEz.Patient.Domain.Enums.CivilStatus.Married;
            pat.Nationality = "Filipino";
            pat.Religion = "Catholic";
            db.PatientMedications.Add(new ClinicEz.Patient.Domain.Entities.PatientMedication
            {
                PatientId = accountId,
                MedicationName = "Paracetamol",
                Dosage = "500 mg",
                Frequency = "PRN",
                Route = "Oral",
                IsCurrentlyTaking = true
            });
            db.PatientPastIllnesses.Add(new ClinicEz.Patient.Domain.Entities.PatientPastIllness
            {
                PatientId = accountId,
                IllnessName = "Chickenpox",
                DiagnosedAt = new DateOnly(2005, 3, 1),
                ResolvedAt = new DateOnly(2005, 3, 15)
            });
            db.PatientSurgicalHistories.Add(new ClinicEz.Patient.Domain.Entities.PatientSurgicalHistory
            {
                PatientId = accountId,
                ProcedureName = "Appendectomy",
                Hospital = "City General Hospital",
                SurgeryDate = new DateOnly(2019, 7, 10)
            });
            db.PatientImmunizationsSelf.Add(new ClinicEz.Patient.Domain.Entities.PatientImmunizationSelf
            {
                PatientId = accountId,
                VaccineName = "Hepatitis B",
                DoseNumber = "2",
                Date = new DateOnly(2024, 5, 1)
            });
            db.EmergencyContacts.Add(new ClinicEz.Patient.Domain.Entities.EmergencyContact
            {
                PatientId = accountId,
                FullName = "Jose Santos",
                Relationship = "Spouse",
                Mobile = "+639175551234",
                IsPrimary = true
            });
            return await db.SaveChangesAsync();
        });

        var codeDto = await cell.Patient.SendAsync(new CreateShareCodeCommand(
            accountId,
            ["Demographics", "Allergies", "Medications", "Conditions", "Immunizations"],
            "Consultation"));

        var accepted = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new RedeemPatientShareCommand(
            ShareToken: null,
            Purpose: "Consultation",
            AddToQueue: false,
            ChiefComplaint: null,
            ClinicEzId: codeDto.ClinicEzId,
            Code: codeDto.Code));

        await cell.PumpAsync();

        var import = await cell.Clinic.DbAsync(db => db.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == accepted.CorrelationId));
        import.Status.Should().Be(ShareImportStatus.Imported);

        var chartDto = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new ClinicEz.Clinic.Application.Features.Patients.Queries.GetPatientChartQuery(import.PatientId!.Value));
        chartDto.Demographics.Should().NotBeNull();
        chartDto.Demographics!.BloodType.Should().Be("B+");
        chartDto.Demographics.CivilStatus.Should().Be("Married");
        chartDto.Demographics.Nationality.Should().Be("Filipino");
        chartDto.Demographics.EmergencyContactName.Should().Be("Jose Santos");
        chartDto.HomeMedications.Should().ContainSingle(m => m.GenericDrugName == "Paracetamol" && m.DoseStrength == "500 mg" && m.IsActive);
        chartDto.Allergies.Should().Contain(a => a.Allergen == "Penicillin");
        chartDto.MedicalHistories.Should().Contain(m => m.ConditionTitle == "Chickenpox" && m.Status == "Resolved");
        chartDto.SurgicalHistories.Should().ContainSingle(s => s.ProcedureName == "Appendectomy");
        chartDto.Immunizations.Should().ContainSingle(i => i.VaccineName == "Hepatitis B" && i.DoseSequence == 2);

        foreach (var host in cell.Hosts) await host.AssertNothingStuckAsync();
    }

    [Fact]
    public async Task ReScanShare_EndToEnd_DeduplicatesActiveProblemsAndMapsMenarcheAndPeriodDuration()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a"));
        var accountId = await PatientSeed.AccountAsync(cell.Patient, allergy: "Penicillin");

        await cell.Patient.DbAsync(async db =>
        {
            var pat = await db.Patients.SingleAsync(p => p.Id == accountId);
            pat.Sex = ClinicEz.Patient.Domain.Enums.SexType.Female;
            db.PatientPastIllnesses.AddRange(
                new ClinicEz.Patient.Domain.Entities.PatientPastIllness
                {
                    PatientId = accountId,
                    IllnessName = "Acute Tonsillitis"
                },
                new ClinicEz.Patient.Domain.Entities.PatientPastIllness
                {
                    PatientId = accountId,
                    IllnessName = "Chickenpox"
                });
            db.PatientObstetricProfiles.Add(new ClinicEz.Patient.Domain.Entities.PatientObstetricProfile
            {
                PatientId = accountId,
                LastMenstrualPeriod = new DateOnly(2026, 10, 29),
                MenstrualCycleLengthDays = 28,
                HasDysmenorrhea = false,
                Notes = "Age at menarche: 12; Cycle duration: 5; Dysmenorrhea: None"
            });
            return await db.SaveChangesAsync();
        });

        // Scan 1
        var import1 = await RedeemAsync(cell, clinic, accountId, "Demographics", "Allergies", "Conditions");
        import1.Status.Should().Be(ShareImportStatus.Imported);
        var clinicPatientId = import1.PatientId!.Value;

        // Simulate Clinical History auto-reconciliation saving '001' Allergy & '998' combined Others into MedicalHistory
        await cell.Clinic.DbAsync(async db =>
        {
            db.PatientMedicalHistories.AddRange(
                new PatientMedicalHistory
                {
                    Id = Guid.NewGuid(),
                    TenantId = clinic.Tenant,
                    ClinicId = clinic.Id,
                    PatientId = clinicPatientId,
                    Category = MedicalHistoryCategory.MedicalHistory,
                    ConditionTitle = "Allergy",
                    PhilHealthMdiseaseCode = "001",
                    Status = ProblemStatus.Active,
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = "ClinicStaff"
                },
                new PatientMedicalHistory
                {
                    Id = Guid.NewGuid(),
                    TenantId = clinic.Tenant,
                    ClinicId = clinic.Id,
                    PatientId = clinicPatientId,
                    Category = MedicalHistoryCategory.MedicalHistory,
                    ConditionTitle = "Acute Tonsillitis, Chickenpox",
                    PhilHealthMdiseaseCode = "998",
                    SpecificDescription = "Acute Tonsillitis, Chickenpox",
                    Status = ProblemStatus.Active,
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = "ClinicStaff"
                });
            return await db.SaveChangesAsync();
        });

        // Scan 2 (Re-scan)
        var import2 = await RedeemAsync(cell, clinic, accountId, "Demographics", "Allergies", "Conditions");
        import2.Status.Should().Be(ShareImportStatus.Imported);
        import2.PatientId.Should().Be(clinicPatientId);

        var chartDto = await cell.Clinic.SendAsync(
            clinic.Tenant,
            clinic.Id,
            new ClinicEz.Clinic.Application.Features.Patients.Queries.GetPatientChartQuery(clinicPatientId));

        chartDto.Problems.Should().NotBeNull();
        chartDto.Problems!.Select(p => p.ProblemTitle).Should().BeEquivalentTo(["Acute Tonsillitis", "Chickenpox"]);
        chartDto.Allergies.Should().ContainSingle(a => a.Allergen == "Penicillin");

        chartDto.ReproductiveHistory.Should().NotBeNull();
        chartDto.ReproductiveHistory!.MenarcheAge.Should().Be(12);
        chartDto.ReproductiveHistory.LastMenstrualPeriod.Should().Be(new DateOnly(2026, 10, 29));
        chartDto.ReproductiveHistory.PeriodDurationDays.Should().Be(5);
        chartDto.ReproductiveHistory.CycleIntervalDays.Should().Be(28);

        foreach (var host in cell.Hosts) await host.AssertNothingStuckAsync();
    }

    private static async Task<ShareImport> RedeemAsync(TestCell cell, Fac clinic, Guid accountId, params string[] scopes)
    {
        var token = await cell.Patient.SendAsync(new CreateShareTokenCommand(accountId, scopes, "Consultation"));
        return await RedeemTokenAsync(cell, clinic, token.Token);
    }

    private static async Task<ShareImport> RedeemTokenAsync(TestCell cell, Fac clinic, string token)
    {
        var accepted = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new RedeemPatientShareCommand(token));
        await cell.PumpAsync();
        return await cell.Clinic.DbAsync(db => db.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == accepted.CorrelationId));
    }

    private static Task<ClinicEz.Clinic.Domain.Entities.Patient> ChartAsync(TestCell cell, ShareImport import) =>
        cell.Clinic.DbAsync(db => db.Patients.IgnoreQueryFilters().Include(p => p.Allergies).SingleAsync(p => p.Id == import.PatientId));
}
