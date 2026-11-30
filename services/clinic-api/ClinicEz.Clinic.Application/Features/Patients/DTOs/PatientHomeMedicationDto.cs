using System;
using System.Collections.Generic;

namespace ClinicEz.Clinic.Application.Features.Patients.DTOs;

public sealed record PatientHomeMedicationDto(
    Guid Id,
    string GenericDrugName,
    string? BrandName,
    string? DoseStrength,
    string? Form,
    string? Route,
    string? Frequency,
    string? Duration,
    string? PrescribingPhysicianName,
    DateOnly? StartDate,
    DateOnly? StoppedDate,
    bool IsActive,
    string? Indication,
    string? Source,
    DateTime RecordedAtUtc
);

public sealed record SharedPrescriptionLineDto(
    string MedicationName,
    string? GenericName,
    string? BrandName,
    string? Dosage,
    string? Frequency,
    string? Duration,
    int? Quantity,
    string? Instructions,
    bool IsDispensed
);

public sealed record SharedPrescriptionDto(
    string PrescriptionNumber,
    string? OrderingFacilityName,
    string? PrescriberName,
    string? Diagnosis,
    string? Status,
    string? Instructions,
    DateTime? IssuedAtUtc,
    List<SharedPrescriptionLineDto> Lines
);
