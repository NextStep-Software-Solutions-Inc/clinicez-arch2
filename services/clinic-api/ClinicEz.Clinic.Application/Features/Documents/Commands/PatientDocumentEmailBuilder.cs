using System;
using System.Collections.Generic;
using System.Linq;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Features.LabOrders.Queries;
using ClinicEz.Clinic.Application.Features.Prescriptions.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Shared.Documents.Configuration;
using ClinicEz.Shared.Interoperability;
using Microsoft.Extensions.Configuration;

namespace ClinicEz.Clinic.Application.Features.Documents.Commands;

internal static class PatientDocumentEmailBuilder
{
    public const string ControlledDrugWarning =
        "Controlled substance (PDEA S2) prescription was generated in Wet Signature mode — an original wet-signed physical yellow prescription is still required by law for pharmacy dispensing.";

    public static FacilitySettings BuildDefaultSettings(string tenantId, Guid clinicId, string? clinicName = null) =>
        ClinicOfficialDocumentPdfHelper.BuildDefaultSettings(tenantId, clinicId, clinicName);

    public static SignatureMode? ResolveSignatureMode(bool? wet, StaffMember? doctor, bool forceWet = false) =>
        ClinicOfficialDocumentPdfHelper.ResolveSignatureMode(wet, doctor, forceWet);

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
        out bool encounterUpdated) =>
        ClinicOfficialDocumentPdfHelper.BuildPrescriptionSlip(
            encounter, patient, staffDoctor, settings, configuration, out encounterUpdated);

    public static LabOrderSlipDto BuildLabOrderSlip(
        LabOrder order,
        Patient? patient,
        StaffMember? doctor,
        FacilitySettings settings,
        string uploadUrl) =>
        ClinicOfficialDocumentPdfHelper.BuildLabOrderSlip(order, patient, doctor, settings, uploadUrl);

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
