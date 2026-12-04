using System;
using System.Collections.Generic;
using ClinicEz.Clinic.Application.Features.Documents.DTOs;

namespace ClinicEz.Clinic.Application.Common.Interfaces;

public sealed record PatientDocumentAttachment(
    string DocumentType,
    Guid DocumentId,
    string ReferenceNumber,
    string FileName,
    string ContentType,
    byte[] Content);

public sealed record PatientDocumentEmailRequest(
    string TenantId,
    Guid ClinicId,
    string ClinicName,
    string? ClinicContact,
    Guid PatientId,
    string PatientName,
    string RecipientEmail,
    DateTime DocumentDate,
    string Subject,
    string DocumentSummary,
    string SourceType,
    Guid SourceId,
    Guid? RequestedByStaffId,
    string? RequestedByName,
    IReadOnlyList<PatientDocumentAttachment> Attachments,
    string? NoticeNote = null,
    IReadOnlyList<string>? Warnings = null,
    string? IdempotencyKey = null);

/// <summary>
/// Enqueues patient-facing signed document copies as a single <c>notification.email.requested</c> interop message
/// inside the caller's database transaction. Fully stateless: every call enqueues a fresh delivery attempt.
/// </summary>
public interface IPatientDocumentEmailService
{
    public const int MaxAttachments = 10;
    public const int MaxTotalAttachmentBytes = 5 * 1024 * 1024; // 5 MiB raw (~7 MiB base64 < 8 MiB hub ceiling)

    bool TryValidateRecipientEmail(string? email, out string normalizedEmail);

    bool IsAllowedContentType(string? contentType);

    EmailDocumentsResponseDto EnqueueDocumentsEmail(PatientDocumentEmailRequest request);
}
