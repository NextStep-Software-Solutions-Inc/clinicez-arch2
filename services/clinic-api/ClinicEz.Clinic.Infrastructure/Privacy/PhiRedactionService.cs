using ClinicEz.Clinic.Application.Common.Privacy;
using ClinicEz.Shared.Auditing;

namespace ClinicEz.Clinic.Infrastructure.Privacy;

/// <summary>
/// High-performance, thread-safe PHI redaction engine implementing strict compliance with
/// the Philippine Data Privacy Act of 2012 (RA 10173) and HIPAA privacy rules.
/// </summary>
public sealed class PhiRedactionService : IPhiRedactionService
{
    public const string ClinicalRedactedToken = AuditRedactionEngine.ClinicalRedactedToken;
    public const string SecretRedactedToken = AuditRedactionEngine.SecretRedactedToken;

    public string MaskPatientName(string? name) => AuditRedactionEngine.MaskPatientName(name);

    public string MaskPhilHealthPin(string? pin) => AuditRedactionEngine.MaskPhilHealthPin(pin);

    public string MaskPhoneNumber(string? phone) => AuditRedactionEngine.MaskPhoneNumber(phone);

    public string MaskEmail(string? email) => AuditRedactionEngine.MaskEmail(email);

    public string ComputeTextChecksum(string? text) => AuditRedactionEngine.ComputeTextChecksum(text);

    public string RedactPayloadJson(string? rawJson) => AuditRedactionEngine.RedactPayloadJson(rawJson);
}
