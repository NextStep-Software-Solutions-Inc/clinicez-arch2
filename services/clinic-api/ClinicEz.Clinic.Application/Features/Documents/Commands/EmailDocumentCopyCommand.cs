using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Documents.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Documents.Configuration;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interoperability;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

namespace ClinicEz.Clinic.Application.Features.Documents.Commands;

public sealed record EmailDocumentCopyCommand(
    EmailDocumentKind DocumentKind,
    Guid DocumentId,
    bool? WetSignature = null,
    string? IdempotencyKey = null) : IRequest<EmailDocumentsResponseDto>;

public sealed class EmailDocumentCopyCommandValidator : AbstractValidator<EmailDocumentCopyCommand>
{
    public EmailDocumentCopyCommandValidator()
    {
        RuleFor(x => x.DocumentId).NotEmpty();
        RuleFor(x => x.DocumentKind).IsInEnum();
        RuleFor(x => x.IdempotencyKey).MaximumLength(128).When(x => x.IdempotencyKey != null);
    }
}

public sealed class EmailDocumentCopyCommandHandler
    : IRequestHandler<EmailDocumentCopyCommand, EmailDocumentsResponseDto>
{
    private readonly IRepository<ConsultationEncounter> _encounterRepo;
    private readonly IRepository<MedicalCertificate> _medCertRepo;
    private readonly IRepository<ReferralLetter> _referralRepo;
    private readonly IRepository<LabOrder> _labOrderRepo;
    private readonly IRepository<LabResult> _labResultRepo;
    private readonly IRepository<Patient> _patientRepo;
    private readonly IRepository<StaffMember> _staffRepo;
    private readonly IRepository<FacilitySettings> _settingsRepo;
    private readonly IClinicDocumentPdfService _pdfService;
    private readonly IUploadGrantService _uploadGrants;
    private readonly ILabResultFileStore _labFiles;
    private readonly IPatientDocumentEmailService _emailService;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IConfiguration? _configuration;
    private readonly IPatientDocumentPublisher? _documents;
    private readonly IClinicIdentityProvider? _clinicIdentity;

    public EmailDocumentCopyCommandHandler(
        IRepository<ConsultationEncounter> encounterRepo,
        IRepository<MedicalCertificate> medCertRepo,
        IRepository<ReferralLetter> referralRepo,
        IRepository<LabOrder> labOrderRepo,
        IRepository<LabResult> labResultRepo,
        IRepository<Patient> patientRepo,
        IRepository<StaffMember> staffRepo,
        IRepository<FacilitySettings> settingsRepo,
        IClinicDocumentPdfService pdfService,
        IUploadGrantService uploadGrants,
        ILabResultFileStore labFiles,
        IPatientDocumentEmailService emailService,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork,
        IConfiguration? configuration = null,
        IPatientDocumentPublisher? documents = null,
        IClinicIdentityProvider? clinicIdentity = null)
    {
        _encounterRepo = encounterRepo;
        _medCertRepo = medCertRepo;
        _referralRepo = referralRepo;
        _labOrderRepo = labOrderRepo;
        _labResultRepo = labResultRepo;
        _patientRepo = patientRepo;
        _staffRepo = staffRepo;
        _settingsRepo = settingsRepo;
        _pdfService = pdfService;
        _uploadGrants = uploadGrants;
        _labFiles = labFiles;
        _emailService = emailService;
        _clinicContext = clinicContext;
        _unitOfWork = unitOfWork;
        _configuration = configuration;
        _documents = documents;
        _clinicIdentity = clinicIdentity;
    }

    public async Task<EmailDocumentsResponseDto> Handle(
        EmailDocumentCopyCommand request,
        CancellationToken cancellationToken)
    {
        return request.DocumentKind switch
        {
            EmailDocumentKind.Prescription => await SendPrescriptionAsync(request, cancellationToken),
            EmailDocumentKind.MedicalCertificate => await SendMedicalCertificateAsync(request, cancellationToken),
            EmailDocumentKind.ReferralLetter => await SendReferralLetterAsync(request, cancellationToken),
            EmailDocumentKind.LabRequisition => await SendLabRequisitionAsync(request, cancellationToken),
            EmailDocumentKind.LabReport => await SendLabReportAsync(request, cancellationToken),
            _ => throw new BadRequestException($"Unsupported document kind '{request.DocumentKind}'.")
        };
    }

    private async Task<EmailDocumentsResponseDto> SendPrescriptionAsync(
        EmailDocumentCopyCommand request,
        CancellationToken ct)
    {
        var encounter = await _encounterRepo.Query(e => e.Id == request.DocumentId)
            .Include(e => e.Prescriptions)
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException($"Consultation encounter '{request.DocumentId}' was not found.");

        if (!encounter.IsSigned)
        {
            throw new BadRequestException("Prescription is pending physician sign-off and cannot be emailed until the consultation encounter is signed.");
        }

        if (encounter.Prescriptions.Count == 0)
        {
            throw new BadRequestException("This consultation encounter has no prescribed medications to email.");
        }

        var (patient, recipientEmail) = await LoadPatientWithValidEmailAsync(encounter.PatientId, includeAllergies: true, ct);
        var settings = await LoadSettingsAsync(encounter.TenantId, encounter.ClinicId, ct);
        var doctor = await _staffRepo.Query(s => s.Id == encounter.DoctorId).FirstOrDefaultAsync(ct);

        var slip = PatientDocumentEmailBuilder.BuildPrescriptionSlip(
            encounter, patient, doctor, settings, _configuration, out var encounterUpdated);
        if (encounterUpdated)
        {
            _encounterRepo.Update(encounter);
        }

        var hasControlledDrugs = encounter.Prescriptions.Any(p => p.IsDangerousDrug);
        var warnings = hasControlledDrugs ? new List<string> { PatientDocumentEmailBuilder.ControlledDrugWarning } : null;
        var sigMode = PatientDocumentEmailBuilder.ResolveSignatureMode(request.WetSignature, doctor, forceWet: hasControlledDrugs);
        var pdfBytes = _pdfService.GeneratePrescriptionPdf(slip, settings, doctor: doctor, signatureMode: sigMode);

        var attachment = new PatientDocumentAttachment(
            "Prescription",
            encounter.Id,
            slip.PrescriptionNumber,
            $"Prescription-{slip.PrescriptionNumber}.pdf",
            "application/pdf",
            pdfBytes);

        return await EnqueueAndCommitAsync(
            encounter.TenantId,
            encounter.ClinicId,
            settings,
            patient,
            encounter.PatientName,
            recipientEmail,
            encounter.SignedAt ?? encounter.EncounterDate,
            $"Your Electronic Prescription from {settings.ClinicName}",
            $"Prescription {slip.PrescriptionNumber}",
            "Prescription",
            encounter.Id,
            attachment,
            hasControlledDrugs ? PatientDocumentEmailBuilder.ControlledDrugWarning : null,
            warnings,
            request.IdempotencyKey,
            ct);
    }

    private async Task<EmailDocumentsResponseDto> SendMedicalCertificateAsync(
        EmailDocumentCopyCommand request,
        CancellationToken ct)
    {
        var cert = await _medCertRepo.GetByIdAsync(request.DocumentId, ct)
            ?? throw new NotFoundException($"Medical certificate '{request.DocumentId}' was not found.");

        if (!cert.IsSigned)
        {
            throw new BadRequestException("Medical certificate is pending consultation sign-off and cannot be emailed until signed.");
        }

        var (patient, recipientEmail) = await LoadPatientWithValidEmailAsync(cert.PatientId, includeAllergies: false, ct);
        var settings = await LoadSettingsAsync(cert.TenantId, cert.ClinicId, ct);
        var doctor = await _staffRepo.Query(s => s.Id == cert.DoctorId).FirstOrDefaultAsync(ct);
        var sigMode = PatientDocumentEmailBuilder.ResolveSignatureMode(request.WetSignature, doctor)
            ?? SignatureMode.ESignatureSpecimen;

        var needsSave = string.IsNullOrWhiteSpace(cert.SecurityDigest) || !cert.PortalAttestedAt.HasValue;
        var pdfBytes = _pdfService.GenerateMedicalCertificatePdf(cert, settings, patient, doctor, sigMode);
        if (needsSave)
        {
            _medCertRepo.Update(cert);
        }

        var attachment = new PatientDocumentAttachment(
            "MedicalCertificate",
            cert.Id,
            cert.CertificateNumber,
            $"MedicalCertificate-{cert.CertificateNumber}.pdf",
            "application/pdf",
            pdfBytes);

        return await EnqueueAndCommitAsync(
            cert.TenantId,
            cert.ClinicId,
            settings,
            patient,
            cert.PatientName,
            recipientEmail,
            cert.SignedAt ?? cert.IssueDate.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc),
            $"Your Medical Certificate from {settings.ClinicName}",
            $"Medical Certificate {cert.CertificateNumber}",
            "MedicalCertificate",
            cert.Id,
            attachment,
            noticeNote: null,
            warnings: null,
            request.IdempotencyKey,
            ct);
    }

    private async Task<EmailDocumentsResponseDto> SendReferralLetterAsync(
        EmailDocumentCopyCommand request,
        CancellationToken ct)
    {
        var referral = await _referralRepo.GetByIdAsync(request.DocumentId, ct)
            ?? throw new NotFoundException($"Referral letter '{request.DocumentId}' was not found.");

        if (!referral.IsSigned)
        {
            throw new BadRequestException("Referral letter is pending consultation sign-off and cannot be emailed until signed.");
        }

        var (patient, recipientEmail) = await LoadPatientWithValidEmailAsync(referral.PatientId, includeAllergies: false, ct);
        var settings = await LoadSettingsAsync(referral.TenantId, referral.ClinicId, ct);
        var doctor = await _staffRepo.Query(s => s.Id == referral.ReferringDoctorId).FirstOrDefaultAsync(ct);
        var sigMode = PatientDocumentEmailBuilder.ResolveSignatureMode(request.WetSignature, doctor)
            ?? SignatureMode.ESignatureSpecimen;

        var needsSave = string.IsNullOrWhiteSpace(referral.SecurityDigest) || !referral.PortalAttestedAt.HasValue;
        var pdfBytes = _pdfService.GenerateReferralLetterPdf(referral, settings, patient, doctor, sigMode);
        if (needsSave)
        {
            _referralRepo.Update(referral);
        }

        var attachment = new PatientDocumentAttachment(
            "ReferralLetter",
            referral.Id,
            referral.ReferralNumber,
            $"ReferralLetter-{referral.ReferralNumber}.pdf",
            "application/pdf",
            pdfBytes);

        return await EnqueueAndCommitAsync(
            referral.TenantId,
            referral.ClinicId,
            settings,
            patient,
            referral.PatientName,
            recipientEmail,
            referral.SignedAt ?? referral.ReferralDate.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc),
            $"Your Clinical Referral Letter from {settings.ClinicName}",
            $"Referral Letter {referral.ReferralNumber}",
            "ReferralLetter",
            referral.Id,
            attachment,
            noticeNote: null,
            warnings: null,
            request.IdempotencyKey,
            ct);
    }

    private async Task<EmailDocumentsResponseDto> SendLabRequisitionAsync(
        EmailDocumentCopyCommand request,
        CancellationToken ct)
    {
        var order = await _labOrderRepo.Query(o => o.Id == request.DocumentId)
            .Include(o => o.Items)
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException($"Clinic lab order '{request.DocumentId}' was not found.");

        EnsureLabOrderEligible(order);

        var (patient, recipientEmail) = await LoadPatientWithValidEmailAsync(order.PatientId, includeAllergies: false, ct);
        var settings = await LoadSettingsAsync(order.TenantId, order.ClinicId, ct);
        var doctor = order.OrderedByDoctorId is { } doctorId
            ? await _staffRepo.Query(s => s.Id == doctorId).FirstOrDefaultAsync(ct)
            : null;
        var sigMode = PatientDocumentEmailBuilder.ResolveSignatureMode(request.WetSignature, doctor);
        var upload = await _uploadGrants.MintAsync(order, UploaderKind.ExternalLab, ct);
        var slip = PatientDocumentEmailBuilder.BuildLabOrderSlip(order, patient, doctor, settings, upload.Url);
        var pdfBytes = _pdfService.GenerateLabRequisitionSlipPdf(slip, settings, doctor: doctor, signatureMode: sigMode);

        if (request.WetSignature == null && _documents != null)
        {
            var clinic = _clinicIdentity != null ? await _clinicIdentity.GetAsync(ct) : null;
            if (clinic != null)
            {
                var prc = doctor?.PrcLicenseNumber ?? order.RequestingPhysicianPrcNo ?? "PRC-DOCTOR";
                var requisition = ClinicOfficialDocumentPdfHelper.BuildLabRequisitionIssuedEvent(
                    order,
                    clinic,
                    patient,
                    doctor,
                    prc,
                    doctor?.PtrNumber,
                    order.OrderedByDoctorName,
                    _clinicContext.BranchId?.ToString(),
                    (order.QueueItemId ?? order.ConsultationId)?.ToString(),
                    upload,
                    order.OrderDate);

                await _documents.PublishAsync(new PatientDocumentDraft(
                    order.ClinicId,
                    order.PatientId,
                    order.Id,
                    PatientDocumentKind.LabRequest,
                    $"Laboratory request {order.OrderNumber}",
                    order.OrderDate,
                    Status: order.Stage.ToString(),
                    ClaimToken: order.ClaimToken,
                    Body: requisition,
                    OfficialPdfBytes: pdfBytes,
                    OfficialPdfFileName: $"LabRequest-{order.OrderNumber}.pdf"), ct);
            }
        }

        var attachment = new PatientDocumentAttachment(
            "LabRequisition",
            order.Id,
            order.OrderNumber,
            $"LabRequisition-{order.OrderNumber}.pdf",
            "application/pdf",
            pdfBytes);

        return await EnqueueAndCommitAsync(
            order.TenantId,
            order.ClinicId,
            settings,
            patient,
            order.PatientName,
            recipientEmail,
            order.OrderDate,
            $"Your Diagnostic Lab Requisition from {settings.ClinicName}",
            $"Lab Requisition {order.OrderNumber}",
            "LabRequisition",
            order.Id,
            attachment,
            noticeNote: null,
            warnings: null,
            request.IdempotencyKey,
            ct);
    }

    private async Task<EmailDocumentsResponseDto> SendLabReportAsync(
        EmailDocumentCopyCommand request,
        CancellationToken ct)
    {
        var order = await _labOrderRepo.Query(o => o.Id == request.DocumentId)
            .FirstOrDefaultAsync(ct)
            ?? throw new NotFoundException($"Clinic lab order '{request.DocumentId}' was not found.");

        EnsureLabOrderEligible(order);

        var (patient, recipientEmail) = await LoadPatientWithValidEmailAsync(order.PatientId, includeAllergies: false, ct);
        var settings = await LoadSettingsAsync(order.TenantId, order.ClinicId, ct);

        var candidates = await _labResultRepo.Query(r =>
                r.LabOrderId == order.Id &&
                r.Verification != VerificationState.Rejected &&
                r.StorageKey != null)
            .AsNoTracking()
            .ToListAsync(ct);

        var best = PatientDocumentEmailBuilder.SelectBestLabReportResult(candidates)
            ?? throw new NotFoundException("A finalized or attached diagnostic lab report is not yet available for this order.");

        var contentType = (best.ContentType ?? "application/pdf").Split(';')[0].Trim();
        if (!_emailService.IsAllowedContentType(contentType))
        {
            throw new BadRequestException($"Unsupported diagnostic report file type '{contentType}'. Only PDF, JPEG, and PNG files can be emailed.");
        }

        byte[]? bytes;
        try
        {
            bytes = await _labFiles.ReadAsync(best, ct);
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            bytes = null;
        }

        if (bytes == null || bytes.Length == 0)
        {
            throw new NotFoundException("The diagnostic report file is unavailable in clinic storage.");
        }

        if (bytes.Length > IPatientDocumentEmailService.MaxTotalAttachmentBytes)
        {
            throw new BadRequestException("Diagnostic report file exceeds the 5 MB email attachment limit. Please download and provide it to the patient directly.");
        }

        var fileName = !string.IsNullOrWhiteSpace(best.FileName)
            ? best.FileName!
            : $"LabReport-{order.OrderNumber}.pdf";

        var attachment = new PatientDocumentAttachment(
            "LabReport",
            order.Id,
            order.OrderNumber,
            fileName,
            contentType,
            bytes);

        return await EnqueueAndCommitAsync(
            order.TenantId,
            order.ClinicId,
            settings,
            patient,
            order.PatientName,
            recipientEmail,
            order.ReportReleasedAt ?? best.SubmittedAt,
            $"Your Diagnostic Lab Report from {settings.ClinicName}",
            $"Lab Report {order.OrderNumber}",
            "LabReport",
            order.Id,
            attachment,
            noticeNote: null,
            warnings: null,
            request.IdempotencyKey,
            ct);
    }

    private static void EnsureLabOrderEligible(LabOrder order)
    {
        if (!order.IsSigned)
        {
            throw new BadRequestException("Laboratory document is pending consultation sign-off and cannot be emailed until signed.");
        }

        if (order.Status == LabOrderStatus.Cancelled)
        {
            throw new BadRequestException("Cancelled laboratory orders cannot be emailed.");
        }
    }

    private async Task<(Patient Patient, string NormalizedEmail)> LoadPatientWithValidEmailAsync(
        Guid patientId,
        bool includeAllergies,
        CancellationToken ct)
    {
        var patient = includeAllergies
            ? await _patientRepo.Query(p => p.Id == patientId).Include(p => p.Allergies).FirstOrDefaultAsync(ct)
            : await _patientRepo.GetByIdAsync(patientId, ct);

        if (patient == null)
        {
            throw new NotFoundException($"Patient '{patientId}' was not found.");
        }

        if (!_emailService.TryValidateRecipientEmail(patient.Email, out var normalizedEmail))
        {
            throw new BadRequestException("Patient does not have a valid email address on file. Update Patient Demographics to send document copies.");
        }

        return (patient, normalizedEmail);
    }

    private async Task<FacilitySettings> LoadSettingsAsync(string tenantId, Guid clinicId, CancellationToken ct)
    {
        return await _settingsRepo.Query().FirstOrDefaultAsync(ct)
            ?? PatientDocumentEmailBuilder.BuildDefaultSettings(tenantId, clinicId);
    }

    private async Task<EmailDocumentsResponseDto> EnqueueAndCommitAsync(
        string tenantId,
        Guid clinicId,
        FacilitySettings settings,
        Patient patient,
        string fallbackPatientName,
        string recipientEmail,
        DateTime documentDate,
        string subject,
        string documentSummary,
        string sourceType,
        Guid sourceId,
        PatientDocumentAttachment attachment,
        string? noticeNote,
        IReadOnlyList<string>? warnings,
        string? idempotencyKey,
        CancellationToken ct)
    {
        var emailRequest = new PatientDocumentEmailRequest(
            TenantId: tenantId,
            ClinicId: clinicId,
            ClinicName: settings.ClinicName,
            ClinicContact: settings.LetterheadContact,
            PatientId: patient.Id,
            PatientName: PatientDocumentEmailBuilder.FormatPatientName(patient, fallbackPatientName),
            RecipientEmail: recipientEmail,
            DocumentDate: documentDate,
            Subject: subject,
            DocumentSummary: documentSummary,
            SourceType: sourceType,
            SourceId: sourceId,
            RequestedByStaffId: _clinicContext.StaffId,
            RequestedByName: _clinicContext.StaffName,
            Attachments: [attachment],
            NoticeNote: noticeNote,
            Warnings: warnings,
            IdempotencyKey: idempotencyKey);

        var response = _emailService.EnqueueDocumentsEmail(emailRequest);
        await _unitOfWork.SaveChangesAsync(ct);

        return response;
    }
}
