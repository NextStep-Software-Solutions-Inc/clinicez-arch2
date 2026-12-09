using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Api.Abstractions;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Application.Common.Errors;
using ClinicEz.Patient.Application.Common.Helpers;
using ClinicEz.Patient.Application.Features.Patients.Commands.DeletePatientAvatar;
using ClinicEz.Patient.Application.Features.Patients.Commands.UploadPatientAvatar;
using ClinicEz.Shared.Common;
using MediatR;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;

namespace ClinicEz.Patient.Api.Endpoints.Patients;

internal static class UploadedAvatarGuard
{
    private static readonly HashSet<string> AllowedDeclaredMimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "image/jpeg",
        "image/jpg",
        "image/png",
        "image/webp",
        "application/octet-stream"
    };

    public static IResult? Reject(IFormFile? file)
    {
        if (file is null || file.Length <= 0)
        {
            const string msg = "Avatar image file is required and cannot be empty.";
            return Problem(StatusCodes.Status400BadRequest, ErrorCodes.RequiredFieldMissing, msg);
        }

        if (file.Length > PatientAvatarUrlResolver.MaxAvatarSizeBytes)
        {
            const string msg = "Avatar image exceeds the maximum allowed size of 2 MB.";
            return Problem(StatusCodes.Status413PayloadTooLarge, ErrorCodes.FileSizeExceeded, msg);
        }

        var normalizedMime = PatientAvatarUrlResolver.NormalizeContentType(file.ContentType);
        if (!string.IsNullOrWhiteSpace(normalizedMime) && !AllowedDeclaredMimeTypes.Contains(normalizedMime))
        {
            const string msg = "Only JPEG, PNG, and WebP avatar images are accepted.";
            return Problem(StatusCodes.Status415UnsupportedMediaType, ErrorCodes.FileTypeNotAllowed, msg);
        }

        return null;
    }

    public static async Task<(byte[]? Bytes, IResult? Error)> ReadBoundedBytesAsync(IFormFile file, CancellationToken ct)
    {
        await using var stream = file.OpenReadStream();
        using var ms = new MemoryStream();
        var buffer = new byte[16 * 1024];
        var total = 0;

        while (true)
        {
            var read = await stream.ReadAsync(buffer, ct);
            if (read == 0) break;

            total += read;
            if (total > PatientAvatarUrlResolver.MaxAvatarSizeBytes)
            {
                const string msg = "Avatar image exceeds the maximum allowed size of 2 MB.";
                return (null, Problem(StatusCodes.Status413PayloadTooLarge, ErrorCodes.FileSizeExceeded, msg));
            }

            ms.Write(buffer, 0, read);
        }

        if (ms.Length == 0)
        {
            const string msg = "Avatar image file is required and cannot be empty.";
            return (null, Problem(StatusCodes.Status400BadRequest, ErrorCodes.RequiredFieldMissing, msg));
        }

        return (ms.ToArray(), null);
    }

    private static IResult Problem(int status, string code, string message) =>
        Results.Json(ApiResponse<object>.Fail(message, [new ApiFieldError("file", code, message)]), statusCode: status);
}

public sealed class UploadPatientAvatarEndpoint : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapPost("/patients/{patientId:guid}/avatar", async (
                Guid patientId,
                IFormFile? file,
                ISender sender,
                CancellationToken ct) =>
            {
                if (UploadedAvatarGuard.Reject(file) is { } rejection)
                    return rejection;

                var (bytes, readError) = await UploadedAvatarGuard.ReadBoundedBytesAsync(file!, ct);
                if (readError is not null)
                    return readError;

                var dto = await sender.Send(
                    new UploadPatientAvatarCommand(
                        patientId,
                        file!.FileName,
                        file.ContentType,
                        bytes!.LongLength,
                        bytes),
                    ct);

                return Results.Ok(ApiResponse<PatientSummaryDto>.Success(dto, "Profile photo updated successfully."));
            })
            .DisableAntiforgery()
            .WithMetadata(new RequestSizeLimitAttribute(3 * 1024 * 1024))
            .WithTags("Patients")
            .WithName("UploadPatientAvatar")
            .WithSummary("Upload and envelope-encrypt patient profile avatar")
            .WithDescription("Multipart upload (file up to 2 MB: JPEG, PNG, or WebP). Encrypted with server-side PMK AES-256-GCM and stored in R2.")
            .Accepts<IFormFile>("multipart/form-data")
            .Produces<ApiResponse<PatientSummaryDto>>(StatusCodes.Status200OK)
            .Produces<ApiResponse<object>>(StatusCodes.Status400BadRequest)
            .Produces<ApiResponse<object>>(StatusCodes.Status403Forbidden)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound)
            .Produces<ApiResponse<object>>(StatusCodes.Status413PayloadTooLarge)
            .Produces<ApiResponse<object>>(StatusCodes.Status415UnsupportedMediaType)
            .RequireAuthorization();
    }
}

public sealed class DeletePatientAvatarEndpoint : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapDelete("/patients/{patientId:guid}/avatar", async (
                Guid patientId,
                ISender sender,
                CancellationToken ct) =>
            {
                var dto = await sender.Send(new DeletePatientAvatarCommand(patientId), ct);
                return Results.Ok(ApiResponse<PatientSummaryDto>.Success(dto, "Profile photo removed successfully."));
            })
            .WithTags("Patients")
            .WithName("DeletePatientAvatar")
            .WithSummary("Remove the patient's profile avatar")
            .Produces<ApiResponse<PatientSummaryDto>>(StatusCodes.Status200OK)
            .Produces<ApiResponse<object>>(StatusCodes.Status403Forbidden)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound)
            .RequireAuthorization();
    }
}
