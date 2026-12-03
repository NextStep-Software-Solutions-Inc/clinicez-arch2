using Microsoft.EntityFrameworkCore;
using ClinicEz.Patient.Application.Common.Constants;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Infrastructure.Persistence;

namespace ClinicEz.Patient.Infrastructure.Services.Jobs.Processors;

// Mobile schema fields: tobaccoStatus, cigsPerDay, packYears, quitDate, otherTobaccoProducts,
//   alcoholUseLevel, alcoholType, alcoholFrequencyDaysPerWeek, alcoholQuantityPerOccasion,
//   substanceUse, substanceName, substanceRoute, substanceFrequency,
//   activityLevel, exerciseType, exerciseFrequencyDaysPerWeek,
//   dietPattern, foodRestrictions, sleepAvgHours, sleepQuality,
//   isSexuallyActive, waterIntake, caffeineUse, dailyScreenTime
// Backend entity fields: SmokingStatus, CigsPerDay, ..., AlcoholUse, ..., UsesSubstances, ...
internal sealed class SocialHistoryPayload
{
    public Guid ClientId { get; set; }
    public Guid PatientId { get; set; }
    // Mobile: "tobaccoStatus" (Never/Former/Current) → backend SmokingStatus enum
    public string? TobaccoStatus { get; set; }
    // Also accept the old backend name for backward compat
    public string? SmokingStatus { get; set; }
    public int? CigsPerDay { get; set; }
    public decimal? PackYears { get; set; }
    public string? QuitDate { get; set; }           // ISO date string
    public string? OtherTobaccoProducts { get; set; }
    // Mobile: "alcoholUseLevel" → backend AlcoholUse enum
    public string? AlcoholUseLevel { get; set; }
    public string? AlcoholUse { get; set; }         // backend compat alias
    public string? AlcoholType { get; set; }
    public int? AlcoholFrequencyDaysPerWeek { get; set; }
    public int? AlcoholQuantityPerOccasion { get; set; }
    // Mobile: "substanceUse" (boolean) → backend UsesSubstances
    public bool? SubstanceUse { get; set; }
    public bool? UsesSubstances { get; set; }       // backend compat alias
    public string? SubstanceName { get; set; }
    public string? SubstanceRoute { get; set; }
    public string? SubstanceFrequency { get; set; }
    public string? ActivityLevel { get; set; }
    public string? ExerciseType { get; set; }
    public int? ExerciseFrequencyDaysPerWeek { get; set; }
    public string? DietPattern { get; set; }
    public string? FoodRestrictions { get; set; }
    public decimal? SleepAvgHours { get; set; }
    public string? SleepQuality { get; set; }
    public bool? IsSexuallyActive { get; set; }
    public string? WaterIntake { get; set; }
    // Mobile-only fields stored in OccupationalHazards as JSON note
    public string? CaffeineUse { get; set; }
    public string? DailyScreenTime { get; set; }
    public string? OccupationalHazards { get; set; }
    public DateTime UpdatedAt { get; set; }
}

internal sealed class PatientSocialHistorySyncProcessor
    : SimpleListSyncProcessor<PatientSocialHistory, SocialHistoryPayload>
{
    public PatientSocialHistorySyncProcessor(ApplicationDbContext ctx) : base(ctx) { }
    public override string EntityType => SyncableEntityTypes.PatientSocialHistory;
    protected override bool UpsertOnMissingUpdate => true;

    protected override Task<PatientSocialHistory?> FindExistingAsync(SocialHistoryPayload p, Guid? id, CancellationToken ct)
        => FindByIdOrAsync(id, e => e.PatientId == p.PatientId || (p.ClientId != Guid.Empty && e.ClientId == p.ClientId), ct);

    protected override PatientSocialHistory CreateFromPayload(SocialHistoryPayload p) => new()
    {
        ClientId = p.ClientId, PatientId = p.PatientId,
        // Resolve dual-named fields (mobile name takes priority)
        SmokingStatus = ParseSmokingStatus(p.TobaccoStatus ?? p.SmokingStatus),
        CigsPerDay = p.CigsPerDay, PackYears = p.PackYears,
        QuitDate = DateOnly.TryParse(p.QuitDate, out var qd) ? qd : null,
        OtherTobaccoProducts = p.OtherTobaccoProducts,
        AlcoholUse = ParseAlcoholUse(p.AlcoholUseLevel ?? p.AlcoholUse),
        AlcoholType = p.AlcoholType,
        AlcoholFrequencyDaysPerWeek = p.AlcoholFrequencyDaysPerWeek,
        AlcoholQuantityPerOccasion = p.AlcoholQuantityPerOccasion,
        UsesSubstances = p.SubstanceUse ?? p.UsesSubstances ?? false,
        SubstanceName = p.SubstanceName, SubstanceRoute = p.SubstanceRoute, SubstanceFrequency = p.SubstanceFrequency,
        ActivityLevel = ParseActivityLevel(p.ActivityLevel),
        ExerciseType = p.ExerciseType, ExerciseFrequencyDaysPerWeek = p.ExerciseFrequencyDaysPerWeek,
        DietPattern = p.DietPattern, FoodRestrictions = p.FoodRestrictions,
        SleepAvgHours = p.SleepAvgHours,
        SleepQuality = ParseSleepQuality(p.SleepQuality),
        IsSexuallyActive = p.IsSexuallyActive, WaterIntake = p.WaterIntake,
        OccupationalHazards = BuildExtendedNotes(p),
    };

    protected override void ApplyUpdate(PatientSocialHistory e, SocialHistoryPayload p)
    {
        e.SmokingStatus = ParseSmokingStatus(p.TobaccoStatus ?? p.SmokingStatus) ?? e.SmokingStatus;
        e.CigsPerDay = p.CigsPerDay; e.PackYears = p.PackYears;
        e.QuitDate = DateOnly.TryParse(p.QuitDate, out var qd) ? qd : e.QuitDate;
        e.OtherTobaccoProducts = p.OtherTobaccoProducts;
        e.AlcoholUse = ParseAlcoholUse(p.AlcoholUseLevel ?? p.AlcoholUse) ?? e.AlcoholUse;
        e.AlcoholType = p.AlcoholType;
        e.AlcoholFrequencyDaysPerWeek = p.AlcoholFrequencyDaysPerWeek;
        e.AlcoholQuantityPerOccasion = p.AlcoholQuantityPerOccasion;
        e.UsesSubstances = p.SubstanceUse ?? p.UsesSubstances ?? e.UsesSubstances;
        e.SubstanceName = p.SubstanceName; e.SubstanceRoute = p.SubstanceRoute; e.SubstanceFrequency = p.SubstanceFrequency;
        e.ActivityLevel = ParseActivityLevel(p.ActivityLevel) ?? e.ActivityLevel;
        e.ExerciseType = p.ExerciseType; e.ExerciseFrequencyDaysPerWeek = p.ExerciseFrequencyDaysPerWeek;
        e.DietPattern = p.DietPattern; e.FoodRestrictions = p.FoodRestrictions;
        e.SleepAvgHours = p.SleepAvgHours;
        e.SleepQuality = ParseSleepQuality(p.SleepQuality) ?? e.SleepQuality;
        e.IsSexuallyActive = p.IsSexuallyActive; e.WaterIntake = p.WaterIntake;
        e.OccupationalHazards = BuildExtendedNotes(p);
    }

    // Mobile enum & EHR option labels → backend SmokingStatus enum
    private static SmokingStatus? ParseSmokingStatus(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var trimmed = value.Trim();
        if (Enum.TryParse<SmokingStatus>(trimmed, true, out var s)) return s;
        var lower = trimmed.ToLowerInvariant();
        if (lower.Contains("never")) return Domain.Enums.SmokingStatus.NeverSmoked;
        if (lower.Contains("former") || lower.Contains("quit")) return Domain.Enums.SmokingStatus.FormerSmoker;
        if (lower.Contains("current")) return Domain.Enums.SmokingStatus.CurrentSmoker;
        return null;
    }

    private static AlcoholUse? ParseAlcoholUse(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var trimmed = value.Trim();
        if (Enum.TryParse<AlcoholUse>(trimmed, true, out var au)) return au;
        return trimmed.ToLowerInvariant() switch
        {
            "none" or "never" => Domain.Enums.AlcoholUse.Never,
            "occasional" or "social" or "light" => Domain.Enums.AlcoholUse.Occasional,
            "moderate" => Domain.Enums.AlcoholUse.Moderate,
            "heavy" => Domain.Enums.AlcoholUse.Heavy,
            _ => null,
        };
    }

    private static ActivityLevel? ParseActivityLevel(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var trimmed = value.Trim();
        if (Enum.TryParse<ActivityLevel>(trimmed, true, out var al)) return al;
        var lower = trimmed.ToLowerInvariant();
        if (lower.Contains("sedentary")) return Domain.Enums.ActivityLevel.Sedentary;
        if (lower.Contains("light")) return Domain.Enums.ActivityLevel.LightlyActive;
        if (lower.Contains("moderate")) return Domain.Enums.ActivityLevel.ModeratelyActive;
        if (lower.Contains("vigorous") || lower.Contains("very") || lower.Contains("highly")) return Domain.Enums.ActivityLevel.VeryActive;
        return null;
    }

    private static SleepQuality? ParseSleepQuality(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var trimmed = value.Trim();
        if (Enum.TryParse<SleepQuality>(trimmed, true, out var sq)) return sq;
        var lower = trimmed.ToLowerInvariant();
        if (lower.Contains("good") || lower.Contains("restful") || lower.Contains("adequate")) return Domain.Enums.SleepQuality.Good;
        if (lower.Contains("fair") || lower.Contains("irregular") || lower.Contains("short")) return Domain.Enums.SleepQuality.Fair;
        if (lower.Contains("poor") || lower.Contains("disturbed") || lower.Contains("insomnia") || lower.Contains("difficulty")) return Domain.Enums.SleepQuality.Poor;
        return null;
    }

    private static string? BuildExtendedNotes(SocialHistoryPayload p)
    {
        var parts = new List<string>();
        if (!string.IsNullOrWhiteSpace(p.OccupationalHazards)) parts.Add(p.OccupationalHazards.Trim());
        if (!string.IsNullOrWhiteSpace(p.CaffeineUse)) parts.Add($"Caffeine: {p.CaffeineUse.Trim()}");
        if (!string.IsNullOrWhiteSpace(p.DailyScreenTime)) parts.Add($"Screen time: {p.DailyScreenTime.Trim()}");
        var rawAlcohol = p.AlcoholUseLevel ?? p.AlcoholUse;
        if (!string.IsNullOrWhiteSpace(rawAlcohol) && ParseAlcoholUse(rawAlcohol) is null)
            parts.Add($"Alcohol level: {rawAlcohol.Trim()}");
        return parts.Count > 0 ? string.Join("; ", parts) : null;
    }

    protected override DateTime GetPayloadTimestamp(SocialHistoryPayload p) => p.UpdatedAt;
    protected override void SetEntityId(SyncLog log, PatientSocialHistory e) => log.EntityId = e.Id;
}
