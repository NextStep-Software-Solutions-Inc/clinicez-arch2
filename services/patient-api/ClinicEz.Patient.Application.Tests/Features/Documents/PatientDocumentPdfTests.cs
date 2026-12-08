using System.Text;
using System.Text.Json;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Documents.Interop;
using ClinicEz.Patient.Application.Features.Documents.Queries;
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

public sealed class PatientDocumentPdfTests
{
    private static async Task<byte[]> ReadAllBytesAsync(Stream stream)
    {
        using var ms = new MemoryStream();
        await stream.CopyToAsync(ms);
        return ms.ToArray();
    }

    [Fact]
    public async Task GetPatientDocumentPdfQuery_GeneratesValidPdfWithDescriptiveFilenames_AndEnforcesOwnership()
    {
        using var h = new PatientInteropHarness();
        var ownerId = Guid.NewGuid();
        var otherId = Guid.NewGuid();
        var rxId = Guid.NewGuid();
        var slipId = Guid.NewGuid();
        var certId = Guid.NewGuid();
        var reportId = Guid.NewGuid();

        await h.WithDbAsync(async db =>
        {
            db.Patients.Add(new Patient
            {
                Id = ownerId,
                ClerkUserId = $"clerk_{ownerId:N}",
                ClinicEzId = "CE-377001",
                FirstName = "Maria",
                LastName = "Santos",
                DateOfBirth = new DateOnly(1992, 4, 15),
                Sex = SexType.Female,
            });
            db.PrescriptionDocuments.Add(new PrescriptionDocument
            {
                Id = rxId,
                PatientId = ownerId,
                PrescriptionId = rxId,
                PrescriptionNumber = "RX-2026-0042",
                OrderingTenantId = "tenant-a",
                OrderingFacilityId = Guid.NewGuid().ToString(),
                OrderingFacilityName = "Metro Health Clinic",
                PrescriberName = "Dr. Jose Rizal",
                PrescriberPrcLicense = "0123456",
                Diagnosis = "Acute Sinusitis",
                Instructions = "Take after meals",
                ClaimToken = "CLAIM-RX-1",
                VerificationUrl = "https://portal.clinicez.ph/verify?ref=RX-2026-0042",
                IssuedAt = DateTime.UtcNow,
                HasDetails = true,
                Lines =
                [
                    new Prescription
                    {
                        PrescriptionDocumentId = rxId,
                        PatientId = ownerId,
                        ClinicId = Guid.NewGuid(),
                        MedicationName = "Amoxicillin",
                        GenericName = "Amoxicillin",
                        Dosage = "500mg",
                        Form = "Capsule",
                        Frequency = "TID x 7 days",
                        Quantity = 21,
                        IssuedAt = DateTime.UtcNow,
                    }
                ]
            });
            db.LabRequestSlips.Add(new LabRequestSlip
            {
                Id = slipId,
                PatientId = ownerId,
                RequisitionId = slipId,
                OrderingTenantId = "tenant-a",
                OrderingFacilityId = Guid.NewGuid().ToString(),
                OrderingFacilityName = "Metro Health Clinic",
                AccessionNumber = "ACC-2026-991",
                Title = "CBC & Urinalysis",
                Urgency = "Routine",
                Reason = "Rule out UTI",
                ItemsJson = "[{\"code\":\"CBC\",\"name\":\"Complete Blood Count\",\"category\":\"Hematology\"}]",
                IssuedAt = DateTime.UtcNow,
                HasDetails = true,
            });
            db.MedicalCertificates.Add(new MedicalCertificate
            {
                Id = certId,
                PatientId = ownerId,
                CertificateId = certId,
                CertificateNumber = "MC-2026-0077",
                IssuerTenantId = "tenant-a",
                IssuerFacilityId = Guid.NewGuid().ToString(),
                IssuerName = "Metro Health Clinic",
                DoctorName = "Dr. Jose Rizal",
                DoctorPrcLicense = "0123456",
                Purpose = "Employment Clearance",
                Diagnosis = "Fit to Work",
                RestDays = 2,
                ValidFrom = DateTime.UtcNow.Date,
                ValidTo = DateTime.UtcNow.Date.AddDays(1),
                VerificationUrl = "https://portal.clinicez.ph/verify?ref=MC-2026-0077",
                IssuedAt = DateTime.UtcNow,
            });
            db.LabResultReports.Add(new LabResultReport
            {
                Id = reportId,
                PatientId = ownerId,
                ReportId = reportId,
                LaboratoryName = "Metro Diagnostics",
                Title = "Lipid Profile",
                Impression = "Within desirable limits",
                Source = ResultProvenance.ClinicEzLab,
                Verification = ResultVerification.Verified,
                ReviewedByName = "Dr. Jose Rizal",
                ResultedAt = DateTime.UtcNow,
                Observations =
                [
                    new LabResult
                    {
                        PatientId = ownerId,
                        ClinicId = Guid.NewGuid(),
                        LabResultReportId = reportId,
                        TestName = "Total Cholesterol",
                        Category = LabResultCategory.Other,
                        Result = "175",
                        Unit = "mg/dL",
                        ReferenceRange = "< 200",
                        Panel = "Lipid Panel",
                        Flag = "N",
                        Status = LabResultStatus.Final,
                        ResultedAt = DateTime.UtcNow,
                    }
                ]
            });
            await db.SaveChangesAsync();
        });

        using var scope = h.Provider.CreateScope();
        var pdfGen = new PatientDocumentPdfGenerator();
        var handler = new GetPatientDocumentPdfQueryHandler(
            scope.ServiceProvider.GetRequiredService<ClinicEz.Patient.Domain.Interfaces.IPatientDocumentRepository>(),
            scope.ServiceProvider.GetRequiredService<ClinicEz.Patient.Domain.Interfaces.IPatientRepository>(),
            pdfGen);

        foreach (var (kind, docId, expectedPrefix) in new[]
                 {
                     (PatientDocumentPdfKind.Prescription, rxId, "Prescription-RX-2026-0042.pdf"),
                     (PatientDocumentPdfKind.LabRequest, slipId, "LabRequest-ACC-2026-991.pdf"),
                     (PatientDocumentPdfKind.MedicalCertificate, certId, "MedicalCertificate-MC-2026-0077.pdf"),
                     (PatientDocumentPdfKind.LabResult, reportId, "LabResult-Lipid-Profile.pdf"),
                 })
        {
            var res = await handler.Handle(new GetPatientDocumentPdfQuery(ownerId, kind, docId), CancellationToken.None);
            res.ContentType.Should().Be("application/pdf");
            res.FileName.Should().Be(expectedPrefix);
            var bytes = await ReadAllBytesAsync(res.Stream);
            Encoding.ASCII.GetString(bytes, 0, 5).Should().Be("%PDF-");

            Func<Task> foreignCall = () => handler.Handle(new GetPatientDocumentPdfQuery(otherId, kind, docId), CancellationToken.None);
            await foreignCall.Should().ThrowAsync<NotFoundException>();
        }
    }

    [Fact]
    public async Task ApplyLabRequestAsync_PopulatesSlipReasonFromProvisionalDiagnosisAndFastingInstructions()
    {
        using var h = new PatientInteropHarness();
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var reqId = Guid.NewGuid();

        await h.WithDbAsync(async db =>
        {
            db.Patients.Add(new Patient
            {
                Id = patientId,
                ClerkUserId = $"clerk_{patientId:N}",
                FirstName = "Juan",
                LastName = "Dela Cruz",
            });
            await db.SaveChangesAsync();
        });

        var evt = new LabRequisitionIssuedEvent
        {
            RequisitionId = reqId,
            AccessionNumber = "ACC-377-1",
            OrderingFacilityId = clinicId.ToString(),
            OrderingFacilityName = "Central Clinic",
            TenantId = PatientInteropHarness.TenantA,
            OrderingDoctor = new OrderingDoctorDto
            {
                DoctorId = Guid.NewGuid().ToString(),
                DoctorName = "Dr. Ana",
                PrcLicenseNumber = "0099887",
            },
            Patient = new RequisitionPatientDto
            {
                PatientId = patientId,
                FullName = "Juan Dela Cruz",
                DateOfBirth = "1990-01-01",
                Age = 36,
                Gender = "Male",
            },
            ProvisionalDiagnosis = "Rule out dyslipidemia",
            FastingInstructions = "8-hour overnight fasting",
            Items = [new RequisitionItemDto { ItemCode = "LIPID", ItemName = "Lipid Panel", Category = "Chemistry" }],
            IssuedAt = DateTime.UtcNow,
        };

        var payload = new PatientDocumentIssuedPayload
        {
            DocumentId = reqId,
            Kind = PatientDocumentKind.LabRequest,
            PatientId = patientId,
            IssuerTenantId = PatientInteropHarness.TenantA,
            IssuerFacilityId = clinicId.ToString(),
            IssuerFacilityType = FacilityType.Clinic,
            IssuerName = "Central Clinic",
            Title = "Lipid Panel Request",
            IssuedAtUtc = DateTime.UtcNow,
            Body = JsonSerializer.SerializeToElement(evt, InteropJson.Options),
        };

        var env = InteropEnvelope.Create(
            InteropTypes.PatientDocumentIssued,
            Party.ForFacility(PatientInteropHarness.TenantA, clinicId.ToString(), FacilityType.Clinic),
            Party.ForPatient(patientId.ToString()),
            reqId,
            payload);
        var ctx = new InteropMessageContext(env);

        using (var scope = h.Provider.CreateScope())
        {
            var interopHandler = ActivatorUtilities.CreateInstance<PatientDocumentIssuedInteropHandler>(scope.ServiceProvider);
            await interopHandler.HandleAsync(payload, ctx, CancellationToken.None);
        }

        await h.WithDbAsync(async db =>
        {
            var slip = await db.LabRequestSlips.SingleAsync(s => s.RequisitionId == reqId);
            slip.Reason.Should().Contain("Rule out dyslipidemia");
            slip.Reason.Should().Contain("8-hour overnight fasting");
        });
    }
}
