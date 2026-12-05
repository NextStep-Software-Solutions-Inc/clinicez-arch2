using System.Globalization;
using System.Text.Json;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Appointments;
using ClinicEz.Patient.Application.Features.BookingDrafts;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using FluentValidation;
using MediatR;

namespace ClinicEz.Patient.Application.Features.Appointments.Commands.RescheduleAppointment;

public sealed record RescheduleAppointmentCommand(
    Guid PatientId,
    Guid AppointmentId,
    DateTime ScheduledAt,
    string? Reason,
    bool IsTimeSlotUnassigned = false) : IRequest<AppointmentDto>;

public sealed class RescheduleAppointmentCommandValidator : AbstractValidator<RescheduleAppointmentCommand>
{
    private readonly TimeProvider _timeProvider;

    public RescheduleAppointmentCommandValidator(TimeProvider? timeProvider = null)
    {
        _timeProvider = timeProvider ?? TimeProvider.System;

        RuleFor(x => x.ScheduledAt)
            .Cascade(CascadeMode.Stop)
            .NotEqual(default(DateTime))
            .WithMessage("Scheduled date and time is required.")
            .Must(dt => !BookingScheduleValidation.IsScheduledAtInPast(dt, _timeProvider))
            .WithMessage("Cannot reschedule an appointment to a time that has already passed.");
    }
}

public sealed class RescheduleAppointmentCommandHandler
    : IRequestHandler<RescheduleAppointmentCommand, AppointmentDto>
{
    private readonly IAppointmentRepository _appointmentRepository;
    private readonly IBookingDraftRepository _bookingDraftRepository;
    private readonly IClinicRepository _clinicRepository;
    private readonly IPatientRepository _patientRepository;
    private readonly IInteropPublisher _publisher;
    private readonly IUnitOfWork _unitOfWork;
    private readonly TimeProvider _timeProvider;
    private readonly ILiveClinicBookingGateway? _liveGateway;
    private readonly IPatientBookingQuotaService? _quotaService;

    public RescheduleAppointmentCommandHandler(
        IAppointmentRepository appointmentRepository,
        IBookingDraftRepository bookingDraftRepository,
        IClinicRepository clinicRepository,
        IPatientRepository patientRepository,
        IInteropPublisher publisher,
        IUnitOfWork unitOfWork,
        TimeProvider? timeProvider = null,
        ILiveClinicBookingGateway? liveGateway = null,
        IPatientBookingQuotaService? quotaService = null)
    {
        _appointmentRepository = appointmentRepository;
        _bookingDraftRepository = bookingDraftRepository;
        _clinicRepository = clinicRepository;
        _patientRepository = patientRepository;
        _publisher = publisher;
        _unitOfWork = unitOfWork;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _liveGateway = liveGateway;
        _quotaService = quotaService;
    }

    public async Task<AppointmentDto> Handle(
        RescheduleAppointmentCommand request,
        CancellationToken cancellationToken)
    {
        if (BookingScheduleValidation.IsScheduledAtInPast(request.ScheduledAt, _timeProvider))
        {
            const string message = "Cannot reschedule an appointment to a time that has already passed.";
            throw new ClinicEz.Shared.Exceptions.ValidationException(
                message,
                new Dictionary<string, string[]>
                {
                    [nameof(RescheduleAppointmentCommand.ScheduledAt)] = [message]
                });
        }

        var patient = await _patientRepository.GetByIdAsync(request.PatientId, cancellationToken)
            ?? throw new NotFoundException($"Patient '{request.PatientId}' was not found.");

        var scheduledUtc = BookingScheduleValidation.NormalizeToUtc(request.ScheduledAt);
        var scheduledManila = TimeZoneInfo.ConvertTimeFromUtc(
            scheduledUtc,
            BookingScheduleValidation.ResolveManilaTimeZone());
        var preferredDate = DateOnly.FromDateTime(scheduledManila);
        var preferredTime = scheduledManila.ToString("HH:mm", CultureInfo.InvariantCulture);

        var rescheduleNote = !string.IsNullOrWhiteSpace(request.Reason)
            ? $"Reschedule request: {request.Reason.Trim()}"
            : "Reschedule requested by patient";

        var appt = await _appointmentRepository.GetByIdAsync(request.AppointmentId, cancellationToken);
        if (appt is not null)
        {
            if (appt.PatientId != request.PatientId)
                throw new ForbiddenException("This appointment does not belong to the requesting patient.");

            if (appt.Status is AppointmentStatus.Cancelled or AppointmentStatus.Completed or AppointmentStatus.NoShow)
                throw new ConflictException($"Cannot reschedule an appointment with status '{appt.Status}'.");

            var clinic = await _clinicRepository.GetByIdAsync(appt.ClinicId, cancellationToken);

            var updatedNotes = string.IsNullOrWhiteSpace(appt.Notes)
                ? rescheduleNote
                : $"{appt.Notes}\n\n{rescheduleNote}";

            ClinicAppointmentSnapshotDto? clinicDto = null;
            if (!string.IsNullOrWhiteSpace(appt.RawJson))
            {
                try
                {
                    clinicDto = JsonSerializer.Deserialize<ClinicAppointmentSnapshotDto>(
                        appt.RawJson,
                        new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
                }
                catch
                {
                    // Ignore malformed rawJson
                }
            }

            ClinicEz.Patient.Domain.Entities.BookingDraft? linkedDraft = null;
            if (clinicDto?.DraftId is { } existingDraftId && existingDraftId != Guid.Empty)
            {
                var candidateDraft = await _bookingDraftRepository.GetByIdAsync(existingDraftId, cancellationToken);
                if (candidateDraft is not null &&
                    candidateDraft.PatientId == request.PatientId &&
                    candidateDraft.ClinicId == appt.ClinicId)
                {
                    linkedDraft = candidateDraft;
                }
            }

            var resolvedProvider = AppointmentProviderResolver.ResolveProviderSnapshot(
                appt.ProviderId,
                AppointmentStatus.Pending,
                clinic?.HealthcareProviders,
                clinicDto,
                linkedDraft);
            var matchedClinicProvider = AppointmentProviderResolver.FindClinicProvider(
                clinic?.HealthcareProviders,
                appt.ProviderId,
                clinicDto,
                linkedDraft);

            var normalizedApptType = BookingRequestHelper.NormalizeAppointmentType(
                clinicDto?.AppointmentType,
                appt.Notes,
                appt.Subject ?? appt.ServiceType);
            var isTeleconsult =
                clinicDto?.IsTeleconsult == true ||
                string.Equals(normalizedApptType, "Teleconsult", StringComparison.OrdinalIgnoreCase);
            var effectiveTimeSlotUnassigned = request.IsTimeSlotUnassigned;
            var effectivePreferredTime = effectiveTimeSlotUnassigned ? null : preferredTime;

            if (clinic is not null)
            {
                if (!clinic.SupportsAppointments)
                    throw new ConflictException("Online booking is currently paused for this clinic.");

                var validationProviderId = resolvedProvider.Id != Guid.Empty
                    ? resolvedProvider.Id
                    : (appt.ProviderId != Guid.Empty ? appt.ProviderId : (Guid?)null);

                await BookingRequestHelper.ValidateLiveAndQuotaAsync(
                    _liveGateway,
                    _quotaService,
                    clinic,
                    request.PatientId,
                    validationProviderId,
                    preferredDate,
                    effectivePreferredTime,
                    normalizedApptType,
                    excludeDraftId: linkedDraft?.Id,
                    cancellationToken,
                    rescheduledAppointmentId: appt.Id);
            }

            appt.ScheduledAt = scheduledUtc;
            appt.Status = AppointmentStatus.Pending;
            appt.Notes = updatedNotes;
            appt.CachedAt = _timeProvider.GetUtcNow().UtcDateTime;

            if (clinicDto is not null)
            {
                clinicDto = clinicDto with
                {
                    ScheduledAt = scheduledUtc.ToString("O"),
                    Status = AppointmentStatus.Pending.ToString(),
                    Notes = updatedNotes,
                    IsTimeSlotUnassigned = effectiveTimeSlotUnassigned
                };
                appt.RawJson = JsonSerializer.Serialize(clinicDto);
            }

            _appointmentRepository.Update(appt);

            if (clinic is not null && !string.IsNullOrWhiteSpace(clinic.TenantId))
            {
                var draftId = clinicDto?.DraftId is { } d && d != Guid.Empty ? d : appt.Id;
                _publisher.Enqueue(
                    InteropTypes.PatientAppointmentBooked,
                    Party.ForPatient(request.PatientId.ToString()),
                    Party.ForFacility(clinic.TenantId, clinic.Id.ToString(), FacilityType.Clinic),
                    draftId,
                    new AppointmentBookedEvent
                    {
                        DraftId = draftId,
                        RescheduledAppointmentId = appt.Id,
                        PatientId = request.PatientId,
                        ClinicId = clinic.Id,
                        ProviderId = resolvedProvider.Id != Guid.Empty ? resolvedProvider.Id : null,
                        ProviderName = AppointmentProviderResolver.FirstConcreteProviderName(resolvedProvider.Name),
                        CanonicalProviderId = matchedClinicProvider?.PractitionerId,
                        TenantId = clinic.TenantId,
                        PreferredDate = preferredDate,
                        PreferredTime = effectivePreferredTime,
                        AppointmentType = normalizedApptType,
                        Reason = appt.Subject ?? clinicDto?.Subject ?? "Consultation",
                        ChiefComplaint = appt.ChiefComplaint ?? clinicDto?.ChiefComplaint,
                        Notes = updatedNotes,
                        CreatedAt = _timeProvider.GetUtcNow().UtcDateTime,
                        PatientFirstName = patient.FirstName,
                        PatientMiddleName = patient.MiddleName,
                        PatientLastName = patient.LastName,
                        PatientSuffix = patient.Suffix,
                        ContactNumber = patient.Mobile
                    });
            }

            await _unitOfWork.SaveChangesAsync(cancellationToken);

            return new AppointmentDto(
                appt.Id,
                appt.ClinicId,
                clinic?.Name ?? clinicDto?.ClinicName ?? "Clinic",
                resolvedProvider,
                appt.ServiceType ?? clinicDto?.ServiceType,
                appt.ScheduledAt.ToString("O"),
                appt.DurationMinutes,
                appt.Status.ToString(),
                appt.Notes,
                appt.Subject ?? clinicDto?.Subject,
                appt.ChiefComplaint ?? clinicDto?.ChiefComplaint,
                clinicDto?.ClinicalAssessment,
                clinicDto?.DoctorPlan,
                clinicDto?.PrescriptionsSummary,
                clinicDto?.PrescriptionPublicVerificationUrl,
                clinicDto?.AppointmentType ?? (isTeleconsult ? "Teleconsult" : "InPerson"),
                isTeleconsult,
                clinicDto?.CallId,
                clinicDto?.PaymentPolicy,
                clinicDto?.PaymentStatus,
                DraftId: clinicDto?.DraftId is { } d2 && d2 != Guid.Empty ? d2 : null,
                IsTimeSlotUnassigned: effectiveTimeSlotUnassigned,
                ClinicAddress: clinic?.Address,
                ClinicLogoUrl: clinic?.LogoUrl,
                CheckedInAt: appt.CheckedInAt?.ToString("O"));
        }

        var draft = await _bookingDraftRepository.GetByIdAsync(request.AppointmentId, cancellationToken)
            ?? throw new NotFoundException($"Appointment '{request.AppointmentId}' was not found.");

        if (draft.PatientId != request.PatientId)
            throw new ForbiddenException("This booking draft does not belong to the requesting patient.");

        var draftClinic = await _clinicRepository.GetByIdAsync(draft.ClinicId, cancellationToken);
        var updatedDraftNotes = string.IsNullOrWhiteSpace(draft.Notes)
            ? rescheduleNote
            : $"{draft.Notes}\n\n{rescheduleNote}";

        var draftProviderSnapshot = AppointmentProviderResolver.ResolveProviderSnapshot(
            draft.ProviderId ?? Guid.Empty,
            AppointmentStatus.Pending,
            draftClinic?.HealthcareProviders,
            null,
            draft);
        var matchedDraftProvider = AppointmentProviderResolver.FindClinicProvider(
            draftClinic?.HealthcareProviders,
            draft.ProviderId ?? Guid.Empty,
            null,
            draft);

        var normalizedDraftType = BookingRequestHelper.NormalizeAppointmentType(
            draft.AppointmentType,
            draft.Notes,
            draft.Reason);
        var isDraftTeleconsult = string.Equals(normalizedDraftType, "Teleconsult", StringComparison.OrdinalIgnoreCase);
        var effectiveDraftUnassigned = request.IsTimeSlotUnassigned;
        var effectiveDraftPreferredTime = effectiveDraftUnassigned ? null : preferredTime;

        if (draft.Status == BookingDraftStatus.Ready && draftClinic is not null)
        {
            if (!draftClinic.SupportsAppointments)
                throw new ConflictException("Online booking is currently paused for this clinic.");

            await BookingRequestHelper.ValidateLiveAndQuotaAsync(
                _liveGateway,
                _quotaService,
                draftClinic,
                request.PatientId,
                draftProviderSnapshot.Id != Guid.Empty ? draftProviderSnapshot.Id : draft.ProviderId,
                preferredDate,
                effectiveDraftPreferredTime,
                normalizedDraftType,
                excludeDraftId: draft.Id,
                cancellationToken,
                rescheduledAppointmentId: draft.Id);
        }

        draft.PreferredDate = preferredDate;
        draft.PreferredTime = effectiveDraftPreferredTime;
        draft.Notes = updatedDraftNotes;
        _bookingDraftRepository.Update(draft);

        if (draft.Status == BookingDraftStatus.Ready && draftClinic is not null && !string.IsNullOrWhiteSpace(draftClinic.TenantId))
        {
            _publisher.Enqueue(
                InteropTypes.PatientAppointmentBooked,
                Party.ForPatient(request.PatientId.ToString()),
                Party.ForFacility(draftClinic.TenantId, draftClinic.Id.ToString(), FacilityType.Clinic),
                draft.Id,
                new AppointmentBookedEvent
                {
                    DraftId = draft.Id,
                    RescheduledAppointmentId = draft.Id,
                    PatientId = request.PatientId,
                    ClinicId = draftClinic.Id,
                    ProviderId = draftProviderSnapshot.Id != Guid.Empty ? draftProviderSnapshot.Id : draft.ProviderId,
                    ProviderName = AppointmentProviderResolver.FirstConcreteProviderName(draftProviderSnapshot.Name),
                    CanonicalProviderId = matchedDraftProvider?.PractitionerId,
                    TenantId = draftClinic.TenantId,
                    PreferredDate = draft.PreferredDate,
                    PreferredTime = draft.PreferredTime,
                    AppointmentType = normalizedDraftType,
                    Reason = draft.Reason ?? "Consultation",
                    ChiefComplaint = draft.ChiefComplaint,
                    Notes = updatedDraftNotes,
                    ShareFieldsJson = draft.ShareFieldsJson,
                    AttachedFileIdsJson = draft.AttachedFileIdsJson,
                    CreatedAt = _timeProvider.GetUtcNow().UtcDateTime,
                    PatientFirstName = patient.FirstName,
                    PatientMiddleName = patient.MiddleName,
                    PatientLastName = patient.LastName,
                    PatientSuffix = patient.Suffix,
                    ContactNumber = patient.Mobile
                });
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return new AppointmentDto(
            draft.Id,
            draft.ClinicId,
            draftClinic?.Name ?? "Clinic",
            draftProviderSnapshot,
            draft.Reason ?? "Consultation",
            scheduledUtc.ToString("O"),
            30,
            AppointmentStatus.Pending.ToString(),
            updatedDraftNotes,
            draft.Reason,
            null,
            AppointmentType: normalizedDraftType,
            IsTeleconsult: isDraftTeleconsult,
            DraftId: draft.Id,
            IsTimeSlotUnassigned: effectiveDraftUnassigned,
            ClinicAddress: draftClinic?.Address,
            ClinicLogoUrl: draftClinic?.LogoUrl);
    }
}
