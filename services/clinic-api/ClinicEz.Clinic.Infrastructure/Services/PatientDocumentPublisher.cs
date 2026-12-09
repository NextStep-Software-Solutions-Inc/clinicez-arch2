using System;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Services;

public sealed class PatientDocumentPublisher : IPatientDocumentPublisher
{
    /// <summary>Raw byte ceiling so base64 (~6.67 MiB) stays safely beneath Interop Hub's 8 MiB envelope limit.</summary>
    public const int MaxOfficialPdfRawBytes = 5 * 1024 * 1024;

    private readonly ClinicPatientAddressResolver _addresses;
    private readonly IInteropPublisher _publisher;
    private readonly ILogger<PatientDocumentPublisher>? _logger;

    public PatientDocumentPublisher(
        ClinicPatientAddressResolver addresses,
        IInteropPublisher publisher,
        ILogger<PatientDocumentPublisher>? logger = null)
    {
        _addresses = addresses;
        _publisher = publisher;
        _logger = logger;
    }

    public async Task<bool> PublishAsync(PatientDocumentDraft draft, CancellationToken ct)
    {
        var address = await _addresses.ResolveAsync(draft.ClinicId, draft.ClinicPatientId, ct);
        if (address == null) return false;

        object? normalizedBody = draft.Body switch
        {
            MedicalCertificateIssuedPayload medCert => medCert with { PatientId = address.SyncPatientId },
            ReferralLetterIssuedPayload referral => referral with { PatientId = address.SyncPatientId },
            _ => draft.Body
        };

        string? officialPdfBase64 = null;
        string? officialPdfFileName = null;
        string? officialPdfContentType = null;

        if (draft.OfficialPdfBytes is { Length: > 0 } pdfBytes)
        {
            if (pdfBytes.LongLength <= MaxOfficialPdfRawBytes)
            {
                officialPdfBase64 = Convert.ToBase64String(pdfBytes);
                officialPdfFileName = draft.OfficialPdfFileName;
                officialPdfContentType = string.IsNullOrWhiteSpace(draft.OfficialPdfContentType)
                    ? "application/pdf"
                    : draft.OfficialPdfContentType.Trim();
            }
            else
            {
                _logger?.LogWarning(
                    "Omitting official PDF for document {DocumentId} ({Kind}): {SizeBytes} bytes exceeds the {LimitBytes}-byte interop ceiling.",
                    draft.DocumentId, draft.Kind, pdfBytes.LongLength, MaxOfficialPdfRawBytes);
            }
        }

        var payload = new PatientDocumentIssuedPayload
        {
            DocumentId = draft.DocumentId,
            Kind = draft.Kind,
            PatientId = address.SyncPatientId,
            IssuerTenantId = address.Clinic.TenantId,
            IssuerFacilityId = address.Clinic.ClinicId.ToString(),
            IssuerFacilityType = FacilityType.Clinic,
            IssuerName = address.Clinic.ClinicName,
            Title = draft.Title,
            IssuedAtUtc = draft.IssuedAtUtc,
            Status = draft.Status,
            Source = draft.Source,
            Verification = draft.Verification,
            VerificationToken = draft.VerificationToken,
            VerificationUrl = draft.VerificationUrl,
            ClaimToken = draft.ClaimToken,
            Body = normalizedBody is null
                ? null
                : JsonSerializer.SerializeToElement(normalizedBody, normalizedBody.GetType(), InteropJson.Options),
            OfficialPdfBase64 = officialPdfBase64,
            OfficialPdfFileName = officialPdfFileName,
            OfficialPdfContentType = officialPdfContentType
        };

        _publisher.Enqueue(InteropTypes.PatientDocumentIssued, address.From, address.To, draft.DocumentId, payload);
        return true;
    }
}
