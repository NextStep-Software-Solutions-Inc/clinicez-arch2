using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Authorization;
using ClinicEz.Clinic.Application.Features.Consultations.Commands;
using ClinicEz.Clinic.Application.Features.Consultations.DTOs;
using ClinicEz.Clinic.Application.Features.Consultations.Queries;
using ClinicEz.Clinic.Application.Features.Documents.Commands;
using ClinicEz.Clinic.Application.Features.Documents.DTOs;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Shared.Common;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace ClinicEz.Clinic.Api.Controllers;

[ApiController]
[Route("api/v1/consultations")]
public sealed class ConsultationsController : ControllerBase
{
    private readonly ISender _sender;

    public ConsultationsController(ISender sender)
    {
        _sender = sender;
    }

    [HttpGet]
    [HasPermission(ClinicPermissions.ConsultationsRead)]
    public async Task<ActionResult<ApiResponse<IReadOnlyList<ConsultationEncounterDto>>>> GetConsultations(
        [FromQuery] Guid? patientId,
        [FromQuery] Guid? doctorId,
        [FromQuery] bool? isSigned,
        CancellationToken ct)
    {
        var result = await _sender.Send(new GetConsultationsQuery(patientId, doctorId, isSigned), ct);
        return Ok(ApiResponse<IReadOnlyList<ConsultationEncounterDto>>.Success(result));
    }

    [HttpGet("{id:guid}")]
    [HasPermission(ClinicPermissions.ConsultationsRead)]
    public async Task<ActionResult<ApiResponse<ConsultationEncounterDto>>> GetConsultation(Guid id, CancellationToken ct)
    {
        var result = await _sender.Send(new GetConsultationByIdQuery(id), ct);
        return Ok(ApiResponse<ConsultationEncounterDto>.Success(result));
    }

    [HttpGet("{id:guid}/yakap-readiness")]
    [HasPermission(ClinicPermissions.ConsultationsRead)]
    public async Task<ActionResult<ApiResponse<YakapClaimReadinessDto>>> ValidateYakapReadiness(
        Guid id,
        CancellationToken ct)
    {
        var result = await _sender.Send(new ValidateConsultationYakapReadinessQuery(id), ct);
        return Ok(ApiResponse<YakapClaimReadinessDto>.Success(result));
    }

    [HttpPost]
    [HasPermission(ClinicPermissions.ConsultationsWrite)]
    public async Task<ActionResult<ApiResponse<ConsultationEncounterDto>>> CreateConsultation(
        [FromBody] CreateConsultationCommand command,
        CancellationToken ct)
    {
        var result = await _sender.Send(command, ct);
        return CreatedAtAction(nameof(GetConsultation), new { id = result.Id }, ApiResponse<ConsultationEncounterDto>.Success(result, "Consultation encounter drafted successfully."));
    }

    [HttpPut("{id:guid}")]
    [HasPermission(ClinicPermissions.ConsultationsWrite)]
    public async Task<ActionResult<ApiResponse<ConsultationEncounterDto>>> UpdateConsultation(
        Guid id,
        [FromBody] UpdateConsultationRequest request,
        CancellationToken ct)
    {
        var command = new UpdateConsultationCommand(
            id,
            request.Subjective,
            request.Objective,
            request.Assessment,
            request.Plan,
            request.Diagnoses,
            request.Prescriptions,
            request.HomeInstructions,
            request.IsYakapEligible,
            request.PhilHealthSignSympCode,
            request.PhilHealthOtherComplaint,
            request.PhilHealthPainSite,
            request.DoctorPhilHealthPan,
            request.PhilHealthAtc,
            request.HciCaseNo,
            request.HciTransNo,
            request.SoapTransNo,
            request.GeneralSurveyId,
            request.GeneralSurveyRemarks,
            request.PhysicalExamFindingsJson,
            request.CounselingCodes,
            request.RoutineVaccineName,
            request.RoutineVaccineDate,
            request.AdultsRoutineScreeningCode,
            request.PediatricRoutineScreeningCode,
            request.PrenatalScreeningServicesCode,
            request.CancerScreeningCodes,
            request.DiagnosticServicesOption,
            request.HasMedicationPrescription,
            request.HasReferral,
            request.OtherMedicalAdviceSpec,
            request.HasFollowUp,
            request.FollowUpDate,
            request.FollowUpScheduleText,
            request.FollowUpReason,
            request.FollowUpVaccineName,
            request.FollowUpVaccineNextDate,
            request.RosCategory,
            request.ReviewOfSystemsItems,
            request.VisitWorkflowMode,
            request.DoctorPrcLicense,
            request.DoctorPtr,
            request.DoctorS2License,
            request.PhysicalExams,
            request.ObGyneExam,
            request.PediatricMilestones,
            request.AdolescentAssessment,
            request.HeadsssAssessments,
            request.BpMonitoringLogs,
            request.DraftDiagnosticOrders,
            request.DraftProcedures,
            request.DraftDentalTeeth,
            request.DraftWorkspace);

        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<ConsultationEncounterDto>.Success(result, "Consultation updated successfully."));
    }

    [HttpPost("{id:guid}/abandon")]
    [HasPermission(ClinicPermissions.ConsultationsWrite)]
    public async Task<ActionResult<ApiResponse<bool>>> AbandonConsultation(
        Guid id,
        [FromBody] AbandonConsultationRequest? request,
        CancellationToken ct)
    {
        var result = await _sender.Send(new AbandonConsultationCommand(id, request?.Reason, request?.CancelVisit ?? false), ct);
        return Ok(ApiResponse<bool>.Success(result, "Unsigned consultation draft and all associated clinical items reverted cleanly."));
    }

    [HttpDelete("{id:guid}")]
    [HasPermission(ClinicPermissions.ConsultationsWrite)]
    public async Task<ActionResult<ApiResponse<bool>>> DeleteUnsignedConsultation(
        Guid id,
        [FromQuery] string? reason,
        [FromQuery] bool cancelVisit = false,
        CancellationToken ct = default)
    {
        var result = await _sender.Send(new AbandonConsultationCommand(id, reason, cancelVisit), ct);
        return Ok(ApiResponse<bool>.Success(result, "Unsigned consultation draft deleted cleanly."));
    }

    [HttpPost("{id:guid}/sign")]
    [HasPermission(ClinicPermissions.ConsultationsSign)]
    public async Task<ActionResult<ApiResponse<ConsultationEncounterDto>>> SignConsultation(
        Guid id,
        [FromBody] SignConsultationRequest? request,
        CancellationToken ct)
    {
        var command = new SignConsultationCommand(
            id,
            request?.PrcLicenseNumber,
            request?.PtrNumber,
            request?.S2LicenseNumber,
            request?.TargetPharmacyFacilityId,
            request?.TargetPharmacyTenantId,
            request?.DoctorPhilHealthPan,
            request?.PhilHealthAtc);

        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<ConsultationEncounterDto>.Success(result, "Consultation signed and locked successfully."));
    }

    [HttpPost("{id:guid}/email-documents")]
    [HasPermission(ClinicPermissions.ConsultationsRead)]
    public async Task<ActionResult<ApiResponse<EmailDocumentsResponseDto>>> EmailConsultationDocuments(
        [FromRoute] Guid id,
        [FromBody] EmailConsultationDocumentsRequest? request = null,
        CancellationToken ct = default)
    {
        var result = await _sender.Send(
            new EmailConsultationDocumentsCommand(id, request?.Wet, request?.IdempotencyKey),
            ct);
        return StatusCode(
            StatusCodes.Status202Accepted,
            ApiResponse<EmailDocumentsResponseDto>.Success(result, $"Email queued for sending to {result.RecipientEmail}."));
    }
}

public sealed record UpdateConsultationRequest(
    string? Subjective,
    string? Objective,
    string? Assessment,
    string? Plan,
    List<DiagnosisInput>? Diagnoses,
    List<PrescriptionInput>? Prescriptions,
    string? HomeInstructions = null,
    bool? IsYakapEligible = null,
    string? PhilHealthSignSympCode = null,
    string? PhilHealthOtherComplaint = null,
    string? PhilHealthPainSite = null,
    string? DoctorPhilHealthPan = null,
    string? PhilHealthAtc = null,
    string? HciCaseNo = null,
    string? HciTransNo = null,
    string? SoapTransNo = null,
    string? GeneralSurveyId = null,
    string? GeneralSurveyRemarks = null,
    string? PhysicalExamFindingsJson = null,
    string? CounselingCodes = null,
    string? RoutineVaccineName = null,
    string? RoutineVaccineDate = null,
    string? AdultsRoutineScreeningCode = null,
    string? PediatricRoutineScreeningCode = null,
    string? PrenatalScreeningServicesCode = null,
    string? CancerScreeningCodes = null,
    string? DiagnosticServicesOption = null,
    bool? HasMedicationPrescription = null,
    bool? HasReferral = null,
    string? OtherMedicalAdviceSpec = null,
    bool? HasFollowUp = null,
    string? FollowUpDate = null,
    string? FollowUpScheduleText = null,
    string? FollowUpReason = null,
    string? FollowUpVaccineName = null,
    string? FollowUpVaccineNextDate = null,
    string? RosCategory = null,
    List<ConsultationRosItemInput>? ReviewOfSystemsItems = null,
    string? VisitWorkflowMode = null,
    string? DoctorPrcLicense = null,
    string? DoctorPtr = null,
    string? DoctorS2License = null,
    List<ConsultationPhysicalExamDto>? PhysicalExams = null,
    ConsultationObGyneExamDto? ObGyneExam = null,
    List<ConsultationPediatricMilestoneDto>? PediatricMilestones = null,
    ConsultationAdolescentAssessmentDto? AdolescentAssessment = null,
    List<ConsultationHeadsssAssessmentDto>? HeadsssAssessments = null,
    List<ConsultationBpMonitoringLogDto>? BpMonitoringLogs = null,
    List<DraftDiagnosticOrderDto>? DraftDiagnosticOrders = null,
    List<DraftProcedureOrderDto>? DraftProcedures = null,
    List<DraftDentalToothDto>? DraftDentalTeeth = null,
    ConsultationDraftWorkspaceDto? DraftWorkspace = null);

public sealed record AbandonConsultationRequest(
    string? Reason = null,
    bool CancelVisit = false);

public sealed record SignConsultationRequest(
    string? PrcLicenseNumber,
    string? PtrNumber,
    string? S2LicenseNumber,
    string? DoctorPhilHealthPan = null,
    string? PhilHealthAtc = null,
    string? TargetPharmacyFacilityId = null,
    string? TargetPharmacyTenantId = null);
