using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using ClinicEz.Clinic.Application.Features.Consultations.DTOs;
using ClinicEz.Clinic.Application.Features.Patients.DTOs;
using ClinicEz.Shared.Documents.Common;

namespace ClinicEz.Clinic.Application.Features.Patients.Helpers;

/// <summary>
/// Normalizes patient chart vitals, BP monitoring logs, peri-procedural vitals, and physical exams
/// into a print-ready model for server-side QuestPDF generation with threshold parity to shared-ts analytics.
/// </summary>
public static class VitalsFlowsheetReportBuilder
{
    private static readonly string[] ExtendedSystemOrder =
    [
        "skin", "heent", "chest", "heart", "abdomen", "neuro", "gu", "rectal",
        "musculoskeletal", "psychiatric", "lymphatic"
    ];

    private static readonly HashSet<string> StatutorySystems = new(StringComparer.OrdinalIgnoreCase)
    {
        "skin", "heent", "chest", "heart", "abdomen", "neuro", "gu", "rectal"
    };

    private static readonly Dictionary<string, string> SystemLabels = new(StringComparer.OrdinalIgnoreCase)
    {
        ["generalSurvey"] = "General Survey",
        ["skin"] = "Skin & Extremities",
        ["heent"] = "HEENT",
        ["chest"] = "Chest & Lungs",
        ["heart"] = "Heart & CVS",
        ["abdomen"] = "Abdomen",
        ["neuro"] = "Neurological",
        ["gu"] = "Genitourinary",
        ["rectal"] = "Digital Rectal Exam",
        ["musculoskeletal"] = "Musculoskeletal",
        ["psychiatric"] = "Psychiatric",
        ["lymphatic"] = "Lymphatic"
    };

    private static readonly Dictionary<string, HashSet<string>> NormalPeCodes = new(StringComparer.OrdinalIgnoreCase)
    {
        ["generalSurvey"] = new(["1"]),
        ["skin"] = new(["1"]),
        ["heent"] = new(["11"]),
        ["chest"] = new(["6"]),
        ["heart"] = new(["5"]),
        ["abdomen"] = new(["7"]),
        ["neuro"] = new(["6", "3"]),
        ["rectal"] = new(["1", "0"]),
        ["gu"] = new(["1"]),
        ["musculoskeletal"] = new(["1"])
    };

    private static readonly Dictionary<string, Dictionary<string, (string Label, bool IsNormal)>> PeCatalog =
        new(StringComparer.OrdinalIgnoreCase)
        {
            ["generalSurvey"] = new()
            {
                ["1"] = ("Conscious, coherent, oriented, not in acute distress", true),
                ["2"] = ("Altered sensorium / In acute distress", false),
                ["99"] = ("Others", false)
            },
            ["skin"] = new()
            {
                ["1"] = ("Essentially normal", true),
                ["2"] = ("Clubbing", false),
                ["3"] = ("Cold clammy", false),
                ["4"] = ("Cyanosis/mottled skin", false),
                ["5"] = ("Edema/swelling", false),
                ["6"] = ("Decreased mobility", false),
                ["7"] = ("Pale nailbeds", false),
                ["8"] = ("Poor skin turgor", false),
                ["9"] = ("Rashes/Petechiae", false),
                ["10"] = ("Weak pulses", false),
                ["99"] = ("Others", false)
            },
            ["heent"] = new()
            {
                ["1"] = ("Anicteric sclerae", true),
                ["2"] = ("Intact tympanic membrane", true),
                ["3"] = ("Pupils briskly reactive to light", true),
                ["4"] = ("Tonsillopharyngeal congestion", false),
                ["5"] = ("Hypertrophic tonsils", false),
                ["6"] = ("Alar flaring", false),
                ["7"] = ("Nasal discharge", false),
                ["8"] = ("Aural discharge", false),
                ["9"] = ("Palpable mass", false),
                ["10"] = ("Exudates", false),
                ["11"] = ("Essentially Normal", true),
                ["12"] = ("Abnormal pupillary reaction", false),
                ["13"] = ("Cervical lymphadenopathy", false),
                ["14"] = ("Dry mucous membrane", false),
                ["15"] = ("Icteric sclerae", false),
                ["16"] = ("Pale conjunctivae", false),
                ["17"] = ("Sunken eyeballs", false),
                ["18"] = ("Sunken fontanelle", false),
                ["99"] = ("Others", false)
            },
            ["chest"] = new()
            {
                ["1"] = ("Symmetrical chest expansion", true),
                ["2"] = ("Clear breath sounds", true),
                ["3"] = ("Retractions", false),
                ["4"] = ("Crackles/rales", false),
                ["5"] = ("Wheezes", false),
                ["6"] = ("Essentially normal", true),
                ["7"] = ("Asymmetrical chest expansion", false),
                ["8"] = ("Decreased breath sounds", false),
                ["9"] = ("Enlarged axillary lymph nodes", false),
                ["10"] = ("Lumps over breast(s)", false),
                ["99"] = ("Others", false)
            },
            ["heart"] = new()
            {
                ["1"] = ("Adynamic precordium", true),
                ["2"] = ("Normal rate regular rhythm", true),
                ["3"] = ("Heaves/thrills", false),
                ["4"] = ("Murmurs", false),
                ["5"] = ("Essentially normal", true),
                ["6"] = ("Displaced apex beat", false),
                ["7"] = ("Irregular rhythm", false),
                ["8"] = ("Muffled heart sounds", false),
                ["9"] = ("Pericardial bulge", false),
                ["99"] = ("Others", false)
            },
            ["abdomen"] = new()
            {
                ["1"] = ("Flat", true),
                ["2"] = ("Flabby", true),
                ["3"] = ("Globular", true),
                ["4"] = ("Muscle guarding", false),
                ["5"] = ("Tenderness", false),
                ["6"] = ("Palpable mass", false),
                ["7"] = ("Essentially normal", true),
                ["8"] = ("Abdominal rigidity", false),
                ["9"] = ("Abdominal tenderness", false),
                ["10"] = ("Hyperactive bowel sounds", false),
                ["11"] = ("Palpable mass(es)", false),
                ["12"] = ("Tympanitic/dull abdomen", false),
                ["13"] = ("Uterine contraction", false),
                ["99"] = ("Others", false)
            },
            ["neuro"] = new()
            {
                ["1"] = ("Developmental delay", false),
                ["2"] = ("Seizures", false),
                ["3"] = ("Normal", true),
                ["4"] = ("Motor Deficit", false),
                ["5"] = ("Sensory Deficit", false),
                ["6"] = ("Essentially normal", true),
                ["7"] = ("Abnormal gait", false),
                ["8"] = ("Abnormal position sense", false),
                ["9"] = ("Abnormal sensation", false),
                ["10"] = ("Abnormal reflex(es)", false),
                ["11"] = ("Poor/altered memory", false),
                ["12"] = ("Poor muscle tone/strength", false),
                ["13"] = ("Poor coordination", false),
                ["99"] = ("Others", false)
            },
            ["rectal"] = new()
            {
                ["0"] = ("Not Applicable", true),
                ["1"] = ("Essentially normal", true),
                ["2"] = ("Enlarged prostate", false),
                ["3"] = ("Mass", false),
                ["4"] = ("Hemorrhoids", false),
                ["5"] = ("Pus", false),
                ["99"] = ("Others", false)
            },
            ["gu"] = new()
            {
                ["1"] = ("Essentially normal", true),
                ["2"] = ("Blood stained in exam finger", false),
                ["3"] = ("Cervical dilatation", false),
                ["4"] = ("Presence of abnormal discharge", false),
                ["99"] = ("Others", false)
            },
            ["musculoskeletal"] = new()
            {
                ["1"] = ("Essentially normal (Full ROM, no deformities)", true),
                ["2"] = ("Joint swelling / tenderness", false),
                ["3"] = ("Limited range of motion", false),
                ["4"] = ("Deformity / fracture", false),
                ["99"] = ("Others", false)
            }
        };

    public static VitalsFlowsheetPdfModel Build(
        PatientChartDto chart,
        VitalsFlowsheetPdfOptions? options = null,
        DateTime? referenceUtc = null)
    {
        var opts = options ?? new VitalsFlowsheetPdfOptions();
        var nowUtc = referenceUtc.HasValue
            ? EnsureUtc(referenceUtc.Value)
            : DateTime.UtcNow;

        var demo = chart.Demographics;
        var resolvedAgeYears = ResolveAgeYears(demo, nowUtc);
        var isPediatric = resolvedAgeYears.HasValue && resolvedAgeYears.Value < 18;
        var ageDisplay = demo?.Dob.HasValue == true
            ? ChronologicalAgeCalculator.FormatLongAge(demo.Dob, DateOnly.FromDateTime(nowUtc), resolvedAgeYears ?? 0)
            : (resolvedAgeYears.HasValue ? $"{resolvedAgeYears.Value} yrs" : "—");
        var sexDisplay = !string.IsNullOrWhiteSpace(demo?.Sex) ? demo.Sex.Trim() : "—";

        var allReadings = NormalizeReadings(chart, resolvedAgeYears, isPediatric);
        var timeFiltered = FilterByTimeRange(allReadings, opts.NormalizedRange, nowUtc);
        var sourceFiltered = timeFiltered.Where(r =>
        {
            if (r.IsPeriProcedural) return true;
            if (r.SourceKind == "bp_log") return opts.IncludeBpLogs;
            if (r.SourceKind is "triage" or "clinic_vitals") return opts.IncludeTriageClinic;
            return true;
        }).ToList();

        var insights = GenerateInsights(sourceFiltered, resolvedAgeYears, demo?.Sex, opts.IncludePeriProcedural);

        IReadOnlyList<NormalizedPhysicalExamPdfRow> exams = Array.Empty<NormalizedPhysicalExamPdfRow>();
        IReadOnlyList<PhysicalExamInsightSummary> examInsights = Array.Empty<PhysicalExamInsightSummary>();
        if (opts.IsComprehensiveSummary)
        {
            exams = NormalizePhysicalExams(chart);
            examInsights = DerivePhysicalExamInsights(exams);
        }

        return new VitalsFlowsheetPdfModel(
            Options: opts,
            PatientName: string.IsNullOrWhiteSpace(chart.PatientName) ? "Patient" : chart.PatientName.Trim(),
            PatientCode: demo?.PatientCode,
            AgeYears: resolvedAgeYears,
            AgeDisplay: ageDisplay,
            SexDisplay: sexDisplay,
            PhilHealthNumber: demo?.PhilHealthNumber,
            BloodType: demo?.BloodType,
            Readings: sourceFiltered,
            Insights: insights,
            PhysicalExams: exams,
            PhysicalExamInsights: examInsights);
    }

    private static int? ResolveAgeYears(PatientDemographicsDto? demo, DateTime nowUtc)
    {
        if (demo?.Dob is { } dob)
        {
            var today = DateOnly.FromDateTime(nowUtc);
            var years = today.Year - dob.Year;
            if (today.Month < dob.Month || (today.Month == dob.Month && today.Day < dob.Day))
            {
                years--;
            }
            return Math.Max(0, years);
        }
        return demo?.Age;
    }

    private static DateTime EnsureUtc(DateTime dt) => dt.Kind switch
    {
        DateTimeKind.Utc => dt,
        DateTimeKind.Local => dt.ToUniversalTime(),
        _ => DateTime.SpecifyKind(dt, DateTimeKind.Utc)
    };

    private static DateTime? TryParseUtc(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        if (DateTimeOffset.TryParse(raw.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var dto))
        {
            return dto.UtcDateTime;
        }
        if (DateTime.TryParse(raw.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var dt))
        {
            return EnsureUtc(dt);
        }
        return null;
    }

    private static List<NormalizedVitalPdfReading> NormalizeReadings(
        PatientChartDto chart,
        int? ageYears,
        bool isPediatric)
    {
        var results = new List<NormalizedVitalPdfReading>();

        if (chart.VitalsHistory != null)
        {
            foreach (var v in chart.VitalsHistory)
            {
                if (v == null) continue;
                var recordedUtc = EnsureUtc(v.RecordedAt);
                var isTriage = v.QueueItemId.HasValue && v.QueueItemId.Value != Guid.Empty;
                var sys = v.SystolicBp > 0 ? v.SystolicBp : null;
                var dia = v.DiastolicBp > 0 ? v.DiastolicBp : null;
                var bmi = ComputeBmi(v.Bmi, v.WeightKg, v.HeightCm, v.BodyLengthCm);
                var glucose = v.BloodGlucoseRandomMgDl > 0 ? v.BloodGlucoseRandomMgDl : null;
                var glucoseContext = glucose.HasValue ? "random" : null;

                results.Add(CreateReading(
                    id: v.Id.ToString(),
                    recordedAtUtc: recordedUtc,
                    sourceKind: isTriage ? "triage" : "clinic_vitals",
                    sourceLabel: isTriage ? "Triage" : "Clinic Vitals",
                    isPeriProcedural: false,
                    recordedBy: v.RecordedByNurseName,
                    procedureName: null,
                    chiefComplaint: v.ChiefComplaint,
                    notes: v.Notes,
                    systolicBp: sys,
                    diastolicBp: dia,
                    heartRateBpm: v.HeartRateBpm > 0 ? v.HeartRateBpm : null,
                    respiratoryRate: v.RespiratoryRateBreathsPerMin > 0 ? v.RespiratoryRateBreathsPerMin : null,
                    temperatureCelsius: v.TemperatureCelsius > 0 ? v.TemperatureCelsius : null,
                    oxygenSaturationPercent: v.OxygenSaturationPercent > 0 ? v.OxygenSaturationPercent : null,
                    bloodGlucoseMgDl: glucose,
                    bloodGlucoseContext: glucoseContext,
                    weightKg: v.WeightKg > 0 ? v.WeightKg : null,
                    heightCm: v.HeightCm > 0 ? v.HeightCm : null,
                    bmi: bmi,
                    painScore: v.PainScore,
                    waistCircumferenceCm: v.WaistCircumferenceCm > 0 ? v.WaistCircumferenceCm : null,
                    zScoreWeightForAge: v.ZScoreWeightForAge,
                    zScoreLengthForAge: v.ZScoreLengthForAge,
                    zScoreWeightForLength: v.ZScoreWeightForLength,
                    growthZScoreCategory: v.GrowthZScoreCategory ?? v.PhilHealthZScoreCategory,
                    visualAcuitySummary: FormatVisionSummary(v),
                    ageYears: ageYears,
                    isPediatric: isPediatric));
            }
        }

        if (chart.Consultations != null)
        {
            foreach (var c in chart.Consultations)
            {
                if (c?.BpMonitoringLogs == null) continue;
                for (var idx = 0; idx < c.BpMonitoringLogs.Count; idx++)
                {
                    var log = c.BpMonitoringLogs[idx];
                    if (log == null) continue;
                    var recordedUtc = TryParseUtc(log.RecordedAt) ?? EnsureUtc(c.EncounterDate);
                    var sys = log.Systolic > 0 ? (int?)log.Systolic : null;
                    var dia = log.Diastolic > 0 ? (int?)log.Diastolic : null;

                    var noteParts = new List<string>();
                    if (!string.IsNullOrWhiteSpace(log.Location)) noteParts.Add(log.Location.Trim());
                    if (!string.IsNullOrWhiteSpace(log.Arm)) noteParts.Add(log.Arm.Trim());
                    if (!string.IsNullOrWhiteSpace(log.Remarks)) noteParts.Add(log.Remarks.Trim());

                    results.Add(CreateReading(
                        id: log.Id?.ToString() ?? $"bplog_{c.Id}_{idx}",
                        recordedAtUtc: recordedUtc,
                        sourceKind: "bp_log",
                        sourceLabel: "BP Log",
                        isPeriProcedural: false,
                        recordedBy: c.DoctorName,
                        procedureName: null,
                        chiefComplaint: null,
                        notes: noteParts.Count > 0 ? string.Join(" · ", noteParts) : null,
                        systolicBp: sys,
                        diastolicBp: dia,
                        heartRateBpm: log.PulseBpm > 0 ? log.PulseBpm : null,
                        respiratoryRate: null,
                        temperatureCelsius: null,
                        oxygenSaturationPercent: null,
                        bloodGlucoseMgDl: null,
                        bloodGlucoseContext: null,
                        weightKg: null,
                        heightCm: null,
                        bmi: null,
                        painScore: null,
                        waistCircumferenceCm: null,
                        zScoreWeightForAge: null,
                        zScoreLengthForAge: null,
                        zScoreWeightForLength: null,
                        growthZScoreCategory: null,
                        visualAcuitySummary: "—",
                        ageYears: ageYears,
                        isPediatric: isPediatric));
                }
            }
        }

        if (chart.ProceduresHistory != null)
        {
            foreach (var p in chart.ProceduresHistory)
            {
                if (p == null) continue;
                var baseUtc = EnsureUtc(p.PerformedAt ?? p.ScheduledAt);

                var pre = ParseProcedureVitalsJson(p.PreProcedureVitalsJson);
                if (pre != null)
                {
                    results.Add(CreateReading(
                        id: $"proc_{p.Id}_pre",
                        recordedAtUtc: baseUtc,
                        sourceKind: "pre_procedure",
                        sourceLabel: "Pre-Proc",
                        isPeriProcedural: true,
                        recordedBy: p.PerformedByStaffName,
                        procedureName: p.ProcedureName,
                        chiefComplaint: null,
                        notes: null,
                        systolicBp: pre.SystolicBp,
                        diastolicBp: pre.DiastolicBp,
                        heartRateBpm: pre.HeartRateBpm,
                        respiratoryRate: pre.RespiratoryRate,
                        temperatureCelsius: pre.TemperatureCelsius,
                        oxygenSaturationPercent: pre.OxygenSaturationPercent,
                        bloodGlucoseMgDl: null,
                        bloodGlucoseContext: null,
                        weightKg: null,
                        heightCm: null,
                        bmi: null,
                        painScore: null,
                        waistCircumferenceCm: null,
                        zScoreWeightForAge: null,
                        zScoreLengthForAge: null,
                        zScoreWeightForLength: null,
                        growthZScoreCategory: null,
                        visualAcuitySummary: "—",
                        ageYears: ageYears,
                        isPediatric: isPediatric));
                }

                var post = ParseProcedureVitalsJson(p.PostProcedureVitalsJson);
                if (post != null)
                {
                    results.Add(CreateReading(
                        id: $"proc_{p.Id}_post",
                        recordedAtUtc: baseUtc.AddMilliseconds(1),
                        sourceKind: "post_procedure",
                        sourceLabel: "Post-Proc",
                        isPeriProcedural: true,
                        recordedBy: p.PerformedByStaffName,
                        procedureName: p.ProcedureName,
                        chiefComplaint: null,
                        notes: null,
                        systolicBp: post.SystolicBp,
                        diastolicBp: post.DiastolicBp,
                        heartRateBpm: post.HeartRateBpm,
                        respiratoryRate: post.RespiratoryRate,
                        temperatureCelsius: post.TemperatureCelsius,
                        oxygenSaturationPercent: post.OxygenSaturationPercent,
                        bloodGlucoseMgDl: null,
                        bloodGlucoseContext: null,
                        weightKg: null,
                        heightCm: null,
                        bmi: null,
                        painScore: null,
                        waistCircumferenceCm: null,
                        zScoreWeightForAge: null,
                        zScoreLengthForAge: null,
                        zScoreWeightForLength: null,
                        growthZScoreCategory: null,
                        visualAcuitySummary: "—",
                        ageYears: ageYears,
                        isPediatric: isPediatric));
                }
            }
        }

        return results
            .OrderByDescending(r => r.RecordedAtUtc)
            .ToList();
    }

    private static NormalizedVitalPdfReading CreateReading(
        string id,
        DateTime recordedAtUtc,
        string sourceKind,
        string sourceLabel,
        bool isPeriProcedural,
        string? recordedBy,
        string? procedureName,
        string? chiefComplaint,
        string? notes,
        int? systolicBp,
        int? diastolicBp,
        int? heartRateBpm,
        int? respiratoryRate,
        decimal? temperatureCelsius,
        decimal? oxygenSaturationPercent,
        decimal? bloodGlucoseMgDl,
        string? bloodGlucoseContext,
        decimal? weightKg,
        decimal? heightCm,
        decimal? bmi,
        int? painScore,
        decimal? waistCircumferenceCm,
        decimal? zScoreWeightForAge,
        decimal? zScoreLengthForAge,
        decimal? zScoreWeightForLength,
        string? growthZScoreCategory,
        string visualAcuitySummary,
        int? ageYears,
        bool isPediatric)
    {
        int? map = (systolicBp > 0 && diastolicBp > 0)
            ? (int)Math.Round((systolicBp.Value + 2 * diastolicBp.Value) / 3.0, MidpointRounding.AwayFromZero)
            : null;
        int? pp = (systolicBp > 0 && diastolicBp > 0)
            ? systolicBp.Value - diastolicBp.Value
            : null;

        return new NormalizedVitalPdfReading(
            Id: id,
            RecordedAtUtc: recordedAtUtc,
            SourceKind: sourceKind,
            SourceLabel: sourceLabel,
            IsPeriProcedural: isPeriProcedural,
            RecordedBy: recordedBy,
            ProcedureName: procedureName,
            ChiefComplaint: chiefComplaint,
            Notes: notes,
            SystolicBp: systolicBp,
            DiastolicBp: diastolicBp,
            MeanArterialPressure: map,
            PulsePressure: pp,
            HeartRateBpm: heartRateBpm,
            RespiratoryRateBreathsPerMin: respiratoryRate,
            TemperatureCelsius: temperatureCelsius,
            OxygenSaturationPercent: oxygenSaturationPercent,
            BloodGlucoseMgDl: bloodGlucoseMgDl,
            BloodGlucoseContext: bloodGlucoseContext,
            WeightKg: weightKg,
            HeightCm: heightCm,
            Bmi: bmi,
            PainScore: painScore,
            WaistCircumferenceCm: waistCircumferenceCm,
            ZScoreWeightForAge: zScoreWeightForAge,
            ZScoreLengthForAge: zScoreLengthForAge,
            ZScoreWeightForLength: zScoreWeightForLength,
            GrowthZScoreCategory: growthZScoreCategory,
            VisualAcuitySummary: visualAcuitySummary,
            BpEval: EvaluateBloodPressure(systolicBp, diastolicBp),
            HrEval: EvaluateHeartRate(heartRateBpm),
            RrEval: EvaluateRespiratoryRate(respiratoryRate, ageYears),
            Spo2Eval: EvaluateOxygenSat(oxygenSaturationPercent),
            TempEval: EvaluateTemperature(temperatureCelsius),
            GlucoseEval: EvaluateBloodGlucose(bloodGlucoseMgDl, bloodGlucoseContext ?? "random"),
            BmiEval: EvaluateBmi(bmi, isPediatric),
            PainEval: EvaluatePainScore(painScore));
    }

    private static List<NormalizedVitalPdfReading> FilterByTimeRange(
        List<NormalizedVitalPdfReading> readings,
        string normalizedRange,
        DateTime nowUtc)
    {
        if (normalizedRange == "all") return readings;
        var days = normalizedRange switch
        {
            "7d" => 7,
            "30d" => 30,
            "90d" => 90,
            "1y" => 365,
            _ => 0
        };
        if (days <= 0) return readings;
        var cutoffUtc = nowUtc.AddDays(-days);
        return readings.Where(r => r.RecordedAtUtc >= cutoffUtc).ToList();
    }

    private static decimal? ComputeBmi(decimal? explicitBmi, decimal? weightKg, decimal? heightCm, decimal? bodyLengthCm)
    {
        if (explicitBmi.HasValue && explicitBmi.Value > 0)
            return Math.Round(explicitBmi.Value, 1, MidpointRounding.AwayFromZero);

        var effHeight = heightCm > 0 ? heightCm : (bodyLengthCm > 0 ? bodyLengthCm : null);
        if (weightKg > 0 && effHeight > 0)
        {
            var hm = effHeight.Value / 100m;
            if (hm > 0)
            {
                return Math.Round(weightKg.Value / (hm * hm), 1, MidpointRounding.AwayFromZero);
            }
        }
        return null;
    }

    private static string FormatVisionSummary(Triage.DTOs.TriageVitalsDto v)
    {
        var parts = new List<string>();
        if (!string.IsNullOrWhiteSpace(v.VisualAcuityRight) ||
            !string.IsNullOrWhiteSpace(v.VisualAcuityLeft) ||
            !string.IsNullOrWhiteSpace(v.VisionBothEyes))
        {
            var both = !string.IsNullOrWhiteSpace(v.VisionBothEyes) ? $" OU:{v.VisionBothEyes}" : "";
            parts.Add($"Uncorr OD:{v.VisualAcuityRight ?? "—"} OS:{v.VisualAcuityLeft ?? "—"}{both}");
        }
        if (!string.IsNullOrWhiteSpace(v.VisionCorrectedRight) ||
            !string.IsNullOrWhiteSpace(v.VisionCorrectedLeft) ||
            !string.IsNullOrWhiteSpace(v.VisionCorrectedBoth))
        {
            var both = !string.IsNullOrWhiteSpace(v.VisionCorrectedBoth) ? $" OU:{v.VisionCorrectedBoth}" : "";
            parts.Add($"Corr OD:{v.VisionCorrectedRight ?? "—"} OS:{v.VisionCorrectedLeft ?? "—"}{both}");
        }
        if (!string.IsNullOrWhiteSpace(v.NearVisionRight) ||
            !string.IsNullOrWhiteSpace(v.NearVisionLeft) ||
            !string.IsNullOrWhiteSpace(v.NearVisionBoth))
        {
            var both = !string.IsNullOrWhiteSpace(v.NearVisionBoth) ? $" OU:{v.NearVisionBoth}" : "";
            parts.Add($"Near OD:{v.NearVisionRight ?? "—"} OS:{v.NearVisionLeft ?? "—"}{both}");
        }
        return parts.Count > 0 ? string.Join(" | ", parts) : "—";
    }

    private sealed record ParsedProcedureVitals(
        int? SystolicBp,
        int? DiastolicBp,
        int? HeartRateBpm,
        int? RespiratoryRate,
        decimal? TemperatureCelsius,
        decimal? OxygenSaturationPercent);

    private static ParsedProcedureVitals? ParseProcedureVitalsJson(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return null;
            var root = doc.RootElement;

            var sys = TryGetInt(root, "systolicBp", "bpSystolic", "systolic", "SBP", "sbp");
            var dia = TryGetInt(root, "diastolicBp", "bpDiastolic", "diastolic", "DBP", "dbp");
            var hr = TryGetInt(root, "heartRateBpm", "heartRate", "hr", "HR", "pulse", "pulseBpm");
            var rr = TryGetInt(root, "respiratoryRateBreathsPerMin", "respiratoryRate", "rr", "RR");
            var temp = TryGetDecimal(root, "temperatureCelsius", "temperature", "temp", "Temp");
            var spo2 = TryGetDecimal(root, "oxygenSaturationPercent", "oxygenSaturation", "spO2Percent", "SpO2", "spo2", "SPO2");

            if (sys == null && dia == null && hr == null && rr == null && temp == null && spo2 == null)
                return null;

            return new ParsedProcedureVitals(sys, dia, hr, rr, temp, spo2);
        }
        catch
        {
            return null;
        }
    }

    private static int? TryGetInt(JsonElement obj, params string[] keys)
    {
        var dec = TryGetDecimal(obj, keys);
        return dec.HasValue ? (int)Math.Round(dec.Value, MidpointRounding.AwayFromZero) : null;
    }

    private static decimal? TryGetDecimal(JsonElement obj, params string[] keys)
    {
        foreach (var key in keys)
        {
            if (obj.TryGetProperty(key, out var prop))
            {
                if (prop.ValueKind == JsonValueKind.Number && prop.TryGetDecimal(out var num))
                    return num;
                if (prop.ValueKind == JsonValueKind.String &&
                    decimal.TryParse(prop.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed))
                    return parsed;
            }
        }
        return null;
    }

    // -----------------------------------------------------------------------
    // Clinical Threshold Evaluators (1:1 Parity with shared-ts vitalsAnalytics)
    // -----------------------------------------------------------------------

    public static VitalEvaluationSummary EvaluateBloodPressure(int? systolic, int? diastolic)
    {
        if (!systolic.HasValue || !diastolic.HasValue || systolic <= 0 || diastolic <= 0)
            return new("routine", "—", false);
        if (systolic >= 180 || diastolic >= 120) return new("emergency", "Crisis", true);
        if (systolic >= 140 || diastolic >= 90) return new("emergency", "Stage 2 HTN", true);
        if (systolic < 90 || diastolic < 60) return new("urgent", "Hypotension", true);
        if (systolic >= 130 || diastolic >= 80) return new("urgent", "Stage 1 HTN", true);
        if (systolic >= 120 && diastolic < 80) return new("warning", "Elevated", true);
        return new("routine", "Normal", false);
    }

    public static VitalEvaluationSummary EvaluateHeartRate(int? hr)
    {
        if (!hr.HasValue || hr <= 0) return new("routine", "—", false);
        if (hr > 130) return new("emergency", "Marked Tachycardia", true);
        if (hr > 100) return new("urgent", "Tachycardia", true);
        if (hr < 45) return new("emergency", "Severe Bradycardia", true);
        if (hr < 60) return new("urgent", "Bradycardia", true);
        return new("routine", "Normal", false);
    }

    public static VitalEvaluationSummary EvaluateRespiratoryRate(int? rr, int? ageYears)
    {
        if (!rr.HasValue || rr <= 0) return new("routine", "—", false);
        if (ageYears is >= 0 and < 18)
        {
            if (ageYears < 1)
            {
                if (rr > 70) return new("emergency", "Severe Tachypnea", true);
                if (rr > 60) return new("urgent", "Tachypnea", true);
                if (rr < 20) return new("emergency", "Severe Bradypnea", true);
                if (rr < 30) return new("urgent", "Bradypnea", true);
                return new("routine", "Normal", false);
            }
            if (ageYears < 3)
            {
                if (rr > 50) return new("emergency", "Severe Tachypnea", true);
                if (rr > 40) return new("urgent", "Tachypnea", true);
                if (rr < 15) return new("emergency", "Severe Bradypnea", true);
                if (rr < 24) return new("urgent", "Bradypnea", true);
                return new("routine", "Normal", false);
            }
            if (ageYears <= 5)
            {
                if (rr > 40) return new("emergency", "Severe Tachypnea", true);
                if (rr > 30) return new("urgent", "Tachypnea", true);
                if (rr < 12) return new("emergency", "Severe Bradypnea", true);
                if (rr < 20) return new("urgent", "Bradypnea", true);
                return new("routine", "Normal", false);
            }
            if (ageYears <= 12)
            {
                if (rr > 35) return new("emergency", "Severe Tachypnea", true);
                if (rr > 25) return new("urgent", "Tachypnea", true);
                if (rr < 10) return new("emergency", "Severe Bradypnea", true);
                if (rr < 18) return new("urgent", "Bradypnea", true);
                return new("routine", "Normal", false);
            }
        }

        if (rr > 28) return new("emergency", "Severe Tachypnea", true);
        if (rr > 20) return new("urgent", "Tachypnea", true);
        if (rr < 8) return new("emergency", "Severe Bradypnea", true);
        if (rr < 12) return new("urgent", "Bradypnea", true);
        return new("routine", "Normal", false);
    }

    public static VitalEvaluationSummary EvaluateTemperature(decimal? tempC)
    {
        if (!tempC.HasValue || tempC <= 0) return new("routine", "—", false);
        if (tempC >= 38.5m) return new("emergency", "High Fever", true);
        if (tempC >= 37.6m) return new("warning", "Pyrexia", true);
        if (tempC < 35.5m) return new("urgent", "Hypothermia", true);
        return new("routine", "Normal", false);
    }

    public static VitalEvaluationSummary EvaluateOxygenSat(decimal? spo2)
    {
        if (!spo2.HasValue || spo2 <= 0) return new("routine", "—", false);
        if (spo2 <= 90m) return new("emergency", "Severe Hypoxia", true);
        if (spo2 <= 94m) return new("warning", "Mild Hypoxia", true);
        return new("routine", "Normal", false);
    }

    public static VitalEvaluationSummary EvaluateBmi(decimal? bmi, bool isPediatric)
    {
        if (!bmi.HasValue || bmi <= 0) return new("routine", "—", false);
        if (isPediatric) return new("routine", "Pediatric (WHO Z-Score)", false);
        if (bmi < 18.5m) return new("warning", "Underweight", true);
        if (bmi < 25.0m) return new("routine", "Normal weight", false);
        if (bmi < 30.0m) return new("warning", "Overweight", true);
        return new("emergency", "Obese", true);
    }

    public static VitalEvaluationSummary EvaluateBloodGlucose(decimal? mgDl, string context = "random")
    {
        if (!mgDl.HasValue || mgDl <= 0) return new("routine", "—", false);
        if (mgDl < 54m) return new("emergency", "Severe Hypoglycemia", true);
        if (mgDl < 70m) return new("urgent", "Hypoglycemia", true);

        if (string.Equals(context, "random", StringComparison.OrdinalIgnoreCase))
        {
            if (mgDl >= 200m) return new("urgent", "Markedly Elevated", true);
            if (mgDl >= 140m) return new("warning", "Elevated", true);
            return new("routine", "Normal", false);
        }

        if (mgDl >= 200m) return new("emergency", "Marked Hyperglycemia", true);
        if (mgDl >= 126m) return new("urgent", "Diabetes Range", true);
        if (mgDl >= 100m) return new("warning", "Impaired Fasting", true);
        return new("routine", "Normal", false);
    }

    public static VitalEvaluationSummary EvaluatePainScore(int? score)
    {
        if (!score.HasValue || score < 0) return new("routine", "—", false);
        if (score == 0) return new("routine", "No Pain", false);
        if (score <= 3) return new("routine", "Mild Pain", false);
        if (score <= 6) return new("warning", "Moderate Pain", true);
        return new("urgent", "Severe Pain", true);
    }

    // -----------------------------------------------------------------------
    // Automated Clinical Insights (Clinician Audience Parity)
    // -----------------------------------------------------------------------

    private static List<VitalClinicalInsightSummary> GenerateInsights(
        List<NormalizedVitalPdfReading> readings,
        int? ageYears,
        string? sex,
        bool includePeriProcedural)
    {
        var insights = new List<VitalClinicalInsightSummary>();
        var isPediatric = ageYears.HasValue && ageYears.Value < 18;
        var isFemale = !string.IsNullOrWhiteSpace(sex) && sex.Trim().StartsWith("f", StringComparison.OrdinalIgnoreCase);

        var baseline = (includePeriProcedural ? readings : readings.Where(r => !r.IsPeriProcedural))
            .OrderByDescending(r => r.RecordedAtUtc)
            .ToList();

        if (baseline.Count == 0)
        {
            insights.Add(new VitalClinicalInsightSummary(
                "info",
                "No Resting Baseline Vitals",
                "Only peri-procedural vitals or empty records found in the selected window."));
            return insights;
        }

        // 1. Blood Pressure
        var bpReadings = baseline.Where(r => r.SystolicBp.HasValue && r.DiastolicBp.HasValue).ToList();
        if (bpReadings.Count > 0)
        {
            var latestBp = bpReadings[0];
            var controlledCount = bpReadings.Count(r => !r.BpEval.IsAbnormal);
            var controlPct = (int)Math.Round(controlledCount * 100.0 / bpReadings.Count, MidpointRounding.AwayFromZero);

            if (latestBp.BpEval.IsAbnormal)
            {
                var mapPp = (latestBp.MeanArterialPressure.HasValue && latestBp.PulsePressure.HasValue)
                    ? $" MAP {latestBp.MeanArterialPressure} mmHg · PP {latestBp.PulsePressure} mmHg."
                    : "";
                insights.Add(new VitalClinicalInsightSummary(
                    latestBp.BpEval.Level,
                    $"Latest BP {latestBp.SystolicBp}/{latestBp.DiastolicBp} mmHg ({latestBp.BpEval.Label})",
                    $"{controlPct}% of {bpReadings.Count} resting readings meet AHA <120/80 target.{mapPp}"));
            }
            else if (bpReadings.Count >= 2)
            {
                insights.Add(new VitalClinicalInsightSummary(
                    "routine",
                    $"BP Controlled ({controlPct}% within normal target)",
                    $"{controlledCount} of {bpReadings.Count} baseline readings <120/80 mmHg. Latest {latestBp.SystolicBp}/{latestBp.DiastolicBp} mmHg."));
            }

            if (latestBp.PulsePressure is > 60)
            {
                insights.Add(new VitalClinicalInsightSummary(
                    "warning",
                    $"Widened Pulse Pressure ({latestBp.PulsePressure} mmHg)",
                    "Pulse pressure >60 mmHg may reflect increased arterial stiffness or high-output physiology."));
            }
        }

        // 2. Temperature
        var latestTemp = baseline.FirstOrDefault(r => r.TemperatureCelsius.HasValue);
        if (latestTemp?.TemperatureCelsius is { } temp && latestTemp.TempEval.IsAbnormal)
        {
            insights.Add(new VitalClinicalInsightSummary(
                latestTemp.TempEval.Level,
                $"{latestTemp.TempEval.Label} ({temp:0.0} °C)",
                $"Most recent resting temperature is {temp:0.0} °C."));
        }

        // 3. SpO2
        var latestSpo2 = baseline.FirstOrDefault(r => r.OxygenSaturationPercent.HasValue);
        if (latestSpo2?.OxygenSaturationPercent is { } spo2 && latestSpo2.Spo2Eval.IsAbnormal)
        {
            insights.Add(new VitalClinicalInsightSummary(
                latestSpo2.Spo2Eval.Level,
                $"{latestSpo2.Spo2Eval.Label} (SpO2 {spo2:0.#}%)",
                $"Latest resting oxygen saturation is {spo2:0.#}% (target ≥95%)."));
        }

        // 4. Heart Rate
        var latestHr = baseline.FirstOrDefault(r => r.HeartRateBpm.HasValue);
        if (latestHr?.HeartRateBpm is { } hr && latestHr.HrEval.IsAbnormal)
        {
            insights.Add(new VitalClinicalInsightSummary(
                latestHr.HrEval.Level,
                $"{latestHr.HrEval.Label} ({hr} bpm)",
                $"Latest resting pulse is {hr} bpm."));
        }

        // 5. Blood Glucose
        var latestGluc = baseline.FirstOrDefault(r => r.BloodGlucoseMgDl.HasValue);
        if (latestGluc?.BloodGlucoseMgDl is { } gluc && latestGluc.GlucoseEval.IsAbnormal)
        {
            insights.Add(new VitalClinicalInsightSummary(
                latestGluc.GlucoseEval.Level,
                $"Glucose {gluc:0.#} mg/dL ({latestGluc.GlucoseEval.Label})",
                $"Latest {latestGluc.BloodGlucoseContext ?? "random"} glucose is {gluc:0.#} mg/dL."));
        }

        // 6. Growth / Adult BMI
        var latestGrowth = baseline.FirstOrDefault(r =>
            r.ZScoreWeightForAge.HasValue || r.ZScoreLengthForAge.HasValue || r.ZScoreWeightForLength.HasValue);
        if (latestGrowth != null && (isPediatric || !ageYears.HasValue))
        {
            var cat = latestGrowth.GrowthZScoreCategory;
            if (!string.IsNullOrWhiteSpace(cat) && !Regex.IsMatch(cat, @"\bnormal\b", RegexOptions.IgnoreCase))
            {
                var sev = Regex.IsMatch(cat, @"severe|sam|obese", RegexOptions.IgnoreCase) ? "emergency" : "urgent";
                insights.Add(new VitalClinicalInsightSummary(
                    sev,
                    $"WHO Growth Alert: {cat}",
                    $"Latest WHO Z-score assessment flagged \"{cat}\". Review WAZ/HAZ/WHZ trajectory and nutritional intervention."));
            }
        }
        else if (!isPediatric)
        {
            var latestAnthro = baseline.FirstOrDefault(r => r.Bmi.HasValue);
            if (latestAnthro?.Bmi is { } bmi && latestAnthro.BmiEval.IsAbnormal)
            {
                var waistNote = latestAnthro.WaistCircumferenceCm is { } w
                    ? $" · Waist {w:0.#} cm{(w >= (isFemale ? 80m : 90m) ? " (Central obesity risk)" : "")}"
                    : "";
                insights.Add(new VitalClinicalInsightSummary(
                    latestAnthro.BmiEval.Level,
                    $"BMI {bmi:0.0} kg/m² ({latestAnthro.BmiEval.Label})",
                    $"Adult BMI classification: {latestAnthro.BmiEval.Label}{waistNote}."));
            }
        }

        return insights;
    }

    // -----------------------------------------------------------------------
    // Physical Examinations Normalization & Insights (Comprehensive Mode)
    // -----------------------------------------------------------------------

    private static List<NormalizedPhysicalExamPdfRow> NormalizePhysicalExams(PatientChartDto chart)
    {
        var byKey = new Dictionary<string, NormalizedPhysicalExamPdfRow>(StringComparer.OrdinalIgnoreCase);

        var primaryExams = chart.PhysicalExams is { Count: > 0 }
            ? chart.PhysicalExams
            : (chart.LatestPhysicalExam != null ? new List<PatientPhysicalExamDto> { chart.LatestPhysicalExam } : new List<PatientPhysicalExamDto>());

        for (var i = 0; i < primaryExams.Count; i++)
        {
            var pe = primaryExams[i];
            if (pe == null) continue;
            var examUtc = EnsureUtc(pe.ExamDate.ToDateTime(TimeOnly.MinValue));
            var (surveyLabel, surveyNormal) = DecodeGeneralSurvey(pe.GeneralSurveyStatus);

            var systems = BuildSystemsFromClinicPe(pe);
            var abnormalCount = (surveyNormal ? 0 : 1) + systems.Count(s => !s.IsNormal);
            var id = pe.Id?.ToString() ?? $"pe_{i}";
            var key = pe.ConsultationEncounterId.HasValue ? $"consult:{pe.ConsultationEncounterId}" : $"id:{id}";

            byKey[key] = new NormalizedPhysicalExamPdfRow(
                Id: id,
                ExamDateUtc: examUtc,
                ExaminerName: !string.IsNullOrWhiteSpace(pe.ExaminedByStaffName) ? pe.ExaminedByStaffName!.Trim() : "Clinician",
                SourceLabel: "Clinic Exam",
                GeneralSurveyLabel: surveyLabel,
                GeneralSurveyIsNormal: surveyNormal,
                GeneralSurveyRemarks: pe.GeneralSurveyRemarks,
                AbnormalCount: abnormalCount,
                Systems: systems);
        }

        if (chart.Consultations != null)
        {
            foreach (var c in chart.Consultations)
            {
                if (c?.PhysicalExams == null) continue;
                for (var idx = 0; idx < c.PhysicalExams.Count; idx++)
                {
                    var cPe = c.PhysicalExams[idx];
                    if (cPe == null) continue;

                    var consultKey = $"consult:{c.Id}";
                    var idKey = cPe.Id.HasValue ? $"id:{cPe.Id}" : "";
                    if (byKey.TryGetValue(consultKey, out var existing) ||
                        (!string.IsNullOrEmpty(idKey) && byKey.TryGetValue(idKey, out existing)))
                    {
                        var updatedExaminer = existing.ExaminerName == "Clinician" && !string.IsNullOrWhiteSpace(c.DoctorName)
                            ? c.DoctorName.Trim()
                            : existing.ExaminerName;
                        var updatedRemarks = string.IsNullOrWhiteSpace(existing.GeneralSurveyRemarks)
                            ? (cPe.GeneralSurveyRemarks ?? c.GeneralSurveyRemarks)
                            : existing.GeneralSurveyRemarks;
                        byKey[consultKey] = existing with { ExaminerName = updatedExaminer, GeneralSurveyRemarks = updatedRemarks };
                        continue;
                    }

                    var (surveyLabel, surveyNormal) = DecodeGeneralSurvey(cPe.GeneralSurveyId ?? c.GeneralSurveyId);
                    var systems = BuildSystemsFromConsultationPe(cPe);
                    var abnormalCount = (surveyNormal ? 0 : 1) + systems.Count(s => !s.IsNormal);

                    byKey[consultKey] = new NormalizedPhysicalExamPdfRow(
                        Id: cPe.Id?.ToString() ?? $"cpe_{c.Id}_{idx}",
                        ExamDateUtc: EnsureUtc(c.EncounterDate),
                        ExaminerName: !string.IsNullOrWhiteSpace(c.DoctorName) ? c.DoctorName.Trim() : "Clinician",
                        SourceLabel: "Consultation Exam",
                        GeneralSurveyLabel: surveyLabel,
                        GeneralSurveyIsNormal: surveyNormal,
                        GeneralSurveyRemarks: cPe.GeneralSurveyRemarks ?? c.GeneralSurveyRemarks,
                        AbnormalCount: abnormalCount,
                        Systems: systems);
                }
            }
        }

        if (byKey.Count == 0 && chart.PhysicalExamProfile is { } profile)
        {
            var (surveyLabel, surveyNormal) = DecodeGeneralSurvey(profile.GenSurveyId);
            var pairs = new (string Sys, string? Code, string? Remarks)[]
            {
                ("skin", profile.SkinId, profile.SkinRemarks),
                ("heent", profile.HeentId, profile.HeentRemarks),
                ("chest", profile.ChestId, profile.ChestRemarks),
                ("heart", profile.HeartId, profile.HeartRemarks),
                ("abdomen", profile.AbdomenId, profile.AbdomenRemarks),
                ("neuro", profile.NeuroId, profile.NeuroRemarks),
                ("gu", profile.GuId, profile.GuRemarks),
                ("rectal", profile.RectalId, profile.RectalRemarks)
            };

            var systems = new List<PhysicalExamSystemPdfSummary>();
            foreach (var (sys, code, remarks) in pairs)
            {
                var (summary, isNormal, hasRecorded) = DecodePeCodes(sys, code);
                if (!hasRecorded && string.IsNullOrWhiteSpace(remarks)) continue;
                var text = hasRecorded
                    ? (!string.IsNullOrWhiteSpace(remarks) ? $"{summary} ({remarks.Trim()})" : summary)
                    : remarks!.Trim();
                systems.Add(new PhysicalExamSystemPdfSummary(sys, SystemLabels[sys], isNormal, text));
            }

            var abnormalCount = (surveyNormal ? 0 : 1) + systems.Count(s => !s.IsNormal);
            byKey[$"profile:{profile.Id}"] = new NormalizedPhysicalExamPdfRow(
                Id: profile.Id.ToString(),
                ExamDateUtc: EnsureUtc(profile.UpdatedAt ?? profile.CreatedAt),
                ExaminerName: "Clinician",
                SourceLabel: "Profile Snapshot",
                GeneralSurveyLabel: surveyLabel,
                GeneralSurveyIsNormal: surveyNormal,
                GeneralSurveyRemarks: profile.GenSurveyRemarks,
                AbnormalCount: abnormalCount,
                Systems: systems);
        }

        return byKey.Values
            .OrderByDescending(e => e.ExamDateUtc)
            .ToList();
    }

    private static List<PhysicalExamSystemPdfSummary> BuildSystemsFromClinicPe(PatientPhysicalExamDto pe)
    {
        var grouped = new Dictionary<string, List<PatientPhysicalExamFindingDto>>(StringComparer.OrdinalIgnoreCase);
        if (pe.Findings != null)
        {
            foreach (var f in pe.Findings)
            {
                var key = NormalizePeSystemKey(f.System);
                if (key == "generalSurvey") continue;
                if (!grouped.TryGetValue(key, out var list))
                {
                    list = [];
                    grouped[key] = list;
                }
                list.Add(f);
            }
        }

        var result = new List<PhysicalExamSystemPdfSummary>();
        foreach (var sys in ExtendedSystemOrder)
        {
            grouped.TryGetValue(sys, out var findings);
            var remarks = sys switch
            {
                "skin" => pe.SkinExtremitiesRemarks,
                "heent" => pe.HeentRemarks,
                "chest" => pe.ChestRemarks,
                "heart" => pe.HeartRemarks,
                "abdomen" => pe.AbdomenRemarks,
                "neuro" => pe.NeurologicalRemarks,
                "gu" => pe.GenitourinaryRemarks,
                "rectal" => pe.DigitalRectalRemarks,
                "musculoskeletal" => pe.MusculoskeletalRemarks,
                "psychiatric" => pe.PsychiatricRemarks,
                "lymphatic" => pe.LymphaticRemarks,
                _ => null
            };

            if ((findings == null || findings.Count == 0) && string.IsNullOrWhiteSpace(remarks))
                continue;

            var parts = new List<string>();
            var isNormal = true;
            if (findings != null)
            {
                foreach (var f in findings)
                {
                    var title = f.FindingTitle?.Trim() ?? "";
                    var findingNormal = f.IsNormal;
                    if (string.IsNullOrWhiteSpace(title) && !string.IsNullOrWhiteSpace(f.PhilHealthFindingCode))
                    {
                        var decoded = DecodePeCodes(sys, f.PhilHealthFindingCode);
                        title = decoded.Summary;
                        findingNormal = decoded.IsNormal;
                    }
                    if (!findingNormal) isNormal = false;

                    var details = string.Join(" · ", new[] { f.BodySite, f.Laterality }.Where(x => !string.IsNullOrWhiteSpace(x)));
                    if (!string.IsNullOrWhiteSpace(title))
                    {
                        parts.Add(!string.IsNullOrWhiteSpace(details) ? $"{title} ({details})" : title);
                    }
                }
            }

            var summary = parts.Count > 0
                ? string.Join("; ", parts)
                : (!string.IsNullOrWhiteSpace(remarks) ? remarks.Trim() : (isNormal ? "Essentially normal" : "Abnormal finding"));

            result.Add(new PhysicalExamSystemPdfSummary(sys, SystemLabels[sys], isNormal, summary));
        }

        return result;
    }

    private static List<PhysicalExamSystemPdfSummary> BuildSystemsFromConsultationPe(ConsultationPhysicalExamDto pe)
    {
        var grouped = new Dictionary<string, List<ConsultationPhysicalExamFindingDto>>(StringComparer.OrdinalIgnoreCase);
        if (pe.Findings != null)
        {
            foreach (var f in pe.Findings)
            {
                var key = NormalizePeSystemKey(f.System);
                if (key == "generalSurvey") continue;
                if (!grouped.TryGetValue(key, out var list))
                {
                    list = [];
                    grouped[key] = list;
                }
                list.Add(f);
            }
        }

        var result = new List<PhysicalExamSystemPdfSummary>();
        foreach (var sys in ExtendedSystemOrder)
        {
            if (!grouped.TryGetValue(sys, out var findings) || findings.Count == 0) continue;

            var parts = new List<string>();
            var isNormal = true;
            foreach (var f in findings)
            {
                var code = f.PhilHealthFindingCode ?? f.OptionCode;
                var title = f.FindingTitle?.Trim() ?? "";
                var findingNormal = f.IsNormal;
                if (string.IsNullOrWhiteSpace(title) && !string.IsNullOrWhiteSpace(code))
                {
                    var decoded = DecodePeCodes(sys, code);
                    title = decoded.Summary;
                    findingNormal = decoded.IsNormal;
                }
                if (!findingNormal) isNormal = false;

                var details = string.Join(" · ", new[] { f.BodySite, f.Laterality }.Where(x => !string.IsNullOrWhiteSpace(x)));
                if (!string.IsNullOrWhiteSpace(title))
                {
                    parts.Add(!string.IsNullOrWhiteSpace(details) ? $"{title} ({details})" : title);
                }
            }

            var summary = parts.Count > 0
                ? string.Join("; ", parts)
                : (isNormal ? "Essentially normal" : "Abnormal finding");
            result.Add(new PhysicalExamSystemPdfSummary(sys, SystemLabels[sys], isNormal, summary));
        }

        return result;
    }

    private static string NormalizePeSystemKey(string? system)
    {
        var norm = Regex.Replace((system ?? "").Trim().ToLowerInvariant(), "[^a-z]", "");
        return norm switch
        {
            "generalsurvey" or "gensurveyid" or "gensurvey" => "generalSurvey",
            "skin" or "skinid" or "skinextremities" => "skin",
            "heent" or "heentid" => "heent",
            "chest" or "chestid" or "chestlungs" or "clinicalbreastexam" or "breast" or "breastexam" => "chest",
            "heart" or "heartid" or "heartcvs" => "heart",
            "abdomen" or "abdomenid" => "abdomen",
            "neuro" or "neuroid" or "neurological" => "neuro",
            "rectal" or "rectalid" or "digitalrectal" => "rectal",
            "gu" or "guid" or "genitourinary" => "gu",
            "musculoskeletal" or "musculoskeletalid" or "msk" => "musculoskeletal",
            "psychiatric" or "psych" => "psychiatric",
            "lymphatic" or "lymph" => "lymphatic",
            _ => "skin"
        };
    }

    private static (string Label, bool IsNormal) DecodeGeneralSurvey(string? raw)
    {
        var trimmed = (raw ?? "").Trim();
        if (string.IsNullOrEmpty(trimmed) ||
            trimmed.Equals("normal", StringComparison.OrdinalIgnoreCase) ||
            trimmed == "0" ||
            trimmed == "1")
        {
            return ("Conscious, coherent, oriented, not in acute distress", true);
        }

        if (trimmed.Equals("other", StringComparison.OrdinalIgnoreCase) || trimmed == "99")
            return ("Others", false);

        var alpha = Regex.Replace(trimmed.ToLowerInvariant(), "[^a-z]", "");
        if (alpha == "lethargic") return ("Lethargic", false);
        if (alpha == "cachectic") return ("Cachectic", false);
        if (alpha == "toxiclooking") return ("Toxic-looking", false);
        if (alpha == "unconscious") return ("Unconscious", false);

        if (trimmed.Equals("abnormal", StringComparison.OrdinalIgnoreCase) ||
            trimmed == "2" ||
            Regex.IsMatch(trimmed, "distress|altered", RegexOptions.IgnoreCase))
        {
            return ("Altered sensorium / In acute distress", false);
        }

        return ($"Survey Code {trimmed}", false);
    }

    private static (string Summary, bool IsNormal, bool HasRecorded) DecodePeCodes(string systemKey, string? rawCodes)
    {
        var raw = (rawCodes ?? "").Trim();
        if (string.IsNullOrEmpty(raw))
            return ("Not recorded", true, false);

        var tokens = Regex.Split(raw, @"[\s,;]+")
            .Select(t => t.Trim())
            .Where(t => !string.IsNullOrEmpty(t))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        if (tokens.Count == 0)
            return ("Not recorded", true, false);

        PeCatalog.TryGetValue(systemKey, out var catalog);
        NormalPeCodes.TryGetValue(systemKey, out var normals);

        var labels = new List<string>();
        var allNormal = true;
        foreach (var code in tokens)
        {
            if (catalog != null && catalog.TryGetValue(code, out var entry))
            {
                labels.Add(entry.Label);
                if (!entry.IsNormal && (normals == null || !normals.Contains(code)))
                    allNormal = false;
            }
            else
            {
                labels.Add($"Finding Code {code}");
                if (normals == null || !normals.Contains(code))
                    allNormal = false;
            }
        }

        return (string.Join(", ", labels), allNormal, true);
    }

    private static List<PhysicalExamInsightSummary> DerivePhysicalExamInsights(
        IReadOnlyList<NormalizedPhysicalExamPdfRow> exams)
    {
        var insights = new List<PhysicalExamInsightSummary>();
        if (exams.Count == 0) return insights;

        var latest = exams[0];
        var previous = exams.Count >= 2 ? exams[1] : null;

        if (previous == null)
        {
            var abnormalSystems = latest.Systems.Where(s => !s.IsNormal).ToList();
            if (abnormalSystems.Count == 0 && latest.GeneralSurveyIsNormal)
            {
                insights.Add(new PhysicalExamInsightSummary(
                    "normal",
                    "All Examined Organ Systems Normal",
                    "Latest physical examination recorded no abnormal findings."));
                return insights;
            }

            if (!latest.GeneralSurveyIsNormal)
            {
                insights.Add(new PhysicalExamInsightSummary(
                    "new",
                    $"General Survey: {latest.GeneralSurveyLabel}",
                    latest.GeneralSurveyRemarks ?? "Abnormal general survey finding noted on the latest examination."));
            }

            foreach (var ab in abnormalSystems)
            {
                insights.Add(new PhysicalExamInsightSummary(
                    "new",
                    $"{ab.Label}: {ab.Summary}",
                    "Abnormal finding noted on the latest examination."));
            }
            return insights;
        }

        if (!latest.GeneralSurveyIsNormal && !previous.GeneralSurveyIsNormal)
        {
            var streak = exams.TakeWhile(e => !e.GeneralSurveyIsNormal).Count();
            insights.Add(new PhysicalExamInsightSummary(
                "persistent",
                $"Persistent General Survey Finding ({streak} visits)",
                $"Latest: {latest.GeneralSurveyLabel} (Prior: {previous.GeneralSurveyLabel})"));
        }
        else if (!latest.GeneralSurveyIsNormal && previous.GeneralSurveyIsNormal)
        {
            insights.Add(new PhysicalExamInsightSummary(
                "new",
                "New General Survey Finding",
                !string.IsNullOrWhiteSpace(latest.GeneralSurveyRemarks)
                    ? $"{latest.GeneralSurveyLabel} — {latest.GeneralSurveyRemarks}"
                    : latest.GeneralSurveyLabel));
        }
        else if (latest.GeneralSurveyIsNormal && !previous.GeneralSurveyIsNormal)
        {
            insights.Add(new PhysicalExamInsightSummary(
                "resolved",
                "Resolved General Survey Finding",
                $"Improved from \"{previous.GeneralSurveyLabel}\" to {latest.GeneralSurveyLabel}."));
        }

        var prevMap = previous.Systems.ToDictionary(s => s.SystemKey, StringComparer.OrdinalIgnoreCase);
        var currMap = latest.Systems.ToDictionary(s => s.SystemKey, StringComparer.OrdinalIgnoreCase);

        foreach (var sys in ExtendedSystemOrder)
        {
            if (!StatutorySystems.Contains(sys) && !prevMap.ContainsKey(sys) && !currMap.ContainsKey(sys))
                continue;

            prevMap.TryGetValue(sys, out var prevSys);
            currMap.TryGetValue(sys, out var currSys);

            var prevAb = prevSys != null && !prevSys.IsNormal;
            var currAb = currSys != null && !currSys.IsNormal;
            var label = SystemLabels[sys];

            if (currAb && prevAb)
            {
                var streak = exams.TakeWhile(ex => ex.Systems.Any(s => s.SystemKey.Equals(sys, StringComparison.OrdinalIgnoreCase) && !s.IsNormal)).Count();
                insights.Add(new PhysicalExamInsightSummary(
                    "persistent",
                    $"Persistent {label} Finding ({streak} visits)",
                    $"Latest: {currSys!.Summary} (Prior: {prevSys!.Summary})"));
            }
            else if (currAb && !prevAb)
            {
                insights.Add(new PhysicalExamInsightSummary(
                    "new",
                    $"New {label} Finding",
                    currSys!.Summary));
            }
            else if (currSys != null && currSys.IsNormal && prevAb)
            {
                insights.Add(new PhysicalExamInsightSummary(
                    "resolved",
                    $"Resolved {label} Finding",
                    $"Improved from \"{prevSys!.Summary}\" to normal."));
            }
        }

        if (insights.Count == 0)
        {
            var allNormal = exams.All(e => e.AbnormalCount == 0 && e.GeneralSurveyIsNormal);
            insights.Add(new PhysicalExamInsightSummary(
                "normal",
                "All Examined Organ Systems Normal",
                allNormal
                    ? $"Consistent normal findings across {exams.Count} physical examinations."
                    : "Latest and prior physical examinations recorded no abnormal findings (earlier visits had abnormal findings)."));
        }

        return insights;
    }
}
