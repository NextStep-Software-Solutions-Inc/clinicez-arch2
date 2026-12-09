using ClinicEz.Patient.Api.Abstractions;
using ClinicEz.Patient.Application.Common.Errors;
using ClinicEz.Patient.Application.Features.Documents;
using ClinicEz.Patient.Application.Features.Documents.Commands.MarkPrescriptionExternallyDispensed;
using ClinicEz.Patient.Application.Features.Documents.Commands.UploadLabResult;
using ClinicEz.Patient.Application.Features.Documents.Queries;
using ClinicEz.Shared.Common;
using MediatR;
using Microsoft.AspNetCore.Mvc;

namespace ClinicEz.Patient.Api.Endpoints.Documents;

/// <summary>Rejects an uploaded file with the matching HTTP status before any of it is read into the application.</summary>
internal static class UploadedFileGuard
{
    public static IResult? Reject(IFormFile? file, string field, bool required)
    {
        if (file is null)
            return required ? Problem(StatusCodes.Status400BadRequest, field, ErrorCodes.RequiredFieldMissing, "A file is required.") : null;

        if (file.Length == 0)
            return Problem(StatusCodes.Status400BadRequest, field, ErrorCodes.RequiredFieldMissing, "The file is empty.");

        if (file.Length > PatientFileLimits.MaxFileBytes)
            return Problem(
                StatusCodes.Status413PayloadTooLarge, field, ErrorCodes.FileSizeExceeded,
                $"The file must be at most {PatientFileLimits.MaxFileBytes / (1024 * 1024)} MB.");

        if (!PatientFileLimits.IsPdfOrImage(file.ContentType))
            return Problem(
                StatusCodes.Status415UnsupportedMediaType, field, ErrorCodes.FileTypeNotAllowed,
                "Only PDF, JPEG, PNG, HEIC and WEBP files are accepted.");

        return null;
    }

    private static IResult Problem(int status, string field, string code, string message) =>
        Results.Json(ApiResponse<object>.Fail(message, [new ApiFieldError(field, code, message)]), statusCode: status);
}

public sealed class UploadLabResultEndpoint : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapPost("/patients/{patientId:guid}/lab-requests/{requisitionId:guid}/results", async (
                Guid patientId, Guid requisitionId, IFormFile? file, [FromForm] string? notes,
                ISender sender, CancellationToken ct) =>
            {
                if (UploadedFileGuard.Reject(file, "file", required: true) is { } rejection)
                    return rejection;

                await using var content = file!.OpenReadStream();
                var accepted = await sender.Send(
                    new UploadLabResultCommand(patientId, requisitionId, content, file.FileName, file.ContentType, file.Length, notes), ct);

                return Results.Json(ApiResponse<LabResultUploadAcceptedDto>.Success(accepted), statusCode: StatusCodes.Status202Accepted);
            })
            .DisableAntiforgery()
            .WithTags("Documents")
            .WithName("UploadLabResult")
            .WithSummary("Attach a result file to one of the patient's lab requests")
            .WithDescription("Multipart upload (file up to 10 MB: PDF, JPEG, PNG or HEIC). The file stays unverified until the ordering doctor reviews it.")
            .Accepts<IFormFile>("multipart/form-data")
            .Produces<ApiResponse<LabResultUploadAcceptedDto>>(StatusCodes.Status202Accepted)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound)
            .Produces<ApiResponse<object>>(StatusCodes.Status413PayloadTooLarge)
            .Produces<ApiResponse<object>>(StatusCodes.Status415UnsupportedMediaType)
            .RequireAuthorization();
    }
}

public sealed class MarkPrescriptionExternallyDispensedEndpoint : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapPost("/patients/{patientId:guid}/prescriptions/{prescriptionId:guid}/external-dispense", async (
                Guid patientId, Guid prescriptionId,
                [FromForm] string? pharmacyName, [FromForm] string? branchLocation, [FromForm] string? pharmacistName,
                [FromForm] string? receiptNumber, [FromForm] string? notes, IFormFile? receipt,
                ISender sender, CancellationToken ct) =>
            {
                if (UploadedFileGuard.Reject(receipt, "receipt", required: false) is { } rejection)
                    return rejection;

                await using var content = receipt?.OpenReadStream();
                var receiptFile = receipt is null ? null : new ReceiptFile(content!, receipt.FileName, receipt.ContentType, receipt.Length);

                var accepted = await sender.Send(new MarkPrescriptionExternallyDispensedCommand(
                    patientId, prescriptionId, pharmacyName ?? string.Empty, branchLocation, pharmacistName, receiptNumber, notes, receiptFile), ct);

                return Results.Json(ApiResponse<ExternalDispenseAcceptedDto>.Success(accepted), statusCode: StatusCodes.Status202Accepted);
            })
            .DisableAntiforgery()
            .WithTags("Documents")
            .WithName("MarkPrescriptionExternallyDispensed")
            .WithSummary("Report that a prescription was filled at a pharmacy outside Clinic EZ")
            .WithDescription("Multipart form: pharmacyName (required), branchLocation, pharmacistName, receiptNumber, notes and an optional receipt file (up to 10 MB). The issuing clinic is informed.")
            .Accepts<IFormFile>("multipart/form-data")
            .Produces<ApiResponse<ExternalDispenseAcceptedDto>>(StatusCodes.Status202Accepted)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound)
            .Produces<ApiResponse<object>>(StatusCodes.Status409Conflict)
            .Produces<ApiResponse<object>>(StatusCodes.Status413PayloadTooLarge)
            .Produces<ApiResponse<object>>(StatusCodes.Status415UnsupportedMediaType)
            .RequireAuthorization();
    }
}

internal static class DocumentPdfEndpointHelper
{
    public static async Task<IResult> ServePdfAsync(
        Guid patientId,
        Guid documentId,
        PatientDocumentPdfKind kind,
        bool? download,
        HttpContext httpContext,
        ISender sender,
        CancellationToken ct)
    {
        var result = await sender.Send(new GetPatientDocumentPdfQuery(patientId, kind, documentId), ct);
        var disposition = download == true ? "attachment" : "inline";
        var safeName = result.FileName.Replace("\"", string.Empty);
        httpContext.Response.Headers.ContentDisposition = $"{disposition}; filename=\"{safeName}\"";
        return Results.Stream(result.Stream, result.ContentType, enableRangeProcessing: true);
    }
}

public sealed class GetPrescriptionPdfEndpoint : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapGet("/patients/{patientId:guid}/documents/prescriptions/{prescriptionId:guid}/pdf", (
                Guid patientId, Guid prescriptionId, [FromQuery] bool? download, HttpContext httpContext, ISender sender, CancellationToken ct) =>
            DocumentPdfEndpointHelper.ServePdfAsync(patientId, prescriptionId, PatientDocumentPdfKind.Prescription, download, httpContext, sender, ct))
            .WithTags("Documents")
            .WithName("GetPrescriptionPdf")
            .WithSummary("Stream or download an authenticated PDF copy of a patient prescription")
            .Produces(StatusCodes.Status200OK, contentType: "application/pdf")
            .Produces<ApiResponse<object>>(StatusCodes.Status403Forbidden)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound)
            .RequireAuthorization();
    }
}

public sealed class GetLabRequestPdfEndpoint : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapGet("/patients/{patientId:guid}/documents/lab-requests/{labRequestId:guid}/pdf", (
                Guid patientId, Guid labRequestId, [FromQuery] bool? download, HttpContext httpContext, ISender sender, CancellationToken ct) =>
            DocumentPdfEndpointHelper.ServePdfAsync(patientId, labRequestId, PatientDocumentPdfKind.LabRequest, download, httpContext, sender, ct))
            .WithTags("Documents")
            .WithName("GetLabRequestPdf")
            .WithSummary("Stream or download an authenticated PDF copy of a patient lab request")
            .Produces(StatusCodes.Status200OK, contentType: "application/pdf")
            .Produces<ApiResponse<object>>(StatusCodes.Status403Forbidden)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound)
            .RequireAuthorization();
    }
}

public sealed class GetMedicalCertificatePdfEndpoint : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapGet("/patients/{patientId:guid}/documents/medical-certificates/{certificateId:guid}/pdf", (
                Guid patientId, Guid certificateId, [FromQuery] bool? download, HttpContext httpContext, ISender sender, CancellationToken ct) =>
            DocumentPdfEndpointHelper.ServePdfAsync(patientId, certificateId, PatientDocumentPdfKind.MedicalCertificate, download, httpContext, sender, ct))
            .WithTags("Documents")
            .WithName("GetMedicalCertificatePdf")
            .WithSummary("Stream or download an authenticated PDF copy of a patient medical certificate")
            .Produces(StatusCodes.Status200OK, contentType: "application/pdf")
            .Produces<ApiResponse<object>>(StatusCodes.Status403Forbidden)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound)
            .RequireAuthorization();
    }
}

public sealed class GetReferralLetterPdfEndpoint : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapGet("/patients/{patientId:guid}/documents/referral-letters/{referralId:guid}/pdf", (
                Guid patientId, Guid referralId, [FromQuery] bool? download, HttpContext httpContext, ISender sender, CancellationToken ct) =>
            DocumentPdfEndpointHelper.ServePdfAsync(patientId, referralId, PatientDocumentPdfKind.ReferralLetter, download, httpContext, sender, ct))
            .WithTags("Documents")
            .WithName("GetReferralLetterPdf")
            .WithSummary("Stream or download an authenticated PDF copy of a patient referral letter")
            .Produces(StatusCodes.Status200OK, contentType: "application/pdf")
            .Produces<ApiResponse<object>>(StatusCodes.Status403Forbidden)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound)
            .RequireAuthorization();
    }
}

public sealed class GetLabResultPdfEndpoint : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapGet("/patients/{patientId:guid}/documents/lab-results/{reportId:guid}/pdf", (
                Guid patientId, Guid reportId, [FromQuery] bool? download, HttpContext httpContext, ISender sender, CancellationToken ct) =>
            DocumentPdfEndpointHelper.ServePdfAsync(patientId, reportId, PatientDocumentPdfKind.LabResult, download, httpContext, sender, ct))
            .WithTags("Documents")
            .WithName("GetLabResultPdf")
            .WithSummary("Stream or download an authenticated PDF copy of a patient lab result")
            .Produces(StatusCodes.Status200OK, contentType: "application/pdf")
            .Produces<ApiResponse<object>>(StatusCodes.Status403Forbidden)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound)
            .RequireAuthorization();
    }
}
