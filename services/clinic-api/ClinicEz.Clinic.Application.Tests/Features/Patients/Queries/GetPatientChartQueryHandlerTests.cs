using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Patients.Queries;
using ClinicEz.Clinic.Application.Features.Triage.DTOs;
using ClinicEz.Clinic.Application.Tests;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using FluentAssertions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Patients.Queries;

public class GetPatientChartQueryHandlerTests
{
    private readonly IClinicContext _clinicContext;
    private readonly Guid _clinicId = Guid.NewGuid();
    private readonly string _tenantId = "tenant_chart_test";

    public GetPatientChartQueryHandlerTests()
    {
        _clinicContext = Substitute.For<IClinicContext>();
        _clinicContext.ClinicId.Returns(_clinicId);
        _clinicContext.TenantId.Returns(_tenantId);
    }

    [Fact]
    public async Task Handle_WithVerifiedPatient_ReturnsFullDemographicsAndCollections()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var triageRepo = TestDbHelper.CreateRepository<PatientVitals>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);
        var labRepo = TestDbHelper.CreateRepository<LabOrder>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var problemRepo = TestDbHelper.CreateRepository<PatientMedicalHistory>(context, sieve);
        var allergyRepo = TestDbHelper.CreateRepository<PatientAllergy>(context, sieve);
        var immRepo = TestDbHelper.CreateRepository<PatientImmunization>(context, sieve);
        var attachRepo = TestDbHelper.CreateRepository<RecordAttachment>(context, sieve);

        var patientId = Guid.NewGuid();
        var patient = new Patient
        {
            Id = patientId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = "PAT-2026-00099",
            FirstName = "Juan",
            LastName = "Dela Cruz",
            MiddleName = "Mercado",
            Suffix = "Jr.",
            DateOfBirth = new DateOnly(1985, 8, 20),
            Sex = BiologicalSex.Male,
            CivilStatus = CivilStatus.Married,
            ContactNumber = "09171234567",
            Email = "juan@example.com",
            PhilHealthNumber = "12-345678901-8",
            SeniorCitizenId = null,
            PwdId = "PWD-12345",
            BloodType = BloodType.OPositive,
            CustomFields = new Dictionary<string, object?>
            {
                ["yakap_enlistments"] = new List<Dictionary<string, object?>>
                {
                    new()
                    {
                        ["status"] = "Active",
                        ["case_no"] = "CASE-99999",
                        ["enlistment_no"] = "ENLIST-99999"
                    }
                }
            }
        };
        await patientRepo.AddAsync(patient, CancellationToken.None);

        // Problem
        var problem = new PatientMedicalHistory
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            Icd10Code = "I10",
            ConditionTitle = "Essential (primary) hypertension",
            Status = ProblemStatus.Active,
            Severity = ProblemSeverity.Moderate,
            IsChronicNcd = true,
            OnsetDate = new DateOnly(2020, 1, 15),
            RecordedByStaffId = Guid.NewGuid(),
            RecordedByStaffName = "Dr. Jose Santos"
        };
        await problemRepo.AddAsync(problem, CancellationToken.None);

        // Allergies (one mild, one anaphylactic)
        var mildAllergy = new PatientAllergy
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            Category = AllergyCategory.Food,
            Allergen = "Shrimp",
            Severity = AllergySeverity.Mild,
            IsAnaphylactic = false,
            Status = AllergyStatus.Active
        };
        var severeAllergy = new PatientAllergy
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            Category = AllergyCategory.Medication,
            Allergen = "Penicillin",
            Severity = AllergySeverity.LifeThreatening,
            IsAnaphylactic = true,
            Status = AllergyStatus.Active
        };
        await allergyRepo.AddAsync(mildAllergy, CancellationToken.None);
        await allergyRepo.AddAsync(severeAllergy, CancellationToken.None);

        // Immunization
        var imm = new PatientImmunization
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            PatientName = "Juan Dela Cruz",
            PhilHealthLibrary = "lib_immchild",
            PhilHealthCode = "C01",
            VaccineName = "BCG Vaccine",
            LotBatchNumber = "LOT-123",
            ExpirationDate = new DateOnly(2028, 1, 1),
            DoseSequence = 1,
            AdministeredAtUtc = DateTime.UtcNow,
            AdministeredByStaffId = Guid.NewGuid(),
            AdministeredByStaffName = "Nurse Joy"
        };
        await immRepo.AddAsync(imm, CancellationToken.None);

        // Attachment
        var attach = new RecordAttachment
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            RecordType = "LabReport",
            Title = "Complete Blood Count",
            FileName = "cbc.pdf",
            ContentType = "application/pdf",
            FileSizeBytes = 10240,
            StorageUri = "https://storage.clinicez.ph/records/cbc.pdf",
            DocumentDate = new DateOnly(2026, 10, 1),
            VerificationStatus = "Verified"
        };
        await attachRepo.AddAsync(attach, CancellationToken.None);

        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new GetPatientChartQueryHandler(
            consultRepo, triageRepo, procRepo, labRepo, invoiceRepo, _clinicContext,
            patientRepo: patientRepo,
            problemRepo: problemRepo,
            allergyRepo: allergyRepo,
            immunizationRepo: immRepo,
            attachmentRepo: attachRepo);

        // Act
        var chart = await handler.Handle(new GetPatientChartQuery(patientId), CancellationToken.None);

        // Assert
        chart.Should().NotBeNull();
        chart.PatientId.Should().Be(patientId);
        chart.PatientName.Should().Be("Dela Cruz, Juan M. Jr.");

        // Demographics
        chart.Demographics.Should().NotBeNull();
        chart.Demographics!.Dob.Should().Be(new DateOnly(1985, 8, 20));
        chart.Demographics.Sex.Should().Be("Male");
        chart.Demographics.ContactNumber.Should().Be("09171234567");
        chart.Demographics.PhilHealthNumber.Should().Be("12-345678901-8");
        chart.Demographics.BloodType.Should().Be("O+");
        chart.Demographics.MemberStatus.Should().Be("Member");
        chart.Demographics.ActiveCaseNo.Should().Be("CASE-99999");
        chart.Demographics.IsPwd.Should().BeTrue();

        // Collections
        chart.Problems.Should().NotBeNull();
        chart.Problems!.Should().HaveCount(1);
        chart.Problems![0].Icd10Code.Should().Be("I10");

        chart.Allergies.Should().NotBeNull();
        chart.Allergies!.Should().HaveCount(2);
        // Anaphylactic allergy must be sorted first
        chart.Allergies![0].Allergen.Should().Be("Penicillin");
        chart.Allergies![0].IsAnaphylactic.Should().BeTrue();
        chart.Allergies![1].Allergen.Should().Be("Shrimp");

        chart.Immunizations.Should().NotBeNull();
        chart.Immunizations!.Should().HaveCount(1);
        chart.Immunizations![0].VaccineName.Should().Be("BCG Vaccine");

        chart.Attachments.Should().NotBeNull();
        chart.Attachments!.Should().HaveCount(1);
        chart.Attachments![0].Title.Should().Be("Complete Blood Count");
    }

    [Fact]
    public async Task Handle_WithNonExistentPatient_FallsBackGracefully()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var triageRepo = TestDbHelper.CreateRepository<PatientVitals>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);
        var labRepo = TestDbHelper.CreateRepository<LabOrder>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);

        var handler = new GetPatientChartQueryHandler(
            consultRepo, triageRepo, procRepo, labRepo, invoiceRepo, _clinicContext,
            patientRepo: patientRepo);

        var nonExistentId = Guid.NewGuid();

        // Act
        var chart = await handler.Handle(new GetPatientChartQuery(nonExistentId), CancellationToken.None);

        // Assert
        chart.Should().NotBeNull();
        chart.PatientId.Should().Be(nonExistentId);
        chart.PatientName.Should().Be("Registered Patient");
        chart.Demographics.Should().BeNull();
    }

    [Fact]
    public async Task Handle_EmptyGuidPatientId_ThrowsBadRequestException()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var triageRepo = TestDbHelper.CreateRepository<PatientVitals>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);
        var labRepo = TestDbHelper.CreateRepository<LabOrder>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);

        var handler = new GetPatientChartQueryHandler(consultRepo, triageRepo, procRepo, labRepo, invoiceRepo, _clinicContext);

        // Act & Assert
        var act = () => handler.Handle(new GetPatientChartQuery(Guid.Empty), CancellationToken.None);
        await act.Should().ThrowAsync<BadRequestException>();
    }

    [Fact]
    public async Task Handle_WithDentalTeethAndFindings_PopulatesDentalTeethAndConsultationDentalFindings()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var triageRepo = TestDbHelper.CreateRepository<PatientVitals>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);
        var labRepo = TestDbHelper.CreateRepository<LabOrder>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var toothRepo = TestDbHelper.CreateRepository<DentalToothRecord>(context, sieve);

        var patientId = Guid.NewGuid();
        var patient = new Patient
        {
            Id = patientId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = "PAT-DENT-001",
            FirstName = "Dent",
            LastName = "Patient",
            ContactNumber = "09171234567"
        };
        await patientRepo.AddAsync(patient, CancellationToken.None);

        var consult1Id = Guid.NewGuid();
        var consult1Date = new DateTime(2026, 10, 20, 9, 30, 0, DateTimeKind.Utc);
        var consult1 = new ConsultationEncounter
        {
            Id = consult1Id,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            PatientName = "Patient, Dent",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Santos",
            EncounterDate = consult1Date,
            Subjective = "Dental toothache",
            Objective = "Cavity on tooth 16",
            Assessment = "Dental caries",
            Plan = "Restoration and cleaning",
            IsSigned = true
        };
        await consultRepo.AddAsync(consult1, CancellationToken.None);

        var consult2Id = Guid.NewGuid();
        var consult2Date = new DateTime(2026, 10, 10, 14, 0, 0, DateTimeKind.Utc);
        var consult2 = new ConsultationEncounter
        {
            Id = consult2Id,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            PatientName = "Patient, Dent",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Reyes",
            EncounterDate = consult2Date,
            Subjective = "Routine oral exam",
            Objective = "Examined",
            Assessment = "Healthy",
            Plan = "Observation",
            IsSigned = true
        };
        await consultRepo.AddAsync(consult2, CancellationToken.None);

        // Multi-condition tooth 16 linked to consult1Id
        await toothRepo.AddAsync(new DentalToothRecord
        {
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            ConsultationId = consult1Id,
            ToothNumber = 16,
            Status = ToothStatus.Filled,
            Surface = "O",
            Notes = "Composite on occlusal",
            CreatedBy = "Dr. Prior",
            UpdatedBy = "Dr. Santos"
        }, CancellationToken.None);

        await toothRepo.AddAsync(new DentalToothRecord
        {
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            ConsultationId = consult1Id,
            ToothNumber = 16,
            Status = ToothStatus.Decayed,
            Surface = "MD",
            Notes = "Recurrent caries on mesial-distal",
            CreatedBy = "Dr. Santos"
        }, CancellationToken.None);

        // Tooth 21 linked to consult2Id
        await toothRepo.AddAsync(new DentalToothRecord
        {
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            ConsultationId = consult2Id,
            ToothNumber = 21,
            Status = ToothStatus.Healthy,
            CreatedBy = "Dr. Reyes"
        }, CancellationToken.None);

        // Tooth 36 without consultationId, but CreatedAt matches consult2Date (date fallback test)
        await toothRepo.AddAsync(new DentalToothRecord
        {
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            ConsultationId = null,
            ToothNumber = 36,
            Status = ToothStatus.Missing,
            CreatedAt = consult2Date,
            CreatedBy = "Dr. Reyes"
        }, CancellationToken.None);

        // Dental procedure with tooth tagging
        await procRepo.AddAsync(new Procedure
        {
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            PatientName = "Patient, Dent",
            ProcedureCode = "DENT-COMP",
            ProcedureName = "Composite Restoration",
            Category = "Dental",
            ToothNumber = 16,
            ToothSurface = "O",
            ScheduledAt = consult1Date,
            Status = ProcedureStatus.Completed
        }, CancellationToken.None);

        // Non-dental procedure
        await procRepo.AddAsync(new Procedure
        {
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            PatientName = "Patient, Dent",
            ProcedureCode = "GEN-VIT",
            ProcedureName = "Routine Nursing Vitals",
            Category = "General",
            ToothNumber = null,
            ScheduledAt = consult1Date,
            Status = ProcedureStatus.Completed
        }, CancellationToken.None);

        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new GetPatientChartQueryHandler(
            consultRepo, triageRepo, procRepo, labRepo, invoiceRepo, _clinicContext,
            patientRepo: patientRepo,
            dentalToothRepo: toothRepo);

        // Act
        var chart = await handler.Handle(new GetPatientChartQuery(patientId), CancellationToken.None);

        // Assert
        chart.Should().NotBeNull();
        chart.PatientId.Should().Be(patientId);

        // 1. DentalTeeth populated with RecordedBy mapping
        chart.DentalTeeth.Should().NotBeNull();
        chart.DentalTeeth!.Should().HaveCount(4);

        var tooth16Filled = chart.DentalTeeth.First(t => t.ToothNumber == 16 && t.Status == ToothStatus.Filled);
        tooth16Filled.Surface.Should().Be("O");
        tooth16Filled.RecordedBy.Should().Be("Dr. Santos"); // UpdatedBy ?? CreatedBy

        var tooth16Decay = chart.DentalTeeth.First(t => t.ToothNumber == 16 && t.Status == ToothStatus.Decayed);
        tooth16Decay.Surface.Should().Be("MD");
        tooth16Decay.RecordedBy.Should().Be("Dr. Santos"); // CreatedBy fallback

        // 2. ProcedureDto retains ToothNumber and ToothSurface
        chart.ProceduresHistory.Should().HaveCount(2);
        var dentalProc = chart.ProceduresHistory.First(p => p.ToothNumber == 16);
        dentalProc.ToothNumber.Should().Be(16);
        dentalProc.ToothSurface.Should().Be("O");

        // 3. DentalProcedures collection populated on PatientChartDto
        chart.DentalProcedures.Should().NotBeNull();
        chart.DentalProcedures!.Should().HaveCount(1);
        chart.DentalProcedures![0].ProcedureCode.Should().Be("DENT-COMP");

        // 4. ConsultationEncounterDto.DentalFindings grouping:
        // Consult 1 matches both conditions on tooth 16
        var encounter1 = chart.Consultations.First(c => c.Id == consult1Id);
        encounter1.DentalFindings.Should().NotBeNull();
        encounter1.DentalFindings!.Should().HaveCount(2);
        encounter1.DentalFindings.Should().Contain(d => d.ToothNumber == 16 && d.Status == ToothStatus.Filled);
        encounter1.DentalFindings.Should().Contain(d => d.ToothNumber == 16 && d.Status == ToothStatus.Decayed);

        // Consult 2 matches tooth 21 by ConsultationId, and tooth 36 by date fallback
        var encounter2 = chart.Consultations.First(c => c.Id == consult2Id);
        encounter2.DentalFindings.Should().NotBeNull();
        encounter2.DentalFindings!.Should().HaveCount(2);
        encounter2.DentalFindings.Should().Contain(d => d.ToothNumber == 21 && d.Status == ToothStatus.Healthy);
        encounter2.DentalFindings.Should().Contain(d => d.ToothNumber == 36 && d.Status == ToothStatus.Missing);
    }

    [Fact]
    public async Task Handle_PopulatesPastMedicalHistoriesFamilyHistoriesAndNotes()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var triageRepo = TestDbHelper.CreateRepository<PatientVitals>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);
        var labRepo = TestDbHelper.CreateRepository<LabOrder>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var medHistoryRepo = TestDbHelper.CreateRepository<PatientMedicalHistory>(context, sieve);
        var famHistoryRepo = TestDbHelper.CreateRepository<PatientFamilyHistory>(context, sieve);

        var patientId = Guid.NewGuid();
        await patientRepo.AddAsync(new Patient
        {
            Id = patientId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = "PAT-2026-00501",
            FirstName = "Bea",
            LastName = "Abellana",
            DateOfBirth = new DateOnly(1985, 11, 18),
            Sex = BiologicalSex.Female,
            ContactNumber = "09194319725",
            CustomFields = new Dictionary<string, object?>
            {
                ["personal_medical_history_notes"] = "Controlled hypertension since 2022",
                ["family_medical_history_notes"] = "Maternal diabetes mellitus"
            }
        }, CancellationToken.None);

        await medHistoryRepo.AddAsync(new PatientMedicalHistory
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            Category = MedicalHistoryCategory.MedicalHistory,
            ConditionTitle = "Hypertension",
            PhilHealthMdiseaseCode = "011",
            Status = ProblemStatus.Active,
            RecordedByStaffId = Guid.NewGuid(),
            RecordedByStaffName = "RN Myshin Amper"
        }, CancellationToken.None);

        await medHistoryRepo.AddAsync(new PatientMedicalHistory
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            Category = MedicalHistoryCategory.ProblemListItem,
            ConditionTitle = "Peptic Ulcer",
            PhilHealthMdiseaseCode = "012",
            Icd10Code = "K27",
            Status = ProblemStatus.Active,
            RecordedByStaffId = Guid.NewGuid(),
            RecordedByStaffName = "Dr. Andre Amamio"
        }, CancellationToken.None);

        await famHistoryRepo.AddAsync(new PatientFamilyHistory
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            ConditionTitle = "Diabetes Mellitus",
            PhilHealthMdiseaseCode = "006",
            Relationship = FamilyRelationship.Mother,
            ClinicalNotes = "Mother"
        }, CancellationToken.None);

        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new GetPatientChartQueryHandler(
            consultRepo, triageRepo, procRepo, labRepo, invoiceRepo, _clinicContext,
            patientRepo: patientRepo,
            medicalHistoryRepo: medHistoryRepo,
            familyHistoryRepo: famHistoryRepo);

        // Act
        var chart = await handler.Handle(new GetPatientChartQuery(patientId), CancellationToken.None);

        // Assert
        chart.PastMedicalHistories.Should().NotBeNull();
        chart.PastMedicalHistories!.Should().HaveCount(1);
        chart.PastMedicalHistories![0].ConditionTitle.Should().Be("Hypertension");
        chart.PastMedicalHistories![0].PhilHealthMdiseaseCode.Should().Be("011");

        chart.Problems.Should().NotBeNull();
        chart.Problems!.Should().HaveCount(1);
        chart.Problems![0].ProblemTitle.Should().Be("Peptic Ulcer");

        chart.FamilyHistories.Should().NotBeNull();
        chart.FamilyHistories!.Should().HaveCount(1);
        chart.FamilyHistories![0].ConditionTitle.Should().Be("Diabetes Mellitus");
        chart.FamilyHistories![0].PhilHealthMdiseaseCode.Should().Be("006");
        chart.FamilyHistories![0].Relationship.Should().Be("Mother");

        chart.PersonalMedicalHistoryNotes.Should().Be("Controlled hypertension since 2022");
        chart.FamilyMedicalHistoryNotes.Should().Be("Maternal diabetes mellitus");
    }

    [Fact]
    public async Task Handle_ReturnsBloodTypeHomeMedicationsSharedPrescriptionsAndLabObservations()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var triageRepo = TestDbHelper.CreateRepository<PatientVitals>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);
        var labRepo = TestDbHelper.CreateRepository<LabOrder>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var homeMedRepo = TestDbHelper.CreateRepository<PatientHomeMedication>(context, sieve);
        var shareImportRepo = TestDbHelper.CreateRepository<ShareImport>(context, sieve);

        var patientId = Guid.NewGuid();
        await patientRepo.AddAsync(new Patient
        {
            Id = patientId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = "PAT-2026-307",
            FirstName = "Ana",
            LastName = "Villanueva",
            ContactNumber = "+639171112222",
            AlternateContactNumber = "+639189998888",
            BloodType = BloodType.BPositive,
            Nationality = "Filipino",
            Religion = "Catholic",
            Occupation = "Engineer"
        }, CancellationToken.None);

        await homeMedRepo.AddAsync(new PatientHomeMedication
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            GenericDrugName = "Paracetamol",
            DoseStrength = "500 mg",
            Frequency = "Every 6 hours PRN",
            Route = "Oral",
            IsActive = true,
            Source = "PatientShare"
        }, CancellationToken.None);

        var labOrder = new LabOrder
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            OrderNumber = "EXT-SH-307-001",
            PatientId = patientId,
            PatientName = "Villanueva, Ana",
            IsSigned = true,
            Status = LabOrderStatus.CompletedWithExternalReport,
            ExternalLabName = "Hi-Precision Diagnostics"
        };
        labOrder.Items.Add(new LabOrderItem
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            LabOrderId = labOrder.Id,
            TestName = "CBC",
            Category = "Hematology"
        });
        labOrder.Observations.Add(new LabObservation
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            LabOrderId = labOrder.Id,
            AnalyteCode = "HEMOGLOBIN",
            AnalyteName = "Hemoglobin",
            ValueText = "13.8",
            NumericValue = 13.8m,
            Unit = "g/dL"
        });
        await labRepo.AddAsync(labOrder, CancellationToken.None);

        await shareImportRepo.AddAsync(new ShareImport
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            Status = ShareImportStatus.Imported,
            ItemsJson = System.Text.Json.JsonSerializer.Serialize(new[]
            {
                new ClinicEz.Shared.Interoperability.ShareItemDto
                {
                    Kind = "prescription",
                    Name = "RX-2026-0099",
                    Status = "Issued",
                    Attributes = new Dictionary<string, string>
                    {
                        ["prescriptionNumber"] = "RX-2026-0099",
                        ["orderingFacilityName"] = "St. Luke's Clinic",
                        ["prescriberName"] = "Dr. Tan"
                    },
                    Children =
                    [
                        new ClinicEz.Shared.Interoperability.ShareItemDto
                        {
                            Kind = "prescriptionLine",
                            Name = "Amoxicillin",
                            Attributes = new Dictionary<string, string>
                            {
                                ["genericName"] = "Amoxicillin",
                                ["dosage"] = "500 mg",
                                ["frequency"] = "TID"
                            }
                        }
                    ]
                },
                new ClinicEz.Shared.Interoperability.ShareItemDto
                {
                    Kind = "consultation",
                    Name = "Acute Bronchitis",
                    Detail = "Persistent cough, supportive care"
                },
                new ClinicEz.Shared.Interoperability.ShareItemDto
                {
                    Kind = "imagingResult",
                    Name = "XRay - Chest",
                    Detail = "Normal Chest X-Ray"
                }
            })
        }, CancellationToken.None);

        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new GetPatientChartQueryHandler(
            consultRepo, triageRepo, procRepo, labRepo, invoiceRepo, _clinicContext,
            patientRepo: patientRepo,
            homeMedicationRepo: homeMedRepo,
            shareImportRepo: shareImportRepo);

        // Act
        var chart = await handler.Handle(new GetPatientChartQuery(patientId), CancellationToken.None);

        // Assert
        chart.Demographics.Should().NotBeNull();
        chart.Demographics!.BloodType.Should().Be("B+");
        chart.Demographics.Nationality.Should().Be("Filipino");
        chart.Demographics.Religion.Should().Be("Catholic");
        chart.Demographics.Occupation.Should().Be("Engineer");
        chart.Demographics.AlternateContactNumber.Should().Be("+639189998888");

        chart.HomeMedications.Should().NotBeNull();
        chart.HomeMedications!.Should().ContainSingle(m => m.GenericDrugName == "Paracetamol" && m.DoseStrength == "500 mg" && m.IsActive);

        chart.SharedPrescriptions.Should().NotBeNull();
        chart.SharedPrescriptions!.Should().ContainSingle(r => r.PrescriptionNumber == "RX-2026-0099" && r.Lines.Count == 1 && r.Lines[0].MedicationName == "Amoxicillin");

        chart.SharedRecords.Should().NotBeNull();
        chart.SharedRecords!.Should().ContainSingle(r => r.Kind == "consultation" && r.CategoryLabel == "Past Consultation" && r.Name == "Acute Bronchitis");
        chart.SharedRecords!.Should().ContainSingle(r => r.Kind == "imagingResult" && r.CategoryLabel == "Imaging Results" && r.Name == "XRay - Chest");

        chart.LabOrdersHistory.Should().ContainSingle();
        chart.LabOrdersHistory[0].Observations.Should().ContainSingle(o => o.AnalyteName == "Hemoglobin" && o.ValueText == "13.8");
    }

    [Fact]
    public async Task Handle_LegacyMedicalHistoryFallback_ExcludesGenericAllergyAndCombinedDuplicateOthersRow()
    {
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var triageRepo = TestDbHelper.CreateRepository<PatientVitals>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);
        var labRepo = TestDbHelper.CreateRepository<LabOrder>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var medHistoryRepo = TestDbHelper.CreateRepository<PatientMedicalHistory>(context, sieve);

        var patientId = Guid.NewGuid();
        await patientRepo.AddAsync(new Patient
        {
            Id = patientId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = "PAT-2026-336",
            FirstName = "Clara",
            LastName = "Reyes",
            Sex = BiologicalSex.Female,
            ContactNumber = "09170000336"
        }, CancellationToken.None);

        await medHistoryRepo.AddAsync(new PatientMedicalHistory
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            Category = MedicalHistoryCategory.MedicalHistory,
            ConditionTitle = "Acute Tonsillitis",
            Status = ProblemStatus.Active
        }, CancellationToken.None);
        await medHistoryRepo.AddAsync(new PatientMedicalHistory
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            Category = MedicalHistoryCategory.MedicalHistory,
            ConditionTitle = "Chickenpox",
            Status = ProblemStatus.Active
        }, CancellationToken.None);
        await medHistoryRepo.AddAsync(new PatientMedicalHistory
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            Category = MedicalHistoryCategory.MedicalHistory,
            ConditionTitle = "Allergy",
            PhilHealthMdiseaseCode = "001",
            Status = ProblemStatus.Active
        }, CancellationToken.None);
        await medHistoryRepo.AddAsync(new PatientMedicalHistory
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            Category = MedicalHistoryCategory.MedicalHistory,
            ConditionTitle = "Acute Tonsillitis, Chickenpox",
            PhilHealthMdiseaseCode = "998",
            SpecificDescription = "Acute Tonsillitis, Chickenpox",
            Status = ProblemStatus.Active
        }, CancellationToken.None);

        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new GetPatientChartQueryHandler(
            consultRepo, triageRepo, procRepo, labRepo, invoiceRepo, _clinicContext,
            patientRepo: patientRepo,
            medicalHistoryRepo: medHistoryRepo);

        var chart = await handler.Handle(new GetPatientChartQuery(patientId), CancellationToken.None);

        chart.Problems.Should().NotBeNull();
        chart.Problems!.Select(p => p.ProblemTitle).Should().BeEquivalentTo(["Acute Tonsillitis", "Chickenpox"]);
    }

    [Fact]
    public async Task Handle_PrioritizesMeasuredVitalsOverNewerNoteOnlyStub_AndReturnsDraftConsultationsSeparately()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var triageRepo = TestDbHelper.CreateRepository<PatientVitals>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);
        var labRepo = TestDbHelper.CreateRepository<LabOrder>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);

        var patientId = Guid.NewGuid();
        await patientRepo.AddAsync(new Patient
        {
            Id = patientId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = "V1-000004",
            FirstName = "Clinic",
            LastName = "Z",
            DateOfBirth = new DateOnly(1999, 4, 4),
            Sex = BiologicalSex.Female,
            ContactNumber = "09170000004"
        }, CancellationToken.None);

        // Older standalone VitalSign with full measurements
        var standaloneVitalsId = Guid.NewGuid();
        await triageRepo.AddAsync(new PatientVitals
        {
            Id = standaloneVitalsId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            RecordedAt = new DateTime(2026, 2, 2, 9, 0, 0, DateTimeKind.Utc),
            SystolicBp = 120,
            DiastolicBp = 80,
            HeartRateBpm = 72,
            TemperatureCelsius = 36.0m,
            RespiratoryRateBreathsPerMin = 16,
            OxygenSaturationPercent = 99m,
            HeightCm = 160m,
            WeightKg = 50m,
            Bmi = 19.53m
        }, CancellationToken.None);

        // Newer PreAssessmentNote-only row with NULL numeric measurements
        var noteOnlyVitalsId = Guid.NewGuid();
        await triageRepo.AddAsync(new PatientVitals
        {
            Id = noteOnlyVitalsId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            RecordedAt = new DateTime(2026, 9, 9, 8, 0, 0, DateTimeKind.Utc),
            PreAssessmentNotes = "Follow-up intake notes"
        }, CancellationToken.None);

        // One signed encounter + one historical In Progress (unsigned) encounter with dispensed v1 Rx
        var signedId = Guid.NewGuid();
        var draftId = Guid.NewGuid();
        await consultRepo.AddAsync(new ConsultationEncounter
        {
            Id = signedId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            PatientName = "Z, Clinic",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Signed",
            EncounterDate = new DateTime(2026, 2, 4, 10, 0, 0, DateTimeKind.Utc),
            Subjective = "Signed visit",
            IsSigned = true,
            SignedAt = new DateTime(2026, 2, 4, 10, 30, 0, DateTimeKind.Utc)
        }, CancellationToken.None);

        var draftEncounter = new ConsultationEncounter
        {
            Id = draftId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            PatientName = "Z, Clinic",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Draft",
            EncounterDate = new DateTime(2026, 2, 2, 10, 0, 0, DateTimeKind.Utc),
            Subjective = "Checkup",
            PrescriptionNumber = "EZDN83DH1",
            RxDispenseStatus = PrescriptionDispenseStatus.DispensedExternally,
            IsSigned = false
        };
        draftEncounter.Prescriptions.Add(new PrescriptionItem
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            ConsultationEncounterId = draftId,
            GenericName = "VITAMINS INTRAVENOUS",
            Dosage = "1 mL",
            Form = "VIAL",
            Sig = "1 mL OD",
            Quantity = 1,
            UniquePrescriptionSecurityCode = "EZDN83DH1",
            IsDispensed = true,
            IsClinicDispensed = true,
            ClinicDispensedAt = new DateTime(2026, 9, 21, 9, 0, 0, DateTimeKind.Utc),
            DispensingPersonnel = "RPh One"
        });
        await consultRepo.AddAsync(draftEncounter, CancellationToken.None);

        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new GetPatientChartQueryHandler(
            consultRepo, triageRepo, procRepo, labRepo, invoiceRepo, _clinicContext,
            patientRepo: patientRepo);

        // Act
        var chart = await handler.Handle(new GetPatientChartQuery(patientId), CancellationToken.None);

        // Assert 1: VitalsHistory[0] is the measured standalone vitals row while note-only row is still preserved
        chart.VitalsHistory.Should().HaveCount(2);
        chart.VitalsHistory[0].Id.Should().Be(standaloneVitalsId);
        chart.VitalsHistory[0].SystolicBp.Should().Be(120);
        chart.VitalsHistory[0].RespiratoryRateBreathsPerMin.Should().Be(16);
        chart.VitalsHistory[1].Id.Should().Be(noteOnlyVitalsId);

        // Assert 2: TotalVisits & Consultations remain strictly signed-only
        chart.TotalVisits.Should().Be(1);
        chart.Consultations.Should().ContainSingle(c => c.Id == signedId);

        // Assert 3: DraftConsultations exposes the historical unsigned consultation with Rx serial + dispense info
        chart.DraftConsultations.Should().NotBeNull();
        chart.DraftConsultations!.Should().ContainSingle(c => c.Id == draftId);
        var draftDto = chart.DraftConsultations![0];
        draftDto.IsSigned.Should().BeFalse();
        draftDto.Prescriptions.Should().ContainSingle();
        draftDto.Prescriptions[0].UniquePrescriptionSecurityCode.Should().Be("EZDN83DH1");
        draftDto.Prescriptions[0].IsDispensed.Should().BeTrue();
        draftDto.Prescriptions[0].DispensingPersonnel.Should().Be("RPh One");
    }

    [Fact]
    public async Task Handle_VitalsHistory_ProjectsAll13EnrichedFieldsAndMapperFallback()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var triageRepo = TestDbHelper.CreateRepository<PatientVitals>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);
        var labRepo = TestDbHelper.CreateRepository<LabOrder>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);

        var patientId = Guid.NewGuid();
        var encounterId = Guid.NewGuid();
        await patientRepo.AddAsync(new Patient
        {
            Id = patientId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = "PAT-2026-VIT13",
            FirstName = "Elena",
            LastName = "Gomez",
            DateOfBirth = new DateOnly(1990, 5, 12),
            Sex = BiologicalSex.Female,
            ContactNumber = "09171230013"
        }, CancellationToken.None);

        var enrichedVitalsId = Guid.NewGuid();
        await triageRepo.AddAsync(new PatientVitals
        {
            Id = enrichedVitalsId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            ConsultationEncounterId = encounterId,
            RecordedAt = new DateTime(2026, 11, 20, 10, 0, 0, DateTimeKind.Utc),
            SystolicBp = 128,
            DiastolicBp = 82,
            BloodGlucoseRandomMgDl = 142.5m,
            VisionChartTypeCode = "SNELLEN",
            VisualAcuityLeft = "20/40",
            VisualAcuityRight = "20/30",
            VisionBothEyes = "20/25",
            VisionCorrectedLeft = "20/20",
            VisionCorrectedRight = "20/20",
            VisionCorrectedBoth = "20/20",
            NearVisionLeft = "J1",
            NearVisionRight = "J2",
            NearVisionBoth = "J1",
            VisualAcuityRemarks = "Wears progressive lenses",
            HasSamFormAccomplished = true,
            SamFormCode = "SAM-2026-01",
            RosCategory = RosSystem.Heent
        }, CancellationToken.None);

        var minimalVitalsId = Guid.NewGuid();
        await triageRepo.AddAsync(new PatientVitals
        {
            Id = minimalVitalsId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            RecordedAt = new DateTime(2026, 11, 10, 8, 0, 0, DateTimeKind.Utc),
            HeartRateBpm = 74
        }, CancellationToken.None);

        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new GetPatientChartQueryHandler(
            consultRepo, triageRepo, procRepo, labRepo, invoiceRepo, _clinicContext,
            patientRepo: patientRepo);

        // Act
        var chart = await handler.Handle(new GetPatientChartQuery(patientId), CancellationToken.None);

        // Assert enriched fields round-trip on newest measured record
        chart.VitalsHistory.Should().HaveCount(2);
        var enriched = chart.VitalsHistory[0];
        enriched.Id.Should().Be(enrichedVitalsId);
        enriched.TenantId.Should().Be(_tenantId);
        enriched.ConsultationEncounterId.Should().Be(encounterId);
        enriched.BloodGlucoseRandomMgDl.Should().Be(142.5m);
        enriched.VisionChartTypeCode.Should().Be("SNELLEN");
        enriched.VisualAcuityLeft.Should().Be("20/40");
        enriched.VisualAcuityRight.Should().Be("20/30");
        enriched.VisionBothEyes.Should().Be("20/25");
        enriched.VisionCorrectedLeft.Should().Be("20/20");
        enriched.VisionCorrectedRight.Should().Be("20/20");
        enriched.VisionCorrectedBoth.Should().Be("20/20");
        enriched.NearVisionLeft.Should().Be("J1");
        enriched.NearVisionRight.Should().Be("J2");
        enriched.NearVisionBoth.Should().Be("J1");
        enriched.VisualAcuityRemarks.Should().Be("Wears progressive lenses");
        enriched.HasSamFormAccomplished.Should().BeTrue();
        enriched.SamFormCode.Should().Be("SAM-2026-01");
        enriched.RosCategory.Should().Be(RosSystem.Heent.ToString());
        enriched.RosCategoryLabel.Should().NotBeNullOrWhiteSpace();

        // Assert null defaults on minimal row
        var minimal = chart.VitalsHistory[1];
        minimal.Id.Should().Be(minimalVitalsId);
        minimal.ConsultationEncounterId.Should().BeNull();
        minimal.BloodGlucoseRandomMgDl.Should().BeNull();
        minimal.VisionChartTypeCode.Should().BeNull();
        minimal.VisionBothEyes.Should().BeNull();
        minimal.VisionCorrectedLeft.Should().BeNull();
        minimal.VisionCorrectedRight.Should().BeNull();
        minimal.VisionCorrectedBoth.Should().BeNull();
        minimal.NearVisionLeft.Should().BeNull();
        minimal.NearVisionRight.Should().BeNull();
        minimal.NearVisionBoth.Should().BeNull();
        minimal.VisualAcuityRemarks.Should().BeNull();
        minimal.HasSamFormAccomplished.Should().BeNull();
        minimal.SamFormCode.Should().BeNull();

        // Assert TriageVitalsMapper tenantIdFallback behavior directly for null and empty TenantId
        var nullTenantEntity = new PatientVitals { Id = Guid.NewGuid(), ClinicId = _clinicId, PatientId = patientId, TenantId = null! };
        TriageVitalsMapper.ToDto(nullTenantEntity, tenantIdFallback: _tenantId).TenantId.Should().Be(_tenantId);
        TriageVitalsMapper.ToDto(nullTenantEntity).TenantId.Should().BeEmpty();

        var emptyTenantEntity = new PatientVitals { Id = Guid.NewGuid(), ClinicId = _clinicId, PatientId = patientId, TenantId = string.Empty };
        TriageVitalsMapper.ToDto(emptyTenantEntity, tenantIdFallback: _tenantId).TenantId.Should().Be(_tenantId);
        TriageVitalsMapper.ToDto(emptyTenantEntity).TenantId.Should().BeEmpty();
    }

    [Fact]
    public async Task Handle_NcdRiskAssessments_ReturnsFullNewestFirstHistoryExcludesSoftDeletedAndMatchesLatest()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var triageRepo = TestDbHelper.CreateRepository<PatientVitals>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);
        var labRepo = TestDbHelper.CreateRepository<LabOrder>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var ncdRepo = TestDbHelper.CreateRepository<NcdRiskAssessment>(context, sieve);

        var patientId = Guid.NewGuid();
        await patientRepo.AddAsync(new Patient
        {
            Id = patientId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = "PAT-2026-NCD01",
            FirstName = "Marco",
            LastName = "Santos",
            DateOfBirth = new DateOnly(1972, 3, 15),
            Sex = BiologicalSex.Male,
            ContactNumber = "09171239901"
        }, CancellationToken.None);

        var oldestId = Guid.NewGuid();
        var tieOlderCreatedId = Guid.NewGuid();
        var tieNewerCreatedId = Guid.NewGuid();
        var deletedNewerId = Guid.NewGuid();

        await ncdRepo.AddAsync(new NcdRiskAssessment
        {
            Id = oldestId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            AssessmentDate = new DateTime(2026, 1, 10, 9, 0, 0, DateTimeKind.Utc),
            CreatedAt = new DateTime(2026, 1, 10, 9, 5, 0, DateTimeKind.Utc),
            CreatedBy = "Nurse A",
            RiskBand = "BandB",
            CalculatedRiskScorePercent = 14.5m,
            FastingBloodSugarMgDl = 112m,
            TotalCholesterolMgDl = 210m,
            Remarks = "Baseline assessment"
        }, CancellationToken.None);

        await ncdRepo.AddAsync(new NcdRiskAssessment
        {
            Id = tieOlderCreatedId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            AssessmentDate = new DateTime(2026, 6, 15, 0, 0, 0, DateTimeKind.Utc),
            CreatedAt = new DateTime(2026, 6, 15, 8, 0, 0, DateTimeKind.Utc),
            CreatedBy = "Nurse B",
            RiskBand = "BandC",
            CalculatedRiskScorePercent = 22.0m,
            FastingBloodSugarMgDl = 128m,
            TotalCholesterolMgDl = 230m,
            Remarks = "Morning check"
        }, CancellationToken.None);

        await ncdRepo.AddAsync(new NcdRiskAssessment
        {
            Id = tieNewerCreatedId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            AssessmentDate = new DateTime(2026, 6, 15, 0, 0, 0, DateTimeKind.Utc),
            CreatedAt = new DateTime(2026, 6, 15, 14, 0, 0, DateTimeKind.Utc),
            CreatedBy = "Dr. Cruz",
            RiskBand = "BandA",
            CalculatedRiskScorePercent = 8.2m,
            FastingBloodSugarMgDl = 95m,
            TotalCholesterolMgDl = 175m,
            Remarks = "Confirmed repeat"
        }, CancellationToken.None);

        await ncdRepo.AddAsync(new NcdRiskAssessment
        {
            Id = deletedNewerId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            AssessmentDate = new DateTime(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc),
            CreatedAt = new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc),
            RiskBand = "BandE",
            CalculatedRiskScorePercent = 35.0m,
            IsDeleted = true,
            DeletedAt = new DateTime(2026, 12, 1, 10, 5, 0, DateTimeKind.Utc),
            DeletedBy = "Dr. Cruz",
            VoidReason = "Entered for wrong patient"
        }, CancellationToken.None);

        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new GetPatientChartQueryHandler(
            consultRepo, triageRepo, procRepo, labRepo, invoiceRepo, _clinicContext,
            ncdRepo: ncdRepo,
            patientRepo: patientRepo);

        // Act
        var chart = await handler.Handle(new GetPatientChartQuery(patientId), CancellationToken.None);

        // Assert
        chart.NcdAssessmentsHistory.Should().NotBeNull();
        chart.NcdAssessmentsHistory!.Should().HaveCount(3);
        chart.NcdAssessmentsHistory!.Select(n => n.Id).Should().ContainInOrder(
            tieNewerCreatedId,
            tieOlderCreatedId,
            oldestId);
        chart.NcdAssessmentsHistory!.Should().NotContain(n => n.Id == deletedNewerId);

        chart.LatestNcdAssessment.Should().NotBeNull();
        chart.LatestNcdAssessment.Should().BeEquivalentTo(chart.NcdAssessmentsHistory![0]);
        chart.LatestNcdAssessment!.CreatedBy.Should().Be("Dr. Cruz");
        chart.LatestNcdAssessment.RiskBand.Should().Be("BandA");
        chart.LatestNcdAssessment.CalculatedRiskScorePercent.Should().Be(8.2m);
        chart.LatestNcdAssessment.FastingBloodSugarMgDl.Should().Be(95m);
        chart.LatestNcdAssessment.TotalCholesterolMgDl.Should().Be(175m);
        chart.LatestNcdAssessment.Remarks.Should().Be("Confirmed repeat");
    }

    [Fact]
    public async Task Handle_NcdRiskAssessments_WhenEmpty_ReturnsEmptyHistoryAndNullLatest()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var triageRepo = TestDbHelper.CreateRepository<PatientVitals>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);
        var labRepo = TestDbHelper.CreateRepository<LabOrder>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var ncdRepo = TestDbHelper.CreateRepository<NcdRiskAssessment>(context, sieve);

        var patientId = Guid.NewGuid();
        await patientRepo.AddAsync(new Patient
        {
            Id = patientId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = "PAT-2026-NCD00",
            FirstName = "Lina",
            LastName = "Torres",
            ContactNumber = "09171230000"
        }, CancellationToken.None);
        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new GetPatientChartQueryHandler(
            consultRepo, triageRepo, procRepo, labRepo, invoiceRepo, _clinicContext,
            ncdRepo: ncdRepo,
            patientRepo: patientRepo);

        // Act
        var chart = await handler.Handle(new GetPatientChartQuery(patientId), CancellationToken.None);

        // Assert
        chart.NcdAssessmentsHistory.Should().NotBeNull();
        chart.NcdAssessmentsHistory!.Should().BeEmpty();
        chart.LatestNcdAssessment.Should().BeNull();
    }

    [Fact]
    public async Task Handle_PhysicalExams_ProjectsOrderedExamsFindingsAndProfile()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var consultRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var triageRepo = TestDbHelper.CreateRepository<PatientVitals>(context, sieve);
        var procRepo = TestDbHelper.CreateRepository<Procedure>(context, sieve);
        var labRepo = TestDbHelper.CreateRepository<LabOrder>(context, sieve);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var peRepo = TestDbHelper.CreateRepository<PatientPhysicalExam>(context, sieve);

        var patientId = Guid.NewGuid();
        await patientRepo.AddAsync(new Patient
        {
            Id = patientId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientCode = "PAT-2026-PE01",
            FirstName = "Ramon",
            LastName = "Bautista",
            ContactNumber = "09171234444"
        }, CancellationToken.None);

        var olderExamId = Guid.NewGuid();
        var olderExam = new PatientPhysicalExam
        {
            Id = olderExamId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            ExamDate = new DateTime(2026, 2, 1, 9, 0, 0, DateTimeKind.Utc),
            ExaminedByStaffName = "Dr. Reyes",
            GeneralSurveyStatus = GeneralSurveyStatus.Normal,
            ChestLungsRemarks = "Clear breath sounds"
        };
        olderExam.Findings.Add(new PatientPhysicalExamFinding
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PhysicalExamId = olderExamId,
            System = PhysicalExamSystem.Chest,
            IsNormal = true,
            FindingTitle = "Essentially normal",
            PhilHealthFindingCode = "6"
        });

        var latestExamId = Guid.NewGuid();
        var encounterId = Guid.NewGuid();
        var latestExam = new PatientPhysicalExam
        {
            Id = latestExamId,
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PatientId = patientId,
            ConsultationEncounterId = encounterId,
            ExamDate = new DateTime(2026, 10, 12, 11, 30, 0, DateTimeKind.Utc),
            ExaminedByStaffId = Guid.NewGuid(),
            ExaminedByStaffName = "Dr. Villanueva",
            GeneralSurveyStatus = GeneralSurveyStatus.Abnormal,
            GeneralSurveyRemarks = "Mild respiratory distress",
            HeentRemarks = "Tonsillar congestion",
            ChestLungsRemarks = "Bilateral wheezes",
            HeartRemarks = "Regular rate and rhythm"
        };
        latestExam.Findings.Add(new PatientPhysicalExamFinding
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PhysicalExamId = latestExamId,
            System = PhysicalExamSystem.Chest,
            IsNormal = false,
            FindingTitle = "Wheezes",
            PhilHealthFindingCode = "5",
            BodySite = "Lower lung fields",
            Laterality = "Bilateral"
        });
        latestExam.Findings.Add(new PatientPhysicalExamFinding
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            ClinicId = _clinicId,
            PhysicalExamId = latestExamId,
            System = PhysicalExamSystem.Heent,
            IsNormal = false,
            FindingTitle = "Tonsillopharyngeal congestion",
            PhilHealthFindingCode = "4"
        });

        await peRepo.AddAsync(olderExam, CancellationToken.None);
        await peRepo.AddAsync(latestExam, CancellationToken.None);
        await uow.SaveChangesAsync(CancellationToken.None);

        var handler = new GetPatientChartQueryHandler(
            consultRepo, triageRepo, procRepo, labRepo, invoiceRepo, _clinicContext,
            patientRepo: patientRepo,
            physicalExamRepo: peRepo);

        // Act
        var chart = await handler.Handle(new GetPatientChartQuery(patientId), CancellationToken.None);

        // Assert
        chart.PhysicalExams.Should().NotBeNull();
        chart.PhysicalExams!.Should().HaveCount(2);
        chart.PhysicalExams![0].Id.Should().Be(latestExamId);
        chart.PhysicalExams![0].ConsultationEncounterId.Should().Be(encounterId);
        chart.PhysicalExams![0].ExamDate.Should().Be(new DateOnly(2026, 10, 12));
        chart.PhysicalExams![0].ExaminedByStaffName.Should().Be("Dr. Villanueva");
        chart.PhysicalExams![0].GeneralSurveyStatus.Should().Be("Abnormal");
        chart.PhysicalExams![0].GeneralSurveyRemarks.Should().Be("Mild respiratory distress");
        chart.PhysicalExams![0].ChestRemarks.Should().Be("Bilateral wheezes");
        chart.PhysicalExams![0].HeentRemarks.Should().Be("Tonsillar congestion");
        chart.PhysicalExams![0].Findings.Should().HaveCount(2);
        chart.PhysicalExams![0].Findings!.Should().ContainSingle(f =>
            f.System == "Chest" &&
            !f.IsNormal &&
            f.FindingTitle == "Wheezes" &&
            f.PhilHealthFindingCode == "5" &&
            f.BodySite == "Lower lung fields" &&
            f.Laterality == "Bilateral");
        chart.PhysicalExams![1].Id.Should().Be(olderExamId);

        chart.LatestPhysicalExam.Should().NotBeNull();
        chart.LatestPhysicalExam!.Id.Should().Be(latestExamId);

        chart.PhysicalExamProfile.Should().NotBeNull();
        chart.PhysicalExamProfile!.Id.Should().Be(latestExamId);
        chart.PhysicalExamProfile.ChestId.Should().Be("5");
        chart.PhysicalExamProfile.ChestRemarks.Should().Be("Bilateral wheezes");
        chart.PhysicalExamProfile.HeentId.Should().Be("4");
        chart.PhysicalExamProfile.HeentRemarks.Should().Be("Tonsillar congestion");
        chart.PhysicalExamProfile.HeartId.Should().Be("5");
    }
}
