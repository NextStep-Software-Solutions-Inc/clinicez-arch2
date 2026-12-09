using ClinicEz.Patient.Domain.Common;

namespace ClinicEz.Patient.Domain.Entities;

/// <summary>The patient's copy of a referral letter issued by a clinic or practitioner.</summary>
public sealed class ReferralLetter : BaseEntity, IPatientEncryptedDocumentFile
{
    public Guid PatientId { get; set; }
    public Patient Patient { get; set; } = null!;

    /// <summary>Id of the referral letter at the issuer; the idempotency key for upserts.</summary>
    public Guid ReferralId { get; set; }
    public string ReferralNumber { get; set; } = string.Empty;

    public string IssuerTenantId { get; set; } = string.Empty;
    public string IssuerFacilityId { get; set; } = string.Empty;
    public string IssuerName { get; set; } = string.Empty;
    public string ReferringDoctorName { get; set; } = string.Empty;
    public string ReferringDoctorPrcLicense { get; set; } = string.Empty;

    public string? ReferredToDoctor { get; set; }
    public string ReferredToFacility { get; set; } = string.Empty;
    public string ReferredDepartment { get; set; } = string.Empty;
    public string Urgency { get; set; } = "Routine";
    public string ReasonForReferral { get; set; } = string.Empty;
    public string ProvisionalDiagnosis { get; set; } = string.Empty;
    public string ClinicalSummary { get; set; } = string.Empty;
    public string? CurrentMedications { get; set; }
    public string? AttachedDiagnostics { get; set; }

    public DateTime ReferralDate { get; set; }
    public DateTime IssuedAt { get; set; }

    public string? VerificationToken { get; set; }
    public string? VerificationUrl { get; set; }

    public string? FileStorageKey { get; set; }
    public string? FileName { get; set; }
    public string? FileContentType { get; set; }
    public string? EncryptionAlgorithm { get; set; } = "AES-256-GCM";
    public string? EncryptionIvBase64 { get; set; }
    public string? EncryptionTagBase64 { get; set; }
    public string? EncryptedHash { get; set; }
    public long? EncryptedSizeBytes { get; set; }
    public string? WrappedKeyJson { get; set; }
}
