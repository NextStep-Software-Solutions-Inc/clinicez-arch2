using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Consultations.Commands;
using ClinicEz.Clinic.Application.Features.Documents.Commands;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Documents.Security;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Documents;

public sealed class ReferralLetterPropagationTests
{
    private const string TenantId = "tenant-ref-test";
    private readonly Guid _clinicId = Guid.NewGuid();
    private readonly IClinicContext _clinicContext = Substitute.For<IClinicContext>();

    public ReferralLetterPropagationTests()
    {
        _clinicContext.ClinicId.Returns(_clinicId);
        _clinicContext.TenantId.Returns(TenantId);
    }

    private static Patient NewLinkedPatient(Guid clinicId, Guid syncPatientId) => new()
    {
        Id = Guid.NewGuid(),
        TenantId = TenantId,
        ClinicId = clinicId,
        PatientCode = "PAT-REF-001",
        FirstName = "Carlos",
        LastName = "Reyes",
        ContactNumber = "0917-555-0101",
        DateOfBirth = new DateOnly(1980, 5, 10),
        Sex = BiologicalSex.Male,
        CloudPatientId = syncPatientId,
    };

    private static StaffMember NewDoctor(Guid clinicId) => new()
    {
        Id = Guid.NewGuid(),
        TenantId = TenantId,
        ClinicId = clinicId,
        FirstName = "Ana",
        LastName = "Cruz",
        Role = StaffRole.Doctor,
        PrcLicenseNumber = "0123456",
    };

    [Fact]
    public async Task SignConsultation_PublishesSignedReferralLettersToPatientInbox()
    {
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        MessagingTestKit.SeedClinic(db, _clinicId, TenantId, "Apex Care Clinic");
        var syncId = Guid.NewGuid();
        var patient = NewLinkedPatient(_clinicId, syncId);
        var doctor = NewDoctor(_clinicId);
        var encounter = new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = TenantId,
            ClinicId = _clinicId,
            PatientId = patient.Id,
            PatientName = "Carlos Reyes",
            DoctorId = doctor.Id,
            DoctorName = "Dr. Ana Cruz",
            Assessment = "I20.9 Angina pectoris",
            Plan = "Refer to Cardiology",
        };
        var referral = new ReferralLetter
        {
            Id = Guid.NewGuid(),
            TenantId = TenantId,
            ClinicId = _clinicId,
            PatientId = patient.Id,
            PatientName = "Carlos Reyes",
            ConsultationId = encounter.Id,
            ReferralNumber = "REF-2026-0101",
            ReferringDoctorId = doctor.Id,
            ReferringDoctorName = "Dr. Ana Cruz",
            ReferringDoctorPrcNumber = "0123456",
            ReferredToDoctor = "Dr. Ramon Santos",
            ReferredToFacility = "Philippine Heart Center",
            ReferredDepartment = "Cardiology",
            Urgency = "Urgent",
            ReasonForReferral = "Persistent exertional chest tightness",
            ProvisionalDiagnosis = "Suspected stable angina",
            ClinicalSummary = "46M with exertional chest discomfort",
            CurrentMedications = "Atorvastatin 20mg OD",
            AttachedDiagnostics = "12-lead ECG",
            ReferralDate = DateOnly.FromDateTime(DateTime.UtcNow),
            IsSigned = false,
        };
        db.Patients.Add(patient);
        db.StaffMembers.Add(doctor);
        db.Consultations.Add(encounter);
        db.ReferralLetters.Add(referral);
        await db.SaveChangesAsync();

        var probe = new MessagingTestKit.SaveProbe();
        var handler = new SignConsultationCommandHandler(
            TestDbHelper.CreateRepository<ConsultationEncounter>(db, sieve),
            TestDbHelper.CreateRepository<StaffMember>(db, sieve),
            TestDbHelper.CreateRepository<QueueItem>(db, sieve),
            TestDbHelper.CreateRepository<Appointment>(db, sieve),
            TestDbHelper.CreateRepository<Patient>(db, sieve),
            probe.Wrap(db, uow),
            _clinicContext,
            new ClinicIdentityProvider(db, _clinicContext),
            new PatientAppointmentPublisher(new InteropPublisher(db), MessagingTestKit.Addresses(db), NullLogger<PatientAppointmentPublisher>.Instance),
            new PrescriptionPublisher(new InteropPublisher(db)),
            Phase3TestKit.Claims(),
            Phase3TestKit.Documents(db),
            referralRepository: TestDbHelper.CreateRepository<ReferralLetter>(db, sieve),
            documentSecurityService: new DocumentSecurityService());

        var result = await handler.Handle(new SignConsultationCommand(encounter.Id), CancellationToken.None);

        result.IsSigned.Should().BeTrue();
        var docOutbox = await db.InteropOutbox.SingleAsync(o => o.Type == InteropTypes.PatientDocumentIssued);
        var env = InteropEnvelope.FromJson(docOutbox.EnvelopeJson);
        env.To.Kind.Should().Be(PartyKind.Patient);
        env.To.PatientId.Should().Be(syncId.ToString());

        var docPayload = env.GetPayload<PatientDocumentIssuedPayload>();
        docPayload.Kind.Should().Be(PatientDocumentKind.ReferralLetter);
        docPayload.DocumentId.Should().Be(referral.Id);
        docPayload.PatientId.Should().Be(syncId);

        var body = docPayload.Body!.Value.Deserialize<ReferralLetterIssuedPayload>(InteropJson.Options);
        body.Should().NotBeNull();
        body!.ReferralId.Should().Be(referral.Id);
        body.ReferralNumber.Should().Be("REF-2026-0101");
        body.PatientId.Should().Be(syncId);
        body.ReferredToFacility.Should().Be("Philippine Heart Center");
        body.ReferredDepartment.Should().Be("Cardiology");
        body.Urgency.Should().Be("Urgent");
    }

    [Fact]
    public async Task IssueReferralLetter_SignedConsultation_PublishesImmediately_WhileDraftDoesNot()
    {
        var (db, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        MessagingTestKit.SeedClinic(db, _clinicId, TenantId, "Apex Care Clinic");
        var syncId = Guid.NewGuid();
        var patient = NewLinkedPatient(_clinicId, syncId);
        var doctor = NewDoctor(_clinicId);
        var signedConsult = new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = TenantId,
            ClinicId = _clinicId,
            PatientId = patient.Id,
            PatientName = "Carlos Reyes",
            DoctorId = doctor.Id,
            DoctorName = "Dr. Ana Cruz",
            Assessment = "E11 Type 2 Diabetes",
            Plan = "Endocrinology co-management",
            IsSigned = true,
            SignedAt = DateTime.UtcNow,
        };
        var draftConsult = new ConsultationEncounter
        {
            Id = Guid.NewGuid(),
            TenantId = TenantId,
            ClinicId = _clinicId,
            PatientId = patient.Id,
            PatientName = "Carlos Reyes",
            DoctorId = doctor.Id,
            DoctorName = "Dr. Ana Cruz",
            Assessment = "Draft assessment",
            Plan = "Draft plan",
            IsSigned = false,
        };
        db.Patients.Add(patient);
        db.StaffMembers.Add(doctor);
        db.Consultations.AddRange(signedConsult, draftConsult);
        await db.SaveChangesAsync();

        var handler = new IssueReferralLetterCommandHandler(
            TestDbHelper.CreateRepository<ReferralLetter>(db, sieve),
            uow,
            _clinicContext,
            new DocumentSecurityService(),
            TestDbHelper.CreateRepository<StaffMember>(db, sieve),
            TestDbHelper.CreateRepository<ConsultationEncounter>(db, sieve),
            TestDbHelper.CreateRepository<QueueItem>(db, sieve),
            Phase3TestKit.Documents(db),
            new ClinicIdentityProvider(db, _clinicContext));

        // 1. Draft consultation -> creates unsigned referral, publishes nothing yet
        var draftDto = await handler.Handle(
            new IssueReferralLetterCommand(
                patient.Id,
                "Carlos Reyes",
                draftConsult.Id,
                doctor.Id,
                "Dr. Ana Cruz",
                null,
                "Endocrine Center",
                "Endocrinology",
                "Routine",
                "Glycemic optimization",
                "T2DM",
                "Uncontrolled HbA1c"),
            CancellationToken.None);

        draftDto.IsSigned.Should().BeFalse();
        (await db.InteropOutbox.CountAsync()).Should().Be(0);

        // 2. Signed consultation -> immediately signed and published to patient inbox
        var signedDto = await handler.Handle(
            new IssueReferralLetterCommand(
                patient.Id,
                "Carlos Reyes",
                signedConsult.Id,
                doctor.Id,
                "Dr. Ana Cruz",
                "Dr. Elena Lim",
                "St. Luke Medical Center",
                "Endocrinology",
                "Urgent",
                "Specialist evaluation",
                "Type 2 Diabetes Mellitus",
                "Elevated HbA1c despite dual therapy"),
            CancellationToken.None);

        signedDto.IsSigned.Should().BeTrue();
        var docOutbox = await db.InteropOutbox.SingleAsync(o => o.Type == InteropTypes.PatientDocumentIssued);
        var env = InteropEnvelope.FromJson(docOutbox.EnvelopeJson);
        var docPayload = env.GetPayload<PatientDocumentIssuedPayload>();
        docPayload.Kind.Should().Be(PatientDocumentKind.ReferralLetter);
        docPayload.DocumentId.Should().Be(signedDto.Id);
        docPayload.PatientId.Should().Be(syncId);
        docPayload.Body!.Value.Deserialize<ReferralLetterIssuedPayload>(InteropJson.Options)!.ReferredToFacility.Should().Be("St. Luke Medical Center");
    }
}
