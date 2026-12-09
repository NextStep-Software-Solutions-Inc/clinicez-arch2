using System.Security.Cryptography;
using System.Text.Json;
using ClinicEz.Patient.Api.Middleware;
using ClinicEz.Patient.Infrastructure;
using ClinicEz.Patient.Infrastructure.Options;
using FluentAssertions;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace ClinicEz.Patient.Api.Tests.Security;

public sealed class SyncHubAndMiddlewareTests
{
    [Fact]
    public async Task PayloadEncryptionMiddleware_BypassesSyncHub_AndEncryptsStandardApiRoutes()
    {
        var keyBytes = RandomNumberGenerator.GetBytes(32);
        var opts = Microsoft.Extensions.Options.Options.Create(new EncryptionOptions
        {
            Enabled = true,
            Base64Key = Convert.ToBase64String(keyBytes),
        });

        var middleware = new PayloadEncryptionMiddleware(
            async ctx =>
            {
                ctx.Response.ContentType = "application/json";
                await ctx.Response.WriteAsync("{\"ok\":true}");
            },
            opts);

        // 1. /hubs/sync must bypass encryption middleware
        var hubCtx = new DefaultHttpContext();
        hubCtx.Request.Path = "/hubs/sync/negotiate";
        await using var hubBody = new MemoryStream();
        hubCtx.Response.Body = hubBody;

        await middleware.InvokeAsync(hubCtx);

        hubBody.Position = 0;
        var hubText = await new StreamReader(hubBody).ReadToEndAsync();
        hubText.Should().Be("{\"ok\":true}");

        // 2. GET .../avatar binary image stream must bypass encryption middleware
        var avatarCtx = new DefaultHttpContext();
        avatarCtx.Request.Method = HttpMethods.Get;
        avatarCtx.Request.Path = $"/api/v1/patients/{Guid.NewGuid():D}/avatar";
        await using var avatarBody = new MemoryStream();
        avatarCtx.Response.Body = avatarBody;

        await middleware.InvokeAsync(avatarCtx);

        avatarBody.Position = 0;
        var avatarText = await new StreamReader(avatarBody).ReadToEndAsync();
        avatarText.Should().Be("{\"ok\":true}");

        // 3. Normal API route must still be encrypted
        var apiCtx = new DefaultHttpContext();
        apiCtx.Request.Path = "/api/v1/patients/me";
        await using var apiBody = new MemoryStream();
        apiCtx.Response.Body = apiBody;

        await middleware.InvokeAsync(apiCtx);

        apiBody.Position = 0;
        var apiText = await new StreamReader(apiBody).ReadToEndAsync();
        using var doc = JsonDocument.Parse(apiText);
        doc.RootElement.TryGetProperty("payload", out _).Should().BeTrue();
    }

    [Fact]
    public async Task AddClerkAuthentication_ExtractsAccessTokenQueryParamOnlyForSyncHub()
    {
        var services = new ServiceCollection();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Clerk:Authority"] = "https://clerk.example.dev",
            })
            .Build();

        services.AddClerkAuthentication(config);
        await using var provider = services.BuildServiceProvider();
        var jwtMonitor = provider.GetRequiredService<IOptionsMonitor<JwtBearerOptions>>();
        var jwtOptions = jwtMonitor.Get(JwtBearerDefaults.AuthenticationScheme);

        var scheme = new Microsoft.AspNetCore.Authentication.AuthenticationScheme(
            JwtBearerDefaults.AuthenticationScheme,
            JwtBearerDefaults.AuthenticationScheme,
            typeof(JwtBearerHandler));

        // 1. /hubs/sync receives access_token from query string
        var hubCtx = new DefaultHttpContext();
        hubCtx.Request.Path = "/hubs/sync";
        hubCtx.Request.QueryString = new QueryString("?access_token=jwt-ws-token-123");
        var hubMsgCtx = new MessageReceivedContext(hubCtx, scheme, jwtOptions);
        await jwtOptions.Events.OnMessageReceived(hubMsgCtx);
        hubMsgCtx.Token.Should().Be("jwt-ws-token-123");

        // 2. Non-hub route does not accept query-string access_token
        var apiCtx = new DefaultHttpContext();
        apiCtx.Request.Path = "/api/v1/patients/me";
        apiCtx.Request.QueryString = new QueryString("?access_token=jwt-ws-token-123");
        var apiMsgCtx = new MessageReceivedContext(apiCtx, scheme, jwtOptions);
        await jwtOptions.Events.OnMessageReceived(apiMsgCtx);
        apiMsgCtx.Token.Should().BeNull();
    }
}
