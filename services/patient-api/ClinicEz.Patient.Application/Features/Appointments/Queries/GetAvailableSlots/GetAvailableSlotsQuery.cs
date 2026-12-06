using System.Globalization;
using ClinicEz.Shared.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.BookingDrafts;
using ClinicEz.Patient.Application.Features.Clinics;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;

namespace ClinicEz.Patient.Application.Features.Appointments.Queries.GetAvailableSlots;

public sealed record AvailableSlotDto(
    string Id,
    string Time,
    string DisplayTime,
    string Period,
    bool Available);

public sealed record AvailableSlotsWithCapabilitiesResult(
    List<AvailableSlotDto> Slots,
    bool IsClinicOnline,
    bool IsOnlineBookingEnabled,
    bool IsGated,
    bool IsUnlocked,
    string? MembershipStatus,
    string? UnavailableReason,
    bool SupportsTeleconsult,
    int DefaultSlotDurationMinutes,
    int MaxActiveBookingsPerPatient,
    bool DoctorIsOnDuty,
    string? NonAvailabilityReason,
    int? ActiveGlobalBookings,
    int? MaxGlobalBookings,
    int? ActiveClinicBookings,
    bool CanBookAtClinic,
    string? LimitReason,
    int MaxAdvanceBookingDays = 30);

public sealed record GetAvailableSlotsQuery(Guid ClinicId, Guid ProviderId, DateOnly Date, Guid? ForPatientId = null) : IRequest<List<AvailableSlotDto>>;

public sealed record GetAvailableSlotsWithCapabilitiesQuery(
    Guid ClinicId,
    Guid ProviderId,
    DateOnly Date,
    Guid? ForPatientId = null) : IRequest<AvailableSlotsWithCapabilitiesResult>;

public sealed class GetAvailableSlotsWithCapabilitiesQueryHandler
    : IRequestHandler<GetAvailableSlotsWithCapabilitiesQuery, AvailableSlotsWithCapabilitiesResult>
{
    private readonly IProviderAvailabilityRepository _providerAvailabilityRepository;
    private readonly IAppointmentRepository _appointmentRepository;
    private readonly IClinicRepository _clinicRepository;
    private readonly IClinicMembershipRepository _membershipRepository;
    private readonly IOrganizationMembershipRepository _orgMembershipRepository;
    private readonly ILiveClinicBookingGateway? _liveGateway;
    private readonly IPatientBookingQuotaService? _quotaService;
    private readonly TimeProvider _timeProvider;

    public GetAvailableSlotsWithCapabilitiesQueryHandler(
        IProviderAvailabilityRepository providerAvailabilityRepository,
        IAppointmentRepository appointmentRepository,
        IClinicRepository clinicRepository,
        IClinicMembershipRepository membershipRepository,
        IOrganizationMembershipRepository orgMembershipRepository,
        ILiveClinicBookingGateway? liveGateway = null,
        IPatientBookingQuotaService? quotaService = null,
        TimeProvider? timeProvider = null)
    {
        _providerAvailabilityRepository = providerAvailabilityRepository;
        _appointmentRepository = appointmentRepository;
        _clinicRepository = clinicRepository;
        _membershipRepository = membershipRepository;
        _orgMembershipRepository = orgMembershipRepository;
        _liveGateway = liveGateway;
        _quotaService = quotaService;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<AvailableSlotsWithCapabilitiesResult> Handle(
        GetAvailableSlotsWithCapabilitiesQuery request,
        CancellationToken cancellationToken)
    {
        return await SlotQueryExecutor.ExecuteAsync(
            request.ClinicId,
            request.ProviderId,
            request.Date,
            request.ForPatientId,
            _providerAvailabilityRepository,
            _appointmentRepository,
            _clinicRepository,
            _membershipRepository,
            _orgMembershipRepository,
            _liveGateway,
            _quotaService,
            _timeProvider,
            cancellationToken);
    }
}

public sealed class GetAvailableSlotsQueryHandler : IRequestHandler<GetAvailableSlotsQuery, List<AvailableSlotDto>>
{
    private readonly IProviderAvailabilityRepository _providerAvailabilityRepository;
    private readonly IAppointmentRepository _appointmentRepository;
    private readonly IClinicRepository? _clinicRepository;
    private readonly IClinicMembershipRepository? _membershipRepository;
    private readonly IOrganizationMembershipRepository? _orgMembershipRepository;
    private readonly ILiveClinicBookingGateway? _liveGateway;
    private readonly TimeProvider _timeProvider;

    public GetAvailableSlotsQueryHandler(
        IProviderAvailabilityRepository providerAvailabilityRepository,
        IAppointmentRepository appointmentRepository,
        IClinicRepository? clinicRepository = null,
        IClinicMembershipRepository? membershipRepository = null,
        IOrganizationMembershipRepository? orgMembershipRepository = null,
        TimeProvider? timeProvider = null,
        ILiveClinicBookingGateway? liveGateway = null)
    {
        _providerAvailabilityRepository = providerAvailabilityRepository;
        _appointmentRepository = appointmentRepository;
        _clinicRepository = clinicRepository;
        _membershipRepository = membershipRepository;
        _orgMembershipRepository = orgMembershipRepository;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _liveGateway = liveGateway;
    }

    public async Task<List<AvailableSlotDto>> Handle(GetAvailableSlotsQuery request, CancellationToken cancellationToken)
    {
        var result = await SlotQueryExecutor.ExecuteAsync(
            request.ClinicId,
            request.ProviderId,
            request.Date,
            request.ForPatientId,
            _providerAvailabilityRepository,
            _appointmentRepository,
            _clinicRepository,
            _membershipRepository,
            _orgMembershipRepository,
            _liveGateway,
            quotaService: null,
            _timeProvider,
            cancellationToken);

        return result.Slots;
    }
}

internal static class SlotQueryExecutor
{
    public static async Task<AvailableSlotsWithCapabilitiesResult> ExecuteAsync(
        Guid clinicId,
        Guid providerId,
        DateOnly date,
        Guid? forPatientId,
        IProviderAvailabilityRepository providerAvailabilityRepository,
        IAppointmentRepository appointmentRepository,
        IClinicRepository? clinicRepository,
        IClinicMembershipRepository? membershipRepository,
        IOrganizationMembershipRepository? orgMembershipRepository,
        ILiveClinicBookingGateway? liveGateway,
        IPatientBookingQuotaService? quotaService,
        TimeProvider timeProvider,
        CancellationToken cancellationToken)
    {
        Clinic? clinic = null;
        ClinicAccessEvaluation? access = null;
        if (clinicRepository != null)
        {
            clinic = await clinicRepository.GetByIdAsync(clinicId, cancellationToken);
        }

        if (clinic != null)
        {
            access = await ClinicAccessHelper.EvaluateAccessAsync(
                clinic,
                forPatientId,
                membershipRepository,
                orgMembershipRepository,
                cancellationToken);

            if (!access.IsUnlocked)
            {
                return new AvailableSlotsWithCapabilitiesResult(
                    Slots: [],
                    IsClinicOnline: clinic.IsClinicOnline,
                    IsOnlineBookingEnabled: false,
                    IsGated: access.IsGated,
                    IsUnlocked: false,
                    MembershipStatus: access.MembershipStatus,
                    UnavailableReason: access.BlockReason,
                    SupportsTeleconsult: clinic.SupportsTeleconsult,
                    DefaultSlotDurationMinutes: 30,
                    MaxActiveBookingsPerPatient: clinic.MaxActiveBookingsPerPatient > 0 ? clinic.MaxActiveBookingsPerPatient : 2,
                    DoctorIsOnDuty: false,
                    NonAvailabilityReason: access.BlockReason,
                    ActiveGlobalBookings: null,
                    MaxGlobalBookings: null,
                    ActiveClinicBookings: null,
                    CanBookAtClinic: false,
                    LimitReason: null,
                    MaxAdvanceBookingDays: clinic.MaxAdvanceBookingDays is >= 1 and <= 365 ? clinic.MaxAdvanceBookingDays : 30);
            }
        }

        var resolvedProviderId = clinic is not null
            ? ClinicAccessHelper.ResolveClinicProviderId(clinic, providerId)
            : providerId;

        if (liveGateway is not null && clinic is not null)
        {
            var live = await liveGateway.GetCapabilitiesAndSlotsAsync(
                clinic,
                resolvedProviderId,
                date,
                forPatientId,
                cancellationToken);

            PatientBookingQuotaSnapshot? quota = null;
            if (forPatientId.HasValue && forPatientId.Value != Guid.Empty && quotaService is not null)
            {
                quota = await quotaService.GetQuotaAsync(
                    forPatientId.Value,
                    clinic,
                    liveMaxClinicBookings: live.MaxActiveBookingsPerPatient,
                    excludeDraftId: null,
                    cancellationToken);
            }

            // Never fall back to cached slots when clinic is offline or not online-booking-enabled.
            // Global/per-clinic booking limits also never hide slot availability here — only block submission.
            var liveSlots = live.IsOnline && live.IsOnlineBookingEnabled
                ? live.Slots
                    .Where(s =>
                    {
                        if (!BookingScheduleValidation.TryParsePreferredTime(s.Time, out var parsedTime))
                            return true;
                        return !BookingScheduleValidation.IsSlotInPast(date, parsedTime, timeProvider);
                    })
                    .Select(s => new AvailableSlotDto(
                        Id: $"{date:yyyy-MM-dd}-{s.Time}",
                        Time: s.Time,
                        DisplayTime: s.DisplayTime,
                        Period: s.Period,
                        Available: s.Available))
                    .OrderBy(s => s.Time)
                    .ToList()
                : [];

            return new AvailableSlotsWithCapabilitiesResult(
                Slots: liveSlots,
                IsClinicOnline: live.IsOnline,
                IsOnlineBookingEnabled: live.IsOnline && live.IsOnlineBookingEnabled,
                IsGated: clinic.IsGated,
                IsUnlocked: true,
                MembershipStatus: access?.MembershipStatus,
                UnavailableReason: live.UnavailableReason,
                SupportsTeleconsult: live.SupportsTeleconsult,
                DefaultSlotDurationMinutes: live.DefaultSlotDurationMinutes,
                MaxActiveBookingsPerPatient: quota?.MaxClinicBookings ?? live.MaxActiveBookingsPerPatient,
                DoctorIsOnDuty: live.IsDoctorOnDuty,
                NonAvailabilityReason: live.NonAvailabilityReason,
                ActiveGlobalBookings: quota?.ActiveGlobalCount,
                MaxGlobalBookings: quota?.MaxGlobalBookings,
                ActiveClinicBookings: quota?.ActiveClinicCount,
                CanBookAtClinic: quota?.CanBookAtClinic ?? true,
                LimitReason: quota?.LimitReason,
                MaxAdvanceBookingDays: live.MaxAdvanceBookingDays);
        }

        // Local repository evaluation fallback when no live gateway is configured (isolated unit tests).
        var slots = new List<AvailableSlotDto>();
        var dayOfWeek = date.DayOfWeek;

        var availabilities = await providerAvailabilityRepository.FindAsync(
            pa => pa.ClinicHealthcareProviderId == resolvedProviderId && pa.DayOfWeek == dayOfWeek && pa.IsActive,
            cancellationToken);

        var dayStartUtc = BookingScheduleValidation
            .ToManilaDateTimeOffset(date, TimeOnly.MinValue)
            .UtcDateTime;
        var dayEndUtc = BookingScheduleValidation
            .ToManilaDateTimeOffset(date.AddDays(1), TimeOnly.MinValue)
            .UtcDateTime;
        var queryStartUtc = dayStartUtc.AddHours(-12);

        var existingAppointments = await appointmentRepository.FindAsync(
            a => a.ClinicId == clinicId
                        && a.ProviderId == resolvedProviderId
                        && a.Status != AppointmentStatus.Cancelled
                        && a.ScheduledAt >= queryStartUtc
                        && a.ScheduledAt < dayEndUtc,
            cancellationToken);

        const int intervalMinutes = 30;
        foreach (var availability in availabilities)
        {
            var currentTime = availability.StartTime;
            while (currentTime.Add(TimeSpan.FromMinutes(intervalMinutes)) <= availability.EndTime)
            {
                var timeString = currentTime.ToString(@"hh\:mm");
                var id = $"{date:yyyy-MM-dd}-{timeString}";
                var displayTime = DateTime.Today.Add(currentTime).ToString("h:mm tt", CultureInfo.InvariantCulture);
                var period = currentTime.Hours < 12 ? "morning" : currentTime.Hours < 17 ? "afternoon" : "evening";

                var isPast = BookingScheduleValidation.IsSlotInPast(
                    date,
                    TimeOnly.FromTimeSpan(currentTime),
                    timeProvider);

                var slotStartUtc = BookingScheduleValidation
                    .ToManilaDateTimeOffset(date, TimeOnly.FromTimeSpan(currentTime))
                    .UtcDateTime;
                var slotEndUtc = slotStartUtc.AddMinutes(intervalMinutes);

                var isAvailable = !isPast && !existingAppointments.Any(a =>
                {
                    var apptStartUtc = BookingScheduleValidation.NormalizeToUtc(a.ScheduledAt);
                    var duration = a.DurationMinutes > 0 ? a.DurationMinutes : intervalMinutes;
                    var apptEndUtc = apptStartUtc.AddMinutes(duration);
                    return slotStartUtc < apptEndUtc && apptStartUtc < slotEndUtc;
                });

                slots.Add(new AvailableSlotDto(id, timeString, displayTime, period, isAvailable));
                currentTime = currentTime.Add(TimeSpan.FromMinutes(intervalMinutes));
            }
        }

        var ordered = slots.OrderBy(s => s.Time).ToList();
        return new AvailableSlotsWithCapabilitiesResult(
            Slots: ordered,
            IsClinicOnline: clinic?.IsClinicOnline ?? true,
            IsOnlineBookingEnabled: clinic?.SupportsAppointments ?? true,
            IsGated: clinic?.IsGated ?? false,
            IsUnlocked: true,
            MembershipStatus: access?.MembershipStatus,
            UnavailableReason: null,
            SupportsTeleconsult: clinic?.SupportsTeleconsult ?? false,
            DefaultSlotDurationMinutes: intervalMinutes,
            MaxActiveBookingsPerPatient: clinic?.MaxActiveBookingsPerPatient ?? 2,
            DoctorIsOnDuty: ordered.Count > 0,
            NonAvailabilityReason: null,
            ActiveGlobalBookings: null,
            MaxGlobalBookings: null,
            ActiveClinicBookings: null,
            CanBookAtClinic: true,
            LimitReason: null,
            MaxAdvanceBookingDays: clinic?.MaxAdvanceBookingDays is >= 1 and <= 365 ? clinic.MaxAdvanceBookingDays : 30);
    }
}
