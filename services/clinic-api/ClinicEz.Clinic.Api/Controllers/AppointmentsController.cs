using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Authorization;
using ClinicEz.Clinic.Application.Features.Appointments;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Shared.Common;
using MediatR;
using Microsoft.AspNetCore.Mvc;

namespace ClinicEz.Clinic.Api.Controllers;

[ApiController]
[Route("api/v1/appointments")]
public sealed class AppointmentsController : ControllerBase
{
    private readonly ISender _sender;

    public AppointmentsController(ISender sender)
    {
        _sender = sender;
    }

    [HttpGet]
    [HasPermission(ClinicPermissions.AppointmentsRead)]
    public async Task<ActionResult<ApiResponse<IReadOnlyList<AppointmentDto>>>> GetAppointments(
        [FromQuery] DateOnly? date = null,
        [FromQuery] AppointmentStatus? status = null,
        [FromQuery] DateOnly? startDate = null,
        [FromQuery] DateOnly? endDate = null,
        [FromQuery] Guid? doctorId = null,
        CancellationToken ct = default)
    {
        var result = await _sender.Send(new GetAppointmentsQuery(
            Date: date,
            Status: status,
            StartDate: startDate,
            EndDate: endDate,
            DoctorId: doctorId), ct);
        return Ok(ApiResponse<IReadOnlyList<AppointmentDto>>.Success(result));
    }

    [HttpGet("{id:guid}")]
    [HasPermission(ClinicPermissions.AppointmentsRead)]
    public async Task<ActionResult<ApiResponse<AppointmentDto>>> GetAppointmentById(
        Guid id,
        CancellationToken ct = default)
    {
        var result = await _sender.Send(new GetAppointmentByIdQuery(id), ct);
        return Ok(ApiResponse<AppointmentDto>.Success(result));
    }

    [HttpPost]
    [HasPermission(ClinicPermissions.AppointmentsManage)]
    public async Task<ActionResult<ApiResponse<AppointmentDto>>> CreateAppointment(
        [FromBody] CreateAppointmentCommand command,
        CancellationToken ct)
    {
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<AppointmentDto>.Success(result, "Appointment scheduled successfully."));
    }

    [HttpPut("{id:guid}/confirm")]
    [HasPermission(ClinicPermissions.AppointmentsManage)]
    public async Task<ActionResult<ApiResponse<AppointmentDto>>> ConfirmAppointment(
        Guid id,
        [FromBody] ConfirmAppointmentRequest? request = null,
        CancellationToken ct = default)
    {
        var result = await _sender.Send(new ConfirmAppointmentCommand(
            id,
            request?.DoctorId,
            request?.ScheduledAt,
            request?.DurationMinutes,
            request?.AssignmentNote), ct);
        return Ok(ApiResponse<AppointmentDto>.Success(result, "Appointment confirmed successfully."));
    }

    [HttpPut("{id:guid}/reschedule")]
    [HasPermission(ClinicPermissions.AppointmentsManage)]
    public async Task<ActionResult<ApiResponse<AppointmentDto>>> RescheduleAppointment(
        Guid id,
        [FromBody] RescheduleAppointmentRequest request,
        CancellationToken ct)
    {
        var command = new RescheduleAppointmentCommand(id, request.NewScheduledAt, request.DurationMinutes, request.Reason);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<AppointmentDto>.Success(result, "Appointment rescheduled successfully."));
    }

    [HttpPut("{id:guid}/cancel")]
    [HasPermission(ClinicPermissions.AppointmentsManage)]
    public async Task<ActionResult<ApiResponse<AppointmentDto>>> CancelAppointment(
        Guid id,
        [FromBody] CancelAppointmentRequest? request,
        CancellationToken ct)
    {
        var command = new CancelAppointmentCommand(id, request?.Reason);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<AppointmentDto>.Success(result, "Appointment cancelled successfully."));
    }

    [HttpPut("{id:guid}/no-show")]
    [HasPermission(ClinicPermissions.AppointmentsManage)]
    public async Task<ActionResult<ApiResponse<AppointmentDto>>> MarkAppointmentNoShow(
        Guid id,
        [FromBody] MarkAppointmentNoShowRequest? request,
        CancellationToken ct)
    {
        var command = new MarkAppointmentNoShowCommand(id, request?.Reason);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<AppointmentDto>.Success(result, "Appointment marked as no-show."));
    }

    [HttpPost("{id:guid}/remind")]
    [HasPermission(ClinicPermissions.AppointmentsManage)]
    public async Task<ActionResult<ApiResponse<AppointmentDto>>> SendAppointmentReminder(
        Guid id,
        CancellationToken ct)
    {
        var command = new SendAppointmentReminderCommand(id);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<AppointmentDto>.Success(result, "Appointment reminder sent successfully."));
    }
}

public sealed record ConfirmAppointmentRequest(
    Guid? DoctorId = null,
    DateTime? ScheduledAt = null,
    int? DurationMinutes = null,
    string? AssignmentNote = null);

public sealed record RescheduleAppointmentRequest(
    DateTime NewScheduledAt,
    int? DurationMinutes = null,
    string? Reason = null);

public sealed record CancelAppointmentRequest(string? Reason);

public sealed record MarkAppointmentNoShowRequest(string? Reason = null);
