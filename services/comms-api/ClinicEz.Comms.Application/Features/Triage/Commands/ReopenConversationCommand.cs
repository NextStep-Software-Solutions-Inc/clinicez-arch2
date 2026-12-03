using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Helpers;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Application.Models;
using ClinicEz.Comms.Domain.Entities;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Comms.Application.Features.Triage.Commands;

public sealed record ReopenConversationCommand(
    Guid ConversationId,
    string TenantId,
    Guid PatientId,
    bool? IsEmergencyConfirmed,
    string Reason,
    string? ReopenedByStaffId = null,
    string? ReopenedByStaffName = null,
    string? FacilityId = null) : IRequest<ConversationDto>;

public sealed class ReopenConversationCommandHandler : IRequestHandler<ReopenConversationCommand, ConversationDto>
{
    private readonly ICommsDbContext _db;
    private readonly ICommsRealtimeNotifier _notifier;
    private readonly IInteropPublisher? _publisher;

    public ReopenConversationCommandHandler(
        ICommsDbContext db,
        ICommsRealtimeNotifier notifier,
        IInteropPublisher? publisher = null)
    {
        _db = db;
        _notifier = notifier;
        _publisher = publisher;
    }

    public async Task<ConversationDto> Handle(ReopenConversationCommand request, CancellationToken ct)
    {
        var now = DateTime.UtcNow;

        var conversation = await _db.Conversations
            .Include(c => c.Participants)
            .Include(c => c.Messages)
            .FirstOrDefaultAsync(c => c.Id == request.ConversationId && c.TenantId == request.TenantId, ct)
            ?? throw new NotFoundException($"Conversation '{request.ConversationId}' not found.");

        if (!ConversationStatusRules.IsClosed(conversation))
        {
            throw new ValidationException("Only closed or terminal conversations can be reopened.");
        }

        if (!string.IsNullOrWhiteSpace(request.FacilityId) &&
            !string.Equals(conversation.FacilityId, request.FacilityId, StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Cannot reopen a conversation belonging to another facility.");
        }

        var isStaffReopen = !string.IsNullOrWhiteSpace(request.ReopenedByStaffId);
        var isPatientTriage =
            conversation.Scope == ConversationScope.PatientFacility ||
            request.PatientId != Guid.Empty;

        if (!isPatientTriage)
        {
            // Staff Archive Recovery path for Direct / StaffContext / Facility threads
            if (!isStaffReopen)
            {
                throw new ForbiddenException("Only authenticated clinic staff can recover an archived conversation.");
            }

            if (conversation.Scope == ConversationScope.Direct)
            {
                var isParticipant = conversation.Participants.Any(p =>
                    p.LeftAtUtc == null &&
                    string.Equals(p.ParticipantId, request.ReopenedByStaffId, StringComparison.OrdinalIgnoreCase));
                if (!isParticipant)
                {
                    throw new ForbiddenException("Only participants of a direct conversation can recover it from archive.");
                }
            }

            conversation.ReopenCount++;
            conversation.Status = RequestStatus.Submitted;
            conversation.ClosedAtUtc = null;
            conversation.ClosedBy = null;
            conversation.Version++;

            conversation.LastSeq++;
            conversation.MessageCount++;
            var staffDisplayName = string.IsNullOrWhiteSpace(request.ReopenedByStaffName)
                ? "Clinic Staff"
                : request.ReopenedByStaffName.Trim();
            var recoveryText = string.IsNullOrWhiteSpace(request.Reason)
                ? $"Conversation recovered from archive by {staffDisplayName}."
                : $"Conversation recovered from archive by {staffDisplayName}: {request.Reason.Trim()}";

            var recoverMsg = new Message
            {
                Id = Guid.NewGuid(),
                ConversationId = conversation.Id,
                TenantId = conversation.TenantId,
                FacilityId = conversation.FacilityId,
                Seq = conversation.LastSeq,
                SenderType = "System",
                SenderId = request.ReopenedByStaffId,
                SenderDisplayName = staffDisplayName,
                ContentText = recoveryText,
                Visibility = MessageVisibility.Public,
                State = DeliveryState.Received,
                ClientSentAtUtc = now,
                ServerReceivedAtUtc = now,
                RetentionDeadlineUtc = now.AddYears(10)
            };
            conversation.Messages.Add(recoverMsg);
            _db.Messages.Add(recoverMsg);
            conversation.LastMessageAtUtc = now;
            conversation.LastMessageSnippet = recoverMsg.ContentText;

            await _db.SaveChangesAsync(ct);

            var recoveredDto = new ConversationDto(
                conversation.Id,
                conversation.TenantId,
                conversation.FacilityId,
                conversation.BranchId,
                conversation.Scope,
                conversation.Kind,
                conversation.Title,
                conversation.ContextType,
                conversation.ContextId,
                conversation.Category,
                conversation.Status,
                conversation.TriageDisposition,
                conversation.DeclineReasonCode,
                conversation.AssignedStaffId,
                conversation.AssignedStaffName,
                conversation.Priority,
                conversation.IsEmergencyConfirmed,
                conversation.IsLocalOnly,
                conversation.ReopenCount,
                conversation.HomeCellId,
                conversation.LastMessageAtUtc,
                conversation.LastMessageSnippet,
                conversation.MessageCount,
                conversation.LastSeq,
                conversation.CreatedAtUtc,
                conversation.CreatedBy,
                conversation.ClosedAtUtc,
                conversation.ClosedBy,
                conversation.Participants.Select(p => new ParticipantDto(
                    p.Id, p.ConversationId, p.TenantId, p.ParticipantType, p.ParticipantId,
                    p.DisplayName, p.Role, p.JoinedAtUtc, p.LeftAtUtc, p.LastReadMessageId,
                    p.LastReadAtUtc, p.IsMuted)).ToList(),
                conversation.PatientId,
                conversation.SubmittingAccountId,
                conversation.Relationship,
                conversation.GrantId,
                conversation.GrantWindowEndUtc,
                conversation.IsOffHoursSubmission,
                conversation.TriageDueAtUtc,
                conversation.TriagedAtUtc,
                conversation.TriagedByStaffId,
                conversation.TriagedByStaffName,
                conversation.IdleDeadlineUtc,
                conversation.SlaBreached,
                conversation.SupervisorAlertedAtUtc);

            await _notifier.NotifyConversationUpdatedAsync(recoveredDto, ct);
            return recoveredDto;
        }

        // 1. Reopen Guard: At most 1 reopen allowed per conversation lifecycle
        if (conversation.ReopenCount >= 1)
        {
            throw new ValidationException("REOPEN_LIMIT_EXCEEDED: A conversation inquiry can only be reopened once.");
        }

        // 2. Emergency Screening Gate
        if (!request.IsEmergencyConfirmed.HasValue)
        {
            throw new ValidationException("EMERGENCY_CONFIRMATION_REQUIRED: Emergency screening confirmation is required before reopening an inquiry.");
        }

        if (request.IsEmergencyConfirmed.Value)
        {
            throw new ValidationException("EMERGENCY_REDIRECT: Medical emergencies cannot be addressed via message reopening. Please call 911 or proceed to the nearest emergency department.");
        }

        // 3. Live Eligibility Grant Verification
        var activeGrant = await _db.EligibilityGrants
            .Where(g => g.TenantId == request.TenantId
                     && g.FacilityId == conversation.FacilityId
                     && g.PatientId == request.PatientId
                     && g.IsActive
                     && g.WindowStartUtc <= now
                     && g.WindowEndUtc >= now)
            .OrderByDescending(g => g.WindowEndUtc)
            .FirstOrDefaultAsync(ct);

        if (activeGrant == null)
        {
            throw new ForbiddenException("INELIGIBLE: Active eligibility grant has expired or was revoked. Inquiry cannot be reopened.");
        }

        // 4. Reset Conversation to WithTriage
        conversation.ReopenCount++;
        conversation.Status = RequestStatus.WithTriage;
        conversation.ClosedAtUtc = null;
        conversation.ClosedBy = null;
        conversation.TriageDisposition = null;
        conversation.DeclineReasonCode = null;
        conversation.AssignedStaffId = null;
        conversation.AssignedStaffName = null;
        conversation.GrantId = activeGrant.Id;
        conversation.GrantWindowEndUtc = activeGrant.WindowEndUtc;
        conversation.Version++;

        // Calculate SLA (PHT UTC+8)
        var phtTime = now.AddHours(8);
        var phtHour = phtTime.Hour;
        var phtDay = phtTime.DayOfWeek;
        var isOffHours = phtHour < 8 || phtHour >= 17 || phtDay == DayOfWeek.Saturday || phtDay == DayOfWeek.Sunday;

        if (isOffHours)
        {
            var nextDay = phtTime.Date;
            do
            {
                nextDay = nextDay.AddDays(1);
            } while (nextDay.DayOfWeek == DayOfWeek.Saturday || nextDay.DayOfWeek == DayOfWeek.Sunday);

            conversation.IsOffHoursSubmission = true;
            conversation.TriageDueAtUtc = nextDay.AddHours(10).AddHours(-8);
        }
        else
        {
            conversation.IsOffHoursSubmission = false;
            conversation.TriageDueAtUtc = now.AddHours(2);
        }

        // 5. Add Reopen Notification Message
        conversation.LastSeq++;
        conversation.MessageCount++;
        var patientDisplayName = CommsInquiryDisplayHelper.ResolvePatientParticipantName(conversation.Participants) ?? "Patient";
        var reopenMsg = new Message
        {
            Id = Guid.NewGuid(),
            ConversationId = conversation.Id,
            TenantId = conversation.TenantId,
            FacilityId = conversation.FacilityId,
            Seq = conversation.LastSeq,
            SenderType = isStaffReopen ? "Staff" : "Patient",
            SenderId = isStaffReopen ? request.ReopenedByStaffId : request.PatientId.ToString(),
            SenderDisplayName = isStaffReopen
                ? (string.IsNullOrWhiteSpace(request.ReopenedByStaffName) ? "Clinic Staff" : request.ReopenedByStaffName)
                : patientDisplayName,
            ContentText = isStaffReopen
                ? $"Inquiry reopened by clinic staff: {request.Reason.Trim()}"
                : $"Inquiry reopened by patient: {request.Reason.Trim()}",
            Visibility = MessageVisibility.Public,
            State = DeliveryState.Received,
            ClientSentAtUtc = now,
            ServerReceivedAtUtc = now,
            RetentionDeadlineUtc = now.AddYears(10)
        };
        conversation.Messages.Add(reopenMsg);
        _db.Messages.Add(reopenMsg);
        conversation.LastMessageAtUtc = now;
        conversation.LastMessageSnippet = reopenMsg.ContentText;

        // 6. Outbox Notification: Thread State Changed
        if (_publisher != null)
        {
            var from = Party.ForFacility(conversation.TenantId, conversation.FacilityId, FacilityType.Clinic, service: InteropServices.Comms);
            var toFacility = Party.ForFacility(conversation.TenantId, conversation.FacilityId, FacilityType.Clinic);

            var stateChangedPayload = new CommsThreadStateChangedPayload(
                ConversationId: conversation.Id,
                TenantId: conversation.TenantId,
                FacilityId: conversation.FacilityId,
                NewStatus: conversation.Status,
                Disposition: null,
                DeclineReasonCode: null,
                AssignedStaffId: conversation.AssignedStaffId,
                AssignedStaffName: conversation.AssignedStaffName,
                Version: conversation.Version,
                ChangedAtUtc: now);

            _publisher.Enqueue(
                InteropTypes.CommsThreadStateChanged,
                from,
                toFacility,
                correlationId: conversation.Id,
                stateChangedPayload);

            CommsPatientReplicationHelper.EnqueueThreadStateToPatient(_publisher, conversation, now);
        }

        await _db.SaveChangesAsync(ct);

        var dto = new ConversationDto(
            conversation.Id,
            conversation.TenantId,
            conversation.FacilityId,
            conversation.BranchId,
            conversation.Scope,
            conversation.Kind,
            conversation.Title,
            conversation.ContextType,
            conversation.ContextId,
            conversation.Category,
            conversation.Status,
            conversation.TriageDisposition,
            conversation.DeclineReasonCode,
            conversation.AssignedStaffId,
            conversation.AssignedStaffName,
            conversation.Priority,
            conversation.IsEmergencyConfirmed,
            conversation.IsLocalOnly,
            conversation.ReopenCount,
            conversation.HomeCellId,
            conversation.LastMessageAtUtc,
            conversation.LastMessageSnippet,
            conversation.MessageCount,
            conversation.LastSeq,
            conversation.CreatedAtUtc,
            conversation.CreatedBy,
            conversation.ClosedAtUtc,
            conversation.ClosedBy,
            conversation.Participants.Select(p => new ParticipantDto(
                p.Id, p.ConversationId, p.TenantId, p.ParticipantType, p.ParticipantId,
                p.DisplayName, p.Role, p.JoinedAtUtc, p.LeftAtUtc, p.LastReadMessageId,
                p.LastReadAtUtc, p.IsMuted)).ToList(),
            conversation.PatientId,
            conversation.SubmittingAccountId,
            conversation.Relationship,
            conversation.GrantId,
            conversation.GrantWindowEndUtc,
            conversation.IsOffHoursSubmission,
            conversation.TriageDueAtUtc,
            conversation.TriagedAtUtc,
            conversation.TriagedByStaffId,
            conversation.TriagedByStaffName,
            conversation.IdleDeadlineUtc,
            conversation.SlaBreached,
            conversation.SupervisorAlertedAtUtc,
            LastMessageSenderId: reopenMsg.SenderId);

        await _notifier.NotifyConversationUpdatedAsync(dto, ct);

        return dto;
    }
}
