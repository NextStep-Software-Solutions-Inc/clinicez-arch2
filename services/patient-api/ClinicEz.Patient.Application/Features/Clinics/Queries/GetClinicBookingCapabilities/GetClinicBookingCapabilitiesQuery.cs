using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.BookingDrafts;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop.Contracts;
using MediatR;

namespace ClinicEz.Patient.Application.Features.Clinics.Queries.GetClinicBookingCapabilities;

public sealed record ClinicBookingCapabilitiesDto(
    Guid ClinicId,
    bool IsClinicOnline,
    bool IsOnlineBookingEnabled,
    bool IsGated,
    bool IsUnlocked,
    string? MembershipStatus,
    string? UnavailableReason,
    bool SupportsInPerson,
    bool SupportsTeleconsult,
    decimal? TeleconsultDefaultFee,
    string? TeleconsultPaymentPolicy,
    int DefaultSlotDurationMinutes,
    int MaxActiveBookingsPerPatient,
    int MaxAdvanceBookingDays,
    string DeploymentMode,
    bool DoctorFound,
    bool DoctorIsBookable,
    bool IsDoctorOnDuty,
    string? NonAvailabilityReason,
    int? ActiveGlobalBookings,
    int? MaxGlobalBookings,
    int? ActiveClinicBookings,
    bool CanBookAtClinic,
    string? LimitReason,
    IReadOnlyList<ClinicServiceDto> ActiveServices,
    IReadOnlyList<LiveClinicSlotDto> Slots,
    DateTime EvaluatedAtUtc);

public sealed record GetClinicBookingCapabilitiesQuery(
    Guid ClinicId,
    Guid? ProviderId = null,
    DateOnly? Date = null,
    Guid? ForPatientId = null) : IRequest<ClinicBookingCapabilitiesDto>;

public sealed class GetClinicBookingCapabilitiesQueryHandler
    : IRequestHandler<GetClinicBookingCapabilitiesQuery, ClinicBookingCapabilitiesDto>
{
    private readonly IClinicRepository _clinicRepository;
    private readonly IClinicMembershipRepository _membershipRepository;
    private readonly IOrganizationMembershipRepository _orgMembershipRepository;
    private readonly ILiveClinicBookingGateway _liveGateway;
    private readonly IPatientBookingQuotaService? _quotaService;
    private readonly TimeProvider _timeProvider;

    public GetClinicBookingCapabilitiesQueryHandler(
        IClinicRepository clinicRepository,
        IClinicMembershipRepository membershipRepository,
        IOrganizationMembershipRepository orgMembershipRepository,
        ILiveClinicBookingGateway liveGateway,
        IPatientBookingQuotaService? quotaService = null,
        TimeProvider? timeProvider = null)
    {
        _clinicRepository = clinicRepository;
        _membershipRepository = membershipRepository;
        _orgMembershipRepository = orgMembershipRepository;
        _liveGateway = liveGateway;
        _quotaService = quotaService;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<ClinicBookingCapabilitiesDto> Handle(
        GetClinicBookingCapabilitiesQuery request,
        CancellationToken cancellationToken)
    {
        var clinic = await _clinicRepository.GetByIdAsync(request.ClinicId, cancellationToken)
            ?? throw new NotFoundException($"Clinic '{request.ClinicId}' was not found.");

        var access = await ClinicAccessHelper.EvaluateAccessAsync(
            clinic,
            request.ForPatientId,
            _membershipRepository,
            _orgMembershipRepository,
            cancellationToken);

        var resolvedProviderId = request.ProviderId.HasValue
            ? ClinicAccessHelper.ResolveClinicProviderId(clinic, request.ProviderId.Value)
            : (Guid?)null;

        // If gated & locked, still probe clinic online status / teleconsult metadata without leaking doctor slots.
        var live = await _liveGateway.GetCapabilitiesAndSlotsAsync(
            clinic,
            access.IsUnlocked ? resolvedProviderId : null,
            access.IsUnlocked ? request.Date : null,
            request.ForPatientId,
            cancellationToken);

        PatientBookingQuotaSnapshot? quota = null;
        if (request.ForPatientId.HasValue && request.ForPatientId.Value != Guid.Empty && _quotaService is not null)
        {
            quota = await _quotaService.GetQuotaAsync(
                request.ForPatientId.Value,
                clinic,
                liveMaxClinicBookings: live.MaxActiveBookingsPerPatient,
                excludeDraftId: null,
                cancellationToken);
        }

        var isOnlineBookingEnabled = live.IsOnline && live.IsOnlineBookingEnabled && access.IsUnlocked;
        var unavailableReason = !access.IsUnlocked
            ? access.BlockReason
            : live.UnavailableReason;

        return new ClinicBookingCapabilitiesDto(
            ClinicId: clinic.Id,
            IsClinicOnline: live.IsOnline,
            IsOnlineBookingEnabled: isOnlineBookingEnabled,
            IsGated: access.IsGated,
            IsUnlocked: access.IsUnlocked,
            MembershipStatus: access.MembershipStatus,
            UnavailableReason: unavailableReason,
            SupportsInPerson: live.SupportsInPerson,
            SupportsTeleconsult: live.SupportsTeleconsult,
            TeleconsultDefaultFee: live.TeleconsultDefaultFee,
            TeleconsultPaymentPolicy: live.TeleconsultPaymentPolicy,
            DefaultSlotDurationMinutes: live.DefaultSlotDurationMinutes,
            MaxActiveBookingsPerPatient: quota?.MaxClinicBookings ?? live.MaxActiveBookingsPerPatient,
            MaxAdvanceBookingDays: live.MaxAdvanceBookingDays,
            DeploymentMode: string.IsNullOrWhiteSpace(clinic.DeploymentMode) ? "SharedCloud" : clinic.DeploymentMode,
            DoctorFound: access.IsUnlocked && live.DoctorFound,
            DoctorIsBookable: access.IsUnlocked && live.DoctorIsBookable,
            IsDoctorOnDuty: access.IsUnlocked && live.IsDoctorOnDuty,
            NonAvailabilityReason: access.IsUnlocked ? live.NonAvailabilityReason : access.BlockReason,
            ActiveGlobalBookings: quota?.ActiveGlobalCount,
            MaxGlobalBookings: quota?.MaxGlobalBookings,
            ActiveClinicBookings: quota?.ActiveClinicCount,
            CanBookAtClinic: quota?.CanBookAtClinic ?? true,
            LimitReason: quota?.LimitReason,
            ActiveServices: access.IsUnlocked ? live.ActiveServices : [],
            Slots: access.IsUnlocked ? live.Slots : [],
            EvaluatedAtUtc: live.EvaluatedAtUtc == default ? _timeProvider.GetUtcNow().UtcDateTime : live.EvaluatedAtUtc);
    }
}
