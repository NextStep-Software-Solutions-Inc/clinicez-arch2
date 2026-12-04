using System;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;

namespace ClinicEz.Portal.Application.Features.Notifications;

/// <summary>
/// Entry point for dispatching notifications in portal-api by enqueuing them into Hangfire background jobs.
/// </summary>
public interface INotificationService
{
    /// <summary>
    /// Enqueues the email request into Hangfire for resilient background delivery.
    /// Returns the Hangfire job ID.
    /// </summary>
    string EnqueueEmail(NotificationEmailRequestedPayload payload, Guid correlationId);

    /// <summary>
    /// Enqueues the email request into Hangfire with an optional originating <paramref name="replyTo"/> party
    /// so <c>EmailDispatchJob</c> can publish an async <c>notification.email.status</c> callback upon completion.
    /// </summary>
    string EnqueueEmail(NotificationEmailRequestedPayload payload, Guid correlationId, Party? replyTo) =>
        EnqueueEmail(payload, correlationId);
}
