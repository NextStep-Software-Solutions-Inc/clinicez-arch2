using System;
using System.Collections.Generic;
using System.Linq;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Features.Schedules.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;

namespace ClinicEz.Clinic.Application.Features.Schedules.Services;

/// <summary>
/// Pure schedule-slot evaluator shared by <see cref="SlotAvailabilityService"/> and
/// background interop responders so clinic slot calculation rules never drift.
/// </summary>
public static class ClinicSlotEvaluator
{
    public static DoctorAvailabilityDto Evaluate(
        Guid doctorId,
        string doctorName,
        DateOnly date,
        int? requestedSlotDurationMinutes,
        IReadOnlyList<DoctorLeave> leaves,
        DoctorScheduleOverride? dateOverride,
        IReadOnlyList<DoctorScheduleTemplate> todayTemplates,
        IReadOnlyList<DoctorScheduleTemplate> yesterdayOvernightTemplates,
        IReadOnlyList<Appointment> existingAppointments,
        string? timeZoneId = null,
        DateTimeOffset? nowUtc = null)
    {
        var effectiveNowUtc = nowUtc ?? DateTimeOffset.UtcNow;

        var fullDayLeave = leaves.FirstOrDefault(l => !l.PartialDayStartTime.HasValue);
        if (fullDayLeave != null)
        {
            return new DoctorAvailabilityDto(
                doctorId,
                doctorName,
                date,
                IsOnDuty: false,
                NonAvailabilityReason: !string.IsNullOrWhiteSpace(fullDayLeave.Reason) ? fullDayLeave.Reason : "Doctor on leave",
                Slots: new List<AvailableSlotItemDto>());
        }

        var partialLeave = leaves.FirstOrDefault(l => l.PartialDayStartTime.HasValue && l.PartialDayEndTime.HasValue);

        if (dateOverride != null && !dateOverride.IsWorking)
        {
            return new DoctorAvailabilityDto(
                doctorId,
                doctorName,
                date,
                IsOnDuty: false,
                NonAvailabilityReason: !string.IsNullOrWhiteSpace(dateOverride.Reason) ? dateOverride.Reason : "Schedule cancelled for this date",
                Slots: new List<AvailableSlotItemDto>());
        }

        List<DoctorBreakTime> breaks = new();
        List<(TimeOnly Start, TimeOnly End, int Interval)> shiftWindows = new();

        if (dateOverride != null && dateOverride.IsWorking)
        {
            var interval = requestedSlotDurationMinutes ?? dateOverride.SlotDurationMinutes;
            if (interval <= 0) interval = 30;

            if (dateOverride.IsOvernightShift && dateOverride.EndTime < dateOverride.StartTime)
            {
                shiftWindows.Add((dateOverride.StartTime, new TimeOnly(23, 59, 59), interval));
            }
            else
            {
                shiftWindows.Add((dateOverride.StartTime, dateOverride.EndTime, interval));
            }
        }
        else
        {
            foreach (var template in todayTemplates)
            {
                var interval = requestedSlotDurationMinutes ?? template.SlotDurationMinutes;
                if (interval <= 0) interval = 30;

                breaks.AddRange(template.BreakTimes.Where(b => !b.IsDeleted));

                if (template.IsOvernightShift && template.EndTime < template.StartTime)
                {
                    shiftWindows.Add((template.StartTime, new TimeOnly(23, 59, 59), interval));
                }
                else
                {
                    shiftWindows.Add((template.StartTime, template.EndTime, interval));
                }
            }

            foreach (var overnight in yesterdayOvernightTemplates)
            {
                var interval = requestedSlotDurationMinutes ?? overnight.SlotDurationMinutes;
                if (interval <= 0) interval = 30;

                shiftWindows.Add((new TimeOnly(0, 0, 0), overnight.EndTime, interval));
                breaks.AddRange(overnight.BreakTimes.Where(b => !b.IsDeleted && b.EndTime <= overnight.EndTime));
            }
        }

        if (shiftWindows.Count == 0)
        {
            return new DoctorAvailabilityDto(
                doctorId,
                doctorName,
                date,
                IsOnDuty: false,
                NonAvailabilityReason: "No scheduled shift on this day",
                Slots: new List<AvailableSlotItemDto>());
        }

        var slots = new List<AvailableSlotItemDto>();
        var seenStarts = new HashSet<TimeOnly>();

        foreach (var window in shiftWindows)
        {
            var cur = window.Start;
            var interval = window.Interval;

            while (true)
            {
                var nextMinutes = cur.Hour * 60 + cur.Minute + interval;
                var endMinutes = window.End == new TimeOnly(23, 59, 59) ? 24 * 60 : (window.End.Hour * 60 + window.End.Minute);

                if (nextMinutes > endMinutes)
                {
                    break;
                }

                var slotEnd = window.End == new TimeOnly(23, 59, 59) && nextMinutes == 24 * 60
                    ? new TimeOnly(23, 59, 59)
                    : cur.AddMinutes(interval);

                if (seenStarts.Add(cur))
                {
                    var slotStartDateTimeUtc = ClinicTimeZoneResolver.ConvertClinicLocalToUtc(date, cur, timeZoneId);
                    var slotStartUtc = new DateTimeOffset(slotStartDateTimeUtc, TimeSpan.Zero);
                    var slotEndUtc = slotStartUtc.AddMinutes(interval);

                    var matchingBreak = breaks.FirstOrDefault(b =>
                        (b.StartTime <= cur && cur < b.EndTime) ||
                        (b.StartTime < slotEnd && slotEnd <= b.EndTime) ||
                        (cur <= b.StartTime && b.EndTime <= slotEnd));
                    var isBreak = matchingBreak != null;

                    var isLeave = partialLeave != null &&
                        partialLeave.PartialDayStartTime.HasValue &&
                        partialLeave.PartialDayEndTime.HasValue && (
                        (partialLeave.PartialDayStartTime.Value <= cur && cur < partialLeave.PartialDayEndTime.Value) ||
                        (partialLeave.PartialDayStartTime.Value < slotEnd && slotEnd <= partialLeave.PartialDayEndTime.Value));

                    var isPast = slotEndUtc <= effectiveNowUtc;

                    var bookedAppt = existingAppointments.FirstOrDefault(a =>
                        a.ScheduledAt < slotEndUtc.UtcDateTime && slotStartUtc.UtcDateTime < a.EndTimeUtc);

                    string status;
                    bool isAvailable = false;

                    if (bookedAppt != null)
                    {
                        status = "Booked";
                    }
                    else if (isBreak)
                    {
                        status = "Break";
                    }
                    else if (isLeave)
                    {
                        status = "OnLeave";
                    }
                    else if (isPast)
                    {
                        status = "Past";
                    }
                    else
                    {
                        status = "Available";
                        isAvailable = true;
                    }

                    var slotNotes = bookedAppt?.Notes ?? (isBreak ? matchingBreak?.Description : (isLeave ? partialLeave?.Reason : null));

                    slots.Add(new AvailableSlotItemDto(
                        StartTime: cur,
                        EndTime: slotEnd,
                        SlotStartUtc: slotStartUtc,
                        SlotEndUtc: slotEndUtc,
                        IsAvailable: isAvailable,
                        Status: status,
                        ExistingAppointmentId: bookedAppt?.Id,
                        PatientName: bookedAppt?.PatientName,
                        Notes: slotNotes));
                }

                if (nextMinutes >= endMinutes)
                {
                    break;
                }

                cur = cur.AddMinutes(interval);
            }
        }

        slots.Sort((a, b) => a.StartTime.CompareTo(b.StartTime));

        return new DoctorAvailabilityDto(
            DoctorId: doctorId,
            DoctorName: doctorName,
            Date: date,
            IsOnDuty: true,
            NonAvailabilityReason: null,
            Slots: slots);
    }
}
