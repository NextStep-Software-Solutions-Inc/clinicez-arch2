using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Records.DTOs;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using MediatR;

namespace ClinicEz.Patient.Application.Features.Documents.Queries;

public enum PatientDocumentPdfKind
{
    Prescription,
    LabRequest,
    MedicalCertificate,
    ReferralLetter,
    LabResult,
}

public sealed record GetPatientDocumentPdfQuery(
    Guid PatientId,
    PatientDocumentPdfKind Kind,
    Guid DocumentId) : IRequest<DecryptedFileStreamResult>;

public sealed class GetPatientDocumentPdfQueryHandler
    : IRequestHandler<GetPatientDocumentPdfQuery, DecryptedFileStreamResult>
{
    private readonly IPatientDocumentRepository _documents;
    private readonly IPatientRepository _patients;
    private readonly IPatientDocumentPdfGenerator _pdfGenerator;
    private readonly IStorageService? _storage;
    private readonly IPatientEncryptionService? _encryption;

    public GetPatientDocumentPdfQueryHandler(
        IPatientDocumentRepository documents,
        IPatientRepository patients,
        IPatientDocumentPdfGenerator pdfGenerator,
        IStorageService? storage = null,
        IPatientEncryptionService? encryption = null)
    {
        _documents = documents;
        _patients = patients;
        _pdfGenerator = pdfGenerator;
        _storage = storage;
        _encryption = encryption;
    }

    public async Task<DecryptedFileStreamResult> Handle(
        GetPatientDocumentPdfQuery request,
        CancellationToken cancellationToken)
    {
        var patient = await _patients.GetByIdAsync(request.PatientId, cancellationToken);

        return request.Kind switch
        {
            PatientDocumentPdfKind.Prescription => await BuildPrescriptionAsync(request, patient, cancellationToken),
            PatientDocumentPdfKind.LabRequest => await BuildLabRequestAsync(request, patient, cancellationToken),
            PatientDocumentPdfKind.MedicalCertificate => await BuildMedicalCertificateAsync(request, patient, cancellationToken),
            PatientDocumentPdfKind.ReferralLetter => await BuildReferralLetterAsync(request, patient, cancellationToken),
            PatientDocumentPdfKind.LabResult => await BuildLabResultAsync(request, patient, cancellationToken),
            _ => throw new NotFoundException("Document type is not supported.")
        };
    }

    private async Task<DecryptedFileStreamResult> BuildPrescriptionAsync(
        GetPatientDocumentPdfQuery request,
        Domain.Entities.Patient? patient,
        CancellationToken ct)
    {
        var rx = await _documents.GetPrescriptionAsync(request.PatientId, request.DocumentId, ct)
            ?? throw new NotFoundException($"Prescription '{request.DocumentId}' was not found.");

        var bytes = _pdfGenerator.GeneratePrescriptionPdf(rx, patient);
        var token = SafeFilenameToken(rx.PrescriptionNumber, rx.PrescriptionId.ToString("N")[..8]);
        return new DecryptedFileStreamResult(new MemoryStream(bytes), "application/pdf", $"Prescription-{token}.pdf");
    }

    private async Task<DecryptedFileStreamResult> BuildLabRequestAsync(
        GetPatientDocumentPdfQuery request,
        Domain.Entities.Patient? patient,
        CancellationToken ct)
    {
        var slip = await _documents.GetLabSlipAsync(request.PatientId, request.DocumentId, ct)
            ?? throw new NotFoundException($"Lab request '{request.DocumentId}' was not found.");

        var bytes = _pdfGenerator.GenerateLabRequestPdf(slip, patient);
        var token = SafeFilenameToken(slip.AccessionNumber, slip.RequisitionId.ToString("N")[..8]);
        return new DecryptedFileStreamResult(new MemoryStream(bytes), "application/pdf", $"LabRequest-{token}.pdf");
    }

    private async Task<DecryptedFileStreamResult> BuildMedicalCertificateAsync(
        GetPatientDocumentPdfQuery request,
        Domain.Entities.Patient? patient,
        CancellationToken ct)
    {
        var cert = await _documents.GetCertificateAsync(request.PatientId, request.DocumentId, ct)
            ?? throw new NotFoundException($"Medical certificate '{request.DocumentId}' was not found.");

        var bytes = _pdfGenerator.GenerateMedicalCertificatePdf(cert, patient);
        var token = SafeFilenameToken(cert.CertificateNumber, cert.CertificateId.ToString("N")[..8]);
        return new DecryptedFileStreamResult(new MemoryStream(bytes), "application/pdf", $"MedicalCertificate-{token}.pdf");
    }

    private async Task<DecryptedFileStreamResult> BuildReferralLetterAsync(
        GetPatientDocumentPdfQuery request,
        Domain.Entities.Patient? patient,
        CancellationToken ct)
    {
        var referral = await _documents.GetReferralLetterAsync(request.PatientId, request.DocumentId, ct)
            ?? throw new NotFoundException($"Referral letter '{request.DocumentId}' was not found.");

        var bytes = _pdfGenerator.GenerateReferralLetterPdf(referral, patient);
        var token = SafeFilenameToken(referral.ReferralNumber, referral.ReferralId.ToString("N")[..8]);
        return new DecryptedFileStreamResult(new MemoryStream(bytes), "application/pdf", $"ReferralLetter-{token}.pdf");
    }

    private async Task<DecryptedFileStreamResult> BuildLabResultAsync(
        GetPatientDocumentPdfQuery request,
        Domain.Entities.Patient? patient,
        CancellationToken ct)
    {
        var report = await _documents.GetLabReportAsync(request.PatientId, request.DocumentId, ct)
            ?? throw new NotFoundException($"Lab result '{request.DocumentId}' was not found.");

        if (!string.IsNullOrWhiteSpace(report.FileStorageKey) && _storage is not null)
        {
            await using var encryptedStream = await _storage.OpenReadStreamAsync(report.FileStorageKey, ct);
            if (!string.IsNullOrWhiteSpace(report.WrappedKeyJson) && _encryption is not null)
            {
                var decryptedStream = await _encryption.DecryptToStreamAsync(
                    encryptedStream,
                    report.EncryptionIvBase64 ?? string.Empty,
                    report.EncryptionTagBase64 ?? string.Empty,
                    report.WrappedKeyJson,
                    request.PatientId,
                    ct);
                decryptedStream.Position = 0;
                return new DecryptedFileStreamResult(
                    decryptedStream,
                    report.FileContentType ?? "application/pdf",
                    report.FileName ?? $"LabResult-{SafeFilenameToken(report.Title, report.ReportId.ToString("N")[..8])}.pdf");
            }

            var memoryStream = new MemoryStream();
            await encryptedStream.CopyToAsync(memoryStream, ct);
            memoryStream.Position = 0;
            return new DecryptedFileStreamResult(
                memoryStream,
                report.FileContentType ?? "application/pdf",
                report.FileName ?? $"LabResult-{SafeFilenameToken(report.Title, report.ReportId.ToString("N")[..8])}.pdf");
        }

        var bytes = _pdfGenerator.GenerateLabResultPdf(report, patient);
        var token = SafeFilenameToken(report.Title, report.ReportId.ToString("N")[..8]);
        return new DecryptedFileStreamResult(new MemoryStream(bytes), "application/pdf", $"LabResult-{token}.pdf");
    }

    private static string SafeFilenameToken(string? raw, string fallback)
    {
        if (string.IsNullOrWhiteSpace(raw)) return fallback;
        var chars = raw.Trim().Select(ch => char.IsLetterOrDigit(ch) || ch == '-' || ch == '_' ? ch : '-').ToArray();
        var cleaned = new string(chars).Trim('-');
        return string.IsNullOrWhiteSpace(cleaned) ? fallback : cleaned[..Math.Min(cleaned.Length, 48)];
    }
}
