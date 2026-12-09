using System;
using System.Collections.Generic;
using ClinicEz.Shared.Licensing;

namespace ClinicEz.Shared.Common;

public record PublicImagePayload(
    string ContentType,
    string Base64Data,
    string? Version = null);

public record FacilityProviderDto(
    Guid Id,
    string Name,
    string Specialty,
    string? ProfessionalLicenseNo = null,
    bool IsActive = true,
    int DisplayOrder = 0,
    string? Role = null,
    Guid? CanonicalProviderId = null,
    string? NormalizedLicenseNo = null,
    DateOnly? PrcExpiryDate = null,
    bool IsDirectoryOptIn = true,
    PractitionerVerificationLevel VerificationStatus = PractitionerVerificationLevel.Unverified,
    string? FirstName = null,
    string? LastName = null,
    string? Bio = null,
    string? AvatarUrl = null,
    IReadOnlyList<ProviderAvailabilityWindowDto>? Availabilities = null,
    PublicImagePayload? AvatarImage = null,
    bool ClearAvatar = false);

public record ClinicServiceDto(
    Guid ServiceId,
    string Name,
    string Category,
    decimal StandardPrice,
    bool IsActive = true);

public record FacilityCreatedEvent
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public string TenantId { get; init; } = string.Empty;
    public string? TenantSlug { get; init; }
    public FacilityType FacilityType { get; init; }
    public Guid ResourceId { get; init; }
    public string Name { get; init; } = string.Empty;
    public string? Slug { get; init; }
    public DateTime CreatedAt { get; init; } = DateTime.UtcNow;

    // Cryptographically signed license information rooted upon facility activation
    public string? LicenseToken { get; init; }
    public FacilityLimits? Limits { get; init; }
    public string? PlanTier { get; init; }
    public DateTime? LicenseExpiresAt { get; init; }

    public string? ConsoleUrl { get; init; }

    // Synchronized public directory metadata & clinical providers (populated on FacilityDirectoryUpdated)
    public string? Address { get; init; }
    public string? City { get; init; }
    public string? Province { get; init; }
    public string? Region { get; init; }
    public double? Latitude { get; init; }
    public double? Longitude { get; init; }
    public string? ContactNumber { get; init; }
    public string? ContactEmail { get; init; }
    public string? OperatingHours { get; init; }
    public string? Classification { get; init; }
    public string? LogoUrl { get; init; }
    public PublicImagePayload? LogoImage { get; init; }
    public bool ClearLogo { get; init; }
    public bool? IsPhilHealthAccredited { get; init; }
    public bool? IsPublic { get; init; }
    public bool? IsWorkspaceEligible { get; init; }
    public bool? IsDirectoryPublished { get; init; }
    public IReadOnlyList<FacilityProviderDto>? Providers { get; init; }
    public IReadOnlyList<ClinicServiceDto>? Services { get; init; }
    public bool? IsBookingPaused { get; init; }
    public bool? IsJoinGated { get; init; }
    public string? JoinCode { get; init; }
    public DateTime? JoinCodeExpiresAtUtc { get; init; }
    public bool? IsPlatformVerified { get; init; }
    public PlatformVerificationStatus? PlatformVerificationStatus { get; init; }
    public string? VerificationRejectionReason { get; init; }
    public DirectorySourceKind DirectorySource { get; init; } = DirectorySourceKind.Unspecified;
    public bool ReplaceProvidersSnapshot { get; init; } = true;
    public bool? SupportsTeleconsult { get; init; }
    public int? MaxActiveBookingsPerPatient { get; init; }
    public int? MaxAdvanceBookingDays { get; init; }
    public string? DeploymentMode { get; init; }
    public DateTime? LastHeartbeatAtUtc { get; init; }
    public bool? IsClinicOnline { get; init; }

    // Central Workspace Branch baseline (non-secret metadata propagated from Portal)
    public Guid? BranchId { get; init; }
    public string? BranchName { get; init; }
    public string? BranchPhilHealthAccreditationNumber { get; init; }
    public string? BranchPmccNumber { get; init; }
    public string? BranchSoftwareCertificateId { get; init; }
    public string? BranchPhilHealthBaseUrl { get; init; }
    public bool IsBranchPhilHealthAccredited { get; init; } = false;
}

