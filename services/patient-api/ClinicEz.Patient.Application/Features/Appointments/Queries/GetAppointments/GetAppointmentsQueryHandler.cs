using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interoperability;
using MediatR;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Interfaces;

namespace ClinicEz.Patient.Application.Features.Appointments.Queries.GetAppointments;

public sealed class GetAppointmentsQueryHandler
    : IRequestHandler<GetAppointmentsQuery, AppointmentsResponse>
{
    private readonly IPatientRepository _patientRepository;
    private readonly IAppointmentRepository _appointmentRepository;
    private readonly IClinicRepository _clinicRepository;
    private readonly IBookingDraftRepository? _bookingDraftRepository;

    public GetAppointmentsQueryHandler(
        IPatientRepository patientRepository,
        IAppointmentRepository appointmentRepository,
        IClinicRepository clinicRepository,
        IBookingDraftRepository? bookingDraftRepository = null)
    {
        _patientRepository = patientRepository;
        _appointmentRepository = appointmentRepository;
        _clinicRepository = clinicRepository;
        _bookingDraftRepository = bookingDraftRepository;
    }

    public async Task<AppointmentsResponse> Handle(
        GetAppointmentsQuery request,
        CancellationToken cancellationToken)
    {
        var patient = await _patientRepository.GetByIdAsync(request.PatientId, cancellationToken)
            ?? throw new NotFoundException($"Patient '{request.PatientId}' was not found.");

        var appointments = await _appointmentRepository.GetByPatientAsync(patient.Id, cancellationToken);
        
        var uniqueClinicIds = appointments.Select(a => a.ClinicId).Distinct().ToList();
        var clinics = await _clinicRepository.GetByIdsAsync(uniqueClinicIds, cancellationToken);
        var clinicsDict = clinics.ToDictionary(c => c.Id);

        var snapshots = appointments
            .Select(a => AppointmentProviderResolver.TryDeserializeSnapshot(a.RawJson))
            .ToList();

        Dictionary<Guid, BookingDraft>? draftsById = null;
        if (_bookingDraftRepository is not null &&
            appointments.Where((a, i) =>
                snapshots[i]?.DraftId is { } d &&
                d != Guid.Empty &&
                (a.ProviderId == Guid.Empty ||
                 AppointmentProviderResolver.IsGenericOrBlankProviderName(snapshots[i]?.Provider?.Name)))
            .Any())
        {
            var patientDrafts = await _bookingDraftRepository.GetByPatientAsync(patient.Id, null, cancellationToken);
            draftsById = patientDrafts.ToDictionary(d => d.Id);
        }

        var dtos = new List<AppointmentDto>(appointments.Count);

        for (var i = 0; i < appointments.Count; i++)
        {
            var appt = appointments[i];
            var clinicDto = snapshots[i];
            clinicsDict.TryGetValue(appt.ClinicId, out var clinic);

            BookingDraft? linkedDraft = null;
            if (draftsById is not null &&
                clinicDto?.DraftId is { } draftId &&
                draftsById.TryGetValue(draftId, out var candidateDraft) &&
                candidateDraft.PatientId == appt.PatientId &&
                candidateDraft.ClinicId == appt.ClinicId)
            {
                linkedDraft = candidateDraft;
            }

            var resolvedProvider = AppointmentProviderResolver.ResolveProviderSnapshot(
                appt.ProviderId,
                appt.Status,
                clinic?.HealthcareProviders,
                clinicDto,
                linkedDraft);

            var effectiveServiceType = appt.ServiceType ?? clinicDto?.ServiceType;
            var isTeleconsult =
                clinicDto?.IsTeleconsult == true ||
                string.Equals(clinicDto?.AppointmentType, "Teleconsult", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(effectiveServiceType, "Teleconsult", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(effectiveServiceType, "Teleconsultation", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(effectiveServiceType, "virtual", StringComparison.OrdinalIgnoreCase);

            dtos.Add(new AppointmentDto(
                appt.Id,
                appt.ClinicId,
                clinic?.Name ?? clinicDto?.ClinicName ?? "Unknown Clinic",
                resolvedProvider,
                effectiveServiceType,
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
                clinicDto?.DraftId is { } snapshotDraftId && snapshotDraftId != Guid.Empty ? snapshotDraftId : null,
                clinicDto?.IsTimeSlotUnassigned == true,
                ClinicAddress: clinic?.Address,
                ClinicLogoUrl: clinic?.LogoUrl,
                CheckedInAt: appt.CheckedInAt?.ToString("O")
            ));
        }

        return new AppointmentsResponse(dtos, dtos.Count);
    }
}
