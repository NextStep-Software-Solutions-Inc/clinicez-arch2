using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Schedules.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Schedules.Services;

public sealed class SlotAvailabilityService : ISlotAvailabilityService
{
    private readonly IRepository<DoctorScheduleTemplate> _templateRepo;
    private readonly IRepository<DoctorLeave> _leaveRepo;
    private readonly IRepository<DoctorScheduleOverride> _overrideRepo;
    private readonly IRepository<Appointment> _appointmentRepo;
    private readonly IRepository<StaffMember> _staffRepo;

    private static readonly TimeSpan ManilaOffset = TimeSpan.FromHours(8);

    public SlotAvailabilityService(
        IRepository<DoctorScheduleTemplate> templateRepo,
        IRepository<DoctorLeave> leaveRepo,
        IRepository<DoctorScheduleOverride> overrideRepo,
        IRepository<Appointment> appointmentRepo,
        IRepository<StaffMember> staffRepo)
    {
        _templateRepo = templateRepo;
        _leaveRepo = leaveRepo;
        _overrideRepo = overrideRepo;
        _appointmentRepo = appointmentRepo;
        _staffRepo = staffRepo;
    }

    public async Task<DoctorAvailabilityDto> GetDoctorAvailabilityAsync(
        Guid clinicId,
        Guid doctorId,
        DateOnly date,
        int? requestedSlotDurationMinutes = null,
        CancellationToken ct = default)
    {
        // 1. Resolve Doctor Name
        var staff = await _staffRepo.Query()
            .FirstOrDefaultAsync(s => s.ClinicId == clinicId && s.Id == doctorId && !s.IsDeleted, ct);
        var doctorName = staff != null ? $"{staff.FirstName} {staff.LastName}".Trim() : "Attending Physician";

        // 2. Check Doctor Leaves & Clinic-wide closures
        var leaves = await _leaveRepo.Query()
            .Where(l => l.ClinicId == clinicId &&
                        (l.DoctorId == doctorId || l.DoctorId == null) &&
                        !l.IsDeleted &&
                        l.Status == "Approved" &&
                        l.StartDate <= date && date <= l.EndDate)
            .ToListAsync(ct);

        // 3. Check Date-Specific Overrides
        var dateOverride = await _overrideRepo.Query()
            .FirstOrDefaultAsync(o => o.ClinicId == clinicId && o.DoctorId == doctorId && o.Date == date && !o.IsDeleted, ct);

        // 4. Retrieve Templates (today's template and yesterday's overnight template if applicable)
        var todayTemplates = await _templateRepo.Query()
            .Include(t => t.BreakTimes)
            .Where(t => t.ClinicId == clinicId &&
                        t.DoctorId == doctorId &&
                        !t.IsDeleted &&
                        t.IsActive &&
                        t.DayOfWeek == date.DayOfWeek &&
                        t.EffectiveStartDate <= date &&
                        (t.EffectiveEndDate == null || date <= t.EffectiveEndDate.Value))
            .ToListAsync(ct);

        var yesterday = date.AddDays(-1);
        var yesterdayOvernightTemplates = await _templateRepo.Query()
            .Include(t => t.BreakTimes)
            .Where(t => t.ClinicId == clinicId &&
                        t.DoctorId == doctorId &&
                        !t.IsDeleted &&
                        t.IsActive &&
                        t.IsOvernightShift &&
                        t.DayOfWeek == yesterday.DayOfWeek &&
                        t.EffectiveStartDate <= yesterday &&
                        (t.EffectiveEndDate == null || yesterday <= t.EffectiveEndDate.Value))
            .ToListAsync(ct);

        // 5. Query Booked Appointments overlapping this date
        var dayStartUtc = new DateTimeOffset(date.ToDateTime(TimeOnly.MinValue), ManilaOffset).UtcDateTime;
        var dayEndUtc = new DateTimeOffset(date.AddDays(1).ToDateTime(TimeOnly.MinValue), ManilaOffset).UtcDateTime;

        var existingAppointments = await _appointmentRepo.Query()
            .Where(a => a.ClinicId == clinicId &&
                        a.DoctorId == doctorId &&
                        !a.IsDeleted &&
                        a.Status != AppointmentStatus.Cancelled &&
                        a.ScheduledAt < dayEndUtc &&
                        dayStartUtc < a.EndTimeUtc)
            .ToListAsync(ct);

        return ClinicSlotEvaluator.Evaluate(
            doctorId,
            doctorName,
            date,
            requestedSlotDurationMinutes,
            leaves,
            dateOverride,
            todayTemplates,
            yesterdayOvernightTemplates,
            existingAppointments);
    }
}
