using System.Text;
using System.Text.Json;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Documents;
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
using NSubstitute;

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

    private static Dictionary<string, byte[]> WireInMemoryStorage(IStorageService storage)
    {
        var blobs = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        storage.SaveEncryptedAsync(Arg.Any<string>(), Arg.Any<byte[]>(), Arg.Any<CancellationToken>())
            .Returns(call =>
            {
                var key = call.ArgAt<string>(0);
                blobs[key] = call.ArgAt<byte[]>(1).ToArray();
                return key;
            });
        storage.OpenReadStreamAsync(Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(call =>
            {
                var key = call.ArgAt<string>(0);
                if (!blobs.TryGetValue(key, out var bytes))
                    throw new FileNotFoundException($"Blob '{key}' was not found.", key);
                return Task.FromResult<Stream>(new MemoryStream(bytes, writable: false));
            });
        return blobs;
    }

    private static InteropMessageContext FacilityContext(Guid clinicId, Guid patientId, Guid messageId) =>
        new(InteropEnvelope.Create(
            InteropTypes.PatientDocumentIssued,
            Party.ForFacility(PatientInteropHarness.TenantA, clinicId.ToString(), FacilityType.Clinic),
            Party.ForPatient(patientId.ToString()),
            messageId,
            new { }));

    [Fact]
    public async Task HandleAsync_And_QueryHandler_EncryptAndStreamOfficialPdfVerbatim_ForAllFiveDocumentKinds()
    {
        using var h = new PatientInteropHarness();
        var blobs = WireInMemoryStorage(h.Storage);
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var issuedAt = new DateTime(2026, 12, 9, 3, 6, 0, DateTimeKind.Utc);

        await h.WithDbAsync(async db =>
        {
            db.Patients.Add(new Patient
            {
                Id = patientId,
                ClerkUserId = $"clerk_{patientId:N}",
                ClinicEzId = "CE-398001",
                FirstName = "Maria",
                LastName = "Santos",
                DateOfBirth = new DateOnly(1992, 4, 15),
                Sex = SexType.Female,
            });
            await db.SaveChangesAsync();
        });

        var rxId = Guid.NewGuid();
        var reqId = Guid.NewGuid();
        var certId = Guid.NewGuid();
        var refId = Guid.NewGuid();
        var extReportId = Guid.NewGuid();

        var rxBytes = "%PDF-1.4\nofficial-clinic-rx-398"u8.ToArray();
        var reqBytes = "%PDF-1.4\nofficial-clinic-lab-req-398"u8.ToArray();
        var certBytes = "%PDF-1.4\nofficial-clinic-medcert-398"u8.ToArray();
        var refBytes = "%PDF-1.4\nofficial-clinic-referral-398"u8.ToArray();
        var extResultBytes = "%PDF-1.4\nexternal-lab-upload-398"u8.ToArray();

        var payloads = new PatientDocumentIssuedPayload[]
        {
            new()
            {
                DocumentId = rxId,
                Kind = PatientDocumentKind.Prescription,
                PatientId = patientId,
                IssuerTenantId = PatientInteropHarness.TenantA,
                IssuerFacilityId = clinicId.ToString(),
                IssuerFacilityType = FacilityType.Clinic,
                IssuerName = "Metro Health Clinic",
                Title = "Prescription RX-398",
                IssuedAtUtc = issuedAt,
                OfficialPdfBase64 = Convert.ToBase64String(rxBytes),
                OfficialPdfFileName = "Prescription-RX-398.pdf",
                OfficialPdfContentType = "application/pdf",
                Body = JsonSerializer.SerializeToElement(new PrescriptionIssuedEvent
                {
                    PrescriptionId = rxId,
                    PrescriptionNumber = "RX-398",
                    TenantId = PatientInteropHarness.TenantA,
                    OrderingFacilityId = clinicId.ToString(),
                    OrderingFacilityName = "Metro Health Clinic",
                    PrescriberDoctor = new PrescriberDoctorDto { DoctorId = "doc-1", DoctorName = "Dr. Ana Cruz", PrcLicenseNumber = "0123456" },
                    Patient = new PrescriptionPatientDto { PatientId = patientId, FullName = "Maria Santos", DateOfBirth = "1992-04-15", Age = 34, Gender = "Female" },
                    Items = [new PrescriptionItemDto { GenericName = "Amoxicillin", Dosage = "500mg", Form = "Capsule", Sig = "TID x 7d", Quantity = 21 }],
                    IssuedAt = issuedAt,
                }, InteropJson.Options),
            },
            new()
            {
                DocumentId = reqId,
                Kind = PatientDocumentKind.LabRequest,
                PatientId = patientId,
                IssuerTenantId = PatientInteropHarness.TenantA,
                IssuerFacilityId = clinicId.ToString(),
                IssuerFacilityType = FacilityType.Clinic,
                IssuerName = "Metro Health Clinic",
                Title = "CBC Requisition",
                IssuedAtUtc = issuedAt,
                OfficialPdfBase64 = Convert.ToBase64String(reqBytes),
                OfficialPdfFileName = "LabRequest-ACC-398.pdf",
                OfficialPdfContentType = "application/pdf",
                Body = JsonSerializer.SerializeToElement(new LabRequisitionIssuedEvent
                {
                    RequisitionId = reqId,
                    AccessionNumber = "ACC-398",
                    TenantId = PatientInteropHarness.TenantA,
                    OrderingFacilityId = clinicId.ToString(),
                    OrderingFacilityName = "Metro Health Clinic",
                    OrderingDoctor = new OrderingDoctorDto { DoctorId = "doc-1", DoctorName = "Dr. Ana Cruz", PrcLicenseNumber = "0123456" },
                    Patient = new RequisitionPatientDto { PatientId = patientId, FullName = "Maria Santos", DateOfBirth = "1992-04-15", Age = 34, Gender = "Female" },
                    Items = [new RequisitionItemDto { ItemCode = "CBC", ItemName = "Complete Blood Count", Category = "Hematology" }],
                    IssuedAt = issuedAt,
                }, InteropJson.Options),
            },
            new()
            {
                DocumentId = certId,
                Kind = PatientDocumentKind.MedicalCertificate,
                PatientId = patientId,
                IssuerTenantId = PatientInteropHarness.TenantA,
                IssuerFacilityId = clinicId.ToString(),
                IssuerFacilityType = FacilityType.Clinic,
                IssuerName = "Metro Health Clinic",
                Title = "Medical Certificate MC-398",
                IssuedAtUtc = issuedAt,
                OfficialPdfBase64 = Convert.ToBase64String(certBytes),
                OfficialPdfFileName = "MedicalCertificate-MC-398.pdf",
                OfficialPdfContentType = "application/pdf",
                Body = JsonSerializer.SerializeToElement(new MedicalCertificateIssuedPayload
                {
                    CertificateId = certId,
                    CertificateNumber = "MC-398",
                    PatientId = patientId,
                    PatientName = "Maria Santos",
                    IssuerTenantId = PatientInteropHarness.TenantA,
                    IssuerFacilityId = clinicId.ToString(),
                    IssuerName = "Metro Health Clinic",
                    DoctorName = "Dr. Ana Cruz",
                    DoctorPrcLicense = "0123456",
                    Purpose = "Sick Leave",
                    IssuedAtUtc = issuedAt,
                }, InteropJson.Options),
            },
            new()
            {
                DocumentId = refId,
                Kind = PatientDocumentKind.ReferralLetter,
                PatientId = patientId,
                IssuerTenantId = PatientInteropHarness.TenantA,
                IssuerFacilityId = clinicId.ToString(),
                IssuerFacilityType = FacilityType.Clinic,
                IssuerName = "Metro Health Clinic",
                Title = "Referral Letter REF-398",
                IssuedAtUtc = issuedAt,
                OfficialPdfBase64 = Convert.ToBase64String(refBytes),
                OfficialPdfFileName = "ReferralLetter-REF-398.pdf",
                OfficialPdfContentType = "application/pdf",
                Body = JsonSerializer.SerializeToElement(new ReferralLetterIssuedPayload
                {
                    ReferralId = refId,
                    ReferralNumber = "REF-398",
                    PatientId = patientId,
                    PatientName = "Maria Santos",
                    IssuerTenantId = PatientInteropHarness.TenantA,
                    IssuerFacilityId = clinicId.ToString(),
                    IssuerName = "Metro Health Clinic",
                    ReferringDoctorName = "Dr. Ana Cruz",
                    ReferredToFacility = "National Kidney Institute",
                    ReasonForReferral = "Nephrology evaluation",
                    ReferralDate = issuedAt,
                    IssuedAtUtc = issuedAt,
                }, InteropJson.Options),
            },
            new()
            {
                DocumentId = extReportId,
                Kind = PatientDocumentKind.LabResult,
                PatientId = patientId,
                IssuerTenantId = PatientInteropHarness.TenantA,
                IssuerFacilityId = clinicId.ToString(),
                IssuerFacilityType = FacilityType.Clinic,
                IssuerName = "Metro Health Clinic",
                Title = "Uploaded Urinalysis Report",
                Source = ResultSource.ExternalLab,
                Verification = VerificationState.Verified,
                IssuedAtUtc = issuedAt,
                OfficialPdfBase64 = Convert.ToBase64String(extResultBytes),
                OfficialPdfFileName = "urinalysis-upload.pdf",
                OfficialPdfContentType = "application/pdf",
                Body = JsonSerializer.SerializeToElement(new
                {
                    requisitionId = reqId,
                    orderNumber = "ORD-398",
                    source = ResultSource.ExternalLab,
                    verification = VerificationState.Verified,
                    externalLabName = "Hi-Precision Diagnostics",
                    fileName = "urinalysis-upload.pdf",
                    contentType = "application/pdf",
                    submittedAtUtc = issuedAt,
                    reviewedByName = "Dr. Ana Cruz",
                    reviewedAtUtc = issuedAt,
                    reviewRemarks = "Normal urinalysis",
                }, InteropJson.Options),
            },
        };

        using (var scope = h.Provider.CreateScope())
        {
            var interopHandler = ActivatorUtilities.CreateInstance<PatientDocumentIssuedInteropHandler>(scope.ServiceProvider);
            foreach (var payload in payloads)
            {
                await interopHandler.HandleAsync(payload, FacilityContext(clinicId, patientId, payload.DocumentId), CancellationToken.None);
            }
        }

        blobs.Should().HaveCount(5);
        blobs.Keys.Should().OnlyContain(k => k.EndsWith(".cez", StringComparison.Ordinal));

        using (var scope = h.Provider.CreateScope())
        {
            var queryHandler = new GetPatientDocumentPdfQueryHandler(
                scope.ServiceProvider.GetRequiredService<ClinicEz.Patient.Domain.Interfaces.IPatientDocumentRepository>(),
                scope.ServiceProvider.GetRequiredService<ClinicEz.Patient.Domain.Interfaces.IPatientRepository>(),
                new PatientDocumentPdfGenerator(),
                h.Storage,
                scope.ServiceProvider.GetRequiredService<IPatientEncryptionService>());

            foreach (var (kind, docId, expectedBytes, expectedName) in new[]
                     {
                         (PatientDocumentPdfKind.Prescription, rxId, rxBytes, "Prescription-RX-398.pdf"),
                         (PatientDocumentPdfKind.LabRequest, reqId, reqBytes, "LabRequest-ACC-398.pdf"),
                         (PatientDocumentPdfKind.MedicalCertificate, certId, certBytes, "MedicalCertificate-MC-398.pdf"),
                         (PatientDocumentPdfKind.ReferralLetter, refId, refBytes, "ReferralLetter-REF-398.pdf"),
                         (PatientDocumentPdfKind.LabResult, extReportId, extResultBytes, "urinalysis-upload.pdf"),
                     })
            {
                var res = await queryHandler.Handle(new GetPatientDocumentPdfQuery(patientId, kind, docId), CancellationToken.None);
                res.ContentType.Should().Be("application/pdf");
                res.FileName.Should().Be(expectedName);
                var actual = await ReadAllBytesAsync(res.Stream);
                actual.Should().Equal(expectedBytes);
            }
        }
    }

    [Fact]
    public async Task HandleAsync_DropsMalformedOfficialPdfPayloads_WithoutRejectingStructuredDocument()
    {
        using var h = new PatientInteropHarness();
        var blobs = WireInMemoryStorage(h.Storage);
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var issuedAt = new DateTime(2026, 12, 9, 3, 6, 0, DateTimeKind.Utc); // 11:06 AM PHT

        await h.WithDbAsync(async db =>
        {
            db.Patients.Add(new Patient
            {
                Id = patientId,
                ClerkUserId = $"clerk_{patientId:N}",
                FirstName = "Carlos",
                LastName = "Mendoza",
            });
            await db.SaveChangesAsync();
        });

        var baseBody = JsonSerializer.SerializeToElement(new PrescriptionIssuedEvent
        {
            PrescriptionId = Guid.Empty,
            PrescriptionNumber = "RX-BAD-1",
            TenantId = PatientInteropHarness.TenantA,
            OrderingFacilityId = clinicId.ToString(),
            OrderingFacilityName = "Metro Health Clinic",
            PrescriberDoctor = new PrescriberDoctorDto { DoctorId = "doc-1", DoctorName = "Dr. Ana Cruz", PrcLicenseNumber = "0123456" },
            Patient = new PrescriptionPatientDto { PatientId = patientId, FullName = "Carlos Mendoza", DateOfBirth = "1990-01-01", Age = 36, Gender = "Male" },
            Items = [new PrescriptionItemDto { GenericName = "Paracetamol", Dosage = "500mg", Form = "Tablet", Sig = "PRN", Quantity = 10 }],
            IssuedAt = issuedAt,
        }, InteropJson.Options);

        var rxIds = new List<Guid>();
        using (var scope = h.Provider.CreateScope())
        {
            var interopHandler = ActivatorUtilities.CreateInstance<PatientDocumentIssuedInteropHandler>(scope.ServiceProvider);
            var cases = new (string Base64, string ContentType)[]
            {
                ("not-valid-base64!!!", "application/pdf"),
                (Convert.ToBase64String("MZ-EXE"u8.ToArray()), "application/x-msdownload"),
                (new string('A', (int)(PatientFileLimits.MaxFileBytes / 3 * 4) + 16), "application/pdf"),
                (Convert.ToBase64String("NOT-A-PDF-MAGIC"u8.ToArray()), "application/pdf"),
            };

            foreach (var (base64, contentType) in cases)
            {
                var docId = Guid.NewGuid();
                rxIds.Add(docId);
                var body = JsonSerializer.SerializeToElement(
                    baseBody.Deserialize<PrescriptionIssuedEvent>(InteropJson.Options)! with { PrescriptionId = docId },
                    InteropJson.Options);

                var payload = new PatientDocumentIssuedPayload
                {
                    DocumentId = docId,
                    Kind = PatientDocumentKind.Prescription,
                    PatientId = patientId,
                    IssuerTenantId = PatientInteropHarness.TenantA,
                    IssuerFacilityId = clinicId.ToString(),
                    IssuerFacilityType = FacilityType.Clinic,
                    IssuerName = "Metro Health Clinic",
                    Title = "Prescription",
                    IssuedAtUtc = issuedAt,
                    OfficialPdfBase64 = base64,
                    OfficialPdfFileName = "bad.pdf",
                    OfficialPdfContentType = contentType,
                    Body = body,
                };

                await interopHandler.HandleAsync(payload, FacilityContext(clinicId, patientId, docId), CancellationToken.None);
            }
        }

        blobs.Should().BeEmpty();
        await h.WithDbAsync(async db =>
        {
            var docs = await db.PrescriptionDocuments.Where(d => rxIds.Contains(d.PrescriptionId)).ToListAsync();
            docs.Should().HaveCount(4);
            docs.Should().OnlyContain(d => d.HasDetails && d.FileStorageKey == null);
        });

        // Legacy fallback uses PHT (Asia/Manila) instead of UTC
        using (var scope = h.Provider.CreateScope())
        {
            var queryHandler = new GetPatientDocumentPdfQueryHandler(
                scope.ServiceProvider.GetRequiredService<ClinicEz.Patient.Domain.Interfaces.IPatientDocumentRepository>(),
                scope.ServiceProvider.GetRequiredService<ClinicEz.Patient.Domain.Interfaces.IPatientRepository>(),
                new PatientDocumentPdfGenerator(),
                h.Storage,
                scope.ServiceProvider.GetRequiredService<IPatientEncryptionService>());

            var res = await queryHandler.Handle(new GetPatientDocumentPdfQuery(patientId, PatientDocumentPdfKind.Prescription, rxIds[0]), CancellationToken.None);
            var pdfBytes = await ReadAllBytesAsync(res.Stream);
            var decoded = DecodeQuestPdfText(pdfBytes);
            decoded.Should().Contain("11:06AMPHT").And.NotContain("UTC");
        }
    }

    [Fact]
    public async Task QueryHandler_FallsBackToGenerator_WhenStoredBlobIsMissing()
    {
        using var h = new PatientInteropHarness();
        WireInMemoryStorage(h.Storage);
        var ownerId = Guid.NewGuid();
        var certId = Guid.NewGuid();

        await h.WithDbAsync(async db =>
        {
            db.Patients.Add(new Patient
            {
                Id = ownerId,
                ClerkUserId = $"clerk_{ownerId:N}",
                FirstName = "Elena",
                LastName = "Reyes",
            });
            db.MedicalCertificates.Add(new MedicalCertificate
            {
                Id = certId,
                PatientId = ownerId,
                CertificateId = certId,
                CertificateNumber = "MC-MISSING-BLOB",
                IssuerTenantId = PatientInteropHarness.TenantA,
                IssuerFacilityId = Guid.NewGuid().ToString(),
                IssuerName = "Metro Health Clinic",
                DoctorName = "Dr. Ana Cruz",
                DoctorPrcLicense = "0123456",
                Purpose = "Medical Leave",
                Diagnosis = "Viral Fever",
                IssuedAt = new DateTime(2026, 12, 9, 3, 6, 0, DateTimeKind.Utc),
                FileStorageKey = $"patients/{ownerId}/medical-certificates/{certId}.cez",
                WrappedKeyJson = "{}",
            });
            await db.SaveChangesAsync();
        });

        using var scope = h.Provider.CreateScope();
        var queryHandler = new GetPatientDocumentPdfQueryHandler(
            scope.ServiceProvider.GetRequiredService<ClinicEz.Patient.Domain.Interfaces.IPatientDocumentRepository>(),
            scope.ServiceProvider.GetRequiredService<ClinicEz.Patient.Domain.Interfaces.IPatientRepository>(),
            new PatientDocumentPdfGenerator(),
            h.Storage,
            scope.ServiceProvider.GetRequiredService<IPatientEncryptionService>());

        var res = await queryHandler.Handle(new GetPatientDocumentPdfQuery(ownerId, PatientDocumentPdfKind.MedicalCertificate, certId), CancellationToken.None);
        var bytes = await ReadAllBytesAsync(res.Stream);
        Encoding.ASCII.GetString(bytes, 0, 5).Should().Be("%PDF-");
        DecodeQuestPdfText(bytes).Should().Contain("11:06AMPHT");
    }

    private static string DecodeQuestPdfText(byte[] pdfBytes)
    {
        var span = pdfBytes.AsSpan();
        var streamToken = "stream"u8;
        var endStreamToken = "endstream"u8;
        var decompressedStreams = new List<string>();
        int pos = 0;
        while (pos < pdfBytes.Length)
        {
            var streamIdx = span.Slice(pos).IndexOf(streamToken);
            if (streamIdx < 0) break;
            int streamStart = pos + streamIdx + streamToken.Length;
            if (streamStart < pdfBytes.Length && pdfBytes[streamStart] == '\r') streamStart++;
            if (streamStart < pdfBytes.Length && pdfBytes[streamStart] == '\n') streamStart++;
            var endIdx = span.Slice(streamStart).IndexOf(endStreamToken);
            if (endIdx < 0) break;
            int streamLength = endIdx;
            if (streamLength > 0 && pdfBytes[streamStart + streamLength - 1] == '\n')
            {
                streamLength--;
                if (streamLength > 0 && pdfBytes[streamStart + streamLength - 1] == '\r') streamLength--;
            }
            else if (streamLength > 0 && pdfBytes[streamStart + streamLength - 1] == '\r')
            {
                streamLength--;
            }
            try
            {
                using var mem = new MemoryStream(pdfBytes, streamStart, streamLength);
                using var zlib = new System.IO.Compression.ZLibStream(mem, System.IO.Compression.CompressionMode.Decompress);
                using var reader = new StreamReader(zlib, Encoding.UTF8);
                decompressedStreams.Add(reader.ReadToEnd());
            }
            catch
            {
                if (endIdx > 6)
                {
                    try
                    {
                        using var deflateMem = new MemoryStream(pdfBytes, streamStart + 2, endIdx - 2);
                        using var deflate = new System.IO.Compression.DeflateStream(deflateMem, System.IO.Compression.CompressionMode.Decompress);
                        using var reader = new StreamReader(deflate, Encoding.UTF8);
                        decompressedStreams.Add(reader.ReadToEnd());
                    }
                    catch { }
                }
            }
            pos = streamStart + endIdx + endStreamToken.Length;
        }
        var cmaps = new List<Dictionary<string, string>>();
        foreach (var stream in decompressedStreams)
        {
            if (!stream.Contains("begincmap", StringComparison.Ordinal)) continue;
            var cmap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            int bfCharIdx = 0;
            while ((bfCharIdx = stream.IndexOf("beginbfchar", bfCharIdx, StringComparison.Ordinal)) >= 0)
            {
                int endBfChar = stream.IndexOf("endbfchar", bfCharIdx, StringComparison.Ordinal);
                if (endBfChar < 0) break;
                foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(stream[bfCharIdx..endBfChar], @"<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]+)>"))
                {
                    var dstSb = new StringBuilder();
                    for (int i = 0; i + 4 <= m.Groups[2].Value.Length; i += 4)
                    {
                        if (int.TryParse(m.Groups[2].Value.Substring(i, 4), System.Globalization.NumberStyles.HexNumber, null, out int cp))
                            dstSb.Append((char)cp);
                    }
                    cmap[m.Groups[1].Value] = dstSb.ToString();
                }
                bfCharIdx = endBfChar + 9;
            }
            int bfRangeIdx = 0;
            while ((bfRangeIdx = stream.IndexOf("beginbfrange", bfRangeIdx, StringComparison.Ordinal)) >= 0)
            {
                int endBfRange = stream.IndexOf("endbfrange", bfRangeIdx, StringComparison.Ordinal);
                if (endBfRange < 0) break;
                foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(stream[bfRangeIdx..endBfRange], @"<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]{4})>"))
                {
                    if (int.TryParse(m.Groups[1].Value, System.Globalization.NumberStyles.HexNumber, null, out int startSrc) &&
                        int.TryParse(m.Groups[2].Value, System.Globalization.NumberStyles.HexNumber, null, out int endSrc) &&
                        int.TryParse(m.Groups[3].Value, System.Globalization.NumberStyles.HexNumber, null, out int startDst))
                    {
                        for (int s = startSrc, d = startDst; s <= endSrc; s++, d++)
                            cmap[s.ToString("X4")] = ((char)d).ToString();
                    }
                }
                bfRangeIdx = endBfRange + 10;
            }
            if (cmap.Count > 0) cmaps.Add(cmap);
        }
        var sb = new StringBuilder();
        foreach (var stream in decompressedStreams)
        {
            if (stream.Contains("begincmap", StringComparison.Ordinal)) continue;
            var hexMatches = System.Text.RegularExpressions.Regex.Matches(stream, @"<([0-9A-Fa-f]{4,})>");
            foreach (var cmap in cmaps)
            {
                foreach (System.Text.RegularExpressions.Match m in hexMatches)
                {
                    for (int i = 0; i + 4 <= m.Groups[1].Value.Length; i += 4)
                    {
                        if (cmap.TryGetValue(m.Groups[1].Value.Substring(i, 4), out var ch) && ch.Length > 0 && ch[0] != (char)0)
                            sb.Append(ch);
                    }
                    sb.Append(' ');
                }
                sb.AppendLine();
            }
        }
        var raw = sb.ToString();
        var collapsed = System.Text.RegularExpressions.Regex.Replace(raw, @"(?<=[A-Za-z#:(-]) (?=[A-Za-z0-9#):,.%/-])|(?<=\d) (?=[\d#):,.%/-])", "");
        var normalized = System.Text.RegularExpressions.Regex.Replace(collapsed, @"\s+", " ");
        var spaceless = System.Text.RegularExpressions.Regex.Replace(raw, @"\s+", "");
        return normalized + "\n" + spaceless;
    }
}
