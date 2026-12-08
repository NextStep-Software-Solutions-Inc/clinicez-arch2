using ClinicEz.Patient.Domain.Entities;

namespace ClinicEz.Patient.Domain.Interfaces;

public interface IPatientRepository : IBaseRepository<ClinicEz.Patient.Domain.Entities.Patient>
{
    Task<ClinicEz.Patient.Domain.Entities.Patient?> GetByClerkUserIdAsync(string clerkUserId, CancellationToken cancellationToken = default);
    Task<ClinicEz.Patient.Domain.Entities.Patient?> GetByClerkUserIdWithDetailsAsync(string clerkUserId, CancellationToken cancellationToken = default);

    /// <summary>
    /// Finds a single unambiguous unlinked primary patient (ClerkUserId == null, ManagedByPatientId == null)
    /// matching one of the caller's Clerk-verified email addresses. Returns null if 0 or >1 records match.
    /// </summary>
    Task<ClinicEz.Patient.Domain.Entities.Patient?> GetSingleUnlinkedByVerifiedEmailsAsync(
        IReadOnlyCollection<string> verifiedEmails,
        CancellationToken cancellationToken = default);

    /// <summary>Retrieves the caller's own patient record for intake autofill with data-minimized child collections (Addresses, GovernmentIds, Allergies).</summary>
    Task<ClinicEz.Patient.Domain.Entities.Patient?> GetForMeByClerkUserIdAsync(string clerkUserId, CancellationToken cancellationToken = default);

    /// <summary>The patient with this ClinicEzId (as stored, e.g. <c>CE-AB12-CD34</c>), or null.</summary>
    Task<ClinicEz.Patient.Domain.Entities.Patient?> GetByClinicEzIdAsync(string clinicEzId, CancellationToken cancellationToken = default);
    Task<ClinicEz.Patient.Domain.Entities.Patient?> GetWithProfileAsync(Guid id, CancellationToken cancellationToken = default);

    /// <summary>True when the patient <paramref name="patientId"/> exists and is linked to the given Clerk user.</summary>
    Task<bool> IsOwnedByAsync(Guid patientId, string clerkUserId, CancellationToken cancellationToken = default);

    /// <summary>The patient's most recent vital-sign measurements, newest first.</summary>
    Task<IReadOnlyList<VitalSigns>> GetRecentVitalsAsync(Guid patientId, int take, CancellationToken cancellationToken = default);

    /// <summary>Vaccinations a facility administered to the patient, newest first.</summary>
    Task<IReadOnlyList<VaccinationAdministered>> GetVaccinationsAdministeredAsync(Guid patientId, CancellationToken cancellationToken = default);

    /// <summary>The patient's most recent completed consultations, newest first.</summary>
    Task<IReadOnlyList<Consultation>> GetRecentConsultationsAsync(Guid patientId, int take, CancellationToken cancellationToken = default);

    /// <summary>The patient's most recent imaging results, newest first.</summary>
    Task<IReadOnlyList<ImagingResult>> GetRecentImagingResultsAsync(Guid patientId, int take, CancellationToken cancellationToken = default);

    /// <summary>The patient's documented physical examinations, newest first.</summary>
    Task<IReadOnlyList<PatientPhysicalExamProfile>> GetPhysicalExamProfilesAsync(Guid patientId, int take, CancellationToken cancellationToken = default);

    /// <summary>The patient's clinical assessments and preventive screenings, newest first.</summary>
    Task<IReadOnlyList<ClinicalAssessment>> GetClinicalAssessmentsAsync(Guid patientId, int take, CancellationToken cancellationToken = default);
}
