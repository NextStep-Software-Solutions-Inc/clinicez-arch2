using System;
using System.Collections.Generic;
using ClinicEz.Clinic.Application.Features.Allergies.Dtos;

namespace ClinicEz.Clinic.Application.Features.Patients.DTOs;

public sealed record MedicalHistoryEntryDto(
    string ConditionTitle,
    string? PhilHealthMdiseaseCode = null,
    string? Icd10Code = null,
    string? SpecificDescription = null,
    DateOnly? OnsetDate = null,
    bool IsResolved = false,
    string? ClinicalNotes = null,
    Guid? Id = null);

public sealed record ClinicPatientDto(
    Guid Id,
    string TenantId,
    Guid ClinicId,
    string PatientCode,
    string FirstName,
    string LastName,
    string? MiddleName,
    string? Suffix,
    string FullName,
    DateOnly? DateOfBirth,
    int? Age,
    string Sex,
    string? CivilStatus,
    string ContactNumber,
    string? Email,
    string? PhilHealthNumber,
    string? SeniorCitizenId,
    string? PwdId,
    string? BloodType,
    DateTime CreatedAt,
    System.Collections.Generic.Dictionary<string, object?>? CustomFields = null,
    string VerificationStatus = "Verified",
    string? ActiveQueueTicket = null,
    Guid? ActiveQueueItemId = null,
    List<PatientPastMedicalHistoryDto>? PastMedicalHistories = null,
    string? ClinicEzId = null,
    string? LandlineNumber = null,
    string? MaidenLastName = null,
    string? PreferredName = null,
    string? Nationality = null,
    string? Religion = null,
    bool IsDeceased = false,
    DateTime? DeceasedAt = null,
    PatientPhilHealthMembershipDto? PhilHealthMembership = null,
    List<PatientYakapEnlistmentDto>? YakapEnlistments = null,
    List<PatientAlertDto>? AlertsList = null,
    List<PatientMedicalHistoryDto>? MedicalHistories = null,
    string? Allergies = null,
    string? ChronicConditions = null,
    string? Alerts = null,
    Guid? SyncPatientId = null,
    string? GenderIdentity = null,
    List<PatientAddressDto>? Addresses = null,
    List<PatientGuardianDto>? Guardians = null,
    List<PatientActiveQueueTicketDto>? ActiveQueueTickets = null,
    List<PatientAllergyDto>? StructuredAllergies = null,
    DateTime? UpdatedAt = null,
    string? AvatarUrl = null
);

public sealed record PatientActiveQueueTicketDto(
    Guid Id,
    string QueueNumber,
    string Status,
    string VisitType,
    string? ChiefComplaint,
    Guid? DoctorId,
    string? DoctorName,
    DateTime CheckInTime,
    bool IsDirectVisit = false,
    Guid? RoomId = null);
