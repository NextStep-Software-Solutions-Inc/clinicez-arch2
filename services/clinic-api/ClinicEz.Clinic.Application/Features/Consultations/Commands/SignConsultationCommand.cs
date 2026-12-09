using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common;
using ClinicEz.Clinic.Application.Common.DTOs;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Consultations.DTOs;
using ClinicEz.Clinic.Application.Features.Prescriptions.DTOs;
using ClinicEz.Clinic.Domain.Common;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using ClinicEz.Shared.Documents.Security;
using Interop = ClinicEz.Shared.Interoperability;

namespace ClinicEz.Clinic.Application.Features.Consultations.Commands;

public sealed record SignConsultationCommand(
    Guid Id,
    string? PrcLicenseNumber = null,
    string? PtrNumber = null,
    string? S2LicenseNumber = null,
    string? TargetPharmacyFacilityId = null,
    string? TargetPharmacyTenantId = null,
    string? DoctorPhilHealthPan = null,
    string? PhilHealthAtc = null) : IRequest<ConsultationEncounterDto>;

public sealed class SignConsultationCommandValidator : AbstractValidator<SignConsultationCommand>
{
    public SignConsultationCommandValidator()
    {
        RuleFor(x => x.Id).NotEmpty();
    }
}

public sealed class SignConsultationCommandHandler : IRequestHandler<SignConsultationCommand, ConsultationEncounterDto>
{
    private readonly IRepository<ConsultationEncounter> _consultationRepository;
    private readonly IRepository<StaffMember> _staffRepository;
    private readonly IRepository<QueueItem> _queueRepository;
    private readonly IRepository<Appointment> _appointmentRepository;
    private readonly IRepository<Patient> _patientRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicContext _clinicContext;
    private readonly IClinicIdentityProvider _clinicIdentity;
    private readonly IPatientAppointmentPublisher _appointmentPublisher;
    private readonly IPrescriptionPublisher _prescriptionPublisher;
    private readonly IClaimSlipService _claims;
    private readonly IPatientDocumentPublisher _documents;
    private readonly IInteropPublisher? _publisher;
    private readonly IConfiguration? _configuration;
    private readonly IRepository<Procedure>? _procedureRepository;
    private readonly IRepository<ClinicDispensingLog>? _dispensingLogRepository;
    private readonly IRepository<MedicalCertificate>? _medCertRepository;
    private readonly IRepository<ReferralLetter>? _referralRepository;
    private readonly IRepository<LabOrder>? _labOrderRepository;
    private readonly IUploadGrantService? _uploadGrantService;
    private readonly ILabRequisitionPublisher? _labRequisitionPublisher;
    private readonly IDocumentSecurityService? _documentSecurityService;
    private readonly ICommsEligibilityPublisher? _eligibilityPublisher;
    private readonly IClinicDocumentPdfService? _pdfService;
    private readonly IRepository<FacilitySettings>? _settingsRepository;

    public SignConsultationCommandHandler(
        IRepository<ConsultationEncounter> consultationRepository,
        IRepository<StaffMember> staffRepository,
        IRepository<QueueItem> queueRepository,
        IRepository<Appointment> appointmentRepository,
        IRepository<Patient> patientRepository,
        IUnitOfWork unitOfWork,
        IClinicContext clinicContext,
        IClinicIdentityProvider clinicIdentity,
        IPatientAppointmentPublisher appointmentPublisher,
        IPrescriptionPublisher prescriptionPublisher,
        IClaimSlipService claims,
        IPatientDocumentPublisher documents,
        IInteropPublisher? publisher = null,
        IConfiguration? configuration = null,
        IRepository<Procedure>? procedureRepository = null,
        IRepository<ClinicDispensingLog>? dispensingLogRepository = null,
        IRepository<MedicalCertificate>? medCertRepository = null,
        IRepository<ReferralLetter>? referralRepository = null,
        IRepository<LabOrder>? labOrderRepository = null,
        IUploadGrantService? uploadGrantService = null,
        ILabRequisitionPublisher? labRequisitionPublisher = null,
        IDocumentSecurityService? documentSecurityService = null,
        ICommsEligibilityPublisher? eligibilityPublisher = null,
        IClinicDocumentPdfService? pdfService = null,
        IRepository<FacilitySettings>? settingsRepository = null)
    {
        _consultationRepository = consultationRepository;
        _staffRepository = staffRepository;
        _queueRepository = queueRepository;
        _appointmentRepository = appointmentRepository;
        _patientRepository = patientRepository;
        _unitOfWork = unitOfWork;
        _clinicContext = clinicContext;
        _clinicIdentity = clinicIdentity;
        _appointmentPublisher = appointmentPublisher;
        _prescriptionPublisher = prescriptionPublisher;
        _claims = claims;
        _documents = documents;
        _publisher = publisher;
        _configuration = configuration;
        _procedureRepository = procedureRepository;
        _dispensingLogRepository = dispensingLogRepository;
        _medCertRepository = medCertRepository;
        _referralRepository = referralRepository;
        _labOrderRepository = labOrderRepository;
        _uploadGrantService = uploadGrantService;
        _labRequisitionPublisher = labRequisitionPublisher;
        _documentSecurityService = documentSecurityService;
        _eligibilityPublisher = eligibilityPublisher;
        _pdfService = pdfService;
        _settingsRepository = settingsRepository;
    }

    public Task<ConsultationEncounterDto> Handle(SignConsultationCommand request, CancellationToken cancellationToken)
    {
        var key = ClinicConcurrencyGate.ConsultationWriteKey(_clinicContext.ClinicId, request.Id);
        return ClinicConcurrencyGate.ExecuteAsync(key, () => HandleCoreAsync(request, cancellationToken), cancellationToken);
    }

    private async Task<ConsultationEncounterDto> HandleCoreAsync(SignConsultationCommand request, CancellationToken cancellationToken)
    {
        var targetPharmacy = ParseTargetPharmacy(request);

        var encounter = await _consultationRepository.Query(c => c.Id == request.Id && c.ClinicId == _clinicContext.ClinicId)
            .Include(c => c.Diagnoses)
            .Include(c => c.Prescriptions)
            .Include(c => c.ReviewOfSystemsItems)
            .Include(c => c.PhysicalExams)
                .ThenInclude(p => p.Findings)
            .Include(c => c.ObGyneExam)
            .Include(c => c.PediatricMilestones)
                .ThenInclude(m => m.DangerSigns)
            .Include(c => c.AdolescentAssessment)
            .Include(c => c.HeadsssAssessments)
            .Include(c => c.BpMonitoringLogs)
                .ThenInclude(b => b.Days)
            .FirstOrDefaultAsync(cancellationToken);

        if (encounter == null)
        {
            throw new NotFoundException($"Encounter '{request.Id}' was not found in this clinic.");
        }

        if (encounter.IsSigned)
        {
            // Already signed
            return MapToDto(encounter);
        }

        // Fetch Doctor staff record to lock credentials
        var doctor = await _staffRepository.Query(s => s.Id == encounter.DoctorId && s.ClinicId == _clinicContext.ClinicId)
            .FirstOrDefaultAsync(cancellationToken);

        // Pre-resolve associated queue item to validate procedure bay status before signing
        QueueItem? queueItem = null;
        if (encounter.QueueItemId.HasValue)
        {
            queueItem = await _queueRepository.Query(q => q.Id == encounter.QueueItemId.Value && q.ClinicId == _clinicContext.ClinicId)
                .FirstOrDefaultAsync(cancellationToken);
        }
        else
        {
            var today = DateOnly.FromDateTime(DateTime.UtcNow);
            var manilaToday = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(8));
            QueueStatus[] activeStatuses =
            [
                QueueStatus.Waiting,
                QueueStatus.Triaged,
                QueueStatus.InConsultation,
                QueueStatus.PendingProcedure,
                QueueStatus.ReEvaluation,
                QueueStatus.OnHold
            ];

            queueItem = await _queueRepository.Query(q =>
                q.ClinicId == _clinicContext.ClinicId &&
                (q.QueueDate == today || q.QueueDate == manilaToday) &&
                q.PatientId == encounter.PatientId &&
                activeStatuses.Contains(q.Status))
                .OrderByDescending(q => q.CheckInTime)
                .FirstOrDefaultAsync(cancellationToken);

            if (queueItem != null)
            {
                encounter.QueueItemId = queueItem.Id;
            }
        }

        // Procedure Bay Guard: Patient cannot be signed while actively in the procedure bay
        if (queueItem != null && queueItem.Status == QueueStatus.PendingProcedure)
        {
            throw new BadRequestException("Cannot sign consultation encounter while patient is still in the Procedure Bay (Pending Procedure). All ordered in-clinic procedures must be executed or cancelled first.");
        }

        // Procedure Bay Guard: Reject signing if any in-clinic procedures are still ordered or in-progress
        if (_procedureRepository != null)
        {
            var hasPendingProcedures = await _procedureRepository.Query(p =>
                p.ClinicId == _clinicContext.ClinicId &&
                (p.ConsultationId == encounter.Id ||
                 (encounter.QueueItemId.HasValue && p.QueueItemId == encounter.QueueItemId.Value) ||
                 (queueItem != null && p.QueueItemId == queueItem.Id)) &&
                (p.Status == ProcedureStatus.Ordered || p.Status == ProcedureStatus.InProgress)
            ).AnyAsync(cancellationToken);

            if (hasPendingProcedures)
            {
                throw new BadRequestException("Cannot sign consultation encounter while in-clinic procedures are still pending in the Procedure Bay. All ordered in-clinic procedures must be executed or cancelled first.");
            }
        }

        static string? FirstNonEmpty(params string?[] candidates) =>
            candidates.FirstOrDefault(s => !string.IsNullOrWhiteSpace(s))?.Trim();

        var prcLicense = FirstNonEmpty(request.PrcLicenseNumber, encounter.DoctorPrcLicense, doctor?.PrcLicenseNumber);
        var ptr = FirstNonEmpty(request.PtrNumber, encounter.DoctorPtr, doctor?.PtrNumber);
        var s2License = FirstNonEmpty(request.S2LicenseNumber, encounter.DoctorS2License, doctor?.S2LicenseNumber);
        var pan = FirstNonEmpty(request.DoctorPhilHealthPan, encounter.DoctorPhilHealthPan, doctor?.PhilHealthPan);
        var atc = FirstNonEmpty(request.PhilHealthAtc, encounter.PhilHealthAtc);

        // PDEA Dangerous Drugs compliance: S2 license must be present if prescribing dangerous drugs
        var hasDangerousDrugs = encounter.Prescriptions.Any(p => p.IsDangerousDrug);
        if (hasDangerousDrugs && string.IsNullOrWhiteSpace(s2License))
        {
            throw new BadRequestException("Encounter includes PDEA controlled/dangerous drug prescriptions, but Doctor S2 License number is missing.");
        }

        // Capture in-house diagnostic orders from DraftOrdersJson before Sign() clears draft envelope
        var preSignDraftEnvelope = ConsultationPlanManagementMapper.DeserializeDraftEnvelope(encounter.DraftOrdersJson);
        var stagedInHouseDiagnostics = preSignDraftEnvelope?.DraftDiagnosticOrders?
            .Where(d => !string.IsNullOrWhiteSpace(d.Name) &&
                        string.Equals(d.FulfillmentMode, "in_house", StringComparison.OrdinalIgnoreCase))
            .ToList() ?? new List<DraftDiagnosticOrderDto>();

        encounter.Sign(prcLicense, ptr, s2License, pan, atc);
        encounter.BranchId ??= _clinicContext.BranchId;
        var signedAt = encounter.SignedAt ?? DateTime.UtcNow;

        var defaultRos = encounter.RosCategory
                         ?? encounter.ReviewOfSystemsItems.FirstOrDefault(r => !r.IsNormal)?.System
                         ?? RosSystem.EssentiallyNormal;

        if (!encounter.RosCategory.HasValue && encounter.ReviewOfSystemsItems.Count > 0)
        {
            encounter.RosCategory = defaultRos;
        }

        var dispensedPrescriptions = encounter.Prescriptions
            .Where(p => p.ClinicDispensedQuantity is > 0)
            .ToList();

        var createdDirectQueue = false;
        if (queueItem == null && !encounter.QueueItemId.HasValue)
        {
            var directQueue = new QueueItem
            {
                Id = Guid.NewGuid(),
                TenantId = encounter.TenantId,
                ClinicId = encounter.ClinicId,
                QueueNumber = $"DIR-{signedAt:HHmmss}",
                SequenceNumber = 1,
                QueueDate = DateOnly.FromDateTime(encounter.EncounterDate),
                PatientId = encounter.PatientId,
                PatientName = encounter.PatientName,
                DoctorId = encounter.DoctorId,
                DoctorName = encounter.DoctorName,
                Priority = QueuePriority.Routine,
                Status = QueueStatus.Completed,
                VisitType = VisitType.RoutineCheckup,
                IsDirectVisit = true,
                CheckInTime = encounter.EncounterDate,
                CalledTime = encounter.EncounterDate,
                CompletedTime = signedAt,
                ChiefComplaint = string.IsNullOrWhiteSpace(encounter.Subjective) ? "Direct Consultation" : encounter.Subjective,
                CreatedAt = signedAt,
                CreatedBy = encounter.DoctorName
            };
            await _queueRepository.AddAsync(directQueue, cancellationToken);
            queueItem = directQueue;
            encounter.QueueItemId = directQueue.Id;
            createdDirectQueue = true;
        }

        var dispensingLogRepo = _dispensingLogRepository ?? (_unitOfWork as IRepositoryProvider)?.GetRepository<ClinicDispensingLog>();
        foreach (var rx in dispensedPrescriptions)
        {
            rx.IsClinicDispensed = true;
            rx.ClinicDispensedAt ??= signedAt;
            rx.ClinicDispensedBy ??= encounter.DoctorName;
            rx.RosCategory ??= defaultRos;

            if (dispensingLogRepo != null && encounter.QueueItemId.HasValue)
            {
                var alreadyLogged = await dispensingLogRepo
                    .Query(d => d.PrescriptionItemId == rx.Id && d.ClinicId == _clinicContext.ClinicId)
                    .AnyAsync(cancellationToken);

                if (!alreadyLogged)
                {
                    var itemDisplay = !string.IsNullOrWhiteSpace(rx.BrandName)
                        ? $"{rx.GenericName} ({rx.BrandName})"
                        : rx.GenericName;

                    await dispensingLogRepo.AddAsync(new ClinicDispensingLog
                    {
                        Id = Guid.NewGuid(),
                        TenantId = encounter.TenantId,
                        ClinicId = encounter.ClinicId,
                        PatientId = encounter.PatientId,
                        PatientName = encounter.PatientName,
                        QueueItemId = encounter.QueueItemId.Value,
                        Source = ClinicDispenseSource.DoctorConsultation,
                        ConsultationEncounterId = encounter.Id,
                        PrescriptionItemId = rx.Id,
                        ItemName = itemDisplay,
                        ItemCategory = ClinicDispenseItemCategory.Medicine,
                        DosageOrSpec = rx.Dosage,
                        FormOrUnit = rx.Form,
                        QuantityDispensed = rx.ClinicDispensedQuantity!.Value,
                        DirectionsOrInstructions = rx.Sig,
                        RosCategory = rx.RosCategory ?? defaultRos,
                        IsConsultationValidated = true,
                        DispensedByStaffId = encounter.DoctorId,
                        DispensedByStaffName = encounter.DoctorName,
                        DispensedByRole = "Doctor",
                        DispensedAt = signedAt,
                        RequiresDoctorReview = false,
                        CreatedAt = signedAt,
                        CreatedBy = encounter.DoctorName
                    }, cancellationToken);
                }
            }
        }

        if (encounter.Prescriptions.Any())
        {
            var existingSerial = encounter.Prescriptions
                .Select(p => p.UniquePrescriptionSecurityCode?.Trim())
                .FirstOrDefault(s => !string.IsNullOrWhiteSpace(s));
            encounter.PrescriptionNumber ??= existingSerial ?? $"RX-{encounter.EncounterDate:yyyyMMdd}-{encounter.Id.ToString("N")[..6].ToUpper()}";
            encounter.RxPublicVerificationToken ??= $"{encounter.ClinicId:N}.{Guid.NewGuid():N}";
            if (encounter.RxDispenseStatus is not (
                PrescriptionDispenseStatus.DispensedAtPartnerPharmacy or
                PrescriptionDispenseStatus.DispensedExternally or
                PrescriptionDispenseStatus.SentToPartnerPharmacy))
            {
                encounter.RxDispenseStatus = PrescriptionDispenseStatus.Issued;
            }
        }

        _consultationRepository.Update(encounter);

        // Update existing queue item to Completed (newly added directQueue is already Completed & in Added state)
        if (queueItem != null && !createdDirectQueue)
        {
            queueItem.Status = QueueStatus.Completed;
            queueItem.CompletedTime = signedAt;
            queueItem.UpdatedAt = signedAt;
            _queueRepository.Update(queueItem);
        }

        // Update appointment to Completed
        Appointment? appointment = null;
        if (encounter.AppointmentId.HasValue)
        {
            appointment = await _appointmentRepository.Query(a => a.Id == encounter.AppointmentId.Value && a.ClinicId == _clinicContext.ClinicId)
                .FirstOrDefaultAsync(cancellationToken);

            if (appointment != null)
            {
                appointment.Status = AppointmentStatus.Completed;
                appointment.UpdatedAt = DateTime.UtcNow;
                _appointmentRepository.Update(appointment);
            }
        }

        // Messages are queued in the interop outbox and commit in the same SaveChanges as the signed consultation.
        var clinic = await _clinicIdentity.GetAsync(cancellationToken);
        var settings = await LoadEffectiveSettingsAsync(clinic, encounter.TenantId, encounter.ClinicId, cancellationToken);
        var patientWithAllergies = await LoadPatientWithAllergiesAsync(encounter.PatientId, cancellationToken);

        await FinalizePendingConsultationArtifactsAsync(encounter, doctor, clinic, settings, patientWithAllergies, signedAt, cancellationToken);

        var labOrderRepo = _labOrderRepository ?? (_unitOfWork as IRepositoryProvider)?.GetRepository<LabOrder>();
        if (labOrderRepo != null && stagedInHouseDiagnostics.Count > 0)
        {
            var existingInHouseOrders = await labOrderRepo
                .Query(o => o.ClinicId == _clinicContext.ClinicId &&
                            o.Status != LabOrderStatus.Cancelled &&
                            (o.ConsultationId == encounter.Id ||
                             (encounter.QueueItemId.HasValue && o.QueueItemId == encounter.QueueItemId.Value)))
                .Include(o => o.Items)
                .ToListAsync(cancellationToken);

            var existingInHouseTestNames = existingInHouseOrders
                .SelectMany(o => o.Items)
                .Where(i => !i.IsDoneOutsideFacility)
                .Select(i => i.TestName.Trim())
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            var newInHouseItems = stagedInHouseDiagnostics
                .Where(d => !existingInHouseTestNames.Contains(d.Name.Trim()))
                .ToList();

            if (newInHouseItems.Count > 0)
            {
                var inHouseOrderId = Guid.NewGuid();
                var inHouseOrderNumber = $"DIAG-{signedAt:yyyyMMdd}-{encounter.Id.ToString("N")[..10].ToUpperInvariant()}";
                var inHouseOrder = new LabOrder
                {
                    Id = inHouseOrderId,
                    TenantId = encounter.TenantId,
                    ClinicId = encounter.ClinicId,
                    OrderNumber = inHouseOrderNumber,
                    PatientId = encounter.PatientId,
                    PatientName = ConsultationPlanManagementMapper.Truncate(encounter.PatientName, 150) ?? "Patient",
                    ConsultationId = encounter.Id,
                    QueueItemId = encounter.QueueItemId,
                    IsSigned = true,
                    OrderedByDoctorId = encounter.DoctorId,
                    OrderedByDoctorName = ConsultationPlanManagementMapper.Truncate(encounter.DoctorName, 150) ?? "Doctor",
                    OrderDate = signedAt,
                    Status = LabOrderStatus.Ordered,
                    Stage = Interop.LabOrderStage.Issued,
                    StageChangedAt = signedAt,
                    LaboratoryName = clinic?.Name ?? "In-Clinic Diagnostic",
                    ClinicalDiagnosis = MarkdownTextHelper.ToSingleLinePlainTextOrNull(encounter.Assessment),
                    Notes = "In-Clinic Diagnostic Order",
                    RequestingPhysicianName = ConsultationPlanManagementMapper.Truncate(encounter.DoctorName, 150),
                    RequestingPhysicianPrcNo = ConsultationPlanManagementMapper.Truncate(encounter.DoctorPrcLicense, 50),
                    RequestingPhysicianPan = ConsultationPlanManagementMapper.Truncate(encounter.DoctorPhilHealthPan, 50),
                    CreatedAt = signedAt,
                    CreatedBy = encounter.DoctorName,
                    Items = newInHouseItems.Select(d => new LabOrderItem
                    {
                        Id = Guid.NewGuid(),
                        TenantId = encounter.TenantId,
                        ClinicId = encounter.ClinicId,
                        LabOrderId = inHouseOrderId,
                        TestName = ConsultationPlanManagementMapper.Truncate(d.Name.Trim(), 150) ?? "Diagnostic Test",
                        Category = ConsultationPlanManagementMapper.Truncate(d.Category, 50) ?? "Diagnostic",
                        Instructions = ConsultationPlanManagementMapper.Truncate(d.Instructions, 500),
                        TestCode = ConsultationPlanManagementMapper.Truncate(d.Code, 20),
                        PhilHealthServiceCode = ConsultationPlanManagementMapper.Truncate(d.PhilHealthCode, 50),
                        DiagnosticFee = d.StandardPrice,
                        IsDoneOutsideFacility = false,
                        Status = LabOrderStatus.Ordered,
                        CreatedAt = signedAt,
                        CreatedBy = encounter.DoctorName
                    }).ToList()
                };

                await labOrderRepo.AddAsync(inHouseOrder, cancellationToken);
            }
        }

        if (encounter.Prescriptions.Any())
        {
            var rxEvent = await BuildPrescriptionEventAsync(encounter, doctor, clinic, patientWithAllergies, targetPharmacy, cancellationToken);
            if (rxEvent != null)
            {
                if (targetPharmacy != null)
                {
                    _prescriptionPublisher.PublishPrescriptionIssued(rxEvent);
                }
                else
                {
                    var claim = await _claims.CreateRxClaimAsync(rxEvent, cancellationToken);
                    encounter.RxClaimToken = claim.Token;
                    encounter.RxClaimExpiresAt = claim.ExpiresAtUtc;
                }

                byte[]? rxPdfBytes = null;
                string? rxPdfFileName = null;
                if (_pdfService != null)
                {
                    (rxPdfBytes, rxPdfFileName) = ClinicOfficialDocumentPdfHelper.RenderPrescriptionPdf(
                        _pdfService, encounter, patientWithAllergies, doctor, settings, _configuration, out _);
                }

                await _documents.PublishAsync(new PatientDocumentDraft(
                    encounter.ClinicId,
                    encounter.PatientId,
                    encounter.Id,
                    Interop.PatientDocumentKind.Prescription,
                    $"Prescription {encounter.PrescriptionNumber}",
                    rxEvent.IssuedAt,
                    Status: encounter.RxDispenseStatus.ToString(),
                    VerificationToken: rxEvent.PublicVerificationToken,
                    VerificationUrl: rxEvent.PublicVerificationUrl,
                    ClaimToken: encounter.RxClaimToken,
                    Body: rxEvent,
                    OfficialPdfBytes: rxPdfBytes,
                    OfficialPdfFileName: rxPdfFileName), cancellationToken);
            }
        }

        // Patient app notification. A clinic that has not been provisioned yet has no identity to announce.
        if (clinic != null)
        {
            var apptId = appointment?.Id ?? encounter.QueueItemId ?? encounter.Id;
            var scheduledAtStr = (appointment?.ScheduledAt ?? encounter.EncounterDate).ToString("O");
            var rxSummary = encounter.Prescriptions.Any()
                ? string.Join("; ", encounter.Prescriptions.Select(p => $"{p.GenericName} {p.Dosage} {p.Form} ({p.Sig}) - Qty: {p.Quantity}".Trim()))
                : null;
            var portalBase = VerificationUrlResolver.Resolve(_configuration);
            var rxUrl = !string.IsNullOrWhiteSpace(encounter.RxPublicVerificationToken)
                ? PublicRoutes.VerifyRx(encounter.RxPublicVerificationToken, portalBase)
                : null;

            var pushPayload = new ClinicPushAppointmentsPayload(
                _clinicContext.ClinicId,
                encounter.PatientId,
                new List<ClinicAppointmentWebhookDto>
                {
                    new(
                        apptId.ToString(),
                        _clinicContext.ClinicId.ToString(),
                        clinic.Name,
                        new ClinicProviderSnapshotDto(
                            encounter.DoctorId.ToString(),
                            encounter.DoctorName,
                            doctor?.Specialty,
                            null
                        ),
                        appointment?.ServiceType ?? "Consultation",
                        scheduledAtStr,
                        appointment?.DurationMinutes ?? 30,
                        AppointmentStatus.Completed.ToString(),
                        $"Consultation completed and signed by {encounter.DoctorName}",
                        encounter.DoctorName,
                        encounter.Assessment,
                        ClinicalAssessment: encounter.Assessment,
                        DoctorPlan: encounter.Plan,
                        PrescriptionsSummary: rxSummary,
                        PrescriptionPublicVerificationUrl: rxUrl,
                        DraftId: appointment?.DraftId
                    )
                }
            );

            await _appointmentPublisher.PublishAppointmentUpdatedAsync(pushPayload, cancellationToken);
        }

        var grantNow = DateTime.UtcNow;
        if (_eligibilityPublisher != null)
        {
            await _eligibilityPublisher.EnqueueGrantAsync(
                encounter.TenantId,
                encounter.ClinicId,
                encounter.PatientId,
                "Encounter",
                encounter.Id.ToString(),
                grantNow,
                grantNow.AddDays(14),
                CommsEligibilityVersions.Initial,
                ct: cancellationToken);
        }
        else if (_publisher != null)
        {
            var cloudPatientId = await CommsEligibilityOutboxHelper.ResolveCloudPatientIdAsync(
                _patientRepository, encounter.ClinicId, encounter.PatientId, cancellationToken);
            if (cloudPatientId.HasValue)
            {
                CommsEligibilityOutboxHelper.EnqueueGrant(
                    _publisher,
                    encounter.TenantId,
                    encounter.ClinicId,
                    cloudPatientId.Value,
                    "Encounter",
                    encounter.Id.ToString(),
                    grantNow,
                    grantNow.AddDays(14),
                    CommsEligibilityVersions.Initial);
            }
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return MapToDto(encounter);
    }

    private static (string TenantId, Guid FacilityId)? ParseTargetPharmacy(SignConsultationCommand request)
    {
        var facility = request.TargetPharmacyFacilityId?.Trim();
        var tenant = request.TargetPharmacyTenantId?.Trim();
        if (string.IsNullOrEmpty(facility) && string.IsNullOrEmpty(tenant))
        {
            return null;
        }

        if (string.IsNullOrEmpty(facility) || string.IsNullOrEmpty(tenant))
        {
            throw new BadRequestException("TargetPharmacyFacilityId and TargetPharmacyTenantId must be provided together to send a prescription to a pharmacy.");
        }

        if (!Guid.TryParse(facility, out var facilityId) || facilityId == Guid.Empty)
        {
            throw new BadRequestException("TargetPharmacyFacilityId must be a valid pharmacy facility id.");
        }

        return (tenant, facilityId);
    }

    /// <summary>
    /// A prescription routed to a pharmacy must be fully formed or signing is rejected. A patient-carried one only becomes
    /// claimable when the clinic is provisioned and the patient and the prescriber's PRC license are on file; otherwise it
    /// stays a local paper prescription without a claim.
    /// </summary>
    private async Task<FacilitySettings> LoadEffectiveSettingsAsync(
        ClinicIdentity? clinic,
        string fallbackTenantId,
        Guid clinicId,
        CancellationToken cancellationToken)
    {
        var settings = _pdfService != null && _settingsRepository != null
            ? await ClinicOfficialDocumentPdfHelper.FirstOrDefaultSafeAsync(_settingsRepository.Query(), cancellationToken)
            : null;
        return settings ?? ClinicOfficialDocumentPdfHelper.BuildDefaultSettings(
            clinic?.TenantId ?? fallbackTenantId,
            clinic?.ClinicId ?? clinicId,
            clinic?.Name);
    }

    private async Task<Patient?> LoadPatientWithAllergiesAsync(Guid patientId, CancellationToken cancellationToken)
    {
        if (_pdfService != null)
        {
            var detailed = await ClinicOfficialDocumentPdfHelper.FirstOrDefaultSafeAsync(
                _patientRepository.Query(p => p.Id == patientId).Include(p => p.Allergies),
                cancellationToken);
            if (detailed != null)
            {
                return detailed;
            }
        }

        return await _patientRepository.GetByIdAsync(patientId, cancellationToken);
    }

    private async Task<StaffMember?> ResolveStaffAsync(Guid? staffId, StaffMember? encounterDoctor, CancellationToken cancellationToken)
    {
        if (!staffId.HasValue || staffId.Value == Guid.Empty)
        {
            return encounterDoctor;
        }

        if (encounterDoctor != null && encounterDoctor.Id == staffId.Value)
        {
            return encounterDoctor;
        }

        return await _staffRepository.Query(s => s.Id == staffId.Value && s.ClinicId == _clinicContext.ClinicId)
            .FirstOrDefaultAsync(cancellationToken) ?? encounterDoctor;
    }

    private async Task<Interop.PrescriptionIssuedEvent?> BuildPrescriptionEventAsync(
        ConsultationEncounter encounter,
        StaffMember? doctor,
        ClinicIdentity? clinic,
        Patient? patient,
        (string TenantId, Guid FacilityId)? pharmacy,
        CancellationToken cancellationToken)
    {
        var routed = pharmacy != null;
        if (clinic == null)
        {
            return routed
                ? throw new BadRequestException("This clinic has not been provisioned on this server, so a prescription cannot be sent to a pharmacy.")
                : null;
        }

        if (patient == null)
        {
            return routed
                ? throw new BadRequestException($"Patient '{encounter.PatientId}' was not found in this clinic; a prescription sent to a pharmacy needs the patient's demographics.")
                : null;
        }

        var effectivePrc = !string.IsNullOrWhiteSpace(encounter.DoctorPrcLicense)
            ? encounter.DoctorPrcLicense.Trim()
            : doctor?.PrcLicenseNumber?.Trim();

        if (string.IsNullOrWhiteSpace(effectivePrc))
        {
            return routed
                ? throw new BadRequestException("The prescribing doctor's PRC license number is required to send a prescription to a pharmacy.")
                : null;
        }

        var diagnosisSummary = !string.IsNullOrWhiteSpace(encounter.Assessment)
            ? encounter.Assessment.Trim()
            : encounter.Diagnoses != null && encounter.Diagnoses.Count > 0
                ? string.Join("; ", encounter.Diagnoses.Select(d =>
                    string.IsNullOrWhiteSpace(d.Icd10Code) ? d.Description : $"{d.Icd10Code} - {d.Description}"))
                : !string.IsNullOrWhiteSpace(encounter.SpecificDiagnosisCodes)
                    ? encounter.SpecificDiagnosisCodes.Trim()
                    : null;

        var portalBase = VerificationUrlResolver.Resolve(_configuration);
        var rxVerifyUrl = !string.IsNullOrWhiteSpace(encounter.RxPublicVerificationToken)
            ? PublicRoutes.VerifyRx(encounter.RxPublicVerificationToken, portalBase)
            : null;

        return new Interop.PrescriptionIssuedEvent
        {
            PrescriptionId = encounter.Id,
            PrescriptionNumber = encounter.PrescriptionNumber!,
            OrderingFacilityId = clinic.ClinicId.ToString(),
            OrderingFacilityName = clinic.Name,
            TenantId = clinic.TenantId,
            BranchId = _clinicContext.BranchId?.ToString(),
            VisitKey = (encounter.QueueItemId ?? encounter.Id).ToString(),
            TargetPharmacyFacilityId = pharmacy?.FacilityId.ToString(),
            TargetPharmacyTenantId = pharmacy?.TenantId,
            PrescriberDoctor = new Interop.PrescriberDoctorDto
            {
                DoctorId = encounter.DoctorId.ToString(),
                DoctorName = encounter.DoctorName,
                PrcLicenseNumber = effectivePrc,
                PtrNumber = encounter.DoctorPtr ?? doctor?.PtrNumber,
                S2LicenseNumber = encounter.DoctorS2License ?? doctor?.S2LicenseNumber,
                Specialization = doctor?.Specialty
            },
            Patient = new Interop.PrescriptionPatientDto
            {
                PatientId = patient.CloudPatientId ?? Guid.Empty,
                FullName = encounter.PatientName,
                PhilHealthPin = patient.PhilHealthNumber,
                NationalId = patient.SeniorCitizenId ?? patient.PwdId,
                DateOfBirth = patient.DateOfBirth?.ToString("yyyy-MM-dd") ?? string.Empty,
                Age = patient.DateOfBirth.HasValue ? PatientAge.InYears(patient.DateOfBirth.Value, DateOnly.FromDateTime(DateTime.UtcNow)) : 0,
                Gender = patient.Sex.ToString(),
                Allergies = patient.Allergies != null && patient.Allergies.Count > 0
                    ? string.Join(", ", patient.Allergies.Select(a => a.Allergen))
                    : "None"
            },
            ClinicalDiagnosis = diagnosisSummary,
            SpecialInstructions = !string.IsNullOrWhiteSpace(encounter.Plan) ? encounter.Plan.Trim() : null,
            PublicVerificationToken = encounter.RxPublicVerificationToken ?? string.Empty,
            PublicVerificationUrl = rxVerifyUrl ?? string.Empty,
            QrPayload = rxVerifyUrl ?? string.Empty,
            IssuedAt = encounter.SignedAt ?? DateTime.UtcNow,
            Items = encounter.Prescriptions.Select(p => new Interop.PrescriptionItemDto
            {
                ItemId = p.Id,
                GenericName = p.GenericName,
                BrandName = p.BrandName,
                Dosage = p.Dosage,
                Form = p.Form,
                Sig = p.Sig,
                Quantity = p.Quantity,
                DurationDays = p.DurationDays,
                Refills = p.Refills,
                IsDangerousDrug = p.IsDangerousDrug,
                Remarks = p.Remarks
            }).ToList()
        };
    }

    private async Task FinalizePendingConsultationArtifactsAsync(
        ConsultationEncounter encounter,
        StaffMember? doctor,
        ClinicIdentity? clinic,
        FacilitySettings settings,
        Patient? patient,
        DateTime signedAt,
        CancellationToken cancellationToken)
    {
        var security = _documentSecurityService ?? new DocumentSecurityService();
        var queueItemId = encounter.QueueItemId;

        if (_medCertRepository != null)
        {
            var pendingCerts = await _medCertRepository
                .Query(m => m.ClinicId == _clinicContext.ClinicId &&
                            !m.IsSigned &&
                            (m.ConsultationId == encounter.Id ||
                             (queueItemId.HasValue && m.QueueItemId == queueItemId.Value)))
                .ToListAsync(cancellationToken);

            foreach (var cert in pendingCerts)
            {
                cert.ConsultationId ??= encounter.Id;
                cert.QueueItemId ??= queueItemId;
                cert.IsSigned = true;
                cert.SignedAt = signedAt;
                if (string.IsNullOrWhiteSpace(cert.PrcLicenseNumber))
                    cert.PrcLicenseNumber = encounter.DoctorPrcLicense ?? doctor?.PrcLicenseNumber ?? string.Empty;
                if (string.IsNullOrWhiteSpace(cert.PtrNumber))
                    cert.PtrNumber = encounter.DoctorPtr ?? doctor?.PtrNumber;
                if (string.IsNullOrWhiteSpace(cert.Diagnosis) && !string.IsNullOrWhiteSpace(encounter.Assessment))
                    cert.Diagnosis = encounter.Assessment.Trim();
                cert.SecurityDigest = security.ComputeDocumentDigest(
                    cert.TenantId, "MED-CERT", cert.CertificateNumber, cert.PatientId, cert.PrcLicenseNumber, signedAt);
                _medCertRepository.Update(cert);

                if (clinic != null)
                {
                    var verifyUrl = security.GenerateVerificationUrl(
                        VerificationUrlResolver.Resolve(_configuration), "med-cert", cert.CertificateNumber, cert.SecurityDigest);
                    var validFromDate = cert.RestStartDate ?? cert.IssueDate;
                    var validToDate = cert.RestEndDate
                        ?? (cert.RecommendedRestDays is > 0
                            ? validFromDate.AddDays(cert.RecommendedRestDays.Value - 1)
                            : (DateOnly?)null);

                    byte[]? certPdfBytes = null;
                    string? certPdfFileName = null;
                    if (_pdfService != null)
                    {
                        var certDoctor = await ResolveStaffAsync(cert.DoctorId, doctor, cancellationToken);
                        (certPdfBytes, certPdfFileName) = ClinicOfficialDocumentPdfHelper.RenderMedicalCertificatePdf(
                            _pdfService, cert, patient, certDoctor, settings);
                    }

                    await _documents.PublishAsync(new PatientDocumentDraft(
                        cert.ClinicId,
                        cert.PatientId,
                        cert.Id,
                        Interop.PatientDocumentKind.MedicalCertificate,
                        $"Medical certificate {cert.CertificateNumber}",
                        signedAt,
                        Status: "Issued",
                        VerificationToken: cert.CertificateNumber,
                        VerificationUrl: verifyUrl,
                        Body: new Interop.MedicalCertificateIssuedPayload
                        {
                            CertificateId = cert.Id,
                            CertificateNumber = cert.CertificateNumber,
                            PatientId = cert.PatientId,
                            PatientName = cert.PatientName,
                            IssuerTenantId = clinic.TenantId,
                            IssuerFacilityId = clinic.ClinicId.ToString(),
                            IssuerName = clinic.Name,
                            DoctorName = cert.DoctorName,
                            DoctorPrcLicense = cert.PrcLicenseNumber,
                            DoctorPtrNumber = cert.PtrNumber,
                            Purpose = cert.Purpose,
                            Diagnosis = cert.Diagnosis,
                            Remarks = cert.Remarks,
                            RestDays = cert.RecommendedRestDays,
                            ValidFrom = validFromDate.ToDateTime(TimeOnly.MinValue),
                            ValidTo = validToDate?.ToDateTime(TimeOnly.MinValue),
                            IssuedAtUtc = signedAt,
                            VerificationToken = cert.CertificateNumber,
                            VerificationUrl = verifyUrl
                        },
                        OfficialPdfBytes: certPdfBytes,
                        OfficialPdfFileName: certPdfFileName), cancellationToken);
                }
            }
        }

        if (_referralRepository != null)
        {
            var pendingReferrals = await _referralRepository
                .Query(r => r.ClinicId == _clinicContext.ClinicId &&
                            !r.IsSigned &&
                            (r.ConsultationId == encounter.Id ||
                             (queueItemId.HasValue && r.QueueItemId == queueItemId.Value)))
                .ToListAsync(cancellationToken);

            foreach (var referral in pendingReferrals)
            {
                referral.ConsultationId ??= encounter.Id;
                referral.QueueItemId ??= queueItemId;
                referral.IsSigned = true;
                referral.SignedAt = signedAt;
                var prc = referral.ReferringDoctorPrcNumber ?? encounter.DoctorPrcLicense ?? doctor?.PrcLicenseNumber ?? "PRC-DOCTOR";
                referral.ReferringDoctorPrcNumber = prc;
                referral.SecurityDigest = security.ComputeDocumentDigest(
                    referral.TenantId, "REFERRAL", referral.ReferralNumber, referral.PatientId, prc, signedAt);
                _referralRepository.Update(referral);

                if (clinic != null)
                {
                    var verifyUrl = security.GenerateVerificationUrl(
                        VerificationUrlResolver.Resolve(_configuration), "referral", referral.ReferralNumber, referral.SecurityDigest);

                    byte[]? refPdfBytes = null;
                    string? refPdfFileName = null;
                    if (_pdfService != null)
                    {
                        var refDoctor = await ResolveStaffAsync(referral.ReferringDoctorId, doctor, cancellationToken);
                        (refPdfBytes, refPdfFileName) = ClinicOfficialDocumentPdfHelper.RenderReferralLetterPdf(
                            _pdfService, referral, patient, refDoctor, settings);
                    }

                    await _documents.PublishAsync(new PatientDocumentDraft(
                        referral.ClinicId,
                        referral.PatientId,
                        referral.Id,
                        Interop.PatientDocumentKind.ReferralLetter,
                        $"Referral letter {referral.ReferralNumber}",
                        signedAt,
                        Status: "Issued",
                        VerificationToken: referral.ReferralNumber,
                        VerificationUrl: verifyUrl,
                        Body: new Interop.ReferralLetterIssuedPayload
                        {
                            ReferralId = referral.Id,
                            ReferralNumber = referral.ReferralNumber,
                            PatientId = referral.PatientId,
                            PatientName = referral.PatientName,
                            IssuerTenantId = clinic.TenantId,
                            IssuerFacilityId = clinic.ClinicId.ToString(),
                            IssuerName = clinic.Name,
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
                            IssuedAtUtc = signedAt,
                            VerificationToken = referral.ReferralNumber,
                            VerificationUrl = verifyUrl
                        },
                        OfficialPdfBytes: refPdfBytes,
                        OfficialPdfFileName: refPdfFileName), cancellationToken);
                }
            }
        }

        if (_labOrderRepository != null)
        {
            var pendingOrders = await _labOrderRepository
                .Query(o => o.ClinicId == _clinicContext.ClinicId &&
                            !o.IsSigned &&
                            (o.ConsultationId == encounter.Id ||
                             (queueItemId.HasValue && o.QueueItemId == queueItemId.Value)))
                .Include(o => o.Items)
                .ToListAsync(cancellationToken);

            if (pendingOrders.Count > 0)
            {
                foreach (var order in pendingOrders)
                {
                    order.ConsultationId ??= encounter.Id;
                    order.QueueItemId ??= queueItemId;
                    order.IsSigned = true;
                    order.StageChangedAt = signedAt;

                    if (_uploadGrantService != null)
                    {
                        var upload = await _uploadGrantService.MintAsync(order, Interop.UploaderKind.ExternalLab, cancellationToken);
                        var isRouted = order.TargetFacilityId.HasValue && !string.IsNullOrWhiteSpace(order.TargetTenantId);
                        var orderDoctor = await ResolveStaffAsync(order.OrderedByDoctorId, doctor, cancellationToken);
                        var prc = encounter.DoctorPrcLicense ?? orderDoctor?.PrcLicenseNumber;

                        if (clinic != null && patient != null && !string.IsNullOrWhiteSpace(prc))
                        {
                            var requisition = ClinicOfficialDocumentPdfHelper.BuildLabRequisitionIssuedEvent(
                                order,
                                clinic,
                                patient,
                                orderDoctor,
                                prc,
                                encounter.DoctorPtr ?? orderDoctor?.PtrNumber,
                                order.OrderedByDoctorName ?? encounter.DoctorName,
                                _clinicContext.BranchId?.ToString(),
                                (order.QueueItemId ?? encounter.Id).ToString(),
                                upload,
                                signedAt);

                            if (isRouted)
                            {
                                _labRequisitionPublisher?.PublishRequisitionIssued(requisition);
                            }
                            else
                            {
                                var claim = await _claims.CreateLabClaimAsync(requisition, cancellationToken);
                                order.ClaimToken = claim.Token;
                                order.ClaimExpiresAt = claim.ExpiresAtUtc;
                            }

                            byte[]? labPdfBytes = null;
                            string? labPdfFileName = null;
                            if (_pdfService != null)
                            {
                                (labPdfBytes, _) = ClinicOfficialDocumentPdfHelper.RenderLabRequisitionPdf(
                                    _pdfService, order, patient, orderDoctor, settings, upload.Url);
                                labPdfFileName = $"LabRequest-{order.OrderNumber}.pdf";
                            }

                            await _documents.PublishAsync(new PatientDocumentDraft(
                                order.ClinicId,
                                order.PatientId,
                                order.Id,
                                Interop.PatientDocumentKind.LabRequest,
                                $"Laboratory request {order.OrderNumber}",
                                signedAt,
                                Status: order.Stage.ToString(),
                                ClaimToken: order.ClaimToken,
                                Body: requisition,
                                OfficialPdfBytes: labPdfBytes,
                                OfficialPdfFileName: labPdfFileName), cancellationToken);
                        }
                    }

                    _labOrderRepository.Update(order);
                }
            }
        }
    }

    private static ConsultationEncounterDto MapToDto(ConsultationEncounter encounter)
    {
        return ConsultationPlanManagementMapper.ToDto(
            encounter,
            rxStatus: RxPharmacyStatusDto.From(encounter));
    }
}
