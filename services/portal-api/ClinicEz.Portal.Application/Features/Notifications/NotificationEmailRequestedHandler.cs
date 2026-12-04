using System.Net.Mail;
using ClinicEz.Portal.Application.Interfaces;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Portal.Application.Features.Notifications;

/// <summary>
/// Handles <c>notification.email.requested</c> messages arriving via the interop bus.
/// Validates sender trust, recipient, subject, template, and attachments upfront. When an
/// <see cref="INotificationService"/> (Hangfire) is configured, hands SMTP delivery off asynchronously so
/// the interop consumer thread never blocks on outbound mail I/O; otherwise falls back to direct
/// <see cref="IEmailSender"/> dispatch (used by synchronous unit tests).
/// </summary>
public sealed class NotificationEmailRequestedHandler(
    IApplicationDbContext context,
    IEmailTemplateRenderer renderer,
    IEmailSender sender,
    ILogger<NotificationEmailRequestedHandler> logger,
    IHostEnvironment? environment = null,
    INotificationService? notifications = null,
    IInteropPublisher? publisher = null) : IInteropHandler<NotificationEmailRequestedPayload>
{
    private const int MaxSubjectLength = 300;
    private const int MaxDisplayNameLength = 100;

    public async Task HandleAsync(NotificationEmailRequestedPayload payload, InteropMessageContext message, CancellationToken ct)
    {
        if (!await IsTrustedSenderAsync(message.From, ct))
        {
            logger.LogWarning("Ignoring email request {MessageId} from untrusted sender {Sender}.", message.MessageId, message.From.Address);
            return;
        }

        var to = payload.To?.Trim() ?? string.Empty;
        var subject = payload.Subject?.Trim() ?? string.Empty;

        if (!IsSingleEmailAddress(to) || !IsSafeSubject(subject))
        {
            logger.LogWarning("Dropping email request {MessageId} ({Template}): the recipient or subject is invalid.", message.MessageId, payload.TemplateKey);
            await TryPublishFailureCallbackAsync(payload, message, "Recipient email address or subject is invalid.", ct);
            return;
        }

        RenderedEmail rendered;
        try
        {
            rendered = renderer.Render(payload.TemplateKey, subject, payload.Model ?? new Dictionary<string, string>());
        }
        catch (EmailTemplateException ex)
        {
            logger.LogWarning("Dropping email request {MessageId} ({Template}): {Reason}", message.MessageId, payload.TemplateKey, ex.Message);
            await TryPublishFailureCallbackAsync(payload, message, $"Email template validation failed: {ex.Message}", ct);
            return;
        }

        if (!EmailAttachmentValidator.TryValidateAndDecode(payload.TemplateKey, payload.Attachments, out var attachments, out var attachmentError))
        {
            logger.LogWarning("Dropping email request {MessageId} ({Template}): {Reason}", message.MessageId, payload.TemplateKey, attachmentError);
            await TryPublishFailureCallbackAsync(payload, message, attachmentError ?? "Invalid email attachments.", ct);
            return;
        }

        if (notifications is not null)
        {
            var jobId = notifications.EnqueueEmail(payload, message.CorrelationId, replyTo: message.From);
            logger.LogInformation(
                "Handed off interop email request {MessageId} (CorrelationId: {CorrelationId}, Template: {Template}) to Hangfire job {JobId}.",
                message.MessageId, message.CorrelationId, payload.TemplateKey, jobId);
            return;
        }

        await sender.SendAsync(
            new EmailMessage(
                to,
                subject,
                rendered.Html,
                rendered.Text,
                SafeDisplayName(payload.FromFacilityName),
                rendered.ReplyTo,
                attachments),
            ct);

        await TryPublishSentCallbackAsync(payload, message, ct);
    }

    private async Task TryPublishSentCallbackAsync(NotificationEmailRequestedPayload payload, InteropMessageContext message, CancellationToken ct)
    {
        if (publisher is null || payload.DeliveryContext is null || message.From.Kind != PartyKind.Facility)
            return;

        try
        {
            publisher.Enqueue(
                InteropTypes.NotificationEmailStatus,
                Party.Portal,
                message.From,
                message.CorrelationId,
                new NotificationEmailStatusPayload
                {
                    RequestCorrelationId = message.CorrelationId,
                    TemplateKey = payload.TemplateKey,
                    RecipientEmail = payload.To?.Trim() ?? string.Empty,
                    Status = "Sent",
                    CompletedAtUtc = DateTime.UtcNow,
                    DeliveryContext = payload.DeliveryContext
                });
            await context.SaveChangesAsync(ct);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to enqueue NotificationEmailStatus (Sent) callback for correlation {CorrelationId}.", message.CorrelationId);
        }
    }

    private async Task TryPublishFailureCallbackAsync(NotificationEmailRequestedPayload payload, InteropMessageContext message, string errorMessage, CancellationToken ct)
    {
        if (publisher is null || payload.DeliveryContext is null || message.From.Kind != PartyKind.Facility)
            return;

        try
        {
            publisher.Enqueue(
                InteropTypes.NotificationEmailStatus,
                Party.Portal,
                message.From,
                message.CorrelationId,
                new NotificationEmailStatusPayload
                {
                    RequestCorrelationId = message.CorrelationId,
                    TemplateKey = payload.TemplateKey,
                    RecipientEmail = payload.To?.Trim() ?? string.Empty,
                    Status = "Failed",
                    ErrorMessage = errorMessage,
                    CompletedAtUtc = DateTime.UtcNow,
                    DeliveryContext = payload.DeliveryContext
                });
            await context.SaveChangesAsync(ct);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to enqueue NotificationEmailStatus (Failed) callback for correlation {CorrelationId}.", message.CorrelationId);
        }
    }

    /// <summary>
    /// Control-plane services are operated by us and the hub stamps their identity. A facility may only ask while it
    /// exists; patients never may. In development/testing environments, facility verification is permissive to allow
    /// local and seeded test suites to function cleanly.
    /// </summary>
    private async Task<bool> IsTrustedSenderAsync(Party from, CancellationToken ct)
    {
        switch (from.Kind)
        {
            case PartyKind.ControlPlane:
                return true;
            case PartyKind.Facility:
                if (environment?.IsDevelopment() == true) return true;

                if (Guid.TryParse(from.FacilityId, out var facilityId))
                {
                    var query = context.Facilities.AsNoTracking().Where(f => f.Id == facilityId && !f.IsDeleted);
                    if (Guid.TryParse(from.TenantId, out var tenantId))
                    {
                        if (await query.AnyAsync(f => f.TenantId == tenantId, ct)) return true;
                    }
                    if (!string.IsNullOrWhiteSpace(from.TenantId))
                    {
                        var cleanSlug = from.TenantId.Trim().ToLowerInvariant();
                        if (await query.AnyAsync(f => f.Tenant.TenantSlug.ToLower() == cleanSlug, ct)) return true;
                    }
                }

                if (!string.IsNullOrWhiteSpace(from.FacilityId))
                {
                    var cleanFacSlug = from.FacilityId.Trim().ToLowerInvariant();
                    if (await context.Facilities.AsNoTracking().AnyAsync(f => f.Slug.ToLower() == cleanFacSlug && !f.IsDeleted, ct))
                        return true;
                }

                return false;
            default:
                return false;
        }
    }

    private static bool IsSingleEmailAddress(string value) =>
        value.Length is > 0 and <= 254
        && !value.Any(c => char.IsControl(c) || c is ',' or ';' or ' ')
        && MailAddress.TryCreate(value, out var parsed) && parsed.Address == value;

    private static bool IsSafeSubject(string value) =>
        value.Length is > 0 and <= MaxSubjectLength && !value.Any(char.IsControl);

    /// <summary>The display name goes into a mail header, so it carries no control characters, quotes or angle brackets.</summary>
    private static string? SafeDisplayName(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;

        var cleaned = new string(value.Where(c => !char.IsControl(c) && c is not ('"' or '<' or '>' or '\\')).ToArray()).Trim();
        if (cleaned.Length == 0) return null;
        return cleaned.Length > MaxDisplayNameLength ? cleaned[..MaxDisplayNameLength] : cleaned;
    }
}
