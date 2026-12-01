using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Application.Models;
using ClinicEz.Comms.Domain.Entities;
using ClinicEz.Shared.Interop.Contracts;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Comms.Application.Features.Messages.Queries;

public sealed record PaginatedMessagesDto(
    IReadOnlyList<MessageDto> Items,
    bool HasMore,
    long? NextBeforeSeq);

public sealed record GetConversationMessagesQuery(
    Guid ConversationId,
    string TenantId,
    long? BeforeSeq = null,
    int Limit = 30,
    string? StaffId = null,
    string? FacilityId = null,
    string? BranchId = null,
    bool IncludeUnassignedTriage = true) : IRequest<PaginatedMessagesDto?>;

public sealed class GetConversationMessagesQueryHandler
    : IRequestHandler<GetConversationMessagesQuery, PaginatedMessagesDto?>
{
    private readonly ICommsDbContext _db;

    public GetConversationMessagesQueryHandler(ICommsDbContext db)
    {
        _db = db;
    }

    public async Task<PaginatedMessagesDto?> Handle(GetConversationMessagesQuery request, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.TenantId))
        {
            return null;
        }

        var c = await _db.Conversations
            .Include(x => x.Participants)
            .FirstOrDefaultAsync(x => x.Id == request.ConversationId && x.TenantId == request.TenantId, ct);

        if (c == null) return null;

        if (c.Scope != ConversationScope.Workspace &&
            c.Scope != ConversationScope.Branch &&
            !string.IsNullOrWhiteSpace(request.FacilityId) &&
            !string.IsNullOrWhiteSpace(c.FacilityId) &&
            !string.Equals(c.FacilityId, request.FacilityId, StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        if (c.Scope == ConversationScope.Branch &&
            !string.IsNullOrWhiteSpace(request.BranchId) &&
            !string.IsNullOrWhiteSpace(c.BranchId) &&
            !string.Equals(c.BranchId, request.BranchId, StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        if (c.Scope == ConversationScope.Direct)
        {
            var isParticipant = !string.IsNullOrWhiteSpace(request.StaffId) &&
                c.Participants.Any(p =>
                    string.Equals(p.ParticipantId, request.StaffId, StringComparison.OrdinalIgnoreCase) &&
                    p.LeftAtUtc == null);
            if (!isParticipant)
            {
                return null;
            }
        }

        if (!request.IncludeUnassignedTriage &&
            c.Scope == ConversationScope.PatientFacility &&
            (c.Status == RequestStatus.Submitted || c.Status == RequestStatus.WithTriage))
        {
            var isAssignedStaff = !string.IsNullOrWhiteSpace(request.StaffId) &&
                !string.IsNullOrWhiteSpace(c.AssignedStaffId) &&
                string.Equals(c.AssignedStaffId, request.StaffId, StringComparison.OrdinalIgnoreCase);

            if (!isAssignedStaff)
            {
                return null;
            }
        }

        var safeLimit = Math.Clamp(request.Limit <= 0 ? 30 : request.Limit, 1, 100);

        var query = _db.Messages
            .Include(m => m.Attachments)
            .Where(m => m.ConversationId == c.Id && m.TenantId == c.TenantId);

        if (request.BeforeSeq.HasValue && request.BeforeSeq.Value > 0)
        {
            var cursor = request.BeforeSeq.Value;
            query = query.Where(m => m.Seq < cursor);
        }

        var rows = await query
            .OrderByDescending(m => m.Seq)
            .Take(safeLimit + 1)
            .ToListAsync(ct);

        var hasMore = rows.Count > safeLimit;
        if (hasMore)
        {
            rows = rows.Take(safeLimit).ToList();
        }

        // Return in ascending chronological order for natural chat rendering
        rows.Reverse();

        var items = rows.Select(m => new MessageDto(
            m.Id,
            m.ConversationId,
            m.Seq,
            m.ClientMessageId,
            m.SenderType,
            m.SenderId,
            m.SenderDisplayName,
            m.ContentText,
            m.Visibility,
            m.RequiresAcknowledgement,
            m.IsAcknowledged,
            m.AcknowledgedAtUtc,
            m.AcknowledgedByAccountId,
            m.AcknowledgedByName,
            m.Attachments.Select(a => new CommsAttachmentReference(
                a.StoragePath,
                a.SafeFileName,
                a.ContentType,
                a.SanitizedSizeBytes,
                a.SHA256Checksum,
                a.Id)).ToList(),
            m.State,
            m.ClientSentAtUtc,
            m.RetentionDeadlineUtc)).ToList();

        long? nextBeforeSeq = hasMore && items.Count > 0 ? items[0].Seq : null;
        return new PaginatedMessagesDto(items, hasMore, nextBeforeSeq);
    }
}
