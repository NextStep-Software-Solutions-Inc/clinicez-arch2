using System;
using System.Linq.Expressions;
using ClinicEz.Comms.Domain.Entities;
using ClinicEz.Shared.Interop.Contracts;

namespace ClinicEz.Comms.Application.Common.Helpers;

/// <summary>
/// Authoritative lifecycle classification for conversations in <c>comms-api</c>.
/// Keeps triage intake caps, message guards, and reopen rules consistent across all handlers.
/// </summary>
public static class ConversationStatusRules
{
    /// <summary>
    /// Returns <see langword="true"/> for terminal conversation statuses that close the thread
    /// and do not count toward open inquiry volume caps.
    /// </summary>
    public static bool IsTerminal(RequestStatus status) =>
        status is RequestStatus.Closed
            or RequestStatus.Declined
            or RequestStatus.Resolved
            or RequestStatus.Answered
            or RequestStatus.NeedsVisit;

    /// <summary>
    /// Returns <see langword="true"/> when a conversation has been closed via timestamp or terminal status.
    /// </summary>
    public static bool IsClosed(Conversation conversation) =>
        conversation.ClosedAtUtc.HasValue || IsTerminal(conversation.Status);

    /// <summary>
    /// EF Core translatable predicate matching only active/open (non-closed, non-terminal) conversations.
    /// </summary>
    public static readonly Expression<Func<Conversation, bool>> IsOpenExpression =
        c => c.ClosedAtUtc == null
             && c.Status != RequestStatus.Closed
             && c.Status != RequestStatus.Declined
             && c.Status != RequestStatus.Resolved
             && c.Status != RequestStatus.Answered
             && c.Status != RequestStatus.NeedsVisit;
}
