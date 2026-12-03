using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Api.Endpoints.Teleconsult;
using ClinicEz.Patient.Api.Tests.Infrastructure;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interfaces;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Requests;
using FluentAssertions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using NSubstitute;
using Xunit;

namespace ClinicEz.Patient.Api.Tests.Integration;

public sealed class GetTeleconsultCallEndpointTests : IAsyncLifetime
{
    private PatientApiTestHost _host = null!;

    public async Task InitializeAsync()
    {
        _host = await PatientApiTestHost.StartAsync();
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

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

    private static ApplicationDbContext CreateInMemoryDb()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new ApplicationDbContext(options);
    }

    [Fact]
    public void Endpoint_IsRegisteredUnderApiV1_WithExactRouteAndMetadata()
    {
        var endpoints = _host.EndpointSources
            .SelectMany(s => s.Endpoints)
            .OfType<RouteEndpoint>()
            .ToList();

        var teleconsultEndpoint = endpoints.FirstOrDefault(e =>
            e.RoutePattern.RawText == "/api/v1/patient/teleconsult/calls/{callId:guid}");

        teleconsultEndpoint.Should().NotBeNull("GET /api/v1/patient/teleconsult/calls/{callId:guid} must be registered");
        var nameMetadata = teleconsultEndpoint!.Metadata.GetMetadata<IEndpointNameMetadata>();
        nameMetadata.Should().NotBeNull();
        nameMetadata!.EndpointName.Should().Be("GetPatientTeleconsultCall");

        // Verify RequireAuthorization metadata
        var authData = teleconsultEndpoint.Metadata.GetMetadata<IAuthorizeData>();
        authData.Should().NotBeNull("endpoint must require authenticated caller");
    }

    [Fact]
    public async Task GetPatientTeleconsultCall_WhenUnauthenticated_ReturnsUnauthorized()
    {
        var callId = Guid.NewGuid();
        var response = await _host.Client.GetAsync($"/api/v1/patient/teleconsult/calls/{callId}");

        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task HandleAsync_WhenCachedJoinTokenIsExpiredOnAdmittedCall_RefreshesPersistsAndReturnsFreshToken()
    {
        await using var db = CreateInMemoryDb();
        var callId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var facilityId = Guid.NewGuid().ToString();
        var expiredJwt = BuildJwt(DateTime.UtcNow.AddMinutes(-30));
        var refreshedJwt = BuildJwt(DateTime.UtcNow.AddHours(2));

        db.PatientCallSessions.Add(new PatientCallSession
        {
            Id = Guid.NewGuid(),
            CallId = callId,
            PatientId = patientId,
            TenantId = "tenant-1",
            FacilityId = facilityId,
            Status = "Admitted",
            RoomName = $"call-{callId:N}",
            LiveKitToken = expiredJwt,
            StateVersion = 1,
            CreatedAt = DateTime.UtcNow.AddHours(-3)
        });
        await db.SaveChangesAsync();

        var requestClient = Substitute.For<IInteropRequestClient>();
        requestClient.RequestAsync<CommsCallTokenRefreshRequestedPayload, CommsCallTokenRefreshRespondedPayload>(
                InteropTypes.CommsCallTokenRefreshRequested,
                InteropTypes.CommsCallTokenRefreshResponded,
                Arg.Is<Party>(p => p.Kind == PartyKind.Patient && p.PatientId == patientId.ToString()),
                Arg.Is<Party>(p => p.Kind == PartyKind.Facility && p.TenantId == "tenant-1" && p.FacilityId == facilityId),
                Arg.Is<CommsCallTokenRefreshRequestedPayload>(p => p.CallId == callId && p.PatientId == patientId),
                Arg.Any<TimeSpan?>(),
                Arg.Any<CancellationToken>())
            .Returns(new CommsCallTokenRefreshRespondedPayload(
                CallId: callId,
                RoomName: $"call-{callId:N}",
                RelayUrl: "wss://refreshed.livekit.cloud",
                JoinToken: refreshedJwt,
                Success: true,
                CallEnded: false,
                ErrorMessage: null));

        var services = new ServiceCollection()
            .AddSingleton(requestClient)
            .BuildServiceProvider();
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>()).Build();

        var result = await GetTeleconsultCallEndpoint.HandleAsync(
            callId,
            db,
            Substitute.For<ICurrentUserService>(),
            config,
            services,
            CancellationToken.None);

        var ok = result.Should().BeOfType<Ok<ApiResponse<PatientTeleconsultCallDto>>>().Subject;
        ok.Value!.Data!.JoinToken.Should().Be(refreshedJwt);
        ok.Value.Data.RelayUrl.Should().Be("wss://refreshed.livekit.cloud");
        ok.Value.Data.Status.Should().Be("Admitted");

        var persisted = await db.PatientCallSessions.AsNoTracking().FirstAsync(s => s.CallId == callId);
        persisted.LiveKitToken.Should().Be(refreshedJwt);
    }

    [Fact]
    public async Task HandleAsync_WhenCachedJoinTokenIsStillFresh_DoesNotRequestRefresh()
    {
        await using var db = CreateInMemoryDb();
        var callId = Guid.NewGuid();
        var freshJwt = BuildJwt(DateTime.UtcNow.AddMinutes(90));

        db.PatientCallSessions.Add(new PatientCallSession
        {
            Id = Guid.NewGuid(),
            CallId = callId,
            PatientId = Guid.NewGuid(),
            TenantId = "tenant-1",
            FacilityId = Guid.NewGuid().ToString(),
            Status = "Admitted",
            RoomName = $"call-{callId:N}",
            LiveKitToken = freshJwt,
            StateVersion = 1,
            CreatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var requestClient = Substitute.For<IInteropRequestClient>();
        var services = new ServiceCollection().AddSingleton(requestClient).BuildServiceProvider();
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["LIVEKIT_URL"] = "wss://livekit.clinicez.cloud"
        }).Build();

        var result = await GetTeleconsultCallEndpoint.HandleAsync(
            callId,
            db,
            Substitute.For<ICurrentUserService>(),
            config,
            services,
            CancellationToken.None);

        var ok = result.Should().BeOfType<Ok<ApiResponse<PatientTeleconsultCallDto>>>().Subject;
        ok.Value!.Data!.JoinToken.Should().Be(freshJwt);

        await requestClient.DidNotReceiveWithAnyArgs()
            .RequestAsync<CommsCallTokenRefreshRequestedPayload, CommsCallTokenRefreshRespondedPayload>(
                default!, default!, default!, default!, default!, default, default);
    }

    [Fact]
    public async Task HandleAsync_WhenClinicReportsCallEndedDuringRefresh_MarksSessionEndedAndClearsToken()
    {
        await using var db = CreateInMemoryDb();
        var callId = Guid.NewGuid();
        var expiredJwt = BuildJwt(DateTime.UtcNow.AddMinutes(-15));

        db.PatientCallSessions.Add(new PatientCallSession
        {
            Id = Guid.NewGuid(),
            CallId = callId,
            PatientId = Guid.NewGuid(),
            TenantId = "tenant-1",
            FacilityId = Guid.NewGuid().ToString(),
            Status = "Admitted",
            RoomName = $"call-{callId:N}",
            LiveKitToken = expiredJwt,
            StateVersion = 1,
            CreatedAt = DateTime.UtcNow.AddHours(-3)
        });
        await db.SaveChangesAsync();

        var requestClient = Substitute.For<IInteropRequestClient>();
        requestClient.RequestAsync<CommsCallTokenRefreshRequestedPayload, CommsCallTokenRefreshRespondedPayload>(
                Arg.Any<string>(), Arg.Any<string>(), Arg.Any<Party>(), Arg.Any<Party>(),
                Arg.Any<CommsCallTokenRefreshRequestedPayload>(), Arg.Any<TimeSpan?>(), Arg.Any<CancellationToken>())
            .Returns(new CommsCallTokenRefreshRespondedPayload(
                CallId: callId,
                RoomName: $"call-{callId:N}",
                RelayUrl: null,
                JoinToken: null,
                Success: false,
                CallEnded: true,
                ErrorMessage: "Teleconsultation call has already ended."));

        var services = new ServiceCollection().AddSingleton(requestClient).BuildServiceProvider();
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>()).Build();

        var result = await GetTeleconsultCallEndpoint.HandleAsync(
            callId,
            db,
            Substitute.For<ICurrentUserService>(),
            config,
            services,
            CancellationToken.None);

        var ok = result.Should().BeOfType<Ok<ApiResponse<PatientTeleconsultCallDto>>>().Subject;
        ok.Value!.Data!.Status.Should().Be("Ended");
        ok.Value.Data.JoinToken.Should().BeNull();

        var persisted = await db.PatientCallSessions.AsNoTracking().FirstAsync(s => s.CallId == callId);
        persisted.Status.Should().Be("Ended");
        persisted.LiveKitToken.Should().BeNull();
    }

    [Fact]
    public async Task HandleAsync_WhenSessionIsAlreadyEnded_DoesNotRequestRefresh()
    {
        await using var db = CreateInMemoryDb();
        var callId = Guid.NewGuid();

        db.PatientCallSessions.Add(new PatientCallSession
        {
            Id = Guid.NewGuid(),
            CallId = callId,
            PatientId = Guid.NewGuid(),
            TenantId = "tenant-1",
            FacilityId = Guid.NewGuid().ToString(),
            Status = "Ended",
            RoomName = $"call-{callId:N}",
            LiveKitToken = null,
            StateVersion = 2,
            CreatedAt = DateTime.UtcNow.AddHours(-2)
        });
        await db.SaveChangesAsync();

        var requestClient = Substitute.For<IInteropRequestClient>();
        var services = new ServiceCollection().AddSingleton(requestClient).BuildServiceProvider();
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>()).Build();

        var result = await GetTeleconsultCallEndpoint.HandleAsync(
            callId,
            db,
            Substitute.For<ICurrentUserService>(),
            config,
            services,
            CancellationToken.None);

        var ok = result.Should().BeOfType<Ok<ApiResponse<PatientTeleconsultCallDto>>>().Subject;
        ok.Value!.Data!.Status.Should().Be("Ended");
        await requestClient.DidNotReceiveWithAnyArgs()
            .RequestAsync<CommsCallTokenRefreshRequestedPayload, CommsCallTokenRefreshRespondedPayload>(
                default!, default!, default!, default!, default!, default, default);
    }
}
