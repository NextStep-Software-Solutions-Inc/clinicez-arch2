using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Dispensing.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Dispensing.Commands;

public sealed record BatchReviewClinicDispensingLogsCommand(
    List<Guid> LogIds,
    string? ReviewNotes = null,
    bool InterventionFlagged = false) : IRequest<List<ClinicDispensingLogDto>>;

public sealed class BatchReviewClinicDispensingLogsCommandValidator : AbstractValidator<BatchReviewClinicDispensingLogsCommand>
{
    public BatchReviewClinicDispensingLogsCommandValidator()
    {
        RuleFor(x => x.LogIds)
            .NotNull()
            .NotEmpty()
            .WithMessage("At least one dispensing log ID is required.");
        RuleForEach(x => x.LogIds).NotEmpty();
        RuleFor(x => x.ReviewNotes).MaximumLength(ReviewClinicDispensingLogCommandHandler.MaxNotesLength);
        When(x => x.InterventionFlagged, () =>
        {
            RuleFor(x => x.ReviewNotes)
                .Must(notes => !string.IsNullOrWhiteSpace(notes))
                .WithMessage(ReviewClinicDispensingLogCommandHandler.FlagNotesRequiredMessage);
        });
    }
}

public sealed class BatchReviewClinicDispensingLogsCommandHandler
    : IRequestHandler<BatchReviewClinicDispensingLogsCommand, List<ClinicDispensingLogDto>>
{
    private readonly IRepository<ClinicDispensingLog> _dispensingRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicContext _clinicContext;
    private readonly IRepository<StaffMember>? _staffRepository;
    private readonly IRepository<QueueItem>? _queueRepository;
    private readonly IRepository<PatientVitals>? _vitalsRepository;

    public BatchReviewClinicDispensingLogsCommandHandler(
        IRepository<ClinicDispensingLog> dispensingRepository,
        IUnitOfWork unitOfWork,
        IClinicContext clinicContext,
        IRepository<StaffMember>? staffRepository = null,
        IRepository<QueueItem>? queueRepository = null,
        IRepository<PatientVitals>? vitalsRepository = null)
    {
        _dispensingRepository = dispensingRepository;
        _unitOfWork = unitOfWork;
        _clinicContext = clinicContext;
        _staffRepository = staffRepository;
        _queueRepository = queueRepository;
        _vitalsRepository = vitalsRepository;
    }

    public async Task<List<ClinicDispensingLogDto>> Handle(
        BatchReviewClinicDispensingLogsCommand request,
        CancellationToken cancellationToken)
    {
        var (reviewer, reviewerFullName) = await ReviewClinicDispensingLogCommandHandler.ResolveAuthorizedReviewerAsync(
            _clinicContext,
            _staffRepository ?? (_unitOfWork as IRepositoryProvider)?.GetRepository<StaffMember>(),
            cancellationToken);

        var distinctIds = request.LogIds?
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList() ?? new List<Guid>();

        if (distinctIds.Count == 0)
        {
            throw new ClinicEz.Shared.Exceptions.ValidationException("At least one valid dispensing log ID is required.");
        }

        var trimmedNotes = ReviewClinicDispensingLogCommandHandler.ValidateAndNormalizeReviewNotes(
            request.ReviewNotes,
            request.InterventionFlagged);

        var logs = await _dispensingRepository
            .Query(d => distinctIds.Contains(d.Id) && d.ClinicId == _clinicContext.ClinicId)
            .ToListAsync(cancellationToken);

        var logsById = logs.ToDictionary(d => d.Id);
        var missingIds = distinctIds.Where(id => !logsById.ContainsKey(id)).ToList();
        if (missingIds.Count > 0)
        {
            throw new NotFoundException(
                $"One or more clinic dispensing logs were not found in this clinic: {string.Join(", ", missingIds)}.");
        }

        // Validate all items before mutating any so the batch fails atomically with zero partial writes
        var orderedLogs = distinctIds.Select(id => logsById[id]).ToList();
        foreach (var log in orderedLogs)
        {
            ReviewClinicDispensingLogCommandHandler.ValidateReviewableLog(log);
        }

        var now = DateTime.UtcNow;
        foreach (var log in orderedLogs)
        {
            log.ReviewedByDoctorId = reviewer.Id;
            log.ReviewedByDoctorName = reviewerFullName;
            log.ReviewedAt = now;
            log.DoctorReviewNotes = trimmedNotes;
            log.InterventionFlagged = request.InterventionFlagged;
            log.UpdatedAt = now;
            log.UpdatedBy = reviewer.Id.ToString();
            _dispensingRepository.Update(log);
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        var queueIds = orderedLogs.Select(d => d.QueueItemId).Distinct().ToList();
        var queueMap = new Dictionary<Guid, QueueItem>();
        var vitalsByQueueMap = new Dictionary<Guid, PatientVitals>();
        var vitalsByIdMap = new Dictionary<Guid, PatientVitals>();

        if (_queueRepository != null && queueIds.Count > 0)
        {
            var queueItems = await _queueRepository
                .Query(q => queueIds.Contains(q.Id))
                .AsNoTracking()
                .ToListAsync(cancellationToken);
            queueMap = queueItems.ToDictionary(q => q.Id);
        }

        if (_vitalsRepository != null && queueIds.Count > 0)
        {
            var vitalsIds = orderedLogs
                .Where(d => d.PatientVitalsId.HasValue)
                .Select(d => d.PatientVitalsId!.Value)
                .Distinct()
                .ToList();

            var vitalsList = await _vitalsRepository
                .Query(v => (v.QueueItemId.HasValue && queueIds.Contains(v.QueueItemId.Value)) || vitalsIds.Contains(v.Id))
                .AsNoTracking()
                .ToListAsync(cancellationToken);

            foreach (var v in vitalsList)
            {
                vitalsByIdMap[v.Id] = v;
                if (v.QueueItemId.HasValue)
                {
                    vitalsByQueueMap[v.QueueItemId.Value] = v;
                }
            }
        }

        return orderedLogs.Select(log =>
        {
            queueMap.TryGetValue(log.QueueItemId, out var q);
            PatientVitals? v = null;
            if (log.PatientVitalsId.HasValue)
            {
                vitalsByIdMap.TryGetValue(log.PatientVitalsId.Value, out v);
            }
            if (v == null)
            {
                vitalsByQueueMap.TryGetValue(log.QueueItemId, out v);
            }

            return ClinicDispensingLogMapper.ToDto(log, q, v);
        }).ToList();
    }
}
