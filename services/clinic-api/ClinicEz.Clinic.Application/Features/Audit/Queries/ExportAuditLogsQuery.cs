namespace ClinicEz.Clinic.Application.Features.Audit.Queries;

using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Audit.DTOs;
using ClinicEz.Clinic.Application.Features.Audit.Services;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Auditing;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;

public sealed record ExportAuditLogsQuery(
    string Format = "csv",
    string? Category = null,
    string? Severity = null,
    string? Action = null,
    Guid? ActorId = null,
    string? EntityId = null,
    string? Search = null,
    DateTime? StartDate = null,
    DateTime? EndDate = null,
    int Limit = 5000,
    Guid? PatientId = null,
    string? Outcome = null,
    string? ClientIp = null,
    string? TargetEntityType = null,
    string? CorrelationId = null) : IRequest<AuditExportResultDto>;

public sealed class ExportAuditLogsQueryValidator : AbstractValidator<ExportAuditLogsQuery>
{
    public ExportAuditLogsQueryValidator()
    {
        RuleFor(x => x.Format)
            .Must(f => f.Equals("csv", StringComparison.OrdinalIgnoreCase) || f.Equals("json", StringComparison.OrdinalIgnoreCase))
            .WithMessage("Export format must be 'csv' or 'json'.");

        RuleFor(x => x.Limit)
            .InclusiveBetween(1, 10000)
            .WithMessage("Export row limit must be between 1 and 10,000.");

        When(x => x.StartDate.HasValue && x.EndDate.HasValue, () =>
        {
            RuleFor(x => x.StartDate!.Value)
                .LessThanOrEqualTo(x => x.EndDate!.Value)
                .WithMessage("StartDate must be earlier than or equal to EndDate.");
        });
    }
}

public sealed class ExportAuditLogsQueryHandler : IRequestHandler<ExportAuditLogsQuery, AuditExportResultDto>
{
    private readonly IRepository<AuditEntry> _auditRepo;
    private readonly IClinicContext _clinicContext;

    public ExportAuditLogsQueryHandler(
        IRepository<AuditEntry> auditRepo,
        IClinicContext clinicContext)
    {
        _auditRepo = auditRepo ?? throw new ArgumentNullException(nameof(auditRepo));
        _clinicContext = clinicContext ?? throw new ArgumentNullException(nameof(clinicContext));
    }

    public async Task<AuditExportResultDto> Handle(ExportAuditLogsQuery request, CancellationToken cancellationToken)
    {
        var query = GetAuditLogsQueryHandler.ApplyFilters(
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

        var limit = Math.Clamp(request.Limit, 1, 10000);

        var entries = await query
            .OrderByDescending(e => e.Timestamp)
            .ThenByDescending(e => e.Id)
            .Take(limit)
            .ToListAsync(cancellationToken);

        var dtos = entries.Select(GetAuditLogsQueryHandler.MapToDto).ToList();

        var timestampStr = DateTime.UtcNow.ToString("yyyyMMdd_HHmmss");
        var clinicIdStr = _clinicContext.ClinicId.ToString();
        var shortClinicId = clinicIdStr.Length >= 8 ? clinicIdStr[..8] : clinicIdStr;

        if (string.Equals(request.Format, "json", StringComparison.OrdinalIgnoreCase))
        {
            var jsonBytes = AuditExportFormatter.FormatJson(dtos);
            return new AuditExportResultDto(
                ContentBytes: jsonBytes,
                ContentType: "application/json; charset=utf-8",
                FileName: $"audit-log-{shortClinicId}-{timestampStr}.json",
                RowCount: dtos.Count,
                ContentSha256: AuditHashChain.ComputePayloadSha256(jsonBytes));
        }

        var csvBytes = AuditExportFormatter.FormatCsv(dtos);
        return new AuditExportResultDto(
            ContentBytes: csvBytes,
            ContentType: "text/csv; charset=utf-8",
            FileName: $"audit-log-{shortClinicId}-{timestampStr}.csv",
            RowCount: dtos.Count,
            ContentSha256: AuditHashChain.ComputePayloadSha256(csvBytes));
    }
}
