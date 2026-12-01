using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Features.Sharing;
using ClinicEz.Patient.Application.Tests.Interop;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using NSubstitute;
using Xunit;

namespace ClinicEz.Patient.Application.Tests.Features.Sharing;

using PatientEntity = ClinicEz.Patient.Domain.Entities.Patient;

public sealed class PatientMarkdownStrippingTests
{
    [Fact]
    public async Task LabResultReviewedInteropHandler_StripsMarkdownFromNotificationBody()
    {
        using var h = new PatientInteropHarness();
        var patientId = Guid.NewGuid();
        var clinicId = Guid.NewGuid();
        var requisitionId = Guid.NewGuid();
        var reportId = Guid.NewGuid();

        await h.WithDbAsync(async db =>
        {
            db.Patients.Add(new PatientEntity
            {
                Id = patientId,
                ClerkUserId = "clerk_md_patient",
                FirstName = "Ana",
                LastName = "Reyes"
            });
            db.LabRequestSlips.Add(new LabRequestSlip
            {
                PatientId = patientId,
                RequisitionId = requisitionId,
                OrderingTenantId = PatientInteropHarness.TenantA,
                OrderingFacilityId = clinicId.ToString(),
                OrderingFacilityName = "Sunrise Clinic",
                AccessionNumber = "ACC-MD-01",
                Stage = LabSlipStage.ExternalSubmitted,
                StageChangedAt = DateTime.UtcNow.AddMinutes(-5)
            });
            db.LabResultReports.Add(new LabResultReport
            {
                PatientId = patientId,
                ReportId = reportId,
                RequisitionId = requisitionId,
                Source = ResultProvenance.PatientUploaded,
                Verification = ResultVerification.Unverified
            });
            await db.SaveChangesAsync();
        });

        var verdict = new LabResultReviewedPayload
        {
            RequisitionId = requisitionId,
            ReportId = reportId,
            PatientId = patientId,
            State = VerificationState.Verified,
            ReviewedByName = "Dr. Cruz",
            Remarks = "### Summary\n**All values within normal range**.\n- [x] Continue *current* regimen",
            ReviewedAtUtc = DateTime.UtcNow
        };

        var envelope = InteropEnvelope.Create(
            InteropTypes.LabResultReviewed,
            PatientInteropHarness.Clinic(clinicId),
            PatientInteropHarness.Patient(patientId),
            requisitionId,
            verdict);

        await h.DeliverAsync(envelope);

        var notification = await h.WithDbAsync(db => db.Notifications.AsNoTracking().SingleAsync());
        notification.Body.Should().NotContain("###");
        notification.Body.Should().NotContain("**");
        notification.Body.Should().NotContain("*");
        notification.Body.Should().NotContain("- [x]");
        notification.Body.Should().Contain("Dr. Cruz reviewed and accepted your result.");
        notification.Body.Should().Contain("All values within normal range");
        notification.Body.Should().Contain("[x] Continue current regimen");
    }

    [Fact]
    public async Task PatientShareSnapshotBuilder_StripsMarkdownFromLabImpressionAndPrescriptionInstructionsAndDiagnosis()
    {
        var patientId = Guid.NewGuid();
        var patient = new PatientEntity
        {
            Id = patientId,
            ClerkUserId = "clerk_share_md",
            FirstName = "Juan",
            LastName = "Dela Cruz",
            DateOfBirth = new DateOnly(1988, 3, 12),
            Sex = SexType.Male
        };

        var report = new LabResultReport
        {
            PatientId = patientId,
            ReportId = Guid.NewGuid(),
            Title = "Complete Blood Count",
            LaboratoryName = "Metro Lab",
            Source = ResultProvenance.ClinicEzLab,
            Verification = ResultVerification.Verified,
            ResultedAt = DateTime.UtcNow,
            Impression = "### Pathologist Note\n**Mild anemia** noted — *correlate with ferritin*"
        };

        var rx = new PrescriptionDocument
        {
            PatientId = patientId,
            PrescriptionId = Guid.NewGuid(),
            PrescriptionNumber = "RX-SHARE-001",
            OrderingFacilityName = "Sunrise Clinic",
            PrescriberName = "Dr. Jose Rizal",
            PrescriberPrcLicense = "PRC-0149281",
            Diagnosis = "### **Iron Deficiency Anemia**\n*Mild*",
            Instructions = "- **Take with Vitamin C**\n- Avoid *tea/coffee* for 2 hours",
            IssuedAt = DateTime.UtcNow,
            Stage = PrescriptionStage.Issued,
            Lines = new List<Prescription>
            {
                new()
                {
                    SortOrder = 1,
                    MedicationName = "Ferrous Sulfate 325mg",
                    GenericName = "Ferrous Sulfate",
                    Dosage = "325mg",
                    Frequency = "OD",
                    Duration = "30 days",
                    Instructions = "Take **1 tablet** *once daily* after breakfast",
                    IssuedAt = DateTime.UtcNow
                }
            }
        };

        var patientRepo = Substitute.For<IPatientRepository>();
        patientRepo.GetWithProfileAsync(patientId, Arg.Any<CancellationToken>()).Returns(patient);

        var docRepo = Substitute.For<IPatientDocumentRepository>();
        docRepo.GetLabReportsAsync(patientId, Arg.Any<CancellationToken>()).Returns(new List<LabResultReport> { report });
        docRepo.GetPrescriptionsAsync(patientId, Arg.Any<CancellationToken>()).Returns(new List<PrescriptionDocument> { rx });

        var builder = new PatientShareSnapshotBuilder(patientRepo, docRepo);
        var snapshot = await builder.BuildAsync(patientId, SharingScopes.LabResults | SharingScopes.Prescriptions, CancellationToken.None);

        snapshot.Should().NotBeNull();

        var labItem = snapshot!.Items.Single(i => i.Kind == "labResult");
        labItem.Notes.Should().NotContain("###").And.NotContain("**").And.NotContain("*");
        labItem.Notes.Should().Be("Pathologist Note Mild anemia noted — correlate with ferritin");
        labItem.Detail.Should().NotContain("###").And.NotContain("**").And.Contain("Mild anemia noted");

        var rxItem = snapshot.Items.Single(i => i.Kind == "prescription");
        rxItem.Notes.Should().NotContain("**").And.NotContain("*");
        rxItem.Notes.Should().Contain("Take with Vitamin C").And.Contain("Avoid tea/coffee");
        rxItem.Attributes.Should().ContainKey("diagnosis");
        rxItem.Attributes!["diagnosis"].Should().Be("Iron Deficiency Anemia Mild");

        var rxLine = rxItem.Children!.Single();
        rxLine.Notes.Should().Be("Take 1 tablet once daily after breakfast");
    }
}
