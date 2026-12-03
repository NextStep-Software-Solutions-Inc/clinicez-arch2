using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Application.Models;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop.Contracts;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Comms.Application.Features.Messages.Commands;

public sealed record ConfirmDeliveryCommand(
    Guid MessageId,
    string? RecipientPartyAddress = null,
    DateTime? ReceivedAtUtc = null,
    string? TenantId = null,
    string? FacilityId = null,
    string? StaffId = null,
    string? BranchId = null,
    bool HasTriagePermission = false) : IRequest<bool>;

public sealed class ConfirmDeliveryCommandHandler : IRequestHandler<ConfirmDeliveryCommand, bool>
{
    private readonly ICommsDbContext _db;
    private readonly ICommsRealtimeNotifier _notifier;

    public ConfirmDeliveryCommandHandler(
        ICommsDbContext db,
        ICommsRealtimeNotifier notifier)
    {
        _db = db;
        _notifier = notifier;
    }

    public async Task<bool> Handle(ConfirmDeliveryCommand request, CancellationToken ct)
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

        // Enforce caller tenant/facility/conversation scoping for all authenticated callers
        // (and whenever neither TenantId nor an internal interop RecipientPartyAddress is supplied).
        var isInternalPartyAck = request.TenantId is null && !string.IsNullOrWhiteSpace(request.RecipientPartyAddress);
        if (!isInternalPartyAck)
        {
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
                    var isParticipant = !string.IsNullOrWhiteSpace(request.StaffId) &&
                        conversation.Participants.Any(p =>
                            string.Equals(p.ParticipantId, request.StaffId, StringComparison.OrdinalIgnoreCase) &&
                            p.LeftAtUtc == null);

                    if (!isParticipant)
                    {
                        throw new ForbiddenException("Unauthorized: You are not a participant in this direct conversation.");
                    }
                }

                if (conversation.Scope == ConversationScope.PatientFacility &&
                    (conversation.Status == RequestStatus.Submitted || conversation.Status == RequestStatus.WithTriage))
                {
                    var isAssignedStaff = !string.IsNullOrWhiteSpace(request.StaffId) &&
                        !string.IsNullOrWhiteSpace(conversation.AssignedStaffId) &&
                        string.Equals(conversation.AssignedStaffId, request.StaffId, StringComparison.OrdinalIgnoreCase);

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
        }

        // Idempotent: if already received, return true
        if (message.State == DeliveryState.Received)
        {
            return true;
        }

        var receiveTime = request.ReceivedAtUtc ?? DateTime.UtcNow;
        message.State = DeliveryState.Received;
        message.UpdatedAtUtc = receiveTime;

        await _db.SaveChangesAsync(ct);

        await _notifier.NotifyMessageStateChangedAsync(message.ConversationId, message.Id, DeliveryState.Received, receiveTime, ct);

        return true;
    }
}
