using System;
using System.Collections.Generic;
using System.Text;
using ClinicEz.Laboratory.Domain.Entities;
using ClinicEz.Laboratory.Domain.Enums;
using ClinicEz.Laboratory.Infrastructure.Services;
using ClinicEz.Shared.Documents.Configuration;
using FluentAssertions;
using Xunit;

namespace ClinicEz.Laboratory.Application.Tests;

public sealed class DiagnosticReportMarkdownTests
{
    private static LabRequisition BuildRequisition(string clinicalDiagnosis, string impression) => new()
    {
        Id = Guid.NewGuid(),
        TenantId = "tenant-lab-md",
        LaboratoryId = Guid.NewGuid(),
        AccessionNumber = "ACC-MD-2026-001",
        PatientName = "Juan Dela Cruz",
        PatientAge = 44,
        PatientGender = "Male",
        OrderingFacilityName = "St. Jude Family Clinic",
        OrderingDoctorName = "Dr. Jose Rizal",
        OrderingDoctorPrc = "PRC-0149281",
        ClinicalDiagnosis = clinicalDiagnosis,
        Urgency = "Routine",
        Status = RequisitionStatus.Verified,
        AnalyteResults = new List<AnalyteResult>
        {
            new()
            {
                PanelName = "Hematology",
                AnalyteCode = "WBC",
                AnalyteName = "White Blood Cell Count",
                Value = "14.2",
                Unit = "x10^9/L",
                ReferenceInterval = "4.5 - 11.0",
                Flag = AnalyteFlag.High
            }
        },
        DiagnosticReport = new DiagnosticReport
        {
            ReportNumber = "RPT-MD-001",
            PathologistName = "Dr. Clara Santos",
            PathologistPrcLicense = "PRC-PATH-9901",
            MedicalTechnologistName = "RMT Marco Cruz",
            MedicalTechnologistPrcLicense = "PRC-RMT-4421",
            PathologistImpression = impression,
            ReleasedAt = new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc)
        }
    };

    [Fact]
    public void GeneratePdf_RendersRichMarkdownPathologistImpressionIntoValidPdf()
    {
        var generator = new DiagnosticReportPdfGenerator();
        var config = new TenantPrintoutConfig { FacilityName = "ClinicEZ Reference Lab" };
        var requisition = BuildRequisition(
            clinicalDiagnosis: "### **Bacterial Infection**\n*Rule out sepsis*",
            impression: "### Pathologist Findings\n**Mild leukocytosis** with *neutrophilic predominance* (`WBC_count` 14.2).\n- [x] Correlate clinically\n- Recommend repeat CBC in 48 hours");

        var pdfBytes = generator.GeneratePdf(requisition, config);

        pdfBytes.Should().NotBeNull();
        pdfBytes.Length.Should().BeGreaterThan(1000);
        Encoding.ASCII.GetString(pdfBytes, 0, 5).Should().Be("%PDF-");
    }

    [Fact]
    public void GenerateHtml_RendersSafeHtmlForImpression_AndStripsMarkdownFromClinicalDiagnosis()
    {
        var generator = new DiagnosticReportPdfGenerator();
        var config = new TenantPrintoutConfig { FacilityName = "ClinicEZ Reference Lab" };
        var requisition = BuildRequisition(
            clinicalDiagnosis: "### **Acute Pyelonephritis**\n- *Right flank pain*",
            impression: "### Interpretation\n**Elevated WBC** with <script>alert('xss')</script> and [bad](javascript:alert(1)).\n- Repeat CBC in 48h");

        var html = generator.GenerateHtml(requisition, config);

        // Clinical diagnosis stripped to single-line plain text (no raw Markdown syntax)
        html.Should().Contain("Acute Pyelonephritis • Right flank pain");
        html.Should().NotContain("### **Acute Pyelonephritis**");

        // Impression converted to safe structured HTML
        html.Should().Contain("<strong>Elevated WBC</strong>");
        html.Should().Contain("<ul");
        html.Should().Contain("<li>Repeat CBC in 48h</li>");

        // XSS payloads neutralized
        html.Should().NotContain("<script>");
        html.Should().Contain("&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;");
        html.Should().NotContain("javascript:alert");
    }
}
