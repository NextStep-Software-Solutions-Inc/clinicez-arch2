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

    [Fact]
    public async Task PublishAsync_EncodesOfficialPdfBytes_WithinMaxCeiling()
    {
        var clinicContext = NSubstitute.Substitute.For<IClinicContext>();
        var clinicId = Guid.NewGuid();
        var tenantId = "tenant-pdf-encode";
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

        var pdfBytes = "%PDF-1.4\nofficial-clinic-prescription-bytes"u8.ToArray();
        var rxId = Guid.NewGuid();

        var sent = await publisher.PublishAsync(new PatientDocumentDraft(
            clinicId,
            localPatientId,
            rxId,
            PatientDocumentKind.Prescription,
            "Prescription RX-100",
            DateTime.UtcNow,
            Status: "Issued",
            OfficialPdfBytes: pdfBytes,
            OfficialPdfFileName: "Prescription-RX-100.pdf",
            OfficialPdfContentType: "application/pdf"), CancellationToken.None);

        sent.Should().BeTrue();
        await db.SaveChangesAsync();

        var row = await db.InteropOutbox.SingleAsync(o => o.Type == InteropTypes.PatientDocumentIssued);
        var docPayload = InteropEnvelope.FromJson(row.EnvelopeJson).GetPayload<PatientDocumentIssuedPayload>();
        docPayload.OfficialPdfBase64.Should().Be(Convert.ToBase64String(pdfBytes));
        docPayload.OfficialPdfFileName.Should().Be("Prescription-RX-100.pdf");
        docPayload.OfficialPdfContentType.Should().Be("application/pdf");
    }

    [Fact]
    public async Task PublishAsync_OmitsOfficialPdfBytes_WhenExceedingMaxCeiling()
    {
        var clinicContext = NSubstitute.Substitute.For<IClinicContext>();
        var clinicId = Guid.NewGuid();
        var tenantId = "tenant-pdf-ceiling";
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

        var oversized = new byte[PatientDocumentPublisher.MaxOfficialPdfRawBytes + 1];
        "%PDF-"u8.CopyTo(oversized);

        var sent = await publisher.PublishAsync(new PatientDocumentDraft(
            clinicId,
            localPatientId,
            Guid.NewGuid(),
            PatientDocumentKind.Prescription,
            "Prescription Oversized",
            DateTime.UtcNow,
            Status: "Issued",
            OfficialPdfBytes: oversized,
            OfficialPdfFileName: "Prescription-Big.pdf",
            OfficialPdfContentType: "application/pdf"), CancellationToken.None);

        sent.Should().BeTrue();
        await db.SaveChangesAsync();

        var row = await db.InteropOutbox.SingleAsync(o => o.Type == InteropTypes.PatientDocumentIssued);
        var docPayload = InteropEnvelope.FromJson(row.EnvelopeJson).GetPayload<PatientDocumentIssuedPayload>();
        docPayload.OfficialPdfBase64.Should().BeNull();
        docPayload.OfficialPdfFileName.Should().BeNull();
        docPayload.OfficialPdfContentType.Should().BeNull();
    }
}
