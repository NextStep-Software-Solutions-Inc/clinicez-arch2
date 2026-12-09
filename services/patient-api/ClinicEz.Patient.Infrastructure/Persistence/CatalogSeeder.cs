using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Shared.Common;

namespace ClinicEz.Patient.Infrastructure.Persistence;

public class CatalogSeeder : IDataSeeder
{
    public int Order => 2;

    private static readonly string[] Regions =
    {
        "Metro Manila", "Central Luzon", "Calabarzon", "Northern Mindanao",
        "Western Visayas", "Central Visayas", "Bicol Region", "Ilocos Region",
        "Davao Region", "Cordillera"
    };

    private static readonly Dictionary<string, (double Lat, double Lng)> RegionCoordinates = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Metro Manila"] = (14.5547, 121.0244),
        ["Central Luzon"] = (15.1450, 120.5887),
        ["Calabarzon"] = (14.1008, 121.0794),
        ["Northern Mindanao"] = (8.4542, 124.6319),
        ["Western Visayas"] = (10.7202, 122.5621),
        ["Central Visayas"] = (10.3157, 123.8854),
        ["Bicol Region"] = (13.1391, 123.7438),
        ["Ilocos Region"] = (16.6159, 120.3209),
        ["Davao Region"] = (7.1907, 125.4553),
        ["Cordillera"] = (16.4023, 120.5960),
    };

    private static (double Lat, double Lng)? ResolveRegionCoordinates(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        foreach (var kv in RegionCoordinates)
        {
            if (text.Contains(kv.Key, StringComparison.OrdinalIgnoreCase))
                return kv.Value;
        }
        if (text.Contains("Makati", StringComparison.OrdinalIgnoreCase) || text.Contains("Manila", StringComparison.OrdinalIgnoreCase) || text.Contains("Demo Family Clinic", StringComparison.OrdinalIgnoreCase))
            return RegionCoordinates["Metro Manila"];
        if (text.Contains("Cagayan de Oro", StringComparison.OrdinalIgnoreCase))
            return RegionCoordinates["Northern Mindanao"];
        if (text.Contains("Cebu", StringComparison.OrdinalIgnoreCase))
            return RegionCoordinates["Central Visayas"];
        if (text.Contains("Davao", StringComparison.OrdinalIgnoreCase))
            return RegionCoordinates["Davao Region"];
        if (text.Contains("Baguio", StringComparison.OrdinalIgnoreCase))
            return RegionCoordinates["Cordillera"];
        return null;
    }

    private static readonly string[] OrganizationThemes =
    {
        "Family Wellness Network", "Care Circle Alliance", "Community Health Collective",
        "Patient Advocacy Guild", "Telehealth Partner Hub", "Alumni Care Society",
        "Workforce Wellness Network", "Senior Care Network", "Mothers Care Cooperative",
        "Chronic Care Alliance", "Student Wellness League", "Regional Care Consortium"
    };

    private static readonly string[] ClinicSpecialties =
    {
        "Family Medicine", "Internal Medicine", "Pediatrics", "Cardiology",
        "OB-GYN", "Dermatology", "Dentistry", "Diagnostics",
        "Rehabilitation", "Behavioral Health", "Endocrinology", "Pulmonology"
    };

    private static readonly string[][] RequiredFieldSets =
    {
        new[] { "fullName", "mobile", "email" },
        new[] { "fullName", "dateOfBirth", "mobile" },
        new[] { "fullName", "sex", "mobile", "email" },
        new[] { "fullName", "dateOfBirth", "sex", "philhealthId" },
        new[] { "fullName", "mobile", "address" },
        new[] { "fullName", "dateOfBirth", "mobile", "emergencyContact" }
    };

    private static string Slugify(string value)
    {
        value = value.ToLowerInvariant();
        value = Regex.Replace(value, @"[^a-z0-9]+", "-");
        return value.Trim('-');
    }

    public void Seed(ApplicationDbContext context)
    {
        var now = DateTime.UtcNow;

        // Only seed catalog if demo clinics are not already seeded; backfill missing optional coordinates cleanly.
        if (context.Clinics.Any(c => c.TenantId == null))
        {
            var dirty = false;
            foreach (var existingClinic in context.Clinics.Where(c => c.Latitude == null || c.Longitude == null))
            {
                var coords = ResolveRegionCoordinates(existingClinic.Address) ?? ResolveRegionCoordinates(existingClinic.Name);
                if (coords is { } c)
                {
                    existingClinic.Latitude = c.Lat;
                    existingClinic.Longitude = c.Lng;
                    dirty = true;
                }
            }
            foreach (var existingOrg in context.Organizations.Where(o => o.Latitude == null || o.Longitude == null))
            {
                var coords = ResolveRegionCoordinates(existingOrg.AddressHint) ?? ResolveRegionCoordinates(existingOrg.Name);
                if (coords is { } o)
                {
                    existingOrg.Latitude = o.Lat;
                    existingOrg.Longitude = o.Lng;
                    dirty = true;
                }
            }
            if (dirty) context.SaveChanges();
            return;
        }

        var demoClinics = context.Clinics.Where(c => c.TenantId == null).ToList();
        if (demoClinics.Count != 0)
        {
            var demoClinicIds = demoClinics.Select(c => c.Id).ToHashSet();
            var demoProviderIds = context.ClinicHealthcareProviders
                .Where(p => demoClinicIds.Contains(p.ClinicId))
                .Select(p => p.Id)
                .ToHashSet();

            context.ProviderAvailabilities.RemoveRange(
                context.ProviderAvailabilities.Where(pa => demoProviderIds.Contains(pa.ClinicHealthcareProviderId)));
            context.ClinicHealthcareProviders.RemoveRange(
                context.ClinicHealthcareProviders.Where(p => demoClinicIds.Contains(p.ClinicId)));
            context.ClinicServices.RemoveRange(
                context.ClinicServices.Where(s => demoClinicIds.Contains(s.ClinicId)));
            context.ClinicOrganizationLinks.RemoveRange(
                context.ClinicOrganizationLinks.Where(l => demoClinicIds.Contains(l.ClinicId)));
            context.ClinicMemberships.RemoveRange(
                context.ClinicMemberships.Where(m => demoClinicIds.Contains(m.ClinicId)));
            context.BookingDrafts.RemoveRange(
                context.BookingDrafts.Where(b => demoClinicIds.Contains(b.ClinicId)));
            context.Clinics.RemoveRange(demoClinics);
            context.Organizations.RemoveRange(context.Organizations);
            context.SaveChanges();
        }

        var organizations = new List<Organization>();
        var clinics = new List<Clinic>();
        var practitioners = new List<Practitioner>();
        var links = new List<ClinicOrganizationLink>();

        // Seed 100 Organizations
        for (int i = 0; i < 100; i++)
        {
            var region = Regions[i % Regions.Length];
            var theme = OrganizationThemes[i % OrganizationThemes.Length];
            var domain = theme.Split(' ')[0];
            var isPublic = i % 5 != 0;
            var slug = Slugify($"{domain}-{region}-{i + 1}");
            var inviteCode = isPublic ? null : $"INV-{(i + 1):D4}";
            
            var requiredFields = RequiredFieldSets[i % RequiredFieldSets.Length];
            var roles = new[]
            {
                new { id = "member", name = "Member", description = "General community access." },
                new { id = "volunteer", name = "Volunteer", description = "Support volunteer participation." }
            };
            if (i % 6 == 0)
            {
                roles = new[]
                {
                    new { id = "member", name = "Member", description = "General community access." },
                    new { id = "coordinator", name = "Coordinator", description = "Helps coordinate member programs." },
                    new { id = "officer", name = "Officer", description = "Administrative access for officers." }
                };
            }
            else if (i % 3 == 0)
            {
                roles = new[]
                {
                    new { id = "member", name = "Member", description = "General community access." },
                    new { id = "lead", name = "Lead", description = "Guides member activity and support." }
                };
            }

            var featuredScore = 100 - i;
            var activeMemberCount = 50 + (featuredScore * 41);

            var orgId = Guid.NewGuid();
            var orgRoles = roles.Select(r => new OrganizationRole
            {
                Id = Guid.NewGuid(),
                OrganizationId = orgId,
                RoleId = r.id,
                Name = r.name,
                Description = r.description,
                CreatedAt = now,
                UpdatedAt = now
            }).ToList();

            var orgCoords = RegionCoordinates[region];
            organizations.Add(new Organization
            {
                Id = orgId,
                Slug = slug,
                Name = $"{region} {theme}",
                Description = $"A {(isPublic ? "public" : "private")} patient community for {region.ToLowerInvariant()} members who want coordinated care and partner clinic access.",
                LogoUrl = $"https://picsum.photos/seed/org-logo-{i}/80/80",
                CoverImageUrl = $"https://picsum.photos/seed/org-cover-{i}/400/180",
                AddressHint = region,
                Latitude = orgCoords.Lat,
                Longitude = orgCoords.Lng,
                IsPublic = isPublic,
                InviteCode = inviteCode,
                PrivacyPolicyUrl = $"https://Clinic EZ.app/privacy/{slug}",
                TermsAndConditionsUrl = $"https://Clinic EZ.app/terms/{slug}",
                RolesJson = JsonSerializer.Serialize(roles),
                RequiredShareFieldsJson = JsonSerializer.Serialize(requiredFields),
                FeaturedScore = featuredScore,
                ActiveMemberCount = activeMemberCount,
                Roles = orgRoles,
                CreatedAt = now,
                UpdatedAt = now
            });
        }

        // Seed 100 Clinics
        for (int i = 0; i < 100; i++)
        {
            var region = Regions[i % Regions.Length];
            var specialty = ClinicSpecialties[i % ClinicSpecialties.Length];
            var isPublic = i % 6 != 0;
            var supportsAppointments = i % 8 != 0;
            var slug = Slugify($"{specialty}-{region}-{i + 1}");
            var requiredFields = RequiredFieldSets[(i + 2) % RequiredFieldSets.Length];

            var clinicId = Guid.NewGuid();

            var provider1Id = Guid.NewGuid();
            var provider2Id = Guid.NewGuid();
            var practitioner1Id = Guid.NewGuid();
            var practitioner2Id = Guid.NewGuid();
            var license1 = $"PRC-{100000 + i:D6}";
            var license2 = $"PRC-{200000 + i:D6}";

            practitioners.Add(new Practitioner
            {
                Id = practitioner1Id,
                ProfessionKind = "Doctor",
                NormalizedPrcLicenseNo = PractitionerIdentity.NormalizePrc(license1)!,
                DisplayPrcLicenseNo = license1,
                VerificationLevel = PractitionerVerificationLevel.Verified,
                Name = $"Dr. Jane {specialty} Smith",
                FirstName = "Jane",
                LastName = "Smith",
                PrimarySpecialty = specialty,
                AvatarUrl = $"https://picsum.photos/seed/provider-avatar-{i}-1/150/150",
                VerifiedAtUtc = now,
                CreatedAt = now,
                UpdatedAt = now
            });
            practitioners.Add(new Practitioner
            {
                Id = practitioner2Id,
                ProfessionKind = "Doctor",
                NormalizedPrcLicenseNo = PractitionerIdentity.NormalizePrc(license2)!,
                DisplayPrcLicenseNo = license2,
                VerificationLevel = PractitionerVerificationLevel.Verified,
                Name = $"Dr. John {specialty} Doe",
                FirstName = "John",
                LastName = "Doe",
                PrimarySpecialty = specialty,
                AvatarUrl = $"https://picsum.photos/seed/provider-avatar-{i}-2/150/150",
                VerifiedAtUtc = now,
                CreatedAt = now,
                UpdatedAt = now
            });
            
            var clinicProviders = new List<ClinicHealthcareProvider>
            {
                new ClinicHealthcareProvider
                {
                    Id = provider1Id,
                    ClinicId = clinicId,
                    PractitionerId = practitioner1Id,
                    Name = $"Dr. Jane {specialty} Smith",
                    Specialty = specialty,
                    Role = "Doctor",
                    AvatarUrl = $"https://picsum.photos/seed/provider-avatar-{i}-1/150/150",
                    ProfessionalLicenseNo = license1,
                    NormalizedLicenseNo = PractitionerIdentity.NormalizePrc(license1),
                    IsDirectoryOptIn = true,
                    AffiliationStatus = "Active",
                    IsActive = true,
                    DisplayOrder = 1,
                    CreatedAt = now,
                    UpdatedAt = now,
                    ProviderAvailabilities = new List<ProviderAvailability>
                    {
                        new ProviderAvailability { DayOfWeek = DayOfWeek.Monday, StartTime = new TimeSpan(9, 0, 0), EndTime = new TimeSpan(17, 0, 0) },
                        new ProviderAvailability { DayOfWeek = DayOfWeek.Wednesday, StartTime = new TimeSpan(9, 0, 0), EndTime = new TimeSpan(17, 0, 0) },
                        new ProviderAvailability { DayOfWeek = DayOfWeek.Friday, StartTime = new TimeSpan(9, 0, 0), EndTime = new TimeSpan(12, 0, 0) }
                    }
                },
                new ClinicHealthcareProvider
                {
                    Id = provider2Id,
                    ClinicId = clinicId,
                    PractitionerId = practitioner2Id,
                    Name = $"Dr. John {specialty} Doe",
                    Specialty = specialty,
                    Role = "Doctor",
                    AvatarUrl = $"https://picsum.photos/seed/provider-avatar-{i}-2/150/150",
                    ProfessionalLicenseNo = license2,
                    NormalizedLicenseNo = PractitionerIdentity.NormalizePrc(license2),
                    IsDirectoryOptIn = true,
                    AffiliationStatus = "Active",
                    IsActive = true,
                    DisplayOrder = 2,
                    CreatedAt = now,
                    UpdatedAt = now,
                    ProviderAvailabilities = new List<ProviderAvailability>
                    {
                        new ProviderAvailability { DayOfWeek = DayOfWeek.Tuesday, StartTime = new TimeSpan(10, 0, 0), EndTime = new TimeSpan(18, 0, 0) },
                        new ProviderAvailability { DayOfWeek = DayOfWeek.Thursday, StartTime = new TimeSpan(10, 0, 0), EndTime = new TimeSpan(18, 0, 0) },
                        new ProviderAvailability { DayOfWeek = DayOfWeek.Saturday, StartTime = new TimeSpan(8, 0, 0), EndTime = new TimeSpan(14, 0, 0) }
                    }
                }
            };

            var clinicServices = new List<ClinicService>
            {
                new ClinicService
                {
                    Id = Guid.NewGuid(),
                    ClinicId = clinicId,
                    Name = $"Free Initial Screening",
                    Description = $"A complimentary first-visit screening.",
                    DurationMinutes = 15,
                    Price = 0.00m,
                    IsActive = true,
                    DisplayOrder = 0,
                    CreatedAt = now,
                    UpdatedAt = now
                },
                new ClinicService
                {
                    Id = Guid.NewGuid(),
                    ClinicId = clinicId,
                    Name = $"{specialty} Consultation",
                    Description = $"A standard {specialty.ToLowerInvariant()} consultation for general medical inquiry and health checkup.",
                    DurationMinutes = 30,
                    Price = 500.00m + (i % 10 * 100),
                    IsActive = true,
                    DisplayOrder = 1,
                    CreatedAt = now,
                    UpdatedAt = now
                },
                new ClinicService
                {
                    Id = Guid.NewGuid(),
                    ClinicId = clinicId,
                    Name = $"Follow-up {specialty} Consultation",
                    Description = $"Follow-up assessment after the initial consultation to track treatment progress.",
                    DurationMinutes = 15,
                    Price = 300.00m + (i % 10 * 50),
                    IsActive = true,
                    DisplayOrder = 2,
                    CreatedAt = now,
                    UpdatedAt = now
                }
            };

            var clinicCoords = RegionCoordinates[region];
            clinics.Add(new Clinic
            {
                Id = clinicId,
                Name = $"{region} {specialty} Clinic",
                Address = $"{region}, Philippines",
                Latitude = clinicCoords.Lat,
                Longitude = clinicCoords.Lng,
                Description = $"A {(isPublic ? "public" : "private")} {specialty.ToLowerInvariant()} clinic built for online consultations and follow-up care.",
                LogoUrl = $"https://picsum.photos/seed/clinic-logo-{i}/80/80",
                CoverImageUrl = $"https://picsum.photos/seed/clinic-cover-{i}/400/180",
                IsWorkspaceEligible = isPublic,
                IsDirectoryPublished = isPublic,
                IsPlatformVerified = isPublic,
                IsPublic = isPublic,
                SupportsAppointments = supportsAppointments,
                PrivacyPolicyUrl = $"https://Clinic EZ.app/privacy/{slug}",
                TermsAndConditionsUrl = $"https://Clinic EZ.app/terms/{slug}",
                SpecialtiesJson = JsonSerializer.Serialize(new[] { specialty, supportsAppointments ? "Telehealth" : "Virtual Follow-Up" }),
                RequiredShareFieldsJson = JsonSerializer.Serialize(requiredFields),
                FeaturedScore = 100 - i,
                HealthcareProviders = clinicProviders,
                Services = clinicServices,
                ActiveMemberCount = 0, // start at 0, updated by memberships
                CreatedAt = now,
                UpdatedAt = now
            });
        }

        // Create Links
        for (int i = 0; i < organizations.Count; i++)
        {
            var org = organizations[i];
            var firstClinic = clinics[i % clinics.Count];
            var secondClinic = clinics[(i + 11) % clinics.Count];
            var thirdClinic = clinics[(i + 27) % clinics.Count];

            links.Add(new ClinicOrganizationLink
            {
                Id = Guid.NewGuid(),
                ClinicId = firstClinic.Id,
                OrganizationId = org.Id,
                RelationType = "partnered",
                IsActive = true,
                CreatedAt = now,
                UpdatedAt = now
            });

            links.Add(new ClinicOrganizationLink
            {
                Id = Guid.NewGuid(),
                ClinicId = secondClinic.Id,
                OrganizationId = org.Id,
                RelationType = i % 3 == 0 ? "sponsored" : "partnered",
                IsActive = true,
                CreatedAt = now,
                UpdatedAt = now
            });

            links.Add(new ClinicOrganizationLink
            {
                Id = Guid.NewGuid(),
                ClinicId = thirdClinic.Id,
                OrganizationId = org.Id,
                RelationType = "referral",
                IsActive = true,
                CreatedAt = now,
                UpdatedAt = now
            });
        }

        context.Organizations.AddRange(organizations);
        context.Practitioners.AddRange(practitioners);
        context.Clinics.AddRange(clinics);
        context.ClinicOrganizationLinks.AddRange(links);

        // Seed memberships for the test patient user_2hXZZn1Wmr7z1S4GqBhsdzvzHdm
        var testPatient = context.Patients.FirstOrDefault(p => p.ClerkUserId == "user_2hXZZn1Wmr7z1S4GqBhsdzvzHdm");
        if (testPatient != null)
        {
            var org0 = organizations[0];
            var org1 = organizations[1];
            var clinic0 = clinics[0];
            var clinic1 = clinics[1];

            var testOrgMemberships = new List<OrganizationMembership>
            {
                new OrganizationMembership
                {
                    ClientId = Guid.NewGuid(),
                    PatientId = testPatient.Id,
                    OrganizationId = org0.Id,
                    RoleId = "member",
                    RoleName = "Member",
                    Status = ClinicMembershipStatus.Active,
                    ConsentPrivacyPolicy = true,
                    ConsentTermsAndConditions = true,
                    ConsentDataSharing = true,
                    ConsentedAt = now,
                    CreatedAt = now,
                    UpdatedAt = now
                },
                new OrganizationMembership
                {
                    ClientId = Guid.NewGuid(),
                    PatientId = testPatient.Id,
                    OrganizationId = org1.Id,
                    RoleId = "member",
                    RoleName = "Member",
                    Status = ClinicMembershipStatus.Pending,
                    ConsentPrivacyPolicy = true,
                    ConsentTermsAndConditions = true,
                    ConsentDataSharing = true,
                    ConsentedAt = now,
                    CreatedAt = now,
                    UpdatedAt = now
                }
            };

            var testClinicMemberships = new List<ClinicMembership>
            {
                new ClinicMembership
                {
                    ClientId = Guid.NewGuid(),
                    PatientId = testPatient.Id,
                    ClinicId = clinic0.Id,
                    Status = ClinicMembershipStatus.Active,
                    ConsentPrivacyPolicy = true,
                    ConsentTermsAndConditions = true,
                    ConsentDataSharing = true,
                    ConsentedAt = now,
                    CreatedAt = now,
                    UpdatedAt = now
                },
                new ClinicMembership
                {
                    ClientId = Guid.NewGuid(),
                    PatientId = testPatient.Id,
                    ClinicId = clinic1.Id,
                    Status = ClinicMembershipStatus.Pending,
                    ConsentPrivacyPolicy = true,
                    ConsentTermsAndConditions = true,
                    ConsentDataSharing = true,
                    ConsentedAt = now,
                    CreatedAt = now,
                    UpdatedAt = now
                }
            };

            org0.ActiveMemberCount++;
            clinic0.ActiveMemberCount++;

            context.OrganizationMemberships.AddRange(testOrgMemberships);
            context.ClinicMemberships.AddRange(testClinicMemberships);
        }

        context.SaveChanges();
        Console.WriteLine($"[DbSeeder] Successfully seeded {organizations.Count} organizations, {clinics.Count} clinics (with providers & services), and {links.Count} links.");
    }
}
