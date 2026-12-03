using System;
using System.Collections.Generic;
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

    /// <summary>
    /// Resolves the canonical Tenant GUID for interop envelopes and document digests.
    /// Migrated v1 rows may carry a tenant slug (e.g. "ustp-cdo") in <paramref name="entityTenantId"/>,
    /// whereas <c>interop-hub</c> and <c>portal-api</c> strictly require the facility's canonical Tenant GUID
    /// stored in <see cref="FacilitySettings.TenantId"/>.
    /// </summary>
    public static string ResolveCanonicalTenantId(
        string? entityTenantId,
        FacilitySettings? settings,
        string? fallbackTenantId = null)
    {
        if (!string.IsNullOrWhiteSpace(settings?.TenantId) && Guid.TryParse(settings.TenantId.Trim(), out _))
            return settings.TenantId.Trim();

        if (!string.IsNullOrWhiteSpace(entityTenantId) && Guid.TryParse(entityTenantId.Trim(), out _))
            return entityTenantId.Trim();

        if (!string.IsNullOrWhiteSpace(fallbackTenantId) && Guid.TryParse(fallbackTenantId.Trim(), out _))
            return fallbackTenantId.Trim();

        if (!string.IsNullOrWhiteSpace(entityTenantId) &&
            !string.Equals(entityTenantId.Trim(), "default", StringComparison.OrdinalIgnoreCase))
            return entityTenantId.Trim();

        if (!string.IsNullOrWhiteSpace(settings?.TenantId) &&
            !string.Equals(settings.TenantId.Trim(), "default", StringComparison.OrdinalIgnoreCase))
            return settings.TenantId.Trim();

        if (!string.IsNullOrWhiteSpace(fallbackTenantId))
            return fallbackTenantId.Trim();

        return "default";
    }

    public static DocumentAttestationPublishedPayload BuildMedicalCertificate(
        MedicalCertificate cert,
        FacilitySettings? settings,
        IDocumentSecurityService securityService)
    {
        var tenantId = ResolveCanonicalTenantId(cert.TenantId, settings);
        var issuedAt = cert.SignedAt ?? cert.CreatedAt;

        // Preserve any existing non-empty digest so QR codes on already-printed PDFs keep verifying.
        // Compute canonical SEC-SHA256-* digest when missing (e.g. freshly migrated v1 rows).
        if (string.IsNullOrWhiteSpace(cert.SecurityDigest))
        {
            cert.SecurityDigest = securityService.ComputeDocumentDigest(
                tenantId,
                "MED-CERT",
                cert.CertificateNumber,
                cert.PatientId,
                cert.PrcLicenseNumber,
                issuedAt);
        }

        return new DocumentAttestationPublishedPayload
        {
            SourceDocumentId = cert.Id,
            TenantId = tenantId,
            FacilityId = cert.ClinicId,
            DocumentKind = "medical-certificate",
            DocumentNumber = cert.CertificateNumber,
            SecurityDigest = cert.SecurityDigest,
            VerificationTokenHash = null,
            ClinicName = settings?.ClinicName ?? DefaultClinicName,
            ClinicAddress = settings?.LetterheadAddress,
            ClinicContact = settings?.LetterheadContact,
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
        var tenantId = ResolveCanonicalTenantId(referral.TenantId, settings);
        var issuedAt = referral.SignedAt ?? referral.CreatedAt;

        if (string.IsNullOrWhiteSpace(referral.SecurityDigest))
        {
            referral.SecurityDigest = securityService.ComputeDocumentDigest(
                tenantId,
                "REFERRAL",
                referral.ReferralNumber,
                referral.PatientId,
                referral.ReferringDoctorPrcNumber ?? "PHYSICIAN",
                issuedAt);
        }

        return new DocumentAttestationPublishedPayload
        {
            SourceDocumentId = referral.Id,
            TenantId = tenantId,
            FacilityId = referral.ClinicId,
            DocumentKind = "referral",
            DocumentNumber = referral.ReferralNumber,
            SecurityDigest = referral.SecurityDigest,
            VerificationTokenHash = null,
            ClinicName = settings?.ClinicName ?? DefaultClinicName,
            ClinicAddress = settings?.LetterheadAddress,
            ClinicContact = settings?.LetterheadContact,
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
        var tenantId = ResolveCanonicalTenantId(encounter.TenantId, settings);
        var issuedAt = encounter.SignedAt ?? encounter.EncounterDate;
        var firstSerial = encounter.Prescriptions
            .Select(p => p.UniquePrescriptionSecurityCode?.Trim())
            .FirstOrDefault(s => !string.IsNullOrWhiteSpace(s));
        var rxNumber = !string.IsNullOrWhiteSpace(encounter.PrescriptionNumber)
            ? encounter.PrescriptionNumber.Trim()
            : (firstSerial ?? $"RX-{encounter.EncounterDate:yyyyMMdd}-{encounter.Id.ToString("N")[..6].ToUpper()}");

        var digest = securityService.ComputeDocumentDigest(
            tenantId,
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
        var hasDispensedItems = encounter.Prescriptions.Any(p => p.IsDispensed || p.IsClinicDispensed);
        var isAlreadyDispensed = encounter.RxDispenseStatus is
            PrescriptionDispenseStatus.DispensedAtPartnerPharmacy or PrescriptionDispenseStatus.DispensedExternally
            || hasDispensedItems;
        var dispensedAtUtc = encounter.RxDispensedAt
            ?? encounter.Prescriptions
                .Where(p => p.ClinicDispensedAt.HasValue)
                .Select(p => p.ClinicDispensedAt)
                .Max();
        var effectiveDispenseStatus = isAlreadyDispensed && encounter.RxDispenseStatus == PrescriptionDispenseStatus.Issued
            ? PrescriptionDispenseStatus.DispensedExternally.ToString()
            : encounter.RxDispenseStatus.ToString();

        return new DocumentAttestationPublishedPayload
        {
            SourceDocumentId = encounter.Id,
            TenantId = tenantId,
            FacilityId = encounter.ClinicId,
            DocumentKind = "rx",
            DocumentNumber = rxNumber,
            SecurityDigest = digest,
            VerificationTokenHash = tokenHash,
            ClinicName = settings?.ClinicName ?? DefaultClinicName,
            ClinicAddress = settings?.LetterheadAddress,
            ClinicContact = settings?.LetterheadContact,
            DoctorName = encounter.DoctorName,
            DoctorPrcLicense = encounter.DoctorPrcLicense,
            DoctorPtr = encounter.DoctorPtr,
            DoctorS2License = encounter.DoctorS2License,
            IssuedAtUtc = issuedAt,
            ExpiresAtUtc = issuedAt.AddDays(30),
            Status = encounter.IsDeleted ? "REVOKED" : (isAlreadyDispensed ? "DISPENSED" : "VALID"),
            IsAlreadyDispensed = isAlreadyDispensed,
            DispenseStatus = effectiveDispenseStatus,
            DispensedPharmacyName = encounter.RxDispensedPharmacyName ?? encounter.RxPharmacyName,
            DispensedAtUtc = dispensedAtUtc,
            HasDangerousDrug = encounter.Prescriptions.Any(p => p.IsDangerousDrug),
            ItemCount = encounter.Prescriptions.Count
        };
    }

    /// <summary>
    /// Builds the primary prescription attestation for <paramref name="encounter"/> plus companion
    /// attestations for any additional distinct legacy v1 prescription serial numbers stored in
    /// <see cref="PrescriptionItem.UniquePrescriptionSecurityCode"/> (e.g. a single v1 consultation
    /// issuing multiple separate prescription headers such as #EZDN83DH1 and #EZ4E7JDH4).
    /// </summary>
    public static IReadOnlyList<DocumentAttestationPublishedPayload> BuildPrescriptions(
        ConsultationEncounter encounter,
        FacilitySettings? settings,
        IDocumentSecurityService securityService)
    {
        var primary = BuildPrescription(encounter, settings, securityService);
        var results = new List<DocumentAttestationPublishedPayload> { primary };

        if (encounter.Prescriptions.Count == 0)
        {
            return results;
        }

        var secondaryGroups = encounter.Prescriptions
            .Where(p => !string.IsNullOrWhiteSpace(p.UniquePrescriptionSecurityCode))
            .GroupBy(p => p.UniquePrescriptionSecurityCode!.Trim(), StringComparer.OrdinalIgnoreCase)
            .Where(g => !string.Equals(g.Key, primary.DocumentNumber, StringComparison.OrdinalIgnoreCase))
            .OrderBy(g => g.Key, StringComparer.OrdinalIgnoreCase);

        var issuedAt = encounter.SignedAt ?? encounter.EncounterDate;

        foreach (var group in secondaryGroups)
        {
            var serialNumber = group.Key;
            var groupItems = group.ToList();
            var groupDispensed = groupItems.Any(p => p.IsDispensed || p.IsClinicDispensed)
                || encounter.RxDispenseStatus is PrescriptionDispenseStatus.DispensedAtPartnerPharmacy or PrescriptionDispenseStatus.DispensedExternally;
            var groupDispensedAt = groupItems
                .Where(p => p.ClinicDispensedAt.HasValue)
                .Select(p => p.ClinicDispensedAt)
                .Max() ?? encounter.RxDispensedAt;

            var secondaryDigest = securityService.ComputeDocumentDigest(
                primary.TenantId,
                "PRESCRIPTION",
                serialNumber,
                encounter.PatientId,
                encounter.DoctorPrcLicense ?? "PHYSICIAN",
                issuedAt);

            results.Add(new DocumentAttestationPublishedPayload
            {
                SourceDocumentId = DeriveSecondaryRxAttestationId(encounter.Id, serialNumber),
                TenantId = primary.TenantId,
                FacilityId = encounter.ClinicId,
                DocumentKind = "rx",
                DocumentNumber = serialNumber,
                SecurityDigest = secondaryDigest,
                VerificationTokenHash = null,
                ClinicName = primary.ClinicName,
                ClinicAddress = primary.ClinicAddress,
                ClinicContact = primary.ClinicContact,
                DoctorName = encounter.DoctorName,
                DoctorPrcLicense = encounter.DoctorPrcLicense,
                DoctorPtr = encounter.DoctorPtr,
                DoctorS2License = encounter.DoctorS2License,
                IssuedAtUtc = issuedAt,
                ExpiresAtUtc = issuedAt.AddDays(30),
                Status = encounter.IsDeleted ? "REVOKED" : (groupDispensed ? "DISPENSED" : "VALID"),
                IsAlreadyDispensed = groupDispensed,
                DispenseStatus = groupDispensed ? PrescriptionDispenseStatus.DispensedExternally.ToString() : encounter.RxDispenseStatus.ToString(),
                DispensedPharmacyName = encounter.RxDispensedPharmacyName ?? encounter.RxPharmacyName,
                DispensedAtUtc = groupDispensedAt,
                HasDangerousDrug = groupItems.Any(p => p.IsDangerousDrug),
                ItemCount = groupItems.Count
            });
        }

        return results;
    }

    public static Guid DeriveSecondaryRxAttestationId(Guid encounterId, string serialNumber)
    {
        var input = $"clinicez:rx-secondary:{encounterId:D}:{serialNumber.Trim().ToUpperInvariant()}";
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        var guidBytes = new byte[16];
        Array.Copy(hash, 0, guidBytes, 0, 16);
        // Set RFC 4122 version 5 / variant bits for deterministic UUID hygiene
        guidBytes[6] = (byte)((guidBytes[6] & 0x0F) | 0x50);
        guidBytes[8] = (byte)((guidBytes[8] & 0x3F) | 0x80);
        return new Guid(guidBytes);
    }

    public static DocumentAttestationPublishedPayload BuildLabOrder(
        LabOrder order,
        FacilitySettings? settings,
        IDocumentSecurityService securityService,
        string? fallbackTenantId = null)
    {
        var tenantId = ResolveCanonicalTenantId(order.TenantId, settings, fallbackTenantId);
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
        var tenantId = ResolveCanonicalTenantId(invoice.TenantId, settings, fallbackTenantId);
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
