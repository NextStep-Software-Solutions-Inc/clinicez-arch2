using System.Text;
using System.Text.Json;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Consultations.Commands;
using ClinicEz.Clinic.Application.Features.Documents.Commands;
using ClinicEz.Clinic.Application.Features.LabOrders.Commands;
using ClinicEz.Clinic.Application.Features.LabOrders.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Interop.E2E.Support;
using ClinicEz.Patient.Application.Features.Documents.Queries;
using ClinicEz.Patient.Application.Features.Sync.Queries.GetSyncChanges;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using PatientDomain = ClinicEz.Patient.Domain.Enums;

namespace ClinicEz.Interop.E2E;

/// <summary>
/// Full cross-service E2E tests verifying document propagation across Clinic API -> Interop Hub -> Patient API -> SyncChanges -> QuestPDF:
/// 1. Draft encounter documents (Prescription, Lab Request, Medical Certificate, Referral Letter) do not leak before consultation signing.
/// 2. Signing the consultation atomically publishes all 4 document types through the real Interop Hub to the linked patient's inbox, notifications, sync feed, and PDF generator.
/// 3. Documents issued post-sign propagate immediately and appear in incremental cursor sync.
/// 4. Multi-clinic and multi-patient routing keeps clinic attribution accurate and prevents cross-patient access, while unlinked patients emit nothing.
/// 5. Laboratory results finalized through Clinic -> Lab -> Billing -> Patient propagate to SyncChanges and PDF export.
/// </summary>
public class DocumentPropagationE2ETests
{
    private static async Task<byte[]> ReadAllBytesAsync(Stream stream)
    {
        using var ms = new MemoryStream();
        await stream.CopyToAsync(ms);
        return ms.ToArray();
    }

    [Fact]
    public async Task SigningConsultation_PropagatesAllFourClinicDocuments_ToPatientInboxSyncAndPdf()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a", "Sunrise Medical Clinic"));

        var accountId = await PatientSeed.AccountAsync(cell.Patient, "Maria", "Santos");
        var otherPatientId = await PatientSeed.AccountAsync(cell.Patient, "Pedro", "Reyes");
        var clinicPatient = await ClinicSeed.PatientAsync(cell.Clinic, clinic, accountId, "Maria", "Santos");
        var doctor = await ClinicSeed.DoctorAsync(cell.Clinic, clinic);

        var encounter = await ClinicSeed.EncounterWithPrescriptionAsync(
            cell.Clinic, clinic, clinicPatient, doctor, "Amoxicillin", 21);

        // Issue draft Lab Order, Medical Certificate, and Referral Letter attached to the unsigned consultation.
        var labOrder = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new CreateClinicLabOrderCommand(
            PatientId: clinicPatient.Id,
            PatientName: "Maria Santos",
            ConsultationId: encounter.Id,
            OrderedByDoctorId: doctor.Id,
            OrderedByDoctorName: "Dr. Ana Cruz",
            ClinicalDiagnosis: "Acute sinusitis",
            Notes: "8-hour fasting prior to extraction",
            Items: [new CreateLabOrderItemRequest("Complete Blood Count", "Hematology", null)]), doctor.Id);

        var medCert = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new IssueMedicalCertificateCommand(
            PatientId: clinicPatient.Id,
            PatientName: "Maria Santos",
            ConsultationId: encounter.Id,
            DoctorId: doctor.Id,
            DoctorName: "Dr. Ana Cruz",
            PrcLicenseNumber: "0123456",
            PtrNumber: "PTR-99881",
            Diagnosis: "Acute bacterial sinusitis",
            ClinicalFindings: "Purulent nasal discharge, maxillary tenderness",
            FitnessStatus: "UnfitForWork",
            RecommendedRestDays: 3,
            RestStartDate: DateOnly.FromDateTime(DateTime.UtcNow),
            RestEndDate: DateOnly.FromDateTime(DateTime.UtcNow).AddDays(2),
            Purpose: "Sick Leave",
            Remarks: "Re-evaluate if fever persists"), doctor.Id);

        var referral = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new IssueReferralLetterCommand(
            PatientId: clinicPatient.Id,
            PatientName: "Maria Santos",
            ConsultationId: encounter.Id,
            ReferringDoctorId: doctor.Id,
            ReferringDoctorName: "Dr. Ana Cruz",
            ReferredToDoctor: "Dr. Elena Lim",
            ReferredToFacility: "Metro ENT Specialty Center",
            ReferredDepartment: "Otolaryngology",
            Urgency: "Urgent",
            ReasonForReferral: "Persistent maxillary sinusitis for endoscopic evaluation",
            ProvisionalDiagnosis: "Recurrent acute sinusitis",
            ClinicalSummary: "3 days of unilateral facial pressure despite initial therapy",
            CurrentMedications: "Amoxicillin 500mg TID",
            AttachedDiagnostics: "CBC ordered"), doctor.Id);

        labOrder.IsSigned.Should().BeFalse();
        medCert.IsSigned.Should().BeFalse();
        referral.IsSigned.Should().BeFalse();

        // Pump hub before consultation sign-off: zero documents should leak to the patient inbox.
        await cell.PumpAsync();

        var preSignSync = await cell.Patient.SendAsync(new GetSyncChangesQuery(accountId, null, 200));
        preSignSync.Prescriptions.Should().BeEmpty();
        preSignSync.LabRequests.Should().BeEmpty();
        preSignSync.MedicalCertificates.Should().BeEmpty();
        preSignSync.ReferralLetters.Should().BeEmpty();

        // Sign the consultation -> all 4 documents are signed, published through the real Hub, and ingested by PatientHost.
        var signedEncounter = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new SignConsultationCommand(encounter.Id), doctor.Id);
        signedEncounter.IsSigned.Should().BeTrue();
        await cell.PumpAsync();

        foreach (var host in cell.Hosts) await host.AssertNothingStuckAsync();

        // Verify persisted patient inbox tables & clinic attribution
        var rxDoc = await cell.Patient.DbAsync(db =>
            db.PrescriptionDocuments.IgnoreQueryFilters().Include(d => d.Lines)
                .SingleAsync(d => d.PatientId == accountId && d.PrescriptionId == encounter.Id));
        rxDoc.OrderingFacilityId.Should().Be(clinic.FacilityId);
        rxDoc.OrderingFacilityName.Should().Be("Sunrise Medical Clinic");
        rxDoc.PrescriberName.Should().Contain("Ana Cruz");
        rxDoc.Lines.Should().ContainSingle().Which.GenericName.Should().Be("Amoxicillin");

        var labSlip = await cell.Patient.DbAsync(db =>
            db.LabRequestSlips.IgnoreQueryFilters().SingleAsync(s => s.PatientId == accountId && s.RequisitionId == labOrder.Id));
        labSlip.OrderingFacilityId.Should().Be(clinic.FacilityId);
        labSlip.OrderingFacilityName.Should().Be("Sunrise Medical Clinic");
        labSlip.Reason.Should().Contain("Acute sinusitis");

        var certDoc = await cell.Patient.DbAsync(db =>
            db.MedicalCertificates.IgnoreQueryFilters().SingleAsync(c => c.PatientId == accountId && c.CertificateId == medCert.Id));
        certDoc.IssuerFacilityId.Should().Be(clinic.FacilityId);
        certDoc.IssuerName.Should().Be("Sunrise Medical Clinic");
        certDoc.Purpose.Should().Be("Sick Leave");
        certDoc.RestDays.Should().Be(3);

        var refDoc = await cell.Patient.DbAsync(db =>
            db.ReferralLetters.IgnoreQueryFilters().SingleAsync(r => r.PatientId == accountId && r.ReferralId == referral.Id));
        refDoc.IssuerFacilityId.Should().Be(clinic.FacilityId);
        refDoc.IssuerName.Should().Be("Sunrise Medical Clinic");
        refDoc.ReferredToFacility.Should().Be("Metro ENT Specialty Center");
        refDoc.ReferredDepartment.Should().Be("Otolaryngology");
        refDoc.Urgency.Should().Be("Urgent");
        refDoc.ReasonForReferral.Should().Contain("endoscopic evaluation");

        // Verify notifications created for each document kind
        var notifs = await cell.Patient.DbAsync(db =>
            db.Notifications.IgnoreQueryFilters().Where(n => n.PatientId == accountId).ToListAsync());
        notifs.Should().Contain(n => n.Payload != null && n.Payload.Contains("prescription"));
        notifs.Should().Contain(n => n.Payload != null && n.Payload.Contains("labRequest"));
        notifs.Should().Contain(n => n.Payload != null && n.Payload.Contains("medicalCertificate"));
        notifs.Should().Contain(n => n.Payload != null && n.Payload.Contains("referralLetter"));

        // Verify SyncChanges feed returns all 4 documents and cursor advances cleanly
        var syncPage = await cell.Patient.SendAsync(new GetSyncChangesQuery(accountId, null, 200));
        syncPage.Prescriptions.Should().ContainSingle(p => p.Id == rxDoc.Id);
        syncPage.LabRequests.Should().ContainSingle(l => l.Id == labSlip.Id);
        syncPage.MedicalCertificates.Should().ContainSingle(c => c.Id == certDoc.Id);
        syncPage.ReferralLetters.Should().ContainSingle(r => r.Id == refDoc.Id);

        var nextSyncPage = await cell.Patient.SendAsync(new GetSyncChangesQuery(accountId, syncPage.Cursor, 200));
        nextSyncPage.Prescriptions.Should().BeEmpty();
        nextSyncPage.LabRequests.Should().BeEmpty();
        nextSyncPage.MedicalCertificates.Should().BeEmpty();
        nextSyncPage.ReferralLetters.Should().BeNullOrEmpty();

        // Verify PDF generation for all 4 documents + cross-patient ownership denial
        foreach (var (kind, docId, prefix) in new[]
        {
            (PatientDocumentPdfKind.Prescription, rxDoc.Id, "Prescription-"),
            (PatientDocumentPdfKind.LabRequest, labSlip.Id, "LabRequest-"),
            (PatientDocumentPdfKind.MedicalCertificate, certDoc.Id, "MedicalCertificate-"),
            (PatientDocumentPdfKind.ReferralLetter, refDoc.Id, "ReferralLetter-"),
        })
        {
            var pdf = await cell.Patient.SendAsync(new GetPatientDocumentPdfQuery(accountId, kind, docId));
            pdf.ContentType.Should().Be("application/pdf");
            pdf.FileName.Should().StartWith(prefix).And.EndWith(".pdf");
            var bytes = await ReadAllBytesAsync(pdf.Stream);
            Encoding.ASCII.GetString(bytes, 0, 5).Should().Be("%PDF-");

            var unauthorized = () => cell.Patient.SendAsync(new GetPatientDocumentPdfQuery(otherPatientId, kind, docId));
            await unauthorized.Should().ThrowAsync<NotFoundException>();
        }
    }

    [Fact]
    public async Task PostSignStandaloneDocuments_PropagateImmediately_OnIncrementalSync()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a", "Sunrise Medical Clinic"));
        var accountId = await PatientSeed.AccountAsync(cell.Patient);
        var clinicPatient = await ClinicSeed.PatientAsync(cell.Clinic, clinic, accountId);
        var doctor = await ClinicSeed.DoctorAsync(cell.Clinic, clinic);
        var encounter = await ClinicSeed.EncounterWithPrescriptionAsync(cell.Clinic, clinic, clinicPatient, doctor);

        await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new SignConsultationCommand(encounter.Id), doctor.Id);
        await cell.PumpAsync();

        var afterSignSync = await cell.Patient.SendAsync(new GetSyncChangesQuery(accountId, null, 200));
        afterSignSync.Prescriptions.Should().ContainSingle();
        afterSignSync.MedicalCertificates.Should().BeEmpty();
        afterSignSync.ReferralLetters.Should().BeNullOrEmpty();

        // Issue follow-up certificate and referral against an already-signed consultation
        var followUpCert = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new IssueMedicalCertificateCommand(
            PatientId: clinicPatient.Id,
            PatientName: "Maria Santos",
            ConsultationId: encounter.Id,
            DoctorId: doctor.Id,
            DoctorName: "Dr. Ana Cruz",
            PrcLicenseNumber: "0123456",
            PtrNumber: null,
            Diagnosis: "Resolved viral syndrome",
            ClinicalFindings: "Afebrile, clear lungs",
            Purpose: "Return to School"), doctor.Id);

        var followUpRef = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new IssueReferralLetterCommand(
            PatientId: clinicPatient.Id,
            PatientName: "Maria Santos",
            ConsultationId: encounter.Id,
            ReferringDoctorId: doctor.Id,
            ReferringDoctorName: "Dr. Ana Cruz",
            ReferredToDoctor: null,
            ReferredToFacility: "City Rehab Annex",
            ReferredDepartment: "Physical Medicine",
            Urgency: "Routine",
            ReasonForReferral: "Post-recovery physiotherapy",
            ProvisionalDiagnosis: "Deconditioning",
            ClinicalSummary: "Stable post-fever"), doctor.Id);

        followUpCert.IsSigned.Should().BeTrue();
        followUpRef.IsSigned.Should().BeTrue();

        await cell.PumpAsync();
        foreach (var host in cell.Hosts) await host.AssertNothingStuckAsync();

        var delta = await cell.Patient.SendAsync(new GetSyncChangesQuery(accountId, afterSignSync.Cursor, 200));
        var syncedCert = delta.MedicalCertificates.Should().ContainSingle().Subject;
        var syncedRef = delta.ReferralLetters.Should().ContainSingle().Subject;

        syncedCert.Purpose.Should().Be("Return to School");
        syncedRef.ReferredToFacility.Should().Be("City Rehab Annex");

        var refPdf = await cell.Patient.SendAsync(new GetPatientDocumentPdfQuery(accountId, PatientDocumentPdfKind.ReferralLetter, syncedRef.Id));
        var bytes = await ReadAllBytesAsync(refPdf.Stream);
        Encoding.ASCII.GetString(bytes, 0, 5).Should().Be("%PDF-");
    }

    [Fact]
    public async Task MultiClinicAndMultiPatient_RoutesDocumentsToCorrectClinicAndIsolatesPatients()
    {
        await using var cell = new TestCell();
        var clinicA = await cell.ProvisionAsync(Fac.Clinic("tenant-a", "Sunrise Clinic"));
        var clinicB = await cell.ProvisionAsync(Fac.Clinic("tenant-b", "Harbor Diagnostics Clinic"));

        var patient1AccountId = await PatientSeed.AccountAsync(cell.Patient, "Elena", "Diaz");
        var patient2AccountId = await PatientSeed.AccountAsync(cell.Patient, "Marco", "Villanueva");

        var p1AtClinicA = await ClinicSeed.PatientAsync(cell.Clinic, clinicA, patient1AccountId, "Elena", "Diaz");
        var p1AtClinicB = await ClinicSeed.PatientAsync(cell.Clinic, clinicB, patient1AccountId, "Elena", "Diaz");
        var p2AtClinicB = await ClinicSeed.PatientAsync(cell.Clinic, clinicB, patient2AccountId, "Marco", "Villanueva");
        var unlinkedAtA = await ClinicSeed.PatientAsync(cell.Clinic, clinicA, null, "Walk", "In");

        var docA = await ClinicSeed.DoctorAsync(cell.Clinic, clinicA);
        var docB = await ClinicSeed.DoctorAsync(cell.Clinic, clinicB);

        async Task IssueAndSignAsync(Fac clinic, ClinicEz.Clinic.Domain.Entities.Patient patient, StaffMember doctor, string med, string facilityTarget, string purpose)
        {
            var encounter = await ClinicSeed.EncounterWithPrescriptionAsync(cell.Clinic, clinic, patient, doctor, med, 10);
            await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new IssueMedicalCertificateCommand(
                patient.Id, $"{patient.FirstName} {patient.LastName}", encounter.Id, doctor.Id, "Dr. Ana Cruz", "0123456", null, "Stable", "Normal exam", Purpose: purpose), doctor.Id);
            await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new IssueReferralLetterCommand(
                patient.Id, $"{patient.FirstName} {patient.LastName}", encounter.Id, doctor.Id, "Dr. Ana Cruz", null, facilityTarget, "Internal Medicine", "Routine", purpose, "Observation", "Summary"), doctor.Id);
            await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new SignConsultationCommand(encounter.Id), doctor.Id);
        }

        await IssueAndSignAsync(clinicA, p1AtClinicA, docA, "Cetirizine", "Sunrise Lab Annex", "Allergy Clearance");
        await IssueAndSignAsync(clinicB, p1AtClinicB, docB, "Loratadine", "Harbor Heart Institute", "Cardiac Screening");
        await IssueAndSignAsync(clinicB, p2AtClinicB, docB, "Metformin", "Harbor Endocrine Hub", "Endocrine Follow-up");
        await IssueAndSignAsync(clinicA, unlinkedAtA, docA, "Ibuprofen", "Walk-In Referral Target", "Unlinked Visit");

        await cell.PumpAsync();
        foreach (var host in cell.Hosts) await host.AssertNothingStuckAsync();

        var p1Sync = await cell.Patient.SendAsync(new GetSyncChangesQuery(patient1AccountId, null, 200));
        p1Sync.Prescriptions.Should().HaveCount(2);
        p1Sync.Prescriptions.Should().Contain(p => p.OrderingFacilityName == "Sunrise Clinic" && p.Items.Any(i => i.GenericName == "Cetirizine"));
        p1Sync.Prescriptions.Should().Contain(p => p.OrderingFacilityName == "Harbor Diagnostics Clinic" && p.Items.Any(i => i.GenericName == "Loratadine"));

        p1Sync.MedicalCertificates.Should().HaveCount(2);
        p1Sync.MedicalCertificates.Should().Contain(c => c.IssuerName == "Sunrise Clinic" && c.Purpose == "Allergy Clearance");
        p1Sync.MedicalCertificates.Should().Contain(c => c.IssuerName == "Harbor Diagnostics Clinic" && c.Purpose == "Cardiac Screening");

        p1Sync.ReferralLetters.Should().HaveCount(2);
        p1Sync.ReferralLetters!.Should().Contain(r => r.IssuerName == "Sunrise Clinic" && r.ReferredToFacility == "Sunrise Lab Annex");
        p1Sync.ReferralLetters!.Should().Contain(r => r.IssuerName == "Harbor Diagnostics Clinic" && r.ReferredToFacility == "Harbor Heart Institute");
        p1Sync.ReferralLetters!.Should().NotContain(r => r.ReferredToFacility == "Harbor Endocrine Hub");
        p1Sync.ReferralLetters!.Should().NotContain(r => r.ReferredToFacility == "Walk-In Referral Target");

        var p2Sync = await cell.Patient.SendAsync(new GetSyncChangesQuery(patient2AccountId, null, 200));
        p2Sync.Prescriptions.Should().ContainSingle(p => p.OrderingFacilityName == "Harbor Diagnostics Clinic");
        p2Sync.MedicalCertificates.Should().ContainSingle(c => c.IssuerName == "Harbor Diagnostics Clinic" && c.Purpose == "Endocrine Follow-up");
        p2Sync.ReferralLetters.Should().ContainSingle(r => r.IssuerName == "Harbor Diagnostics Clinic" && r.ReferredToFacility == "Harbor Endocrine Hub");

        // Patient 2 must be denied Patient 1's referral PDF
        var p1RefId = p1Sync.ReferralLetters![0].Id;
        var forbidden = () => cell.Patient.SendAsync(new GetPatientDocumentPdfQuery(patient2AccountId, PatientDocumentPdfKind.ReferralLetter, p1RefId));
        await forbidden.Should().ThrowAsync<NotFoundException>();
    }

    [Fact]
    public async Task LabResultFinalization_PropagatesToPatientSyncAndGeneratesPdf()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-a", "Sunrise Clinic"));
        var lab = await cell.ProvisionAsync(Fac.Lab("tenant-a", "Sunrise Lab"));

        await LabSeed.PriceAsync(cell.Lab, lab, LabOrderJourney.Test, LabOrderJourney.Price);
        var accountId = await PatientSeed.AccountAsync(cell.Patient);
        var patient = await ClinicSeed.PatientAsync(cell.Clinic, clinic, accountId);
        var doctor = await ClinicSeed.DoctorAsync(cell.Clinic, clinic);
        var journey = new LabOrderJourney(cell, clinic, lab);

        var order = await journey.OrderAsync(patient, doctor, lab);
        var requisition = await LabSeed.RequisitionAsync(cell.Lab, lab, order.Id);
        await journey.PayAtCashierAsync(requisition.Id);
        await journey.FinalizeAsync(requisition.Id);

        foreach (var host in cell.Hosts) await host.AssertNothingStuckAsync();

        var sync = await cell.Patient.SendAsync(new GetSyncChangesQuery(accountId, null, 200));
        var slip = sync.LabRequests.Should().ContainSingle(l => l.RequisitionId == order.Id).Subject;
        slip.OrderingFacilityName.Should().Be("Sunrise Clinic");
        slip.Stage.Should().Be("ResultFinalized");

        var report = sync.LabResults.Should().ContainSingle(r => r.RequisitionId == order.Id).Subject;
        report.LaboratoryName.Should().Be("Sunrise Lab");
        report.Verification.Should().Be("Verified");

        var pdf = await cell.Patient.SendAsync(new GetPatientDocumentPdfQuery(accountId, PatientDocumentPdfKind.LabResult, report.Id));
        pdf.ContentType.Should().Be("application/pdf");
        var bytes = await ReadAllBytesAsync(pdf.Stream);
        Encoding.ASCII.GetString(bytes, 0, 5).Should().Be("%PDF-");
    }

    [Fact]
    public async Task ClinicIssuedDocuments_PropagateOfficialPdfVerbatim_AndMatchClinicEmailFormat()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-official-398", "St. Luke's Specialty Clinic"));

        await cell.Clinic.DbAsync(async db =>
        {
            var settings = await db.Settings.IgnoreQueryFilters().SingleAsync(s => s.ClinicId == clinic.Id);
            settings.LetterheadHeader = "ST. LUKE'S SPECIALTY CLINIC";
            settings.LetterheadAddress = "123 Rizal Ave, Manila";
            settings.LetterheadContact = "info@stlukes.test | (02) 8555-0100";
            settings.LetterheadDohLto = "DOH-LTO-13-0042-2026";
            settings.AccreditationNumber = "PHIC-ACC-99881";
            settings.IsPhilHealthConfigured = true;
            settings.LetterheadFooter = "Official Digital Clinical Record";
            settings.PrimaryColorHex = "#0D6963";
            await db.SaveChangesAsync();
            return 0;
        });

        var accountId = await PatientSeed.AccountAsync(cell.Patient, "Maria", "Santos");
        var clinicPatient = await ClinicSeed.PatientAsync(cell.Clinic, clinic, accountId, "Maria", "Santos");
        await cell.Clinic.DbAsync(async db =>
        {
            var p = await db.Patients.IgnoreQueryFilters().SingleAsync(x => x.Id == clinicPatient.Id);
            p.Email = "maria.santos@example.com";
            await db.SaveChangesAsync();
            return 0;
        });

        var doctor = await ClinicSeed.DoctorAsync(cell.Clinic, clinic);
        var encounter = await ClinicSeed.EncounterWithPrescriptionAsync(
            cell.Clinic, clinic, clinicPatient, doctor, "Amoxicillin", 21);

        var labOrder = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new CreateClinicLabOrderCommand(
            PatientId: clinicPatient.Id,
            PatientName: "Maria Santos",
            ConsultationId: encounter.Id,
            OrderedByDoctorId: doctor.Id,
            OrderedByDoctorName: "Dr. Ana Cruz",
            ClinicalDiagnosis: "Acute sinusitis",
            Notes: "8-hour fasting prior to extraction",
            Items: [new CreateLabOrderItemRequest("Complete Blood Count", "Hematology", null)]), doctor.Id);

        var medCert = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new IssueMedicalCertificateCommand(
            PatientId: clinicPatient.Id,
            PatientName: "Maria Santos",
            ConsultationId: encounter.Id,
            DoctorId: doctor.Id,
            DoctorName: "Dr. Ana Cruz",
            PrcLicenseNumber: "0123456",
            PtrNumber: "PTR-99881",
            Diagnosis: "Acute bacterial sinusitis",
            ClinicalFindings: "Maxillary tenderness",
            FitnessStatus: "UnfitForWork",
            RecommendedRestDays: 3,
            RestStartDate: DateOnly.FromDateTime(DateTime.UtcNow),
            RestEndDate: DateOnly.FromDateTime(DateTime.UtcNow).AddDays(2),
            Purpose: "Sick Leave",
            Remarks: "Rest advised"), doctor.Id);

        var referral = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new IssueReferralLetterCommand(
            PatientId: clinicPatient.Id,
            PatientName: "Maria Santos",
            ConsultationId: encounter.Id,
            ReferringDoctorId: doctor.Id,
            ReferringDoctorName: "Dr. Ana Cruz",
            ReferredToDoctor: "Dr. Elena Lim",
            ReferredToFacility: "Metro ENT Specialty Center",
            ReferredDepartment: "Otolaryngology",
            Urgency: "Urgent",
            ReasonForReferral: "Endoscopic evaluation",
            ProvisionalDiagnosis: "Recurrent sinusitis",
            ClinicalSummary: "Persistent unilateral pressure"), doctor.Id);

        await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new SignConsultationCommand(encounter.Id), doctor.Id);
        await cell.PumpAsync();

        var outboxPayloads = await cell.Clinic.DbAsync(async db =>
        {
            var rows = await db.InteropOutbox.IgnoreQueryFilters()
                .Where(o => o.Type == InteropTypes.PatientDocumentIssued)
                .OrderBy(o => o.CreatedAtUtc)
                .ToListAsync();
            return rows.Select(r => InteropEnvelope.FromJson(r.EnvelopeJson).GetPayload<PatientDocumentIssuedPayload>()).ToList();
        });

        var rxPayload = outboxPayloads.Last(p => p.Kind == PatientDocumentKind.Prescription && p.DocumentId == encounter.Id);
        var reqPayload = outboxPayloads.Last(p => p.Kind == PatientDocumentKind.LabRequest && p.DocumentId == labOrder.Id);
        var certPayload = outboxPayloads.Last(p => p.Kind == PatientDocumentKind.MedicalCertificate && p.DocumentId == medCert.Id);
        var refPayload = outboxPayloads.Last(p => p.Kind == PatientDocumentKind.ReferralLetter && p.DocumentId == referral.Id);

        foreach (var (kind, docId, expectedBase64, requiredMarkers) in new[]
        {
            (PatientDocumentPdfKind.Prescription, encounter.Id, rxPayload.OfficialPdfBase64!, new[] { "ELECTRONICPRESCRIPTION", "ST.LUKE'SSPECIALTYCLINIC", "DOH-LTO-13-0042-2026", "PHIC-ACC-99881" }),
            (PatientDocumentPdfKind.LabRequest, labOrder.Id, reqPayload.OfficialPdfBase64!, new[] { "DIAGNOSTIC", "ST.LUKE'SSPECIALTYCLINIC", "DOH-LTO-13-0042-2026" }),
            (PatientDocumentPdfKind.MedicalCertificate, medCert.Id, certPayload.OfficialPdfBase64!, new[] { "MEDICALCERTIFICATE", "ST.LUKE'SSPECIALTYCLINIC", "DOH-LTO-13-0042-2026", "PHIC-ACC-99881" }),
            (PatientDocumentPdfKind.ReferralLetter, referral.Id, refPayload.OfficialPdfBase64!, new[] { "REFERRAL", "ST.LUKE'SSPECIALTYCLINIC", "MetroENTSpecialtyCenter" }),
        })
        {
            expectedBase64.Should().NotBeNullOrWhiteSpace();
            var pdf = await cell.Patient.SendAsync(new GetPatientDocumentPdfQuery(accountId, kind, docId));
            var downloaded = await ReadAllBytesAsync(pdf.Stream);
            downloaded.Should().Equal(Convert.FromBase64String(expectedBase64));

            var decoded = DecodeQuestPdfText(downloaded);
            foreach (var marker in requiredMarkers)
                decoded.Should().Contain(marker);
            decoded.Should().NotContain("CLINICALPRESCRIPTION(Rx)");
        }

        // Verify EmailDocumentCopyCommand for LabRequest with no wet signature re-publishes refreshed official PDF
        await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new EmailDocumentCopyCommand(
            ClinicEz.Clinic.Application.Features.Documents.DTOs.EmailDocumentKind.LabRequisition,
            labOrder.Id,
            WetSignature: false), doctor.Id);
        await cell.PumpAsync();

        var refreshedReqPayload = await cell.Clinic.DbAsync(async db =>
        {
            var rows = await db.InteropOutbox.IgnoreQueryFilters()
                .Where(o => o.Type == InteropTypes.PatientDocumentIssued)
                .OrderByDescending(o => o.CreatedAtUtc)
                .ToListAsync();
            return rows.Select(r => InteropEnvelope.FromJson(r.EnvelopeJson).GetPayload<PatientDocumentIssuedPayload>())
                .First(p => p.Kind == PatientDocumentKind.LabRequest && p.DocumentId == labOrder.Id);
        });
        refreshedReqPayload.OfficialPdfBase64.Should().NotBeNullOrWhiteSpace();

        var refreshedPdf = await cell.Patient.SendAsync(new GetPatientDocumentPdfQuery(accountId, PatientDocumentPdfKind.LabRequest, labOrder.Id));
        var refreshedBytes = await ReadAllBytesAsync(refreshedPdf.Stream);
        refreshedBytes.Should().Equal(Convert.FromBase64String(refreshedReqPayload.OfficialPdfBase64!));
    }

    [Fact]
    public async Task ExternalLabResultUpload_PropagatesPdfBytes_ToPatientDocumentDownload()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-ext-lab-398", "Sunrise Clinic"));
        var accountId = await PatientSeed.AccountAsync(cell.Patient, "Pedro", "Reyes");
        var clinicPatient = await ClinicSeed.PatientAsync(cell.Clinic, clinic, accountId, "Pedro", "Reyes");
        var doctor = await ClinicSeed.DoctorAsync(cell.Clinic, clinic);
        var encounter = await ClinicSeed.EncounterWithPrescriptionAsync(cell.Clinic, clinic, clinicPatient, doctor);

        var labOrder = await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new CreateClinicLabOrderCommand(
            PatientId: clinicPatient.Id,
            PatientName: "Pedro Reyes",
            ConsultationId: encounter.Id,
            OrderedByDoctorId: doctor.Id,
            OrderedByDoctorName: "Dr. Ana Cruz",
            ClinicalDiagnosis: "Routine screening",
            Notes: null,
            Items: [new CreateLabOrderItemRequest("Urinalysis", "Clinical Microscopy", null)]), doctor.Id);
        await cell.Clinic.SendAsync(clinic.Tenant, clinic.Id, new SignConsultationCommand(encounter.Id), doctor.Id);

        var uploadedPdf = "%PDF-1.4\n%ExternalDiagnosticReport\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF"u8.ToArray();
        var outcome = await cell.Clinic.AsStaffAsync(clinic.Tenant, clinic.Id, sp =>
            sp.GetRequiredService<ILabResultIntake>().SubmitAsync(new LabResultSubmission(
                ClinicId: clinic.Id,
                LabOrderId: labOrder.Id,
                Source: ResultSource.ExternalLab,
                Content: uploadedPdf,
                FileName: "external-urinalysis.pdf",
                ContentType: "application/pdf",
                ExternalLabName: "Metro Diagnostics",
                Notes: "Scanned outside report"), CancellationToken.None), doctor.Id);

        await cell.PumpAsync();

        var pdf = await cell.Patient.SendAsync(new GetPatientDocumentPdfQuery(accountId, PatientDocumentPdfKind.LabResult, outcome.ResultId));
        pdf.ContentType.Should().Be("application/pdf");
        pdf.FileName.Should().Be("external-urinalysis.pdf");
        var downloaded = await ReadAllBytesAsync(pdf.Stream);
        downloaded.Should().Equal(uploadedPdf);
    }

    [Fact]
    public async Task V1SyncedDocuments_BackfillOfficialPdfsInPlace_WithoutDuplicatesOrDuplicateNotifications()
    {
        await using var cell = new TestCell();
        var clinic = await cell.ProvisionAsync(Fac.Clinic("tenant-v1-398", "Grace V1 Migrated Clinic"));
        var accountId = await PatientSeed.AccountAsync(cell.Patient, "Elena", "Vega");
        var clinicPatient = await ClinicSeed.PatientAsync(cell.Clinic, clinic, accountId, "Elena", "Vega");
        var doctor = await ClinicSeed.DoctorAsync(cell.Clinic, clinic);

        var consultId = Guid.NewGuid();
        var rxLineId = Guid.NewGuid();
        var certId = Guid.NewGuid();
        var refId = Guid.NewGuid();
        var labId = Guid.NewGuid();
        var issuedAt = new DateTime(2026, 9, 10, 8, 30, 0, DateTimeKind.Utc);
        var longSig = "Take 1 tablet by mouth twice daily with food for 30 days — monitor blood pressure weekly at home or clinic";

        // Seed clinic-api side as Track 1 V1 sync leaves it (signed/dispensed, PatientDocumentSyncedAt = null)
        await cell.Clinic.DbAsync(async db =>
        {
            var encounter = new ConsultationEncounter
            {
                Id = consultId,
                TenantId = clinic.Tenant,
                ClinicId = clinic.Id,
                PatientId = clinicPatient.Id,
                PatientName = "Elena Vega",
                DoctorId = doctor.Id,
                DoctorName = "Dr. Ana Cruz",
                DoctorPrcLicense = doctor.PrcLicenseNumber,
                EncounterDate = issuedAt,
                PrescriptionNumber = "EZN3LIZH0",
                IsSigned = true,
                SignedAt = issuedAt,
                PatientDocumentSyncedAt = null
            };
            encounter.Prescriptions.Add(new PrescriptionItem
            {
                Id = rxLineId,
                TenantId = clinic.Tenant,
                ClinicId = clinic.Id,
                ConsultationEncounterId = consultId,
                GenericName = "Losartan",
                Dosage = "50 mg",
                Form = "tablet",
                Sig = longSig,
                Quantity = 30,
                DurationDays = 30
            });
            db.Consultations.Add(encounter);

            db.MedicalCertificates.Add(new ClinicEz.Clinic.Domain.Entities.MedicalCertificate
            {
                Id = certId,
                TenantId = clinic.Tenant,
                ClinicId = clinic.Id,
                CertificateNumber = "MC-V1-881",
                PatientId = clinicPatient.Id,
                PatientName = "Elena Vega",
                DoctorId = doctor.Id,
                DoctorName = "Dr. Ana Cruz",
                PrcLicenseNumber = doctor.PrcLicenseNumber ?? "0123456",
                Diagnosis = "Essential hypertension",
                FitnessStatus = "FitToWork",
                Purpose = "Annual Physical",
                IsSigned = true,
                SignedAt = issuedAt,
                CreatedAt = issuedAt,
                PatientDocumentSyncedAt = null
            });

            db.ReferralLetters.Add(new ClinicEz.Clinic.Domain.Entities.ReferralLetter
            {
                Id = refId,
                TenantId = clinic.Tenant,
                ClinicId = clinic.Id,
                ReferralNumber = "REF-V1-881",
                PatientId = clinicPatient.Id,
                PatientName = "Elena Vega",
                ReferringDoctorId = doctor.Id,
                ReferringDoctorName = "Dr. Ana Cruz",
                ReferringDoctorPrcNumber = doctor.PrcLicenseNumber,
                ReferredToFacility = "Cardio Specialty Institute",
                ReferredDepartment = "Cardiology",
                Urgency = "Routine",
                ReasonForReferral = "Echocardiogram evaluation",
                ProvisionalDiagnosis = "Hypertension",
                ClinicalSummary = "Baseline workup",
                ReferralDate = DateOnly.FromDateTime(issuedAt),
                IsSigned = true,
                SignedAt = issuedAt,
                CreatedAt = issuedAt,
                PatientDocumentSyncedAt = null
            });

            var labOrder = new LabOrder
            {
                Id = labId,
                TenantId = clinic.Tenant,
                ClinicId = clinic.Id,
                OrderNumber = "LAB-V1-881",
                PatientId = clinicPatient.Id,
                PatientName = "Elena Vega",
                OrderedByDoctorId = doctor.Id,
                OrderedByDoctorName = "Dr. Ana Cruz",
                RequestingPhysicianPrcNo = doctor.PrcLicenseNumber,
                ClinicalDiagnosis = "Hypertension panel",
                OrderDate = issuedAt,
                IsSigned = true,
                Stage = LabOrderStage.Issued,
                StageChangedAt = issuedAt,
                PatientDocumentSyncedAt = null
            };
            labOrder.Items.Add(new LabOrderItem
            {
                Id = Guid.NewGuid(),
                TenantId = clinic.Tenant,
                ClinicId = clinic.Id,
                LabOrderId = labId,
                TestName = "Serum Creatinine",
                Category = "Chemistry"
            });
            db.LabOrders.Add(labOrder);

            await db.SaveChangesAsync();
            return 0;
        });

        // Seed patient-api side as Track 2 V1 sync leaves it (documents exist without .cez official PDFs)
        await cell.Patient.DbAsync(async db =>
        {
            var rxDoc = new PrescriptionDocument
            {
                Id = consultId,
                PatientId = accountId,
                PrescriptionId = consultId,
                PrescriptionNumber = "EZN3LIZH0",
                OrderingTenantId = clinic.Tenant,
                OrderingFacilityId = clinic.FacilityId,
                OrderingFacilityName = clinic.Name,
                PrescriberName = "Dr. Ana Cruz",
                PrescriberPrcLicense = doctor.PrcLicenseNumber ?? "0123456",
                Stage = PatientDomain.PrescriptionStage.Issued,
                IssuedAt = issuedAt,
                HasDetails = true
            };
            rxDoc.Lines.Add(new ClinicEz.Patient.Domain.Entities.Prescription
            {
                Id = rxLineId,
                PrescriptionDocumentId = consultId,
                PatientId = accountId,
                ClinicId = clinic.Id,
                MedicationName = "Losartan",
                GenericName = "Losartan",
                SortOrder = 0,
                Dosage = "50 mg",
                Frequency = "As directed",
                Quantity = 30,
                IssuedAt = issuedAt
            });
            db.PrescriptionDocuments.Add(rxDoc);

            db.MedicalCertificates.Add(new ClinicEz.Patient.Domain.Entities.MedicalCertificate
            {
                Id = certId,
                PatientId = accountId,
                CertificateId = certId,
                CertificateNumber = "MC-V1-881",
                IssuerTenantId = clinic.Tenant,
                IssuerFacilityId = clinic.FacilityId,
                IssuerName = clinic.Name,
                DoctorName = "Dr. Ana Cruz",
                DoctorPrcLicense = doctor.PrcLicenseNumber ?? "0123456",
                Purpose = "Annual Physical",
                Diagnosis = "Essential hypertension",
                IssuedAt = issuedAt
            });

            db.ReferralLetters.Add(new ClinicEz.Patient.Domain.Entities.ReferralLetter
            {
                Id = refId,
                PatientId = accountId,
                ReferralId = refId,
                ReferralNumber = "REF-V1-881",
                IssuerTenantId = clinic.Tenant,
                IssuerFacilityId = clinic.FacilityId,
                IssuerName = clinic.Name,
                ReferringDoctorName = "Dr. Ana Cruz",
                ReferringDoctorPrcLicense = doctor.PrcLicenseNumber ?? "0123456",
                ReferredToFacility = "Cardio Specialty Institute",
                ReferredDepartment = "Cardiology",
                Urgency = "Routine",
                ReasonForReferral = "Echocardiogram evaluation",
                ProvisionalDiagnosis = "Hypertension",
                ClinicalSummary = "Baseline workup",
                ReferralDate = issuedAt,
                IssuedAt = issuedAt
            });

            db.LabRequestSlips.Add(new LabRequestSlip
            {
                Id = labId,
                PatientId = accountId,
                RequisitionId = labId,
                OrderingTenantId = clinic.Tenant,
                OrderingFacilityId = clinic.FacilityId,
                OrderingFacilityName = clinic.Name,
                AccessionNumber = "LAB-V1-881",
                Title = "Serum Creatinine",
                Urgency = "Routine",
                ItemsJson = "[]",
                Stage = PatientDomain.LabSlipStage.Issued,
                PaymentRequired = false,
                IssuedAt = issuedAt,
                HasDetails = true
            });

            await db.SaveChangesAsync();
            return 0;
        });

        var notifsBefore = await cell.Patient.DbAsync(db =>
            db.Notifications.IgnoreQueryFilters().CountAsync(n => n.PatientId == accountId));

        var hostedService = new ClinicPortalStartupBackfillHostedService(
            cell.Clinic.Provider,
            NullLogger<ClinicPortalStartupBackfillHostedService>.Instance);

        var synced = await hostedService.BackfillPendingPatientDocumentsAsync(CancellationToken.None);
        synced.Should().Be(4);

        await cell.PumpAsync();
        foreach (var host in cell.Hosts) await host.AssertNothingStuckAsync();

        // Zero duplicate documents, zero duplicate notifications, and Rx line Id + truncation preserved
        await cell.Patient.DbAsync(async db =>
        {
            var rxDocs = await db.PrescriptionDocuments.IgnoreQueryFilters()
                .Include(d => d.Lines)
                .Where(d => d.PatientId == accountId && d.PrescriptionId == consultId)
                .ToListAsync();
            rxDocs.Should().ContainSingle();
            rxDocs[0].FileStorageKey.Should().NotBeNullOrWhiteSpace().And.EndWith(".cez");
            rxDocs[0].Lines.Should().ContainSingle();
            rxDocs[0].Lines.Single().Id.Should().Be(rxLineId);
            rxDocs[0].Lines.Single().Frequency!.Length.Should().BeLessThanOrEqualTo(100);

            var certs = await db.MedicalCertificates.IgnoreQueryFilters()
                .Where(c => c.PatientId == accountId && c.CertificateId == certId)
                .ToListAsync();
            certs.Should().ContainSingle();
            certs[0].FileStorageKey.Should().NotBeNullOrWhiteSpace().And.EndWith(".cez");

            var refs = await db.ReferralLetters.IgnoreQueryFilters()
                .Where(r => r.PatientId == accountId && r.ReferralId == refId)
                .ToListAsync();
            refs.Should().ContainSingle();
            refs[0].FileStorageKey.Should().NotBeNullOrWhiteSpace().And.EndWith(".cez");

            var labs = await db.LabRequestSlips.IgnoreQueryFilters()
                .Where(l => l.PatientId == accountId && l.RequisitionId == labId)
                .ToListAsync();
            labs.Should().ContainSingle();
            labs[0].FileStorageKey.Should().NotBeNullOrWhiteSpace().And.EndWith(".cez");

            var notifsAfter = await db.Notifications.IgnoreQueryFilters().CountAsync(n => n.PatientId == accountId);
            notifsAfter.Should().Be(notifsBefore);
            return 0;
        });

        var queuedPayloads = await cell.Clinic.DbAsync(async db =>
            (await db.InteropOutbox.IgnoreQueryFilters()
                .Where(m => m.Type == InteropTypes.PatientDocumentIssued)
                .ToListAsync())
            .Select(m => InteropEnvelope.FromJson(m.EnvelopeJson).GetPayload<PatientDocumentIssuedPayload>())
            .ToDictionary(p => p.DocumentId));

        foreach (var (pdfKind, docId) in new[]
        {
            (PatientDocumentPdfKind.Prescription, consultId),
            (PatientDocumentPdfKind.MedicalCertificate, certId),
            (PatientDocumentPdfKind.ReferralLetter, refId),
            (PatientDocumentPdfKind.LabRequest, labId),
        })
        {
            var pdf = await cell.Patient.SendAsync(new GetPatientDocumentPdfQuery(accountId, pdfKind, docId));
            var actualBytes = await ReadAllBytesAsync(pdf.Stream);
            actualBytes.Should().Equal(Convert.FromBase64String(queuedPayloads[docId].OfficialPdfBase64!));
        }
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
