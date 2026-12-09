using System.Text.Json;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using MediatR;

namespace ClinicEz.Patient.Application.Features.Appointments.Commands.CancelAppointment;

public sealed record CancelAppointmentCommand(
    Guid PatientId,
    Guid AppointmentId,
    string? Reason) : IRequest<AppointmentDto>;

public sealed class CancelAppointmentCommandHandler
    : IRequestHandler<CancelAppointmentCommand, AppointmentDto>
{
    private readonly IAppointmentRepository _appointmentRepository;
    private readonly IBookingDraftRepository _bookingDraftRepository;
    private readonly IClinicRepository _clinicRepository;
    private readonly IPatientRepository _patientRepository;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IInteropPublisher? _publisher;
    private readonly TimeProvider _timeProvider;

    public CancelAppointmentCommandHandler(
        IAppointmentRepository appointmentRepository,
        IBookingDraftRepository bookingDraftRepository,
        IClinicRepository clinicRepository,
        IPatientRepository patientRepository,
        IUnitOfWork unitOfWork,
        IInteropPublisher? publisher = null,
        TimeProvider? timeProvider = null)
    {
        _appointmentRepository = appointmentRepository;
        _bookingDraftRepository = bookingDraftRepository;
        _clinicRepository = clinicRepository;
        _patientRepository = patientRepository;
        _unitOfWork = unitOfWork;
        _publisher = publisher;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<AppointmentDto> Handle(
        CancelAppointmentCommand request,
        CancellationToken cancellationToken)
    {
        _ = await _patientRepository.GetByIdAsync(request.PatientId, cancellationToken)
            ?? throw new NotFoundException($"Patient '{request.PatientId}' was not found.");

        var cancelNote = !string.IsNullOrWhiteSpace(request.Reason)
            ? $"Cancellation reason: {request.Reason.Trim()}"
            : "Cancelled by patient";

        var appt = await _appointmentRepository.GetByIdAsync(request.AppointmentId, cancellationToken);
        if (appt is not null)
        {
            if (appt.PatientId != request.PatientId)
                throw new ForbiddenException("This appointment does not belong to the requesting patient.");

            var clinic = await _clinicRepository.GetByIdAsync(appt.ClinicId, cancellationToken);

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

            if (appt.Status is AppointmentStatus.Completed or AppointmentStatus.NoShow)
                throw new ConflictException($"Cannot cancel an appointment that is already {appt.Status}.");

            var updatedNotes = appt.Notes;
            if (appt.Status != AppointmentStatus.Cancelled)
            {
                updatedNotes = string.IsNullOrWhiteSpace(appt.Notes)
                    ? cancelNote
                    : $"{appt.Notes}\n\n{cancelNote}";

                appt.Status = AppointmentStatus.Cancelled;
                appt.Notes = updatedNotes;
                appt.CachedAt = _timeProvider.GetUtcNow().UtcDateTime;

                if (clinicDto is not null)
                {
                    clinicDto = clinicDto with
                    {
                        Status = AppointmentStatus.Cancelled.ToString(),
                        Notes = updatedNotes
                    };
                    appt.RawJson = JsonSerializer.Serialize(clinicDto);
                }

                _appointmentRepository.Update(appt);

                if (_publisher is not null && clinic is not null && !string.IsNullOrWhiteSpace(clinic.TenantId))
                {
                    var linkedDraftId = clinicDto?.DraftId is { } d && d != Guid.Empty ? d : (Guid?)null;
                    _publisher.Enqueue(
                        InteropTypes.PatientAppointmentCancelled,
                        Party.ForPatient(request.PatientId.ToString()),
                        Party.ForFacility(clinic.TenantId, clinic.Id.ToString(), FacilityType.Clinic),
                        appt.Id,
                        new AppointmentCancelledEvent
                        {
                            AppointmentId = appt.Id,
                            DraftId = linkedDraftId,
                            PatientId = request.PatientId,
                            ClinicId = clinic.Id,
                            TenantId = clinic.TenantId,
                            Reason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim(),
                            CancelledAtUtc = _timeProvider.GetUtcNow().UtcDateTime
                        });
                }

                await _unitOfWork.SaveChangesAsync(cancellationToken);
            }

            ClinicEz.Patient.Domain.Entities.BookingDraft? linkedDraft = null;
            if (clinicDto?.DraftId is { } cancelDraftId && cancelDraftId != Guid.Empty)
            {
                var candidateDraft = await _bookingDraftRepository.GetByIdAsync(cancelDraftId, cancellationToken);
                if (candidateDraft is not null &&
                    candidateDraft.PatientId == request.PatientId &&
                    candidateDraft.ClinicId == appt.ClinicId)
                {
                    linkedDraft = candidateDraft;
                }
            }

            var resolvedProvider = AppointmentProviderResolver.ResolveProviderSnapshot(
                appt.ProviderId,
                appt.Status,
                clinic?.HealthcareProviders,
                clinicDto,
                linkedDraft);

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
                DraftId: clinicDto?.DraftId is { } resolvedDraftId && resolvedDraftId != Guid.Empty ? resolvedDraftId : null,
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
            ? cancelNote
            : $"{draft.Notes}\n\n{cancelNote}";

        var draftProviderSnapshot = AppointmentProviderResolver.ResolveProviderSnapshot(
            draft.ProviderId ?? Guid.Empty,
            AppointmentStatus.Pending,
            draftClinic?.HealthcareProviders,
            null,
            draft);

        if (_publisher is not null &&
            draft.Status == BookingDraftStatus.Ready &&
            draftClinic is not null &&
            !string.IsNullOrWhiteSpace(draftClinic.TenantId))
        {
            _publisher.Enqueue(
                InteropTypes.PatientAppointmentCancelled,
                Party.ForPatient(request.PatientId.ToString()),
                Party.ForFacility(draftClinic.TenantId, draftClinic.Id.ToString(), FacilityType.Clinic),
                draft.Id,
                new AppointmentCancelledEvent
                {
                    AppointmentId = Guid.Empty,
                    DraftId = draft.Id,
                    PatientId = request.PatientId,
                    ClinicId = draftClinic.Id,
                    TenantId = draftClinic.TenantId,
                    Reason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim(),
                    CancelledAtUtc = _timeProvider.GetUtcNow().UtcDateTime
                });
        }

        _bookingDraftRepository.Delete(draft);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        var prefDate = draft.PreferredDate ?? BookingScheduleValidation.GetManilaToday();
        var parsedPrefTime = BookingScheduleValidation.TryParsePreferredTime(draft.PreferredTime, out var pt)
            ? pt
            : new TimeOnly(9, 0);
        var scheduledUtc = BookingScheduleValidation.ToManilaDateTimeOffset(prefDate, parsedPrefTime).UtcDateTime;

        return new AppointmentDto(
            draft.Id,
            draft.ClinicId,
            draftClinic?.Name ?? "Clinic",
            draftProviderSnapshot,
            draft.Reason ?? "Consultation",
            scheduledUtc.ToString("O"),
            30,
            AppointmentStatus.Cancelled.ToString(),
            updatedDraftNotes,
            draft.Reason,
            null,
            DraftId: draft.Id,
            ClinicAddress: draftClinic?.Address,
            ClinicLogoUrl: draftClinic?.LogoUrl);
    }
}
