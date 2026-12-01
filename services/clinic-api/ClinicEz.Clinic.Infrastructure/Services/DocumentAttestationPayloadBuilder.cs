using System;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Shared.Documents.Security;
using ClinicEz.Shared.Interoperability;

namespace ClinicEz.Clinic.Infrastructure.Services;

/// <summary>
/// Single source of truth for constructing zero-PHI <see cref="DocumentAttestationPublishedPayload"/>
/// messages across both real-time EF Core interception (<c>ClinicPortalProjectionInterceptor</c>)
/// and idempotent historical backfill (<c>ClinicPortalStartupBackfillHostedService</c>).
/// </summary>
public static class DocumentAttestationPayloadBuilder
{
    private const string DefaultClinicName = "Clinic EZ Medical Facility";

    public static string? NormalizeLogoUrl(string? logoUrl) =>
        string.IsNullOrWhiteSpace(logoUrl) ? null : logoUrl.Trim();

    public static DocumentAttestationPublishedPayload BuildMedicalCertificate(
        MedicalCertificate cert,
        FacilitySettings? settings,
        IDocumentSecurityService securityService)
    {
        var issuedAt = cert.SignedAt ?? cert.CreatedAt;

        // Preserve any existing non-empty digest so QR codes on already-printed PDFs keep verifying.
        // Compute canonical SEC-SHA256-* digest when missing (e.g. freshly migrated v1 rows).
        if (string.IsNullOrWhiteSpace(cert.SecurityDigest))
        {
            cert.SecurityDigest = securityService.ComputeDocumentDigest(
                cert.TenantId,
                "MED-CERT",
                cert.CertificateNumber,
                cert.PatientId,
                cert.PrcLicenseNumber,
                issuedAt);
        }

        return new DocumentAttestationPublishedPayload
        {
            SourceDocumentId = cert.Id,
            TenantId = cert.TenantId,
            FacilityId = cert.ClinicId,
            DocumentKind = "medical-certificate",
            DocumentNumber = cert.CertificateNumber,
            SecurityDigest = cert.SecurityDigest,
            VerificationTokenHash = null,
            ClinicName = settings?.ClinicName ?? DefaultClinicName,
            ClinicAddress = settings?.LetterheadAddress,
            ClinicContact = settings?.LetterheadContact,
            ClinicLogoUrl = NormalizeLogoUrl(settings?.PrimaryLogoUrl),
            DoctorName = cert.DoctorName,
            DoctorPrcLicense = cert.PrcLicenseNumber,
            DoctorPtr = cert.PtrNumber,
            DoctorS2License = null,
            IssuedAtUtc = issuedAt,
            ExpiresAtUtc = cert.RestEndDate?.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc),
            Status = cert.IsDeleted ? "REVOKED" : "VALID",
            IsAlreadyDispensed = false,
            DispenseStatus = null,
            DispensedPharmacyName = null,
            DispensedAtUtc = null,
            HasDangerousDrug = false,
            ItemCount = 1
        };
    }

    public static DocumentAttestationPublishedPayload BuildReferralLetter(
        ReferralLetter referral,
        FacilitySettings? settings,
        IDocumentSecurityService securityService)
    {
        var issuedAt = referral.SignedAt ?? referral.CreatedAt;

        if (string.IsNullOrWhiteSpace(referral.SecurityDigest))
        {
            referral.SecurityDigest = securityService.ComputeDocumentDigest(
                referral.TenantId,
                "REFERRAL",
                referral.ReferralNumber,
                referral.PatientId,
                referral.ReferringDoctorPrcNumber ?? "PHYSICIAN",
                issuedAt);
        }

        return new DocumentAttestationPublishedPayload
        {
            SourceDocumentId = referral.Id,
            TenantId = referral.TenantId,
            FacilityId = referral.ClinicId,
            DocumentKind = "referral",
            DocumentNumber = referral.ReferralNumber,
            SecurityDigest = referral.SecurityDigest,
            VerificationTokenHash = null,
            ClinicName = settings?.ClinicName ?? DefaultClinicName,
            ClinicAddress = settings?.LetterheadAddress,
            ClinicContact = settings?.LetterheadContact,
            ClinicLogoUrl = NormalizeLogoUrl(settings?.PrimaryLogoUrl),
            DoctorName = referral.ReferringDoctorName,
            DoctorPrcLicense = referral.ReferringDoctorPrcNumber,
            DoctorPtr = null,
            DoctorS2License = null,
            IssuedAtUtc = issuedAt,
            ExpiresAtUtc = null,
            Status = referral.IsDeleted ? "REVOKED" : "VALID",
            IsAlreadyDispensed = false,
            DispenseStatus = null,
            DispensedPharmacyName = null,
            DispensedAtUtc = null,
            HasDangerousDrug = false,
            ItemCount = 1
        };
    }

    public static DocumentAttestationPublishedPayload BuildPrescription(
        ConsultationEncounter encounter,
        FacilitySettings? settings,
        IDocumentSecurityService securityService)
    {
        var issuedAt = encounter.SignedAt ?? encounter.EncounterDate;
        var rxNumber = encounter.PrescriptionNumber
            ?? $"RX-{encounter.EncounterDate:yyyyMMdd}-{encounter.Id.ToString("N")[..6].ToUpper()}";

        var digest = securityService.ComputeDocumentDigest(
            encounter.TenantId,
            "PRESCRIPTION",
            rxNumber,
            encounter.PatientId,
            encounter.DoctorPrcLicense ?? "PHYSICIAN",
            issuedAt);

        // Mint RxPublicVerificationToken as {clinicId:N}.{secret} if null
        if (string.IsNullOrWhiteSpace(encounter.RxPublicVerificationToken))
        {
            encounter.RxPublicVerificationToken = $"{encounter.ClinicId:N}.{Guid.NewGuid():N}";
        }

        var tokenHash = Convert.ToHexString(
            SHA256.HashData(Encoding.UTF8.GetBytes(encounter.RxPublicVerificationToken))).ToLowerInvariant();
        var isAlreadyDispensed = encounter.RxDispenseStatus is
            PrescriptionDispenseStatus.DispensedAtPartnerPharmacy or PrescriptionDispenseStatus.DispensedExternally;

        return new DocumentAttestationPublishedPayload
        {
            SourceDocumentId = encounter.Id,
            TenantId = encounter.TenantId,
            FacilityId = encounter.ClinicId,
            DocumentKind = "rx",
            DocumentNumber = rxNumber,
            SecurityDigest = digest,
            VerificationTokenHash = tokenHash,
            ClinicName = settings?.ClinicName ?? DefaultClinicName,
            ClinicAddress = settings?.LetterheadAddress,
            ClinicContact = settings?.LetterheadContact,
            ClinicLogoUrl = NormalizeLogoUrl(settings?.PrimaryLogoUrl),
            DoctorName = encounter.DoctorName,
            DoctorPrcLicense = encounter.DoctorPrcLicense,
            DoctorPtr = encounter.DoctorPtr,
            DoctorS2License = encounter.DoctorS2License,
            IssuedAtUtc = issuedAt,
            ExpiresAtUtc = issuedAt.AddDays(30),
            Status = encounter.IsDeleted ? "REVOKED" : (isAlreadyDispensed ? "DISPENSED" : "VALID"),
            IsAlreadyDispensed = isAlreadyDispensed,
            DispenseStatus = encounter.RxDispenseStatus.ToString(),
            DispensedPharmacyName = encounter.RxDispensedPharmacyName ?? encounter.RxPharmacyName,
            DispensedAtUtc = encounter.RxDispensedAt,
            HasDangerousDrug = encounter.Prescriptions.Any(p => p.IsDangerousDrug),
            ItemCount = encounter.Prescriptions.Count
        };
    }

    public static DocumentAttestationPublishedPayload BuildLabOrder(
        LabOrder order,
        FacilitySettings? settings,
        IDocumentSecurityService securityService,
        string? fallbackTenantId = null)
    {
        var tenantId = order.TenantId ?? fallbackTenantId ?? "default";
        var issuedAt = order.OrderDate;
        var digest = securityService.ComputeDocumentDigest(
            tenantId,
            "LAB-SLIP",
            order.OrderNumber,
            order.PatientId,
            "UNASSIGNED",
            issuedAt);

        return new DocumentAttestationPublishedPayload
        {
            SourceDocumentId = order.Id,
            TenantId = tenantId,
            FacilityId = order.ClinicId,
            DocumentKind = "lab-order",
            DocumentNumber = order.OrderNumber,
            SecurityDigest = digest,
            VerificationTokenHash = null,
            ClinicName = settings?.ClinicName ?? DefaultClinicName,
            ClinicAddress = settings?.LetterheadAddress,
            ClinicContact = settings?.LetterheadContact,
            ClinicLogoUrl = NormalizeLogoUrl(settings?.PrimaryLogoUrl),
            DoctorName = order.OrderedByDoctorName,
            DoctorPrcLicense = null,
            DoctorPtr = null,
            DoctorS2License = null,
            IssuedAtUtc = issuedAt,
            ExpiresAtUtc = null,
            Status = order.IsDeleted ? "REVOKED" : "VALID",
            IsAlreadyDispensed = false,
            DispenseStatus = null,
            DispensedPharmacyName = null,
            DispensedAtUtc = null,
            HasDangerousDrug = false,
            ItemCount = order.Items.Count
        };
    }

    public static DocumentAttestationPublishedPayload BuildInvoice(
        Invoice invoice,
        FacilitySettings? settings,
        IDocumentSecurityService securityService,
        string? fallbackTenantId = null)
    {
        var tenantId = invoice.TenantId ?? fallbackTenantId ?? "default";
        var issuedAt = invoice.CreatedAt != default ? invoice.CreatedAt : invoice.InvoiceDate;
        var digest = securityService.ComputeDocumentDigest(
            tenantId,
            "OFFICIAL-RECEIPT",
            invoice.InvoiceNumber,
            invoice.PatientId,
            "CASHIER",
            issuedAt);

        var isRevoked = invoice.IsDeleted
            || invoice.Status == InvoiceStatus.Voided
            || invoice.Status == InvoiceStatus.Refunded;

        return new DocumentAttestationPublishedPayload
        {
            SourceDocumentId = invoice.Id,
            TenantId = tenantId,
            FacilityId = invoice.ClinicId,
            DocumentKind = "receipt",
            DocumentNumber = invoice.InvoiceNumber,
            SecurityDigest = digest,
            VerificationTokenHash = null,
            ClinicName = settings?.ClinicName ?? DefaultClinicName,
            ClinicAddress = settings?.LetterheadAddress,
            ClinicContact = settings?.LetterheadContact,
            ClinicLogoUrl = NormalizeLogoUrl(settings?.PrimaryLogoUrl),
            DoctorName = invoice.BilledByStaffName ?? "Cashier Staff",
            DoctorPrcLicense = null,
            DoctorPtr = null,
            DoctorS2License = null,
            IssuedAtUtc = issuedAt,
            ExpiresAtUtc = null,
            Status = isRevoked ? "REVOKED" : "VALID",
            IsAlreadyDispensed = false,
            DispenseStatus = null,
            DispensedPharmacyName = null,
            DispensedAtUtc = null,
            HasDangerousDrug = false,
            ItemCount = invoice.LineItems.Count
        };
    }
}
