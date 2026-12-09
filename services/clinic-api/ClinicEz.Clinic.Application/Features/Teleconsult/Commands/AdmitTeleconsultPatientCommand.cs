using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Licensing;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Application.Features.Teleconsult.Commands;

public sealed record EmergencyOverrideDto(
    string? ReasonCode = null,
    string? ReasonNote = null);

public sealed record AdmitTeleconsultPatientCommand(
    Guid AppointmentId,
    EmergencyOverrideDto? EmergencyOverride = null) : IRequest<TeleconsultAdmissionResultDto>;

public sealed record TeleconsultAdmissionResultDto(
    Guid AppointmentId,
    Guid CallId,
    string RoomName,
    DateTime AdmittedAtUtc,
    TeleconsultPaymentStatus PaymentStatus,
    bool IsEmergencyOverride);

public sealed class AdmitTeleconsultPatientCommandHandler : IRequestHandler<AdmitTeleconsultPatientCommand, TeleconsultAdmissionResultDto>
{
    private readonly IRepository<Appointment> _appointmentRepo;
    private readonly IRepository<Patient>? _patientRepo;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicContext _clinicContext;
    private readonly IInteropPublisher _publisher;
    private readonly IRepository<FacilitySettings>? _settingsRepo;
    private readonly IFacilityLicenseValidator? _licenseValidator;

    public AdmitTeleconsultPatientCommandHandler(
        IRepository<Appointment> appointmentRepo,
        IRepository<Patient> patientRepo,
        IRepository<AuditEntry> auditRepo,
        IUnitOfWork unitOfWork,
        IClinicContext clinicContext,
        IInteropPublisher publisher,
        ILogger<AdmitTeleconsultPatientCommandHandler> logger,
        IRepository<FacilitySettings>? settingsRepo = null,
        IFacilityLicenseValidator? licenseValidator = null)
    {
        _appointmentRepo = appointmentRepo;
        _patientRepo = patientRepo;
        _ = auditRepo;
        _unitOfWork = unitOfWork;
        _clinicContext = clinicContext;
        _publisher = publisher;
        _ = logger;
        _settingsRepo = settingsRepo;
        _licenseValidator = licenseValidator;
    }

    public async Task<TeleconsultAdmissionResultDto> Handle(AdmitTeleconsultPatientCommand request, CancellationToken ct)
    {
        var appointment = await _appointmentRepo.Query()
            .FirstOrDefaultAsync(a => a.Id == request.AppointmentId && a.ClinicId == _clinicContext.ClinicId && !a.IsDeleted, ct)
            ?? throw new NotFoundException($"Appointment {request.AppointmentId} not found.");

        if (!appointment.IsTeleconsult)
        {
            throw new BadRequestException("Appointment is not a teleconsultation; teleconsult admission gate does not apply.");
        }

        if (_patientRepo != null)
        {
            var patient = await _patientRepo.Query(
                    p => p.Id == appointment.PatientId && p.ClinicId == appointment.ClinicId && !p.IsDeleted,
                    ignoreQueryFilters: true)
                .AsNoTracking()
                .FirstOrDefaultAsync(ct);

            if (patient != null &&
                (patient.VerificationStatus == PatientVerificationStatus.PendingVerification ||
                 patient.VerificationStatus == PatientVerificationStatus.Rejected))
            {
                throw new ConflictException(
                    $"Patient verification status is '{patient.VerificationStatus}'. Verify the patient's identity before admitting to teleconsultation.");
            }
        }

        if (_settingsRepo != null)
        {
            var settings = await _settingsRepo.Query(s => s.ClinicId == _clinicContext.ClinicId)
                .FirstOrDefaultAsync(ct);

            if (settings != null && !string.IsNullOrWhiteSpace(settings.LicenseToken))
            {
                var validator = _licenseValidator ?? new FacilityLicenseValidator();
                var validation = validator.Validate(settings.LicenseToken, _clinicContext.ClinicId, _clinicContext.TenantId);
                var isWorkspaceEntitled = validation.IsValid &&
                    validation.Payload?.EnabledFeatures != null &&
                    validation.Payload.EnabledFeatures.Contains(FacilityFeatureKeys.Teleconsultation, StringComparer.OrdinalIgnoreCase);

                var effectiveEnabled = isWorkspaceEntitled && settings.EnableTeleconsultation;
                if (!effectiveEnabled)
                {
                    throw new ForbiddenException("Teleconsultation is not enabled for this clinic.");
                }
            }
        }

        // Teleconsultations are never payment-gated; clinicians admit confirmed visits directly.
        _ = request.EmergencyOverride;

        // 4. Finalize Admission
        var callId = appointment.CallId ?? Guid.NewGuid();
        var admittedAtUtc = DateTime.UtcNow;
        appointment.CallId = callId;
        appointment.AdmittedAtUtc = admittedAtUtc;
        appointment.AdmittedByDoctorId = _clinicContext.StaffId;
        appointment.Status = AppointmentStatus.InConsultation;

        // Notify Portal API (zero-PHI) so guest waiting rooms unlock "Join Video Call" only after clinician admission
        _publisher.Enqueue(
            InteropTypes.CommsCallStateChanged,
            Party.ForFacility(_clinicContext.TenantId, _clinicContext.ClinicId.ToString(), FacilityType.Clinic),
            Party.Portal,
            callId,
            new CommsCallStateChangedPayload(
                CallId: callId,
                ConversationId: null,
                TenantId: _clinicContext.TenantId,
                FacilityId: _clinicContext.ClinicId.ToString(),
                Kind: CallKind.Teleconsult,
                Status: "Admitted",
                RoomName: $"call-{callId:N}",
                JoinToken: null,
                StateVersion: 1,
                ChangedAtUtc: admittedAtUtc,
                RelayUrl: null
            ));

        await _unitOfWork.SaveChangesAsync(ct);

        return new TeleconsultAdmissionResultDto(
            appointment.Id,
            callId,
            $"call-{callId:N}",
            appointment.AdmittedAtUtc.Value,
            appointment.PaymentStatus,
            appointment.IsEmergencyOverride);
    }
}
