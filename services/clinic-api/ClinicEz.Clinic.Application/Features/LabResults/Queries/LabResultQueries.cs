using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.LabResults.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interoperability;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.LabResults.Queries;

/// <param name="MineOnly">Only results of orders placed by the signed-in doctor (their own patients).</param>
public record GetLabResultReviewQueueQuery(
    VerificationState State = VerificationState.Unverified,
    bool MineOnly = true,
    string? Search = null,
    ResultSource? Source = null,
    bool PanicOnly = false,
    Guid? OrderId = null,
    int Page = 1,
    int PageSize = 50)
    : IRequest<List<LabResultReviewItemDto>>;

public class GetLabResultReviewQueueQueryHandler : IRequestHandler<GetLabResultReviewQueueQuery, List<LabResultReviewItemDto>>
{
    private readonly IRepository<LabResult> _resultRepo;
    private readonly IRepository<LabOrder> _orderRepo;
    private readonly IClinicContext _clinicContext;

    public GetLabResultReviewQueueQueryHandler(
        IRepository<LabResult> resultRepo,
        IRepository<LabOrder> orderRepo,
        IClinicContext clinicContext)
    {
        _resultRepo = resultRepo;
        _orderRepo = orderRepo;
        _clinicContext = clinicContext;
    }

    public async Task<List<LabResultReviewItemDto>> Handle(GetLabResultReviewQueueQuery request, CancellationToken cancellationToken)
    {
        var staffId = _clinicContext.StaffId;
        var resultsQuery = _resultRepo.Query().AsNoTracking();
        var ordersQuery = _orderRepo.Query().AsNoTracking();

        if (request.OrderId is { } orderId && orderId != Guid.Empty)
        {
            resultsQuery = resultsQuery.Where(r => r.LabOrderId == orderId);
            ordersQuery = ordersQuery.Where(o => o.Id == orderId);
        }
        else
        {
            resultsQuery = resultsQuery.Where(r => r.Verification == request.State);

            if (request.MineOnly)
            {
                if (!staffId.HasValue)
                {
                    return new List<LabResultReviewItemDto>();
                }

                var currentStaffId = staffId.Value;
                ordersQuery = ordersQuery.Where(o => o.OrderedByDoctorId == currentStaffId);
            }
        }

        if (request.Source.HasValue)
        {
            var source = request.Source.Value;
            resultsQuery = resultsQuery.Where(r => r.Source == source);
        }

        if (request.PanicOnly)
        {
            ordersQuery = ordersQuery.Where(o => o.HasCriticalPanicAlert && o.PanicAcknowledgedAt == null);
        }

        var joined = resultsQuery.Join(
            ordersQuery,
            r => r.LabOrderId,
            o => o.Id,
            (r, o) => new { Result = r, Order = o });

        if (!string.IsNullOrWhiteSpace(request.Search))
        {
            var term = request.Search.Trim().ToLower();
            joined = joined.Where(x =>
                x.Order.OrderNumber.ToLower().Contains(term) ||
                x.Order.PatientName.ToLower().Contains(term) ||
                (x.Result.ExternalLabName != null && x.Result.ExternalLabName.ToLower().Contains(term)) ||
                (x.Order.ExternalLabName != null && x.Order.ExternalLabName.ToLower().Contains(term)) ||
                (x.Order.LaboratoryName != null && x.Order.LaboratoryName.ToLower().Contains(term)) ||
                x.Order.Items.Any(i => i.TestName.ToLower().Contains(term)));
        }

        var page = Math.Max(request.Page, 1);
        var clampedPageSize = Math.Clamp(request.PageSize, 1, 100);

        var pagedResults = await joined
            .OrderByDescending(x => x.Order.HasCriticalPanicAlert && x.Order.PanicAcknowledgedAt == null)
            .ThenByDescending(x => x.Result.SubmittedAt)
            .Skip((page - 1) * clampedPageSize)
            .Take(clampedPageSize)
            .Select(x => x.Result)
            .ToListAsync(cancellationToken);

        if (pagedResults.Count == 0)
        {
            return new List<LabResultReviewItemDto>();
        }

        var orderIds = pagedResults.Select(r => r.LabOrderId).Distinct().ToList();
        var orders = await _orderRepo.Query(o => orderIds.Contains(o.Id))
            .Include(o => o.Items)
            .Include(o => o.Observations)
            .AsSplitQuery()
            .AsNoTracking()
            .ToDictionaryAsync(o => o.Id, cancellationToken);

        return pagedResults
            .Where(r => orders.ContainsKey(r.LabOrderId))
            .Select(r => LabResultReviewItemDto.From(r, orders[r.LabOrderId]))
            .ToList();
    }
}

public record GetLabResultReviewSummaryQuery(bool MineOnly = true)
    : IRequest<LabResultReviewSummaryDto>;

public class GetLabResultReviewSummaryQueryHandler : IRequestHandler<GetLabResultReviewSummaryQuery, LabResultReviewSummaryDto>
{
    private readonly IRepository<LabResult> _resultRepo;
    private readonly IRepository<LabOrder> _orderRepo;
    private readonly IClinicContext _clinicContext;

    public GetLabResultReviewSummaryQueryHandler(
        IRepository<LabResult> resultRepo,
        IRepository<LabOrder> orderRepo,
        IClinicContext clinicContext)
    {
        _resultRepo = resultRepo;
        _orderRepo = orderRepo;
        _clinicContext = clinicContext;
    }

    public async Task<LabResultReviewSummaryDto> Handle(GetLabResultReviewSummaryQuery request, CancellationToken cancellationToken)
    {
        var staffId = _clinicContext.StaffId;
        var ordersQuery = _orderRepo.Query().AsNoTracking();

        if (request.MineOnly)
        {
            if (!staffId.HasValue)
            {
                return new LabResultReviewSummaryDto(0, 0, 0, 0);
            }

            var currentStaffId = staffId.Value;
            ordersQuery = ordersQuery.Where(o => o.OrderedByDoctorId == currentStaffId);
        }

        var stateCounts = await _resultRepo.Query().AsNoTracking()
            .Join(ordersQuery, r => r.LabOrderId, o => o.Id, (r, _) => r.Verification)
            .GroupBy(v => v)
            .Select(g => new { State = g.Key, Count = g.Count() })
            .ToListAsync(cancellationToken);

        var unverifiedCount = 0;
        var verifiedCount = 0;
        var rejectedCount = 0;
        foreach (var row in stateCounts)
        {
            switch (row.State)
            {
                case VerificationState.Unverified:
                    unverifiedCount = row.Count;
                    break;
                case VerificationState.Verified:
                    verifiedCount = row.Count;
                    break;
                case VerificationState.Rejected:
                    rejectedCount = row.Count;
                    break;
            }
        }

        var unacknowledgedPanicCount = await ordersQuery
            .CountAsync(o => o.HasCriticalPanicAlert && o.PanicAcknowledgedAt == null, cancellationToken);

        return new LabResultReviewSummaryDto(
            unverifiedCount,
            verifiedCount,
            rejectedCount,
            unacknowledgedPanicCount);
    }
}

public record GetLabResultFileQuery(Guid ResultId) : IRequest<LabResultFileDto>;

/// <summary>The report PDF of an order: the latest ClinicEZ-lab result that has a stored file.</summary>
public record GetLabOrderReportFileQuery(Guid OrderId) : IRequest<LabResultFileDto>;

public class GetLabResultFileQueryHandler :
    IRequestHandler<GetLabResultFileQuery, LabResultFileDto>,
    IRequestHandler<GetLabOrderReportFileQuery, LabResultFileDto>
{
    private readonly IRepository<LabResult> _resultRepo;
    private readonly IRepository<LabOrder> _orderRepo;
    private readonly ILabResultFileStore _files;

    public GetLabResultFileQueryHandler(
        IRepository<LabResult> resultRepo,
        IRepository<LabOrder> orderRepo,
        ILabResultFileStore files)
    {
        _resultRepo = resultRepo;
        _orderRepo = orderRepo;
        _files = files;
    }

    public async Task<LabResultFileDto> Handle(GetLabResultFileQuery request, CancellationToken cancellationToken)
    {
        var result = await _resultRepo.Query(r => r.Id == request.ResultId)
            .AsNoTracking()
            .FirstOrDefaultAsync(cancellationToken)
            ?? throw new NotFoundException($"Lab result '{request.ResultId}' was not found.");

        return await ReadAsync(result, cancellationToken);
    }

    public async Task<LabResultFileDto> Handle(GetLabOrderReportFileQuery request, CancellationToken cancellationToken)
    {
        var exists = await _orderRepo.Query(o => o.Id == request.OrderId).AnyAsync(cancellationToken);
        if (!exists)
        {
            throw new NotFoundException($"Clinic lab order with ID '{request.OrderId}' was not found.");
        }

        var result = await _resultRepo.Query(r => r.LabOrderId == request.OrderId
                                                  && r.Source == ResultSource.ClinicEzLab
                                                  && r.Verification != VerificationState.Rejected
                                                  && r.StorageKey != null)
            .AsNoTracking()
            .OrderByDescending(r => r.Verification == VerificationState.Verified)
            .ThenByDescending(r => r.SubmittedAt)
            .FirstOrDefaultAsync(cancellationToken)
            ?? await _resultRepo.Query(r => r.LabOrderId == request.OrderId
                                            && r.Source == ResultSource.ExternalLab
                                            && r.Verification != VerificationState.Rejected
                                            && r.StorageKey != null)
                .AsNoTracking()
                .OrderByDescending(r => r.Verification == VerificationState.Verified)
                .ThenByDescending(r => r.SubmittedAt)
                .FirstOrDefaultAsync(cancellationToken)
            ?? throw new NotFoundException("Official signed PDF report is not yet available for this order.");

        return await ReadAsync(result, cancellationToken);
    }

    private async Task<LabResultFileDto> ReadAsync(LabResult result, CancellationToken cancellationToken)
    {
        byte[]? content;
        try
        {
            content = await _files.ReadAsync(result, cancellationToken);
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            content = null;
        }

        if (content == null)
        {
            throw new NotFoundException("This result has no file.");
        }

        return new LabResultFileDto(content, result.ContentType ?? "application/octet-stream", result.FileName ?? $"LabResult-{result.Id:N}");
    }
}
