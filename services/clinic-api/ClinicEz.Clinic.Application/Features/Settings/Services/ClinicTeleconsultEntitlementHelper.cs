using System;
using System.Linq;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Shared.Licensing;

namespace ClinicEz.Clinic.Application.Features.Settings.Services;

/// <summary>
/// Single source of truth for whether a clinic both holds a valid workspace teleconsultation
/// entitlement and has enabled teleconsultation in its facility settings.
/// </summary>
public static class ClinicTeleconsultEntitlementHelper
{
    public static bool IsWorkspaceEntitled(
        FacilitySettings settings,
        IFacilityLicenseValidator? licenseValidator = null)
    {
        if (string.IsNullOrWhiteSpace(settings.LicenseToken))
        {
            return false;
        }

        var validator = licenseValidator ?? new FacilityLicenseValidator();
        var validation = validator.Validate(settings.LicenseToken, settings.ClinicId, settings.TenantId);
        return validation.IsValid &&
               validation.Payload?.EnabledFeatures != null &&
               validation.Payload.EnabledFeatures.Contains(FacilityFeatureKeys.Teleconsultation, StringComparer.OrdinalIgnoreCase);
    }

    public static bool IsEffectivelyEnabled(
        FacilitySettings? settings,
        IFacilityLicenseValidator? licenseValidator = null)
    {
        if (settings is null || !settings.EnableTeleconsultation)
        {
            return false;
        }

        // Dev/unlicensed unit-test fallback matches CreateAppointmentCommandHandler behavior:
        // when no license token is present, defer to the local EnableTeleconsultation toggle;
        // when a license token is present, require active Teleconsultation entitlement.
        if (string.IsNullOrWhiteSpace(settings.LicenseToken))
        {
            return true;
        }

        return IsWorkspaceEntitled(settings, licenseValidator);
    }
}
