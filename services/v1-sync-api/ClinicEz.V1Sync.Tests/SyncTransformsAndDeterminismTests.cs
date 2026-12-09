using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using ClinicEz.Patient.Application.Features.Appointments;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.V1Sync.Api.Models;
using ClinicEz.V1Sync.Api.Services;
using FluentAssertions;
using Npgsql;
using Xunit;

namespace ClinicEz.V1Sync.Tests;

public sealed class SyncTransformsAndDeterminismTests
{
    [Fact]
    public void DeterministicUuid_ProducesStableVersion5GuidsAcrossCalls()
    {
        var clinicId = Guid.Parse("11111111-2222-3333-4444-555555555555");
        var p1 = DeterministicUuid.ClinicPatientId(clinicId, 1042);
        var p2 = DeterministicUuid.ClinicPatientId(clinicId, 1042);
        var other = DeterministicUuid.ClinicPatientId(clinicId, 1043);

        p1.Should().Be(p2);
        p1.Should().NotBe(other);
        // RFC 4122 version 5 nibble check
        p1.ToString("D")[14].Should().Be('5');

        // Shared clinical IDs match between Track 1 and Track 2
        var c1 = DeterministicUuid.SharedConsultationId(clinicId, 777);
        var c2 = DeterministicUuid.SharedConsultationId(clinicId, 777);
        c1.Should().Be(c2);
    }

    [Fact]
    public void GenerateClinicEzId_FollowsCrockfordBase32FormatAndIsDeterministic()
    {
        var id1 = DeterministicUuid.GenerateClinicEzId(12345);
        var id2 = DeterministicUuid.GenerateClinicEzId(12345);
        var id3 = DeterministicUuid.GenerateClinicEzId(12346);
        var salted = SyncTransforms.GenerateClinicEzId(12345, salt: 1);

        id1.Should().Be(id2);
        id1.Should().NotBe(id3);
        salted.Should().NotBe(id1);
        Regex.IsMatch(id1, "^CE-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$").Should().BeTrue();
        Regex.IsMatch(salted, "^CE-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$").Should().BeTrue();
    }

    [Theory]
    [InlineData("user_2abcXYZ123", "user_2abcXYZ123", false)]
    [InlineData("auth0|65a1b2c3d4e5f6", null, true)]
    [InlineData("", null, false)]
    [InlineData(null, null, false)]
    public void ExtractClerkUserId_DropsAuth0AndKeepsOnlyClerkIds(string? raw, string? expected, bool expectedLegacyAuth0)
    {
        SyncTransforms.ExtractClerkUserId(raw).Should().Be(expected);
        SyncTransforms.IsLegacyAuth0(raw).Should().Be(expectedLegacyAuth0);
    }

    [Theory]
    [InlineData("Cardio", "Cardiovascular")]
    [InlineData("Vascular", "Cardiovascular")]
    [InlineData("Respi", "Respiratory")]
    [InlineData("Derma", "Dermatologic")]
    [InlineData("Gastro", "Gastrointestinal")]
    [InlineData("Genitourinary", "Genitourinary")]
    [InlineData("Renal", "Genitourinary")]
    [InlineData("Reproductive", "Genitourinary")]
    [InlineData("Musculoskeletal", "Musculoskeletal")]
    [InlineData("Neuro", "Neurological")]
    [InlineData("Psychia", "PsychiatricNeurodevelopmental")]
    [InlineData("Endocrine/Metabolic", "EndocrineMetabolic")]
    [InlineData("Hema", "HematologicLymphatic")]
    [InlineData("Immuno", "AllergicImmunologic")]
    [InlineData("Optha", "Heent")]
    [InlineData("Otorhinolaryngo", "Heent")]
    [InlineData("Dental", "Heent")]
    [InlineData("Essentially Normal", "EssentiallyNormal")]
    [InlineData("Infectious", "General")]
    [InlineData("Neoplasm", "General")]
    [InlineData("Others", "General")]
    public void MapRosCategory_MapsAll22V1SystemsToExactPascalCaseRosSystem(string v1System, string expected)
    {
        SyncTransforms.MapRosCategory(v1System).Should().Be(expected);
    }

    [Theory]
    [InlineData("X-Ray", "11111111-1111-1111-1111-111111111111", "ImagingReport")]
    [InlineData("X-Ray Result", "11111111-1111-1111-1111-111111111111", "ImagingReport")]
    [InlineData("Echocardiography", "11111111-1111-1111-1111-111111111111", "ImagingReport")]
    [InlineData("ECG", "22222222-2222-2222-2222-222222222222", "ECGStrip")]
    [InlineData("Blood Chemistry", "22222222-2222-2222-2222-222222222222", "LabResult")]
    [InlineData("Urinalysis", "22222222-2222-2222-2222-222222222222", "LabResult")]
    [InlineData("Medical Certificate", "33333333-3333-3333-3333-333333333333", "MedicalCertificate")]
    [InlineData("Prescription", "44444444-4444-4444-4444-444444444444", "Other")]
    [InlineData("Referrals", "66666666-6666-6666-6666-666666666666", "ExternalReferral")]
    [InlineData("Vaccination Card", "66666666-6666-6666-6666-666666666666", "Other")]
    [InlineData("PWD ID", "55555555-5555-5555-5555-555555555555", "Other")]
    [InlineData("Personal Health Record", "66666666-6666-6666-6666-666666666666", "Other")]
    [InlineData("COVID-19 Vaccination Card", "66666666-6666-6666-6666-666666666666", "Other")]
    [InlineData("COVID-19 Vaccination Certificate", "66666666-6666-6666-6666-666666666666", "Other")]
    [InlineData("COVID-19 Test", "22222222-2222-2222-2222-222222222222", "LabResult")]
    public void FileTypeMapping_MapsToExactSeededDocumentTypeAndClinicRecordType(
        string v1FileType, string expectedDocTypeId, string expectedClinicRecordType)
    {
        SyncTransforms.MapPatientDocumentTypeId(v1FileType).Should().Be(Guid.Parse(expectedDocTypeId));
        SyncTransforms.MapClinicRecordAttachmentType(v1FileType).Should().Be(expectedClinicRecordType);
    }

    [Theory]
    [InlineData("Other", "thorax_marx_scan.pdf", "66666666-6666-6666-6666-666666666666")]
    [InlineData("Other", "rx_order.pdf", "44444444-4444-4444-4444-444444444444")]
    [InlineData("Other", "order_rx.pdf", "44444444-4444-4444-4444-444444444444")]
    [InlineData("Other", "rx-123.pdf", "44444444-4444-4444-4444-444444444444")]
    [InlineData("Other", "RX.pdf", "44444444-4444-4444-4444-444444444444")]
    public void MapPatientDocumentTypeId_FilenameFallback_UsesRxWordBoundary(
        string v1FileType, string fileName, string expectedDocTypeId)
    {
        SyncTransforms.MapPatientDocumentTypeId(v1FileType, fileName).Should().Be(Guid.Parse(expectedDocTypeId));
    }

    [Theory]
    [InlineData("CLASS A", "FitToWork")]
    [InlineData("CLASS B", "FitToWork")]
    [InlineData("N/A", "FitToWork")]
    [InlineData("Fit to Work Clearance", "FitToWork")]
    [InlineData("Fit for Work Clearance", "FitToWork")]
    [InlineData("CLASS C", "FitWithRestrictions")]
    [InlineData("Fit with restrictions", "FitWithRestrictions")]
    [InlineData("With Restrictions", "FitWithRestrictions")]
    [InlineData("Pending Clearance", "FitWithRestrictions")]
    [InlineData("Conditional Clearance", "FitWithRestrictions")]
    [InlineData("Fit to Work (Conditional)", "FitWithRestrictions")]
    [InlineData("Conditional", "FitWithRestrictions")]
    [InlineData("Fit to Work with Limitations", "FitWithRestrictions")]
    [InlineData("Fit to Work with Restrictions", "FitWithRestrictions")]
    [InlineData("CLASS D", "UnfitToWork")]
    [InlineData("Unfit", "UnfitToWork")]
    [InlineData("Not Fit", "UnfitToWork")]
    [InlineData("Unfit to Work Clearance", "UnfitToWork")]
    [InlineData("Light Duty", "LightDuty")]
    [InlineData("Fit to School", "FitToSchool")]
    public void MapFitnessStatus_MapsAllV1ClassificationsToCanonicalV2Values(string? v1Class, string expected)
    {
        SyncTransforms.MapFitnessStatus(v1Class).Should().Be(expected);
    }

    [Theory]
    [InlineData(null, null, false)]
    [InlineData("", null, false)]
    [InlineData("NEVER", "NeverSmoked", false)]
    [InlineData("No", "NeverSmoked", false)]
    [InlineData("NOT_APPLICABLE", "NeverSmoked", false)]
    [InlineData("FORMER", "FormerSmoker", false)]
    [InlineData("FORMER_SMOKER", "FormerSmoker", false)]
    [InlineData("Quit", "FormerSmoker", false)]
    [InlineData("CURRENT", "CurrentSmoker", true)]
    [InlineData("CURRENT_SMOKER", "CurrentSmoker", true)]
    [InlineData("REGULAR", "CurrentSmoker", true)]
    [InlineData("OCCASIONAL", "CurrentSmoker", true)]
    [InlineData("Yes", "CurrentSmoker", true)]
    [InlineData("TRUE", "CurrentSmoker", true)]
    [InlineData("ACTIVE", "CurrentSmoker", true)]
    public void SmokingStatusMappers_MapV1ValuesToCanonicalPatientEnumAndClinicBool(
        string? raw, string? expectedPatientEnum, bool expectedClinicActive)
    {
        var patientStatus = SyncTransforms.MapPatientSmokingStatus(raw);
        var clinicActive = SyncTransforms.IsActiveSmoker(raw);

        patientStatus.Should().Be(expectedPatientEnum);
        clinicActive.Should().Be(expectedClinicActive);
        clinicActive.Should().Be(patientStatus == "CurrentSmoker");
    }

    [Theory]
    [InlineData(null, null, false)]
    [InlineData("   ", null, false)]
    [InlineData("NEVER", "Never", false)]
    [InlineData("No", "Never", false)]
    [InlineData("NOT_APPLICABLE", "Never", false)]
    [InlineData("FORMER", "Never", false)]
    [InlineData("Quit", "Never", false)]
    [InlineData("OCCASIONAL", "Occasional", true)]
    [InlineData("OCCASIONAL_DRINKER", "Occasional", true)]
    [InlineData("TRUE", "Occasional", true)]
    [InlineData("ACTIVE", "Occasional", true)]
    [InlineData("Yes", "Moderate", true)]
    [InlineData("REGULAR", "Moderate", true)]
    [InlineData("MODERATE_DRINKER", "Moderate", true)]
    [InlineData("HEAVY", "Heavy", true)]
    [InlineData("HEAVY_DRINKER", "Heavy", true)]
    [InlineData("CHRONIC", "Heavy", true)]
    public void AlcoholUseMappers_MapV1ValuesToCanonicalPatientEnumAndClinicBool(
        string? raw, string? expectedPatientEnum, bool expectedClinicActive)
    {
        var patientUse = SyncTransforms.MapPatientAlcoholUse(raw);
        var clinicActive = SyncTransforms.IsActiveAlcoholDrinker(raw);

        patientUse.Should().Be(expectedPatientEnum);
        clinicActive.Should().Be(expectedClinicActive);
        clinicActive.Should().Be(patientUse is "Occasional" or "Moderate" or "Heavy");
    }

    [Fact]
    public void VitalsNumericSanitizers_FilterOutOfRangeValuesAndPreserveValidOnes()
    {
        SyncTransforms.SanitizeBmi(null).Should().BeNull();
        SyncTransforms.SanitizeBmi(0m).Should().BeNull();
        SyncTransforms.SanitizeBmi(259106.8435m).Should().BeNull();
        SyncTransforms.SanitizeBmi(999.999m).Should().BeNull();
        SyncTransforms.SanitizeBmi(999.99m).Should().Be(999.99m);
        SyncTransforms.SanitizeBmi(22.5m).Should().Be(22.5m);

        SyncTransforms.SanitizeTemperatureCelsius(null).Should().BeNull();
        SyncTransforms.SanitizeTemperatureCelsius(736m).Should().BeNull();
        SyncTransforms.SanitizeTemperatureCelsius(-2m).Should().BeNull();
        SyncTransforms.SanitizeTemperatureCelsius(36.8m).Should().Be(36.8m);

        SyncTransforms.SanitizeOxygenSaturationPercent(null).Should().BeNull();
        SyncTransforms.SanitizeOxygenSaturationPercent(989m).Should().BeNull();
        SyncTransforms.SanitizeOxygenSaturationPercent(-1m).Should().BeNull();
        SyncTransforms.SanitizeOxygenSaturationPercent(98.5m).Should().Be(98.5m);
        SyncTransforms.SanitizeOxygenSaturationPercent(100m).Should().Be(100m);
    }

    [Fact]
    public void SanitizeErrorMessage_NeverLeaksPhiFromExceptionsOrRawStrings()
    {
        const string syntheticPhi = "patient.secret.name@example.com";
        var pgEx = new PostgresException(
            messageText: $"23505: duplicate key value for {syntheticPhi}",
            severity: "ERROR",
            invariantSeverity: "ERROR",
            sqlState: "23505",
            detail: $"Key (email)=({syntheticPhi}) already exists.",
            constraintName: "uq_patients_email");

        var sanitizedPg = SyncTransforms.SanitizeErrorMessage(pgEx);
        sanitizedPg.Should().Be("PostgresException (SqlState=23505, Constraint=uq_patients_email)");
        sanitizedPg.Should().NotContain(syntheticPhi);

        var opEx = new InvalidOperationException($"Failed processing {syntheticPhi}");
        var sanitizedOp = SyncTransforms.SanitizeErrorMessage(opEx);
        sanitizedOp.Should().Be("InvalidOperationException");
        sanitizedOp.Should().NotContain(syntheticPhi);

        var sanitizedRaw = SyncTransforms.SanitizeErrorMessage($"22003: numeric field overflow for {syntheticPhi}");
        sanitizedRaw.Should().Be("DatabaseError (SqlState=22003)");
        sanitizedRaw.Should().NotContain(syntheticPhi);
    }

    [Fact]
    public void BuildClinicPatientCustomFields_PreservesDedicatedDynamicFieldsWithoutCramming()
    {
        var cf = SyncTransforms.BuildClinicPatientCustomFields(
            affiliation: "Student",
            studentId: "2024301234",
            lrn: "123456789012",
            studentLevel: "Undergraduate",
            collegeName: "CITC",
            programName: "BS Information Technology",
            yearLevel: "3",
            employeeId: null,
            departmentName: null,
            officeName: "OSA",
            position: "Student Assistant",
            designation: "Tech Lead",
            placeOfBirth: "Cagayan de Oro City",
            legacyCaseNumber: "USTP-2025-001",
            tin: "123-456-789",
            philSysId: "1234-5678-9012-3456",
            addressLine: "CM Recto Ave",
            barangay: "Lapasan",
            city: "Cagayan de Oro",
            province: "Misamis Oriental",
            emergencyContactName: "Parent Name",
            emergencyContactPhone: "09171234567",
            emergencyContactRelationship: "Mother",
            v1AccountType: "PATIENT",
            v1OnboardingStatus: "COMPLETED",
            v1Nickname: "Juju");

        cf["student_id"].Should().Be("2024301234");
        cf["college"].Should().Be("College of Information Technology and Computing");
        cf["program"].Should().Be("BS Information Technology");
        cf["lrn"].Should().Be("123456789012");
        cf["student_level"].Should().Be("Undergraduate");
        cf["year_level"].Should().Be("3rd Year");
        cf["office"].Should().Be("OSA");
        cf["position"].Should().Be("Student Assistant");
        cf["designation"].Should().Be("Tech Lead");
        cf["place_of_birth"].Should().Be("Cagayan de Oro City");
        cf["legacy_case_number"].Should().Be("USTP-2025-001");
        cf["tin"].Should().Be("123-456-789");
        cf["philsys_id"].Should().Be("1234-5678-9012-3456");

        // Canonical intake fallback keys aligned with ClinicCustomFieldTemplatesCatalog.CanonicalIntakeFallbackKeys
        cf["primary_address_line"].Should().Be("CM Recto Ave");
        cf["primary_barangay"].Should().Be("Lapasan");
        cf["primary_city"].Should().Be("Cagayan de Oro");
        cf["primary_province"].Should().Be("Misamis Oriental");
        cf["emergency_contact_name"].Should().Be("Parent Name");
        cf["emergency_contact_phone"].Should().Be("09171234567");
        cf["emergency_contact_relationship"].Should().Be("Parent");

        // Secondary emergency contact keys omitted when not supplied
        cf.Should().NotContainKey("secondary_emergency_contact_name");
        cf.Should().NotContainKey("secondary_emergency_contact_relationship");
        cf.Should().NotContainKey("secondary_emergency_contact_phone");
        cf.Should().NotContainKey("secondary_emergency_contact_address");
    }

    [Theory]
    [InlineData("relative", "Relative")]
    [InlineData("RELATIVE", "Relative")]
    [InlineData("relatives", "Relative")]
    [InlineData("others", "Other")]
    [InlineData("OTHER", "Other")]
    [InlineData("other_specify", "Other")]
    [InlineData("parent", "Parent")]
    [InlineData("parents", "Parent")]
    [InlineData("Mother", "Parent")]
    [InlineData("father", "Parent")]
    [InlineData("spouse", "Spouse")]
    [InlineData("husband", "Spouse")]
    [InlineData("wife", "Spouse")]
    [InlineData("child", "Child")]
    [InlineData("children", "Child")]
    [InlineData("son", "Child")]
    [InlineData("daughter", "Child")]
    [InlineData("sibling", "Sibling")]
    [InlineData("siblings", "Sibling")]
    [InlineData("brother", "Sibling")]
    [InlineData("sister", "Sibling")]
    [InlineData("guardian", "Guardian")]
    [InlineData("legal_guardian", "Guardian")]
    [InlineData("friend", "Friend")]
    [InlineData("friends", "Friend")]
    [InlineData("workplace colleague", "Workplace Colleague")]
    [InlineData("workplace_colleague", "Workplace Colleague")]
    [InlineData("colleague", "Workplace Colleague")]
    [InlineData("co-worker", "Workplace Colleague")]
    [InlineData("coworker", "Workplace Colleague")]
    [InlineData("aunt", "Relative")]
    [InlineData("uncle", "Relative")]
    [InlineData("cousin", "Relative")]
    [InlineData("in-law", "Relative")]
    [InlineData("Landlord", "Other")]
    [InlineData(null, null)]
    [InlineData("", null)]
    [InlineData("   ", null)]
    public void NormalizeEmergencyContactRelationship_MapsV1VariantsToCanonicalV2SelectOptions(string? raw, string? expected)
    {
        SyncTransforms.NormalizeEmergencyContactRelationship(raw).Should().Be(expected);
    }

    [Fact]
    public void BuildClinicPatientCustomFields_MapsSecondaryEmergencyContactAndNormalizesRelationships()
    {
        var cf = SyncTransforms.BuildClinicPatientCustomFields(
            affiliation: "Student",
            studentId: null,
            lrn: null,
            studentLevel: null,
            collegeName: null,
            programName: null,
            yearLevel: null,
            employeeId: null,
            departmentName: null,
            officeName: null,
            position: null,
            designation: null,
            placeOfBirth: null,
            legacyCaseNumber: null,
            tin: null,
            philSysId: null,
            addressLine: null,
            barangay: null,
            city: null,
            province: null,
            emergencyContactName: "Jaycon M. Balingit",
            emergencyContactPhone: "09103139222",
            emergencyContactRelationship: "relative",
            v1AccountType: null,
            v1OnboardingStatus: null,
            v1Nickname: null,
            emergencyContactAddress: "Block 21 Lot 24, Phase 2, Bugo, Cagayan de Oro, Misamis Oriental, 9000",
            secondaryEmergencyContactName: "Rhea Mae Cabasag",
            secondaryEmergencyContactPhone: "09676172799",
            secondaryEmergencyContactRelationship: "others",
            secondaryEmergencyContactAddress: "Cugman, Cagayan de Oro, Misamis Oriental, 9000");

        cf["emergency_contact_name"].Should().Be("Jaycon M. Balingit");
        cf["emergency_contact_phone"].Should().Be("09103139222");
        cf["emergency_contact_relationship"].Should().Be("Relative");
        cf["emergency_contact_address"].Should().Be("Block 21 Lot 24, Phase 2, Bugo, Cagayan de Oro, Misamis Oriental, 9000");

        cf["secondary_emergency_contact_name"].Should().Be("Rhea Mae Cabasag");
        cf["secondary_emergency_contact_phone"].Should().Be("09676172799");
        cf["secondary_emergency_contact_relationship"].Should().Be("Other");
        cf["secondary_emergency_contact_address"].Should().Be("Cugman, Cagayan de Oro, Misamis Oriental, 9000");
    }

    [Theory]
    [InlineData("CEA", "College of Engineering and Architecture")]
    [InlineData("  cea  ", "College of Engineering and Architecture")]
    [InlineData("C.E.A.", "College of Engineering and Architecture")]
    [InlineData("College of Engineering & Architecture", "College of Engineering and Architecture")]
    [InlineData("CITC", "College of Information Technology and Computing")]
    [InlineData("CSM", "College of Science and Mathematics")]
    [InlineData("COT", "College of Technology")]
    [InlineData("CT", "College of Technology")]
    [InlineData("CSTE", "College of Science and Technology Education")]
    [InlineData("COM", "College of Medicine")]
    [InlineData("College of Computing", "College of Computing")]
    [InlineData(null, null)]
    [InlineData("   ", null)]
    public void NormalizeCollegeName_MapsV1AcronymsAndPreservesUnknownColleges(string? raw, string? expected)
    {
        SyncTransforms.NormalizeCollegeName(raw).Should().Be(expected);
    }

    [Theory]
    [InlineData("degree_program", "program")]
    [InlineData("DEGREE_PROGRAM", "program")]
    [InlineData("academic_program", "program")]
    [InlineData("degree_academic_program", "program")]
    [InlineData("college_faculty", "college")]
    [InlineData("program", "program")]
    [InlineData("custom_unrelated", "custom_unrelated")]
    public void ResolveCanonicalCustomFieldKey_MapsKnownV1Aliases(string raw, string expected)
    {
        SyncTransforms.ResolveCanonicalCustomFieldKey(raw).Should().Be(expected);
    }

    [Fact]
    public void ReconcilePatientCustomFieldsDictionary_FoldsAliasesAndNormalizesCollegeWithoutOverwritingCanonical()
    {
        // Case 1: legacy patient with CEA + degree_program only
        var legacy = new Dictionary<string, object?>
        {
            ["affiliation"] = "Student",
            ["college"] = "CEA",
            ["degree_program"] = "BS Civil Engineering",
            ["student_id"] = "2024-005020"
        };

        var reconciled = SyncTransforms.ReconcilePatientCustomFieldsDictionary(legacy, out var changed);
        changed.Should().BeTrue();
        reconciled["college"].Should().Be("College of Engineering and Architecture");
        reconciled["program"].Should().Be("BS Civil Engineering");
        reconciled.Should().NotContainKey("degree_program");
        reconciled["student_id"].Should().Be("2024-005020");

        // Re-running on reconciled payload is a no-op (idempotent)
        var secondPass = SyncTransforms.ReconcilePatientCustomFieldsDictionary(reconciled, out var changedSecond);
        changedSecond.Should().BeFalse();
        secondPass.Should().BeEquivalentTo(reconciled);

        // Case 2: existing canonical program is NEVER overwritten by stale degree_program
        var bothPresent = new Dictionary<string, object?>
        {
            ["college"] = "CITC",
            ["program"] = "BS Computer Science",
            ["degree_program"] = "Old Program"
        };
        var merged = SyncTransforms.ReconcilePatientCustomFieldsDictionary(bothPresent, out var mergedChanged);
        mergedChanged.Should().BeTrue();
        merged["college"].Should().Be("College of Information Technology and Computing");
        merged["program"].Should().Be("BS Computer Science");
        merged.Should().NotContainKey("degree_program");
    }

    [Fact]
    public void BuildProgramConditionalOptionsJson_NormalizesExistingKeysAndMergesDiscoveredPairsDeterministically()
    {
        const string legacyCondJson = """
            {"parentField":"college","mapping":{"CEA":["BS Geodetic Engineering"],"College of Engineering and Architecture":["BS Civil Engineering"]},"defaultOptions":[]}
            """;

        var discovered = new Dictionary<string, SortedSet<string>>(StringComparer.OrdinalIgnoreCase)
        {
            ["COM"] = new SortedSet<string>(StringComparer.OrdinalIgnoreCase) { "Doctor of Medicine" },
            ["CEA"] = new SortedSet<string>(StringComparer.OrdinalIgnoreCase) { "BS Electronics Engineering" }
        };

        var json = SyncTransforms.BuildProgramConditionalOptionsJson(legacyCondJson, discovered);
        using var doc = System.Text.Json.JsonDocument.Parse(json);
        var root = doc.RootElement;
        root.GetProperty("parentField").GetString().Should().Be("college");

        var mapping = root.GetProperty("mapping");
        mapping.TryGetProperty("CEA", out _).Should().BeFalse();
        mapping.TryGetProperty("COM", out _).Should().BeFalse();

        var ceaPrograms = mapping.GetProperty("College of Engineering and Architecture")
            .EnumerateArray().Select(e => e.GetString()).ToArray();
        ceaPrograms.Should().Contain("BS Civil Engineering");
        ceaPrograms.Should().Contain("BS Geodetic Engineering");
        ceaPrograms.Should().Contain("BS Electronics Engineering");

        var comPrograms = mapping.GetProperty("College of Medicine")
            .EnumerateArray().Select(e => e.GetString()).ToArray();
        comPrograms.Should().Equal("Doctor of Medicine");

        // Idempotent deterministic output
        SyncTransforms.BuildProgramConditionalOptionsJson(json, discovered).Should().Be(json);
    }

    [Fact]
    public void CanonicalHashAndChangedFields_ReturnsFieldNamesOnlyWithoutPhiValues()
    {
        var prev = new Dictionary<string, string?>
        {
            ["firstName"] = "Juan",
            ["contactNumber"] = "09170000001",
            ["dateOfBirth"] = null
        };
        var next = new Dictionary<string, string?>
        {
            ["firstName"] = "Juan",
            ["contactNumber"] = "09179999999",
            ["dateOfBirth"] = "2002-05-15"
        };

        var h1 = DeterministicUuid.ComputeCanonicalHash(prev);
        var h2 = DeterministicUuid.ComputeCanonicalHash(next);
        h1.Should().NotBe(h2);

        var changed = DeterministicUuid.ComputeChangedFieldNames(prev, next);
        changed.Should().BeEquivalentTo(new[] { "contactNumber", "dateOfBirth" });
    }

    [Fact]
    public void V1SyncMappingGuideCatalog_CoversAllThreeTracksAndParityEntitiesWithZeroVendorJargon()
    {
        var guide = V1SyncMappingGuideCatalog.Build();

        guide.Version.Should().NotBeNullOrWhiteSpace();
        guide.CoreProtections.Should().HaveCountGreaterThanOrEqualTo(5);
        guide.Tracks.Select(t => t.Track).Should().ContainInOrder(
            SyncTrack.Track1Clinic,
            SyncTrack.Track2Patient,
            SyncTrack.Track3Storage
        );

        var track1 = guide.Tracks.Single(t => t.Track == SyncTrack.Track1Clinic);
        var expectedTrack1Keys = new[]
        {
            "CustomFieldDefinitions",
            "Patients", "PatientAddresses", "PatientGuardians", "PatientAllergies",
            "PatientMedicalHistories", "PatientFamilyHistories", "PatientSocialHistories",
            "PatientReproductiveHistories", "NcdRiskAssessments", "PatientSurgicalHistories", "PatientImmunizations",
            "PatientPhilHealthMemberships", "PatientAlerts", "Appointments",
            "HistoricalQueueItems", "Consultations", "PatientVitals", "Prescriptions",
            "ClinicDispensingLogs", "DiagnosticLabOrders", "LabOrderItems",
            "MedicalCertificates", "RecordAttachments", "PatientPhysicalExams",
            "PatientHomeMedications"
        };
        track1.Entities.Select(e => e.Key).Should().Contain(expectedTrack1Keys);

        var track2 = guide.Tracks.Single(t => t.Track == SyncTrack.Track2Patient);
        var expectedTrack2Keys = new[]
        {
            "Patients", "PatientAddresses", "EmergencyContacts", "PatientAllergies",
            "PatientChronicConditions", "PatientPastIllnesses", "PatientFamilyHistories",
            "PatientSocialHistories", "PatientObstetricProfiles", "PatientNcdQuestionnaires", "PatientSurgicalHistories",
            "PatientDisabilities", "PatientImmunizationsSelf", "PatientMedications",
            "PatientGovernmentIds", "FileRecords (Incl. PRIVATE)", "ClinicMemberships",
            "BoundClinicAppointments", "BoundClinicConsultations", "VitalSigns",
            "PrescriptionDocuments", "Prescriptions", "MedicalCertificates",
            "LabRequestSlips", "VaccinationsAdministered"
        };
        track2.Entities.Select(e => e.Key).Should().Contain(expectedTrack2Keys);

        var track3 = guide.Tracks.Single(t => t.Track == SyncTrack.Track3Storage);
        track3.Entities.Should().HaveCount(4);

        var serialized = System.Text.Json.JsonSerializer.Serialize(guide);
        serialized.Should().NotContain("Azure Blob");
        serialized.Should().NotContain("ClinicEZ");
        serialized.Should().NotContain(".cez");
        serialized.Should().NotContain("https://");
        serialized.Should().NotContain("MasterSecret");
        System.Text.RegularExpressions.Regex.IsMatch(serialized, @"\b(R2|CMK|PMK|DEK)\b")
            .Should().BeFalse("Mapping guide copy must stay operator-friendly and avoid vendor/internal crypto acronyms.");

        foreach (var track in guide.Tracks)
        {
            track.Title.Should().NotBeNullOrWhiteSpace();
            track.TargetDatabase.Should().NotBeNullOrWhiteSpace();
            track.Overview.Should().NotBeNullOrWhiteSpace();
            track.GlobalRules.Should().NotBeEmpty();
            track.Entities.Should().NotBeEmpty();

            foreach (var entity in track.Entities)
            {
                entity.Key.Should().NotBeNullOrWhiteSpace();
                entity.DisplayName.Should().NotBeNullOrWhiteSpace();
                entity.Category.Should().NotBeNullOrWhiteSpace();
                entity.V1SourceTables.Should().NotBeNullOrWhiteSpace();
                entity.V2TargetTable.Should().NotBeNullOrWhiteSpace();
                entity.Summary.Should().NotBeNullOrWhiteSpace();
                entity.Rules.Should().NotBeEmpty();
                entity.Columns.Should().NotBeEmpty();
            }
        }
    }

    [Theory]
    [InlineData("Y", true)]
    [InlineData("yes", true)]
    [InlineData("TRUE", true)]
    [InlineData("1", true)]
    [InlineData("N", false)]
    [InlineData("no", false)]
    [InlineData("false", false)]
    [InlineData("0", false)]
    [InlineData("X", null)]
    [InlineData("", null)]
    [InlineData(null, null)]
    public void ParseYnBool_NormalizesV1QuestionnaireValues(string? raw, bool? expected)
    {
        SyncTransforms.ParseYnBool(raw).Should().Be(expected);
    }

    [Theory]
    [InlineData("yes", "Y")]
    [InlineData("NO", "N")]
    [InlineData("Do not know", "X")]
    [InlineData("x", "X")]
    [InlineData("unknown", "X")]
    [InlineData("", null)]
    [InlineData(null, null)]
    public void NormalizeNcdYnx_NormalizesPhilHealthCodes(string? raw, string? expected)
    {
        SyncTransforms.NormalizeNcdYnx(raw).Should().Be(expected);
    }

    [Theory]
    [InlineData("A", false, false, false, false, "BandA", "A", 5.0)]
    [InlineData("b", false, false, false, false, "BandB", "B", 15.0)]
    [InlineData("C", false, false, false, false, "BandC", "C", 25.0)]
    [InlineData("D", false, false, false, false, "BandD", "D", 35.0)]
    [InlineData("E", false, false, false, false, "BandE", "E", 45.0)]
    [InlineData(null, true, false, false, false, "BandD", "D", 34.0)]
    [InlineData(null, false, false, true, false, "BandE", "E", 40.0)]
    [InlineData(null, false, false, false, false, "BandA", null, null)]
    public void MapNcdRiskBand_MapsV1Q17AndCriticalFlagsAccurately(
        string? q17, bool severeChest, bool neuro, bool angina, bool stroke,
        string expectedBand, string? expectedCode, double? expectedScore)
    {
        var (band, code, score) = SyncTransforms.MapNcdRiskBand(q17, severeChest, neuro, angina, stroke);
        band.Should().Be(expectedBand);
        code.Should().Be(expectedCode);
        score.Should().Be(expectedScore.HasValue ? (decimal)expectedScore.Value : null);
    }

    [Theory]
    [InlineData("POST", true)]
    [InlineData("post-menopausal", true)]
    [InlineData("PRE", false)]
    [InlineData("PERI", false)]
    [InlineData("NONE", false)]
    [InlineData(null, false)]
    public void MapIsMenopausal_MapsV1MenopauseStatus(string? raw, bool expected)
    {
        SyncTransforms.MapIsMenopausal(raw).Should().Be(expected);
    }

    [Theory]
    [InlineData("VAGINAL", "Normal Spontaneous Vaginal")]
    [InlineData("NSD", "Normal Spontaneous Vaginal")]
    [InlineData("CESAREAN", "Cesarean")]
    [InlineData("CSD", "Cesarean")]
    [InlineData("MIXED", "Both Normal and Cesarean")]
    [InlineData("Both Normal and Cesarean", "Both Normal and Cesarean")]
    [InlineData("NONE", "NotApplicable")]
    [InlineData("Water Birth", "Water Birth")]
    [InlineData(null, null)]
    public void MapDeliveryType_MapsV1EnumsToV2Options(string? raw, string? expected)
    {
        SyncTransforms.MapDeliveryType(raw).Should().Be(expected);
    }

    [Theory]
    [InlineData("Pill", "Oral Contraceptives")]
    [InlineData("PILLS", "Oral Contraceptives")]
    [InlineData("POP", "Progestin-Only Pills")]
    [InlineData("INJECTABLE", "Injectable Depo")]
    [InlineData("IUD", "IUD")]
    [InlineData("IMPLANT", "Subdermal Implant")]
    [InlineData("CONDOM", "Male Condom")]
    [InlineData("BTL", "Bilateral Tubal Ligation")]
    [InlineData("VASECTOMY", "Vasectomy")]
    [InlineData("NFP", "Natural Family Planning")]
    [InlineData("LAM", "Lactational Amenorrhea")]
    [InlineData("NONE", null)]
    [InlineData("No method", null)]
    [InlineData("OTHERS", "Other")]
    [InlineData("Custom Herbal Method", "Custom Herbal Method")]
    [InlineData(null, null)]
    public void MapContraceptiveMethod_MapsV1BirthControlMethodsToV2Options(string? raw, string? expected)
    {
        SyncTransforms.MapContraceptiveMethod(raw).Should().Be(expected);
    }

    [Fact]
    public void BuildPatientAppointmentRawJson_PopulatesProviderSnapshotThatResolvesToDoctorName()
    {
        var appointmentId = Guid.Parse("aaaaaaaa-1111-2222-3333-444444444444");
        var clinicId = Guid.Parse("bbbbbbbb-1111-2222-3333-444444444444");
        var v1SyntheticProviderId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, "v1_hp:701");
        var scheduledAt = new DateTimeOffset(2026, 3, 1, 1, 0, 0, TimeSpan.Zero);

        var rawJson = Track2PatientSyncEngine.BuildPatientAppointmentRawJson(
            appointmentId,
            clinicId,
            "Clinic 101 Main",
            v1SyntheticProviderId,
            "Dr. ClinicianOne MD",
            "Primary Care",
            scheduledAt,
            30,
            "Completed",
            "Legacy Case #: CASE-801",
            "Annual Check",
            "Cough");

        var snapshot = AppointmentProviderResolver.TryDeserializeSnapshot(rawJson);
        snapshot.Should().NotBeNull();
        snapshot!.Provider.Id.Should().Be(v1SyntheticProviderId.ToString("D"));
        snapshot.Provider.Name.Should().Be("Dr. ClinicianOne MD");

        // Even when clinicProviders is empty or contains unrelated V2 StaffMember IDs,
        // patient-api resolves the migrated appointment's doctor name from raw_json instead of "Attending Physician".
        var unrelatedProviders = new[]
        {
            new ClinicHealthcareProvider { Id = Guid.NewGuid(), ClinicId = clinicId, Name = "Dr. Other V2 Doctor" }
        };
        var resolvedFromEmpty = AppointmentProviderResolver.ResolveProviderSnapshot(
            v1SyntheticProviderId, AppointmentStatus.Completed, [], snapshot);
        var resolvedFromUnrelated = AppointmentProviderResolver.ResolveProviderSnapshot(
            v1SyntheticProviderId, AppointmentStatus.Completed, unrelatedProviders, snapshot);

        resolvedFromEmpty.Name.Should().Be("Dr. ClinicianOne MD");
        resolvedFromUnrelated.Name.Should().Be("Dr. ClinicianOne MD");
    }

    [Fact]
    public void BuildPatientAppointmentRawJson_ReturnsEmptyObjectWhenProviderNameMissing()
    {
        var rawJson = Track2PatientSyncEngine.BuildPatientAppointmentRawJson(
            Guid.NewGuid(),
            Guid.NewGuid(),
            "Clinic 101 Main",
            Guid.Empty,
            null,
            "Primary Care",
            DateTimeOffset.UtcNow,
            30,
            "Confirmed",
            null,
            "Checkup",
            null);

        rawJson.Should().Be("{}");
    }

    [Theory]
    [InlineData("""{"Provider":{"Id":"11111111-1111-1111-1111-111111111111","Name":"Dr. ClinicianOne MD"}}""", "Dr. ClinicianOne MD")]
    [InlineData("""{"provider":{"id":"11111111-1111-1111-1111-111111111111","name":"Dr. Jose Rizal"}}""", "Dr. Jose Rizal")]
    [InlineData("""{"providerName":"Dr. Legacy Name"}""", "Dr. Legacy Name")]
    [InlineData("{}", null)]
    [InlineData("", null)]
    [InlineData("not-json", null)]
    public void ExtractAppointmentProviderNameFromRawJson_ExtractsNestedOrLegacyNameSafely(
        string rawJson, string? expected)
    {
        Track2PatientSyncEngine.ExtractAppointmentProviderNameFromRawJson(rawJson).Should().Be(expected);
    }

    [Theory]
    [InlineData("50 mg", null, null, null, 255, "50 mg As directed")]
    [InlineData(null, null, null, null, 255, "As directed")]
    [InlineData("500mg", "q6h PRN", "For fever", null, 255, "500mg q6h PRN For fever")]
    [InlineData("50 mg", "BID", null, "Take with meals", 100, "50 mg BID Take with meals")]
    [InlineData("50 mg", null, null, null, 10, "50 mg As d")]
    public void BuildPrescriptionSig_ComposesDosageFrequencyNotesWithSafeFallbackAndMaxLength(
        string? dosage, string? frequency, string? notes, string? rxRemarks, int maxLength, string expected)
    {
        SyncTransforms.BuildPrescriptionSig(dosage, frequency, notes, rxRemarks, maxLength).Should().Be(expected);
    }

    [Fact]
    public void BuildFallbackPrescriptionNumber_IsDeterministicWithoutV1Suffix()
    {
        var issuedAt = new DateTimeOffset(2026, 9, 9, 8, 0, 0, TimeSpan.Zero);
        var consultId = Guid.Parse("abcdef12-1111-2222-3333-444444444444");

        var num = SyncTransforms.BuildFallbackPrescriptionNumber(issuedAt, consultId);
        num.Should().Be("RX-20260909-ABCDEF");
        num.Should().NotContain("-V1-");
    }
}
