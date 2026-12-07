using System.Net;
using System.Text;
using System.Text.Json;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.DeviceSessions.Commands.RegisterDeviceSession;
using ClinicEz.Patient.Application.Features.Documents.Interop;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Patient.Infrastructure.Persistence;
using ClinicEz.Patient.Infrastructure.Persistence.Repositories;
using ClinicEz.Patient.Infrastructure.Services.Notifications;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;

namespace ClinicEz.Patient.Application.Tests.Features.Notifications;

public sealed class PushNotificationDeliveryTests : IDisposable
{
    private readonly ApplicationDbContext _db =
        new(new DbContextOptionsBuilder<ApplicationDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    private readonly Guid _patientId = Guid.NewGuid();

    public PushNotificationDeliveryTests()
    {
        _db.Patients.Add(new Domain.Entities.Patient
        {
            Id = _patientId,
            ClerkUserId = "clerk_push_test",
            FirstName = "Maya",
            LastName = "Santos"
        });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    [Fact]
    public async Task Refreshing_device_session_without_push_token_preserves_existing_push_token()
    {
        var handler = new RegisterDeviceSessionCommandHandler(
            new PatientRepository(_db),
            new DeviceSessionRepository(_db),
            new UnitOfWork(_db));

        await handler.Handle(
            new RegisterDeviceSessionCommand(_patientId, "device-1", "iPhone", "sess-1", "ExponentPushToken[abc123]"),
            CancellationToken.None);

        await handler.Handle(
            new RegisterDeviceSessionCommand(_patientId, "device-1", "iPhone", "sess-2", null),
            CancellationToken.None);

        await handler.Handle(
            new RegisterDeviceSessionCommand(_patientId, "device-1", "iPhone", "sess-3", "   "),
            CancellationToken.None);

        var session = await _db.DeviceSessions.SingleAsync(s => s.PatientId == _patientId && s.DeviceId == "device-1");
        session.PushToken.Should().Be("ExponentPushToken[abc123]");
        session.ClerkSessionId.Should().Be("sess-3");
    }

    [Fact]
    public async Task FirebasePushNotificationService_routes_expo_tokens_to_expo_push_api_without_firebase_credentials()
    {
        var captured = new List<(Uri? Url, string Body)>();
        using var stubHandler = new CapturingHttpMessageHandler(captured);
        using var httpClient = new HttpClient(stubHandler) { BaseAddress = new Uri("https://exp.host/") };

        var factory = Substitute.For<IHttpClientFactory>();
        factory.CreateClient("ExpoPush").Returns(httpClient);

        var config = new ConfigurationBuilder().AddInMemoryCollection().Build();
        var service = new FirebasePushNotificationService(
            config,
            NullLogger<FirebasePushNotificationService>.Instance,
            factory);

        await service.SendPushNotificationAsync(
            "ExponentPushToken[test-token-xyz]",
            "Appointment Reminder",
            "Your visit is in 2 hours.",
            "appointment",
            CancellationToken.None);

        captured.Should().ContainSingle();
        captured[0].Url!.ToString().Should().EndWith("--/api/v2/push/send");

        using var doc = JsonDocument.Parse(captured[0].Body);
        var root = doc.RootElement;
        root.GetProperty("to").GetString().Should().Be("ExponentPushToken[test-token-xyz]");
        root.GetProperty("title").GetString().Should().Be("Appointment Reminder");
        root.GetProperty("body").GetString().Should().Be("Your visit is in 2 hours.");
        root.GetProperty("channelId").GetString().Should().Be("appointments");
        root.GetProperty("priority").GetString().Should().Be("high");
        root.GetProperty("data").GetProperty("action").GetString().Should().Be("appointment");
    }

    [Theory]
    [InlineData("ExponentPushToken[123]", true)]
    [InlineData("ExpoPushToken[abc]", true)]
    [InlineData("fcm-raw-registration-token", false)]
    [InlineData("", false)]
    public void IsExpoPushToken_distinguishes_expo_and_fcm_tokens(string token, bool expected)
    {
        FirebasePushNotificationService.IsExpoPushToken(token).Should().Be(expected);
    }

    [Theory]
    [InlineData("appointment", "appointments")]
    [InlineData("reminder", "reminders")]
    [InlineData("messages", "messages")]
    [InlineData("clinic", "clinic")]
    [InlineData("sync_ready", "default")]
    public void ResolveAndroidChannelId_maps_actions_to_expected_channels(string action, string expectedChannel)
    {
        FirebasePushNotificationService.ResolveAndroidChannelId(action).Should().Be(expectedChannel);
    }

    [Fact]
    public async Task PatientDocumentNotifier_stores_in_app_notification_and_dispatches_zero_phi_push()
    {
        _db.DeviceSessions.Add(new DeviceSession
        {
            Id = Guid.NewGuid(),
            PatientId = _patientId,
            DeviceId = "phone-1",
            DeviceLabel = "Pixel",
            ClerkSessionId = "sess-doc-1",
            PushToken = "ExponentPushToken[doc-push-token]",
        });
        await _db.SaveChangesAsync();

        var pushService = Substitute.For<IPushNotificationService>();
        var notificationRepo = Substitute.For<INotificationRepository>();
        var notifier = new PatientDocumentNotifier(
            notificationRepo,
            new DeviceSessionRepository(_db),
            pushService,
            NullLogger<PatientDocumentNotifier>.Instance);

        var docId = Guid.NewGuid();
        await notifier.NotifyAsync(
            _patientId,
            NotificationType.LabResult,
            "New Lab Result from Nextstep OPD",
            "HBA1C Glucose Panel reviewed by Dr. Santos",
            "LabResult",
            docId,
            CancellationToken.None);

        await notificationRepo.Received(1).AddAsync(
            Arg.Is<Notification>(n =>
                n.PatientId == _patientId &&
                n.Category == NotificationCategory.Clinic &&
                n.SourceId == docId.ToString()),
            CancellationToken.None);

        await pushService.Received(1).SendPushNotificationAsync(
            "ExponentPushToken[doc-push-token]",
            "New Health Record",
            Arg.Is<string>(b => !b.Contains("HBA1C")),
            "records",
            CancellationToken.None);
    }

    private sealed class CapturingHttpMessageHandler(List<(Uri? Url, string Body)> captured) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = request.Content is null
                ? string.Empty
                : await request.Content.ReadAsStringAsync(cancellationToken);
            captured.Add((request.RequestUri, body));
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("""{"data":{"status":"ok","id":"ticket-1"}}""", Encoding.UTF8, "application/json")
            };
        }
    }
}
