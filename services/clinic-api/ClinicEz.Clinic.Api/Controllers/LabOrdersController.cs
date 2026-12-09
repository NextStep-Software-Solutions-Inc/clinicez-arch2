using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Authorization;
using ClinicEz.Clinic.Application.Features.Documents.Commands;
using ClinicEz.Clinic.Application.Features.Documents.DTOs;
using ClinicEz.Clinic.Application.Features.LabOrders.Commands;
using ClinicEz.Clinic.Application.Features.LabOrders.DTOs;
using ClinicEz.Clinic.Application.Features.LabOrders.Queries;
using ClinicEz.Clinic.Application.Features.LabResults.Queries;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Documents.Configuration;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Api.Controllers;

[ApiController]
[Route("api/v1/lab-orders")]
public sealed class LabOrdersController : ControllerBase
{
    private readonly ISender _sender;
    private readonly IClinicDocumentPdfService _pdfService;
    private readonly IRepository<FacilitySettings> _settingsRepo;
    private readonly IRepository<StaffMember>? _staffRepo;

    public LabOrdersController(
        ISender sender,
        IClinicDocumentPdfService pdfService,
        IRepository<FacilitySettings> settingsRepo,
        IRepository<StaffMember>? staffRepo = null)
    {
        _sender = sender;
        _pdfService = pdfService;
        _settingsRepo = settingsRepo;
        _staffRepo = staffRepo;
    }

    [HttpGet]
    [HasPermission(ClinicPermissions.LabOrdersRead)]
    public async Task<ActionResult<ApiResponse<List<ClinicLabOrderDto>>>> GetLabOrders(
        [FromQuery] Guid? patientId,
        [FromQuery] LabOrderStatus? status,
        [FromQuery] DateTime? date,
        [FromQuery] bool includeUnsigned = false,
        CancellationToken ct = default)
    {
        var result = await _sender.Send(new GetClinicLabOrdersQuery(patientId, status, date, includeUnsigned), ct);
        return Ok(ApiResponse<List<ClinicLabOrderDto>>.Success(result));
    }

    [HttpGet("{id}/slip")]
    [HasPermission(ClinicPermissions.LabOrdersRead)]
    public async Task<ActionResult<ApiResponse<LabOrderSlipDto>>> GetLabOrderSlip(
        [FromRoute] Guid id,
        CancellationToken ct)
    {
        var result = await _sender.Send(new GetClinicLabOrderSlipQuery(id), ct);
        return Ok(ApiResponse<LabOrderSlipDto>.Success(result));
    }

    [HttpGet("{id}/slip-pdf")]
    [HasPermission(ClinicPermissions.LabOrdersRead)]
    public async Task<IActionResult> DownloadLabOrderSlipPdf(
        [FromRoute] Guid id,
        [FromQuery] bool? wet = null,
        CancellationToken ct = default)
    {
        var slip = await _sender.Send(new GetClinicLabOrderSlipQuery(id), ct);
        var settings = await _settingsRepo.Query().FirstOrDefaultAsync(ct) ?? new FacilitySettings
        {
            TenantId = "default",
            ClinicId = Guid.Empty,
            ClinicName = slip.ClinicName
        };

        var doctor = (_staffRepo != null && slip.DoctorId.HasValue)
            ? await _staffRepo.GetByIdAsync(slip.DoctorId.Value, ct)
            : null;

        SignatureMode? signatureMode = wet == true
            ? SignatureMode.WetSignature
            : (wet == false ? SignatureMode.ESignatureSpecimen : null);

        var pdfBytes = _pdfService.GenerateLabRequisitionSlipPdf(slip, settings, doctor: doctor, signatureMode: signatureMode);
        return File(pdfBytes, "application/pdf", $"LabRequisition-{slip.OrderNumber}.pdf");
    }

    [HttpPost]
    [HasPermission(ClinicPermissions.LabOrdersWrite)]
    public async Task<ActionResult<ApiResponse<ClinicLabOrderDto>>> CreateLabOrder(
        [FromBody] CreateClinicLabOrderRequest request,
        CancellationToken ct)
    {
        var command = new CreateClinicLabOrderCommand(
            request.PatientId,
            request.PatientName,
            request.ConsultationId,
            request.OrderedByDoctorId,
            request.OrderedByDoctorName,
            request.ClinicalDiagnosis,
            request.Notes,
            request.Items,
            request.TargetFacilityId,
            request.TargetTenantId,
            request.QueueItemId
        );

        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<ClinicLabOrderDto>.Success(result, "Lab order created and requisition issued."));
    }

    [HttpPost("{id}/attach-external-result")]
    [HasPermission(ClinicPermissions.LabOrdersWrite)]
    public async Task<ActionResult<ApiResponse<ClinicLabOrderDto>>> AttachExternalResult(
        [FromRoute] Guid id,
        [FromBody] AttachExternalLabResultRequest request,
        CancellationToken ct)
    {
        var command = new AttachExternalLabResultCommand(
            id,
            request.ExternalLabName,
            request.DocumentType,
            request.FileBase64,
            request.Notes,
            request.ContentType,
            request.FileName
        );

        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<ClinicLabOrderDto>.Success(result, "External lab result attached successfully to patient EMR."));
    }

    [HttpGet("panic-alerts")]
    [HasPermission(ClinicPermissions.LabOrdersRead)]
    public async Task<ActionResult<ApiResponse<List<ClinicLabOrderDto>>>> GetPanicAlerts(CancellationToken ct)
    {
        var result = await _sender.Send(new GetActivePanicAlertsQuery(), ct);
        return Ok(ApiResponse<List<ClinicLabOrderDto>>.Success(result));
    }

    [HttpPost("{id}/acknowledge-panic")]
    [HasPermission(ClinicPermissions.LabOrdersWrite)]
    public async Task<ActionResult<ApiResponse<ClinicLabOrderDto>>> AcknowledgePanicAlert(
        [FromRoute] Guid id,
        [FromBody] AcknowledgePanicAlertRequest request,
        CancellationToken ct)
    {
        var command = new AcknowledgePanicAlertCommand(id, request.AcknowledgedByDoctorName, request.Notes);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<ClinicLabOrderDto>.Success(result, "STAT critical panic alert acknowledged and logged."));
    }

    [HttpGet("{id}/report-pdf")]
    [HasPermission(ClinicPermissions.LabOrdersRead)]
    public async Task<IActionResult> GetReportPdf(
        [FromRoute] Guid id,
        CancellationToken ct)
    {
        var file = await _sender.Send(new GetLabOrderReportFileQuery(id), ct);
        return File(file.Content, file.ContentType, file.FileName);
    }

    [HttpPost("{id:guid}/email")]
    [HasPermission(ClinicPermissions.LabOrdersRead)]
    public async Task<ActionResult<ApiResponse<EmailDocumentsResponseDto>>> EmailLabOrderDocument(
        [FromRoute] Guid id,
        [FromBody] EmailLabOrderDocumentRequest? request = null,
        CancellationToken ct = default)
    {
        var kindStr = string.IsNullOrWhiteSpace(request?.DocumentKind)
            ? "Requisition"
            : request.DocumentKind.Trim();

        EmailDocumentKind kind;
        if (string.Equals(kindStr, "Requisition", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(kindStr, "LabRequisition", StringComparison.OrdinalIgnoreCase))
        {
            kind = EmailDocumentKind.LabRequisition;
        }
        else if (string.Equals(kindStr, "Report", StringComparison.OrdinalIgnoreCase) ||
                 string.Equals(kindStr, "LabReport", StringComparison.OrdinalIgnoreCase))
        {
            kind = EmailDocumentKind.LabReport;
        }
        else
        {
            throw new BadRequestException("DocumentKind must be 'Requisition' or 'Report'.");
        }

        var result = await _sender.Send(
            new EmailDocumentCopyCommand(kind, id, request?.Wet, request?.IdempotencyKey),
            ct);

        return StatusCode(
            StatusCodes.Status202Accepted,
            ApiResponse<EmailDocumentsResponseDto>.Success(result, $"Email queued for sending to {result.RecipientEmail}."));
    }

    [HttpPost("{id:guid}/cancel")]
    [HasPermission(ClinicPermissions.LabOrdersWrite)]
    public async Task<ActionResult<ApiResponse<ClinicLabOrderDto>>> CancelLabOrder(
        [FromRoute] Guid id,
        [FromBody] CancelClinicLabOrderRequest? request,
        CancellationToken ct)
    {
        var command = new CancelClinicLabOrderCommand(id, request?.Reason);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<ClinicLabOrderDto>.Success(result, "Lab requisition cancelled successfully."));
    }
}
