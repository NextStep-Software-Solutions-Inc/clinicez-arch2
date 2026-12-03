using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClosedXML.Excel;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Appointments.Search;
using ClinicEz.Clinic.Application.Features.Consultations.Search;
using ClinicEz.Clinic.Application.Features.Dental.Search;
using ClinicEz.Clinic.Application.Features.HealthScreenings.Commands;
using ClinicEz.Clinic.Application.Features.LabOrders.Commands;
using ClinicEz.Clinic.Application.Features.LabOrders.Queries;
using ClinicEz.Clinic.Application.Features.LabOrders.Search;
using ClinicEz.Clinic.Application.Features.Prescriptions.DTOs;
using ClinicEz.Clinic.Application.Features.Prescriptions.Queries;
using ClinicEz.Clinic.Application.Features.Reports.DTOs;
using ClinicEz.Clinic.Application.Features.Yakap.Queries.GetEligibleYakapEncounters;
using ClinicEz.Clinic.Application.Features.Yakap.WireBuilders;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests;

public sealed class MarkdownBackendSupportTests
{
    private const string RichMarkdown =
        "### Clinical Summary\n**Acute URI** with *mild pharyngitis* and `WBC_count` 9.8.\n- [x] Hydration advised\n- [ ] Follow up if fever >38.5C\n\n> Monitor red flags closely.\n\n| Parameter | Value |\n| --- | --- |\n| Temp | 37.8C |";

    private static FacilitySettings CreateFacility(Guid? clinicId = null) => new()
    {
        Id = Guid.NewGuid(),
        TenantId = "tenant-md-001",
        ClinicId = clinicId ?? Guid.NewGuid(),
        ClinicName = "St. Jude Family Clinic",
        LetterheadHeader = "St. Jude Family Clinic",
        LetterheadAddress = "124 Rizal Ave, Manila",
        LetterheadContact = "(02) 8876-5432",
        AccreditationNumber = "H91000001",
        PrimaryColorHex = "#0D6963",
        PaperSize = "A4"
    };

    private static Patient CreatePatient(Guid clinicId) => new()
    {
        Id = Guid.NewGuid(),
        TenantId = "tenant-md-001",
        ClinicId = clinicId,
        PatientCode = "PAT-2026-0042",
        FirstName = "Maria",
        LastName = "Santos",
        DateOfBirth = new DateOnly(1990, 4, 15),
        Sex = BiologicalSex.Female,
        CivilStatus = CivilStatus.Single,
        ContactNumber = "09171234567",
        PhilHealthNumber = "123456789012"
    };

    private static void AssertValidPdf(byte[] bytes)
    {
        bytes.Should().NotBeNull();
        bytes.Length.Should().BeGreaterThan(1000);
        Encoding.ASCII.GetString(bytes, 0, 5).Should().Be("%PDF-");
    }

    // =========================================================================
    // 1. ClinicDocumentPdfService — Rich Markdown rendering & stripped Census
    // =========================================================================

    [Fact]
    public void ClinicDocumentPdfService_GenerateMedicalCertificatePdf_WithRichMarkdown_ProducesValidPdf()
    {
        var clinicId = Guid.NewGuid();
        var settings = CreateFacility(clinicId);
        var patient = CreatePatient(clinicId);
        var pdfService = new ClinicDocumentPdfService();

        var singleLineCert = new MedicalCertificate
        {
            Id = Guid.NewGuid(),
            TenantId = settings.TenantId,
            ClinicId = clinicId,
            CertificateNumber = "MC-20261201-0001",
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Jose Rizal",
            PrcLicenseNumber = "PRC-0149281",
            IssueDate = new DateOnly(2026, 12, 1),
            Diagnosis = "**Acute Upper Respiratory Tract Infection** (*J06.9*)",
            ClinicalFindings = RichMarkdown,
            FitnessStatus = "FitWithRestrictions",
            RecommendedRestDays = 3,
            RestStartDate = new DateOnly(2026, 12, 1),
            RestEndDate = new DateOnly(2026, 12, 3),
            Purpose = "**Employment** / *HR Medical Clearance*",
            Remarks = "### Return-to-Work Notes\n- [x] Rest 72 hours\n- Avoid **strenuous** activity"
        };

        var multiLineCert = new MedicalCertificate
        {
            Id = Guid.NewGuid(),
            TenantId = settings.TenantId,
            ClinicId = clinicId,
            CertificateNumber = "MC-20261201-0002",
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Jose Rizal",
            PrcLicenseNumber = "PRC-0149281",
            IssueDate = new DateOnly(2026, 12, 1),
            Diagnosis = "### Primary Impressions\n- **Acute URI** (J06.9)\n- *Allergic Rhinitis*",
            ClinicalFindings = RichMarkdown,
            FitnessStatus = "UnfitToWork",
            Purpose = "School",
            Remarks = "Follow-up in `3 days`"
        };

        AssertValidPdf(pdfService.GenerateMedicalCertificatePdf(singleLineCert, settings, patient));
        AssertValidPdf(pdfService.GenerateMedicalCertificatePdf(multiLineCert, settings, patient));
    }

    [Fact]
    public void ClinicDocumentPdfService_GenerateReferralLetterPdf_WithRichMarkdownAndNullFallbacks_ProducesValidPdf()
    {
        var clinicId = Guid.NewGuid();
        var settings = CreateFacility(clinicId);
        var patient = CreatePatient(clinicId);
        var pdfService = new ClinicDocumentPdfService();

        var richReferral = new ReferralLetter
        {
            Id = Guid.NewGuid(),
            TenantId = settings.TenantId,
            ClinicId = clinicId,
            ReferralNumber = "REF-20261201-0001",
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            ReferringDoctorId = Guid.NewGuid(),
            ReferringDoctorName = "Dr. Jose Rizal",
            ReferringDoctorPrcNumber = "PRC-0149281",
            ReferredToFacility = "Philippine Heart Center",
            ReferredDepartment = "Cardiology",
            ReferredToDoctor = "Dr. Elena Reyes",
            ReferralDate = new DateOnly(2026, 12, 1),
            Urgency = "Urgent",
            ProvisionalDiagnosis = "**Hypertensive Urgency** — *Rule out ACS*",
            ReasonForReferral = "### Specialist Evaluation\n- Persistent BP `180/110`\n- [x] ECG done",
            ClinicalSummary = RichMarkdown,
            CurrentMedications = "- **Amlodipine** 10mg OD\n- *Losartan* 50mg OD",
            AttachedDiagnostics = "1. **12-Lead ECG** (Normal sinus rhythm)\n2. `CBC` + Lipid Panel"
        };

        var fallbackReferral = new ReferralLetter
        {
            Id = Guid.NewGuid(),
            TenantId = settings.TenantId,
            ClinicId = clinicId,
            ReferralNumber = "REF-20261201-0002",
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            ReferringDoctorId = Guid.NewGuid(),
            ReferringDoctorName = "Dr. Jose Rizal",
            ReferringDoctorPrcNumber = "PRC-0149281",
            ReferredToFacility = "General Hospital",
            ReferredDepartment = "Internal Medicine",
            ReferralDate = new DateOnly(2026, 12, 1),
            ProvisionalDiagnosis = "**Hypertension**",
            ReasonForReferral = "Further workup",
            ClinicalSummary = "Elevated BP on repeat visits",
            CurrentMedications = null,
            AttachedDiagnostics = null
        };

        AssertValidPdf(pdfService.GenerateReferralLetterPdf(richReferral, settings, patient));
        AssertValidPdf(pdfService.GenerateReferralLetterPdf(fallbackReferral, settings, patient));
    }

    [Fact]
    public void ClinicDocumentPdfService_GenerateLabRequisitionAndPrescriptionAndCensusPdfs_WithRichMarkdown_ProduceValidPdfs()
    {
        var clinicId = Guid.NewGuid();
        var settings = CreateFacility(clinicId);
        var patient = CreatePatient(clinicId);
        var pdfService = new ClinicDocumentPdfService();

        var labSlip = new LabOrderSlipDto(
            OrderId: Guid.NewGuid(),
            OrderNumber: "LAB-20261201-001",
            OrderDate: DateTime.UtcNow,
            ClinicName: settings.ClinicName,
            ClinicAddress: settings.LetterheadAddress!,
            ClinicContact: settings.LetterheadContact!,
            DoctorName: "Dr. Jose Rizal",
            DoctorPrcLicense: "PRC-0149281",
            DoctorPtr: "PTR-9999",
            PatientId: patient.Id,
            PatientName: "Maria Santos",
            PatientAge: 36,
            PatientGender: "Female",
            PhilHealthNumber: patient.PhilHealthNumber,
            ClinicalDiagnosis: "### Assessment\n**Dyslipidemia** & *Pre-diabetes*",
            FastingInstructions: "- **Fast 10-12 hours** prior to extraction\n- *Water only* permitted\n- [x] Hold morning statin",
            Items: new List<LabOrderSlipItemDto>
            {
                new("Lipid Profile", "Clinical Chemistry", "**12-hour fasting** venous sample (`SST` tube)"),
                new("CBC with Platelet", "Hematology", null)
            },
            PublicUploadUrl: "https://portal.clinicez.ph/lab-upload/token123",
            QrPayload: "https://portal.clinicez.ph/lab-upload/token123"
        );

        var rxSlip = new PrescriptionSlipDto(
            ConsultationId: Guid.NewGuid(),
            PrescriptionNumber: "RX-20261201-001",
            IssuedAt: DateTime.UtcNow,
            ClinicName: settings.ClinicName,
            ClinicAddress: settings.LetterheadAddress!,
            ClinicContact: settings.LetterheadContact!,
            DoctorName: "Dr. Jose Rizal",
            DoctorPrcLicense: "PRC-0149281",
            DoctorPtr: "PTR-9999",
            DoctorS2License: null,
            DoctorSpecialization: "Family Medicine",
            PatientId: patient.Id,
            PatientName: "Maria Santos",
            PatientAge: 36,
            PatientGender: "Female",
            PhilHealthNumber: patient.PhilHealthNumber,
            PatientAllergies: "None",
            ClinicalDiagnosis: "**Acute URI**",
            SpecialInstructions: "Hydrate well",
            Items: new List<PrescriptionSlipItemDto>
            {
                new(
                    Guid.NewGuid(),
                    "Amoxicillin",
                    "Amoxil",
                    "500mg",
                    "Capsule",
                    "Take **1 capsule** every *8 hours* for `7 days`",
                    21,
                    7,
                    0,
                    false,
                    "**Complete full course** even if symptoms improve")
            },
            PublicVerificationToken: "tok-123",
            PublicVerificationUrl: "https://portal.clinicez.ph/verify-rx/tok-123",
            QrPayload: "https://portal.clinicez.ph/verify-rx/tok-123",
            DispenseStatus: "Issued",
            DispensedPharmacyName: null,
            DispensedPharmacistName: null,
            DispensedPharmacistPrc: null,
            DispensedReceiptNumber: null,
            DispensedReceiptUrl: null,
            DispensedAt: null,
            DispenseNotes: null
        );

        var census = CreateMarkdownCensusReport(settings.TenantId, clinicId);

        AssertValidPdf(pdfService.GenerateLabRequisitionSlipPdf(labSlip, settings));
        AssertValidPdf(pdfService.GeneratePrescriptionPdf(rxSlip, settings));
        AssertValidPdf(pdfService.GenerateClinicCensusReportPdf(census, settings, "Maria Nurse, RN"));
    }

    // =========================================================================
    // 2. YAKAP 2.0 Wire Builders — Clean Plain-Text Stripping
    // =========================================================================

    [Fact]
    public void YakapConsultationWireBuilder_StripsMarkdownFromAllNarrativeFields()
    {
        var clinicId = Guid.NewGuid();
        var facility = CreateFacility(clinicId);
        var patient = CreatePatient(clinicId);
        var encounter = new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = facility.TenantId,
            ClinicId = clinicId,
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Jose Rizal",
            DoctorPrcLicense = "PRC-0149281",
            DoctorPhilHealthPan = "1100-1234567-8",
            EncounterDate = new DateTime(2026, 12, 1, 9, 30, 0, DateTimeKind.Utc),
            Subjective = "### Chief Complaint\n**3-day productive cough** with *low-grade fever*",
            Objective = "- **Temp**: 37.9C\n- [x] Clear breath sounds bilaterally",
            Assessment = "## Primary Impression\n**Acute Bronchitis** (`J20.9`)",
            Plan = "1. **Amoxicillin** 500mg TID\n- [x] Steam inhalation",
            OtherMedicalAdviceSpec = "**Avoid** cold drinks & *smoke exposure*",
            HasFollowUp = true,
            FollowUpDate = new DateOnly(2026, 12, 8),
            FollowUpReason = "- [ ] Re-evaluate **breath sounds**",
            Diagnoses = new List<EncounterDiagnosis>
            {
                new()
                {
                    Id = Guid.NewGuid(),
                    TenantId = facility.TenantId,
                    ClinicId = clinicId,
                    Icd10Code = "J20.9",
                    Description = "Acute bronchitis, unspecified",
                    IsPrimary = true
                }
            }
        };

        var builder = new YakapConsultationWireBuilder();
        var result = builder.BuildWirePayload(new YakapConsultationContext
        {
            Facility = facility,
            Patient = patient,
            Encounter = encounter
        });

        result.IsSuccess.Should().BeTrue();
        using var doc = JsonDocument.Parse(result.Value!);
        var root = doc.RootElement;

        var fields = new[]
        {
            root.GetProperty("pChiefComplaint").GetString()!,
            root.GetProperty("pSubjective").GetString()!,
            root.GetProperty("pObjective").GetString()!,
            root.GetProperty("pAssessment").GetString()!,
            root.GetProperty("pPlan").GetString()!,
            root.GetProperty("management").GetProperty("other_medical_advice_spec").GetString()!,
            root.GetProperty("management").GetProperty("follow_up_reason").GetString()!
        };

        foreach (var field in fields)
        {
            field.Should().NotContain("**");
            field.Should().NotContain("###");
            field.Should().NotContain("## ");
            field.Should().NotContain("- [x]");
            field.Should().NotContain("- [ ]");
            field.Should().NotContain("`");
        }

        root.GetProperty("pSubjective").GetString().Should().Contain("Chief Complaint").And.Contain("3-day productive cough");
        root.GetProperty("pAssessment").GetString().Should().Contain("Acute Bronchitis").And.Contain("J20.9");
        root.GetProperty("pObjective").GetString().Should().Contain("[x] Clear breath sounds bilaterally");
        root.GetProperty("management").GetProperty("other_medical_advice_spec").GetString().Should().Be("Avoid cold drinks & smoke exposure");
        root.GetProperty("management").GetProperty("follow_up_reason").GetString().Should().Be("[ ] Re-evaluate breath sounds");
    }

    [Fact]
    public void YakapReferralWireBuilder_StripsMarkdownFromAllReferralNarrativeFields()
    {
        var clinicId = Guid.NewGuid();
        var facility = CreateFacility(clinicId);
        var patient = CreatePatient(clinicId);

        var referral = new ReferralLetter
        {
            Id = Guid.NewGuid(),
            TenantId = facility.TenantId,
            ClinicId = clinicId,
            ReferralNumber = "REF-20261201-0099",
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            ReferringDoctorId = Guid.NewGuid(),
            ReferringDoctorName = "Dr. Jose Rizal",
            ReferringDoctorPrcNumber = "PRC-0149281",
            ReferringDoctorPhilHealthPan = "1100-1234567-8",
            ReferredToFacility = "Philippine Heart Center",
            ReferredDepartment = "Cardiology",
            ReferralDate = new DateOnly(2026, 12, 1),
            ReferralTypeCodes = "01,99",
            SpecialistType = "Other Specialist",
            SpecialistOtherSpecify = "**Interventional** *Cardiology*",
            OthersSpecify = "### Special Request\n- [x] Urgent *2D Echo*",
            ProvisionalDiagnosis = "### Impression\n**Unstable Angina** (`I20.0`)",
            ReasonForReferral = "- [x] **Chest pain** on exertion\n- Needs *angiography*",
            ClinicalSummary = RichMarkdown
        };

        var builder = new YakapReferralWireBuilder();
        var result = builder.BuildWirePayload(new YakapReferralContext
        {
            Facility = facility,
            Patient = patient,
            Referral = referral
        });

        result.IsSuccess.Should().BeTrue();
        using var doc = JsonDocument.Parse(result.Value!);
        var root = doc.RootElement;
        var nestedRef = root.GetProperty("referral");

        var checkedFields = new[]
        {
            root.GetProperty("pReferralReason").GetString()!,
            nestedRef.GetProperty("referral_reason").GetString()!,
            root.GetProperty("pProvisionalDiagnosis").GetString()!,
            root.GetProperty("pClinicalSummary").GetString()!,
            root.GetProperty("pReferralSpecialistOtherSpec").GetString()!,
            nestedRef.GetProperty("referral_specialist_other_spec").GetString()!,
            root.GetProperty("pReferralOthersSpec").GetString()!,
            nestedRef.GetProperty("referral_others_spec").GetString()!
        };

        foreach (var value in checkedFields)
        {
            value.Should().NotContain("**");
            value.Should().NotContain("###");
            value.Should().NotContain("- [x]");
            value.Should().NotContain("`");
        }

        root.GetProperty("pReferralReason").GetString().Should().Be(nestedRef.GetProperty("referral_reason").GetString());
        root.GetProperty("pReferralReason").GetString().Should().Contain("[x] Chest pain on exertion");
        root.GetProperty("pProvisionalDiagnosis").GetString().Should().Contain("Unstable Angina").And.Contain("I20.0");
        root.GetProperty("pReferralSpecialistOtherSpec").GetString().Should().Be("Interventional Cardiology");
        root.GetProperty("pReferralOthersSpec").GetString().Should().Contain("Special Request").And.Contain("[x] Urgent 2D Echo");
    }

    [Fact]
    public void YakapFpeDiagnosticAndMedicineWireBuilders_StripMarkdownCleanly()
    {
        var clinicId = Guid.NewGuid();
        var facility = CreateFacility(clinicId);
        var patient = CreatePatient(clinicId);

        // FPE
        var fpeResult = new YakapFpeWireBuilder().BuildWirePayload(new YakapFpeContext
        {
            Facility = facility,
            Patient = patient,
            MedicalHistory = new List<PatientMedicalHistory>
            {
                new()
                {
                    PatientId = patient.Id,
                    TenantId = facility.TenantId,
                    ClinicId = clinicId,
                    ConditionTitle = "**Essential Hypertension** (*Stage 2*)",
                    Icd10Code = "I10",
                    Status = ProblemStatus.Active
                }
            },
            FamilyHistory = new List<PatientFamilyHistory>
            {
                new()
                {
                    PatientId = patient.Id,
                    TenantId = facility.TenantId,
                    ClinicId = clinicId,
                    ConditionTitle = "### **Type 2 Diabetes**",
                    Relationship = FamilyRelationship.Mother
                }
            },
            Allergies = new List<PatientAllergy>
            {
                new()
                {
                    PatientId = patient.Id,
                    TenantId = facility.TenantId,
                    ClinicId = clinicId,
                    Allergen = "Penicillin",
                    ReactionManifestation = "- [x] **Urticaria** and *pruritus*",
                    Severity = AllergySeverity.Moderate
                }
            },
            PhysicalExam = new PatientPhysicalExam
            {
                PatientId = patient.Id,
                TenantId = facility.TenantId,
                ClinicId = clinicId,
                GeneralSurveyRemarks = "**Awake**, *coherent*",
                SkinRemarks = "No `rash` noted",
                HeentRemarks = "**Anicteric** sclerae",
                ChestLungsRemarks = "- *Clear* breath sounds",
                HeartRemarks = "**Regular** rate and rhythm",
                AbdomenRemarks = "*Soft*, non-tender",
                NeurologicalRemarks = "**CN II-XII** intact",
                DigitalRectalRemarks = "*Deferred*",
                GenitourinaryRemarks = "**No** CVA tenderness"
            }
        });

        fpeResult.IsSuccess.Should().BeTrue();
        fpeResult.Value.Should().NotContain("**").And.NotContain("###").And.NotContain("- [x]").And.NotContain("`");
        fpeResult.Value.Should().Contain("Essential Hypertension (Stage 2)");
        fpeResult.Value.Should().Contain("Urticaria and pruritus");
        fpeResult.Value.Should().Contain("CN II-XII intact");

        // Diagnostic Request
        var order = new LabOrder
        {
            Id = Guid.NewGuid(),
            TenantId = facility.TenantId,
            ClinicId = clinicId,
            OrderNumber = "LAB-MD-99",
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            OrderDate = DateTime.UtcNow,
            Notes = "### Indication\n**Baseline** *metabolic panel*",
            Items = new List<LabOrderItem>
            {
                new()
                {
                    Id = Guid.NewGuid(),
                    TenantId = facility.TenantId,
                    ClinicId = clinicId,
                    TestCode = "FBS",
                    TestName = "Fasting Blood Sugar",
                    Category = "Clinical Chemistry",
                    Instructions = "- [x] **Fast 10 hours** before extraction"
                }
            }
        };

        var diagReqResult = new YakapDiagnosticRequestWireBuilder().BuildWirePayload(new YakapDiagnosticRequestContext
        {
            Facility = facility,
            Patient = patient,
            Order = order
        });
        diagReqResult.IsSuccess.Should().BeTrue();
        diagReqResult.Value.Should().NotContain("**").And.NotContain("###").And.NotContain("- [x]");
        diagReqResult.Value.Should().Contain("Baseline metabolic panel");
        diagReqResult.Value.Should().Contain("[x] Fast 10 hours before extraction");

        // Diagnostic Results
        var diagResResult = new YakapDiagnosticResultsWireBuilder().BuildWirePayload(new YakapDiagnosticResultsContext
        {
            Facility = facility,
            Patient = patient,
            Order = order,
            Results = new List<LabResult>
            {
                new()
                {
                    Id = Guid.NewGuid(),
                    TenantId = facility.TenantId,
                    ClinicId = clinicId,
                    LabOrderId = order.Id,
                    FileName = "fbs.pdf",
                    ReviewRemarks = "### Impression\n**Normal** *fasting glucose*"
                }
            }
        });
        diagResResult.IsSuccess.Should().BeTrue();
        diagResResult.Value.Should().NotContain("**").And.NotContain("###");
        diagResResult.Value.Should().Contain("Normal fasting glucose");

        // Medicine
        var medResult = new YakapMedicineWireBuilder().BuildWirePayload(new YakapMedicineContext
        {
            Facility = facility,
            Patient = patient,
            Items = new List<PrescriptionItem>
            {
                new()
                {
                    Id = Guid.NewGuid(),
                    TenantId = facility.TenantId,
                    ClinicId = clinicId,
                    GenericName = "Losartan",
                    Dosage = "50mg",
                    Form = "Tablet",
                    Quantity = 30,
                    PhilHealthDrugCode = "123456789012345678901234567890",
                    Sig = "Take **1 tablet** *once daily* in the morning"
                }
            }
        });
        medResult.IsSuccess.Should().BeTrue();
        medResult.Value.Should().NotContain("**").And.NotContain("*");
        medResult.Value.Should().Contain("Take 1 tablet once daily in the morning");
    }

    // =========================================================================
    // 3. ClinicCensusExcelService & NormalizeCensusDisplayValue
    // =========================================================================

    [Fact]
    public void ClinicCensusExcelService_And_NormalizeCensusDisplayValue_StripMarkdownFromExcelCells()
    {
        var clinicId = Guid.NewGuid();
        var settings = CreateFacility(clinicId);
        var report = CreateMarkdownCensusReport(settings.TenantId, clinicId);

        ClinicCensusBreakdownResolver.NormalizeCensusDisplayValue("**Acute URI**\n- *Fever*")
            .Should().Be("Acute URI • Fever");
        ClinicCensusBreakdownResolver.NormalizeCensusDisplayValue("**None**")
            .Should().BeEmpty();
        ClinicCensusBreakdownResolver.NormalizeCensusDisplayValue("---")
            .Should().BeEmpty();

        var excelService = new ClinicCensusExcelService();
        var bytes = excelService.GenerateClinicCensusExcel(report, settings);
        bytes.Length.Should().BeGreaterThan(1000);

        using var ms = new MemoryStream(bytes);
        using var wb = new XLWorkbook(ms);

        var ws1 = wb.Worksheet("Census Register");
        var ws3 = wb.Worksheet("Dispensing Ledger");

        // Parent row 7: ChiefComplaint(14), NurseAssessment(15), DoctorDiagnosis(19), ClinicalAssessment(20), SystemsReviewed(21), Disposition(24)
        var mainCells = new[]
        {
            ws1.Cell(7, 14).GetString(),
            ws1.Cell(7, 15).GetString(),
            ws1.Cell(7, 19).GetString(),
            ws1.Cell(7, 20).GetString(),
            ws1.Cell(7, 21).GetString(),
            ws1.Cell(7, 24).GetString(),
            ws1.Cell(8, 22).GetString(), // Sub-row ServiceDetails
            ws3.Cell(6, 12).GetString(), // Dispensing Ledger DirectionsOrInstructions
            ws3.Cell(6, 15).GetString()  // Dispensing Ledger DoctorReviewNotes & InterventionResolutionNotes
        };

        foreach (var cellText in mainCells)
        {
            cellText.Should().NotBeNullOrWhiteSpace();
            cellText.Should().NotContain("**");
            cellText.Should().NotContain("###");
            cellText.Should().NotContain("- [x]");
            cellText.Should().NotContain("`");
        }

        ws1.Cell(7, 14).GetString().Should().Be("Severe headache and fever");
        ws1.Cell(7, 15).GetString().Should().Contain("Triage Alert").And.Contain("BP elevated");
        ws1.Cell(7, 20).GetString().Should().Contain("Acute URI").And.Contain("Hydration advised");
        ws1.Cell(7, 24).GetString().Should().Be("Discharged home with home care");
        ws1.Cell(8, 22).GetString().Should().Contain("Take 1 tab BID");
        ws3.Cell(6, 12).GetString().Should().Contain("1 tablet").And.Contain("every 8 hours");
        ws3.Cell(6, 15).GetString().Should().Contain("Verified dose").And.Contain("Resolution: [x] Dose adjusted to 500mg");
    }

    // =========================================================================
    // 4. Search Providers & Public Rx Verification Query
    // =========================================================================

    [Fact]
    public async Task ConsultationSearchProvider_StripsMarkdownBeforeTruncation()
    {
        var clinicId = Guid.NewGuid();
        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        var (context, _, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var repo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);

        context.Consultations.Add(new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-md",
            ClinicId = clinicId,
            PatientId = Guid.NewGuid(),
            PatientName = "Juan Dela Cruz",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Ana Cruz",
            EncounterDate = new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc),
            Subjective = "### **Persistent Migraine** with *photophobia* and nausea for 4 days",
            Assessment = "## **Migraine without aura**\n- [x] Prescribe triptan and dark room rest",
            Objective = "Normal neuro exam",
            Plan = "Rest",
            IsSigned = true
        });
        await context.SaveChangesAsync();

        var provider = new ConsultationSearchProvider(repo);
        var results = await provider.SearchAsync("Migraine", clinicId, 10, CancellationToken.None);

        results.Should().ContainSingle();
        results[0].Title.Should().NotContain("**").And.NotContain("###").And.NotContain("*");
        results[0].Title.Should().Contain("Persistent Migraine");
        results[0].Subtitle.Should().NotContain("**").And.NotContain("##").And.NotContain("- [x]");
        results[0].Subtitle.Should().Contain("Migraine without aura");
    }

    [Fact]
    public async Task LabOrderDentalAndAppointmentSearchProviders_StripMarkdownCleanly()
    {
        var clinicId = Guid.NewGuid();
        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        var (context, _, sieve) = TestDbHelper.CreateTestContext(clinicContext);

        context.LabOrders.Add(new LabOrder
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-md",
            ClinicId = clinicId,
            OrderNumber = "LAB-MD-001",
            PatientId = Guid.NewGuid(),
            PatientName = "Pedro Penduko",
            IsSigned = true,
            OrderDate = DateTime.UtcNow,
            ClinicalDiagnosis = "### **Type 2 Diabetes Mellitus** — *poorly controlled*"
        });

        context.DentalToothRecords.Add(new DentalToothRecord
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-md",
            ClinicId = clinicId,
            PatientId = Guid.NewGuid(),
            PatientName = "Pedro Penduko",
            ToothNumber = 16,
            Status = ToothStatus.Decayed,
            Surface = "MOD",
            Notes = "**Deep caries** — *needs composite restoration*"
        });

        context.Appointments.Add(new Appointment
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-md",
            ClinicId = clinicId,
            PatientId = Guid.NewGuid(),
            PatientName = "Pedro Penduko",
            DoctorName = "Dr. Ana Cruz",
            ScheduledAt = DateTime.UtcNow.AddDays(1),
            Status = AppointmentStatus.Confirmed,
            ServiceType = "Follow-Up",
            Reason = "- **BP recheck** & *lab review*"
        });
        await context.SaveChangesAsync();

        var labResults = await new LabOrderSearchProvider(TestDbHelper.CreateRepository<LabOrder>(context, sieve))
            .SearchAsync("Pedro", clinicId, 10, CancellationToken.None);
        var dentalResults = await new DentalChartSearchProvider(TestDbHelper.CreateRepository<DentalToothRecord>(context, sieve))
            .SearchAsync("Pedro", clinicId, 10, CancellationToken.None);
        var apptResults = await new AppointmentSearchProvider(TestDbHelper.CreateRepository<Appointment>(context, sieve))
            .SearchAsync("Pedro", clinicId, 10, CancellationToken.None);

        labResults.Should().ContainSingle();
        labResults[0].Subtitle.Should().NotContain("**").And.NotContain("###").And.Contain("Type 2 Diabetes");

        dentalResults.Should().ContainSingle();
        dentalResults[0].Subtitle.Should().NotContain("**").And.NotContain("*").And.Contain("Deep caries");

        apptResults.Should().ContainSingle();
        apptResults[0].Subtitle.Should().NotContain("**").And.NotContain("*").And.Contain("BP recheck");
    }

    [Fact]
    public async Task GetPublicRxVerificationInfoQuery_StripsMarkdownFromDiagnosisSigRemarksAndRxNotes()
    {
        var clinicId = Guid.NewGuid();
        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        var (context, _, sieve) = TestDbHelper.CreateTestContext(clinicContext);

        var patient = CreatePatient(clinicId);
        var settings = CreateFacility(clinicId);
        var token = "rx-md-verify-token-001";

        var encounter = new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = settings.TenantId,
            ClinicId = clinicId,
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Jose Rizal",
            DoctorPrcLicense = "PRC-0149281",
            EncounterDate = DateTime.UtcNow,
            IsSigned = true,
            SignedAt = DateTime.UtcNow,
            PrescriptionNumber = "RX-MD-001",
            RxPublicVerificationToken = token,
            Assessment = "### **Community-Acquired Pneumonia**\n*Mild, outpatient*",
            RxNotes = "- [x] **Dispense exact generic** only\n- Counsel on *hydration*",
            Prescriptions = new List<PrescriptionItem>
            {
                new()
                {
                    Id = Guid.NewGuid(),
                    TenantId = settings.TenantId,
                    ClinicId = clinicId,
                    GenericName = "Azithromycin",
                    Dosage = "500mg",
                    Form = "Tablet",
                    Sig = "Take **1 tablet** once daily for *3 days*",
                    Quantity = 3,
                    DurationDays = 3,
                    Remarks = "### Pharmacy Note\n- Take `1 hour` before meals"
                }
            }
        };

        context.Patients.Add(patient);
        context.Settings.Add(settings);
        context.Consultations.Add(encounter);
        await context.SaveChangesAsync();

        var handler = new GetPublicRxVerificationInfoQueryHandler(
            TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve),
            TestDbHelper.CreateRepository<Patient>(context, sieve),
            TestDbHelper.CreateRepository<StaffMember>(context, sieve),
            TestDbHelper.CreateRepository<FacilitySettings>(context, sieve));

        var dto = await handler.Handle(new GetPublicRxVerificationInfoQuery(token), CancellationToken.None);

        dto.ClinicalDiagnosis.Should().NotContain("###").And.NotContain("**").And.NotContain("*");
        dto.ClinicalDiagnosis.Should().Be("Community-Acquired Pneumonia Mild, outpatient");
        dto.Items.Should().ContainSingle();
        dto.Items[0].Sig.Should().Be("Take 1 tablet once daily for 3 days");
        dto.Items[0].Remarks.Should().NotContain("###").And.NotContain("`").And.Contain("Take 1 hour before meals");
        dto.DispenseNotes.Should().NotContain("- [x]").And.NotContain("**").And.Contain("[x] Dispense exact generic only");
    }

    [Fact]
    public async Task GetEligibleYakapEncountersQuery_StripsMarkdownFromAssessmentFallback()
    {
        var clinicId = Guid.NewGuid();
        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        var (context, _, sieve) = TestDbHelper.CreateTestContext(clinicContext);

        var patient = CreatePatient(clinicId);
        context.Patients.Add(patient);
        context.Consultations.Add(new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = "tenant-md",
            ClinicId = clinicId,
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            DoctorId = Guid.NewGuid(),
            DoctorName = "Dr. Jose Rizal",
            EncounterDate = DateTime.UtcNow,
            IsSigned = true,
            IsYakapEligible = true,
            Assessment = "### **Essential Hypertension**\n- Stage 1"
        });
        await context.SaveChangesAsync();

        var handler = new GetEligibleYakapEncountersQueryHandler(
            TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve),
            TestDbHelper.CreateRepository<Patient>(context, sieve),
            TestDbHelper.CreateRepository<YakapSubmission>(context, sieve),
            TestDbHelper.CreateRepository<LabOrder>(context, sieve),
            clinicContext);

        var response = await handler.Handle(new GetEligibleYakapEncountersQuery(), CancellationToken.None);

        response.Succeeded.Should().BeTrue();
        response.Data.Should().ContainSingle();
        response.Data![0].PrimaryDiagnosis.Should().NotContain("###").And.NotContain("**");
        response.Data[0].PrimaryDiagnosis.Should().Be("Essential Hypertension • Stage 1");
    }

    [Fact]
    public async Task CreateClinicLabOrderCommand_StripsClinicalDiagnosisAndIcd10_WhilePreservingFastingMarkdown()
    {
        var clinicId = Guid.NewGuid();
        var tenantId = "tenant-md-lab";
        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(tenantId);

        var (db, uow, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var doctor = new StaffMember
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            FirstName = "Ana",
            LastName = "Cruz",
            Title = "Dr.",
            Role = StaffRole.Doctor,
            PrcLicenseNumber = "PRC-0123456"
        };
        var patient = CreatePatient(clinicId);
        patient.TenantId = tenantId;
        db.StaffMembers.Add(doctor);
        db.Patients.Add(patient);
        await db.SaveChangesAsync();

        LabRequisitionIssuedEvent? publishedEvent = null;
        var reqPublisher = Substitute.For<ILabRequisitionPublisher>();
        reqPublisher.When(p => p.PublishRequisitionIssued(Arg.Any<LabRequisitionIssuedEvent>()))
            .Do(ci => publishedEvent = ci.Arg<LabRequisitionIssuedEvent>());

        var handler = new CreateClinicLabOrderCommandHandler(
            TestDbHelper.CreateRepository<LabOrder>(db, sieve),
            TestDbHelper.CreateRepository<Patient>(db, sieve),
            TestDbHelper.CreateRepository<StaffMember>(db, sieve),
            uow,
            clinicContext,
            Phase3TestKit.Identity(clinicId, tenantId),
            reqPublisher,
            Phase3TestKit.Grants(db),
            Phase3TestKit.Claims(),
            Phase3TestKit.Documents(db));

        var result = await handler.Handle(new CreateClinicLabOrderCommand(
            PatientId: patient.Id,
            PatientName: "Maria Santos",
            OrderedByDoctorId: doctor.Id,
            OrderedByDoctorName: "Dr. Ana Cruz",
            ClinicalDiagnosis: "### **Dyslipidemia**\n- *Elevated LDL*",
            Notes: "- **Fast 12 hours**\n- *Water only*",
            TargetFacilityId: Guid.NewGuid().ToString(),
            TargetTenantId: "tenant-lab-partner"), CancellationToken.None);

        result.ClinicalDiagnosis.Should().Be("Dyslipidemia • Elevated LDL");
        result.Notes.Should().Be("- **Fast 12 hours**\n- *Water only*");
        publishedEvent.Should().NotBeNull();
        publishedEvent!.Icd10Code.Should().Be("Dyslipidemia • Elevated LDL");
        publishedEvent.ProvisionalDiagnosis.Should().Be("Dyslipidemia • Elevated LDL");
        publishedEvent.FastingInstructions.Should().Be("- **Fast 12 hours**\n- *Water only*");
    }

    [Fact]
    public async Task CompleteHealthScreeningCommand_StripsClinicalImpressionOnQueueDischargeNotes_WhileKeepingMarkdownOnScreening()
    {
        var clinicId = Guid.NewGuid();
        var tenantId = "tenant-md-screen";
        var doctorId = Guid.NewGuid();
        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(tenantId);
        clinicContext.StaffId.Returns(doctorId);
        clinicContext.StaffName.Returns("Dr. Ana Cruz");
        clinicContext.StaffRole.Returns("Doctor");

        var (db, uow, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var patient = CreatePatient(clinicId);
        patient.TenantId = tenantId;
        var queueItem = new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            QueueNumber = "HS-001",
            SequenceNumber = 1,
            QueueDate = DateOnly.FromDateTime(DateTime.UtcNow),
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            Status = QueueStatus.Triaged,
            VisitType = VisitType.PreventiveHealthAssessment,
            CheckInTime = DateTime.UtcNow.AddMinutes(-15)
        };
        var vitals = new PatientVitals
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            PatientId = patient.Id,
            QueueItemId = queueItem.Id,
            SystolicBp = 118,
            DiastolicBp = 76,
            RecordedAt = DateTime.UtcNow.AddMinutes(-10)
        };
        var screening = new HealthScreening
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            PatientId = patient.Id,
            QueueItemId = queueItem.Id,
            PatientVitalsId = vitals.Id,
            ScreeningType = HealthScreeningType.RoutineWellness,
            WorkflowMode = VisitWorkflowMode.Regular,
            Status = HealthScreeningStatus.InProgress
        };

        db.Patients.Add(patient);
        db.QueueItems.Add(queueItem);
        db.PatientVitals.Add(vitals);
        db.HealthScreenings.Add(screening);
        await db.SaveChangesAsync();

        var handler = new CompleteHealthScreeningCommandHandler(
            TestDbHelper.CreateRepository<HealthScreening>(db, sieve),
            TestDbHelper.CreateRepository<Patient>(db, sieve),
            TestDbHelper.CreateRepository<QueueItem>(db, sieve),
            uow,
            clinicContext,
            vitalsRepo: TestDbHelper.CreateRepository<PatientVitals>(db, sieve));

        const string markdownImpression = "### Wellness Assessment\n**Essentially normal** findings.\n- [x] Cleared for regular activity";
        var detail = await handler.Handle(new CompleteHealthScreeningCommand(
            Id: screening.Id,
            Disposition: HealthScreeningDisposition.Cleared,
            ClinicalImpression: markdownImpression), CancellationToken.None);

        var updatedQueue = await db.QueueItems.AsNoTracking().SingleAsync(q => q.Id == queueItem.Id);
        var updatedScreening = await db.HealthScreenings.AsNoTracking().SingleAsync(s => s.Id == screening.Id);

        updatedScreening.ClinicalImpression.Should().Be(markdownImpression);
        detail.ClinicalImpression.Should().Be(markdownImpression);
        updatedQueue.DischargeNotes.Should().NotContain("###").And.NotContain("**").And.NotContain("- [x]");
        updatedQueue.DischargeNotes.Should().Be("Wellness Assessment Essentially normal findings. [x] Cleared for regular activity");
    }

    private static ClinicCensusReportDto CreateMarkdownCensusReport(string tenantId, Guid clinicId)
    {
        var now = new DateTime(2026, 12, 1, 9, 0, 0, DateTimeKind.Utc);
        var item = new CensusItemDto(
            SequenceNumber: 1,
            CheckInTime: now,
            TriageTime: now.AddMinutes(5),
            CalledTime: now.AddMinutes(10),
            CompletedTime: now.AddMinutes(30),
            TurnaroundMinutes: 30,
            QueueNumber: "Q-001",
            PatientCode: "PAT-001",
            PatientName: "Santos, Maria",
            Age: 36,
            Sex: "Female",
            CivilStatus: "Single",
            Classification: "PhilHealth",
            CustomFields: new Dictionary<string, object?>(),
            CustomFieldsSummary: "None",
            VisitType: nameof(VisitType.AcuteIllnessConsultation),
            ChiefComplaint: "**Severe headache** and *fever*",
            NurseAssessment: "### Triage Alert\n- **BP elevated** `140/90`",
            AttendingNurse: "Nurse Joy, RN",
            VitalsSnapshot: "BP 140/90, T 38.2°C",
            AttendingDoctor: "Dr. Jose Rizal",
            DoctorDiagnosis: "[J06.9] **Acute URI** (Primary)",
            ClinicalAssessment: RichMarkdown,
            SystemsReviewed: "Respiratory: **Dry cough**; HEENT: *Injected pharynx*",
            ProceduresPerformed: "**Nebulization**",
            Acuity: "Urgent",
            Disposition: "**Discharged home** with *home care*",
            BillingStatus: "Paid",
            OfficialReceiptNumber: "OR-001",
            AmountPaid: 500m,
            GrossAmount: 500m,
            NetAmount: 500m,
            BalanceDue: 0m,
            IsNewPatient: false,
            ServiceRows: new List<CensusServiceRowDto>
            {
                new(
                    SubRowIndex: 0,
                    ServiceName: "Prescription",
                    ServiceTime: now.AddMinutes(25),
                    ReferenceNumber: "RX-001",
                    AttendingDoctor: "Dr. Jose Rizal",
                    AttendingNurse: string.Empty,
                    ChiefComplaint: string.Empty,
                    NurseAssessment: string.Empty,
                    VitalsSnapshot: string.Empty,
                    DoctorDiagnosis: string.Empty,
                    ClinicalAssessment: string.Empty,
                    RosCategory: string.Empty,
                    SystemsReviewed: string.Empty,
                    ServiceDetails: "**Paracetamol 500mg** — *Take 1 tab BID*",
                    Acuity: "Urgent",
                    Disposition: "**Issued**")
            });

        var ledger = new List<CensusDispensingLedgerItemDto>
        {
            new(
                Id: Guid.NewGuid(),
                DispensedAt: now.AddMinutes(28),
                QueueItemId: Guid.NewGuid(),
                QueueNumber: "Q-001",
                PatientName: "Santos, Maria",
                VisitType: "Acute Illness Consultation",
                Source: "Nurse Vitals Check",
                ItemName: "Paracetamol",
                ItemCategory: "Medicine",
                DosageOrSpec: "500mg",
                FormOrUnit: "Tablet",
                QuantityDispensed: 6,
                DirectionsOrInstructions: "- Take **1 tablet** *every 8 hours* as needed",
                RosCategory: "Respiratory",
                DispensedByStaffName: "Nurse Joy, RN",
                DispensedByRole: "Nurse",
                RequiresDoctorReview: true,
                IsReviewedByDoctor: true,
                ReviewedByDoctorName: "Dr. Jose Rizal",
                InterventionFlagged: true,
                ReviewedAt: now.AddMinutes(29),
                DoctorReviewNotes: "### MD Review\n**Verified dose** for *weight*",
                InterventionResolvedAt: now.AddMinutes(30),
                InterventionResolutionNotes: "- [x] **Dose adjusted** to `500mg`")
        };

        return new ClinicCensusReportDto(
            StartDate: now.Date,
            EndDate: now.Date,
            TenantId: tenantId,
            ClinicId: clinicId,
            ClinicName: "St. Jude Family Clinic",
            GeneratedAt: now,
            Summary: new CensusSummaryDto(1, 0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 30.0, 1, 1, 0, 1, 1, 6, 1),
            Demographics: new CensusDemographicsBreakdownDto(0, 0, 1, 100, 0, 0, 0, 0, 1, 100, 0, 0, 0, 0, 1),
            Acuity: new CensusAcuityBreakdownDto(0, 0, 1, 100, 0, 0),
            VisitTypes: new List<CensusVisitTypeBreakdownDto> { new("AcuteIllnessConsultation", 1, 100) },
            Providers: new List<CensusProviderBreakdownDto> { new("Dr. Jose Rizal", "Doctor", 1, 1) },
            Items: new List<CensusItemDto> { item },
            DispensingLedger: ledger);
    }
}
