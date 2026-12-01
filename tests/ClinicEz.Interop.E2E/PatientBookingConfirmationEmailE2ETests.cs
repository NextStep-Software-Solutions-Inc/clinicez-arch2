using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Interop.E2E.Support;
using ClinicEz.Patient.Application.Features.BookingDrafts.Commands.SubmitBookingDraft;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Portal.Application.Features.Notifications;
using ClinicEz.Portal.Application.Interfaces;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using PatientClinicEntity = ClinicEz.Patient.Domain.Entities.Clinic;
using PortalDbContext = ClinicEz.Portal.Infrastructure.Persistence.ApplicationDbContext;

namespace ClinicEz.Interop.E2E;

/// <summary>
/// End-to-end verification for Issue #324: submitting a patient booking draft in <c>patient-api</c>
/// atomically enqueues <c>notification.email.requested</c> (<c>Party.PatientPlane</c> -> <c>Party.Portal</c>),
/// traverses the real ECDSA-signed <c>interop-hub</c>, and is rendered and delivered by <c>portal-api</c>'s
/// <see cref="NotificationEmailRequestedHandler"/> and <see cref="EmailTemplateRenderer"/>.
/// </summary>
public sealed class PatientBookingConfirmationEmailE2ETests
{
    private sealed class RecordingEmailSender : IEmailSender
    {
        public List<EmailMessage> Sent { get; } = [];

        public Task SendAsync(EmailMessage message, CancellationToken cancellationToken)
        {
            Sent.Add(message);
            return Task.CompletedTask;
        }
    }

    private sealed class PortalEmailHost : ServiceHostBase
    {
        public RecordingEmailSender EmailSender { get; } = new();

        public PortalEmailHost(HubFixture hub) : base(InteropServices.Portal)
        {
            var settings = BaseConfig(InteropServices.Portal, "public");
            var config = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
            var dbName = $"e2e-portal-email-{Guid.NewGuid():N}";

            var services = new ServiceCollection();
            services.AddLogging();
            services.AddSingleton<IConfiguration>(config);
            services.AddDbContext<PortalDbContext>(o => o.UseInMemoryDatabase(dbName));
            services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<PortalDbContext>());
            services.AddSingleton<IEmailTemplateRenderer, EmailTemplateRenderer>();
            services.AddSingleton<IEmailSender>(EmailSender);
            services.AddInterop<PortalDbContext>(config, handlers => handlers
                .Handle<NotificationEmailRequestedPayload, NotificationEmailRequestedHandler>(InteropTypes.NotificationEmailRequested));
            RouteHttpToHub(services, hub);

            Provider = services.BuildServiceProvider();
        }
    }

    [Fact]
    public async Task SubmitBookingDraft_DeliversAppointmentSummaryEmailThroughInteropHubToPortalMailer()
    {
        await using var hub = HubFixture.Start();
        using var patient = new PatientHost(hub, new Dictionary<string, string?>
        {
            ["Facility:BaseDomain"] = "dev.clinicez.net"
        });
        using var clinic = new ClinicHost(hub);
        using var portal = new PortalEmailHost(hub);

        var clinicId = Guid.NewGuid();
        var tenantId = "tenant-e2e-324";
        var clinicFac = new Fac(tenantId, clinicId, Shared.Common.FacilityType.Clinic, "Nextstep Outpatient Clinic");
        await hub.UpsertFacilityAsync(clinicFac.Party, FacilityVisibility.Public, clinicFac.Name, acceptsExternal: true);

        var patientId = Guid.NewGuid();
        var draftId = Guid.Parse("a21eab70-1234-4567-89ab-cdef01234567");
        var futureDate = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(8).AddDays(5));

        await patient.DbAsync(async db =>
        {
            db.Patients.Add(new ClinicEz.Patient.Domain.Entities.Patient
            {
                Id = patientId,
                ClerkUserId = "clerk_e2e_324",
                FirstName = "Justine Mae",
                LastName = "Tabasan",
                Mobile = "+639171234567",
                Email = "justinemae.tabasan@nextstep-software.com"
            });
            db.Clinics.Add(new PatientClinicEntity
            {
                Id = clinicId,
                Name = "Nextstep Outpatient Clinic",
                Address = "Cagayan de Oro City",
                TenantId = tenantId,
                IsPublic = true,
                SupportsAppointments = true
            });
            db.BookingDrafts.Add(new BookingDraft
            {
                Id = draftId,
                PatientId = patientId,
                ClinicId = clinicId,
                ProviderName = "Dr. Maria Santos",
                PreferredDate = futureDate,
                PreferredTime = "10:30",
                Reason = "General Consultation",
                Notes = "Provider: Dr. Maria Santos\nMode: In-Person Visit",
                ShareFieldsJson = "[\"fullName\",\"mobile\",\"email\"]",
                Status = BookingDraftStatus.Draft
            });
            await db.SaveChangesAsync();
            return true;
        });

        var bookingRef = await patient.SendAsync(new SubmitBookingDraftCommand(patientId, draftId));
        bookingRef.Should().Be($"PENDING-{draftId:N}");

        await Cell.PumpAsync([patient, portal, clinic]);

        var delivered = portal.EmailSender.Sent.Should().ContainSingle().Subject;
        delivered.To.Should().Be("justinemae.tabasan@nextstep-software.com");
        delivered.Subject.Should().Contain("#EZ-A21EAB7").And.Contain("Nextstep Outpatient Clinic");
        delivered.FromDisplayName.Should().Be("Nextstep Outpatient Clinic");
        delivered.HtmlBody.Should().Contain("#EZ-A21EAB7")
            .And.Contain("Justine Mae Tabasan")
            .And.Contain("Nextstep Outpatient Clinic")
            .And.Contain("Cagayan de Oro City")
            .And.Contain("Dr. Maria Santos")
            .And.Contain("10:30 AM PHT")
            .And.Contain("In-Person Visit")
            .And.Contain("General Consultation")
            .And.Contain("href=\"https://my.dev.clinicez.net/appointments\"")
            .And.Contain(">https://my.dev.clinicez.net/appointments</a>");
        delivered.TextBody.Should().Contain("#EZ-A21EAB7")
            .And.Contain("Dr. Maria Santos")
            .And.Contain("10:30 AM PHT")
            .And.Contain("https://my.dev.clinicez.net/appointments");
    }
}
