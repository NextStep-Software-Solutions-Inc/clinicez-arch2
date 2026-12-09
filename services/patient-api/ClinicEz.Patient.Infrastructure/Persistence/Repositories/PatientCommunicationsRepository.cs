using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Interfaces;

namespace ClinicEz.Patient.Infrastructure.Persistence.Repositories;

public sealed class PatientCommunicationsRepository : BaseRepository<PatientConversation>, IPatientCommunicationsRepository
{
    public PatientCommunicationsRepository(ApplicationDbContext context) : base(context) { }

    public async Task<IReadOnlyList<PatientConversation>> GetConversationsForPatientsAsync(
        IEnumerable<Guid> patientIds,
        bool includeHidden = false,
        CancellationToken ct = default)
    {
        var idList = patientIds.ToList();
        var query = Context.PatientConversations
            .AsNoTracking()
            .Where(c => idList.Contains(c.PatientId));

        if (!includeHidden)
        {
            query = query.Where(c => !c.IsHiddenByPatient);
        }

        return await query
            .OrderByDescending(c => c.LastMessageAtUtc)
            .ToListAsync(ct);
    }

    public async Task<PatientConversation?> GetConversationByIdAsync(Guid conversationId, CancellationToken ct = default)
    {
        return await Context.PatientConversations
            .FirstOrDefaultAsync(c => c.Id == conversationId, ct);
    }

    public async Task<PatientConversation?> GetConversationMetadataAsync(Guid conversationId, CancellationToken ct = default)
    {
        return await Context.PatientConversations
            .Include(c => c.Patient)
            .FirstOrDefaultAsync(c => c.Id == conversationId, ct);
    }

    public async Task<PatientConversation?> GetConversationWithMessagesAsync(Guid conversationId, CancellationToken ct = default)
    {
        return await Context.PatientConversations
            .Include(c => c.Patient)
            .Include(c => c.Messages.OrderBy(m => m.CreatedAtUtc).ThenBy(m => m.Seq).ThenBy(m => m.Id))
                .ThenInclude(m => m.Attachments)
            .FirstOrDefaultAsync(c => c.Id == conversationId, ct);
    }

    public async Task<(IReadOnlyList<PatientMessage> Items, bool HasMore, long? NextBeforeSeq, Guid? NextBeforeMessageId)> GetPaginatedMessagesAsync(
        Guid conversationId,
        long? beforeSeq,
        Guid? beforeMessageId,
        int limit,
        CancellationToken ct = default)
    {
        var safeLimit = Math.Clamp(limit <= 0 ? 30 : limit, 1, 100);

        PatientMessage? anchor = null;
        if (beforeMessageId.HasValue && beforeMessageId.Value != Guid.Empty)
        {
            anchor = await Context.PatientMessages
                .AsNoTracking()
                .FirstOrDefaultAsync(m => m.ConversationId == conversationId && m.Id == beforeMessageId.Value, ct);

            if (anchor == null)
            {
                return (Array.Empty<PatientMessage>(), false, null, null);
            }
        }

        IQueryable<PatientMessage> query = Context.PatientMessages
            .AsNoTracking()
            .Include(m => m.Attachments)
            .Where(m => m.ConversationId == conversationId);

        List<PatientMessage> rows;
        if (anchor != null)
        {
            var anchorCreatedAt = anchor.CreatedAtUtc;
            var anchorSeq = anchor.Seq;
            var anchorId = anchor.Id;

            var candidates = await query
                .Where(m => m.CreatedAtUtc <= anchorCreatedAt)
                .OrderByDescending(m => m.CreatedAtUtc)
                .ThenByDescending(m => m.Seq)
                .ThenByDescending(m => m.Id)
                .Take(safeLimit + 16)
                .ToListAsync(ct);

            rows = candidates
                .Where(m =>
                    m.CreatedAtUtc < anchorCreatedAt ||
                    (m.CreatedAtUtc == anchorCreatedAt &&
                     (m.Seq < anchorSeq || (m.Seq == anchorSeq && m.Id.CompareTo(anchorId) < 0))))
                .Take(safeLimit + 1)
                .ToList();
        }
        else if (beforeSeq.HasValue && beforeSeq.Value > 0)
        {
            var cursor = beforeSeq.Value;
            rows = await query
                .Where(m => m.Seq < cursor)
                .OrderByDescending(m => m.Seq)
                .ThenByDescending(m => m.CreatedAtUtc)
                .ThenByDescending(m => m.Id)
                .Take(safeLimit + 1)
                .ToListAsync(ct);
        }
        else
        {
            rows = await query
                .OrderByDescending(m => m.CreatedAtUtc)
                .ThenByDescending(m => m.Seq)
                .ThenByDescending(m => m.Id)
                .Take(safeLimit + 1)
                .ToListAsync(ct);
        }

        var hasMore = rows.Count > safeLimit;
        if (hasMore)
        {
            rows = rows.Take(safeLimit).ToList();
        }

        // Return in ascending chronological order for natural chat rendering
        rows.Reverse();

        var oldest = rows.Count > 0 ? rows[0] : null;
        long? nextBeforeSeq = hasMore && oldest != null ? oldest.Seq : null;
        Guid? nextBeforeMessageId = hasMore && oldest != null ? oldest.Id : null;

        return (rows, hasMore, nextBeforeSeq, nextBeforeMessageId);
    }

    public async Task<PatientMessage?> GetMessageByIdAsync(Guid messageId, CancellationToken ct = default)
    {
        return await Context.PatientMessages
            .Include(m => m.Conversation)
            .Include(m => m.Attachments)
            .FirstOrDefaultAsync(m => m.Id == messageId, ct);
    }

    public async Task<PatientMessage?> GetMessageByClientMessageIdAsync(
        Guid conversationId,
        Guid clientMessageId,
        CancellationToken ct = default)
    {
        return await Context.PatientMessages
            .Include(m => m.Attachments)
            .FirstOrDefaultAsync(m => m.ConversationId == conversationId && m.ClientMessageId == clientMessageId, ct);
    }

    public async Task<PatientEligibilityGrant?> GetActiveGrantAsync(
        Guid patientId,
        string facilityId,
        DateTime now,
        CancellationToken ct = default)
    {
        return await Context.PatientEligibilityGrants
            .AsNoTracking()
            .FirstOrDefaultAsync(g =>
                g.PatientId == patientId &&
                g.FacilityId == facilityId &&
                g.IsActive &&
                (g.WindowStartUtc == null || g.WindowStartUtc <= now) &&
                (g.WindowEndUtc == null || g.WindowEndUtc > now),
                ct);
    }

    public async Task<IReadOnlyList<PatientEligibilityGrant>> GetActiveGrantsForPatientsAsync(
        IEnumerable<Guid> patientIds,
        DateTime now,
        CancellationToken ct = default)
    {
        var idList = patientIds.ToList();
        return await Context.PatientEligibilityGrants
            .AsNoTracking()
            .Where(g =>
                idList.Contains(g.PatientId) &&
                g.IsActive &&
                (g.WindowStartUtc == null || g.WindowStartUtc <= now) &&
                (g.WindowEndUtc == null || g.WindowEndUtc > now))
            .OrderByDescending(g => g.SyncedAtUtc)
            .ToListAsync(ct);
    }

    public async Task AddConversationAsync(PatientConversation conversation, CancellationToken ct = default)
    {
        await Context.PatientConversations.AddAsync(conversation, ct);
    }

    public async Task AddMessageAsync(PatientMessage message, CancellationToken ct = default)
    {
        await Context.PatientMessages.AddAsync(message, ct);
    }

    public async Task AddAttachmentAsync(PatientMessageAttachment attachment, CancellationToken ct = default)
    {
        await Context.PatientMessageAttachments.AddAsync(attachment, ct);
    }

    public void RemoveAttachment(PatientMessageAttachment attachment)
    {
        Context.PatientMessageAttachments.Remove(attachment);
    }

    public async Task<PatientMessageAttachment?> GetAttachmentByIdAsync(Guid attachmentId, CancellationToken ct = default)
    {
        return await Context.PatientMessageAttachments
            .Include(a => a.Message)
                .ThenInclude(m => m!.Conversation)
            .FirstOrDefaultAsync(a => a.Id == attachmentId, ct);
    }

    public async Task<IReadOnlyList<PatientMessageAttachment>> GetAttachmentsByStorageKeysAsync(
        IEnumerable<string> storageKeys,
        CancellationToken ct = default)
    {
        var keys = storageKeys.Where(k => !string.IsNullOrWhiteSpace(k)).Distinct().ToList();
        if (keys.Count == 0)
        {
            return Array.Empty<PatientMessageAttachment>();
        }

        return await Context.PatientMessageAttachments
            .Where(a => keys.Contains(a.StorageKey))
            .ToListAsync(ct);
    }

    public async Task<long> GetNextSequenceForConversationAsync(Guid conversationId, CancellationToken ct = default)
    {
        var maxSeq = await Context.PatientMessages
            .Where(m => m.ConversationId == conversationId)
            .MaxAsync(m => (long?)m.Seq, ct);

        return (maxSeq ?? 0) + 1;
    }

    public void UpdateConversation(PatientConversation conversation)
    {
        Context.PatientConversations.Update(conversation);
    }

    public void UpdateMessage(PatientMessage message)
    {
        Context.PatientMessages.Update(message);
    }
}
