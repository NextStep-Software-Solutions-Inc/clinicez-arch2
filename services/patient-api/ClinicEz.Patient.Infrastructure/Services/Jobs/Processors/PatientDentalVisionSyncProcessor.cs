using Microsoft.EntityFrameworkCore;
using ClinicEz.Patient.Application.Common.Constants;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Infrastructure.Persistence;

namespace ClinicEz.Patient.Infrastructure.Services.Jobs.Processors;

internal sealed class DentalVisionPayload
{
    public Guid ClientId { get; set; }
    public Guid PatientId { get; set; }
    public string? DentistName { get; set; }
    public string? DentistClinic { get; set; }
    public string? OrthodonticDevice { get; set; }
    public string? EyeDoctorName { get; set; }
    public string? CorrectiveLenses { get; set; }
    public DateTime UpdatedAt { get; set; }
}

internal sealed class PatientDentalVisionSyncProcessor
    : SimpleListSyncProcessor<PatientDentalVision, DentalVisionPayload>
{
    public PatientDentalVisionSyncProcessor(ApplicationDbContext ctx) : base(ctx) { }
    public override string EntityType => SyncableEntityTypes.PatientDentalVision;
    protected override bool UpsertOnMissingUpdate => true;

    protected override Task<PatientDentalVision?> FindExistingAsync(DentalVisionPayload p, Guid? id, CancellationToken ct)
        => FindByIdOrAsync(id, e => e.PatientId == p.PatientId || (p.ClientId != Guid.Empty && e.ClientId == p.ClientId), ct);

    protected override PatientDentalVision CreateFromPayload(DentalVisionPayload p) => new()
    {
        ClientId = p.ClientId, PatientId = p.PatientId, DentistName = p.DentistName, DentistClinic = p.DentistClinic,
        OrthodonticDevice = p.OrthodonticDevice, EyeDoctorName = p.EyeDoctorName,
        CorrectiveLenses = ParseCorrectiveLenses(p.CorrectiveLenses),
    };

    protected override void ApplyUpdate(PatientDentalVision e, DentalVisionPayload p)
    {
        e.DentistName = p.DentistName; e.DentistClinic = p.DentistClinic; e.OrthodonticDevice = p.OrthodonticDevice;
        e.EyeDoctorName = p.EyeDoctorName;
        e.CorrectiveLenses = ParseCorrectiveLenses(p.CorrectiveLenses) ?? e.CorrectiveLenses;
    }

    private static CorrectiveLenses? ParseCorrectiveLenses(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var normalized = value.Trim();
        if (Enum.TryParse<CorrectiveLenses>(normalized, true, out var parsed)) return parsed;
        return normalized.ToLowerInvariant() switch
        {
            "none" => Domain.Enums.CorrectiveLenses.None,
            "glasses" or "eyeglasses" => Domain.Enums.CorrectiveLenses.Glasses,
            "contacts" or "contact lenses" => Domain.Enums.CorrectiveLenses.Contacts,
            "both" => Domain.Enums.CorrectiveLenses.Both,
            _ => null,
        };
    }

    protected override DateTime GetPayloadTimestamp(DentalVisionPayload p) => p.UpdatedAt;
    protected override void SetEntityId(SyncLog log, PatientDentalVision e) => log.EntityId = e.Id;
}
