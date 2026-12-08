using System.Text;
using ClinicEz.Clinic.Application.Features.Consultations.Commands;
using ClinicEz.Clinic.Application.Features.Documents.Commands;
using ClinicEz.Clinic.Application.Features.LabOrders.Commands;
using ClinicEz.Clinic.Application.Features.LabOrders.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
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
}
