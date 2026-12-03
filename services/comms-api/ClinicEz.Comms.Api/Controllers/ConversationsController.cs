using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Features.Conversations.Commands;
using ClinicEz.Comms.Application.Features.Conversations.Queries;
using ClinicEz.Comms.Application.Features.Messages.Commands;
using ClinicEz.Comms.Application.Features.Messages.Queries;
using ClinicEz.Comms.Application.Features.Triage.Commands;
using ClinicEz.Comms.Application.Models;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Security;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace ClinicEz.Comms.Api.Controllers;

[ApiController]
[Route("api/v1/comms/conversations")]
[Authorize]
public class ConversationsController : ControllerBase
{
    private readonly IMediator _mediator;

    public ConversationsController(IMediator mediator)
    {
        _mediator = mediator;
    }

    [HttpPost]
    public async Task<ActionResult<ConversationDto>> Create(
        [FromBody] CreateConversationRequest request,
        CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? request.TenantId;
        var facilityId = User.FindFirstValue("facility_id") ?? User.FindFirstValue("FacilityId") ?? request.FacilityId;
        var staffId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? "system";
        var staffName = User.FindFirstValue(ClaimTypes.Name) ?? User.FindFirstValue("name") ?? "Staff Member";

        var command = new CreateConversationCommand(
            tenantId,
            facilityId,
            request.BranchId,
            request.Scope,
            request.Kind,
            request.Title,
            request.ContextType,
            request.ContextId,
            request.Category,
            request.IsEmergencyConfirmed,
            request.IsLocalOnly,
            staffId,
            request.Participants,
            staffName);

        var result = await _mediator.Send(command, ct);
        return CreatedAtAction(nameof(GetById), new { id = result.Id }, result);
    }

    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<ConversationDto>>> GetList(
        [FromQuery] string? facilityId,
        [FromQuery] string? participantId,
        [FromQuery] ConversationScope? scope,
        CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var jwtFacilityId = User.FindFirstValue("facility_id") ?? User.FindFirstValue("FacilityId");
        var staffId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub");
        var hasTriagePerm = User.HasClaim("permission", CommsPermissions.MessagingTriage)
            || User.HasClaim("permissions", CommsPermissions.MessagingTriage)
            || User.IsInRole("Admin");

        string? effectiveFacilityId;
        if (!string.IsNullOrWhiteSpace(jwtFacilityId))
        {
            if (!string.IsNullOrWhiteSpace(facilityId) &&
                !string.Equals(facilityId.Trim(), jwtFacilityId.Trim(), StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    message = "Forbidden: cannot query conversations outside your authenticated facility."
                });
            }

            effectiveFacilityId = jwtFacilityId;
        }
        else
        {
            effectiveFacilityId = facilityId;
        }

        var query = new GetConversationsQuery(
            tenantId,
            effectiveFacilityId,
            participantId,
            scope,
            IncludeUnassignedTriage: hasTriagePerm,
            StaffId: staffId);
        var result = await _mediator.Send(query, ct);
        return Ok(result);
    }

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<ConversationDto>> GetById(Guid id, CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var facilityId = User.FindFirstValue("facility_id") ?? User.FindFirstValue("FacilityId");
        var branchId = User.FindFirstValue("branch_id") ?? User.FindFirstValue("BranchId");
        var staffId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub");
        var hasTriagePerm = User.HasClaim("permission", CommsPermissions.MessagingTriage)
            || User.HasClaim("permissions", CommsPermissions.MessagingTriage)
            || User.IsInRole("Admin");

        var query = new GetConversationByIdQuery(
            id,
            tenantId,
            staffId,
            FacilityId: facilityId,
            BranchId: branchId,
            IncludeUnassignedTriage: hasTriagePerm);
        var result = await _mediator.Send(query, ct);
        if (result == null) return NotFound();
        return Ok(result);
    }

    [HttpGet("{id:guid}/messages")]
    public async Task<ActionResult<PaginatedMessagesDto>> GetMessages(
        Guid id,
        [FromQuery] long? beforeSeq = null,
        [FromQuery] int limit = 30,
        CancellationToken ct = default)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var facilityId = User.FindFirstValue("facility_id") ?? User.FindFirstValue("FacilityId");
        var branchId = User.FindFirstValue("branch_id") ?? User.FindFirstValue("BranchId");
        var staffId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub");
        var hasTriagePerm = User.HasClaim("permission", CommsPermissions.MessagingTriage)
            || User.HasClaim("permissions", CommsPermissions.MessagingTriage)
            || User.IsInRole("Admin");

        var query = new GetConversationMessagesQuery(
            id,
            tenantId,
            BeforeSeq: beforeSeq,
            Limit: limit,
            StaffId: staffId,
            FacilityId: facilityId,
            BranchId: branchId,
            IncludeUnassignedTriage: hasTriagePerm);

        var result = await _mediator.Send(query, ct);
        if (result == null) return NotFound();
        return Ok(result);
    }

    [HttpPost("{id:guid}/messages")]
    public async Task<ActionResult<MessageDto>> SendMessage(
        Guid id,
        [FromBody] SendMessageApiRequest request,
        CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var facilityId = User.FindFirstValue("facility_id") ?? User.FindFirstValue("FacilityId") ?? string.Empty;
        var staffId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? string.Empty;
        var displayName = User.FindFirstValue(ClaimTypes.Name) ?? User.FindFirstValue("name") ?? "Staff Member";

        var command = new SendMessageCommand(
            id,
            tenantId,
            facilityId,
            "Staff",
            staffId,
            displayName,
            request.ContentText,
            request.Visibility,
            request.RequiresAcknowledgement,
            request.Attachments,
            request.ClientMessageId);

        var result = await _mediator.Send(command, ct);
        return Ok(result);
    }

    [HttpPost("{id:guid}/disposition")]
    public async Task<ActionResult<ConversationDto>> RecordDisposition(
        Guid id,
        [FromBody] RecordDispositionApiRequest request,
        CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var staffId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? string.Empty;
        var staffName = User.FindFirstValue(ClaimTypes.Name) ?? User.FindFirstValue("name") ?? "Staff Member";
        var permissions = User.FindAll("permissions").Select(c => c.Value).ToList();
        if (User.IsInRole("Admin"))
        {
            permissions.Add("admin");
        }

        var command = new RecordTriageDispositionCommand(
            id,
            tenantId,
            staffId,
            staffName,
            permissions,
            request.Disposition,
            request.DeclineReasonCode,
            request.AssignedStaffId,
            request.AssignedStaffName,
            request.Priority,
            request.InternalNote,
            request.PublicResponseText);

        var result = await _mediator.Send(command, ct);
        return Ok(result);
    }

    [HttpPost("{id:guid}/reopen")]
    public async Task<ActionResult<ConversationDto>> Reopen(
        Guid id,
        [FromBody] ReopenConversationApiRequest? request,
        CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var facilityId = User.FindFirstValue("facility_id") ?? User.FindFirstValue("FacilityId");
        var isStaffReopen = request?.IsStaffReopen ?? true;
        var staffId = isStaffReopen
            ? (User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? "staff")
            : null;
        var staffName = isStaffReopen
            ? (User.FindFirstValue(ClaimTypes.Name) ?? User.FindFirstValue("name") ?? "Staff Member")
            : null;

        var command = new ReopenConversationCommand(
            id,
            tenantId,
            request?.PatientId ?? Guid.Empty,
            request?.IsEmergencyConfirmed ?? false,
            request?.Reason ?? string.Empty,
            staffId,
            staffName,
            facilityId);

        var result = await _mediator.Send(command, ct);
        return Ok(result);
    }

    [HttpPost("{id:guid}/close")]
    public async Task<ActionResult<ConversationDto>> Close(
        Guid id,
        [FromBody] CloseConversationApiRequest? request,
        CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? request?.TenantId ?? string.Empty;
        var staffId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? "system";
        var staffName = User.FindFirstValue(ClaimTypes.Name) ?? User.FindFirstValue("name") ?? "Staff Member";

        var command = new CloseConversationCommand(
            id,
            tenantId,
            staffId,
            staffName,
            request?.Notes);

        var result = await _mediator.Send(command, ct);
        return Ok(result);
    }

    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var staffId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? "system";

        var command = new DeleteConversationCommand(id, tenantId, staffId);
        var deleted = await _mediator.Send(command, ct);
        if (!deleted)
        {
            return NotFound();
        }
        return NoContent();
    }

    [HttpPost("{id:guid}/participants")]
    public async Task<ActionResult<ParticipantDto>> AddParticipant(
        Guid id,
        [FromBody] AddParticipantApiRequest request,
        CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var command = new AddParticipantCommand(
            id,
            tenantId,
            request.ParticipantId,
            request.ParticipantType ?? "Staff",
            request.DisplayName ?? "Staff Member",
            request.Role ?? "Member");

        var result = await _mediator.Send(command, ct);
        return Ok(result);
    }

    [HttpDelete("{id:guid}/participants/{participantId}")]
    public async Task<IActionResult> RemoveParticipant(
        Guid id,
        string participantId,
        CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var command = new RemoveParticipantCommand(id, tenantId, participantId);
        var removed = await _mediator.Send(command, ct);
        if (!removed)
        {
            return NotFound();
        }
        return NoContent();
    }

    [HttpPatch("{id:guid}/title")]
    public async Task<ActionResult<ConversationDto>> UpdateTitle(
        Guid id,
        [FromBody] UpdateConversationTitleApiRequest request,
        CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var command = new UpdateConversationTitleCommand(id, tenantId, request.Title);
        var result = await _mediator.Send(command, ct);
        return Ok(result);
    }

    [HttpPost("{id:guid}/read")]
    public async Task<ActionResult<MarkConversationReadResult>> MarkRead(
        Guid id,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] MarkConversationReadApiRequest? request,
        CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var staffId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? string.Empty;
        var staffName = User.FindFirstValue(ClaimTypes.Name) ?? User.FindFirstValue("name") ?? "Staff Member";

        var command = new MarkConversationReadCommand(
            id,
            tenantId,
            staffId,
            staffName,
            request?.LastReadMessageId);

        var result = await _mediator.Send(command, ct);
        return Ok(result);
    }

    [HttpPatch("{id:guid}/mute")]
    public async Task<ActionResult<ParticipantDto>> SetMuted(
        Guid id,
        [FromBody] SetConversationMuteApiRequest request,
        CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var staffId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? string.Empty;
        var staffName = User.FindFirstValue(ClaimTypes.Name) ?? User.FindFirstValue("name") ?? "Staff Member";

        var command = new SetConversationMuteCommand(
            id,
            tenantId,
            staffId,
            staffName,
            request.IsMuted);

        var result = await _mediator.Send(command, ct);
        return Ok(result);
    }
}

public sealed record MarkConversationReadApiRequest(Guid? LastReadMessageId = null);

public sealed record SetConversationMuteApiRequest(bool IsMuted);

public sealed record UpdateConversationTitleApiRequest(string? Title);

public sealed record AddParticipantApiRequest(
    string ParticipantId,
    string? ParticipantType = "Staff",
    string? DisplayName = null,
    string? Role = "Member");

public sealed record CloseConversationApiRequest(string? Notes = null, string? TenantId = null);

public sealed record CreateConversationRequest(
    string TenantId,
    string FacilityId,
    string? BranchId,
    ConversationScope Scope,
    ConversationKind Kind,
    string? Title,
    string? ContextType,
    string? ContextId,
    MessageCategory? Category,
    bool IsEmergencyConfirmed,
    bool IsLocalOnly,
    IReadOnlyList<ParticipantInput>? Participants);

public sealed record SendMessageApiRequest(
    string ContentText,
    MessageVisibility Visibility = MessageVisibility.Public,
    bool RequiresAcknowledgement = false,
    IReadOnlyList<CommsAttachmentReference>? Attachments = null,
    Guid? ClientMessageId = null);
