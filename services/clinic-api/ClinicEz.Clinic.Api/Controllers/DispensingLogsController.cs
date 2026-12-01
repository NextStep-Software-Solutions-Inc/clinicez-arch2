using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Authorization;
using ClinicEz.Clinic.Application.Features.Dispensing.Commands;
using ClinicEz.Clinic.Application.Features.Dispensing.DTOs;
using ClinicEz.Clinic.Application.Features.Dispensing.Queries;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Shared.Common;
using MediatR;
using Microsoft.AspNetCore.Mvc;

namespace ClinicEz.Clinic.Api.Controllers;

[ApiController]
[Route("api/v1/dispensing-logs")]
public sealed class DispensingLogsController : ControllerBase
{
    private readonly ISender _sender;

    public DispensingLogsController(ISender sender)
    {
        _sender = sender;
    }

    [HttpGet]
    [HasPermission(ClinicPermissions.TriageRead)]
    public async Task<ActionResult<ApiResponse<IReadOnlyList<ClinicDispensingLogDto>>>> GetDispensingLogs(
        [FromQuery] DateTime? startDate,
        [FromQuery] DateTime? endDate,
        [FromQuery] string? source,
        [FromQuery] bool? unreviewedOnly,
        [FromQuery] Guid? patientId,
        [FromQuery] Guid? queueItemId,
        [FromQuery] string? rosCategory,
        [FromQuery] string? search,
        [FromQuery] string? reviewStatus = null,
        CancellationToken ct = default)
    {
        var result = await _sender.Send(new GetClinicDispensingLogsQuery(
            startDate,
            endDate,
            source,
            unreviewedOnly,
            patientId,
            queueItemId,
            rosCategory,
            search,
            reviewStatus), ct);

        return Ok(ApiResponse<IReadOnlyList<ClinicDispensingLogDto>>.Success(result));
    }

    [HttpPost("{id:guid}/review")]
    [HasPermission(ClinicPermissions.ConsultationsSign)]
    public async Task<ActionResult<ApiResponse<ClinicDispensingLogDto>>> ReviewDispensingLog(
        Guid id,
        [FromBody] ReviewDispensingLogRequest? request,
        CancellationToken ct)
    {
        var result = await _sender.Send(new ReviewClinicDispensingLogCommand(
            id,
            request?.DoctorId,
            request?.DoctorName,
            request?.ReviewNotes,
            request?.InterventionFlagged ?? false), ct);

        return Ok(ApiResponse<ClinicDispensingLogDto>.Success(result, "Dispensing log reviewed by physician."));
    }

    [HttpPost("review-batch")]
    [HasPermission(ClinicPermissions.ConsultationsSign)]
    public async Task<ActionResult<ApiResponse<List<ClinicDispensingLogDto>>>> BatchReviewDispensingLogs(
        [FromBody] BatchReviewDispensingLogsRequest request,
        CancellationToken ct)
    {
        var result = await _sender.Send(new BatchReviewClinicDispensingLogsCommand(
            request.LogIds,
            request.ReviewNotes,
            request.InterventionFlagged), ct);

        var message = result.Count == 1
            ? "1 dispensing log reviewed by physician."
            : $"{result.Count} dispensing logs reviewed by physician.";

        return Ok(ApiResponse<List<ClinicDispensingLogDto>>.Success(result, message));
    }

    [HttpPost("{id:guid}/resolve-intervention")]
    [HasPermission(ClinicPermissions.ConsultationsSign)]
    public async Task<ActionResult<ApiResponse<ClinicDispensingLogDto>>> ResolveDispensingIntervention(
        Guid id,
        [FromBody] ResolveDispensingInterventionRequest request,
        CancellationToken ct)
    {
        var result = await _sender.Send(new ResolveDispensingInterventionCommand(
            id,
            request.ResolutionNotes), ct);

        return Ok(ApiResponse<ClinicDispensingLogDto>.Success(result, "Dispensing intervention marked as resolved."));
    }
}

public sealed record ReviewDispensingLogRequest(
    Guid? DoctorId = null,
    string? DoctorName = null,
    string? ReviewNotes = null,
    bool InterventionFlagged = false);

public sealed record BatchReviewDispensingLogsRequest(
    List<Guid> LogIds,
    string? ReviewNotes = null,
    bool InterventionFlagged = false);

public sealed record ResolveDispensingInterventionRequest(
    string ResolutionNotes);
