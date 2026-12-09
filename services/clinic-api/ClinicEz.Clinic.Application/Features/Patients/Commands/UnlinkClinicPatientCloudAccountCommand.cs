using System;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Patients.DTOs;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Patients.Commands;

public interface IPatientCloudUnlinkPublisher
{
    Task PublishUnlinkedAsync(
        Guid unlinkEventId,
        Guid cloudPatientId,
        string? clinicEzId,
        Guid clinicPatientId,
        string reason,
        string? unlinkedByStaffName,
        DateTime unlinkedAtUtc,
        CancellationToken ct);
}

public sealed record UnlinkClinicPatientCloudAccountCommand(
    Guid PatientId,
    string Reason) : IRequest<ClinicPatientDto>;

public sealed class UnlinkClinicPatientCloudAccountCommandHandler
    : IRequestHandler<UnlinkClinicPatientCloudAccountCommand, ClinicPatientDto>
{
    private const int MaxReasonLength = 500;

    private readonly IRepository<Patient> _patientRepo;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ICommsEligibilityPublisher? _eligibilityPublisher;
    private readonly IPatientCloudUnlinkPublisher? _cloudUnlinkPublisher;
    private readonly IRepository<PatientLinkRequest>? _linkRequestRepo;
    private readonly IRepository<QueueItem>? _queueRepo;
    private readonly IAuditLogQueue? _auditLogQueue;
    private readonly IInteropPublisher? _interopPublisher;

    public UnlinkClinicPatientCloudAccountCommandHandler(
        IRepository<Patient> patientRepo,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork,
        ICommsEligibilityPublisher? eligibilityPublisher = null,
        IPatientCloudUnlinkPublisher? cloudUnlinkPublisher = null,
        IRepository<PatientLinkRequest>? linkRequestRepo = null,
        IAuditLogQueue? auditLogQueue = null,
        IInteropPublisher? interopPublisher = null,
        IRepository<QueueItem>? queueRepo = null)
    {
        _patientRepo = patientRepo;
        _clinicContext = clinicContext;
        _unitOfWork = unitOfWork;
        _eligibilityPublisher = eligibilityPublisher;
        _cloudUnlinkPublisher = cloudUnlinkPublisher;
        _linkRequestRepo = linkRequestRepo;
        _auditLogQueue = auditLogQueue;
        _interopPublisher = interopPublisher;
        _queueRepo = queueRepo;
    }

    public async Task<ClinicPatientDto> Handle(UnlinkClinicPatientCloudAccountCommand request, CancellationToken ct)
    {
        if (!_clinicContext.HasPermission(ClinicPermissions.PatientsUnlinkCloudAccount))
        {
            throw new ForbiddenException(
                $"Insufficient permissions. Required permission '{ClinicPermissions.PatientsUnlinkCloudAccount}' is not granted for this clinic role.");
        }

        var rawReason = request.Reason?.Trim();
        if (string.IsNullOrWhiteSpace(rawReason))
        {
            throw new BadRequestException("A reason is required to unlink a ClinicEZ patient account.");
        }

        var reason = rawReason.Length > MaxReasonLength ? rawReason[..MaxReasonLength] : rawReason;
        var clinicId = _clinicContext.ClinicId;

        var patient = await _patientRepo.Query(
                p => p.Id == request.PatientId && p.ClinicId == clinicId && !p.IsDeleted,
                ignoreQueryFilters: true)
            .FirstOrDefaultAsync(ct);

        if (patient is null)
        {
            throw new NotFoundException($"Patient '{request.PatientId}' was not found.");
        }

        if (patient.MergedIntoPatientId.HasValue ||
            string.Equals(patient.ArchiveReason, "DuplicateMerged", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(
                $"Chart '{patient.PatientCode}' was tombstoned during a duplicate merge and cannot be unlinked.");
        }

        var previousCloudPatientId = patient.CloudPatientId.HasValue && patient.CloudPatientId.Value != Guid.Empty
            ? patient.CloudPatientId
            : null;
        var previousClinicEzId = string.IsNullOrWhiteSpace(patient.ClinicEzId)
            ? null
            : patient.ClinicEzId.Trim();

        if (!previousCloudPatientId.HasValue && previousClinicEzId is null)
        {
            throw new ConflictException(
                $"Patient chart '{patient.PatientCode}' is not linked to a ClinicEZ patient account.");
        }

        var now = DateTime.UtcNow;
        var unlinkEventId = Guid.NewGuid();
        var staffName = !string.IsNullOrWhiteSpace(_clinicContext.StaffName)
            ? _clinicContext.StaffName!.Trim()
            : _clinicContext.StaffId?.ToString() ?? "Clinic Staff";

        patient.UnlinkCloudAccount();
        patient.UpdatedAt = now;
        patient.UpdatedBy = staffName;

        // Clear cached CloudPatientId on queue items so QueueNotificationDispatcher never pushes to the detached patient account.
        var repoProvider = _unitOfWork as IRepositoryProvider;
        var queueRepo = _queueRepo ?? repoProvider?.GetRepository<QueueItem>();
        if (queueRepo != null && previousCloudPatientId.HasValue)
        {
            var prevCloudId = previousCloudPatientId.Value;
            var queueItems = await queueRepo.Query(
                    q => !q.IsDeleted &&
                         q.ClinicId == clinicId &&
                         q.PatientId == patient.Id &&
                         q.CloudPatientId == prevCloudId,
                    ignoreQueryFilters: true)
                .ToListAsync(ct);

            foreach (var qItem in queueItems)
            {
                qItem.CloudPatientId = null;
                qItem.UpdatedAt = now;
                qItem.UpdatedBy = staffName;
            }
        }

        // Release any PendingReview/Approved PatientLinkRequest rows so the patient can cleanly re-request linkage later.
        var linkRequestRepo = _linkRequestRepo ?? repoProvider?.GetRepository<PatientLinkRequest>();
        if (linkRequestRepo != null && previousCloudPatientId.HasValue)
        {
            var prevCloudId = previousCloudPatientId.Value;
            var linkRequests = await linkRequestRepo.Query(
                    r => !r.IsDeleted &&
                         r.ClinicId == clinicId &&
                         r.CloudPatientId == prevCloudId &&
                         (r.Status == PatientLinkRequestStatus.PendingReview ||
                          (r.Status == PatientLinkRequestStatus.Approved &&
                           (r.MatchedPatientId == null || r.MatchedPatientId == patient.Id))),
                    ignoreQueryFilters: true)
                .ToListAsync(ct);

            var linkRejectionReason = $"Unlinked by clinic staff: {reason}";
            if (linkRejectionReason.Length > MaxReasonLength)
            {
                linkRejectionReason = linkRejectionReason[..MaxReasonLength];
            }

            foreach (var linkReq in linkRequests)
            {
                linkReq.Status = PatientLinkRequestStatus.Rejected;
                linkReq.MatchedPatientId = null;
                linkReq.RejectionReason = linkRejectionReason;
                linkReq.ReviewedByStaffId = _clinicContext.StaffId;
                linkReq.ReviewedByStaffName = staffName;
                linkReq.ReviewedAtUtc = now;
                linkReq.UpdatedAt = now;
                linkReq.UpdatedBy = staffName;
            }
        }

        // Enqueue transactional outbox messages BEFORE SaveChangesAsync so database state and outbox commit atomically.
        if (previousCloudPatientId is { } detachedCloudId)
        {
            var tenantId = !string.IsNullOrWhiteSpace(patient.TenantId)
                ? patient.TenantId
                : _clinicContext.TenantId;
            var commsRevokeReason = $"PatientCloudAccountUnlinked: {reason}";

            if (_eligibilityPublisher != null)
            {
                await _eligibilityPublisher.RevokeAllEligibilityForPatientAsync(
                    tenantId,
                    clinicId,
                    patient.Id,
                    detachedCloudId,
                    commsRevokeReason,
                    now,
                    ct);
            }
            else if (_interopPublisher != null && !string.IsNullOrWhiteSpace(tenantId))
            {
                CommsEligibilityOutboxHelper.EnqueueRevokeAll(
                    _interopPublisher,
                    tenantId,
                    clinicId,
                    detachedCloudId,
                    commsRevokeReason,
                    now,
                    CommsEligibilityVersions.ForRevoke(now));
            }

            if (_cloudUnlinkPublisher != null)
            {
                await _cloudUnlinkPublisher.PublishUnlinkedAsync(
                    unlinkEventId,
                    detachedCloudId,
                    previousClinicEzId,
                    patient.Id,
                    reason,
                    staffName,
                    now,
                    ct);
            }
            else if (_interopPublisher != null && !string.IsNullOrWhiteSpace(tenantId))
            {
                _interopPublisher.Enqueue(
                    InteropTypes.ClinicPatientCloudUnlinked,
                    Party.ForFacility(tenantId, clinicId.ToString(), FacilityType.Clinic),
                    Party.ForPatient(detachedCloudId.ToString()),
                    correlationId: unlinkEventId,
                    new ClinicPatientCloudUnlinkedPayload
                    {
                        UnlinkEventId = unlinkEventId,
                        PatientId = detachedCloudId,
                        ClinicEzId = previousClinicEzId,
                        TenantId = tenantId,
                        ClinicId = clinicId,
                        ClinicPatientId = patient.Id,
                        Reason = reason,
                        UnlinkedByStaffName = staffName,
                        UnlinkedAtUtc = now
                    });
            }
        }

        await _unitOfWork.SaveChangesAsync(ct);

        if (_auditLogQueue != null)
        {
            await _auditLogQueue.EnqueueAsync(new AuditLogMessage
            {
                TenantId = !string.IsNullOrWhiteSpace(patient.TenantId) ? patient.TenantId : _clinicContext.TenantId,
                ClinicId = clinicId,
                Category = "Patient",
                Severity = "Urgent",
                Action = "patient.cloud_account.unlinked",
                ActorStaffId = _clinicContext.StaffId,
                ActorName = staffName,
                ActorRole = _clinicContext.StaffRole ?? "Staff",
                TargetEntityType = "Patient",
                TargetEntityId = patient.Id.ToString(),
                PatientId = patient.Id,
                PatientName = $"{patient.LastName}, {patient.FirstName}",
                Outcome = "Success",
                Description = $"Unlinked ClinicEZ patient account from patient chart '{patient.PatientCode}'. Reason: {reason}",
                MetadataJson = JsonSerializer.Serialize(new
                {
                    patientCode = patient.PatientCode,
                    previousCloudPatientId,
                    previousClinicEzId,
                    reason,
                    unlinkEventId
                })
            }, ct);
        }

        return RegisterClinicPatientCommandHandler.MapToDto(patient);
    }
}
