using System;
using System.IO;
using System.Linq;
using ClinicEz.Patient.Api.Abstractions;
using ClinicEz.Patient.Application.Common.Helpers;
using ClinicEz.Patient.Application.Common.Interfaces;
using Microsoft.Extensions.Primitives;

namespace ClinicEz.Patient.Api.Endpoints.Clinics;

public sealed class PublicDirectoryMediaEndpoints : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapGet("/clinics/{clinicId:guid}/logo", async (
                Guid clinicId,
                HttpContext httpContext,
                IStorageService storageService,
                CancellationToken ct) =>
            await ServePublicMediaAsync(
                PublicDirectoryMediaHelper.ClinicLogoKey(clinicId),
                httpContext,
                storageService,
                ct))
            .AllowAnonymous()
            .WithTags("Clinics")
            .WithName("GetPublicClinicLogo")
            .WithSummary("Stream public clinic logo")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status304NotModified)
            .Produces(StatusCodes.Status404NotFound);

        app.MapGet("/organizations/{organizationId:guid}/logo", async (
                Guid organizationId,
                HttpContext httpContext,
                IStorageService storageService,
                CancellationToken ct) =>
            await ServePublicMediaAsync(
                PublicDirectoryMediaHelper.OrganizationLogoKey(organizationId),
                httpContext,
                storageService,
                ct))
            .AllowAnonymous()
            .WithTags("Organizations")
            .WithName("GetPublicOrganizationLogo")
            .WithSummary("Stream public organization logo")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status304NotModified)
            .Produces(StatusCodes.Status404NotFound);

        app.MapGet("/providers/{providerId:guid}/avatar", async (
                Guid providerId,
                HttpContext httpContext,
                IStorageService storageService,
                CancellationToken ct) =>
            await ServePublicMediaAsync(
                PublicDirectoryMediaHelper.ProviderAvatarKey(providerId),
                httpContext,
                storageService,
                ct))
            .AllowAnonymous()
            .WithTags("Clinics")
            .WithName("GetPublicProviderAvatar")
            .WithSummary("Stream public provider avatar")
            .Produces(StatusCodes.Status200OK)
            .Produces(StatusCodes.Status304NotModified)
            .Produces(StatusCodes.Status404NotFound);
    }

    private static async Task<IResult> ServePublicMediaAsync(
        string storageKey,
        HttpContext httpContext,
        IStorageService storageService,
        CancellationToken ct)
    {
        byte[] bytes;
        try
        {
            if (!await storageService.ObjectExistsAsync(storageKey, ct))
            {
                return Results.NotFound();
            }

            bytes = await storageService.DownloadAsync(storageKey, ct);
        }
        catch (FileNotFoundException)
        {
            return Results.NotFound();
        }
        catch (Exception ex) when (ex.Message.Contains("NoSuchKey", StringComparison.OrdinalIgnoreCase) ||
                                    ex.Message.Contains("NotFound", StringComparison.OrdinalIgnoreCase))
        {
            return Results.NotFound();
        }

        if (bytes.Length == 0)
        {
            return Results.NotFound();
        }

        var contentType = PublicDirectoryMediaHelper.DetectContentType(bytes);
        if (string.IsNullOrWhiteSpace(contentType))
        {
            return Results.NotFound();
        }

        var etag = PublicDirectoryMediaHelper.ComputeETag(bytes);
        httpContext.Response.Headers.CacheControl = "public, max-age=3600";
        httpContext.Response.Headers.XContentTypeOptions = "nosniff";
        httpContext.Response.Headers.ContentSecurityPolicy = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
        httpContext.Response.Headers.ETag = $"\"{etag}\"";

        if (IsETagMatch(httpContext.Request.Headers.IfNoneMatch, etag))
        {
            return Results.StatusCode(StatusCodes.Status304NotModified);
        }

        return Results.File(bytes, contentType);
    }

    private static bool IsETagMatch(StringValues ifNoneMatchValues, string currentETag)
    {
        if (StringValues.IsNullOrEmpty(ifNoneMatchValues))
        {
            return false;
        }

        foreach (var rawHeader in ifNoneMatchValues)
        {
            if (string.IsNullOrWhiteSpace(rawHeader))
            {
                continue;
            }

            foreach (var rawTag in rawHeader.Split(',', StringSplitOptions.RemoveEmptyEntries))
            {
                var candidate = rawTag.Trim();
                if (candidate == "*")
                {
                    return true;
                }

                if (candidate.StartsWith("W/", StringComparison.OrdinalIgnoreCase))
                {
                    candidate = candidate[2..].Trim();
                }

                if (string.Equals(candidate.Trim('"'), currentETag, StringComparison.Ordinal))
                {
                    return true;
                }
            }
        }

        return false;
    }
}
