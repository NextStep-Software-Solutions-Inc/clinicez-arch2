using System.Text.Json;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Domain.Common;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Patient.Application.Features.Documents.Interop;

/// <summary>
/// Keeps the patient's own copy of everything a facility issues to them (right of access): lab requests, prescriptions,
/// lab results, medical certificates and dispense receipts. Documents are upserted by their source id, so redelivery and
/// re-issue are harmless. A message is only honoured when the authenticated sender is the issuing facility named in the
/// payload, the envelope is addressed to the patient the payload is about, and the structured body agrees with both;
/// anything else is ignored (and acknowledged) rather than retried.
/// </summary>
public sealed class PatientDocumentIssuedInteropHandler : IInteropHandler<PatientDocumentIssuedPayload>
{
    private static readonly JsonSerializerOptions ItemJson = new(JsonSerializerDefaults.Web);

    private readonly IPatientRepository _patients;
    private readonly IPatientDocumentRepository _documents;
    private readonly PatientDocumentNotifier _notifier;
    private readonly IStorageService _storage;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILogger<PatientDocumentIssuedInteropHandler> _logger;
    private readonly IPatientEncryptionService? _encryptionService;

    public PatientDocumentIssuedInteropHandler(
        IPatientRepository patients,
        IPatientDocumentRepository documents,
        PatientDocumentNotifier notifier,
        IStorageService storage,
        IUnitOfWork unitOfWork,
        ILogger<PatientDocumentIssuedInteropHandler> logger,
        IPatientEncryptionService? encryptionService = null)
    {
        _patients = patients;
        _documents = documents;
        _notifier = notifier;
        _storage = storage;
        _unitOfWork = unitOfWork;
        _logger = logger;
        _encryptionService = encryptionService;
    }

    public async Task HandleAsync(PatientDocumentIssuedPayload payload, InteropMessageContext context, CancellationToken ct)
    {
        if (!DocumentInteropRules.IsFromFacility(context.From, payload.IssuerTenantId, payload.IssuerFacilityId))
        {
            _logger.LogWarning(
                "Ignoring patient.document.issued {MessageId}: sender {Sender} is not issuer {TenantId}/{FacilityId}.",
                context.MessageId, context.From.Address, payload.IssuerTenantId, payload.IssuerFacilityId);
            return;
        }

        if (!DocumentInteropRules.IsAddressedToPatient(context.To, payload.PatientId))
        {
            _logger.LogWarning(
                "Ignoring patient.document.issued {MessageId}: addressed to {Recipient}, payload is for patient {PatientId}.",
                context.MessageId, context.To.Address, payload.PatientId);
            return;
        }

        if (await _patients.GetByIdAsync(payload.PatientId, ct) is null)
        {
            _logger.LogWarning("Ignoring patient.document.issued {MessageId}: patient {PatientId} does not exist.", context.MessageId, payload.PatientId);
            return;
        }

        var accepted = payload.Kind switch
        {
            PatientDocumentKind.LabRequest => await ApplyLabRequestAsync(payload, ct),
            PatientDocumentKind.Prescription => await ApplyPrescriptionAsync(payload, ct),
            PatientDocumentKind.LabResult => await ApplyLabResultAsync(payload, ct),
            PatientDocumentKind.MedicalCertificate => await ApplyCertificateAsync(payload, ct),
            PatientDocumentKind.ReferralLetter => await ApplyReferralLetterAsync(payload, ct),
            PatientDocumentKind.DispenseReceipt => await ApplyDispenseReceiptAsync(payload, ct),
            _ => false
        };

        if (!accepted)
        {
            _logger.LogWarning(
                "Ignoring patient.document.issued {MessageId}: the {Kind} body is missing, unreadable or contradicts the envelope.",
                context.MessageId, payload.Kind);
            return;
        }

        await _unitOfWork.SaveChangesAsync(ct);
    }

    private async Task<bool> ApplyLabRequestAsync(PatientDocumentIssuedPayload payload, CancellationToken ct)
    {
        var body = ReadBody<LabRequisitionIssuedEvent>(payload);
        if (body is null || body.RequisitionId != payload.DocumentId
            || !Same(body.TenantId, payload.IssuerTenantId) || !Same(body.OrderingFacilityId, payload.IssuerFacilityId))
            return false;

        var slip = await PatientDocumentStore.GetOrCreateLabSlipAsync(
            _documents, payload.PatientId, body.RequisitionId, body.TenantId, body.OrderingFacilityId,
            PatientDocumentStore.Utc(body.IssuedAt), ct);

        var isFirstSight = !slip.HasDetails;
        if (isFirstSight && slip.StageChangedAt is null)
        {
            slip.Stage = Enum.TryParse<LabSlipStage>(payload.Status, true, out var stage) ? stage : LabSlipStage.Issued;
            slip.StageChangedAt = PatientDocumentStore.Utc(body.IssuedAt);
        }

        slip.OrderingTenantId = body.TenantId;
        slip.OrderingFacilityId = body.OrderingFacilityId;
        slip.OrderingFacilityName = body.OrderingFacilityName;
        slip.AccessionNumber = body.AccessionNumber;
        slip.Title = TitleOr(payload, "Laboratory request");
        slip.Urgency = body.Urgency;
        slip.ItemsJson = JsonSerializer.Serialize(
            body.Items.Select(i => new LabRequestItemDto(i.ItemCode, i.ItemName, i.Category)), ItemJson);
        var reasonParts = new[] { body.ProvisionalDiagnosis?.Trim(), body.FastingInstructions?.Trim() }
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        if (reasonParts.Length > 0)
            slip.Reason = string.Join(" — ", reasonParts);
        slip.ClaimToken = FirstNonEmpty(payload.ClaimToken, slip.ClaimToken);
        slip.IssuedAt = PatientDocumentStore.Utc(body.IssuedAt);
        slip.HasDetails = true;

        await AttachOfficialDocumentFileAsync(
            slip,
            payload.PatientId,
            body.RequisitionId,
            "lab-requests",
            payload.OfficialPdfBase64,
            payload.OfficialPdfFileName,
            payload.OfficialPdfContentType,
            $"LabRequest-{body.AccessionNumber}.pdf",
            ct);

        if (isFirstSight)
            await _notifier.NotifyAsync(
                payload.PatientId, NotificationType.LabResult, "New lab request",
                $"{body.OrderingFacilityName} issued a lab request: {slip.Title}.",
                "labRequest", body.RequisitionId, ct);

        return true;
    }

    private async Task<bool> ApplyPrescriptionAsync(PatientDocumentIssuedPayload payload, CancellationToken ct)
    {
        var body = ReadBody<PrescriptionIssuedEvent>(payload);
        if (body is null || body.PrescriptionId != payload.DocumentId
            || !Same(body.TenantId, payload.IssuerTenantId) || !Same(body.OrderingFacilityId, payload.IssuerFacilityId))
            return false;

        var issuedAt = PatientDocumentStore.Utc(body.IssuedAt);
        var rx = await PatientDocumentStore.GetOrCreatePrescriptionAsync(
            _documents, payload.PatientId, body.PrescriptionId, body.TenantId, body.OrderingFacilityId, issuedAt, ct);

        var isFirstSight = !rx.HasDetails;
        if (isFirstSight && rx.StageChangedAt is null)
            rx.StageChangedAt = issuedAt;

        rx.PrescriptionNumber = body.PrescriptionNumber;
        rx.OrderingTenantId = body.TenantId;
        rx.OrderingFacilityId = body.OrderingFacilityId;
        rx.OrderingFacilityName = body.OrderingFacilityName;
        rx.PrescriberName = FirstNonEmpty(body.PrescriberDoctor.DoctorName, rx.PrescriberName) ?? string.Empty;
        rx.PrescriberPrcLicense = FirstNonEmpty(body.PrescriberDoctor.PrcLicenseNumber, rx.PrescriberPrcLicense) ?? string.Empty;
        rx.Diagnosis = FirstNonEmpty(body.ClinicalDiagnosis, rx.Diagnosis);
        rx.Instructions = FirstNonEmpty(body.SpecialInstructions, rx.Instructions);
        rx.ClaimToken = FirstNonEmpty(payload.ClaimToken, rx.ClaimToken);
        rx.VerificationUrl = FirstNonEmpty(payload.VerificationUrl, body.PublicVerificationUrl, rx.VerificationUrl);
        rx.IssuedAt = issuedAt;
        rx.HasDetails = true;

        var clinicId = Guid.TryParse(body.OrderingFacilityId, out var parsed) ? parsed : Guid.Empty;
        var existingLinesById = rx.Lines.ToDictionary(l => l.Id);
        var missingLineIds = body.Items
            .Select(i => i.ItemId)
            .Where(id => id != Guid.Empty && !existingLinesById.ContainsKey(id))
            .Distinct()
            .ToArray();

        if (missingLineIds.Length > 0)
        {
            var recoveredLines = await _documents.GetPrescriptionLinesByIdsAsync(payload.PatientId, missingLineIds, ct);
            foreach (var recovered in recoveredLines)
            {
                existingLinesById[recovered.Id] = recovered;
            }
        }

        var retainedIds = new HashSet<Guid>();
        var newLines = new List<Prescription>();
        for (var index = 0; index < body.Items.Count; index++)
        {
            var item = body.Items[index];
            var candidateId = item.ItemId != Guid.Empty && !retainedIds.Contains(item.ItemId)
                ? item.ItemId
                : Guid.NewGuid();

            var medicationName = Truncate(item.GenericName, 200) ?? string.Empty;
            var genericName = Truncate(item.GenericName, 200);
            var brandName = Truncate(item.BrandName, 200);
            var form = Truncate(item.Form, 50);
            var dosage = Truncate(item.Dosage, 100);
            var frequency = Truncate(item.Sig, 100);
            var duration = Truncate(item.DurationDays?.ToString(System.Globalization.CultureInfo.InvariantCulture), 100);
            var instructions = Truncate(item.Remarks, 500);

            if (existingLinesById.TryGetValue(candidateId, out var existing))
            {
                existing.PrescriptionDocumentId = rx.Id;
                existing.ClinicId = clinicId;
                existing.MedicationName = medicationName;
                existing.GenericName = genericName;
                existing.BrandName = brandName;
                existing.Form = form;
                existing.SortOrder = index;
                existing.Dosage = dosage;
                existing.Frequency = frequency;
                existing.Duration = duration;
                existing.Instructions = instructions;
                existing.Quantity = item.Quantity;
                existing.IssuedAt = issuedAt;
                retainedIds.Add(existing.Id);
            }
            else
            {
                retainedIds.Add(candidateId);
                newLines.Add(new Prescription
                {
                    Id = candidateId,
                    PrescriptionDocumentId = rx.Id,
                    PatientId = payload.PatientId,
                    ClinicId = clinicId,
                    MedicationName = medicationName,
                    GenericName = genericName,
                    BrandName = brandName,
                    Form = form,
                    SortOrder = index,
                    Dosage = dosage,
                    Frequency = frequency,
                    Duration = duration,
                    Instructions = instructions,
                    Quantity = item.Quantity,
                    IssuedAt = issuedAt
                });
            }
        }

        var staleLines = rx.Lines.Where(l => !retainedIds.Contains(l.Id)).ToList();
        if (staleLines.Count > 0)
        {
            _documents.RemovePrescriptionLines(staleLines);
        }

        if (newLines.Count > 0)
        {
            _documents.AddPrescriptionLines(newLines);
        }

        await AttachOfficialDocumentFileAsync(
            rx,
            payload.PatientId,
            body.PrescriptionId,
            "prescriptions",
            payload.OfficialPdfBase64,
            payload.OfficialPdfFileName,
            payload.OfficialPdfContentType,
            $"Prescription-{body.PrescriptionNumber}.pdf",
            ct);

        if (isFirstSight)
            await _notifier.NotifyAsync(
                payload.PatientId, NotificationType.System, "New prescription",
                $"{body.PrescriberDoctor.DoctorName} of {body.OrderingFacilityName} issued prescription {body.PrescriptionNumber}.",
                "prescription", body.PrescriptionId, ct);

        return true;
    }

    private async Task<bool> ApplyLabResultAsync(PatientDocumentIssuedPayload payload, CancellationToken ct)
    {
        if (payload.Body is not { ValueKind: JsonValueKind.Object } rawBody)
            return false;

        var isDiagnosticReport = HasJsonProperty(rawBody, "laboratoryFacilityId") || HasJsonProperty(rawBody, "reportId");
        if (isDiagnosticReport)
        {
            var body = ReadBody<DiagnosticReportFinalizedEvent>(payload);
            if (body is null || body.ReportId != payload.DocumentId
                || !Same(body.LaboratoryTenantId, payload.IssuerTenantId) || !Same(body.LaboratoryFacilityId, payload.IssuerFacilityId)
                || (body.PatientId is { } bodyPatient && bodyPatient != payload.PatientId))
                return false;

            var releasedAt = PatientDocumentStore.Utc(body.ReleasedAt);
            var report = await _documents.GetLabReportAsync(payload.PatientId, body.ReportId, ct);
            var isFirstSight = report is null;
            if (report is null)
            {
                var source = payload.Source ?? ResultSource.ClinicEzLab;
                report = new LabResultReport
                {
                    PatientId = payload.PatientId,
                    ReportId = body.ReportId,
                    Source = PatientDocumentStore.ToDomain(source),
                    Verification = PatientDocumentStore.ToDomain(
                        payload.Verification ?? (source == ResultSource.ClinicEzLab ? VerificationState.Verified : VerificationState.Unverified))
                };
                await _documents.AddLabReportAsync(report, ct);
            }
            else if (payload.Verification is { } verification)
            {
                report.Verification = PatientDocumentStore.ToDomain(verification);
            }

            report.RequisitionId = body.RequisitionId == Guid.Empty ? null : body.RequisitionId;
            report.LaboratoryName = string.IsNullOrWhiteSpace(body.LaboratoryName) ? payload.IssuerName : body.LaboratoryName;
            report.Title = TitleOr(payload, "Laboratory result");
            report.Impression = body.PathologistImpression;
            report.IsCritical = body.IsCriticalResult;
            report.ResultedAt = releasedAt;

            await AttachOfficialDocumentFileAsync(
                report,
                payload.PatientId,
                report.ReportId,
                "lab-results",
                FirstNonEmpty(payload.OfficialPdfBase64, body.SignedPdfBase64),
                FirstNonEmpty(payload.OfficialPdfFileName, "report.pdf"),
                FirstNonEmpty(payload.OfficialPdfContentType, "application/pdf"),
                "report.pdf",
                ct);

            _documents.RemoveLabObservations(report.Observations.ToList());
            var clinicId = Guid.TryParse(body.LaboratoryFacilityId, out var parsed) ? parsed : Guid.Empty;
            _documents.AddLabObservations(body.Observations.Select(o => new LabResult
            {
                PatientId = payload.PatientId,
                ClinicId = clinicId,
                LabResultReportId = report.Id,
                TestName = o.AnalyteName,
                Category = LabResultCategory.Other,
                Result = o.Value,
                ReferenceRange = o.ReferenceInterval,
                Unit = o.Unit,
                Panel = o.PanelName,
                Flag = o.Flag,
                Status = LabResultStatus.Final,
                ResultedAt = releasedAt
            }).ToList());

            if (isFirstSight)
                await _notifier.NotifyAsync(
                    payload.PatientId, NotificationType.LabResult, "Lab result available",
                    $"{report.LaboratoryName} released your result: {report.Title}.",
                    "labResult", body.ReportId, ct);

            return true;
        }

        var externalBody = ReadBody<ExternalLabResultDocumentBody>(payload);
        if (externalBody is null
            || externalBody.RequisitionId == Guid.Empty
            || payload.DocumentId == Guid.Empty
            || string.IsNullOrWhiteSpace(externalBody.OrderNumber))
            return false;

        var externalResultedAt = PatientDocumentStore.Utc(externalBody.ReviewedAtUtc ?? externalBody.SubmittedAtUtc);
        var externalReport = await _documents.GetLabReportAsync(payload.PatientId, payload.DocumentId, ct);
        var isFirstExternalSight = externalReport is null;
        if (externalReport is null)
        {
            var source = payload.Source ?? externalBody.Source;
            externalReport = new LabResultReport
            {
                PatientId = payload.PatientId,
                ReportId = payload.DocumentId,
                Source = PatientDocumentStore.ToDomain(source),
                Verification = PatientDocumentStore.ToDomain(payload.Verification ?? externalBody.Verification)
            };
            await _documents.AddLabReportAsync(externalReport, ct);
        }
        else
        {
            externalReport.Verification = PatientDocumentStore.ToDomain(payload.Verification ?? externalBody.Verification);
        }

        externalReport.RequisitionId = externalBody.RequisitionId;
        externalReport.LaboratoryName = FirstNonEmpty(externalBody.ExternalLabName, payload.IssuerName) ?? string.Empty;
        externalReport.Title = TitleOr(
            payload,
            string.IsNullOrWhiteSpace(externalBody.OrderNumber) ? "Laboratory result" : $"Lab result — {externalBody.OrderNumber}");
        externalReport.Impression = FirstNonEmpty(externalBody.ReviewRemarks, externalReport.Impression);
        externalReport.ResultedAt = externalResultedAt;

        await AttachOfficialDocumentFileAsync(
            externalReport,
            payload.PatientId,
            externalReport.ReportId,
            "lab-results",
            payload.OfficialPdfBase64,
            FirstNonEmpty(payload.OfficialPdfFileName, externalBody.FileName),
            FirstNonEmpty(payload.OfficialPdfContentType, externalBody.ContentType),
            $"LabResult-{externalReport.ReportId:N}.pdf",
            ct);

        if (isFirstExternalSight)
            await _notifier.NotifyAsync(
                payload.PatientId, NotificationType.LabResult, "Lab result available",
                $"{externalReport.LaboratoryName} released your result: {externalReport.Title}.",
                "labResult", externalReport.ReportId, ct);

        return true;
    }

    private async Task AttachOfficialDocumentFileAsync(
        IPatientEncryptedDocumentFile target,
        Guid patientId,
        Guid documentId,
        string storageFolder,
        string? base64Content,
        string? fileName,
        string? contentType,
        string defaultFileName,
        CancellationToken ct)
    {
        if (string.IsNullOrEmpty(base64Content))
            return;

        // Base64 inflates by a third; refuse oversized input before decoding it.
        if (base64Content.Length / 4L * 3 > PatientFileLimits.MaxFileBytes)
        {
            _logger.LogWarning(
                "Dropping official document file for {Folder}/{DocumentId}: larger than {Limit} bytes.",
                storageFolder, documentId, PatientFileLimits.MaxFileBytes);
            return;
        }

        var normalizedContentType = string.IsNullOrWhiteSpace(contentType) ? "application/pdf" : contentType.Trim();
        if (!PatientFileLimits.IsPdfOrImage(normalizedContentType))
        {
            _logger.LogWarning(
                "Dropping official document file for {Folder}/{DocumentId}: unsupported content type {ContentType}.",
                storageFolder, documentId, normalizedContentType);
            return;
        }

        byte[] bytes;
        try
        {
            bytes = Convert.FromBase64String(base64Content);
        }
        catch (FormatException)
        {
            _logger.LogWarning(
                "Dropping official document file for {Folder}/{DocumentId}: not valid base64.",
                storageFolder, documentId);
            return;
        }

        if (bytes.Length == 0 || bytes.Length > PatientFileLimits.MaxFileBytes)
        {
            _logger.LogWarning(
                "Dropping official document file for {Folder}/{DocumentId}: invalid byte length {Length}.",
                storageFolder, documentId, bytes.Length);
            return;
        }

        if (string.Equals(normalizedContentType, "application/pdf", StringComparison.OrdinalIgnoreCase)
            && (bytes.Length < 5 || bytes[0] != 0x25 || bytes[1] != 0x50 || bytes[2] != 0x44 || bytes[3] != 0x46 || bytes[4] != 0x2D))
        {
            _logger.LogWarning(
                "Dropping official document file for {Folder}/{DocumentId}: content-type is application/pdf without %PDF- header.",
                storageFolder, documentId);
            return;
        }

        var key = $"patients/{patientId}/{storageFolder}/{documentId}.cez";
        if (_encryptionService is null)
        {
            throw new InvalidOperationException("Patient encryption service is required to store encrypted .cez documents.");
        }

        var encrypted = await _encryptionService.EncryptAsync(bytes, patientId, ct);
        target.FileStorageKey = await _storage.SaveEncryptedAsync(key, encrypted.Ciphertext, ct);
        target.FileName = PatientFileLimits.SafeFileName(string.IsNullOrWhiteSpace(fileName) ? defaultFileName : fileName);
        target.FileContentType = normalizedContentType;
        target.EncryptionAlgorithm = encrypted.EncryptionAlgorithm;
        target.EncryptionIvBase64 = encrypted.IvBase64;
        target.EncryptionTagBase64 = encrypted.TagBase64;
        target.WrappedKeyJson = encrypted.WrappedKeyJson;
        target.EncryptedHash = encrypted.EncryptedHash;
        target.EncryptedSizeBytes = encrypted.EncryptedSizeBytes;
    }

    private sealed record ExternalLabResultDocumentBody(
        Guid RequisitionId,
        string OrderNumber,
        ResultSource Source,
        VerificationState Verification,
        string? ExternalLabName,
        string? FileName,
        string? ContentType,
        DateTime SubmittedAtUtc,
        string? ReviewedByName,
        DateTime? ReviewedAtUtc,
        string? ReviewRemarks);

    private async Task<bool> ApplyCertificateAsync(PatientDocumentIssuedPayload payload, CancellationToken ct)
    {
        var body = ReadBody<MedicalCertificateIssuedPayload>(payload);
        if (body is null || body.CertificateId != payload.DocumentId || body.PatientId != payload.PatientId
            || !Same(body.IssuerTenantId, payload.IssuerTenantId) || !Same(body.IssuerFacilityId, payload.IssuerFacilityId))
            return false;

        var certificate = await _documents.GetCertificateAsync(payload.PatientId, body.CertificateId, ct);
        var isFirstSight = certificate is null;
        if (certificate is null)
        {
            certificate = new MedicalCertificate { PatientId = payload.PatientId, CertificateId = body.CertificateId };
            await _documents.AddCertificateAsync(certificate, ct);
        }

        certificate.CertificateNumber = body.CertificateNumber;
        certificate.IssuerTenantId = body.IssuerTenantId;
        certificate.IssuerFacilityId = body.IssuerFacilityId;
        certificate.IssuerName = body.IssuerName;
        certificate.DoctorName = body.DoctorName;
        certificate.DoctorPrcLicense = body.DoctorPrcLicense;
        certificate.DoctorPtrNumber = body.DoctorPtrNumber;
        certificate.Purpose = body.Purpose;
        certificate.Diagnosis = body.Diagnosis;
        certificate.Remarks = body.Remarks;
        certificate.RestDays = body.RestDays;
        certificate.ValidFrom = PatientDocumentStore.Utc(body.ValidFrom);
        certificate.ValidTo = PatientDocumentStore.Utc(body.ValidTo);
        certificate.IssuedAt = PatientDocumentStore.Utc(body.IssuedAtUtc);
        certificate.VerificationToken = FirstNonEmpty(payload.VerificationToken, body.VerificationToken);
        certificate.VerificationUrl = FirstNonEmpty(payload.VerificationUrl, body.VerificationUrl);

        await AttachOfficialDocumentFileAsync(
            certificate,
            payload.PatientId,
            body.CertificateId,
            "medical-certificates",
            payload.OfficialPdfBase64,
            payload.OfficialPdfFileName,
            payload.OfficialPdfContentType,
            $"MedicalCertificate-{body.CertificateNumber}.pdf",
            ct);

        if (isFirstSight)
            await _notifier.NotifyAsync(
                payload.PatientId, NotificationType.System, "Medical certificate issued",
                $"{body.DoctorName} of {body.IssuerName} issued a medical certificate.",
                "medicalCertificate", body.CertificateId, ct);

        return true;
    }

    private async Task<bool> ApplyReferralLetterAsync(PatientDocumentIssuedPayload payload, CancellationToken ct)
    {
        var body = ReadBody<ReferralLetterIssuedPayload>(payload);
        if (body is null || body.ReferralId != payload.DocumentId || body.PatientId != payload.PatientId
            || !Same(body.IssuerTenantId, payload.IssuerTenantId) || !Same(body.IssuerFacilityId, payload.IssuerFacilityId))
            return false;

        var referral = await _documents.GetReferralLetterAsync(payload.PatientId, body.ReferralId, ct);
        var isFirstSight = referral is null;
        if (referral is null)
        {
            referral = new ReferralLetter { PatientId = payload.PatientId, ReferralId = body.ReferralId };
            await _documents.AddReferralLetterAsync(referral, ct);
        }

        referral.ReferralNumber = body.ReferralNumber;
        referral.IssuerTenantId = body.IssuerTenantId;
        referral.IssuerFacilityId = body.IssuerFacilityId;
        referral.IssuerName = body.IssuerName;
        referral.ReferringDoctorName = body.ReferringDoctorName;
        referral.ReferringDoctorPrcLicense = body.ReferringDoctorPrcLicense;
        referral.ReferredToDoctor = body.ReferredToDoctor;
        referral.ReferredToFacility = body.ReferredToFacility;
        referral.ReferredDepartment = body.ReferredDepartment;
        referral.Urgency = string.IsNullOrWhiteSpace(body.Urgency) ? "Routine" : body.Urgency;
        referral.ReasonForReferral = body.ReasonForReferral;
        referral.ProvisionalDiagnosis = body.ProvisionalDiagnosis;
        referral.ClinicalSummary = body.ClinicalSummary;
        referral.CurrentMedications = body.CurrentMedications;
        referral.AttachedDiagnostics = body.AttachedDiagnostics;
        referral.ReferralDate = PatientDocumentStore.Utc(body.ReferralDate);
        referral.IssuedAt = PatientDocumentStore.Utc(body.IssuedAtUtc);
        referral.VerificationToken = FirstNonEmpty(payload.VerificationToken, body.VerificationToken);
        referral.VerificationUrl = FirstNonEmpty(payload.VerificationUrl, body.VerificationUrl);

        await AttachOfficialDocumentFileAsync(
            referral,
            payload.PatientId,
            body.ReferralId,
            "referral-letters",
            payload.OfficialPdfBase64,
            payload.OfficialPdfFileName,
            payload.OfficialPdfContentType,
            $"ReferralLetter-{body.ReferralNumber}.pdf",
            ct);

        if (isFirstSight)
            await _notifier.NotifyAsync(
                payload.PatientId, NotificationType.System, "Referral letter issued",
                $"{body.ReferringDoctorName} of {body.IssuerName} issued a referral letter to {body.ReferredToFacility}.",
                "referralLetter", body.ReferralId, ct);

        return true;
    }

    private async Task<bool> ApplyDispenseReceiptAsync(PatientDocumentIssuedPayload payload, CancellationToken ct)
    {
        var body = ReadBody<PrescriptionDispensedEvent>(payload);
        if (body is null || body.PrescriptionId == Guid.Empty
            || !Same(body.PharmacyTenantId, payload.IssuerTenantId) || !Same(body.PharmacyFacilityId, payload.IssuerFacilityId)
            || (body.PatientId is { } bodyPatient && bodyPatient != payload.PatientId))
            return false;

        var dispensedAt = PatientDocumentStore.Utc(body.DispensedAt);
        var rx = await PatientDocumentStore.GetOrCreatePrescriptionAsync(
            _documents, payload.PatientId, body.PrescriptionId, body.OrderingTenantId, body.OrderingFacilityId, dispensedAt, ct);

        if (!PatientDocumentStore.IsCurrent(dispensedAt, rx.StageChangedAt))
            return true;

        var wasDispensed = rx.Stage == PrescriptionStage.Dispensed;
        rx.Stage = PrescriptionStage.Dispensed;
        rx.StageChangedAt = dispensedAt;
        rx.DispensedAt = dispensedAt;
        rx.ReceiptNumber = body.ReceiptNumber;
        rx.PharmacyName = body.PharmacyFacilityName;
        if (string.IsNullOrEmpty(rx.PrescriptionNumber))
            rx.PrescriptionNumber = body.PrescriptionNumber;

        if (!wasDispensed)
            await _notifier.NotifyAsync(
                payload.PatientId, NotificationType.System, "Prescription dispensed",
                $"{body.PharmacyFacilityName} dispensed your prescription{ReceiptSuffix(body.ReceiptNumber)}.",
                "prescription", body.PrescriptionId, ct);

        return true;
    }

    private static bool HasJsonProperty(JsonElement obj, string propertyName)
    {
        foreach (var prop in obj.EnumerateObject())
        {
            if (string.Equals(prop.Name, propertyName, StringComparison.OrdinalIgnoreCase))
                return true;
        }
        return false;
    }

    private static T? ReadBody<T>(PatientDocumentIssuedPayload payload) where T : class
    {
        if (payload.Body is not { ValueKind: JsonValueKind.Object } body)
            return null;

        try
        {
            return body.Deserialize<T>(InteropJson.Options);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static bool Same(string? a, string? b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);

    private static string TitleOr(PatientDocumentIssuedPayload payload, string fallback) =>
        string.IsNullOrWhiteSpace(payload.Title) ? fallback : payload.Title;

    private static string? FirstNonEmpty(params string?[] values) => values.FirstOrDefault(v => !string.IsNullOrWhiteSpace(v));

    private static string? Truncate(string? value, int maxLength)
    {
        if (string.IsNullOrEmpty(value)) return value;
        return value.Length <= maxLength ? value : value[..maxLength];
    }

    private static string ReceiptSuffix(string? receiptNumber) =>
        string.IsNullOrWhiteSpace(receiptNumber) ? string.Empty : $" (receipt {receiptNumber})";
}
