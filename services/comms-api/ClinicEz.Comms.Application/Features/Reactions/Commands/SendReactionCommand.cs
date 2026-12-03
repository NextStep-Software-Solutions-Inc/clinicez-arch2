using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Domain.Entities;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop.Contracts;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Comms.Application.Features.Reactions.Commands;

public sealed record SendReactionCommand(
    Guid MessageId,
    string UserId,
    string? UserDisplayName,
    string Reaction,
    string? TenantId = null,
    string? FacilityId = null,
    string? BranchId = null) : IRequest<bool>;

public sealed class SendReactionCommandHandler : IRequestHandler<SendReactionCommand, bool>
{
    private readonly ICommsDbContext _db;
    private readonly ICommsRealtimeNotifier _notifier;

    public SendReactionCommandHandler(ICommsDbContext db, ICommsRealtimeNotifier notifier)
    {
        _db = db;
        _notifier = notifier;
    }

    public async Task<bool> Handle(SendReactionCommand request, CancellationToken ct)
    {
        if (!AllowedReactions.IsValid(request.Reaction))
        {
            throw new ValidationException("Invalid reaction emoji. Only standard 6 reactions permitted.");
        }

        var message = await _db.Messages
            .Include(m => m.Conversation)
                .ThenInclude(c => c!.Participants)
            .FirstOrDefaultAsync(m => m.Id == request.MessageId, ct)
            ?? throw new NotFoundException($"Message '{request.MessageId}' not found.");

        var conversation = message.Conversation
            ?? await _db.Conversations
                .Include(c => c.Participants)
                .FirstOrDefaultAsync(c => c.Id == message.ConversationId, ct);

        // Tenant isolation guard when caller tenant context is supplied (all API/Hub requests supply non-null TenantId)
        if (request.TenantId is not null)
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
        }

        // Facility & branch scoping guard
        if (conversation != null)
        {
            if (conversation.Scope == ConversationScope.Facility &&
                (request.TenantId is not null || request.FacilityId is not null) &&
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
                (request.TenantId is not null || request.BranchId is not null) &&
                !string.IsNullOrWhiteSpace(conversation.BranchId) &&
                !string.Equals(conversation.BranchId, request.BranchId, StringComparison.OrdinalIgnoreCase))
            {
                throw new ForbiddenException("Unauthorized: Branch mismatch.");
            }

            // Direct conversation privacy guard: only active participants may react
            if (conversation.Scope == ConversationScope.Direct)
            {
                var isParticipant = !string.IsNullOrWhiteSpace(request.UserId) &&
                    conversation.Participants.Any(p =>
                        string.Equals(p.ParticipantId, request.UserId, StringComparison.OrdinalIgnoreCase) &&
                        p.LeftAtUtc == null);

                if (!isParticipant)
                {
                    throw new ForbiddenException("Unauthorized: You are not a participant in this direct conversation.");
                }
            }
        }
        else if (!string.IsNullOrWhiteSpace(message.FacilityId) &&
                 !string.IsNullOrWhiteSpace(request.FacilityId) &&
                 !string.Equals(message.FacilityId, request.FacilityId, StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Unauthorized: Facility mismatch.");
        }

        if (conversation?.Scope == ConversationScope.PatientFacility)
        {
            throw new ValidationException("Reactions are forbidden on patient-facing conversations.");
        }

        var existingReaction = await _db.MessageReactions
            .FirstOrDefaultAsync(r => r.MessageId == request.MessageId && r.UserId == request.UserId && r.Reaction == request.Reaction, ct);

        bool isAdded;
        if (existingReaction != null)
        {
            _db.MessageReactions.Remove(existingReaction);
            isAdded = false;
        }
        else
        {
            var newReaction = new MessageReaction
            {
                MessageId = request.MessageId,
                UserId = request.UserId,
                UserDisplayName = request.UserDisplayName,
                Reaction = request.Reaction,
                CreatedAtUtc = DateTime.UtcNow
            };
            _db.MessageReactions.Add(newReaction);
            isAdded = true;
        }

        await _db.SaveChangesAsync(ct);

        var totalCount = await _db.MessageReactions
            .CountAsync(r => r.MessageId == request.MessageId && r.Reaction == request.Reaction, ct);

        await _notifier.NotifyReactionUpdatedAsync(
            message.ConversationId,
            message.Id,
            request.Reaction,
            request.UserId,
            request.UserDisplayName,
            isAdded,
            totalCount,
            ct);

        return isAdded;
    }
}
