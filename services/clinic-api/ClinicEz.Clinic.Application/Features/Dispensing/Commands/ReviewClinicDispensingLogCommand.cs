using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Dispensing.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Dispensing.Commands;

public sealed record ReviewClinicDispensingLogCommand(
    Guid Id,
    Guid? DoctorId = null,
    string? DoctorName = null,
    string? ReviewNotes = null,
    bool InterventionFlagged = false) : IRequest<ClinicDispensingLogDto>;

public sealed class ReviewClinicDispensingLogCommandValidator : AbstractValidator<ReviewClinicDispensingLogCommand>
{
    public ReviewClinicDispensingLogCommandValidator()
    {
        RuleFor(x => x.Id).NotEmpty();
        RuleFor(x => x.ReviewNotes).MaximumLength(1000);
        When(x => x.InterventionFlagged, () =>
        {
            RuleFor(x => x.ReviewNotes)
                .Must(notes => !string.IsNullOrWhiteSpace(notes))
                .WithMessage("Clinical follow-up notes are required when flagging an intervention.");
        });
    }
}

public sealed class ReviewClinicDispensingLogCommandHandler : IRequestHandler<ReviewClinicDispensingLogCommand, ClinicDispensingLogDto>
{
    internal const int MaxNotesLength = 1000;
    internal const string FlagNotesRequiredMessage = "Clinical follow-up notes are required when flagging an intervention.";

    private readonly IRepository<ClinicDispensingLog> _dispensingRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicContext _clinicContext;
    private readonly IRepository<StaffMember>? _staffRepository;
    private readonly IRepository<QueueItem>? _queueRepository;
    private readonly IRepository<PatientVitals>? _vitalsRepository;

    public ReviewClinicDispensingLogCommandHandler(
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

    public async Task<ClinicDispensingLogDto> Handle(ReviewClinicDispensingLogCommand request, CancellationToken cancellationToken)
    {
        var (reviewer, reviewerFullName) = await ResolveAuthorizedReviewerAsync(
            _clinicContext,
            _staffRepository ?? (_unitOfWork as IRepositoryProvider)?.GetRepository<StaffMember>(),
            cancellationToken);

        var trimmedNotes = ValidateAndNormalizeReviewNotes(request.ReviewNotes, request.InterventionFlagged);

        var log = await _dispensingRepository
            .Query(d => d.Id == request.Id && d.ClinicId == _clinicContext.ClinicId)
            .FirstOrDefaultAsync(cancellationToken);

        if (log == null)
        {
            throw new NotFoundException($"Clinic dispensing log '{request.Id}' was not found in this clinic.");
        }

        ValidateReviewableLog(log);

        var now = DateTime.UtcNow;
        log.ReviewedByDoctorId = reviewer.Id;
        log.ReviewedByDoctorName = reviewerFullName;
        log.ReviewedAt = now;
        log.DoctorReviewNotes = trimmedNotes;
        log.InterventionFlagged = request.InterventionFlagged;
        log.UpdatedAt = now;
        log.UpdatedBy = reviewer.Id.ToString();

        _dispensingRepository.Update(log);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return await MapEnrichedDtoAsync(log, _queueRepository, _vitalsRepository, cancellationToken);
    }

    internal static async Task<(StaffMember Staff, string FullName)> ResolveAuthorizedReviewerAsync(
        IClinicContext clinicContext,
        IRepository<StaffMember>? staffRepository,
        CancellationToken cancellationToken)
    {
        var authenticatedStaffId = clinicContext.StaffId;
        if (!authenticatedStaffId.HasValue || authenticatedStaffId.Value == Guid.Empty)
        {
            throw new ForbiddenException("Authenticated clinical staff identity is required to review nurse-dispensed OTC items.");
        }

        if (staffRepository == null)
        {
            throw new ForbiddenException("Unable to verify clinical reviewer identity for this clinic.");
        }

        var staff = await staffRepository
            .Query(s => s.Id == authenticatedStaffId.Value && s.ClinicId == clinicContext.ClinicId && !s.IsDeleted)
            .FirstOrDefaultAsync(cancellationToken);

        if (staff == null || !staff.IsActive)
        {
            throw new ForbiddenException("Authenticated reviewer account was not found or is inactive in this clinic.");
        }

        if (staff.Role != StaffRole.Doctor && staff.Role != StaffRole.Admin)
        {
            throw new ForbiddenException("Only a physician or clinic administrator can review nurse-dispensed OTC items.");
        }

        var fullName = FormatStaffFullName(staff);
        if (string.IsNullOrWhiteSpace(fullName))
        {
            throw new ForbiddenException("Authenticated reviewer profile is missing a valid display name.");
        }

        return (staff, fullName);
    }

    internal static string FormatStaffFullName(StaffMember staff)
    {
        var parts = new[] { staff.Title, staff.FirstName, staff.LastName }
            .Where(p => !string.IsNullOrWhiteSpace(p))
            .Select(p => p!.Trim());
        return string.Join(" ", parts);
    }

    internal static string? ValidateAndNormalizeReviewNotes(string? reviewNotes, bool interventionFlagged)
    {
        var trimmed = string.IsNullOrWhiteSpace(reviewNotes) ? null : reviewNotes.Trim();

        if (interventionFlagged && string.IsNullOrWhiteSpace(trimmed))
        {
            throw new ClinicEz.Shared.Exceptions.ValidationException(FlagNotesRequiredMessage);
        }

        if (trimmed != null && trimmed.Length > MaxNotesLength)
        {
            throw new ClinicEz.Shared.Exceptions.ValidationException($"Review notes cannot exceed {MaxNotesLength} characters.");
        }

        return trimmed;
    }

    internal static void ValidateReviewableLog(ClinicDispensingLog log)
    {
        if (!log.RequiresDoctorReview)
        {
            throw new ClinicEz.Shared.Exceptions.ValidationException(
                $"Dispensing log '{log.Id}' does not require physician review.");
        }

        if (log.ReviewedAt.HasValue)
        {
            throw new ClinicEz.Shared.Exceptions.ValidationException(
                $"Dispensing log '{log.Id}' has already been reviewed.");
        }
    }

    internal static async Task<ClinicDispensingLogDto> MapEnrichedDtoAsync(
        ClinicDispensingLog log,
        IRepository<QueueItem>? queueRepository,
        IRepository<PatientVitals>? vitalsRepository,
        CancellationToken cancellationToken)
    {
        QueueItem? queueItem = null;
        if (queueRepository != null)
        {
            queueItem = await queueRepository.GetByIdAsync(log.QueueItemId, cancellationToken);
        }

        PatientVitals? vitals = null;
        if (vitalsRepository != null)
        {
            vitals = log.PatientVitalsId.HasValue
                ? await vitalsRepository.GetByIdAsync(log.PatientVitalsId.Value, cancellationToken)
                : await vitalsRepository.Query(v => v.QueueItemId == log.QueueItemId).FirstOrDefaultAsync(cancellationToken);
        }

        return ClinicDispensingLogMapper.ToDto(log, queueItem, vitals);
    }
}
