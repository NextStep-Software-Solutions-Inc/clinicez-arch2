using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Exceptions;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Allergies.Dtos;
using ClinicEz.Clinic.Application.Features.CustomFields.Validation;
using ClinicEz.Clinic.Application.Features.Patients.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Patients.Commands;

public sealed record UpdateClinicPatientCommand(
    Guid Id,
    string FirstName,
    string LastName,
    string? MiddleName,
    string? Suffix,
    DateOnly? DateOfBirth,
    string Sex,
    string? CivilStatus,
    string ContactNumber,
    string? Email,
    string? AddressLine = null,
    string? Barangay = null,
    string? City = null,
    string? Province = null,
    string? EmergencyContactName = null,
    string? EmergencyContactPhone = null,
    string? EmergencyContactRelationship = null,
    string? PhilHealthNumber = null,
    string? SeniorCitizenId = null,
    string? PwdId = null,
    string? BloodType = null,
    string? Allergies = null,
    string? ChronicConditions = null,
    string? Alerts = null,
    System.Collections.Generic.Dictionary<string, object?>? CustomFields = null,
    string? VerificationStatus = null,
    System.Collections.Generic.List<MedicalHistoryEntryDto>? MedicalHistories = null,
    string? GenderIdentity = null,
    List<PatientAddressDto>? Addresses = null,
    List<PatientGuardianDto>? Guardians = null,
    List<CreateAllergyRequest>? StructuredAllergies = null,
    DateTime? ExpectedUpdatedAt = null) : IRequest<ClinicPatientDto>;

public sealed class UpdateClinicPatientCommandHandler : IRequestHandler<UpdateClinicPatientCommand, ClinicPatientDto>
{
    private readonly IRepository<Patient> _patientRepo;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IRepository<PatientMedicalHistory>? _medicalRepo;
    private readonly IClinicContext? _clinicContext;
    private readonly IRepository<CustomFieldDefinition>? _customFieldRepo;
    private readonly IRepository<PatientAllergy>? _allergyRepo;
    private readonly IRepository<PatientLinkRequest>? _linkRequestRepo;
    private readonly IPatientLinkResolutionPublisher? _linkResolutionPublisher;

    public UpdateClinicPatientCommandHandler(
        IRepository<Patient> patientRepo,
        IUnitOfWork unitOfWork,
        IRepository<PatientMedicalHistory>? medicalRepo = null,
        IClinicContext? clinicContext = null,
        IRepository<CustomFieldDefinition>? customFieldRepo = null,
        IRepository<PatientAllergy>? allergyRepo = null,
        IRepository<PatientLinkRequest>? linkRequestRepo = null,
        IPatientLinkResolutionPublisher? linkResolutionPublisher = null)
    {
        _patientRepo = patientRepo;
        _unitOfWork = unitOfWork;
        _medicalRepo = medicalRepo;
        _clinicContext = clinicContext;
        _customFieldRepo = customFieldRepo;
        _allergyRepo = allergyRepo;
        _linkRequestRepo = linkRequestRepo;
        _linkResolutionPublisher = linkResolutionPublisher;
    }

    public async Task<ClinicPatientDto> Handle(UpdateClinicPatientCommand request, CancellationToken ct)
    {
        var gateKey = ClinicConcurrencyGate.PatientWriteKey(_clinicContext?.ClinicId ?? Guid.Empty, request.Id);
        return await ClinicConcurrencyGate.ExecuteAsync(gateKey, () => HandleCoreAsync(request, ct), ct);
    }

    private async Task<ClinicPatientDto> HandleCoreAsync(UpdateClinicPatientCommand request, CancellationToken ct)
    {
        var patient = await _patientRepo.Query()
            .Include(p => p.MedicalHistories)
            .Include(p => p.Alerts)
            .Include(p => p.Allergies)
            .Include(p => p.Addresses)
            .Include(p => p.Guardians)
            .Include(p => p.PhilHealthMembership)
            .FirstOrDefaultAsync(p => p.Id == request.Id, ct);

        if (patient == null)
        {
            throw new KeyNotFoundException($"Patient with ID {request.Id} was not found.");
        }

        if (request.ExpectedUpdatedAt.HasValue)
        {
            var currentVersion = (patient.UpdatedAt ?? patient.CreatedAt).ToUniversalTime();
            var expectedVersion = request.ExpectedUpdatedAt.Value.ToUniversalTime();
            if (Math.Abs((currentVersion - expectedVersion).TotalMilliseconds) > 1.0)
            {
                throw new ConcurrencyConflictException(
                    "Patient",
                    patient.Id,
                    currentVersion,
                    "This patient record was updated by another user. Reload the latest details before saving.");
            }
        }

        // Safely merge and validate CustomFields on a cloned dictionary first so validation failures
        // never partially mutate the tracked entity, and assigning a new reference guarantees EF Core
        // ChangeTracker persists key removals and updates to PostgreSQL.
        var nextCustomFields = patient.CustomFields != null
            ? new System.Collections.Generic.Dictionary<string, object?>(patient.CustomFields)
            : new System.Collections.Generic.Dictionary<string, object?>();

        // 1. If explicit CustomFields dictionary is provided in request, merge keys to preserve existing data (e.g. yakap_enlistments)
        if (request.CustomFields != null)
        {
            if (_customFieldRepo != null)
            {
                var staticContext = new PatientStaticContext(
                    Sex: string.IsNullOrWhiteSpace(request.Sex) ? patient.Sex.ToString() : request.Sex,
                    CivilStatus: request.CivilStatus ?? patient.CivilStatus?.ToString(),
                    DateOfBirth: request.DateOfBirth);

                await CustomFieldValueValidator.MergeAndValidateForUpdateAsync(
                    nextCustomFields,
                    request.CustomFields,
                    _customFieldRepo,
                    "Patient",
                    staticContext,
                    ct);
            }
            else
            {
                foreach (var kvp in request.CustomFields)
                {
                    nextCustomFields[kvp.Key] = kvp.Value;
                }
            }
        }

        // 2. If address/contact parameters are explicitly passed, update them in nextCustomFields
        if (request.AddressLine != null)
            nextCustomFields["primary_address_line"] = string.IsNullOrWhiteSpace(request.AddressLine) ? null : request.AddressLine.Trim();

        if (request.Barangay != null)
            nextCustomFields["primary_barangay"] = string.IsNullOrWhiteSpace(request.Barangay) ? null : request.Barangay.Trim();

        if (request.City != null)
            nextCustomFields["primary_city"] = string.IsNullOrWhiteSpace(request.City) ? null : request.City.Trim();

        if (request.Province != null)
            nextCustomFields["primary_province"] = string.IsNullOrWhiteSpace(request.Province) ? null : request.Province.Trim();

        if (request.EmergencyContactName != null)
            nextCustomFields["emergency_contact_name"] = string.IsNullOrWhiteSpace(request.EmergencyContactName) ? null : request.EmergencyContactName.Trim();

        if (request.EmergencyContactPhone != null)
            nextCustomFields["emergency_contact_phone"] = string.IsNullOrWhiteSpace(request.EmergencyContactPhone) ? null : request.EmergencyContactPhone.Trim();

        if (request.EmergencyContactRelationship != null)
            nextCustomFields["emergency_contact_relationship"] = string.IsNullOrWhiteSpace(request.EmergencyContactRelationship) ? null : request.EmergencyContactRelationship.Trim();

        if (request.EmergencyContactName != null)
            patient.EmergencyContactName = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(request.EmergencyContactName);
        if (request.EmergencyContactPhone != null)
            patient.EmergencyContactNumber = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(request.EmergencyContactPhone);
        if (request.EmergencyContactRelationship != null)
            patient.EmergencyContactRelationship = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(request.EmergencyContactRelationship);

        patient.FirstName = request.FirstName.Trim();
        patient.LastName = request.LastName.Trim();
        patient.MiddleName = request.MiddleName?.Trim();
        patient.Suffix = request.Suffix?.Trim();
        patient.DateOfBirth = request.DateOfBirth;
        if (!string.IsNullOrWhiteSpace(request.Sex))
        {
            patient.Sex = RegisterClinicPatientCommandHandler.ParseBiologicalSex(request.Sex);
        }
        if (request.GenderIdentity != null)
        {
            patient.GenderIdentity = RegisterClinicPatientCommandHandler.NormalizeGenderIdentity(request.GenderIdentity);
        }
        var parsedCivilStatus = RegisterClinicPatientCommandHandler.ParseCivilStatus(request.CivilStatus);
        if (parsedCivilStatus.HasValue) patient.CivilStatus = parsedCivilStatus.Value; else if (request.CivilStatus == null) patient.CivilStatus = null;
        patient.ContactNumber = request.ContactNumber.Trim();
        patient.Email = request.Email?.Trim();

        var resolvedTenantId = patient.TenantId ?? _clinicContext?.TenantId ?? "default";
        var resolvedClinicId = patient.ClinicId != Guid.Empty ? patient.ClinicId : (_clinicContext?.ClinicId ?? Guid.Empty);
        var resolvedActor = !string.IsNullOrWhiteSpace(_clinicContext?.StaffName)
            ? _clinicContext.StaffName!.Trim()
            : _clinicContext?.StaffId?.ToString() ?? "ClinicStaff";

        patient.PhilHealthNumber = request.PhilHealthNumber?.Trim();
        if (patient.PhilHealthMembership != null)
        {
            if (!string.IsNullOrWhiteSpace(patient.PhilHealthNumber))
            {
                patient.PhilHealthMembership.MemberPin = patient.PhilHealthNumber;
                patient.PhilHealthMembership.UpdatedAt = DateTime.UtcNow;
                patient.PhilHealthMembership.UpdatedBy = resolvedActor;
            }
            else if (patient.PhilHealthMembership.MemberType == PhilHealthMemberType.DD
                     || !string.IsNullOrWhiteSpace(patient.PhilHealthMembership.PrincipalMemberPin))
            {
                patient.PhilHealthMembership.MemberPin = string.Empty;
                patient.PhilHealthMembership.UpdatedAt = DateTime.UtcNow;
                patient.PhilHealthMembership.UpdatedBy = resolvedActor;
            }
            else
            {
                patient.PhilHealthMembership.MemberPin = string.Empty;
                patient.PhilHealthMembership.IsDeleted = true;
                patient.PhilHealthMembership.DeletedAt = DateTime.UtcNow;
                patient.PhilHealthMembership.DeletedBy = resolvedActor;
            }
        }
        patient.SeniorCitizenId = request.SeniorCitizenId?.Trim();
        patient.PwdId = request.PwdId?.Trim();
        if (BloodTypeParser.TryParse(request.BloodType, out var bt))
        {
            patient.BloodType = bt;
        }
        else if (string.IsNullOrWhiteSpace(request.BloodType))
        {
            patient.BloodType = null;
        }
        patient.CustomFields = nextCustomFields;

        var previousVerificationStatus = patient.VerificationStatus;
        if (!string.IsNullOrWhiteSpace(request.VerificationStatus) && Enum.TryParse<PatientVerificationStatus>(request.VerificationStatus, true, out var vs))
        {
            patient.VerificationStatus = vs;
            if (vs != previousVerificationStatus && (vs == PatientVerificationStatus.Verified || vs == PatientVerificationStatus.Rejected))
            {
                var verifiedNow = DateTime.UtcNow;
                patient.VerifiedAt = verifiedNow;
                patient.VerifiedByStaffId = _clinicContext?.StaffId;
                patient.VerifiedByStaffName = resolvedActor;

                var isApproved = vs == PatientVerificationStatus.Verified;
                PatientLinkRequest? linkReq = null;
                if (_linkRequestRepo != null && patient.CloudPatientId.HasValue && patient.CloudPatientId.Value != Guid.Empty)
                {
                    linkReq = await _linkRequestRepo.Query()
                        .Where(r => !r.IsDeleted &&
                                    r.ClinicId == patient.ClinicId &&
                                    r.CloudPatientId == patient.CloudPatientId.Value &&
                                    r.Status == PatientLinkRequestStatus.PendingReview)
                        .OrderByDescending(r => r.RequestedAtUtc)
                        .FirstOrDefaultAsync(ct);

                    if (linkReq != null)
                    {
                        linkReq.Status = isApproved ? PatientLinkRequestStatus.Approved : PatientLinkRequestStatus.Rejected;
                        linkReq.MatchedPatientId = isApproved ? patient.Id : null;
                        linkReq.RejectionReason = isApproved ? null : "Declined during clinic patient verification.";
                        linkReq.ReviewedByStaffId = _clinicContext?.StaffId;
                        linkReq.ReviewedByStaffName = resolvedActor;
                        linkReq.ReviewedAtUtc = verifiedNow;
                        linkReq.UpdatedAt = verifiedNow;
                        linkReq.UpdatedBy = resolvedActor;
                    }
                }

                if (_linkResolutionPublisher != null && patient.CloudPatientId.HasValue && patient.CloudPatientId.Value != Guid.Empty)
                {
                    await _linkResolutionPublisher.PublishResolvedAsync(
                        linkReq?.Id ?? patient.Id,
                        patient.CloudPatientId.Value,
                        linkReq?.ClinicEzId ?? patient.ClinicEzId ?? string.Empty,
                        isApproved ? patient.Id : null,
                        isApproved ? "Approved" : "Rejected",
                        isApproved ? null : "Declined during clinic patient verification.",
                        resolvedActor,
                        ct);
                }
            }
        }

        if (request.StructuredAllergies != null)
        {
            var incomingAllergies = request.StructuredAllergies
                .Where(a => !string.IsNullOrWhiteSpace(a.Allergen))
                .ToList();

            var existingAllergies = patient.Allergies?.ToList() ?? new List<PatientAllergy>();
            var matchedAllergyIds = new HashSet<Guid>();

            foreach (var allergyReq in incomingAllergies)
            {
                var category = Enum.TryParse<AllergyCategory>(allergyReq.Category, true, out var parsedCategory)
                    ? parsedCategory
                    : AllergyCategory.Medication;

                var severity = Enum.TryParse<AllergySeverity>(allergyReq.Severity, true, out var parsedSeverity)
                    ? parsedSeverity
                    : (allergyReq.IsAnaphylactic ? AllergySeverity.LifeThreatening : AllergySeverity.Moderate);

                var normalizedAllergen = allergyReq.Allergen.Trim();

                var existing = existingAllergies.FirstOrDefault(e =>
                                   e.Id != Guid.Empty &&
                                   !matchedAllergyIds.Contains(e.Id) &&
                                   e.Category == category &&
                                   string.Equals(e.Allergen, normalizedAllergen, StringComparison.OrdinalIgnoreCase))
                               ?? existingAllergies.FirstOrDefault(e =>
                                   e.Id != Guid.Empty &&
                                   !matchedAllergyIds.Contains(e.Id) &&
                                   string.Equals(e.Allergen, normalizedAllergen, StringComparison.OrdinalIgnoreCase));

                if (existing != null)
                {
                    matchedAllergyIds.Add(existing.Id);
                    existing.Category = category;
                    existing.Allergen = normalizedAllergen;
                    existing.AllergenDrugCode = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(allergyReq.AllergenDrugCode);
                    existing.Severity = severity;
                    existing.ReactionManifestation = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(allergyReq.ReactionManifestation);
                    existing.IsAnaphylactic = allergyReq.IsAnaphylactic || severity == AllergySeverity.LifeThreatening;
                    existing.OnsetDate = allergyReq.OnsetDate;
                    existing.Notes = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(allergyReq.Notes);
                    existing.Status = AllergyStatus.Active;
                    existing.IsDeleted = false;
                    existing.DeletedAt = null;
                    existing.DeletedBy = null;
                    existing.UpdatedAt = DateTime.UtcNow;
                    existing.UpdatedBy = resolvedActor;
                }
                else
                {
                    var newAllergy = new PatientAllergy
                    {
                        Id = _allergyRepo != null ? Guid.NewGuid() : Guid.Empty,
                        TenantId = resolvedTenantId,
                        ClinicId = resolvedClinicId,
                        PatientId = patient.Id,
                        Category = category,
                        Allergen = normalizedAllergen,
                        AllergenDrugCode = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(allergyReq.AllergenDrugCode),
                        Severity = severity,
                        ReactionManifestation = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(allergyReq.ReactionManifestation),
                        IsAnaphylactic = allergyReq.IsAnaphylactic || severity == AllergySeverity.LifeThreatening,
                        Status = AllergyStatus.Active,
                        OnsetDate = allergyReq.OnsetDate,
                        Notes = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(allergyReq.Notes),
                        CreatedAt = DateTime.UtcNow,
                        CreatedBy = resolvedActor
                    };

                    (patient.Allergies ??= new List<PatientAllergy>()).Add(newAllergy);
                    if (_allergyRepo != null)
                    {
                        await _allergyRepo.AddAsync(newAllergy, ct);
                    }
                }
            }

            foreach (var existing in existingAllergies.Where(e => e.Id != Guid.Empty && !matchedAllergyIds.Contains(e.Id)))
            {
                existing.Status = AllergyStatus.Inactive;
                existing.IsDeleted = true;
                existing.DeletedAt = DateTime.UtcNow;
                existing.DeletedBy = resolvedActor;
            }
        }
        else if (request.Allergies != null)
        {
            var allergens = request.Allergies.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();

            if (patient.Allergies != null)
            {
                foreach (var existing in patient.Allergies.Where(e => e.Id != Guid.Empty))
                {
                    if (!allergens.Any(a => string.Equals(a, existing.Allergen, StringComparison.OrdinalIgnoreCase)))
                    {
                        existing.Status = AllergyStatus.Inactive;
                        existing.IsDeleted = true;
                        existing.DeletedAt = DateTime.UtcNow;
                        existing.DeletedBy = resolvedActor;
                    }
                    else
                    {
                        existing.Status = AllergyStatus.Active;
                        existing.IsDeleted = false;
                        existing.DeletedAt = null;
                        existing.DeletedBy = null;
                    }
                }
            }

            foreach (var a in allergens)
            {
                if (patient.Allergies == null || !patient.Allergies.Any(existing => string.Equals(existing.Allergen, a, StringComparison.OrdinalIgnoreCase)))
                {
                    var newAllergy = new PatientAllergy
                    {
                        Id = _allergyRepo != null ? Guid.NewGuid() : Guid.Empty,
                        TenantId = resolvedTenantId,
                        ClinicId = resolvedClinicId,
                        PatientId = patient.Id,
                        Category = AllergyCategory.Other,
                        Allergen = a,
                        Severity = AllergySeverity.Moderate,
                        Status = AllergyStatus.Active,
                        CreatedAt = DateTime.UtcNow,
                        CreatedBy = resolvedActor
                    };
                    (patient.Allergies ??= new List<PatientAllergy>()).Add(newAllergy);
                    if (_allergyRepo != null)
                    {
                        await _allergyRepo.AddAsync(newAllergy, ct);
                    }
                }
            }
        }

        if (request.Alerts != null)
        {
            var alertTitles = request.Alerts.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();

            if (patient.Alerts != null)
            {
                foreach (var existing in patient.Alerts.Where(e => e.Id != Guid.Empty))
                {
                    if (!alertTitles.Any(t => string.Equals(t, existing.Title, StringComparison.OrdinalIgnoreCase)))
                    {
                        existing.Status = PatientAlertStatus.Resolved;
                        existing.IsDeleted = true;
                        existing.DeletedAt = DateTime.UtcNow;
                        existing.DeletedBy = resolvedActor;
                    }
                    else
                    {
                        existing.Status = PatientAlertStatus.Active;
                        existing.IsDeleted = false;
                        existing.DeletedAt = null;
                        existing.DeletedBy = null;
                    }
                }
            }

            foreach (var title in alertTitles)
            {
                if (patient.Alerts == null || !patient.Alerts.Any(existing => string.Equals(existing.Title, title, StringComparison.OrdinalIgnoreCase)))
                {
                    (patient.Alerts ??= new List<PatientAlert>()).Add(new PatientAlert
                    {
                        TenantId = resolvedTenantId,
                        ClinicId = resolvedClinicId,
                        PatientId = patient.Id,
                        Title = title,
                        Category = PatientAlertCategory.ClinicalSafety,
                        Status = PatientAlertStatus.Active,
                        CreatedAt = DateTime.UtcNow,
                        CreatedBy = resolvedActor
                    });
                }
            }

            patient.HasActiveSafetyAlert = alertTitles.Count > 0;
        }

        if (request.MedicalHistories == null && !string.IsNullOrWhiteSpace(request.ChronicConditions))
        {
            var split = request.ChronicConditions.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            foreach (var cond in split)
            {
                if (!patient.MedicalHistories.Any(m => string.Equals(m.ConditionTitle, cond, StringComparison.OrdinalIgnoreCase)))
                {
                    var hist = new PatientMedicalHistory
                    {
                        Id = _medicalRepo != null ? Guid.NewGuid() : Guid.Empty,
                        TenantId = resolvedTenantId,
                        ClinicId = resolvedClinicId,
                        PatientId = patient.Id,
                        Category = MedicalHistoryCategory.MedicalHistory,
                        ConditionTitle = cond,
                        IsChronicNcd = true,
                        Status = ProblemStatus.Active,
                        CreatedAt = DateTime.UtcNow,
                        CreatedBy = resolvedActor
                    };
                    if (_medicalRepo != null) await _medicalRepo.AddAsync(hist, ct);
                    patient.MedicalHistories.Add(hist);
                }
            }
        }

        if (request.Addresses != null)
        {
            var incomingAddresses = request.Addresses
                .Where(RegisterClinicPatientCommandHandler.HasAddressContent)
                .GroupBy(a => RegisterClinicPatientCommandHandler.ParseAddressType(a.AddressType))
                .Select(g => (AddressType: g.Key, Dto: g.Last()))
                .ToList();

            var matchedAddressIds = new HashSet<Guid>();

            foreach (var (addressType, addr) in incomingAddresses)
            {
                var existing = patient.Addresses
                    .FirstOrDefault(a => !a.IsDeleted && a.AddressType == addressType);

                if (existing != null)
                {
                    matchedAddressIds.Add(existing.Id);
                    existing.IsSameAsPermanent = addr.IsSameAsPermanent;
                    existing.RegionPsgc = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.RegionPsgc);
                    existing.ProvincePsgc = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.ProvincePsgc);
                    existing.CityMunicipalityPsgc = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.CityMunicipalityPsgc);
                    existing.BarangayPsgc = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.BarangayPsgc);
                    existing.RegionName = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.RegionName);
                    existing.ProvinceName = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.ProvinceName);
                    existing.CityMunicipalityName = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.CityMunicipalityName);
                    existing.BarangayName = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.BarangayName);
                    existing.StreetAddress = addr.StreetAddress?.Trim() ?? string.Empty;
                    existing.ZipCode = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.ZipCode);
                    existing.UpdatedAt = DateTime.UtcNow;
                    existing.UpdatedBy = resolvedActor;
                }
                else
                {
                    patient.Addresses.Add(new PatientAddress
                    {
                        TenantId = resolvedTenantId,
                        ClinicId = resolvedClinicId,
                        PatientId = patient.Id,
                        AddressType = addressType,
                        IsSameAsPermanent = addr.IsSameAsPermanent,
                        RegionPsgc = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.RegionPsgc),
                        ProvincePsgc = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.ProvincePsgc),
                        CityMunicipalityPsgc = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.CityMunicipalityPsgc),
                        BarangayPsgc = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.BarangayPsgc),
                        RegionName = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.RegionName),
                        ProvinceName = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.ProvinceName),
                        CityMunicipalityName = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.CityMunicipalityName),
                        BarangayName = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.BarangayName),
                        StreetAddress = addr.StreetAddress?.Trim() ?? string.Empty,
                        ZipCode = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(addr.ZipCode),
                        CreatedAt = DateTime.UtcNow,
                        CreatedBy = resolvedActor
                    });
                }
            }

            foreach (var existing in patient.Addresses.Where(a => !a.IsDeleted && a.Id != Guid.Empty && !matchedAddressIds.Contains(a.Id)))
            {
                existing.IsDeleted = true;
                existing.DeletedAt = DateTime.UtcNow;
                existing.DeletedBy = resolvedActor;
            }
        }

        if (request.Guardians != null)
        {
            var incomingGuardians = request.Guardians
                .Where(RegisterClinicPatientCommandHandler.HasGuardianContent)
                .ToList();

            var activeGuardians = patient.Guardians.Where(g => !g.IsDeleted).ToList();
            var matchedGuardianIds = new HashSet<Guid>();

            foreach (var g in incomingGuardians)
            {
                PatientGuardian? existing = null;
                if (g.Id.HasValue && g.Id.Value != Guid.Empty)
                {
                    existing = activeGuardians.FirstOrDefault(e => e.Id == g.Id.Value && !matchedGuardianIds.Contains(e.Id));
                }

                if (existing == null && g.IsPrimaryGuardian)
                {
                    existing = activeGuardians.FirstOrDefault(e => e.IsPrimaryGuardian && !matchedGuardianIds.Contains(e.Id));
                }

                var relCode = RegisterClinicPatientCommandHandler.NormalizeGuardianRelationshipCode(g.RelationshipCode);

                if (existing != null)
                {
                    matchedGuardianIds.Add(existing.Id);
                    existing.FirstName = g.FirstName.Trim();
                    existing.LastName = g.LastName.Trim();
                    existing.MiddleName = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(g.MiddleName);
                    existing.Suffix = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(g.Suffix);
                    existing.BirthDate = g.BirthDate;
                    existing.Sex = string.IsNullOrWhiteSpace(g.Sex) ? null : RegisterClinicPatientCommandHandler.ParseBiologicalSex(g.Sex);
                    existing.ContactNumber = g.ContactNumber?.Trim() ?? string.Empty;
                    existing.RelationshipCode = relCode;
                    existing.RelationshipOtherSpecify = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(g.RelationshipOtherSpecify);
                    existing.PhilHealthPin = RegisterClinicPatientCommandHandler.NormalizeGuardianPin(g.PhilHealthPin);
                    existing.IsPrimaryGuardian = g.IsPrimaryGuardian;
                    existing.IsEmergencyContact = g.IsEmergencyContact;
                    existing.UpdatedAt = DateTime.UtcNow;
                    existing.UpdatedBy = resolvedActor;
                }
                else
                {
                    var newGuardian = new PatientGuardian
                    {
                        TenantId = resolvedTenantId,
                        ClinicId = resolvedClinicId,
                        PatientId = patient.Id,
                        FirstName = g.FirstName.Trim(),
                        LastName = g.LastName.Trim(),
                        MiddleName = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(g.MiddleName),
                        Suffix = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(g.Suffix),
                        BirthDate = g.BirthDate,
                        Sex = string.IsNullOrWhiteSpace(g.Sex) ? null : RegisterClinicPatientCommandHandler.ParseBiologicalSex(g.Sex),
                        ContactNumber = g.ContactNumber?.Trim() ?? string.Empty,
                        RelationshipCode = relCode,
                        RelationshipOtherSpecify = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(g.RelationshipOtherSpecify),
                        PhilHealthPin = RegisterClinicPatientCommandHandler.NormalizeGuardianPin(g.PhilHealthPin),
                        IsPrimaryGuardian = g.IsPrimaryGuardian,
                        IsEmergencyContact = g.IsEmergencyContact,
                        CreatedAt = DateTime.UtcNow,
                        CreatedBy = resolvedActor
                    };
                    patient.Guardians.Add(newGuardian);
                }
            }

            foreach (var existing in activeGuardians.Where(e => e.Id != Guid.Empty && !matchedGuardianIds.Contains(e.Id)))
            {
                existing.IsDeleted = true;
                existing.DeletedAt = DateTime.UtcNow;
                existing.DeletedBy = resolvedActor;
            }

            var primaryEmergencyGuardian = patient.Guardians.FirstOrDefault(g => !g.IsDeleted && g.IsEmergencyContact);
            if (primaryEmergencyGuardian != null && request.EmergencyContactName == null && string.IsNullOrWhiteSpace(patient.EmergencyContactName))
            {
                patient.EmergencyContactName = $"{primaryEmergencyGuardian.FirstName} {primaryEmergencyGuardian.LastName}".Trim();
                patient.EmergencyContactNumber = RegisterClinicPatientCommandHandler.NullIfWhiteSpace(primaryEmergencyGuardian.ContactNumber);
                patient.EmergencyContactRelationship = primaryEmergencyGuardian.RelationshipOtherSpecify ?? primaryEmergencyGuardian.RelationshipCode;
            }
        }

        var previousVersion = (patient.UpdatedAt ?? patient.CreatedAt).ToUniversalTime();
        var utcNow = DateTime.UtcNow;
        patient.UpdatedAt = utcNow > previousVersion ? utcNow : previousVersion.AddMilliseconds(1);
        patient.UpdatedBy = resolvedActor;

        if (request.MedicalHistories != null)
        {
            var existingEntries = _medicalRepo != null
                ? await _medicalRepo.Query(m => m.PatientId == patient.Id && m.Category == MedicalHistoryCategory.MedicalHistory)
                    .ToListAsync(ct)
                : patient.MedicalHistories
                    .Where(m => !m.IsDeleted && m.Category == MedicalHistoryCategory.MedicalHistory)
                    .ToList();

            var matchedExistingIds = new System.Collections.Generic.HashSet<Guid>();
            var updatedEntities = new System.Collections.Generic.List<PatientMedicalHistory>();

            foreach (var item in request.MedicalHistories)
            {
                if (string.IsNullOrWhiteSpace(item.ConditionTitle)) continue;

                PatientMedicalHistory? existing = null;

                // 1. Match by Id if provided
                if (item.Id.HasValue && item.Id.Value != Guid.Empty)
                {
                    existing = existingEntries.FirstOrDefault(e => e.Id == item.Id.Value && !matchedExistingIds.Contains(e.Id));
                }

                // 2. If not matched by Id, match statutory code (001-018, excluding 998 Others)
                if (existing == null && !string.IsNullOrWhiteSpace(item.PhilHealthMdiseaseCode) && item.PhilHealthMdiseaseCode.Trim() != "998")
                {
                    var code = item.PhilHealthMdiseaseCode.Trim();
                    existing = existingEntries.FirstOrDefault(e =>
                        !matchedExistingIds.Contains(e.Id) &&
                        string.Equals(e.PhilHealthMdiseaseCode, code, StringComparison.OrdinalIgnoreCase));
                }

                // 3. If not matched, match by specific description or condition title (for 998 Others or custom diagnoses)
                if (existing == null)
                {
                    var targetTitle = !string.IsNullOrWhiteSpace(item.SpecificDescription)
                        ? item.SpecificDescription.Trim()
                        : item.ConditionTitle.Trim();

                    existing = existingEntries.FirstOrDefault(e =>
                    {
                        if (matchedExistingIds.Contains(e.Id)) return false;
                        var existingTitle = !string.IsNullOrWhiteSpace(e.SpecificDescription)
                            ? e.SpecificDescription.Trim()
                            : e.ConditionTitle.Trim();
                        return string.Equals(existingTitle, targetTitle, StringComparison.OrdinalIgnoreCase);
                    });
                }

                if (existing != null)
                {
                    matchedExistingIds.Add(existing.Id);
                    existing.ConditionTitle = item.ConditionTitle.Trim();
                    existing.PhilHealthMdiseaseCode = item.PhilHealthMdiseaseCode?.Trim();
                    existing.Icd10Code = item.Icd10Code?.Trim();
                    existing.SpecificDescription = item.SpecificDescription?.Trim();
                    existing.OnsetDate = item.OnsetDate;
                    existing.Status = item.IsResolved ? ProblemStatus.Resolved : ProblemStatus.Active;
                    existing.ClinicalNotes = item.ClinicalNotes?.Trim();
                    existing.UpdatedAt = DateTime.UtcNow;
                    existing.UpdatedBy = resolvedActor;
                    updatedEntities.Add(existing);
                }
                else
                {
                    var newEntity = new PatientMedicalHistory
                    {
                        Id = _medicalRepo != null
                            ? (item.Id.HasValue && item.Id.Value != Guid.Empty ? item.Id.Value : Guid.NewGuid())
                            : Guid.Empty,
                        TenantId = resolvedTenantId,
                        ClinicId = resolvedClinicId,
                        PatientId = patient.Id,
                        Category = MedicalHistoryCategory.MedicalHistory,
                        ConditionTitle = item.ConditionTitle.Trim(),
                        PhilHealthMdiseaseCode = item.PhilHealthMdiseaseCode?.Trim(),
                        Icd10Code = item.Icd10Code?.Trim(),
                        SpecificDescription = item.SpecificDescription?.Trim(),
                        OnsetDate = item.OnsetDate,
                        Status = item.IsResolved ? ProblemStatus.Resolved : ProblemStatus.Active,
                        ClinicalNotes = item.ClinicalNotes?.Trim(),
                        CreatedAt = DateTime.UtcNow,
                        CreatedBy = resolvedActor
                    };
                    if (_medicalRepo != null)
                    {
                        await _medicalRepo.AddAsync(newEntity, ct);
                        matchedExistingIds.Add(newEntity.Id);
                    }
                    updatedEntities.Add(newEntity);
                }
            }

            foreach (var existing in existingEntries)
            {
                if (!matchedExistingIds.Contains(existing.Id))
                {
                    if (_medicalRepo != null)
                    {
                        _medicalRepo.Remove(existing);
                    }
                    else
                    {
                        existing.IsDeleted = true;
                        existing.DeletedAt = DateTime.UtcNow;
                        existing.DeletedBy = resolvedActor;
                    }
                }
            }

            foreach (var entity in updatedEntities)
            {
                if (entity.Id == Guid.Empty || !patient.MedicalHistories.Any(m => m.Id == entity.Id))
                {
                    patient.MedicalHistories.Add(entity);
                }
            }
        }

        await _unitOfWork.SaveChangesAsync(ct);

        return RegisterClinicPatientCommandHandler.MapToDto(patient);
    }
}
