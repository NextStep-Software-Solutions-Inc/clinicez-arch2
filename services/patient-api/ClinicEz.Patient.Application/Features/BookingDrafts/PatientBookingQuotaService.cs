using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Features.Appointments;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using Microsoft.Extensions.Options;

namespace ClinicEz.Patient.Application.Features.BookingDrafts;

public sealed record ActiveBookingWindow(
    Guid ClinicId,
    Guid? AppointmentId,
    Guid? DraftId,
    DateTime? StartUtc,
    DateTime? EndUtc);

public sealed record PatientBookingQuotaSnapshot(
    int ActiveGlobalCount,
    int MaxGlobalBookings,
    int ActiveClinicCount,
    int MaxClinicBookings,
    bool CanBookAtClinic,
    string? LimitReason,
    IReadOnlyList<ActiveBookingWindow> ActiveWindows);

public interface IPatientBookingQuotaService
{
    Task<PatientBookingQuotaSnapshot> GetQuotaAsync(
        Guid patientId,
        Clinic clinic,
        int? liveMaxClinicBookings = null,
        Guid? excludeDraftId = null,
        CancellationToken ct = default);

    Task ValidateBookingLimitsAsync(
        Guid patientId,
        Clinic clinic,
        DateOnly? preferredDate,
        string? preferredTime,
        int slotDurationMinutes = 30,
        int? liveMaxClinicBookings = null,
        Guid? excludeDraftId = null,
        CancellationToken ct = default,
        Guid? excludeAppointmentId = null);
}

public sealed class PatientBookingQuotaService : IPatientBookingQuotaService
{
    private readonly IAppointmentRepository _appointmentRepo;
    private readonly IBookingDraftRepository _draftRepo;
    private readonly BookingLimitOptions _options;
    private readonly TimeProvider _timeProvider;

    public PatientBookingQuotaService(
        IAppointmentRepository appointmentRepo,
        IBookingDraftRepository draftRepo,
        IOptions<BookingLimitOptions>? options = null,
        TimeProvider? timeProvider = null)
    {
        _appointmentRepo = appointmentRepo;
        _draftRepo = draftRepo;
        _options = options?.Value ?? new BookingLimitOptions();
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public Task<PatientBookingQuotaSnapshot> GetQuotaAsync(
        Guid patientId,
        Clinic clinic,
        int? liveMaxClinicBookings = null,
        Guid? excludeDraftId = null,
        CancellationToken ct = default) =>
        GetQuotaInternalAsync(patientId, clinic, liveMaxClinicBookings, excludeDraftId, excludeAppointmentId: null, ct);

    private async Task<PatientBookingQuotaSnapshot> GetQuotaInternalAsync(
        Guid patientId,
        Clinic clinic,
        int? liveMaxClinicBookings,
        Guid? excludeDraftId,
        Guid? excludeAppointmentId,
        CancellationToken ct)
    {
        var utcNow = _timeProvider.GetUtcNow().UtcDateTime;
        var windows = new List<ActiveBookingWindow>();
        var matchedDraftIds = new HashSet<Guid>();
        if (excludeDraftId.HasValue && excludeDraftId.Value != Guid.Empty)
        {
            matchedDraftIds.Add(excludeDraftId.Value);
        }

        var appointments = await _appointmentRepo.GetByPatientAsync(patientId, ct);
        foreach (var appt in appointments)
        {
            var snap = AppointmentProviderResolver.TryDeserializeSnapshot(appt.RawJson);
            if (snap?.DraftId is { } draftId && draftId != Guid.Empty)
            {
                matchedDraftIds.Add(draftId);
            }

            if (excludeAppointmentId.HasValue && excludeAppointmentId.Value != Guid.Empty && appt.Id == excludeAppointmentId.Value)
            {
                continue;
            }

            if (appt.Status is not (AppointmentStatus.Pending or AppointmentStatus.Confirmed or AppointmentStatus.ActionRequired))
            {
                continue;
            }

            var startUtc = BookingScheduleValidation.NormalizeToUtc(appt.ScheduledAt);
            if (snap?.IsTimeSlotUnassigned == true)
            {
                var localDate = DateOnly.FromDateTime(
                    TimeZoneInfo.ConvertTimeFromUtc(startUtc, BookingScheduleValidation.ResolveManilaTimeZone()));
                var dayEndUtc = BookingScheduleValidation
                    .ToManilaDateTimeOffset(localDate.AddDays(1), TimeOnly.MinValue)
                    .UtcDateTime;
                if (dayEndUtc <= utcNow)
                {
                    continue;
                }

                windows.Add(new ActiveBookingWindow(
                    appt.ClinicId,
                    appt.Id,
                    snap?.DraftId,
                    StartUtc: null,
                    EndUtc: null));
                continue;
            }

            var duration = appt.DurationMinutes > 0 ? appt.DurationMinutes : 30;
            var endUtc = startUtc.AddMinutes(duration);
            if (endUtc <= utcNow)
            {
                continue;
            }

            windows.Add(new ActiveBookingWindow(
                appt.ClinicId,
                appt.Id,
                snap?.DraftId,
                startUtc,
                endUtc));
        }

        var readyDrafts = await _draftRepo.GetByPatientAsync(patientId, BookingDraftStatus.Ready, ct);
        foreach (var draft in readyDrafts)
        {
            if (matchedDraftIds.Contains(draft.Id))
            {
                continue;
            }

            if (draft.PreferredDate.HasValue &&
                BookingScheduleValidation.TryParsePreferredTime(draft.PreferredTime, out var parsedTime))
            {
                var startUtc = BookingScheduleValidation
                    .ToManilaDateTimeOffset(draft.PreferredDate.Value, parsedTime)
                    .UtcDateTime;
                var endUtc = startUtc.AddMinutes(30);
                if (endUtc <= utcNow)
                {
                    continue;
                }

                windows.Add(new ActiveBookingWindow(
                    draft.ClinicId,
                    AppointmentId: null,
                    DraftId: draft.Id,
                    StartUtc: startUtc,
                    EndUtc: endUtc));
            }
            else if (draft.PreferredDate.HasValue)
            {
                var dayEndUtc = BookingScheduleValidation
                    .ToManilaDateTimeOffset(draft.PreferredDate.Value.AddDays(1), TimeOnly.MinValue)
                    .UtcDateTime;
                if (dayEndUtc <= utcNow)
                {
                    continue;
                }

                windows.Add(new ActiveBookingWindow(
                    draft.ClinicId,
                    AppointmentId: null,
                    DraftId: draft.Id,
                    StartUtc: null,
                    EndUtc: null));
            }
            else if (draft.CreatedAt >= utcNow.AddHours(-24))
            {
                windows.Add(new ActiveBookingWindow(
                    draft.ClinicId,
                    AppointmentId: null,
                    DraftId: draft.Id,
                    StartUtc: null,
                    EndUtc: null));
            }
        }

        var maxGlobal = _options.MaxActivePerPatient > 0 ? _options.MaxActivePerPatient : 5;
        var fallbackPerClinic = _options.DefaultMaxActivePerClinic > 0 ? _options.DefaultMaxActivePerClinic : 2;
        var rawClinicMax = liveMaxClinicBookings ?? (clinic.MaxActiveBookingsPerPatient > 0 ? clinic.MaxActiveBookingsPerPatient : fallbackPerClinic);
        var maxClinic = Math.Clamp(rawClinicMax, 1, 20);

        var activeGlobal = windows.Count;
        var activeClinic = windows.Count(w => w.ClinicId == clinic.Id);

        string? limitReason = null;
        if (activeGlobal >= maxGlobal)
        {
            limitReason = $"You have reached the maximum of {maxGlobal} active upcoming appointments. Please complete or cancel an existing booking before scheduling another.";
        }
        else if (activeClinic >= maxClinic)
        {
            limitReason = $"You already have {activeClinic} active upcoming appointment(s) at {clinic.Name} (clinic limit: {maxClinic}). Please manage your existing appointments first.";
        }

        return new PatientBookingQuotaSnapshot(
            ActiveGlobalCount: activeGlobal,
            MaxGlobalBookings: maxGlobal,
            ActiveClinicCount: activeClinic,
            MaxClinicBookings: maxClinic,
            CanBookAtClinic: limitReason is null,
            LimitReason: limitReason,
            ActiveWindows: windows);
    }

    public async Task ValidateBookingLimitsAsync(
        Guid patientId,
        Clinic clinic,
        DateOnly? preferredDate,
        string? preferredTime,
        int slotDurationMinutes = 30,
        int? liveMaxClinicBookings = null,
        Guid? excludeDraftId = null,
        CancellationToken ct = default,
        Guid? excludeAppointmentId = null)
    {
        var quota = await GetQuotaInternalAsync(
            patientId,
            clinic,
            liveMaxClinicBookings,
            excludeDraftId,
            excludeAppointmentId,
            ct);
        if (!excludeAppointmentId.HasValue && !quota.CanBookAtClinic)
        {
            throw new ConflictException(quota.LimitReason ?? "Active booking limit reached.");
        }

        if (preferredDate.HasValue &&
            BookingScheduleValidation.TryParsePreferredTime(preferredTime, out var parsedTime))
        {
            var reqStartUtc = BookingScheduleValidation
                .ToManilaDateTimeOffset(preferredDate.Value, parsedTime)
                .UtcDateTime;
            var duration = slotDurationMinutes > 0 ? slotDurationMinutes : 30;
            var reqEndUtc = reqStartUtc.AddMinutes(duration);

            var hasOverlap = quota.ActiveWindows.Any(w =>
                w.StartUtc.HasValue &&
                w.EndUtc.HasValue &&
                reqStartUtc < w.EndUtc.Value &&
                w.StartUtc.Value < reqEndUtc);

            if (hasOverlap)
            {
                throw new ConflictException("You already have another upcoming appointment scheduled during this date and time slot.");
            }
        }
    }
}
