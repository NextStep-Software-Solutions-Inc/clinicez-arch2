using System;
using System.Collections.Generic;

namespace ClinicEz.Shared.Interoperability;

/// <summary>
/// Well-known template keys shared between producers and <c>portal-api</c>'s <c>EmailTemplateRenderer</c>.
/// </summary>
public static class NotificationEmailTemplates
{
    public const string AppointmentBookingConfirmation = "appointment.booking.confirmation";
    public const string ClinicPatientDocuments = "clinic.patient.documents";
}

/// <summary>
/// A binary attachment carried inside a <see cref="NotificationEmailRequestedPayload"/>.
/// Portal-api enforces template allowlists, allowed MIME types, file count, and total decoded byte limits.
/// </summary>
public sealed record EmailAttachmentDto
{
    public string FileName { get; init; } = string.Empty;
    public string ContentType { get; init; } = "application/pdf";
    public string ContentBase64 { get; init; } = string.Empty;
}

/// <summary>
/// Zero-PHI attribution metadata echoed back in <see cref="NotificationEmailStatusPayload"/> so the originating
/// clinic can notify the requesting staff member once async Hangfire/SMTP delivery succeeds or permanently fails.
/// </summary>
public sealed record EmailDeliveryContextDto
{
    public Guid? RequestedByStaffId { get; init; }
    public string? RequestedByName { get; init; }
    public string? DocumentSummary { get; init; }
    public string? SourceType { get; init; }
    public string? SourceId { get; init; }
    public Guid? PatientId { get; init; }
}

/// <summary>
/// Any service -> portal-api (<c>InteropTypes.NotificationEmailRequested</c>). Asks the portal to send a
/// templated email from the unified mail server. Only templates registered in portal-api can be requested:
/// a requester never supplies a raw body, so the mail server cannot be used as an open relay.
/// </summary>
public sealed record NotificationEmailRequestedPayload
{
    public string To { get; init; } = string.Empty;
    public string Subject { get; init; } = string.Empty;

    /// <summary>Registered template, for example <c>staff.invitation</c>.</summary>
    public string TemplateKey { get; init; } = string.Empty;

    /// <summary>Template values. They are HTML-encoded by the portal before rendering.</summary>
    public Dictionary<string, string> Model { get; init; } = new();

    /// <summary>Shown as the sender name (for example the facility), when the template supports it.</summary>
    public string? FromFacilityName { get; init; }

    /// <summary>Optional binary attachments (accepted only for explicitly allowlisted templates in portal-api).</summary>
    public List<EmailAttachmentDto>? Attachments { get; init; }

    /// <summary>Optional attribution metadata requesting an async <c>notification.email.status</c> callback to the sender.</summary>
    public EmailDeliveryContextDto? DeliveryContext { get; init; }
}

/// <summary>
/// Portal-api -> requesting facility (<c>InteropTypes.NotificationEmailStatus</c>). Published asynchronously by
/// Hangfire <c>EmailDispatchJob</c> once email delivery succeeds (<c>Sent</c>) or permanently fails (<c>Failed</c>).
/// </summary>
public sealed record NotificationEmailStatusPayload
{
    public Guid RequestCorrelationId { get; init; }
    public string TemplateKey { get; init; } = string.Empty;
    public string RecipientEmail { get; init; } = string.Empty;

    /// <summary><c>Sent</c> or <c>Failed</c>.</summary>
    public string Status { get; init; } = string.Empty;

    public string? ErrorMessage { get; init; }
    public DateTime CompletedAtUtc { get; init; } = DateTime.UtcNow;
    public EmailDeliveryContextDto? DeliveryContext { get; init; }
}
