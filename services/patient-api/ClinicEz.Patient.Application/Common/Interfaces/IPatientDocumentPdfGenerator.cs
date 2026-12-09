using ClinicEz.Patient.Domain.Entities;

namespace ClinicEz.Patient.Application.Common.Interfaces;

/// <summary>
/// Renders authenticated patient-facing PDF copies for clinic-issued documents (Prescriptions, Lab Requests,
/// Medical Certificates, and Lab Results without raw attached binaries).
/// </summary>
public interface IPatientDocumentPdfGenerator
{
    byte[] GeneratePrescriptionPdf(PrescriptionDocument rx, Domain.Entities.Patient? patient);
    byte[] GenerateLabRequestPdf(LabRequestSlip slip, Domain.Entities.Patient? patient);
    byte[] GenerateMedicalCertificatePdf(MedicalCertificate cert, Domain.Entities.Patient? patient);
    byte[] GenerateReferralLetterPdf(ReferralLetter referral, Domain.Entities.Patient? patient);
    byte[] GenerateLabResultPdf(LabResultReport report, Domain.Entities.Patient? patient);
}
