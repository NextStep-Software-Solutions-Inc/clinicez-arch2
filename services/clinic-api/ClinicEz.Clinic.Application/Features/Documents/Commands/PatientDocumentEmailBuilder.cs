using System;
using System.Collections.Generic;
using System.Linq;
using ClinicEz.Clinic.Application.Features.LabOrders.Queries;
using ClinicEz.Clinic.Application.Features.Prescriptions.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Documents.Configuration;
using ClinicEz.Shared.Documents.Security;
using ClinicEz.Shared.Interoperability;
using Microsoft.Extensions.Configuration;

namespace ClinicEz.Clinic.Application.Features.Documents.Commands;

internal static class PatientDocumentEmailBuilder
{
    public const string ControlledDrugWarning =
        "Controlled substance (PDEA S2) prescription was generated in Wet Signature mode — an original wet-signed physical yellow prescription is still required by law for pharmacy dispensing.";

    public static FacilitySettings BuildDefaultSettings(string tenantId, Guid clinicId, string? clinicName = null) =>
        new()
        {
            TenantId = string.IsNullOrWhiteSpace(tenantId) ? "default" : tenantId,
            ClinicId = clinicId,
            ClinicName = string.IsNullOrWhiteSpace(clinicName) ? "Clinic EZ Partner Medical Clinic" : clinicName.Trim()
        };

    public static SignatureMode? ResolveSignatureMode(bool? wet, StaffMember? doctor, bool forceWet = false)
    {
        if (forceWet || wet == true)
        {
            return SignatureMode.WetSignature;
        }

        if (wet == false)
        {
            return SignatureMode.ESignatureSpecimen;
        }

        return doctor?.DefaultSignatureMode;
    }

    public static string FormatPatientName(Patient? patient, string? fallback)
    {
        if (patient != null)
        {
            var full = string.Join(" ", new[] { patient.FirstName, patient.LastName }
                .Where(s => !string.IsNullOrWhiteSpace(s))
                .Select(s => s.Trim()));
            if (!string.IsNullOrWhiteSpace(full))
            {
                return full;
            }
        }

        return string.IsNullOrWhiteSpace(fallback) ? "Patient" : fallback.Trim();
    }

    public static PrescriptionSlipDto BuildPrescriptionSlip(
        ConsultationEncounter encounter,
        Patient? patient,
        StaffMember? staffDoctor,
        FacilitySettings settings,
        IConfiguration? configuration,
        out bool encounterUpdated)
    {
        encounterUpdated = false;

        if (string.IsNullOrWhiteSpace(encounter.PrescriptionNumber))
        {
            encounter.PrescriptionNumber = $"RX-{encounter.EncounterDate:yyyyMMdd}-{encounter.Id.ToString("N")[..6].ToUpperInvariant()}";
            encounterUpdated = true;
        }

        if (string.IsNullOrWhiteSpace(encounter.RxPublicVerificationToken))
        {
            encounter.RxPublicVerificationToken = $"{encounter.ClinicId:N}.{Guid.NewGuid():N}";
            encounterUpdated = true;
        }

        var token = encounter.RxPublicVerificationToken;
        var portalBase = VerificationUrlResolver.Resolve(configuration);
        var rxVerifyUrl = PublicRoutes.VerifyRx(token!, portalBase);

        var patientAge = patient?.DateOfBirth is { } dob
            ? Math.Max(0, DateTime.UtcNow.Year - dob.Year)
            : 0;

        return new PrescriptionSlipDto(
            encounter.Id,
            encounter.PrescriptionNumber,
            encounter.SignedAt ?? encounter.EncounterDate,
            settings.ClinicName,
            settings.LetterheadAddress ?? string.Empty,
            settings.LetterheadContact ?? string.Empty,
            encounter.DoctorName,
            encounter.DoctorPrcLicense ?? staffDoctor?.PrcLicenseNumber ?? string.Empty,
            encounter.DoctorPtr ?? staffDoctor?.PtrNumber,
            encounter.DoctorS2License ?? staffDoctor?.S2LicenseNumber,
            staffDoctor?.Specialty,
            encounter.PatientId,
            encounter.PatientName,
            patientAge,
            patient?.Sex.ToString() ?? "Unknown",
            patient?.PhilHealthNumber,
            patient?.Allergies != null && patient.Allergies.Count > 0
                ? string.Join(", ", patient.Allergies.Select(a => a.Allergen))
                : null,
            encounter.Assessment,
            encounter.Plan,
            encounter.Prescriptions.Select(p => new PrescriptionSlipItemDto(
                p.Id,
                p.GenericName,
                p.BrandName,
                p.Dosage,
                p.Form,
                p.Sig,
                p.Quantity,
                p.DurationDays,
                p.Refills,
                p.IsDangerousDrug,
                p.Remarks,
                p.IsClinicDispensed,
                p.ClinicDispensedQuantity
            )).ToList(),
            token!,
            rxVerifyUrl,
            rxVerifyUrl,
            encounter.RxDispenseStatus.ToString(),
            encounter.RxDispensedPharmacyName,
            encounter.RxDispensedPharmacistName,
            encounter.RxDispensedPharmacistPrc,
            encounter.RxDispensedReceiptNumber,
            encounter.RxDispensedReceiptUrl,
            encounter.RxDispensedAt,
            encounter.RxNotes,
            RxPharmacyStatusDto.From(encounter),
            patient?.DateOfBirth,
            encounter.DoctorId,
            patient?.Email
        );
    }

    public static LabOrderSlipDto BuildLabOrderSlip(
        LabOrder order,
        Patient? patient,
        StaffMember? doctor,
        FacilitySettings settings,
        string uploadUrl)
    {
        var qrPayload = order.ClaimToken ?? $"CLINICEZ:REQ:{order.OrderNumber}";
        var patientAge = patient?.DateOfBirth is { } dob
            ? Math.Max(0, DateTime.UtcNow.Year - dob.Year)
            : 0;

        return new LabOrderSlipDto(
            order.Id,
            order.OrderNumber,
            order.OrderDate,
            settings.ClinicName,
            settings.LetterheadAddress ?? string.Empty,
            settings.LetterheadContact ?? string.Empty,
            order.OrderedByDoctorName ?? (doctor != null ? $"Dr. {doctor.FirstName} {doctor.LastName}".Trim() : string.Empty),
            doctor?.PrcLicenseNumber ?? order.RequestingPhysicianPrcNo ?? string.Empty,
            doctor?.PtrNumber,
            order.PatientId,
            order.PatientName,
            patientAge,
            patient?.Sex.ToString() ?? "Unknown",
            patient?.PhilHealthNumber,
            order.ClinicalDiagnosis,
            order.Notes,
            order.Items.Select(i => new LabOrderSlipItemDto(i.TestName, i.Category, i.Instructions)).ToList(),
            uploadUrl,
            qrPayload,
            order.ClaimToken,
            patient?.DateOfBirth,
            order.OrderedByDoctorId,
            patient?.Email
        );
    }

    public static LabResult? SelectBestLabReportResult(IEnumerable<LabResult> results)
    {
        var candidates = results
            .Where(r => r.Verification != VerificationState.Rejected && !string.IsNullOrWhiteSpace(r.StorageKey))
            .ToList();

        return candidates
            .Where(r => r.Source == ResultSource.ClinicEzLab)
            .OrderByDescending(r => r.Verification == VerificationState.Verified)
            .ThenByDescending(r => r.SubmittedAt)
            .FirstOrDefault()
            ?? candidates
                .Where(r => r.Source == ResultSource.ExternalLab)
                .OrderByDescending(r => r.Verification == VerificationState.Verified)
                .ThenByDescending(r => r.SubmittedAt)
                .FirstOrDefault();
    }
}
