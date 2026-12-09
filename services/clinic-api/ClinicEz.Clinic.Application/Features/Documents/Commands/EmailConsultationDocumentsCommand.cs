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

public sealed record EmailConsultationDocumentsCommand(
    Guid ConsultationId,
    bool? WetSignature = null,
    string? IdempotencyKey = null) : IRequest<EmailDocumentsResponseDto>;

public sealed class EmailConsultationDocumentsCommandValidator : AbstractValidator<EmailConsultationDocumentsCommand>
{
    public EmailConsultationDocumentsCommandValidator()
    {
        RuleFor(x => x.ConsultationId).NotEmpty();
        RuleFor(x => x.IdempotencyKey).MaximumLength(128).When(x => x.IdempotencyKey != null);
    }
}

public sealed class EmailConsultationDocumentsCommandHandler
    : IRequestHandler<EmailConsultationDocumentsCommand, EmailDocumentsResponseDto>
{
    private readonly IRepository<ConsultationEncounter> _encounterRepo;
    private readonly IRepository<Patient> _patientRepo;
    private readonly IRepository<StaffMember> _staffRepo;
    private readonly IRepository<FacilitySettings> _settingsRepo;
    private readonly IRepository<MedicalCertificate> _medCertRepo;
    private readonly IRepository<ReferralLetter> _referralRepo;
    private readonly IRepository<LabOrder> _labOrderRepo;
    private readonly IRepository<LabResult> _labResultRepo;
    private readonly IClinicDocumentPdfService _pdfService;
    private readonly IUploadGrantService _uploadGrants;
    private readonly ILabResultFileStore _labFiles;
    private readonly IPatientDocumentEmailService _emailService;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IConfiguration? _configuration;
    private readonly IPatientDocumentPublisher? _documents;
    private readonly IClinicIdentityProvider? _clinicIdentity;

    public EmailConsultationDocumentsCommandHandler(
        IRepository<ConsultationEncounter> encounterRepo,
        IRepository<Patient> patientRepo,
        IRepository<StaffMember> staffRepo,
        IRepository<FacilitySettings> settingsRepo,
        IRepository<MedicalCertificate> medCertRepo,
        IRepository<ReferralLetter> referralRepo,
        IRepository<LabOrder> labOrderRepo,
        IRepository<LabResult> labResultRepo,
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
        _patientRepo = patientRepo;
        _staffRepo = staffRepo;
        _settingsRepo = settingsRepo;
        _medCertRepo = medCertRepo;
        _referralRepo = referralRepo;
        _labOrderRepo = labOrderRepo;
        _labResultRepo = labResultRepo;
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
        EmailConsultationDocumentsCommand request,
        CancellationToken cancellationToken)
    {
        var encounter = await _encounterRepo.Query(e => e.Id == request.ConsultationId)
            .Include(e => e.Prescriptions)
            .FirstOrDefaultAsync(cancellationToken)
            ?? throw new NotFoundException($"Consultation encounter '{request.ConsultationId}' was not found.");

        if (!encounter.IsSigned)
        {
            throw new BadRequestException("Consultation documents cannot be emailed until the consultation encounter is signed.");
        }

        var patient = await _patientRepo.Query(p => p.Id == encounter.PatientId)
            .Include(p => p.Allergies)
            .FirstOrDefaultAsync(cancellationToken)
            ?? throw new NotFoundException($"Patient '{encounter.PatientId}' was not found.");

        if (!_emailService.TryValidateRecipientEmail(patient.Email, out var recipientEmail))
        {
            throw new BadRequestException("Patient does not have a valid email address on file. Update Patient Demographics to send document copies.");
        }

        var settings = await _settingsRepo.Query().FirstOrDefaultAsync(cancellationToken)
            ?? PatientDocumentEmailBuilder.BuildDefaultSettings(encounter.TenantId, encounter.ClinicId);

        var doctorCache = new Dictionary<Guid, StaffMember?>();
        async Task<StaffMember?> GetDoctorAsync(Guid? doctorId)
        {
            if (!doctorId.HasValue || doctorId.Value == Guid.Empty)
            {
                return null;
            }

            if (!doctorCache.TryGetValue(doctorId.Value, out var doc))
            {
                doc = await _staffRepo.Query(s => s.Id == doctorId.Value).FirstOrDefaultAsync(cancellationToken);
                doctorCache[doctorId.Value] = doc;
            }

            return doc;
        }

        var attachments = new List<PatientDocumentAttachment>();
        var warnings = new List<string>();
        var noticeNotes = new List<string>();
        long totalBytes = 0;

        // 1. E-Prescription PDF (if prescriptions exist)
        if (encounter.Prescriptions.Count > 0)
        {
            var encounterDoctor = await GetDoctorAsync(encounter.DoctorId);
            var slip = PatientDocumentEmailBuilder.BuildPrescriptionSlip(
                encounter, patient, encounterDoctor, settings, _configuration, out var encounterUpdated);

            if (encounterUpdated)
            {
                _encounterRepo.Update(encounter);
            }

            var hasControlledDrugs = encounter.Prescriptions.Any(p => p.IsDangerousDrug);
            if (hasControlledDrugs)
            {
                warnings.Add(PatientDocumentEmailBuilder.ControlledDrugWarning);
                noticeNotes.Add(PatientDocumentEmailBuilder.ControlledDrugWarning);
            }

            var rxSigMode = PatientDocumentEmailBuilder.ResolveSignatureMode(
                request.WetSignature, encounterDoctor, forceWet: hasControlledDrugs);
            var rxPdf = _pdfService.GeneratePrescriptionPdf(slip, settings, doctor: encounterDoctor, signatureMode: rxSigMode);

            attachments.Add(new PatientDocumentAttachment(
                "Prescription",
                encounter.Id,
                slip.PrescriptionNumber,
                $"Prescription-{slip.PrescriptionNumber}.pdf",
                "application/pdf",
                rxPdf));
            totalBytes += rxPdf.Length;
        }

        var queueItemId = encounter.QueueItemId;

        // 2. Signed Medical Certificates linked to this encounter
        var medCerts = await _medCertRepo.Query(c =>
                c.IsSigned &&
                (c.ConsultationId == encounter.Id || (queueItemId.HasValue && c.QueueItemId == queueItemId.Value)))
            .OrderBy(c => c.CreatedAt)
            .ToListAsync(cancellationToken);

        foreach (var cert in medCerts)
        {
            var certDoctor = await GetDoctorAsync(cert.DoctorId);
            var sigMode = PatientDocumentEmailBuilder.ResolveSignatureMode(request.WetSignature, certDoctor)
                ?? SignatureMode.ESignatureSpecimen;

            var needsSave = string.IsNullOrWhiteSpace(cert.SecurityDigest) || !cert.PortalAttestedAt.HasValue;
            var certPdf = _pdfService.GenerateMedicalCertificatePdf(cert, settings, patient, certDoctor, sigMode);
            if (needsSave)
            {
                _medCertRepo.Update(cert);
            }

            attachments.Add(new PatientDocumentAttachment(
                "MedicalCertificate",
                cert.Id,
                cert.CertificateNumber,
                $"MedicalCertificate-{cert.CertificateNumber}.pdf",
                "application/pdf",
                certPdf));
            totalBytes += certPdf.Length;
        }

        // 3. Signed Referral Letters linked to this encounter
        var referrals = await _referralRepo.Query(r =>
                r.IsSigned &&
                (r.ConsultationId == encounter.Id || (queueItemId.HasValue && r.QueueItemId == queueItemId.Value)))
            .OrderBy(r => r.CreatedAt)
            .ToListAsync(cancellationToken);

        foreach (var referral in referrals)
        {
            var refDoctor = await GetDoctorAsync(referral.ReferringDoctorId);
            var sigMode = PatientDocumentEmailBuilder.ResolveSignatureMode(request.WetSignature, refDoctor)
                ?? SignatureMode.ESignatureSpecimen;

            var needsSave = string.IsNullOrWhiteSpace(referral.SecurityDigest) || !referral.PortalAttestedAt.HasValue;
            var refPdf = _pdfService.GenerateReferralLetterPdf(referral, settings, patient, refDoctor, sigMode);
            if (needsSave)
            {
                _referralRepo.Update(referral);
            }

            attachments.Add(new PatientDocumentAttachment(
                "ReferralLetter",
                referral.Id,
                referral.ReferralNumber,
                $"ReferralLetter-{referral.ReferralNumber}.pdf",
                "application/pdf",
                refPdf));
            totalBytes += refPdf.Length;
        }

        // 4. Signed, Non-Cancelled Lab Requisition Slips linked to this encounter
        var labOrders = await _labOrderRepo.Query(o =>
                o.IsSigned &&
                o.Status != LabOrderStatus.Cancelled &&
                (o.ConsultationId == encounter.Id || (queueItemId.HasValue && o.QueueItemId == queueItemId.Value)))
            .Include(o => o.Items)
            .OrderBy(o => o.OrderDate)
            .ToListAsync(cancellationToken);

        var clinicForSync = request.WetSignature == null && _documents != null && _clinicIdentity != null && labOrders.Count > 0
            ? await _clinicIdentity.GetAsync(cancellationToken)
            : null;

        foreach (var order in labOrders)
        {
            var orderDoctor = await GetDoctorAsync(order.OrderedByDoctorId);
            var sigMode = PatientDocumentEmailBuilder.ResolveSignatureMode(request.WetSignature, orderDoctor);
            var upload = await _uploadGrants.MintAsync(order, UploaderKind.ExternalLab, cancellationToken);
            var slip = PatientDocumentEmailBuilder.BuildLabOrderSlip(order, patient, orderDoctor, settings, upload.Url);
            var reqPdf = _pdfService.GenerateLabRequisitionSlipPdf(slip, settings, doctor: orderDoctor, signatureMode: sigMode);

            if (clinicForSync != null && _documents != null)
            {
                var prc = orderDoctor?.PrcLicenseNumber ?? order.RequestingPhysicianPrcNo ?? encounter.DoctorPrcLicense ?? "PRC-DOCTOR";
                var requisition = ClinicOfficialDocumentPdfHelper.BuildLabRequisitionIssuedEvent(
                    order,
                    clinicForSync,
                    patient,
                    orderDoctor,
                    prc,
                    orderDoctor?.PtrNumber ?? encounter.DoctorPtr,
                    order.OrderedByDoctorName ?? encounter.DoctorName,
                    _clinicContext.BranchId?.ToString(),
                    (order.QueueItemId ?? encounter.Id).ToString(),
                    upload,
                    encounter.SignedAt ?? order.OrderDate);

                await _documents.PublishAsync(new PatientDocumentDraft(
                    order.ClinicId,
                    order.PatientId,
                    order.Id,
                    PatientDocumentKind.LabRequest,
                    $"Laboratory request {order.OrderNumber}",
                    encounter.SignedAt ?? order.OrderDate,
                    Status: order.Stage.ToString(),
                    ClaimToken: order.ClaimToken,
                    Body: requisition,
                    OfficialPdfBytes: reqPdf,
                    OfficialPdfFileName: $"LabRequest-{order.OrderNumber}.pdf"), cancellationToken);
            }

            attachments.Add(new PatientDocumentAttachment(
                "LabRequisition",
                order.Id,
                order.OrderNumber,
                $"LabRequisition-{order.OrderNumber}.pdf",
                "application/pdf",
                reqPdf));
            totalBytes += reqPdf.Length;
        }

        // 5. Finalized / non-rejected diagnostic lab reports for those signed orders (respecting 5 MiB & 10-file ceilings)
        if (labOrders.Count > 0)
        {
            var orderIds = labOrders.Select(o => o.Id).ToList();
            var labResults = await _labResultRepo.Query(r =>
                    orderIds.Contains(r.LabOrderId) &&
                    r.Verification != VerificationState.Rejected &&
                    r.StorageKey != null)
                .AsNoTracking()
                .ToListAsync(cancellationToken);

            var resultsByOrder = labResults
                .GroupBy(r => r.LabOrderId)
                .ToDictionary(g => g.Key, g => g.ToList());

            foreach (var order in labOrders)
            {
                if (!resultsByOrder.TryGetValue(order.Id, out var candidates))
                {
                    continue;
                }

                var best = PatientDocumentEmailBuilder.SelectBestLabReportResult(candidates);
                if (best == null)
                {
                    continue;
                }

                var contentType = (best.ContentType ?? "application/pdf").Split(';')[0].Trim();
                if (!_emailService.IsAllowedContentType(contentType))
                {
                    var msg = $"Diagnostic report for {order.OrderNumber} was not attached because its file type ({contentType}) is unsupported for email.";
                    warnings.Add(msg);
                    noticeNotes.Add(msg);
                    continue;
                }

                byte[]? bytes;
                try
                {
                    bytes = await _labFiles.ReadAsync(best, cancellationToken);
                }
                catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
                {
                    bytes = null;
                }

                if (bytes == null || bytes.Length == 0)
                {
                    continue;
                }

                if (attachments.Count >= IPatientDocumentEmailService.MaxAttachments ||
                    totalBytes + bytes.Length > IPatientDocumentEmailService.MaxTotalAttachmentBytes)
                {
                    var msg = $"Diagnostic report for {order.OrderNumber} was omitted to stay within the 5 MB / {IPatientDocumentEmailService.MaxAttachments}-file email limit — please send or download it individually.";
                    warnings.Add(msg);
                    noticeNotes.Add(msg);
                    continue;
                }

                var fileName = !string.IsNullOrWhiteSpace(best.FileName)
                    ? best.FileName!
                    : $"LabReport-{order.OrderNumber}.pdf";

                attachments.Add(new PatientDocumentAttachment(
                    "LabReport",
                    order.Id,
                    order.OrderNumber,
                    fileName,
                    contentType,
                    bytes));
                totalBytes += bytes.Length;
            }
        }

        if (attachments.Count == 0)
        {
            throw new BadRequestException("No signed generated documents are available to email for this consultation.");
        }

        var clinicName = string.IsNullOrWhiteSpace(settings.ClinicName)
            ? "Clinic EZ Partner Medical Clinic"
            : settings.ClinicName.Trim();

        var summary = attachments.Count == 1
            ? FormatSingleSummary(attachments[0])
            : $"{attachments.Count} consultation documents ({string.Join(", ", attachments.Select(a => FriendlyTypeLabel(a.DocumentType)).Distinct())})";

        var emailRequest = new PatientDocumentEmailRequest(
            TenantId: encounter.TenantId,
            ClinicId: encounter.ClinicId,
            ClinicName: clinicName,
            ClinicContact: settings.LetterheadContact,
            PatientId: patient.Id,
            PatientName: PatientDocumentEmailBuilder.FormatPatientName(patient, encounter.PatientName),
            RecipientEmail: recipientEmail,
            DocumentDate: encounter.SignedAt ?? encounter.EncounterDate,
            Subject: $"Your Signed Clinic Documents from {clinicName}",
            DocumentSummary: summary,
            SourceType: "Consultation",
            SourceId: encounter.Id,
            RequestedByStaffId: _clinicContext.StaffId,
            RequestedByName: _clinicContext.StaffName,
            Attachments: attachments,
            NoticeNote: noticeNotes.Count > 0 ? string.Join(" ", noticeNotes) : null,
            Warnings: warnings.Count > 0 ? warnings : null,
            IdempotencyKey: request.IdempotencyKey);

        var response = _emailService.EnqueueDocumentsEmail(emailRequest);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return response;
    }

    private static string FriendlyTypeLabel(string docType) => docType switch
    {
        "Prescription" => "Prescription",
        "MedicalCertificate" => "Medical Certificate",
        "ReferralLetter" => "Referral Letter",
        "LabRequisition" => "Lab Requisition",
        "LabReport" => "Lab Report",
        _ => docType
    };

    private static string FormatSingleSummary(PatientDocumentAttachment attachment)
    {
        var label = FriendlyTypeLabel(attachment.DocumentType);
        return string.IsNullOrWhiteSpace(attachment.ReferenceNumber)
            ? label
            : $"{label} {attachment.ReferenceNumber}";
    }
}
