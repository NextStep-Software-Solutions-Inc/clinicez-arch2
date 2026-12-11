namespace ClinicEz.Clinic.Application.Features.Audit.Queries;

using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Features.Audit.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;

public sealed record GetAuditLogsQuery(
    string? Category = null,
    string? Severity = null,
    string? Action = null,
    Guid? ActorId = null,
    string? EntityId = null,
    string? Search = null,
    DateTime? StartDate = null,
    DateTime? EndDate = null,
    string? Before = null,
    int PageSize = 50,
    Guid? PatientId = null,
    string? Outcome = null,
    string? ClientIp = null,
    string? TargetEntityType = null,
    string? CorrelationId = null) : IRequest<AuditLogListDto>;

public sealed class GetAuditLogsQueryValidator : AbstractValidator<GetAuditLogsQuery>
{
    public GetAuditLogsQueryValidator()
    {
        RuleFor(x => x.PageSize)
            .InclusiveBetween(1, 100)
            .WithMessage("Page size must be between 1 and 100.");

        When(x => x.StartDate.HasValue && x.EndDate.HasValue, () =>
        {
            RuleFor(x => x.StartDate!.Value)
                .LessThanOrEqualTo(x => x.EndDate!.Value)
                .WithMessage("StartDate must be earlier than or equal to EndDate.");
        });
    }
}

public sealed class GetAuditLogsQueryHandler : IRequestHandler<GetAuditLogsQuery, AuditLogListDto>
{
    private readonly IRepository<AuditEntry> _auditRepo;

    public GetAuditLogsQueryHandler(IRepository<AuditEntry> auditRepo)
    {
        _auditRepo = auditRepo ?? throw new ArgumentNullException(nameof(auditRepo));
    }

    public async Task<AuditLogListDto> Handle(GetAuditLogsQuery request, CancellationToken cancellationToken)
    {
        IQueryable<AuditEntry> query = ApplyFilters(
            _auditRepo.Query().AsNoTracking(),
            request.Category,
            request.Severity,
            request.Action,
            request.ActorId,
            request.EntityId,
            request.Search,
            request.StartDate,
            request.EndDate,
            request.PatientId,
            request.Outcome,
            request.ClientIp,
            request.TargetEntityType,
            request.CorrelationId);

        // Capture true filtered total BEFORE backward cursor pagination and page slicing
        var totalCount = await query.CountAsync(cancellationToken);

        // Backward Cursor Pagination using Before timestamp
        if (!string.IsNullOrWhiteSpace(request.Before))
        {
            if (DateTime.TryParse(request.Before, null, System.Globalization.DateTimeStyles.RoundtripKind, out var parsedCursor))
            {
                var cursorUtc = DateTime.SpecifyKind(parsedCursor, DateTimeKind.Utc);
                query = query.Where(e => e.Timestamp < cursorUtc);
            }
        }

        var pageSize = Math.Clamp(request.PageSize, 1, 100);

        // Order by indexed (ClinicId, Timestamp DESC)
        var entries = await query
            .OrderByDescending(e => e.Timestamp)
            .ThenByDescending(e => e.Id)
            .Take(pageSize + 1)
            .ToListAsync(cancellationToken);

        bool hasMore = entries.Count > pageSize;
        var pageItems = hasMore ? entries.Take(pageSize).ToList() : entries;

        string? nextCursor = hasMore && pageItems.Count > 0
            ? pageItems[^1].Timestamp.ToUniversalTime().ToString("o")
            : null;

        var dtos = pageItems.Select(MapToDto).ToList().AsReadOnly();

        return new AuditLogListDto(
            Items: dtos,
            HasMore: hasMore,
            NextCursor: nextCursor,
            TotalCount: totalCount);
    }

    internal static IQueryable<AuditEntry> ApplyFilters(
        IQueryable<AuditEntry> query,
        string? category,
        string? severity,
        string? action,
        Guid? actorId,
        string? entityId,
        string? search,
        DateTime? startDate,
        DateTime? endDate,
        Guid? patientId,
        string? outcome,
        string? clientIp,
        string? targetEntityType,
        string? correlationId)
    {
        if (!string.IsNullOrWhiteSpace(category) && !string.Equals(category, "All", StringComparison.OrdinalIgnoreCase))
        {
            query = query.Where(e => e.Category == category.Trim());
        }

        if (!string.IsNullOrWhiteSpace(severity) && !string.Equals(severity, "All", StringComparison.OrdinalIgnoreCase))
        {
            query = query.Where(e => e.Severity == severity.Trim());
        }

        if (!string.IsNullOrWhiteSpace(action))
        {
            query = query.Where(e => e.Action == action.Trim());
        }

        if (actorId.HasValue)
        {
            query = query.Where(e => e.ActorStaffId == actorId.Value);
        }

        if (!string.IsNullOrWhiteSpace(entityId))
        {
            query = query.Where(e => e.TargetEntityId == entityId.Trim());
        }

        if (patientId.HasValue)
        {
            query = query.Where(e => e.PatientId == patientId.Value);
        }

        if (!string.IsNullOrWhiteSpace(outcome) && !string.Equals(outcome, "All", StringComparison.OrdinalIgnoreCase))
        {
            query = query.Where(e => e.Outcome == outcome.Trim());
        }

        if (!string.IsNullOrWhiteSpace(clientIp))
        {
            query = query.Where(e => e.ClientIpAddress == clientIp.Trim());
        }

        if (!string.IsNullOrWhiteSpace(targetEntityType))
        {
            query = query.Where(e => e.TargetEntityType == targetEntityType.Trim());
        }

        if (!string.IsNullOrWhiteSpace(correlationId))
        {
            query = query.Where(e => e.CorrelationId == correlationId.Trim());
        }

        if (startDate.HasValue)
        {
            var startUtc = DateTime.SpecifyKind(startDate.Value, DateTimeKind.Utc);
            query = query.Where(e => e.Timestamp >= startUtc);
        }

        if (endDate.HasValue)
        {
            var endUtc = DateTime.SpecifyKind(endDate.Value, DateTimeKind.Utc);
            query = query.Where(e => e.Timestamp <= endUtc);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLower();
            query = query.Where(e =>
                e.ActorName.ToLower().Contains(term) ||
                e.Action.ToLower().Contains(term) ||
                e.Description.ToLower().Contains(term) ||
                e.TargetEntityType.ToLower().Contains(term) ||
                (e.TargetEntityId != null && e.TargetEntityId.ToLower().Contains(term)) ||
                (e.PatientNameMasked != null && e.PatientNameMasked.ToLower().Contains(term)) ||
                (e.PatientPinMasked != null && e.PatientPinMasked.ToLower().Contains(term)) ||
                (e.CorrelationId != null && e.CorrelationId.ToLower().Contains(term)));
        }

        return query;
    }

    public static ClinicAuditEntryDto MapToDto(AuditEntry entry) => new(
        Id: entry.Id,
        TenantId: entry.TenantId,
        ClinicId: entry.ClinicId,
        Timestamp: entry.Timestamp,
        Category: entry.Category,
        Severity: entry.Severity,
        Action: entry.Action,
        ActorStaffId: entry.ActorStaffId,
        ActorName: entry.ActorName,
        ActorRole: entry.ActorRole,
        ClientIpAddress: entry.ClientIpAddress,
        UserAgent: entry.UserAgent,
        TargetEntityType: entry.TargetEntityType,
        TargetEntityId: entry.TargetEntityId,
        PatientId: entry.PatientId,
        PatientNameMasked: entry.PatientNameMasked,
        PatientPinMasked: entry.PatientPinMasked,
        Outcome: entry.Outcome,
        Description: AuditRequestMetadataRegistry.SanitizeDescription(entry.Description, entry.PatientNameMasked),
        MetadataJson: entry.MetadataJson ?? "{}",
        CreatedAt: entry.CreatedAt,
        CorrelationId: entry.CorrelationId,
        TraceId: entry.TraceId,
        SequenceNumber: entry.SequenceNumber,
        EntryHash: entry.EntryHash);
}
