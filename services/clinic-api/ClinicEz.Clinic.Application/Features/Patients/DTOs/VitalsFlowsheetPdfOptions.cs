using System;
using System.Collections.Generic;

namespace ClinicEz.Clinic.Application.Features.Patients.DTOs;

public sealed record VitalsFlowsheetPdfOptions(
    string Mode = "vitals_flowsheet",
    string Range = "all",
    bool IncludeTriageClinic = true,
    bool IncludeBpLogs = true,
    bool IncludePeriProcedural = false)
{
    public bool IsComprehensiveSummary =>
        string.Equals(Mode?.Trim(), "comprehensive_summary", StringComparison.OrdinalIgnoreCase);

    public string NormalizedMode => IsComprehensiveSummary ? "comprehensive_summary" : "vitals_flowsheet";

    public string NormalizedRange => (Range?.Trim().ToLowerInvariant()) switch
    {
        "7d" => "7d",
        "30d" => "30d",
        "90d" => "90d",
        "1y" => "1y",
        _ => "all"
    };

    public string RangeLabel => NormalizedRange switch
    {
        "7d" => "7D",
        "30d" => "30D",
        "90d" => "90D",
        "1y" => "1Y",
        _ => "All"
    };
}

public sealed record VitalEvaluationSummary(
    string Level,       // "routine" | "warning" | "urgent" | "emergency"
    string Label,
    bool IsAbnormal);

public sealed record NormalizedVitalPdfReading(
    string Id,
    DateTime RecordedAtUtc,
    string SourceKind,
    string SourceLabel,
    bool IsPeriProcedural,
    string? RecordedBy,
    string? ProcedureName,
    string? ChiefComplaint,
    string? Notes,
    int? SystolicBp,
    int? DiastolicBp,
    int? MeanArterialPressure,
    int? PulsePressure,
    int? HeartRateBpm,
    int? RespiratoryRateBreathsPerMin,
    decimal? TemperatureCelsius,
    decimal? OxygenSaturationPercent,
    decimal? BloodGlucoseMgDl,
    string? BloodGlucoseContext,
    decimal? WeightKg,
    decimal? HeightCm,
    decimal? Bmi,
    int? PainScore,
    decimal? WaistCircumferenceCm,
    decimal? ZScoreWeightForAge,
    decimal? ZScoreLengthForAge,
    decimal? ZScoreWeightForLength,
    string? GrowthZScoreCategory,
    string VisualAcuitySummary,
    VitalEvaluationSummary BpEval,
    VitalEvaluationSummary HrEval,
    VitalEvaluationSummary RrEval,
    VitalEvaluationSummary Spo2Eval,
    VitalEvaluationSummary TempEval,
    VitalEvaluationSummary GlucoseEval,
    VitalEvaluationSummary BmiEval,
    VitalEvaluationSummary PainEval);

public sealed record VitalClinicalInsightSummary(
    string Severity,    // "emergency" | "urgent" | "warning" | "routine" | "info"
    string Title,
    string Description);

public sealed record PhysicalExamSystemPdfSummary(
    string SystemKey,
    string Label,
    bool IsNormal,
    string Summary);

public sealed record NormalizedPhysicalExamPdfRow(
    string Id,
    DateTime ExamDateUtc,
    string ExaminerName,
    string SourceLabel,
    string GeneralSurveyLabel,
    bool GeneralSurveyIsNormal,
    string? GeneralSurveyRemarks,
    int AbnormalCount,
    IReadOnlyList<PhysicalExamSystemPdfSummary> Systems);

public sealed record PhysicalExamInsightSummary(
    string Kind,        // "persistent" | "new" | "resolved" | "normal"
    string Title,
    string Description);

public sealed record VitalsFlowsheetPdfModel(
    VitalsFlowsheetPdfOptions Options,
    string PatientName,
    string? PatientCode,
    int? AgeYears,
    string AgeDisplay,
    string SexDisplay,
    string? PhilHealthNumber,
    string? BloodType,
    IReadOnlyList<NormalizedVitalPdfReading> Readings,
    IReadOnlyList<VitalClinicalInsightSummary> Insights,
    IReadOnlyList<NormalizedPhysicalExamPdfRow> PhysicalExams,
    IReadOnlyList<PhysicalExamInsightSummary> PhysicalExamInsights);
