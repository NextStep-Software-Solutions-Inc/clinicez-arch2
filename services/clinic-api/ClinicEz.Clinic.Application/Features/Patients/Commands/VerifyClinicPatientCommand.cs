using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Patients.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Patients.Commands;

public sealed record VerifyClinicPatientCommand(
    Guid PatientId,
    bool Approve = true,
    string? RejectionReason = null,
    Guid? AttachToExistingPatientId = null) : IRequest<ClinicPatientDto>;

public sealed class VerifyClinicPatientCommandHandler : IRequestHandler<VerifyClinicPatientCommand, ClinicPatientDto>
{
    private readonly IRepository<Patient> _patientRepo;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IRepository<PatientLinkRequest>? _linkRequestRepo;
    private readonly IPatientLinkResolutionPublisher? _linkResolutionPublisher;
    private readonly IPatientChartMergeService? _chartMergeService;

    public VerifyClinicPatientCommandHandler(
        IRepository<Patient> patientRepo,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork,
        IRepository<PatientLinkRequest>? linkRequestRepo = null,
        IPatientLinkResolutionPublisher? linkResolutionPublisher = null,
        IPatientChartMergeService? chartMergeService = null)
    {
        _patientRepo = patientRepo;
        _clinicContext = clinicContext;
        _unitOfWork = unitOfWork;
        _linkRequestRepo = linkRequestRepo;
        _linkResolutionPublisher = linkResolutionPublisher;
        _chartMergeService = chartMergeService;
    }

    public async Task<ClinicPatientDto> Handle(VerifyClinicPatientCommand request, CancellationToken ct)
    {
        if (!request.Approve && string.IsNullOrWhiteSpace(request.RejectionReason))
        {
            throw new BadRequestException("A reason is required when declining verification.");
        }

        var patient = await _patientRepo.Query()
            .Include(p => p.MedicalHistories)
            .Include(p => p.Alerts)
            .Include(p => p.Allergies)
            .Include(p => p.Addresses)
            .Include(p => p.Guardians)
            .Include(p => p.PhilHealthMembership)
            .FirstOrDefaultAsync(p => p.Id == request.PatientId && !p.IsDeleted, ct)
            ?? throw new NotFoundException($"Patient '{request.PatientId}' was not found.");

        if (_clinicContext.ClinicId != Guid.Empty && patient.ClinicId != _clinicContext.ClinicId)
        {
            throw new NotFoundException($"Patient '{request.PatientId}' was not found.");
        }

        var now = DateTime.UtcNow;
        var staffName = !string.IsNullOrWhiteSpace(_clinicContext.StaffName)
            ? _clinicContext.StaffName!.Trim()
            : _clinicContext.StaffId?.ToString() ?? "Clinic Staff";
        var reason = request.RejectionReason?.Trim();
        Patient resultingPatient = patient;

        if (request.Approve && request.AttachToExistingPatientId.HasValue && request.AttachToExistingPatientId.Value != Guid.Empty)
        {
            var existingId = request.AttachToExistingPatientId.Value;
            if (existingId == patient.Id)
            {
                throw new BadRequestException("Cannot attach a pending chart to itself.");
            }

            var existingTarget = await _patientRepo.Query()
                .FirstOrDefaultAsync(p => p.Id == existingId && p.ClinicId == patient.ClinicId && !p.IsDeleted, ct)
                ?? throw new NotFoundException($"Target patient '{existingId}' was not found.");

            if (existingTarget.IsArchived)
            {
                throw new ConflictException($"Target patient chart '{existingTarget.PatientCode}' is archived and cannot receive this visit.");
            }

            if (existingTarget.CloudPatientId.HasValue &&
                patient.CloudPatientId.HasValue &&
                existingTarget.CloudPatientId.Value != patient.CloudPatientId.Value)
            {
                throw new ConflictException("The selected existing chart is already linked to a different ClinicEZ mobile account.");
            }

            if (_chartMergeService != null)
            {
                await _chartMergeService.MergeAsync(
                    existingTarget.Id,
                    new[] { patient.Id },
                    "Attached pending reception join request onto existing active clinic chart.",
                    ct);

                existingTarget = await _patientRepo.Query()
                    .Include(p => p.MedicalHistories)
                    .Include(p => p.Alerts)
                    .Include(p => p.Allergies)
                    .Include(p => p.Addresses)
                    .Include(p => p.Guardians)
                    .Include(p => p.PhilHealthMembership)
                    .FirstOrDefaultAsync(p => p.Id == existingId && !p.IsDeleted, ct)
                    ?? existingTarget;
            }
            else
            {
                if (patient.CloudPatientId.HasValue && (!existingTarget.CloudPatientId.HasValue || existingTarget.CloudPatientId.Value == Guid.Empty))
                {
                    var cloudId = patient.CloudPatientId.Value;
                    var ezId = patient.ClinicEzId;
                    patient.CloudPatientId = null;
                    patient.ClinicEzId = null;
                    await _unitOfWork.SaveChangesAsync(ct);
                    existingTarget.LinkCloudAccount(cloudId, ezId);
                }

                var repoProvider = _unitOfWork as IRepositoryProvider;
                var queueRepo = repoProvider?.GetRepository<QueueItem>();
                if (queueRepo != null)
                {
                    var items = await queueRepo.Query()
                        .Where(q => !q.IsDeleted && q.ClinicId == patient.ClinicId && q.PatientId == patient.Id)
                        .ToListAsync(ct);
                    foreach (var q in items)
                    {
                        q.PatientId = existingTarget.Id;
                        q.UpdatedAt = now;
                        q.UpdatedBy = staffName;
                    }
                }

                var attachmentRepo = repoProvider?.GetRepository<RecordAttachment>();
                if (attachmentRepo != null)
                {
                    var atts = await attachmentRepo.Query()
                        .Where(a => !a.IsDeleted && a.ClinicId == patient.ClinicId && a.PatientId == patient.Id)
                        .ToListAsync(ct);
                    foreach (var a in atts)
                    {
                        a.PatientId = existingTarget.Id;
                        a.UpdatedAt = now;
                        a.UpdatedBy = staffName;
                    }
                }

                patient.IsArchived = true;
                patient.ArchivedAt = now;
                patient.ArchivedByStaffId = _clinicContext.StaffId;
                patient.ArchivedByStaffName = staffName;
                patient.ArchiveReason = "DuplicateMerged";
                patient.MergedIntoPatientId = existingTarget.Id;
                patient.UpdatedAt = now;
                patient.UpdatedBy = staffName;
            }

            existingTarget.VerificationStatus = PatientVerificationStatus.Verified;
            existingTarget.VerifiedAt = now;
            existingTarget.VerifiedByStaffId = _clinicContext.StaffId;
            existingTarget.VerifiedByStaffName = staffName;
            existingTarget.UpdatedAt = now;
            existingTarget.UpdatedBy = staffName;
            resultingPatient = existingTarget;
        }
        else
        {
            // Preserve patient.CreatedBy untouched as self-registration/origin audit trail; record verifier on dedicated columns.
            patient.VerificationStatus = request.Approve
                ? PatientVerificationStatus.Verified
                : PatientVerificationStatus.Rejected;
            patient.VerifiedAt = now;
            patient.VerifiedByStaffId = _clinicContext.StaffId;
            patient.VerifiedByStaffName = staffName;
            patient.UpdatedAt = now;
            patient.UpdatedBy = staffName;
        }

        PatientLinkRequest? linkReq = null;
        var resolvedCloudId = resultingPatient.CloudPatientId ?? patient.CloudPatientId;
        if (_linkRequestRepo != null && resolvedCloudId.HasValue && resolvedCloudId.Value != Guid.Empty)
        {
            linkReq = await _linkRequestRepo.Query()
                .Where(r => !r.IsDeleted &&
                            r.ClinicId == resultingPatient.ClinicId &&
                            r.CloudPatientId == resolvedCloudId.Value &&
                            r.Status == PatientLinkRequestStatus.PendingReview)
                .OrderByDescending(r => r.RequestedAtUtc)
                .FirstOrDefaultAsync(ct);

            if (linkReq != null)
            {
                linkReq.Status = request.Approve ? PatientLinkRequestStatus.Approved : PatientLinkRequestStatus.Rejected;
                linkReq.MatchedPatientId = request.Approve ? resultingPatient.Id : null;
                linkReq.RejectionReason = request.Approve ? null : reason;
                linkReq.ReviewedByStaffId = _clinicContext.StaffId;
                linkReq.ReviewedByStaffName = staffName;
                linkReq.ReviewedAtUtc = now;
                linkReq.UpdatedAt = now;
                linkReq.UpdatedBy = staffName;
            }
        }

        if (_linkResolutionPublisher != null && resolvedCloudId.HasValue && resolvedCloudId.Value != Guid.Empty)
        {
            await _linkResolutionPublisher.PublishResolvedAsync(
                linkReq?.Id ?? resultingPatient.Id,
                resolvedCloudId.Value,
                linkReq?.ClinicEzId ?? resultingPatient.ClinicEzId ?? string.Empty,
                request.Approve ? resultingPatient.Id : null,
                request.Approve ? "Approved" : "Rejected",
                request.Approve ? null : reason,
                staffName,
                ct);
        }

        await _unitOfWork.SaveChangesAsync(ct);
        return RegisterClinicPatientCommandHandler.MapToDto(resultingPatient);
    }
}
