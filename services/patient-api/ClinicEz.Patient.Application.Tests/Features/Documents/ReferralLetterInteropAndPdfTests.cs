using System.Text;
using System.Text.Json;
using ClinicEz.Patient.Application.Features.Documents;
using ClinicEz.Patient.Application.Features.Documents.Interop;
using ClinicEz.Patient.Application.Features.Documents.Queries;
using ClinicEz.Patient.Application.Features.Sync.Queries.GetSyncChanges;
using ClinicEz.Patient.Application.Tests.Interop;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Infrastructure.Services.Documents;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace ClinicEz.Patient.Application.Tests.Features.Documents;

using Patient = ClinicEz.Patient.Domain.Entities.Patient;

public sealed class ReferralLetterInteropAndPdfTests
{
    private static async Task<byte[]> ReadAllBytesAsync(Stream stream)
    {
        using var ms = new MemoryStream();
        await stream.CopyToAsync(ms);
        return ms.ToArray();
    }

    [Fact]
    public async Task PatientDocumentIssued_ReferralLetter_UpsertsSyncChangesAndGeneratesPdf()
    {
        using var h = new PatientInteropHarness();
        var ownerId = Guid.NewGuid();
        var otherId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var referralId = Guid.NewGuid();
        var now = DateTime.UtcNow;

        await h.WithDbAsync(async db =>
        {
            db.Patients.Add(new Patient
            {
                Id = ownerId,
                ClerkUserId = $"clerk_{ownerId:N}",
                ClinicEzId = "CE-REF-001",
                FirstName = "Carlos",
                LastName = "Reyes",
                DateOfBirth = new DateOnly(1978, 8, 20),
                Sex = SexType.Male,
            });
            await db.SaveChangesAsync();
        });

        var referralPayload = new ReferralLetterIssuedPayload
        {
            ReferralId = referralId,
            ReferralNumber = "REF-2026-0042",
            PatientId = ownerId,
            PatientName = "Carlos Reyes",
            IssuerTenantId = PatientInteropHarness.TenantA,
            IssuerFacilityId = clinicId.ToString(),
            IssuerName = "Apex Care Clinic",
            ReferringDoctorName = "Dr. Ana Cruz",
            ReferringDoctorPrcLicense = "0123456",
            ReferredToDoctor = "Dr. Ramon Santos",
            ReferredToFacility = "Philippine Heart Center",
            ReferredDepartment = "Cardiology",
            Urgency = "Urgent",
            ReasonForReferral = "Evaluation for exertional angina",
            ProvisionalDiagnosis = "Suspected stable coronary artery disease",
            ClinicalSummary = "48M presenting with 2 weeks of substernal chest tightness on exertion.",
            CurrentMedications = "Atorvastatin 20mg OD, Aspirin 80mg OD",
            AttachedDiagnostics = "12-lead ECG (2026-12-07)",
            ReferralDate = now.Date,
            IssuedAtUtc = now,
            VerificationToken = "tok-ref-0042",
            VerificationUrl = "https://portal.clinicez.ph/verify?type=referral&ref=REF-2026-0042",
        };

        var outerPayload = new PatientDocumentIssuedPayload
        {
            DocumentId = referralId,
            Kind = PatientDocumentKind.ReferralLetter,
            PatientId = ownerId,
            IssuerTenantId = PatientInteropHarness.TenantA,
            IssuerFacilityId = clinicId.ToString(),
            IssuerFacilityType = FacilityType.Clinic,
            IssuerName = "Apex Care Clinic",
            Title = "Referral REF-2026-0042",
            IssuedAtUtc = now,
            Body = JsonSerializer.SerializeToElement(referralPayload, InteropJson.Options),
        };

        var env = InteropEnvelope.Create(
            InteropTypes.PatientDocumentIssued,
            Party.ForFacility(PatientInteropHarness.TenantA, clinicId.ToString(), FacilityType.Clinic),
            Party.ForPatient(ownerId.ToString()),
            referralId,
            outerPayload);
        var ctx = new InteropMessageContext(env);

        using (var scope = h.Provider.CreateScope())
        {
            var interopHandler = ActivatorUtilities.CreateInstance<PatientDocumentIssuedInteropHandler>(scope.ServiceProvider);
            await interopHandler.HandleAsync(outerPayload, ctx, CancellationToken.None);
            // Re-deliver to verify idempotency (upsert without duplicate notifications)
            await interopHandler.HandleAsync(outerPayload with { Title = "Referral REF-2026-0042 Updated" }, ctx, CancellationToken.None);
        }

        Guid persistedId = Guid.Empty;
        await h.WithDbAsync(async db =>
        {
            var saved = await db.ReferralLetters.SingleAsync(r => r.PatientId == ownerId && r.ReferralId == referralId);
            saved.ReferralNumber.Should().Be("REF-2026-0042");
            saved.ReferredToFacility.Should().Be("Philippine Heart Center");
            saved.ReferredDepartment.Should().Be("Cardiology");
            saved.Urgency.Should().Be("Urgent");
            saved.ReasonForReferral.Should().Be("Evaluation for exertional angina");
            persistedId = saved.Id;

            var notifs = await db.Notifications.Where(n => n.PatientId == ownerId).ToListAsync();
            notifs.Should().ContainSingle();
            notifs[0].Payload.Should().Contain("referralLetter");
        });

        using (var scope = h.Provider.CreateScope())
        {
            var syncHandler = ActivatorUtilities.CreateInstance<GetSyncChangesQueryHandler>(scope.ServiceProvider);
            var changes = await syncHandler.Handle(new GetSyncChangesQuery(ownerId, null, 200), CancellationToken.None);
            changes.ReferralLetters.Should().NotBeNull();
            var dto = changes.ReferralLetters!.Should().ContainSingle().Subject;
            dto.Id.Should().Be(persistedId);
            dto.ReferralNumber.Should().Be("REF-2026-0042");
            dto.ReferredToFacility.Should().Be("Philippine Heart Center");

            var pdfHandler = new GetPatientDocumentPdfQueryHandler(
                scope.ServiceProvider.GetRequiredService<ClinicEz.Patient.Domain.Interfaces.IPatientDocumentRepository>(),
                scope.ServiceProvider.GetRequiredService<ClinicEz.Patient.Domain.Interfaces.IPatientRepository>(),
                new PatientDocumentPdfGenerator());

            var pdf = await pdfHandler.Handle(
                new GetPatientDocumentPdfQuery(ownerId, PatientDocumentPdfKind.ReferralLetter, persistedId),
                CancellationToken.None);
            pdf.ContentType.Should().Be("application/pdf");
            pdf.FileName.Should().Be("ReferralLetter-REF-2026-0042.pdf");
            var bytes = await ReadAllBytesAsync(pdf.Stream);
            Encoding.ASCII.GetString(bytes, 0, 5).Should().Be("%PDF-");

            Func<Task> foreignCall = () => pdfHandler.Handle(
                new GetPatientDocumentPdfQuery(otherId, PatientDocumentPdfKind.ReferralLetter, persistedId),
                CancellationToken.None);
            await foreignCall.Should().ThrowAsync<NotFoundException>();
        }
    }
}
