using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Documents;

public sealed class PatientDocumentPublisherNormalizationTests
{
    [Fact]
    public async Task PublishAsync_NormalizesMedicalCertificateBodyPatientIdToCloudSyncPatientId()
    {
        var clinicContext = NSubstitute.Substitute.For<IClinicContext>();
        var clinicId = Guid.NewGuid();
        var tenantId = "tenant-medcert-norm";
        clinicContext.ClinicId.Returns(clinicId);
        clinicContext.TenantId.Returns(tenantId);

        var (db, _, _) = TestDbHelper.CreateTestContext(clinicContext);
        MessagingTestKit.SeedClinic(db, clinicId, tenantId);

        var localPatientId = Guid.NewGuid();
        var cloudPatientId = Guid.NewGuid();
        var patient = Phase3TestKit.NewPatient(clinicId, tenantId, cloudPatientId);
        patient.Id = localPatientId;
        db.Patients.Add(patient);
        await db.SaveChangesAsync();

        var publisher = new PatientDocumentPublisher(
            new ClinicPatientAddressResolver(db),
            new InteropPublisher(db));

        var certId = Guid.NewGuid();
        var sent = await publisher.PublishAsync(new PatientDocumentDraft(
            clinicId,
            localPatientId,
            certId,
            PatientDocumentKind.MedicalCertificate,
            "Medical certificate MC-001",
            DateTime.UtcNow,
            Status: "Issued",
            Body: new MedicalCertificateIssuedPayload
            {
                CertificateId = certId,
                CertificateNumber = "MC-001",
                PatientId = localPatientId, // clinic-local ID that previously caused PatientDocumentIssuedInteropHandler to drop the cert
                PatientName = "Maria Santos",
                IssuerTenantId = tenantId,
                IssuerFacilityId = clinicId.ToString(),
                IssuerName = "Clinic",
                DoctorName = "Dr. Ana",
                DoctorPrcLicense = "0123456",
                Purpose = "Employment",
                IssuedAtUtc = DateTime.UtcNow,
            }), CancellationToken.None);

        sent.Should().BeTrue();
        await db.SaveChangesAsync();
        var row = await db.InteropOutbox.SingleAsync(o => o.Type == InteropTypes.PatientDocumentIssued);
        var envelope = InteropEnvelope.FromJson(row.EnvelopeJson);
        var docPayload = envelope.GetPayload<PatientDocumentIssuedPayload>();
        docPayload.PatientId.Should().Be(cloudPatientId);
        var certBody = docPayload.Body!.Value.Deserialize<MedicalCertificateIssuedPayload>(InteropJson.Options);
        certBody!.PatientId.Should().Be(cloudPatientId);
    }
}
