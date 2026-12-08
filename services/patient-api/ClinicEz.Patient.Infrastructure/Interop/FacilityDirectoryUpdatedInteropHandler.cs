using System.IO;
using System.Text.RegularExpressions;
using ClinicEz.Patient.Application.Common.Helpers;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Handling;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Patient.Infrastructure.Interop;

/// <summary>
/// Handles <c>facility.directory.updated</c> from the portal or an authorized clinic:
/// keeps the patient-facing clinic and organization catalogue in sync under 3-gate governance.
/// </summary>
public sealed class FacilityDirectoryUpdatedInteropHandler : IInteropHandler<FacilityCreatedEvent>
{
    private readonly ApplicationDbContext _dbContext;
    private readonly ILogger<FacilityDirectoryUpdatedInteropHandler> _logger;
    private readonly IConfiguration? _configuration;
    private readonly IStorageService? _storageService;

    public FacilityDirectoryUpdatedInteropHandler(
        ApplicationDbContext dbContext,
        ILogger<FacilityDirectoryUpdatedInteropHandler> logger,
        IConfiguration? configuration = null,
        IStorageService? storageService = null)
    {
        _dbContext = dbContext;
        _logger = logger;
        _configuration = configuration;
        _storageService = storageService;
    }

    public async Task HandleAsync(FacilityCreatedEvent message, InteropMessageContext context, CancellationToken ct)
    {
        var isAuthorizedPortal = context.From.Kind == PartyKind.ControlPlane &&
                                 string.Equals(InteropServices.For(context.From), InteropServices.Portal, StringComparison.OrdinalIgnoreCase);

        var isClinicSender = context.From.Kind == PartyKind.Facility &&
                             context.From.FacilityType == FacilityType.Clinic;

        if (!isAuthorizedPortal && !isClinicSender)
        {
            _logger.LogWarning(
                "Ignoring facility.directory.updated {MessageId}: sender {Sender} is neither the portal nor an authorized clinic.",
                context.MessageId, context.From.Address);
            return;
        }

        if (isClinicSender)
        {
            var isValidClinicSender = !string.IsNullOrWhiteSpace(context.From.FacilityId) &&
                                      Guid.TryParse(context.From.FacilityId, out var senderFacilityId) &&
                                      senderFacilityId == message.ResourceId &&
                                      !string.IsNullOrWhiteSpace(context.From.TenantId) &&
                                      string.Equals(context.From.TenantId, message.TenantId, StringComparison.OrdinalIgnoreCase);

            if (!isValidClinicSender)
            {
                _logger.LogWarning(
                    "Security alert: Ignoring facility.directory.updated {MessageId}: clinic sender FacilityId '{SenderFacilityId}' (Tenant: '{SenderTenant}') is invalid or does not match resource '{ResourceId}' (Tenant: '{TargetTenant}').",
                    context.MessageId, context.From.FacilityId, context.From.TenantId, message.ResourceId, message.TenantId);
                return;
            }
        }

        _logger.LogInformation(
            "[ClinicEz.Patient] Consuming FacilityCreatedEvent for '{Name}' (Type: {Type}, ID: {Id})",
            message.Name, message.FacilityType, message.ResourceId);

        var slug = !string.IsNullOrWhiteSpace(message.Slug)
            ? message.Slug
            : Regex.Replace(message.Name.ToLowerInvariant(), @"[^a-z0-9]+", "-").Trim('-');
        if (string.IsNullOrWhiteSpace(slug)) slug = message.ResourceId.ToString("N")[..8];

        if (message.FacilityType == FacilityType.Clinic)
        {
            var existingClinic = await _dbContext.Clinics.FirstOrDefaultAsync(
                c => c.Id == message.ResourceId,
                ct);

            var (privacyUrl, termsUrl) = ResolvePolicyUrls(message, FacilityType.Clinic, slug);
            var resolvedAddress = BuildAddress(message);
            var resolvedDescription = BuildClinicDescription(message);
            var specialtiesJson = BuildSpecialtiesJson(message);
            var resolvedPlatformVerified = ResolvePlatformVerification(message);
            var resolvedClinicLogoUrl = await ResolveClinicLogoAsync(message, existingClinic?.LogoUrl, isClinicSender, isAuthorizedPortal, ct);

            if (existingClinic is null)
            {
                var newClinic = new Clinic
                {
                    Id = message.ResourceId,
                    Name = message.Name,
                    Slug = slug,
                    TenantId = message.TenantId,
                    Address = resolvedAddress,
                    Latitude = message.Latitude,
                    Longitude = message.Longitude,
                    Description = resolvedDescription,
                    LogoUrl = resolvedClinicLogoUrl,
                    SupportsAppointments = !(message.IsBookingPaused ?? false),
                    SupportsTeleconsult = message.SupportsTeleconsult ?? false,
                    MaxActiveBookingsPerPatient = message.MaxActiveBookingsPerPatient is >= 1 and <= 20
                        ? message.MaxActiveBookingsPerPatient.Value
                        : 2,
                    MaxAdvanceBookingDays = message.MaxAdvanceBookingDays is >= 1 and <= 365
                        ? message.MaxAdvanceBookingDays.Value
                        : 30,
                    DeploymentMode = !string.IsNullOrWhiteSpace(message.DeploymentMode)
                        ? message.DeploymentMode.Trim()
                        : "SharedCloud",
                    LastHeartbeatAtUtc = message.LastHeartbeatAtUtc ?? (isClinicSender ? DateTime.UtcNow : null),
                    IsClinicOnline = message.IsClinicOnline ?? true,
                    OperatingHours = message.OperatingHours?.Trim(),
                    IsGated = message.IsJoinGated ?? false,
                    JoinCode = string.IsNullOrWhiteSpace(message.JoinCode)
                        ? null
                        : PublicRoutes.NormalizeJoinCode(message.JoinCode),
                    JoinCodeExpiresAt = message.JoinCodeExpiresAtUtc,
                    SpecialtiesJson = specialtiesJson,
                    RequiredShareFieldsJson = "[\"demographics\",\"allergies\",\"medications\"]",
                    PrivacyPolicyUrl = privacyUrl,
                    TermsAndConditionsUrl = termsUrl,
                    FeaturedScore = 1000,
                    CreatedAt = message.CreatedAt,
                    UpdatedAt = DateTime.UtcNow
                };

                if (isAuthorizedPortal)
                {
                    var eligible = message.IsWorkspaceEligible ?? message.IsPublic ?? false;
                    newClinic.SetWorkspaceEligibility(eligible);
                    if (resolvedPlatformVerified.HasValue)
                        newClinic.SetPlatformVerified(resolvedPlatformVerified.Value);
                }
                else if (isClinicSender)
                {
                    var published = message.IsDirectoryPublished ?? message.IsPublic ?? false;
                    newClinic.SetDirectoryPublished(published);
                }
                newClinic.SyncPublicStatus();

                await _dbContext.Clinics.AddAsync(newClinic, ct);
            }
            else
            {
                existingClinic.Name = message.Name;
                existingClinic.Slug = slug;
                existingClinic.TenantId = message.TenantId;
                if (!string.IsNullOrWhiteSpace(resolvedAddress))
                    existingClinic.Address = resolvedAddress;
                if (message.Latitude.HasValue && message.Longitude.HasValue)
                {
                    existingClinic.Latitude = message.Latitude.Value;
                    existingClinic.Longitude = message.Longitude.Value;
                }
                else if (isClinicSender && !message.Latitude.HasValue && !message.Longitude.HasValue)
                {
                    existingClinic.Latitude = null;
                    existingClinic.Longitude = null;
                }
                if (!string.IsNullOrWhiteSpace(resolvedDescription))
                    existingClinic.Description = resolvedDescription;

                if (isAuthorizedPortal)
                {
                    if (message.IsWorkspaceEligible.HasValue)
                        existingClinic.SetWorkspaceEligibility(message.IsWorkspaceEligible.Value);
                    else if (message.IsPublic.HasValue)
                        existingClinic.SetWorkspaceEligibility(message.IsPublic.Value);

                    if (resolvedPlatformVerified.HasValue)
                        existingClinic.SetPlatformVerified(resolvedPlatformVerified.Value);

                    if (!string.IsNullOrWhiteSpace(message.DeploymentMode))
                        existingClinic.DeploymentMode = message.DeploymentMode.Trim();
                    if (message.LastHeartbeatAtUtc.HasValue)
                        existingClinic.LastHeartbeatAtUtc = message.LastHeartbeatAtUtc.Value;
                    if (message.IsClinicOnline.HasValue)
                        existingClinic.IsClinicOnline = message.IsClinicOnline.Value;
                }
                else if (isClinicSender)
                {
                    if (message.IsDirectoryPublished.HasValue)
                        existingClinic.SetDirectoryPublished(message.IsDirectoryPublished.Value);
                    else if (message.IsPublic.HasValue)
                        existingClinic.SetDirectoryPublished(message.IsPublic.Value);

                    if (message.IsBookingPaused.HasValue)
                        existingClinic.SupportsAppointments = !message.IsBookingPaused.Value;
                    existingClinic.LastHeartbeatAtUtc = DateTime.UtcNow;
                    existingClinic.IsClinicOnline = true;
                    if (message.OperatingHours != null)
                        existingClinic.OperatingHours = string.IsNullOrWhiteSpace(message.OperatingHours) ? null : message.OperatingHours.Trim();
                    if (message.IsJoinGated.HasValue)
                    {
                        existingClinic.IsGated = message.IsJoinGated.Value;
                        existingClinic.JoinCode = string.IsNullOrWhiteSpace(message.JoinCode)
                            ? null
                            : PublicRoutes.NormalizeJoinCode(message.JoinCode);
                        existingClinic.JoinCodeExpiresAt = message.JoinCodeExpiresAtUtc;
                    }
                    else
                    {
                        if (message.JoinCode != null)
                            existingClinic.JoinCode = string.IsNullOrWhiteSpace(message.JoinCode)
                                ? null
                                : PublicRoutes.NormalizeJoinCode(message.JoinCode);
                        if (message.JoinCodeExpiresAtUtc.HasValue)
                            existingClinic.JoinCodeExpiresAt = message.JoinCodeExpiresAtUtc;
                    }
                }

                existingClinic.SyncPublicStatus();

                if (message.SupportsTeleconsult.HasValue)
                    existingClinic.SupportsTeleconsult = message.SupportsTeleconsult.Value;
                if (message.MaxActiveBookingsPerPatient is >= 1 and <= 20)
                    existingClinic.MaxActiveBookingsPerPatient = message.MaxActiveBookingsPerPatient.Value;
                if (message.MaxAdvanceBookingDays is >= 1 and <= 365)
                    existingClinic.MaxAdvanceBookingDays = message.MaxAdvanceBookingDays.Value;

                if (existingClinic.FeaturedScore == 0)
                    existingClinic.FeaturedScore = 1000;
                if (!string.IsNullOrWhiteSpace(message.Classification) || (message.Providers is { Count: > 0 }))
                    existingClinic.SpecialtiesJson = specialtiesJson;
                existingClinic.LogoUrl = resolvedClinicLogoUrl;
                existingClinic.PrivacyPolicyUrl = privacyUrl;
                existingClinic.TermsAndConditionsUrl = termsUrl;
                existingClinic.UpdatedAt = DateTime.UtcNow;
            }

            if (message.Providers is not null)
            {
                await SyncProvidersAsync(message, isClinicSender, ct);
            }

            if (message.Services is not null)
            {
                await SyncServicesAsync(message, ct);
            }

            await _dbContext.SaveChangesAsync(ct);

            _logger.LogInformation("[ClinicEz.Patient] Registered clinic '{Name}' in discovery catalog", message.Name);
        }
        else if (message.FacilityType == FacilityType.Organization)
        {
            var existingOrg = await _dbContext.Organizations.FirstOrDefaultAsync(
                o => o.Id == message.ResourceId,
                ct);

            var (privacyUrl, termsUrl) = ResolvePolicyUrls(message, FacilityType.Organization, slug);
            var orgDescription = !string.IsNullOrWhiteSpace(message.Classification)
                ? $"{message.Classification} • {message.Name}"
                : $"{message.Name} Healthcare Network";
            var resolvedOrgLogoUrl = await ResolveOrganizationLogoAsync(message, existingOrg?.LogoUrl, ct);

            if (existingOrg is null)
            {
                var newOrg = new Organization
                {
                    Id = message.ResourceId,
                    Name = message.Name,
                    Slug = slug,
                    Description = orgDescription,
                    LogoUrl = resolvedOrgLogoUrl,
                    AddressHint = FirstNonEmpty(message.City, message.Province, message.Region),
                    Latitude = message.Latitude,
                    Longitude = message.Longitude,
                    IsPublic = message.IsPublic ?? true,
                    PrivacyPolicyUrl = privacyUrl,
                    TermsAndConditionsUrl = termsUrl,
                    CreatedAt = message.CreatedAt,
                    UpdatedAt = DateTime.UtcNow
                };
                await _dbContext.Organizations.AddAsync(newOrg, ct);
            }
            else
            {
                existingOrg.Name = message.Name;
                existingOrg.Description = orgDescription;
                if (!string.IsNullOrWhiteSpace(message.City) || !string.IsNullOrWhiteSpace(message.Province))
                    existingOrg.AddressHint = FirstNonEmpty(message.City, message.Province, message.Region);
                if (message.Latitude.HasValue && message.Longitude.HasValue)
                {
                    existingOrg.Latitude = message.Latitude.Value;
                    existingOrg.Longitude = message.Longitude.Value;
                }
                if (message.IsPublic.HasValue)
                    existingOrg.IsPublic = message.IsPublic.Value;
                existingOrg.LogoUrl = resolvedOrgLogoUrl;
                existingOrg.PrivacyPolicyUrl = privacyUrl;
                existingOrg.TermsAndConditionsUrl = termsUrl;
                existingOrg.UpdatedAt = DateTime.UtcNow;
            }

            await _dbContext.SaveChangesAsync(ct);

            _logger.LogInformation("[ClinicEz.Patient] Registered organization '{Name}' in discovery catalog", message.Name);
        }
    }

    private async Task SyncProvidersAsync(FacilityCreatedEvent message, bool isClinicSender, CancellationToken ct)
    {
        var providersDto = message.Providers!;
        var existingProviders = await _dbContext.ClinicHealthcareProviders
            .Include(p => p.ProviderAvailabilities)
            .Where(p => p.ClinicId == message.ResourceId)
            .ToListAsync(ct);

        var utcNow = DateTime.UtcNow;
        var incomingIds = new HashSet<Guid>();

        for (var i = 0; i < providersDto.Count; i++)
        {
            var dto = providersDto[i];

            string? normalizedRole;
            if (!string.IsNullOrWhiteSpace(dto.Role))
            {
                normalizedRole = PractitionerIdentity.NormalizeProfessionKind(dto.Role);
                if (isClinicSender && normalizedRole is null)
                    continue; // Strictly filter clinic-published providers to Doctor or Nurse when Role is specified.
            }
            else
            {
                normalizedRole = null;
            }

            var effectiveRole = normalizedRole ?? "Doctor";
            var providerId = dto.Id != Guid.Empty ? dto.Id : Guid.NewGuid();
            var resolvedPractitionerId = await ResolveCanonicalPractitionerIdAsync(dto.CanonicalProviderId, ct);
            var normalizedLicense = ResolveNormalizedLicense(dto);

            var existingProvider = existingProviders.FirstOrDefault(p => p.Id == providerId)
                ?? (resolvedPractitionerId.HasValue
                    ? existingProviders.FirstOrDefault(p => p.PractitionerId == resolvedPractitionerId.Value)
                    : null)
                ?? existingProviders.FirstOrDefault(p => string.Equals(p.Name, dto.Name, StringComparison.OrdinalIgnoreCase));

            var targetProviderId = existingProvider?.Id ?? providerId;
            var (resolvedAvatarUrl, clearedAvatar) = await ResolveProviderAvatarAsync(targetProviderId, dto, ct);

            if (existingProvider is null)
            {
                var newProvider = new ClinicHealthcareProvider
                {
                    Id = targetProviderId,
                    ClinicId = message.ResourceId,
                    PractitionerId = resolvedPractitionerId,
                    Name = dto.Name,
                    Specialty = string.IsNullOrWhiteSpace(dto.Specialty) ? "General Practice" : dto.Specialty,
                    Role = effectiveRole,
                    AvatarUrl = resolvedAvatarUrl,
                    ProfessionalLicenseNo = dto.ProfessionalLicenseNo,
                    NormalizedLicenseNo = normalizedLicense,
                    IsDirectoryOptIn = dto.IsDirectoryOptIn,
                    AffiliationStatus = "Active",
                    IsActive = dto.IsActive,
                    DisplayOrder = dto.DisplayOrder > 0 ? dto.DisplayOrder : i,
                    CreatedAt = utcNow,
                    UpdatedAt = utcNow
                };

                newProvider.ProviderAvailabilities =
                    PractitionerAvailabilitySyncHelper.BuildNewProviderAvailabilities(newProvider.Id, dto.Availabilities);

                incomingIds.Add(newProvider.Id);
                await _dbContext.ClinicHealthcareProviders.AddAsync(newProvider, ct);
            }
            else
            {
                incomingIds.Add(existingProvider.Id);
                existingProvider.Name = dto.Name;
                existingProvider.Specialty = string.IsNullOrWhiteSpace(dto.Specialty) ? existingProvider.Specialty : dto.Specialty;
                existingProvider.Role = normalizedRole ?? (string.IsNullOrWhiteSpace(existingProvider.Role) ? "Doctor" : existingProvider.Role);
                if (resolvedPractitionerId.HasValue)
                    existingProvider.PractitionerId = resolvedPractitionerId.Value;
                existingProvider.ProfessionalLicenseNo = dto.ProfessionalLicenseNo ?? existingProvider.ProfessionalLicenseNo;
                existingProvider.NormalizedLicenseNo = normalizedLicense ?? existingProvider.NormalizedLicenseNo;
                if (resolvedAvatarUrl is not null)
                    existingProvider.AvatarUrl = resolvedAvatarUrl;
                else if (clearedAvatar)
                    existingProvider.AvatarUrl = null;
                existingProvider.IsDirectoryOptIn = dto.IsDirectoryOptIn;
                existingProvider.IsActive = dto.IsActive;
                existingProvider.DisplayOrder = dto.DisplayOrder > 0 ? dto.DisplayOrder : i;
                existingProvider.UpdatedAt = utcNow;

                await PractitionerAvailabilitySyncHelper.SyncExistingProviderAvailabilitiesAsync(
                    _dbContext, existingProvider, dto.Availabilities, ct);
            }

            if (resolvedPractitionerId.HasValue && (resolvedAvatarUrl is not null || clearedAvatar))
            {
                var linkedPractitioner = await _dbContext.Practitioners
                    .FirstOrDefaultAsync(p => p.Id == resolvedPractitionerId.Value, ct);
                if (linkedPractitioner is not null)
                {
                    if (resolvedAvatarUrl is not null)
                    {
                        linkedPractitioner.AvatarUrl = resolvedAvatarUrl;
                        linkedPractitioner.UpdatedAt = utcNow;
                    }
                    else if (clearedAvatar &&
                             PublicDirectoryMediaHelper.IsManagedProviderAvatarPath(linkedPractitioner.AvatarUrl))
                    {
                        linkedPractitioner.AvatarUrl = null;
                        linkedPractitioner.UpdatedAt = utcNow;
                    }
                }
            }
        }

        if (message.ReplaceProvidersSnapshot)
        {
            foreach (var stale in existingProviders.Where(p => !incomingIds.Contains(p.Id)))
            {
                stale.IsActive = false;
                stale.UpdatedAt = utcNow;
            }
        }
    }

    private async Task SyncServicesAsync(FacilityCreatedEvent message, CancellationToken ct)
    {
        var existingServices = await _dbContext.ClinicServices
            .Where(s => s.ClinicId == message.ResourceId)
            .ToListAsync(ct);

        var incomingServiceIds = new HashSet<Guid>();
        for (var i = 0; i < message.Services!.Count; i++)
        {
            var dto = message.Services[i];
            var serviceId = dto.ServiceId != Guid.Empty ? dto.ServiceId : Guid.NewGuid();
            incomingServiceIds.Add(serviceId);

            var existingService = existingServices.FirstOrDefault(s => s.Id == serviceId)
                ?? existingServices.FirstOrDefault(s => string.Equals(s.Name, dto.Name, StringComparison.OrdinalIgnoreCase));

            if (existingService is null)
            {
                await _dbContext.ClinicServices.AddAsync(new ClinicService
                {
                    Id = serviceId,
                    ClinicId = message.ResourceId,
                    Name = dto.Name,
                    Description = !string.IsNullOrWhiteSpace(dto.Category) ? dto.Category : null,
                    Price = dto.StandardPrice,
                    IsActive = dto.IsActive,
                    DisplayOrder = i,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                }, ct);
            }
            else
            {
                incomingServiceIds.Add(existingService.Id);
                existingService.Name = dto.Name;
                if (!string.IsNullOrWhiteSpace(dto.Category))
                    existingService.Description = dto.Category;
                existingService.Price = dto.StandardPrice;
                existingService.IsActive = dto.IsActive;
                existingService.DisplayOrder = i;
                existingService.UpdatedAt = DateTime.UtcNow;
            }
        }

        foreach (var stale in existingServices.Where(s => !incomingServiceIds.Contains(s.Id)))
        {
            stale.IsActive = false;
            stale.UpdatedAt = DateTime.UtcNow;
        }
    }

    private async Task<Guid?> ResolveCanonicalPractitionerIdAsync(Guid? canonicalProviderId, CancellationToken ct)
    {
        if (canonicalProviderId is not { } id || id == Guid.Empty)
            return null;

        var currentId = id;
        var visited = new HashSet<Guid>();
        while (visited.Add(currentId))
        {
            var practitioner = await _dbContext.Practitioners
                .AsNoTracking()
                .Where(p => p.Id == currentId)
                .Select(p => new { p.Id, p.MergedIntoPractitionerId })
                .FirstOrDefaultAsync(ct);

            if (practitioner is null)
                return null;

            if (practitioner.MergedIntoPractitionerId is not { } mergedId || mergedId == Guid.Empty)
                return practitioner.Id;

            currentId = mergedId;
        }

        return null;
    }

    private static bool? ResolvePlatformVerification(FacilityCreatedEvent message)
    {
        if (message.IsPlatformVerified.HasValue)
            return message.IsPlatformVerified.Value;

        return message.PlatformVerificationStatus switch
        {
            PlatformVerificationStatus.Verified => true,
            PlatformVerificationStatus.Rejected
                or PlatformVerificationStatus.Suspended
                or PlatformVerificationStatus.Unverified => false,
            _ => null
        };
    }

    private static string? ResolveNormalizedLicense(FacilityProviderDto dto)
    {
        if (!string.IsNullOrWhiteSpace(dto.NormalizedLicenseNo))
            return PractitionerIdentity.NormalizePrc(dto.NormalizedLicenseNo) ?? dto.NormalizedLicenseNo.Trim().ToUpperInvariant();

        return PractitionerIdentity.NormalizePrc(dto.ProfessionalLicenseNo);
    }

    private static string? BuildAddress(FacilityCreatedEvent message)
    {
        if (!string.IsNullOrWhiteSpace(message.Address))
            return message.Address.Trim();

        var parts = new[] { message.City, message.Province, message.Region }
            .Where(p => !string.IsNullOrWhiteSpace(p))
            .Select(p => p!.Trim())
            .ToList();

        return parts.Count > 0 ? string.Join(", ", parts) : null;
    }

    private static string? BuildClinicDescription(FacilityCreatedEvent message)
    {
        var segments = new List<string>();
        if (!string.IsNullOrWhiteSpace(message.Classification))
            segments.Add(message.Classification.Trim());
        if (!string.IsNullOrWhiteSpace(message.OperatingHours))
            segments.Add($"Hours: {message.OperatingHours.Trim()}");
        if (message.IsPhilHealthAccredited == true)
            segments.Add("PhilHealth YAKAP Accredited");

        return segments.Count > 0 ? string.Join(" • ", segments) : null;
    }

    private static string BuildSpecialtiesJson(FacilityCreatedEvent message)
    {
        var specialties = new List<string>();
        if (!string.IsNullOrWhiteSpace(message.Classification))
            specialties.Add(message.Classification.Trim());

        if (message.Providers is { Count: > 0 })
        {
            foreach (var p in message.Providers)
            {
                if (!string.IsNullOrWhiteSpace(p.Role) && PractitionerIdentity.NormalizeProfessionKind(p.Role) is null)
                    continue;

                if (!string.IsNullOrWhiteSpace(p.Specialty) &&
                    !specialties.Contains(p.Specialty.Trim(), StringComparer.OrdinalIgnoreCase))
                {
                    specialties.Add(p.Specialty.Trim());
                }
            }
        }

        if (specialties.Count == 0)
            specialties.Add("General Practice");

        return System.Text.Json.JsonSerializer.Serialize(specialties);
    }

    private static string? FirstNonEmpty(params string?[] values) =>
        values.FirstOrDefault(v => !string.IsNullOrWhiteSpace(v))?.Trim();

    private (string PrivacyPolicyUrl, string TermsAndConditionsUrl) ResolvePolicyUrls(
        FacilityCreatedEvent message,
        FacilityType facilityType,
        string facilitySlug)
    {
        if (!string.IsNullOrWhiteSpace(message.ConsoleUrl))
        {
            var consoleBase = message.ConsoleUrl.TrimEnd('/');
            return ($"{consoleBase}/privacy", $"{consoleBase}/terms");
        }

        var baseDomain = _configuration?["Facility:BaseDomain"];

        if (!string.IsNullOrWhiteSpace(baseDomain))
        {
            var cleanBaseDomain = baseDomain.Trim().TrimStart('.');
            var subdomain = facilityType switch
            {
                FacilityType.Clinic => _configuration?["Facility:Subdomains:Clinic"] ?? "clinic",
                FacilityType.Organization => _configuration?["Facility:Subdomains:Organization"] ?? "org",
                _ => "clinic"
            };
            return ($"https://{facilitySlug}.{subdomain}.{cleanBaseDomain}/privacy",
                    $"https://{facilitySlug}.{subdomain}.{cleanBaseDomain}/terms");
        }

        return ($"/{facilitySlug}/privacy", $"/{facilitySlug}/terms");
    }

    private async Task<string?> ResolveClinicLogoAsync(
        FacilityCreatedEvent message,
        string? existingLogoUrl,
        bool isClinicSender,
        bool isAuthorizedPortal,
        CancellationToken ct)
    {
        if (message.LogoImage is not null && _storageService is not null)
        {
            var decoded = PublicDirectoryMediaHelper.TryDecodeAndValidate(message.LogoImage);
            if (decoded is not null)
            {
                var key = PublicDirectoryMediaHelper.ClinicLogoKey(message.ResourceId);
                using var stream = new MemoryStream(decoded.Bytes, writable: false);
                await _storageService.UploadAsync(stream, key, decoded.ContentType, ct);
                return PublicDirectoryMediaHelper.ClinicLogoUrl(message.ResourceId, decoded.Version);
            }
        }

        if (PublicDirectoryMediaHelper.IsValidPublicHttpUrl(message.LogoUrl))
        {
            if (isClinicSender)
            {
                return message.LogoUrl!.Trim();
            }

            if (isAuthorizedPortal &&
                (string.IsNullOrWhiteSpace(existingLogoUrl) ||
                 !PublicDirectoryMediaHelper.IsManagedClinicLogoPath(existingLogoUrl)))
            {
                return message.LogoUrl!.Trim();
            }

            return existingLogoUrl;
        }

        if (message.ClearLogo && isClinicSender)
        {
            await TryDeletePublicMediaAsync(PublicDirectoryMediaHelper.ClinicLogoKey(message.ResourceId), ct);
            return null;
        }

        return existingLogoUrl;
    }

    private async Task<string?> ResolveOrganizationLogoAsync(
        FacilityCreatedEvent message,
        string? existingLogoUrl,
        CancellationToken ct)
    {
        if (message.LogoImage is not null && _storageService is not null)
        {
            var decoded = PublicDirectoryMediaHelper.TryDecodeAndValidate(message.LogoImage);
            if (decoded is not null)
            {
                var key = PublicDirectoryMediaHelper.OrganizationLogoKey(message.ResourceId);
                using var stream = new MemoryStream(decoded.Bytes, writable: false);
                await _storageService.UploadAsync(stream, key, decoded.ContentType, ct);
                return PublicDirectoryMediaHelper.OrganizationLogoUrl(message.ResourceId, decoded.Version);
            }
        }

        if (PublicDirectoryMediaHelper.IsValidPublicHttpUrl(message.LogoUrl))
        {
            return message.LogoUrl!.Trim();
        }

        if (message.ClearLogo)
        {
            await TryDeletePublicMediaAsync(PublicDirectoryMediaHelper.OrganizationLogoKey(message.ResourceId), ct);
            return null;
        }

        return existingLogoUrl;
    }

    private async Task<(string? AvatarUrl, bool Cleared)> ResolveProviderAvatarAsync(
        Guid providerId,
        FacilityProviderDto dto,
        CancellationToken ct)
    {
        if (dto.AvatarImage is not null && _storageService is not null)
        {
            var decoded = PublicDirectoryMediaHelper.TryDecodeAndValidate(dto.AvatarImage);
            if (decoded is not null)
            {
                var key = PublicDirectoryMediaHelper.ProviderAvatarKey(providerId);
                using var stream = new MemoryStream(decoded.Bytes, writable: false);
                await _storageService.UploadAsync(stream, key, decoded.ContentType, ct);
                return (PublicDirectoryMediaHelper.ProviderAvatarUrl(providerId, decoded.Version), false);
            }
        }

        if (PublicDirectoryMediaHelper.IsValidPublicHttpUrl(dto.AvatarUrl))
        {
            return (dto.AvatarUrl!.Trim(), false);
        }

        if (dto.ClearAvatar)
        {
            await TryDeletePublicMediaAsync(PublicDirectoryMediaHelper.ProviderAvatarKey(providerId), ct);
            return (null, true);
        }

        return (null, false);
    }

    private async Task TryDeletePublicMediaAsync(string key, CancellationToken ct)
    {
        if (_storageService is null)
        {
            return;
        }

        try
        {
            await _storageService.DeleteAsync(key, ct);
        }
        catch
        {
            // Best-effort cleanup; ignore missing keys or transient storage errors.
        }
    }
}
