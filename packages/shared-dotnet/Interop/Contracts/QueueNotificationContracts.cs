using System;

namespace ClinicEz.Shared.Interop.Contracts;

public static class QueueAlertKinds
{
    public const string TicketIssued = "ticket_issued";
    public const string TicketIssuedPascal = "TicketIssued";
    public const string Called = "called_to_room";
    public const string ApproachingTurn = "approaching_turn";
    public const string TicketCancelled = "ticket_cancelled";
    public const string TicketNoShow = "ticket_no_show";
    public const string TicketOnHold = "ticket_on_hold";
    public const string CalledUpper = "Called";
    public const string ApproachingTurnPascal = "ApproachingTurn";

    public static bool IsTicketIssued(string? kind) =>
        string.Equals(kind, TicketIssued, StringComparison.OrdinalIgnoreCase) ||
        string.Equals(kind, TicketIssuedPascal, StringComparison.OrdinalIgnoreCase);

    public static bool IsCalled(string? kind) =>
        string.Equals(kind, Called, StringComparison.OrdinalIgnoreCase) ||
        string.Equals(kind, CalledUpper, StringComparison.OrdinalIgnoreCase);

    public static bool IsApproachingTurn(string? kind) =>
        string.Equals(kind, ApproachingTurn, StringComparison.OrdinalIgnoreCase) ||
        string.Equals(kind, ApproachingTurnPascal, StringComparison.OrdinalIgnoreCase);

    public static bool IsTicketCancelled(string? kind) =>
        string.Equals(kind, TicketCancelled, StringComparison.OrdinalIgnoreCase);

    public static bool IsTicketNoShow(string? kind) =>
        string.Equals(kind, TicketNoShow, StringComparison.OrdinalIgnoreCase);

    public static bool IsTicketOnHold(string? kind) =>
        string.Equals(kind, TicketOnHold, StringComparison.OrdinalIgnoreCase);
}

public sealed record PatientQueueAlertPayload(
    Guid QueueTicketId,
    string TicketNumber,
    string AlertKind,
    string Message,
    string? DoctorName,
    string? RoomOrStation,
    int? AheadInLine,
    DateTime TimestampUtc
);
