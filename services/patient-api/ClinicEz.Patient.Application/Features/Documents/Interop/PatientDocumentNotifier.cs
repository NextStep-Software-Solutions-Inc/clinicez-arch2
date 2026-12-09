using System.Text.Json;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Patient.Application.Features.Documents.Interop;

/// <summary>Records what a facility sent as a notification the patient sees in the app and dispatches a zero-PHI push alert.</summary>
public sealed class PatientDocumentNotifier
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly INotificationRepository _notifications;
    private readonly IDeviceSessionRepository? _deviceSessions;
    private readonly IPushNotificationService? _pushService;
    private readonly ILogger<PatientDocumentNotifier>? _logger;

    public PatientDocumentNotifier(
        INotificationRepository notifications,
        IDeviceSessionRepository? deviceSessions = null,
        IPushNotificationService? pushService = null,
        ILogger<PatientDocumentNotifier>? logger = null)
    {
        _notifications = notifications;
        _deviceSessions = deviceSessions;
        _pushService = pushService;
        _logger = logger;
    }

    public async Task NotifyAsync(
        Guid patientId,
        NotificationType type,
        string title,
        string body,
        string kind,
        Guid documentId,
        CancellationToken cancellationToken)
    {
        await _notifications.AddAsync(new Notification
        {
            PatientId = patientId,
            Type = type,
            Category = NotificationCategory.Clinic,
            Title = title,
            Body = body,
            SourceId = documentId.ToString(),
            Payload = JsonSerializer.Serialize(new { kind, documentId }, Json)
        }, cancellationToken);

        if (_deviceSessions is null || _pushService is null)
        {
            return;
        }

        try
        {
            var sessions = await _deviceSessions.GetActiveByPatientIdAsync(patientId, cancellationToken);
            var tokens = sessions
                .Select(s => s.PushToken)
                .Where(t => !string.IsNullOrWhiteSpace(t))
                .Distinct()
                .ToList();

            foreach (var token in tokens)
            {
                try
                {
                    await _pushService.SendPushNotificationAsync(
                        token!,
                        "New Health Record",
                        "A connected healthcare facility shared an update in Clinic EZ.",
                        "records",
                        cancellationToken);
                }
                catch (Exception ex)
                {
                    _logger?.LogWarning(ex, "Could not dispatch document push notification for patient {PatientId}.", patientId);
                }
            }
        }
        catch (Exception ex)
        {
            _logger?.LogWarning(ex, "Could not resolve device sessions for document push delivery for patient {PatientId}.", patientId);
        }
    }
}
