using System;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Patients.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Patients.Commands;

public sealed record ArchiveClinicPatientCommand(
    Guid PatientId,
    string Reason) : IRequest<ClinicPatientDto>;

public sealed record UnarchiveClinicPatientCommand(Guid PatientId) : IRequest<ClinicPatientDto>;

public sealed class ArchiveClinicPatientCommandHandler : IRequestHandler<ArchiveClinicPatientCommand, ClinicPatientDto>
{
    private static readonly QueueStatus[] ActiveQueueStatuses =
    [
        QueueStatus.Waiting,
        QueueStatus.Triaged,
        QueueStatus.InConsultation,
        QueueStatus.PendingProcedure,
        QueueStatus.ReEvaluation,
        QueueStatus.OnHold
    ];

    private readonly IRepository<Patient> _patientRepo;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IRepository<QueueItem>? _queueRepo;
    private readonly IRepository<ConsultationEncounter>? _encounterRepo;
    private readonly IRepository<Invoice>? _invoiceRepo;
    private readonly IAuditLogQueue? _auditLogQueue;

    public ArchiveClinicPatientCommandHandler(
        IRepository<Patient> patientRepo,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork,
        IRepository<QueueItem>? queueRepo = null,
        IRepository<ConsultationEncounter>? encounterRepo = null,
        IRepository<Invoice>? invoiceRepo = null,
        IAuditLogQueue? auditLogQueue = null)
    {
        _patientRepo = patientRepo;
        _clinicContext = clinicContext;
        _unitOfWork = unitOfWork;
        _queueRepo = queueRepo;
        _encounterRepo = encounterRepo;
        _invoiceRepo = invoiceRepo;
        _auditLogQueue = auditLogQueue;
    }

    public async Task<ClinicPatientDto> Handle(ArchiveClinicPatientCommand request, CancellationToken ct)
    {
        var reason = request.Reason?.Trim();
        if (string.IsNullOrWhiteSpace(reason))
        {
            throw new BadRequestException("An archive reason is required.");
        }

        var clinicId = _clinicContext.ClinicId;
        var patient = await _patientRepo.Query(p => p.Id == request.PatientId && p.ClinicId == clinicId && !p.IsDeleted, ignoreQueryFilters: true)
            .FirstOrDefaultAsync(ct);

        if (patient is null)
        {
            throw new NotFoundException($"Patient '{request.PatientId}' was not found.");
        }

        if (patient.IsArchived)
        {
            throw new ConflictException($"Patient chart '{patient.PatientCode}' is already archived.");
        }

        if (patient.CloudPatientId.HasValue && patient.CloudPatientId.Value != Guid.Empty)
        {
            throw new ConflictException(
                $"Cannot archive patient chart '{patient.PatientCode}' while linked to an active ClinicEZ patient account.");
        }

        var repoProvider = _unitOfWork as IRepositoryProvider;
        var queueRepo = _queueRepo ?? repoProvider?.GetRepository<QueueItem>();
        if (queueRepo != null)
        {
            var hasActiveQueue = await queueRepo.Query()
                .AsNoTracking()
                .AnyAsync(q => !q.IsDeleted &&
                               q.ClinicId == clinicId &&
                               q.PatientId == patient.Id &&
                               ActiveQueueStatuses.Contains(q.Status), ct);

            if (hasActiveQueue)
            {
                throw new ConflictException(
                    $"Cannot archive patient chart '{patient.PatientCode}' while the patient has an active queue ticket.");
            }
        }

        var encounterRepo = _encounterRepo ?? repoProvider?.GetRepository<ConsultationEncounter>();
        if (encounterRepo != null)
        {
            var hasUnsignedConsultation = await encounterRepo.Query()
                .AsNoTracking()
                .AnyAsync(c => !c.IsDeleted &&
                               c.ClinicId == clinicId &&
                               c.PatientId == patient.Id &&
                               !c.IsSigned, ct);

            if (hasUnsignedConsultation)
            {
                throw new ConflictException(
                    $"Cannot archive patient chart '{patient.PatientCode}' while there is an open or unsigned consultation encounter.");
            }
        }

        var invoiceRepo = _invoiceRepo ?? repoProvider?.GetRepository<Invoice>();
        if (invoiceRepo != null)
        {
            var hasOpenInvoice = await invoiceRepo.Query()
                .AsNoTracking()
                .AnyAsync(i => !i.IsDeleted &&
                               i.ClinicId == clinicId &&
                               i.PatientId == patient.Id &&
                               (i.Status == InvoiceStatus.Draft ||
                                i.Status == InvoiceStatus.PartiallyPaid ||
                                (i.Status != InvoiceStatus.Paid &&
                                 i.Status != InvoiceStatus.Voided &&
                                 i.Status != InvoiceStatus.Refunded &&
                                 i.BalanceDue > 0)), ct);

            if (hasOpenInvoice)
            {
                throw new ConflictException(
                    $"Cannot archive patient chart '{patient.PatientCode}' while the patient has an open or unpaid invoice.");
            }
        }

        var now = DateTime.UtcNow;
        var staffName = !string.IsNullOrWhiteSpace(_clinicContext.StaffName)
            ? _clinicContext.StaffName!.Trim()
            : _clinicContext.StaffId?.ToString() ?? "Clinic Staff";

        patient.IsArchived = true;
        patient.ArchivedAt = now;
        patient.ArchivedByStaffId = _clinicContext.StaffId;
        patient.ArchivedByStaffName = staffName;
        patient.ArchiveReason = reason.Length > 200 ? reason[..200] : reason;
        patient.UpdatedAt = now;
        patient.UpdatedBy = staffName;

        await _unitOfWork.SaveChangesAsync(ct);

        if (_auditLogQueue != null)
        {
            await _auditLogQueue.EnqueueAsync(new AuditLogMessage
            {
                TenantId = _clinicContext.TenantId,
                ClinicId = clinicId,
                Category = "Patient",
                Severity = "Routine",
                Action = "patient.chart.archived",
                ActorStaffId = _clinicContext.StaffId,
                ActorName = staffName,
                ActorRole = _clinicContext.StaffRole ?? "Staff",
                TargetEntityType = "Patient",
                TargetEntityId = patient.Id.ToString(),
                PatientId = patient.Id,
                PatientName = $"{patient.LastName}, {patient.FirstName}",
                Outcome = "Success",
                Description = $"Archived patient chart '{patient.PatientCode}'. Reason: {patient.ArchiveReason}",
                MetadataJson = JsonSerializer.Serialize(new
                {
                    patientCode = patient.PatientCode,
                    reason = patient.ArchiveReason
                })
            }, ct);
        }

        return RegisterClinicPatientCommandHandler.MapToDto(patient);
    }
}

public sealed class UnarchiveClinicPatientCommandHandler : IRequestHandler<UnarchiveClinicPatientCommand, ClinicPatientDto>
{
    private readonly IRepository<Patient> _patientRepo;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IAuditLogQueue? _auditLogQueue;

    public UnarchiveClinicPatientCommandHandler(
        IRepository<Patient> patientRepo,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork,
        IAuditLogQueue? auditLogQueue = null)
    {
        _patientRepo = patientRepo;
        _clinicContext = clinicContext;
        _unitOfWork = unitOfWork;
        _auditLogQueue = auditLogQueue;
    }

    public async Task<ClinicPatientDto> Handle(UnarchiveClinicPatientCommand request, CancellationToken ct)
    {
        var clinicId = _clinicContext.ClinicId;
        var patient = await _patientRepo.Query(p => p.Id == request.PatientId && p.ClinicId == clinicId && !p.IsDeleted, ignoreQueryFilters: true)
            .FirstOrDefaultAsync(ct);

        if (patient is null)
        {
            throw new NotFoundException($"Patient '{request.PatientId}' was not found.");
        }

        if (patient.MergedIntoPatientId.HasValue ||
            string.Equals(patient.ArchiveReason, "DuplicateMerged", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException(
                $"Chart '{patient.PatientCode}' was tombstoned during a duplicate merge and cannot be unarchived.");
        }

        if (!patient.IsArchived)
        {
            throw new ConflictException($"Patient chart '{patient.PatientCode}' is not archived.");
        }

        var now = DateTime.UtcNow;
        var staffName = !string.IsNullOrWhiteSpace(_clinicContext.StaffName)
            ? _clinicContext.StaffName!.Trim()
            : _clinicContext.StaffId?.ToString() ?? "Clinic Staff";

        var previousReason = patient.ArchiveReason;
        patient.IsArchived = false;
        patient.ArchivedAt = null;
        patient.ArchivedByStaffId = null;
        patient.ArchivedByStaffName = null;
        patient.ArchiveReason = null;
        patient.UpdatedAt = now;
        patient.UpdatedBy = staffName;

        await _unitOfWork.SaveChangesAsync(ct);

        if (_auditLogQueue != null)
        {
            await _auditLogQueue.EnqueueAsync(new AuditLogMessage
            {
                TenantId = _clinicContext.TenantId,
                ClinicId = clinicId,
                Category = "Patient",
                Severity = "Routine",
                Action = "patient.chart.unarchived",
                ActorStaffId = _clinicContext.StaffId,
                ActorName = staffName,
                ActorRole = _clinicContext.StaffRole ?? "Staff",
                TargetEntityType = "Patient",
                TargetEntityId = patient.Id.ToString(),
                PatientId = patient.Id,
                PatientName = $"{patient.LastName}, {patient.FirstName}",
                Outcome = "Success",
                Description = $"Restored archived patient chart '{patient.PatientCode}'.",
                MetadataJson = JsonSerializer.Serialize(new
                {
                    patientCode = patient.PatientCode,
                    previousReason
                })
            }, ct);
        }

        return RegisterClinicPatientCommandHandler.MapToDto(patient);
    }
}
