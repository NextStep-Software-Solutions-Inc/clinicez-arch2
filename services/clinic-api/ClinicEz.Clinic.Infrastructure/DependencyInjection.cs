using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using ClinicEz.Clinic.Application.Common;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Common.Security;
using ClinicEz.Clinic.Application.Features.Patients.Commands;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Messaging.Handlers;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Facility;
using ClinicEz.Shared.Interoperability;
using ClinicEz.Shared.Security;
using ClinicEz.Shared.Workspace;
using ClinicEz.Clinic.Infrastructure.Context;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Persistence.Interceptors;
using ClinicEz.Clinic.Infrastructure.Persistence.Repositories;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Documents;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Clinic.Application.Common.Privacy;
using ClinicEz.Clinic.Infrastructure.Audit;
using ClinicEz.Clinic.Infrastructure.Privacy;
using Hangfire;
using Hangfire.PostgreSql;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace ClinicEz.Clinic.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructureServices(
        this IServiceCollection services,
        IConfiguration configuration,
        IHostEnvironment? env = null)
    {
        var connectionString = configuration.GetConnectionString("DefaultConnection");

        var schemaName = configuration["DbSchema"] ?? "public";

        // Must be registered before Hangfire/interop so the schema exists when they start (fresh on-prem installs).
        services.AddHostedService<ClinicEz.Clinic.Infrastructure.Persistence.DatabaseMigrationHostedService>();

        services.AddHttpContextAccessor();
        services.AddScoped<IClinicContext, ClinicContext>();
        services.AddScoped<ClinicEz.Clinic.Domain.Interfaces.IClinicScopeSetter>(sp => (ClinicContext)sp.GetRequiredService<IClinicContext>());

        services.AddScoped<ClinicPortalProjectionInterceptor>();
        services.AddScoped<SoftDeleteSaveChangesInterceptor>();
        services.AddScoped<DomainEventDispatchSaveChangesInterceptor>();
        services.AddScoped<IRecordAttachmentStorage, RecordAttachmentStorage>();
        services.AddScoped<ClinicEz.Clinic.Infrastructure.Persistence.Services.IBatchedAuditLogWriter, ClinicEz.Clinic.Infrastructure.Persistence.Services.BatchedAuditLogWriter>();

        services.AddDbContext<ApplicationDbContext>((sp, options) =>
        {
            options.UseNpgsql(connectionString, npgsqlOptions =>
            {
                npgsqlOptions.MigrationsHistoryTable("__EFMigrationsHistory", schemaName);
                npgsqlOptions.UseQuerySplittingBehavior(QuerySplittingBehavior.SplitQuery);
            });
            options.AddInterceptors(
                sp.GetRequiredService<SoftDeleteSaveChangesInterceptor>(),
                sp.GetRequiredService<ClinicPortalProjectionInterceptor>(),
                sp.GetRequiredService<DomainEventDispatchSaveChangesInterceptor>());
        });

        // Register repositories and Unit of Work
        services.AddSingleton<ITenantConnectionResolver, DefaultTenantConnectionResolver>();
        services.AddScoped<IReadDbContext>(sp => sp.GetRequiredService<ApplicationDbContext>());
        services.AddScoped(typeof(IRepository<>), typeof(Repository<>));
        services.AddScoped<IProductRepository, ProductRepository>();
        services.AddScoped<UnitOfWork>();
        services.AddScoped<IUnitOfWork>(sp => sp.GetRequiredService<UnitOfWork>());
        services.AddScoped<IRepositoryProvider>(sp => sp.GetRequiredService<UnitOfWork>());
        services.AddSingleton<ClinicEz.Shared.Licensing.IFacilityLicenseValidator, ClinicEz.Shared.Licensing.FacilityLicenseValidator>();
        services.AddScoped<ITenantLookupService, TenantLookupService>();
        services.AddScoped<IPatientChartMergeService, ClinicEz.Clinic.Infrastructure.Services.PatientChartMergeService>();

        // Facility-local authentication (no external identity provider; works offline/LAN)
        services.AddMemoryCache();
        services.AddSingleton<ClinicEz.Clinic.Infrastructure.Auth.IStaffAccessCache, ClinicEz.Clinic.Infrastructure.Auth.StaffAccessCache>();
        services.AddSingleton<ClinicEz.Clinic.Domain.Interfaces.IStaffAccessInvalidator>(sp => sp.GetRequiredService<ClinicEz.Clinic.Infrastructure.Auth.IStaffAccessCache>());
        services.AddSingleton<ClinicEz.Clinic.Infrastructure.Auth.IKioskAccessCache, ClinicEz.Clinic.Infrastructure.Auth.KioskAccessCache>();
        services.AddSingleton<ClinicEz.Clinic.Domain.Interfaces.IKioskAccessInvalidator>(sp => sp.GetRequiredService<ClinicEz.Clinic.Infrastructure.Auth.IKioskAccessCache>());
        services.AddScoped<ClinicEz.Clinic.Domain.Interfaces.IKioskTokenService, ClinicEz.Clinic.Infrastructure.Auth.KioskTokenService>();
        services.AddScoped<ClinicEz.Clinic.Infrastructure.Auth.IWorkspaceResolver, ClinicEz.Clinic.Infrastructure.Auth.WorkspaceResolver>();
        services.AddScoped<ClinicEz.Clinic.Infrastructure.Auth.IClinicAuthService, ClinicEz.Clinic.Infrastructure.Auth.ClinicAuthService>();

        // PhilHealth Catalog: bundled lib_* JSON seeded on every boot + idempotent administrator import
        services.AddScoped<ClinicEz.Clinic.Infrastructure.PhilHealth.Catalog.IPhilHealthCatalogImportService, ClinicEz.Clinic.Infrastructure.PhilHealth.Catalog.PhilHealthCatalogImportService>();
        services.AddScoped<ClinicEz.Clinic.Infrastructure.PhilHealth.Catalog.IPhilHealthCatalogQueryService, ClinicEz.Clinic.Infrastructure.PhilHealth.Catalog.PhilHealthCatalogQueryService>();
        services.AddScoped<IPsgcLocationService, ClinicEz.Clinic.Infrastructure.Locations.PsgcLocationService>();
        services.AddSingleton<ClinicEz.Clinic.Infrastructure.PhilHealth.Catalog.PhilHealthCatalogLookup>();
        services.AddSingleton<ClinicEz.Clinic.Application.Common.Interfaces.IPhilHealthCatalogLookup>(sp => sp.GetRequiredService<ClinicEz.Clinic.Infrastructure.PhilHealth.Catalog.PhilHealthCatalogLookup>());
        services.AddSingleton<ClinicEz.Clinic.Infrastructure.PhilHealth.Catalog.IPhilHealthCatalogCache>(sp => sp.GetRequiredService<ClinicEz.Clinic.Infrastructure.PhilHealth.Catalog.PhilHealthCatalogLookup>());
        services.AddSingleton<ClinicEz.Clinic.Application.Common.Interfaces.IWhoZScoreCalculator, ClinicEz.Clinic.Infrastructure.PhilHealth.Services.WhoZScoreCalculator>();
        services.AddHostedService<ClinicEz.Clinic.Infrastructure.PhilHealth.Catalog.PhilHealthCatalogSeedHostedService>();
        services.AddHostedService<ClinicEz.Clinic.Infrastructure.Locations.PsgcLocationSeedHostedService>();
        services.AddHostedService<ClinicEz.Clinic.Infrastructure.Idempotency.IdempotencyCleanupHostedService>();
        services.AddHostedService<ClinicEz.Clinic.Infrastructure.BackgroundServices.EodReconciliationBackgroundService>();
        services.AddHostedService<ClinicEz.Clinic.Infrastructure.BackgroundServices.NotificationRetentionCleanupBackgroundService>();
        services.AddHostedService<ClinicEz.Clinic.Infrastructure.BackgroundServices.AppointmentReminderBackgroundService>();
        services.AddHostedService<ClinicEz.Clinic.Infrastructure.Persistence.ClinicRoleSeederHostedService>();
        services.AddHostedService<ClinicPortalStartupBackfillHostedService>();
        services.AddSingleton<ClinicEz.Clinic.Infrastructure.Services.IRecordingRetentionSweeper, ClinicEz.Clinic.Infrastructure.Services.RecordingRetentionSweeper>();
        services.AddHostedService(sp => (ClinicEz.Clinic.Infrastructure.Services.RecordingRetentionSweeper)sp.GetRequiredService<ClinicEz.Clinic.Infrastructure.Services.IRecordingRetentionSweeper>());
        services.AddSingleton<ClinicEz.Clinic.Infrastructure.Services.IRecordingSessionWatchdog, ClinicEz.Clinic.Infrastructure.Services.RecordingSessionWatchdog>();
        services.AddHostedService(sp => (ClinicEz.Clinic.Infrastructure.Services.RecordingSessionWatchdog)sp.GetRequiredService<ClinicEz.Clinic.Infrastructure.Services.IRecordingSessionWatchdog>());

        // Audit Logging & Forensic Activity Trail Pipeline (M1)
        services.AddSingleton<IPhiRedactionService, PhiRedactionService>();
        services.AddSingleton<IAuditLogQueue, AuditLogQueue>();
        services.AddHostedService<AuditLogBackgroundWorker>();

        // Workspace brand/regional defaults: fed by workspace.profile.updated messages and held in this service's own database
        services.AddWorkspaceProfile<ApplicationDbContext>();
        services.AddPersistentDataProtection<ApplicationDbContext>(configuration, env, "ClinicEz.Clinic");

        // PhilHealth Yakap & GAMOT Services with Comprehensive Audit Decorators
        services.AddScoped<PhilHealthProxyClient>();
        services.AddScoped<PharmacyGamotGateway>();
        services.AddScoped<PhilHealthSequenceGenerator>();

        services.AddScoped<ClinicEz.Clinic.Infrastructure.PhilHealth.Auditing.AuditablePhilHealthProxyClient>(sp =>
            new ClinicEz.Clinic.Infrastructure.PhilHealth.Auditing.AuditablePhilHealthProxyClient(
                sp.GetRequiredService<PhilHealthProxyClient>(),
                sp.GetRequiredService<IAuditLogQueue>(),
                sp.GetRequiredService<IClinicContext>(),
                sp.GetRequiredService<IPhiRedactionService>(),
                sp.GetRequiredService<Microsoft.AspNetCore.Http.IHttpContextAccessor>(),
                sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<ClinicEz.Clinic.Infrastructure.PhilHealth.Auditing.AuditablePhilHealthProxyClient>>()));

        services.AddScoped<IPhilHealthProxyClient>(sp =>
            sp.GetRequiredService<ClinicEz.Clinic.Infrastructure.PhilHealth.Auditing.AuditablePhilHealthProxyClient>());

        services.AddScoped<ClinicEz.Clinic.Application.Features.Yakap.Services.IYakapPcapiClient>(sp =>
            sp.GetRequiredService<ClinicEz.Clinic.Infrastructure.PhilHealth.Auditing.AuditablePhilHealthProxyClient>());

        services.AddScoped<IPharmacyGamotGateway, ClinicEz.Clinic.Infrastructure.PhilHealth.Auditing.AuditablePharmacyGamotGateway>(sp =>
            new ClinicEz.Clinic.Infrastructure.PhilHealth.Auditing.AuditablePharmacyGamotGateway(
                sp.GetRequiredService<PharmacyGamotGateway>(),
                sp.GetRequiredService<IAuditLogQueue>(),
                sp.GetRequiredService<IClinicContext>(),
                sp.GetRequiredService<IPhiRedactionService>(),
                sp.GetRequiredService<Microsoft.AspNetCore.Http.IHttpContextAccessor>(),
                sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<ClinicEz.Clinic.Infrastructure.PhilHealth.Auditing.AuditablePharmacyGamotGateway>>()));

        services.AddScoped<ClinicEz.Clinic.Infrastructure.PhilHealth.Auditing.AuditablePhilHealthSequenceGenerator>(sp =>
            new ClinicEz.Clinic.Infrastructure.PhilHealth.Auditing.AuditablePhilHealthSequenceGenerator(
                sp.GetRequiredService<PhilHealthSequenceGenerator>(),
                sp.GetRequiredService<IAuditLogQueue>(),
                sp.GetRequiredService<IClinicContext>(),
                sp.GetRequiredService<Microsoft.AspNetCore.Http.IHttpContextAccessor>(),
                sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<ClinicEz.Clinic.Infrastructure.PhilHealth.Auditing.AuditablePhilHealthSequenceGenerator>>()));

        services.AddScoped<ClinicEz.Clinic.Domain.Interfaces.IPhilHealthSequenceGenerator>(sp =>
            sp.GetRequiredService<ClinicEz.Clinic.Infrastructure.PhilHealth.Auditing.AuditablePhilHealthSequenceGenerator>());

        services.AddScoped<ClinicEz.Clinic.Application.Common.Interfaces.IPatientCodeGenerator, PatientCodeGenerator>();
        services.AddScoped<ClinicEz.Clinic.Application.Features.Yakap.Services.IPhilHealthMasterlistSyncService, ClinicEz.Clinic.Infrastructure.Services.PhilHealthMasterlistSyncService>();

        // Interoperability: outbound messages are queued in the transactional interop outbox; inbound ones are
        // scoped to the clinic they are addressed to.
        services.AddScoped<ClinicRecipientResolver>();
        services.AddScoped<ClinicPatientAddressResolver>();
        services.AddScoped<IClinicIdentityProvider, ClinicIdentityProvider>();
        services.AddScoped<ICommsEligibilityPublisher, CommsEligibilityPublisher>();
        services.AddScoped<IPatientAppointmentPublisher, PatientAppointmentPublisher>();
        services.AddScoped<ILabRequisitionPublisher, LabRequisitionPublisher>();
        services.AddScoped<IPrescriptionPublisher, PrescriptionPublisher>();
        services.AddScoped<IImmunizationEventPublisher, ImmunizationEventPublisher>();
        services.AddScoped<IClinicGeolocationService, NominatimClinicGeolocationService>();
        services.AddHttpClient(NominatimClinicGeolocationService.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(5);
            client.DefaultRequestHeaders.UserAgent.ParseAdd("ClinicEz-ClinicApi/1.0 (+https://clinicez.ph)");
        });
        services.AddHttpClient(PatientRecordSharedHandler.HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromSeconds(30);
        }).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            ConnectCallback = async (context, cancellationToken) =>
            {
                var host = context.DnsEndPoint.Host;
                IPAddress[] addresses;
                if (IPAddress.TryParse(host.Trim('[', ']'), out var literal))
                {
                    addresses = [literal];
                }
                else
                {
                    addresses = await Dns.GetHostAddressesAsync(host, cancellationToken);
                }

                var allowed = addresses.Where(a => !SafeDownloadUrlValidator.IsPrivateOrReserved(a)).ToArray();
                if (allowed.Length == 0)
                {
                    throw new HttpRequestException($"Host '{host}' does not resolve to an allowed public address.");
                }

                var socket = new Socket(allowed[0].AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
                try
                {
                    await socket.ConnectAsync(new IPEndPoint(allowed[0], context.DnsEndPoint.Port), cancellationToken);
                    return new NetworkStream(socket, ownsSocket: true);
                }
                catch
                {
                    socket.Dispose();
                    throw;
                }
            }
        });
        services.Configure<ClinicUploadOptions>(configuration.GetSection(ClinicUploadOptions.SectionName));
        services.PostConfigure<ClinicUploadOptions>(options =>
        {
            if (string.IsNullOrWhiteSpace(options.PortalBaseUrl))
            {
                options.PortalBaseUrl = configuration["Portal:BaseUrl"]
                    ?? configuration["PortalBaseUrl"]
                    ?? configuration["PORTAL_BASE_URL"];
            }
        });
        services.AddScoped<IUploadGrantService, UploadGrantService>();
        services.AddScoped<ILabResultFileStore, LabResultFileStore>();
        services.AddScoped<ILabResultIntake, LabResultIntake>();
        services.AddScoped<IPatientDocumentPublisher, PatientDocumentPublisher>();
        services.AddScoped<IPatientDocumentEmailService, PatientDocumentEmailService>();
        services.AddScoped<IClinicStaffInvitationNotifier, ClinicStaffInvitationNotifier>();
        services.AddScoped<IClaimSlipService, ClaimSlipService>();
        services.AddScoped<IBillingRequestPublisher, BillingRequestPublisher>();
        services.AddScoped<IPatientRecordGateway, PatientRecordGateway>();
        services.AddScoped<IPatientLinkResolutionPublisher, PatientLinkResolutionPublisher>();
        services.AddScoped<IPatientCloudUnlinkPublisher, PatientCloudUnlinkPublisher>();
        services.AddScoped<ILabResultReviewedPublisher, LabResultReviewedPublisher>();
        services.AddClinicEzDocumentEngine();
        services.AddScoped<IClinicDocumentPdfService, ClinicDocumentPdfService>();
        services.AddScoped<IClinicCensusExcelService, ClinicCensusExcelService>();
        services.AddScoped<ISampleDocumentGenerator, SampleDocumentGenerator>();

        // Read eagerly: a missing or too-short ClinicEncryption:MasterSecret stops the service from starting.
        services.AddSingleton(ClinicEz.Clinic.Infrastructure.Services.Storage.ClinicEncryptionKeyRing.FromConfiguration(configuration));
        services.AddSingleton<IClinicEncryptionService, ClinicEz.Clinic.Infrastructure.Services.Storage.ClinicEncryptionService>();

        // Storage Provider Configuration: Local disk (edge / on-premise without S3), Cloudflare R2, or Private S3 Server (MinIO/Ceph/Wasabi)
        services.Configure<ClinicEz.Clinic.Infrastructure.Options.StorageOptions>(configuration.GetSection(ClinicEz.Clinic.Infrastructure.Options.StorageOptions.SectionName));
        services.Configure<ClinicEz.Clinic.Infrastructure.Options.S3Options>(configuration.GetSection(ClinicEz.Clinic.Infrastructure.Options.S3Options.SectionName));
        services.Configure<ClinicEz.Clinic.Infrastructure.Options.R2Options>(configuration.GetSection(ClinicEz.Clinic.Infrastructure.Options.R2Options.SectionName));

        var storageProvider = configuration["Storage:Provider"]?.Trim();
        var isS3 = string.Equals(storageProvider, "S3", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(storageProvider, "R2", StringComparison.OrdinalIgnoreCase);

        if (isS3)
        {
            var enableFallback = configuration.GetValue("Storage:EnableLocalFallback", true);
            if (enableFallback)
            {
                services.AddSingleton<ClinicEz.Clinic.Infrastructure.Services.Storage.S3ClinicStorageAdapter>();
                services.AddSingleton<ClinicEz.Clinic.Infrastructure.Services.Storage.LocalClinicStorageService>();
                services.AddSingleton<IClinicStorageService>(sp =>
                {
                    var s3 = sp.GetRequiredService<ClinicEz.Clinic.Infrastructure.Services.Storage.S3ClinicStorageAdapter>();
                    var local = sp.GetRequiredService<ClinicEz.Clinic.Infrastructure.Services.Storage.LocalClinicStorageService>();
                    var logger = sp.GetRequiredService<Microsoft.Extensions.Logging.ILogger<ClinicEz.Clinic.Infrastructure.Services.Storage.FallbackClinicStorageService>>();
                    return new ClinicEz.Clinic.Infrastructure.Services.Storage.FallbackClinicStorageService(s3, local, logger);
                });
            }
            else
            {
                services.AddSingleton<IClinicStorageService, ClinicEz.Clinic.Infrastructure.Services.Storage.S3ClinicStorageAdapter>();
            }
        }
        else
        {
            services.AddSingleton<IClinicStorageService, ClinicEz.Clinic.Infrastructure.Services.Storage.LocalClinicStorageService>();
        }

        services.AddScoped<IClinicRecordEventPublisher, ClinicEz.Clinic.Infrastructure.Services.ClinicRecordEventPublisher>();


        // Add Hangfire
        services.AddHangfire(config => config
            .UseSimpleAssemblyNameTypeSerializer()
            .UseRecommendedSerializerSettings()
            .UsePostgreSqlStorage(c => c.UseNpgsqlConnection(connectionString)));

        services.AddHangfireServer();

        // Subscription entitlements: the license store, the heartbeat to the control plane and entitlements.changed.
        services.AddFacilityEntitlements<ClinicLicenseStore>();
        services.AddFacilityHeartbeat<ClinicLicenseStore>();

        // Catalog types the clinic deliberately does not handle: the laboratory reports every stage of an order (accepted,
        // rejected, payment confirmed included) through lab.order.status.changed only, so no other lab.order.* type is
        // ever sent to a clinic. GAMOT and PhilHealth answers are replies to this clinic's own requests.
        services.AddInterop<ApplicationDbContext>(configuration, b => b
            .Handle<FacilityCreatedEvent, FacilityCreatedHandler>(InteropTypes.FacilityLicenseIssued)
            .Handle<FacilityCreatedEvent, FacilityDirectoryUpdatedHandler>(InteropTypes.FacilityDirectoryUpdated)
            .Handle<FacilityVerificationRejectedPayload, FacilityVerificationRejectedHandler>(InteropTypes.FacilityVerificationRejected)
            .Handle<PractitionerIdentityUpdatedPayload, PractitionerIdentityUpdatedHandler>(InteropTypes.PractitionerIdentityUpdated)
            .Handle<PractitionerVerificationRevokedPayload, PractitionerVerificationRevokedHandler>(InteropTypes.PractitionerVerificationRevoked)
            .HandleWorkspaceProfileUpdated()
            .Handle<AppointmentBookedEvent, AppointmentBookedHandler>(InteropTypes.PatientAppointmentBooked)
            .Handle<AppointmentCancelledEvent, AppointmentCancelledHandler>(InteropTypes.PatientAppointmentCancelled)
            .Handle<PatientJoinRequestedPayload, PatientJoinRequestedHandler>(InteropTypes.PatientJoinRequested)
            .Respond<PatientJoinStatusRequestedPayload, PatientJoinStatusRespondedPayload, ClinicEz.Clinic.Infrastructure.Messaging.Responders.PatientJoinStatusResponder>(
                InteropTypes.PatientJoinStatusRequested, InteropTypes.PatientJoinStatusResponded)
            .Handle<PatientClaimReconciledPayload, PatientClaimReconciledHandler>(InteropTypes.PatientClaimReconciled)
            .Handle<PatientLinkRequestedPayload, PatientLinkRequestedHandler>(InteropTypes.PatientLinkRequested)
            .Handle<DiagnosticReportFinalizedEvent, DiagnosticReportFinalizedHandler>(InteropTypes.LabResultFinalized)
            .Handle<PrescriptionDispensedEvent, PrescriptionDispensedHandler>(InteropTypes.RxDispensed)
            .Handle<LabPanicResultAlertEvent, LabPanicResultAlertHandler>(InteropTypes.LabResultPanic)
            .Handle<LabOrderStatusChangedPayload, LabOrderStatusChangedHandler>(InteropTypes.LabOrderStatusChanged)
            .Handle<ExternalLabResultUploadedEvent, LabResultExternalSubmittedHandler>(InteropTypes.LabResultExternalSubmitted)
            .Handle<BillingPaymentConfirmedPayload, BillingPaymentConfirmedHandler>(InteropTypes.BillingPaymentConfirmed)
            .Handle<PatientShareSnapshotPayload, PatientShareSnapshotHandler>(InteropTypes.PatientShareSnapshot)
            .Handle<PatientRecordSharedPayload, PatientRecordSharedHandler>(InteropTypes.PatientRecordShared)
            .Handle<ExternalPrescriptionDispensedEvent, ExternalPrescriptionDispensedHandler>(InteropTypes.RxExternalDispensed)
            .Handle<RxStatusChangedPayload, RxStatusChangedHandler>(InteropTypes.RxStatusChanged)
            .Handle<BillingInvoiceVoidedPayload, BillingInvoiceVoidedHandler>(InteropTypes.BillingInvoiceVoided)
            .Handle<CommsTranscriptArchivedPayload, CommsTranscriptArchivedHandler>(InteropTypes.CommsTranscriptArchived)
            .Handle<CommsAttachmentFiledPayload, CommsAttachmentFiledHandler>(InteropTypes.CommsAttachmentFiled)
            .Respond<YakapSubmissionRequestedPayload, YakapSubmissionRespondedPayload, ClinicEz.Clinic.Infrastructure.Messaging.Responders.YakapSubmissionResponder>(
                InteropTypes.YakapSubmissionRequested, InteropTypes.YakapSubmissionResponded)
            .Respond<VerificationEvidenceRequestedPayload, VerificationEvidenceRespondedPayload, ClinicEz.Clinic.Infrastructure.Messaging.Responders.VerificationEvidenceResponder>(
                InteropTypes.VerificationEvidenceRequested, InteropTypes.VerificationEvidenceResponded)
            .Handle<CommsCallTokenRefreshRequestedPayload, ClinicEz.Clinic.Infrastructure.Messaging.Responders.TeleconsultPatientTokenRefreshResponder>(
                InteropTypes.CommsCallTokenRefreshRequested)
            .Respond<ClinicBookingCapabilitiesRequestedPayload, ClinicBookingCapabilitiesRespondedPayload, ClinicEz.Clinic.Infrastructure.Messaging.Responders.ClinicBookingCapabilitiesResponder>(
                InteropTypes.ClinicBookingCapabilitiesRequested, InteropTypes.ClinicBookingCapabilitiesResponded)
            .Respond<ClinicBookingValidationRequestedPayload, ClinicBookingValidationRespondedPayload, ClinicEz.Clinic.Infrastructure.Messaging.Responders.ClinicBookingValidationResponder>(
                InteropTypes.ClinicBookingValidationRequested, InteropTypes.ClinicBookingValidationResponded)
            .HandleReply(InteropTypes.GamotLookupResponded)
            .HandleReply(InteropTypes.PhilHealthResponse)
            .HandleReply(InteropTypes.MediaRoomResponded)
            .HandleReply(InteropTypes.FacilityVerificationUpdateResponded)
            .HandleReply(InteropTypes.PractitionerVerificationUpdateResponded)
            .Handle<CommsRecordingConsentLoggedPayload, CommsRecordingConsentLoggedHandler>(InteropTypes.CommsRecordingConsentLogged)
            .Handle<NotificationEmailStatusPayload, NotificationEmailStatusHandler>(InteropTypes.NotificationEmailStatus)
            .HandleEntitlementsChanged());

        return services;
    }
}
