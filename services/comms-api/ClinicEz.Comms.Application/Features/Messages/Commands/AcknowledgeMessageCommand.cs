using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop.Contracts;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Comms.Application.Features.Messages.Commands;

public sealed record AcknowledgeMessageCommand(
    Guid MessageId,
    Guid AccountId,
    string AccountName,
    string TenantId = "",
    string? FacilityId = null,
    string? StaffId = null,
    string? BranchId = null,
    bool HasTriagePermission = false) : IRequest<bool>;

public sealed class AcknowledgeMessageCommandHandler : IRequestHandler<AcknowledgeMessageCommand, bool>
{
    private readonly ICommsDbContext _db;
    private readonly ICommsRealtimeNotifier _notifier;

    public AcknowledgeMessageCommandHandler(ICommsDbContext db, ICommsRealtimeNotifier notifier)
    {
        _db = db;
        _notifier = notifier;
    }

    public async Task<bool> Handle(AcknowledgeMessageCommand request, CancellationToken ct)
    {
        var message = await _db.Messages
            .Include(m => m.Conversation)
                .ThenInclude(c => c!.Participants)
            .FirstOrDefaultAsync(m => m.Id == request.MessageId, ct)
            ?? throw new NotFoundException($"Message '{request.MessageId}' not found.");

        var conversation = message.Conversation
            ?? await _db.Conversations
                .Include(c => c.Participants)
                .FirstOrDefaultAsync(c => c.Id == message.ConversationId, ct);

        // Tenant isolation guard (fail-closed)
        var expectedTenantId = !string.IsNullOrWhiteSpace(conversation?.TenantId)
            ? conversation!.TenantId
            : message.TenantId;

        if (string.IsNullOrWhiteSpace(request.TenantId) ||
            !string.Equals(expectedTenantId, request.TenantId, StringComparison.OrdinalIgnoreCase) ||
            (!string.IsNullOrWhiteSpace(message.TenantId) &&
             !string.Equals(message.TenantId, request.TenantId, StringComparison.OrdinalIgnoreCase)))
        {
            throw new NotFoundException($"Message '{request.MessageId}' not found.");
        }

        var effectiveStaffId = !string.IsNullOrWhiteSpace(request.StaffId)
            ? request.StaffId
            : (request.AccountId != Guid.Empty ? request.AccountId.ToString() : null);

        if (conversation != null)
        {
            if (conversation.Scope == ConversationScope.Facility &&
                !string.IsNullOrWhiteSpace(conversation.FacilityId) &&
                !string.Equals(conversation.FacilityId, request.FacilityId, StringComparison.OrdinalIgnoreCase))
            {
                throw new ForbiddenException("Unauthorized: Facility mismatch.");
            }

            if (conversation.Scope != ConversationScope.Workspace &&
                conversation.Scope != ConversationScope.Branch &&
                !string.IsNullOrWhiteSpace(conversation.FacilityId) &&
                !string.IsNullOrWhiteSpace(request.FacilityId) &&
                !string.Equals(conversation.FacilityId, request.FacilityId, StringComparison.OrdinalIgnoreCase))
            {
                throw new ForbiddenException("Unauthorized: Facility mismatch.");
            }

            if (conversation.Scope == ConversationScope.Branch &&
                !string.IsNullOrWhiteSpace(conversation.BranchId) &&
                !string.Equals(conversation.BranchId, request.BranchId, StringComparison.OrdinalIgnoreCase))
            {
                throw new ForbiddenException("Unauthorized: Branch mismatch.");
            }

            if (conversation.Scope == ConversationScope.Direct)
            {
                var isParticipant = !string.IsNullOrWhiteSpace(effectiveStaffId) &&
                    conversation.Participants.Any(p =>
                        string.Equals(p.ParticipantId, effectiveStaffId, StringComparison.OrdinalIgnoreCase) &&
                        p.LeftAtUtc == null);

                if (!isParticipant)
                {
                    throw new ForbiddenException("Unauthorized: You are not a participant in this direct conversation.");
                }
            }

            if (conversation.Scope == ConversationScope.PatientFacility &&
                (conversation.Status == RequestStatus.Submitted || conversation.Status == RequestStatus.WithTriage))
            {
                var isAssignedStaff = !string.IsNullOrWhiteSpace(effectiveStaffId) &&
                    !string.IsNullOrWhiteSpace(conversation.AssignedStaffId) &&
                    string.Equals(conversation.AssignedStaffId, effectiveStaffId, StringComparison.OrdinalIgnoreCase);

                if (!request.HasTriagePermission && !isAssignedStaff)
                {
                    throw new ForbiddenException("Access denied: request is pending triage routing.");
                }
            }
        }
        else if (!string.IsNullOrWhiteSpace(message.FacilityId) &&
                 !string.IsNullOrWhiteSpace(request.FacilityId) &&
                 !string.Equals(message.FacilityId, request.FacilityId, StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Unauthorized: Facility mismatch.");
        }

        if (!message.RequiresAcknowledgement)
        {
            throw new ValidationException("Message does not require acknowledgment.");
        }

        if (message.IsAcknowledged)
        {
            return true; // Idempotent
        }

        var ackTime = DateTime.UtcNow;
        message.IsAcknowledged = true;
        message.AcknowledgedAtUtc = ackTime;
        message.AcknowledgedByAccountId = request.AccountId;
        message.AcknowledgedByName = request.AccountName;
        message.UpdatedAtUtc = ackTime;

        await _db.SaveChangesAsync(ct);

        await _notifier.NotifyMessageAcknowledgedAsync(
            message.ConversationId,
            message.Id,
            request.AccountId,
            request.AccountName,
            ackTime,
            ct);

        return true;
    }
}
