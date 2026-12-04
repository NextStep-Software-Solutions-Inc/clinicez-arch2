using System;
using System.Collections.Generic;

namespace ClinicEz.Clinic.Application.Features.Documents.DTOs;

public enum EmailDocumentKind
{
    Prescription,
    MedicalCertificate,
    ReferralLetter,
    LabRequisition,
    LabReport
}

public sealed record EmailedDocumentSummaryDto(
    string DocumentType,
    Guid DocumentId,
    string ReferenceNumber,
    string FileName,
    long SizeBytes);

public sealed record EmailDocumentsResponseDto(
    Guid CorrelationId,
    string RecipientEmail,
    int AttachmentCount,
    IReadOnlyList<EmailedDocumentSummaryDto> Documents,
    IReadOnlyList<string>? Warnings = null);

public sealed record EmailConsultationDocumentsRequest(
    bool? Wet = null,
    string? IdempotencyKey = null);

public sealed record EmailDocumentCopyRequest(
    bool? Wet = null,
    string? IdempotencyKey = null);

public sealed record EmailLabOrderDocumentRequest(
    string DocumentKind = "Requisition",
    bool? Wet = null,
    string? IdempotencyKey = null);
