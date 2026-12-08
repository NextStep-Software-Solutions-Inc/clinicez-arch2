using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application;
using ClinicEz.Clinic.Application.Features.Appointments;
using ClinicEz.Clinic.Application.Features.Patients.Commands;
using ClinicEz.Clinic.Application.Features.Settings.Commands;
using ClinicEz.Clinic.Application.Features.Teleconsult.Commands;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Interop.E2E.Support;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.BookingDrafts;
using ClinicEz.Patient.Application.Features.BookingDrafts.Commands.CreateBookingDraft;
using ClinicEz.Patient.Application.Features.BookingDrafts.Commands.SubmitBookingDraft;
using ClinicEz.Patient.Application.Features.Clinics.Commands.JoinClinic;
using ClinicEz.Patient.Application.Features.Clinics.Commands.UnlockClinicAccess;
using ClinicEz.Patient.Application.Features.Clinics.Queries.GetClinicBookingCapabilities;
using ClinicEz.Patient.Application.Features.Sharing;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Patient.Infrastructure;
using ClinicEz.Patient.Infrastructure.Interop;
using ClinicEz.Patient.Infrastructure.Persistence.Repositories;
using ClinicEz.Patient.Infrastructure.Services.Encryption;
using ClinicEz.Portal.Application;
using ClinicEz.Portal.Application.Features.Admin.Consumers;
using ClinicEz.Portal.Application.Features.Admin.Services;
using ClinicEz.Portal.Application.Features.DirectoryVerification;
using ClinicEz.Portal.Application.Features.Notifications;
using ClinicEz.Portal.Application.Interfaces;
using ClinicEz.Portal.Infrastructure.Messaging.Handlers;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Transport;
using ClinicEz.Shared.Interoperability;
using ClinicEz.Shared.Licensing;
using FluentAssertions;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Xunit;
using ClinicAppointment = ClinicEz.Clinic.Domain.Entities.Appointment;
using ClinicAppointmentStatus = ClinicEz.Clinic.Domain.Enums.AppointmentStatus;
using ClinicPatient = ClinicEz.Clinic.Domain.Entities.Patient;
using PatientAppointment = ClinicEz.Patient.Domain.Entities.Appointment;
using PatientAppointmentStatus = ClinicEz.Patient.Domain.Enums.AppointmentStatus;
using PatientCancelAppointmentCommand = ClinicEz.Patient.Application.Features.Appointments.Commands.CancelAppointment.CancelAppointmentCommand;
using PatientDbContext = ClinicEz.Patient.Infrastructure.Persistence.ApplicationDbContext;
using PatientEntity = ClinicEz.Patient.Domain.Entities.Patient;
using PatientRescheduleAppointmentCommand = ClinicEz.Patient.Application.Features.Appointments.Commands.RescheduleAppointment.RescheduleAppointmentCommand;
using PortalDbContext = ClinicEz.Portal.Infrastructure.Persistence.ApplicationDbContext;
using PortalFacility = ClinicEz.Portal.Domain.Entities.Facility;
using PortalFacilityStatus = ClinicEz.Portal.Domain.Entities.FacilityStatus;
using PortalTenant = ClinicEz.Portal.Domain.Entities.Tenant;

namespace ClinicEz.Interop.E2E;

/// <summary>
/// Full cross-service E2E lifecycle tests covering Patient App <-> Interop Hub <-> Clinic API <-> Portal API:
/// 1. Specific-provider booking -> confirm -> patient reschedule -> confirm -> patient cancel -> slot & quota reopen.
/// 2. Multi-provider "Any Available Provider" unassigned draft -> clinic confirms with doctor & time assignment.
/// 3. Per-clinic booking quota enforcement -> blocks when limit reached -> reopens after cancellation.
/// 4. Teleconsultation direct admission under Prepaid policy without payment gating & PhilHealth YAKAP decoupling.
/// 5. Members-only clinic placard & join-code unlock -> Pending verification + immediate booking -> staff verification & Confirm guard -> audit trail preservation.
/// 6. Members-only join code -> pending booking chart reuse on Clinic Approve & Decline -> Patient membership & booking lockout state.
/// </summary>
public sealed class AppointmentAndMembershipLifecycleE2ETests
{
    private static readonly TimeSpan RpcPumpTimeout = TimeSpan.FromSeconds(15);

    private sealed class NoOpNotificationService : INotificationService
    {
        public string EnqueueEmail(NotificationEmailRequestedPayload payload, Guid correlationId) => Guid.NewGuid().ToString("N");
    }

    private sealed class FixedFrontendUrlProvider(string baseUrl) : IFrontendUrlProvider
    {
        public string? GetBaseUrl() => baseUrl;
        public string? GetAdminBaseUrl() => baseUrl;
    }

    private sealed class NoOpPushNotificationService : IPushNotificationService
    {
        public Task SendPushNotificationAsync(string token, string title, string body, string action, CancellationToken cancellationToken = default) =>
            Task.CompletedTask;
    }

    private sealed class InMemoryPatientStorage : ClinicEz.Patient.Application.Common.Interfaces.IStorageService
    {
        private readonly Dictionary<string, byte[]> _blobs = new();

        public async Task<string> UploadAsync(Stream stream, string key, string contentType, CancellationToken cancellationToken = default)
        {
            using var ms = new MemoryStream();
            await stream.CopyToAsync(ms, cancellationToken);
            _blobs[key] = ms.ToArray();
            return key;
        }

        public Task<string> SaveEncryptedAsync(string key, byte[] ciphertext, CancellationToken cancellationToken = default)
        {
            _blobs[key] = ciphertext;
            return Task.FromResult(key);
        }

        public async Task<string> SaveEncryptedStreamAsync(string key, Stream ciphertextStream, CancellationToken cancellationToken = default)
        {
            using var ms = new MemoryStream();
            await ciphertextStream.CopyToAsync(ms, cancellationToken);
            _blobs[key] = ms.ToArray();
            return key;
        }

        public Task<byte[]> DownloadAsync(string key, CancellationToken cancellationToken = default) => Task.FromResult(_blobs[key]);
        public Task<Stream> OpenReadStreamAsync(string key, CancellationToken cancellationToken = default) => Task.FromResult<Stream>(new MemoryStream(_blobs[key]));

        public Task DeleteAsync(string key, CancellationToken cancellationToken = default)
        {
            _blobs.Remove(key);
            return Task.CompletedTask;
        }

        public string GetPublicUrl(string key) => $"https://files.e2e.test/{key}";
        public Task<string> GeneratePresignedUploadUrlAsync(string key, string contentType, TimeSpan expiresIn, CancellationToken cancellationToken = default) =>
            Task.FromResult($"https://files.e2e.test/upload/{key}");
        public Task<string> GeneratePresignedDownloadUrlAsync(string key, TimeSpan expiresIn, CancellationToken cancellationToken = default) =>
            Task.FromResult($"https://files.e2e.test/{key}");
        public Task<bool> ObjectExistsAsync(string key, CancellationToken cancellationToken = default) =>
            Task.FromResult(_blobs.ContainsKey(key));
    }

    private sealed class LifecyclePortalHost : ServiceHostBase
    {
        public LifecyclePortalHost(HubFixture hub) : base(InteropServices.Portal)
        {
            var settings = BaseConfig(InteropServices.Portal, "public");
            var config = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
            var dbName = $"e2e-lifecycle-portal-{Guid.NewGuid():N}";

            var services = new ServiceCollection();
            services.AddLogging();
            services.AddSingleton<IConfiguration>(config);
            services.AddDbContext<PortalDbContext>(o => o.UseInMemoryDatabase(dbName));
            services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<PortalDbContext>());
            services.TryAddSingleton(TimeProvider.System);
            services.AddSingleton<INotificationService, NoOpNotificationService>();
            services.AddSingleton<IFrontendUrlProvider>(new FixedFrontendUrlProvider("https://portal.e2e.test"));
            services.AddScoped<IFacilityProvisioningPublisher, FacilityProvisioningPublisher>();
            services.AddScoped<IDirectoryVerificationSyncService, DirectoryVerificationSyncService>();
            ClinicEz.Portal.Application.DependencyInjection.AddApplicationServices(services);
            services.AddInterop<PortalDbContext>(config, handlers => handlers
                .Handle<FacilityProvisionedEvent, FacilityProvisionedHandler>(InteropTypes.FacilityProvisioned)
                .Handle<FacilityVerificationRequestedPayload, FacilityVerificationRequestedHandler>(InteropTypes.FacilityVerificationRequested)
                .Handle<FacilityVerificationWithdrawnPayload, FacilityVerificationWithdrawnHandler>(InteropTypes.FacilityVerificationWithdrawn)
                .Handle<PractitionerVerificationRequestedPayload, PractitionerVerificationRequestedHandler>(InteropTypes.PractitionerVerificationRequested)
                .Respond<FacilityVerificationUpdateRequestedPayload, VerificationUpdateRespondedPayload, FacilityVerificationUpdateRequestedResponder>(
                    InteropTypes.FacilityVerificationUpdateRequested, InteropTypes.FacilityVerificationUpdateResponded)
                .Respond<PractitionerVerificationUpdateRequestedPayload, VerificationUpdateRespondedPayload, PractitionerVerificationUpdateRequestedResponder>(
                    InteropTypes.PractitionerVerificationUpdateRequested, InteropTypes.PractitionerVerificationUpdateResponded));
            RouteHttpToHub(services, hub);

            Provider = services.BuildServiceProvider();
        }

        public async Task<T> SendAsync<T>(IRequest<T> request)
        {
            using var scope = Provider.CreateScope();
            return await scope.ServiceProvider.GetRequiredService<ISender>().Send(request);
        }

        public async Task<T> DbAsync<T>(Func<PortalDbContext, Task<T>> action)
        {
            using var scope = Provider.CreateScope();
            return await action(scope.ServiceProvider.GetRequiredService<PortalDbContext>());
        }

        public async Task StageWorkspaceEligibilityAsync(Guid facilityId, bool eligible)
        {
            using var scope = Provider.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<PortalDbContext>();
            var publisher = scope.ServiceProvider.GetRequiredService<IFacilityProvisioningPublisher>();

            var facility = await db.Facilities.Include(f => f.Tenant).FirstAsync(f => f.Id == facilityId);
            facility.IsPatientDiscoveryEligible = eligible;
            await publisher.StageDirectoryUpdateAsync(facility.Tenant, facility);
            await db.SaveChangesAsync();
        }
    }

    private sealed class LifecyclePatientHost : ServiceHostBase
    {
        public LifecyclePatientHost(HubFixture hub) : base(InteropServices.Patient)
        {
            var settings = BaseConfig(InteropServices.Patient, "public");
            settings["Messaging:Enabled"] = "true";
            settings["Sharing:SigningKey"] = PatientHost.SigningKey;
            settings["PatientEncryption:MasterSecret"] = "e2e-patient-encryption-master-secret-at-least-32-chars!";
            var config = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();

            var dbName = $"e2e-lifecycle-patient-{Guid.NewGuid():N}";
            var services = new ServiceCollection();
            services.AddLogging();
            services.AddSingleton<IConfiguration>(config);
            services.AddDbContext<PatientDbContext>(o => o.UseInMemoryDatabase(dbName));
            services.AddScoped<IAppointmentRepository, AppointmentRepository>();
            services.AddScoped<IClinicRepository, ClinicRepository>();
            services.AddScoped<IPatientRepository, PatientRepository>();
            services.AddScoped<IBookingDraftRepository, BookingDraftRepository>();
            services.AddScoped<IClinicMembershipRepository, ClinicMembershipRepository>();
            services.AddScoped<IOrganizationMembershipRepository, OrganizationMembershipRepository>();
            services.AddScoped<IOrganizationRepository, OrganizationRepository>();
            services.AddScoped<IProviderAvailabilityRepository, ProviderAvailabilityRepository>();
            services.AddScoped<ClinicEz.Patient.Domain.Interfaces.IUnitOfWork, ClinicEz.Patient.Infrastructure.Persistence.UnitOfWork>();
            services.AddScoped<IPatientAccessRepository, PatientAccessRepository>();
            services.AddScoped<IShareCodeRepository, ShareCodeRepository>();
            services.AddScoped<IShareCodeService, ShareCodeService>();
            services.AddScoped<IPatientDocumentRepository, PatientDocumentRepository>();
            services.AddScoped<INotificationRepository, NotificationRepository>();
            services.AddScoped<IDeviceSessionRepository, DeviceSessionRepository>();
            services.AddScoped<IPatientCommunicationsRepository, PatientCommunicationsRepository>();
            services.AddSingleton<IPushNotificationService, NoOpPushNotificationService>();
            services.AddSingleton<ClinicEz.Patient.Application.Common.Interfaces.IStorageService>(new InMemoryPatientStorage());
            services.AddSingleton(sp => PatientEncryptionKeyRing.FromConfiguration(sp.GetRequiredService<IConfiguration>()));
            services.AddScoped<IPatientEncryptionService, PatientEncryptionService>();
            services.Configure<SharingOptions>(o => o.SigningKey = PatientHost.SigningKey);
            services.Configure<BookingLimitOptions>(o =>
            {
                o.MaxActivePerPatient = 5;
                o.DefaultMaxActivePerClinic = 2;
                o.ClinicLiveCheckTimeoutSeconds = 8;
            });
            ClinicEz.Patient.Application.DependencyInjection.AddApplicationServices(services);
            services.AddScoped<ILiveClinicBookingGateway, LiveClinicBookingGateway>();
            services.AddPatientInterop(config);
            RouteHttpToHub(services, hub);

            Provider = services.BuildServiceProvider();
        }

        public async Task<T> SendAsync<T>(IRequest<T> request)
        {
            using var scope = Provider.CreateScope();
            return await scope.ServiceProvider.GetRequiredService<ISender>().Send(request);
        }

        public async Task<T> DbAsync<T>(Func<PatientDbContext, Task<T>> action)
        {
            using var scope = Provider.CreateScope();
            return await action(scope.ServiceProvider.GetRequiredService<PatientDbContext>());
        }

        public async Task<Guid> SeedPatientAsync(string first, string last, string mobile = "0917-555-0199", string? email = null)
        {
            var id = Guid.NewGuid();
            var patient = new PatientEntity
            {
                Id = id,
                ClerkUserId = $"clerk_{id:N}",
                ClinicEzId = $"CE-{id.ToString("N")[..4].ToUpperInvariant()}-{id.ToString("N")[4..8].ToUpperInvariant()}",
                FirstName = first,
                LastName = last,
                DateOfBirth = new DateOnly(1990, 5, 14),
                Mobile = mobile,
                Email = email ?? $"{first.ToLowerInvariant()}.{last.ToLowerInvariant()}@patient.e2e.test"
            };
            await DbAsync(async db =>
            {
                db.Patients.Add(patient);
                await db.SaveChangesAsync();
                return 0;
            });
            return id;
        }
    }

    private sealed class LifecycleWorld : IAsyncDisposable
    {
        public HubFixture Hub { get; } = HubFixture.Start();
        public ClinicHost Clinic { get; }
        public LifecyclePatientHost Patient { get; }
        public LifecyclePortalHost Portal { get; }

        public LifecycleWorld()
        {
            Clinic = new ClinicHost(Hub);
            Patient = new LifecyclePatientHost(Hub);
            Portal = new LifecyclePortalHost(Hub);
        }

        public ServiceHostBase[] Hosts => [Clinic, Patient, Portal];

        public Task PumpAsync() => Cell.PumpAsync(Hosts);

        public Task<T> PumpUntilAsync<T>(Task<T> call) => Cell.PumpUntilAsync(Hosts, call, RpcPumpTimeout);

        public async ValueTask DisposeAsync()
        {
            Clinic.Dispose();
            Patient.Dispose();
            Portal.Dispose();
            await Hub.DisposeAsync();
        }
    }

    private static DateOnly FutureClinicDate(int daysAhead = 2)
    {
        var manilaTz = TimeZoneInfo.FindSystemTimeZoneById("Asia/Manila");
        var manilaNow = TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, manilaTz);
        return DateOnly.FromDateTime(manilaNow.AddDays(daysAhead));
    }

    private static DateTime ManilaLocalToUtc(DateOnly date, int hour, int minute)
    {
        var manilaTz = TimeZoneInfo.FindSystemTimeZoneById("Asia/Manila");
        var local = date.ToDateTime(new TimeOnly(hour, minute), DateTimeKind.Unspecified);
        return TimeZoneInfo.ConvertTimeToUtc(local, manilaTz);
    }

    private static async Task<(Fac Facility, List<Guid> DoctorIds)> CreateVerifiedPublishedClinicAsync(
        LifecycleWorld world,
        string clinicName = "Metro Multi-Specialty Clinic",
        string tenantSlug = "metro-health",
        string facilitySlug = "metro-multispecialty",
        int doctorCount = 1,
        bool teleconsultEntitled = false,
        bool enableTeleconsult = false,
        bool isMembersOnly = false,
        bool isJoinEnabled = false,
        string? joinCode = null,
        int maxActiveBookingsPerPatient = 2)
    {
        var tenantId = Guid.NewGuid();
        var facility = Fac.Clinic(tenantId.ToString(), clinicName);

        await world.Portal.DbAsync(async db =>
        {
            db.Tenants.Add(new PortalTenant
            {
                Id = tenantId,
                TenantSlug = tenantSlug,
                Name = $"{clinicName} Workspace",
                OwnerId = $"owner_{tenantId:N}",
                Email = "owner@clinic.e2e.test",
                City = "Cagayan de Oro",
                Province = "Misamis Oriental"
            });
            db.Facilities.Add(new PortalFacility
            {
                Id = facility.Id,
                TenantId = tenantId,
                Name = facility.Name,
                Slug = facilitySlug,
                FacilityType = FacilityType.Clinic,
                Status = PortalFacilityStatus.Active,
                IsPatientDiscoveryEligible = true,
                PlatformVerificationStatus = PlatformVerificationStatus.Unverified,
                IsJoinEnabled = isJoinEnabled,
                IsMembersOnly = isMembersOnly,
                JoinCode = joinCode,
                City = "Cagayan de Oro",
                Province = "Misamis Oriental",
                StreetAddress = "Rio de Oro Boulevard"
            });
            await db.SaveChangesAsync();
            return 0;
        });

        await world.Hub.UpsertFacilityAsync(facility.Party, FacilityVisibility.Private, facility.Name, acceptsExternal: true);

        var licensePayload = new FacilityLicensePayload
        {
            FacilityId = facility.Id,
            TenantId = facility.Tenant,
            FacilityName = facility.Name,
            FacilityType = nameof(FacilityType.Clinic),
            PlanTier = "Pro",
            Limits = new FacilityLimits { MaxStaff = 25 },
            EnabledFeatures = teleconsultEntitled ? [FacilityFeatureKeys.Teleconsultation] : [],
            ExpiresAtUtc = DateTime.UtcNow.AddYears(1)
        };
        var licenseToken = new FacilityLicenseSigner().SignLicense(licensePayload);

        var provisionEnv = InteropEnvelope.Create(
            InteropTypes.FacilityLicenseIssued,
            Party.Portal,
            facility.Party,
            Guid.NewGuid(),
            new FacilityCreatedEvent
            {
                TenantId = facility.Tenant,
                ResourceId = facility.Id,
                FacilityType = facility.Type,
                Name = facility.Name,
                LicenseToken = licenseToken,
                PlanTier = "Pro"
            });
        (await world.Hub.NewSdk(InteropServices.Portal).SendAsync([provisionEnv], CancellationToken.None))
            .Should().ContainSingle().Which.Status.Should().Be(SendResult.Accepted);
        await world.PumpAsync();

        await world.Portal.StageWorkspaceEligibilityAsync(facility.Id, true);
        await world.PumpAsync();

        var doctorIds = new List<Guid>();
        var targetStart = FutureClinicDate(0).AddDays(-7);

        await world.Clinic.DbAsync(async db =>
        {
            var settings = await db.Settings.IgnoreQueryFilters().FirstAsync(s => s.ClinicId == facility.Id);
            settings.LicenseToken = licenseToken;
            settings.OperatingHours = "Mon-Sun 08:00-17:00";
            settings.LetterheadAddress = "Rio de Oro Boulevard, Cagayan de Oro";
            settings.LetterheadContact = "0917-555-0100";
            settings.LetterheadDohLto = "DOH-LTO-2026-888";
            settings.LtoEvidenceObjectKey = "verification/lto/888.pdf";
            settings.FacilitySlug = facilitySlug;
            settings.MaxActiveBookingsPerPatient = maxActiveBookingsPerPatient;
            settings.IsMembersOnly = isMembersOnly;
            settings.IsJoinEnabled = isJoinEnabled;
            settings.JoinCode = joinCode;
            settings.EnableTeleconsultation = enableTeleconsult;
            settings.TeleconsultPaymentPolicy = nameof(TeleconsultPaymentPolicy.Prepaid);
            settings.TeleconsultDefaultFee = 500m;

            for (var i = 1; i <= doctorCount; i++)
            {
                var doctorId = Guid.NewGuid();
                doctorIds.Add(doctorId);
                var docName = i == 1 ? "Ana Cruz" : $"Marco Villanueva {i}";
                var first = i == 1 ? "Ana" : "Marco";
                var last = i == 1 ? "Cruz" : $"Villanueva{i}";
                db.StaffMembers.Add(new StaffMember
                {
                    Id = doctorId,
                    TenantId = facility.Tenant,
                    ClinicId = facility.Id,
                    FirstName = first,
                    LastName = last,
                    Title = "Dr.",
                    Role = StaffRole.Doctor,
                    PrcLicenseNumber = $"00712{i:D2}",
                    Specialty = "Internal Medicine",
                    IsActive = true,
                    IsDirectoryOptIn = true,
                    PublicVerificationStatus = PractitionerVerificationLevel.Verified
                });

                foreach (DayOfWeek day in Enum.GetValues<DayOfWeek>())
                {
                    db.DoctorScheduleTemplates.Add(new DoctorScheduleTemplate
                    {
                        Id = Guid.NewGuid(),
                        TenantId = facility.Tenant,
                        ClinicId = facility.Id,
                        DoctorId = doctorId,
                        DoctorName = $"Dr. {docName}",
                        DayOfWeek = day,
                        StartTime = new TimeOnly(8, 0),
                        EndTime = new TimeOnly(17, 0),
                        SlotDurationMinutes = 30,
                        MaxPatientsPerSlot = 1,
                        IsActive = true,
                        EffectiveStartDate = targetStart
                    });
                }
            }

            db.ServiceItems.Add(new ServiceItem
            {
                Id = Guid.NewGuid(),
                TenantId = facility.Tenant,
                ClinicId = facility.Id,
                Code = "CON-001",
                Name = "General Consultation",
                Category = "Consultation",
                StandardPrice = 500m,
                IsActive = true
            });

            await db.SaveChangesAsync();
            return 0;
        });

        await world.Clinic.SendAsync(facility.Tenant, facility.Id, new PublishClinicToDirectoryCommand(true));
        await world.PumpAsync();

        var facReq = await world.Portal.DbAsync(db =>
            db.FacilityVerificationRequests.SingleAsync(r => r.FacilityId == facility.Id));
        await world.Portal.SendAsync(new ApproveVerificationRequestCommand(facReq.Id, "admin_1", "Verifier One", "Approved"));
        await world.PumpAsync();

        return (facility, doctorIds);
    }

    [Fact]
    public async Task Lifecycle01_SpecificProviderBooking_Confirm_Reschedule_And_Cancel_PropagatesBidirectionally()
    {
        await using var world = new LifecycleWorld();
        var (facility, doctorIds) = await CreateVerifiedPublishedClinicAsync(world);
        var doctorId = doctorIds[0];
        var patientId = await world.Patient.SeedPatientAsync("Maria", "Santos");
        var targetDate = FutureClinicDate(2);

        // 1. Live capability query over Hub shows online clinic, duty slots, and bookable quota
        var caps = await world.PumpUntilAsync(
            world.Patient.SendAsync(new GetClinicBookingCapabilitiesQuery(facility.Id, doctorId, targetDate, patientId)));
        caps.IsClinicOnline.Should().BeTrue();
        caps.IsOnlineBookingEnabled.Should().BeTrue();
        caps.DoctorFound.Should().BeTrue();
        caps.DoctorIsBookable.Should().BeTrue();
        caps.IsDoctorOnDuty.Should().BeTrue();
        caps.CanBookAtClinic.Should().BeTrue();
        caps.Slots.Should().NotBeEmpty();

        // 2. Patient creates and submits booking draft for 09:00 Manila
        var draftId = await world.PumpUntilAsync(world.Patient.SendAsync(new CreateBookingDraftCommand(
            PatientId: patientId,
            ClinicId: facility.Id,
            OrganizationId: null,
            PreferredDate: targetDate,
            PreferredTime: "09:00",
            Reason: "Annual checkup",
            Notes: "Mode: In-Person Visit",
            ShareFieldsJson: "[\"fullName\",\"mobile\"]",
            AttachedFileIdsJson: "[]",
            ProviderId: doctorId,
            ProviderName: "Dr. Ana Cruz",
            AppointmentType: "InPerson",
            ChiefComplaint: "Fatigue and checkup",
            TermsAccepted: true)));

        var bookingRef = await world.PumpUntilAsync(
            world.Patient.SendAsync(new SubmitBookingDraftCommand(patientId, draftId, TermsAccepted: true)));
        bookingRef.Should().Be($"PENDING-{draftId:N}");
        await world.PumpAsync();

        var clinicAppt = await world.Clinic.DbAsync(db =>
            db.Appointments.IgnoreQueryFilters().SingleAsync(a => a.ClinicId == facility.Id && a.DraftId == draftId));
        clinicAppt.Status.Should().Be(ClinicAppointmentStatus.Confirmed);
        clinicAppt.DoctorId.Should().Be(doctorId);

        var patientAppt = await world.Patient.DbAsync(db =>
            db.Appointments.SingleAsync(a => a.Id == clinicAppt.Id && a.PatientId == patientId));
        patientAppt.Status.Should().Be(PatientAppointmentStatus.Confirmed);

        var openClinicMembership = await world.Patient.DbAsync(db =>
            db.ClinicMemberships.SingleAsync(m => m.PatientId == patientId && m.ClinicId == facility.Id));
        openClinicMembership.Status.Should().Be(ClinicMembershipStatus.Active);

        // 3. Patient reschedules to 11:00 Manila -> Clinic moves slot & resets to Pending -> Clinic re-confirms
        var newSlotUtc = ManilaLocalToUtc(targetDate, 11, 0);
        var reschedResult = await world.PumpUntilAsync(
            world.Patient.SendAsync(new PatientRescheduleAppointmentCommand(patientId, clinicAppt.Id, newSlotUtc, "Schedule conflict")));
        reschedResult.Status.Should().Be(nameof(PatientAppointmentStatus.Pending));
        await world.PumpAsync();

        var clinicAfterResched = await world.Clinic.DbAsync(db =>
            db.Appointments.IgnoreQueryFilters().SingleAsync(a => a.Id == clinicAppt.Id));
        clinicAfterResched.ScheduledAt.Should().Be(newSlotUtc);
        clinicAfterResched.Status.Should().Be(ClinicAppointmentStatus.Pending);

        await world.Clinic.SendAsync(facility.Tenant, facility.Id, new ConfirmAppointmentCommand(clinicAppt.Id));
        await world.PumpAsync();
        (await world.Patient.DbAsync(db => db.Appointments.SingleAsync(a => a.Id == clinicAppt.Id)))
            .Status.Should().Be(PatientAppointmentStatus.Confirmed);

        // 4. Patient cancels -> Clinic marks Cancelled, revokes comms eligibility, and frees active booking slot
        var cancelResult = await world.Patient.SendAsync(
            new PatientCancelAppointmentCommand(patientId, clinicAppt.Id, "Unable to attend"));
        cancelResult.Status.Should().Be(nameof(PatientAppointmentStatus.Cancelled));
        await world.PumpAsync();

        var clinicAfterCancel = await world.Clinic.DbAsync(db =>
            db.Appointments.IgnoreQueryFilters().SingleAsync(a => a.Id == clinicAppt.Id));
        clinicAfterCancel.Status.Should().Be(ClinicAppointmentStatus.Cancelled);
        (await world.Clinic.OutboxAsync()).Should().Contain(m => m.Type == InteropTypes.CommsEligibilityRevoked);

        await world.Clinic.AssertNothingStuckAsync();
        await world.Patient.AssertNothingStuckAsync();
    }

    [Fact]
    public async Task Lifecycle02_AnyAvailableProvider_UnassignedBooking_ConfirmedWithDoctorAndSlotAssignment()
    {
        await using var world = new LifecycleWorld();
        var (facility, doctorIds) = await CreateVerifiedPublishedClinicAsync(world, doctorCount: 2);
        var assignedDoctorId = doctorIds[1];
        var patientId = await world.Patient.SeedPatientAsync("Carlos", "Reyes");
        var targetDate = FutureClinicDate(3);

        // Patient picks "Any Available Provider" (no ProviderId and no PreferredTime -> Time TBD)
        var draftId = await world.PumpUntilAsync(world.Patient.SendAsync(new CreateBookingDraftCommand(
            PatientId: patientId,
            ClinicId: facility.Id,
            OrganizationId: null,
            PreferredDate: targetDate,
            PreferredTime: null,
            Reason: "General Checkup",
            Notes: "Any available provider requested",
            ShareFieldsJson: "[\"fullName\",\"mobile\"]",
            AttachedFileIdsJson: "[]",
            ProviderId: null,
            ProviderName: null,
            AppointmentType: "InPerson",
            ChiefComplaint: "Recurring headache",
            TermsAccepted: true)));

        await world.PumpUntilAsync(
            world.Patient.SendAsync(new SubmitBookingDraftCommand(patientId, draftId, TermsAccepted: true)));
        await world.PumpAsync();

        var clinicAppt = await world.Clinic.DbAsync(db =>
            db.Appointments.IgnoreQueryFilters().SingleAsync(a => a.ClinicId == facility.Id && a.DraftId == draftId));
        clinicAppt.Status.Should().Be(ClinicAppointmentStatus.Pending);
        clinicAppt.IsTimeSlotUnassigned.Should().BeTrue();
        clinicAppt.DoctorId.Should().BeNull();

        // Clinic assigns second doctor and 14:30 Manila slot upon confirming
        var assignedUtc = ManilaLocalToUtc(targetDate, 14, 30);
        await world.Clinic.SendAsync(facility.Tenant, facility.Id, new ConfirmAppointmentCommand(
            Id: clinicAppt.Id,
            DoctorId: assignedDoctorId,
            ScheduledAt: assignedUtc,
            DurationMinutes: 30,
            AssignmentNote: "Assigned Dr. Marco Villanueva"));
        await world.PumpAsync();

        var patientAppt = await world.Patient.DbAsync(db => db.Appointments.SingleAsync(a => a.Id == clinicAppt.Id));
        patientAppt.Status.Should().Be(PatientAppointmentStatus.Confirmed);
        patientAppt.ScheduledAt.Should().Be(assignedUtc);

        var snapshot = JsonSerializer.Deserialize<ClinicAppointmentSnapshotDto>(
            patientAppt.RawJson,
            new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
        snapshot.Should().NotBeNull();
        snapshot!.IsTimeSlotUnassigned.Should().BeFalse();
        snapshot.Provider.Should().NotBeNull();
        snapshot.Provider!.Name.Should().Contain("Villanueva");
    }

    [Fact]
    public async Task Lifecycle03_BookingQuotaLimit_BlocksExceedingLimit_AndReopensAfterCancellation()
    {
        await using var world = new LifecycleWorld();
        var (facility, doctorIds) = await CreateVerifiedPublishedClinicAsync(
            world,
            maxActiveBookingsPerPatient: 1);
        var doctorId = doctorIds[0];
        var patientId = await world.Patient.SeedPatientAsync("Liza", "Mendoza");
        var date1 = FutureClinicDate(2);
        var date2 = FutureClinicDate(3);

        // Book first slot (uses 1/1 active clinic quota)
        var draft1 = await world.PumpUntilAsync(world.Patient.SendAsync(new CreateBookingDraftCommand(
            PatientId: patientId,
            ClinicId: facility.Id,
            OrganizationId: null,
            PreferredDate: date1,
            PreferredTime: "09:30",
            Reason: "Checkup 1",
            Notes: null,
            ShareFieldsJson: "[\"fullName\",\"mobile\"]",
            AttachedFileIdsJson: "[]",
            ProviderId: doctorId,
            ProviderName: "Dr. Ana Cruz",
            AppointmentType: "InPerson",
            TermsAccepted: true)));
        await world.PumpUntilAsync(world.Patient.SendAsync(new SubmitBookingDraftCommand(patientId, draft1, TermsAccepted: true)));
        await world.PumpAsync();

        // Capability check reflects quota reached
        var blockedCaps = await world.PumpUntilAsync(
            world.Patient.SendAsync(new GetClinicBookingCapabilitiesQuery(facility.Id, doctorId, date2, patientId)));
        blockedCaps.ActiveClinicBookings.Should().Be(1);
        blockedCaps.MaxActiveBookingsPerPatient.Should().Be(1);
        blockedCaps.CanBookAtClinic.Should().BeFalse();
        blockedCaps.LimitReason.Should().NotBeNullOrWhiteSpace();

        // Attempting to create/submit second booking while 1/1 active must throw ConflictException
        Func<Task> exceedQuota = () => world.PumpUntilAsync(world.Patient.SendAsync(new CreateBookingDraftCommand(
            PatientId: patientId,
            ClinicId: facility.Id,
            OrganizationId: null,
            PreferredDate: date2,
            PreferredTime: "10:00",
            Reason: "Checkup 2",
            Notes: null,
            ShareFieldsJson: "[\"fullName\",\"mobile\"]",
            AttachedFileIdsJson: "[]",
            ProviderId: doctorId,
            ProviderName: "Dr. Ana Cruz",
            AppointmentType: "InPerson",
            TermsAccepted: true)));
        await exceedQuota.Should().ThrowAsync<ConflictException>();

        // Cancel first appointment -> quota reopens -> creating & submitting second booking now succeeds
        var firstAppt = await world.Patient.DbAsync(db => db.Appointments.SingleAsync(a => a.ClinicId == facility.Id && a.PatientId == patientId));
        await world.Patient.SendAsync(new PatientCancelAppointmentCommand(patientId, firstAppt.Id, "Freeing slot"));
        await world.PumpAsync();

        var reopenedCaps = await world.PumpUntilAsync(
            world.Patient.SendAsync(new GetClinicBookingCapabilitiesQuery(facility.Id, doctorId, date2, patientId)));
        reopenedCaps.CanBookAtClinic.Should().BeTrue();
        reopenedCaps.ActiveClinicBookings.Should().Be(0);

        var draft2 = await world.PumpUntilAsync(world.Patient.SendAsync(new CreateBookingDraftCommand(
            PatientId: patientId,
            ClinicId: facility.Id,
            OrganizationId: null,
            PreferredDate: date2,
            PreferredTime: "10:00",
            Reason: "Checkup 2",
            Notes: null,
            ShareFieldsJson: "[\"fullName\",\"mobile\"]",
            AttachedFileIdsJson: "[]",
            ProviderId: doctorId,
            ProviderName: "Dr. Ana Cruz",
            AppointmentType: "InPerson",
            TermsAccepted: true)));
        await world.PumpUntilAsync(world.Patient.SendAsync(new SubmitBookingDraftCommand(patientId, draft2, TermsAccepted: true)));
        await world.PumpAsync();

        (await world.Clinic.DbAsync(db => db.Appointments.IgnoreQueryFilters()
            .CountAsync(a => a.ClinicId == facility.Id && a.Status != ClinicAppointmentStatus.Cancelled)))
            .Should().Be(1);
    }

    [Fact]
    public async Task Lifecycle04_Teleconsult_DirectAdmission_PrepaidPendingAdmitsWithoutPaymentGate_AndYakapDecoupled()
    {
        await using var world = new LifecycleWorld();
        var (facility, doctorIds) = await CreateVerifiedPublishedClinicAsync(
            world,
            teleconsultEntitled: true,
            enableTeleconsult: true);
        var doctorId = doctorIds[0];
        var patientId = await world.Patient.SeedPatientAsync("Ramon", "Garcia");
        var targetDate = FutureClinicDate(2);

        // Capability check returns SupportsTeleconsult=true with Prepaid/Postpaid policy (never Exempt)
        var caps = await world.PumpUntilAsync(
            world.Patient.SendAsync(new GetClinicBookingCapabilitiesQuery(facility.Id, doctorId, targetDate, patientId)));
        caps.SupportsTeleconsult.Should().BeTrue();
        caps.TeleconsultPaymentPolicy.Should().Be("Prepaid");
        caps.TeleconsultDefaultFee.Should().Be(500m);

        var draftId = await world.PumpUntilAsync(world.Patient.SendAsync(new CreateBookingDraftCommand(
            PatientId: patientId,
            ClinicId: facility.Id,
            OrganizationId: null,
            PreferredDate: targetDate,
            PreferredTime: "10:00",
            Reason: "Video Follow-Up",
            Notes: "Mode: Telehealth Video",
            ShareFieldsJson: "[\"fullName\",\"mobile\"]",
            AttachedFileIdsJson: "[]",
            ProviderId: doctorId,
            ProviderName: "Dr. Ana Cruz",
            AppointmentType: "Teleconsultation",
            ChiefComplaint: "Follow-up lab review",
            TermsAccepted: true)));
        await world.PumpUntilAsync(world.Patient.SendAsync(new SubmitBookingDraftCommand(patientId, draftId, TermsAccepted: true)));
        await world.PumpAsync();

        var clinicAppt = await world.Clinic.DbAsync(db =>
            db.Appointments.IgnoreQueryFilters().SingleAsync(a => a.ClinicId == facility.Id && a.DraftId == draftId));
        clinicAppt.IsTeleconsult.Should().BeTrue();
        clinicAppt.PaymentPolicy.Should().Be(TeleconsultPaymentPolicy.Prepaid);
        clinicAppt.PaymentStatus.Should().Be(TeleconsultPaymentStatus.Pending);

        // Add PhilHealth YAKAP enlistment to patient chart
        await world.Clinic.DbAsync(async db =>
        {
            var cp = await db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == clinicAppt.PatientId);
            db.Set<PatientYakapEnlistment>().Add(new PatientYakapEnlistment
            {
                TenantId = facility.Tenant,
                ClinicId = facility.Id,
                PatientId = cp.Id,
                EffectiveYear = DateTime.UtcNow.Year,
                EnlistmentDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-10)),
                ValidUntil = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(350)),
                Status = YakapEnlistmentStatus.Active
            });
            await db.SaveChangesAsync();
            return 0;
        });

        clinicAppt.Status.Should().Be(ClinicAppointmentStatus.Confirmed);

        // Direct admission succeeds while PaymentPolicy=Prepaid & PaymentStatus=Pending (no payment gate, no YAKAP exemption)
        var admitResult = await world.Clinic.SendAsync(
            facility.Tenant,
            facility.Id,
            new AdmitTeleconsultPatientCommand(clinicAppt.Id),
            staffId: doctorId);
        admitResult.AppointmentId.Should().Be(clinicAppt.Id);
        admitResult.PaymentStatus.Should().Be(TeleconsultPaymentStatus.Pending);

        var joinResult = await world.Clinic.SendAsync(
            facility.Tenant,
            facility.Id,
            new JoinTeleconsultCallCommand(clinicAppt.Id),
            staffId: doctorId);
        joinResult.CallId.Should().Be(admitResult.CallId);

        var postAdmitAppt = await world.Clinic.DbAsync(db =>
            db.Appointments.IgnoreQueryFilters().SingleAsync(a => a.Id == clinicAppt.Id));
        postAdmitAppt.Status.Should().Be(ClinicAppointmentStatus.InConsultation);
        postAdmitAppt.PaymentPolicy.Should().Be(TeleconsultPaymentPolicy.Prepaid);
        postAdmitAppt.PaymentStatus.Should().Be(TeleconsultPaymentStatus.Pending);
        (await world.Clinic.OutboxAsync()).Should().Contain(m => m.Type == InteropTypes.CommsCallStateChanged);
    }

    [Fact]
    public async Task Lifecycle05_MembersOnlyClinic_PortalPlacard_AndJoinCodeUnlock_AllowsBooking()
    {
        await using var world = new LifecycleWorld();
        var (facility, doctorIds) = await CreateVerifiedPublishedClinicAsync(
            world,
            clinicName: "Summit Institutional Wellness Clinic",
            tenantSlug: "demo-health",
            facilitySlug: "summit-wellness",
            isMembersOnly: true,
            isJoinEnabled: true,
            joinCode: "SUMM-2026VIP");
        var doctorId = doctorIds[0];
        var patientId = await world.Patient.SeedPatientAsync("Elena", "Torres");
        var targetDate = FutureClinicDate(2);

        // 1. Directory sync propagated IsGated + JoinCode to Patient service
        var syncedClinic = await world.Patient.DbAsync(db => db.Clinics.SingleAsync(c => c.Id == facility.Id));
        syncedClinic.IsGated.Should().BeTrue();

        // 2. Unlinked patient is locked out from booking at members-only clinic
        var lockedCaps = await world.PumpUntilAsync(
            world.Patient.SendAsync(new GetClinicBookingCapabilitiesQuery(facility.Id, doctorId, targetDate, patientId)));
        lockedCaps.IsGated.Should().BeTrue();
        lockedCaps.IsUnlocked.Should().BeFalse();
        lockedCaps.DoctorIsBookable.Should().BeFalse();
        lockedCaps.Slots.Should().BeEmpty();
        lockedCaps.NonAvailabilityReason.Should().NotBeNullOrWhiteSpace();

        Func<Task> lockedBook = () => world.PumpUntilAsync(world.Patient.SendAsync(new CreateBookingDraftCommand(
            PatientId: patientId,
            ClinicId: facility.Id,
            OrganizationId: null,
            PreferredDate: targetDate,
            PreferredTime: "10:30",
            Reason: "Locked Attempt",
            Notes: null,
            ShareFieldsJson: "[\"fullName\",\"mobile\"]",
            AttachedFileIdsJson: "[]",
            ProviderId: doctorId,
            ProviderName: "Dr. Ana Cruz",
            AppointmentType: "InPerson",
            TermsAccepted: true)));
        await lockedBook.Should().ThrowAsync<ConflictException>();

        // Codeless JoinClinicCommand on members-only clinic is rejected (must use join code or reception QR)
        Func<Task> codelessJoin = () => world.Patient.SendAsync(
            new JoinClinicCommand(patientId, facility.Id, true, true, true));
        await codelessJoin.Should().ThrowAsync<ClinicEz.Shared.Exceptions.ValidationException>();

        // Wrong join code throws ValidationException
        Func<Task> wrongUnlock = () => world.Patient.SendAsync(
            new UnlockClinicAccessCommand(facility.Id, patientId, JoinCode: "WRONG-000"));
        await wrongUnlock.Should().ThrowAsync<ClinicEz.Shared.Exceptions.ValidationException>();

        // 3. Valid join code (case-insensitive) unlocks service discovery & immediate booking while marking membership Pending
        var unlockResult = await world.Patient.SendAsync(
            new UnlockClinicAccessCommand(facility.Id, patientId, JoinCode: "summ-2026vip"));
        unlockResult.Success.Should().BeTrue();
        unlockResult.IsUnlocked.Should().BeTrue();
        unlockResult.MembershipStatus.Should().Be("Pending");
        await world.PumpAsync();

        // PatientLinkRequested arrived at clinic with an urgent broadcast StaffNotification
        var linkNotifications = await world.Clinic.DbAsync(db => db.StaffNotifications.IgnoreQueryFilters()
            .Where(n => n.ClinicId == facility.Id && n.SourceType == "PatientLinkRequest")
            .ToListAsync());
        linkNotifications.Should().ContainSingle();
        linkNotifications[0].Urgency.Should().Be(NotificationUrgency.Urgent);
        linkNotifications[0].ActionRoute.Should().Be("Patients");

        var unlockedCaps = await world.PumpUntilAsync(
            world.Patient.SendAsync(new GetClinicBookingCapabilitiesQuery(facility.Id, doctorId, targetDate, patientId)));
        unlockedCaps.IsUnlocked.Should().BeTrue();
        unlockedCaps.MembershipStatus.Should().Be("Pending");
        unlockedCaps.DoctorIsBookable.Should().BeTrue();
        unlockedCaps.CanBookAtClinic.Should().BeTrue();

        var draftId = await world.PumpUntilAsync(world.Patient.SendAsync(new CreateBookingDraftCommand(
            PatientId: patientId,
            ClinicId: facility.Id,
            OrganizationId: null,
            PreferredDate: targetDate,
            PreferredTime: "10:30",
            Reason: "Corporate Wellness Exam",
            Notes: null,
            ShareFieldsJson: "[\"fullName\",\"mobile\"]",
            AttachedFileIdsJson: "[]",
            ProviderId: doctorId,
            ProviderName: "Dr. Ana Cruz",
            AppointmentType: "InPerson",
            TermsAccepted: true)));
        var bookingRef = await world.PumpUntilAsync(
            world.Patient.SendAsync(new SubmitBookingDraftCommand(patientId, draftId, TermsAccepted: true)));
        bookingRef.Should().Be($"PENDING-{draftId:N}");
        await world.PumpAsync();

        // 3b. Clinic-side booking is held Pending until staff verify the PendingVerification patient
        var pendingChart = await world.Clinic.DbAsync(db => db.Patients.IgnoreQueryFilters()
            .SingleAsync(p => p.ClinicId == facility.Id && p.CloudPatientId == patientId));
        pendingChart.VerificationStatus.Should().Be(PatientVerificationStatus.PendingVerification);
        pendingChart.CreatedBy.Should().Be("System:PatientBookingEvent");

        var pendingAppts = await world.Clinic.SendAsync(
            facility.Tenant, facility.Id, new GetAppointmentsQuery(Status: ClinicEz.Clinic.Domain.Enums.AppointmentStatus.Pending));
        var bookedAppt = pendingAppts.Should().ContainSingle(a => a.DraftId == draftId).Subject;
        bookedAppt.PatientVerificationStatus.Should().Be("PendingVerification");

        var apptVerifyNotifs = await world.Clinic.DbAsync(db => db.StaffNotifications.IgnoreQueryFilters()
            .Where(n => n.ClinicId == facility.Id && n.SourceType == "AppointmentVerification")
            .ToListAsync());
        apptVerifyNotifs.Should().ContainSingle();
        apptVerifyNotifs[0].Urgency.Should().Be(NotificationUrgency.Urgent);

        Func<Task> confirmBeforeVerify = () => world.Clinic.SendAsync(
            facility.Tenant, facility.Id, new ConfirmAppointmentCommand(bookedAppt.Id, doctorId));
        await confirmBeforeVerify.Should().ThrowAsync<ConflictException>();

        // Staff verifies the patient -> audit fields & CreatedBy preserved -> Confirm succeeds -> membership becomes Active
        var verifierStaffId = Guid.NewGuid();
        var editorStaffId = Guid.NewGuid();
        var verifiedDto = await world.Clinic.SendAsync(
            facility.Tenant, facility.Id, new VerifyClinicPatientCommand(pendingChart.Id, Approve: true), verifierStaffId);
        verifiedDto.VerificationStatus.Should().Be("Verified");
        verifiedDto.VerifiedAt.Should().NotBeNull();
        verifiedDto.VerifiedByStaffId.Should().Be(verifierStaffId);
        verifiedDto.VerifiedByStaffName.Should().NotBeNullOrWhiteSpace();
        var verifierNameSnapshot = verifiedDto.VerifiedByStaffName;
        var verifiedAtSnapshot = verifiedDto.VerifiedAt;

        var confirmed = await world.Clinic.SendAsync(
            facility.Tenant, facility.Id, new ConfirmAppointmentCommand(bookedAppt.Id, doctorId), verifierStaffId);
        confirmed.Status.Should().Be(ClinicEz.Clinic.Domain.Enums.AppointmentStatus.Confirmed);

        // Subsequent demographic edit by another staff member updates UpdatedBy without clobbering CreatedBy or Verified*
        await world.Clinic.SendAsync(facility.Tenant, facility.Id, new UpdateClinicPatientCommand(
            pendingChart.Id, pendingChart.FirstName, pendingChart.LastName, null, null,
            pendingChart.DateOfBirth ?? new DateOnly(1990, 5, 14), "Female", "Single", "09178887766", pendingChart.Email), editorStaffId);
        var afterEdit = await world.Clinic.DbAsync(db => db.Patients.IgnoreQueryFilters()
            .SingleAsync(p => p.Id == pendingChart.Id));
        afterEdit.CreatedBy.Should().Be("System:PatientBookingEvent");
        afterEdit.VerifiedByStaffId.Should().Be(verifierStaffId);
        afterEdit.VerifiedByStaffName.Should().Be(verifierNameSnapshot);
        afterEdit.VerifiedAt.Should().Be(verifiedAtSnapshot);

        await world.PumpAsync();
        var activeMembership = await world.Patient.DbAsync(db => db.ClinicMemberships
            .SingleAsync(m => m.ClinicId == facility.Id && m.PatientId == patientId));
        activeMembership.Status.Should().Be(ClinicMembershipStatus.Active);

        // 4. Permanent placard self-intake envelope (Portal -> Hub -> Clinic) ingests walk-in intake via valid passcode
        var joinPayload = new PatientJoinRequestedPayload
        {
            JoinRequestId = Guid.NewGuid(),
            TenantSlug = "demo-health",
            FacilitySlug = "summit-wellness",
            JoinCode = "SUMM-2026VIP",
            FirstName = "Mateo",
            LastName = "Villareal",
            DateOfBirth = new DateOnly(1988, 7, 19),
            Sex = "Male",
            ContactNumber = "0917-444-5555",
            Email = "mateo.villareal@patient.e2e.test",
            ReasonForVisit = "Placard Check-In"
        };
        var joinEnvelope = InteropEnvelope.Create(
            InteropTypes.PatientJoinRequested,
            Party.Portal,
            facility.Party,
            Guid.NewGuid(),
            joinPayload);
        (await world.Hub.NewSdk(InteropServices.Portal).SendAsync([joinEnvelope], CancellationToken.None))
            .Should().ContainSingle().Which.Status.Should().Be(SendResult.Accepted);
        await world.PumpAsync();

        var placardPatient = await world.Clinic.DbAsync(db => db.Patients.IgnoreQueryFilters()
            .SingleOrDefaultAsync(p => p.ClinicId == facility.Id && p.FirstName == "Mateo" && p.LastName == "Villareal"));
        placardPatient.Should().NotBeNull();
        placardPatient!.VerificationStatus.Should().Be(PatientVerificationStatus.PendingVerification);
        placardPatient.CreatedBy.Should().Be("System:PatientJoin");
    }

    [Fact]
    public async Task Lifecycle06_MembersOnlyClinic_JoinRequest_ClinicApproveAndDecline_FlowsEndToEnd()
    {
        await using var world = new LifecycleWorld();
        var (facility, doctorIds) = await CreateVerifiedPublishedClinicAsync(
            world,
            clinicName: "Executive Members Clinic",
            tenantSlug: "exec-health",
            facilitySlug: "exec-clinic",
            isMembersOnly: true,
            isJoinEnabled: true,
            joinCode: "EXEC-7777");
        var doctorId = doctorIds[0];
        var approvedPatientId = await world.Patient.SeedPatientAsync("Beatriz", "Nolasco", "0917-111-2222");
        var rejectedPatientId = await world.Patient.SeedPatientAsync("Dante", "Ocampo", "0917-333-4444");
        var targetDate = FutureClinicDate(2);

        // 1. Both patients unlock with the members-only join code -> Pending membership + PatientLinkRequested
        var unlockA = await world.Patient.SendAsync(
            new UnlockClinicAccessCommand(facility.Id, approvedPatientId, JoinCode: "EXEC-7777"));
        var unlockB = await world.Patient.SendAsync(
            new UnlockClinicAccessCommand(facility.Id, rejectedPatientId, JoinCode: "EXEC-7777"));
        var membershipAId = unlockA.MembershipId!.Value;
        var membershipBId = unlockB.MembershipId!.Value;
        await world.PumpAsync();

        // Patient A is Pending and can already view capabilities/services for immediate booking
        var pendingCaps = await world.PumpUntilAsync(
            world.Patient.SendAsync(new GetClinicBookingCapabilitiesQuery(facility.Id, doctorId, targetDate, approvedPatientId)));
        pendingCaps.IsGated.Should().BeTrue();
        pendingCaps.IsUnlocked.Should().BeTrue();
        pendingCaps.MembershipStatus.Should().Be("Pending");
        pendingCaps.DoctorIsBookable.Should().BeTrue();

        // 2. Clinic lists both pending join requests
        var pendingRequests = await world.Clinic.SendAsync(
            facility.Tenant, facility.Id, new GetPatientLinkRequestsQuery("PendingReview"));
        pendingRequests.Should().Contain(r => r.Id == membershipAId && r.FirstName == "Beatriz");
        pendingRequests.Should().Contain(r => r.Id == membershipBId && r.FirstName == "Dante");

        // 3. Clinic approves Patient A without TargetPatientId -> creates Verified chart and publishes ClinicLinkResolved(Approved)
        var approveResult = await world.Clinic.SendAsync(
            facility.Tenant, facility.Id, new ApprovePatientLinkRequestCommand(membershipAId, TargetPatientId: null));
        approveResult.Status.Should().Be("Approved");
        approveResult.MatchedPatientId.Should().NotBeNull();

        // Clinic declines Patient B with reason -> publishes ClinicLinkResolved(Rejected)
        var rejectResult = await world.Clinic.SendAsync(
            facility.Tenant, facility.Id, new RejectPatientLinkRequestCommand(membershipBId, "Not listed on organization roster"));
        rejectResult.Status.Should().Be("Rejected");

        await world.PumpAsync();

        // 4. Verify Patient A membership is Active & new verified chart exists on Clinic side
        var verifiedChartA = await world.Clinic.DbAsync(db =>
            db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == approveResult.MatchedPatientId!.Value));
        verifiedChartA.VerificationStatus.Should().Be(PatientVerificationStatus.Verified);
        verifiedChartA.CloudPatientId.Should().Be(approvedPatientId);
        verifiedChartA.VerifiedByStaffName.Should().NotBeNullOrWhiteSpace();
        verifiedChartA.VerifiedAt.Should().NotBeNull();

        var membershipA = await world.Patient.DbAsync(db => db.ClinicMemberships.SingleAsync(m => m.Id == membershipAId));
        membershipA.Status.Should().Be(ClinicMembershipStatus.Active);

        var approvedCaps = await world.PumpUntilAsync(
            world.Patient.SendAsync(new GetClinicBookingCapabilitiesQuery(facility.Id, doctorId, targetDate, approvedPatientId)));
        approvedCaps.IsUnlocked.Should().BeTrue();
        approvedCaps.MembershipStatus.Should().Be("Active");
        approvedCaps.DoctorIsBookable.Should().BeTrue();
        approvedCaps.CanBookAtClinic.Should().BeTrue();

        // Approved patient books cleanly
        var draftId = await world.PumpUntilAsync(world.Patient.SendAsync(new CreateBookingDraftCommand(
            PatientId: approvedPatientId,
            ClinicId: facility.Id,
            OrganizationId: null,
            PreferredDate: targetDate,
            PreferredTime: "11:00",
            Reason: "Initial Member Consultation",
            Notes: null,
            ShareFieldsJson: "[\"fullName\",\"mobile\"]",
            AttachedFileIdsJson: "[]",
            ProviderId: doctorId,
            ProviderName: "Dr. Ana Cruz",
            AppointmentType: "InPerson",
            TermsAccepted: true)));
        (await world.PumpUntilAsync(world.Patient.SendAsync(new SubmitBookingDraftCommand(approvedPatientId, draftId, TermsAccepted: true))))
            .Should().Be($"PENDING-{draftId:N}");

        // 5. Verify Patient B membership is Rejected and locked out from booking
        var membershipB = await world.Patient.DbAsync(db => db.ClinicMemberships.SingleAsync(m => m.Id == membershipBId));
        membershipB.Status.Should().Be(ClinicMembershipStatus.Rejected);

        var rejectedCaps = await world.PumpUntilAsync(
            world.Patient.SendAsync(new GetClinicBookingCapabilitiesQuery(facility.Id, doctorId, targetDate, rejectedPatientId)));
        rejectedCaps.IsUnlocked.Should().BeFalse();
        rejectedCaps.MembershipStatus.Should().Be("Rejected");
        rejectedCaps.DoctorIsBookable.Should().BeFalse();
        rejectedCaps.Slots.Should().BeEmpty();

        await world.Clinic.AssertNothingStuckAsync();
        await world.Patient.AssertNothingStuckAsync();
    }
}
