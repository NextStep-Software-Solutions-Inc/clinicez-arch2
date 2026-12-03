using System;
using System.Collections.Generic;
using System.Linq;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Billing.DTOs;
using ClinicEz.Clinic.Application.Features.LabOrders.Queries;
using ClinicEz.Clinic.Application.Features.Patients.DTOs;
using ClinicEz.Clinic.Application.Features.Patients.Helpers;
using ClinicEz.Clinic.Application.Features.Prescriptions.DTOs;
using ClinicEz.Clinic.Application.Features.Reports.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Infrastructure.Common;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Documents;
using ClinicEz.Shared.Documents.Common;
using ClinicEz.Shared.Documents.Components;
using ClinicEz.Shared.Documents.Configuration;
using ClinicEz.Shared.Documents.Security;
using ClinicEz.Shared.Workspace;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

namespace ClinicEz.Clinic.Infrastructure.Services;

public class ClinicDocumentPdfService : IClinicDocumentPdfService
{
    private const string DefaultPublicPortalBaseUrl = "https://portal.clinicez.ph";

    private readonly IDocumentSecurityService _securityService;
    private readonly IQrCodeService _qrCodeService;
    private readonly string _verificationBaseUrl;
    private readonly IWorkspaceProfileProvider? _workspaceProfiles;
    private readonly Func<Uri, byte[]?>? _remoteLogoFetcher;

    [ActivatorUtilitiesConstructor]
    public ClinicDocumentPdfService(
        IDocumentSecurityService? securityService = null,
        IQrCodeService? qrCodeService = null,
        IConfiguration? configuration = null,
        IWorkspaceProfileProvider? workspaceProfiles = null)
        : this(securityService, qrCodeService, configuration, workspaceProfiles, null)
    {
    }

    public ClinicDocumentPdfService(
        IDocumentSecurityService? securityService,
        IQrCodeService? qrCodeService,
        IConfiguration? configuration,
        IWorkspaceProfileProvider? workspaceProfiles,
        Func<Uri, byte[]?>? remoteLogoFetcher)
    {
        _workspaceProfiles = workspaceProfiles;
        _remoteLogoFetcher = remoteLogoFetcher;
        QuestPdfInitializer.EnsureInitialized();
        _securityService = securityService ?? new DocumentSecurityService();
        _qrCodeService = qrCodeService ?? new QrCodeService();
        _verificationBaseUrl = VerificationUrlResolver.Resolve(configuration);
    }

    public byte[] GenerateMedicalCertificatePdf(
        MedicalCertificate cert,
        FacilitySettings settings,
        Patient? patient = null,
        StaffMember? doctor = null,
        SignatureMode? signatureMode = null)
    {
        var config = MapToTenantConfig(settings);
        var primaryColor = config.GetSafePrimaryColorHex();

        var issuedDateTime = cert.SignedAt ?? cert.CreatedAt;
        var canonicalTenantId = DocumentAttestationPayloadBuilder.ResolveCanonicalTenantId(cert.TenantId, settings);
        var digest = cert.SecurityDigest ?? _securityService.ComputeDocumentDigest(
            canonicalTenantId,
            "MED-CERT",
            cert.CertificateNumber,
            cert.PatientId,
            cert.PrcLicenseNumber,
            issuedDateTime);

        cert.SecurityDigest = digest;

        var verifyUrl = _securityService.GenerateVerificationUrl(
            _verificationBaseUrl,
            "med-cert",
            cert.CertificateNumber,
            digest);

        var qrBytes = _qrCodeService.GenerateQrCodePng(verifyUrl, 4);

        var patientAge = ChronologicalAgeCalculator.FormatLongAge(
            patient?.DateOfBirth,
            cert.IssueDate,
            patient?.DateOfBirth is { } certDob ? DateTime.UtcNow.Year - certDob.Year : (patient == null ? 35 : 0));
        var patientGender = patient?.Sex.ToString() ?? "Patient";

        var mode = signatureMode ?? doctor?.DefaultSignatureMode ?? config.DefaultSignatureMode;
        var docSignatureBytes = (mode == SignatureMode.ESignatureSpecimen)
            ? (ImageDecoderHelper.TryDecode(doctor?.SignatureSpecimen) ?? config.DoctorSignatureBytes)
            : null;

        var doctorName = doctor != null
            ? (!string.IsNullOrWhiteSpace(doctor.Title) ? $"{doctor.Title} {doctor.FirstName} {doctor.LastName}" : $"Dr. {doctor.FirstName} {doctor.LastName}")
            : cert.DoctorName;
        var prc = doctor?.PrcLicenseNumber ?? cert.PrcLicenseNumber;
        var ptr = doctor?.PtrNumber ?? cert.PtrNumber;
        var s2 = doctor?.S2LicenseNumber;
        var specialty = doctor?.Specialty ?? "Attending Physician";

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(config.PaperSize switch
                {
                    DocumentPaperSize.A4 => PageSizes.A4,
                    DocumentPaperSize.A5 => PageSizes.A5,
                    _ => PageSizes.Letter
                });

                page.Margin(config.PageMarginMm, Unit.Millimetre);
                page.DefaultTextStyle(x => x.FontFamily("Geist").FontSize(9.5f).FontColor("#1F2937"));

                page.Header().Component(new TenantLetterheadComponent(config));

                page.Content().PaddingTop(6).Column(col =>
                {
                    // Certificate Title Banner
                    col.Item().AlignCenter().Column(c =>
                    {
                        c.Item().Text("OFFICIAL MEDICAL CERTIFICATE")
                            .FontSize(15).Bold().FontColor(primaryColor);
                        c.Item().Text($"Document No: {cert.CertificateNumber} • Date Issued: {cert.IssueDate:MMMM dd, yyyy}")
                            .FontSize(8.5f).SemiBold().FontColor("#6B7280");
                    });

                    // Formal Salutation
                    col.Item().PaddingTop(18).Text("TO WHOM IT MAY CONCERN:").FontSize(11).Bold().FontColor("#111827");

                    // Clinical Certification Narrative
                    col.Item().PaddingTop(10).Text(t =>
                    {
                        t.DefaultTextStyle(x => x.LineHeight(1.4f));
                        t.Span("This is to certify that ");
                        t.Span(cert.PatientName).Bold().FontColor("#111827");
                        t.Span($", {patientAge} of age, {patientGender}, was physically examined and clinically evaluated at this medical facility on ");
                        t.Span(cert.IssueDate.ToString("MMMM dd, yyyy")).SemiBold();
                        t.Span(" with the following medical findings:");
                    });

                    // Diagnosis & Findings Card
                    col.Item().PaddingTop(12).Border(1).BorderColor("#CBD5E1").Background("#F8FAFC").Padding(10).Column(c =>
                    {
                        var diagnosisBlocks = MarkdownTextHelper.ParseBlocks(cert.Diagnosis);
                        var isMultilineOrBlockDiagnosis = diagnosisBlocks.Count > 1 ||
                            (diagnosisBlocks.Count == 1 &&
                             (diagnosisBlocks[0].Kind != MarkdownBlockKind.Paragraph ||
                              (diagnosisBlocks[0].ParagraphLines?.Count ?? 0) > 1));

                        if (isMultilineOrBlockDiagnosis)
                        {
                            c.Item().Text("Clinical Diagnosis:").Bold().FontColor("#0F172A");
                            c.Item().PaddingTop(2).Column(diagCol =>
                            {
                                diagCol.Markdown(cert.Diagnosis, new MarkdownPdfOptions
                                {
                                    FontSize = 9.5f,
                                    LineHeight = 1.35f,
                                    BlockSpacing = 3f,
                                    TextColor = primaryColor,
                                    AccentColor = primaryColor,
                                    DefaultBold = true
                                });
                            });
                        }
                        else
                        {
                            c.Item().Text(t =>
                            {
                                t.DefaultTextStyle(s => s.FontSize(9.5f).FontColor(primaryColor));
                                t.Span("Clinical Diagnosis: ").Bold().FontColor("#0F172A");
                                t.MarkdownInline(cert.Diagnosis, new MarkdownPdfOptions
                                {
                                    FontSize = 9.5f,
                                    TextColor = primaryColor,
                                    AccentColor = primaryColor,
                                    DefaultBold = true
                                });
                            });
                        }

                        if (!string.IsNullOrWhiteSpace(cert.ClinicalFindings))
                        {
                            c.Item().PaddingTop(6).Column(findingsCol =>
                            {
                                findingsCol.Spacing(2);
                                findingsCol.Item().Text("Clinical Findings:").SemiBold().FontColor("#334155");
                                findingsCol.Markdown(cert.ClinicalFindings, new MarkdownPdfOptions
                                {
                                    FontSize = 9.5f,
                                    LineHeight = 1.35f,
                                    BlockSpacing = 3.5f,
                                    TextColor = "#1E293B",
                                    AccentColor = primaryColor
                                });
                            });
                        }
                    });

                    // Fitness Status & Rest Recommendation Card
                    col.Item().PaddingTop(10).Border(1).BorderColor("#86EFAC").Background("#F0FDF4").Padding(10).Column(c =>
                    {
                        c.Item().Text(t =>
                        {
                            t.Span("Fitness Status: ").Bold().FontColor("#166534");
                            t.Span(MedicalCertificate.FormatFitnessStatus(cert.FitnessStatus)).Bold().FontColor("#15803D");
                        });

                        if (cert.RecommendedRestDays > 0)
                        {
                            c.Item().PaddingTop(3).Text(t =>
                            {
                                t.Span("Recommended Medical Rest: ").SemiBold().FontColor("#166534");
                                t.Span($"{cert.RecommendedRestDays} day(s)").Bold().FontColor("#111827");

                                if (cert.RestStartDate.HasValue && cert.RestEndDate.HasValue)
                                {
                                    t.Span($" (from {cert.RestStartDate:MMM dd, yyyy} to {cert.RestEndDate:MMM dd, yyyy})");
                                }
                            });
                        }
                    });

                    // Purpose & Remarks
                    col.Item().PaddingTop(10).Column(c =>
                    {
                        var cleanPurpose = MarkdownTextHelper.ToSingleLinePlainText(cert.Purpose);
                        c.Item().Text(t =>
                        {
                            t.Span("Purpose: ").SemiBold().FontColor("#4B5563");
                            t.Span($"Issued upon patient request for {cleanPurpose} purposes.").FontColor("#1F2937");
                        });

                        if (!string.IsNullOrWhiteSpace(cert.Remarks))
                        {
                            c.Item().PaddingTop(5).Column(remarksCol =>
                            {
                                remarksCol.Spacing(2);
                                remarksCol.Item().Text("Remarks:").SemiBold().FontColor("#4B5563");
                                remarksCol.Markdown(cert.Remarks, new MarkdownPdfOptions
                                {
                                    FontSize = 9.5f,
                                    LineHeight = 1.35f,
                                    BlockSpacing = 3.5f,
                                    TextColor = "#1F2937",
                                    AccentColor = primaryColor
                                });
                            });
                        }
                    });

                    // Doctor Signature & Stamp Box
                    RenderDoctorSignatureStamp(
                        col,
                        doctorName,
                        specialty,
                        prc,
                        ptr,
                        s2,
                        docSignatureBytes,
                        mode,
                        "✓ Digitally Certified & Locked");
                });

                page.Footer().Component(new DocumentFooterComponent(config, qrBytes, digest));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateLabRequisitionSlipPdf(
        LabOrderSlipDto slip,
        FacilitySettings settings,
        StaffMember? doctor = null,
        SignatureMode? signatureMode = null)
    {
        var config = MapToTenantConfig(settings);
        var primaryColor = config.GetSafePrimaryColorHex();

        var digest = _securityService.ComputeDocumentDigest(
            settings.TenantId,
            "LAB-SLIP",
            slip.OrderNumber,
            slip.PatientId,
            slip.DoctorPrcLicense,
            slip.OrderDate);

        var qrBytes = _qrCodeService.GenerateQrCodePng(slip.QrPayload, 4);

        var patientAge = ChronologicalAgeCalculator.FormatLongAge(
            slip.PatientDateOfBirth,
            DateOnly.FromDateTime(slip.OrderDate),
            slip.PatientAge);

        var mode = signatureMode ?? doctor?.DefaultSignatureMode ?? config.DefaultSignatureMode;
        var docSignatureBytes = (mode == SignatureMode.ESignatureSpecimen)
            ? (ImageDecoderHelper.TryDecode(doctor?.SignatureSpecimen) ?? config.DoctorSignatureBytes)
            : null;

        var doctorName = doctor != null
            ? (!string.IsNullOrWhiteSpace(doctor.Title) ? $"{doctor.Title} {doctor.FirstName} {doctor.LastName}" : slip.DoctorName)
            : slip.DoctorName;
        var prc = doctor?.PrcLicenseNumber ?? slip.DoctorPrcLicense;
        var ptr = doctor?.PtrNumber ?? slip.DoctorPtr;
        var s2 = doctor?.S2LicenseNumber;
        var specialty = doctor?.Specialty ?? "Requesting Physician";

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(config.PaperSize switch
                {
                    DocumentPaperSize.A4 => PageSizes.A4,
                    DocumentPaperSize.A5 => PageSizes.A5,
                    _ => PageSizes.Letter
                });

                page.Margin(config.PageMarginMm, Unit.Millimetre);
                page.DefaultTextStyle(x => x.FontFamily("Geist").FontSize(9).FontColor("#1F2937"));

                page.Header().Component(new TenantLetterheadComponent(config));

                page.Content().PaddingTop(4).Column(col =>
                {
                    // Requisition Title
                    col.Item().AlignCenter().Column(c =>
                    {
                        c.Item().Text("OFFICIAL DIAGNOSTIC REQUISITION SLIP")
                            .FontSize(14).Bold().FontColor(primaryColor);
                        c.Item().Text($"Order No: {slip.OrderNumber} • Date: {slip.OrderDate:yyyy-MM-dd HH:mm}")
                            .FontSize(8.5f).SemiBold().FontColor("#6B7280");
                    });

                    // Attending Doctor & Patient Demographics Grid
                    col.Item().PaddingTop(10).Border(1).BorderColor("#E2E8F0").Background("#F8FAFC").Padding(8).Row(row =>
                    {
                        row.RelativeItem().Column(c =>
                        {
                            c.Item().Text(t =>
                            {
                                t.Span("Patient: ").SemiBold().FontColor("#64748B");
                                t.Span(slip.PatientName).Bold().FontColor("#0F172A");
                            });
                            c.Item().Text(t =>
                            {
                                t.Span("Age / Sex: ").SemiBold().FontColor("#64748B");
                                t.Span($"{patientAge} • {slip.PatientGender}").FontColor("#1E293B");
                            });
                            if (!string.IsNullOrWhiteSpace(slip.PhilHealthNumber))
                            {
                                c.Item().Text(t =>
                                {
                                    t.Span("PhilHealth PIN: ").SemiBold().FontColor("#64748B");
                                    t.Span(slip.PhilHealthNumber).FontColor("#1E293B");
                                });
                            }
                            var cleanLabDiagnosis = MarkdownTextHelper.ToSingleLinePlainText(slip.ClinicalDiagnosis);
                            if (!string.IsNullOrWhiteSpace(cleanLabDiagnosis))
                            {
                                c.Item().Text(t =>
                                {
                                    t.Span("Diagnosis: ").SemiBold().FontColor("#64748B");
                                    t.Span(cleanLabDiagnosis).Bold().FontColor(primaryColor);
                                });
                            }
                        });

                        row.RelativeItem().Column(c =>
                        {
                            c.Item().Text(t =>
                            {
                                t.Span("Requesting Physician: ").SemiBold().FontColor("#64748B");
                                t.Span(slip.DoctorName).Bold().FontColor("#0F172A");
                            });
                            c.Item().Text(t =>
                            {
                                t.Span("PRC License: ").SemiBold().FontColor("#64748B");
                                t.Span(slip.DoctorPrcLicense).FontColor("#1E293B");
                            });
                            if (!string.IsNullOrWhiteSpace(slip.DoctorPtr))
                            {
                                c.Item().Text(t =>
                                {
                                    t.Span("PTR No.: ").SemiBold().FontColor("#64748B");
                                    t.Span(slip.DoctorPtr).FontColor("#1E293B");
                                });
                            }
                        });
                    });

                    // Fasting & Preparation Instructions if present
                    if (!string.IsNullOrWhiteSpace(slip.FastingInstructions))
                    {
                        col.Item().PaddingTop(8).Border(1).BorderColor("#FDE68A").Background("#FEFCE8").Padding(6).Row(row =>
                        {
                            row.ConstantItem(16).Height(16).Svg(DocumentSvgIcons.WarningTriangle("#92400E"));
                            row.RelativeItem().PaddingLeft(6).Column(fastCol =>
                            {
                                fastCol.Spacing(2);
                                fastCol.Item().Text("Preparation / Fasting Instructions:").Bold().FontColor("#92400E");
                                fastCol.Markdown(slip.FastingInstructions, new MarkdownPdfOptions
                                {
                                    FontSize = 9f,
                                    LineHeight = 1.35f,
                                    BlockSpacing = 3f,
                                    TextColor = "#78350F",
                                    MutedColor = "#92400E",
                                    AccentColor = "#92400E",
                                    BorderColor = "#FCD34D",
                                    SubtleSurfaceColor = "#FEF9C3",
                                    CodeSurfaceColor = "#FEF3C7"
                                });
                            });
                        });
                    }

                    // Requested Diagnostic Tests Table
                    col.Item().PaddingTop(10).Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.ConstantColumn(30);
                            columns.RelativeColumn(3);
                            columns.RelativeColumn(2);
                            columns.RelativeColumn(3);
                        });

                        table.Header(h =>
                        {
                            h.Cell().Background("#F1F5F9").Padding(5).Text("#").FontSize(8).Bold().FontColor("#334155");
                            h.Cell().Background("#F1F5F9").Padding(5).Text("REQUESTED TEST / PANEL").FontSize(8).Bold().FontColor("#334155");
                            h.Cell().Background("#F1F5F9").Padding(5).Text("CATEGORY").FontSize(8).Bold().FontColor("#334155");
                            h.Cell().Background("#F1F5F9").Padding(5).Text("SPECIMEN / INSTRUCTIONS").FontSize(8).Bold().FontColor("#334155");
                        });

                        int idx = 1;
                        foreach (var item in slip.Items)
                        {
                            table.Cell().BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(5).Text($"{idx++}").FontSize(8.5f);
                            table.Cell().BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(5).Text(item.TestName).FontSize(9).Bold().FontColor("#0F172A");
                            table.Cell().BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(5).Text(item.Category).FontSize(8.5f).FontColor("#475569");
                            table.Cell().BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(5).Text(t =>
                            {
                                t.DefaultTextStyle(s => s.FontSize(8f).FontColor("#64748B"));
                                t.MarkdownInline(item.Instructions ?? "Standard diagnostic protocol", new MarkdownPdfOptions
                                {
                                    FontSize = 8f,
                                    TextColor = "#64748B",
                                    AccentColor = primaryColor
                                });
                            });
                        }
                    });

                    // Universal Patient Choice & Dropzone Interoperability Box
                    col.Item().PaddingTop(12).Border(1).BorderColor("#BAE6FD").Background("#F0F9FF").Padding(8).Row(row =>
                    {
                        row.ConstantItem(60).Height(60).Image(qrBytes);
                        row.RelativeItem().PaddingLeft(10).Column(c =>
                        {
                            c.Item().Text("UNIVERSAL PATIENT CHOICE (DUAL-PATH INTEROPERABILITY)")
                                .FontSize(9).Bold().FontColor("#0369A1");
                            c.Item().Text("Present this official slip to ANY laboratory (ClinicEz partner or accredited external diagnostic center e.g. Hi-Precision, Quest, Hospital Lab).")
                                .FontSize(7.5f).FontColor("#334155");
                            c.Item().PaddingTop(2).Text($"Dropzone Upload Link: {slip.PublicUploadUrl}")
                                .FontSize(7f).SemiBold().FontColor("#0284C7");
                        });
                    });

                    // Doctor Stamp Block
                    RenderDoctorSignatureStamp(
                        col,
                        doctorName,
                        specialty,
                        prc,
                        ptr,
                        s2,
                        docSignatureBytes,
                        mode,
                        "✓ Digitally Certified & Locked");
                });

                page.Footer().Component(new DocumentFooterComponent(config, qrBytes, digest));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GeneratePrescriptionPdf(
        PrescriptionSlipDto slip,
        FacilitySettings settings,
        StaffMember? doctor = null,
        SignatureMode? signatureMode = null)
    {
        var config = MapToTenantConfig(settings);
        var primaryColor = config.GetSafePrimaryColorHex();

        var digest = _securityService.ComputeDocumentDigest(
            settings.TenantId,
            "PRESCRIPTION",
            slip.PrescriptionNumber,
            slip.PatientId,
            slip.DoctorPrcLicense,
            slip.IssuedAt);

        var verifyUrl = _securityService.GenerateVerificationUrl(
            _verificationBaseUrl,
            "rx",
            slip.PrescriptionNumber,
            digest);

        var rxVerifyUrl = !string.IsNullOrWhiteSpace(slip.PublicVerificationToken)
            ? PublicRoutes.VerifyRx(slip.PublicVerificationToken, _verificationBaseUrl)
            : (!string.IsNullOrWhiteSpace(slip.QrPayload) && !slip.QrPayload.StartsWith("CLINICEZ:RX:") ? slip.QrPayload : verifyUrl);

        var qrBytes = _qrCodeService.GenerateQrCodePng(rxVerifyUrl, 4);

        var patientAge = ChronologicalAgeCalculator.FormatLongAge(
            slip.PatientDateOfBirth,
            DateOnly.FromDateTime(slip.IssuedAt),
            slip.PatientAge);

        bool hasDangerousDrug = slip.Items.Any(i => i.IsDangerousDrug);
        var preferredMode = signatureMode ?? doctor?.DefaultSignatureMode ?? config.DefaultSignatureMode;
        var mode = hasDangerousDrug ? SignatureMode.WetSignature : preferredMode;

        var docSignatureBytes = (mode == SignatureMode.ESignatureSpecimen)
            ? (ImageDecoderHelper.TryDecode(doctor?.SignatureSpecimen) ?? config.DoctorSignatureBytes)
            : null;

        var doctorName = doctor != null
            ? (!string.IsNullOrWhiteSpace(doctor.Title) ? $"{doctor.Title} {doctor.FirstName} {doctor.LastName}" : slip.DoctorName)
            : slip.DoctorName;
        var prc = doctor?.PrcLicenseNumber ?? slip.DoctorPrcLicense;
        var ptr = doctor?.PtrNumber ?? slip.DoctorPtr;
        var s2 = doctor?.S2LicenseNumber ?? slip.DoctorS2License;
        var specialty = doctor?.Specialty ?? slip.DoctorSpecialization ?? "Attending Physician";

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(config.PaperSize switch
                {
                    DocumentPaperSize.A4 => PageSizes.A4,
                    DocumentPaperSize.A5 => PageSizes.A5,
                    _ => PageSizes.Letter
                });

                page.Margin(config.PageMarginMm, Unit.Millimetre);
                page.DefaultTextStyle(x => x.FontFamily("Geist").FontSize(9).FontColor("#1F2937"));

                page.Header().Component(new TenantLetterheadComponent(config));

                page.Content().PaddingTop(4).Column(col =>
                {
                    // Centered Document Title matching Studio Preview
                    col.Item().AlignCenter().Text("ELECTRONIC PRESCRIPTION (e-Rx)")
                        .FontSize(14).Bold().FontColor("#0F172A");

                    // Metadata Row (Patient + Rx No)
                    col.Item().PaddingTop(4).Row(row =>
                    {
                        var patientGenderAbbr = slip.PatientGender?.StartsWith("F", StringComparison.OrdinalIgnoreCase) == true ? "F" : "M";
                        var genderDisplay = !string.IsNullOrWhiteSpace(slip.PatientGender)
                            ? slip.PatientGender
                            : (patientGenderAbbr == "F" ? "Female" : "Male");
                        row.RelativeItem().Text($"Patient: {slip.PatientName} ({patientAge} • {genderDisplay})")
                            .FontSize(8.5f).FontColor("#64748B");
                        row.ConstantItem(180).AlignRight().Text($"Rx No: {slip.PrescriptionNumber}")
                            .FontSize(8.5f).FontColor("#64748B");
                    });

                    // Rx Emblem matching Studio Preview (Geist Bold display)
                    col.Item().PaddingTop(4).Text("Rx")
                        .FontSize(28).Bold().FontColor(primaryColor);

                    // Statutory PDEA S2 Regulatory Warning Badge
                    if (hasDangerousDrug)
                    {
                        col.Item().PaddingTop(6).Border(1.5f).BorderColor("#DC2626").Background("#FEF2F2").Padding(6).Row(r =>
                        {
                            r.ConstantItem(16).Height(16).Svg(DocumentSvgIcons.WarningTriangle("#DC2626"));
                            r.RelativeItem().PaddingLeft(6).Text("PDEA S2 Regulated Substance: Wet signature on physical prescription pad recommended/required under Philippine DOH-PDEA regulations.")
                                .FontSize(8f).Bold().FontColor("#991B1B");
                        });
                    }

                    // Patient Allergies Alert Box if present
                    if (!string.IsNullOrWhiteSpace(slip.PatientAllergies) && !slip.PatientAllergies.Trim().Equals("None", StringComparison.OrdinalIgnoreCase))
                    {
                        col.Item().PaddingTop(4).Border(1).BorderColor("#FECACA").Background("#FEF2F2").Padding(5).Row(r =>
                        {
                            r.ConstantItem(14).Height(14).Svg(DocumentSvgIcons.WarningTriangle("#DC2626"));
                            r.RelativeItem().PaddingLeft(6).Text($"PATIENT ALLERGIES: {slip.PatientAllergies}")
                                .FontSize(8f).Bold().FontColor("#DC2626");
                        });
                    }

                    // Prescribed Medications List
                    col.Item().PaddingTop(6).Column(itemsCol =>
                    {
                        int medIdx = 1;
                        foreach (var item in slip.Items)
                        {
                            itemsCol.Item().PaddingBottom(8).Column(medItem =>
                            {
                                var titleText = $"{medIdx++}. {item.GenericName}";
                                if (!string.IsNullOrWhiteSpace(item.Dosage)) titleText += $" {item.Dosage}";
                                if (!string.IsNullOrWhiteSpace(item.Form)) titleText += $" {item.Form}";
                                if (!string.IsNullOrWhiteSpace(item.BrandName)) titleText += $" ({item.BrandName})";

                                medItem.Item().Text(titleText).FontSize(10.5f).Bold().FontColor("#0F172A");

                                medItem.Item().PaddingTop(2).PaddingLeft(12).Text(t =>
                                {
                                    t.DefaultTextStyle(s => s.FontSize(9f).FontColor("#1F2937"));
                                    t.Span("Sig: ").SemiBold().FontColor("#4B5563").FontSize(9f);
                                    t.MarkdownInline(item.Sig, new MarkdownPdfOptions
                                    {
                                        FontSize = 9f,
                                        TextColor = "#1F2937",
                                        AccentColor = primaryColor
                                    });
                                });

                                var clinicDispensedQty = (item.IsClinicDispensed || item.ClinicDispensedQuantity.GetValueOrDefault() > 0)
                                    ? Math.Min(item.Quantity, Math.Max(0, item.ClinicDispensedQuantity.GetValueOrDefault()))
                                    : 0;
                                var remainingExternalQty = Math.Max(0, item.Quantity - clinicDispensedQty);
                                var qtyText = clinicDispensedQty > 0
                                    ? $"Quantity: #{item.Quantity} (Dispensed in Clinic: {clinicDispensedQty} • Remaining for External Purchase: {remainingExternalQty})"
                                    : $"Quantity: #{item.Quantity}";
                                medItem.Item().PaddingTop(1).PaddingLeft(12).Text(qtyText).FontSize(8.5f).SemiBold().FontColor(clinicDispensedQty > 0 ? "#0D6963" : "#64748B");

                                if (!string.IsNullOrWhiteSpace(item.Remarks))
                                {
                                    medItem.Item().PaddingTop(1).PaddingLeft(12).Text(t =>
                                    {
                                        t.DefaultTextStyle(s => s.FontSize(8f).Italic().FontColor("#64748B"));
                                        t.Span("Instructions: ");
                                        t.MarkdownInline(item.Remarks, new MarkdownPdfOptions
                                        {
                                            FontSize = 8f,
                                            TextColor = "#64748B",
                                            AccentColor = primaryColor
                                        });
                                    });
                                }
                                if (item.IsDangerousDrug)
                                {
                                    medItem.Item().PaddingTop(1).PaddingLeft(12).Row(r =>
                                    {
                                        r.ConstantItem(12).Height(12).Svg(DocumentSvgIcons.WarningTriangle("#DC2626"));
                                        r.RelativeItem().PaddingLeft(4).Text("Dangerous Drug (PDEA S2)").FontSize(7.5f).Bold().FontColor("#DC2626");
                                    });
                                }
                            });
                        }
                    });

                    // Refills Authorized Footnote
                    var refillCount = slip.Items.FirstOrDefault()?.Refills ?? 0;
                    col.Item().PaddingTop(4).Text($"Refills Authorized: {refillCount} (Zero) • Non-transferable prescription")
                        .FontSize(8f).FontColor("#64748B");

                    // Physician Signature Stamp
                    RenderDoctorSignatureStamp(
                        col,
                        doctorName,
                        specialty,
                        prc,
                        ptr,
                        s2,
                        docSignatureBytes,
                        mode,
                        "Digitally Certified & Locked");
                });

                page.Footer().Component(new DocumentFooterComponent(config, qrBytes, digest));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateReferralLetterPdf(
        ReferralLetter referral,
        FacilitySettings settings,
        Patient? patient = null,
        StaffMember? doctor = null,
        SignatureMode? signatureMode = null)
    {
        var config = MapToTenantConfig(settings);
        var primaryColor = config.GetSafePrimaryColorHex();

        var urgencyColor = referral.Urgency?.Trim().ToLowerInvariant() switch
        {
            "emergency" => "#DC2626",
            "urgent" => "#EA580C",
            _ => primaryColor
        };

        var issuedDateTime = referral.SignedAt ?? referral.CreatedAt;
        var prcLicense = doctor?.PrcLicenseNumber ?? referral.ReferringDoctorPrcNumber ?? "PRC-DOCTOR";
        var canonicalTenantId = DocumentAttestationPayloadBuilder.ResolveCanonicalTenantId(referral.TenantId, settings);

        var digest = referral.SecurityDigest ?? _securityService.ComputeDocumentDigest(
            canonicalTenantId,
            "REFERRAL",
            referral.ReferralNumber,
            referral.PatientId,
            prcLicense,
            issuedDateTime);

        referral.SecurityDigest = digest;

        var verifyUrl = _securityService.GenerateVerificationUrl(
            _verificationBaseUrl,
            "referral",
            referral.ReferralNumber,
            digest);

        var qrBytes = _qrCodeService.GenerateQrCodePng(verifyUrl, 4);

        var patientAge = ChronologicalAgeCalculator.FormatLongAge(
            patient?.DateOfBirth,
            referral.ReferralDate,
            patient?.DateOfBirth is { } refDob ? DateTime.UtcNow.Year - refDob.Year : (patient == null ? 35 : 0));
        var patientGender = patient?.Sex.ToString() ?? "Patient";

        var mode = signatureMode ?? doctor?.DefaultSignatureMode ?? config.DefaultSignatureMode;
        var docSignatureBytes = (mode == SignatureMode.ESignatureSpecimen)
            ? (ImageDecoderHelper.TryDecode(doctor?.SignatureSpecimen) ?? config.DoctorSignatureBytes)
            : null;

        var doctorName = doctor != null
            ? (!string.IsNullOrWhiteSpace(doctor.Title) ? $"{doctor.Title} {doctor.FirstName} {doctor.LastName}" : referral.ReferringDoctorName)
            : referral.ReferringDoctorName;
        var prc = doctor?.PrcLicenseNumber ?? prcLicense;
        var ptr = doctor?.PtrNumber;
        var s2 = doctor?.S2LicenseNumber;
        var specialty = doctor?.Specialty ?? "Referring Physician / Attending Clinician";

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(config.PaperSize switch
                {
                    DocumentPaperSize.A4 => PageSizes.A4,
                    DocumentPaperSize.A5 => PageSizes.A5,
                    _ => PageSizes.Letter
                });

                page.Margin(config.PageMarginMm, Unit.Millimetre);
                page.DefaultTextStyle(x => x.FontFamily("Geist").FontSize(9f).FontColor("#1F2937"));

                page.Header().Component(new TenantLetterheadComponent(config));

                page.Content().PaddingTop(6).Column(col =>
                {
                    // Referral Header Banner
                    col.Item().AlignCenter().Column(c =>
                    {
                        c.Item().Text("OFFICIAL CLINICAL REFERRAL LETTER")
                            .FontSize(14).Bold().FontColor(primaryColor);
                        c.Item().Text($"Ref No: {referral.ReferralNumber} • Date: {referral.ReferralDate:MMMM dd, yyyy} • Urgency: {(referral.Urgency ?? "Routine").ToUpperInvariant()}")
                            .FontSize(8.5f).SemiBold().FontColor(urgencyColor);
                    });

                    // Target Facility / Department Box
                    col.Item().PaddingTop(10).Border(1).BorderColor("#CBD5E1").Background("#F8FAFC").Padding(8).Column(c =>
                    {
                        c.Item().Text(t =>
                        {
                            t.Span("REFERRED TO: ").Bold().FontColor("#111827");
                            t.Span(referral.ReferredToFacility).Bold().FontColor(primaryColor);
                        });
                        c.Item().Text(t =>
                        {
                            t.Span("DEPARTMENT / SERVICE: ").SemiBold().FontColor("#4B5563");
                            t.Span(referral.ReferredDepartment).SemiBold().FontColor("#111827");
                            t.Span("  •  ATTENDING SPECIALIST: ").SemiBold().FontColor("#4B5563");
                            t.Span(referral.ReferredToDoctor ?? "Consultant On-Duty / Specialist").FontColor("#111827");
                        });
                    });

                    // Patient Information Strip
                    col.Item().PaddingTop(10).Border(1).BorderColor("#E2E8F0").Background("#FFFFFF").Padding(8).Row(row =>
                    {
                        row.RelativeItem(2).Column(c =>
                        {
                            c.Item().Text("PATIENT NAME").FontSize(7.5f).Bold().FontColor("#6B7280");
                            c.Item().Text(referral.PatientName).FontSize(10f).Bold().FontColor("#111827");
                        });
                        row.RelativeItem(2.2f).Column(c =>
                        {
                            c.Item().Text("AGE / SEX").FontSize(7.5f).Bold().FontColor("#6B7280");
                            c.Item().Text($"{patientAge} • {patientGender}").FontSize(9.5f).SemiBold().FontColor("#111827");
                        });
                        row.RelativeItem(1.4f).Column(c =>
                        {
                            c.Item().Text("PHILHEALTH PIN").FontSize(7.5f).Bold().FontColor("#6B7280");
                            c.Item().Text(patient?.PhilHealthNumber ?? "N/A").FontSize(9.5f).FontColor("#111827");
                        });
                    });

                    // Clinical Transfer Details
                    col.Item().PaddingTop(10).Column(c =>
                    {
                        // Provisional Diagnosis
                        c.Item().Border(1).BorderColor("#E0E7FF").Background("#EEF2FF").Padding(8).Column(box =>
                        {
                            box.Spacing(2);
                            box.Item().Text("PROVISIONAL DIAGNOSIS / IMPRESSION").FontSize(8f).Bold().FontColor("#3730A3");
                            box.Markdown(referral.ProvisionalDiagnosis, new MarkdownPdfOptions
                            {
                                FontSize = 10f,
                                LineHeight = 1.35f,
                                BlockSpacing = 3f,
                                TextColor = "#1E1B4B",
                                AccentColor = "#3730A3",
                                BorderColor = "#C7D2FE",
                                SubtleSurfaceColor = "#E0E7FF",
                                CodeSurfaceColor = "#E0E7FF",
                                DefaultBold = true
                            });
                        });

                        // Reason for Referral
                        c.Item().PaddingTop(8).Border(1).BorderColor("#E2E8F0").Background("#F8FAFC").Padding(8).Column(box =>
                        {
                            box.Spacing(2);
                            box.Item().Text("REASON FOR REFERRAL").FontSize(8f).Bold().FontColor("#4B5563");
                            box.Markdown(referral.ReasonForReferral, new MarkdownPdfOptions
                            {
                                FontSize = 9f,
                                LineHeight = 1.35f,
                                BlockSpacing = 3.5f,
                                TextColor = "#111827",
                                AccentColor = primaryColor
                            });
                        });

                        // Clinical Summary
                        c.Item().PaddingTop(8).Border(1).BorderColor("#E2E8F0").Background("#FFFFFF").Padding(8).Column(box =>
                        {
                            box.Spacing(2);
                            box.Item().Text("CLINICAL SUMMARY & HISTORY OF PRESENT ILLNESS").FontSize(8f).Bold().FontColor("#4B5563");
                            box.Markdown(referral.ClinicalSummary, new MarkdownPdfOptions
                            {
                                FontSize = 9f,
                                LineHeight = 1.35f,
                                BlockSpacing = 3.5f,
                                TextColor = "#111827",
                                AccentColor = primaryColor
                            });
                        });

                        // Medications & Diagnostics Grid
                        c.Item().PaddingTop(8).Row(grid =>
                        {
                            grid.RelativeItem().Border(1).BorderColor("#E2E8F0").Background("#F9FAFB").Padding(6).Column(m =>
                            {
                                m.Spacing(2);
                                m.Item().Text("CURRENT MEDICATIONS").FontSize(7.5f).Bold().FontColor("#4B5563");
                                m.Markdown(
                                    referral.CurrentMedications,
                                    new MarkdownPdfOptions
                                    {
                                        FontSize = 8.5f,
                                        LineHeight = 1.35f,
                                        BlockSpacing = 3f,
                                        TextColor = "#1F2937",
                                        AccentColor = primaryColor
                                    },
                                    emptyFallback: "None reported");
                            });

                            grid.Spacing(8);

                            grid.RelativeItem().Border(1).BorderColor("#E2E8F0").Background("#F9FAFB").Padding(6).Column(d =>
                            {
                                d.Spacing(2);
                                d.Item().Text("ATTACHED DIAGNOSTICS / LABS").FontSize(7.5f).Bold().FontColor("#4B5563");
                                d.Markdown(
                                    referral.AttachedDiagnostics,
                                    new MarkdownPdfOptions
                                    {
                                        FontSize = 8.5f,
                                        LineHeight = 1.35f,
                                        BlockSpacing = 3f,
                                        TextColor = "#1F2937",
                                        AccentColor = primaryColor
                                    },
                                    emptyFallback: "None attached");
                            });
                        });
                    });

                    // Referring Physician Stamp & Signature Block
                    RenderDoctorSignatureStamp(
                        col,
                        doctorName,
                        specialty,
                        prc,
                        ptr,
                        s2,
                        docSignatureBytes,
                        mode,
                        "✓ Digitally Certified Clinical Referral & Transfer");
                });

                page.Footer().Component(new DocumentFooterComponent(config, qrBytes, digest));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateReceptionPlacardPdf(
        FacilitySettings settings,
        string qrUrl,
        string? joinCode = null,
        string? expiresAtFormatted = null)
    {
        var config = MapToTenantConfig(settings);
        var primaryColor = config.GetSafePrimaryColorHex();
        var effectiveJoinCode = !string.IsNullOrWhiteSpace(joinCode) ? joinCode.Trim().ToUpperInvariant() : settings.JoinCode?.Trim().ToUpperInvariant();
        var effectiveQrUrl = ResolveReceptionPlacardQrUrl(settings, qrUrl, effectiveJoinCode, _verificationBaseUrl);

        var qrBytes = _qrCodeService.GenerateQrCodePng(effectiveQrUrl, 10);

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(config.PaperSize switch
                {
                    DocumentPaperSize.A4 => PageSizes.A4,
                    DocumentPaperSize.A5 => PageSizes.A5,
                    _ => PageSizes.Letter
                });

                page.Margin(config.PageMarginMm, Unit.Millimetre);
                page.DefaultTextStyle(x => x.FontFamily("Geist").FontSize(10f).FontColor("#1F2937"));

                page.Header().Component(new TenantLetterheadComponent(config));

                page.Content().PaddingTop(12).Column(col =>
                {
                    col.Item().Border(2).BorderColor(primaryColor).Background("#FFFFFF").Padding(24).Column(card =>
                    {
                        card.Item().AlignCenter().Text("WALK-IN PATIENT SELF-ENLISTMENT")
                            .FontSize(18).Bold().FontColor(primaryColor);

                        card.Item().PaddingTop(4).AlignCenter()
                            .Text("Point your smartphone camera at the QR code below to register your visit")
                            .FontSize(11).FontColor("#475569");

                        card.Item().PaddingTop(18).AlignCenter().Width(210).Height(210)
                            .Border(1.5f).BorderColor("#CBD5E1").Background("#FFFFFF").Padding(10)
                            .Image(qrBytes).FitArea();

                        if (!string.IsNullOrWhiteSpace(effectiveJoinCode))
                        {
                            card.Item().PaddingTop(16).AlignCenter().Width(240)
                                .Border(1).BorderColor(primaryColor).Background("#F0FDFA").PaddingVertical(10).PaddingHorizontal(16)
                                .Column(pill =>
                                {
                                    pill.Item().AlignCenter().Text("ACCESS PASSCODE")
                                        .FontSize(8.5f).Bold().FontColor(primaryColor);
                                    pill.Item().PaddingTop(2).AlignCenter().Text(effectiveJoinCode)
                                        .FontSize(22).Bold().FontColor("#0F172A");
                                });

                            if (!string.IsNullOrWhiteSpace(expiresAtFormatted))
                            {
                                card.Item().PaddingTop(4).AlignCenter().Text($"Validity: {expiresAtFormatted}")
                                    .FontSize(8.5f).FontColor("#64748B");
                            }
                        }

                        card.Item().PaddingTop(18).Border(1).BorderColor("#E2E8F0").Background("#F8FAFC").Padding(16).Column(steps =>
                        {
                            steps.Item().Text("INSTRUCTIONS FOR PATIENTS")
                                .FontSize(9.5f).Bold().FontColor("#334155");
                            steps.Item().PaddingTop(6).Text("1. Scan QR code with your mobile camera or barcode scanner.")
                                .FontSize(10.5f).FontColor("#0F172A");
                            steps.Item().PaddingTop(4).Text("2. Fill in your patient demographics, PhilHealth PIN, and visit reason.")
                                .FontSize(10.5f).FontColor("#0F172A");
                            steps.Item().PaddingTop(4).Text("3. Receive your Queue Ticket pass and proceed to the triage nurse.")
                                .FontSize(10.5f).FontColor("#0F172A");
                        });

                        card.Item().PaddingTop(14).AlignCenter().Text(effectiveQrUrl)
                            .FontSize(9f).FontColor("#64748B");

                        card.Item().PaddingTop(12).LineHorizontal(0.75f).LineColor("#CBD5E1");

                        var footerNote = !string.IsNullOrWhiteSpace(settings.LetterheadContact)
                            ? $"Need assistance? Please approach the clinic reception desk. • Contact: {settings.LetterheadContact}"
                            : "Need assistance? Please approach the clinic reception desk.";

                        card.Item().PaddingTop(10).AlignCenter().Text(footerNote)
                            .FontSize(9.5f).FontColor("#475569");
                    });
                });
            });
        });

        return doc.GeneratePdf();
    }

    public static string ResolveReceptionPlacardQrUrl(
        FacilitySettings settings,
        string? qrUrl,
        string? effectiveJoinCode,
        string? verificationBaseUrl)
    {
        var baseUrl = !string.IsNullOrWhiteSpace(verificationBaseUrl)
            ? verificationBaseUrl.Trim().TrimEnd('/')
            : DefaultPublicPortalBaseUrl;

        if (!string.IsNullOrWhiteSpace(qrUrl))
        {
            var trimmed = qrUrl.Trim();
            if (Uri.TryCreate(trimmed, UriKind.Absolute, out var uri) &&
                (uri.Scheme.Equals(Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) ||
                 uri.Scheme.Equals(Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)))
            {
                return trimmed;
            }
        }

        if (!string.IsNullOrWhiteSpace(effectiveJoinCode))
        {
            return PublicRoutes.Join(baseUrl, effectiveJoinCode);
        }

        var safeTenantSlug = ResolveSafeJoinSlug(settings.TenantSlug, settings.TenantId, string.Empty);
        if (string.IsNullOrWhiteSpace(safeTenantSlug))
        {
            return PublicRoutes.Join(baseUrl);
        }

        var safeFacilitySlug = ResolveSafeJoinSlug(settings.FacilitySlug, null, "main");
        return PublicRoutes.FacilityJoin(safeTenantSlug, safeFacilitySlug, baseUrl);
    }

    public static string ResolveSafeJoinSlug(string? slug, string? fallback, string defaultSlug)
    {
        if (IsSafeJoinSlug(slug))
        {
            return slug!.Trim();
        }

        if (IsSafeJoinSlug(fallback))
        {
            return fallback!.Trim();
        }

        return defaultSlug;
    }

    private static bool IsSafeJoinSlug(string? candidate)
    {
        if (string.IsNullOrWhiteSpace(candidate))
        {
            return false;
        }

        var trimmed = candidate.Trim();
        return !Guid.TryParse(trimmed, out _);
    }

    // ==========================================
    // INVOICE & STATEMENT OF ACCOUNT (SOA) PDF BUILDERS
    // ==========================================

    public byte[] GenerateInvoicePdf(
        Invoice invoice,
        FacilitySettings settings,
        StaffMember? doctor = null,
        Patient? patient = null,
        string? queueNumber = null)
    {
        return BuildBillingDocumentPdf(invoice, settings, doctor, patient, queueNumber, isOfficialReceipt: false);
    }

    public byte[] GenerateOfficialReceiptPdf(
        Invoice invoice,
        PaymentRecord? payment,
        FacilitySettings settings,
        StaffMember? doctor = null,
        Patient? patient = null,
        string? queueNumber = null)
    {
        return BuildBillingDocumentPdf(invoice, settings, doctor, patient, queueNumber, isOfficialReceipt: true, specificPayment: payment);
    }

    private byte[] BuildBillingDocumentPdf(
        Invoice invoice,
        FacilitySettings settings,
        StaffMember? doctor,
        Patient? patient,
        string? queueNumber,
        bool isOfficialReceipt,
        PaymentRecord? specificPayment = null)
    {
        var config = MapToTenantConfig(settings);
        var primaryColor = config.GetSafePrimaryColorHex();

        var patientAge = patient?.DateOfBirth is { } invDob ? DateTime.UtcNow.Year - invDob.Year : (int?)null;
        var patientGender = patient?.Sex.ToString();
        var patientIdStr = patient?.PatientCode ?? (invoice.PatientId.HasValue && invoice.PatientId.Value != Guid.Empty ? invoice.PatientId.Value.ToString("N")[..8] : "N/A");
        var docName = doctor != null
            ? (!string.IsNullOrWhiteSpace(doctor.Title) ? $"{doctor.Title} {doctor.FirstName} {doctor.LastName}" : $"Dr. {doctor.FirstName} {doctor.LastName}")
            : (invoice.LineItems.FirstOrDefault(li => !string.IsNullOrWhiteSpace(li.DoctorName))?.DoctorName ?? "Attending Clinician");
        var doctorPrc = doctor?.PrcLicenseNumber ?? "Registered Clinician";

        var orPayment = specificPayment ?? invoice.Payments.OrderByDescending(p => p.PaymentDate).FirstOrDefault();
        var isPaid = invoice.Status == Domain.Enums.InvoiceStatus.Paid;

        string statusLabel;
        string statusBadgeText;
        string statusBadgeColor;
        string statusBadgeBg;
        string refText;
        string digestDocType;
        string digestDocNumber;
        string verifyDocType;
        string complianceNotice;
        var issuedDateTime = invoice.CreatedAt != default ? invoice.CreatedAt : invoice.InvoiceDate;

        if (isOfficialReceipt)
        {
            var orNumber = orPayment?.PaymentNumber ?? invoice.InvoiceNumber;
            statusLabel = "OFFICIAL RECEIPT";
            statusBadgeText = "OFFICIAL RECEIPT";
            statusBadgeColor = "#16A34A";
            statusBadgeBg = "#F0FDF4";
            var payDate = orPayment != null ? orPayment.PaymentDate : issuedDateTime;
            refText = !string.IsNullOrWhiteSpace(orPayment?.PaymentNumber)
                ? $"Official Receipt: #{orPayment.PaymentNumber} • Invoice Ref: #{invoice.InvoiceNumber} • Issued: {payDate:MMMM dd, yyyy}"
                : $"Official Receipt Ref: #{invoice.InvoiceNumber} • Issued: {issuedDateTime:MMMM dd, yyyy}";
            digestDocType = "OFFICIAL-RECEIPT";
            digestDocNumber = orNumber;
            verifyDocType = "receipt";
            complianceNotice = "Official Clinic EZ Official Receipt • BIR Compliant Healthcare Document under RA 8792 & RA 10173";
        }
        else
        {
            statusLabel = "STATEMENT OF ACCOUNT";
            statusBadgeText = invoice.Status.ToString().ToUpperInvariant();
            if (isPaid)
            {
                statusBadgeColor = "#16A34A";
                statusBadgeBg = "#F0FDF4";
            }
            else if (invoice.Status == Domain.Enums.InvoiceStatus.PartiallyPaid)
            {
                statusBadgeColor = "#D97706";
                statusBadgeBg = "#FFFBEB";
            }
            else
            {
                statusBadgeColor = primaryColor;
                statusBadgeBg = "#F0FDFA";
            }

            refText = $"Document Ref: #{invoice.InvoiceNumber} • Issued: {invoice.InvoiceDate:MMMM dd, yyyy}";
            digestDocType = "INVOICE-SOA";
            digestDocNumber = invoice.InvoiceNumber;
            verifyDocType = "invoice";
            complianceNotice = "Official Clinic EZ Statement of Account & Billing Invoice • Valid for healthcare accounting under RA 8792 & RA 10173";
        }

        var canonicalTenantId = DocumentAttestationPayloadBuilder.ResolveCanonicalTenantId(invoice.TenantId, settings);
        var digest = _securityService.ComputeDocumentDigest(
            canonicalTenantId,
            digestDocType,
            digestDocNumber,
            invoice.PatientId,
            doctorPrc,
            issuedDateTime);

        var verifyUrl = _securityService.GenerateVerificationUrl(
            _verificationBaseUrl,
            verifyDocType,
            digestDocNumber,
            digest);

        var qrBytes = _qrCodeService.GenerateQrCodePng(verifyUrl, 4);

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(config.PaperSize switch
                {
                    DocumentPaperSize.A4 => PageSizes.A4,
                    DocumentPaperSize.A5 => PageSizes.A5,
                    _ => PageSizes.Letter
                });

                page.Margin(config.PageMarginMm, Unit.Millimetre);
                page.DefaultTextStyle(x => x.FontFamily("Helvetica").FontSize(9f).FontColor("#1F2937"));

                page.Header().Component(new TenantLetterheadComponent(config));

                page.Content().PaddingTop(6).Column(col =>
                {
                    // Document Title Banner
                    col.Item().Row(r =>
                    {
                        r.RelativeItem().Column(titleCol =>
                        {
                            titleCol.Item().Text(statusLabel).FontSize(14).Bold().FontColor(statusBadgeColor);
                            titleCol.Item().Text(refText).FontSize(8.5f).SemiBold().FontColor("#6B7280");
                        });

                        r.ConstantItem(120).AlignRight().Column(badgeCol =>
                        {
                            badgeCol.Item().Border(1).BorderColor(statusBadgeColor).Background(statusBadgeBg).PaddingVertical(3).PaddingHorizontal(8).AlignCenter().Text(statusBadgeText).FontSize(9).Bold().FontColor(statusBadgeColor);
                        });
                    });

                    // Patient & Attending Clinician Summary Box
                    col.Item().PaddingTop(8).Border(1).BorderColor("#E2E8F0").Background("#F8FAFC").Padding(10).Column(demog =>
                    {
                        var isWalkInRetail = invoice.IsWalkInRetail || !invoice.PatientId.HasValue || invoice.PatientId.Value == Guid.Empty;
                        demog.Item().Row(r =>
                        {
                            r.RelativeItem().Column(c =>
                            {
                                c.Item().Text(t =>
                                {
                                    t.Span(isWalkInRetail ? "Customer: " : "Patient: ").Bold().FontColor("#0F172A");
                                    var displayName = !string.IsNullOrWhiteSpace(invoice.PatientName) ? invoice.PatientName : "Walk-In Retail Guest";
                                    t.Span(displayName).FontSize(10.5f).Bold().FontColor("#0F172A");
                                });
                                var demogText = isWalkInRetail
                                    ? "Customer Type: Walk-In Retail POS"
                                    : $"ID: {patientIdStr}";
                                if (!isWalkInRetail && patientAge.HasValue) demogText += $" • Age: {patientAge} yrs";
                                if (!isWalkInRetail && !string.IsNullOrWhiteSpace(patientGender)) demogText += $" • Gender: {patientGender}";
                                if (!string.IsNullOrWhiteSpace(queueNumber)) demogText += $" • Queue: {queueNumber}";
                                c.Item().PaddingTop(2).Text(demogText).FontSize(8.5f).FontColor("#475569");

                                if (!string.IsNullOrWhiteSpace(invoice.DiscountIdNumber))
                                {
                                    c.Item().PaddingTop(2).Text($"Statutory ID: {invoice.DiscountIdNumber} ({invoice.DiscountType})").FontSize(8.5f).Bold().FontColor(primaryColor);
                                }
                            });

                            r.RelativeItem().AlignRight().Column(c =>
                            {
                                if (isWalkInRetail)
                                {
                                    var cashierDisplayName = (isOfficialReceipt && orPayment != null && !string.IsNullOrWhiteSpace(orPayment.ReceivedByStaffName))
                                        ? orPayment.ReceivedByStaffName
                                        : (!string.IsNullOrWhiteSpace(invoice.BilledByStaffName)
                                            ? invoice.BilledByStaffName
                                            : "Cashier Station");
                                    c.Item().Text(t =>
                                    {
                                        t.Span(isOfficialReceipt ? "Received By: " : "Dispensed By: ").SemiBold().FontColor("#475569");
                                        t.Span(cashierDisplayName).Bold().FontColor("#0F172A");
                                    });
                                    c.Item().PaddingTop(2).Text("Station: In-Clinic Cashier POS").FontSize(8.5f).FontColor("#475569");
                                }
                                else
                                {
                                    c.Item().Text(t =>
                                    {
                                        t.Span("Attending: ").SemiBold().FontColor("#475569");
                                        t.Span(docName).Bold().FontColor("#0F172A");
                                    });
                                    c.Item().PaddingTop(2).Text($"PRC License: {doctorPrc}").FontSize(8.5f).FontColor("#475569");
                                    var cashierDisplayName = (isOfficialReceipt && orPayment != null && !string.IsNullOrWhiteSpace(orPayment.ReceivedByStaffName))
                                        ? orPayment.ReceivedByStaffName
                                        : invoice.BilledByStaffName;
                                    if (!string.IsNullOrWhiteSpace(cashierDisplayName))
                                    {
                                        c.Item().PaddingTop(2).Text($"Cashier: {cashierDisplayName}").FontSize(8.5f).FontColor("#64748B");
                                    }
                                }
                            });
                        });
                    });

                    // Itemized Charges Table
                    col.Item().PaddingTop(10).Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.ConstantColumn(24);
                            columns.RelativeColumn(5);
                            columns.RelativeColumn(2);
                            columns.RelativeColumn(2);
                            columns.ConstantColumn(40);
                            columns.RelativeColumn(2);
                        });

                        // Table Header
                        table.Header(header =>
                        {
                            header.Cell().Background("#F1F5F9").PaddingVertical(4).PaddingHorizontal(4).AlignCenter().Text("#").FontSize(8f).Bold().FontColor("#475569");
                            header.Cell().Background("#F1F5F9").PaddingVertical(4).PaddingHorizontal(6).Text("Service / Procedure").FontSize(8f).Bold().FontColor("#475569");
                            header.Cell().Background("#F1F5F9").PaddingVertical(4).PaddingHorizontal(6).Text("Category").FontSize(8f).Bold().FontColor("#475569");
                            header.Cell().Background("#F1F5F9").PaddingVertical(4).PaddingHorizontal(6).AlignRight().Text("Unit Price").FontSize(8f).Bold().FontColor("#475569");
                            header.Cell().Background("#F1F5F9").PaddingVertical(4).PaddingHorizontal(4).AlignCenter().Text("Qty").FontSize(8f).Bold().FontColor("#475569");
                            header.Cell().Background("#F1F5F9").PaddingVertical(4).PaddingHorizontal(6).AlignRight().Text("Total").FontSize(8f).Bold().FontColor("#475569");
                        });

                        int rowIdx = 1;
                        foreach (var item in invoice.LineItems)
                        {
                            var isAlt = rowIdx % 2 == 0;
                            var rowBg = isAlt ? "#F8FAFC" : "#FFFFFF";

                            table.Cell().Background(rowBg).BorderBottom(0.5f).BorderColor("#E2E8F0").PaddingVertical(5).PaddingHorizontal(4).AlignCenter().Text(rowIdx.ToString()).FontSize(8.5f).FontColor("#64748B");
                            table.Cell().Background(rowBg).BorderBottom(0.5f).BorderColor("#E2E8F0").PaddingVertical(5).PaddingHorizontal(6).Column(itemCol =>
                            {
                                itemCol.Item().Text(item.Description).FontSize(9f).Bold().FontColor("#0F172A");
                                if (!string.IsNullOrWhiteSpace(item.DoctorName))
                                {
                                    itemCol.Item().Text($"Clinician: {item.DoctorName}").FontSize(7.5f).FontColor("#0D9488");
                                }
                                if (!string.IsNullOrWhiteSpace(item.ItemCode))
                                {
                                    itemCol.Item().Text($"Code: {item.ItemCode}").FontSize(7.5f).FontColor("#94A3B8");
                                }
                            });
                            table.Cell().Background(rowBg).BorderBottom(0.5f).BorderColor("#E2E8F0").PaddingVertical(5).PaddingHorizontal(6).Text(item.Category).FontSize(8.5f).FontColor("#475569");
                            table.Cell().Background(rowBg).BorderBottom(0.5f).BorderColor("#E2E8F0").PaddingVertical(5).PaddingHorizontal(6).AlignRight().Text($"₱{item.UnitPrice:N2}").FontSize(8.5f).FontColor("#475569");
                            table.Cell().Background(rowBg).BorderBottom(0.5f).BorderColor("#E2E8F0").PaddingVertical(5).PaddingHorizontal(4).AlignCenter().Text(item.Quantity.ToString()).FontSize(8.5f).FontColor("#0F172A");
                            table.Cell().Background(rowBg).BorderBottom(0.5f).BorderColor("#E2E8F0").PaddingVertical(5).PaddingHorizontal(6).AlignRight().Text($"₱{item.TotalPrice:N2}").FontSize(9f).Bold().FontColor("#0F172A");

                            rowIdx++;
                        }
                    });

                    // Totals & Financial Breakdown
                    col.Item().PaddingTop(8).AlignRight().Width(240).Column(totals =>
                    {
                        totals.Item().Row(r =>
                        {
                            r.RelativeItem().Text("Subtotal (Gross):").FontSize(9f).FontColor("#475569");
                            r.RelativeItem().AlignRight().Text($"₱{invoice.GrossAmount:N2}").FontSize(9f).Bold().FontColor("#0F172A");
                        });

                        if (invoice.DiscountAmount > 0)
                        {
                            totals.Item().PaddingTop(2).Row(r =>
                            {
                                r.RelativeItem().Text($"Discount ({invoice.DiscountType}):").FontSize(8.5f).FontColor("#16A34A");
                                r.RelativeItem().AlignRight().Text($"-₱{invoice.DiscountAmount:N2}").FontSize(8.5f).Bold().FontColor("#16A34A");
                            });
                        }

                        totals.Item().PaddingTop(4).LineHorizontal(1).LineColor("#CBD5E1");

                        totals.Item().PaddingTop(4).Row(r =>
                        {
                            r.RelativeItem().Text("Net Amount Due:").FontSize(10.5f).Bold().FontColor("#0F172A");
                            r.RelativeItem().AlignRight().Text($"₱{invoice.NetAmount:N2}").FontSize(11.5f).Bold().FontColor(primaryColor);
                        });

                        if (isOfficialReceipt)
                        {
                            var payAmount = orPayment?.Amount ?? invoice.AmountPaid;
                            var payMethod = orPayment?.Method.ToString() ?? "Cash";
                            var refSuffix = !string.IsNullOrWhiteSpace(orPayment?.ReferenceNumber) ? $" (Ref: {orPayment.ReferenceNumber})" : "";
                            totals.Item().PaddingTop(2).Row(r =>
                            {
                                r.RelativeItem().Text($"Paid ({payMethod}{refSuffix}):").FontSize(8.5f).SemiBold().FontColor("#16A34A");
                                r.RelativeItem().AlignRight().Text($"₱{payAmount:N2}").FontSize(8.5f).Bold().FontColor("#16A34A");
                            });

                            totals.Item().PaddingTop(2).Row(r =>
                            {
                                var balColor = invoice.BalanceDue > 0 ? "#DC2626" : "#16A34A";
                                r.RelativeItem().Text("Balance Due:").FontSize(8.5f).Bold().FontColor(balColor);
                                r.RelativeItem().AlignRight().Text($"₱{invoice.BalanceDue:N2}").FontSize(8.5f).Bold().FontColor(balColor);
                            });
                        }
                        else
                        {
                            if (invoice.Payments.Any())
                            {
                                foreach (var payRecord in invoice.Payments.OrderBy(p => p.PaymentDate))
                                {
                                    totals.Item().PaddingTop(2).Row(r =>
                                    {
                                        var refTextPayment = !string.IsNullOrWhiteSpace(payRecord.ReferenceNumber) ? $" (Ref: {payRecord.ReferenceNumber})" : "";
                                        var payDesc = $"Paid ({payRecord.Method} - OR #{payRecord.PaymentNumber}{refTextPayment}):";
                                        r.RelativeItem().Text(payDesc).FontSize(8.5f).SemiBold().FontColor("#16A34A");
                                        r.RelativeItem().AlignRight().Text($"₱{payRecord.Amount:N2}").FontSize(8.5f).Bold().FontColor("#16A34A");
                                    });
                                }

                                if (invoice.Payments.Count > 1)
                                {
                                    totals.Item().PaddingTop(1).Row(r =>
                                    {
                                        r.RelativeItem().Text("Total Amount Paid:").FontSize(8.5f).SemiBold().FontColor("#16A34A");
                                        r.RelativeItem().AlignRight().Text($"₱{invoice.AmountPaid:N2}").FontSize(8.5f).Bold().FontColor("#16A34A");
                                    });
                                }

                                totals.Item().PaddingTop(2).Row(r =>
                                {
                                    var balColor = invoice.BalanceDue > 0 ? "#DC2626" : "#16A34A";
                                    r.RelativeItem().Text("Balance Due:").FontSize(8.5f).Bold().FontColor(balColor);
                                    r.RelativeItem().AlignRight().Text($"₱{invoice.BalanceDue:N2}").FontSize(8.5f).Bold().FontColor(balColor);
                                });
                            }
                            else if (invoice.AmountPaid > 0)
                            {
                                totals.Item().PaddingTop(2).Row(r =>
                                {
                                    r.RelativeItem().Text("Amount Paid:").FontSize(8.5f).SemiBold().FontColor("#16A34A");
                                    r.RelativeItem().AlignRight().Text($"₱{invoice.AmountPaid:N2}").FontSize(8.5f).Bold().FontColor("#16A34A");
                                });

                                totals.Item().PaddingTop(2).Row(r =>
                                {
                                    var balColor = invoice.BalanceDue > 0 ? "#DC2626" : "#16A34A";
                                    r.RelativeItem().Text("Balance Due:").FontSize(8.5f).Bold().FontColor(balColor);
                                    r.RelativeItem().AlignRight().Text($"₱{invoice.BalanceDue:N2}").FontSize(8.5f).Bold().FontColor(balColor);
                                });
                            }
                            else
                            {
                                totals.Item().PaddingTop(2).Row(r =>
                                {
                                    r.RelativeItem().Text("Balance Due:").FontSize(8.5f).Bold().FontColor("#DC2626");
                                    r.RelativeItem().AlignRight().Text($"₱{invoice.BalanceDue:N2}").FontSize(8.5f).Bold().FontColor("#DC2626");
                                });
                            }
                        }
                    });

                    // Verification Stamps & Compliance Notice
                    col.SignatoryDual(new DualSignatoryModel
                    {
                        ColumnGap = 40,
                        Left = new SignatoryParty
                        {
                            SignatureSpaceHeight = 30,
                            Name = docName,
                            Title = "Attending Clinician / Physician",
                            AlignCenter = true
                        },
                        Right = new SignatoryParty
                        {
                            SignatureSpaceHeight = 30,
                            Name = (isOfficialReceipt && orPayment != null && !string.IsNullOrWhiteSpace(orPayment.ReceivedByStaffName))
                                ? orPayment.ReceivedByStaffName
                                : (invoice.BilledByStaffName ?? "Authorized Billing Officer"),
                            Title = isOfficialReceipt ? "Cashier / Receiving Officer" : "Billing Officer / Cashier",
                            AlignCenter = true
                        },
                        BottomComplianceNotice = complianceNotice
                    });
                });

                page.Footer().Component(new DocumentFooterComponent(config, qrBytes, digest));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateInvoicePreviewPdf(
        InvoicePreviewRequest preview,
        FacilitySettings settings,
        StaffMember? doctor = null,
        Patient? patient = null)
    {
        var tempInvoice = new Invoice
        {
            TenantId = settings.TenantId,
            ClinicId = settings.ClinicId,
            InvoiceNumber = $"SOA-PREVIEW-{(string.IsNullOrWhiteSpace(preview.QueueNumber) ? "001" : preview.QueueNumber)}",
            InvoiceDate = DateTime.UtcNow,
            PatientId = preview.PatientId.HasValue && preview.PatientId.Value != Guid.Empty ? preview.PatientId.Value : null,
            IsWalkInRetail = !preview.PatientId.HasValue || preview.PatientId.Value == Guid.Empty,
            PatientName = preview.PatientName,
            DiscountType = preview.DiscountType,
            DiscountIdNumber = preview.DiscountIdNumber,
            Status = Domain.Enums.InvoiceStatus.Draft,
            Notes = preview.Notes,
            LineItems = preview.LineItems.Select(item => new InvoiceLineItem
            {
                DoctorId = item.DoctorId,
                DoctorName = item.DoctorName,
                ServiceItemId = item.ServiceItemId,
                ItemCode = item.ItemCode,
                Description = item.Description,
                Category = item.Category,
                UnitPrice = item.UnitPrice,
                Quantity = item.Quantity,
                TotalPrice = item.UnitPrice * item.Quantity
            }).ToList()
        };

        tempInvoice.GrossAmount = tempInvoice.LineItems.Sum(li => li.TotalPrice);
        var previewDiscount = BillingDiscountCalculator.Compute(
            tempInvoice.GrossAmount,
            preview.DiscountType,
            preview.CustomDiscountPercentage,
            preview.DiscountAmountCap);
        tempInvoice.DiscountPercentage = previewDiscount.DiscountPercentage;
        tempInvoice.DiscountAmount = previewDiscount.DiscountAmount;
        tempInvoice.NetAmount = previewDiscount.NetAmount;
        tempInvoice.BalanceDue = tempInvoice.NetAmount;

        return GenerateInvoicePdf(tempInvoice, settings, doctor, patient, preview.QueueNumber);
    }

    // ==========================================
    // STATUTORY & OPERATIONAL REPORT PDF BUILDERS
    // ==========================================

    public byte[] GenerateDailyEodReportPdf(DailyEodReportDto report, FacilitySettings settings, string? preparedByName = null)
    {
        var config = MapToReportTenantConfig(settings);
        var primaryColor = config.GetSafePrimaryColorHex();

        var issuedAt = DateTime.UtcNow;
        var docNumber = $"EOD-{report.ReportDate:yyyyMMdd}";
        var (preparedBy, preparedTitle, approverName, approverTitle) = ResolveReportSignatories(
            settings, "DailyEod", "Cashier / Clinic Staff", "Clinic Administrator / Medical Director", preparedByName);
        var staffPrc = preparedBy;
        var digest = _securityService.ComputeDocumentDigest(
            report.TenantId,
            "DAILY-EOD",
            docNumber,
            null,
            staffPrc,
            issuedAt);

        var verifyUrl = _securityService.GenerateVerificationUrl(
            _verificationBaseUrl,
            "daily-eod",
            docNumber,
            digest);

        var qrBytes = _qrCodeService.GenerateQrCodePng(verifyUrl, 4);

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(config.PaperSize switch
                {
                    DocumentPaperSize.A4 => PageSizes.A4,
                    DocumentPaperSize.A5 => PageSizes.A5,
                    _ => PageSizes.Letter
                });

                page.Margin(config.PageMarginMm, Unit.Millimetre);
                page.DefaultTextStyle(x => x.FontFamily("Geist").FontSize(9f).FontColor("#1F2937"));

                page.Header().Component(new TenantLetterheadComponent(config));

                page.Content().PaddingTop(4).Column(col =>
                {
                    // Banner
                    ComposeReportBanner(col, "OFFICIAL DAILY END-OF-DAY RECONCILIATION REPORT", primaryColor,
                        $"Report Date: {report.ReportDate:MMMM dd, yyyy} • Generated: {issuedAt:yyyy-MM-dd HH:mm UTC} • Prepared By: {preparedBy}");

                    // Patient Census
                    ComposeSectionTitle(col, "PATIENT CENSUS & OPERATIONAL FLOW", primaryColor);
                    col.Item().Row(row =>
                    {
                        ComposeKpiCell(row, "TOTAL CHECKED IN", report.TotalCheckedIn.ToString());
                        ComposeKpiCell(row, "WALK-INS", report.TotalWalkIns.ToString());
                        ComposeKpiCell(row, "APPOINTMENTS", report.TotalAppointments.ToString());
                        ComposeKpiCell(row, "COMPLETED VISITS", report.TotalCompletedVisits.ToString());
                        ComposeKpiCell(row, "WAITING / IN CONSULT", report.TotalWaitingOrInConsultation.ToString());
                    });

                    // Financial Summary
                    ComposeSectionTitle(col, "FINANCIAL RECONCILIATION & CASHIER REMITTANCE", primaryColor);
                    col.Item().Row(row =>
                    {
                        ComposeKpiCell(row, "GROSS BILLED SALES", $"₱{report.TotalGrossAmount:N2}");
                        ComposeKpiCell(row, "TOTAL DISCOUNTS", $"₱{report.TotalDiscountsGiven:N2}", $"Senior: ₱{report.TotalSeniorDiscounts:N2} | PWD: ₱{report.TotalPwdDiscounts:N2}");
                        ComposeKpiCell(row, "PHILHEALTH COVERED", $"₱{report.TotalPhilHealthCovered:N2}");
                        ComposeKpiCell(row, "NET BILLED SALES", $"₱{report.TotalNetAmount:N2}");
                    });
                    col.Item().PaddingTop(4).Row(row =>
                    {
                        ComposeKpiCell(row, "TOTAL COLLECTED", $"₱{report.TotalAmountCollected:N2}");
                        ComposeKpiCell(row, "CASH IN DRAWER", $"₱{report.CashInDrawer:N2}");
                        ComposeKpiCell(row, "UNPAID / PENDING", $"₱{report.TotalUnpaidBalances:N2}");
                    });

                    // Tender Breakdown
                    ComposeSectionTitle(col, "COLLECTIONS BY PAYMENT METHOD", primaryColor);
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.RelativeColumn(3);
                            columns.RelativeColumn(1.5f);
                            columns.RelativeColumn(2);
                        });

                        table.Header(h =>
                        {
                            TableHeaderCell(h.Cell(), "PAYMENT METHOD");
                            TableHeaderCell(h.Cell(), "TRANSACTIONS", alignRight: true);
                            TableHeaderCell(h.Cell(), "AMOUNT COLLECTED", alignRight: true);
                        });

                        var methods = report.CollectionsByMethod ?? new List<PaymentModeSummary>();
                        if (methods.Count == 0)
                        {
                            table.Cell().ColumnSpan(3).BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(8).AlignCenter()
                                .Text("No recorded payment transactions for this day").Italic().FontSize(8.5f).FontColor("#6B7280");
                        }
                        else
                        {
                            int totalTx = 0;
                            foreach (var m in methods)
                            {
                                totalTx += m.TransactionCount;
                                TableDataCell(table.Cell(), m.Method);
                                TableDataCell(table.Cell(), m.TransactionCount.ToString(), alignRight: true);
                                TableDataCell(table.Cell(), $"₱{m.TotalAmount:N2}", alignRight: true);
                            }

                            // Total row
                            table.Cell().BorderTop(1).BorderColor("#94A3B8").Padding(4).Text("Total Collections").FontSize(8.5f).Bold().FontColor("#0F172A");
                            table.Cell().BorderTop(1).BorderColor("#94A3B8").Padding(4).AlignRight().Text(totalTx.ToString()).FontSize(8.5f).Bold().FontColor("#0F172A");
                            table.Cell().BorderTop(1).BorderColor("#94A3B8").Padding(4).AlignRight().Text($"₱{report.TotalAmountCollected:N2}").FontSize(8.5f).Bold().FontColor("#0F172A");
                        }
                    });

                    // Doctor Workload & Clinical Activity
                    ComposeSectionTitle(col, "CLINICAL ACTIVITY & DOCTOR WORKLOADS", primaryColor);
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.RelativeColumn(3);
                            columns.RelativeColumn(1.5f);
                        });

                        table.Header(h =>
                        {
                            TableHeaderCell(h.Cell(), "PHYSICIAN / CLINICIAN NAME");
                            TableHeaderCell(h.Cell(), "ENCOUNTERS ATTENDED", alignRight: true);
                        });

                        var workloads = report.DoctorWorkloads ?? new List<DoctorWorkloadSummary>();
                        if (workloads.Count == 0)
                        {
                            table.Cell().ColumnSpan(2).BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(8).AlignCenter()
                                .Text("No doctor clinical activity recorded for this day").Italic().FontSize(8.5f).FontColor("#6B7280");
                        }
                        else
                        {
                            foreach (var dw in workloads)
                            {
                                TableDataCell(table.Cell(), dw.DoctorName);
                                TableDataCell(table.Cell(), dw.EncountersCount.ToString(), alignRight: true);
                            }
                        }
                    });

                    col.Item().PaddingTop(4).Row(row =>
                    {
                        ComposeKpiCell(row, "PROCEDURES PERFORMED", report.TotalProceduresPerformed.ToString());
                        ComposeKpiCell(row, "LAB ORDERS ISSUED", report.TotalLabOrdersIssued.ToString());
                        ComposeKpiCell(row, "PRESCRIPTIONS WRITTEN", report.TotalPrescriptionsWritten.ToString());
                        ComposeKpiCell(row, "DANGEROUS DRUGS (S2)", report.TotalDangerousDrugPrescriptions.ToString());
                    });

                    // Sign-off
                    ComposeSignOffBlock(col, preparedBy, preparedTitle, approverName, approverTitle);
                });

                page.Footer().Component(new DocumentFooterComponent(config, qrBytes, digest));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateMorbidityReportPdf(MorbidityReportDto report, FacilitySettings settings, string? preparedByName = null)
    {
        var config = MapToReportTenantConfig(settings);
        var primaryColor = config.GetSafePrimaryColorHex();

        var issuedAt = DateTime.UtcNow;
        var docNumber = $"MORB-{report.StartDate:yyyyMMdd}-{report.EndDate:yyyyMMdd}";
        var (preparedBy, preparedTitle, approverName, approverTitle) = ResolveReportSignatories(
            settings, "Morbidity", "Medical Director / MHO / Attending Physician", "PRC License & Professional Credentials", preparedByName);
        var staffPrc = preparedBy;
        var digest = _securityService.ComputeDocumentDigest(
            report.TenantId,
            "DOH-MORBIDITY",
            docNumber,
            null,
            staffPrc,
            issuedAt);

        var verifyUrl = _securityService.GenerateVerificationUrl(
            _verificationBaseUrl,
            "doh-morbidity",
            docNumber,
            digest);

        var qrBytes = _qrCodeService.GenerateQrCodePng(verifyUrl, 4);

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(config.PaperSize switch
                {
                    DocumentPaperSize.A4 => PageSizes.A4,
                    DocumentPaperSize.A5 => PageSizes.A5,
                    _ => PageSizes.Letter
                });

                page.Margin(config.PageMarginMm, Unit.Millimetre);
                page.DefaultTextStyle(x => x.FontFamily("Geist").FontSize(8.5f).FontColor("#1F2937"));

                page.Header().Component(new TenantLetterheadComponent(config));

                page.Content().PaddingTop(4).Column(col =>
                {
                    // Banner
                    ComposeReportBanner(col, "DEPARTMENT OF HEALTH (DOH) OUTPATIENT MORBIDITY REPORT", primaryColor,
                        $"Reporting Period: {report.StartDate:MMMM dd, yyyy} to {report.EndDate:MMMM dd, yyyy} • Generated: {issuedAt:yyyy-MM-dd HH:mm UTC} • Prepared By: {preparedBy}");

                    // Stats KPI Cards
                    col.Item().PaddingTop(2).Row(row =>
                    {
                        ComposeKpiCell(row, "FACILITY NAME", report.ClinicName ?? settings.ClinicName);
                        ComposeKpiCell(row, "TOTAL ENCOUNTERS REVIEWED", report.TotalEncountersReviewed.ToString());
                        ComposeKpiCell(row, "TOTAL DIAGNOSES RECORDED", report.TotalDiagnosesRecorded.ToString());
                    });

                    // Multi-page Disease Table
                    ComposeSectionTitle(col, "RANKED MORBIDITY & ICD-10 DEMOGRAPHIC DISTRIBUTION", primaryColor);
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.ConstantColumn(24);   // #
                            columns.ConstantColumn(52);   // ICD-10
                            columns.RelativeColumn(3.5f); // Description
                            columns.RelativeColumn(1f);   // Pedia
                            columns.RelativeColumn(1f);   // Adult
                            columns.RelativeColumn(1f);   // Senior
                            columns.RelativeColumn(0.9f); // Male
                            columns.RelativeColumn(0.9f); // Female
                            columns.RelativeColumn(1.1f); // Total
                            columns.RelativeColumn(1.1f); // % Share
                        });

                        table.Header(h =>
                        {
                            TableHeaderCell(h.Cell(), "#");
                            TableHeaderCell(h.Cell(), "ICD-10");
                            TableHeaderCell(h.Cell(), "DIAGNOSIS / DISEASE DESCRIPTION");
                            TableHeaderCell(h.Cell(), "PEDIA", alignRight: true);
                            TableHeaderCell(h.Cell(), "ADULT", alignRight: true);
                            TableHeaderCell(h.Cell(), "SENIOR", alignRight: true);
                            TableHeaderCell(h.Cell(), "MALE", alignRight: true);
                            TableHeaderCell(h.Cell(), "FEMALE", alignRight: true);
                            TableHeaderCell(h.Cell(), "TOTAL", alignRight: true);
                            TableHeaderCell(h.Cell(), "% SHARE", alignRight: true);
                        });

                        var diseases = report.Diseases ?? new List<MorbidityDiseaseRowDto>();
                        if (diseases.Count == 0)
                        {
                            table.Cell().ColumnSpan(10).BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(10).AlignCenter()
                                .Text("No morbidity cases recorded for this period").Italic().FontSize(8.5f).FontColor("#6B7280");
                        }
                        else
                        {
                            foreach (var d in diseases)
                            {
                                TableDataCell(table.Cell(), d.Rank.ToString());
                                TableDataCell(table.Cell(), d.Icd10Code, bold: true);
                                TableDataCell(table.Cell(), d.Description);
                                TableDataCell(table.Cell(), d.PediatricCases.ToString(), alignRight: true);
                                TableDataCell(table.Cell(), d.AdultCases.ToString(), alignRight: true);
                                TableDataCell(table.Cell(), d.SeniorCases.ToString(), alignRight: true);
                                TableDataCell(table.Cell(), d.MaleCases.ToString(), alignRight: true);
                                TableDataCell(table.Cell(), d.FemaleCases.ToString(), alignRight: true);
                                TableDataCell(table.Cell(), d.TotalCases.ToString(), alignRight: true, bold: true);
                                TableDataCell(table.Cell(), $"{d.PercentageOfTotal:F1}%", alignRight: true);
                            }
                        }
                    });

                    // Certification
                    col.Item().PaddingTop(12).Border(1).BorderColor("#E2E8F0").Background("#F8FAFC").Padding(8).Column(c =>
                    {
                        c.Item().Text("DOH STATUTORY COMPLIANCE CERTIFICATION")
                            .FontSize(8).Bold().FontColor("#334155");
                        c.Item().PaddingTop(2).Text("I hereby certify that the above outpatient morbidity report is a true and correct summary of medical encounters recorded at this facility in compliance with Department of Health statutory reporting guidelines.")
                            .FontSize(7.5f).FontColor("#475569").Italic();
                    });

                    // Sign-off
                    ComposeSignOffBlock(col, preparedBy, preparedTitle, approverName, approverTitle);
                });

                page.Footer().Component(new DocumentFooterComponent(config, qrBytes, digest));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateTaxDiscountAuditReportPdf(TaxDiscountAuditReportDto report, FacilitySettings settings, string? preparedByName = null)
    {
        var config = MapToReportTenantConfig(settings);
        var primaryColor = config.GetSafePrimaryColorHex();

        var issuedAt = DateTime.UtcNow;
        var docNumber = $"TAX-{report.StartDate:yyyyMMdd}-{report.EndDate:yyyyMMdd}";
        var (preparedBy, preparedTitle, approverName, approverTitle) = ResolveReportSignatories(
            settings, "TaxDiscounts", "Chief Accountant / Clinic Cashier", "Authorized BIR Representative / Clinic Admin", preparedByName);
        var staffPrc = preparedBy;
        var digest = _securityService.ComputeDocumentDigest(
            report.TenantId,
            "BIR-TAX-AUDIT",
            docNumber,
            null,
            staffPrc,
            issuedAt);

        var verifyUrl = _securityService.GenerateVerificationUrl(
            _verificationBaseUrl,
            "bir-tax-audit",
            docNumber,
            digest);

        var qrBytes = _qrCodeService.GenerateQrCodePng(verifyUrl, 4);

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(config.PaperSize switch
                {
                    DocumentPaperSize.A4 => PageSizes.A4,
                    DocumentPaperSize.A5 => PageSizes.A5,
                    _ => PageSizes.Letter
                });

                page.Margin(config.PageMarginMm, Unit.Millimetre);
                page.DefaultTextStyle(x => x.FontFamily("Geist").FontSize(8f).FontColor("#1F2937"));

                page.Header().Component(new TenantLetterheadComponent(config));

                page.Content().PaddingTop(4).Column(col =>
                {
                    // Banner
                    ComposeReportBanner(col, "BIR STATUTORY TAX & SENIOR/PWD DISCOUNT AUDIT REPORT", primaryColor,
                        $"Audit Period: {report.StartDate:MMMM dd, yyyy} to {report.EndDate:MMMM dd, yyyy} • TIN: {settings.TaxIdentificationNumber ?? "N/A"} • Generated: {issuedAt:yyyy-MM-dd HH:mm UTC} • Prepared By: {preparedBy}");

                    // Financial Summary KPI Cards
                    col.Item().PaddingTop(2).Row(row =>
                    {
                        ComposeKpiCell(row, "INVOICES AUDITED", report.TotalInvoicesAudited.ToString());
                        ComposeKpiCell(row, "GROSS SALES", $"₱{report.TotalGrossSales:N2}");
                        ComposeKpiCell(row, "SENIOR (RA 9994)", $"₱{report.TotalSeniorDiscounts:N2}");
                        ComposeKpiCell(row, "PWD (RA 10754)", $"₱{report.TotalPwdDiscounts:N2}");
                        ComposeKpiCell(row, "12% VAT EXEMPTED", $"₱{report.TotalVatExempted:N2}");
                        ComposeKpiCell(row, "NET COLLECTIONS", $"₱{report.TotalNetCollections:N2}");
                    });

                    // Multi-page Transaction Detail Table
                    ComposeSectionTitle(col, "STATUTORY DISCOUNT TRANSACTION AUDIT TRAIL", primaryColor);
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.RelativeColumn(2.0f); // OR / Invoice No
                            columns.RelativeColumn(1.6f); // Date
                            columns.RelativeColumn(2.4f); // Patient Name
                            columns.RelativeColumn(1.3f); // Disc Type
                            columns.RelativeColumn(1.8f); // ID Number
                            columns.RelativeColumn(1.6f); // Gross
                            columns.RelativeColumn(1.6f); // 20% Disc
                            columns.RelativeColumn(1.6f); // VAT Exempt
                            columns.RelativeColumn(1.6f); // 12% VAT Ex
                            columns.RelativeColumn(1.6f); // Net
                            columns.RelativeColumn(1.6f); // Paid
                            columns.RelativeColumn(1.3f); // Tender
                        });

                        table.Header(h =>
                        {
                            TableHeaderCell(h.Cell(), "INVOICE / OR");
                            TableHeaderCell(h.Cell(), "DATE");
                            TableHeaderCell(h.Cell(), "PATIENT NAME");
                            TableHeaderCell(h.Cell(), "TYPE");
                            TableHeaderCell(h.Cell(), "ID NUMBER");
                            TableHeaderCell(h.Cell(), "GROSS", alignRight: true);
                            TableHeaderCell(h.Cell(), "DISCOUNT", alignRight: true);
                            TableHeaderCell(h.Cell(), "VAT EXEMPT", alignRight: true);
                            TableHeaderCell(h.Cell(), "12% VAT", alignRight: true);
                            TableHeaderCell(h.Cell(), "NET", alignRight: true);
                            TableHeaderCell(h.Cell(), "PAID", alignRight: true);
                            TableHeaderCell(h.Cell(), "TENDER");
                        });

                        var items = report.Items ?? new List<TaxDiscountAuditRowDto>();
                        if (items.Count == 0)
                        {
                            table.Cell().ColumnSpan(12).BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(10).AlignCenter()
                                .Text("No statutory discount invoices recorded for this period").Italic().FontSize(8.5f).FontColor("#6B7280");
                        }
                        else
                        {
                            foreach (var item in items)
                            {
                                var orNumber = item.OfficialReceiptNumber ?? item.InvoiceNumber;
                                TableDataCell(table.Cell(), orNumber, bold: true);
                                TableDataCell(table.Cell(), item.InvoiceDate.ToString("yyyy-MM-dd"));
                                TableDataCell(table.Cell(), item.PatientName);
                                TableDataCell(table.Cell(), item.DiscountType);
                                TableDataCell(table.Cell(), item.IdentificationCardNumber ?? "-");
                                TableDataCell(table.Cell(), $"₱{item.GrossAmount:N2}", alignRight: true);
                                TableDataCell(table.Cell(), $"₱{item.DiscountAmount:N2}", alignRight: true);
                                TableDataCell(table.Cell(), $"₱{item.VatExemptSales:N2}", alignRight: true);
                                TableDataCell(table.Cell(), $"₱{item.VatAmountExempted:N2}", alignRight: true);
                                TableDataCell(table.Cell(), $"₱{item.NetAmount:N2}", alignRight: true);
                                TableDataCell(table.Cell(), $"₱{item.AmountPaid:N2}", alignRight: true);
                                TableDataCell(table.Cell(), item.PaymentMethod ?? "-");
                            }
                        }
                    });

                    // Statutory Disclaimer & Certification Block
                    col.Item().PaddingTop(10).Border(1).BorderColor("#E2E8F0").Background("#F8FAFC").Padding(8).Column(c =>
                    {
                        c.Item().Text("BIR COMPLIANCE & LEGAL ATTESTATION")
                            .FontSize(8).Bold().FontColor("#334155");
                        c.Item().PaddingTop(2).Text("Certified in accordance with Republic Act No. 9994 (Expanded Senior Citizens Act of 2010), Republic Act No. 10754 (An Act Expanding the Benefits and Privileges of Persons with Disability), and BIR Revenue Regulations. All sales and deductions are supported by registered official invoices and verified government identification cards.")
                            .FontSize(7.5f).FontColor("#475569").Italic();
                    });

                    // Sign-off
                    ComposeSignOffBlock(col, preparedBy, preparedTitle, approverName, approverTitle);
                });

                page.Footer().Component(new DocumentFooterComponent(config, qrBytes, digest));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateDoctorSharesReportPdf(DoctorSharesReportDto report, FacilitySettings settings, string? preparedByName = null)
    {
        var config = MapToReportTenantConfig(settings);
        var primaryColor = config.GetSafePrimaryColorHex();

        var issuedAt = DateTime.UtcNow;
        var docNumber = $"SHARE-{report.StartDate:yyyyMMdd}-{report.EndDate:yyyyMMdd}";
        var (preparedBy, preparedTitle, approverName, approverTitle) = ResolveReportSignatories(
            settings, "DoctorShares", "Clinic Accountant / Finance", "Medical Director / Clinic Administrator", preparedByName);
        var staffPrc = preparedBy;
        var digest = _securityService.ComputeDocumentDigest(
            report.TenantId,
            "DOCTOR-SHARES",
            docNumber,
            null,
            staffPrc,
            issuedAt);

        var verifyUrl = _securityService.GenerateVerificationUrl(
            _verificationBaseUrl,
            "doctor-shares",
            docNumber,
            digest);

        var qrBytes = _qrCodeService.GenerateQrCodePng(verifyUrl, 4);

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(config.PaperSize switch
                {
                    DocumentPaperSize.A4 => PageSizes.A4,
                    DocumentPaperSize.A5 => PageSizes.A5,
                    _ => PageSizes.Letter
                });

                page.Margin(config.PageMarginMm, Unit.Millimetre);
                page.DefaultTextStyle(x => x.FontFamily("Geist").FontSize(8.5f).FontColor("#1F2937"));

                page.Header().Component(new TenantLetterheadComponent(config));

                page.Content().PaddingTop(4).Column(col =>
                {
                    // Banner
                    ComposeReportBanner(col, "PHYSICIAN PROFESSIONAL FEES & FACILITY SHARES SETTLEMENT REPORT", primaryColor,
                        $"Settlement Period: {report.StartDate:MMMM dd, yyyy} to {report.EndDate:MMMM dd, yyyy} • Generated: {issuedAt:yyyy-MM-dd HH:mm UTC} • Prepared By: {preparedBy}");

                    // Financial Totals KPI Cards
                    col.Item().PaddingTop(2).Row(row =>
                    {
                        ComposeKpiCell(row, "TOTAL ENCOUNTERS", report.TotalClinicEncounters.ToString());
                        ComposeKpiCell(row, "CLINIC GROSS REVENUE", $"₱{report.TotalClinicGrossRevenue:N2}");
                        ComposeKpiCell(row, "PHYSICIAN SHARES", $"₱{report.TotalPhysicianShares:N2}");
                        ComposeKpiCell(row, "FACILITY RETAINED SHARES", $"₱{report.TotalFacilityShares:N2}");
                    });

                    // Multi-page Doctor Breakdown Table
                    ComposeSectionTitle(col, "PHYSICIAN REVENUE ALLOCATION & FACILITY RETENTION BREAKDOWN", primaryColor);
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.RelativeColumn(3.0f); // Doctor Name
                            columns.RelativeColumn(1.2f); // Encounters
                            columns.RelativeColumn(1.2f); // Procedures
                            columns.RelativeColumn(2.0f); // Consult Gross
                            columns.RelativeColumn(2.0f); // Proc Gross
                            columns.RelativeColumn(2.2f); // Total Gross
                            columns.RelativeColumn(2.2f); // Doctor Share
                            columns.RelativeColumn(2.2f); // Facility Share
                        });

                        table.Header(h =>
                        {
                            TableHeaderCell(h.Cell(), "PHYSICIAN NAME");
                            TableHeaderCell(h.Cell(), "VISITS", alignRight: true);
                            TableHeaderCell(h.Cell(), "PROCEDURES", alignRight: true);
                            TableHeaderCell(h.Cell(), "CONSULT GROSS", alignRight: true);
                            TableHeaderCell(h.Cell(), "PROC GROSS", alignRight: true);
                            TableHeaderCell(h.Cell(), "TOTAL GROSS", alignRight: true);
                            TableHeaderCell(h.Cell(), "DOCTOR SHARE", alignRight: true);
                            TableHeaderCell(h.Cell(), "FACILITY SHARE", alignRight: true);
                        });

                        var shares = report.DoctorShares ?? new List<DoctorWorkloadDetailDto>();
                        if (shares.Count == 0)
                        {
                            table.Cell().ColumnSpan(8).BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(10).AlignCenter()
                                .Text("No physician clinical activity recorded for this period").Italic().FontSize(8.5f).FontColor("#6B7280");
                        }
                        else
                        {
                            int totalEncounters = 0;
                            int totalProcedures = 0;
                            decimal totalConsultGross = 0;
                            decimal totalProcGross = 0;
                            decimal totalGross = 0;
                            decimal totalDoctorShare = 0;
                            decimal totalFacilityShare = 0;

                            foreach (var s in shares)
                            {
                                totalEncounters += s.TotalEncounters;
                                totalProcedures += s.TotalProceduresAssisted;
                                totalConsultGross += s.TotalConsultationGross;
                                totalProcGross += s.TotalProcedureGross;
                                totalGross += s.TotalGrossGenerated;
                                totalDoctorShare += s.EstimatedPhysicianShare;
                                totalFacilityShare += s.ClinicFacilityShare;

                                TableDataCell(table.Cell(), s.DoctorName, bold: true);
                                TableDataCell(table.Cell(), s.TotalEncounters.ToString(), alignRight: true);
                                TableDataCell(table.Cell(), s.TotalProceduresAssisted.ToString(), alignRight: true);
                                TableDataCell(table.Cell(), $"₱{s.TotalConsultationGross:N2}", alignRight: true);
                                TableDataCell(table.Cell(), $"₱{s.TotalProcedureGross:N2}", alignRight: true);
                                TableDataCell(table.Cell(), $"₱{s.TotalGrossGenerated:N2}", alignRight: true);
                                TableDataCell(table.Cell(), $"₱{s.EstimatedPhysicianShare:N2}", alignRight: true, fontColor: "#047857");
                                TableDataCell(table.Cell(), $"₱{s.ClinicFacilityShare:N2}", alignRight: true, fontColor: "#0369A1");
                            }

                            // Summary / Totals Row
                            table.Cell().BorderTop(1).BorderColor("#94A3B8").Padding(4).Text("Total Settlement").FontSize(8f).Bold().FontColor("#0F172A");
                            table.Cell().BorderTop(1).BorderColor("#94A3B8").Padding(4).AlignRight().Text(totalEncounters.ToString()).FontSize(8f).Bold().FontColor("#0F172A");
                            table.Cell().BorderTop(1).BorderColor("#94A3B8").Padding(4).AlignRight().Text(totalProcedures.ToString()).FontSize(8f).Bold().FontColor("#0F172A");
                            table.Cell().BorderTop(1).BorderColor("#94A3B8").Padding(4).AlignRight().Text($"₱{totalConsultGross:N2}").FontSize(8f).Bold().FontColor("#0F172A");
                            table.Cell().BorderTop(1).BorderColor("#94A3B8").Padding(4).AlignRight().Text($"₱{totalProcGross:N2}").FontSize(8f).Bold().FontColor("#0F172A");
                            table.Cell().BorderTop(1).BorderColor("#94A3B8").Padding(4).AlignRight().Text($"₱{totalGross:N2}").FontSize(8f).Bold().FontColor("#0F172A");
                            table.Cell().BorderTop(1).BorderColor("#94A3B8").Padding(4).AlignRight().Text($"₱{totalDoctorShare:N2}").FontSize(8f).Bold().FontColor("#047857");
                            table.Cell().BorderTop(1).BorderColor("#94A3B8").Padding(4).AlignRight().Text($"₱{totalFacilityShare:N2}").FontSize(8f).Bold().FontColor("#0369A1");
                        }
                    });

                    // Settlement Sign-off
                    ComposeSignOffBlock(col, preparedBy, preparedTitle, approverName, approverTitle);
                });

                page.Footer().Component(new DocumentFooterComponent(config, qrBytes, digest));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateClinicAnalyticsPdf(ClinicAnalyticsDto analytics, FacilitySettings settings, string? preparedByName = null)
    {
        var config = MapToReportTenantConfig(settings);
        var primaryColor = config.GetSafePrimaryColorHex();

        var issuedAt = DateTime.UtcNow;
        var docNumber = $"ANL-{analytics.StartDate:yyyyMMdd}-{analytics.EndDate:yyyyMMdd}";
        var (preparedBy, preparedTitle, approverName, approverTitle) = ResolveReportSignatories(
            settings, "Analytics", "Operations / Executive Analyst", "Medical Director / Chief Operating Officer", preparedByName);
        var staffPrc = preparedBy;
        var digest = _securityService.ComputeDocumentDigest(
            analytics.TenantId,
            "CLINIC-ANALYTICS",
            docNumber,
            null,
            staffPrc,
            issuedAt);

        var verifyUrl = _securityService.GenerateVerificationUrl(
            _verificationBaseUrl,
            "clinic-analytics",
            docNumber,
            digest);

        var qrBytes = _qrCodeService.GenerateQrCodePng(verifyUrl, 4);

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(config.PaperSize switch
                {
                    DocumentPaperSize.A4 => PageSizes.A4,
                    DocumentPaperSize.A5 => PageSizes.A5,
                    _ => PageSizes.Letter
                });

                page.Margin(config.PageMarginMm, Unit.Millimetre);
                page.DefaultTextStyle(x => x.FontFamily("Geist").FontSize(8.5f).FontColor("#1F2937"));

                page.Header().Component(new TenantLetterheadComponent(config));

                page.Content().PaddingTop(4).Column(col =>
                {
                    // Banner
                    ComposeReportBanner(col, "EXECUTIVE CLINIC ANALYTICS & OPERATIONAL PERFORMANCE REPORT", primaryColor,
                        $"Reporting Period: {analytics.StartDate:MMMM dd, yyyy} to {analytics.EndDate:MMMM dd, yyyy} • Generated: {issuedAt:yyyy-MM-dd HH:mm UTC} • Prepared By: {preparedBy}");

                    // Operational Flow & Telemetry
                    if (analytics.Flow != null)
                    {
                        ComposeSectionTitle(col, "OPERATIONAL FLOW & PATIENT QUEUE TELEMETRY", primaryColor);
                        col.Item().Row(row =>
                        {
                            ComposeKpiCell(row, "ENCOUNTERS TODAY", analytics.Flow.TotalEncountersToday.ToString());
                            ComposeKpiCell(row, "IN QUEUE NOW", analytics.Flow.InQueueNow.ToString());
                            ComposeKpiCell(row, "IN CONSULTATION", analytics.Flow.InConsultationNow.ToString());
                            ComposeKpiCell(row, "COMPLETED TODAY", analytics.Flow.CompletedToday.ToString());
                            ComposeKpiCell(row, "URGENT TRIAGE", analytics.Flow.UrgentTriageNow.ToString());
                        });

                        col.Item().PaddingTop(3).Row(row =>
                        {
                            ComposeKpiCell(row, "AVG WAIT TIME", $"{analytics.Flow.AverageWaitMinutes:F1} min");
                            ComposeKpiCell(row, "AVG CONSULT TIME", $"{analytics.Flow.AverageConsultMinutes:F1} min");
                            ComposeKpiCell(row, "ROUTINE TRIAGE", analytics.Flow.RoutineCount.ToString());
                            ComposeKpiCell(row, "URGENT TRIAGE", analytics.Flow.UrgentCount.ToString());
                            ComposeKpiCell(row, "EMERGENCY TRIAGE", analytics.Flow.EmergencyCount.ToString());
                        });
                    }

                    // Financial Summary
                    ComposeSectionTitle(col, "EXECUTIVE FINANCIAL PERFORMANCE", primaryColor);
                    col.Item().Row(row =>
                    {
                        ComposeKpiCell(row, "GROSS REVENUE", $"₱{analytics.TotalGrossRevenue:N2}");
                        ComposeKpiCell(row, "NET REVENUE", $"₱{analytics.TotalNetRevenue:N2}");
                        ComposeKpiCell(row, "TOTAL COLLECTIONS", $"₱{analytics.TotalCollections:N2}");
                        ComposeKpiCell(row, "UNPAID BALANCES", $"₱{analytics.TotalUnpaidBalances:N2}");
                        ComposeKpiCell(row, "AVG TICKET SIZE", $"₱{analytics.AverageTicketSize:N2}");
                    });

                    if (analytics.FinancialEfficiency != null)
                    {
                        col.Item().PaddingTop(3).Row(row =>
                        {
                            ComposeKpiCell(row, "COLLECTION EFFICIENCY", $"{analytics.FinancialEfficiency.CollectionEfficiencyRate:F1}%");
                            ComposeKpiCell(row, "DISCOUNT PENETRATION", $"{analytics.FinancialEfficiency.DiscountImpactRate:F1}%");
                            ComposeKpiCell(row, "AVG REVENUE / PATIENT", $"₱{analytics.FinancialEfficiency.AverageRevenuePerPatient:N2}");
                        });
                    }

                    if (analytics.SeniorDiscountsGiven > 0 || analytics.PwdDiscountsGiven > 0)
                    {
                        col.Item().PaddingTop(3).Row(row =>
                        {
                            ComposeKpiCell(row, "SENIOR CITIZEN DISCOUNTS (RA 9994)", $"₱{analytics.SeniorDiscountsGiven:N2}");
                            ComposeKpiCell(row, "PWD DISCOUNTS (RA 10754)", $"₱{analytics.PwdDiscountsGiven:N2}");
                        });
                    }

                    // Visit Type & Clinical Acuity Breakdown
                    if (analytics.VisitTypeSplit != null || analytics.AcuitySplit != null)
                    {
                        ComposeSectionTitle(col, "VISIT FLOW & CLINICAL TRIAGE ACUITY PROFILE", primaryColor);
                        col.Item().Row(row =>
                        {
                            if (analytics.VisitTypeSplit != null)
                            {
                                ComposeKpiCell(row, "WALK-IN PATIENTS", $"{analytics.VisitTypeSplit.WalkInCount} ({analytics.VisitTypeSplit.WalkInPercentage:F1}%)");
                                ComposeKpiCell(row, "APPOINTMENTS", $"{analytics.VisitTypeSplit.AppointmentCount} ({analytics.VisitTypeSplit.AppointmentPercentage:F1}%)");
                            }
                            if (analytics.AcuitySplit != null)
                            {
                                ComposeKpiCell(row, "ROUTINE TRIAGE", $"{analytics.AcuitySplit.RoutineCount} ({analytics.AcuitySplit.RoutinePercentage:F1}%)");
                                ComposeKpiCell(row, "URGENT TRIAGE", $"{analytics.AcuitySplit.UrgentCount} ({analytics.AcuitySplit.UrgentPercentage:F1}%)");
                                ComposeKpiCell(row, "EMERGENCY TRIAGE", $"{analytics.AcuitySplit.EmergencyCount} ({analytics.AcuitySplit.EmergencyPercentage:F1}%)");
                            }
                        });
                    }

                    // Patient Demographic Profile
                    if (analytics.Demographics != null && (analytics.Demographics.PediatricCount > 0 || analytics.Demographics.AdultCount > 0 || analytics.Demographics.SeniorCount > 0))
                    {
                        ComposeSectionTitle(col, "PATIENT DEMOGRAPHIC PROFILE (AGE COHORTS & GENDER)", primaryColor);
                        col.Item().Row(row =>
                        {
                            ComposeKpiCell(row, "PEDIATRIC (<18 Y)", $"{analytics.Demographics.PediatricCount} ({analytics.Demographics.PediatricPercentage:F1}%)");
                            ComposeKpiCell(row, "ADULT (18-59 Y)", $"{analytics.Demographics.AdultCount} ({analytics.Demographics.AdultPercentage:F1}%)");
                            ComposeKpiCell(row, "SENIOR (60+ Y)", $"{analytics.Demographics.SeniorCount} ({analytics.Demographics.SeniorPercentage:F1}%)");
                            ComposeKpiCell(row, "MALE", $"{analytics.Demographics.MaleCount} ({analytics.Demographics.MalePercentage:F1}%)");
                            ComposeKpiCell(row, "FEMALE", $"{analytics.Demographics.FemaleCount} ({analytics.Demographics.FemalePercentage:F1}%)");
                        });
                    }

                    // Daily Revenue Trend
                    ComposeSectionTitle(col, "DAILY REVENUE TREND", primaryColor);
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.RelativeColumn(2.5f);
                            columns.RelativeColumn(1.5f);
                            columns.RelativeColumn(2.0f);
                        });

                        table.Header(h =>
                        {
                            TableHeaderCell(h.Cell(), "DATE");
                            TableHeaderCell(h.Cell(), "PATIENT VISITS", alignRight: true);
                            TableHeaderCell(h.Cell(), "REVENUE COLLECTED", alignRight: true);
                        });

                        var trends = analytics.RevenueTrend ?? new List<DailyTrendPointDto>();
                        if (trends.Count == 0)
                        {
                            table.Cell().ColumnSpan(3).BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(8).AlignCenter()
                                .Text("No daily revenue trend data recorded for this period").Italic().FontSize(8.5f).FontColor("#6B7280");
                        }
                        else
                        {
                            foreach (var t in trends)
                            {
                                TableDataCell(table.Cell(), t.DateLabel);
                                TableDataCell(table.Cell(), t.PatientCount.ToString(), alignRight: true);
                                TableDataCell(table.Cell(), $"₱{t.Revenue:N2}", alignRight: true);
                            }
                        }
                    });

                    // Payment Tender Shares
                    ComposeSectionTitle(col, "PAYMENT METHOD & TENDER DISTRIBUTION", primaryColor);
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.RelativeColumn(3.0f);
                            columns.RelativeColumn(2.0f);
                            columns.RelativeColumn(1.5f);
                        });

                        table.Header(h =>
                        {
                            TableHeaderCell(h.Cell(), "PAYMENT METHOD / TENDER");
                            TableHeaderCell(h.Cell(), "TOTAL COLLECTED", alignRight: true);
                            TableHeaderCell(h.Cell(), "SHARE OF COLLECTIONS", alignRight: true);
                        });

                        var tenders = analytics.TenderShares ?? new List<TenderShareDto>();
                        if (tenders.Count == 0)
                        {
                            table.Cell().ColumnSpan(3).BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(8).AlignCenter()
                                .Text("No payment tender data recorded for this period").Italic().FontSize(8.5f).FontColor("#6B7280");
                        }
                        else
                        {
                            foreach (var ts in tenders)
                            {
                                TableDataCell(table.Cell(), ts.Method);
                                TableDataCell(table.Cell(), $"₱{ts.TotalAmount:N2}", alignRight: true);
                                TableDataCell(table.Cell(), $"{ts.Percentage:F1}%", alignRight: true);
                            }
                        }
                    });

                    // Top Diagnoses & Services
                    ComposeSectionTitle(col, "TOP OUTPATIENT DIAGNOSES (ICD-10)", primaryColor);
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.RelativeColumn(1.2f);
                            columns.RelativeColumn(4.0f);
                            columns.RelativeColumn(1.2f);
                            columns.RelativeColumn(1.2f);
                        });

                        table.Header(h =>
                        {
                            TableHeaderCell(h.Cell(), "ICD-10");
                            TableHeaderCell(h.Cell(), "DIAGNOSIS DESCRIPTION");
                            TableHeaderCell(h.Cell(), "CASES", alignRight: true);
                            TableHeaderCell(h.Cell(), "SHARE", alignRight: true);
                        });

                        var diagnoses = analytics.TopDiagnoses ?? new List<MorbidityItemDto>();
                        if (diagnoses.Count == 0)
                        {
                            table.Cell().ColumnSpan(4).BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(8).AlignCenter()
                                .Text("No diagnostic data recorded for this period").Italic().FontSize(8.5f).FontColor("#6B7280");
                        }
                        else
                        {
                            foreach (var d in diagnoses)
                            {
                                TableDataCell(table.Cell(), d.Icd10Code, bold: true);
                                TableDataCell(table.Cell(), d.Description);
                                TableDataCell(table.Cell(), d.CaseCount.ToString(), alignRight: true);
                                TableDataCell(table.Cell(), $"{d.PercentageShare:F1}%", alignRight: true);
                            }
                        }
                    });

                    ComposeSectionTitle(col, "TOP CLINICAL PROCEDURES & DIAGNOSTIC SERVICES", primaryColor);
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.RelativeColumn(1.5f);
                            columns.RelativeColumn(4.0f);
                            columns.RelativeColumn(1.5f);
                        });

                        table.Header(h =>
                        {
                            TableHeaderCell(h.Cell(), "CATEGORY");
                            TableHeaderCell(h.Cell(), "SERVICE / PROCEDURE NAME");
                            TableHeaderCell(h.Cell(), "QUANTITY ORDERED", alignRight: true);
                        });

                        var services = analytics.TopServices ?? new List<ServiceUsageDto>();
                        if (services.Count == 0)
                        {
                            table.Cell().ColumnSpan(3).BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(8).AlignCenter()
                                .Text("No procedures or diagnostic orders recorded for this period").Italic().FontSize(8.5f).FontColor("#6B7280");
                        }
                        else
                        {
                            foreach (var s in services)
                            {
                                TableDataCell(table.Cell(), s.ItemType);
                                TableDataCell(table.Cell(), s.ItemName);
                                TableDataCell(table.Cell(), s.Quantity.ToString(), alignRight: true);
                            }
                        }
                    });

                    // Doctor Workload
                    ComposeSectionTitle(col, "PHYSICIAN WORKLOAD & BILLINGS SUMMARY", primaryColor);
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.RelativeColumn(3.0f);
                            columns.RelativeColumn(1.5f);
                            columns.RelativeColumn(2.0f);
                        });

                        table.Header(h =>
                        {
                            TableHeaderCell(h.Cell(), "PHYSICIAN NAME");
                            TableHeaderCell(h.Cell(), "ENCOUNTERS ATTENDED", alignRight: true);
                            TableHeaderCell(h.Cell(), "TOTAL BILLED", alignRight: true);
                        });

                        var docStats = analytics.DoctorStats ?? new List<DoctorStatDto>();
                        if (docStats.Count == 0)
                        {
                            table.Cell().ColumnSpan(3).BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(8).AlignCenter()
                                .Text("No physician billing activity recorded for this period").Italic().FontSize(8.5f).FontColor("#6B7280");
                        }
                        else
                        {
                            foreach (var ds in docStats)
                            {
                                TableDataCell(table.Cell(), ds.DoctorName, bold: true);
                                TableDataCell(table.Cell(), ds.EncountersCount.ToString(), alignRight: true);
                                TableDataCell(table.Cell(), $"₱{ds.TotalBilled:N2}", alignRight: true);
                            }
                        }
                    });

                    // Sign-off
                    ComposeSignOffBlock(col, preparedBy, preparedTitle, approverName, approverTitle);
                });

                page.Footer().Component(new DocumentFooterComponent(config, qrBytes, digest));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateClinicCensusReportPdf(ClinicCensusReportDto report, FacilitySettings settings, string? preparedByName = null)
    {
        var config = MapToReportTenantConfig(settings);
        var primaryColor = config.GetSafePrimaryColorHex();

        var issuedAt = DateTime.UtcNow;
        var docNumber = $"CEN-{report.StartDate:yyyyMMdd}-{report.EndDate:yyyyMMdd}";
        var (preparedBy, preparedTitle, approverName, approverTitle) = ResolveReportSignatories(
            settings, "ClinicCensus", "Clinic Nurse / Medical Records Officer", "Medical Director / Supervising Officer", preparedByName);
        var staffPrc = preparedBy;
        var digest = _securityService.ComputeDocumentDigest(
            report.TenantId,
            "CLINIC-CENSUS",
            docNumber,
            null,
            staffPrc,
            issuedAt);

        var verifyUrl = _securityService.GenerateVerificationUrl(
            _verificationBaseUrl,
            "clinic-census",
            docNumber,
            digest);

        var qrBytes = _qrCodeService.GenerateQrCodePng(verifyUrl, 4);

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                var pageSize = config.PaperSize switch
                {
                    DocumentPaperSize.A4 => PageSizes.A4,
                    DocumentPaperSize.A5 => PageSizes.A5,
                    _ => PageSizes.Letter
                };
                page.Size(pageSize.Landscape());

                page.Margin(config.PageMarginMm, Unit.Millimetre);
                page.DefaultTextStyle(x => x.FontFamily("Geist").FontSize(8f).FontColor("#1F2937"));

                page.Header().Component(new TenantLetterheadComponent(config));

                page.Content().PaddingTop(4).Column(col =>
                {
                    // Banner
                    ComposeReportBanner(col, "OFFICIAL OUTPATIENT CLINIC CENSUS REPORT", primaryColor,
                        $"Reporting Period: {report.StartDate:MMMM dd, yyyy} to {report.EndDate:MMMM dd, yyyy} • Generated: {issuedAt:yyyy-MM-dd HH:mm UTC} • Prepared By: {preparedBy}");

                    // Telemetry KPI Cards
                    ComposeSectionTitle(col, "OPERATIONAL CENSUS TELEMETRY & ENCOUNTER SUMMARY", primaryColor);
                    col.Item().Row(row =>
                    {
                        ComposeKpiCell(row, "TOTAL CENSUS", report.Summary.TotalCensus.ToString());
                        ComposeKpiCell(row, "NEW PATIENTS", report.Summary.NewPatients.ToString(), $"Returning: {report.Summary.ReturningPatients}");
                        ComposeKpiCell(row, "CONSULTATIONS", report.Summary.Consultations.ToString(), report.Summary.VitalsCheckVisits > 0 ? $"Vitals Check: {report.Summary.VitalsCheckVisits}" : null);
                        ComposeKpiCell(row, "PROCEDURES", Math.Max(report.Summary.StandaloneProcedures, report.Summary.InClinicProceduresCount).ToString());
                        ComposeKpiCell(row, "SENIOR / PWD", (report.Demographics.SeniorCount + report.Demographics.PwdCount).ToString(), $"PhilHealth: {report.Demographics.PhilHealthCount}");
                        ComposeKpiCell(row, "URGENT / EMERG", (report.Acuity.UrgentCount + report.Acuity.EmergencyCount).ToString());
                    });

                    // Demographics & Acuity Summary Grid
                    col.Item().PaddingTop(4).Border(1).BorderColor("#E2E8F0").Background("#F8FAFC").Padding(4).Row(dRow =>
                    {
                        dRow.RelativeItem().Column(c =>
                        {
                            c.Item().Text("AGE DISTRIBUTION").FontSize(6.5f).SemiBold().FontColor("#64748B");
                            c.Item().Text($"Pediatric (<18): {report.Demographics.PediatricCount} ({report.Demographics.PediatricPercentage:0.0}%) | Adult (18-59): {report.Demographics.AdultCount} ({report.Demographics.AdultPercentage:0.0}%) | Senior (60+): {report.Demographics.SeniorCount} ({report.Demographics.SeniorPercentage:0.0}%)")
                                .FontSize(7f).FontColor("#1E293B");
                        });

                        dRow.RelativeItem().Column(c =>
                        {
                            c.Item().Text("SEX & SPECIAL CATEGORIES").FontSize(6.5f).SemiBold().FontColor("#64748B");
                            c.Item().Text($"Male: {report.Demographics.MaleCount} | Female: {report.Demographics.FemaleCount} | PWD: {report.Demographics.PwdCount} | PhilHealth: {report.Demographics.PhilHealthCount}")
                                .FontSize(7f).FontColor("#1E293B");
                        });

                        dRow.RelativeItem().Column(c =>
                        {
                            c.Item().Text("TRIAGE ACUITY").FontSize(6.5f).SemiBold().FontColor("#64748B");
                            c.Item().Text($"Routine: {report.Acuity.RoutineCount} | Urgent: {report.Acuity.UrgentCount} | Emergency: {report.Acuity.EmergencyCount}")
                                .FontSize(7f).FontColor("#1E293B");
                        });
                    });

                    // Multi-Service Availment Breakdown & Review of Systems (ROS) Breakdown Summary Parity
                    var serviceBreakdown = ClinicCensusBreakdownResolver.ResolveServiceBreakdown(report);
                    var rosBreakdown = ClinicCensusBreakdownResolver.ResolveRosBreakdown(report);

                    col.Item().PaddingTop(4).Border(1).BorderColor("#E2E8F0").Background("#F8FAFC").Padding(4).Column(sBox =>
                    {
                        sBox.Item().Text("MULTI-SERVICE AVAILMENT BREAKDOWN").FontSize(6.5f).SemiBold().FontColor("#0D6963");
                        var serviceParts = serviceBreakdown.Select(svc =>
                        {
                            if (svc.ServiceName == "Medicine Dispensing")
                            {
                                return $"{svc.ServiceName}: {svc.VisitCount} ({report.Summary.TotalDispensedLineItems} items / {report.Summary.TotalDispensedUnits} units)";
                            }
                            if (svc.ServiceName is "Prescription" or "Medical Certificate" or "Referral" or "Laboratory Requisition")
                            {
                                return svc.TotalVolume != svc.VisitCount && svc.VisitCount > 0
                                    ? $"{svc.ServiceName}: {svc.TotalVolume} ({svc.VisitCount} visits)"
                                    : $"{svc.ServiceName}: {svc.TotalVolume}";
                            }
                            return $"{svc.ServiceName}: {svc.VisitCount}";
                        });
                        sBox.Item().PaddingTop(1).Text(string.Join(" | ", serviceParts)).FontSize(7f).FontColor("#1E293B");

                        sBox.Item().PaddingTop(3).Text("REVIEW OF SYSTEMS (ROS) BREAKDOWN").FontSize(6.5f).SemiBold().FontColor("#0D6963");
                        var rosText = rosBreakdown.Count > 0
                            ? string.Join(" | ", rosBreakdown.Select(r =>
                                r.DispensingCount > 0
                                    ? $"{r.RosCategory}: {r.VisitCount} ({r.Percentage:0.0}%, {r.DispensingCount} disp.)"
                                    : $"{r.RosCategory}: {r.VisitCount} ({r.Percentage:0.0}%)"))
                            : "No Review of Systems (ROS) categories recorded in this reporting period";
                        sBox.Item().PaddingTop(1).Text(rosText).FontSize(7f).FontColor("#1E293B");
                    });

                    // Patient Encounter Census Register (Landscape Table: Grouped Visit + Per-Service Sub-Rows)
                    ComposeSectionTitle(col, "PATIENT ENCOUNTER CENSUS REGISTER", primaryColor);
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.ConstantColumn(20);   // 1. #
                            columns.ConstantColumn(58);   // 2. Ticket, Date & Times
                            columns.RelativeColumn(1.9f); // 3. Patient & Demographics
                            columns.RelativeColumn(1.5f); // 4. Service Availed (Dedicated sub-row column)
                            columns.RelativeColumn(1.6f); // 5. Attending Staff (Per-service performer)
                            columns.RelativeColumn(2.0f); // 6. Triage & Vitals
                            columns.RelativeColumn(2.6f); // 7. Doctor Dx & Systems (Blank on non-diagnosis services)
                            columns.RelativeColumn(2.0f); // 8. Service Details & Outcome
                            columns.RelativeColumn(1.3f); // 9. Status & Billing
                        });

                        table.Header(h =>
                        {
                            TableHeaderCell(h.Cell(), "#");
                            TableHeaderCell(h.Cell(), "TICKET / DATE / TIME");
                            TableHeaderCell(h.Cell(), "PATIENT & DEMOGRAPHICS");
                            TableHeaderCell(h.Cell(), "SERVICE AVAILED");
                            TableHeaderCell(h.Cell(), "ATTENDING STAFF");
                            TableHeaderCell(h.Cell(), "TRIAGE & VITALS");
                            TableHeaderCell(h.Cell(), "DOCTOR DX & SYSTEMS");
                            TableHeaderCell(h.Cell(), "SERVICE DETAILS & OUTCOME");
                            TableHeaderCell(h.Cell(), "STATUS / BILLING");
                        });

                        if (report.Items.Count == 0)
                        {
                            table.Cell().ColumnSpan(9).BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(12).AlignCenter()
                                .Text("No patient encounters recorded in this reporting period").Italic().FontSize(8.5f).FontColor("#6B7280");
                        }
                        else
                        {
                            int idx = 0;
                            foreach (var item in report.Items)
                            {
                                var rowBg = (idx++ % 2 == 1) ? "#F8FAFC" : "#FFFFFF";
                                var additionalSubRows = ClinicCensusBreakdownResolver.ResolveServiceRows(item);
                                bool hasSubRows = additionalSubRows.Count > 0;
                                bool isConsultationVisit = ClinicEz.Clinic.Domain.Enums.VisitTypeExtensions.IsPhysicianConsultationString(item.VisitType) || !string.IsNullOrWhiteSpace(item.DoctorDiagnosis);

                                IContainer MainGroupedCell(IContainer c) => c
                                    .Background(rowBg)
                                    .BorderBottom(hasSubRows ? 0f : 0.65f)
                                    .BorderColor("#CBD5E1")
                                    .PaddingVertical(3f)
                                    .PaddingHorizontal(3f);

                                IContainer MainServiceCell(IContainer c) => c
                                    .Background(rowBg)
                                    .BorderBottom(hasSubRows ? 0.35f : 0.65f)
                                    .BorderColor(hasSubRows ? "#E2E8F0" : "#CBD5E1")
                                    .PaddingVertical(3f)
                                    .PaddingHorizontal(3f);

                                // --- Main Parent Visit Row ---
                                // 1. Seq #
                                MainGroupedCell(table.Cell()).AlignCenter().Text(item.SequenceNumber.ToString()).FontSize(7f).FontColor("#64748B");

                                // 2. Ticket, Date & Time
                                MainGroupedCell(table.Cell()).Column(c =>
                                {
                                    c.Item().Text(item.QueueNumber).FontSize(7.5f).Bold().FontColor("#0F172A");
                                    c.Item().Text(item.CheckInTime.ToString("yyyy-MM-dd")).FontSize(6f).SemiBold().FontColor("#475569");
                                    c.Item().Text($"In: {item.CheckInTime:HH:mm}").FontSize(6.5f).FontColor("#64748B");
                                    if (item.CompletedTime.HasValue)
                                    {
                                        c.Item().Text($"Out: {item.CompletedTime.Value:HH:mm}").FontSize(6.5f).FontColor("#64748B");
                                        c.Item().Text($"{item.TurnaroundMinutes ?? 0}m stay").FontSize(6f).SemiBold().FontColor("#0284C7");
                                    }
                                });

                                // 3. Patient & Demographics
                                MainGroupedCell(table.Cell()).Column(c =>
                                {
                                    c.Item().Text(item.PatientName).FontSize(7.5f).Bold().FontColor("#0F172A");
                                    c.Item().Text($"{item.PatientCode} • {item.Age}y/{item.Sex}").FontSize(6.5f).FontColor("#475569");
                                    c.Item().Text(item.Classification).FontSize(6.5f).SemiBold().FontColor("#0D6963");
                                    if (!string.IsNullOrWhiteSpace(item.CustomFieldsSummary) && item.CustomFieldsSummary != "None")
                                    {
                                        c.Item().Text(item.CustomFieldsSummary).FontSize(6f).Italic().FontColor("#64748B");
                                    }
                                });

                                // 4. Primary Service Availed
                                MainServiceCell(table.Cell()).Column(c =>
                                {
                                    var primaryLabel = ClinicCensusBreakdownResolver.ResolvePrimaryServiceLabel(item);
                                    c.Item().Text(primaryLabel).FontSize(6.5f).Bold().FontColor("#0D6963");
                                    if (item.CalledTime.HasValue)
                                    {
                                        c.Item().Text(item.CalledTime.Value.ToString("HH:mm")).FontSize(6f).FontColor("#64748B");
                                    }
                                });

                                // 5. Main Attending Staff (MD & RN)
                                MainServiceCell(table.Cell()).Column(c =>
                                {
                                    var mainDoc = ClinicCensusBreakdownResolver.NormalizeCensusDisplayValue(item.AttendingDoctor);
                                    var mainNurse = ClinicCensusBreakdownResolver.NormalizeCensusDisplayValue(item.AttendingNurse);
                                    c.Item().Text($"MD: {(!string.IsNullOrEmpty(mainDoc) ? mainDoc : "—")}").FontSize(6.5f).SemiBold().FontColor("#1E293B");
                                    c.Item().Text($"RN: {(!string.IsNullOrEmpty(mainNurse) ? mainNurse : "—")}").FontSize(6.5f).FontColor("#475569");
                                });

                                // 6. Triage & Vitals
                                MainServiceCell(table.Cell()).Column(c =>
                                {
                                    var mainCc = MarkdownTextHelper.ToSingleLinePlainText(ClinicCensusBreakdownResolver.NormalizeCensusDisplayValue(item.ChiefComplaint));
                                    var mainNurseAssess = MarkdownTextHelper.ToSingleLinePlainText(ClinicCensusBreakdownResolver.NormalizeCensusDisplayValue(item.NurseAssessment));
                                    var mainVitals = ClinicCensusBreakdownResolver.NormalizeCensusDisplayValue(item.VitalsSnapshot);
                                    if (!string.IsNullOrEmpty(mainCc))
                                    {
                                        c.Item().Text($"CC: {mainCc}").FontSize(6f).FontColor("#334155");
                                    }
                                    if (!string.IsNullOrEmpty(mainNurseAssess) && mainNurseAssess != mainCc)
                                    {
                                        c.Item().Text(mainNurseAssess).FontSize(6.5f).FontColor("#1E293B");
                                    }
                                    if (!string.IsNullOrEmpty(mainVitals))
                                    {
                                        c.Item().Text(mainVitals).FontSize(6f).SemiBold().FontColor("#0369A1");
                                    }
                                });

                                // 7. Doctor Dx & Systems (Strictly blank when visit has no diagnosis)
                                MainServiceCell(table.Cell()).Column(c =>
                                {
                                    if (isConsultationVisit)
                                    {
                                        var mainDx = MarkdownTextHelper.ToSingleLinePlainText(ClinicCensusBreakdownResolver.NormalizeCensusDisplayValue(item.DoctorDiagnosis, "Pending diagnosis"));
                                        var mainAssess = MarkdownTextHelper.ToSingleLinePlainText(ClinicCensusBreakdownResolver.NormalizeCensusDisplayValue(item.ClinicalAssessment));
                                        var mainSystems = MarkdownTextHelper.ToSingleLinePlainText(ClinicCensusBreakdownResolver.NormalizeCensusDisplayValue(item.SystemsReviewed));
                                        if (!string.IsNullOrEmpty(mainDx))
                                        {
                                            c.Item().Text(mainDx).FontSize(6.5f).Bold().FontColor("#0F172A");
                                        }
                                        if (!string.IsNullOrEmpty(mainAssess))
                                        {
                                            c.Item().Text(mainAssess).FontSize(6f).FontColor("#475569");
                                        }
                                        if (!string.IsNullOrEmpty(mainSystems))
                                        {
                                            c.Item().Text(mainSystems).FontSize(6f).FontColor("#334155");
                                        }
                                    }
                                });

                                // 8. Service Details & Outcome
                                MainServiceCell(table.Cell()).Column(c =>
                                {
                                    if (item.VisitType.Equals("StandaloneProcedure", StringComparison.OrdinalIgnoreCase))
                                    {
                                        var mainProc = MarkdownTextHelper.ToSingleLinePlainText(ClinicCensusBreakdownResolver.NormalizeCensusDisplayValue(item.ProceduresPerformed));
                                        if (!string.IsNullOrEmpty(mainProc))
                                        {
                                            c.Item().Text(mainProc).FontSize(6.5f).SemiBold().FontColor("#4338CA");
                                        }
                                    }
                                    c.Item().Text(MarkdownTextHelper.ToSingleLinePlainText(item.Disposition)).FontSize(6.5f).FontColor("#1E293B");
                                });

                                // 9. Status & Billing
                                MainGroupedCell(table.Cell()).Column(c =>
                                {
                                    var (acuityColor, acuityBg) = item.Acuity.ToLowerInvariant() switch
                                    {
                                        "emergency" => ("#DC2626", "#FEE2E2"),
                                        "urgent" => ("#D97706", "#FEF3C7"),
                                        _ => ("#16A34A", "#DCFCE7")
                                    };
                                    c.Item().Background(acuityBg).PaddingHorizontal(3).PaddingVertical(1).Text(item.Acuity.ToUpperInvariant()).FontSize(5.5f).Bold().FontColor(acuityColor);
                                    c.Item().PaddingTop(1).Text(item.BillingStatus).FontSize(6.5f).SemiBold().FontColor("#0F172A");
                                    var totalVisitBilled = item.NetAmount > 0 ? item.NetAmount : (item.GrossAmount > 0 ? item.GrossAmount : item.TotalServiceFees);
                                    if (totalVisitBilled > 0)
                                    {
                                        c.Item().Text($"Total: ₱{totalVisitBilled:N2}").FontSize(6f).SemiBold().FontColor("#0F172A");
                                    }
                                    c.Item().Text($"Paid: ₱{item.AmountPaid:N2}").FontSize(6.5f).FontColor("#475569");
                                    if (!string.IsNullOrWhiteSpace(item.OfficialReceiptNumber))
                                    {
                                        c.Item().Text($"OR: {item.OfficialReceiptNumber}").FontSize(5.5f).FontColor("#64748B");
                                    }
                                });

                                // --- Additional Per-Service Sub-Rows (availed on top of the visit) ---
                                for (int sIdx = 0; sIdx < additionalSubRows.Count; sIdx++)
                                {
                                    var sub = additionalSubRows[sIdx];
                                    bool isLastSub = sIdx == additionalSubRows.Count - 1;

                                    IContainer SubGroupedEmptyCell(IContainer c) => c
                                        .Background(rowBg)
                                        .BorderBottom(isLastSub ? 0.65f : 0f)
                                        .BorderColor("#CBD5E1")
                                        .PaddingVertical(2f)
                                        .PaddingHorizontal(3f);

                                    IContainer SubServiceCell(IContainer c) => c
                                        .Background(rowBg)
                                        .BorderBottom(isLastSub ? 0.65f : 0.35f)
                                        .BorderColor(isLastSub ? "#CBD5E1" : "#E2E8F0")
                                        .PaddingVertical(2.5f)
                                        .PaddingHorizontal(3f);

                                    // 1-3. Grouped parent columns left blank on sub-rows
                                    SubGroupedEmptyCell(table.Cell());
                                    SubGroupedEmptyCell(table.Cell());
                                    SubGroupedEmptyCell(table.Cell());

                                    // 4. Additional Service Availed
                                    SubServiceCell(table.Cell()).Column(c =>
                                    {
                                        c.Item().Text($"↳ {sub.ServiceName}").FontSize(6.5f).SemiBold().FontColor("#0D6963");
                                        if (!string.IsNullOrWhiteSpace(sub.ServiceItemName) &&
                                            !sub.ServiceItemName.Equals(sub.ServiceName, StringComparison.OrdinalIgnoreCase))
                                        {
                                            c.Item().Text(sub.ServiceItemName).FontSize(6f).Bold().FontColor("#0F172A");
                                        }
                                        if (sub.ServiceFee > 0m)
                                        {
                                            c.Item().Text($"₱{sub.ServiceFee:N2}").FontSize(5.8f).SemiBold().FontColor("#0369A1");
                                        }
                                        if (!string.IsNullOrWhiteSpace(sub.ReferenceNumber))
                                        {
                                            c.Item().Text(sub.ReferenceNumber).FontSize(5.8f).SemiBold().FontColor("#475569");
                                        }
                                        if (sub.ServiceTime.HasValue)
                                        {
                                            c.Item().Text(sub.ServiceTime.Value.ToString("HH:mm")).FontSize(5.8f).FontColor("#64748B");
                                        }
                                    });

                                    // 5. Providing Staff for this Service
                                    SubServiceCell(table.Cell()).Column(c =>
                                    {
                                        bool hasDoc = !string.IsNullOrWhiteSpace(sub.AttendingDoctor);
                                        bool hasNurse = !string.IsNullOrWhiteSpace(sub.AttendingNurse);
                                        if (hasDoc)
                                        {
                                            c.Item().Text($"MD: {sub.AttendingDoctor}").FontSize(6f).SemiBold().FontColor("#1E293B");
                                        }
                                        if (hasNurse)
                                        {
                                            c.Item().Text($"RN: {sub.AttendingNurse}").FontSize(6f).FontColor("#475569");
                                        }
                                        if (!hasDoc && !hasNurse)
                                        {
                                            c.Item().Text("—").FontSize(6f).FontColor("#94A3B8");
                                        }
                                    });

                                    // 6-7. Triage & Doctor Dx strictly blank on auxiliary service sub-rows
                                    SubServiceCell(table.Cell());
                                    SubServiceCell(table.Cell());

                                    // 8. Service Details & Outcome
                                    SubServiceCell(table.Cell()).Column(c =>
                                    {
                                        var cleanSubDetails = MarkdownTextHelper.ToSingleLinePlainText(sub.ServiceDetails);
                                        if (!string.IsNullOrWhiteSpace(cleanSubDetails))
                                        {
                                            c.Item().Text(cleanSubDetails).FontSize(6f).SemiBold().FontColor("#1E293B");
                                        }
                                        var cleanSubDisposition = MarkdownTextHelper.ToSingleLinePlainText(sub.Disposition);
                                        if (!string.IsNullOrWhiteSpace(cleanSubDisposition))
                                        {
                                            c.Item().Text(cleanSubDisposition).FontSize(5.8f).FontColor("#475569");
                                        }
                                    });

                                    // 9. Grouped billing left blank on sub-rows
                                    SubGroupedEmptyCell(table.Cell());
                                }
                            }
                        }
                    });

                    if (report.DispensingLedger is { Count: > 0 })
                    {
                        ComposeSectionTitle(col, $"UNIFIED CLINIC MEDICINE & SUPPLY DISPENSING LEDGER ({report.DispensingLedger.Count} ENTRIES)", primaryColor);
                        col.Item().Table(dTable =>
                        {
                            dTable.ColumnsDefinition(columns =>
                            {
                                columns.ConstantColumn(58);   // Time / Ticket
                                columns.RelativeColumn(1.8f); // Patient
                                columns.RelativeColumn(1.6f); // Source & Visit
                                columns.RelativeColumn(2.4f); // Item &Qty
                                columns.RelativeColumn(1.4f); // ROS
                                columns.RelativeColumn(2.2f); // Directions
                                columns.RelativeColumn(1.6f); // Staff / Review
                            });

                            dTable.Header(h =>
                            {
                                TableHeaderCell(h.Cell(), "TIME / TICKET");
                                TableHeaderCell(h.Cell(), "PATIENT");
                                TableHeaderCell(h.Cell(), "SOURCE");
                                TableHeaderCell(h.Cell(), "DISPENSED ITEM & QTY");
                                TableHeaderCell(h.Cell(), "ROS CATEGORY");
                                TableHeaderCell(h.Cell(), "INSTRUCTIONS");
                                TableHeaderCell(h.Cell(), "STAFF / MD REVIEW");
                            });

                            int dIdx = 0;
                            foreach (var dEntry in report.DispensingLedger)
                            {
                                var dBg = (dIdx++ % 2 == 1) ? "#F8FAFC" : "#FFFFFF";
                                IContainer DCell(IContainer c) => c.Background(dBg).BorderBottom(0.5f).BorderColor("#E2E8F0").PaddingVertical(2.5f).PaddingHorizontal(3f);

                                DCell(dTable.Cell()).Text($"{dEntry.DispensedAt:HH:mm} • {dEntry.QueueNumber}").FontSize(6f).SemiBold().FontColor("#0F172A");
                                DCell(dTable.Cell()).Text(dEntry.PatientName).FontSize(6.5f).Bold().FontColor("#0F172A");
                                DCell(dTable.Cell()).Text(dEntry.Source).FontSize(6f).FontColor("#334155");
                                DCell(dTable.Cell()).Text($"{dEntry.ItemName}{(!string.IsNullOrWhiteSpace(dEntry.DosageOrSpec) ? " " + dEntry.DosageOrSpec : "")} ({dEntry.QuantityDispensed} {dEntry.FormOrUnit})").FontSize(6.5f).SemiBold().FontColor("#0D6963");
                                DCell(dTable.Cell()).Text(dEntry.RosCategory).FontSize(6f).FontColor("#334155");
                                DCell(dTable.Cell()).Text(MarkdownTextHelper.ToSingleLinePlainTextOrNull(dEntry.DirectionsOrInstructions) ?? "—").FontSize(6f).FontColor("#475569");
                                var revStatus = !dEntry.RequiresDoctorReview
                                    ? null
                                    : (!dEntry.IsReviewedByDoctor
                                        ? "Pending MD"
                                        : (dEntry.InterventionFlagged
                                            ? (dEntry.InterventionResolvedAt.HasValue
                                                ? $"Resolved ({dEntry.ReviewedByDoctorName ?? "MD"})"
                                                : $"Flagged ({dEntry.ReviewedByDoctorName ?? "MD"})")
                                            : $"Reviewed ({dEntry.ReviewedByDoctorName ?? "MD"})"));

                                DCell(dTable.Cell()).Column(rc =>
                                {
                                    var headerLine = revStatus != null
                                        ? $"{dEntry.DispensedByStaffName} • {revStatus}"
                                        : dEntry.DispensedByStaffName;
                                    rc.Item().Text(headerLine).FontSize(6f).FontColor("#334155");

                                    var cleanReviewNotes = MarkdownTextHelper.ToSingleLinePlainTextOrNull(dEntry.DoctorReviewNotes);
                                    if (!string.IsNullOrWhiteSpace(cleanReviewNotes))
                                    {
                                        rc.Item().Text($"Note: {cleanReviewNotes}")
                                            .FontSize(5.5f).Italic().FontColor("#475569");
                                    }

                                    var cleanResolutionNotes = MarkdownTextHelper.ToSingleLinePlainTextOrNull(dEntry.InterventionResolutionNotes);
                                    if (!string.IsNullOrWhiteSpace(cleanResolutionNotes))
                                    {
                                        rc.Item().Text($"Resolved: {cleanResolutionNotes}")
                                            .FontSize(5.5f).FontColor("#0F766E");
                                    }
                                });
                            }
                        });
                    }

                    // Statutory Attestation Note
                    col.Item().PaddingTop(6).Text("This official outpatient clinic census report is an authentic record of clinical encounters maintained pursuant to DOH Administrative Orders and statutory regulations. All patient entries reflect recorded triage, physician encounters, diagnoses, procedures, and cashier collections.")
                        .FontSize(6.5f).Italic().FontColor("#64748B");

                    // Sign-off
                    ComposeSignOffBlock(col, preparedBy, preparedTitle, approverName, approverTitle);
                });

                page.Footer().Component(new DocumentFooterComponent(config, qrBytes, digest));
            });
        });

        return doc.GeneratePdf();
    }

    public byte[] GenerateVitalsFlowsheetPdf(
        PatientChartDto chart,
        FacilitySettings settings,
        VitalsFlowsheetPdfOptions? options = null,
        string? preparedByName = null)
    {
        var config = MapToReportTenantConfig(settings);
        var primaryColor = config.GetSafePrimaryColorHex();

        var issuedAt = DateTime.UtcNow;
        var model = VitalsFlowsheetReportBuilder.Build(chart, options, issuedAt);
        var isComprehensive = model.Options.IsComprehensiveSummary;
        var docTitle = isComprehensive
            ? "COMPREHENSIVE VITALS & PHYSICAL EXAM SUMMARY"
            : "CLINICAL VITALS FLOWSHEET";

        var docCodePrefix = isComprehensive ? "VPE" : "VFL";
        var docNumber = $"{docCodePrefix}-{(string.IsNullOrWhiteSpace(model.PatientCode) ? chart.PatientId.ToString("N")[..8].ToUpperInvariant() : model.PatientCode)}-{issuedAt:yyyyMMdd}";
        var (preparedBy, preparedTitle, approverName, approverTitle) = ResolveReportSignatories(
            settings,
            "VitalsFlowsheet",
            "Attending Physician / Clinician",
            "Medical Records / Nursing Verification",
            preparedByName);

        var canonicalTenantId = DocumentAttestationPayloadBuilder.ResolveCanonicalTenantId(settings.TenantId, settings);
        var digest = _securityService.ComputeDocumentDigest(
            canonicalTenantId,
            isComprehensive ? "VITALS-PE-SUMMARY" : "VITALS-FLOWSHEET",
            docNumber,
            chart.PatientId,
            preparedBy,
            issuedAt);

        var verifyUrl = _securityService.GenerateVerificationUrl(
            _verificationBaseUrl,
            isComprehensive ? "vitals-summary" : "vitals-flowsheet",
            docNumber,
            digest);

        var qrBytes = _qrCodeService.GenerateQrCodePng(verifyUrl, 4);

        var generatedDisplay = ClinicTimeZoneResolver.FormatDateTime(
            issuedAt,
            config.TimeZoneId,
            config.DateFormat,
            config.TimeFormat);

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                var pageSize = config.PaperSize switch
                {
                    DocumentPaperSize.A4 => PageSizes.A4,
                    DocumentPaperSize.A5 => PageSizes.A5,
                    _ => PageSizes.Letter
                };
                page.Size(pageSize.Landscape());

                page.Margin(config.PageMarginMm, Unit.Millimetre);
                page.DefaultTextStyle(x => x.FontFamily("Geist").FontSize(7.5f).FontColor("#1F2937"));

                page.Header().Component(new TenantLetterheadComponent(config));

                page.Content().PaddingTop(4).Column(col =>
                {
                    var periStatsLabel = model.Options.IncludePeriProcedural
                        ? "Included"
                        : "Excluded (Baseline Only)";
                    ComposeReportBanner(
                        col,
                        docTitle,
                        primaryColor,
                        $"Window: {model.Options.RangeLabel} • Peri-Procedural in Stats: {periStatsLabel} • Generated: {generatedDisplay} • Prepared By: {preparedBy}");

                    // Patient Demographics Strip
                    col.Item().PaddingTop(5).Row(row =>
                    {
                        var patientSub = !string.IsNullOrWhiteSpace(model.PhilHealthNumber)
                            ? $"PIN: {model.PhilHealthNumber}"
                            : (!string.IsNullOrWhiteSpace(model.BloodType) ? $"Blood Type: {model.BloodType}" : null);
                        ComposeKpiCell(row, "PATIENT NAME", model.PatientName, patientSub);
                        ComposeKpiCell(row, "PATIENT CODE", string.IsNullOrWhiteSpace(model.PatientCode) ? "—" : model.PatientCode!,
                            !string.IsNullOrWhiteSpace(model.BloodType) && !string.IsNullOrWhiteSpace(model.PhilHealthNumber)
                                ? $"Blood Type: {model.BloodType}"
                                : null);
                        ComposeKpiCell(row, "AGE / SEX", $"{model.AgeDisplay} / {model.SexDisplay}");
                        var readingsDisplay = isComprehensive
                            ? $"{model.Readings.Count} ({model.PhysicalExams.Count} PE)"
                            : model.Readings.Count.ToString();
                        ComposeKpiCell(row, "TOTAL READINGS", readingsDisplay, $"Filter: {model.Options.RangeLabel}");
                    });

                    // Automated Clinical Insights
                    if (model.Insights.Count > 0)
                    {
                        ComposeSectionTitle(col, "AUTOMATED CLINICAL INSIGHTS", primaryColor);
                        col.Item().Column(insCol =>
                        {
                            insCol.Spacing(4);
                            for (var i = 0; i < model.Insights.Count; i += 2)
                            {
                                var left = model.Insights[i];
                                var right = (i + 1 < model.Insights.Count) ? model.Insights[i + 1] : null;
                                insCol.Item().ShowEntire().Row(r =>
                                {
                                    r.Spacing(6);
                                    ComposeVitalInsightCard(r.RelativeItem(), left.Severity, left.Title, left.Description);
                                    if (right != null)
                                    {
                                        ComposeVitalInsightCard(r.RelativeItem(), right.Severity, right.Title, right.Description);
                                    }
                                    else
                                    {
                                        r.RelativeItem();
                                    }
                                });
                            }
                        });
                    }

                    // Chronological Vitals Flowsheet Table
                    ComposeSectionTitle(col, "CHRONOLOGICAL VITALS FLOWSHEET", primaryColor);
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.RelativeColumn(1.55f); // 1. Date & Source
                            columns.RelativeColumn(1.35f); // 2. BP / MAP & PP
                            columns.RelativeColumn(0.8f);  // 3. HR
                            columns.RelativeColumn(0.8f);  // 4. RR
                            columns.RelativeColumn(0.75f); // 5. SpO2
                            columns.RelativeColumn(0.85f); // 6. Temp
                            columns.RelativeColumn(0.95f); // 7. Glucose
                            columns.RelativeColumn(1.2f);  // 8. Wt / Ht / BMI
                            columns.RelativeColumn(0.65f); // 9. Pain
                            columns.RelativeColumn(1.25f); // 10. Visual Acuity
                            columns.RelativeColumn(1.65f); // 11. Attribution & Notes
                        });

                        table.Header(h =>
                        {
                            TableHeaderCell(h.Cell(), "DATE & SOURCE");
                            TableHeaderCell(h.Cell(), "BP (mmHg) / MAP & PP");
                            TableHeaderCell(h.Cell(), "HR");
                            TableHeaderCell(h.Cell(), "RR");
                            TableHeaderCell(h.Cell(), "SpO2");
                            TableHeaderCell(h.Cell(), "TEMP");
                            TableHeaderCell(h.Cell(), "GLUCOSE");
                            TableHeaderCell(h.Cell(), "WT / HT / BMI");
                            TableHeaderCell(h.Cell(), "PAIN");
                            TableHeaderCell(h.Cell(), "VISUAL ACUITY");
                            TableHeaderCell(h.Cell(), "ATTRIBUTION & NOTES");
                        });

                        if (model.Readings.Count == 0)
                        {
                            table.Cell().ColumnSpan(11).BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(12).AlignCenter()
                                .Text("No vital sign readings recorded in the selected filter window.")
                                .Italic().FontSize(8f).FontColor("#6B7280");
                        }
                        else
                        {
                            int rowIdx = 0;
                            foreach (var r in model.Readings)
                            {
                                var stripeBg = (rowIdx++ % 2 == 1) ? "#F8FAFC" : "#FFFFFF";
                                IContainer BaseCell(IContainer c, string? overrideBg = null) => c
                                    .Background(overrideBg ?? stripeBg)
                                    .BorderBottom(0.5f)
                                    .BorderColor("#E2E8F0")
                                    .PaddingVertical(3f)
                                    .PaddingHorizontal(3.5f);

                                var recordedFormatted = ClinicTimeZoneResolver.FormatDateTime(
                                    r.RecordedAtUtc,
                                    config.TimeZoneId,
                                    config.DateFormat,
                                    config.TimeFormat);

                                // 1. Date & Source
                                BaseCell(table.Cell()).Column(c =>
                                {
                                    c.Item().Text(recordedFormatted).FontSize(6.5f).Bold().FontColor("#0F172A");
                                    var srcColor = r.IsPeriProcedural ? "#A16207" : primaryColor;
                                    c.Item().PaddingTop(1).Text(r.SourceLabel).FontSize(6f).SemiBold().FontColor(srcColor);
                                    if (!string.IsNullOrWhiteSpace(r.ProcedureName))
                                    {
                                        c.Item().Text(r.ProcedureName).FontSize(5.5f).FontColor("#64748B");
                                    }
                                });

                                // 2. BP / MAP & PP
                                var (bpBg, _, bpFg) = ResolveVitalSeverityPalette(r.BpEval.IsAbnormal ? r.BpEval.Level : null);
                                BaseCell(table.Cell(), r.BpEval.IsAbnormal ? bpBg : null).Column(c =>
                                {
                                    var bpText = (r.SystolicBp.HasValue && r.DiastolicBp.HasValue)
                                        ? $"{r.SystolicBp}/{r.DiastolicBp}"
                                        : "—";
                                    c.Item().Text(bpText).FontSize(7f).Bold().FontColor(r.BpEval.IsAbnormal ? bpFg : "#0F172A");
                                    if (r.BpEval.IsAbnormal)
                                    {
                                        c.Item().Text(r.BpEval.Label).FontSize(5.5f).Bold().FontColor(bpFg);
                                    }
                                    if (r.MeanArterialPressure.HasValue || r.PulsePressure.HasValue)
                                    {
                                        c.Item().Text($"MAP {r.MeanArterialPressure?.ToString() ?? "—"} / PP {r.PulsePressure?.ToString() ?? "—"}")
                                            .FontSize(5.5f).FontColor("#64748B");
                                    }
                                });

                                // 3. HR
                                ComposeVitalMetricCell(
                                    table.Cell(),
                                    r.HeartRateBpm.HasValue ? $"{r.HeartRateBpm} bpm" : "—",
                                    r.HrEval,
                                    stripeBg);

                                // 4. RR
                                ComposeVitalMetricCell(
                                    table.Cell(),
                                    r.RespiratoryRateBreathsPerMin.HasValue ? $"{r.RespiratoryRateBreathsPerMin} cpm" : "—",
                                    r.RrEval,
                                    stripeBg);

                                // 5. SpO2
                                ComposeVitalMetricCell(
                                    table.Cell(),
                                    r.OxygenSaturationPercent.HasValue ? $"{r.OxygenSaturationPercent:0.#}%" : "—",
                                    r.Spo2Eval,
                                    stripeBg);

                                // 6. Temp
                                ComposeVitalMetricCell(
                                    table.Cell(),
                                    r.TemperatureCelsius.HasValue ? $"{r.TemperatureCelsius:0.0} °C" : "—",
                                    r.TempEval,
                                    stripeBg);

                                // 7. Glucose
                                ComposeVitalMetricCell(
                                    table.Cell(),
                                    r.BloodGlucoseMgDl.HasValue ? $"{r.BloodGlucoseMgDl:0.#} mg/dL" : "—",
                                    r.GlucoseEval,
                                    stripeBg);

                                // 8. Wt / Ht / BMI
                                var (bmiBg, _, bmiFg) = ResolveVitalSeverityPalette(r.BmiEval.IsAbnormal ? r.BmiEval.Level : null);
                                BaseCell(table.Cell(), r.BmiEval.IsAbnormal ? bmiBg : null).Column(c =>
                                {
                                    var wtStr = r.WeightKg.HasValue ? $"{r.WeightKg:0.#} kg" : "—";
                                    var htStr = r.HeightCm.HasValue ? $" / {r.HeightCm:0.#} cm" : "";
                                    c.Item().Text($"{wtStr}{htStr}").FontSize(6.5f).FontColor("#0F172A");
                                    if (r.Bmi.HasValue)
                                    {
                                        c.Item().Text($"BMI {r.Bmi:0.0}").FontSize(6f).SemiBold()
                                            .FontColor(r.BmiEval.IsAbnormal ? bmiFg : "#475569");
                                    }
                                    if (r.BmiEval.IsAbnormal)
                                    {
                                        c.Item().Text(r.BmiEval.Label).FontSize(5.5f).Bold().FontColor(bmiFg);
                                    }
                                });

                                // 9. Pain
                                ComposeVitalMetricCell(
                                    table.Cell(),
                                    r.PainScore.HasValue ? $"{r.PainScore}/10" : "—",
                                    r.PainEval,
                                    stripeBg);

                                // 10. Visual Acuity
                                BaseCell(table.Cell()).Text(r.VisualAcuitySummary)
                                    .FontSize(6f).FontColor("#334155");

                                // 11. Attribution & Notes
                                BaseCell(table.Cell()).Column(c =>
                                {
                                    if (!string.IsNullOrWhiteSpace(r.RecordedBy))
                                    {
                                        c.Item().Text(r.RecordedBy).FontSize(6.5f).Bold().FontColor("#0F172A");
                                    }
                                    var cleanCc = MarkdownTextHelper.ToSingleLinePlainTextOrNull(r.ChiefComplaint);
                                    if (!string.IsNullOrWhiteSpace(cleanCc))
                                    {
                                        c.Item().Text($"CC: {cleanCc}").FontSize(6f).FontColor("#334155");
                                    }
                                    var cleanNotes = MarkdownTextHelper.ToSingleLinePlainTextOrNull(r.Notes);
                                    if (!string.IsNullOrWhiteSpace(cleanNotes))
                                    {
                                        c.Item().Text(cleanNotes).FontSize(5.5f).FontColor("#64748B");
                                    }
                                    if (string.IsNullOrWhiteSpace(r.RecordedBy) &&
                                        string.IsNullOrWhiteSpace(cleanCc) &&
                                        string.IsNullOrWhiteSpace(cleanNotes))
                                    {
                                        c.Item().Text("—").FontSize(6f).FontColor("#94A3B8");
                                    }
                                });
                            }
                        }
                    });

                    // Comprehensive Mode: Physical Examination Longitudinal Summary
                    if (isComprehensive)
                    {
                        if (model.Readings.Count > 0)
                        {
                            col.Item().PageBreak();
                        }

                        ComposeSectionTitle(col, "PHYSICAL EXAMINATION LONGITUDINAL SUMMARY", primaryColor);

                        if (model.PhysicalExamInsights.Count > 0)
                        {
                            col.Item().PaddingBottom(4).Column(peInsCol =>
                            {
                                peInsCol.Spacing(4);
                                for (var i = 0; i < model.PhysicalExamInsights.Count; i += 2)
                                {
                                    var left = model.PhysicalExamInsights[i];
                                    var right = (i + 1 < model.PhysicalExamInsights.Count) ? model.PhysicalExamInsights[i + 1] : null;
                                    peInsCol.Item().ShowEntire().Row(r =>
                                    {
                                        r.Spacing(6);
                                        var leftSev = left.Kind is "persistent" or "new" ? "warning" : "routine";
                                        ComposeVitalInsightCard(r.RelativeItem(), leftSev, $"{left.Kind.ToUpperInvariant()}: {left.Title}", left.Description);
                                        if (right != null)
                                        {
                                            var rightSev = right.Kind is "persistent" or "new" ? "warning" : "routine";
                                            ComposeVitalInsightCard(r.RelativeItem(), rightSev, $"{right.Kind.ToUpperInvariant()}: {right.Title}", right.Description);
                                        }
                                        else
                                        {
                                            r.RelativeItem();
                                        }
                                    });
                                }
                            });
                        }

                        col.Item().Table(peTable =>
                        {
                            peTable.ColumnsDefinition(columns =>
                            {
                                columns.ConstantColumn(72);    // Exam Date
                                columns.RelativeColumn(1.25f); // Examiner / Source
                                columns.RelativeColumn(1.45f); // General Survey
                                columns.ConstantColumn(52);    // Abnormal
                                columns.RelativeColumn(4.2f);  // Organ-System Findings
                            });

                            peTable.Header(h =>
                            {
                                TableHeaderCell(h.Cell(), "EXAM DATE");
                                TableHeaderCell(h.Cell(), "EXAMINER / SOURCE");
                                TableHeaderCell(h.Cell(), "GENERAL SURVEY");
                                TableHeaderCell(h.Cell(), "ABNORMAL", alignRight: true);
                                TableHeaderCell(h.Cell(), "ORGAN-SYSTEM FINDINGS");
                            });

                            if (model.PhysicalExams.Count == 0)
                            {
                                peTable.Cell().ColumnSpan(5).BorderBottom(0.5f).BorderColor("#E2E8F0").Padding(12).AlignCenter()
                                    .Text("No physical examination records documented.")
                                    .Italic().FontSize(8f).FontColor("#6B7280");
                            }
                            else
                            {
                                int peIdx = 0;
                                foreach (var ex in model.PhysicalExams)
                                {
                                    var peBg = (peIdx++ % 2 == 1) ? "#F8FAFC" : "#FFFFFF";
                                    IContainer PeCell(IContainer c) => c
                                        .Background(peBg)
                                        .BorderBottom(0.5f)
                                        .BorderColor("#E2E8F0")
                                        .PaddingVertical(3.5f)
                                        .PaddingHorizontal(4f);

                                    var tz = ClinicTimeZoneResolver.ResolveTimeZone(config.TimeZoneId);
                                    var localExamDate = TimeZoneInfo.ConvertTimeFromUtc(ex.ExamDateUtc, tz);
                                    var examDateStr = ClinicTimeZoneResolver.FormatDate(localExamDate, config.DateFormat);

                                    PeCell(peTable.Cell()).Text(examDateStr).FontSize(6.5f).Bold().FontColor("#0F172A");

                                    PeCell(peTable.Cell()).Column(c =>
                                    {
                                        c.Item().Text(ex.ExaminerName).FontSize(6.5f).SemiBold().FontColor("#0F172A");
                                        c.Item().Text(ex.SourceLabel).FontSize(5.5f).FontColor("#64748B");
                                    });

                                    PeCell(peTable.Cell()).Column(c =>
                                    {
                                        c.Item().Text(ex.GeneralSurveyLabel)
                                            .FontSize(6.5f)
                                            .SemiBold()
                                            .FontColor(ex.GeneralSurveyIsNormal ? "#0F766E" : "#A16207");
                                        var cleanRem = MarkdownTextHelper.ToSingleLinePlainTextOrNull(ex.GeneralSurveyRemarks);
                                        if (!string.IsNullOrWhiteSpace(cleanRem))
                                        {
                                            c.Item().Text(cleanRem).FontSize(5.5f).FontColor("#64748B");
                                        }
                                    });

                                    PeCell(peTable.Cell()).AlignRight().Text(ex.AbnormalCount.ToString())
                                        .FontSize(7f)
                                        .Bold()
                                        .FontColor(ex.AbnormalCount > 0 ? "#B45309" : "#0F766E");

                                    PeCell(peTable.Cell()).Column(c =>
                                    {
                                        if (ex.Systems.Count == 0)
                                        {
                                            c.Item().Text("No organ systems documented").FontSize(6f).Italic().FontColor("#64748B");
                                        }
                                        else
                                        {
                                            c.Item().Text(t =>
                                            {
                                                t.DefaultTextStyle(s => s.FontSize(6.5f).LineHeight(1.3f));
                                                for (var sIdx = 0; sIdx < ex.Systems.Count; sIdx++)
                                                {
                                                    var sys = ex.Systems[sIdx];
                                                    if (sIdx > 0) t.Span("  •  ").FontColor("#94A3B8");
                                                    var color = sys.IsNormal ? "#1F2937" : "#B45309";
                                                    t.Span($"{sys.Label}: ").Bold().FontColor(color);
                                                    t.Span(sys.Summary).FontColor(sys.IsNormal ? "#334155" : "#92400E");
                                                }
                                            });
                                        }
                                    });
                                }
                            }
                        });
                    }

                    // Compliance Note
                    col.Item().PaddingTop(6)
                        .Text("CONFIDENTIAL CLINICAL RECORD — This longitudinal vitals and clinical examination record is generated directly from the verified Clinic EZ Electronic Health Record for clinical review, chart filing, and referral handoff.")
                        .FontSize(6.5f).Italic().FontColor("#64748B");

                    // Sign-off Block
                    ComposeSignOffBlock(col, preparedBy, preparedTitle, approverName, approverTitle);
                });

                page.Footer().Component(new DocumentFooterComponent(config, qrBytes, digest));
            });
        });

        return doc.GeneratePdf();
    }

    private static (string Bg, string Border, string Fg) ResolveVitalSeverityPalette(string? severity) =>
        (severity?.ToLowerInvariant()) switch
        {
            "emergency" => ("#FEF2F2", "#FECACA", "#B91C1C"),
            "urgent" => ("#FFF7ED", "#FED7AA", "#C2410C"),
            "warning" => ("#FEFCE8", "#FDE68A", "#A16207"),
            "routine" => ("#F0FDFA", "#99F6E4", "#0F766E"),
            _ => ("#EFF6FF", "#BFDBFE", "#1D4ED8")
        };

    private static void ComposeVitalInsightCard(IContainer container, string severity, string title, string description)
    {
        var (bg, border, fg) = ResolveVitalSeverityPalette(severity);
        container
            .Border(0.75f)
            .BorderColor(border)
            .Background(bg)
            .PaddingVertical(4f)
            .PaddingHorizontal(6f)
            .Column(c =>
            {
                c.Item().Text(t =>
                {
                    t.Span($"[{severity.ToUpperInvariant()}] ").FontSize(6.5f).Bold().FontColor(fg);
                    t.Span(title).FontSize(7f).Bold().FontColor("#0F172A");
                });
                c.Item().PaddingTop(1).Text(description).FontSize(6.5f).FontColor("#334155");
            });
    }

    private static void ComposeVitalMetricCell(
        IContainer cell,
        string valueText,
        VitalEvaluationSummary eval,
        string stripeBg)
    {
        var (bg, _, fg) = ResolveVitalSeverityPalette(eval.IsAbnormal ? eval.Level : null);
        cell
            .Background(eval.IsAbnormal ? bg : stripeBg)
            .BorderBottom(0.5f)
            .BorderColor("#E2E8F0")
            .PaddingVertical(3f)
            .PaddingHorizontal(3.5f)
            .Column(c =>
            {
                c.Item().Text(valueText).FontSize(7f).Bold().FontColor(eval.IsAbnormal ? fg : "#0F172A");
                if (eval.IsAbnormal)
                {
                    c.Item().Text(eval.Label).FontSize(5.5f).Bold().FontColor(fg);
                }
            });
    }

    // ==========================================
    // REPORT STYLING & COMPONENT HELPERS
    // ==========================================

    private static void ComposeReportBanner(ColumnDescriptor col, string title, string primaryColor, string metaLine)
    {
        col.Item().AlignCenter().Column(c =>
        {
            c.Item().Text(title).FontSize(13).Bold().FontColor(primaryColor);
            c.Item().PaddingTop(2).Text(metaLine).FontSize(7.5f).SemiBold().FontColor("#6B7280");
        });
    }

    private static void ComposeSectionTitle(ColumnDescriptor col, string title, string primaryColor)
    {
        col.Item().PaddingTop(7).PaddingBottom(2).Row(row =>
        {
            row.ConstantItem(3).Height(11).Background(primaryColor);
            row.RelativeItem().PaddingLeft(5).Text(title).FontSize(8.5f).Bold().FontColor("#1E293B");
        });
    }

    private static void ComposeKpiCell(RowDescriptor row, string label, string value, string? subtext = null)
    {
        row.RelativeItem().Border(1).BorderColor("#E2E8F0").Background("#F8FAFC").Padding(4).Column(c =>
        {
            c.Item().Text(label).FontSize(6.5f).SemiBold().FontColor("#64748B");
            c.Item().PaddingTop(1).Text(value).FontSize(10.5f).Bold().FontColor("#0F172A");
            if (!string.IsNullOrWhiteSpace(subtext))
            {
                c.Item().Text(subtext).FontSize(6f).FontColor("#94A3B8");
            }
        });
    }

    private static (string PreparedBy, string PreparedTitle, string ApproverName, string ApproverTitle) ResolveReportSignatories(
        FacilitySettings settings,
        string reportKey,
        string defaultPreparedTitle,
        string defaultApproverTitle,
        string? preparedByName)
    {
        var preparedBy = !string.IsNullOrWhiteSpace(preparedByName) ? preparedByName : "SYSTEM-AUDIT";
        var preparedTitle = defaultPreparedTitle;
        var approverName = !string.IsNullOrWhiteSpace(settings.DefaultApproverName) ? settings.DefaultApproverName : "Authorized Signatory";
        var approverTitle = !string.IsNullOrWhiteSpace(settings.DefaultApproverTitle) ? settings.DefaultApproverTitle : defaultApproverTitle;

        if (!string.IsNullOrWhiteSpace(settings.DocumentSignatoriesJson))
        {
            try
            {
                var dict = System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, DocumentSignatoryConfig>>(
                    settings.DocumentSignatoriesJson,
                    new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true });

                if (dict != null && dict.TryGetValue(reportKey, out var overrideConfig) && overrideConfig != null)
                {
                    if (!string.IsNullOrWhiteSpace(overrideConfig.PreparedByTitle))
                        preparedTitle = overrideConfig.PreparedByTitle;
                    if (!string.IsNullOrWhiteSpace(overrideConfig.ApproverName))
                        approverName = overrideConfig.ApproverName;
                    if (!string.IsNullOrWhiteSpace(overrideConfig.ApproverTitle))
                        approverTitle = overrideConfig.ApproverTitle;
                }
            }
            catch
            {
                // Fallback gracefully on parsing errors
            }
        }

        return (preparedBy, preparedTitle, approverName, approverTitle);
    }

    private static void ComposeSignOffBlock(
        ColumnDescriptor col,
        string preparedBy,
        string preparedTitle,
        string approverName,
        string approverTitle)
    {
        col.SignatoryDual(new DualSignatoryModel
        {
            ColumnGap = 30,
            Left = new SignatoryParty
            {
                Label = "PREPARED BY:",
                Name = preparedBy,
                Title = preparedTitle,
                SignatureSpaceHeight = 18
            },
            Right = new SignatoryParty
            {
                Label = "NOTED / APPROVED BY:",
                Name = approverName,
                Title = approverTitle,
                SignatureSpaceHeight = 18
            }
        });
    }

    private static void TableHeaderCell(IContainer cell, string text, bool alignRight = false)
    {
        var c = cell.Background("#F1F5F9").BorderBottom(1).BorderColor("#CBD5E1").PaddingVertical(3.5f).PaddingHorizontal(4);
        if (alignRight)
            c.AlignRight().Text(text).FontSize(7.5f).Bold().FontColor("#334155");
        else
            c.Text(text).FontSize(7.5f).Bold().FontColor("#334155");
    }

    private static void TableDataCell(IContainer cell, string text, bool alignRight = false, bool bold = false, string fontColor = "#1F2937")
    {
        var c = cell.BorderBottom(0.5f).BorderColor("#E2E8F0").PaddingVertical(3f).PaddingHorizontal(4);
        if (alignRight)
        {
            var t = c.AlignRight().Text(text).FontSize(7.5f).FontColor(fontColor);
            if (bold) t.Bold();
        }
        else
        {
            var t = c.Text(text).FontSize(7.5f).FontColor(fontColor);
            if (bold) t.Bold();
        }
    }

    // The default every clinic row was created with; a clinic still on it has not chosen its own accent.
    private const string LegacyDefaultAccent = "#0284C7";

    /// <summary>
    /// Accent precedence: the clinic's dedicated Document Accent Color (LetterheadAccentColorHex),
    /// then the clinic's workstation brand color (PrimaryColorHex), then the workspace brand accent,
    /// then the product default.
    /// Reads the cached workspace profile only (no network), so printing never waits on the portal.
    /// </summary>
    private string ResolveAccent(FacilitySettings settings)
    {
        if (!string.IsNullOrWhiteSpace(settings.LetterheadAccentColorHex))
        {
            return settings.LetterheadAccentColorHex;
        }

        var workspaceAccent = _workspaceProfiles?.TryGetCached(settings.TenantId.ToString())?.AccentColorHex;
        return WorkspaceBrand.ResolveAccent(settings.PrimaryColorHex, workspaceAccent, LegacyDefaultAccent);
    }

    private TenantPrintoutConfig MapToReportTenantConfig(FacilitySettings settings)
    {
        var config = MapToTenantConfig(settings);
        if (string.IsNullOrWhiteSpace(settings.LetterheadFooter))
        {
            config.CustomDisclaimerText = "Official Clinic EZ Electronic Report. Valid Philippine medical & financial document issued in compliance with RA 8792 & RA 10173.";
        }
        return config;
    }

    private TenantPrintoutConfig MapToTenantConfig(FacilitySettings settings)
    {
        var workspaceProfile = _workspaceProfiles?.TryGetCached(settings.TenantId.ToString());
        var logoSource = !string.IsNullOrWhiteSpace(settings.PrimaryLogoUrl)
            ? settings.PrimaryLogoUrl
            : workspaceProfile?.LogoUrl;
        return new TenantPrintoutConfig
        {
            FacilityName = settings.LetterheadHeader ?? settings.ClinicName,
            FacilitySubHeader = settings.LetterheadSubHeader ?? "Accredited Outpatient Medical Facility",
            PhysicalAddress = settings.LetterheadAddress ?? "Philippines",
            ContactNumbers = settings.LetterheadContact,
            TaxIdentificationNumber = settings.TaxIdentificationNumber,
            DohLicenseToOperate = settings.LetterheadDohLto,
            PhilHealthAccreditationNumber = settings.AccreditationNumber,
            PrimaryColorHex = ResolveAccent(settings),
            PrimaryLogoBytes = ImageDecoderHelper.TryDecodeOrFetch(logoSource, _remoteLogoFetcher),
            PaperSize = settings.PaperSize?.ToLowerInvariant() switch
            {
                "a4" => DocumentPaperSize.A4,
                "a5" => DocumentPaperSize.A5,
                _ => DocumentPaperSize.Letter
            },
            TimeZoneId = ClinicEz.Clinic.Application.Common.Helpers.ClinicTimeZoneResolver.ResolveEffectiveTimeZoneId(settings, workspaceProfile),
            DateFormat = ClinicEz.Clinic.Application.Common.Helpers.ClinicTimeZoneResolver.ResolveEffectiveDateFormat(settings, workspaceProfile),
            TimeFormat = ClinicEz.Clinic.Application.Common.Helpers.ClinicTimeZoneResolver.ResolveEffectiveTimeFormat(settings),
            CustomDisclaimerText = settings.LetterheadFooter ?? "Valid Philippine Clinical Document. Digitally certified via Clinic EZ in compliance with RA 8792 & RA 10173."
        };
    }

    private static void RenderDoctorSignatureStamp(
        ColumnDescriptor col,
        string doctorName,
        string titleOrSpecialty,
        string? prcLicense,
        string? ptrNumber,
        string? s2License,
        byte[]? signatureBytes,
        SignatureMode mode,
        string digitalSealBadgeText)
    {
        col.SignatoryClinician(new ClinicianSignatoryModel
        {
            DoctorName = doctorName,
            TitleOrSpecialty = titleOrSpecialty,
            PrcLicense = prcLicense,
            PtrNumber = ptrNumber,
            S2License = s2License,
            SignatureBytes = signatureBytes,
            Mode = mode,
            DigitalSealBadgeText = digitalSealBadgeText
        });
    }
}
