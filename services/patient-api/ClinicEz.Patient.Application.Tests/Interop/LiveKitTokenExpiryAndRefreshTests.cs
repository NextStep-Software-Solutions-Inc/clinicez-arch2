using System;
using System.Collections.Generic;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Infrastructure.Interop;
using ClinicEz.Patient.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Patient.Application.Tests.Interop;

public sealed class LiveKitTokenExpiryAndRefreshTests
{
    private static string BuildJwt(DateTime expiresAtUtc)
    {
        static string Base64Url(string json) =>
            Convert.ToBase64String(Encoding.UTF8.GetBytes(json))
                .TrimEnd('=')
                .Replace('+', '-')
                .Replace('/', '_');

        var header = Base64Url("""{"alg":"HS256","typ":"JWT"}""");
        var exp = new DateTimeOffset(expiresAtUtc).ToUnixTimeSeconds();
        var payload = Base64Url(JsonSerializer.Serialize(new { sub = "patient:test", exp }));
        return $"{header}.{payload}.sig";
    }

    [Fact]
    public void Inspector_DetectsExpiredNearExpiryFallbackAndValidTokensAccurately()
    {
        var now = new DateTime(2026, 11, 29, 8, 0, 0, DateTimeKind.Utc);

        LiveKitTokenExpiryInspector.NeedsRefresh(null, now).Should().BeTrue();
        LiveKitTokenExpiryInspector.NeedsRefresh("", now).Should().BeTrue();
        LiveKitTokenExpiryInspector.NeedsRefresh("fallback-token-abc123", now).Should().BeTrue();
        LiveKitTokenExpiryInspector.NeedsRefresh(BuildJwt(now.AddMinutes(-10)), now).Should().BeTrue("expired JWT must refresh");
        LiveKitTokenExpiryInspector.NeedsRefresh(BuildJwt(now.AddMinutes(3)), now).Should().BeTrue("JWT within 5-minute buffer must refresh");
        LiveKitTokenExpiryInspector.NeedsRefresh(BuildJwt(now.AddMinutes(30)), now).Should().BeFalse("fresh JWT must not refresh");
        LiveKitTokenExpiryInspector.NeedsRefresh("opaque-unit-test-token", now).Should().BeFalse("non-JWT opaque test placeholder should not trigger refresh");
    }

    [Fact]
    public async Task CommsCallStateChanged_SameStateVersionWithFresherJwt_ReplacesExpiredTokenAndBroadcasts()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        await using var db = new ApplicationDbContext(options);
        var syncService = Substitute.For<ISyncNotificationService>();
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["LIVEKIT_URL"] = "wss://livekit.clinicez.cloud"
        }).Build();

        var handler = new CommsCallStateChangedInteropHandler(
            db,
            syncService,
            NullLogger<CommsCallStateChangedInteropHandler>.Instance,
            config);

        var callId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var expiredJwt = BuildJwt(DateTime.UtcNow.AddHours(-1));
        var freshJwt = BuildJwt(DateTime.UtcNow.AddHours(2));

        db.PatientCallSessions.Add(new PatientCallSession
        {
            Id = Guid.NewGuid(),
            CallId = callId,
            PatientId = patientId,
            TenantId = "tenant-1",
            FacilityId = Guid.NewGuid().ToString(),
            Status = "Admitted",
            RoomName = $"call-{callId:N}",
            LiveKitToken = expiredJwt,
            StateVersion = 1,
            CreatedAt = DateTime.UtcNow.AddHours(-3)
        });
        await db.SaveChangesAsync();

        var payload = new CommsCallStateChangedPayload(
            CallId: callId,
            ConversationId: null,
            TenantId: "tenant-1",
            FacilityId: Guid.NewGuid().ToString(),
            Kind: CallKind.Teleconsult,
            Status: "Admitted",
            RoomName: $"call-{callId:N}",
            JoinToken: freshJwt,
            StateVersion: 1, // Clinician re-join emits same StateVersion = 1 with fresh JWT
            ChangedAtUtc: DateTime.UtcNow,
            RelayUrl: "wss://livekit.clinicez.cloud");

        var envelope = InteropEnvelope.Create(
            InteropTypes.CommsCallStateChanged,
            Party.ForFacility("tenant-1", "fac-1", FacilityType.Clinic),
            Party.ForPatient(patientId.ToString()),
            callId,
            payload);

        await handler.HandleAsync(payload, new InteropMessageContext(envelope), CancellationToken.None);

        var updated = await db.PatientCallSessions.FirstAsync(s => s.CallId == callId);
        updated.LiveKitToken.Should().Be(freshJwt);

        await syncService.Received(1).NotifyCommsEventAsync(
            patientId,
            "CallStateChanged",
            Arg.Is<object>(o => (string?)o.GetType().GetProperty("joinToken")!.GetValue(o) == freshJwt),
            Arg.Any<CancellationToken>());
    }
}
