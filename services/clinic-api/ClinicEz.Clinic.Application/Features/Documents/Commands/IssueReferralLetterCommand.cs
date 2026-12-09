using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Documents.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Documents.Security;
using ClinicEz.Shared.Interoperability;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

namespace ClinicEz.Clinic.Application.Features.Documents.Commands;

public sealed record IssueReferralLetterCommand(
    Guid PatientId,
    string PatientName,
    Guid? ConsultationId,
    Guid ReferringDoctorId,
    string ReferringDoctorName,
    string? ReferredToDoctor,
    string ReferredToFacility,
    string ReferredDepartment,
    string Urgency,
    string ReasonForReferral,
    string ProvisionalDiagnosis,
    string ClinicalSummary,
    string? CurrentMedications = null,
    string? AttachedDiagnostics = null,
    Guid? QueueItemId = null) : IRequest<ReferralLetterDto>;

public sealed class IssueReferralLetterCommandHandler : IRequestHandler<IssueReferralLetterCommand, ReferralLetterDto>
{
    private readonly IRepository<ReferralLetter> _referralRepo;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicContext _clinicContext;
    private readonly IDocumentSecurityService _security;
    private readonly IRepository<StaffMember>? _staffRepo;
    private readonly IRepository<ConsultationEncounter>? _consultationRepo;
    private readonly IRepository<QueueItem>? _queueRepo;
    private readonly IPatientDocumentPublisher? _documents;
    private readonly IClinicIdentityProvider? _clinicIdentity;
    private readonly IConfiguration? _configuration;
    private readonly IClinicDocumentPdfService? _pdfService;
    private readonly IRepository<FacilitySettings>? _settingsRepo;
    private readonly IRepository<Patient>? _patientRepo;

    public IssueReferralLetterCommandHandler(
        IRepository<ReferralLetter> referralRepo,
        IUnitOfWork unitOfWork,
        IClinicContext clinicContext,
        IDocumentSecurityService? security = null,
        IRepository<StaffMember>? staffRepo = null,
        IRepository<ConsultationEncounter>? consultationRepo = null,
        IRepository<QueueItem>? queueRepo = null,
        IPatientDocumentPublisher? documents = null,
        IClinicIdentityProvider? clinicIdentity = null,
        IConfiguration? configuration = null,
        IClinicDocumentPdfService? pdfService = null,
        IRepository<FacilitySettings>? settingsRepo = null,
        IRepository<Patient>? patientRepo = null)
    {
        _referralRepo = referralRepo;
        _unitOfWork = unitOfWork;
        _clinicContext = clinicContext;
        _security = security ?? new DocumentSecurityService();
        _staffRepo = staffRepo;
        _consultationRepo = consultationRepo;
        _queueRepo = queueRepo;
        _documents = documents;
        _clinicIdentity = clinicIdentity;
        _configuration = configuration;
        _pdfService = pdfService;
        _settingsRepo = settingsRepo;
        _patientRepo = patientRepo;
    }

    public Task<ReferralLetterDto> Handle(IssueReferralLetterCommand request, CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var key = ClinicConcurrencyGate.DocumentSequenceKey(_clinicContext.ClinicId, "referral", today);
        return ClinicConcurrencyGate.ExecuteAsync(key, () => HandleCoreAsync(request, today, ct), ct);
    }

    private async Task<ReferralLetterDto> HandleCoreAsync(IssueReferralLetterCommand request, DateOnly today, CancellationToken ct)
    {
        Guid? resolvedConsultationId = request.ConsultationId;
        Guid? resolvedQueueItemId = request.QueueItemId;
        bool isPendingConsultationSignOff = false;

        if (resolvedConsultationId.HasValue && _consultationRepo != null)
        {
            var encounter = await _consultationRepo
                .Query(c => c.Id == resolvedConsultationId.Value && c.ClinicId == _clinicContext.ClinicId)
                .FirstOrDefaultAsync(ct);

            if (encounter != null)
            {
                resolvedQueueItemId ??= encounter.QueueItemId;
                if (!encounter.IsSigned)
                {
                    isPendingConsultationSignOff = true;
                }
            }
        }

        if (!isPendingConsultationSignOff && resolvedQueueItemId.HasValue && _queueRepo != null)
        {
            var queueItem = await _queueRepo
                .Query(q => q.Id == resolvedQueueItemId.Value && q.ClinicId == _clinicContext.ClinicId)
                .FirstOrDefaultAsync(ct);

            if (queueItem != null && queueItem.VisitType.IsPhysicianConsultation())
            {
                if (_consultationRepo != null)
                {
                    var linkedConsultation = await _consultationRepo
                        .Query(c => c.QueueItemId == queueItem.Id && c.ClinicId == _clinicContext.ClinicId)
                        .OrderByDescending(c => c.EncounterDate)
                        .FirstOrDefaultAsync(ct);

                    if (linkedConsultation != null)
                    {
                        resolvedConsultationId ??= linkedConsultation.Id;
                        if (!linkedConsultation.IsSigned)
                        {
                            isPendingConsultationSignOff = true;
                        }
                    }
                    else if (!queueItem.IsDirectVisit)
                    {
                        isPendingConsultationSignOff = true;
                    }
                }
                else
                {
                    isPendingConsultationSignOff = queueItem.Status != QueueStatus.Completed;
                }
            }
        }

        var issuedAt = DateTime.UtcNow;
        var doctor = _staffRepo != null ? await _staffRepo.GetByIdAsync(request.ReferringDoctorId, ct) : null;
        var prcNumber = doctor?.PrcLicenseNumber ?? "PRC-DOCTOR";

        if (isPendingConsultationSignOff && (resolvedConsultationId.HasValue || resolvedQueueItemId.HasValue))
        {
            var existingDraft = await _referralRepo.Query(r =>
                    r.ClinicId == _clinicContext.ClinicId &&
                    !r.IsSigned &&
                    ((resolvedConsultationId.HasValue && r.ConsultationId == resolvedConsultationId.Value) ||
                     (resolvedQueueItemId.HasValue && r.QueueItemId == resolvedQueueItemId.Value)))
                .OrderByDescending(r => r.CreatedAt)
                .FirstOrDefaultAsync(ct);

            if (existingDraft != null)
            {
                existingDraft.ConsultationId = resolvedConsultationId ?? existingDraft.ConsultationId;
                existingDraft.QueueItemId ??= resolvedQueueItemId;
                existingDraft.PatientId = request.PatientId;
                existingDraft.PatientName = request.PatientName.Trim();
                existingDraft.ReferringDoctorId = request.ReferringDoctorId;
                existingDraft.ReferringDoctorName = request.ReferringDoctorName.Trim();
                existingDraft.ReferringDoctorPrcNumber = prcNumber;
                existingDraft.ReferredToDoctor = request.ReferredToDoctor?.Trim();
                existingDraft.ReferredToFacility = request.ReferredToFacility.Trim();
                existingDraft.ReferredDepartment = request.ReferredDepartment.Trim();
                existingDraft.Urgency = string.IsNullOrWhiteSpace(request.Urgency) ? "Routine" : request.Urgency;
                existingDraft.ReasonForReferral = request.ReasonForReferral.Trim();
                existingDraft.ProvisionalDiagnosis = request.ProvisionalDiagnosis.Trim();
                existingDraft.ClinicalSummary = request.ClinicalSummary.Trim();
                existingDraft.CurrentMedications = request.CurrentMedications?.Trim();
                existingDraft.AttachedDiagnostics = request.AttachedDiagnostics?.Trim();
                existingDraft.UpdatedAt = issuedAt;
                existingDraft.UpdatedBy = request.ReferringDoctorName.Trim();

                _referralRepo.Update(existingDraft);
                await _unitOfWork.SaveChangesAsync(ct);

                return new ReferralLetterDto(
                    existingDraft.Id,
                    existingDraft.TenantId,
                    existingDraft.ClinicId,
                    existingDraft.ReferralNumber,
                    existingDraft.PatientId,
                    existingDraft.PatientName,
                    existingDraft.ConsultationId,
                    existingDraft.ReferringDoctorId,
                    existingDraft.ReferringDoctorName,
                    existingDraft.ReferredToDoctor,
                    existingDraft.ReferredToFacility,
                    existingDraft.ReferredDepartment,
                    existingDraft.ReferralDate,
                    existingDraft.Urgency,
                    existingDraft.ReasonForReferral,
                    existingDraft.ProvisionalDiagnosis,
                    existingDraft.ClinicalSummary,
                    existingDraft.CurrentMedications,
                    existingDraft.AttachedDiagnostics,
                    existingDraft.IsSigned,
                    existingDraft.SignedAt,
                    existingDraft.CreatedAt,
                    existingDraft.SecurityDigest,
                    existingDraft.QueueItemId);
            }
        }

        var datePrefix = today.ToString("yyyyMMdd");
        var prefixPattern = $"REF-{datePrefix}-";

        var existingRefs = await _referralRepo.Query()
            .Where(r => r.ClinicId == _clinicContext.ClinicId && r.ReferralDate == today)
            .Select(r => r.ReferralNumber)
            .ToListAsync(ct);

        int maxSeq = existingRefs.Count;
        foreach (var num in existingRefs)
        {
            if (num != null &&
                num.StartsWith(prefixPattern, StringComparison.OrdinalIgnoreCase) &&
                int.TryParse(num[prefixPattern.Length..], out var parsed) &&
                parsed > maxSeq)
            {
                maxSeq = parsed;
            }
        }

        var refNumber = $"{prefixPattern}{(maxSeq + 1):D4}";

        var referral = new ReferralLetter
        {
            Id = Guid.NewGuid(),
            TenantId = _clinicContext.TenantId,
            ClinicId = _clinicContext.ClinicId,
            ReferralNumber = refNumber,
            PatientId = request.PatientId,
            PatientName = request.PatientName.Trim(),
            ConsultationId = resolvedConsultationId,
            QueueItemId = resolvedQueueItemId,
            ReferringDoctorId = request.ReferringDoctorId,
            ReferringDoctorName = request.ReferringDoctorName.Trim(),
            ReferringDoctorPrcNumber = prcNumber,
            ReferredToDoctor = request.ReferredToDoctor?.Trim(),
            ReferredToFacility = request.ReferredToFacility.Trim(),
            ReferredDepartment = request.ReferredDepartment.Trim(),
            ReferralDate = today,
            Urgency = string.IsNullOrWhiteSpace(request.Urgency) ? "Routine" : request.Urgency,
            ReasonForReferral = request.ReasonForReferral.Trim(),
            ProvisionalDiagnosis = request.ProvisionalDiagnosis.Trim(),
            ClinicalSummary = request.ClinicalSummary.Trim(),
            CurrentMedications = request.CurrentMedications?.Trim(),
            AttachedDiagnostics = request.AttachedDiagnostics?.Trim(),
            IsSigned = !isPendingConsultationSignOff,
            SignedAt = isPendingConsultationSignOff ? null : issuedAt,
            CreatedAt = issuedAt,
            CreatedBy = request.ReferringDoctorName
        };

        if (referral.IsSigned)
        {
            var digest = _security.ComputeDocumentDigest(
                referral.TenantId, "REFERRAL", referral.ReferralNumber, referral.PatientId, referral.ReferringDoctorPrcNumber, issuedAt);
            referral.SecurityDigest = digest;
        }

        await _referralRepo.AddAsync(referral, ct);

        if (referral.IsSigned && _documents != null)
        {
            await PublishPatientDocumentAsync(referral, doctor, ct);
        }

        await _unitOfWork.SaveChangesAsync(ct);

        return new ReferralLetterDto(
            referral.Id,
            referral.TenantId,
            referral.ClinicId,
            referral.ReferralNumber,
            referral.PatientId,
            referral.PatientName,
            referral.ConsultationId,
            referral.ReferringDoctorId,
            referral.ReferringDoctorName,
            referral.ReferredToDoctor,
            referral.ReferredToFacility,
            referral.ReferredDepartment,
            referral.ReferralDate,
            referral.Urgency,
            referral.ReasonForReferral,
            referral.ProvisionalDiagnosis,
            referral.ClinicalSummary,
            referral.CurrentMedications,
            referral.AttachedDiagnostics,
            referral.IsSigned,
            referral.SignedAt,
            referral.CreatedAt,
            referral.SecurityDigest,
            referral.QueueItemId);
    }

    private async Task PublishPatientDocumentAsync(ReferralLetter referral, StaffMember? doctor, CancellationToken ct)
    {
        var clinic = _clinicIdentity != null ? await _clinicIdentity.GetAsync(ct) : null;
        if (_clinicIdentity != null && clinic == null) return;

        var tenantId = clinic?.TenantId ?? _clinicContext.TenantId;
        var clinicId = clinic?.ClinicId ?? referral.ClinicId;
        var clinicName = clinic?.Name ?? "Clinic";
        var issuedAt = referral.SignedAt ?? referral.CreatedAt;
        var prc = referral.ReferringDoctorPrcNumber ?? "PRC-DOCTOR";
        var digest = referral.SecurityDigest ?? _security.ComputeDocumentDigest(
            referral.TenantId, "REFERRAL", referral.ReferralNumber, referral.PatientId, prc, issuedAt);
        var verifyUrl = _security.GenerateVerificationUrl(
            VerificationUrlResolver.Resolve(_configuration), "referral", referral.ReferralNumber, digest);

        byte[]? pdfBytes = null;
        string? pdfFileName = null;
        if (_pdfService != null)
        {
            var settings = (_settingsRepo != null
                    ? await ClinicOfficialDocumentPdfHelper.FirstOrDefaultSafeAsync(_settingsRepo.Query(), ct)
                    : null)
                ?? ClinicOfficialDocumentPdfHelper.BuildDefaultSettings(tenantId, clinicId, clinicName);
            var patient = _patientRepo != null ? await _patientRepo.GetByIdAsync(referral.PatientId, ct) : null;
            (pdfBytes, pdfFileName) = ClinicOfficialDocumentPdfHelper.RenderReferralLetterPdf(
                _pdfService, referral, patient, doctor, settings);
        }

        await _documents!.PublishAsync(new PatientDocumentDraft(
            referral.ClinicId,
            referral.PatientId,
            referral.Id,
            PatientDocumentKind.ReferralLetter,
            $"Referral letter {referral.ReferralNumber}",
            issuedAt,
            Status: "Issued",
            VerificationToken: referral.ReferralNumber,
            VerificationUrl: verifyUrl,
            Body: new ReferralLetterIssuedPayload
            {
                ReferralId = referral.Id,
                ReferralNumber = referral.ReferralNumber,
                PatientId = referral.PatientId,
                PatientName = referral.PatientName,
                IssuerTenantId = tenantId,
                IssuerFacilityId = clinicId.ToString(),
                IssuerName = clinicName,
                ReferringDoctorName = referral.ReferringDoctorName,
                ReferringDoctorPrcLicense = prc,
                ReferredToDoctor = referral.ReferredToDoctor,
                ReferredToFacility = referral.ReferredToFacility,
                ReferredDepartment = referral.ReferredDepartment,
                Urgency = referral.Urgency,
                ReasonForReferral = referral.ReasonForReferral,
                ProvisionalDiagnosis = referral.ProvisionalDiagnosis,
                ClinicalSummary = referral.ClinicalSummary,
                CurrentMedications = referral.CurrentMedications,
                AttachedDiagnostics = referral.AttachedDiagnostics,
                ReferralDate = referral.ReferralDate.ToDateTime(TimeOnly.MinValue),
                IssuedAtUtc = issuedAt,
                VerificationToken = referral.ReferralNumber,
                VerificationUrl = verifyUrl
            },
            OfficialPdfBytes: pdfBytes,
            OfficialPdfFileName: pdfFileName), ct);
    }
}
