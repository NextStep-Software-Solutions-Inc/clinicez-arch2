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
    string? RejectionReason = null) : IRequest<ClinicPatientDto>;

public sealed class VerifyClinicPatientCommandHandler : IRequestHandler<VerifyClinicPatientCommand, ClinicPatientDto>
{
    private readonly IRepository<Patient> _patientRepo;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IRepository<PatientLinkRequest>? _linkRequestRepo;
    private readonly IPatientLinkResolutionPublisher? _linkResolutionPublisher;

    public VerifyClinicPatientCommandHandler(
        IRepository<Patient> patientRepo,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork,
        IRepository<PatientLinkRequest>? linkRequestRepo = null,
        IPatientLinkResolutionPublisher? linkResolutionPublisher = null)
    {
        _patientRepo = patientRepo;
        _clinicContext = clinicContext;
        _unitOfWork = unitOfWork;
        _linkRequestRepo = linkRequestRepo;
        _linkResolutionPublisher = linkResolutionPublisher;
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

        // Preserve patient.CreatedBy untouched as self-registration/origin audit trail; record verifier on dedicated columns.
        patient.VerificationStatus = request.Approve
            ? PatientVerificationStatus.Verified
            : PatientVerificationStatus.Rejected;
        patient.VerifiedAt = now;
        patient.VerifiedByStaffId = _clinicContext.StaffId;
        patient.VerifiedByStaffName = staffName;
        patient.UpdatedAt = now;
        patient.UpdatedBy = staffName;

        PatientLinkRequest? linkReq = null;
        if (_linkRequestRepo != null && patient.CloudPatientId.HasValue && patient.CloudPatientId.Value != Guid.Empty)
        {
            linkReq = await _linkRequestRepo.Query()
                .Where(r => !r.IsDeleted &&
                            r.ClinicId == patient.ClinicId &&
                            r.CloudPatientId == patient.CloudPatientId.Value &&
                            r.Status == PatientLinkRequestStatus.PendingReview)
                .OrderByDescending(r => r.RequestedAtUtc)
                .FirstOrDefaultAsync(ct);

            if (linkReq != null)
            {
                linkReq.Status = request.Approve ? PatientLinkRequestStatus.Approved : PatientLinkRequestStatus.Rejected;
                linkReq.MatchedPatientId = request.Approve ? patient.Id : null;
                linkReq.RejectionReason = request.Approve ? null : reason;
                linkReq.ReviewedByStaffId = _clinicContext.StaffId;
                linkReq.ReviewedByStaffName = staffName;
                linkReq.ReviewedAtUtc = now;
                linkReq.UpdatedAt = now;
                linkReq.UpdatedBy = staffName;
            }
        }

        if (_linkResolutionPublisher != null && patient.CloudPatientId.HasValue && patient.CloudPatientId.Value != Guid.Empty)
        {
            await _linkResolutionPublisher.PublishResolvedAsync(
                linkReq?.Id ?? patient.Id,
                patient.CloudPatientId.Value,
                linkReq?.ClinicEzId ?? patient.ClinicEzId ?? string.Empty,
                request.Approve ? patient.Id : null,
                request.Approve ? "Approved" : "Rejected",
                request.Approve ? null : reason,
                staffName,
                ct);
        }

        await _unitOfWork.SaveChangesAsync(ct);
        return RegisterClinicPatientCommandHandler.MapToDto(patient);
    }
}
