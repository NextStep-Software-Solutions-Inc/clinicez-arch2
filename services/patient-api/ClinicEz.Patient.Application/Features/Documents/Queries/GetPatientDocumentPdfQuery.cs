using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Records.DTOs;
using ClinicEz.Patient.Domain.Common;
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

        var token = SafeFilenameToken(rx.PrescriptionNumber, rx.PrescriptionId.ToString("N")[..8]);
        var fallbackFileName = $"Prescription-{token}.pdf";
        if (await TryStreamStoredOfficialFileAsync(rx, request.PatientId, fallbackFileName, ct) is { } stored)
            return stored;

        var bytes = _pdfGenerator.GeneratePrescriptionPdf(rx, patient);
        return new DecryptedFileStreamResult(new MemoryStream(bytes), "application/pdf", fallbackFileName);
    }

    private async Task<DecryptedFileStreamResult> BuildLabRequestAsync(
        GetPatientDocumentPdfQuery request,
        Domain.Entities.Patient? patient,
        CancellationToken ct)
    {
        var slip = await _documents.GetLabSlipAsync(request.PatientId, request.DocumentId, ct)
            ?? throw new NotFoundException($"Lab request '{request.DocumentId}' was not found.");

        var token = SafeFilenameToken(slip.AccessionNumber, slip.RequisitionId.ToString("N")[..8]);
        var fallbackFileName = $"LabRequest-{token}.pdf";
        if (await TryStreamStoredOfficialFileAsync(slip, request.PatientId, fallbackFileName, ct) is { } stored)
            return stored;

        var bytes = _pdfGenerator.GenerateLabRequestPdf(slip, patient);
        return new DecryptedFileStreamResult(new MemoryStream(bytes), "application/pdf", fallbackFileName);
    }

    private async Task<DecryptedFileStreamResult> BuildMedicalCertificateAsync(
        GetPatientDocumentPdfQuery request,
        Domain.Entities.Patient? patient,
        CancellationToken ct)
    {
        var cert = await _documents.GetCertificateAsync(request.PatientId, request.DocumentId, ct)
            ?? throw new NotFoundException($"Medical certificate '{request.DocumentId}' was not found.");

        var token = SafeFilenameToken(cert.CertificateNumber, cert.CertificateId.ToString("N")[..8]);
        var fallbackFileName = $"MedicalCertificate-{token}.pdf";
        if (await TryStreamStoredOfficialFileAsync(cert, request.PatientId, fallbackFileName, ct) is { } stored)
            return stored;

        var bytes = _pdfGenerator.GenerateMedicalCertificatePdf(cert, patient);
        return new DecryptedFileStreamResult(new MemoryStream(bytes), "application/pdf", fallbackFileName);
    }

    private async Task<DecryptedFileStreamResult> BuildReferralLetterAsync(
        GetPatientDocumentPdfQuery request,
        Domain.Entities.Patient? patient,
        CancellationToken ct)
    {
        var referral = await _documents.GetReferralLetterAsync(request.PatientId, request.DocumentId, ct)
            ?? throw new NotFoundException($"Referral letter '{request.DocumentId}' was not found.");

        var token = SafeFilenameToken(referral.ReferralNumber, referral.ReferralId.ToString("N")[..8]);
        var fallbackFileName = $"ReferralLetter-{token}.pdf";
        if (await TryStreamStoredOfficialFileAsync(referral, request.PatientId, fallbackFileName, ct) is { } stored)
            return stored;

        var bytes = _pdfGenerator.GenerateReferralLetterPdf(referral, patient);
        return new DecryptedFileStreamResult(new MemoryStream(bytes), "application/pdf", fallbackFileName);
    }

    private async Task<DecryptedFileStreamResult> BuildLabResultAsync(
        GetPatientDocumentPdfQuery request,
        Domain.Entities.Patient? patient,
        CancellationToken ct)
    {
        var report = await _documents.GetLabReportAsync(request.PatientId, request.DocumentId, ct)
            ?? throw new NotFoundException($"Lab result '{request.DocumentId}' was not found.");

        var token = SafeFilenameToken(report.Title, report.ReportId.ToString("N")[..8]);
        var fallbackFileName = $"LabResult-{token}.pdf";
        if (await TryStreamStoredOfficialFileAsync(report, request.PatientId, fallbackFileName, ct) is { } stored)
            return stored;

        var bytes = _pdfGenerator.GenerateLabResultPdf(report, patient);
        return new DecryptedFileStreamResult(new MemoryStream(bytes), "application/pdf", fallbackFileName);
    }

    private async Task<DecryptedFileStreamResult?> TryStreamStoredOfficialFileAsync(
        IPatientEncryptedDocumentFile document,
        Guid patientId,
        string fallbackFileName,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(document.FileStorageKey) || _storage is null)
            return null;

        Stream encryptedStream;
        try
        {
            encryptedStream = await _storage.OpenReadStreamAsync(document.FileStorageKey, ct);
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            return null;
        }

        await using (encryptedStream)
        {
            if (!string.IsNullOrWhiteSpace(document.WrappedKeyJson) && _encryption is not null)
            {
                var decryptedStream = await _encryption.DecryptToStreamAsync(
                    encryptedStream,
                    document.EncryptionIvBase64 ?? string.Empty,
                    document.EncryptionTagBase64 ?? string.Empty,
                    document.WrappedKeyJson,
                    patientId,
                    ct);
                decryptedStream.Position = 0;
                return new DecryptedFileStreamResult(
                    decryptedStream,
                    document.FileContentType ?? "application/pdf",
                    document.FileName ?? fallbackFileName);
            }

            var memoryStream = new MemoryStream();
            await encryptedStream.CopyToAsync(memoryStream, ct);
            memoryStream.Position = 0;
            return new DecryptedFileStreamResult(
                memoryStream,
                document.FileContentType ?? "application/pdf",
                document.FileName ?? fallbackFileName);
        }
    }

    private static string SafeFilenameToken(string? raw, string fallback)
    {
        if (string.IsNullOrWhiteSpace(raw)) return fallback;
        var chars = raw.Trim().Select(ch => char.IsLetterOrDigit(ch) || ch == '-' || ch == '_' ? ch : '-').ToArray();
        var cleaned = new string(chars).Trim('-');
        return string.IsNullOrWhiteSpace(cleaned) ? fallback : cleaned[..Math.Min(cleaned.Length, 48)];
    }
}
