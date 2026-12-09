using System.Text.Json;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Appointments;
using ClinicEz.Patient.Application.Features.Documents;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Shared.Documents;
using ClinicEz.Shared.Documents.Security;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace ClinicEz.Patient.Infrastructure.Services.Documents;

public sealed class PatientDocumentPdfGenerator : IPatientDocumentPdfGenerator
{
    private static readonly JsonSerializerOptions ItemJson = new(JsonSerializerDefaults.Web);
    private readonly IQrCodeService _qrCodeService;

    public PatientDocumentPdfGenerator(IQrCodeService? qrCodeService = null)
    {
        QuestPdfInitializer.EnsureInitialized();
        _qrCodeService = qrCodeService ?? new QrCodeService();
    }

    public byte[] GeneratePrescriptionPdf(PrescriptionDocument rx, Domain.Entities.Patient? patient)
    {
        var qrTarget = !string.IsNullOrWhiteSpace(rx.ClaimToken)
            ? rx.ClaimToken
            : !string.IsNullOrWhiteSpace(rx.VerificationUrl)
                ? rx.VerificationUrl
                : null;
        var qrBytes = !string.IsNullOrWhiteSpace(qrTarget) ? _qrCodeService.GenerateQrCodePng(qrTarget, 4) : null;

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                ConfigurePage(page);
                page.Header().Element(c => BuildHeader(c, rx.OrderingFacilityName, "CLINICAL PRESCRIPTION (Rx)", $"Rx #{rx.PrescriptionNumber}", rx.IssuedAt));

                page.Content().PaddingVertical(12).Column(col =>
                {
                    col.Spacing(10);
                    col.Item().Element(c => BuildPatientBanner(c, patient));

                    if (!string.IsNullOrWhiteSpace(rx.Diagnosis))
                        col.Item().Element(c => BuildLabeledBox(c, "Diagnosis / Impression", rx.Diagnosis!));

                    col.Item().Text("Prescribed Medications").Bold().FontSize(11).FontColor("#0F172A");

                    if (rx.Lines.Count == 0)
                    {
                        col.Item().Text("No medications listed.").FontSize(9.5f).FontColor("#64748B");
                    }
                    else
                    {
                        col.Item().Table(table =>
                        {
                            table.ColumnsDefinition(cols =>
                            {
                                cols.RelativeColumn(3);
                                cols.RelativeColumn(2);
                                cols.RelativeColumn(3);
                                cols.RelativeColumn(1);
                            });

                            table.Header(h =>
                            {
                                h.Cell().Element(HeaderCell).Text("Medication").Bold().FontSize(9);
                                h.Cell().Element(HeaderCell).Text("Dosage / Form").Bold().FontSize(9);
                                h.Cell().Element(HeaderCell).Text("Instructions (Sig)").Bold().FontSize(9);
                                h.Cell().Element(HeaderCell).AlignRight().Text("Qty").Bold().FontSize(9);
                            });

                            foreach (var line in rx.Lines.OrderBy(l => l.SortOrder))
                            {
                                var name = !string.IsNullOrWhiteSpace(line.GenericName) ? line.GenericName : line.MedicationName;
                                if (!string.IsNullOrWhiteSpace(line.BrandName))
                                    name = $"{name} ({line.BrandName})";

                                var spec = string.Join(" ", new[] { line.Dosage, line.Form }.Where(s => !string.IsNullOrWhiteSpace(s)));
                                var sigParts = new List<string>();
                                if (!string.IsNullOrWhiteSpace(line.Frequency)) sigParts.Add(line.Frequency!);
                                if (!string.IsNullOrWhiteSpace(line.Duration)) sigParts.Add($"{line.Duration} days");
                                if (!string.IsNullOrWhiteSpace(line.Instructions)) sigParts.Add(line.Instructions!);

                                table.Cell().Element(BodyCell).Text(name).FontSize(9.5f);
                                table.Cell().Element(BodyCell).Text(string.IsNullOrWhiteSpace(spec) ? "Not specified" : spec).FontSize(9.5f);
                                table.Cell().Element(BodyCell).Text(sigParts.Count > 0 ? string.Join(" · ", sigParts) : "As directed").FontSize(9.5f);
                                table.Cell().Element(BodyCell).AlignRight().Text(line.Quantity?.ToString() ?? "—").FontSize(9.5f);
                            }
                        });
                    }

                    if (!string.IsNullOrWhiteSpace(rx.Instructions))
                        col.Item().Element(c => BuildLabeledBox(c, "Special Instructions", rx.Instructions!));

                    col.Item().Element(c => BuildAttestationRow(
                        c,
                        rx.PrescriberName,
                        rx.PrescriberPrcLicense,
                        null,
                        rx.VerificationUrl,
                        qrBytes,
                        !string.IsNullOrWhiteSpace(rx.ClaimToken) ? "Pharmacy Claim / Verification QR" : "Verification QR"));
                });

                page.Footer().Element(c => BuildFooter(c, rx.OrderingFacilityName, rx.PrescriptionNumber));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateLabRequestPdf(LabRequestSlip slip, Domain.Entities.Patient? patient)
    {
        var items = ParseLabItems(slip.ItemsJson);
        var qrBytes = !string.IsNullOrWhiteSpace(slip.ClaimToken)
            ? _qrCodeService.GenerateQrCodePng(slip.ClaimToken, 4)
            : null;

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                ConfigurePage(page);
                page.Header().Element(c => BuildHeader(c, slip.OrderingFacilityName, "LABORATORY REQUEST SLIP", $"Accession #{slip.AccessionNumber}", slip.IssuedAt));

                page.Content().PaddingVertical(12).Column(col =>
                {
                    col.Spacing(10);
                    col.Item().Element(c => BuildPatientBanner(c, patient));

                    col.Item().Row(row =>
                    {
                        row.Spacing(12);
                        row.RelativeItem().Element(c => BuildLabeledBox(c, "Request Title", string.IsNullOrWhiteSpace(slip.Title) ? "Laboratory Request" : slip.Title));
                        row.ConstantItem(140).Element(c => BuildLabeledBox(c, "Urgency / Stage", $"{slip.Urgency} · {slip.Stage}"));
                    });

                    if (!string.IsNullOrWhiteSpace(slip.Reason))
                        col.Item().Element(c => BuildLabeledBox(c, "Clinical Indication / Instructions", slip.Reason!));

                    col.Item().Text("Requested Tests").Bold().FontSize(11).FontColor("#0F172A");

                    if (items.Count == 0)
                    {
                        col.Item().Text("No tests listed.").FontSize(9.5f).FontColor("#64748B");
                    }
                    else
                    {
                        col.Item().Table(table =>
                        {
                            table.ColumnsDefinition(cols =>
                            {
                                cols.RelativeColumn(3);
                                cols.RelativeColumn(2);
                                cols.RelativeColumn(1);
                            });

                            table.Header(h =>
                            {
                                h.Cell().Element(HeaderCell).Text("Test Name").Bold().FontSize(9);
                                h.Cell().Element(HeaderCell).Text("Category").Bold().FontSize(9);
                                h.Cell().Element(HeaderCell).Text("Code").Bold().FontSize(9);
                            });

                            foreach (var item in items)
                            {
                                table.Cell().Element(BodyCell).Text(item.Name).FontSize(9.5f);
                                table.Cell().Element(BodyCell).Text(string.IsNullOrWhiteSpace(item.Category) ? "General" : item.Category).FontSize(9.5f);
                                table.Cell().Element(BodyCell).Text(item.Code).FontSize(9);
                            }
                        });
                    }

                    if (!string.IsNullOrWhiteSpace(slip.LaboratoryName) || slip.QuotedAmount.HasValue)
                    {
                        var labInfo = string.Join(" · ", new[]
                        {
                            !string.IsNullOrWhiteSpace(slip.LaboratoryName) ? $"Laboratory: {slip.LaboratoryName}" : null,
                            slip.QuotedAmount.HasValue ? $"Quoted: {slip.Currency ?? "PHP"} {slip.QuotedAmount.Value:F2}" : null
                        }.Where(s => s != null));
                        if (!string.IsNullOrWhiteSpace(labInfo))
                            col.Item().Element(c => BuildLabeledBox(c, "Fulfillment Details", labInfo));
                    }

                    if (qrBytes != null)
                    {
                        col.Item().Element(c => BuildAttestationRow(
                            c,
                            slip.OrderingFacilityName,
                            null,
                            null,
                            null,
                            qrBytes,
                            "Show this QR code at the laboratory"));
                    }
                });

                page.Footer().Element(c => BuildFooter(c, slip.OrderingFacilityName, slip.AccessionNumber));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateMedicalCertificatePdf(MedicalCertificate cert, Domain.Entities.Patient? patient)
    {
        var qrBytes = !string.IsNullOrWhiteSpace(cert.VerificationUrl)
            ? _qrCodeService.GenerateQrCodePng(cert.VerificationUrl, 4)
            : null;

        var validityText = (cert.ValidFrom, cert.ValidTo) switch
        {
            ({ } from, { } to) => $"{from:MMM d, yyyy} to {to:MMM d, yyyy}",
            ({ } from, null) => $"From {from:MMM d, yyyy}",
            (null, { } to) => $"Until {to:MMM d, yyyy}",
            _ => $"Issued {cert.IssuedAt:MMM d, yyyy}"
        };

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                ConfigurePage(page);
                page.Header().Element(c => BuildHeader(c, cert.IssuerName, "MEDICAL CERTIFICATE", $"Cert #{cert.CertificateNumber}", cert.IssuedAt));

                page.Content().PaddingVertical(12).Column(col =>
                {
                    col.Spacing(12);
                    col.Item().Element(c => BuildPatientBanner(c, patient));

                    col.Item().Row(row =>
                    {
                        row.Spacing(12);
                        row.RelativeItem().Element(c => BuildLabeledBox(c, "Purpose", string.IsNullOrWhiteSpace(cert.Purpose) ? "Medical Evaluation" : cert.Purpose));
                        row.RelativeItem().Element(c => BuildLabeledBox(c, "Validity / Coverage", cert.RestDays is > 0 ? $"{validityText} ({cert.RestDays} rest {(cert.RestDays == 1 ? "day" : "days")})" : validityText));
                    });

                    col.Item().Element(c => BuildLabeledBox(c, "Diagnosis / Findings", string.IsNullOrWhiteSpace(cert.Diagnosis) ? "Not specified" : cert.Diagnosis!));

                    if (!string.IsNullOrWhiteSpace(cert.Remarks))
                        col.Item().Element(c => BuildLabeledBox(c, "Recommendations / Remarks", cert.Remarks!));

                    col.Item().Element(c => BuildAttestationRow(
                        c,
                        cert.DoctorName,
                        cert.DoctorPrcLicense,
                        cert.DoctorPtrNumber,
                        cert.VerificationUrl,
                        qrBytes,
                        "Scan to verify authenticity"));
                });

                page.Footer().Element(c => BuildFooter(c, cert.IssuerName, cert.CertificateNumber));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateReferralLetterPdf(ReferralLetter referral, Domain.Entities.Patient? patient)
    {
        var qrBytes = !string.IsNullOrWhiteSpace(referral.VerificationUrl)
            ? _qrCodeService.GenerateQrCodePng(referral.VerificationUrl, 4)
            : null;

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                ConfigurePage(page);

                page.Header().Element(c => BuildHeader(c, referral.IssuerName, "REFERRAL LETTER", referral.ReferralNumber, referral.IssuedAt));

                page.Content().PaddingVertical(10).Column(col =>
                {
                    col.Spacing(10);
                    col.Item().Element(c => BuildPatientBanner(c, patient));

                    col.Item().Border(1).BorderColor("#CBD5E1").Background("#F8FAFC").Padding(12).Column(box =>
                    {
                        box.Spacing(6);
                        box.Item().Row(row =>
                        {
                            row.RelativeItem().Column(left =>
                            {
                                left.Item().Text("REFERRED TO FACILITY").FontSize(7.5f).Bold().FontColor("#64748B");
                                left.Item().Text(string.IsNullOrWhiteSpace(referral.ReferredToFacility) ? "Receiving Facility" : referral.ReferredToFacility).SemiBold().FontSize(10.5f);
                            });
                            row.RelativeItem().Column(right =>
                            {
                                right.Item().Text("DEPARTMENT / SPECIALTY").FontSize(7.5f).Bold().FontColor("#64748B");
                                right.Item().Text(string.IsNullOrWhiteSpace(referral.ReferredDepartment) ? "General Consultation" : referral.ReferredDepartment).SemiBold().FontSize(10.5f);
                            });
                        });

                        box.Item().Row(row =>
                        {
                            row.RelativeItem().Column(left =>
                            {
                                left.Item().Text("REFERRED TO CLINICIAN").FontSize(7.5f).Bold().FontColor("#64748B");
                                left.Item().Text(string.IsNullOrWhiteSpace(referral.ReferredToDoctor) ? "Any Attending Specialist" : referral.ReferredToDoctor).FontSize(10);
                            });
                            row.RelativeItem().Column(right =>
                            {
                                right.Item().Text("URGENCY").FontSize(7.5f).Bold().FontColor("#64748B");
                                var urgencyColor = string.Equals(referral.Urgency, "Emergent", StringComparison.OrdinalIgnoreCase)
                                    ? "#DC2626"
                                    : string.Equals(referral.Urgency, "Urgent", StringComparison.OrdinalIgnoreCase)
                                        ? "#D97706"
                                        : "#0F766E";
                                right.Item().Text(string.IsNullOrWhiteSpace(referral.Urgency) ? "Routine" : referral.Urgency).Bold().FontSize(10).FontColor(urgencyColor);
                            });
                        });

                        box.Item().PaddingTop(2).Text($"Referral Date: {referral.ReferralDate:MMMM d, yyyy}")
                            .FontSize(9).FontColor("#475569");
                    });

                    if (!string.IsNullOrWhiteSpace(referral.ReasonForReferral))
                        col.Item().Element(c => BuildLabeledBox(c, "REASON FOR REFERRAL", referral.ReasonForReferral));

                    if (!string.IsNullOrWhiteSpace(referral.ProvisionalDiagnosis))
                        col.Item().Element(c => BuildLabeledBox(c, "PROVISIONAL DIAGNOSIS", referral.ProvisionalDiagnosis));

                    if (!string.IsNullOrWhiteSpace(referral.ClinicalSummary))
                        col.Item().Element(c => BuildLabeledBox(c, "CLINICAL SUMMARY & PERTINENT FINDINGS", referral.ClinicalSummary));

                    if (!string.IsNullOrWhiteSpace(referral.CurrentMedications))
                        col.Item().Element(c => BuildLabeledBox(c, "CURRENT MEDICATIONS", referral.CurrentMedications));

                    if (!string.IsNullOrWhiteSpace(referral.AttachedDiagnostics))
                        col.Item().Element(c => BuildLabeledBox(c, "ATTACHED DIAGNOSTICS", referral.AttachedDiagnostics));

                    col.Item().PaddingTop(8).Element(c => BuildAttestationRow(
                        c,
                        referral.ReferringDoctorName,
                        referral.ReferringDoctorPrcLicense,
                        null,
                        referral.VerificationUrl,
                        qrBytes,
                        "Scan to verify referral"));
                });

                page.Footer().Element(c => BuildFooter(c, referral.IssuerName, referral.ReferralNumber));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateLabResultPdf(LabResultReport report, Domain.Entities.Patient? patient)
    {
        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                ConfigurePage(page);
                page.Header().Element(c => BuildHeader(c, report.LaboratoryName, "LABORATORY RESULT REPORT", report.Title, report.ResultedAt));

                page.Content().PaddingVertical(12).Column(col =>
                {
                    col.Spacing(10);
                    col.Item().Element(c => BuildPatientBanner(c, patient));

                    var statusLine = $"Source: {report.Source} · Verification: {report.Verification}" +
                                     (report.IsCritical ? " · CRITICAL" : string.Empty);
                    col.Item().Element(c => BuildLabeledBox(c, "Report Status", statusLine));

                    if (!string.IsNullOrWhiteSpace(report.Impression))
                        col.Item().Element(c => BuildLabeledBox(c, "Clinical Impression", report.Impression!));

                    col.Item().Text("Observations").Bold().FontSize(11).FontColor("#0F172A");

                    if (report.Observations.Count == 0)
                    {
                        col.Item().Text("No structured observations recorded.").FontSize(9.5f).FontColor("#64748B");
                    }
                    else
                    {
                        col.Item().Table(table =>
                        {
                            table.ColumnsDefinition(cols =>
                            {
                                cols.RelativeColumn(2);
                                cols.RelativeColumn(3);
                                cols.RelativeColumn(2);
                                cols.RelativeColumn(2);
                                cols.RelativeColumn(1);
                            });

                            table.Header(h =>
                            {
                                h.Cell().Element(HeaderCell).Text("Panel").Bold().FontSize(9);
                                h.Cell().Element(HeaderCell).Text("Test").Bold().FontSize(9);
                                h.Cell().Element(HeaderCell).Text("Result").Bold().FontSize(9);
                                h.Cell().Element(HeaderCell).Text("Reference").Bold().FontSize(9);
                                h.Cell().Element(HeaderCell).Text("Flag").Bold().FontSize(9);
                            });

                            foreach (var obs in report.Observations)
                            {
                                table.Cell().Element(BodyCell).Text(string.IsNullOrWhiteSpace(obs.Panel) ? "General" : obs.Panel).FontSize(9);
                                table.Cell().Element(BodyCell).Text(obs.TestName).FontSize(9.5f);
                                table.Cell().Element(BodyCell).Text($"{obs.Result} {obs.Unit}".Trim()).FontSize(9.5f);
                                table.Cell().Element(BodyCell).Text(string.IsNullOrWhiteSpace(obs.ReferenceRange) ? "—" : obs.ReferenceRange).FontSize(9);
                                table.Cell().Element(BodyCell).Text(string.IsNullOrWhiteSpace(obs.Flag) ? "—" : obs.Flag).FontSize(9);
                            }
                        });
                    }

                    if (!string.IsNullOrWhiteSpace(report.ReviewedByName))
                    {
                        col.Item().Element(c => BuildAttestationRow(
                            c,
                            report.ReviewedByName!,
                            report.ReviewedByPrc,
                            null,
                            null,
                            null,
                            string.Empty));
                    }
                });

                page.Footer().Element(c => BuildFooter(c, report.LaboratoryName, report.Title));
            });
        });

        return doc.GeneratePdf();
    }

    private static void ConfigurePage(PageDescriptor page)
    {
        page.Size(PageSizes.A4);
        page.Margin(36);
        page.DefaultTextStyle(x => x.FontSize(10).FontColor("#1E293B"));
    }

    private static void BuildHeader(IContainer container, string facilityName, string docTitle, string referenceNumber, DateTime issuedAt)
    {
        container.Column(col =>
        {
            col.Item().Row(row =>
            {
                row.RelativeItem().Column(left =>
                {
                    left.Item().Text(string.IsNullOrWhiteSpace(facilityName) ? "Clinic EZ Facility" : facilityName)
                        .Bold().FontSize(14).FontColor("#0F766E");
                    left.Item().Text(docTitle).SemiBold().FontSize(11).FontColor("#334155");
                });
                row.ConstantItem(180).AlignRight().Column(right =>
                {
                    var localIssuedAt = TimeZoneInfo.ConvertTimeFromUtc(
                        DateTime.SpecifyKind(issuedAt, DateTimeKind.Utc),
                        BookingScheduleValidation.ResolveManilaTimeZone());
                    right.Item().AlignRight().Text(referenceNumber).Bold().FontSize(10.5f).FontColor("#0F172A");
                    right.Item().AlignRight().Text($"Issued: {localIssuedAt:MMM d, yyyy h:mm tt} PHT").FontSize(8.5f).FontColor("#64748B");
                });
            });
            col.Item().PaddingTop(8).LineHorizontal(1).LineColor("#CBD5E1");
        });
    }

    private static void BuildPatientBanner(IContainer container, Domain.Entities.Patient? patient)
    {
        var fullName = patient is null
            ? "Clinic EZ Patient"
            : string.Join(" ", new[] { patient.FirstName, patient.MiddleName, patient.LastName, patient.Suffix }.Where(s => !string.IsNullOrWhiteSpace(s)));
        var dobText = patient?.DateOfBirth?.ToString("MMM d, yyyy") ?? "Not specified";
        var sexText = patient?.Sex?.ToString() ?? "Not specified";
        var ceId = !string.IsNullOrWhiteSpace(patient?.ClinicEzId) ? patient!.ClinicEzId : "Patient Record";

        container.Background("#F8FAFC").Border(0.75f).BorderColor("#E2E8F0").Padding(10).Row(row =>
        {
            row.RelativeItem(2).Column(c =>
            {
                c.Item().Text("PATIENT").FontSize(7.5f).Bold().FontColor("#64748B");
                c.Item().Text(fullName).SemiBold().FontSize(10.5f);
            });
            row.RelativeItem().Column(c =>
            {
                c.Item().Text("DATE OF BIRTH / SEX").FontSize(7.5f).Bold().FontColor("#64748B");
                c.Item().Text($"{dobText} · {sexText}").FontSize(9.5f);
            });
            row.RelativeItem().AlignRight().Column(c =>
            {
                c.Item().AlignRight().Text("CLINIC EZ ID").FontSize(7.5f).Bold().FontColor("#64748B");
                c.Item().AlignRight().Text(ceId).FontSize(9.5f);
            });
        });
    }

    private static void BuildLabeledBox(IContainer container, string label, string value)
    {
        container.Border(0.75f).BorderColor("#E2E8F0").Padding(8).Column(c =>
        {
            c.Item().Text(label.ToUpperInvariant()).FontSize(7.5f).Bold().FontColor("#64748B");
            c.Item().PaddingTop(2).Text(value).FontSize(9.5f).FontColor("#0F172A");
        });
    }

    private static void BuildAttestationRow(
        IContainer container,
        string signerName,
        string? prcLicense,
        string? ptrNumber,
        string? verificationUrl,
        byte[]? qrBytes,
        string qrCaption)
    {
        container.PaddingTop(8).Row(row =>
        {
            row.RelativeItem().Column(left =>
            {
                left.Item().Text("ATTESTING CLINICIAN").FontSize(7.5f).Bold().FontColor("#64748B");
                left.Item().PaddingTop(2).Text(string.IsNullOrWhiteSpace(signerName) ? "Attending Clinician" : signerName).SemiBold().FontSize(10.5f);
                left.Item().Text($"PRC License No.: {(string.IsNullOrWhiteSpace(prcLicense) ? "Not specified" : prcLicense)}").FontSize(9).FontColor("#334155");
                if (!string.IsNullOrWhiteSpace(ptrNumber))
                    left.Item().Text($"PTR No.: {ptrNumber}").FontSize(9).FontColor("#334155");
                if (!string.IsNullOrWhiteSpace(verificationUrl))
                    left.Item().PaddingTop(4).Text($"Verify: {verificationUrl}").FontSize(8).FontColor("#0F766E");
            });

            if (qrBytes is { Length: > 0 })
            {
                row.ConstantItem(96).AlignRight().Column(right =>
                {
                    right.Item().AlignRight().Width(76).Height(76).Image(qrBytes);
                    if (!string.IsNullOrWhiteSpace(qrCaption))
                        right.Item().PaddingTop(2).AlignCenter().Text(qrCaption).FontSize(7).FontColor("#64748B");
                });
            }
        });
    }

    private static void BuildFooter(IContainer container, string facilityName, string docRef)
    {
        container.Column(col =>
        {
            col.Item().LineHorizontal(0.5f).LineColor("#E2E8F0");
            col.Item().PaddingTop(6).Row(row =>
            {
                row.RelativeItem().Text($"Protected under RA 10173 (Philippine Data Privacy Act) · {facilityName}").FontSize(7.5f).FontColor("#64748B");
                row.ConstantItem(120).AlignRight().Text(docRef).FontSize(7.5f).FontColor("#64748B");
            });
        });
    }

    private static IContainer HeaderCell(IContainer container) =>
        container.Background("#F1F5F9").BorderBottom(1).BorderColor("#CBD5E1").PaddingVertical(5).PaddingHorizontal(6);

    private static IContainer BodyCell(IContainer container) =>
        container.BorderBottom(0.5f).BorderColor("#E2E8F0").PaddingVertical(5).PaddingHorizontal(6);

    private static List<LabRequestItemDto> ParseLabItems(string itemsJson)
    {
        try
        {
            return JsonSerializer.Deserialize<List<LabRequestItemDto>>(itemsJson, ItemJson) ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }
}
