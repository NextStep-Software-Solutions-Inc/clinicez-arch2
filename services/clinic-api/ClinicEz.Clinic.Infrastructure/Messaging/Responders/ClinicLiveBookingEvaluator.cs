using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Schedules.DTOs;
using ClinicEz.Clinic.Application.Features.Schedules.Services;
using ClinicEz.Clinic.Application.Features.Settings.Services;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Licensing;
using ClinicEz.Shared.Workspace;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Infrastructure.Messaging.Responders;

internal static class ClinicLiveBookingEvaluator
{
    public static bool IsAuthorizedPatientPlaneSender(InteropMessageContext context, Guid targetClinicId)
    {
        if (context.To.Kind == PartyKind.Facility &&
            (!Guid.TryParse(context.To.FacilityId, out var addressedClinicId) || addressedClinicId != targetClinicId))
        {
            return false;
        }

        if (context.From.Kind == PartyKind.Patient)
        {
            return !string.IsNullOrWhiteSpace(context.From.PatientId);
        }

        return context.From.Kind == PartyKind.ControlPlane &&
               string.Equals(context.From.Service, InteropServices.Patient, StringComparison.OrdinalIgnoreCase);
    }

    public static async Task<FacilitySettings?> LoadClinicSettingsAsync(
        ApplicationDbContext dbContext,
        Guid clinicId,
        CancellationToken ct) =>
        await dbContext.Settings
            .IgnoreQueryFilters()
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.ClinicId == clinicId && !s.IsDeleted, ct);

    public static (bool IsEnabled, string? UnavailableReason) EvaluateOnlineBookingStatus(FacilitySettings? settings)
    {
        if (settings is null)
        {
            return (false, "Clinic settings not found.");
        }

        if (settings.IsOnlineBookingPaused)
        {
            return (false, "Online booking is currently paused for this clinic.");
        }

        if (!settings.IsWorkspaceEligible ||
            !settings.IsDirectoryPublished ||
            settings.PlatformVerificationStatus != PlatformVerificationStatus.Verified)
        {
            return (false, "Online booking is not currently published for this clinic.");
        }

        return (true, null);
    }

    public static async Task<string> ResolveClinicTimeZoneIdAsync(
        FacilitySettings settings,
        IWorkspaceProfileProvider? workspaceProfiles,
        CancellationToken ct)
    {
        if (!string.IsNullOrWhiteSpace(settings.TimeZoneId))
        {
            return settings.TimeZoneId.Trim();
        }

        WorkspaceProfile? profile = null;
        if (workspaceProfiles is not null && !string.IsNullOrWhiteSpace(settings.TenantId))
        {
            try
            {
                profile = await workspaceProfiles.GetAsync(settings.TenantId, ct);
            }
            catch
            {
                // Fall back to default timezone when workspace profile cannot be resolved
            }
        }

        return ClinicTimeZoneResolver.ResolveEffectiveTimeZoneId(settings, profile);
    }

    public static int ClampMaxAdvanceBookingDays(int? days) =>
        days is >= 1 and <= 365 ? days.Value : 30;

    public static DateOnly ResolveClinicToday(string timeZoneId)
    {
        var tz = ClinicTimeZoneResolver.ResolveTimeZone(timeZoneId);
        var localNow = TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, tz);
        return DateOnly.FromDateTime(localNow);
    }

    public static bool IsWithinAdvanceBookingWindow(DateOnly date, string timeZoneId, int maxAdvanceBookingDays)
    {
        var clinicToday = ResolveClinicToday(timeZoneId);
        var maxAllowedDate = clinicToday.AddDays(ClampMaxAdvanceBookingDays(maxAdvanceBookingDays) - 1);
        return date <= maxAllowedDate;
    }

    public static string FormatAdvanceBookingLimitMessage(int maxAdvanceBookingDays)
    {
        var clamped = ClampMaxAdvanceBookingDays(maxAdvanceBookingDays);
        return $"Appointments at this clinic can only be booked up to {clamped} {(clamped == 1 ? "day" : "days")} in advance.";
    }

    public static async Task<(StaffMember? Staff, bool IsBookable)> ResolveClinicianAsync(
        ApplicationDbContext dbContext,
        Guid clinicId,
        Guid? providerId,
        CancellationToken ct)
    {
        if (!providerId.HasValue || providerId.Value == Guid.Empty)
        {
            return (null, false);
        }

        var pid = providerId.Value;
        var staff = await dbContext.StaffMembers
            .IgnoreQueryFilters()
            .AsNoTracking()
            .FirstOrDefaultAsync(s =>
                s.ClinicId == clinicId &&
                !s.IsDeleted &&
                (s.Id == pid || s.CanonicalProviderId == pid), ct);

        if (staff is null)
        {
            return (null, false);
        }

        var isBookable = staff.IsActive &&
                         staff.IsDirectoryOptIn &&
                         (staff.Role == StaffRole.Doctor || staff.Role == StaffRole.Nurse);

        return (staff, isBookable);
    }

    public static async Task<IReadOnlyList<ClinicServiceDto>> LoadActiveServicesAsync(
        ApplicationDbContext dbContext,
        Guid clinicId,
        CancellationToken ct) =>
        await dbContext.ServiceItems
            .IgnoreQueryFilters()
            .AsNoTracking()
            .Where(s => s.ClinicId == clinicId && !s.IsDeleted && s.IsActive)
            .OrderBy(s => s.Name)
            .Select(s => new ClinicServiceDto(
                s.Id,
                s.Name,
                s.Category,
                s.StandardPrice,
                s.IsActive))
            .ToListAsync(ct);

    public static async Task<DoctorAvailabilityDto> EvaluateDoctorSlotsAsync(
        ApplicationDbContext dbContext,
        Guid clinicId,
        StaffMember clinician,
        DateOnly date,
        int? defaultSlotDurationMinutes,
        string? timeZoneId,
        Guid? ignoreAppointmentId = null,
        CancellationToken ct = default)
    {
        var doctorId = clinician.Id;
        var doctorName = ClinicDirectorySnapshotBuilder.FormatProviderName(clinician);

        var leaves = await dbContext.DoctorLeaves
            .IgnoreQueryFilters()
            .AsNoTracking()
            .Where(l => l.ClinicId == clinicId &&
                        (l.DoctorId == doctorId || l.DoctorId == null) &&
                        !l.IsDeleted &&
                        l.Status == "Approved" &&
                        l.StartDate <= date && date <= l.EndDate)
            .ToListAsync(ct);

        var dateOverride = await dbContext.DoctorScheduleOverrides
            .IgnoreQueryFilters()
            .AsNoTracking()
            .FirstOrDefaultAsync(o =>
                o.ClinicId == clinicId &&
                o.DoctorId == doctorId &&
                o.Date == date &&
                !o.IsDeleted, ct);

        var todayTemplates = await dbContext.DoctorScheduleTemplates
            .IgnoreQueryFilters()
            .AsNoTracking()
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
        var yesterdayOvernightTemplates = await dbContext.DoctorScheduleTemplates
            .IgnoreQueryFilters()
            .AsNoTracking()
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

        var dayStartUtc = ClinicTimeZoneResolver.ConvertClinicLocalToUtc(date, TimeOnly.MinValue, timeZoneId);
        var dayEndUtc = ClinicTimeZoneResolver.ConvertClinicLocalToUtc(date.AddDays(1), TimeOnly.MinValue, timeZoneId);

        var existingAppointments = await dbContext.Appointments
            .IgnoreQueryFilters()
            .AsNoTracking()
            .Where(a => a.ClinicId == clinicId &&
                        a.DoctorId == doctorId &&
                        (!ignoreAppointmentId.HasValue || a.Id != ignoreAppointmentId.Value) &&
                        !a.IsDeleted &&
                        a.Status != AppointmentStatus.Cancelled &&
                        a.ScheduledAt < dayEndUtc &&
                        dayStartUtc < a.EndTimeUtc)
            .ToListAsync(ct);

        // Pass null requestedSlotDurationMinutes so clinician schedule template intervals take precedence,
        // falling back to 30 inside ClinicSlotEvaluator if unset.
        return ClinicSlotEvaluator.Evaluate(
            doctorId,
            doctorName,
            date,
            requestedSlotDurationMinutes: null,
            leaves,
            dateOverride,
            todayTemplates,
            yesterdayOvernightTemplates,
            existingAppointments,
            timeZoneId);
    }

    public static IReadOnlyList<LiveClinicSlotDto> MapLiveSlots(IReadOnlyList<AvailableSlotItemDto> items) =>
        items.Select(s =>
        {
            var durationMinutes = Math.Max(1, (int)Math.Round((s.SlotEndUtc - s.SlotStartUtc).TotalMinutes));
            var period = s.StartTime.Hour < 12 ? "morning" : s.StartTime.Hour < 17 ? "afternoon" : "evening";
            var displayTime = DateTime.Today.Add(s.StartTime.ToTimeSpan()).ToString("h:mm tt", CultureInfo.InvariantCulture);
            return new LiveClinicSlotDto(
                Time: s.StartTime.ToString("HH:mm", CultureInfo.InvariantCulture),
                EndTime: s.EndTime.ToString("HH:mm", CultureInfo.InvariantCulture),
                DisplayTime: displayTime,
                Period: period,
                Available: s.IsAvailable,
                Status: s.Status,
                DurationMinutes: durationMinutes);
        }).ToList();

    public static bool IsTeleconsultEffective(FacilitySettings? settings, IFacilityLicenseValidator? licenseValidator) =>
        ClinicTeleconsultEntitlementHelper.IsEffectivelyEnabled(settings, licenseValidator);
}
