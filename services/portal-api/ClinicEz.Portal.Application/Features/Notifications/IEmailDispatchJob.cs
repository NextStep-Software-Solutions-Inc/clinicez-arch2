using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;

namespace ClinicEz.Portal.Application.Features.Notifications;

/// <summary>
/// Background job that renders and dispatches an email message with automatic Hangfire retry policies.
/// </summary>
public interface IEmailDispatchJob
{
    Task SendEmailAsync(NotificationEmailRequestedPayload payload, Guid correlationId, CancellationToken ct);

    Task SendEmailAsync(NotificationEmailRequestedPayload payload, Guid correlationId, Party? replyTo, CancellationToken ct) =>
        SendEmailAsync(payload, correlationId, ct);
}
