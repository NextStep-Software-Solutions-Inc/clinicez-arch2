using System;
using System.Collections.Generic;
using ClinicEz.Clinic.Application.Features.Dispensing.DTOs;
using ClinicEz.Clinic.Domain.Common;
using ClinicEz.Clinic.Domain.Entities;

namespace ClinicEz.Clinic.Application.Features.Triage.DTOs;

public static class TriageVitalsMapper
{
    public static TriageVitalsDto ToDto(
        PatientVitals vitals,
        QueueItem? queueItem = null,
        IReadOnlyList<ClinicDispensingLogDto>? dispensedItems = null,
        string? tenantIdFallback = null)
    {
        ArgumentNullException.ThrowIfNull(vitals);

        var resolvedTenantId = string.IsNullOrEmpty(vitals.TenantId)
            ? (tenantIdFallback ?? vitals.TenantId ?? string.Empty)
            : vitals.TenantId;

        return new TriageVitalsDto(
            Id: vitals.Id,
            TenantId: resolvedTenantId,
            ClinicId: vitals.ClinicId,
            QueueItemId: vitals.QueueItemId,
            PatientId: vitals.PatientId,
            NurseId: vitals.NurseId,
            RecordedByNurseName: vitals.RecordedByNurseName,
            RecordedAt: vitals.RecordedAt,
            SystolicBp: vitals.SystolicBp,
            DiastolicBp: vitals.DiastolicBp,
            HeartRateBpm: vitals.HeartRateBpm,
            TemperatureCelsius: vitals.TemperatureCelsius,
            RespiratoryRateBreathsPerMin: vitals.RespiratoryRateBreathsPerMin,
            OxygenSaturationPercent: vitals.OxygenSaturationPercent,
            HeightCm: vitals.HeightCm,
            WeightKg: vitals.WeightKg,
            Bmi: vitals.Bmi,
            PainScore: vitals.PainScore,
            Notes: vitals.Notes,
            VisualAcuityLeft: vitals.VisualAcuityLeft,
            VisualAcuityRight: vitals.VisualAcuityRight,
            HeadCircumferenceCm: vitals.HeadCircumferenceCm,
            MidUpperArmCircumferenceCm: vitals.MidUpperArmCircumferenceCm,
            IsMeasuredRecumbent: vitals.IsMeasuredRecumbent,
            ZScoreWeightForAge: vitals.ZScoreWeightForAge,
            ZScoreLengthForAge: vitals.ZScoreLengthForAge,
            ZScoreWeightForLength: vitals.ZScoreWeightForLength,
            GrowthZScoreCategory: vitals.GrowthZScoreCategory,
            GrowthZScoreCode: vitals.GrowthZScoreCode,
            WaistCircumferenceCm: vitals.WaistCircumferenceCm,
            HipCircumferenceCm: vitals.HipCircumferenceCm,
            BodyLengthCm: vitals.BodyLengthCm,
            SkinfoldThicknessMm: vitals.SkinfoldThicknessMm,
            LimbsCircumferenceCm: vitals.LimbsCircumferenceCm,
            PreAssessmentNotes: vitals.PreAssessmentNotes,
            PreAssessmentRemarks: vitals.PreAssessmentRemarks,
            TriageAcuityReason: vitals.TriageAcuityReason,
            HomeInstructions: vitals.HomeInstructions,
            RosCategory: vitals.RosCategory?.ToString(),
            RosCategoryLabel: vitals.RosCategory.HasValue
                ? RosCategoryHelper.ToDisplayLabel(vitals.RosCategory.Value)
                : null,
            ChiefComplaint: queueItem?.ChiefComplaint,
            DispensedItems: dispensedItems,
            ConsultationEncounterId: vitals.ConsultationEncounterId,
            BloodGlucoseRandomMgDl: vitals.BloodGlucoseRandomMgDl,
            VisionChartTypeCode: vitals.VisionChartTypeCode,
            VisionBothEyes: vitals.VisionBothEyes,
            VisionCorrectedLeft: vitals.VisionCorrectedLeft,
            VisionCorrectedRight: vitals.VisionCorrectedRight,
            VisionCorrectedBoth: vitals.VisionCorrectedBoth,
            NearVisionLeft: vitals.NearVisionLeft,
            NearVisionRight: vitals.NearVisionRight,
            NearVisionBoth: vitals.NearVisionBoth,
            VisualAcuityRemarks: vitals.VisualAcuityRemarks,
            HasSamFormAccomplished: vitals.HasSamFormAccomplished,
            SamFormCode: vitals.SamFormCode);
    }
}
