using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Mail;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Portal.Application.Features.Notifications;
using ClinicEz.Portal.Application.Interfaces;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using Hangfire;
using Hangfire.Server;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Portal.Infrastructure.Notifications;

public sealed class EmailDispatchJob(
    IEmailTemplateRenderer renderer,
    IEmailSender sender,
    ILogger<EmailDispatchJob> logger,
    IInteropPublisher? publisher = null,
    IApplicationDbContext? dbContext = null) : IEmailDispatchJob
{
    public const int MaxRetryAttempts = 5;
    private const int MaxSubjectLength = 300;
    private const int MaxDisplayNameLength = 100;

    [AutomaticRetry(Attempts = MaxRetryAttempts, DelaysInSeconds = [30, 60, 300, 900, 3600], LogEvents = true, OnAttemptsExceeded = AttemptsExceededAction.Fail)]
    public Task SendEmailAsync(NotificationEmailRequestedPayload payload, Guid correlationId, CancellationToken ct) =>
        ExecuteSendAsync(payload, correlationId, replyTo: null, retryCount: 0, ct);

    public Task SendEmailAsync(NotificationEmailRequestedPayload payload, Guid correlationId, Party? replyTo, CancellationToken ct) =>
        ExecuteSendAsync(payload, correlationId, replyTo, retryCount: 0, ct);

    [AutomaticRetry(Attempts = MaxRetryAttempts, DelaysInSeconds = [30, 60, 300, 900, 3600], LogEvents = true, OnAttemptsExceeded = AttemptsExceededAction.Fail)]
    public Task SendEmailWithCallbackAsync(
        NotificationEmailRequestedPayload payload,
        Guid correlationId,
        Party? replyTo,
        PerformContext? performContext,
        CancellationToken ct)
    {
        var retryCount = performContext?.GetJobParameter<int>("RetryCount") ?? 0;
        return ExecuteSendAsync(payload, correlationId, replyTo, retryCount, ct);
    }

    internal async Task ExecuteSendAsync(
        NotificationEmailRequestedPayload payload,
        Guid correlationId,
        Party? replyTo,
        int retryCount,
        CancellationToken ct)
    {
        var to = payload.To?.Trim() ?? string.Empty;
        var subject = payload.Subject?.Trim() ?? string.Empty;

        if (!IsSingleEmailAddress(to) || !IsSafeSubject(subject))
        {
            logger.LogWarning("Dropping email job {CorrelationId} ({Template}): invalid recipient '{To}' or subject.", correlationId, payload.TemplateKey, to);
            await TryPublishStatusAsync(payload, correlationId, replyTo, "Failed", "Recipient email address or subject is invalid.", ct);
            return;
        }

        RenderedEmail rendered;
        try
        {
            rendered = renderer.Render(payload.TemplateKey, subject, payload.Model ?? new Dictionary<string, string>());
        }
        catch (EmailTemplateException ex)
        {
            logger.LogWarning("Dropping email job {CorrelationId} ({Template}): template error: {Reason}", correlationId, payload.TemplateKey, ex.Message);
            await TryPublishStatusAsync(payload, correlationId, replyTo, "Failed", $"Email template error: {ex.Message}", ct);
            return;
        }

        if (!EmailAttachmentValidator.TryValidateAndDecode(payload.TemplateKey, payload.Attachments, out var attachments, out var attachmentError))
        {
            logger.LogWarning("Dropping email job {CorrelationId} ({Template}): attachment validation error: {Reason}", correlationId, payload.TemplateKey, attachmentError);
            await TryPublishStatusAsync(payload, correlationId, replyTo, "Failed", attachmentError ?? "Invalid email attachments.", ct);
            return;
        }

        var message = new EmailMessage(
            to,
            subject,
            rendered.Html,
            rendered.Text,
            SafeDisplayName(payload.FromFacilityName),
            rendered.ReplyTo,
            attachments);

        try
        {
            await sender.SendAsync(message, ct);
            logger.LogInformation(
                "Hangfire successfully dispatched email job {CorrelationId} ({Template}) to {To} with {AttachmentCount} attachment(s).",
                correlationId, payload.TemplateKey, to, attachments?.Count ?? 0);
        }
        catch (Exception ex)
        {
            logger.LogError(
                ex,
                "Failed to send email job {CorrelationId} ({Template}) to {To} via SMTP (attempt {Attempt}/{MaxAttempts}): {Message}.",
                correlationId, payload.TemplateKey, to, retryCount + 1, MaxRetryAttempts + 1, ex.Message);

            // Publish failure callback only when retries are exhausted so transient attempts do not spam staff.
            if (retryCount >= MaxRetryAttempts)
            {
                await TryPublishStatusAsync(payload, correlationId, replyTo, "Failed", SanitizeFailureMessage(ex), ct);
            }

            throw;
        }

        // Delivery succeeded: emit async status callback safely without causing SMTP re-send if callback persistence fails.
        await TryPublishStatusAsync(payload, correlationId, replyTo, "Sent", errorMessage: null, ct);
    }

    private async Task TryPublishStatusAsync(
        NotificationEmailRequestedPayload payload,
        Guid correlationId,
        Party? replyTo,
        string status,
        string? errorMessage,
        CancellationToken ct)
    {
        if (publisher is null || dbContext is null || replyTo is null || payload.DeliveryContext is null || replyTo.Kind != PartyKind.Facility)
        {
            return;
        }

        try
        {
            publisher.Enqueue(
                InteropTypes.NotificationEmailStatus,
                Party.Portal,
                replyTo,
                correlationId,
                new NotificationEmailStatusPayload
                {
                    RequestCorrelationId = correlationId,
                    TemplateKey = payload.TemplateKey,
                    RecipientEmail = payload.To?.Trim() ?? string.Empty,
                    Status = status,
                    ErrorMessage = errorMessage,
                    CompletedAtUtc = DateTime.UtcNow,
                    DeliveryContext = payload.DeliveryContext
                });

            await dbContext.SaveChangesAsync(ct);
        }
        catch (Exception ex)
        {
            logger.LogError(
                ex,
                "Failed to publish NotificationEmailStatus ({Status}) callback for correlation {CorrelationId} to {Target}.",
                status, correlationId, replyTo.Address);
        }
    }

    private static string SanitizeFailureMessage(Exception ex) => ex switch
    {
        InvalidOperationException => "Mail server is not configured or unavailable. Please contact clinic administration.",
        TimeoutException => "Mail server timed out while sending the email after multiple retries.",
        _ => "Mail server rejected or could not deliver the email after multiple retries. Please verify the patient's email address and try again."
    };

    private static bool IsSingleEmailAddress(string value) =>
        value.Length is > 0 and <= 254
        && !value.Any(c => char.IsControl(c) || c is ',' or ';' or ' ')
        && MailAddress.TryCreate(value, out var parsed) && parsed.Address == value;

    private static bool IsSafeSubject(string value) =>
        value.Length is > 0 and <= MaxSubjectLength && !value.Any(char.IsControl);

    private static string? SafeDisplayName(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;

        var cleaned = new string(value.Where(c => !char.IsControl(c) && c is not ('"' or '<' or '>' or '\\')).ToArray()).Trim();
        if (cleaned.Length == 0) return null;
        return cleaned.Length > MaxDisplayNameLength ? cleaned[..MaxDisplayNameLength] : cleaned;
    }
}
