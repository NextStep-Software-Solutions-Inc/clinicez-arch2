using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Documents.DTOs;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Services;

public sealed class PatientDocumentEmailService : IPatientDocumentEmailService
{
    private static readonly HashSet<string> AllowedContentTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "application/pdf",
        "image/jpeg",
        "image/png"
    };

    private readonly IInteropPublisher _publisher;
    private readonly ILogger<PatientDocumentEmailService> _logger;

    public PatientDocumentEmailService(
        IInteropPublisher publisher,
        ILogger<PatientDocumentEmailService> logger)
    {
        _publisher = publisher;
        _logger = logger;
    }

    public bool TryValidateRecipientEmail(string? email, out string normalizedEmail)
    {
        normalizedEmail = string.Empty;
        if (string.IsNullOrWhiteSpace(email))
        {
            return false;
        }

        var trimmed = email.Trim();
        if (trimmed.Length > 254)
        {
            return false;
        }

        foreach (var ch in trimmed)
        {
            if (char.IsControl(ch) || char.IsWhiteSpace(ch) || ch == ',' || ch == ';')
            {
                return false;
            }
        }

        if (!MailAddress.TryCreate(trimmed, out var parsed) ||
            !string.Equals(parsed.Address, trimmed, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var atIndex = parsed.Address.IndexOf('@');
        if (atIndex <= 0 || atIndex >= parsed.Address.Length - 1)
        {
            return false;
        }

        var domain = parsed.Address[(atIndex + 1)..];
        if (!domain.Contains('.') || domain.StartsWith('.') || domain.EndsWith('.'))
        {
            return false;
        }

        normalizedEmail = parsed.Address;
        return true;
    }

    public bool IsAllowedContentType(string? contentType)
    {
        if (string.IsNullOrWhiteSpace(contentType))
        {
            return false;
        }

        var normalized = contentType.Split(';')[0].Trim();
        return AllowedContentTypes.Contains(normalized);
    }

    public EmailDocumentsResponseDto EnqueueDocumentsEmail(PatientDocumentEmailRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (!TryValidateRecipientEmail(request.RecipientEmail, out var recipientEmail))
        {
            throw new BadRequestException("Patient does not have a valid email address on file. Update Patient Demographics to send document copies.");
        }

        if (request.Attachments == null || request.Attachments.Count == 0)
        {
            throw new BadRequestException("At least one signed document attachment is required to send an email.");
        }

        if (request.Attachments.Count > IPatientDocumentEmailService.MaxAttachments)
        {
            throw new BadRequestException($"Cannot attach more than {IPatientDocumentEmailService.MaxAttachments} documents in a single email. Please email individual documents separately.");
        }

        long totalBytes = 0;
        var dtoAttachments = new List<EmailAttachmentDto>(request.Attachments.Count);
        var summaries = new List<EmailedDocumentSummaryDto>(request.Attachments.Count);
        var documentLines = new List<string>(request.Attachments.Count);

        foreach (var attachment in request.Attachments)
        {
            if (attachment.Content == null || attachment.Content.Length == 0)
            {
                throw new BadRequestException($"Document '{attachment.FileName}' is empty and cannot be emailed.");
            }

            var contentType = (attachment.ContentType ?? string.Empty).Split(';')[0].Trim();
            if (!AllowedContentTypes.Contains(contentType))
            {
                throw new BadRequestException($"Unsupported attachment file type '{contentType}'. Only PDF, JPEG, and PNG documents can be emailed.");
            }

            totalBytes += attachment.Content.Length;
            if (totalBytes > IPatientDocumentEmailService.MaxTotalAttachmentBytes)
            {
                throw new BadRequestException("Total document attachment size exceeds the 5 MB email limit. Please download or send large reports individually.");
            }

            var safeFileName = SanitizeFileName(attachment.FileName);
            dtoAttachments.Add(new EmailAttachmentDto
            {
                FileName = safeFileName,
                ContentType = contentType,
                ContentBase64 = Convert.ToBase64String(attachment.Content)
            });

            summaries.Add(new EmailedDocumentSummaryDto(
                attachment.DocumentType,
                attachment.DocumentId,
                attachment.ReferenceNumber,
                safeFileName,
                attachment.Content.Length));

            documentLines.Add(FormatDocumentLine(attachment));
        }

        var clinicName = string.IsNullOrWhiteSpace(request.ClinicName)
            ? "Clinic EZ Partner Clinic"
            : request.ClinicName.Trim();

        var subject = string.IsNullOrWhiteSpace(request.Subject)
            ? $"Your Signed Clinic Documents from {clinicName}"
            : request.Subject.Trim();

        var model = new Dictionary<string, string>
        {
            ["patientName"] = string.IsNullOrWhiteSpace(request.PatientName) ? "Patient" : request.PatientName.Trim(),
            ["clinicName"] = clinicName,
            ["documentDate"] = request.DocumentDate.ToString("MMMM dd, yyyy", CultureInfo.InvariantCulture),
            ["documentList"] = string.Join("\n", documentLines)
        };

        if (!string.IsNullOrWhiteSpace(request.ClinicContact))
        {
            model["clinicContact"] = request.ClinicContact.Trim();
        }

        if (!string.IsNullOrWhiteSpace(request.NoticeNote))
        {
            model["noticeNote"] = request.NoticeNote.Trim();
        }

        var correlationId = ResolveCorrelationId(request.IdempotencyKey);
        var tenantId = string.IsNullOrWhiteSpace(request.TenantId) ? "default" : request.TenantId.Trim();

        var payload = new NotificationEmailRequestedPayload
        {
            To = recipientEmail,
            Subject = subject,
            TemplateKey = NotificationEmailTemplates.ClinicPatientDocuments,
            Model = model,
            FromFacilityName = clinicName,
            Attachments = dtoAttachments,
            DeliveryContext = new EmailDeliveryContextDto
            {
                RequestedByStaffId = request.RequestedByStaffId,
                RequestedByName = request.RequestedByName,
                DocumentSummary = request.DocumentSummary,
                SourceType = request.SourceType,
                SourceId = request.SourceId.ToString(),
                PatientId = request.PatientId
            }
        };

        _publisher.Enqueue(
            InteropTypes.NotificationEmailRequested,
            Party.ForFacility(tenantId, request.ClinicId.ToString(), FacilityType.Clinic),
            Party.Portal,
            correlationId,
            payload);

        _logger.LogInformation(
            "Enqueued patient document email {CorrelationId} for clinic {ClinicId} ({SourceType}:{SourceId}, Attachments={AttachmentCount}, TotalBytes={TotalBytes}, RequestedByStaff={StaffId}).",
            correlationId,
            request.ClinicId,
            request.SourceType,
            request.SourceId,
            summaries.Count,
            totalBytes,
            request.RequestedByStaffId);

        return new EmailDocumentsResponseDto(
            correlationId,
            recipientEmail,
            summaries.Count,
            summaries,
            request.Warnings is { Count: > 0 } ? request.Warnings : null);
    }

    private static Guid ResolveCorrelationId(string? idempotencyKey)
    {
        if (string.IsNullOrWhiteSpace(idempotencyKey))
        {
            return Guid.NewGuid();
        }

        var trimmed = idempotencyKey.Trim();
        if (Guid.TryParse(trimmed, out var parsed))
        {
            return parsed;
        }

        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"doc-email:{trimmed}"));
        var guidBytes = new byte[16];
        Array.Copy(hash, guidBytes, 16);
        return new Guid(guidBytes);
    }

    private static string SanitizeFileName(string? fileName)
    {
        var baseName = Path.GetFileName((fileName ?? string.Empty).Trim());
        if (string.IsNullOrWhiteSpace(baseName))
        {
            return "Document.pdf";
        }

        var sb = new StringBuilder(Math.Min(baseName.Length, 160));
        foreach (var ch in baseName)
        {
            if (char.IsControl(ch) || ch is '"' or '\'' or '\\' or '/' or ';' or '<' or '>' or '|' or ':' or '*' or '?')
            {
                sb.Append('_');
            }
            else
            {
                sb.Append(ch);
            }

            if (sb.Length >= 160)
            {
                break;
            }
        }

        var sanitized = sb.ToString().Trim();
        return string.IsNullOrWhiteSpace(sanitized) ? "Document.pdf" : sanitized;
    }

    private static string FormatDocumentLine(PatientDocumentAttachment attachment)
    {
        var label = attachment.DocumentType switch
        {
            "Prescription" => "Electronic Prescription",
            "MedicalCertificate" => "Medical Certificate",
            "ReferralLetter" => "Clinical Referral Letter",
            "LabRequisition" => "Diagnostic Lab Requisition Slip",
            "LabReport" => "Diagnostic Lab Report",
            _ => attachment.DocumentType
        };

        return string.IsNullOrWhiteSpace(attachment.ReferenceNumber)
            ? label
            : $"{label} (Ref: {attachment.ReferenceNumber})";
    }
}
