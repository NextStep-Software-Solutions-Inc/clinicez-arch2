using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.V1Sync.Api.Data;
using ClinicEz.V1Sync.Api.Models;
using Npgsql;
using NpgsqlTypes;

namespace ClinicEz.V1Sync.Api.Services.ConflictDiff;

/// <summary>
/// Atomically executes per-parameter (field-level) partial merges from Classic (v1) into Clinic EZ (v2)
/// across all 9 mapped <see cref="IConflictDiffInspector"/> entities, while enforcing Deletion Shield,
/// binding freeze checks, optimistic-concurrency hash validation (409), allowlisted column mapping,
/// encrypted-avatar preservation, <c>sync_row_hashes</c>/<c>sync_field_history</c> reconciliation, and
/// Zero-PHI <c>CONFLICT_RESOLVED_MERGED</c> audit logging.
///
/// One-Way Sync Guarantee: V1 is strictly read-only; this service NEVER writes to V1.
/// </summary>
public sealed class ConflictMergeService
{
    private enum MergeColumnKind
    {
        Text,
        DateOnly,
        Int32,
        Decimal,
        Boolean,
        Jsonb
    }

    private sealed record MergeColumnMapping(
        string DbColumnSql,
        MergeColumnKind Kind,
        bool IsRequiredText = false,
        bool IsNonNullableInt = false,
        bool IsNonNullableBool = false
    );

    private sealed record EntityMergeConfig(
        string TableSql,
        string IdColumnSql,
        string UpdatedAtColumnSql,
        string UpdatedByColumnSql,
        IReadOnlyDictionary<string, MergeColumnMapping> Columns,
        string? AvatarFieldName = null
    );

    private static readonly EntityMergeConfig Track2PatientAccountConfig = new(
        TableSql: "public.patients",
        IdColumnSql: "id",
        UpdatedAtColumnSql: "updated_at",
        UpdatedByColumnSql: "updated_by",
        AvatarFieldName: "avatar_url",
        Columns: new Dictionary<string, MergeColumnMapping>(StringComparer.Ordinal)
        {
            ["first_name"] = new("first_name", MergeColumnKind.Text, IsRequiredText: true),
            ["middle_name"] = new("middle_name", MergeColumnKind.Text),
            ["last_name"] = new("last_name", MergeColumnKind.Text, IsRequiredText: true),
            ["suffix"] = new("suffix", MergeColumnKind.Text),
            ["sex"] = new("sex", MergeColumnKind.Text),
            ["date_of_birth"] = new("date_of_birth", MergeColumnKind.DateOnly),
            ["place_of_birth"] = new("place_of_birth", MergeColumnKind.Text),
            ["civil_status"] = new("civil_status", MergeColumnKind.Text),
            ["blood_type"] = new("blood_type", MergeColumnKind.Text),
            ["nationality"] = new("nationality", MergeColumnKind.Text),
            ["religion"] = new("religion", MergeColumnKind.Text),
            ["mobile"] = new("mobile", MergeColumnKind.Text),
            ["alt_phone"] = new("alt_phone", MergeColumnKind.Text),
            ["email"] = new("email", MergeColumnKind.Text),
            ["avatar_url"] = new("avatar_url", MergeColumnKind.Text),
        });

    private static readonly EntityMergeConfig Track2SocialHistoryConfig = new(
        TableSql: "public.patient_social_histories",
        IdColumnSql: "id",
        UpdatedAtColumnSql: "updated_at",
        UpdatedByColumnSql: "updated_by",
        Columns: new Dictionary<string, MergeColumnMapping>(StringComparer.Ordinal)
        {
            ["smoking_status"] = new("smoking_status", MergeColumnKind.Text),
            ["pack_years"] = new("pack_years", MergeColumnKind.Decimal),
            ["alcohol_use"] = new("alcohol_use", MergeColumnKind.Text),
            ["uses_substances"] = new("uses_substances", MergeColumnKind.Boolean, IsNonNullableBool: true),
            ["is_sexually_active"] = new("is_sexually_active", MergeColumnKind.Boolean),
        });

    private static readonly EntityMergeConfig Track2ObstetricProfileConfig = new(
        TableSql: "public.patient_obstetric_profiles",
        IdColumnSql: "id",
        UpdatedAtColumnSql: "updated_at",
        UpdatedByColumnSql: "updated_by",
        Columns: new Dictionary<string, MergeColumnMapping>(StringComparer.Ordinal)
        {
            ["gravida"] = new("gravida", MergeColumnKind.Int32),
            ["para"] = new("para", MergeColumnKind.Int32),
            ["abortus_count"] = new("abortus_count", MergeColumnKind.Int32),
            ["living_children"] = new("living_children", MergeColumnKind.Int32),
            ["last_menstrual_period"] = new("last_menstrual_period", MergeColumnKind.DateOnly),
            ["menstrual_cycle_length_days"] = new("menstrual_cycle_length_days", MergeColumnKind.Int32),
            ["notes"] = new("notes", MergeColumnKind.Text),
        });

    private static readonly EntityMergeConfig Track2NcdConfig = new(
        TableSql: "public.patient_ncd_questionnaires",
        IdColumnSql: "id",
        UpdatedAtColumnSql: "updated_at",
        UpdatedByColumnSql: "updated_by",
        Columns: new Dictionary<string, MergeColumnMapping>(StringComparer.Ordinal)
        {
            ["qid1yn"] = new("qid1yn", MergeColumnKind.Text),
            ["qid2yn"] = new("qid2yn", MergeColumnKind.Text),
            ["qid3yn"] = new("qid3yn", MergeColumnKind.Text),
            ["qid4yn"] = new("qid4yn", MergeColumnKind.Text),
            ["qid5ynx"] = new("qid5ynx", MergeColumnKind.Text),
            ["qid6yn"] = new("qid6yn", MergeColumnKind.Text),
            ["qid7yn"] = new("qid7yn", MergeColumnKind.Text),
            ["qid8yn"] = new("qid8yn", MergeColumnKind.Text),
            ["qid9yn"] = new("qid9yn", MergeColumnKind.Text),
            ["qid10yn"] = new("qid10yn", MergeColumnKind.Text),
            ["qid11yn"] = new("qid11yn", MergeColumnKind.Text),
            ["qid12yn"] = new("qid12yn", MergeColumnKind.Text),
            ["qid13yn"] = new("qid13yn", MergeColumnKind.Text),
            ["qid14yn"] = new("qid14yn", MergeColumnKind.Text),
            ["qid15yn"] = new("qid15yn", MergeColumnKind.Text),
            ["qid16yn"] = new("qid16yn", MergeColumnKind.Text),
            ["qid17abcde"] = new("qid17abcde", MergeColumnKind.Text),
            ["qid18yn"] = new("qid18yn", MergeColumnKind.Text),
            ["qid19yn"] = new("qid19yn", MergeColumnKind.Text),
            ["qid19fbs_mgdl"] = new("qid19fbs_mgdl", MergeColumnKind.Decimal),
            ["qid19fbs_mmol"] = new("qid19fbs_mmol", MergeColumnKind.Decimal),
            ["qid19fbs_date"] = new("qid19fbs_date", MergeColumnKind.DateOnly),
            ["qid20yn"] = new("qid20yn", MergeColumnKind.Text),
            ["qid20chole_val"] = new("qid20chole_val", MergeColumnKind.Decimal),
            ["qid20chole_date"] = new("qid20chole_date", MergeColumnKind.DateOnly),
            ["qid21yn"] = new("qid21yn", MergeColumnKind.Text),
            ["qid21keton_val"] = new("qid21keton_val", MergeColumnKind.Decimal),
            ["qid21keton_date"] = new("qid21keton_date", MergeColumnKind.DateOnly),
            ["qid22yn"] = new("qid22yn", MergeColumnKind.Text),
            ["qid22protein_val"] = new("qid22protein_val", MergeColumnKind.Decimal),
            ["qid22protein_date"] = new("qid22protein_date", MergeColumnKind.DateOnly),
            ["qid23yn"] = new("qid23yn", MergeColumnKind.Text),
            ["qid24yn"] = new("qid24yn", MergeColumnKind.Text),
        });

    private static readonly EntityMergeConfig Track1PatientConfig = new(
        TableSql: "public.\"Patients\"",
        IdColumnSql: "\"Id\"",
        UpdatedAtColumnSql: "\"UpdatedAt\"",
        UpdatedByColumnSql: "\"UpdatedBy\"",
        AvatarFieldName: "avatarUrl",
        Columns: new Dictionary<string, MergeColumnMapping>(StringComparer.Ordinal)
        {
            ["firstName"] = new("\"FirstName\"", MergeColumnKind.Text, IsRequiredText: true),
            ["lastName"] = new("\"LastName\"", MergeColumnKind.Text, IsRequiredText: true),
            ["middleName"] = new("\"MiddleName\"", MergeColumnKind.Text),
            ["suffix"] = new("\"Suffix\"", MergeColumnKind.Text),
            ["dateOfBirth"] = new("\"DateOfBirth\"", MergeColumnKind.DateOnly),
            ["sex"] = new("\"Sex\"", MergeColumnKind.Text, IsRequiredText: true),
            ["civilStatus"] = new("\"CivilStatus\"", MergeColumnKind.Text),
            ["bloodType"] = new("\"BloodType\"", MergeColumnKind.Text),
            ["contactNumber"] = new("\"ContactNumber\"", MergeColumnKind.Text, IsRequiredText: true),
            ["landlineNumber"] = new("\"LandlineNumber\"", MergeColumnKind.Text),
            ["email"] = new("\"Email\"", MergeColumnKind.Text),
            ["occupation"] = new("\"Occupation\"", MergeColumnKind.Text),
            ["nationality"] = new("\"Nationality\"", MergeColumnKind.Text),
            ["religion"] = new("\"Religion\"", MergeColumnKind.Text),
            ["preferredName"] = new("\"PreferredName\"", MergeColumnKind.Text),
            ["philHealthNumber"] = new("\"PhilHealthNumber\"", MergeColumnKind.Text),
            ["emergencyContactName"] = new("\"EmergencyContactName\"", MergeColumnKind.Text),
            ["emergencyContactNumber"] = new("\"EmergencyContactNumber\"", MergeColumnKind.Text),
            ["emergencyContactRelationship"] = new("\"EmergencyContactRelationship\"", MergeColumnKind.Text),
            ["verificationStatus"] = new("\"VerificationStatus\"", MergeColumnKind.Text, IsRequiredText: true),
            ["customFields"] = new("\"CustomFields\"", MergeColumnKind.Jsonb),
            ["avatarUrl"] = new("\"AvatarUrl\"", MergeColumnKind.Text),
        });

    private static readonly EntityMergeConfig Track1SocialHistoryConfig = new(
        TableSql: "public.\"PatientSocialHistories\"",
        IdColumnSql: "\"Id\"",
        UpdatedAtColumnSql: "\"UpdatedAt\"",
        UpdatedByColumnSql: "\"UpdatedBy\"",
        Columns: new Dictionary<string, MergeColumnMapping>(StringComparer.Ordinal)
        {
            ["isSmoker"] = new("\"IsSmoker\"", MergeColumnKind.Boolean, IsNonNullableBool: true),
            ["smokingStatus"] = new("\"SmokingStatus\"", MergeColumnKind.Text),
            ["isAlcoholDrinker"] = new("\"IsAlcoholDrinker\"", MergeColumnKind.Boolean, IsNonNullableBool: true),
            ["alcoholStatus"] = new("\"AlcoholStatus\"", MergeColumnKind.Text),
            ["usesIllicitDrugs"] = new("\"UsesIllicitDrugs\"", MergeColumnKind.Boolean, IsNonNullableBool: true),
            ["isSexuallyActive"] = new("\"IsSexuallyActive\"", MergeColumnKind.Boolean, IsNonNullableBool: true),
        });

    private static readonly EntityMergeConfig Track1ReproductiveHistoryConfig = new(
        TableSql: "public.\"PatientReproductiveHistories\"",
        IdColumnSql: "\"Id\"",
        UpdatedAtColumnSql: "\"UpdatedAt\"",
        UpdatedByColumnSql: "\"UpdatedBy\"",
        Columns: new Dictionary<string, MergeColumnMapping>(StringComparer.Ordinal)
        {
            ["isApplicable"] = new("\"IsApplicable\"", MergeColumnKind.Boolean, IsNonNullableBool: true),
            ["menarcheAge"] = new("\"MenarcheAge\"", MergeColumnKind.Int32),
            ["lastMenstrualPeriod"] = new("\"LastMenstrualPeriod\"", MergeColumnKind.DateOnly),
            ["menopauseAge"] = new("\"MenopauseAge\"", MergeColumnKind.Int32),
            ["isMenopausal"] = new("\"IsMenopausal\"", MergeColumnKind.Boolean, IsNonNullableBool: true),
            ["coitarcheAge"] = new("\"CoitarcheAge\"", MergeColumnKind.Int32),
            ["contraceptiveMethod"] = new("\"ContraceptiveMethod\"", MergeColumnKind.Text),
            ["periodDurationDays"] = new("\"PeriodDurationDays\"", MergeColumnKind.Int32),
            ["cycleIntervalDays"] = new("\"CycleIntervalDays\"", MergeColumnKind.Int32),
            ["padsPerDay"] = new("\"PadsPerDay\"", MergeColumnKind.Int32),
            ["gravidity"] = new("\"Gravidity\"", MergeColumnKind.Int32, IsNonNullableInt: true),
            ["parity"] = new("\"Parity\"", MergeColumnKind.Int32, IsNonNullableInt: true),
            ["termBirths"] = new("\"TermBirths\"", MergeColumnKind.Int32, IsNonNullableInt: true),
            ["pretermBirths"] = new("\"PretermBirths\"", MergeColumnKind.Int32, IsNonNullableInt: true),
            ["abortions"] = new("\"Abortions\"", MergeColumnKind.Int32, IsNonNullableInt: true),
            ["livingChildren"] = new("\"LivingChildren\"", MergeColumnKind.Int32, IsNonNullableInt: true),
            ["deliveryType"] = new("\"DeliveryType\"", MergeColumnKind.Text),
            ["hadPreEclampsiaHypertension"] = new("\"HadPreEclampsiaHypertension\"", MergeColumnKind.Boolean, IsNonNullableBool: true),
            ["receivedFamilyPlanningCounseling"] = new("\"ReceivedFamilyPlanningCounseling\"", MergeColumnKind.Boolean, IsNonNullableBool: true),
        });

    private static readonly EntityMergeConfig Track1NcdConfig = new(
        TableSql: "public.\"NcdRiskAssessments\"",
        IdColumnSql: "\"Id\"",
        UpdatedAtColumnSql: "\"UpdatedAt\"",
        UpdatedByColumnSql: "\"UpdatedBy\"",
        Columns: new Dictionary<string, MergeColumnMapping>(StringComparer.Ordinal)
        {
            ["eatsProcessedFoodWeekly"] = new("\"EatsProcessedFoodWeekly\"", MergeColumnKind.Boolean),
            ["threeServingsVegetablesDaily"] = new("\"ThreeServingsVegetablesDaily\"", MergeColumnKind.Boolean),
            ["twoToThreeServingsFruitDaily"] = new("\"TwoToThreeServingsFruitDaily\"", MergeColumnKind.Boolean),
            ["physicalActivityAtLeast150MinsWeekly"] = new("\"PhysicalActivityAtLeast150MinsWeekly\"", MergeColumnKind.Boolean),
            ["diagnosedDiabetes"] = new("\"DiagnosedDiabetes\"", MergeColumnKind.Text),
            ["hasPolyphagia"] = new("\"HasPolyphagia\"", MergeColumnKind.Boolean),
            ["hasPolydipsia"] = new("\"HasPolydipsia\"", MergeColumnKind.Boolean),
            ["hasPolyuria"] = new("\"HasPolyuria\"", MergeColumnKind.Boolean),
            ["diabetesMedicationStatus"] = new("\"DiabetesMedicationStatus\"", MergeColumnKind.Text),
            ["hasRaisedBloodGlucose"] = new("\"HasRaisedBloodGlucose\"", MergeColumnKind.Boolean),
            ["fastingBloodSugarMgDl"] = new("\"FastingBloodSugarMgDl\"", MergeColumnKind.Decimal),
            ["fastingBloodSugarMmolL"] = new("\"FastingBloodSugarMmolL\"", MergeColumnKind.Decimal),
            ["fastingBloodSugarDate"] = new("\"FastingBloodSugarDate\"", MergeColumnKind.DateOnly),
            ["hasChestPain"] = new("\"HasChestPain\"", MergeColumnKind.Boolean),
            ["painInCenterOfChestOrLeftArm"] = new("\"PainInCenterOfChestOrLeftArm\"", MergeColumnKind.Boolean),
            ["painWhenWalkingUphill"] = new("\"PainWhenWalkingUphill\"", MergeColumnKind.Boolean),
            ["slowsDownWhenPainOccurs"] = new("\"SlowsDownWhenPainOccurs\"", MergeColumnKind.Boolean),
            ["painRelievedByNitrates"] = new("\"PainRelievedByNitrates\"", MergeColumnKind.Boolean),
            ["painRelievedWithin10Mins"] = new("\"PainRelievedWithin10Mins\"", MergeColumnKind.Boolean),
            ["painRelievedWithin10MinsOrNitrates"] = new("\"PainRelievedWithin10MinsOrNitrates\"", MergeColumnKind.Boolean),
            ["severeChestPainOver30Mins"] = new("\"SevereChestPainOver30Mins\"", MergeColumnKind.Boolean),
            ["transientNeurologicalDeficits"] = new("\"TransientNeurologicalDeficits\"", MergeColumnKind.Boolean),
            ["hasRaisedBloodLipids"] = new("\"HasRaisedBloodLipids\"", MergeColumnKind.Boolean),
            ["totalCholesterolMgDl"] = new("\"TotalCholesterolMgDl\"", MergeColumnKind.Decimal),
            ["totalCholesterolDate"] = new("\"TotalCholesterolDate\"", MergeColumnKind.DateOnly),
            ["hasHistoryAnginaHeartAttack"] = new("\"HasHistoryAnginaHeartAttack\"", MergeColumnKind.Boolean),
            ["hasHistoryStrokeOrTia"] = new("\"HasHistoryStrokeOrTia\"", MergeColumnKind.Boolean),
            ["urineKetonesPresent"] = new("\"UrineKetonesPresent\"", MergeColumnKind.Boolean),
            ["urineKetonesValue"] = new("\"UrineKetonesValue\"", MergeColumnKind.Text),
            ["urineKetonesDate"] = new("\"UrineKetonesDate\"", MergeColumnKind.DateOnly),
            ["urineProteinPresent"] = new("\"UrineProteinPresent\"", MergeColumnKind.Boolean),
            ["urineProteinValue"] = new("\"UrineProteinValue\"", MergeColumnKind.Text),
            ["urineProteinDate"] = new("\"UrineProteinDate\"", MergeColumnKind.DateOnly),
            ["riskBand"] = new("\"RiskBand\"", MergeColumnKind.Text, IsRequiredText: true),
            ["cvdRiskLevelCode"] = new("\"CvdRiskLevelCode\"", MergeColumnKind.Text),
            ["calculatedRiskScorePercent"] = new("\"CalculatedRiskScorePercent\"", MergeColumnKind.Decimal),
        });

    private static readonly EntityMergeConfig Track1PatientVitalsConfig = new(
        TableSql: "public.\"PatientVitals\"",
        IdColumnSql: "\"Id\"",
        UpdatedAtColumnSql: "\"UpdatedAt\"",
        UpdatedByColumnSql: "\"UpdatedBy\"",
        Columns: new Dictionary<string, MergeColumnMapping>(StringComparer.Ordinal)
        {
            ["systolicBp"] = new("\"SystolicBp\"", MergeColumnKind.Int32),
            ["diastolicBp"] = new("\"DiastolicBp\"", MergeColumnKind.Int32),
            ["heartRateBpm"] = new("\"HeartRateBpm\"", MergeColumnKind.Int32),
            ["respiratoryRateBreathsPerMin"] = new("\"RespiratoryRateBreathsPerMin\"", MergeColumnKind.Int32),
            ["temperatureCelsius"] = new("\"TemperatureCelsius\"", MergeColumnKind.Decimal),
            ["oxygenSaturationPercent"] = new("\"OxygenSaturationPercent\"", MergeColumnKind.Decimal),
            ["heightCm"] = new("\"HeightCm\"", MergeColumnKind.Decimal),
            ["weightKg"] = new("\"WeightKg\"", MergeColumnKind.Decimal),
            ["bmi"] = new("\"Bmi\"", MergeColumnKind.Decimal),
            ["notes"] = new("\"Notes\"", MergeColumnKind.Text),
            ["preAssessmentNotes"] = new("\"PreAssessmentNotes\"", MergeColumnKind.Text),
            ["preAssessmentRemarks"] = new("\"PreAssessmentRemarks\"", MergeColumnKind.Text),
            ["homeInstructions"] = new("\"HomeInstructions\"", MergeColumnKind.Text),
            ["rosCategory"] = new("\"RosCategory\"", MergeColumnKind.Text),
        });

    private readonly SyncConnectionFactory _connections;
    private readonly SyncLedgerRepository _ledger;
    private readonly ConflictDiffService _diffService;

    public ConflictMergeService(
        SyncConnectionFactory connections,
        SyncLedgerRepository ledger,
        ConflictDiffService diffService)
    {
        _connections = connections;
        _ledger = ledger;
        _diffService = diffService;
    }

    private static bool TryGetMergeConfig(string track, string entityType, out EntityMergeConfig? config)
    {
        var normEntity = ConflictDiffService.NormalizeEntityType(entityType);
        config = (track.Trim().ToUpperInvariant(), normEntity) switch
        {
            (SyncTrack.Track2Patient, "PatientAccount") => Track2PatientAccountConfig,
            (SyncTrack.Track2Patient, "PatientSocialHistory") => Track2SocialHistoryConfig,
            (SyncTrack.Track2Patient, "PatientObstetricProfile") => Track2ObstetricProfileConfig,
            (SyncTrack.Track2Patient, "PatientNcdQuestionnaire") => Track2NcdConfig,
            (SyncTrack.Track1Clinic, "Patient") => Track1PatientConfig,
            (SyncTrack.Track1Clinic, "PatientSocialHistory") => Track1SocialHistoryConfig,
            (SyncTrack.Track1Clinic, "PatientReproductiveHistory") => Track1ReproductiveHistoryConfig,
            (SyncTrack.Track1Clinic, "NcdRiskAssessment") => Track1NcdConfig,
            (SyncTrack.Track1Clinic, "PatientVitals") => Track1PatientVitalsConfig,
            _ => null
        };
        return config is not null;
    }

    public async Task<ResolveConflictResponse?> MergeConflictFieldsAsync(
        SyncBinding binding,
        ConflictHashMetadata meta,
        ResolveConflictRequest request,
        string actor,
        CancellationToken ct)
    {
        var conflict = meta.Conflict;
        if (!string.Equals(conflict.Status, SyncConflictStatus.Open, StringComparison.Ordinal))
        {
            throw new InvalidOperationException(
                $"Conflict '{conflict.Id}' is already resolved ({conflict.Status}).");
        }

        if (string.Equals(conflict.ConflictType, SyncConflictType.V1SoftDeletedShielded, StringComparison.Ordinal))
        {
            throw new InvalidOperationException(
                "Cannot MERGE_FIELDS on a Deletion Shield conflict; v2 clinical records are medico-legally protected.");
        }

        if (binding.IsFrozen)
        {
            throw new InvalidOperationException(
                $"Binding '{binding.Name}' is manually frozen (decommissioned). Unfreeze explicitly before applying field merges.");
        }

        var hasFieldDecisions = request.FieldDecisions is { Count: > 0 };
        var hasSubFieldDecisions = request.SubFieldDecisions is { Count: > 0 };
        if (!hasFieldDecisions && !hasSubFieldDecisions)
        {
            throw new ArgumentException(
                "MERGE_FIELDS requires at least one entry in fieldDecisions or subFieldDecisions.");
        }

        if (!_diffService.TryGetInspector(binding.Track, conflict.EntityType, out var inspector) ||
            inspector is null ||
            !TryGetMergeConfig(binding.Track, conflict.EntityType, out var mergeConfig) ||
            mergeConfig is null)
        {
            throw new ArgumentException(
                $"Per-field merge is not supported for entity '{conflict.EntityType}' on track '{binding.Track}'.");
        }

        var supportsCustomFieldSubKeys =
            string.Equals(binding.Track, SyncTrack.Track1Clinic, StringComparison.OrdinalIgnoreCase) &&
            string.Equals(ConflictDiffService.NormalizeEntityType(conflict.EntityType), "Patient", StringComparison.Ordinal);

        if (hasSubFieldDecisions && !supportsCustomFieldSubKeys)
        {
            throw new ArgumentException(
                "subFieldDecisions is only supported for Track 1 Patient customFields.");
        }

        await using var v1 = await _connections.OpenV1SourceAsync(ct);
        await using var v2 = await OpenTargetDbAsync(binding.Track, ct);

        var snapshot = await inspector.LoadSnapshotAsync(binding, conflict, v1, v2, ct);

        var currentV1Hash = snapshot.V1CanonicalFields is not null
            ? DeterministicUuid.ComputeCanonicalHash(snapshot.V1CanonicalFields)
            : null;
        var currentV2Hash = snapshot.V2CanonicalFields is not null
            ? DeterministicUuid.ComputeCanonicalHash(snapshot.V2CanonicalFields)
            : null;

        // Optimistic-concurrency stale-hash check (409 Conflict)
        if (!string.IsNullOrWhiteSpace(request.ExpectedV1Hash) &&
            !string.Equals(request.ExpectedV1Hash.Trim(), currentV1Hash, StringComparison.Ordinal))
        {
            throw new InvalidOperationException(
                "Classic (v1) record changed while reviewing this conflict. Reload the diff before applying a field merge.");
        }

        if (!string.IsNullOrWhiteSpace(request.ExpectedV2Hash) &&
            !string.Equals(request.ExpectedV2Hash.Trim(), currentV2Hash, StringComparison.Ordinal))
        {
            throw new InvalidOperationException(
                "Clinic EZ v2 record changed while reviewing this conflict. Reload the diff before applying a field merge.");
        }

        // Validate fieldDecisions & subFieldDecisions against the inspector's allowlist
        var allowedFieldNames = snapshot.FieldSpecs
            .Select(s => s.FieldName)
            .ToHashSet(StringComparer.Ordinal);

        var normalizedFields = new Dictionary<string, string>(StringComparer.Ordinal);
        if (request.FieldDecisions is not null)
        {
            foreach (var (rawKey, rawDecision) in request.FieldDecisions)
            {
                var fieldName = rawKey?.Trim();
                if (string.IsNullOrWhiteSpace(fieldName) ||
                    !allowedFieldNames.Contains(fieldName) ||
                    !mergeConfig.Columns.ContainsKey(fieldName))
                {
                    throw new ArgumentException(
                        $"Field '{rawKey}' is not an allowlisted merge field for '{conflict.EntityType}'.");
                }

                var decision = NormalizeDecision(rawDecision, fieldName);
                normalizedFields[fieldName] = decision;
            }
        }

        var normalizedSubFields = new Dictionary<string, string>(StringComparer.Ordinal);
        if (request.SubFieldDecisions is not null)
        {
            foreach (var (rawSubKey, rawDecision) in request.SubFieldDecisions)
            {
                var subKey = rawSubKey?.Trim();
                if (string.IsNullOrWhiteSpace(subKey) || subKey.Length > 128)
                {
                    throw new ArgumentException($"Invalid customFields sub-key '{rawSubKey}'.");
                }

                var decision = NormalizeDecision(rawDecision, $"customFields.{subKey}");
                normalizedSubFields[subKey] = decision;
            }
        }

        if (snapshot.V2RecordStatus != ConflictRecordStatus.Active || snapshot.V2CanonicalFields is null)
        {
            throw new InvalidOperationException(
                "Cannot merge fields because the Clinic EZ v2 record is missing or soft-deleted.");
        }

        var fieldsPulledFromV1 = normalizedFields
            .Where(kv => string.Equals(kv.Value, "V1", StringComparison.Ordinal))
            .Where(kv => !(string.Equals(kv.Key, "customFields", StringComparison.Ordinal) && normalizedSubFields.Count > 0))
            .Select(kv => kv.Key)
            .OrderBy(k => k, StringComparer.Ordinal)
            .ToList();

        var fieldsKeptInV2 = normalizedFields
            .Where(kv => string.Equals(kv.Value, "V2", StringComparison.Ordinal))
            .Where(kv => !(string.Equals(kv.Key, "customFields", StringComparison.Ordinal) && normalizedSubFields.Count > 0))
            .Select(kv => kv.Key)
            .OrderBy(k => k, StringComparer.Ordinal)
            .ToList();

        var subFieldsPulledFromV1 = normalizedSubFields
            .Where(kv => string.Equals(kv.Value, "V1", StringComparison.Ordinal))
            .Select(kv => kv.Key)
            .OrderBy(k => k, StringComparer.Ordinal)
            .ToList();

        var subFieldsKeptInV2 = normalizedSubFields
            .Where(kv => string.Equals(kv.Value, "V2", StringComparison.Ordinal))
            .Select(kv => kv.Key)
            .OrderBy(k => k, StringComparer.Ordinal)
            .ToList();

        var anyPullFromV1 = fieldsPulledFromV1.Count > 0 || subFieldsPulledFromV1.Count > 0;
        if (anyPullFromV1)
        {
            if (snapshot.V1RecordStatus == ConflictRecordStatus.SoftDeleted)
            {
                throw new InvalidOperationException(
                    "Cannot pull fields from Classic (v1) because the v1 record is soft-deleted (protected by Deletion Shield).");
            }
            if (snapshot.V1RecordStatus != ConflictRecordStatus.Active || snapshot.V1CanonicalFields is null)
            {
                throw new InvalidOperationException(
                    "Cannot pull fields from Classic (v1) because the v1 record is missing or out of scope for this binding.");
            }
        }

        // Execute atomic partial column UPDATE in V2 inside a single transaction
        if (anyPullFromV1)
        {
            await ApplyPartialUpdateToV2Async(
                binding,
                conflict,
                mergeConfig,
                snapshot,
                fieldsPulledFromV1,
                subFieldsPulledFromV1,
                v2,
                ct);
        }

        // Reload live post-merge V2 snapshot to guarantee exact hash & field-history parity
        var postMergeSnapshot = anyPullFromV1
            ? await inspector.LoadSnapshotAsync(binding, conflict, v1, v2, ct)
            : snapshot;

        var postMergeV2Fields = postMergeSnapshot.V2CanonicalFields ?? snapshot.V2CanonicalFields;
        var postMergeV2Hash = DeterministicUuid.ComputeCanonicalHash(postMergeV2Fields);

        // Set v1_payload_hash = currentV1Hash so an immediate re-sync with unchanged V1 is a clean no-op.
        // Set v2_expected_hash = currentV1Hash (when V1 exists) so if V1 changes again later while V2 still
        // carries divergent `Keep v2` values (postMergeV2Hash != currentV1Hash), the V2-wins guard fires
        // instead of silently clobbering the reviewer's preserved V2 edits.
        var ledgerV1Hash = currentV1Hash ?? meta.IncomingV1Hash;
        var ledgerV2ExpectedHash = currentV1Hash ?? postMergeV2Hash;

        // Strictly Zero-PHI audit payload: field names, sub-field keys, counts & hashes only (NEVER raw values)
        var auditDetails = new
        {
            conflictId = conflict.Id,
            nextStatus = SyncConflictStatus.ResolvedMerged,
            entityType = conflict.EntityType,
            v1Id = conflict.V1Id,
            v2Id = conflict.V2Id,
            fieldsPulledFromV1,
            fieldsKeptInV2,
            subFieldsPulledFromV1,
            subFieldsKeptInV2,
            postMergeV2Hash
        };

        var updatedConflict = await _ledger.ResolveConflictStatusAsync(
            conflict.Id,
            SyncConflictStatus.ResolvedMerged,
            actor,
            updateV1Hash: ledgerV1Hash,
            updateV2ExpectedHash: ledgerV2ExpectedHash,
            ct: ct,
            auditAction: "CONFLICT_RESOLVED_MERGED",
            auditDetails: auditDetails);

        if (updatedConflict is null) return null;

        if (snapshot.V1CanonicalFields is not null)
        {
            await _ledger.UpsertFieldHistoryBatchAsync(
                binding.Id,
                conflict.EntityType,
                [new FieldHistoryBatchItem(
                    conflict.V1Id,
                    snapshot.V1CanonicalFields,
                    postMergeV2Fields,
                    snapshot.V1UpdatedAtUtc,
                    postMergeSnapshot.V2UpdatedAtUtc)],
                ct);
        }

        var summary = new MergeFieldsResultSummary(
            V1FieldsPulled: fieldsPulledFromV1,
            V2FieldsKept: fieldsKeptInV2,
            V1SubFieldsPulled: subFieldsPulledFromV1,
            V2SubFieldsKept: subFieldsKeptInV2,
            UpdatedV1Hash: ledgerV1Hash ?? string.Empty,
            UpdatedV2Hash: postMergeV2Hash);

        var pulledCount = fieldsPulledFromV1.Count + subFieldsPulledFromV1.Count;
        var keptCount = fieldsKeptInV2.Count + subFieldsKeptInV2.Count;
        var message = pulledCount == 0
            ? $"Kept all {keptCount} selected Clinic EZ v2 field(s) and updated sync ledger."
            : $"Merged {pulledCount} Classic (v1) field(s) into Clinic EZ v2 and preserved {keptCount} v2 field(s).";

        return new ResolveConflictResponse(
            Conflict: updatedConflict,
            Message: message,
            MergeSummary: summary);
    }

    private async Task ApplyPartialUpdateToV2Async(
        SyncBinding binding,
        SyncConflictRecord conflict,
        EntityMergeConfig config,
        ConflictLiveSnapshot snapshot,
        IReadOnlyList<string> fieldsPulledFromV1,
        IReadOnlyList<string> subFieldsPulledFromV1,
        NpgsqlConnection v2,
        CancellationToken ct)
    {
        var v1Fields = snapshot.V1CanonicalFields!;
        var v2Fields = snapshot.V2CanonicalFields!;

        var setClauses = new List<string>();
        var parameters = new List<NpgsqlParameter>();
        var paramIndex = 0;

        foreach (var fieldName in fieldsPulledFromV1)
        {
            if (config.AvatarFieldName is not null &&
                string.Equals(fieldName, config.AvatarFieldName, StringComparison.Ordinal))
            {
                await AppendAvatarMergeClausesAsync(
                    binding, conflict, v1Fields, v2, setClauses, parameters, paramIndex++, ct);
                continue;
            }

            var mapping = config.Columns[fieldName];
            v1Fields.TryGetValue(fieldName, out var rawV1Value);
            var paramName = $"p_{paramIndex++}";

            if (mapping.Kind == MergeColumnKind.Jsonb)
            {
                var jsonText = string.IsNullOrWhiteSpace(rawV1Value) ? "{}" : rawV1Value;
                setClauses.Add($"{mapping.DbColumnSql} = @{paramName}::jsonb");
                parameters.Add(new NpgsqlParameter(paramName, NpgsqlDbType.Text) { Value = jsonText });
            }
            else
            {
                setClauses.Add($"{mapping.DbColumnSql} = @{paramName}");
                parameters.Add(BuildTypedParameter(paramName, mapping, rawV1Value));
            }
        }

        if (subFieldsPulledFromV1.Count > 0)
        {
            v1Fields.TryGetValue("customFields", out var v1Json);
            v2Fields.TryGetValue("customFields", out var v2Json);
            var mergedJson = MergeCustomFieldsSubKeys(v1Json, v2Json, subFieldsPulledFromV1);
            var paramName = $"p_{paramIndex++}";
            setClauses.Add($"\"CustomFields\" = @{paramName}::jsonb");
            parameters.Add(new NpgsqlParameter(paramName, NpgsqlDbType.Text) { Value = mergedJson });
        }

        if (setClauses.Count == 0)
        {
            return;
        }

        setClauses.Add($"{config.UpdatedAtColumnSql} = now()");
        setClauses.Add($"{config.UpdatedByColumnSql} = @actor");

        var sql = $"""
            UPDATE {config.TableSql}
            SET {string.Join(", ", setClauses)}
            WHERE {config.IdColumnSql} = @id
            """;

        await using var tx = await v2.BeginTransactionAsync(ct);
        await using var cmd = new NpgsqlCommand(sql, v2, tx);
        cmd.Parameters.AddWithValue("id", conflict.V2Id);
        cmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
        foreach (var p in parameters)
        {
            cmd.Parameters.Add(p);
        }

        var affected = await cmd.ExecuteNonQueryAsync(ct);
        if (affected == 0)
        {
            await tx.RollbackAsync(ct);
            throw new InvalidOperationException(
                "Clinic EZ v2 record could not be updated because it no longer exists.");
        }

        await tx.CommitAsync(ct);
    }

    private async Task AppendAvatarMergeClausesAsync(
        SyncBinding binding,
        SyncConflictRecord conflict,
        IReadOnlyDictionary<string, string?> v1Fields,
        NpgsqlConnection v2,
        List<string> setClauses,
        List<NpgsqlParameter> parameters,
        int paramIdx,
        CancellationToken ct)
    {
        var isTrack1 = string.Equals(binding.Track, SyncTrack.Track1Clinic, StringComparison.OrdinalIgnoreCase);
        var fieldName = isTrack1 ? "avatarUrl" : "avatar_url";
        v1Fields.TryGetValue(fieldName, out var v1AvatarUrl);
        var normalizedV1Url = SyncTransforms.NormalizeAvatarUrl(v1AvatarUrl);

        if (isTrack1)
        {
            var hasAvatarCol = await InspectorDbHelpers.ColumnExistsAsync(v2, "Patients", "AvatarUrl", ct);
            if (!hasAvatarCol)
            {
                throw new ArgumentException("Target Clinic DB does not support the 'avatarUrl' column.");
            }

            var hasCryptoCol = await InspectorDbHelpers.ColumnExistsAsync(v2, "Patients", "AvatarEncryptionAlgorithm", ct);
            if (hasCryptoCol && await ShouldPreserveEncryptedAvatarAsync(
                    v2, """SELECT "AvatarEncryptionAlgorithm" FROM public."Patients" WHERE "Id" = @id""",
                    SyncStoragePlane.ClinicPatientAvatar, conflict.V2Id, normalizedV1Url, ct))
            {
                return;
            }

            var urlParam = $"p_av_{paramIdx}";
            setClauses.Add($"\"AvatarUrl\" = @{urlParam}");
            parameters.Add(new NpgsqlParameter(urlParam, NpgsqlDbType.Text) { Value = (object?)normalizedV1Url ?? DBNull.Value });

            if (hasCryptoCol)
            {
                var algParam = $"p_avalg_{paramIdx}";
                setClauses.Add($"\"AvatarEncryptionAlgorithm\" = @{algParam}");
                parameters.Add(new NpgsqlParameter(algParam, NpgsqlDbType.Text)
                {
                    Value = normalizedV1Url is null ? DBNull.Value : (object)SyncTransforms.LegacyUnencryptedAlgorithm
                });
                setClauses.Add("\"AvatarContentType\" = NULL");
                setClauses.Add("\"AvatarEncryptionKeyId\" = NULL");
                setClauses.Add("\"AvatarEncryptionIvBase64\" = NULL");
                setClauses.Add("\"AvatarEncryptionTagBase64\" = NULL");
                setClauses.Add("\"AvatarEncryptedSizeBytes\" = NULL");
                setClauses.Add("\"AvatarEncryptedHash\" = NULL");
                setClauses.Add("\"AvatarWrappedKeyJson\" = NULL");
            }
        }
        else
        {
            var hasCryptoCol = await InspectorDbHelpers.ColumnExistsAsync(v2, "patients", "avatar_encryption_algorithm", ct);
            if (hasCryptoCol && await ShouldPreserveEncryptedAvatarAsync(
                    v2, "SELECT avatar_encryption_algorithm FROM public.patients WHERE id = @id",
                    SyncStoragePlane.PatientAvatar, conflict.V2Id, normalizedV1Url, ct))
            {
                return;
            }

            var urlParam = $"p_av_{paramIdx}";
            setClauses.Add($"avatar_url = @{urlParam}");
            parameters.Add(new NpgsqlParameter(urlParam, NpgsqlDbType.Text) { Value = (object?)normalizedV1Url ?? DBNull.Value });

            if (hasCryptoCol)
            {
                var algParam = $"p_avalg_{paramIdx}";
                setClauses.Add($"avatar_encryption_algorithm = @{algParam}");
                parameters.Add(new NpgsqlParameter(algParam, NpgsqlDbType.Text)
                {
                    Value = normalizedV1Url is null ? DBNull.Value : (object)SyncTransforms.LegacyUnencryptedAlgorithm
                });
                setClauses.Add("avatar_content_type = NULL");
                setClauses.Add("avatar_encryption_key_id = NULL");
                setClauses.Add("avatar_encryption_iv_base64 = NULL");
                setClauses.Add("avatar_encryption_tag_base64 = NULL");
                setClauses.Add("avatar_encrypted_size_bytes = NULL");
                setClauses.Add("avatar_encrypted_hash = NULL");
                setClauses.Add("avatar_wrapped_key_json = NULL");
            }
        }
    }

    private async Task<bool> ShouldPreserveEncryptedAvatarAsync(
        NpgsqlConnection v2,
        string selectAlgSql,
        string plane,
        Guid v2Id,
        string? normalizedV1Url,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(normalizedV1Url))
        {
            return false;
        }

        await using var cmd = new NpgsqlCommand(selectAlgSql, v2);
        cmd.Parameters.AddWithValue("id", v2Id);
        var alg = await cmd.ExecuteScalarAsync(ct) as string;
        if (!string.Equals(alg, "AES-256-GCM", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var migrated = await _ledger.LoadMigratedSourceInfoByPlaneAsync(plane, [v2Id], ct);
        return migrated.TryGetValue(v2Id, out var src) &&
               string.Equals(SyncTransforms.NormalizeAvatarUrl(src.SourceUrl), normalizedV1Url, StringComparison.Ordinal);
    }

    private static string MergeCustomFieldsSubKeys(
        string? v1Json,
        string? v2Json,
        IReadOnlyList<string> subKeysToPullFromV1)
    {
        var v1Dict = ParseRawJsonObject(v1Json);
        var merged = ParseRawJsonObject(v2Json);

        foreach (var key in subKeysToPullFromV1)
        {
            if (v1Dict.TryGetValue(key, out var v1Elem) &&
                v1Elem.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined))
            {
                if (v1Elem.ValueKind == JsonValueKind.String && string.IsNullOrWhiteSpace(v1Elem.GetString()))
                {
                    merged.Remove(key);
                }
                else
                {
                    merged[key] = v1Elem.Clone();
                }
            }
            else
            {
                merged.Remove(key);
            }
        }

        var sortedObj = new SortedDictionary<string, object?>(StringComparer.Ordinal);
        foreach (var (k, v) in merged)
        {
            sortedObj[k] = v;
        }

        return SyncTransforms.SerializeSortedJson(sortedObj);
    }

    private static Dictionary<string, JsonElement> ParseRawJsonObject(string? rawJson)
    {
        var result = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        if (string.IsNullOrWhiteSpace(rawJson)) return result;

        try
        {
            using var doc = JsonDocument.Parse(rawJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return result;
            foreach (var prop in doc.RootElement.EnumerateObject())
            {
                result[prop.Name] = prop.Value.Clone();
            }
        }
        catch (JsonException)
        {
            // Malformed JSON degrades safely to empty map.
        }

        return result;
    }

    private static NpgsqlParameter BuildTypedParameter(
        string paramName,
        MergeColumnMapping mapping,
        string? canonicalValue)
    {
        switch (mapping.Kind)
        {
            case MergeColumnKind.DateOnly:
            {
                if (string.IsNullOrWhiteSpace(canonicalValue))
                {
                    return new NpgsqlParameter(paramName, NpgsqlDbType.Date) { Value = DBNull.Value };
                }

                if (!DateOnly.TryParseExact(canonicalValue, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) &&
                    !DateOnly.TryParse(canonicalValue, CultureInfo.InvariantCulture, DateTimeStyles.None, out d))
                {
                    throw new ArgumentException($"Canonical value for column {mapping.DbColumnSql} is not a valid date.");
                }

                return new NpgsqlParameter(paramName, NpgsqlDbType.Date) { Value = d };
            }
            case MergeColumnKind.Int32:
            {
                if (string.IsNullOrWhiteSpace(canonicalValue))
                {
                    return new NpgsqlParameter(paramName, NpgsqlDbType.Integer)
                    {
                        Value = mapping.IsNonNullableInt ? 0 : DBNull.Value
                    };
                }

                if (!int.TryParse(canonicalValue, NumberStyles.Integer, CultureInfo.InvariantCulture, out var iv))
                {
                    throw new ArgumentException($"Canonical value for column {mapping.DbColumnSql} is not a valid integer.");
                }

                return new NpgsqlParameter(paramName, NpgsqlDbType.Integer) { Value = iv };
            }
            case MergeColumnKind.Decimal:
            {
                if (string.IsNullOrWhiteSpace(canonicalValue))
                {
                    return new NpgsqlParameter(paramName, NpgsqlDbType.Numeric) { Value = DBNull.Value };
                }

                if (!decimal.TryParse(canonicalValue, NumberStyles.Number, CultureInfo.InvariantCulture, out var dec))
                {
                    throw new ArgumentException($"Canonical value for column {mapping.DbColumnSql} is not a valid decimal.");
                }

                return new NpgsqlParameter(paramName, NpgsqlDbType.Numeric) { Value = dec };
            }
            case MergeColumnKind.Boolean:
            {
                if (string.IsNullOrWhiteSpace(canonicalValue))
                {
                    return new NpgsqlParameter(paramName, NpgsqlDbType.Boolean)
                    {
                        Value = mapping.IsNonNullableBool ? false : DBNull.Value
                    };
                }

                if (!bool.TryParse(canonicalValue, out var bv))
                {
                    throw new ArgumentException($"Canonical value for column {mapping.DbColumnSql} is not a valid boolean.");
                }

                return new NpgsqlParameter(paramName, NpgsqlDbType.Boolean) { Value = bv };
            }
            default:
            {
                if (string.IsNullOrEmpty(canonicalValue))
                {
                    if (mapping.IsRequiredText)
                    {
                        throw new ArgumentException($"Column {mapping.DbColumnSql} cannot be set to empty.");
                    }

                    return new NpgsqlParameter(paramName, NpgsqlDbType.Text) { Value = DBNull.Value };
                }

                return new NpgsqlParameter(paramName, NpgsqlDbType.Text) { Value = canonicalValue };
            }
        }
    }

    private static string NormalizeDecision(string? rawDecision, string fieldLabel)
    {
        var norm = rawDecision?.Trim().ToUpperInvariant();
        if (norm is not ("V1" or "V2"))
        {
            throw new ArgumentException(
                $"Invalid decision '{rawDecision}' for field '{fieldLabel}'. Expected 'V1' or 'V2'.");
        }

        return norm;
    }

    private Task<NpgsqlConnection> OpenTargetDbAsync(string track, CancellationToken ct) =>
        track switch
        {
            SyncTrack.Track1Clinic => _connections.OpenClinicDbAsync(ct),
            SyncTrack.Track2Patient => _connections.OpenPatientDbAsync(ct),
            _ => throw new InvalidOperationException($"Per-field merge is not supported for track '{track}'.")
        };
}
