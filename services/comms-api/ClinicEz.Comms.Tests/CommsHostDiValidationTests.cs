using System;
using System.Collections.Generic;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using ClinicEz.Comms.Application;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Application.Features.Attachments.Commands;
using ClinicEz.Comms.Application.Features.Messages.Commands;
using ClinicEz.Comms.Application.Features.Triage.Commands;
using ClinicEz.Comms.Application.Models;
using ClinicEz.Comms.Infrastructure;
using ClinicEz.Comms.Infrastructure.Messaging.Handlers;
using ClinicEz.Comms.Infrastructure.Persistence;
using ClinicEz.Comms.Infrastructure.Services;
using MediatR;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;

namespace ClinicEz.Comms.Tests;

public sealed class CommsHostDiValidationTests
{
    private const string TestMasterSecret = "test-comms-master-secret-key-at-least-32-chars!";

    private static Dictionary<string, string?> CreateBaseConfig(string storageProvider = "Local") => new()
    {
        ["ConnectionStrings:DefaultConnection"] = "Host=localhost;Port=5432;Database=CLINICEZ_COMMS_DB;Username=clinicez;Password=clinicez",
        ["Messaging:Transport"] = "InProcess",
        ["Messaging:Service"] = "comms",
        ["ClinicEncryption:MasterSecret"] = TestMasterSecret,
        ["Storage:Provider"] = storageProvider,
        ["Storage:EnableLocalFallback"] = "true",
        ["R2:AccountId"] = "test-account-id",
        ["R2:BucketName"] = "test-bucket",
        ["R2:AccessKeyId"] = "test-access-key",
        ["R2:SecretAccessKey"] = "test-secret-key",
        ["Comms:AutoMigrate"] = "false",
    };

    [Theory]
    [InlineData("Local")]
    [InlineData("R2")]
    public async Task HostBuilder_ValidateOnBuild_ResolvesCryptoStorageAndHandlers(string storageProvider)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            EnvironmentName = Environments.Development
        });
        builder.Configuration.AddInMemoryCollection(CreateBaseConfig(storageProvider));
        builder.Services.AddCommsApplication();
        builder.Services.AddCommsInfrastructure(builder.Configuration);
        builder.Services.AddControllers();

        // Mirrors ASP.NET Core Development host validation (ValidateOnBuild + ValidateScopes)
        await using var provider = builder.Services.BuildServiceProvider(new ServiceProviderOptions
        {
            ValidateOnBuild = true,
            ValidateScopes = true
        });

        await using var scope = provider.CreateAsyncScope();
        var sp = scope.ServiceProvider;

        var crypto = sp.GetRequiredService<IAttachmentCryptoService>();
        Assert.IsType<AttachmentCryptoService>(crypto);
        Assert.NotNull(sp.GetRequiredService<ICommsStorageService>());
        Assert.NotNull(sp.GetRequiredService<IRequestHandler<SubmitPatientRequestCommand, SubmitPatientRequestResult>>());
        Assert.NotNull(sp.GetRequiredService<IRequestHandler<SendMessageCommand, MessageDto>>());
        Assert.NotNull(sp.GetRequiredService<IRequestHandler<UploadAttachmentCommand, CommsAttachmentDto>>());
        Assert.NotNull(sp.GetRequiredService<CommsRequestSubmitHandler>());
        Assert.NotNull(sp.GetRequiredService<CommsMessageSubmitHandler>());
        Assert.NotNull(sp.GetRequiredService<CommsAttachmentChunkHandler>());
    }

    [Theory]
    [InlineData("Development")]
    [InlineData("Production")]
    public async Task WebApplicationFactory_BootsCleanly_AndResolvesAttachmentCryptoService(string environmentName)
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment(environmentName);
            foreach (var kvp in CreateBaseConfig("R2"))
            {
                if (kvp.Value is not null)
                {
                    builder.UseSetting(kvp.Key, kvp.Value);
                }
            }

            builder.ConfigureServices(services =>
            {
                services.RemoveAll<DbContextOptions<CommsDbContext>>();
                services.AddDbContext<CommsDbContext>(opts =>
                    opts.UseInMemoryDatabase("comms-di-boot-" + environmentName + "-" + Guid.NewGuid().ToString("N")));
            });
        });

        using var client = factory.CreateClient();
        var response = await client.GetAsync("/health");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        await using var scope = factory.Services.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        var crypto = sp.GetRequiredService<IAttachmentCryptoService>();
        Assert.NotNull(sp.GetRequiredService<CommsRequestSubmitHandler>());
        Assert.NotNull(sp.GetRequiredService<CommsMessageSubmitHandler>());
        Assert.NotNull(sp.GetRequiredService<CommsAttachmentChunkHandler>());

        var facilityId = Guid.NewGuid().ToString("D");
        var payload = Encoding.UTF8.GetBytes("comms-di-health-check");
        var encrypted = await crypto.EncryptAsync(payload, "tenant-di", facilityId);
        var decrypted = await crypto.DecryptAsync(encrypted.Ciphertext, encrypted.Metadata, "tenant-di", facilityId);
        Assert.Equal(payload, decrypted);
    }

    [Fact]
    public void ServiceCollection_DirectTypeRegistration_DoesNotThrowAmbiguousConstructor()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(CreateBaseConfig("Local"))
            .Build();

        var services = new ServiceCollection();
        services.AddSingleton<IConfiguration>(config);
        services.AddSingleton(CommsEncryptionKeyRing.FromConfiguration(config));
        services.AddSingleton<IAttachmentCryptoService, AttachmentCryptoService>();

        using var provider = services.BuildServiceProvider(new ServiceProviderOptions
        {
            ValidateOnBuild = true,
            ValidateScopes = true
        });

        Assert.IsType<AttachmentCryptoService>(provider.GetRequiredService<IAttachmentCryptoService>());
    }
}
