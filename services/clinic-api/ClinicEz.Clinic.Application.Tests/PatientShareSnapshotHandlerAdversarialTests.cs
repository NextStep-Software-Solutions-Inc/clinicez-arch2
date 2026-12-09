using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests;

public class PatientShareSnapshotHandlerTestsAdversarial
{
    private const string Tenant = "tenant-adv";
    private readonly Guid _clinicId = Guid.NewGuid();
    private readonly Guid _patientPlaneId = Guid.NewGuid();
    private readonly ApplicationDbContext _db = MessagingTestKit.CreateDbContext();

    private PatientShareSnapshotHandler Handler() =>
        new(_db, MessagingTestKit.Recipient(_db), NullLogger<PatientShareSnapshotHandler>.Instance);

    private ShareImport SeedImport(bool addToQueue = false, string? complaint = null)
    {
        if (!_db.Settings.IgnoreQueryFilters().Any(c => c.ClinicId == _clinicId))
        {
            MessagingTestKit.SeedClinic(_db, _clinicId, Tenant);
        }
        var import = new ShareImport
        {
            Id = Guid.NewGuid(),
            TenantId = Tenant,
            ClinicId = _clinicId,
            AddToQueue = addToQueue,
            ChiefComplaint = complaint
        };
        _db.ShareImports.Add(import);
        _db.SaveChanges();
        return import;
    }

    private PatientShareSnapshotPayload CreateSnapshot(
        ShareDemographicsDto? demographics,
        string clinicEzId = "CE-ADV-9999",
        bool addToQueue = false) =>
        new()
        {
            Granted = true,
            GrantId = Guid.NewGuid(),
            PatientId = _patientPlaneId,
            ClinicEzId = clinicEzId,
            Scopes = SharingScopes.Demographics | SharingScopes.GovernmentIds | SharingScopes.Addresses | SharingScopes.EmergencyContacts,
            ExpiresAtUtc = DateTime.UtcNow.AddHours(2),
            Demographics = demographics,
            Items = new List<ShareItemDto>()
        };

    private Task Deliver(ShareImport import, PatientShareSnapshotPayload payload) =>
        Handler().HandleAsync(
            payload,
            MessagingTestKit.Delivered(
                InteropTypes.PatientShareSnapshot,
                Party.ForPatient(_patientPlaneId.ToString()),
                MessagingTestKit.ClinicParty(Tenant, _clinicId),
                import.Id,
                payload),
            CancellationToken.None);

    private Task<ShareImport> Reload(ShareImport import) =>
        _db.ShareImports.IgnoreQueryFilters().SingleAsync(i => i.Id == import.Id);

    // =========================================================================
    // 1. Compound Name Structures with Discrete Fields
    // =========================================================================

    [Fact]
    public async Task CompoundName_JohnPaulDelaCruzJr_WithDiscreteFields_PreservesAllComponents()
    {
        var import = SeedImport(addToQueue: true);
        var demographics = new ShareDemographicsDto
        {
            FirstName = "John Paul",
            MiddleName = "Dela",
            LastName = "Cruz",
            Suffix = "Jr.",
            FullName = "John Paul Dela Cruz Jr.",
            DateOfBirth = "1990-05-15",
            Sex = "Male"
        };

        await Deliver(import, CreateSnapshot(demographics));

        var saved = await Reload(import);
        saved.Status.Should().Be(ShareImportStatus.Imported);
        saved.PatientName.Should().Be("John Paul Dela Cruz Jr.");

        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
        patient.FirstName.Should().Be("John Paul");
        patient.MiddleName.Should().Be("Dela");
        patient.LastName.Should().Be("Cruz");
        patient.Suffix.Should().Be("Jr.");

        var queueItem = await _db.QueueItems.IgnoreQueryFilters().SingleAsync(q => q.Id == saved.QueueItemId);
        queueItem.PatientName.Should().Be("John Paul Dela Cruz Jr.");
    }

    [Fact]
    public async Task CompoundName_MariaDeLaPazSantosIII_WithDiscreteFields_PreservesAllComponents()
    {
        var import = SeedImport(addToQueue: true);
        var demographics = new ShareDemographicsDto
        {
            FirstName = "Maria",
            MiddleName = "De La Paz",
            LastName = "Santos",
            Suffix = "III",
            FullName = "Maria De La Paz Santos III",
            DateOfBirth = "1988-11-20",
            Sex = "Female"
        };

        await Deliver(import, CreateSnapshot(demographics));

        var saved = await Reload(import);
        saved.Status.Should().Be(ShareImportStatus.Imported);
        saved.PatientName.Should().Be("Maria De La Paz Santos III");

        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
        patient.FirstName.Should().Be("Maria");
        patient.MiddleName.Should().Be("De La Paz");
        patient.LastName.Should().Be("Santos");
        patient.Suffix.Should().Be("III");
    }

    [Fact]
    public async Task CompoundName_MariaDeLaPazSantosIII_WithCompoundLastName_PreservesAllComponents()
    {
        var import = SeedImport();
        var demographics = new ShareDemographicsDto
        {
            FirstName = "Maria",
            MiddleName = null,
            LastName = "De La Paz Santos",
            Suffix = "III",
            FullName = "Maria De La Paz Santos III",
            DateOfBirth = "1988-11-20",
            Sex = "Female"
        };

        await Deliver(import, CreateSnapshot(demographics));

        var saved = await Reload(import);
        saved.PatientName.Should().Be("Maria De La Paz Santos III");

        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
        patient.FirstName.Should().Be("Maria");
        patient.MiddleName.Should().BeNull();
        patient.LastName.Should().Be("De La Paz Santos");
        patient.Suffix.Should().Be("III");
    }

    // =========================================================================
    // 2. Whitespace and Single Name Edge Cases
    // =========================================================================

    [Fact]
    public async Task CompoundName_WhitespaceInDiscreteFields_IsTrimmedCleanly()
    {
        var import = SeedImport();
        var demographics = new ShareDemographicsDto
        {
            FirstName = "   Ely An   ",
            MiddleName = "   Dela   ",
            LastName = "   Maureal   ",
            Suffix = "   Jr.   ",
            FullName = "   Ely An Dela Maureal Jr.   ",
            DateOfBirth = "1994-08-20",
            Sex = "   Male   ",
            Address = "   123 Main St.   ",
            PhilHealthPin = "   12-345678901-2   "
        };

        await Deliver(import, CreateSnapshot(demographics));

        var saved = await Reload(import);
        saved.PatientName.Should().Be("Ely An Dela Maureal Jr.");

        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
        patient.FirstName.Should().Be("Ely An");
        patient.MiddleName.Should().Be("Dela");
        patient.LastName.Should().Be("Maureal");
        patient.Suffix.Should().Be("Jr.");
        patient.CustomFields["primary_address_line"].Should().Be("123 Main St.");
        patient.PhilHealthNumber.Should().Be("12-345678901-2");
    }

    [Fact]
    public async Task CompoundName_WhitespaceOnlyDiscreteFields_FallsBackToLosslessFullName()
    {
        var import = SeedImport();
        var demographics = new ShareDemographicsDto
        {
            FirstName = "   ",
            MiddleName = "   ",
            LastName = "   ",
            Suffix = "   ",
            FullName = "   Ely   An   Maureal   ",
            DateOfBirth = "1994-08-20",
            Sex = "Male"
        };

        await Deliver(import, CreateSnapshot(demographics));

        var saved = await Reload(import);
        saved.PatientName.Should().Be("Ely An Maureal");

        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
        patient.FirstName.Should().Be("Ely An");
        patient.LastName.Should().Be("Maureal");
        patient.MiddleName.Should().BeNull();
        patient.Suffix.Should().BeNull();
    }

    [Fact]
    public async Task DiscreteFields_OnlyFirstNameProvided_AssignsUnknownLastNameWithoutCrashing()
    {
        var import = SeedImport();
        var demographics = new ShareDemographicsDto
        {
            FirstName = "Cher",
            LastName = null,
            FullName = "Cher",
            DateOfBirth = "1946-05-20"
        };

        await Deliver(import, CreateSnapshot(demographics));

        var saved = await Reload(import);
        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
        patient.FirstName.Should().Be("Cher");
        patient.LastName.Should().Be("Unknown");
        saved.PatientName.Should().Be("Cher Unknown");
    }

    [Fact]
    public async Task DiscreteFields_OnlyLastNameProvided_AssignsPatientFirstNameWithoutCrashing()
    {
        var import = SeedImport();
        var demographics = new ShareDemographicsDto
        {
            FirstName = null,
            LastName = "Zendaya",
            FullName = "Zendaya"
        };

        await Deliver(import, CreateSnapshot(demographics));

        var saved = await Reload(import);
        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
        patient.FirstName.Should().Be("Patient");
        patient.LastName.Should().Be("Zendaya");
        saved.PatientName.Should().Be("Patient Zendaya");
    }

    // =========================================================================
    // 3. Legacy Fallback (Null/Empty Discrete Fields)
    // =========================================================================

    [Fact]
    public async Task LegacyFallback_JohnPaulDelaCruzJr_SplitsLosslesslyWithoutDroppingTokens()
    {
        var import = SeedImport();
        var demographics = new ShareDemographicsDto
        {
            FullName = "John Paul Dela Cruz Jr."
        };

        await Deliver(import, CreateSnapshot(demographics));

        var saved = await Reload(import);
        saved.PatientName.Should().Be("John Paul Dela Cruz Jr.");

        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
        patient.FirstName.Should().Be("John Paul Dela");
        patient.LastName.Should().Be("Cruz");
        patient.Suffix.Should().Be("Jr.");
    }

    [Fact]
    public async Task LegacyFallback_MariaDeLaPazSantosIII_SplitsLosslesslyWithoutDroppingTokens()
    {
        var import = SeedImport();
        var demographics = new ShareDemographicsDto
        {
            FullName = "Maria De La Paz Santos III"
        };

        await Deliver(import, CreateSnapshot(demographics));

        var saved = await Reload(import);
        saved.PatientName.Should().Be("Maria De La Paz Santos III");

        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
        patient.FirstName.Should().Be("Maria De La Paz");
        patient.LastName.Should().Be("Santos");
        patient.Suffix.Should().Be("III");
    }

    [Fact]
    public async Task LegacyFallback_SingleName_Madonna_AssignsFirstAndLastNameLosslessly()
    {
        var import = SeedImport();
        var demographics = new ShareDemographicsDto
        {
            FullName = "Madonna"
        };

        await Deliver(import, CreateSnapshot(demographics));

        var saved = await Reload(import);
        saved.PatientName.Should().Be("Madonna Madonna");

        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
        patient.FirstName.Should().Be("Madonna");
        patient.LastName.Should().Be("Madonna");
    }

    [Fact]
    public async Task LegacyFallback_SingleName_WithTrailingLeadingWhitespace_TrimsCorrectly()
    {
        var import = SeedImport();
        var demographics = new ShareDemographicsDto
        {
            FullName = "   Cher   "
        };

        await Deliver(import, CreateSnapshot(demographics));

        var saved = await Reload(import);
        saved.PatientName.Should().Be("Cher Cher");

        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
        patient.FirstName.Should().Be("Cher");
        patient.LastName.Should().Be("Cher");
    }

    [Fact]
    public async Task LegacyFallback_TwoTokens_WithSuffix_SantosJr_AssignsSuffix()
    {
        var import = SeedImport();
        var demographics = new ShareDemographicsDto
        {
            FullName = "Santos Jr."
        };

        await Deliver(import, CreateSnapshot(demographics));

        var saved = await Reload(import);
        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
        patient.FirstName.Should().Be("Santos");
        patient.LastName.Should().Be("Santos");
        patient.Suffix.Should().Be("Jr.");
        saved.PatientName.Should().Be("Santos Santos Jr.");
    }

    [Fact]
    public async Task LegacyFallback_NullOrEmptyFullName_AssignsPatientUnknown()
    {
        var import = SeedImport();
        var demographics = new ShareDemographicsDto
        {
            FullName = ""
        };

        await Deliver(import, CreateSnapshot(demographics));

        var saved = await Reload(import);
        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
        patient.FirstName.Should().Be("Patient");
        patient.LastName.Should().Be("Unknown");
        saved.PatientName.Should().Be("Patient Unknown");
    }

    [Fact]
    public async Task LegacyFallback_KnownSuffixes_CaseInsensitiveMatching()
    {
        var suffixes = new[] { "jr", "JR", "sr", "SR", "ii", "II", "iii", "III", "iv", "IV", "v", "V", "vi", "VI", "vii", "VII", "viii", "VIII" };
        foreach (var suf in suffixes)
        {
            var import = SeedImport();
            var demographics = new ShareDemographicsDto
            {
                FullName = $"Juan Dela Cruz {suf}"
            };

            await Deliver(import, CreateSnapshot(demographics));

            var saved = await Reload(import);
            var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved.PatientId);
            patient.LastName.Should().Be("Cruz");
            patient.Suffix.Should().Be(suf);
            patient.FirstName.Should().Be("Juan Dela");
        }
    }

    // =========================================================================
    // 4. Re-Import Healing Tests
    // =========================================================================

    [Fact]
    public async Task Reimport_Heals_ExistingPatient_WhenMatchedByCaseInsensitiveClinicEzId()
    {
        var existingPatient = Phase3TestKit.NewPatient(_clinicId, Tenant);
        existingPatient.ClinicEzId = "CE-TEST-HEAL-1";
        existingPatient.FirstName = "Ely";
        existingPatient.LastName = "Maureal";
        existingPatient.MiddleName = null;
        existingPatient.Suffix = null;
        existingPatient.DateOfBirth = new DateOnly(2000, 1, 1);
        existingPatient.Sex = BiologicalSex.Unknown;
        existingPatient.PhilHealthNumber = null;
        MessagingTestKit.SeedClinic(_db, _clinicId, Tenant);
        _db.Patients.Add(existingPatient);
        await _db.SaveChangesAsync();

        var import = SeedImport();
        var snapshot = CreateSnapshot(new ShareDemographicsDto
        {
            FirstName = "Ely An",
            MiddleName = "Dela",
            LastName = "Maureal",
            Suffix = "Jr.",
            FullName = "Ely An Dela Maureal Jr.",
            DateOfBirth = "1994-08-20",
            Sex = "Male",
            PhilHealthPin = "12-345678901-2"
        }, clinicEzId: "ce-test-heal-1");

        await Deliver(import, snapshot);

        var saved = await Reload(import);
        saved.Status.Should().Be(ShareImportStatus.Imported);
        saved.PatientId.Should().Be(existingPatient.Id);
        saved.PatientName.Should().Be("Ely An Dela Maureal Jr.");

        var healed = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == existingPatient.Id);
        healed.FirstName.Should().Be("Ely An");
        healed.MiddleName.Should().Be("Dela");
        healed.LastName.Should().Be("Maureal");
        healed.Suffix.Should().Be("Jr.");
        healed.DateOfBirth.Should().Be(new DateOnly(1994, 8, 20));
        healed.Sex.Should().Be(BiologicalSex.Male);
        healed.PhilHealthNumber.Should().Be("12-345678901-2");
    }

    [Fact]
    public async Task Reimport_Heals_ExistingPatient_WhenMatchedBySyncPatientId()
    {
        var existingPatient = Phase3TestKit.NewPatient(_clinicId, Tenant);
        existingPatient.CloudPatientId = _patientPlaneId;
        existingPatient.ClinicEzId = null; // No ClinicEzId originally
        existingPatient.FirstName = "Juan";
        existingPatient.LastName = "Cruz";
        existingPatient.DateOfBirth = new DateOnly(2000, 1, 1);
        existingPatient.Sex = BiologicalSex.Unknown;
        MessagingTestKit.SeedClinic(_db, _clinicId, Tenant);
        _db.Patients.Add(existingPatient);
        await _db.SaveChangesAsync();

        var import = SeedImport();
        var snapshot = CreateSnapshot(new ShareDemographicsDto
        {
            FirstName = "Juan Carlos",
            MiddleName = "Dela",
            LastName = "Cruz",
            Suffix = "Sr.",
            FullName = "Juan Carlos Dela Cruz Sr.",
            DateOfBirth = "1980-01-10",
            Sex = "Male"
        }, clinicEzId: "CE-NEW-ID");

        await Deliver(import, snapshot);

        var saved = await Reload(import);
        saved.PatientId.Should().Be(existingPatient.Id);
        saved.PatientName.Should().Be("Juan Carlos Dela Cruz Sr.");

        var healed = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == existingPatient.Id);
        healed.FirstName.Should().Be("Juan Carlos");
        healed.MiddleName.Should().Be("Dela");
        healed.LastName.Should().Be("Cruz");
        healed.Suffix.Should().Be("Sr.");
        healed.DateOfBirth.Should().Be(new DateOnly(1980, 1, 10));
        healed.Sex.Should().Be(BiologicalSex.Male);
        healed.ClinicEzId.Should().Be("CE-NEW-ID");
    }

    [Fact]
    public async Task Reimport_Heals_TruncatedPatient_ViaLegacyFallback()
    {
        var existingPatient = Phase3TestKit.NewPatient(_clinicId, Tenant);
        existingPatient.ClinicEzId = "CE-FALLBACK-HEAL";
        existingPatient.FirstName = "Ely";
        existingPatient.LastName = "Maureal";
        existingPatient.DateOfBirth = new DateOnly(2000, 1, 1);
        MessagingTestKit.SeedClinic(_db, _clinicId, Tenant);
        _db.Patients.Add(existingPatient);
        await _db.SaveChangesAsync();

        var import = SeedImport();
        var snapshot = CreateSnapshot(new ShareDemographicsDto
        {
            FirstName = null,
            MiddleName = null,
            LastName = null,
            Suffix = null,
            FullName = "Ely An Maureal",
            DateOfBirth = "1994-08-20",
            Sex = "Male"
        }, clinicEzId: "CE-FALLBACK-HEAL");

        await Deliver(import, snapshot);

        var saved = await Reload(import);
        saved.PatientId.Should().Be(existingPatient.Id);
        saved.PatientName.Should().Be("Ely An Maureal");

        var healed = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == existingPatient.Id);
        healed.FirstName.Should().Be("Ely An");
        healed.LastName.Should().Be("Maureal");
        healed.DateOfBirth.Should().Be(new DateOnly(1994, 8, 20));
        healed.Sex.Should().Be(BiologicalSex.Male);
    }

    [Fact]
    public async Task Reimport_PreservesExistingMiddleName_WhenIncomingDiscreteMiddleNameIsNull()
    {
        var existingPatient = Phase3TestKit.NewPatient(_clinicId, Tenant);
        existingPatient.ClinicEzId = "CE-PRESERVE-MID";
        existingPatient.FirstName = "Ely";
        existingPatient.MiddleName = "ExistingMiddle";
        existingPatient.LastName = "Maureal";
        MessagingTestKit.SeedClinic(_db, _clinicId, Tenant);
        _db.Patients.Add(existingPatient);
        await _db.SaveChangesAsync();

        var import = SeedImport();
        var snapshot = CreateSnapshot(new ShareDemographicsDto
        {
            FirstName = "Ely An",
            MiddleName = null, // Not supplied
            LastName = "Maureal",
            FullName = "Ely An Maureal",
            DateOfBirth = "1994-08-20"
        }, clinicEzId: "CE-PRESERVE-MID");

        await Deliver(import, snapshot);

        var healed = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == existingPatient.Id);
        healed.FirstName.Should().Be("Ely An");
        healed.MiddleName.Should().Be("ExistingMiddle");
        healed.LastName.Should().Be("Maureal");
    }

    [Fact]
    public async Task Reimport_IsIdempotent_MultipleImportsProduceSameState()
    {
        var import1 = SeedImport();
        var demographics = new ShareDemographicsDto
        {
            FirstName = "Ely An",
            MiddleName = "Dela",
            LastName = "Maureal",
            Suffix = "Jr.",
            FullName = "Ely An Dela Maureal Jr.",
            DateOfBirth = "1994-08-20",
            Sex = "Male"
        };
        var snapshot1 = CreateSnapshot(demographics, clinicEzId: "CE-IDEM-1");

        await Deliver(import1, snapshot1);

        var saved1 = await Reload(import1);
        var patient1 = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == saved1.PatientId);
        patient1.FirstName.Should().Be("Ely An");

        // Second import with same patient
        var import2 = SeedImport();
        var snapshot2 = CreateSnapshot(demographics, clinicEzId: "CE-IDEM-1");
        await Deliver(import2, snapshot2);

        var saved2 = await Reload(import2);
        saved2.PatientId.Should().Be(patient1.Id);
        (await _db.Patients.IgnoreQueryFilters().CountAsync(p => p.ClinicEzId == "CE-IDEM-1")).Should().Be(1);

        var patient2 = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == patient1.Id);
        patient2.FirstName.Should().Be("Ely An");
        patient2.MiddleName.Should().Be("Dela");
        patient2.LastName.Should().Be("Maureal");
        patient2.Suffix.Should().Be("Jr.");
        patient2.DateOfBirth.Should().Be(new DateOnly(1994, 8, 20));
        patient2.Sex.Should().Be(BiologicalSex.Male);
    }

    [Fact]
    public async Task Import_FullAllEightScopes_HydratesBloodTypeHomeMedicationsAndAll1NfTables_Idempotently()
    {
        var demographics = new ShareDemographicsDto
        {
            FirstName = "Ana",
            MiddleName = "Reyes",
            LastName = "Villanueva",
            FullName = "Ana Reyes Villanueva",
            DateOfBirth = "1992-05-14",
            Sex = "Female",
            BloodType = "B+",
            CivilStatus = "Married",
            Nationality = "Filipino",
            Religion = "Roman Catholic",
            Occupation = "Engineer",
            MobileNumber = "+639171112222",
            AlternatePhone = "+639189998888",
            Email = "ana@example.test",
            Address = "45 Mabini St., San Isidro, Makati City",
            PhilHealthPin = "12-345678901-2",
            PhilHealthCategory = "Employed Private",
            SeniorCitizenId = "SC-2026-001",
            PersonWithDisabilityId = "PWD-2026-009",
            Addresses =
            [
                new ShareAddressDto
                {
                    AddressType = "Home",
                    IsPrimary = true,
                    StreetAddress = "45 Mabini St.",
                    Barangay = "San Isidro",
                    CityMunicipality = "Makati City",
                    Province = "Metro Manila",
                    Region = "NCR",
                    ZipCode = "1234",
                    BarangayPsgc = "1376020260"
                }
            ],
            EmergencyContacts =
            [
                new ShareEmergencyContactDto
                {
                    FullName = "Carlos Villanueva",
                    Relationship = "Spouse",
                    Mobile = "+639175554444",
                    IsPrimary = true
                }
            ]
        };

        var items = new List<ShareItemDto>
        {
            new()
            {
                Kind = "allergy",
                Name = "Penicillin",
                Category = "Drug",
                Severity = "LifeThreatening",
                Notes = "Carry EpiPen",
                RecordedAtUtc = new DateTime(2015, 3, 10, 0, 0, 0, DateTimeKind.Utc),
                Attributes = new Dictionary<string, string> { ["reaction"] = "Anaphylaxis" }
            },
            new()
            {
                Kind = "medication",
                Name = "Paracetamol",
                Detail = "500 mg, Every 6 hours PRN, Oral",
                Status = "Active",
                RecordedAtUtc = new DateTime(2026, 1, 10, 0, 0, 0, DateTimeKind.Utc),
                Attributes = new Dictionary<string, string>
                {
                    ["genericName"] = "Paracetamol",
                    ["dosage"] = "500 mg",
                    ["frequency"] = "Every 6 hours PRN",
                    ["route"] = "Oral",
                    ["prescribedBy"] = "Dr. Lim",
                    ["purpose"] = "Fever",
                    ["isCurrentlyTaking"] = "true"
                }
            },
            new()
            {
                Kind = "condition",
                Name = "Hypertension",
                Category = "Chronic",
                Status = "Active",
                RecordedAtUtc = new DateTime(2021, 6, 1, 0, 0, 0, DateTimeKind.Utc),
                Notes = "Low salt diet",
                Attributes = new Dictionary<string, string> { ["isChronic"] = "true" }
            },
            new()
            {
                Kind = "condition",
                Name = "Chickenpox",
                Category = "PastIllness",
                Status = "Resolved",
                RecordedAtUtc = new DateTime(2001, 4, 5, 0, 0, 0, DateTimeKind.Utc),
                EndOrResolvedAtUtc = new DateTime(2001, 4, 20, 0, 0, 0, DateTimeKind.Utc),
                Attributes = new Dictionary<string, string> { ["isChronic"] = "false" }
            },
            new()
            {
                Kind = "surgicalHistory",
                Name = "Appendectomy",
                RecordedAtUtc = new DateTime(2018, 9, 12, 0, 0, 0, DateTimeKind.Utc),
                Attributes = new Dictionary<string, string>
                {
                    ["surgeonName"] = "Dr. Cruz",
                    ["hospital"] = "Makati Medical Center",
                    ["anesthesiaType"] = "General"
                }
            },
            new()
            {
                Kind = "familyHistory",
                Name = "Type 2 Diabetes",
                Category = "Mother",
                Attributes = new Dictionary<string, string>
                {
                    ["relation"] = "Mother",
                    ["ageOfOnset"] = "52",
                    ["isDeceased"] = "false"
                }
            },
            new()
            {
                Kind = "socialHistory",
                Name = "Social History",
                Attributes = new Dictionary<string, string>
                {
                    ["smokingStatus"] = "NeverSmoked",
                    ["alcoholUse"] = "Occasional",
                    ["activityLevel"] = "ModeratelyActive",
                    ["exerciseType"] = "Jogging",
                    ["exerciseFrequencyDaysPerWeek"] = "3",
                    ["sleepAvgHours"] = "7.5",
                    ["isSexuallyActive"] = "true"
                }
            },
            new()
            {
                Kind = "obstetricProfile",
                Name = "Obstetric & Reproductive Profile",
                Attributes = new Dictionary<string, string>
                {
                    ["gravida"] = "2",
                    ["para"] = "2",
                    ["livingChildren"] = "2",
                    ["lastMenstrualPeriod"] = "2026-10-15",
                    ["isPregnant"] = "false",
                    ["menstrualCycleLengthDays"] = "28"
                }
            },
            new()
            {
                Kind = "immunization",
                Name = "Hepatitis B",
                RecordedAtUtc = new DateTime(2024, 2, 10, 0, 0, 0, DateTimeKind.Utc),
                Attributes = new Dictionary<string, string>
                {
                    ["doseNumber"] = "2",
                    ["lotNumber"] = "HB-992",
                    ["source"] = "self-reported"
                }
            },
            new()
            {
                Kind = "vital",
                Name = "Vital signs",
                Detail = "BP 118/76, HR 72",
                RecordedAtUtc = new DateTime(2026, 11, 1, 9, 0, 0, DateTimeKind.Utc),
                Attributes = new Dictionary<string, string>
                {
                    ["systolicBp"] = "118",
                    ["diastolicBp"] = "76",
                    ["heartRateBpm"] = "72",
                    ["weightKg"] = "58.5",
                    ["heightCm"] = "162"
                }
            },
            new()
            {
                Kind = "labResult",
                Name = "Complete Blood Count",
                RecordedAtUtc = new DateTime(2026, 10, 20, 8, 0, 0, DateTimeKind.Utc),
                Notes = "Within normal limits",
                Attributes = new Dictionary<string, string>
                {
                    ["reportId"] = Guid.NewGuid().ToString(),
                    ["laboratoryName"] = "Hi-Precision Diagnostics"
                },
                Children =
                [
                    new ShareItemDto
                    {
                        Kind = "labObservation",
                        Name = "Hemoglobin",
                        Category = "Hematology",
                        Attributes = new Dictionary<string, string>
                        {
                            ["value"] = "13.8",
                            ["unit"] = "g/dL",
                            ["referenceRange"] = "12.0-16.0",
                            ["flag"] = "Normal"
                        }
                    }
                ]
            },
            new()
            {
                Kind = "prescription",
                Name = "RX-2026-0099: Amoxicillin 500 mg",
                Status = "Issued",
                RecordedAtUtc = new DateTime(2026, 10, 25, 10, 0, 0, DateTimeKind.Utc),
                Attributes = new Dictionary<string, string>
                {
                    ["prescriptionId"] = Guid.NewGuid().ToString(),
                    ["prescriptionNumber"] = "RX-2026-0099",
                    ["orderingFacilityName"] = "St. Luke's Clinic",
                    ["prescriberName"] = "Dr. Tan"
                },
                Children =
                [
                    new ShareItemDto
                    {
                        Kind = "prescriptionLine",
                        Name = "Amoxicillin",
                        Attributes = new Dictionary<string, string> { ["dosage"] = "500 mg", ["frequency"] = "TID" }
                    }
                ]
            }
        };

        var payload = new PatientShareSnapshotPayload
        {
            Granted = true,
            GrantId = Guid.NewGuid(),
            PatientId = _patientPlaneId,
            ClinicEzId = "CE-FULL-307",
            Scopes = SharingScopes.All,
            ExpiresAtUtc = DateTime.UtcNow.AddHours(2),
            RedemptionNumber = 1,
            MaxRedemptions = 3,
            Demographics = demographics,
            Items = items
        };

        // First import
        var import1 = SeedImport();
        await Deliver(import1, payload);
        var saved1 = await Reload(import1);
        saved1.Status.Should().Be(ShareImportStatus.Imported);

        var patientId = saved1.PatientId!.Value;
        var patient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == patientId);
        patient.BloodType.Should().Be(BloodType.BPositive);
        patient.CivilStatus.Should().Be(CivilStatus.Married);
        patient.Nationality.Should().Be("Filipino");
        patient.Religion.Should().Be("Roman Catholic");
        patient.Occupation.Should().Be("Engineer");
        patient.AlternateContactNumber.Should().Be("+639189998888");
        patient.PhilHealthNumber.Should().Be("12-345678901-2");
        patient.SeniorCitizenId.Should().Be("SC-2026-001");
        patient.PwdId.Should().Be("PWD-2026-009");
        patient.EmergencyContactName.Should().Be("Carlos Villanueva");
        patient.EmergencyContactNumber.Should().Be("+639175554444");
        patient.EmergencyContactRelationship.Should().Be("Spouse");

        (await _db.PatientAddresses.IgnoreQueryFilters().Where(a => a.PatientId == patientId).ToListAsync())
            .Should().ContainSingle(a => a.StreetAddress == "45 Mabini St." && a.BarangayPsgc == "1376020260");
        (await _db.PatientPhilHealthMemberships.IgnoreQueryFilters().Where(m => m.PatientId == patientId).ToListAsync())
            .Should().ContainSingle(m => m.MemberPin == "12-345678901-2" && m.MembershipCategoryDesc == "Employed Private");
        (await _db.PatientAllergies.IgnoreQueryFilters().Where(a => a.PatientId == patientId).ToListAsync())
            .Should().ContainSingle(a => a.Allergen == "Penicillin" && a.Category == AllergyCategory.Medication && a.Severity == AllergySeverity.LifeThreatening && a.IsAnaphylactic && a.ReactionManifestation == "Anaphylaxis");
        (await _db.PatientHomeMedications.IgnoreQueryFilters().Where(m => m.PatientId == patientId).ToListAsync())
            .Should().ContainSingle(m => m.GenericDrugName == "Paracetamol" && m.DoseStrength == "500 mg" && m.IsActive && m.Source == "PatientShare");
        var histories = await _db.PatientMedicalHistories.IgnoreQueryFilters().Where(m => m.PatientId == patientId).ToListAsync();
        histories.Should().ContainSingle(h => h.ConditionTitle == "Hypertension" && h.IsChronicNcd && h.Status == ProblemStatus.Active);
        histories.Should().ContainSingle(h => h.ConditionTitle == "Chickenpox" && !h.IsChronicNcd && h.Status == ProblemStatus.Resolved);
        (await _db.PatientSurgicalHistories.IgnoreQueryFilters().Where(s => s.PatientId == patientId).ToListAsync())
            .Should().ContainSingle(s => s.ProcedureName == "Appendectomy" && s.HospitalName == "Makati Medical Center");
        (await _db.PatientFamilyHistories.IgnoreQueryFilters().Where(f => f.PatientId == patientId).ToListAsync())
            .Should().ContainSingle(f => f.ConditionTitle == "Type 2 Diabetes" && f.Relationship == FamilyRelationship.Mother && f.RelativeAgeAtOnset == 52);
        (await _db.PatientSocialHistories.IgnoreQueryFilters().Where(s => s.PatientId == patientId).ToListAsync())
            .Should().ContainSingle(s => !s.IsSmoker && s.IsAlcoholDrinker && s.SleepHoursPerNight == 8 && s.IsSexuallyActive);
        (await _db.PatientReproductiveHistories.IgnoreQueryFilters().Where(r => r.PatientId == patientId).ToListAsync())
            .Should().ContainSingle(r => r.Gravidity == 2 && r.Parity == 2 && r.CycleIntervalDays == 28);
        (await _db.PatientImmunizations.IgnoreQueryFilters().Where(i => i.PatientId == patientId).ToListAsync())
            .Should().ContainSingle(i => i.VaccineName == "Hepatitis B" && i.DoseSequence == 2 && i.IsHistorical);
        (await _db.PatientVitals.IgnoreQueryFilters().Where(v => v.PatientId == patientId).ToListAsync())
            .Should().ContainSingle(v => v.SystolicBp == 118 && v.DiastolicBp == 76 && v.HeartRateBpm == 72);
        var labs = await _db.LabOrders.IgnoreQueryFilters().Include(l => l.Items).Include(l => l.Observations).Where(l => l.PatientId == patientId).ToListAsync();
        labs.Should().ContainSingle(l => l.Status == LabOrderStatus.CompletedWithExternalReport && l.Items.Count == 1 && l.Observations.Count == 1);

        // Second refresh import must be completely idempotent across all 1NF tables
        var import2 = SeedImport();
        await Deliver(import2, payload with { RedemptionNumber = 2, IsRefresh = true });
        (await Reload(import2)).Status.Should().Be(ShareImportStatus.Imported);

        (await _db.PatientAddresses.IgnoreQueryFilters().CountAsync(a => a.PatientId == patientId)).Should().Be(1);
        (await _db.PatientPhilHealthMemberships.IgnoreQueryFilters().CountAsync(m => m.PatientId == patientId)).Should().Be(1);
        (await _db.PatientAllergies.IgnoreQueryFilters().CountAsync(a => a.PatientId == patientId)).Should().Be(1);
        (await _db.PatientHomeMedications.IgnoreQueryFilters().CountAsync(m => m.PatientId == patientId)).Should().Be(1);
        (await _db.PatientMedicalHistories.IgnoreQueryFilters().CountAsync(m => m.PatientId == patientId)).Should().Be(2);
        (await _db.PatientSurgicalHistories.IgnoreQueryFilters().CountAsync(s => s.PatientId == patientId)).Should().Be(1);
        (await _db.PatientFamilyHistories.IgnoreQueryFilters().CountAsync(f => f.PatientId == patientId)).Should().Be(1);
        (await _db.PatientSocialHistories.IgnoreQueryFilters().CountAsync(s => s.PatientId == patientId)).Should().Be(1);
        (await _db.PatientReproductiveHistories.IgnoreQueryFilters().CountAsync(r => r.PatientId == patientId)).Should().Be(1);
        (await _db.PatientImmunizations.IgnoreQueryFilters().CountAsync(i => i.PatientId == patientId)).Should().Be(1);
        (await _db.PatientVitals.IgnoreQueryFilters().CountAsync(v => v.PatientId == patientId)).Should().Be(1);
        (await _db.LabOrders.IgnoreQueryFilters().CountAsync(l => l.PatientId == patientId)).Should().Be(1);
    }

    [Fact]
    public async Task Import_ScopeGate_DropsUnconsentedExtendedClinicalKinds()
    {
        var import = SeedImport();
        var payload = new PatientShareSnapshotPayload
        {
            Granted = true,
            GrantId = Guid.NewGuid(),
            PatientId = _patientPlaneId,
            ClinicEzId = "CE-SCOPE-GATE",
            Scopes = SharingScopes.Demographics,
            ExpiresAtUtc = DateTime.UtcNow.AddHours(2),
            Demographics = new ShareDemographicsDto { FirstName = "Juan", LastName = "Cruz", BloodType = "O+" },
            Items =
            [
                new ShareItemDto { Kind = "medication", Name = "Paracetamol" },
                new ShareItemDto { Kind = "surgicalHistory", Name = "Appendectomy" },
                new ShareItemDto { Kind = "familyHistory", Name = "Diabetes" },
                new ShareItemDto { Kind = "socialHistory", Name = "Social History" },
                new ShareItemDto { Kind = "obstetricProfile", Name = "Obstetric" },
                new ShareItemDto { Kind = "immunization", Name = "BCG" },
                new ShareItemDto { Kind = "labResult", Name = "CBC" }
            ]
        };

        await Deliver(import, payload);
        var saved = await Reload(import);
        var patientId = saved.PatientId!.Value;

        (await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == patientId)).BloodType.Should().Be(BloodType.OPositive);
        (await _db.PatientHomeMedications.IgnoreQueryFilters().CountAsync(m => m.PatientId == patientId)).Should().Be(0);
        (await _db.PatientSurgicalHistories.IgnoreQueryFilters().CountAsync(s => s.PatientId == patientId)).Should().Be(0);
        (await _db.PatientFamilyHistories.IgnoreQueryFilters().CountAsync(f => f.PatientId == patientId)).Should().Be(0);
        (await _db.PatientSocialHistories.IgnoreQueryFilters().CountAsync(s => s.PatientId == patientId)).Should().Be(0);
        (await _db.PatientReproductiveHistories.IgnoreQueryFilters().CountAsync(r => r.PatientId == patientId)).Should().Be(0);
        (await _db.PatientImmunizations.IgnoreQueryFilters().CountAsync(i => i.PatientId == patientId)).Should().Be(0);
        (await _db.LabOrders.IgnoreQueryFilters().CountAsync(l => l.PatientId == patientId)).Should().Be(0);
    }

    // =========================================================================
    // 5. Issue #336: Re-Scan Condition Deduplication & Obstetric Menstrual Mapping
    // =========================================================================

    [Fact]
    public async Task Issue336_ReScan_AfterClinicalHistoryReconciliation_DoesNotDuplicateOrCombineActiveProblems_AndMapsMenarcheAndDuration()
    {
        var demographics = new ShareDemographicsDto
        {
            FirstName = "Clara",
            LastName = "Reyes",
            FullName = "Clara Reyes",
            DateOfBirth = "1996-04-12",
            Sex = "Female"
        };

        var items = new List<ShareItemDto>
        {
            new() { Kind = "allergy", Name = "Penicillin", Category = "Drug", Severity = "Moderate" },
            new() { Kind = "condition", Name = "Acute Tonsillitis", Category = "PastIllness", Status = "Active" },
            new() { Kind = "condition", Name = "Chickenpox", Category = "PastIllness", Status = "Active" },
            new()
            {
                Kind = "obstetricProfile",
                Name = "Obstetric & Reproductive Profile",
                Notes = "Age at menarche: 12; Cycle duration: 5; Dysmenorrhea: None",
                Attributes = new Dictionary<string, string>
                {
                    ["lastMenstrualPeriod"] = "2026-10-29",
                    ["menstrualCycleLengthDays"] = "28",
                    ["menarcheAge"] = "12",
                    ["periodDurationDays"] = "5",
                    ["dysmenorrheaSeverity"] = "None",
                    ["hasDysmenorrhea"] = "false"
                }
            }
        };

        var payload = new PatientShareSnapshotPayload
        {
            Granted = true,
            GrantId = Guid.NewGuid(),
            PatientId = _patientPlaneId,
            ClinicEzId = "CE-ISSUE-336",
            Scopes = SharingScopes.Demographics | SharingScopes.Allergies | SharingScopes.Conditions | SharingScopes.ReproductiveHealth,
            ExpiresAtUtc = DateTime.UtcNow.AddHours(2),
            RedemptionNumber = 1,
            MaxRedemptions = 5,
            Demographics = demographics,
            Items = items
        };

        // Scan 1
        var import1 = SeedImport();
        await Deliver(import1, payload);
        var saved1 = await Reload(import1);
        saved1.Status.Should().Be(ShareImportStatus.Imported);
        var patientId = saved1.PatientId!.Value;

        // Simulate ClinicalHistoryTab reconciling PhilHealth '001' Allergy and '998' combined Others into MedicalHistory
        _db.PatientMedicalHistories.AddRange(
            new PatientMedicalHistory
            {
                Id = Guid.NewGuid(),
                TenantId = Tenant,
                ClinicId = _clinicId,
                PatientId = patientId,
                Category = MedicalHistoryCategory.MedicalHistory,
                ConditionTitle = "Allergy",
                PhilHealthMdiseaseCode = "001",
                Status = ProblemStatus.Active,
                CreatedAt = DateTime.UtcNow,
                CreatedBy = "ClinicStaff"
            },
            new PatientMedicalHistory
            {
                Id = Guid.NewGuid(),
                TenantId = Tenant,
                ClinicId = _clinicId,
                PatientId = patientId,
                Category = MedicalHistoryCategory.MedicalHistory,
                ConditionTitle = "Acute Tonsillitis, Chickenpox",
                PhilHealthMdiseaseCode = "998",
                SpecificDescription = "Acute Tonsillitis, Chickenpox",
                Status = ProblemStatus.Active,
                CreatedAt = DateTime.UtcNow,
                CreatedBy = "ClinicStaff"
            });
        await _db.SaveChangesAsync();

        // Scan 2 (Re-scan)
        var import2 = SeedImport();
        await Deliver(import2, payload with { RedemptionNumber = 2, IsRefresh = true });
        (await Reload(import2)).Status.Should().Be(ShareImportStatus.Imported);

        var problemItems = await _db.PatientMedicalHistories
            .IgnoreQueryFilters()
            .Where(m => !m.IsDeleted && m.PatientId == patientId && m.Category == MedicalHistoryCategory.ProblemListItem)
            .ToListAsync();

        problemItems.Should().HaveCount(2);
        problemItems.Select(p => p.ConditionTitle).Should().BeEquivalentTo(["Acute Tonsillitis", "Chickenpox"]);
        problemItems.Should().NotContain(p => p.ConditionTitle == "Allergy");
        problemItems.Should().NotContain(p => p.ConditionTitle.Contains(','));

        var repro = await _db.PatientReproductiveHistories
            .IgnoreQueryFilters()
            .SingleAsync(r => !r.IsDeleted && r.PatientId == patientId);
        repro.MenarcheAge.Should().Be(12);
        repro.HasMenarche.Should().BeTrue();
        repro.LastMenstrualPeriod.Should().Be(new DateOnly(2026, 10, 29));
        repro.CycleIntervalDays.Should().Be(28);
        repro.PeriodDurationDays.Should().Be(5);
        repro.HasDysmenorrhea.Should().BeFalse();
        repro.DysmenorrheaSeverity.Should().Be("None");
        repro.Remarks.Should().BeNull("structured key-value note tokens should not pollute freeform Remarks");
    }

    [Fact]
    public async Task Issue336_ReScan_PromotesLegacyImportedMedicalHistoryRowsAndParsesNotesFallbackWithoutDuplicates()
    {
        MessagingTestKit.SeedClinic(_db, _clinicId, Tenant);
        var existingPatient = Phase3TestKit.NewPatient(_clinicId, Tenant, _patientPlaneId);
        existingPatient.ClinicEzId = "CE-LEG-336";
        existingPatient.Sex = BiologicalSex.Female;
        _db.Patients.Add(existingPatient);

        // Pre-existing legacy state from earlier buggy scans + ClinicalHistoryTab auto-reconciliation
        _db.PatientAllergies.Add(new PatientAllergy
        {
            Id = Guid.NewGuid(),
            TenantId = Tenant,
            ClinicId = _clinicId,
            PatientId = existingPatient.Id,
            Category = AllergyCategory.Medication,
            Allergen = "Penicillin",
            Severity = AllergySeverity.Moderate,
            Status = AllergyStatus.Active,
            CreatedAt = DateTime.UtcNow.AddMinutes(-10),
            CreatedBy = "System:PatientShareImport"
        });
        _db.PatientMedicalHistories.AddRange(
            new PatientMedicalHistory
            {
                Id = Guid.NewGuid(),
                TenantId = Tenant,
                ClinicId = _clinicId,
                PatientId = existingPatient.Id,
                Category = MedicalHistoryCategory.MedicalHistory,
                ConditionTitle = "Acute Tonsillitis",
                Status = ProblemStatus.Active,
                CreatedAt = DateTime.UtcNow.AddMinutes(-10),
                CreatedBy = "System:PatientShareImport"
            },
            new PatientMedicalHistory
            {
                Id = Guid.NewGuid(),
                TenantId = Tenant,
                ClinicId = _clinicId,
                PatientId = existingPatient.Id,
                Category = MedicalHistoryCategory.MedicalHistory,
                ConditionTitle = "Chickenpox",
                Status = ProblemStatus.Active,
                CreatedAt = DateTime.UtcNow.AddMinutes(-10),
                CreatedBy = "System:PatientShareImport"
            },
            new PatientMedicalHistory
            {
                Id = Guid.NewGuid(),
                TenantId = Tenant,
                ClinicId = _clinicId,
                PatientId = existingPatient.Id,
                Category = MedicalHistoryCategory.MedicalHistory,
                ConditionTitle = "Allergy",
                PhilHealthMdiseaseCode = "001",
                Status = ProblemStatus.Active,
                CreatedAt = DateTime.UtcNow.AddMinutes(-5),
                CreatedBy = "ClinicStaff"
            },
            new PatientMedicalHistory
            {
                Id = Guid.NewGuid(),
                TenantId = Tenant,
                ClinicId = _clinicId,
                PatientId = existingPatient.Id,
                Category = MedicalHistoryCategory.MedicalHistory,
                ConditionTitle = "Acute Tonsillitis, Chickenpox",
                PhilHealthMdiseaseCode = "998",
                SpecificDescription = "Acute Tonsillitis, Chickenpox",
                Status = ProblemStatus.Active,
                CreatedAt = DateTime.UtcNow.AddMinutes(-5),
                CreatedBy = "ClinicStaff"
            });

        // Previously soft-deleted reproductive row should revive cleanly on re-scan
        _db.PatientReproductiveHistories.Add(new PatientReproductiveHistory
        {
            Id = Guid.NewGuid(),
            TenantId = Tenant,
            ClinicId = _clinicId,
            PatientId = existingPatient.Id,
            IsDeleted = true,
            DeletedAt = DateTime.UtcNow.AddDays(-1),
            CreatedAt = DateTime.UtcNow.AddDays(-2),
            CreatedBy = "ClinicStaff"
        });
        await _db.SaveChangesAsync();

        // Snapshot using Notes-only obstetric payload (simulating older patient-api sender) + generic "Allergy" guard test
        var import = SeedImport();
        var payload = new PatientShareSnapshotPayload
        {
            Granted = true,
            GrantId = Guid.NewGuid(),
            PatientId = _patientPlaneId,
            ClinicEzId = "CE-LEG-336",
            Scopes = SharingScopes.Allergies | SharingScopes.Conditions | SharingScopes.ReproductiveHealth,
            ExpiresAtUtc = DateTime.UtcNow.AddHours(2),
            Items =
            [
                new ShareItemDto { Kind = "allergy", Name = "Penicillin" },
                new ShareItemDto { Kind = "condition", Name = "Acute Tonsillitis", Category = "PastIllness", Status = "Active" },
                new ShareItemDto { Kind = "condition", Name = "Chickenpox", Category = "PastIllness", Status = "Active" },
                new ShareItemDto { Kind = "condition", Name = "Allergy", Category = "PastIllness", Status = "Active" },
                new ShareItemDto
                {
                    Kind = "obstetricProfile",
                    Name = "Obstetric & Reproductive Profile",
                    Notes = "Age at menarche: 12; Cycle duration: 5; Dysmenorrhea: None; Custom note",
                    Attributes = new Dictionary<string, string>
                    {
                        ["lastMenstrualPeriod"] = "2026-10-29",
                        ["menstrualCycleLengthDays"] = "28"
                    }
                }
            ]
        };

        await Deliver(import, payload);
        (await Reload(import)).Status.Should().Be(ShareImportStatus.Imported);

        var problems = await _db.PatientMedicalHistories
            .IgnoreQueryFilters()
            .Where(m => !m.IsDeleted && m.PatientId == existingPatient.Id && m.Category == MedicalHistoryCategory.ProblemListItem)
            .ToListAsync();
        problems.Should().HaveCount(2);
        problems.Select(p => p.ConditionTitle).Should().BeEquivalentTo(["Acute Tonsillitis", "Chickenpox"]);

        var repro = await _db.PatientReproductiveHistories
            .IgnoreQueryFilters()
            .SingleAsync(r => r.PatientId == existingPatient.Id);
        repro.IsDeleted.Should().BeFalse();
        repro.MenarcheAge.Should().Be(12);
        repro.PeriodDurationDays.Should().Be(5);
        repro.CycleIntervalDays.Should().Be(28);
        repro.LastMenstrualPeriod.Should().Be(new DateOnly(2026, 10, 29));
        repro.DysmenorrheaSeverity.Should().Be("None");
        repro.HasDysmenorrhea.Should().BeFalse();
        repro.Remarks.Should().Be("Custom note");
    }

    [Fact]
    public async Task GranularPersonalAndClinicalScopes_StrictlyGateGovIdsAddressesAndSupplementalItems()
    {
        var existingPatient = Phase3TestKit.NewPatient(_clinicId, Tenant, _patientPlaneId);
        existingPatient.ClinicEzId = "CE-GRAN-1";
        existingPatient.PhilHealthNumber = null;
        MessagingTestKit.SeedClinic(_db, _clinicId, Tenant);
        _db.Patients.Add(existingPatient);
        await _db.SaveChangesAsync();

        // Only Demographics + Consultations granted (NOT GovernmentIds, NOT Addresses, NOT ImagingResults)
        var import = SeedImport();
        var payload = new PatientShareSnapshotPayload
        {
            Granted = true,
            GrantId = Guid.NewGuid(),
            PatientId = _patientPlaneId,
            ClinicEzId = "CE-GRAN-1",
            Scopes = SharingScopes.Demographics | SharingScopes.Consultations,
            ExpiresAtUtc = DateTime.UtcNow.AddHours(2),
            Demographics = new ShareDemographicsDto
            {
                FirstName = "Clara",
                LastName = "Mendoza",
                PhilHealthPin = "12-999999999-0",
                Address = "Should Not Import"
            },
            Items =
            [
                new ShareItemDto { Kind = "consultation", Name = "Follow-up Visit", Detail = "Controlled BP" },
                new ShareItemDto { Kind = "imagingResult", Name = "Chest X-Ray", Detail = "Should be filtered out" }
            ]
        };

        await Deliver(import, payload);

        var reloadedPatient = await _db.Patients.IgnoreQueryFilters().SingleAsync(p => p.Id == existingPatient.Id);
        reloadedPatient.PhilHealthNumber.Should().BeNull("GovernmentIds scope was not granted");
        reloadedPatient.CustomFields.Should().NotContainKey("primary_address_line");

        var savedImport = await Reload(import);
        savedImport.ItemsJson.Should().Contain("Follow-up Visit");
        savedImport.ItemsJson.Should().NotContain("Chest X-Ray");
    }
}
