using System;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Workspace;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Application.Features.Appointments.Services;

public sealed class AppointmentNotificationDispatcher : IAppointmentNotificationDispatcher
{
    public const string StaffEventPreSlot = "pre_slot";
    public const string StaffEventOverdue = "overdue";
    public const string StaffEventConfirmed = "confirmed";
    public const string MorningDigestSourceType = "AppointmentMorningDigest";
    private const string AppointmentConfirmedSourceType = "AppointmentConfirmed";

    private readonly IRepository<Patient> _patientRepository;
    private readonly IRepository<FacilitySettings> _settingsRepository;
    private readonly IRepository<StaffNotification> _staffNotificationRepository;
    private readonly IInteropPublisher _publisher;
    private readonly ILogger<AppointmentNotificationDispatcher> _logger;
    private readonly IWorkspaceProfileProvider? _workspaceProfiles;
    private readonly IRepository<StaffMember>? _staffMemberRepository;

    public AppointmentNotificationDispatcher(
        IRepository<Patient> patientRepository,
        IRepository<FacilitySettings> settingsRepository,
        IRepository<StaffNotification> staffNotificationRepository,
        IInteropPublisher publisher,
        ILogger<AppointmentNotificationDispatcher> logger,
        IWorkspaceProfileProvider? workspaceProfiles = null,
        IRepository<StaffMember>? staffMemberRepository = null)
    {
        _patientRepository = patientRepository;
        _settingsRepository = settingsRepository;
        _staffNotificationRepository = staffNotificationRepository;
        _publisher = publisher;
        _logger = logger;
        _workspaceProfiles = workspaceProfiles;
        _staffMemberRepository = staffMemberRepository;
    }

    public static string BuildMorningDigestSourceId(Guid clinicId, Guid doctorId, DateOnly localDate) =>
        $"{clinicId}:{doctorId}:{localDate:yyyy-MM-dd}";

    public async Task DispatchAlertAsync(Appointment appointment, string alertKind, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(appointment);

        var syncPatientId = await _patientRepository.Query(
                p => p.Id == appointment.PatientId && p.ClinicId == appointment.ClinicId,
                ignoreQueryFilters: true)
            .Select(p => p.CloudPatientId)
            .FirstOrDefaultAsync(ct);

        if (!syncPatientId.HasValue || syncPatientId.Value == Guid.Empty)
        {
            _logger.LogInformation(
                "Appointment {AppointmentId} patient {PatientId} is not linked to mobile app account (CloudPatientId is null). Skipping push notification.",
                appointment.Id, appointment.PatientId);
            return;
        }

        var settings = await _settingsRepository.Query(
                s => s.ClinicId == appointment.ClinicId,
                ignoreQueryFilters: true)
            .FirstOrDefaultAsync(ct);

        var tenantId = appointment.TenantId ?? settings?.TenantId ?? "clinic";
        var workspaceProfile = (_workspaceProfiles != null && !string.IsNullOrWhiteSpace(tenantId))
            ? await _workspaceProfiles.GetAsync(tenantId, ct)
            : null;
        var tzId = ClinicTimeZoneResolver.ResolveEffectiveTimeZoneId(settings, workspaceProfile);
        var tz = ClinicTimeZoneResolver.ResolveTimeZone(tzId);
        var scheduledUtc = appointment.ScheduledAt.Kind switch
        {
            DateTimeKind.Utc => appointment.ScheduledAt,
            DateTimeKind.Local => appointment.ScheduledAt.ToUniversalTime(),
            _ => DateTime.SpecifyKind(appointment.ScheduledAt, DateTimeKind.Utc)
        };
        var scheduledLocal = TimeZoneInfo.ConvertTimeFromUtc(scheduledUtc, tz);

        var clinicName = !string.IsNullOrWhiteSpace(settings?.ClinicName) ? settings.ClinicName.Trim() : "Clinic";
        var message = FormatAlertMessage(appointment, alertKind, clinicName, scheduledLocal);

        var payload = new PatientAppointmentAlertPayload(
            AppointmentId: appointment.Id,
            ClinicId: appointment.ClinicId,
            ClinicName: clinicName,
            DoctorId: appointment.DoctorId,
            DoctorName: appointment.DoctorName,
            ServiceType: appointment.ServiceType,
            ScheduledAtUtc: scheduledUtc,
            DurationMinutes: appointment.DurationMinutes > 0 ? appointment.DurationMinutes : 30,
            AlertKind: alertKind,
            Message: message,
            TimestampUtc: DateTime.UtcNow);

        var from = Party.ForFacility(appointment.TenantId ?? "clinic", appointment.ClinicId.ToString(), FacilityType.Clinic);
        var to = Party.ForPatient(syncPatientId.Value.ToString());

        _publisher.Enqueue(InteropTypes.PatientAppointmentAlert, from, to, appointment.Id, payload);

        _logger.LogInformation(
            "Enqueued {AlertKind} alert for appointment {AppointmentId} to patient {CloudPatientId}.",
            alertKind, appointment.Id, syncPatientId.Value);
    }

    public async Task DispatchStaffNotificationAsync(Appointment appointment, string eventType, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(appointment);

        var settings = await _settingsRepository.Query(
                s => s.ClinicId == appointment.ClinicId,
                ignoreQueryFilters: true)
            .FirstOrDefaultAsync(ct);

        if (settings != null && !settings.EnableStaffAppointmentNotifications)
        {
            _logger.LogInformation(
                "Staff appointment notifications disabled for clinic {ClinicId}. Suppressing staff notification for appointment {AppointmentId}.",
                appointment.ClinicId, appointment.Id);
            return;
        }

        if (settings != null &&
            string.Equals(eventType, StaffEventPreSlot, StringComparison.OrdinalIgnoreCase) &&
            !settings.EnableStaffPreSlotReminders)
        {
            return;
        }

        if (settings != null &&
            string.Equals(eventType, StaffEventOverdue, StringComparison.OrdinalIgnoreCase) &&
            !settings.EnableStaffOverdueAlerts)
        {
            return;
        }

        var hasAssignedDoctor = appointment.DoctorId.HasValue && appointment.DoctorId.Value != Guid.Empty;
        var isBookedEvent = IsEventKind(eventType, "booked", AppointmentAlertKinds.Booked);
        var isConfirmedEvent = string.Equals(eventType, StaffEventConfirmed, StringComparison.OrdinalIgnoreCase);
        var isRescheduledEvent = IsEventKind(eventType, "rescheduled", AppointmentAlertKinds.Rescheduled);
        var isCancelledEvent = IsEventKind(eventType, "cancelled", AppointmentAlertKinds.Cancelled);
        var isLifecycleEvent = isBookedEvent || isRescheduledEvent || isCancelledEvent;

        if (!isLifecycleEvent && !hasAssignedDoctor)
        {
            _logger.LogDebug(
                "Appointment {AppointmentId} has no assigned doctor for {EventType}. Skipping staff notification.",
                appointment.Id, eventType);
            return;
        }

        var tenantId = appointment.TenantId ?? settings?.TenantId ?? "clinic";
        var scheduledLocal = await ResolveScheduledLocalAsync(appointment, settings, tenantId, ct);
        var urgency = ResolveStaffNotificationUrgency(eventType);

        if (isConfirmedEvent)
        {
            var doctorId = appointment.DoctorId!.Value;
            var sourceId = appointment.Id.ToString();
            var alreadyConfirmedNotified = await _staffNotificationRepository.Query(
                    n => n.ClinicId == appointment.ClinicId &&
                         !n.IsDeleted &&
                         n.RecipientStaffId == doctorId &&
                         n.SourceType == AppointmentConfirmedSourceType &&
                         n.SourceId == sourceId,
                    ignoreQueryFilters: true)
                .AnyAsync(ct);

            if (alreadyConfirmedNotified)
            {
                return;
            }

            var datePart = scheduledLocal.ToString("MMM dd, yyyy 'at' h:mm tt", CultureInfo.InvariantCulture);
            await AddStaffNotificationAsync(
                tenantId,
                appointment,
                scheduledLocal,
                doctorId,
                "Doctor",
                $"Appointment Confirmed: {appointment.PatientName}",
                $"Confirmed appointment with {appointment.PatientName} for {datePart} has been added to your schedule.",
                NotificationUrgency.Routine,
                AppointmentConfirmedSourceType,
                ct);
            return;
        }

        if (!isLifecycleEvent)
        {
            // pre_slot, overdue, or other doctor-specific reminders stay targeted to the assigned doctor.
            await AddStaffNotificationAsync(
                tenantId,
                appointment,
                scheduledLocal,
                appointment.DoctorId!.Value,
                "Doctor",
                ResolveStaffNotificationTitle(appointment, eventType),
                ResolveStaffNotificationBody(appointment, eventType, scheduledLocal),
                urgency,
                "Appointment",
                ct);
            return;
        }

        var activeStaff = _staffMemberRepository != null
            ? await _staffMemberRepository.Query(
                    s => s.ClinicId == appointment.ClinicId && !s.IsDeleted && s.IsActive,
                    ignoreQueryFilters: true)
                .Select(s => new { s.Id, s.Role })
                .ToListAsync(ct)
            : [];

        var hasReceptionist = activeStaff.Any(s => s.Role == StaffRole.Receptionist);
        var hasNurse = activeStaff.Any(s => s.Role == StaffRole.Nurse);
        var hasAdmin = activeStaff.Any(s => s.Role == StaffRole.Admin);
        var hasTriageStaff = hasReceptionist || hasNurse;
        var hasDistinctAdmin = activeStaff.Any(s =>
            s.Role == StaffRole.Admin && (!hasAssignedDoctor || s.Id != appointment.DoctorId!.Value));

        if (isBookedEvent)
        {
            if (hasTriageStaff && appointment.Status == AppointmentStatus.Pending)
            {
                var (triageTitle, triageBody) = ResolvePendingTriageCopy(appointment, hasAssignedDoctor, scheduledLocal);
                await EmitRoleBroadcastsAsync(
                    tenantId,
                    appointment,
                    scheduledLocal,
                    triageTitle,
                    triageBody,
                    urgency,
                    hasReceptionist,
                    hasNurse,
                    hasAdmin,
                    ct);
                return;
            }

            if (hasAssignedDoctor)
            {
                var docTitle = ResolveStaffNotificationTitle(appointment, eventType);
                var docBody = ResolveStaffNotificationBody(appointment, eventType, scheduledLocal);
                await AddStaffNotificationAsync(
                    tenantId,
                    appointment,
                    scheduledLocal,
                    appointment.DoctorId!.Value,
                    "Doctor",
                    docTitle,
                    docBody,
                    urgency,
                    "Appointment",
                    ct);

                if (hasDistinctAdmin)
                {
                    await AddStaffNotificationAsync(
                        tenantId,
                        appointment,
                        scheduledLocal,
                        null,
                        "Admin",
                        docTitle,
                        docBody,
                        urgency,
                        "Appointment",
                        ct);
                }

                return;
            }

            // Unassigned booking in a clinic without Receptionist/Nurse (or without staff repo injected):
            var (unassignedTitle, unassignedBody) = ResolvePendingTriageCopy(appointment, hasAssignedDoctor: false, scheduledLocal);
            if (hasAdmin)
            {
                await AddStaffNotificationAsync(
                    tenantId, appointment, scheduledLocal, null, "Admin",
                    unassignedTitle, unassignedBody, urgency, "Appointment", ct);
            }
            else if (_staffMemberRepository != null && activeStaff.Count > 0)
            {
                await AddStaffNotificationAsync(
                    tenantId, appointment, scheduledLocal, null, null,
                    unassignedTitle, unassignedBody, urgency, "Appointment", ct);
            }
            else if (_staffMemberRepository == null)
            {
                await AddStaffNotificationAsync(
                    tenantId, appointment, scheduledLocal, null, "Receptionist",
                    unassignedTitle, unassignedBody, urgency, "Appointment", ct);
                await AddStaffNotificationAsync(
                    tenantId, appointment, scheduledLocal, null, "Admin",
                    unassignedTitle, unassignedBody, urgency, "Appointment", ct);
            }

            return;
        }

        // Rescheduled / Cancelled lifecycle events
        var title = ResolveStaffNotificationTitle(appointment, eventType);
        var body = ResolveStaffNotificationBody(appointment, eventType, scheduledLocal);

        if (hasAssignedDoctor && (!hasTriageStaff || appointment.Status != AppointmentStatus.Pending))
        {
            await AddStaffNotificationAsync(
                tenantId,
                appointment,
                scheduledLocal,
                appointment.DoctorId!.Value,
                "Doctor",
                title,
                body,
                urgency,
                "Appointment",
                ct);
        }

        if (hasTriageStaff)
        {
            await EmitRoleBroadcastsAsync(
                tenantId,
                appointment,
                scheduledLocal,
                title,
                body,
                urgency,
                hasReceptionist,
                hasNurse,
                hasAdmin,
                ct);
        }
        else if (hasDistinctAdmin)
        {
            await AddStaffNotificationAsync(
                tenantId,
                appointment,
                scheduledLocal,
                null,
                "Admin",
                title,
                body,
                urgency,
                "Appointment",
                ct);
        }
    }

    private async Task<DateTime> ResolveScheduledLocalAsync(
        Appointment appointment,
        FacilitySettings? settings,
        string tenantId,
        CancellationToken ct)
    {
        var workspaceProfile = (_workspaceProfiles != null && !string.IsNullOrWhiteSpace(tenantId))
            ? await _workspaceProfiles.GetAsync(tenantId, ct)
            : null;
        var tzId = ClinicTimeZoneResolver.ResolveEffectiveTimeZoneId(settings, workspaceProfile);
        var tz = ClinicTimeZoneResolver.ResolveTimeZone(tzId);
        var scheduledUtc = appointment.ScheduledAt.Kind switch
        {
            DateTimeKind.Utc => appointment.ScheduledAt,
            DateTimeKind.Local => appointment.ScheduledAt.ToUniversalTime(),
            _ => DateTime.SpecifyKind(appointment.ScheduledAt, DateTimeKind.Utc)
        };
        return TimeZoneInfo.ConvertTimeFromUtc(scheduledUtc, tz);
    }

    private async Task EmitRoleBroadcastsAsync(
        string tenantId,
        Appointment appointment,
        DateTime scheduledLocal,
        string title,
        string body,
        NotificationUrgency urgency,
        bool includeReceptionist,
        bool includeNurse,
        bool includeAdmin,
        CancellationToken ct)
    {
        if (includeReceptionist)
        {
            await AddStaffNotificationAsync(
                tenantId, appointment, scheduledLocal, null, "Receptionist", title, body, urgency, "Appointment", ct);
        }

        if (includeNurse)
        {
            await AddStaffNotificationAsync(
                tenantId, appointment, scheduledLocal, null, "Nurse", title, body, urgency, "Appointment", ct);
        }

        if (includeAdmin)
        {
            await AddStaffNotificationAsync(
                tenantId, appointment, scheduledLocal, null, "Admin", title, body, urgency, "Appointment", ct);
        }
    }

    private async Task AddStaffNotificationAsync(
        string tenantId,
        Appointment appointment,
        DateTime scheduledLocal,
        Guid? recipientStaffId,
        string? recipientRole,
        string title,
        string body,
        NotificationUrgency urgency,
        string sourceType,
        CancellationToken ct)
    {
        var staffNotification = new StaffNotification
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = appointment.ClinicId,
            RecipientStaffId = recipientStaffId,
            RecipientRole = recipientRole,
            Title = title,
            Body = body,
            Category = StaffNotificationCategory.Appointment,
            Urgency = urgency,
            ActionRoute = "Appointments",
            ActionParamsJson = $"{{\"appointmentId\":\"{appointment.Id}\",\"date\":\"{scheduledLocal:yyyy-MM-dd}\"}}",
            SourceType = sourceType,
            SourceId = appointment.Id.ToString(),
            IsRead = false,
            CreatedAt = DateTime.UtcNow
        };

        await _staffNotificationRepository.AddAsync(staffNotification, ct);

        _logger.LogInformation(
            "Created staff notification {NotificationId} for appointment {AppointmentId} (Role: {Role}, StaffId: {StaffId}, SourceType: {SourceType}).",
            staffNotification.Id, appointment.Id, recipientRole ?? "All", recipientStaffId, sourceType);
    }

    private static (string Title, string Body) ResolvePendingTriageCopy(
        Appointment appointment,
        bool hasAssignedDoctor,
        DateTime scheduledLocal)
    {
        if (!hasAssignedDoctor || appointment.IsTimeSlotUnassigned)
        {
            var dateOnlyPart = scheduledLocal.ToString("MMM dd, yyyy", CultureInfo.InvariantCulture);
            return (
                $"New Unassigned Appointment: {appointment.PatientName}",
                $"Appointment request for {appointment.PatientName} on {dateOnlyPart} needs doctor and time slot assignment.");
        }

        var doctorPart = string.IsNullOrWhiteSpace(appointment.DoctorName)
            ? string.Empty
            : appointment.DoctorName.Trim().StartsWith("Dr.", StringComparison.OrdinalIgnoreCase)
                ? $" with {appointment.DoctorName.Trim()}"
                : $" with Dr. {appointment.DoctorName.Trim()}";
        var datePart = scheduledLocal.ToString("MMM dd, yyyy 'at' h:mm tt", CultureInfo.InvariantCulture);

        return (
            $"New Appointment Request: {appointment.PatientName}",
            $"Appointment request for {appointment.PatientName}{doctorPart} for {datePart} awaits clinic confirmation.");
    }

    private static bool IsEventKind(string eventType, string primary, string secondary) =>
        string.Equals(eventType, primary, StringComparison.OrdinalIgnoreCase) ||
        string.Equals(eventType, secondary, StringComparison.OrdinalIgnoreCase);

    public async Task DispatchStaffMorningDigestAsync(
        Guid clinicId,
        string? tenantId,
        Guid doctorId,
        DateOnly localDate,
        int totalAppointments,
        int teleconsultCount,
        int pendingConfirmationCount,
        CancellationToken ct = default)
    {
        if (doctorId == Guid.Empty || totalAppointments <= 0)
        {
            return;
        }

        var settings = await _settingsRepository.Query(
                s => s.ClinicId == clinicId,
                ignoreQueryFilters: true)
            .FirstOrDefaultAsync(ct);

        if (settings != null && (!settings.EnableStaffAppointmentNotifications || !settings.EnableStaffMorningDigest))
        {
            return;
        }

        var sourceId = BuildMorningDigestSourceId(clinicId, doctorId, localDate);
        var alreadyExists = await _staffNotificationRepository.Query(
                n => n.ClinicId == clinicId &&
                     !n.IsDeleted &&
                     n.SourceType == MorningDigestSourceType &&
                     n.SourceId == sourceId,
                ignoreQueryFilters: true)
            .AnyAsync(ct);

        if (alreadyExists)
        {
            return;
        }

        var dateLabel = localDate.ToString("MMM dd", CultureInfo.InvariantCulture);
        var apptWord = totalAppointments == 1 ? "Appointment" : "Appointments";
        var apptLower = totalAppointments == 1 ? "appointment" : "appointments";
        var teleWord = teleconsultCount == 1 ? "teleconsult" : "teleconsults";
        var pendingWord = pendingConfirmationCount == 1 ? "pending confirmation" : "pending confirmations";

        var staffNotification = new StaffNotification
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId ?? settings?.TenantId ?? "clinic",
            ClinicId = clinicId,
            RecipientStaffId = doctorId,
            RecipientRole = "Doctor",
            Title = $"Today's Schedule ({dateLabel}): {totalAppointments} {apptWord}",
            Body = $"You have {totalAppointments} scheduled {apptLower} today ({teleconsultCount} {teleWord}, {pendingConfirmationCount} {pendingWord}).",
            Category = StaffNotificationCategory.Appointment,
            Urgency = NotificationUrgency.Routine,
            ActionRoute = "Appointments",
            ActionParamsJson = $"{{\"date\":\"{localDate:yyyy-MM-dd}\",\"view\":\"day\"}}",
            SourceType = MorningDigestSourceType,
            SourceId = sourceId,
            IsRead = false,
            CreatedAt = DateTime.UtcNow
        };

        await _staffNotificationRepository.AddAsync(staffNotification, ct);

        _logger.LogInformation(
            "Created morning digest notification {NotificationId} for doctor {DoctorId} on {LocalDate} ({Total} appointments).",
            staffNotification.Id, doctorId, localDate, totalAppointments);
    }

    private static string FormatAlertMessage(Appointment appointment, string alertKind, string clinicName, DateTime scheduledLocal)
    {
        var doctorPart = string.IsNullOrWhiteSpace(appointment.DoctorName)
            ? string.Empty
            : appointment.DoctorName.Trim().StartsWith("Dr.", StringComparison.OrdinalIgnoreCase)
                ? $" with {appointment.DoctorName.Trim()}"
                : $" with Dr. {appointment.DoctorName.Trim()}";

        var servicePart = string.IsNullOrWhiteSpace(appointment.ServiceType)
            ? string.Empty
            : $" for {appointment.ServiceType.Trim()}";

        if (appointment.IsTimeSlotUnassigned &&
            string.Equals(alertKind, AppointmentAlertKinds.Booked, StringComparison.OrdinalIgnoreCase))
        {
            var dateOnlyPart = scheduledLocal.ToString("MMM dd, yyyy", CultureInfo.InvariantCulture);
            return $"Your appointment request{servicePart} at {clinicName} for {dateOnlyPart} has been received. The clinic will assign your doctor and appointment time shortly.";
        }

        var datePart = scheduledLocal.ToString("MMM dd, yyyy 'at' h:mm tt", CultureInfo.InvariantCulture);

        return alertKind switch
        {
            AppointmentAlertKinds.Booked =>
                $"Your appointment{servicePart}{doctorPart} at {clinicName} has been booked for {datePart}.",
            AppointmentAlertKinds.Rescheduled =>
                $"Your appointment{servicePart}{doctorPart} at {clinicName} has been rescheduled to {datePart}.",
            AppointmentAlertKinds.Cancelled =>
                $"Your appointment{servicePart}{doctorPart} at {clinicName} scheduled for {datePart} has been cancelled.",
            AppointmentAlertKinds.Reminder24h =>
                $"Reminder: You have an upcoming appointment{servicePart}{doctorPart} at {clinicName} tomorrow at {datePart}.",
            AppointmentAlertKinds.Reminder2h =>
                $"Reminder: You have an upcoming appointment{servicePart}{doctorPart} at {clinicName} in 2 hours at {datePart}.",
            AppointmentAlertKinds.ManualReminder =>
                $"Reminder: You have an upcoming appointment{servicePart}{doctorPart} at {clinicName} scheduled for {datePart}.",
            _ =>
                $"Update regarding your appointment{servicePart}{doctorPart} at {clinicName} scheduled for {datePart}."
        };
    }

    private static NotificationUrgency ResolveStaffNotificationUrgency(string eventType)
    {
        if (string.Equals(eventType, StaffEventOverdue, StringComparison.OrdinalIgnoreCase))
        {
            return NotificationUrgency.Urgent;
        }

        return NotificationUrgency.Routine;
    }

    private static string ResolveStaffNotificationTitle(Appointment appointment, string eventType)
    {
        if (string.Equals(eventType, StaffEventPreSlot, StringComparison.OrdinalIgnoreCase))
        {
            return appointment.IsTeleconsult
                ? $"Upcoming Teleconsult (15m): {appointment.PatientName}"
                : $"Upcoming Appointment (15m): {appointment.PatientName}";
        }

        if (string.Equals(eventType, StaffEventOverdue, StringComparison.OrdinalIgnoreCase))
        {
            return $"Overdue Appointment: {appointment.PatientName}";
        }

        if (string.Equals(eventType, "booked", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(eventType, AppointmentAlertKinds.Booked, StringComparison.OrdinalIgnoreCase))
        {
            return $"New Appointment: {appointment.PatientName}";
        }

        if (string.Equals(eventType, "rescheduled", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(eventType, AppointmentAlertKinds.Rescheduled, StringComparison.OrdinalIgnoreCase))
        {
            return $"Appointment Rescheduled: {appointment.PatientName}";
        }

        if (string.Equals(eventType, "cancelled", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(eventType, AppointmentAlertKinds.Cancelled, StringComparison.OrdinalIgnoreCase))
        {
            return $"Appointment Cancelled: {appointment.PatientName}";
        }

        return $"Appointment Update: {appointment.PatientName}";
    }

    private static string ResolveStaffNotificationBody(Appointment appointment, string eventType, DateTime scheduledLocal)
    {
        var datePart = scheduledLocal.ToString("MMM dd, yyyy 'at' h:mm tt", CultureInfo.InvariantCulture);
        var timePart = scheduledLocal.ToString("h:mm tt", CultureInfo.InvariantCulture);

        if (string.Equals(eventType, StaffEventPreSlot, StringComparison.OrdinalIgnoreCase))
        {
            return appointment.IsTeleconsult
                ? $"Teleconsultation with {appointment.PatientName} starts at {timePart}. Open the appointment to admit or reschedule."
                : $"Appointment with {appointment.PatientName} starts at {timePart}. Open to check in or reschedule.";
        }

        if (string.Equals(eventType, StaffEventOverdue, StringComparison.OrdinalIgnoreCase))
        {
            return $"Appointment for {appointment.PatientName} scheduled at {timePart} is 15+ minutes overdue ({FormatAppointmentStatus(appointment.Status)}). Accept late, reschedule, or mark as no-show.";
        }

        if (string.Equals(eventType, "booked", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(eventType, AppointmentAlertKinds.Booked, StringComparison.OrdinalIgnoreCase))
        {
            return $"Appointment for {appointment.PatientName} has been booked for {datePart}.";
        }

        if (string.Equals(eventType, "rescheduled", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(eventType, AppointmentAlertKinds.Rescheduled, StringComparison.OrdinalIgnoreCase))
        {
            return $"Appointment for {appointment.PatientName} has been rescheduled to {datePart}.";
        }

        if (string.Equals(eventType, "cancelled", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(eventType, AppointmentAlertKinds.Cancelled, StringComparison.OrdinalIgnoreCase))
        {
            return $"Appointment for {appointment.PatientName} scheduled for {datePart} has been cancelled.";
        }

        return $"Appointment for {appointment.PatientName} has been updated.";
    }

    public static string FormatAppointmentStatus(AppointmentStatus status) => status switch
    {
        AppointmentStatus.Pending => "Pending",
        AppointmentStatus.Confirmed => "Confirmed",
        AppointmentStatus.CheckedIn => "Checked In",
        AppointmentStatus.InConsultation => "In Consultation",
        AppointmentStatus.Completed => "Completed",
        AppointmentStatus.Cancelled => "Cancelled",
        AppointmentStatus.NoShow => "No-Show",
        _ => status.ToString()
    };
}
