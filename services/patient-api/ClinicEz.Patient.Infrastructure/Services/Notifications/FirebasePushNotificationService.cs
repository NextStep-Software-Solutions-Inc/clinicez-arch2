using System.IO;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using FirebaseAdmin;
using FirebaseAdmin.Messaging;
using Google.Apis.Auth.OAuth2;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using ClinicEz.Patient.Application.Common.Interfaces;

namespace ClinicEz.Patient.Infrastructure.Services.Notifications;

public sealed class FirebasePushNotificationService : IPushNotificationService
{
    internal const string ExpoPushEndpoint = "https://exp.host/--/api/v2/push/send";

    private readonly ILogger<FirebasePushNotificationService> _logger;
    private readonly IHttpClientFactory? _httpClientFactory;
    private readonly bool _isConfigured;

    public FirebasePushNotificationService(
        IConfiguration configuration,
        ILogger<FirebasePushNotificationService> logger,
        IHttpClientFactory? httpClientFactory = null)
    {
        _logger = logger;
        _httpClientFactory = httpClientFactory;

        var serviceAccountFilePath = configuration["Firebase:ServiceAccountFilePath"];
        var serviceAccountJson = configuration["Firebase:ServiceAccountJson"];
        try
        {
            if (FirebaseApp.DefaultInstance == null)
            {
                if (!string.IsNullOrWhiteSpace(serviceAccountFilePath) && File.Exists(serviceAccountFilePath))
                {
                    if (_logger.IsEnabled(LogLevel.Information))
                    {
                        _logger.LogInformation("Firebase:ServiceAccountFilePath provided. Using file {FilePath}.", serviceAccountFilePath);
                    }
                    FirebaseApp.Create(new AppOptions
                    {
                        Credential = CredentialFactory.FromFile<ServiceAccountCredential>(serviceAccountFilePath).ToGoogleCredential()
                    });
                }
                else if (!string.IsNullOrWhiteSpace(serviceAccountJson))
                {
                    _logger.LogInformation("Firebase:ServiceAccountJson provided. Using raw JSON string.");
                    FirebaseApp.Create(new AppOptions
                    {
                        Credential = CredentialFactory.FromJson<ServiceAccountCredential>(serviceAccountJson).ToGoogleCredential()
                    });
                }
                else
                {
                    _logger.LogInformation("No Firebase credentials configured explicitly. Attempting to use Google Application Default Credentials (ADC).");
                    FirebaseApp.Create(new AppOptions
                    {
                        Credential = GoogleCredential.GetApplicationDefault()
                    });
                }
            }
            _isConfigured = true;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "FirebaseAdmin is not configured; native FCM direct tokens will be skipped while Expo Push tokens remain active.");
        }
    }

    public static bool IsExpoPushToken(string? token) =>
        !string.IsNullOrWhiteSpace(token) &&
        (token.StartsWith("ExponentPushToken[", StringComparison.Ordinal) ||
         token.StartsWith("ExpoPushToken[", StringComparison.Ordinal));

    public static string ResolveAndroidChannelId(string? action) =>
        action?.Trim().ToLowerInvariant() switch
        {
            "appointment" => "appointments",
            "reminder" => "reminders",
            "messages" => "messages",
            "clinic" => "clinic",
            _ => "default"
        };

    public static object BuildExpoPushPayload(string token, string title, string body, string action) => new
    {
        to = token,
        title,
        body,
        sound = "default",
        priority = "high",
        channelId = ResolveAndroidChannelId(action),
        data = new { action }
    };

    public async Task SendPushNotificationAsync(
        string token,
        string title,
        string body,
        string action,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(token))
        {
            return;
        }

        var trimmedToken = token.Trim();
        if (IsExpoPushToken(trimmedToken))
        {
            await SendViaExpoPushAsync(trimmedToken, title, body, action, cancellationToken);
            return;
        }

        if (!_isConfigured)
        {
            _logger.LogWarning("Cannot send FCM push notification because Firebase is not configured.");
            return;
        }

        var channelId = ResolveAndroidChannelId(action);
        var message = new Message
        {
            Token = trimmedToken,
            Notification = new Notification
            {
                Title = title,
                Body = body
            },
            Data = new Dictionary<string, string>
            {
                { "action", action }
            },
            Android = new AndroidConfig
            {
                Priority = Priority.High,
                Notification = new AndroidNotification
                {
                    ChannelId = channelId,
                    Sound = "default"
                }
            },
            Apns = new ApnsConfig
            {
                Aps = new Aps
                {
                    Sound = "default"
                }
            }
        };

        try
        {
            string response = await FirebaseMessaging.DefaultInstance.SendAsync(message, cancellationToken);
            if (_logger.IsEnabled(LogLevel.Information))
            {
                _logger.LogInformation("Successfully sent FCM push notification. MessageId: {MessageId}", response);
            }
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error sending FCM push notification.");
        }
    }

    private async Task SendViaExpoPushAsync(
        string token,
        string title,
        string body,
        string action,
        CancellationToken cancellationToken)
    {
        try
        {
            using var fallbackClient = _httpClientFactory is null ? new HttpClient() : null;
            var client = _httpClientFactory?.CreateClient("ExpoPush") ?? fallbackClient!;
            var requestUri = client.BaseAddress is not null
                ? new Uri("--/api/v2/push/send", UriKind.Relative)
                : new Uri(ExpoPushEndpoint, UriKind.Absolute);

            var payload = BuildExpoPushPayload(token, title, body, action);
            using var response = await client.PostAsJsonAsync(requestUri, payload, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                var errorBody = await response.Content.ReadAsStringAsync(cancellationToken);
                _logger.LogWarning(
                    "Expo Push API returned {StatusCode}: {Body}",
                    (int)response.StatusCode, errorBody);
                return;
            }

            var rawJson = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!string.IsNullOrWhiteSpace(rawJson))
            {
                try
                {
                    var receipt = JsonSerializer.Deserialize<ExpoPushApiResponse>(rawJson);
                    if (string.Equals(receipt?.Data?.Status, "error", StringComparison.OrdinalIgnoreCase))
                    {
                        _logger.LogWarning(
                            "Expo Push ticket rejected: {Message} ({Error})",
                            receipt?.Data?.Message ?? "unknown",
                            receipt?.Data?.Details?.Error ?? "none");
                    }
                }
                catch (JsonException)
                {
                    // Non-standard test response body; HTTP 2xx already succeeded.
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error sending Expo Push notification.");
        }
    }

    private sealed class ExpoPushApiResponse
    {
        [JsonPropertyName("data")]
        public ExpoPushTicket? Data { get; set; }
    }

    private sealed class ExpoPushTicket
    {
        [JsonPropertyName("status")]
        public string? Status { get; set; }

        [JsonPropertyName("message")]
        public string? Message { get; set; }

        [JsonPropertyName("details")]
        public ExpoPushErrorDetails? Details { get; set; }
    }

    private sealed class ExpoPushErrorDetails
    {
        [JsonPropertyName("error")]
        public string? Error { get; set; }
    }
}
