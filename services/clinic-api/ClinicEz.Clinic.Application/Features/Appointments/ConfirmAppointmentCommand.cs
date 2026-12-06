using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Appointments.Services;
using ClinicEz.Clinic.Application.Features.Settings.Services;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Appointments;

public sealed record ConfirmAppointmentCommand(
    Guid Id,
    Guid? DoctorId = null,
    DateTime? ScheduledAt = null,
    int? DurationMinutes = null,
    string? AssignmentNote = null) : IRequest<AppointmentDto>;

public sealed class ConfirmAppointmentCommandHandler : IRequestHandler<ConfirmAppointmentCommand, AppointmentDto>
{
    private readonly IRepository<Appointment> _appointmentRepo;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicContext? _clinicContext;
    private readonly IAppointmentNotificationDispatcher? _dispatcher;
    private readonly IInteropPublisher? _publisher;
    private readonly IRepository<Patient>? _patientRepo;
    private readonly ICommsEligibilityPublisher? _eligibilityPublisher;
    private readonly IPatientAppointmentPublisher? _appointmentPublisher;
    private readonly TimeProvider _timeProvider;
    private readonly IRepository<StaffMember>? _staffRepo;

    public ConfirmAppointmentCommandHandler(
        IRepository<Appointment> appointmentRepo,
        IUnitOfWork unitOfWork,
        IClinicContext? clinicContext = null,
        IAppointmentNotificationDispatcher? dispatcher = null,
        IInteropPublisher? publisher = null,
        IRepository<Patient>? patientRepo = null,
        ICommsEligibilityPublisher? eligibilityPublisher = null,
        IPatientAppointmentPublisher? appointmentPublisher = null,
        TimeProvider? timeProvider = null,
        IRepository<StaffMember>? staffRepo = null)
    {
        _appointmentRepo = appointmentRepo;
        _unitOfWork = unitOfWork;
        _clinicContext = clinicContext;
        _dispatcher = dispatcher;
        _publisher = publisher;
        _patientRepo = patientRepo;
        _eligibilityPublisher = eligibilityPublisher;
        _appointmentPublisher = appointmentPublisher;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _staffRepo = staffRepo;
    }

    public async Task<AppointmentDto> Handle(ConfirmAppointmentCommand request, CancellationToken ct)
    {
        var probe = await _appointmentRepo.Query()
            .AsNoTracking()
            .Where(a => a.Id == request.Id && !a.IsDeleted)
            .Select(a => new { a.ClinicId, a.DoctorId, a.ScheduledAt })
            .FirstOrDefaultAsync(ct);

        if (probe == null || (_clinicContext != null && _clinicContext.ClinicId != Guid.Empty && probe.ClinicId != _clinicContext.ClinicId))
        {
            throw new KeyNotFoundException($"Appointment with ID {request.Id} was not found.");
        }

        var effectiveDoctorId = request.DoctorId is { } rid && rid != Guid.Empty
            ? rid
            : probe.DoctorId;
        var effectiveScheduledAt = request.ScheduledAt ?? probe.ScheduledAt;

        if (!effectiveDoctorId.HasValue || effectiveDoctorId.Value == Guid.Empty)
        {
            return await HandleCoreAsync(request, ct);
        }

        var targetDate = DateOnly.FromDateTime(AppointmentScheduleValidation.NormalizeToUtc(effectiveScheduledAt));
        var key = ClinicConcurrencyGate.DoctorScheduleKey(probe.ClinicId, effectiveDoctorId.Value, targetDate);
        return await ClinicConcurrencyGate.ExecuteAsync(key, () => HandleCoreAsync(request, ct), ct);
    }

    private async Task<AppointmentDto> HandleCoreAsync(ConfirmAppointmentCommand request, CancellationToken ct)
    {
        var appointment = await _appointmentRepo.Query()
            .FirstOrDefaultAsync(a => a.Id == request.Id && !a.IsDeleted, ct);

        if (appointment == null || (_clinicContext != null && _clinicContext.ClinicId != Guid.Empty && appointment.ClinicId != _clinicContext.ClinicId))
        {
            throw new KeyNotFoundException($"Appointment with ID {request.Id} was not found.");
        }

        if (appointment.Status == AppointmentStatus.Confirmed)
        {
            return AppointmentDto.From(appointment);
        }

        if (appointment.Status != AppointmentStatus.Pending)
        {
            throw new ConflictException($"Only pending appointments can be confirmed (current status: '{appointment.Status}').");
        }

        Patient? patient = null;
        if (_patientRepo != null)
        {
            patient = await _patientRepo.Query(
                    p => p.Id == appointment.PatientId && p.ClinicId == appointment.ClinicId && !p.IsDeleted,
                    ignoreQueryFilters: true)
                .AsNoTracking()
                .FirstOrDefaultAsync(ct);

            if (patient != null &&
                (patient.VerificationStatus == PatientVerificationStatus.PendingVerification ||
                 patient.VerificationStatus == PatientVerificationStatus.Rejected))
            {
                throw new ConflictException(
                    $"Patient '{appointment.PatientName}' has verification status '{patient.VerificationStatus}'. Verify the patient's identity before confirming this appointment.");
            }
        }

        if (request.DoctorId is { } reqDoctorId && reqDoctorId != Guid.Empty)
        {
            if (_staffRepo != null)
            {
                var staff = await _staffRepo.Query(
                        s => s.Id == reqDoctorId && s.ClinicId == appointment.ClinicId && !s.IsDeleted && s.IsActive,
                        ignoreQueryFilters: true)
                    .AsNoTracking()
                    .FirstOrDefaultAsync(ct);

                if (staff == null)
                {
                    throw new NotFoundException($"Doctor with ID {reqDoctorId} was not found in this clinic.");
                }

                appointment.DoctorId = staff.Id;
                appointment.DoctorName = ClinicDirectorySnapshotBuilder.FormatProviderName(staff);
            }
            else
            {
                appointment.DoctorId = reqDoctorId;
            }
        }

        if (request.ScheduledAt.HasValue)
        {
            if (AppointmentScheduleValidation.IsInPast(request.ScheduledAt.Value, _timeProvider))
            {
                throw new ValidationException(
                    "Cannot confirm an appointment for a time that has already passed.",
                    new Dictionary<string, string[]>
                    {
                        ["ScheduledAt"] = ["Cannot confirm an appointment for a time that has already passed."]
                    });
            }

            var assignedDuration = request.DurationMinutes is > 0
                ? request.DurationMinutes.Value
                : (appointment.DurationMinutes > 0 ? appointment.DurationMinutes : 30);
            var assignedStartUtc = AppointmentScheduleValidation.NormalizeToUtc(request.ScheduledAt.Value);
            appointment.ScheduledAt = assignedStartUtc;
            appointment.DurationMinutes = assignedDuration;
            appointment.EndTimeUtc = assignedStartUtc.AddMinutes(assignedDuration);
            appointment.IsTimeSlotUnassigned = false;

            // Reset reminder/overdue flags for the newly confirmed time slot.
            appointment.Reminder24hSent = false;
            appointment.Reminder2hSent = false;
            appointment.Reminder24hSentAt = null;
            appointment.Reminder2hSentAt = null;
            appointment.StaffPreSlotNotifiedAt = null;
            appointment.StaffOverdueNotifiedAt = null;
        }
        else if (request.DurationMinutes is > 0 && request.DurationMinutes.Value != appointment.DurationMinutes)
        {
            var baseStartUtc = AppointmentScheduleValidation.NormalizeToUtc(appointment.ScheduledAt);
            appointment.DurationMinutes = request.DurationMinutes.Value;
            appointment.EndTimeUtc = baseStartUtc.AddMinutes(request.DurationMinutes.Value);
        }

        if (!appointment.DoctorId.HasValue || appointment.DoctorId.Value == Guid.Empty)
        {
            throw new ConflictException("Please assign an attending doctor before confirming this appointment.");
        }

        if (appointment.IsTimeSlotUnassigned)
        {
            throw new ConflictException("Please assign an appointment date and time slot before confirming this appointment.");
        }

        if (!string.IsNullOrWhiteSpace(request.AssignmentNote))
        {
            var trimmedNote = request.AssignmentNote.Trim();
            appointment.Notes = string.IsNullOrWhiteSpace(appointment.Notes)
                ? trimmedNote
                : $"{appointment.Notes}\n{trimmedNote}";
        }

        var duration = appointment.DurationMinutes > 0 ? appointment.DurationMinutes : 30;
        var startUtc = AppointmentScheduleValidation.NormalizeToUtc(appointment.ScheduledAt);
        var endUtc = appointment.EndTimeUtc != default ? appointment.EndTimeUtc : startUtc.AddMinutes(duration);

        var hasCollision = await _appointmentRepo.Query()
            .AnyAsync(a =>
                a.ClinicId == appointment.ClinicId &&
                a.DoctorId == appointment.DoctorId &&
                a.Status != AppointmentStatus.Cancelled &&
                !a.IsDeleted &&
                a.Id != appointment.Id &&
                a.ScheduledAt < endUtc &&
                startUtc < a.EndTimeUtc, ct);

        if (hasCollision)
        {
            throw new ConflictException("The selected doctor already has another appointment during this time window.");
        }

        var now = _timeProvider.GetUtcNow().UtcDateTime;
        appointment.Status = AppointmentStatus.Confirmed;
        appointment.UpdatedAt = now;
        appointment.UpdatedBy = !string.IsNullOrWhiteSpace(_clinicContext?.StaffName)
            ? _clinicContext.StaffName
            : "ClinicStaff";

        if (_dispatcher != null)
        {
            var confirmedByAssignedDoctor = _clinicContext?.StaffId is { } actorId &&
                                            actorId != Guid.Empty &&
                                            appointment.DoctorId == actorId;
            if (!confirmedByAssignedDoctor)
            {
                await _dispatcher.DispatchStaffNotificationAsync(
                    appointment,
                    AppointmentNotificationDispatcher.StaffEventConfirmed,
                    ct);
            }

            await _dispatcher.DispatchAlertAsync(appointment, AppointmentAlertKinds.Booked, ct);
        }

        if (_appointmentPublisher != null)
        {
            await _appointmentPublisher.PublishAppointmentUpdatedAsync(
                AppointmentSyncPayloadFactory.Create(appointment),
                ct);
        }

        var grantEnd = (startUtc > now ? startUtc : now).AddDays(7);
        var grantVersion = CommsEligibilityVersions.ForUpdate(now);
        if (_eligibilityPublisher != null)
        {
            await _eligibilityPublisher.EnqueueGrantAsync(
                appointment.TenantId,
                appointment.ClinicId,
                appointment.PatientId,
                "Appointment",
                appointment.Id.ToString(),
                now,
                grantEnd,
                grantVersion,
                ct: ct);
        }
        else if (_publisher != null)
        {
            var cloudPatientId = await CommsEligibilityOutboxHelper.ResolveCloudPatientIdAsync(
                _patientRepo, appointment.ClinicId, appointment.PatientId, ct);
            if (cloudPatientId.HasValue)
            {
                CommsEligibilityOutboxHelper.EnqueueGrant(
                    _publisher,
                    appointment.TenantId ?? string.Empty,
                    appointment.ClinicId,
                    cloudPatientId.Value,
                    "Appointment",
                    appointment.Id.ToString(),
                    now,
                    grantEnd,
                    grantVersion);
            }
        }

        try
        {
            await _unitOfWork.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: "23P01" })
        {
            throw new ConflictException("The selected doctor already has another appointment during this time window.", ex);
        }

        return AppointmentDto.From(
            appointment,
            patient?.DateOfBirth.HasValue,
            patient?.VerificationStatus.ToString());
    }
}
