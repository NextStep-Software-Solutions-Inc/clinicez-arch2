using System;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Infrastructure.Authentication;
using ClinicEz.Comms.Infrastructure.BackgroundServices;
using ClinicEz.Comms.Infrastructure.Hubs;
using ClinicEz.Comms.Infrastructure.Messaging.Handlers;
using ClinicEz.Comms.Infrastructure.Options;
using ClinicEz.Comms.Infrastructure.Persistence;
using ClinicEz.Comms.Infrastructure.Realtime;
using ClinicEz.Comms.Infrastructure.Security;
using ClinicEz.Comms.Infrastructure.Services;
using ClinicEz.Comms.Infrastructure.Storage;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Persistence;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Comms.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddCommsInfrastructure(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        var connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? "Host=localhost;Port=5432;Database=CLINICEZ_COMMS_DB;Username=clinicez;Password=clinicez";

        var schemaName = configuration["DbSchema"] ?? "comms";

        services.AddDbContext<CommsDbContext>(options =>
        {
            options.UseNpgsql(connectionString, npgsql =>
            {
                npgsql.MigrationsHistoryTable("__EFMigrationsHistory", schemaName);
            });
        });

        services.AddScoped<ICommsDbContext>(sp => sp.GetRequiredService<CommsDbContext>());
        services.AddScoped<IInteropDbContext>(sp => sp.GetRequiredService<CommsDbContext>());

        // Read eagerly: a missing or too-short ClinicEncryption:MasterSecret stops the service from starting,
        // matching clinic-api's fail-closed key-ring policy.
        services.AddSingleton(CommsEncryptionKeyRing.FromConfiguration(configuration));
        services.AddSingleton<IAttachmentCryptoService>(sp =>
            new AttachmentCryptoService(sp.GetRequiredService<CommsEncryptionKeyRing>()));

        // Storage Provider Configuration: Local disk, Cloudflare R2, or Private S3 Server (MinIO/Ceph/Wasabi),
        // matching clinic-api's storage provider architecture.
        services.Configure<StorageOptions>(configuration.GetSection(StorageOptions.SectionName));
        services.Configure<S3Options>(configuration.GetSection(S3Options.SectionName));
        services.Configure<R2Options>(configuration.GetSection(R2Options.SectionName));

        var storageProvider = configuration["Storage:Provider"]?.Trim();
        var isS3 = string.Equals(storageProvider, "S3", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(storageProvider, "R2", StringComparison.OrdinalIgnoreCase);

        if (isS3)
        {
            var enableFallback = configuration.GetValue("Storage:EnableLocalFallback", true);
            if (enableFallback)
            {
                services.AddSingleton<S3CommsStorageService>();
                services.AddSingleton<LocalCommsStorageService>();
                services.AddSingleton<ICommsStorageService>(sp =>
                {
                    var s3 = sp.GetRequiredService<S3CommsStorageService>();
                    var local = sp.GetRequiredService<LocalCommsStorageService>();
                    var logger = sp.GetRequiredService<ILogger<FallbackCommsStorageService>>();
                    return new FallbackCommsStorageService(s3, local, logger);
                });
            }
            else
            {
                services.AddSingleton<ICommsStorageService, S3CommsStorageService>();
            }
        }
        else
        {
            services.AddSingleton<ICommsStorageService, LocalCommsStorageService>();
        }

        services.AddScoped<IAttachmentPipeline, AttachmentPipeline>();
        services.AddScoped<ICommsRealtimeNotifier, CommsRealtimeNotifier>();
        services.AddScoped<ITranscriptSerializer, TranscriptSerializer>();
        services.AddSingleton<ITenantMigrationGate, TenantMigrationGate>();
        services.AddScoped<IOutboxDrainService, OutboxDrainService>();

        services.AddHostedService<DeliveryRetentionSweeper>();

        services.AddAuthentication(options =>
        {
            options.DefaultAuthenticateScheme = CommsTicketAuthenticationDefaults.AuthenticationScheme;
            options.DefaultChallengeScheme = CommsTicketAuthenticationDefaults.AuthenticationScheme;
        })
        .AddScheme<CommsTicketAuthenticationOptions, CommsTicketAuthenticationHandler>(
            CommsTicketAuthenticationDefaults.AuthenticationScheme,
            _ => { });

        services.AddSignalR(options =>
        {
            options.AddFilter<TenantMigrationHubFilter>();
        });

        services.AddInterop<CommsDbContext>(configuration, handlers => handlers
            .Handle<CommsEligibilityGrantedPayload, CommsEligibilityGrantedHandler>(InteropTypes.CommsEligibilityGranted)
            .Handle<CommsEligibilityRevokedPayload, CommsEligibilityRevokedHandler>(InteropTypes.CommsEligibilityRevoked)
            .Handle<CommsRequestSubmitPayload, CommsRequestSubmitHandler>(InteropTypes.CommsRequestSubmit)
            .Handle<CommsMessageSubmitPayload, CommsMessageSubmitHandler>(InteropTypes.CommsMessageSubmit)
            .Handle<CommsMessageReceivedPayload, CommsMessageReceivedHandler>(InteropTypes.CommsMessageReceived)
            .Handle<CommsMessageAcknowledgedPayload, CommsMessageAcknowledgedHandler>(InteropTypes.CommsMessageAcknowledged)
            .Handle<CommsAttachmentChunkPayload, CommsAttachmentChunkHandler>(InteropTypes.CommsAttachmentChunk)
            .Handle<GuestCallJoinRequestedPayload, GuestCallJoinRequestedHandler>(InteropTypes.GuestCallJoinRequested)
            .HandleReply(InteropTypes.MediaRoomResponded));

        return services;
    }
}
