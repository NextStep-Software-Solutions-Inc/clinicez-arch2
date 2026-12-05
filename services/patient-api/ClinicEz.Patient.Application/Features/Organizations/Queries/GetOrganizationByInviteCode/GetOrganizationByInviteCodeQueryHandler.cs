using MediatR;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Application.Features.Clinics;
using ClinicEz.Patient.Domain.Interfaces;

namespace ClinicEz.Patient.Application.Features.Organizations.Queries.GetOrganizationByInviteCode;

public sealed class GetOrganizationByInviteCodeQueryHandler
    : IRequestHandler<GetOrganizationByInviteCodeQuery, OrganizationDetailDto?>
{
    private readonly IOrganizationRepository _repo;
    private readonly TimeProvider _timeProvider;

    public GetOrganizationByInviteCodeQueryHandler(IOrganizationRepository repo, TimeProvider? timeProvider = null)
    {
        _repo = repo;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<OrganizationDetailDto?> Handle(
        GetOrganizationByInviteCodeQuery request, CancellationToken cancellationToken)
    {
        var org = await _repo.GetByInviteCodeAsync(request.InviteCode, cancellationToken);
        if (org is null) return null;

        var utcNow = _timeProvider.GetUtcNow().UtcDateTime;
        var clinics = org.ClinicLinks
            .Where(l => l.IsActive)
            .Select(l => new ClinicSummaryDto(
                l.Clinic.Id, l.Clinic.Name, l.Clinic.Description, l.Clinic.Address,
                l.Clinic.IsPublic, l.Clinic.SupportsAppointments,
                l.Clinic.LogoUrl, l.Clinic.CoverImageUrl,
                l.Clinic.SpecialtiesJson, l.Clinic.RequiredShareFieldsJson, l.Clinic.FeaturedScore, l.Clinic.ActiveMemberCount,
                SupportsTeleconsult: l.Clinic.SupportsTeleconsult,
                IsClinicOnline: ClinicAccessHelper.IsClinicEffectivelyOnline(l.Clinic, utcNow),
                DeploymentMode: l.Clinic.DeploymentMode,
                MaxActiveBookingsPerPatient: l.Clinic.MaxActiveBookingsPerPatient,
                MaxAdvanceBookingDays: l.Clinic.MaxAdvanceBookingDays,
                Latitude: l.Clinic.Latitude,
                Longitude: l.Clinic.Longitude))
            .ToList().AsReadOnly();

        return new OrganizationDetailDto(
            org.Id, org.Slug, org.Name, org.Description, org.IsPublic,
            org.LogoUrl, org.CoverImageUrl, org.AddressHint,
            org.PrivacyPolicyUrl, org.TermsAndConditionsUrl,
            org.RequiredShareFieldsJson, org.RolesJson,
            org.FeaturedScore, org.ActiveMemberCount, clinics,
            org.Latitude, org.Longitude);
    }
}
