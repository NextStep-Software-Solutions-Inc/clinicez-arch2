using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Patients.Commands;

public interface IPatientLinkResolutionPublisher
{
    Task PublishResolvedAsync(
        Guid linkRequestId,
        Guid cloudPatientId,
        string clinicEzId,
        Guid? clinicPatientId,
        string status,
        string? rejectionReason,
        string? reviewedByStaffName,
        CancellationToken ct);
}

public sealed record PatientLinkCandidateDto(
    Guid PatientId,
    string PatientCode,
    string FullName,
    DateOnly? DateOfBirth,
    string? Email,
    string? ContactNumber,
    int Score,
    IReadOnlyList<string> MatchedSignals,
    int ConsultationCount = 0,
    DateTime? LastVisitAt = null,
    bool HasClinicalRecords = false,
    DateTime? CreatedAt = null,
    string? CreatedBy = null,
    bool IsEmptyDuplicate = false);

public sealed record PatientLinkRequestDto(
    Guid Id,
    Guid CloudPatientId,
    string ClinicEzId,
    string FirstName,
    string? MiddleName,
    string LastName,
    string? Suffix,
    DateOnly? DateOfBirth,
    string? VerifiedEmail,
    string? ContactNumber,
    IReadOnlyDictionary<string, string> IdentifierClaims,
    string Status,
    Guid? MatchedPatientId,
    string? ReviewedByStaffName,
    DateTime? ReviewedAtUtc,
    string? RejectionReason,
    DateTime RequestedAtUtc,
    IReadOnlyList<PatientLinkCandidateDto> Candidates);

public sealed record GetPatientLinkRequestsQuery(string? Status = "PendingReview") : IRequest<List<PatientLinkRequestDto>>;

public sealed class GetPatientLinkRequestsQueryHandler : IRequestHandler<GetPatientLinkRequestsQuery, List<PatientLinkRequestDto>>
{
    private readonly IRepository<PatientLinkRequest> _repo;
    private readonly IClinicContext _clinicContext;
    private readonly IRepository<Patient>? _patientRepo;
    private readonly IRepository<ConsultationEncounter>? _encounterRepo;
    private readonly IRepository<QueueItem>? _queueRepo;
    private readonly IRepository<Invoice>? _invoiceRepo;
    private readonly IPatientChartMergeService? _chartMergeService;

    public GetPatientLinkRequestsQueryHandler(
        IRepository<PatientLinkRequest> repo,
        IClinicContext clinicContext,
        IRepository<Patient>? patientRepo = null,
        IRepository<ConsultationEncounter>? encounterRepo = null,
        IRepository<QueueItem>? queueRepo = null,
        IRepository<Invoice>? invoiceRepo = null,
        IPatientChartMergeService? chartMergeService = null)
    {
        _repo = repo;
        _clinicContext = clinicContext;
        _patientRepo = patientRepo;
        _encounterRepo = encounterRepo;
        _queueRepo = queueRepo;
        _invoiceRepo = invoiceRepo;
        _chartMergeService = chartMergeService;
    }

    public async Task<List<PatientLinkRequestDto>> Handle(GetPatientLinkRequestsQuery request, CancellationToken ct)
    {
        var query = _repo.Query().AsNoTracking().Where(r => !r.IsDeleted);
        if (_clinicContext.ClinicId != Guid.Empty)
        {
            query = query.Where(r => r.ClinicId == _clinicContext.ClinicId);
        }

        if (!string.IsNullOrWhiteSpace(request.Status) &&
            Enum.TryParse<PatientLinkRequestStatus>(request.Status.Trim(), true, out var statusFilter))
        {
            query = query.Where(r => r.Status == statusFilter);
        }

        var rows = await query.OrderByDescending(r => r.RequestedAtUtc).Take(200).ToListAsync(ct);

        var candidateIds = rows
            .SelectMany(r => r.CandidateMatches ?? [])
            .Select(c => c.PatientId)
            .Distinct()
            .ToList();

        Dictionary<Guid, (bool IsActiveUnlinked, DateTime CreatedAt, string? CreatedBy)>? livePatients = null;
        Dictionary<Guid, (int Count, DateTime? LastAt)>? liveConsults = null;
        HashSet<Guid>? nonEmptyQueues = null;
        HashSet<Guid>? nonEmptyInvoices = null;

        if (_patientRepo != null && candidateIds.Count > 0)
        {
            var pts = await _patientRepo.Query()
                .AsNoTracking()
                .Where(p => !p.IsDeleted && candidateIds.Contains(p.Id))
                .Select(p => new
                {
                    p.Id,
                    IsActiveUnlinked = !p.IsArchived && p.CloudPatientId == null,
                    p.CreatedAt,
                    CreatedBy = (string?)p.CreatedBy
                })
                .ToListAsync(ct);
            livePatients = pts.ToDictionary(p => p.Id, p => (p.IsActiveUnlinked, p.CreatedAt, (string?)p.CreatedBy));

            if (_encounterRepo != null)
            {
                var cStats = await _encounterRepo.Query()
                    .AsNoTracking()
                    .Where(c => !c.IsDeleted && candidateIds.Contains(c.PatientId))
                    .GroupBy(c => c.PatientId)
                    .Select(g => new { PatientId = g.Key, Count = g.Count(), LastAt = g.Max(x => (DateTime?)x.EncounterDate) })
                    .ToListAsync(ct);
                liveConsults = cStats.ToDictionary(x => x.PatientId, x => (x.Count, x.LastAt));
            }

            if (_queueRepo != null)
            {
                var qIds = await _queueRepo.Query()
                    .AsNoTracking()
                    .Where(q => !q.IsDeleted && candidateIds.Contains(q.PatientId))
                    .Select(q => q.PatientId)
                    .Distinct()
                    .ToListAsync(ct);
                nonEmptyQueues = qIds.ToHashSet();
            }

            if (_invoiceRepo != null)
            {
                var iIds = await _invoiceRepo.Query()
                    .AsNoTracking()
                    .Where(i => !i.IsDeleted && i.PatientId.HasValue && candidateIds.Contains(i.PatientId.Value))
                    .Select(i => i.PatientId!.Value)
                    .Distinct()
                    .ToListAsync(ct);
                nonEmptyInvoices = iIds.ToHashSet();
            }
        }

        var result = new List<PatientLinkRequestDto>(rows.Count);
        foreach (var r in rows)
        {
            var enriched = new List<PatientLinkCandidateDto>();
            foreach (var c in r.CandidateMatches ?? [])
            {
                if (livePatients != null &&
                    livePatients.TryGetValue(c.PatientId, out var lp) &&
                    !lp.IsActiveUnlinked &&
                    r.Status == PatientLinkRequestStatus.PendingReview)
                {
                    continue;
                }

                var consultCount = c.ConsultationCount;
                var lastVisitAt = c.LastVisitAt;
                var hasClinical = c.HasClinicalRecords;
                var createdAt = c.CreatedAt;
                var createdBy = c.CreatedBy;

                if (livePatients != null && livePatients.TryGetValue(c.PatientId, out var liveMeta))
                {
                    createdAt = liveMeta.CreatedAt;
                    createdBy = liveMeta.CreatedBy;
                }

                if (liveConsults != null && liveConsults.TryGetValue(c.PatientId, out var cs))
                {
                    consultCount = cs.Count;
                    lastVisitAt = cs.LastAt;
                }

                if (_chartMergeService != null && r.Status == PatientLinkRequestStatus.PendingReview)
                {
                    hasClinical = await _chartMergeService.HasClinicalOrBillingRecordsAsync(c.PatientId, ct);
                }
                else
                {
                    if (consultCount > 0 ||
                        (nonEmptyQueues != null && nonEmptyQueues.Contains(c.PatientId)) ||
                        (nonEmptyInvoices != null && nonEmptyInvoices.Contains(c.PatientId)))
                    {
                        hasClinical = true;
                    }
                }

                var isEmptyDuplicate = !hasClinical && consultCount == 0;

                enriched.Add(new PatientLinkCandidateDto(
                    c.PatientId,
                    c.PatientCode,
                    c.FullName,
                    c.DateOfBirth,
                    c.Email,
                    c.ContactNumber,
                    c.Score,
                    c.MatchedSignals,
                    consultCount,
                    lastVisitAt,
                    hasClinical,
                    createdAt,
                    createdBy,
                    isEmptyDuplicate));
            }

            var claims = r.IdentifierClaims is { Count: > 0 }
                ? new Dictionary<string, string>(r.IdentifierClaims, StringComparer.OrdinalIgnoreCase)
                : new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

            result.Add(new PatientLinkRequestDto(
                r.Id, r.CloudPatientId, r.ClinicEzId,
                r.FirstName, r.MiddleName, r.LastName, r.Suffix,
                r.DateOfBirth, r.VerifiedEmail, r.ContactNumber,
                claims,
                r.Status.ToString(), r.MatchedPatientId,
                r.ReviewedByStaffName, r.ReviewedAtUtc, r.RejectionReason,
                r.RequestedAtUtc, enriched));
        }

        return result;
    }

    internal static PatientLinkRequestDto MapDto(PatientLinkRequest r)
    {
        var candidates = (r.CandidateMatches ?? [])
            .Select(c => new PatientLinkCandidateDto(
                c.PatientId, c.PatientCode, c.FullName, c.DateOfBirth,
                c.Email, c.ContactNumber, c.Score, c.MatchedSignals,
                c.ConsultationCount, c.LastVisitAt, c.HasClinicalRecords,
                c.CreatedAt, c.CreatedBy, c.IsEmptyDuplicate))
            .ToList();

        var claims = r.IdentifierClaims is { Count: > 0 }
            ? new Dictionary<string, string>(r.IdentifierClaims, StringComparer.OrdinalIgnoreCase)
            : new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        return new PatientLinkRequestDto(
            r.Id, r.CloudPatientId, r.ClinicEzId,
            r.FirstName, r.MiddleName, r.LastName, r.Suffix,
            r.DateOfBirth, r.VerifiedEmail, r.ContactNumber,
            claims,
            r.Status.ToString(), r.MatchedPatientId,
            r.ReviewedByStaffName, r.ReviewedAtUtc, r.RejectionReason,
            r.RequestedAtUtc, candidates);
    }
}

public sealed record ApprovePatientLinkRequestCommand(
    Guid LinkRequestId,
    Guid? TargetPatientId = null,
    IReadOnlyList<Guid>? ArchiveEmptyDuplicateIds = null) : IRequest<PatientLinkRequestDto>;

public sealed class ApprovePatientLinkRequestCommandHandler : IRequestHandler<ApprovePatientLinkRequestCommand, PatientLinkRequestDto>
{
    private readonly IRepository<PatientLinkRequest> _linkRepo;
    private readonly IRepository<Patient> _patientRepo;
    private readonly IClinicContext _clinicContext;
    private readonly IPatientLinkResolutionPublisher _publisher;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IPatientCodeGenerator? _codeGenerator;
    private readonly IPatientChartMergeService? _chartMergeService;
    private readonly IAuditLogQueue? _auditLogQueue;

    public ApprovePatientLinkRequestCommandHandler(
        IRepository<PatientLinkRequest> linkRepo,
        IRepository<Patient> patientRepo,
        IClinicContext clinicContext,
        IPatientLinkResolutionPublisher publisher,
        IUnitOfWork unitOfWork,
        IPatientCodeGenerator? codeGenerator = null,
        IPatientChartMergeService? chartMergeService = null,
        IAuditLogQueue? auditLogQueue = null)
    {
        _linkRepo = linkRepo;
        _patientRepo = patientRepo;
        _clinicContext = clinicContext;
        _publisher = publisher;
        _unitOfWork = unitOfWork;
        _codeGenerator = codeGenerator;
        _chartMergeService = chartMergeService;
        _auditLogQueue = auditLogQueue;
    }

    public async Task<PatientLinkRequestDto> Handle(ApprovePatientLinkRequestCommand request, CancellationToken ct)
    {
        var linkReq = await _linkRepo.Query()
            .FirstOrDefaultAsync(r => r.Id == request.LinkRequestId && !r.IsDeleted, ct)
            ?? throw new NotFoundException($"Patient link request '{request.LinkRequestId}' was not found.");

        if (_clinicContext.ClinicId != Guid.Empty && linkReq.ClinicId != _clinicContext.ClinicId)
        {
            throw new NotFoundException($"Patient link request '{request.LinkRequestId}' was not found.");
        }

        if (linkReq.Status != PatientLinkRequestStatus.PendingReview)
        {
            throw new ConflictException($"Link request is already {linkReq.Status}.");
        }

        var now = DateTime.UtcNow;
        var staffName = _clinicContext.StaffName ?? _clinicContext.StaffId?.ToString() ?? "Clinic Staff";
        Patient targetChart;

        if (request.TargetPatientId.HasValue && request.TargetPatientId.Value != Guid.Empty)
        {
            targetChart = await _patientRepo.Query()
                .FirstOrDefaultAsync(p => p.Id == request.TargetPatientId.Value && p.ClinicId == linkReq.ClinicId && !p.IsDeleted, ct)
                ?? throw new NotFoundException($"Clinic patient chart '{request.TargetPatientId.Value}' was not found.");

            if (targetChart.IsArchived)
            {
                throw new ConflictException($"Selected clinic chart '{targetChart.PatientCode}' is archived and cannot be linked.");
            }

            if (targetChart.CloudPatientId.HasValue && targetChart.CloudPatientId.Value != linkReq.CloudPatientId)
            {
                throw new ConflictException("The selected clinic chart is already linked to a different ClinicEZ patient account.");
            }

            var alreadyLinkedElsewhere = await _patientRepo.Query()
                .AnyAsync(p => !p.IsDeleted && p.ClinicId == linkReq.ClinicId &&
                               p.Id != targetChart.Id && p.CloudPatientId == linkReq.CloudPatientId, ct);
            if (alreadyLinkedElsewhere)
            {
                throw new ConflictException("This ClinicEZ patient account is already linked to another chart in this clinic.");
            }

            targetChart.LinkCloudAccount(linkReq.CloudPatientId, linkReq.ClinicEzId);
            targetChart.VerificationStatus = PatientVerificationStatus.Verified;
            targetChart.VerifiedAt = now;
            targetChart.VerifiedByStaffId = _clinicContext.StaffId;
            targetChart.VerifiedByStaffName = staffName;
            targetChart.UpdatedAt = now;
            targetChart.UpdatedBy = staffName;
        }
        else
        {
            var existingChart = await _patientRepo.Query()
                .FirstOrDefaultAsync(p => !p.IsDeleted && p.ClinicId == linkReq.ClinicId && p.CloudPatientId == linkReq.CloudPatientId, ct);

            if (existingChart is not null && existingChart.VerificationStatus != PatientVerificationStatus.Verified)
            {
                // Preserve existing self-registration / early-booking CreatedBy origin while recording verifier identity cleanly
                existingChart.LinkCloudAccount(linkReq.CloudPatientId, linkReq.ClinicEzId);
                existingChart.VerificationStatus = PatientVerificationStatus.Verified;
                existingChart.VerifiedAt = now;
                existingChart.VerifiedByStaffId = _clinicContext.StaffId;
                existingChart.VerifiedByStaffName = staffName;
                existingChart.UpdatedAt = now;
                existingChart.UpdatedBy = staffName;
                targetChart = existingChart;
            }
            else if (existingChart is not null)
            {
                throw new ConflictException("This ClinicEZ patient account is already linked to another chart in this clinic.");
            }
            else
            {
                var patientCode = _codeGenerator != null
                    ? await _codeGenerator.GenerateNextCodeAsync(linkReq.TenantId, linkReq.ClinicId, now.Year, ct)
                    : $"PAT-{now.Year}-{Guid.NewGuid().ToString("N")[..6].ToUpperInvariant()}";

                targetChart = new Patient
                {
                    Id = Guid.NewGuid(),
                    TenantId = linkReq.TenantId,
                    ClinicId = linkReq.ClinicId,
                    PatientCode = patientCode,
                    FirstName = string.IsNullOrWhiteSpace(linkReq.FirstName) ? "Patient" : linkReq.FirstName.Trim(),
                    MiddleName = linkReq.MiddleName,
                    LastName = string.IsNullOrWhiteSpace(linkReq.LastName) ? "Member" : linkReq.LastName.Trim(),
                    Suffix = linkReq.Suffix,
                    DateOfBirth = linkReq.DateOfBirth,
                    Email = linkReq.VerifiedEmail,
                    ContactNumber = linkReq.ContactNumber ?? string.Empty,
                    VerificationStatus = PatientVerificationStatus.Verified,
                    VerifiedAt = now,
                    VerifiedByStaffId = _clinicContext.StaffId,
                    VerifiedByStaffName = staffName,
                    CreatedAt = now,
                    CreatedBy = "System:PatientLinkRequested",
                    UpdatedAt = now,
                    UpdatedBy = staffName
                };
                targetChart.LinkCloudAccount(linkReq.CloudPatientId, linkReq.ClinicEzId);
                await _patientRepo.AddAsync(targetChart, ct);
            }
        }

        if (request.ArchiveEmptyDuplicateIds is { Count: > 0 })
        {
            var repoProvider = _unitOfWork as IRepositoryProvider;
            var distinctDupIds = request.ArchiveEmptyDuplicateIds
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToList();

            foreach (var dupId in distinctDupIds)
            {
                if (dupId == targetChart.Id)
                {
                    throw new ConflictException("Cannot archive the selected primary chart while approving the link request.");
                }

                var dup = await _patientRepo.Query(p => p.Id == dupId && p.ClinicId == linkReq.ClinicId && !p.IsDeleted, ignoreQueryFilters: true)
                    .FirstOrDefaultAsync(ct)
                    ?? throw new NotFoundException($"Duplicate chart '{dupId}' was not found.");

                if (dup.CloudPatientId.HasValue && dup.CloudPatientId.Value != Guid.Empty)
                {
                    throw new ConflictException($"Chart '{dup.PatientCode}' is linked to a ClinicEZ account and cannot be archived as an empty duplicate.");
                }

                bool hasRecords;
                if (_chartMergeService != null)
                {
                    hasRecords = await _chartMergeService.HasClinicalOrBillingRecordsAsync(dupId, ct);
                }
                else
                {
                    hasRecords = await HasFallbackClinicalOrBillingRecordsAsync(repoProvider, linkReq.ClinicId, dupId, ct);
                }

                if (hasRecords)
                {
                    throw new ConflictException(
                        $"Chart '{dup.PatientCode}' has clinical or billing records and must be merged instead of archived.");
                }

                if (!dup.IsArchived)
                {
                    dup.IsArchived = true;
                    dup.ArchivedAt = now;
                    dup.ArchivedByStaffId = _clinicContext.StaffId;
                    dup.ArchivedByStaffName = staffName;
                    dup.ArchiveReason = "DuplicateEmptyChart";
                    dup.UpdatedAt = now;
                    dup.UpdatedBy = staffName;

                    if (_auditLogQueue != null)
                    {
                        await _auditLogQueue.EnqueueAsync(new AuditLogMessage
                        {
                            TenantId = linkReq.TenantId,
                            ClinicId = linkReq.ClinicId,
                            Category = "Patient",
                            Severity = "Routine",
                            Action = "patient.chart.archived",
                            ActorStaffId = _clinicContext.StaffId,
                            ActorName = staffName,
                            ActorRole = _clinicContext.StaffRole ?? "Staff",
                            TargetEntityType = "Patient",
                            TargetEntityId = dup.Id.ToString(),
                            PatientId = dup.Id,
                            PatientName = $"{dup.LastName}, {dup.FirstName}",
                            Outcome = "Success",
                            Description = $"Archived empty duplicate chart '{dup.PatientCode}' during link approval for {targetChart.PatientCode}."
                        }, ct);
                    }
                }
            }
        }

        linkReq.Status = PatientLinkRequestStatus.Approved;
        linkReq.MatchedPatientId = targetChart.Id;
        linkReq.ReviewedByStaffId = _clinicContext.StaffId;
        linkReq.ReviewedByStaffName = staffName;
        linkReq.ReviewedAtUtc = now;
        linkReq.UpdatedAt = now;
        linkReq.UpdatedBy = staffName;

        await _publisher.PublishResolvedAsync(
            linkReq.Id,
            linkReq.CloudPatientId,
            linkReq.ClinicEzId,
            targetChart.Id,
            "Approved",
            null,
            staffName,
            ct);

        await _unitOfWork.SaveChangesAsync(ct);
        return GetPatientLinkRequestsQueryHandler.MapDto(linkReq);
    }

    private static async Task<bool> HasFallbackClinicalOrBillingRecordsAsync(
        IRepositoryProvider? repoProvider,
        Guid clinicId,
        Guid patientId,
        CancellationToken ct)
    {
        if (repoProvider == null) return false;

        var consultRepo = repoProvider.GetRepository<ConsultationEncounter>();
        if (consultRepo != null && await consultRepo.Query().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct))
            return true;

        var queueRepo = repoProvider.GetRepository<QueueItem>();
        if (queueRepo != null && await queueRepo.Query().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct))
            return true;

        var invoiceRepo = repoProvider.GetRepository<Invoice>();
        if (invoiceRepo != null && await invoiceRepo.Query().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct))
            return true;

        var apptRepo = repoProvider.GetRepository<Appointment>();
        if (apptRepo != null && await apptRepo.Query().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct))
            return true;

        var attachRepo = repoProvider.GetRepository<RecordAttachment>();
        if (attachRepo != null && await attachRepo.Query().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct))
            return true;

        return false;
    }
}

public sealed record RejectPatientLinkRequestCommand(Guid LinkRequestId, string Reason) : IRequest<PatientLinkRequestDto>;

public sealed class RejectPatientLinkRequestCommandHandler : IRequestHandler<RejectPatientLinkRequestCommand, PatientLinkRequestDto>
{
    private readonly IRepository<PatientLinkRequest> _linkRepo;
    private readonly IClinicContext _clinicContext;
    private readonly IPatientLinkResolutionPublisher _publisher;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IRepository<Patient>? _patientRepo;

    public RejectPatientLinkRequestCommandHandler(
        IRepository<PatientLinkRequest> linkRepo,
        IClinicContext clinicContext,
        IPatientLinkResolutionPublisher publisher,
        IUnitOfWork unitOfWork,
        IRepository<Patient>? patientRepo = null)
    {
        _linkRepo = linkRepo;
        _clinicContext = clinicContext;
        _publisher = publisher;
        _unitOfWork = unitOfWork;
        _patientRepo = patientRepo;
    }

    public async Task<PatientLinkRequestDto> Handle(RejectPatientLinkRequestCommand request, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.Reason))
        {
            throw new BadRequestException("A rejection reason is required.");
        }

        var linkReq = await _linkRepo.Query()
            .FirstOrDefaultAsync(r => r.Id == request.LinkRequestId && !r.IsDeleted, ct)
            ?? throw new NotFoundException($"Patient link request '{request.LinkRequestId}' was not found.");

        if (_clinicContext.ClinicId != Guid.Empty && linkReq.ClinicId != _clinicContext.ClinicId)
        {
            throw new NotFoundException($"Patient link request '{request.LinkRequestId}' was not found.");
        }

        if (linkReq.Status != PatientLinkRequestStatus.PendingReview)
        {
            throw new ConflictException($"Link request is already {linkReq.Status}.");
        }

        var now = DateTime.UtcNow;
        var staffName = _clinicContext.StaffName ?? _clinicContext.StaffId?.ToString() ?? "Clinic Staff";
        var reason = request.Reason.Trim();

        linkReq.Status = PatientLinkRequestStatus.Rejected;
        linkReq.RejectionReason = reason;
        linkReq.ReviewedByStaffId = _clinicContext.StaffId;
        linkReq.ReviewedByStaffName = staffName;
        linkReq.ReviewedAtUtc = now;
        linkReq.UpdatedAt = now;
        linkReq.UpdatedBy = staffName;

        if (_patientRepo != null)
        {
            var pendingChart = await _patientRepo.Query()
                .FirstOrDefaultAsync(p => !p.IsDeleted && p.ClinicId == linkReq.ClinicId && p.CloudPatientId == linkReq.CloudPatientId, ct);
            if (pendingChart is not null && pendingChart.VerificationStatus == PatientVerificationStatus.PendingVerification)
            {
                pendingChart.VerificationStatus = PatientVerificationStatus.Rejected;
                pendingChart.VerifiedAt = now;
                pendingChart.VerifiedByStaffId = _clinicContext.StaffId;
                pendingChart.VerifiedByStaffName = staffName;
                pendingChart.UpdatedAt = now;
                pendingChart.UpdatedBy = staffName;
            }
        }

        await _publisher.PublishResolvedAsync(
            linkReq.Id,
            linkReq.CloudPatientId,
            linkReq.ClinicEzId,
            null,
            "Rejected",
            reason,
            staffName,
            ct);

        await _unitOfWork.SaveChangesAsync(ct);
        return GetPatientLinkRequestsQueryHandler.MapDto(linkReq);
    }

    private static async Task<bool> HasFallbackClinicalOrBillingRecordsAsync(
        IRepositoryProvider? repoProvider,
        Guid clinicId,
        Guid patientId,
        CancellationToken ct)
    {
        if (repoProvider == null) return false;

        var consultRepo = repoProvider.GetRepository<ConsultationEncounter>();
        if (consultRepo != null && await consultRepo.Query().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct))
            return true;

        var queueRepo = repoProvider.GetRepository<QueueItem>();
        if (queueRepo != null && await queueRepo.Query().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct))
            return true;

        var invoiceRepo = repoProvider.GetRepository<Invoice>();
        if (invoiceRepo != null && await invoiceRepo.Query().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct))
            return true;

        var apptRepo = repoProvider.GetRepository<Appointment>();
        if (apptRepo != null && await apptRepo.Query().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct))
            return true;

        var attachRepo = repoProvider.GetRepository<RecordAttachment>();
        if (attachRepo != null && await attachRepo.Query().AsNoTracking().AnyAsync(e => !e.IsDeleted && e.ClinicId == clinicId && e.PatientId == patientId, ct))
            return true;

        return false;
    }
}
