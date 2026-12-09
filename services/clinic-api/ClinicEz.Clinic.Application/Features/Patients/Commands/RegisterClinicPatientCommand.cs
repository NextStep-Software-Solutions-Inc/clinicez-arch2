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
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Workspace;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Patients.Commands;

public sealed record RegisterClinicPatientCommand(
    string FirstName,
    string LastName,
    string? MiddleName,
    string? Suffix,
    DateOnly DateOfBirth,
    string Sex,
    string? CivilStatus,
    string ContactNumber,
    string? Email,
    string? AddressLine,
    string? Barangay,
    string? City,
    string? Province,
    string? EmergencyContactName,
    string? EmergencyContactPhone,
    string? EmergencyContactRelationship,
    string? PhilHealthNumber,
    string? SeniorCitizenId,
    string? PwdId,
    string? BloodType,
    string? Allergies,
    string? ChronicConditions,
    string? Alerts,
    Guid? CloudPatientId = null,
    System.Collections.Generic.Dictionary<string, object?>? CustomFields = null,
    string VerificationStatus = "Verified",
    List<CreateAllergyRequest>? StructuredAllergies = null,
    bool SendToTriage = false,
    string? Priority = "Normal",
    string? ChiefComplaint = null,
    List<MedicalHistoryEntryDto>? MedicalHistories = null,
    Guid? DoctorId = null,
    string? DoctorName = null,
    Guid? RoomId = null,
    string? RoomOrStation = null,
    DateOnly? QueueDate = null,
    string? LandlineNumber = null,
    string? MaidenLastName = null,
    string? PreferredName = null,
    string? Nationality = null,
    string? Religion = null,
    Guid? SyncPatientId = null,
    string? GenderIdentity = null,
    List<PatientAddressDto>? Addresses = null,
    List<PatientGuardianDto>? Guardians = null,
    string? PatientCode = null,
    string? SeriesPrefix = null,
    bool AllowDuplicateActive = false) : IRequest<ClinicPatientDto>;

public sealed class RegisterClinicPatientCommandHandler : IRequestHandler<RegisterClinicPatientCommand, ClinicPatientDto>
{
    private readonly IRepository<Patient> _patientRepo;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicContext _clinicContext;
    private readonly IRepository<PatientAllergy>? _allergyRepo;
    private readonly IRepository<QueueItem>? _queueRepo;
    private readonly IRepository<PatientMedicalHistory>? _medicalRepo;
    private readonly IPatientCodeGenerator _codeGenerator;
    private readonly IRepository<StaffMember>? _staffRepo;
    private readonly IRepository<Room>? _roomRepo;
    private readonly IWorkspaceProfileProvider? _workspaceProfiles;
    private readonly IRepository<FacilitySettings>? _settingsRepo;
    private readonly IRepository<CustomFieldDefinition>? _customFieldRepo;
    private readonly ICommsEligibilityPublisher? _eligibilityPublisher;
    private readonly Features.Queue.Services.IQueueNotificationDispatcher? _notificationDispatcher;

    public RegisterClinicPatientCommandHandler(
        IRepository<Patient> patientRepo,
        IUnitOfWork unitOfWork,
        IClinicContext clinicContext,
        IRepository<PatientAllergy>? allergyRepo = null,
        IRepository<QueueItem>? queueRepo = null,
        IRepository<PatientMedicalHistory>? medicalRepo = null,
        IPatientCodeGenerator? codeGenerator = null,
        IRepository<StaffMember>? staffRepo = null,
        IRepository<Room>? roomRepo = null,
        IWorkspaceProfileProvider? workspaceProfiles = null,
        IRepository<FacilitySettings>? settingsRepo = null,
        IRepository<CustomFieldDefinition>? customFieldRepo = null,
        ICommsEligibilityPublisher? eligibilityPublisher = null,
        Features.Queue.Services.IQueueNotificationDispatcher? notificationDispatcher = null)
    {
        _patientRepo = patientRepo;
        _unitOfWork = unitOfWork;
        _clinicContext = clinicContext;
        _allergyRepo = allergyRepo;
        _queueRepo = queueRepo;
        _medicalRepo = medicalRepo;
        _codeGenerator = codeGenerator ?? ResolveFallbackCodeGenerator(patientRepo, unitOfWork);
        _staffRepo = staffRepo;
        _roomRepo = roomRepo;
        _workspaceProfiles = workspaceProfiles;
        _settingsRepo = settingsRepo;
        _customFieldRepo = customFieldRepo;
        _eligibilityPublisher = eligibilityPublisher;
        _notificationDispatcher = notificationDispatcher;
    }

    private static IPatientCodeGenerator ResolveFallbackCodeGenerator(
        IRepository<Patient> patientRepo,
        IUnitOfWork unitOfWork)
    {
        var dbContext = (patientRepo.GetType().GetProperty("DbContext")?.GetValue(patientRepo)
            ?? unitOfWork.GetType().GetProperty("DbContext")?.GetValue(unitOfWork)) as DbContext;

        if (dbContext != null)
        {
            var genType = Type.GetType("ClinicEz.Clinic.Infrastructure.Services.PatientCodeGenerator, ClinicEz.Clinic.Infrastructure")
                ?? AppDomain.CurrentDomain.GetAssemblies()
                    .Select(a => a.GetType("ClinicEz.Clinic.Infrastructure.Services.PatientCodeGenerator"))
                    .FirstOrDefault(t => t != null);

            if (genType != null)
            {
                return (IPatientCodeGenerator)Activator.CreateInstance(genType, dbContext, null)!;
            }
        }

        throw new InvalidOperationException("IPatientCodeGenerator must be provided or registered in DI.");
    }

    public async Task<ClinicPatientDto> Handle(RegisterClinicPatientCommand request, CancellationToken ct)
    {
        var year = DateTime.UtcNow.Year;
        var hasExplicitPatientCode = !string.IsNullOrWhiteSpace(request.PatientCode);
        string patientCode;
        if (hasExplicitPatientCode)
        {
            patientCode = request.PatientCode!.Trim();
            var existingDuplicateCode = await _patientRepo
                .Query(p => p.ClinicId == _clinicContext.ClinicId && p.PatientCode == patientCode)
                .AnyAsync(ct);

            if (existingDuplicateCode)
            {
                throw new DuplicatePatientCodeConflictException(patientCode);
            }
        }
        else
        {
            patientCode = await _codeGenerator.GenerateNextCodeAsync(_clinicContext.TenantId, _clinicContext.ClinicId, year, ct);
        }

        // Prepare custom fields dictionary and map intake address / emergency contact
        var customFields = request.CustomFields != null
            ? new System.Collections.Generic.Dictionary<string, object?>(request.CustomFields)
            : new System.Collections.Generic.Dictionary<string, object?>();

        if (_customFieldRepo != null)
        {
            var staticContext = new PatientStaticContext(
                Sex: request.Sex,
                CivilStatus: request.CivilStatus,
                DateOfBirth: request.DateOfBirth);

            await CustomFieldValueValidator.ValidateAndNormalizeAsync(
                customFields,
                _customFieldRepo,
                "Patient",
                staticContext,
                ct);
        }

        if (!string.IsNullOrWhiteSpace(request.AddressLine) && !customFields.ContainsKey("primary_address_line"))
            customFields["primary_address_line"] = request.AddressLine.Trim();

        if (!string.IsNullOrWhiteSpace(request.Barangay) && !customFields.ContainsKey("primary_barangay"))
            customFields["primary_barangay"] = request.Barangay.Trim();

        if (!string.IsNullOrWhiteSpace(request.City) && !customFields.ContainsKey("primary_city"))
            customFields["primary_city"] = request.City.Trim();

        if (!string.IsNullOrWhiteSpace(request.Province) && !customFields.ContainsKey("primary_province"))
            customFields["primary_province"] = request.Province.Trim();

        if (!string.IsNullOrWhiteSpace(request.EmergencyContactName) && !customFields.ContainsKey("emergency_contact_name"))
            customFields["emergency_contact_name"] = request.EmergencyContactName.Trim();

        if (!string.IsNullOrWhiteSpace(request.EmergencyContactPhone) && !customFields.ContainsKey("emergency_contact_phone"))
            customFields["emergency_contact_phone"] = request.EmergencyContactPhone.Trim();

        if (!string.IsNullOrWhiteSpace(request.EmergencyContactRelationship) && !customFields.ContainsKey("emergency_contact_relationship"))
            customFields["emergency_contact_relationship"] = request.EmergencyContactRelationship.Trim();

        var parsedVerification = Enum.TryParse<PatientVerificationStatus>(request.VerificationStatus, true, out var vs) ? vs : PatientVerificationStatus.Verified;
        var createdNow = DateTime.UtcNow;
        var staffDisplayActor = !string.IsNullOrWhiteSpace(_clinicContext.StaffName)
            ? _clinicContext.StaffName!.Trim()
            : _clinicContext.StaffId?.ToString() ?? "ClinicStaff";
        var patient = new Patient
        {
            Id = Guid.NewGuid(),
            TenantId = _clinicContext.TenantId,
            ClinicId = _clinicContext.ClinicId,
            PatientCode = patientCode,
            FirstName = request.FirstName.Trim(),
            LastName = request.LastName.Trim(),
            MiddleName = request.MiddleName?.Trim(),
            Suffix = request.Suffix?.Trim(),
            DateOfBirth = request.DateOfBirth,
            Sex = ParseBiologicalSex(request.Sex),
            GenderIdentity = NormalizeGenderIdentity(request.GenderIdentity),
            CivilStatus = ParseCivilStatus(request.CivilStatus),
            ContactNumber = request.ContactNumber.Trim(),
            Email = request.Email?.Trim(),
            PhilHealthNumber = request.PhilHealthNumber?.Trim(),
            SeniorCitizenId = request.SeniorCitizenId?.Trim(),
            PwdId = request.PwdId?.Trim(),
            BloodType = BloodTypeParser.TryParse(request.BloodType, out var bt) ? bt : null,
            LandlineNumber = request.LandlineNumber?.Trim(),
            MaidenLastName = request.MaidenLastName?.Trim(),
            PreferredName = request.PreferredName?.Trim(),
            Nationality = request.Nationality?.Trim(),
            Religion = request.Religion?.Trim(),
            EmergencyContactName = NullIfWhiteSpace(request.EmergencyContactName),
            EmergencyContactNumber = NullIfWhiteSpace(request.EmergencyContactPhone),
            EmergencyContactRelationship = NullIfWhiteSpace(request.EmergencyContactRelationship),
            CustomFields = customFields,
            VerificationStatus = parsedVerification,
            VerifiedAt = parsedVerification == PatientVerificationStatus.Verified ? createdNow : null,
            VerifiedByStaffId = parsedVerification == PatientVerificationStatus.Verified ? _clinicContext.StaffId : null,
            VerifiedByStaffName = parsedVerification == PatientVerificationStatus.Verified ? staffDisplayActor : null,
            CreatedAt = createdNow,
            CreatedBy = _clinicContext.StaffId?.ToString() ?? "ClinicStaff"
        };
        var effectiveCloudPatientId = request.CloudPatientId ?? request.SyncPatientId;
        if (effectiveCloudPatientId.HasValue && effectiveCloudPatientId.Value != Guid.Empty)
        {
            patient.LinkCloudAccount(effectiveCloudPatientId.Value, null);
        }

        var actor = _clinicContext.StaffId?.ToString() ?? "ClinicStaff";

        if (request.Addresses != null && request.Addresses.Count > 0)
        {
            var deduplicatedAddresses = request.Addresses
                .Where(HasAddressContent)
                .GroupBy(a => ParseAddressType(a.AddressType))
                .Select(g => (AddressType: g.Key, Dto: g.Last()));

            foreach (var (addressType, addr) in deduplicatedAddresses)
            {
                patient.Addresses.Add(new PatientAddress
                {
                    Id = Guid.NewGuid(),
                    TenantId = _clinicContext.TenantId,
                    ClinicId = _clinicContext.ClinicId,
                    PatientId = patient.Id,
                    AddressType = addressType,
                    IsSameAsPermanent = addr.IsSameAsPermanent,
                    RegionPsgc = NullIfWhiteSpace(addr.RegionPsgc),
                    ProvincePsgc = NullIfWhiteSpace(addr.ProvincePsgc),
                    CityMunicipalityPsgc = NullIfWhiteSpace(addr.CityMunicipalityPsgc),
                    BarangayPsgc = NullIfWhiteSpace(addr.BarangayPsgc),
                    RegionName = NullIfWhiteSpace(addr.RegionName),
                    ProvinceName = NullIfWhiteSpace(addr.ProvinceName),
                    CityMunicipalityName = NullIfWhiteSpace(addr.CityMunicipalityName),
                    BarangayName = NullIfWhiteSpace(addr.BarangayName),
                    StreetAddress = addr.StreetAddress?.Trim() ?? string.Empty,
                    ZipCode = NullIfWhiteSpace(addr.ZipCode),
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = actor
                });
            }
        }

        if (request.Guardians != null && request.Guardians.Count > 0)
        {
            foreach (var g in request.Guardians.Where(HasGuardianContent))
            {
                var relCode = NormalizeGuardianRelationshipCode(g.RelationshipCode);
                var guardian = new PatientGuardian
                {
                    Id = Guid.NewGuid(),
                    TenantId = _clinicContext.TenantId,
                    ClinicId = _clinicContext.ClinicId,
                    PatientId = patient.Id,
                    FirstName = g.FirstName.Trim(),
                    LastName = g.LastName.Trim(),
                    MiddleName = NullIfWhiteSpace(g.MiddleName),
                    Suffix = NullIfWhiteSpace(g.Suffix),
                    BirthDate = g.BirthDate,
                    Sex = string.IsNullOrWhiteSpace(g.Sex) ? null : ParseBiologicalSex(g.Sex),
                    ContactNumber = g.ContactNumber?.Trim() ?? string.Empty,
                    RelationshipCode = relCode,
                    RelationshipOtherSpecify = NullIfWhiteSpace(g.RelationshipOtherSpecify),
                    PhilHealthPin = NormalizeGuardianPin(g.PhilHealthPin),
                    IsPrimaryGuardian = g.IsPrimaryGuardian,
                    IsEmergencyContact = g.IsEmergencyContact,
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = actor
                };
                patient.Guardians.Add(guardian);

                if (guardian.IsEmergencyContact && string.IsNullOrWhiteSpace(patient.EmergencyContactName))
                {
                    patient.EmergencyContactName = $"{guardian.FirstName} {guardian.LastName}".Trim();
                    patient.EmergencyContactNumber = NullIfWhiteSpace(guardian.ContactNumber);
                    patient.EmergencyContactRelationship = guardian.RelationshipOtherSpecify ?? guardian.RelationshipCode;
                }
            }
        }

        await _patientRepo.AddAsync(patient, ct);

        // 1. Ingest Structured or Legacy String Allergies
        if (request.StructuredAllergies != null && request.StructuredAllergies.Count > 0)
        {
            foreach (var allergyReq in request.StructuredAllergies)
            {
                if (string.IsNullOrWhiteSpace(allergyReq.Allergen)) continue;

                var category = Enum.TryParse<AllergyCategory>(allergyReq.Category, true, out var parsedCategory)
                    ? parsedCategory
                    : AllergyCategory.Medication;

                var severity = Enum.TryParse<AllergySeverity>(allergyReq.Severity, true, out var parsedSeverity)
                    ? parsedSeverity
                    : (allergyReq.IsAnaphylactic ? AllergySeverity.LifeThreatening : AllergySeverity.Moderate);

                var allergy = new PatientAllergy
                {
                    Id = _allergyRepo != null ? Guid.NewGuid() : Guid.Empty,
                    TenantId = _clinicContext.TenantId,
                    ClinicId = _clinicContext.ClinicId,
                    PatientId = patient.Id,
                    Category = category,
                    Allergen = allergyReq.Allergen.Trim(),
                    AllergenDrugCode = allergyReq.AllergenDrugCode?.Trim(),
                    Severity = severity,
                    ReactionManifestation = allergyReq.ReactionManifestation?.Trim(),
                    IsAnaphylactic = allergyReq.IsAnaphylactic || severity == AllergySeverity.LifeThreatening,
                    Status = AllergyStatus.Active,
                    OnsetDate = allergyReq.OnsetDate,
                    Notes = allergyReq.Notes?.Trim(),
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = _clinicContext.StaffId?.ToString() ?? "ClinicStaff"
                };

                (patient.Allergies ??= new List<PatientAllergy>()).Add(allergy);
                if (_allergyRepo != null)
                {
                    await _allergyRepo.AddAsync(allergy, ct);
                }
            }
        }
        else if (!string.IsNullOrWhiteSpace(request.Allergies))
        {
            var allergens = request.Allergies.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            foreach (var a in allergens)
            {
                var allergy = new PatientAllergy
                {
                    Id = _allergyRepo != null ? Guid.NewGuid() : Guid.Empty,
                    TenantId = _clinicContext.TenantId,
                    ClinicId = _clinicContext.ClinicId,
                    PatientId = patient.Id,
                    Category = AllergyCategory.Other,
                    Allergen = a,
                    Severity = AllergySeverity.Moderate,
                    Status = AllergyStatus.Active,
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = _clinicContext.StaffId?.ToString() ?? "ClinicStaff"
                };
                (patient.Allergies ??= new List<PatientAllergy>()).Add(allergy);
                if (_allergyRepo != null)
                {
                    await _allergyRepo.AddAsync(allergy, ct);
                }
            }
        }

        // 1b. Ingest Alerts
        if (!string.IsNullOrWhiteSpace(request.Alerts))
        {
            var alertTitles = request.Alerts.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            foreach (var title in alertTitles)
            {
                var alert = new PatientAlert
                {
                    TenantId = _clinicContext.TenantId,
                    ClinicId = _clinicContext.ClinicId,
                    PatientId = patient.Id,
                    Title = title,
                    Category = PatientAlertCategory.ClinicalSafety,
                    Status = PatientAlertStatus.Active,
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = _clinicContext.StaffId?.ToString() ?? "ClinicStaff"
                };
                patient.Alerts.Add(alert);
            }
            patient.HasActiveSafetyAlert = alertTitles.Length > 0;
        }

        if ((request.MedicalHistories == null || request.MedicalHistories.Count == 0) && !string.IsNullOrWhiteSpace(request.ChronicConditions))
        {
            var split = request.ChronicConditions.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            foreach (var cond in split)
            {
                if (!patient.MedicalHistories.Any(m => string.Equals(m.ConditionTitle, cond, StringComparison.OrdinalIgnoreCase)))
                {
                    var hist = new PatientMedicalHistory
                    {
                        Id = _medicalRepo != null ? Guid.NewGuid() : Guid.Empty,
                        TenantId = _clinicContext.TenantId,
                        ClinicId = _clinicContext.ClinicId,
                        PatientId = patient.Id,
                        Category = MedicalHistoryCategory.MedicalHistory,
                        ConditionTitle = cond,
                        IsChronicNcd = true,
                        Status = ProblemStatus.Active,
                        CreatedAt = DateTime.UtcNow,
                        CreatedBy = _clinicContext.StaffId?.ToString() ?? "ClinicStaff"
                    };
                    if (_medicalRepo != null) await _medicalRepo.AddAsync(hist, ct);
                    patient.MedicalHistories.Add(hist);
                }
            }
        }

        // 2. Ingest Structured Medical Histories
        if (request.MedicalHistories != null && request.MedicalHistories.Count > 0 && _medicalRepo != null)
        {
            foreach (var medReq in request.MedicalHistories)
            {
                if (string.IsNullOrWhiteSpace(medReq.ConditionTitle)) continue;

                var history = new PatientMedicalHistory
                {
                    Id = medReq.Id.HasValue && medReq.Id.Value != Guid.Empty ? medReq.Id.Value : Guid.NewGuid(),
                    TenantId = _clinicContext.TenantId,
                    ClinicId = _clinicContext.ClinicId,
                    PatientId = patient.Id,
                    Category = MedicalHistoryCategory.MedicalHistory,
                    ConditionTitle = medReq.ConditionTitle.Trim(),
                    PhilHealthMdiseaseCode = medReq.PhilHealthMdiseaseCode?.Trim(),
                    Icd10Code = medReq.Icd10Code?.Trim(),
                    SpecificDescription = medReq.SpecificDescription?.Trim(),
                    OnsetDate = medReq.OnsetDate,
                    Status = medReq.IsResolved ? ProblemStatus.Resolved : ProblemStatus.Active,
                    ClinicalNotes = medReq.ClinicalNotes?.Trim(),
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = _clinicContext.StaffId?.ToString() ?? "ClinicStaff"
                };

                await _medicalRepo.AddAsync(history, ct);
                if (!patient.MedicalHistories.Any(x => x.Id == history.Id))
                {
                    patient.MedicalHistories.Add(history);
                }
            }
        }

        // 3. 1-Click "Send to Triage" Flow (serialized per clinic + date to prevent duplicate queue numbers under concurrency)
        async Task<ClinicPatientDto> PersistPatientAndOptionalQueueAsync(DateOnly? resolvedQueueDate = null)
        {
            QueueItem? queueItem = null;
            if (request.SendToTriage && _queueRepo != null)
            {
                var today = resolvedQueueDate
                    ?? request.QueueDate
                    ?? await ClinicTimeZoneResolver.ResolveTodayAsync(_workspaceProfiles, _clinicContext.TenantId, ct, _settingsRepo);

                if (!request.AllowDuplicateActive &&
                    effectiveCloudPatientId is { } activeCheckCloudId &&
                    activeCheckCloudId != Guid.Empty)
                {
                    var existingActive = await ActiveQueueTicketHelper.FindActiveTicketAsync(
                        _queueRepo.Query(),
                        _patientRepo.Query(),
                        _clinicContext.ClinicId,
                        today,
                        patientId: null,
                        cloudPatientId: activeCheckCloudId,
                        ct);

                    if (existingActive != null)
                    {
                        throw new ActiveQueueTicketConflictException(
                            existingActive.Id,
                            existingActive.QueueNumber,
                            existingActive.Status,
                            existingActive.PatientName);
                    }
                }

                var isSeniorOrPwd = PatientPriorityHelper.IsSeniorOrPwd(patient, today);
                var seriesPrefix = PatientPriorityHelper.ResolveSeriesPrefix(
                    VisitType.RoutineCheckup,
                    isSeniorOrPwd,
                    request.SeriesPrefix);

                var (nextSequence, queueNumber) = await QueueSeriesHelper.GetNextQueueSequenceAsync(
                    _queueRepo,
                    _clinicContext.ClinicId,
                    today,
                    seriesPrefix,
                    ct);

                var priority = QueuePriority.Routine;
                if (!string.IsNullOrWhiteSpace(request.Priority))
                {
                    if (request.Priority.Equals("Urgent", StringComparison.OrdinalIgnoreCase))
                        priority = QueuePriority.Urgent;
                    else if (request.Priority.Equals("Emergency", StringComparison.OrdinalIgnoreCase))
                        priority = QueuePriority.Emergency;
                }

                var middleInitial = !string.IsNullOrWhiteSpace(patient.MiddleName) ? $" {patient.MiddleName[0]}." : "";
                var suffix = !string.IsNullOrWhiteSpace(patient.Suffix) ? $" {patient.Suffix}" : "";
                var fullName = $"{patient.LastName}, {patient.FirstName}{middleInitial}{suffix}";

                Guid? resolvedDoctorId = request.DoctorId;
                string? resolvedDoctorName = request.DoctorName;
                Guid? resolvedRoomId = request.RoomId;
                string? resolvedRoomOrStation = request.RoomOrStation?.Trim();

                if (resolvedDoctorId.HasValue && _staffRepo != null)
                {
                    var doctor = await _staffRepo
                        .Query(s => s.Id == resolvedDoctorId.Value && s.ClinicId == _clinicContext.ClinicId)
                        .FirstOrDefaultAsync(ct);

                    if (doctor != null)
                    {
                        if (string.IsNullOrWhiteSpace(resolvedDoctorName))
                        {
                            var prefix = !string.IsNullOrWhiteSpace(doctor.Title) ? $"{doctor.Title} " : "Dr. ";
                            resolvedDoctorName = $"{prefix}{doctor.FirstName} {doctor.LastName}".Trim();
                        }

                        if (!resolvedRoomId.HasValue && _roomRepo != null)
                        {
                            var doctorRoomIds = doctor.GetAssignedRoomIds();
                            if (doctorRoomIds.Count > 0)
                            {
                                var activeRooms = await _roomRepo
                                    .Query(r => r.ClinicId == _clinicContext.ClinicId && doctorRoomIds.Contains(r.Id) && r.IsActive)
                                    .OrderBy(r => r.DisplayOrder)
                                    .ToListAsync(ct);

                                var firstActive = activeRooms.FirstOrDefault();
                                if (firstActive != null)
                                {
                                    resolvedRoomId = firstActive.Id;
                                    resolvedRoomOrStation = firstActive.Name;
                                }
                            }
                        }
                    }
                }

                if (resolvedRoomId.HasValue && _roomRepo != null)
                {
                    var room = await _roomRepo
                        .Query(r => r.Id == resolvedRoomId.Value && r.ClinicId == _clinicContext.ClinicId)
                        .FirstOrDefaultAsync(ct);
                    if (room != null)
                    {
                        resolvedRoomId = room.Id;
                        resolvedRoomOrStation = room.Name;
                    }
                }

                queueItem = new QueueItem
                {
                    Id = Guid.NewGuid(),
                    TenantId = _clinicContext.TenantId,
                    ClinicId = _clinicContext.ClinicId,
                    QueueNumber = queueNumber,
                    SequenceNumber = nextSequence,
                    QueueDate = today,
                    PatientId = patient.Id,
                    CloudPatientId = patient.CloudPatientId,
                    PatientName = fullName,
                    Priority = priority,
                    Status = QueueStatus.Waiting,
                    CheckInTime = DateTime.UtcNow,
                    ChiefComplaint = request.ChiefComplaint?.Trim(),
                    DoctorId = resolvedDoctorId,
                    DoctorName = resolvedDoctorName,
                    RoomId = resolvedRoomId,
                    RoomOrStation = resolvedRoomOrStation,
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = _clinicContext.StaffId?.ToString() ?? "FrontDesk"
                };

                await _queueRepo.AddAsync(queueItem, ct);

                if (_notificationDispatcher != null)
                {
                    await _notificationDispatcher.DispatchTicketIssuedAlertAsync(queueItem, ct);
                }

                if (_eligibilityPublisher != null && patient.CloudPatientId is { } cloudId && cloudId != Guid.Empty)
                {
                    var grantNow = DateTime.UtcNow;
                    await _eligibilityPublisher.EnqueueGrantAsync(
                        _clinicContext.TenantId,
                        _clinicContext.ClinicId,
                        patient.Id,
                        "QueueVisit",
                        queueItem.Id.ToString(),
                        grantNow,
                        grantNow.AddDays(7),
                        CommsEligibilityVersions.Initial,
                        cloudPatientIdOverride: cloudId,
                        ct: ct);
                }
            }

            string? allergiesSummary = null;
            if (!string.IsNullOrWhiteSpace(request.Allergies) && request.StructuredAllergies != null && request.StructuredAllergies.Count > 0)
            {
                var structuredNames = (patient.Allergies ?? Enumerable.Empty<PatientAllergy>())
                    .Where(a => !a.IsDeleted && a.Status == AllergyStatus.Active)
                    .Select(a => a.Allergen.Trim())
                    .Where(a => !string.IsNullOrWhiteSpace(a))
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .ToList();
                var existingItems = request.Allergies
                    .Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                    .Where(item => !structuredNames.Any(s =>
                        string.Equals(item, s, StringComparison.OrdinalIgnoreCase) ||
                        item.StartsWith($"{s} (", StringComparison.OrdinalIgnoreCase)))
                    .ToList();
                allergiesSummary = string.Join(", ", existingItems.Concat(structuredNames));
            }

            if (hasExplicitPatientCode)
            {
                try
                {
                    await _unitOfWork.SaveChangesAsync(ct);
                }
                catch (DbUpdateException ex) when (PatientCodeCollisionDetector.IsPatientCodeCollision(ex))
                {
                    throw new DuplicatePatientCodeConflictException(patient.PatientCode);
                }
                if (patient.PatientCode.StartsWith($"PAT-{year}-", StringComparison.OrdinalIgnoreCase))
                {
                    await _codeGenerator.SynchronizeTrackerWithMaxExistingAsync(_clinicContext.TenantId, _clinicContext.ClinicId, year, ct);
                }
                return MapToDto(patient, queueItem?.QueueNumber, queueItem?.Id, allergiesSummary);
            }

            const int maxAttempts = 3;
            for (var attempt = 1; attempt <= maxAttempts; attempt++)
            {
                try
                {
                    await _unitOfWork.SaveChangesAsync(ct);
                    return MapToDto(patient, queueItem?.QueueNumber, queueItem?.Id, allergiesSummary);
                }
                catch (DbUpdateException ex) when (PatientCodeCollisionDetector.IsPatientCodeCollision(ex))
                {
                    if (attempt >= maxAttempts)
                    {
                        throw new InvalidOperationException("Failed to register patient after multiple sequence allocation attempts.", ex);
                    }

                    await _codeGenerator.SynchronizeTrackerWithMaxExistingAsync(_clinicContext.TenantId, _clinicContext.ClinicId, year, ct);
                    var nextCode = await _codeGenerator.GenerateNextCodeAsync(_clinicContext.TenantId, _clinicContext.ClinicId, year, ct);
                    patient.PatientCode = nextCode;
                }
            }

            throw new InvalidOperationException("Failed to register patient after multiple sequence allocation attempts.");
        }

        if (request.SendToTriage && _queueRepo != null)
        {
            var queueDate = request.QueueDate
                ?? await ClinicTimeZoneResolver.ResolveTodayAsync(_workspaceProfiles, _clinicContext.TenantId, ct, _settingsRepo);
            var queueGateKey = ClinicConcurrencyGate.QueueKey(_clinicContext.ClinicId, queueDate);
            return await ClinicConcurrencyGate.ExecuteAsync(queueGateKey, () => PersistPatientAndOptionalQueueAsync(queueDate), ct);
        }

        return await PersistPatientAndOptionalQueueAsync();
    }

    public static ClinicPatientDto MapToDto(Patient p) => MapToDto(p, null, null, null);

    public static ClinicPatientDto MapToDto(Patient p, string? activeQueueTicket, Guid? activeQueueItemId) => MapToDto(p, activeQueueTicket, activeQueueItemId, null);

    public static ClinicPatientDto MapToDto(Patient p, string? activeQueueTicket, Guid? activeQueueItemId, string? allergiesOverride)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        int? age = null;
        if (p.DateOfBirth is { } dob)
        {
            var calcAge = today.Year - dob.Year;
            if (dob > today.AddYears(-calcAge)) calcAge--;
            age = Math.Max(0, calcAge);
        }

        var middleInitial = !string.IsNullOrWhiteSpace(p.MiddleName) ? $" {p.MiddleName[0]}." : "";
        var suffix = !string.IsNullOrWhiteSpace(p.Suffix) ? $" {p.Suffix}" : "";
        var fullName = $"{p.LastName}, {p.FirstName}{middleInitial}{suffix}";

        var pastMedicalHistories = p.MedicalHistories?
            .Where(m => !m.IsDeleted && m.Category == MedicalHistoryCategory.MedicalHistory)
            .DistinctBy(m => m.Id)
            .Select(m => new PatientPastMedicalHistoryDto(
                m.Id,
                m.PatientId,
                m.ConditionTitle,
                m.PhilHealthMdiseaseCode,
                m.Icd10Code,
                m.SpecificDescription,
                m.OnsetDate,
                m.Status == ProblemStatus.Resolved,
                m.ClinicalNotes,
                m.CreatedAt)).ToList();

        var structuredAllergiesDto = p.Allergies?
            .Where(a => !a.IsDeleted && a.Status == AllergyStatus.Active)
            .OrderByDescending(a => a.IsAnaphylactic)
            .ThenBy(a => a.Allergen)
            .Select(a => new PatientAllergyDto(
                a.Id,
                a.ClinicId,
                a.PatientId,
                a.Category.ToString(),
                a.Allergen,
                a.AllergenDrugCode,
                a.Severity.ToString(),
                a.ReactionManifestation,
                a.IsAnaphylactic,
                a.Status.ToString(),
                a.OnsetDate,
                a.Notes,
                a.CreatedAt))
            .ToList();

        var allergiesText = allergiesOverride ?? (p.Allergies != null && p.Allergies.Count > 0
            ? string.Join(", ", p.Allergies.Where(a => !a.IsDeleted && a.Status == AllergyStatus.Active).Select(a => a.Allergen))
            : null);
        if (string.IsNullOrWhiteSpace(allergiesText)) allergiesText = null;

        var chronicConditions = p.MedicalHistories != null && p.MedicalHistories.Count > 0
            ? string.Join(", ", p.MedicalHistories.Where(m => !m.IsDeleted).Select(m => (!string.IsNullOrWhiteSpace(m.SpecificDescription) && (string.Equals(m.ConditionTitle, "Others", StringComparison.OrdinalIgnoreCase) || string.IsNullOrWhiteSpace(m.ConditionTitle))) ? m.SpecificDescription.Trim() : m.ConditionTitle.Trim()).Where(s => !string.IsNullOrWhiteSpace(s)).Distinct(StringComparer.OrdinalIgnoreCase))
            : null;
        if (string.IsNullOrWhiteSpace(chronicConditions)) chronicConditions = null;

        var alertsText = p.Alerts != null && p.Alerts.Count > 0
            ? string.Join(", ", p.Alerts.Where(a => !a.IsDeleted && a.Status == PatientAlertStatus.Active).Select(a => a.Title))
            : null;
        if (string.IsNullOrWhiteSpace(alertsText))
            alertsText = p.HasActiveSafetyAlert ? "Active Safety Alert" : null;

        var addressesDto = MapAddresses(p.Addresses);
        var guardiansDto = MapGuardians(p.Guardians);

        return new ClinicPatientDto(
            p.Id,
            p.TenantId,
            p.ClinicId,
            p.PatientCode,
            p.FirstName,
            p.LastName,
            p.MiddleName,
            p.Suffix,
            fullName,
            p.DateOfBirth,
            age,
            p.Sex.ToString(),
            p.CivilStatus?.ToString(),
            p.ContactNumber,
            p.Email,
            p.PhilHealthNumber,
            p.SeniorCitizenId,
            p.PwdId,
            BloodTypeParser.Format(p.BloodType),
            p.CreatedAt,
            p.CustomFields,
            p.VerificationStatus.ToString(),
            activeQueueTicket,
            activeQueueItemId,
            pastMedicalHistories,
            p.ClinicEzId,
            p.LandlineNumber,
            p.MaidenLastName,
            p.PreferredName,
            p.Nationality,
            p.Religion,
            p.IsDeceased,
            p.DeceasedAt,
            Allergies: allergiesText,
            ChronicConditions: chronicConditions,
            Alerts: alertsText,
            SyncPatientId: p.CloudPatientId,
            GenderIdentity: p.GenderIdentity,
            Addresses: addressesDto,
            Guardians: guardiansDto,
            StructuredAllergies: structuredAllergiesDto,
            UpdatedAt: p.UpdatedAt ?? p.CreatedAt,
            AvatarUrl: Queries.PatientAvatarUrlResolver.Resolve(p),
            VerifiedAt: p.VerifiedAt,
            VerifiedByStaffId: p.VerifiedByStaffId,
            VerifiedByStaffName: p.VerifiedByStaffName,
            IsArchived: p.IsArchived,
            ArchivedAt: p.ArchivedAt,
            ArchivedByStaffId: p.ArchivedByStaffId,
            ArchivedByStaffName: p.ArchivedByStaffName,
            ArchiveReason: p.ArchiveReason,
            MergedIntoPatientId: p.MergedIntoPatientId);
    }

    public static List<PatientAddressDto>? MapAddresses(IEnumerable<PatientAddress>? addresses)
    {
        if (addresses == null) return null;
        var list = addresses
            .Where(a => !a.IsDeleted)
            .OrderBy(a => a.AddressType == PatientAddressType.Permanent ? 0 : 1)
            .Select(a => new PatientAddressDto(
                AddressType: a.AddressType.ToString(),
                IsSameAsPermanent: a.IsSameAsPermanent,
                RegionPsgc: a.RegionPsgc,
                ProvincePsgc: a.ProvincePsgc,
                CityMunicipalityPsgc: a.CityMunicipalityPsgc,
                BarangayPsgc: a.BarangayPsgc,
                RegionName: a.RegionName,
                ProvinceName: a.ProvinceName,
                CityMunicipalityName: a.CityMunicipalityName,
                BarangayName: a.BarangayName,
                StreetAddress: a.StreetAddress,
                ZipCode: a.ZipCode,
                Id: a.Id))
            .ToList();
        return list.Count > 0 ? list : null;
    }

    public static List<PatientGuardianDto>? MapGuardians(IEnumerable<PatientGuardian>? guardians)
    {
        if (guardians == null) return null;
        var list = guardians
            .Where(g => !g.IsDeleted)
            .OrderByDescending(g => g.IsPrimaryGuardian)
            .ThenBy(g => g.CreatedAt)
            .Select(g => new PatientGuardianDto(
                FirstName: g.FirstName,
                LastName: g.LastName,
                RelationshipCode: g.RelationshipCode,
                ContactNumber: g.ContactNumber,
                MiddleName: g.MiddleName,
                Suffix: g.Suffix,
                BirthDate: g.BirthDate,
                Sex: g.Sex?.ToString(),
                RelationshipOtherSpecify: g.RelationshipOtherSpecify,
                PhilHealthPin: g.PhilHealthPin,
                IsPrimaryGuardian: g.IsPrimaryGuardian,
                IsEmergencyContact: g.IsEmergencyContact,
                Id: g.Id))
            .ToList();
        return list.Count > 0 ? list : null;
    }

    public static PatientAddressType ParseAddressType(string? addressType)
    {
        if (!string.IsNullOrWhiteSpace(addressType) &&
            Enum.TryParse<PatientAddressType>(addressType.Trim(), true, out var parsed))
        {
            return parsed;
        }
        return PatientAddressType.Permanent;
    }

    public static bool HasAddressContent(PatientAddressDto? addr)
    {
        if (addr == null) return false;
        return !string.IsNullOrWhiteSpace(addr.RegionPsgc)
            || !string.IsNullOrWhiteSpace(addr.ProvincePsgc)
            || !string.IsNullOrWhiteSpace(addr.CityMunicipalityPsgc)
            || !string.IsNullOrWhiteSpace(addr.BarangayPsgc)
            || !string.IsNullOrWhiteSpace(addr.RegionName)
            || !string.IsNullOrWhiteSpace(addr.ProvinceName)
            || !string.IsNullOrWhiteSpace(addr.CityMunicipalityName)
            || !string.IsNullOrWhiteSpace(addr.BarangayName)
            || !string.IsNullOrWhiteSpace(addr.StreetAddress)
            || !string.IsNullOrWhiteSpace(addr.ZipCode);
    }

    public static bool HasGuardianContent(PatientGuardianDto? g)
    {
        if (g == null) return false;
        return !string.IsNullOrWhiteSpace(g.FirstName) || !string.IsNullOrWhiteSpace(g.LastName);
    }

    public static string NormalizeGuardianRelationshipCode(string? code)
    {
        if (string.IsNullOrWhiteSpace(code)) return "LEGAL_GUARDIAN";
        var trimmed = code.Trim();
        return trimmed.Length <= 50 ? trimmed : trimmed[..50];
    }

    public static string? NormalizeGuardianPin(string? pin)
    {
        if (string.IsNullOrWhiteSpace(pin)) return null;
        var digits = new string(pin.Where(char.IsDigit).ToArray());
        if (string.IsNullOrWhiteSpace(digits)) return null;
        return digits.Length <= 12 ? digits : digits[..12];
    }

    public static string? NullIfWhiteSpace(string? value)
    {
        return string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    }

    public static BiologicalSex ParseBiologicalSex(string? sex)
    {
        if (string.IsNullOrWhiteSpace(sex))
        {
            return BiologicalSex.Male;
        }

        var candidate = sex.Trim();
        if (Enum.TryParse<BiologicalSex>(candidate, true, out var parsedSex))
        {
            return parsedSex;
        }

        return candidate.ToUpperInvariant() switch
        {
            "M" => BiologicalSex.Male,
            "F" => BiologicalSex.Female,
            "I" => BiologicalSex.Intersex,
            "U" or "OTHER" => BiologicalSex.Unknown,
            _ => BiologicalSex.Male
        };
    }

    public static CivilStatus? ParseCivilStatus(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        var trimmed = value.Trim();
        if (Enum.TryParse<CivilStatus>(trimmed, true, out var parsed))
        {
            return parsed;
        }

        return trimmed.ToUpperInvariant() switch
        {
            "COHABITING / COMMON-LAW" or "COHABITING" => CivilStatus.Cohabiting,
            "COMMON-LAW" or "COMMON LAW" => CivilStatus.CommonLaw,
            "OTHER CIVIL STATUS" or "OTHER_CIVIL_STATUS" => CivilStatus.Other,
            _ => null
        };
    }

    public static string? NormalizeGenderIdentity(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        var trimmed = value.Trim();
        return trimmed.Length <= 50 ? trimmed : trimmed[..50];
    }
}
