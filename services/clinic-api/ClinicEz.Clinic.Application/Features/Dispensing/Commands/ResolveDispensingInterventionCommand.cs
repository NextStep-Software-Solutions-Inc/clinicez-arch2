using System;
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

public sealed record ResolveDispensingInterventionCommand(
    Guid Id,
    string ResolutionNotes) : IRequest<ClinicDispensingLogDto>;

public sealed class ResolveDispensingInterventionCommandValidator : AbstractValidator<ResolveDispensingInterventionCommand>
{
    public ResolveDispensingInterventionCommandValidator()
    {
        RuleFor(x => x.Id).NotEmpty();
        RuleFor(x => x.ResolutionNotes)
            .Must(notes => !string.IsNullOrWhiteSpace(notes))
            .WithMessage("Intervention resolution notes are required.")
            .MaximumLength(ReviewClinicDispensingLogCommandHandler.MaxNotesLength);
    }
}

public sealed class ResolveDispensingInterventionCommandHandler
    : IRequestHandler<ResolveDispensingInterventionCommand, ClinicDispensingLogDto>
{
    private readonly IRepository<ClinicDispensingLog> _dispensingRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicContext _clinicContext;
    private readonly IRepository<StaffMember>? _staffRepository;
    private readonly IRepository<QueueItem>? _queueRepository;
    private readonly IRepository<PatientVitals>? _vitalsRepository;

    public ResolveDispensingInterventionCommandHandler(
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

    public async Task<ClinicDispensingLogDto> Handle(
        ResolveDispensingInterventionCommand request,
        CancellationToken cancellationToken)
    {
        var (resolver, resolverFullName) = await ReviewClinicDispensingLogCommandHandler.ResolveAuthorizedReviewerAsync(
            _clinicContext,
            _staffRepository ?? (_unitOfWork as IRepositoryProvider)?.GetRepository<StaffMember>(),
            cancellationToken);

        var trimmedNotes = string.IsNullOrWhiteSpace(request.ResolutionNotes) ? null : request.ResolutionNotes.Trim();
        if (string.IsNullOrWhiteSpace(trimmedNotes))
        {
            throw new ClinicEz.Shared.Exceptions.ValidationException("Intervention resolution notes are required.");
        }

        if (trimmedNotes.Length > ReviewClinicDispensingLogCommandHandler.MaxNotesLength)
        {
            throw new ClinicEz.Shared.Exceptions.ValidationException(
                $"Intervention resolution notes cannot exceed {ReviewClinicDispensingLogCommandHandler.MaxNotesLength} characters.");
        }

        var log = await _dispensingRepository
            .Query(d => d.Id == request.Id && d.ClinicId == _clinicContext.ClinicId)
            .FirstOrDefaultAsync(cancellationToken);

        if (log == null)
        {
            throw new NotFoundException($"Clinic dispensing log '{request.Id}' was not found in this clinic.");
        }

        if (!log.InterventionFlagged)
        {
            throw new ClinicEz.Shared.Exceptions.ValidationException(
                $"Dispensing log '{log.Id}' is not flagged for clinical intervention.");
        }

        if (log.InterventionResolvedAt.HasValue)
        {
            throw new ClinicEz.Shared.Exceptions.ValidationException(
                $"Dispensing intervention for log '{log.Id}' has already been resolved.");
        }

        var now = DateTime.UtcNow;
        log.InterventionResolvedAt = now;
        log.InterventionResolvedByStaffId = resolver.Id;
        log.InterventionResolvedByName = resolverFullName;
        log.InterventionResolutionNotes = trimmedNotes;
        log.UpdatedAt = now;
        log.UpdatedBy = resolver.Id.ToString();

        _dispensingRepository.Update(log);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return await ReviewClinicDispensingLogCommandHandler.MapEnrichedDtoAsync(
            log,
            _queueRepository,
            _vitalsRepository,
            cancellationToken);
    }
}
