using Microsoft.EntityFrameworkCore;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Patient.Infrastructure.Persistence;

namespace ClinicEz.Patient.Infrastructure.Persistence.Repositories;

using Patient = ClinicEz.Patient.Domain.Entities.Patient;

public sealed class PatientRepository : BaseRepository<Patient>, IPatientRepository
{
    public PatientRepository(ApplicationDbContext context) : base(context) { }

    public Task<Patient?> GetByClerkUserIdAsync(string clerkUserId, CancellationToken cancellationToken = default)
        => Context.Patients
            .FirstOrDefaultAsync(p => p.ClerkUserId == clerkUserId, cancellationToken);

    public async Task<Patient?> GetSingleUnlinkedByVerifiedEmailsAsync(
        IReadOnlyCollection<string> verifiedEmails,
        CancellationToken cancellationToken = default)
    {
        if (verifiedEmails is null || verifiedEmails.Count == 0)
            return null;

        var normalized = verifiedEmails
            .Where(e => !string.IsNullOrWhiteSpace(e))
            .Select(e => e.Trim().ToLowerInvariant())
            .Distinct()
            .ToArray();

        if (normalized.Length == 0)
            return null;

        var matches = await Context.Patients
            .Where(p => p.ClerkUserId == null
                        && p.ManagedByPatientId == null
                        && p.Email != null
                        && normalized.Contains(p.Email.ToLower()))
            .Take(2)
            .ToListAsync(cancellationToken);

        return matches.Count == 1 ? matches[0] : null;
    }

    public Task<Patient?> GetByClerkUserIdWithDetailsAsync(string clerkUserId, CancellationToken cancellationToken = default)
        => Context.Patients
            .Include(p => p.Addresses)
            .Include(p => p.GovernmentIds)
            .Include(p => p.Allergies)
            .Include(p => p.ClinicMemberships)
            .Include(p => p.ManagedDependents)
                .ThenInclude(d => d.Addresses)
            .Include(p => p.ManagedDependents)
                .ThenInclude(d => d.GovernmentIds)
            .Include(p => p.ManagedDependents)
                .ThenInclude(d => d.Allergies)
            .Include(p => p.ManagedDependents)
                .ThenInclude(d => d.ClinicMemberships)
            .FirstOrDefaultAsync(p => p.ClerkUserId == clerkUserId, cancellationToken);

    public Task<Patient?> GetForMeByClerkUserIdAsync(string clerkUserId, CancellationToken cancellationToken = default)
        => Context.Patients
            .AsNoTracking()
            .AsSplitQuery()
            .Include(p => p.Addresses)
            .Include(p => p.GovernmentIds)
            .Include(p => p.Allergies)
            .Include(p => p.ClinicMemberships)
                .ThenInclude(m => m.Clinic)
            .Include(p => p.ManagedDependents)
                .ThenInclude(d => d.ClinicMemberships)
                    .ThenInclude(m => m.Clinic)
            .FirstOrDefaultAsync(p => p.ClerkUserId == clerkUserId, cancellationToken);

    public Task<Patient?> GetByClinicEzIdAsync(string clinicEzId, CancellationToken cancellationToken = default)
        => Context.Patients
            .FirstOrDefaultAsync(p => p.ClinicEzId == clinicEzId, cancellationToken);

    public Task<bool> IsOwnedByAsync(Guid patientId, string clerkUserId, CancellationToken cancellationToken = default)
        => Context.Patients
            .AnyAsync(p => p.Id == patientId && (
                p.ClerkUserId == clerkUserId ||
                (p.ManagedByPatientId != null && p.ManagedByPatient!.ClerkUserId == clerkUserId)
            ), cancellationToken);

    public Task<Patient?> GetWithProfileAsync(Guid id, CancellationToken cancellationToken = default)
        => Context.Patients
            .Include(p => p.GovernmentIds)
            .Include(p => p.Addresses)
            .Include(p => p.EmergencyContacts)
            .Include(p => p.HealthcareProviders)
            .Include(p => p.Allergies)
            .Include(p => p.Medications)
            .Include(p => p.SurgicalHistories)
            .Include(p => p.PastIllnesses)
            .Include(p => p.ChronicConditions)
            .Include(p => p.FamilyHistories)
            .Include(p => p.ImmunizationsSelf)
            .Include(p => p.Disabilities)
            .Include(p => p.TravelHistories)
            .Include(p => p.ContraceptiveHistories)
            .Include(p => p.Pregnancies)
            .Include(p => p.SocialHistory)
            .Include(p => p.Occupation)
            .Include(p => p.ObstetricProfile)
            .Include(p => p.MaleReproductive)
            .Include(p => p.DentalVision)
            .Include(p => p.MentalHealthProfile)
            .Include(p => p.NcdQuestionnaire)
            .Include(p => p.VitalSigns)
            .FirstOrDefaultAsync(p => p.Id == id, cancellationToken);

    public async Task<IReadOnlyList<VitalSigns>> GetRecentVitalsAsync(Guid patientId, int take, CancellationToken cancellationToken = default)
        => await Context.VitalSigns.AsNoTracking()
            .Where(v => v.PatientId == patientId)
            .OrderByDescending(v => v.RecordedAt)
            .Take(take)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<VaccinationAdministered>> GetVaccinationsAdministeredAsync(Guid patientId, CancellationToken cancellationToken = default)
        => await Context.VaccinationsAdministered.AsNoTracking()
            .Where(v => v.PatientId == patientId)
            .OrderByDescending(v => v.DateAdministered)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<Consultation>> GetRecentConsultationsAsync(Guid patientId, int take, CancellationToken cancellationToken = default)
        => await Context.Consultations.AsNoTracking()
            .Where(c => c.PatientId == patientId)
            .OrderByDescending(c => c.ConsultedAt)
            .Take(take)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<ImagingResult>> GetRecentImagingResultsAsync(Guid patientId, int take, CancellationToken cancellationToken = default)
        => await Context.ImagingResults.AsNoTracking()
            .Where(i => i.PatientId == patientId)
            .OrderByDescending(i => i.PerformedAt)
            .Take(take)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<PatientPhysicalExamProfile>> GetPhysicalExamProfilesAsync(Guid patientId, int take, CancellationToken cancellationToken = default)
        => await Context.PatientPhysicalExamProfiles.AsNoTracking()
            .Where(p => p.PatientId == patientId)
            .OrderByDescending(p => p.ExamDate)
            .Take(take)
            .ToListAsync(cancellationToken);

    public async Task<IReadOnlyList<ClinicalAssessment>> GetClinicalAssessmentsAsync(Guid patientId, int take, CancellationToken cancellationToken = default)
        => await Context.ClinicalAssessments.AsNoTracking()
            .Where(a => a.PatientId == patientId)
            .OrderByDescending(a => a.Date)
            .Take(take)
            .ToListAsync(cancellationToken);
}
