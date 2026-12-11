namespace ClinicEz.Clinic.Application.Features.Audit.Queries;

using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Auditing;
using MediatR;
using Microsoft.EntityFrameworkCore;

public sealed record AuditChainIntegrityDto(
    bool IsValid,
    int CheckedCount,
    int UnchainedLegacyCount,
    long? FirstSequenceNumber,
    long? LastSequenceNumber,
    DateTime VerifiedAtUtc,
    IReadOnlyList<AuditChainViolation> Violations);

public sealed record VerifyAuditChainIntegrityQuery(
    DateTime? StartDate = null,
    DateTime? EndDate = null,
    int MaxEntries = 10000) : IRequest<AuditChainIntegrityDto>;

public sealed class VerifyAuditChainIntegrityQueryHandler
    : IRequestHandler<VerifyAuditChainIntegrityQuery, AuditChainIntegrityDto>
{
    private readonly IRepository<AuditEntry> _auditRepo;

    public VerifyAuditChainIntegrityQueryHandler(IRepository<AuditEntry> auditRepo)
    {
        _auditRepo = auditRepo ?? throw new ArgumentNullException(nameof(auditRepo));
    }

    public async Task<AuditChainIntegrityDto> Handle(
        VerifyAuditChainIntegrityQuery request,
        CancellationToken cancellationToken)
    {
        var query = _auditRepo.Query().AsNoTracking();

        if (request.StartDate.HasValue)
        {
            var startUtc = DateTime.SpecifyKind(request.StartDate.Value, DateTimeKind.Utc);
            query = query.Where(e => e.Timestamp >= startUtc);
        }

        if (request.EndDate.HasValue)
        {
            var endUtc = DateTime.SpecifyKind(request.EndDate.Value, DateTimeKind.Utc);
            query = query.Where(e => e.Timestamp <= endUtc);
        }

        var maxEntries = Math.Clamp(request.MaxEntries, 1, 50000);

        var entries = await query
            .OrderBy(e => e.SequenceNumber ?? long.MaxValue)
            .ThenBy(e => e.Timestamp)
            .ThenBy(e => e.Id)
            .Take(maxEntries)
            .ToListAsync(cancellationToken);

        var result = AuditHashChain.VerifyChain(entries);

        return new AuditChainIntegrityDto(
            IsValid: result.IsValid,
            CheckedCount: result.CheckedCount,
            UnchainedLegacyCount: result.UnchainedLegacyCount,
            FirstSequenceNumber: result.FirstSequenceNumber,
            LastSequenceNumber: result.LastSequenceNumber,
            VerifiedAtUtc: DateTime.UtcNow,
            Violations: result.Violations);
    }
}
