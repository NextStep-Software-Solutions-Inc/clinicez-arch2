using ClinicEz.Patient.Domain.Common;
using ClinicEz.Patient.Domain.Enums;

namespace ClinicEz.Patient.Domain.Entities;

public sealed class BookingDraft : BaseEntity, ISyncable
{
    public Guid ClientId { get; set; }
    public Guid PatientId { get; set; }
    public Patient Patient { get; set; } = null!;
    public Guid ClinicId { get; set; }
    public Clinic Clinic { get; set; } = null!;
    public Guid? ProviderId { get; set; }
    public string? ProviderName { get; set; }
    public Guid? OrganizationId { get; set; }
    public Organization? Organization { get; set; }

    public DateOnly? PreferredDate { get; set; }
    public string? PreferredTime { get; set; }
    public string AppointmentType { get; set; } = "InPerson";
    public string? Reason { get; set; }
    public string? ChiefComplaint { get; set; }
    public string? Notes { get; set; }
    public bool TermsAccepted { get; set; } = false;
    public DateTime? TermsAcceptedAtUtc { get; set; }
    /// <summary>JSON array of ShareableFieldKey values the patient consents to share.</summary>
    public string ShareFieldsJson { get; set; } = "[]";

    /// <summary>Record sections (beyond demographics) the patient chose to send with the booking; stored as scope names.</summary>
    public AccessScopes ShareSections { get; set; }
    public string AttachedFileIdsJson { get; set; } = "[]";
    public BookingDraftStatus Status { get; set; } = BookingDraftStatus.Draft;
}
