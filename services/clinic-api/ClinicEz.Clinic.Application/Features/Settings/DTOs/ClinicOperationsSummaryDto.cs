using System;
using ClinicEz.Clinic.Domain.Entities;

namespace ClinicEz.Clinic.Application.Features.Settings.DTOs;

/// <summary>
/// Non-sensitive operational summary of clinic settings safe for all authenticated staff
/// (queue join link/passcode, TV waiting display config, kiosk intake toggle,
/// PhilHealth configuration status/accreditation, branding, and letterhead).
/// Strictly excludes license tokens, PhilHealth secrets/PMCC/SWCert/base URLs,
/// tax/fee/doctor-share financials, and administrative policies.
/// </summary>
public sealed record ClinicOperationsSummaryDto(
    Guid ClinicId,
    string TenantId,
    string ClinicName,
    string? TenantSlug = null,
    string? FacilitySlug = null,
    bool IsJoinEnabled = true,
    string? JoinCode = null,
    DateTime? JoinCodeExpiresAt = null,
    bool TvDisplayMaskPatientNames = true,
    string? TvDisplayPin = null,
    bool TvDisplayShowPhysicianName = true,
    string TvDisplaySoundTheme = "classicChime",
    bool TvDisplayVoiceEnabled = false,
    bool IsKioskIntakeEnabled = false,
    bool IsPhilHealthConfigured = false,
    string? AccreditationNumber = null,
    string PrimaryColorHex = "#0284C7",
    string? PrimaryLogoUrl = null,
    string? LetterheadHeader = null,
    string? LetterheadSubHeader = null,
    string? LetterheadAddress = null,
    string? LetterheadContact = null,
    string? LetterheadFooter = null,
    string? LetterheadDohLto = null,
    string? LetterheadAccentColorHex = null,
    bool IsMembersOnly = false)
{
    public static ClinicOperationsSummaryDto FromEntity(FacilitySettings settings) => new(
        ClinicId: settings.ClinicId,
        TenantId: settings.TenantId,
        ClinicName: settings.ClinicName,
        TenantSlug: settings.TenantSlug,
        FacilitySlug: settings.FacilitySlug,
        IsJoinEnabled: settings.IsJoinEnabled,
        JoinCode: settings.JoinCode,
        JoinCodeExpiresAt: settings.JoinCodeExpiresAt,
        TvDisplayMaskPatientNames: settings.TvDisplayMaskPatientNames,
        TvDisplayPin: settings.TvDisplayPin,
        TvDisplayShowPhysicianName: settings.TvDisplayShowPhysicianName,
        TvDisplaySoundTheme: string.IsNullOrWhiteSpace(settings.TvDisplaySoundTheme) ? "classicChime" : settings.TvDisplaySoundTheme,
        TvDisplayVoiceEnabled: settings.TvDisplayVoiceEnabled,
        IsKioskIntakeEnabled: settings.IsKioskIntakeEnabled,
        IsPhilHealthConfigured: settings.IsPhilHealthConfigured,
        AccreditationNumber: settings.AccreditationNumber,
        PrimaryColorHex: string.IsNullOrWhiteSpace(settings.PrimaryColorHex) ? "#0284C7" : settings.PrimaryColorHex,
        PrimaryLogoUrl: settings.PrimaryLogoUrl,
        LetterheadHeader: settings.LetterheadHeader,
        LetterheadSubHeader: settings.LetterheadSubHeader,
        LetterheadAddress: settings.LetterheadAddress,
        LetterheadContact: settings.LetterheadContact,
        LetterheadFooter: settings.LetterheadFooter,
        LetterheadDohLto: settings.LetterheadDohLto,
        LetterheadAccentColorHex: settings.LetterheadAccentColorHex,
        IsMembersOnly: settings.IsMembersOnly);

    public static ClinicOperationsSummaryDto CreateDefault(Guid clinicId, string tenantId) => new(
        ClinicId: clinicId,
        TenantId: tenantId,
        ClinicName: "Clinic Facility");
}
