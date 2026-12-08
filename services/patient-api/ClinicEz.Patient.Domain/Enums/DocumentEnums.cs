namespace ClinicEz.Patient.Domain.Enums;

/// <summary>Lifecycle of a lab request slip, mirrored from the laboratory/clinic that owns the order.</summary>
public enum LabSlipStage
{
    Issued, Routed, Claimed, AwaitingPayment, Paid, SpecimenCollected,
    InProcess, ResultFinalized, ExternalSubmitted, Reviewed, Rejected, Cancelled
}

/// <summary>Lifecycle of a prescription, mirrored from the pharmacy that fills it.</summary>
public enum PrescriptionStage { Issued, Accepted, PartiallyAccepted, Rejected, Dispensed, ExternalDispensed }

/// <summary>Where a lab result came from. Derived from the delivery channel, never supplied by a caller.</summary>
public enum ResultProvenance { ClinicEzLab, ExternalLab, PatientUploaded }

/// <summary>ClinicEZ-lab results arrive Verified; external and patient uploads stay Unverified until the ordering doctor reviews.</summary>
public enum ResultVerification { Verified, Unverified, Rejected }

/// <summary>The categories of a patient's record a grant covers. Values match the contract's <c>SharingScopes</c>.</summary>
[Flags]
public enum AccessScopes
{
    None = 0,
    Demographics = 1,
    Allergies = 2,
    Medications = 4,
    Conditions = 8,
    Immunizations = 16,
    LabResults = 32,
    Prescriptions = 64,
    Vitals = 128,
    GovernmentIds = 256,
    Addresses = 512,
    EmergencyContacts = 1024,
    SurgicalHistory = 2048,
    FamilyHistory = 4096,
    SocialHistory = 8192,
    Disabilities = 16384,
    TravelHistory = 32768,
    ReproductiveHealth = 65536,
    MentalHealth = 131072,
    DentalVision = 262144,
    ImagingResults = 524288,
    Consultations = 1048576,
    PhysicalExams = 2097152,
    NcdQuestionnaire = 4194304,
    ClinicalAssessments = 8388608,
    All = Demographics
        | GovernmentIds
        | Addresses
        | EmergencyContacts
        | Allergies
        | Medications
        | Conditions
        | SurgicalHistory
        | FamilyHistory
        | SocialHistory
        | Disabilities
        | TravelHistory
        | ReproductiveHealth
        | MentalHealth
        | DentalVision
        | Immunizations
        | LabResults
        | ImagingResults
        | Prescriptions
        | Vitals
        | Consultations
        | PhysicalExams
        | NcdQuestionnaire
        | ClinicalAssessments
}

/// <summary>How a facility came to hold a grant on the patient's data.</summary>
public enum AccessGrantSource { Qr, Booking, Manual }