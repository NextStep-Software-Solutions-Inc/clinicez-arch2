using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Authorization;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Allergies.Dtos;
using ClinicEz.Clinic.Application.Features.Patients.Commands;
using ClinicEz.Clinic.Application.Features.Patients.DTOs;
using ClinicEz.Clinic.Application.Features.Patients.Queries;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Common;
using MediatR;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Api.Controllers;

[ApiController]
[Route("api/v1/patients")]
public sealed class PatientsController : ControllerBase
{
    private readonly ISender _sender;
    private readonly IClinicDocumentPdfService? _pdfService;
    private readonly IRepository<FacilitySettings>? _settingsRepo;
    private readonly IRepository<StaffMember>? _staffRepo;
    private readonly IClinicContext? _clinicContext;

    public PatientsController(
        ISender sender,
        IClinicDocumentPdfService? pdfService = null,
        IRepository<FacilitySettings>? settingsRepo = null,
        IRepository<StaffMember>? staffRepo = null,
        IClinicContext? clinicContext = null)
    {
        _sender = sender;
        _pdfService = pdfService;
        _settingsRepo = settingsRepo;
        _staffRepo = staffRepo;
        _clinicContext = clinicContext;
    }

    private async Task<string> ResolvePreparedByNameAsync(CancellationToken ct)
    {
        if (_clinicContext?.StaffId is { } staffId && staffId != Guid.Empty && _staffRepo != null)
        {
            var staff = await _staffRepo.Query()
                .Where(s => s.Id == staffId)
                .Select(s => new { s.Title, s.FirstName, s.LastName })
                .FirstOrDefaultAsync(ct);

            if (staff != null)
            {
                var full = $"{staff.Title} {staff.FirstName} {staff.LastName}".Trim();
                if (!string.IsNullOrWhiteSpace(full)) return full;
            }
        }

        var claimName = User?.FindFirst("name")?.Value ?? _clinicContext?.StaffName ?? User?.Identity?.Name;
        if (!string.IsNullOrWhiteSpace(claimName) && !Guid.TryParse(claimName, out _))
        {
            return claimName;
        }

        return "Clinic Staff";
    }

    [HttpGet]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<IReadOnlyList<ClinicPatientDto>>>> GetPatients(
        [FromQuery] string? search,
        [FromQuery] bool? hasAlerts,
        [FromQuery] string? verificationStatus,
        [FromQuery] string? filterMode,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50,
        [FromQuery] Guid? staffId = null,
        [FromQuery] Guid? doctorId = null,
        [FromQuery] DateOnly? queueDate = null,
        [FromQuery] Guid[]? roomIds = null,
        [FromQuery] int? minAge = null,
        [FromQuery] int? maxAge = null,
        [FromQuery] string? sex = null,
        [FromQuery] string? queueStatus = null,
        [FromQuery] string? coverage = null,
        [FromQuery] bool includeArchived = false,
        [FromQuery] bool archivedOnly = false,
        CancellationToken ct = default)
    {
        var result = await _sender.Send(new GetClinicPatientsQuery(
            search, hasAlerts, verificationStatus, filterMode, page, pageSize,
            StaffId: staffId, DoctorId: doctorId, RoomIds: roomIds, QueueDate: queueDate,
            MinAge: minAge, MaxAge: maxAge, Sex: sex, QueueStatus: queueStatus, Coverage: coverage,
            IncludeArchived: includeArchived, ArchivedOnly: archivedOnly), ct);
        return Ok(ApiResponse<IReadOnlyList<ClinicPatientDto>>.Success(result));
    }

    [HttpGet("counts")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<PatientDirectoryCountsDto>>> GetPatientCounts(
        [FromQuery] string? search,
        [FromQuery] Guid? staffId = null,
        [FromQuery] Guid? doctorId = null,
        [FromQuery] Guid[]? roomIds = null,
        [FromQuery] DateOnly? queueDate = null,
        [FromQuery] int? minAge = null,
        [FromQuery] int? maxAge = null,
        [FromQuery] string? sex = null,
        [FromQuery] string? queueStatus = null,
        [FromQuery] string? coverage = null,
        [FromQuery] bool includeArchived = false,
        [FromQuery] bool archivedOnly = false,
        CancellationToken ct = default)
    {
        var result = await _sender.Send(new GetClinicPatientCountsQuery(
            search, staffId, doctorId, roomIds, queueDate,
            MinAge: minAge, MaxAge: maxAge, Sex: sex, QueueStatus: queueStatus, Coverage: coverage,
            IncludeArchived: includeArchived, ArchivedOnly: archivedOnly), ct);
        return Ok(ApiResponse<PatientDirectoryCountsDto>.Success(result));
    }


    [HttpGet("check-duplicates")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<DuplicatePatientCheckResultDto>>> CheckDuplicates(
        [FromQuery] string? philHealthNumber,
        [FromQuery] string? contactNumber,
        [FromQuery] string? firstName,
        [FromQuery] string? lastName,
        [FromQuery] DateOnly? dateOfBirth,
        [FromQuery] Guid? excludePatientId = null,
        CancellationToken ct = default)
    {
        var query = new CheckPatientDuplicatesQuery(
            philHealthNumber,
            contactNumber,
            firstName,
            lastName,
            dateOfBirth,
            excludePatientId);

        var result = await _sender.Send(query, ct);
        return Ok(ApiResponse<DuplicatePatientCheckResultDto>.Success(result));
    }

    [HttpGet("{id:guid}")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<ClinicPatientDto>>> GetPatientById(
        Guid id,
        CancellationToken ct)
    {
        var result = await _sender.Send(new GetClinicPatientByIdQuery(id), ct);
        if (result == null)
        {
            return NotFound(ApiResponse<ClinicPatientDto>.Fail("Patient not found."));
        }
        return Ok(ApiResponse<ClinicPatientDto>.Success(result));
    }

    [HttpGet("{id:guid}/avatar")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<IActionResult> GetPatientAvatar(
        Guid id,
        CancellationToken ct)
    {
        var result = await _sender.Send(new DownloadPatientAvatarQuery(id), ct);
        if (result == null)
        {
            return NotFound(ApiResponse<object>.Fail("Patient avatar not found."));
        }

        if (!string.IsNullOrWhiteSpace(result.ExternalRedirectUrl))
        {
            return Redirect(result.ExternalRedirectUrl);
        }

        Response.Headers.CacheControl = "private, max-age=3600";
        if (!string.IsNullOrWhiteSpace(result.ETag))
        {
            Response.Headers.ETag = $"\"{result.ETag}\"";
        }
        return File(result.FileBytes, result.ContentType);
    }

    [HttpPost]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<ClinicPatientDto>>> RegisterPatient(
        [FromBody] RegisterClinicPatientCommand command,
        CancellationToken ct)
    {
        var result = await _sender.Send(command, ct);
        return CreatedAtAction(nameof(GetPatientById), new { id = result.Id }, ApiResponse<ClinicPatientDto>.Success(result, "Patient registered successfully."));
    }

    /// <summary>Reads a patient's shared record from a scanned share token, or from a ClinicEZ ID plus one-time code. Answered asynchronously: poll the returned id.</summary>
    [HttpPost("share/redeem")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<PatientShareRedeemAccepted>>> RedeemShare(
        [FromBody] RedeemPatientShareRequest request,
        CancellationToken ct)
    {
        var result = await _sender.Send(
            new RedeemPatientShareCommand(
                request.ShareToken, request.Purpose, request.AddToQueue, request.ChiefComplaint, request.ClinicEzId, request.Code, request.TargetPatientId), ct);
        return Accepted(ApiResponse<PatientShareRedeemAccepted>.Success(result, "Share request sent. Waiting for the patient record."));
    }

    [HttpGet("share/{correlationId:guid}")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<ShareImportStatusDto>>> GetShareStatus(
        Guid correlationId,
        CancellationToken ct)
    {
        var result = await _sender.Send(new GetShareImportStatusQuery(correlationId), ct);
        return Ok(ApiResponse<ShareImportStatusDto>.Success(result));
    }

    /// <summary>Lists patient-initiated chart linkage requests pending clinic staff identity verification.</summary>
    [HttpGet("link-requests")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<List<PatientLinkRequestDto>>>> GetLinkRequests(
        [FromQuery] string? status = "PendingReview",
        CancellationToken ct = default)
    {
        var result = await _sender.Send(new GetPatientLinkRequestsQuery(status), ct);
        return Ok(ApiResponse<List<PatientLinkRequestDto>>.Success(result));
    }

    /// <summary>Staff approves a patient link request and binds the cloud account onto a verified unlinked historical chart.</summary>
    [HttpPost("link-requests/{id:guid}/approve")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<PatientLinkRequestDto>>> ApproveLinkRequest(
        Guid id,
        [FromBody] ApprovePatientLinkBody? body,
        CancellationToken ct)
    {
        var result = await _sender.Send(
            new ApprovePatientLinkRequestCommand(id, body?.TargetPatientId, body?.ArchiveEmptyDuplicateIds),
            ct);
        return Ok(ApiResponse<PatientLinkRequestDto>.Success(result, "Patient cloud account linked to verified clinic chart."));
    }

    /// <summary>Staff rejects a patient link request with a reason, notifying the patient app via Interop Hub.</summary>
    [HttpPost("link-requests/{id:guid}/reject")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<PatientLinkRequestDto>>> RejectLinkRequest(
        Guid id,
        [FromBody] RejectPatientLinkBody body,
        CancellationToken ct)
    {
        var result = await _sender.Send(new RejectPatientLinkRequestCommand(id, body.Reason), ct);
        return Ok(ApiResponse<PatientLinkRequestDto>.Success(result, "Patient link request rejected."));
    }

    /// <summary>Staff explicitly verifies or declines a pending patient chart with dedicated audit metadata and member sync.</summary>
    [HttpPost("{id:guid}/verify")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<ClinicPatientDto>>> VerifyPatient(
        Guid id,
        [FromBody] VerifyClinicPatientBody? body,
        CancellationToken ct)
    {
        var approve = body?.Approve ?? true;
        var result = await _sender.Send(
            new VerifyClinicPatientCommand(
                id,
                approve,
                body?.RejectionReason,
                body?.AttachToExistingPatientId,
                body?.DuplicateQueueHandling ?? DuplicateActiveQueueHandling.Reject),
            ct);
        var message = approve
            ? (body?.AttachToExistingPatientId.HasValue == true
                ? "Pending registration attached to existing patient chart."
                : "Patient record verified.")
            : "Patient verification declined.";
        return Ok(ApiResponse<ClinicPatientDto>.Success(result, message));
    }

    /// <summary>Archives an inactive patient chart after enforcing clinical, billing, queue, and cloud account link guardrails.</summary>
    [HttpPost("{id:guid}/archive")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<ClinicPatientDto>>> ArchivePatient(
        Guid id,
        [FromBody] ArchiveClinicPatientBody body,
        CancellationToken ct)
    {
        var result = await _sender.Send(new ArchiveClinicPatientCommand(id, body.Reason), ct);
        return Ok(ApiResponse<ClinicPatientDto>.Success(result, "Patient chart archived."));
    }

    /// <summary>Restores an archived patient chart back to active directory queries unless permanently merged as a tombstone.</summary>
    [HttpPost("{id:guid}/unarchive")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<ClinicPatientDto>>> UnarchivePatient(
        Guid id,
        CancellationToken ct)
    {
        var result = await _sender.Send(new UnarchiveClinicPatientCommand(id), ct);
        return Ok(ApiResponse<ClinicPatientDto>.Success(result, "Patient chart restored."));
    }

    /// <summary>Transactionally merges one or more duplicate patient charts into the surviving chart.</summary>
    [HttpPost("{id:guid}/merge")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<MergeClinicPatientsResultDto>>> MergePatientCharts(
        Guid id,
        [FromBody] MergeClinicPatientsBody body,
        CancellationToken ct)
    {
        var result = await _sender.Send(
            new MergeClinicPatientsCommand(
                id,
                body.SourcePatientIds,
                body.Notes,
                body.DuplicateQueueHandling ?? DuplicateActiveQueueHandling.Reject),
            ct);
        return Ok(ApiResponse<MergeClinicPatientsResultDto>.Success(result, "Duplicate patient chart(s) merged successfully."));
    }

    /// <summary>Unlinks a ClinicEZ patient account from a patient chart (elevated permission, audit-logged, revokes comms eligibility).</summary>
    [HttpPost("{id:guid}/unlink-cloud-account")]
    [HasPermission(ClinicPermissions.PatientsUnlinkCloudAccount)]
    public async Task<ActionResult<ApiResponse<ClinicPatientDto>>> UnlinkCloudAccount(
        Guid id,
        [FromBody] UnlinkClinicPatientCloudAccountBody body,
        CancellationToken ct)
    {
        var result = await _sender.Send(new UnlinkClinicPatientCloudAccountCommand(id, body.Reason), ct);
        return Ok(ApiResponse<ClinicPatientDto>.Success(result, "ClinicEZ patient account unlinked from patient chart."));
    }

    [HttpPut("{id:guid}")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<ClinicPatientDto>>> UpdatePatient(
        Guid id,
        [FromBody] UpdatePatientRequest request,
        CancellationToken ct)
    {
        var command = new UpdateClinicPatientCommand(
            id,
            request.FirstName,
            request.LastName,
            request.MiddleName,
            request.Suffix,
            request.DateOfBirth,
            request.Sex,
            request.CivilStatus,
            request.ContactNumber,
            request.Email,
            request.AddressLine,
            request.Barangay,
            request.City,
            request.Province,
            request.EmergencyContactName,
            request.EmergencyContactPhone,
            request.EmergencyContactRelationship,
            request.PhilHealthNumber,
            request.SeniorCitizenId,
            request.PwdId,
            request.BloodType,
            request.Allergies,
            request.ChronicConditions,
            request.Alerts,
            request.CustomFields,
            request.VerificationStatus,
            request.MedicalHistories,
            request.GenderIdentity,
            request.Addresses,
            request.Guardians,
            request.StructuredAllergies,
            request.ExpectedUpdatedAt);

        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<ClinicPatientDto>.Success(result, "Patient profile updated successfully."));
    }

    [HttpGet("{id:guid}/chart")]
    [HasPermission(ClinicPermissions.ConsultationsRead)]
    public async Task<ActionResult<ApiResponse<PatientChartDto>>> GetPatientChart(
        Guid id,
        CancellationToken ct)
    {
        var result = await _sender.Send(new GetPatientChartQuery(id), ct);
        return Ok(ApiResponse<PatientChartDto>.Success(result));
    }

    [HttpGet("{id:guid}/vitals/pdf")]
    [HasPermission(ClinicPermissions.ConsultationsRead)]
    public async Task<IActionResult> DownloadVitalsFlowsheetPdf(
        Guid id,
        [FromQuery] string mode = "vitals_flowsheet",
        [FromQuery] string range = "all",
        [FromQuery] bool includeTriageClinic = true,
        [FromQuery] bool includeBpLogs = true,
        [FromQuery] bool includePeriProcedural = false,
        CancellationToken ct = default)
    {
        if (_pdfService == null)
        {
            return StatusCode(503, "Document generation service is unavailable.");
        }

        var chart = await _sender.Send(new GetPatientChartQuery(id), ct);
        var settings = (_settingsRepo != null ? await _settingsRepo.Query().FirstOrDefaultAsync(ct) : null) ?? new FacilitySettings
        {
            TenantId = _clinicContext?.TenantId ?? "default",
            ClinicId = _clinicContext?.ClinicId ?? Guid.Empty,
            ClinicName = "Clinic EZ Partner Medical Clinic"
        };

        var preparedBy = await ResolvePreparedByNameAsync(ct);
        var pdfOptions = new VitalsFlowsheetPdfOptions(
            Mode: mode,
            Range: range,
            IncludeTriageClinic: includeTriageClinic,
            IncludeBpLogs: includeBpLogs,
            IncludePeriProcedural: includePeriProcedural);

        var pdfBytes = _pdfService.GenerateVitalsFlowsheetPdf(chart, settings, pdfOptions, preparedBy);
        var rawToken = !string.IsNullOrWhiteSpace(chart.Demographics?.PatientCode)
            ? chart.Demographics!.PatientCode!
            : id.ToString("N")[..8];
        var safeToken = Regex.Replace(rawToken, @"[^a-zA-Z0-9_-]", "");
        if (string.IsNullOrWhiteSpace(safeToken)) safeToken = id.ToString("N")[..8];

        var prefix = pdfOptions.IsComprehensiveSummary ? "VitalsSummary" : "VitalsFlowsheet";
        var fileName = $"{prefix}-{safeToken}-{DateTime.UtcNow:yyyyMMdd}.pdf";
        return File(pdfBytes, "application/pdf", fileName);
    }

    [HttpPost("bulk")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<BulkRegisterPatientsResultDto>>> BulkRegisterPatients(
        [FromBody] BulkRegisterClinicPatientsCommand command,
        CancellationToken ct)
    {
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<BulkRegisterPatientsResultDto>.Success(result, $"Successfully processed {result.SuccessCount} patient records."));
    }

    [HttpPost("public/student-intake")]
    [Microsoft.AspNetCore.Authorization.Authorize(Policy = ClinicPolicies.KioskIntake)]
    public async Task<ActionResult<ApiResponse<PublicStudentSelfEnrollResultDto>>> PublicStudentSelfEnroll(
        [FromBody] PublicStudentSelfEnrollCommand command,
        CancellationToken ct)
    {
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<PublicStudentSelfEnrollResultDto>.Success(result, result.Message));
    }

    // --- Surgical History Endpoints ---

    [HttpGet("{patientId:guid}/surgical-history")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<List<PatientSurgicalHistoryDto>>>> GetSurgicalHistories(
        Guid patientId,
        CancellationToken ct)
    {
        var result = await _sender.Send(new GetPatientSurgicalHistoriesQuery(patientId), ct);
        return Ok(ApiResponse<List<PatientSurgicalHistoryDto>>.Success(result));
    }

    [HttpPost("{patientId:guid}/surgical-history")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<PatientSurgicalHistoryDto>>> AddSurgicalHistory(
        Guid patientId,
        [FromBody] UpsertPatientSurgicalHistoryRequest request,
        CancellationToken ct)
    {
        var command = new AddPatientSurgicalHistoryCommand(
            patientId,
            request.ProcedureName,
            request.SurgeryDate,
            request.HospitalName,
            request.Findings,
            request.Complications,
            request.Remarks);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<PatientSurgicalHistoryDto>.Success(result, "Surgical procedure recorded successfully."));
    }

    [HttpPut("{patientId:guid}/surgical-history/{id:guid}")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<PatientSurgicalHistoryDto>>> UpdateSurgicalHistory(
        Guid patientId,
        Guid id,
        [FromBody] UpsertPatientSurgicalHistoryRequest request,
        CancellationToken ct)
    {
        var command = new UpdatePatientSurgicalHistoryCommand(
            id,
            patientId,
            request.ProcedureName,
            request.SurgeryDate,
            request.HospitalName,
            request.Findings,
            request.Complications,
            request.Remarks);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<PatientSurgicalHistoryDto>.Success(result, "Surgical procedure updated successfully."));
    }

    [HttpDelete("{patientId:guid}/surgical-history/{id:guid}")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<bool>>> DeleteSurgicalHistory(
        Guid patientId,
        Guid id,
        CancellationToken ct)
    {
        var result = await _sender.Send(new DeletePatientSurgicalHistoryCommand(id, patientId), ct);
        return Ok(ApiResponse<bool>.Success(result, "Surgical procedure deleted."));
    }

    // --- Social History Endpoints ---

    [HttpGet("{patientId:guid}/social-history")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<PatientSocialHistoryDto?>>> GetSocialHistory(
        Guid patientId,
        CancellationToken ct)
    {
        var result = await _sender.Send(new GetPatientSocialHistoryQuery(patientId), ct);
        return Ok(ApiResponse<PatientSocialHistoryDto?>.Success(result));
    }

    [HttpPut("{patientId:guid}/social-history")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<PatientSocialHistoryDto>>> UpdateSocialHistory(
        Guid patientId,
        [FromBody] UpdatePatientSocialHistoryRequest request,
        CancellationToken ct)
    {
        var command = new UpdatePatientSocialHistoryCommand(
            patientId,
            request.IsSmoker,
            request.PacksPerDay,
            request.CigarettesPerDay,
            request.YearsSmoking,
            request.SmokingPackYears,
            request.SmokingStoppedDate,
            request.IsAlcoholDrinker,
            request.AlcoholDrinksPerWeek,
            request.AlcoholBottlesPerDay,
            request.AlcoholFrequency,
            request.UsesIllicitDrugs,
            request.SubstanceUseHistory,
            request.DrugTypes,
            request.IsSexuallyActive,
            request.CoitarcheAge,
            request.PhysicalActivityFrequency,
            request.DietaryHabits,
            request.Remarks,
            request.SmokingStatus,
            request.AlcoholStatus);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<PatientSocialHistoryDto>.Success(result, "Social history updated successfully."));
    }


    // --- Past Medical History Endpoints ---

    [HttpGet("{patientId:guid}/medical-history")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<PatientMedicalHistoryResultDto>>> GetMedicalHistory(
        Guid patientId,
        CancellationToken ct)
    {
        var result = await _sender.Send(new GetPatientMedicalHistoryQuery(patientId), ct);
        return Ok(ApiResponse<PatientMedicalHistoryResultDto>.Success(result));
    }

    [HttpPut("{patientId:guid}/medical-history")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<PatientMedicalHistoryResultDto>>> UpdateMedicalHistory(
        Guid patientId,
        [FromBody] SavePatientMedicalHistoriesRequest request,
        CancellationToken ct)
    {
        var command = new SavePatientMedicalHistoriesCommand(patientId, request.Items, request.Notes);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<PatientMedicalHistoryResultDto>.Success(result, "Past medical history updated successfully."));
    }

    // --- Family Medical History Endpoints ---

    [HttpGet("{patientId:guid}/family-history")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<PatientFamilyHistoryResultDto>>> GetFamilyHistory(
        Guid patientId,
        CancellationToken ct)
    {
        var result = await _sender.Send(new GetPatientFamilyHistoryQuery(patientId), ct);
        return Ok(ApiResponse<PatientFamilyHistoryResultDto>.Success(result));
    }

    [HttpPut("{patientId:guid}/family-history")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<PatientFamilyHistoryResultDto>>> UpdateFamilyHistory(
        Guid patientId,
        [FromBody] SavePatientFamilyHistoriesRequest request,
        CancellationToken ct)
    {
        var command = new SavePatientFamilyHistoriesCommand(patientId, request.Items, request.Notes);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<PatientFamilyHistoryResultDto>.Success(result, "Family medical history updated successfully."));
    }

    // --- Reproductive History Endpoints ---

    [HttpGet("{patientId:guid}/reproductive-history")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<PatientReproductiveHistoryDto?>>> GetReproductiveHistory(
        Guid patientId,
        CancellationToken ct)
    {
        var result = await _sender.Send(new GetPatientReproductiveHistoryQuery(patientId), ct);
        return Ok(ApiResponse<PatientReproductiveHistoryDto?>.Success(result));
    }

    [HttpPut("{patientId:guid}/reproductive-history")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<PatientReproductiveHistoryDto>>> UpdateReproductiveHistory(
        Guid patientId,
        [FromBody] UpdatePatientReproductiveHistoryRequest request,
        CancellationToken ct)
    {
        var command = new UpdatePatientReproductiveHistoryCommand(
            patientId,
            request.IsApplicable,
            request.MenarcheAge,
            request.LastMenstrualPeriod,
            request.PeriodDurationDays,
            request.CycleIntervalDays,
            request.PadsPerDay,
            request.IsMenopausal,
            request.MenopauseAge,
            request.ContraceptiveMethod,
            request.Gravidity,
            request.Parity,
            request.TermBirths,
            request.PretermBirths,
            request.Abortions,
            request.LivingChildren,
            request.DeliveryType,
            request.HadPreEclampsiaHypertension,
            request.ReceivedFamilyPlanningCounseling,
            request.Remarks);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<PatientReproductiveHistoryDto>.Success(result, "Reproductive health profile updated."));
    }

    // --- NCD Risk Assessment Endpoints ---

    [HttpGet("{patientId:guid}/ncd-risk-assessment")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<List<NcdRiskAssessmentDto>>>> GetNcdRiskAssessments(
        Guid patientId,
        [FromQuery] bool includeVoided = false,
        CancellationToken ct = default)
    {
        var result = await _sender.Send(new GetPatientNcdRiskAssessmentsQuery(patientId, includeVoided), ct);
        return Ok(ApiResponse<List<NcdRiskAssessmentDto>>.Success(result));
    }

    [HttpPost("{patientId:guid}/ncd-risk-assessment")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<NcdRiskAssessmentDto>>> SaveNcdRiskAssessment(
        Guid patientId,
        [FromBody] SaveNcdRiskAssessmentRequest request,
        CancellationToken ct)
    {
        var command = new SaveNcdRiskAssessmentCommand(
            patientId,
            request.ConsultationEncounterId,
            request.AssessedByStaffId,
            request.AssessedByStaffName,
            request.EatsProcessedFoodWeekly,
            request.ThreeServingsVegetablesDaily,
            request.TwoToThreeServingsFruitDaily,
            request.PhysicalActivityAtLeast150MinsWeekly,
            request.DiagnosedDiabetes,
            request.HasPolyphagia,
            request.HasPolydipsia,
            request.HasPolyuria,
            request.DiabetesMedicationStatus,
            request.HasRaisedBloodGlucose,
            request.FastingBloodSugarMgDl,
            request.FastingBloodSugarMmolL,
            request.FastingBloodSugarDate,
            request.HasChestPain,
            request.PainInCenterOfChestOrLeftArm,
            request.PainWhenWalkingUphill,
            request.SlowsDownWhenPainOccurs,
            request.PainRelievedWithin10Mins,
            request.PainRelievedByNitrates,
            request.SevereChestPainOver30Mins,
            request.TransientNeurologicalDeficits,
            request.HasRaisedBloodLipids,
            request.TotalCholesterolMgDl,
            request.TotalCholesterolDate,
            request.HasHistoryAnginaHeartAttack,
            request.HasHistoryStrokeOrTia,
            request.UrineKetonesPresent,
            request.UrineKetonesValue,
            request.UrineKetonesDate,
            request.UrineProteinPresent,
            request.UrineProteinValue,
            request.UrineProteinDate,
            request.RiskBand,
            request.CalculatedRiskScorePercent,
            request.Remarks,
            request.AssessmentDate);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<NcdRiskAssessmentDto>.Success(result, "NCD risk assessment recorded successfully."));
    }

    [HttpPut("{patientId:guid}/ncd-risk-assessment/{assessmentId:guid}")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<NcdRiskAssessmentDto>>> UpdateNcdRiskAssessment(
        Guid patientId,
        Guid assessmentId,
        [FromBody] SaveNcdRiskAssessmentRequest request,
        CancellationToken ct)
    {
        var command = new UpdateNcdRiskAssessmentCommand(
            assessmentId,
            patientId,
            request.ConsultationEncounterId,
            request.AssessedByStaffId,
            request.AssessedByStaffName,
            request.EatsProcessedFoodWeekly,
            request.ThreeServingsVegetablesDaily,
            request.TwoToThreeServingsFruitDaily,
            request.PhysicalActivityAtLeast150MinsWeekly,
            request.DiagnosedDiabetes,
            request.HasPolyphagia,
            request.HasPolydipsia,
            request.HasPolyuria,
            request.DiabetesMedicationStatus,
            request.HasRaisedBloodGlucose,
            request.FastingBloodSugarMgDl,
            request.FastingBloodSugarMmolL,
            request.FastingBloodSugarDate,
            request.HasChestPain,
            request.PainInCenterOfChestOrLeftArm,
            request.PainWhenWalkingUphill,
            request.SlowsDownWhenPainOccurs,
            request.PainRelievedWithin10Mins,
            request.PainRelievedByNitrates,
            request.SevereChestPainOver30Mins,
            request.TransientNeurologicalDeficits,
            request.HasRaisedBloodLipids,
            request.TotalCholesterolMgDl,
            request.TotalCholesterolDate,
            request.HasHistoryAnginaHeartAttack,
            request.HasHistoryStrokeOrTia,
            request.UrineKetonesPresent,
            request.UrineKetonesValue,
            request.UrineKetonesDate,
            request.UrineProteinPresent,
            request.UrineProteinValue,
            request.UrineProteinDate,
            request.RiskBand,
            request.CalculatedRiskScorePercent,
            request.Remarks,
            request.AssessmentDate);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<NcdRiskAssessmentDto>.Success(result, "NCD risk assessment updated successfully."));
    }

    [HttpDelete("{patientId:guid}/ncd-risk-assessment/{assessmentId:guid}")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<bool>>> VoidNcdRiskAssessment(
        Guid patientId,
        Guid assessmentId,
        [FromQuery] string? reason = null,
        CancellationToken ct = default)
    {
        var actor = User.FindFirst("name")?.Value ?? User.Identity?.Name;
        var result = await _sender.Send(new VoidNcdRiskAssessmentCommand(assessmentId, patientId, reason, actor), ct);
        return Ok(ApiResponse<bool>.Success(result, "NCD risk assessment voided successfully."));
    }

    // --- Pediatric WHO Z-Score Calculation Endpoint ---

    [HttpPost("calculate-zscore")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<PediatricZScoreDto?>>> CalculateZScore(
        [FromBody] CalculatePediatricZScoreRequest request,
        CancellationToken ct)
    {
        var query = new CalculatePediatricZScoreQuery(
            request.DateOfBirth,
            request.Sex,
            request.LengthOrHeightCm,
            request.WeightKg,
            request.IsMeasuredRecumbent,
            request.AssessmentDate);
        var result = await _sender.Send(query, ct);
        return Ok(ApiResponse<PediatricZScoreDto?>.Success(result));
    }

    // --- Physical Examination Endpoints ---

    [HttpGet("{patientId:guid}/physical-exam")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<PatientPhysicalExamProfileDto>>> GetPhysicalExam(
        Guid patientId,
        CancellationToken ct)
    {
        var result = await _sender.Send(new GetPatientPhysicalExamQuery(patientId), ct);
        return Ok(ApiResponse<PatientPhysicalExamProfileDto>.Success(result));
    }

    [HttpPut("{patientId:guid}/physical-exam")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<PatientPhysicalExamProfileDto>>> UpdatePhysicalExam(
        Guid patientId,
        [FromBody] UpdatePatientPhysicalExamRequest request,
        CancellationToken ct)
    {
        var command = new UpdatePatientPhysicalExamCommand(
            patientId,
            request.GenSurveyId,
            request.GenSurveyRemarks,
            request.SkinId,
            request.SkinRemarks,
            request.HeentId,
            request.HeentRemarks,
            request.ChestId,
            request.ChestRemarks,
            request.HeartId,
            request.HeartRemarks,
            request.AbdomenId,
            request.AbdomenRemarks,
            request.NeuroId,
            request.NeuroRemarks,
            request.RectalId,
            request.RectalRemarks,
            request.GuId,
            request.GuRemarks);

        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<PatientPhysicalExamProfileDto>.Success(result, "Physical examination findings updated successfully."));
    }

    // --- PhilHealth Coverage & Annual YAKAP Enlistment Endpoints ---

    [HttpGet("{patientId:guid}/philhealth")]
    [HasPermission(ClinicPermissions.PatientsRead)]
    public async Task<ActionResult<ApiResponse<PatientPhilHealthCoverageDto>>> GetPhilHealthCoverage(
        Guid patientId,
        [FromQuery] int? year = null,
        CancellationToken ct = default)
    {
        var result = await _sender.Send(new GetPatientPhilHealthCoverageQuery(patientId, year), ct);
        return Ok(ApiResponse<PatientPhilHealthCoverageDto>.Success(result));
    }

    [HttpPut("{patientId:guid}/philhealth/membership")]
    [HasPermission(ClinicPermissions.PatientsWrite)]
    public async Task<ActionResult<ApiResponse<PatientPhilHealthMembershipDto>>> UpsertPhilHealthMembership(
        Guid patientId,
        [FromBody] UpsertPhilHealthMembershipRequest request,
        CancellationToken ct = default)
    {
        var command = new UpsertPatientPhilHealthMembershipCommand(
            patientId,
            request.MemberType,
            request.DependentRelationship,
            request.PhilHealthPin,
            request.PrincipalMemberPin,
            request.PrincipalLastName,
            request.PrincipalFirstName,
            request.PrincipalMiddleName,
            request.PrincipalSuffix,
            request.PrincipalDateOfBirth,
            request.PrincipalSex,
            request.MembershipCategoryCode,
            request.MembershipCategoryDesc,
            request.EmployerPin,
            request.EmployerName,
            request.DefaultWalkInAtc,
            request.PrincipalMemberLandlineNumber,
            request.PrincipalMemberMobileNumber,
            request.PrincipalMemberEmail);

        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<PatientPhilHealthMembershipDto>.Success(result, "PhilHealth membership details updated successfully."));
    }
}

public sealed record UpsertPhilHealthMembershipRequest(
    string MemberType,
    string? DependentRelationship = null,
    string? PhilHealthPin = null,
    string? PrincipalMemberPin = null,
    string? PrincipalLastName = null,
    string? PrincipalFirstName = null,
    string? PrincipalMiddleName = null,
    string? PrincipalSuffix = null,
    DateOnly? PrincipalDateOfBirth = null,
    string? PrincipalSex = null,
    string? MembershipCategoryCode = null,
    string? MembershipCategoryDesc = null,
    string? EmployerPin = null,
    string? EmployerName = null,
    string? DefaultWalkInAtc = null,
    string? PrincipalMemberLandlineNumber = null,
    string? PrincipalMemberMobileNumber = null,
    string? PrincipalMemberEmail = null);

public sealed record ApprovePatientLinkBody(
    Guid? TargetPatientId = null,
    System.Collections.Generic.IReadOnlyList<Guid>? ArchiveEmptyDuplicateIds = null);
public sealed record RejectPatientLinkBody(string Reason);
public sealed record VerifyClinicPatientBody(
    bool Approve = true,
    string? RejectionReason = null,
    Guid? AttachToExistingPatientId = null,
    DuplicateActiveQueueHandling? DuplicateQueueHandling = null);
public sealed record ArchiveClinicPatientBody(string Reason);
public sealed record UnlinkClinicPatientCloudAccountBody(string Reason);
public sealed record MergeClinicPatientsBody(
    System.Collections.Generic.IReadOnlyList<Guid> SourcePatientIds,
    string? Notes = null,
    DuplicateActiveQueueHandling? DuplicateQueueHandling = null);

public sealed record UpdatePatientRequest(
    string FirstName,
    string LastName,
    string? MiddleName,
    string? Suffix,
    DateOnly? DateOfBirth,
    string Sex,
    string? CivilStatus,
    string ContactNumber,
    string? Email,
    string? AddressLine,
    string? Barangay,
    string? City,
    string? Province,
    string? EmergencyContactName,
    string? EmergencyContactPhone,
    string? EmergencyContactRelationship,
    string? PhilHealthNumber,
    string? SeniorCitizenId,
    string? PwdId,
    string? BloodType,
    string? Allergies,
    string? ChronicConditions,
    string? Alerts,
    System.Collections.Generic.Dictionary<string, object?>? CustomFields = null,
    string? VerificationStatus = null,
    List<MedicalHistoryEntryDto>? MedicalHistories = null,
    string? GenderIdentity = null,
    List<PatientAddressDto>? Addresses = null,
    List<PatientGuardianDto>? Guardians = null,
    List<CreateAllergyRequest>? StructuredAllergies = null,
    DateTime? ExpectedUpdatedAt = null);
