using System;
using System.Threading;
using ClinicEz.Portal.Application.Features.Notifications;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using Hangfire;

namespace ClinicEz.Portal.Infrastructure.Notifications;

public sealed class HangfireNotificationService(IBackgroundJobClient backgroundJobClient) : INotificationService
{
    public string EnqueueEmail(NotificationEmailRequestedPayload payload, Guid correlationId) =>
        backgroundJobClient.Enqueue<EmailDispatchJob>(job => job.SendEmailAsync(payload, correlationId, CancellationToken.None));

    public string EnqueueEmail(NotificationEmailRequestedPayload payload, Guid correlationId, Party? replyTo) =>
        replyTo is null
            ? EnqueueEmail(payload, correlationId)
            : backgroundJobClient.Enqueue<EmailDispatchJob>(job =>
                job.SendEmailWithCallbackAsync(payload, correlationId, replyTo, null, CancellationToken.None));
}
