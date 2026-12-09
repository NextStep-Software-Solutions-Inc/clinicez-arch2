using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Controllers;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Documents.Commands;
using ClinicEz.Clinic.Application.Features.Documents.DTOs;
using ClinicEz.Clinic.Application.Features.LabOrders.Queries;
using ClinicEz.Clinic.Application.Features.LabResults.Queries;
using ClinicEz.Clinic.Application.Features.Prescriptions.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging.Handlers;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Persistence.Repositories;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Documents.Configuration;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Sieve.Services;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests;

public class PatientDocumentEmailTests
{
    private const string Tenant = "tenant-doc-email";
    private readonly Guid _clinicId = Guid.NewGuid();
    private readonly Guid _staffId = Guid.NewGuid();
    private readonly IClinicContext _clinicContext = Substitute.For<IClinicContext>();

    public PatientDocumentEmailTests()
    {
        _clinicContext.TenantId.Returns(Tenant);
        _clinicContext.ClinicId.Returns(_clinicId);
        _clinicContext.StaffId.Returns(_staffId);
        _clinicContext.StaffName.Returns("Dr. Elena Cruz");
    }

    private sealed class TestFixture : IDisposable
    {
        public ApplicationDbContext Db { get; }
        public UnitOfWork UnitOfWork { get; }
        public InteropPublisher Publisher { get; }
        public PatientDocumentEmailService EmailService { get; }
        public IClinicDocumentPdfService PdfService { get; }
        public IUploadGrantService UploadGrants { get; }
        public Phase3TestKit.InMemoryFileStore LabFiles { get; }

        public ISieveProcessor Sieve { get; }

        public TestFixture(IClinicContext clinicContext, Guid clinicId)
        {
            Db = MessagingTestKit.CreateDbContext(clinicContext);
            Sieve = Substitute.For<ISieveProcessor>();
            UnitOfWork = new UnitOfWork(Db, Sieve, Substitute.For<IProductRepository>());
            Publisher = new InteropPublisher(Db);
            EmailService = new PatientDocumentEmailService(Publisher, NullLogger<PatientDocumentEmailService>.Instance);
            PdfService = Substitute.For<IClinicDocumentPdfService>();
            PdfService.GeneratePrescriptionPdf(Arg.Any<PrescriptionSlipDto>(), Arg.Any<FacilitySettings>(), Arg.Any<StaffMember?>(), Arg.Any<SignatureMode?>())
                .Returns("%PDF-1.4-RX"u8.ToArray());
            PdfService.GenerateMedicalCertificatePdf(Arg.Any<MedicalCertificate>(), Arg.Any<FacilitySettings>(), Arg.Any<Patient?>(), Arg.Any<StaffMember?>(), Arg.Any<SignatureMode?>())
                .Returns("%PDF-1.4-MC"u8.ToArray());
            PdfService.GenerateReferralLetterPdf(Arg.Any<ReferralLetter>(), Arg.Any<FacilitySettings>(), Arg.Any<Patient?>(), Arg.Any<StaffMember?>(), Arg.Any<SignatureMode?>())
                .Returns("%PDF-1.4-REF"u8.ToArray());
            PdfService.GenerateLabRequisitionSlipPdf(Arg.Any<LabOrderSlipDto>(), Arg.Any<FacilitySettings>(), Arg.Any<StaffMember?>(), Arg.Any<SignatureMode?>())
                .Returns("%PDF-1.4-LABREQ"u8.ToArray());

            UploadGrants = Substitute.For<IUploadGrantService>();
            UploadGrants.MintAsync(Arg.Any<LabOrder>(), Arg.Any<UploaderKind>(), Arg.Any<CancellationToken>())
                .Returns(new MintedUploadGrant("tok", "https://portal.clinicez.test/upload/tok", DateTime.UtcNow.AddDays(7)));

            LabFiles = new Phase3TestKit.InMemoryFileStore();

            Db.Settings.Add(new FacilitySettings
            {
                Id = Guid.NewGuid(),
                TenantId = Tenant,
                ClinicId = clinicId,
                ClinicName = "St. Jude Family Clinic",
                LetterheadContact = "Tel: (02) 8876-5432"
            });
            Db.SaveChanges();
        }

        public EmailConsultationDocumentsCommandHandler BulkHandler(IClinicContext ctx) => new(
            new Repository<ConsultationEncounter>(Db, Sieve),
            new Repository<Patient>(Db, Sieve),
            new Repository<StaffMember>(Db, Sieve),
            new Repository<FacilitySettings>(Db, Sieve),
            new Repository<MedicalCertificate>(Db, Sieve),
            new Repository<ReferralLetter>(Db, Sieve),
            new Repository<LabOrder>(Db, Sieve),
            new Repository<LabResult>(Db, Sieve),
            PdfService,
            UploadGrants,
            LabFiles,
            EmailService,
            ctx,
            UnitOfWork);

        public EmailDocumentCopyCommandHandler SingleHandler(IClinicContext ctx) => new(
            new Repository<ConsultationEncounter>(Db, Sieve),
            new Repository<MedicalCertificate>(Db, Sieve),
            new Repository<ReferralLetter>(Db, Sieve),
            new Repository<LabOrder>(Db, Sieve),
            new Repository<LabResult>(Db, Sieve),
            new Repository<Patient>(Db, Sieve),
            new Repository<StaffMember>(Db, Sieve),
            new Repository<FacilitySettings>(Db, Sieve),
            PdfService,
            UploadGrants,
            LabFiles,
            EmailService,
            ctx,
            UnitOfWork);

        public void Dispose()
        {
            Db.Database.EnsureDeleted();
            Db.Dispose();
        }
    }

    private Patient SeedPatient(ApplicationDbContext db, string? email = "maria.santos@example.com")
    {
        var patient = new Patient
        {
            Id = Guid.NewGuid(),
            TenantId = Tenant,
            ClinicId = _clinicId,
            PatientCode = $"PAT-{Guid.NewGuid():N}"[..12],
            FirstName = "Maria",
            LastName = "Santos",
            ContactNumber = "09171234567",
            Email = email,
            DateOfBirth = new DateOnly(1992, 5, 10)
        };
        db.Patients.Add(patient);
        return patient;
    }

    private ConsultationEncounter SeedEncounter(
        ApplicationDbContext db,
        Patient patient,
        bool isSigned = true,
        bool includePrescription = true,
        bool isDangerousDrug = false)
    {
        var encounter = new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = Tenant,
            ClinicId = _clinicId,
            PatientId = patient.Id,
            PatientName = $"{patient.FirstName} {patient.LastName}",
            DoctorId = _staffId,
            DoctorName = "Dr. Elena Cruz",
            Assessment = "Acute Upper Respiratory Tract Infection",
            Plan = "Supportive care",
            IsSigned = isSigned,
            SignedAt = isSigned ? DateTime.UtcNow : null,
            PrescriptionNumber = includePrescription ? "RX-20261204-0001" : null
        };

        if (includePrescription)
        {
            encounter.Prescriptions.Add(new PrescriptionItem
            {
                Id = Guid.NewGuid(),
                TenantId = Tenant,
                ClinicId = _clinicId,
                ConsultationEncounterId = encounter.Id,
                GenericName = isDangerousDrug ? "Morphine Sulfate" : "Amoxicillin",
                Dosage = isDangerousDrug ? "10mg" : "500mg",
                Form = "Capsule",
                Sig = "Take 1 capsule every 8 hours",
                Quantity = 21,
                IsDangerousDrug = isDangerousDrug
            });
        }

        db.Consultations.Add(encounter);
        return encounter;
    }

    // ----- 1. Bulk Consultation Email Command -----

    [Fact]
    public async Task BulkEmail_UnsignedEncounter_RejectedWithBadRequestAndZeroOutbox()
    {
        using var fx = new TestFixture(_clinicContext, _clinicId);
        var patient = SeedPatient(fx.Db);
        var encounter = SeedEncounter(fx.Db, patient, isSigned: false, includePrescription: true);
        await fx.Db.SaveChangesAsync();

        var act = () => fx.BulkHandler(_clinicContext).Handle(
            new EmailConsultationDocumentsCommand(encounter.Id), CancellationToken.None);

        await act.Should().ThrowAsync<BadRequestException>().WithMessage("*signed*");
        (await fx.Db.InteropOutbox.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task BulkEmail_MissingOrInvalidPatientEmail_RejectedWithBadRequest()
    {
        using var fx = new TestFixture(_clinicContext, _clinicId);
        var patient = SeedPatient(fx.Db, email: "   ");
        var encounter = SeedEncounter(fx.Db, patient, isSigned: true, includePrescription: true);
        await fx.Db.SaveChangesAsync();

        var act = () => fx.BulkHandler(_clinicContext).Handle(
            new EmailConsultationDocumentsCommand(encounter.Id), CancellationToken.None);

        await act.Should().ThrowAsync<BadRequestException>().WithMessage("*email address*");
        (await fx.Db.InteropOutbox.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task BulkEmail_ZeroGeneratedDocuments_RejectedWithBadRequest()
    {
        using var fx = new TestFixture(_clinicContext, _clinicId);
        var patient = SeedPatient(fx.Db);
        var encounter = SeedEncounter(fx.Db, patient, isSigned: true, includePrescription: false);
        await fx.Db.SaveChangesAsync();

        var act = () => fx.BulkHandler(_clinicContext).Handle(
            new EmailConsultationDocumentsCommand(encounter.Id), CancellationToken.None);

        await act.Should().ThrowAsync<BadRequestException>().WithMessage("*No signed generated documents*");
    }

    [Fact]
    public async Task BulkEmail_FullSignedEncounter_BundlesAllFiveDocTypesIntoSinglePhiMinimizedEmail()
    {
        using var fx = new TestFixture(_clinicContext, _clinicId);
        var patient = SeedPatient(fx.Db, "maria.santos@example.com");
        var encounter = SeedEncounter(fx.Db, patient, isSigned: true, includePrescription: true);

        var cert = new MedicalCertificate
        {
            Id = Guid.NewGuid(),
            TenantId = Tenant,
            ClinicId = _clinicId,
            CertificateNumber = "MC-20261204-0001",
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            ConsultationId = encounter.Id,
            DoctorId = _staffId,
            DoctorName = "Dr. Elena Cruz",
            PrcLicenseNumber = "0149281",
            IssueDate = new DateOnly(2026, 12, 4),
            Diagnosis = "Acute URTI",
            IsSigned = true,
            SignedAt = DateTime.UtcNow
        };
        fx.Db.MedicalCertificates.Add(cert);

        var referral = new ReferralLetter
        {
            Id = Guid.NewGuid(),
            TenantId = Tenant,
            ClinicId = _clinicId,
            ReferralNumber = "REF-20261204-0001",
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            ConsultationId = encounter.Id,
            ReferringDoctorId = _staffId,
            ReferringDoctorName = "Dr. Elena Cruz",
            ReferredToFacility = "Makati Medical Center",
            ReferredDepartment = "Pulmonology",
            ReferralDate = new DateOnly(2026, 12, 4),
            ReasonForReferral = "Persistent cough evaluation",
            ProvisionalDiagnosis = "Rule out asthma",
            ClinicalSummary = "3 weeks cough",
            IsSigned = true,
            SignedAt = DateTime.UtcNow
        };
        fx.Db.ReferralLetters.Add(referral);

        var labOrder = new LabOrder
        {
            Id = Guid.NewGuid(),
            TenantId = Tenant,
            ClinicId = _clinicId,
            OrderNumber = "LAB-20261204-0001",
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            ConsultationId = encounter.Id,
            OrderedByDoctorId = _staffId,
            OrderedByDoctorName = "Dr. Elena Cruz",
            IsSigned = true,
            Status = LabOrderStatus.Completed
        };
        fx.Db.LabOrders.Add(labOrder);

        var labResult = new LabResult
        {
            Id = Guid.NewGuid(),
            TenantId = Tenant,
            ClinicId = _clinicId,
            LabOrderId = labOrder.Id,
            Source = ResultSource.ClinicEzLab,
            Verification = VerificationState.Verified,
            FileName = "LabReport-LAB-20261204-0001.pdf",
            ContentType = "application/pdf"
        };
        await fx.LabFiles.StoreAsync(labResult, "%PDF-1.4-LABREPORT"u8.ToArray(), CancellationToken.None);
        fx.Db.LabResults.Add(labResult);

        await fx.Db.SaveChangesAsync();

        var response = await fx.BulkHandler(_clinicContext).Handle(
            new EmailConsultationDocumentsCommand(encounter.Id), CancellationToken.None);

        response.RecipientEmail.Should().Be("maria.santos@example.com");
        response.AttachmentCount.Should().Be(5);
        response.Documents.Select(d => d.DocumentType).Should().BeEquivalentTo(
            ["Prescription", "MedicalCertificate", "ReferralLetter", "LabRequisition", "LabReport"]);

        var outbox = await fx.Db.InteropOutbox.SingleAsync();
        outbox.Type.Should().Be(InteropTypes.NotificationEmailRequested);
        var envelope = InteropEnvelope.FromJson(outbox.EnvelopeJson);
        envelope.To.Should().Be(Party.Portal);
        var payload = envelope.GetPayload<NotificationEmailRequestedPayload>();

        payload.TemplateKey.Should().Be(NotificationEmailTemplates.ClinicPatientDocuments);
        payload.To.Should().Be("maria.santos@example.com");
        payload.Attachments.Should().HaveCount(5);
        payload.DeliveryContext.Should().NotBeNull();
        payload.DeliveryContext!.RequestedByStaffId.Should().Be(_staffId);
        payload.DeliveryContext.PatientId.Should().Be(patient.Id);

        // RA 10173 PHI minimization: diagnosis & medication names must NOT leak into email subject or model
        payload.Subject.Should().NotContain("URTI").And.NotContain("Amoxicillin");
        string.Join(" ", payload.Model.Values).Should().NotContain("URTI").And.NotContain("Amoxicillin");
    }

    [Fact]
    public async Task BulkEmail_PdeaControlledDrug_ForcesWetSignatureAndAddsComplianceWarning()
    {
        using var fx = new TestFixture(_clinicContext, _clinicId);
        var patient = SeedPatient(fx.Db);
        var encounter = SeedEncounter(fx.Db, patient, isSigned: true, includePrescription: true, isDangerousDrug: true);
        await fx.Db.SaveChangesAsync();

        var response = await fx.BulkHandler(_clinicContext).Handle(
            new EmailConsultationDocumentsCommand(encounter.Id, WetSignature: false), CancellationToken.None);

        response.Warnings.Should().ContainSingle(w => w.Contains("PDEA S2"));
        fx.PdfService.Received(1).GeneratePrescriptionPdf(
            Arg.Any<PrescriptionSlipDto>(),
            Arg.Any<FacilitySettings>(),
            Arg.Any<StaffMember?>(),
            SignatureMode.WetSignature);
    }

    [Fact]
    public async Task BulkEmail_OversizedLabReport_SkipsReportWithWarningAndAttachesGeneratedPdfs()
    {
        using var fx = new TestFixture(_clinicContext, _clinicId);
        var patient = SeedPatient(fx.Db);
        var encounter = SeedEncounter(fx.Db, patient, isSigned: true, includePrescription: true);

        var labOrder = new LabOrder
        {
            Id = Guid.NewGuid(),
            TenantId = Tenant,
            ClinicId = _clinicId,
            OrderNumber = "LAB-BIG-001",
            PatientId = patient.Id,
            PatientName = "Maria Santos",
            ConsultationId = encounter.Id,
            IsSigned = true,
            Status = LabOrderStatus.CompletedWithExternalReport
        };
        fx.Db.LabOrders.Add(labOrder);

        var hugeResult = new LabResult
        {
            Id = Guid.NewGuid(),
            TenantId = Tenant,
            ClinicId = _clinicId,
            LabOrderId = labOrder.Id,
            Source = ResultSource.ExternalLab,
            Verification = VerificationState.Verified,
            FileName = "HugeScan.pdf",
            ContentType = "application/pdf"
        };
        await fx.LabFiles.StoreAsync(hugeResult, new byte[IPatientDocumentEmailService.MaxTotalAttachmentBytes + 10], CancellationToken.None);
        fx.Db.LabResults.Add(hugeResult);
        await fx.Db.SaveChangesAsync();

        var response = await fx.BulkHandler(_clinicContext).Handle(
            new EmailConsultationDocumentsCommand(encounter.Id), CancellationToken.None);

        response.AttachmentCount.Should().Be(2); // Prescription + LabRequisition attached
        response.Documents.Select(d => d.DocumentType).Should().BeEquivalentTo(["Prescription", "LabRequisition"]);
        response.Warnings.Should().ContainSingle(w => w.Contains("5 MB"));
    }

    [Fact]
    public async Task StatelessUnlimitedResends_BackToBackCallsEnqueueTwoDistinctFreshEnvelopes()
    {
        using var fx = new TestFixture(_clinicContext, _clinicId);
        var patient = SeedPatient(fx.Db);
        var encounter = SeedEncounter(fx.Db, patient, isSigned: true, includePrescription: true);
        await fx.Db.SaveChangesAsync();

        var first = await fx.BulkHandler(_clinicContext).Handle(
            new EmailConsultationDocumentsCommand(encounter.Id), CancellationToken.None);
        var second = await fx.BulkHandler(_clinicContext).Handle(
            new EmailConsultationDocumentsCommand(encounter.Id), CancellationToken.None);

        first.CorrelationId.Should().NotBe(second.CorrelationId);
        (await fx.Db.InteropOutbox.CountAsync()).Should().Be(2);
    }

    // ----- 2. Single Document Email Command -----

    [Fact]
    public async Task SingleDocumentEmail_CoversAllFiveSignedKindsAndEnforcesDraftAndCancelledGuards()
    {
        using var fx = new TestFixture(_clinicContext, _clinicId);
        var patient = SeedPatient(fx.Db, "patient@example.com");
        var signedEncounter = SeedEncounter(fx.Db, patient, isSigned: true, includePrescription: true);
        var draftCert = new MedicalCertificate
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, CertificateNumber = "MC-DRAFT",
            PatientId = patient.Id, PatientName = "Maria Santos", DoctorId = _staffId, DoctorName = "Dr. Cruz",
            PrcLicenseNumber = "0149281", IssueDate = new DateOnly(2026, 12, 4), Diagnosis = "URTI", IsSigned = false
        };
        var signedCert = new MedicalCertificate
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, CertificateNumber = "MC-SIGNED",
            PatientId = patient.Id, PatientName = "Maria Santos", DoctorId = _staffId, DoctorName = "Dr. Cruz",
            PrcLicenseNumber = "0149281", IssueDate = new DateOnly(2026, 12, 4), Diagnosis = "URTI", IsSigned = true
        };
        var signedRef = new ReferralLetter
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, ReferralNumber = "REF-SIGNED",
            PatientId = patient.Id, PatientName = "Maria Santos", ReferringDoctorId = _staffId, ReferringDoctorName = "Dr. Cruz",
            ReferredToFacility = "Hospital", ReferredDepartment = "Cardiology", ReferralDate = new DateOnly(2026, 12, 4),
            ReasonForReferral = "Eval", ProvisionalDiagnosis = "HTN", ClinicalSummary = "Summary", IsSigned = true
        };
        var cancelledLab = new LabOrder
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, OrderNumber = "LAB-CANCEL",
            PatientId = patient.Id, PatientName = "Maria Santos", IsSigned = true, Status = LabOrderStatus.Cancelled
        };
        var completedExternalLab = new LabOrder
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, OrderNumber = "LAB-EXT-1",
            PatientId = patient.Id, PatientName = "Maria Santos", IsSigned = true, Status = LabOrderStatus.CompletedWithExternalReport
        };
        var externalReport = new LabResult
        {
            Id = Guid.NewGuid(), TenantId = Tenant, ClinicId = _clinicId, LabOrderId = completedExternalLab.Id,
            Source = ResultSource.ExternalLab, Verification = VerificationState.Unverified,
            FileName = "ExternalReport.pdf", ContentType = "application/pdf"
        };
        await fx.LabFiles.StoreAsync(externalReport, "%PDF-1.4-EXT"u8.ToArray(), CancellationToken.None);

        fx.Db.MedicalCertificates.AddRange(draftCert, signedCert);
        fx.Db.ReferralLetters.Add(signedRef);
        fx.Db.LabOrders.AddRange(cancelledLab, completedExternalLab);
        fx.Db.LabResults.Add(externalReport);
        await fx.Db.SaveChangesAsync();

        var handler = fx.SingleHandler(_clinicContext);

        // Guards
        await FluentActions.Awaiting(() => handler.Handle(new EmailDocumentCopyCommand(EmailDocumentKind.MedicalCertificate, draftCert.Id), CancellationToken.None))
            .Should().ThrowAsync<BadRequestException>();
        await FluentActions.Awaiting(() => handler.Handle(new EmailDocumentCopyCommand(EmailDocumentKind.LabRequisition, cancelledLab.Id), CancellationToken.None))
            .Should().ThrowAsync<BadRequestException>();

        // Valid signed sends across all 5 kinds
        var rxRes = await handler.Handle(new EmailDocumentCopyCommand(EmailDocumentKind.Prescription, signedEncounter.Id), CancellationToken.None);
        var mcRes = await handler.Handle(new EmailDocumentCopyCommand(EmailDocumentKind.MedicalCertificate, signedCert.Id), CancellationToken.None);
        var refRes = await handler.Handle(new EmailDocumentCopyCommand(EmailDocumentKind.ReferralLetter, signedRef.Id), CancellationToken.None);
        var reqRes = await handler.Handle(new EmailDocumentCopyCommand(EmailDocumentKind.LabRequisition, completedExternalLab.Id), CancellationToken.None);
        var repRes = await handler.Handle(new EmailDocumentCopyCommand(EmailDocumentKind.LabReport, completedExternalLab.Id), CancellationToken.None);

        rxRes.Documents.Single().DocumentType.Should().Be("Prescription");
        mcRes.Documents.Single().DocumentType.Should().Be("MedicalCertificate");
        refRes.Documents.Single().DocumentType.Should().Be("ReferralLetter");
        reqRes.Documents.Single().DocumentType.Should().Be("LabRequisition");
        repRes.Documents.Single().DocumentType.Should().Be("LabReport");
        (await fx.Db.InteropOutbox.CountAsync()).Should().Be(5);

        // Also verify GetLabOrderReportFileQuery falls back to non-rejected ExternalLab report
        var reportQueryHandler = new GetLabResultFileQueryHandler(
            new Repository<LabResult>(fx.Db, fx.Sieve),
            new Repository<LabOrder>(fx.Db, fx.Sieve),
            fx.LabFiles);
        var fileDto = await reportQueryHandler.Handle(new GetLabOrderReportFileQuery(completedExternalLab.Id), CancellationToken.None);
        fileDto.FileName.Should().Be("ExternalReport.pdf");
    }

    // ----- 3. Audit metadata & Controller 202 Accepted -----

    [Fact]
    public void AuditRegistry_And_Controllers_RegisterCommandsAndReturn202Accepted()
    {
        var bulkDesc = AuditRequestMetadataRegistry.GetDescriptor<EmailConsultationDocumentsCommand>();
        bulkDesc.IsAuditable.Should().BeTrue();
        bulkDesc.Action.Should().Be("clinical.consultation.documents_emailed");
        var cid = Guid.NewGuid();
        bulkDesc.TargetEntityIdGetter(new EmailConsultationDocumentsCommand(cid)).Should().Be(cid.ToString());

        var singleDesc = AuditRequestMetadataRegistry.GetDescriptor<EmailDocumentCopyCommand>();
        singleDesc.IsAuditable.Should().BeTrue();
        singleDesc.Action.Should().Be("clinical.document.copy_emailed");
        var docId = Guid.NewGuid();
        singleDesc.TargetEntityIdGetter(new EmailDocumentCopyCommand(EmailDocumentKind.MedicalCertificate, docId)).Should().Be(docId.ToString());
    }

    [Fact]
    public async Task Controllers_AllEmailEndpointsReturn202AcceptedWithQueuedMessage()
    {
        var sender = Substitute.For<ISender>();
        var responseDto = new EmailDocumentsResponseDto(
            Guid.NewGuid(), "patient@example.com", 1,
            [new EmailedDocumentSummaryDto("Prescription", Guid.NewGuid(), "RX-1", "Prescription-RX-1.pdf", 123)]);
        sender.Send(Arg.Any<IRequest<EmailDocumentsResponseDto>>(), Arg.Any<CancellationToken>())
            .Returns(responseDto);

        var consultController = new ConsultationsController(sender);
        var consultResult = (await consultController.EmailConsultationDocuments(Guid.NewGuid(), null, CancellationToken.None)).Result as ObjectResult;
        consultResult.Should().NotBeNull();
        consultResult!.StatusCode.Should().Be(StatusCodes.Status202Accepted);

        var rxController = new PrescriptionsController(sender, Substitute.For<IClinicDocumentPdfService>(), Substitute.For<IRepository<FacilitySettings>>());
        var rxResult = (await rxController.EmailPrescriptionCopy(Guid.NewGuid(), null, CancellationToken.None)).Result as ObjectResult;
        rxResult!.StatusCode.Should().Be(StatusCodes.Status202Accepted);

        var docsController = new DocumentsController(
            sender,
            Substitute.For<IClinicDocumentPdfService>(),
            Substitute.For<IRepository<MedicalCertificate>>(),
            Substitute.For<IRepository<ReferralLetter>>(),
            Substitute.For<IRepository<StaffMember>>(),
            Substitute.For<IRepository<FacilitySettings>>(),
            Substitute.For<IRepository<Patient>>());
        var mcResult = (await docsController.EmailMedicalCertificateCopy(Guid.NewGuid(), null, CancellationToken.None)).Result as ObjectResult;
        mcResult!.StatusCode.Should().Be(StatusCodes.Status202Accepted);
        var refResult = (await docsController.EmailReferralLetterCopy(Guid.NewGuid(), null, CancellationToken.None)).Result as ObjectResult;
        refResult!.StatusCode.Should().Be(StatusCodes.Status202Accepted);

        var labController = new LabOrdersController(sender, Substitute.For<IClinicDocumentPdfService>(), Substitute.For<IRepository<FacilitySettings>>());
        var labResult = (await labController.EmailLabOrderDocument(Guid.NewGuid(), new EmailLabOrderDocumentRequest("Report"), CancellationToken.None)).Result as ObjectResult;
        labResult!.StatusCode.Should().Be(StatusCodes.Status202Accepted);
    }

    // ----- 4. Incoming NotificationEmailStatusHandler -----

    [Fact]
    public async Task NotificationEmailStatusHandler_RecordsIdempotentSentAndFailedStaffNotificationsAndRejectsNonPortalSenders()
    {
        using var db = MessagingTestKit.CreateDbContext();
        MessagingTestKit.SeedClinic(db, _clinicId, Tenant);
        var handler = new NotificationEmailStatusHandler(
            db, MessagingTestKit.Recipient(db), NullLogger<NotificationEmailStatusHandler>.Instance);

        var correlationId = Guid.NewGuid();
        var patientId = Guid.NewGuid();
        var sentPayload = new NotificationEmailStatusPayload
        {
            RequestCorrelationId = correlationId,
            TemplateKey = NotificationEmailTemplates.ClinicPatientDocuments,
            RecipientEmail = "patient@example.com",
            Status = "Sent",
            CompletedAtUtc = DateTime.UtcNow,
            DeliveryContext = new EmailDeliveryContextDto
            {
                RequestedByStaffId = _staffId,
                DocumentSummary = "Prescription RX-001",
                SourceType = "Prescription",
                SourceId = Guid.NewGuid().ToString(),
                PatientId = patientId
            }
        };

        // Untrusted lab sender -> ignored
        var untrustedCtx = MessagingTestKit.Delivered(
            InteropTypes.NotificationEmailStatus,
            MessagingTestKit.LabParty(),
            MessagingTestKit.ClinicParty(Tenant, _clinicId),
            correlationId,
            sentPayload);
        await handler.HandleAsync(sentPayload, untrustedCtx, CancellationToken.None);
        (await db.StaffNotifications.IgnoreQueryFilters().CountAsync()).Should().Be(0);

        // Authorized Portal Sent callback -> Routine StaffNotification
        var portalSentCtx = MessagingTestKit.Delivered(
            InteropTypes.NotificationEmailStatus,
            Party.Portal,
            MessagingTestKit.ClinicParty(Tenant, _clinicId),
            correlationId,
            sentPayload);
        await handler.HandleAsync(sentPayload, portalSentCtx, CancellationToken.None);
        // Redelivery of same correlation + title -> idempotent (no duplicate!)
        await handler.HandleAsync(sentPayload, portalSentCtx, CancellationToken.None);

        var notifications = await db.StaffNotifications.IgnoreQueryFilters().ToListAsync();
        notifications.Should().ContainSingle();
        var sentNotif = notifications.Single();
        sentNotif.RecipientStaffId.Should().Be(_staffId);
        sentNotif.Category.Should().Be(StaffNotificationCategory.System);
        sentNotif.Urgency.Should().Be(NotificationUrgency.Routine);
        sentNotif.SourceType.Should().Be("DocumentEmail");
        sentNotif.SourceId.Should().Be(correlationId.ToString());
        sentNotif.Title.Should().Be("Document email sent");
        sentNotif.Body.Should().Contain("Prescription RX-001").And.Contain("patient@example.com");

        // Authorized Portal Failed callback -> Urgent StaffNotification
        var failedCorrelation = Guid.NewGuid();
        var failedPayload = new NotificationEmailStatusPayload
        {
            RequestCorrelationId = failedCorrelation,
            TemplateKey = NotificationEmailTemplates.ClinicPatientDocuments,
            RecipientEmail = "patient@example.com",
            Status = "Failed",
            ErrorMessage = "Email delivery failed after multiple retries.",
            CompletedAtUtc = DateTime.UtcNow,
            DeliveryContext = new EmailDeliveryContextDto
            {
                RequestedByStaffId = _staffId,
                DocumentSummary = "Medical Certificate MC-001",
                SourceType = "MedicalCertificate",
                SourceId = Guid.NewGuid().ToString(),
                PatientId = patientId
            }
        };
        var portalFailedCtx = MessagingTestKit.Delivered(
            InteropTypes.NotificationEmailStatus,
            Party.Portal,
            MessagingTestKit.ClinicParty(Tenant, _clinicId),
            failedCorrelation,
            failedPayload);
        await handler.HandleAsync(failedPayload, portalFailedCtx, CancellationToken.None);

        var failedNotif = await db.StaffNotifications.IgnoreQueryFilters()
            .SingleAsync(n => n.SourceId == failedCorrelation.ToString());
        failedNotif.Urgency.Should().Be(NotificationUrgency.Urgent);
        failedNotif.Title.Should().Be("Document email delivery failed");
        failedNotif.Body.Should().Contain("Medical Certificate MC-001").And.Contain("multiple retries");
    }
}
