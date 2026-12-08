using System.Globalization;
using Microsoft.EntityFrameworkCore;
using ClinicEz.Patient.Application.Common.Constants;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Infrastructure.Persistence;

namespace ClinicEz.Patient.Infrastructure.Services.Jobs.Processors;

// Mobile schema fields: ageAtMenarche, cycleLength, cycleDuration, regularity, dysmenorrheaSeverity,
//   menopausalStatus, ageAtMenopause, padsPerDay, ageAtOnsetSexualActivity, currentContraceptiveMethod,
//   menstruationApplicable, gravida, para, abortion, livingChildren, lmp, deliveryCnt, deliveryType,
//   fullTermDeliveries, prematureDeliveries, pregnancyInducedHypertension, onFamilyPlanning, pregnancyApplicable
// Backend entity fields: Gravida, Para, AbortusCount, LivingChildren, LastMenstrualPeriod, Menarche,
//   IsPregnant, MenstrualCycleLengthDays, HasDysmenorrhea, Notes
internal sealed class ObstetricProfilePayload
{
    public Guid ClientId { get; set; }
    public Guid PatientId { get; set; }
    // Menstrual
    public int? AgeAtMenarche { get; set; }                    // → stored in Notes
    public int? CycleLength { get; set; }                      // → MenstrualCycleLengthDays
    public int? CycleDuration { get; set; }
    public string? Regularity { get; set; }
    public string? DysmenorrheaSeverity { get; set; }          // None/Mild/Moderate/Severe → HasDysmenorrhea
    public string? MenopausalStatus { get; set; }
    public int? AgeAtMenopause { get; set; }
    public int? PadsPerDay { get; set; }
    public int? AgeAtOnsetSexualActivity { get; set; }
    public string? CurrentContraceptiveMethod { get; set; }
    public bool MenstruationApplicable { get; set; } = true;
    // Obstetric
    public int? Gravida { get; set; }
    public int? Para { get; set; }
    public int? Abortion { get; set; }                         // → AbortusCount
    public int? LivingChildren { get; set; }
    public string? Lmp { get; set; }                           // ISO date → LastMenstrualPeriod
    public int? DeliveryCnt { get; set; }
    public string? DeliveryType { get; set; }
    public int? FullTermDeliveries { get; set; }
    public int? PrematureDeliveries { get; set; }
    public bool? PregnancyInducedHypertension { get; set; }
    public bool? OnFamilyPlanning { get; set; }
    public bool PregnancyApplicable { get; set; } = true;
    public DateTime UpdatedAt { get; set; }
}

internal sealed class PatientObstetricProfileSyncProcessor
    : SimpleListSyncProcessor<PatientObstetricProfile, ObstetricProfilePayload>
{
    public PatientObstetricProfileSyncProcessor(ApplicationDbContext ctx) : base(ctx) { }
    public override string EntityType => SyncableEntityTypes.PatientObstetricProfile;
    protected override bool UpsertOnMissingUpdate => true;

    protected override Task<PatientObstetricProfile?> FindExistingAsync(ObstetricProfilePayload p, Guid? id, CancellationToken ct)
        => FindByIdOrAsync(id, e => e.PatientId == p.PatientId || (p.ClientId != Guid.Empty && e.ClientId == p.ClientId), ct);

    protected override PatientObstetricProfile CreateFromPayload(ObstetricProfilePayload p) => new()
    {
        ClientId = p.ClientId,
        PatientId = p.PatientId,
        Gravida = p.Gravida,
        Para = p.Para,
        AbortusCount = p.Abortion,
        LivingChildren = p.LivingChildren,
        LastMenstrualPeriod = ParseDate(p.Lmp),
        MenstrualCycleLengthDays = p.CycleLength,
        HasDysmenorrhea = !string.IsNullOrWhiteSpace(p.DysmenorrheaSeverity)
                          && !string.Equals(p.DysmenorrheaSeverity.Trim(), "None", StringComparison.OrdinalIgnoreCase),
        IsPregnant = false,
        Notes = BuildObstetricNotes(p),
    };

    protected override void ApplyUpdate(PatientObstetricProfile e, ObstetricProfilePayload p)
    {
        e.Gravida = p.Gravida;
        e.Para = p.Para;
        e.AbortusCount = p.Abortion;
        e.LivingChildren = p.LivingChildren;
        e.LastMenstrualPeriod = ParseDate(p.Lmp);
        e.MenstrualCycleLengthDays = p.CycleLength;
        e.HasDysmenorrhea = !string.IsNullOrWhiteSpace(p.DysmenorrheaSeverity)
                            && !string.Equals(p.DysmenorrheaSeverity.Trim(), "None", StringComparison.OrdinalIgnoreCase);
        e.Notes = BuildObstetricNotes(p);
    }

    private static DateOnly? ParseDate(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var trimmed = raw.Trim();
        if (DateOnly.TryParseExact(trimmed, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var iso))
            return iso;
        return DateOnly.TryParse(trimmed, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed)
            ? parsed
            : null;
    }

    private static string? BuildObstetricNotes(ObstetricProfilePayload p)
    {
        var parts = new List<string>();
        if (p.AgeAtMenarche.HasValue) parts.Add($"Age at menarche: {p.AgeAtMenarche.Value}");
        if (p.CycleDuration.HasValue) parts.Add($"Cycle duration: {p.CycleDuration.Value}");
        if (!string.IsNullOrWhiteSpace(p.Regularity)) parts.Add($"Regularity: {p.Regularity.Trim()}");
        if (p.AgeAtMenopause.HasValue) parts.Add($"Age at menopause: {p.AgeAtMenopause.Value}");
        if (!string.IsNullOrWhiteSpace(p.DysmenorrheaSeverity)) parts.Add($"Dysmenorrhea: {p.DysmenorrheaSeverity.Trim()}");
        if (!string.IsNullOrWhiteSpace(p.MenopausalStatus)) parts.Add($"Menopausal: {p.MenopausalStatus.Trim()}");
        if (p.PadsPerDay.HasValue) parts.Add($"Pads per day: {p.PadsPerDay.Value}");
        if (p.AgeAtOnsetSexualActivity.HasValue) parts.Add($"Sexual activity onset: {p.AgeAtOnsetSexualActivity.Value}");
        if (!string.IsNullOrWhiteSpace(p.CurrentContraceptiveMethod)) parts.Add($"Contraceptive: {p.CurrentContraceptiveMethod.Trim()}");
        if (p.DeliveryCnt.HasValue) parts.Add($"Deliveries: {p.DeliveryCnt.Value}");
        if (!string.IsNullOrWhiteSpace(p.DeliveryType)) parts.Add($"Delivery type: {p.DeliveryType.Trim()}");
        if (p.FullTermDeliveries.HasValue) parts.Add($"Full term: {p.FullTermDeliveries.Value}");
        if (p.PrematureDeliveries.HasValue) parts.Add($"Premature: {p.PrematureDeliveries.Value}");
        if (p.PregnancyInducedHypertension.HasValue) parts.Add(p.PregnancyInducedHypertension.Value ? "PIH: Yes" : "PIH: No");
        if (p.OnFamilyPlanning.HasValue) parts.Add(p.OnFamilyPlanning.Value ? "Family planning: Yes" : "Family planning: No");
        if (!p.MenstruationApplicable) parts.Add("Menstruation applicable: No");
        if (!p.PregnancyApplicable) parts.Add("Pregnancy applicable: No");
        return parts.Count > 0 ? string.Join("; ", parts) : null;
    }

    protected override DateTime GetPayloadTimestamp(ObstetricProfilePayload p) => p.UpdatedAt;
    protected override void SetEntityId(SyncLog log, PatientObstetricProfile e) => log.EntityId = e.Id;
}
