using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Authorization;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Settings.Commands;
using ClinicEz.Clinic.Application.Features.Settings.DTOs;
using ClinicEz.Clinic.Application.Features.Settings.Queries;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Workspace;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Api.Controllers;

[ApiController]
[Route("api/v1/settings")]
[Route("api/v1/clinic/settings")]
public sealed class SettingsController : ControllerBase
{
    private readonly ISender _sender;
    private readonly IClinicDocumentPdfService? _pdfService;
    private readonly IRepository<FacilitySettings>? _settingsRepo;
    private readonly ISampleDocumentGenerator? _sampleDocGenerator;
    private readonly IClinicContext? _clinicContext;
    private readonly IWorkspaceProfileProvider? _workspaceProfiles;

    public SettingsController(
        ISender sender,
        IClinicDocumentPdfService? pdfService = null,
        IRepository<FacilitySettings>? settingsRepo = null,
        ISampleDocumentGenerator? sampleDocGenerator = null,
        IClinicContext? clinicContext = null,
        IWorkspaceProfileProvider? workspaceProfiles = null)
    {
        _sender = sender;
        _pdfService = pdfService;
        _settingsRepo = settingsRepo;
        _sampleDocGenerator = sampleDocGenerator;
        _clinicContext = clinicContext;
        _workspaceProfiles = workspaceProfiles;
    }

    [HttpGet]
    [HasPermission(ClinicPermissions.SettingsRead)]
    public async Task<ActionResult<ApiResponse<ClinicSettingsDto>>> GetSettings(CancellationToken ct)
    {
        var result = await _sender.Send(new GetClinicSettingsQuery(), ct);
        return Ok(ApiResponse<ClinicSettingsDto>.Success(result));
    }

    /// <summary>
    /// Non-sensitive operational summary (queue join settings, waiting room TV display config, kiosk toggle,
    /// PhilHealth status/accreditation, branding, and letterhead). Any authenticated clinic staff member may read it.
    /// </summary>
    [HttpGet("operations-summary")]
    [Authorize]
    public async Task<ActionResult<ApiResponse<ClinicOperationsSummaryDto>>> GetOperationsSummary(CancellationToken ct)
    {
        var result = await _sender.Send(new GetClinicOperationsSummaryQuery(), ct);
        return Ok(ApiResponse<ClinicOperationsSummaryDto>.Success(result));
    }

    [HttpGet("reception-placard-pdf")]
    [HasAnyPermission(
        ClinicPermissions.SettingsRead,
        ClinicPermissions.QueueCheckIn,
        ClinicPermissions.QueueRead,
        ClinicPermissions.PatientsWrite)]
    public async Task<IActionResult> DownloadReceptionPlacardPdf(
        [FromQuery] string? qrUrl = null,
        [FromQuery] string? joinCode = null,
        [FromQuery] string? expiresAt = null,
        CancellationToken ct = default)
    {
        if (_pdfService == null)
        {
            return StatusCode(503, "PDF service is unavailable.");
        }

        // Untrusted client qrUrl query parameter is intentionally ignored to prevent clinic-letterhead QR phishing.
        _ = qrUrl;

        var loadedSettings = _settingsRepo != null
            ? await _settingsRepo.Query().AsNoTracking().FirstOrDefaultAsync(ct)
            : null;

        var settings = loadedSettings ?? new FacilitySettings
        {
            TenantId = _clinicContext?.TenantId ?? "default",
            ClinicId = _clinicContext?.ClinicId ?? Guid.Empty,
            ClinicName = "Clinic EZ Partner Medical Clinic"
        };

        var canOverrideJoinParams = _clinicContext?.HasPermission(ClinicPermissions.SettingsManage) == true;
        string? persistedExpiresAt = null;
        if (loadedSettings?.JoinCodeExpiresAt is { } expiresAtUtc)
        {
            WorkspaceProfile? workspaceProfile = null;
            if ((string.IsNullOrWhiteSpace(loadedSettings.TimeZoneId) || string.IsNullOrWhiteSpace(loadedSettings.DateFormat)) &&
                _workspaceProfiles != null &&
                !string.IsNullOrWhiteSpace(settings.TenantId))
            {
                workspaceProfile = await _workspaceProfiles.GetAsync(settings.TenantId, ct);
            }

            var effectiveTimeZoneId = ClinicTimeZoneResolver.ResolveEffectiveTimeZoneId(loadedSettings, workspaceProfile);
            var effectiveDateFormat = ClinicTimeZoneResolver.ResolveEffectiveDateFormat(loadedSettings, workspaceProfile);
            var effectiveTimeFormat = ClinicTimeZoneResolver.ResolveEffectiveTimeFormat(loadedSettings);

            persistedExpiresAt = ClinicTimeZoneResolver.FormatDateTime(
                expiresAtUtc,
                effectiveTimeZoneId,
                effectiveDateFormat,
                effectiveTimeFormat);
        }

        var effectiveJoinCode = loadedSettings != null
            ? (canOverrideJoinParams && !string.IsNullOrWhiteSpace(joinCode) ? joinCode.Trim() : loadedSettings.JoinCode)
            : (canOverrideJoinParams && !string.IsNullOrWhiteSpace(joinCode) ? joinCode.Trim() : null);

        var effectiveExpiresAt = loadedSettings != null
            ? (canOverrideJoinParams && !string.IsNullOrWhiteSpace(expiresAt) ? expiresAt.Trim() : persistedExpiresAt)
            : (canOverrideJoinParams && !string.IsNullOrWhiteSpace(expiresAt) ? expiresAt.Trim() : null);

        // Always pass string.Empty for qrUrl so ClinicDocumentPdfService computes the authoritative server URL.
        var pdfBytes = _pdfService.GenerateReceptionPlacardPdf(settings, string.Empty, effectiveJoinCode, effectiveExpiresAt);
        return File(pdfBytes, "application/pdf", "ReceptionPlacard.pdf");
    }

    [HttpGet("sample-document-pdf")]
    [HasPermission(ClinicPermissions.SettingsRead)]
    public async Task<IActionResult> DownloadSampleDocumentPdf(
        [FromQuery] string docType = "Medical Certificate",
        [FromQuery] bool wet = false,
        [FromQuery] string? paperSize = null,
        CancellationToken ct = default)
    {
        if (_sampleDocGenerator == null)
        {
            return StatusCode(503, "Sample document generator is unavailable.");
        }

        var settings = _settingsRepo != null
            ? await _settingsRepo.Query().FirstOrDefaultAsync(ct)
            : null;

        settings ??= new FacilitySettings
        {
            TenantId = "default",
            ClinicName = "Clinic EZ Partner Medical Clinic",
            LetterheadHeader = "CLINIC EZ HEALTHCARE CENTER",
            LetterheadAddress = "124 Rizal Avenue, San Pedro, Laguna",
            LetterheadContact = "Tel: (02) 8876-5432 • Mobile: +63 917 123 4567"
        };

        var (pdfBytes, fileName) = _sampleDocGenerator.GenerateSamplePdf(docType, wet, paperSize, settings);
        return File(pdfBytes, "application/pdf", fileName);
    }

    /// <summary>
    /// Workspace brand (display name, logo, accent) and regional defaults inherited from the tenant's workspace.
    /// Any signed-in staff member may read it - the console uses it to theme itself.
    /// Returns HTTP 200 with null data when no workspace profile has been synced yet so the workstation falls back cleanly without 404 console noise.
    /// </summary>
    [HttpGet("workspace-profile")]
    [Authorize]
    public async Task<ActionResult<ApiResponse<WorkspaceProfile?>>> GetWorkspaceProfile(CancellationToken ct)
    {
        var profile = await _sender.Send(new GetWorkspaceProfileQuery(), ct);
        return Ok(ApiResponse<WorkspaceProfile?>.Success(profile));
    }

    [HttpPut]
    [HasPermission(ClinicPermissions.SettingsManage)]
    public async Task<ActionResult<ApiResponse<ClinicSettingsDto>>> UpdateSettings(
        [FromBody] UpdateClinicSettingsCommand command,
        CancellationToken ct)
    {
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<ClinicSettingsDto>.Success(result, "Clinic preferences updated successfully."));
    }

    [HttpPost("philhealth/override")]
    [HasPermission(ClinicPermissions.SettingsManage)]
    public async Task<ActionResult<ApiResponse<ClinicSettingsDto>>> OverridePhilHealth(
        [FromBody] OverridePhilHealthSettingsCommand command,
        CancellationToken ct)
    {
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<ClinicSettingsDto>.Success(result, "Clinic PhilHealth credentials overridden successfully."));
    }

    [HttpPost("philhealth/revert")]
    [HasPermission(ClinicPermissions.SettingsManage)]
    public async Task<ActionResult<ApiResponse<ClinicSettingsDto>>> RevertPhilHealthToBranch(
        [FromQuery] bool skipPendingVerificationSync = false,
        CancellationToken ct = default)
    {
        var result = await _sender.Send(new RevertPhilHealthToBranchCommand(skipPendingVerificationSync), ct);
        return Ok(ApiResponse<ClinicSettingsDto>.Success(result, "Clinic PhilHealth settings reverted to branch baseline."));
    }
}
