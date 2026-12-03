using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.V1Sync.Api.Models;
using Npgsql;

namespace ClinicEz.V1Sync.Api.Services.ConflictDiff;

/// <summary>
/// Queries Zero-PHI column-level update timestamps from <c>_v1_sync.changelog.changed_columns</c>
/// and maps V1 PostgreSQL column names to canonical V2 conflict diff field keys across all 9
/// mapped <see cref="IConflictDiffInspector"/> entities.
/// </summary>
public static class V1CdcColumnTimestampResolver
{
    private static readonly Dictionary<string, string[]> Track2PatientAccountMap = new(StringComparer.Ordinal)
    {
        ["firstName"] = ["first_name"],
        ["middleName"] = ["middle_name"],
        ["lastName"] = ["last_name"],
        ["suffix"] = ["suffix"],
        ["gender"] = ["sex"],
        ["dob"] = ["date_of_birth"],
        ["placeOfBirth"] = ["place_of_birth"],
        ["civilStatus"] = ["civil_status"],
        ["bloodType"] = ["blood_type"],
        ["nationality"] = ["nationality"],
        ["religion"] = ["religion"],
        ["mobile"] = ["mobile"],
        ["telephone"] = ["alt_phone"],
        ["email"] = ["email"],
        ["picture"] = ["avatar_url"],
    };

    private static readonly Dictionary<string, string[]> Track2SocialHistoryMap = new(StringComparer.Ordinal)
    {
        ["smokingStatus"] = ["smoking_status"],
        ["numberOfPacksPerYear"] = ["pack_years"],
        ["alcoholStatus"] = ["alcohol_use"],
        ["illicitDrugUse"] = ["uses_substances"],
        ["sexuallyActive"] = ["is_sexually_active"],
    };

    private static readonly Dictionary<string, string[]> Track2ObstetricProfileMap = new(StringComparer.Ordinal)
    {
        ["gravidity"] = ["gravida"],
        ["parity"] = ["para"],
        ["abortion"] = ["abortus_count"],
        ["livingChildren"] = ["living_children"],
        ["lastMenstrualPeriod"] = ["last_menstrual_period"],
        ["menstrualCycleInterval"] = ["menstrual_cycle_length_days"],
        ["menarche"] = ["notes"],
    };

    private static readonly Dictionary<string, string[]> Track2NcdMap = new(StringComparer.Ordinal)
    {
        ["q1"] = ["qid1yn"],
        ["q2"] = ["qid2yn"],
        ["q3"] = ["qid3yn"],
        ["q4"] = ["qid4yn"],
        ["q5"] = ["qid5ynx"],
        ["q6"] = ["qid6yn"],
        ["q7"] = ["qid7yn"],
        ["q8"] = ["qid8yn"],
        ["q9"] = ["qid9yn"],
        ["q10"] = ["qid10yn"],
        ["q11"] = ["qid11yn"],
        ["q12"] = ["qid12yn"],
        ["q13"] = ["qid13yn"],
        ["q14"] = ["qid14yn"],
        ["q15"] = ["qid15yn"],
        ["q16"] = ["qid16yn"],
        ["q17"] = ["qid17abcde"],
        ["q18"] = ["qid18yn"],
        ["q19"] = ["qid19yn"],
        ["q19_Fbsmg"] = ["qid19fbs_mgdl", "qid19fbs_mmol"],
        ["q19_Fbsmmol"] = ["qid19fbs_mmol"],
        ["q19_Fbsdate"] = ["qid19fbs_date"],
        ["q20"] = ["qid20yn"],
        ["q20_Choleval"] = ["qid20chole_val"],
        ["q20_Choledate"] = ["qid20chole_date"],
        ["q21"] = ["qid21yn"],
        ["q21_Ketonval"] = ["qid21keton_val"],
        ["q21_Ketondate"] = ["qid21keton_date"],
        ["q22"] = ["qid22yn"],
        ["q22_Proteinval"] = ["qid22protein_val"],
        ["q22_Proteindate"] = ["qid22protein_date"],
        ["q23"] = ["qid23yn"],
        ["q24"] = ["qid24yn"],
    };

    private static readonly Dictionary<string, string[]> Track1PatientMap = new(StringComparer.Ordinal)
    {
        ["firstName"] = ["firstName"],
        ["lastName"] = ["lastName"],
        ["middleName"] = ["middleName"],
        ["suffix"] = ["suffix"],
        ["dob"] = ["dateOfBirth"],
        ["gender"] = ["sex"],
        ["civilStatus"] = ["civilStatus"],
        ["bloodType"] = ["bloodType"],
        ["mobile"] = ["contactNumber"],
        ["telephone"] = ["landlineNumber", "contactNumber"],
        ["email"] = ["email"],
        ["nationality"] = ["nationality"],
        ["religion"] = ["religion"],
        ["nickname"] = ["preferredName", "customFields.v1_nickname", "customFields"],
        ["placeOfBirth"] = ["customFields.place_of_birth", "customFields"],
        ["caseNumber"] = ["customFields.legacy_case_number", "customFields"],
        ["accountType"] = ["customFields.v1_account_type", "customFields"],
        ["onboardingStatus"] = ["customFields.v1_onboarding_status", "customFields"],
        ["verificationStatus"] = ["verificationStatus"],
        ["picture"] = ["avatarUrl"],
    };

    private static readonly Dictionary<string, string[]> Track1SocialHistoryMap = new(StringComparer.Ordinal)
    {
        ["smokingStatus"] = ["isSmoker", "smokingStatus"],
        ["alcoholStatus"] = ["isAlcoholDrinker", "alcoholStatus"],
        ["illicitDrugUse"] = ["usesIllicitDrugs"],
        ["sexuallyActive"] = ["isSexuallyActive"],
    };

    private static readonly Dictionary<string, string[]> Track1ReproductiveHistoryMap = new(StringComparer.Ordinal)
    {
        ["menarche"] = ["menarcheAge", "isApplicable"],
        ["lastMenstrualPeriod"] = ["lastMenstrualPeriod", "isApplicable"],
        ["menopauseAge"] = ["menopauseAge", "isApplicable"],
        ["menopauseStatus"] = ["isMenopausal", "isApplicable"],
        ["ageAtFirstSexualIntercourse"] = ["coitarcheAge", "isApplicable"],
        ["birthControlMethod"] = ["contraceptiveMethod", "isApplicable"],
        ["menstrualPeriodDuration"] = ["periodDurationDays", "isApplicable"],
        ["menstrualCycleInterval"] = ["cycleIntervalDays", "isApplicable"],
        ["numberOfPadsPerDay"] = ["padsPerDay", "isApplicable"],
        ["gravidity"] = ["gravidity", "isApplicable"],
        ["parity"] = ["parity", "isApplicable"],
        ["fullTerm"] = ["termBirths", "isApplicable"],
        ["premature"] = ["pretermBirths", "isApplicable"],
        ["abortion"] = ["abortions", "isApplicable"],
        ["livingChildren"] = ["livingChildren", "isApplicable"],
        ["typeOfDelivery"] = ["deliveryType", "isApplicable"],
        ["hasPreEclampsia"] = ["hadPreEclampsiaHypertension", "isApplicable"],
        ["isFamilyPlanning"] = ["receivedFamilyPlanningCounseling", "isApplicable"],
    };

    private static readonly Dictionary<string, string[]> Track1NcdMap = new(StringComparer.Ordinal)
    {
        ["q1"] = ["eatsProcessedFoodWeekly"],
        ["q2"] = ["threeServingsVegetablesDaily"],
        ["q3"] = ["twoToThreeServingsFruitDaily"],
        ["q4"] = ["physicalActivityAtLeast150MinsWeekly"],
        ["q5"] = ["diagnosedDiabetes", "diabetesMedicationStatus"],
        ["q6"] = ["hasPolyphagia"],
        ["q7"] = ["hasPolydipsia"],
        ["q8"] = ["hasPolyuria"],
        ["q9"] = ["hasChestPain"],
        ["q10"] = ["painInCenterOfChestOrLeftArm", "hasChestPain"],
        ["q11"] = ["painWhenWalkingUphill", "hasChestPain"],
        ["q12"] = ["slowsDownWhenPainOccurs"],
        ["q13"] = ["painRelievedByNitrates", "painRelievedWithin10MinsOrNitrates"],
        ["q14"] = ["painRelievedWithin10Mins", "painRelievedWithin10MinsOrNitrates"],
        ["q15"] = ["severeChestPainOver30Mins", "riskBand"],
        ["q16"] = ["transientNeurologicalDeficits", "riskBand"],
        ["q17"] = ["cvdRiskLevelCode", "riskBand", "calculatedRiskScorePercent"],
        ["q18"] = ["diabetesMedicationStatus"],
        ["q19"] = ["hasRaisedBloodGlucose"],
        ["q19_Fbsmg"] = ["fastingBloodSugarMgDl", "fastingBloodSugarMmolL", "hasRaisedBloodGlucose"],
        ["q19_Fbsmmol"] = ["fastingBloodSugarMmolL", "hasRaisedBloodGlucose"],
        ["q19_Fbsdate"] = ["fastingBloodSugarDate", "hasRaisedBloodGlucose"],
        ["q20"] = ["hasRaisedBloodLipids"],
        ["q20_Choleval"] = ["totalCholesterolMgDl", "hasRaisedBloodLipids"],
        ["q20_Choledate"] = ["totalCholesterolDate", "hasRaisedBloodLipids"],
        ["q21"] = ["urineKetonesPresent"],
        ["q21_Ketonval"] = ["urineKetonesValue", "urineKetonesPresent"],
        ["q21_Ketondate"] = ["urineKetonesDate", "urineKetonesPresent"],
        ["q22"] = ["urineProteinPresent"],
        ["q22_Proteinval"] = ["urineProteinValue", "urineProteinPresent"],
        ["q22_Proteindate"] = ["urineProteinDate", "urineProteinPresent"],
        ["q23"] = ["hasHistoryAnginaHeartAttack", "riskBand"],
        ["q24"] = ["hasHistoryStrokeOrTia", "riskBand"],
    };

    private static readonly Dictionary<string, string[]> Track1VitalSignMap = new(StringComparer.Ordinal)
    {
        ["bpSystolic"] = ["systolicBp"],
        ["bpDiastolic"] = ["diastolicBp"],
        ["pulseRate"] = ["heartRateBpm"],
        ["respRate"] = ["respiratoryRateBreathsPerMin"],
        ["temp"] = ["temperatureCelsius"],
        ["spo2"] = ["oxygenSaturationPercent"],
        ["height"] = ["heightCm"],
        ["weight"] = ["weightKg"],
        ["bmi"] = ["bmi"],
        ["notes"] = ["notes"],
    };

    private static readonly Dictionary<string, string[]> Track1PreAssessMap = new(StringComparer.Ordinal)
    {
        ["assessment"] = ["preAssessmentNotes"],
        ["remarks"] = ["preAssessmentRemarks"],
        ["homeInstructions"] = ["homeInstructions"],
    };

    public static bool TryResolveSourceMapping(
        string track,
        string entityType,
        string v1Id,
        out string tableName,
        out string rowId,
        out IReadOnlyDictionary<string, string[]> columnMap)
    {
        tableName = string.Empty;
        rowId = v1Id;
        columnMap = Track2PatientAccountMap;

        var normEntity = ConflictDiffService.NormalizeEntityType(entityType);

        if (string.Equals(track, SyncTrack.Track2Patient, StringComparison.OrdinalIgnoreCase))
        {
            switch (normEntity)
            {
                case "PatientAccount":
                    tableName = "User";
                    columnMap = Track2PatientAccountMap;
                    return true;
                case "PatientSocialHistory":
                    tableName = "PersonalHistory";
                    columnMap = Track2SocialHistoryMap;
                    return true;
                case "PatientObstetricProfile":
                    tableName = "ObGyneHistory";
                    columnMap = Track2ObstetricProfileMap;
                    return true;
                case "PatientNcdQuestionnaire":
                    tableName = "PatientNcdQuestionnaire";
                    columnMap = Track2NcdMap;
                    return true;
                default:
                    return false;
            }
        }

        if (string.Equals(track, SyncTrack.Track1Clinic, StringComparison.OrdinalIgnoreCase))
        {
            switch (normEntity)
            {
                case "Patient":
                    tableName = "User";
                    columnMap = Track1PatientMap;
                    return true;
                case "PatientSocialHistory":
                    tableName = "PersonalHistory";
                    columnMap = Track1SocialHistoryMap;
                    return true;
                case "PatientReproductiveHistory":
                    tableName = "ObGyneHistory";
                    columnMap = Track1ReproductiveHistoryMap;
                    return true;
                case "NcdRiskAssessment":
                    tableName = "PatientNcdQuestionnaire";
                    columnMap = Track1NcdMap;
                    return true;
                case "PatientVitals":
                    if (v1Id.StartsWith("preassess:", StringComparison.OrdinalIgnoreCase))
                    {
                        tableName = "PreAssessmentNote";
                        rowId = v1Id[10..];
                        columnMap = Track1PreAssessMap;
                        return true;
                    }
                    tableName = "VitalSign";
                    rowId = v1Id.StartsWith("vital:", StringComparison.OrdinalIgnoreCase) ? v1Id[6..] : v1Id;
                    columnMap = Track1VitalSignMap;
                    return true;
                default:
                    return false;
            }
        }

        return false;
    }

    public static async Task<Dictionary<string, DateTimeOffset>> LoadV1ColumnTimestampsAsync(
        NpgsqlConnection v1,
        string track,
        string entityType,
        string v1Id,
        CancellationToken ct)
    {
        var result = new Dictionary<string, DateTimeOffset>(StringComparer.Ordinal);
        if (!TryResolveSourceMapping(track, entityType, v1Id, out var tableName, out var rowId, out var columnMap) ||
            string.IsNullOrWhiteSpace(rowId))
        {
            return result;
        }

        try
        {
            const string sql = """
                SELECT col_name, MAX(c.changed_at)
                FROM _v1_sync.changelog c
                CROSS JOIN LATERAL unnest(c.changed_columns) AS col_name
                WHERE c.table_name = @tableName
                  AND c.row_id = @rowId
                  AND c.op = 'U'
                  AND c.changed_columns IS NOT NULL
                GROUP BY col_name
                """;
            await using var cmd = new NpgsqlCommand(sql, v1);
            cmd.Parameters.AddWithValue("tableName", tableName);
            cmd.Parameters.AddWithValue("rowId", rowId);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                if (r.IsDBNull(0) || r.IsDBNull(1)) continue;
                var colName = r.GetString(0);
                var ts = r.GetFieldValue<DateTimeOffset>(1).ToUniversalTime();
                if (!columnMap.TryGetValue(colName, out var fieldKeys)) continue;

                foreach (var fieldKey in fieldKeys)
                {
                    if (!result.TryGetValue(fieldKey, out var existing) || ts > existing)
                    {
                        result[fieldKey] = ts;
                    }
                }
            }
        }
        catch (PostgresException ex) when (ex.SqlState is "3F000" or "42P01" or "42703" or "42501")
        {
            // Older V1 databases without `_v1_sync.changelog` or without `changed_columns`
            // degrade gracefully to SYNC_OBSERVED / ROW_FALLBACK timestamps.
        }

        return result;
    }
}
