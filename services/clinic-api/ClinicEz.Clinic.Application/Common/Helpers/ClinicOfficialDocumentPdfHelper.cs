using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.LabOrders.Queries;
using ClinicEz.Clinic.Application.Features.Prescriptions.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Documents.Configuration;
using ClinicEz.Shared.Documents.Security;
using ClinicEz.Shared.Interoperability;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Query;
using Microsoft.Extensions.Configuration;

namespace ClinicEz.Clinic.Application.Common.Helpers;

/// <summary>
/// Single source of truth for constructing official clinic document slips and rendering QuestPDF bytes
/// across Clinic App downloads, Send Copies via Email, and Patient Portal interop publishing.
/// </summary>
public static class ClinicOfficialDocumentPdfHelper
{
    public static Task<T?> FirstOrDefaultSafeAsync<T>(IQueryable<T> query, CancellationToken ct) =>
        query.Provider is IAsyncQueryProvider
            ? query.FirstOrDefaultAsync(ct)
            : Task.FromResult(query.FirstOrDefault());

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

    public static LabRequisitionIssuedEvent BuildLabRequisitionIssuedEvent(
        LabOrder order,
        ClinicIdentity clinic,
        Patient patient,
        StaffMember? doctor,
        string prcLicense,
        string? ptrNumber,
        string? doctorName,
        string? branchId,
        string? visitKey,
        MintedUploadGrant upload,
        DateTime issuedAtUtc)
    {
        var cleanDiagnosis = MarkdownTextHelper.ToSingleLinePlainTextOrNull(order.ClinicalDiagnosis);

        return new LabRequisitionIssuedEvent
        {
            RequisitionId = order.Id,
            AccessionNumber = order.OrderNumber,
            OrderingFacilityId = clinic.ClinicId.ToString(),
            OrderingFacilityName = clinic.Name,
            TenantId = clinic.TenantId,
            BranchId = branchId,
            VisitKey = visitKey,
            TargetFacilityId = order.TargetFacilityId?.ToString(),
            TargetTenantId = order.TargetTenantId,
            OrderingDoctor = new OrderingDoctorDto
            {
                DoctorId = (order.OrderedByDoctorId ?? doctor?.Id ?? Guid.Empty).ToString(),
                DoctorName = !string.IsNullOrWhiteSpace(doctorName)
                    ? doctorName.Trim()
                    : (doctor != null ? $"{doctor.Title} {doctor.FirstName} {doctor.LastName}".Trim() : string.Empty),
                PrcLicenseNumber = prcLicense.Trim(),
                PtrNumber = ptrNumber,
                Specialization = doctor?.Specialty
            },
            Patient = new RequisitionPatientDto
            {
                PatientId = patient.CloudPatientId ?? Guid.Empty,
                FullName = order.PatientName,
                PhilHealthPin = patient.PhilHealthNumber,
                NationalId = patient.SeniorCitizenId ?? patient.PwdId,
                DateOfBirth = patient.DateOfBirth?.ToString("yyyy-MM-dd") ?? string.Empty,
                Age = patient.DateOfBirth.HasValue
                    ? PatientAge.InYears(patient.DateOfBirth.Value, DateOnly.FromDateTime(DateTime.UtcNow))
                    : 0,
                Gender = patient.Sex.ToString(),
                ContactNumber = patient.ContactNumber
            },
            Icd10Code = cleanDiagnosis,
            ProvisionalDiagnosis = cleanDiagnosis,
            FastingInstructions = order.Notes,
            Urgency = "Routine",
            Items = order.Items.Select(i => new RequisitionItemDto
            {
                ItemCode = i.TestName.ToUpperInvariant().Replace(" ", "_")[..Math.Min(i.TestName.Length, 15)],
                ItemName = i.TestName,
                Category = i.Category,
                Urgency = "Routine",
                SpecimenRequirement = i.Instructions
            }).ToList(),
            PublicUploadToken = upload.Token,
            PublicUploadUrl = upload.Url,
            IssuedAt = issuedAtUtc
        };
    }

    public static (byte[] Bytes, string FileName) RenderPrescriptionPdf(
        IClinicDocumentPdfService pdfService,
        ConsultationEncounter encounter,
        Patient? patient,
        StaffMember? doctor,
        FacilitySettings settings,
        IConfiguration? configuration,
        out bool encounterUpdated,
        bool? wetSignature = null)
    {
        var slip = BuildPrescriptionSlip(encounter, patient, doctor, settings, configuration, out encounterUpdated);
        var hasControlledDrugs = encounter.Prescriptions.Any(p => p.IsDangerousDrug);
        var sigMode = ResolveSignatureMode(wetSignature, doctor, forceWet: hasControlledDrugs);
        var bytes = pdfService.GeneratePrescriptionPdf(slip, settings, doctor: doctor, signatureMode: sigMode);
        return (bytes, $"Prescription-{slip.PrescriptionNumber}.pdf");
    }

    public static (byte[] Bytes, string FileName) RenderMedicalCertificatePdf(
        IClinicDocumentPdfService pdfService,
        MedicalCertificate cert,
        Patient? patient,
        StaffMember? doctor,
        FacilitySettings settings,
        bool? wetSignature = null)
    {
        var sigMode = ResolveSignatureMode(wetSignature, doctor) ?? SignatureMode.ESignatureSpecimen;
        var bytes = pdfService.GenerateMedicalCertificatePdf(cert, settings, patient, doctor, sigMode);
        return (bytes, $"MedicalCertificate-{cert.CertificateNumber}.pdf");
    }

    public static (byte[] Bytes, string FileName) RenderReferralLetterPdf(
        IClinicDocumentPdfService pdfService,
        ReferralLetter referral,
        Patient? patient,
        StaffMember? doctor,
        FacilitySettings settings,
        bool? wetSignature = null)
    {
        var sigMode = ResolveSignatureMode(wetSignature, doctor) ?? SignatureMode.ESignatureSpecimen;
        var bytes = pdfService.GenerateReferralLetterPdf(referral, settings, patient, doctor, sigMode);
        return (bytes, $"ReferralLetter-{referral.ReferralNumber}.pdf");
    }

    public static (byte[] Bytes, string FileName) RenderLabRequisitionPdf(
        IClinicDocumentPdfService pdfService,
        LabOrder order,
        Patient? patient,
        StaffMember? doctor,
        FacilitySettings settings,
        string uploadUrl,
        bool? wetSignature = null)
    {
        var sigMode = ResolveSignatureMode(wetSignature, doctor);
        var slip = BuildLabOrderSlip(order, patient, doctor, settings, uploadUrl);
        var bytes = pdfService.GenerateLabRequisitionSlipPdf(slip, settings, doctor: doctor, signatureMode: sigMode);
        return (bytes, $"LabRequisition-{order.OrderNumber}.pdf");
    }
}
