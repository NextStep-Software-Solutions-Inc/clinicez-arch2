using System;
using System.Collections.Generic;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Authorization;
using ClinicEz.Clinic.Api.Controllers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Consultations.DTOs;
using ClinicEz.Clinic.Application.Features.Patients.DTOs;
using ClinicEz.Clinic.Application.Features.Patients.Helpers;
using ClinicEz.Clinic.Application.Features.Patients.Queries;
using ClinicEz.Clinic.Application.Features.Procedures.DTOs;
using ClinicEz.Clinic.Application.Features.Triage.DTOs;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Services;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests;

public class VitalsFlowsheetPdfTests
{
    private readonly IClinicDocumentPdfService _pdfService = new ClinicDocumentPdfService();

    private static FacilitySettings CreateFacilitySettings() => new()
    {
        TenantId = "tenant-vitals-pdf-test",
        ClinicId = Guid.NewGuid(),
        ClinicName = "ClinicEZ Primary Care Center",
        LetterheadHeader = "CLINICEZ PRIMARY CARE CENTER",
        LetterheadSubHeader = "Outpatient Diagnostics & Family Medicine",
        LetterheadAddress = "123 Rizal Ave, Cagayan de Oro",
        LetterheadContact = "(088) 855-1234",
        TaxIdentificationNumber = "123-456-789-000",
        AccreditationNumber = "PHIC-ACC-9988",
        LetterheadDohLto = "DOH-LTO-4411",
        TimeZoneId = "Asia/Manila",
        DateFormat = "MMM d, yyyy",
        TimeFormat = "12h",
        PaperSize = "A4"
    };

    private static PatientChartDto CreateSampleChart(Guid patientId, DateTime referenceUtc)
    {
        var clinicId = Guid.NewGuid();
        var consultId1 = Guid.NewGuid();
        var consultId2 = Guid.NewGuid();

        var vitals = new List<TriageVitalsDto>
        {
            new(
                Id: Guid.NewGuid(),
                TenantId: "tenant-vitals-pdf-test",
                ClinicId: clinicId,
                QueueItemId: Guid.NewGuid(),
                PatientId: patientId,
                NurseId: Guid.NewGuid(),
                RecordedByNurseName: "Justine Mae Tabasan",
                RecordedAt: referenceUtc.AddHours(-2),
                SystolicBp: 142,
                DiastolicBp: 92,
                HeartRateBpm: 108,
                TemperatureCelsius: 38.6m,
                RespiratoryRateBreathsPerMin: 22,
                OxygenSaturationPercent: 93m,
                HeightCm: 160m,
                WeightKg: 50m,
                Bmi: 19.53m,
                PainScore: 4,
                Notes: "Resting reading after 5 minutes seated.",
                VisualAcuityLeft: "20/25",
                VisualAcuityRight: "20/20",
                ChiefComplaint: "Headache and fever",
                BloodGlucoseRandomMgDl: 215m),
            new(
                Id: Guid.NewGuid(),
                TenantId: "tenant-vitals-pdf-test",
                ClinicId: clinicId,
                QueueItemId: null,
                PatientId: patientId,
                NurseId: null,
                RecordedByNurseName: "Nurse Clara",
                RecordedAt: referenceUtc.AddDays(-45),
                SystolicBp: 118,
                DiastolicBp: 76,
                HeartRateBpm: 72,
                TemperatureCelsius: 36.5m,
                RespiratoryRateBreathsPerMin: 16,
                OxygenSaturationPercent: 99m,
                HeightCm: 160m,
                WeightKg: 51m,
                Bmi: 19.9m,
                PainScore: 0,
                Notes: "Routine follow-up")
        };

        var consultations = new List<ConsultationEncounterDto>
        {
            new(
                Id: consultId1,
                TenantId: "tenant-vitals-pdf-test",
                ClinicId: clinicId,
                QueueItemId: null,
                AppointmentId: null,
                PatientId: patientId,
                PatientName: "Z, Clinic",
                DoctorId: Guid.NewGuid(),
                DoctorName: "Dr. Elena Santos",
                EncounterDate: referenceUtc.AddDays(-2),
                Subjective: "Headache",
                Objective: "Elevated BP",
                Assessment: "Hypertension Stage 1",
                Plan: "Monitor BP",
                HomeInstructions: null,
                DoctorPrcLicense: "PRC-12345",
                DoctorPtr: null,
                DoctorS2License: null,
                IsSigned: true,
                SignedAt: referenceUtc.AddDays(-2),
                Diagnoses: [],
                Prescriptions: [],
                BpMonitoringLogs:
                [
                    new ConsultationBpMonitoringLogDto(
                        Id: Guid.NewGuid(),
                        RecordedAt: referenceUtc.AddDays(-2).ToString("O"),
                        Systolic: 132,
                        Diastolic: 84,
                        PulseBpm: 78,
                        Location: "Home",
                        Arm: "Left Arm",
                        Remarks: "Morning check")
                ]),
            new(
                Id: consultId2,
                TenantId: "tenant-vitals-pdf-test",
                ClinicId: clinicId,
                QueueItemId: null,
                AppointmentId: null,
                PatientId: patientId,
                PatientName: "Z, Clinic",
                DoctorId: Guid.NewGuid(),
                DoctorName: "Dr. Elena Santos",
                EncounterDate: referenceUtc.AddDays(-20),
                Subjective: "Cough",
                Objective: "Wheezing",
                Assessment: "Asthma",
                Plan: "Inhaler",
                HomeInstructions: null,
                DoctorPrcLicense: "PRC-12345",
                DoctorPtr: null,
                DoctorS2License: null,
                IsSigned: true,
                SignedAt: referenceUtc.AddDays(-20),
                Diagnoses: [],
                Prescriptions: [])
        };

        var procedures = new List<ClinicalProcedureDto>
        {
            new(
                Id: Guid.NewGuid(),
                TenantId: "tenant-vitals-pdf-test",
                ClinicId: clinicId,
                PatientId: patientId,
                PatientName: "Z, Clinic",
                QueueItemId: null,
                ConsultationId: consultId1,
                ProcedureCode: "NEB-01",
                ProcedureName: "Nebulization Therapy",
                Category: "Procedure",
                OrderedByDoctorId: null,
                OrderedByDoctorName: "Dr. Elena Santos",
                PerformedByStaffId: null,
                PerformedByStaffName: "Nurse Ana",
                PerformedAt: referenceUtc.AddDays(-1),
                ScheduledAt: referenceUtc.AddDays(-1),
                Status: ProcedureStatus.Completed,
                PreProcedureVitalsJson: "{\"systolicBp\":150,\"diastolicBp\":95,\"heartRateBpm\":112,\"spo2\":92}",
                PostProcedureVitalsJson: "{\"systolicBp\":124,\"diastolicBp\":80,\"heartRateBpm\":84,\"spo2\":98}",
                MedicationAdministered: "Salbutamol",
                LotNumber: null,
                ExpirationDate: null,
                SiteRoute: "Inhalation",
                ClinicalNotes: null,
                Complications: null)
        };

        var physicalExams = new List<PatientPhysicalExamDto>
        {
            new(
                Id: Guid.NewGuid(),
                ExamDate: DateOnly.FromDateTime(referenceUtc.AddDays(-2)),
                ConsultationEncounterId: consultId1,
                ExaminedByStaffName: "Dr. Elena Santos",
                GeneralSurveyStatus: "Normal",
                Findings:
                [
                    new PatientPhysicalExamFindingDto(Guid.NewGuid(), "chest", false, "Wheezes", "5"),
                    new PatientPhysicalExamFindingDto(Guid.NewGuid(), "heart", true, "Essentially normal", "5"),
                    new PatientPhysicalExamFindingDto(Guid.NewGuid(), "heent", true, "Essentially Normal", "11")
                ]),
            new(
                Id: Guid.NewGuid(),
                ExamDate: DateOnly.FromDateTime(referenceUtc.AddDays(-20)),
                ConsultationEncounterId: consultId2,
                ExaminedByStaffName: "Dr. Elena Santos",
                GeneralSurveyStatus: "Normal",
                Findings:
                [
                    new PatientPhysicalExamFindingDto(Guid.NewGuid(), "chest", false, "Wheezes", "5"),
                    new PatientPhysicalExamFindingDto(Guid.NewGuid(), "heent", false, "Tonsillopharyngeal congestion", "4")
                ])
        };

        var demographics = new PatientDemographicsDto(
            Dob: new DateOnly(1996, 8, 29),
            Age: 30,
            Sex: "Male",
            CivilStatus: "Single",
            ContactNumber: "09171234567",
            Email: null,
            AddressLine: null,
            Barangay: null,
            City: "Cagayan de Oro",
            Province: "Misamis Oriental",
            PhilHealthNumber: "19-027093885-3",
            SeniorCitizenId: null,
            PwdId: null,
            BloodType: "AB+",
            MemberStatus: "MM",
            PhilHealthAtc: "WALKEDIN",
            ActiveCaseNo: "T01003883120260900001",
            PatientCode: "V1-000004");

        return new PatientChartDto(
            PatientId: patientId,
            PatientName: "Z, Clinic",
            TotalVisits: 2,
            Consultations: consultations,
            VitalsHistory: vitals,
            ProceduresHistory: procedures,
            LabOrdersHistory: [],
            InvoicesHistory: [],
            Demographics: demographics,
            PhysicalExams: physicalExams);
    }

    [Fact]
    public void GenerateVitalsFlowsheetPdf_ProducesValidPdfBytes_ForBothFlowsheetAndComprehensiveSummaryModes()
    {
        var nowUtc = new DateTime(2026, 12, 3, 5, 30, 0, DateTimeKind.Utc);
        var chart = CreateSampleChart(Guid.NewGuid(), nowUtc);
        var settings = CreateFacilitySettings();

        var flowsheetBytes = _pdfService.GenerateVitalsFlowsheetPdf(
            chart,
            settings,
            new VitalsFlowsheetPdfOptions(Mode: "vitals_flowsheet", Range: "all"),
            "Dr. Elena Santos");

        flowsheetBytes.Should().NotBeNull();
        flowsheetBytes.Length.Should().BeGreaterThan(2000);
        Encoding.ASCII.GetString(flowsheetBytes, 0, 5).Should().Be("%PDF-");

        var summaryBytes = _pdfService.GenerateVitalsFlowsheetPdf(
            chart,
            settings,
            new VitalsFlowsheetPdfOptions(Mode: "comprehensive_summary", Range: "all", IncludePeriProcedural: true),
            "Dr. Elena Santos");

        summaryBytes.Should().NotBeNull();
        summaryBytes.Length.Should().BeGreaterThan(flowsheetBytes.Length);
        Encoding.ASCII.GetString(summaryBytes, 0, 5).Should().Be("%PDF-");
    }

    [Fact]
    public void GenerateVitalsFlowsheetPdf_HandlesEmptyVitalsAndMalformedProcedureJsonGracefully()
    {
        var chart = new PatientChartDto(
            PatientId: Guid.NewGuid(),
            PatientName: "Empty Chart Patient",
            TotalVisits: 0,
            Consultations: [],
            VitalsHistory: [],
            ProceduresHistory:
            [
                new ClinicalProcedureDto(
                    Id: Guid.NewGuid(),
                    TenantId: "t1",
                    ClinicId: Guid.NewGuid(),
                    PatientId: Guid.NewGuid(),
                    PatientName: "Empty Chart Patient",
                    QueueItemId: null,
                    ConsultationId: null,
                    ProcedureCode: null,
                    ProcedureName: "Wound Dressing",
                    Category: "Procedure",
                    OrderedByDoctorId: null,
                    OrderedByDoctorName: null,
                    PerformedByStaffId: null,
                    PerformedByStaffName: null,
                    PerformedAt: null,
                    ScheduledAt: DateTime.UtcNow,
                    Status: ProcedureStatus.Ordered,
                    PreProcedureVitalsJson: "{invalid json",
                    PostProcedureVitalsJson: "",
                    MedicationAdministered: null,
                    LotNumber: null,
                    ExpirationDate: null,
                    SiteRoute: null,
                    ClinicalNotes: null,
                    Complications: null)
            ],
            LabOrdersHistory: [],
            InvoicesHistory: []);

        var pdfBytes = _pdfService.GenerateVitalsFlowsheetPdf(
            chart,
            CreateFacilitySettings(),
            new VitalsFlowsheetPdfOptions(Mode: "comprehensive_summary", Range: "7d"));

        pdfBytes.Should().NotBeNull();
        pdfBytes.Length.Should().BeGreaterThan(1000);
        Encoding.ASCII.GetString(pdfBytes, 0, 5).Should().Be("%PDF-");
    }

    [Fact]
    public void VitalsFlowsheetReportBuilder_RespectsTimeRangeSourceFiltersAndPeriProceduralBaselineExclusion()
    {
        var nowUtc = new DateTime(2026, 12, 3, 5, 30, 0, DateTimeKind.Utc);
        var chart = CreateSampleChart(Guid.NewGuid(), nowUtc);

        // 7d window excludes the 45-day-old clinic vitals reading; retains triage, BP log, and pre/post procedure rows
        var model7d = VitalsFlowsheetReportBuilder.Build(
            chart,
            new VitalsFlowsheetPdfOptions(
                Mode: "comprehensive_summary",
                Range: "7d",
                IncludeTriageClinic: true,
                IncludeBpLogs: true,
                IncludePeriProcedural: false),
            nowUtc);

        model7d.Readings.Should().HaveCount(4); // 1 triage + 1 bp_log + 2 peri-procedural
        model7d.Readings.Should().Contain(r => r.SourceKind == "triage");
        model7d.Readings.Should().Contain(r => r.SourceKind == "bp_log");
        model7d.Readings.Should().Contain(r => r.SourceKind == "pre_procedure" && r.IsPeriProcedural);
        model7d.Readings.Should().Contain(r => r.SourceKind == "post_procedure" && r.IsPeriProcedural);
        model7d.Insights.Should().Contain(i => i.Title.Contains("142/92 mmHg") && i.Severity == "emergency");
        model7d.Insights.Should().Contain(i => i.Title.Contains("High Fever"));
        model7d.Insights.Should().Contain(i => i.Title.Contains("Mild Hypoxia"));
        model7d.PhysicalExams.Should().HaveCount(2);
        model7d.PhysicalExamInsights.Should().Contain(i => i.Kind == "persistent" && i.Title.Contains("Chest & Lungs"));
        model7d.PhysicalExamInsights.Should().Contain(i => i.Kind == "resolved" && i.Title.Contains("HEENT"));

        // Toggling BP logs off removes bp_log entries
        var noBpLogs = VitalsFlowsheetReportBuilder.Build(
            chart,
            new VitalsFlowsheetPdfOptions(Range: "all", IncludeTriageClinic: true, IncludeBpLogs: false),
            nowUtc);
        noBpLogs.Readings.Should().NotContain(r => r.SourceKind == "bp_log");
        noBpLogs.Readings.Should().Contain(r => r.SourceKind == "triage");
    }

    [Fact]
    public async Task PatientsController_DownloadVitalsFlowsheetPdf_IsPermissionGuardedAndReturnsPdfFile()
    {
        var method = typeof(PatientsController).GetMethod(nameof(PatientsController.DownloadVitalsFlowsheetPdf));
        method.Should().NotBeNull();
        method!.GetCustomAttribute<AllowAnonymousAttribute>().Should().BeNull();
        var perm = method.GetCustomAttribute<HasPermissionAttribute>();
        perm.Should().NotBeNull();
        perm!.Permission.Should().Be(ClinicPermissions.ConsultationsRead);
        var route = method.GetCustomAttribute<HttpGetAttribute>();
        route.Should().NotBeNull();
        route!.Template.Should().Be("{id:guid}/vitals/pdf");

        var patientId = Guid.NewGuid();
        var nowUtc = new DateTime(2026, 12, 3, 5, 30, 0, DateTimeKind.Utc);
        var chart = CreateSampleChart(patientId, nowUtc);
        var sender = Substitute.For<ISender>();
        sender.Send(Arg.Is<GetPatientChartQuery>(q => q.PatientId == patientId), Arg.Any<CancellationToken>())
            .Returns(chart);

        var controller = new PatientsController(sender, _pdfService);
        var actionResult = await controller.DownloadVitalsFlowsheetPdf(
            patientId,
            mode: "vitals_flowsheet",
            range: "30d",
            includeTriageClinic: true,
            includeBpLogs: true,
            includePeriProcedural: false,
            ct: CancellationToken.None);

        var fileResult = actionResult.Should().BeOfType<FileContentResult>().Subject;
        fileResult.ContentType.Should().Be("application/pdf");
        fileResult.FileDownloadName.Should().StartWith("VitalsFlowsheet-V1-000004-");
        fileResult.FileDownloadName.Should().EndWith(".pdf");
        Encoding.ASCII.GetString(fileResult.FileContents, 0, 5).Should().Be("%PDF-");

        var summaryActionResult = await controller.DownloadVitalsFlowsheetPdf(
            patientId,
            mode: "comprehensive_summary",
            range: "all",
            ct: CancellationToken.None);

        var summaryFile = summaryActionResult.Should().BeOfType<FileContentResult>().Subject;
        summaryFile.ContentType.Should().Be("application/pdf");
        summaryFile.FileDownloadName.Should().StartWith("VitalsSummary-V1-000004-");
        summaryFile.FileDownloadName.Should().EndWith(".pdf");
        Encoding.ASCII.GetString(summaryFile.FileContents, 0, 5).Should().Be("%PDF-");
    }

    [Fact]
    public async Task PatientsController_DownloadVitalsFlowsheetPdf_Returns503WhenPdfServiceMissing()
    {
        var controller = new PatientsController(Substitute.For<ISender>());
        var result = await controller.DownloadVitalsFlowsheetPdf(Guid.NewGuid());
        var obj = result.Should().BeOfType<ObjectResult>().Subject;
        obj.StatusCode.Should().Be(503);
    }
}
