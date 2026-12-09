using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Application.Common.Helpers;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Patient.Application.Features.Patients.Queries.GetPatientMe;

public sealed class GetPatientMeQueryHandler : IRequestHandler<GetPatientMeQuery, PatientMeDto?>
{
    private readonly IPatientRepository _patientRepository;
    private readonly IUnitOfWork? _unitOfWork;

    public GetPatientMeQueryHandler(IPatientRepository patientRepository, IUnitOfWork? unitOfWork = null)
    {
        _patientRepository = patientRepository;
        _unitOfWork = unitOfWork;
    }

    public async Task<PatientMeDto?> Handle(GetPatientMeQuery request, CancellationToken cancellationToken)
    {
        var reclaimedNow = false;
        var patient = await _patientRepository.GetForMeByClerkUserIdAsync(request.ClerkUserId, cancellationToken);
        if (patient is null && _unitOfWork is not null && request.VerifiedEmails is { Count: > 0 })
        {
            var unlinked = await _patientRepository.GetSingleUnlinkedByVerifiedEmailsAsync(
                request.VerifiedEmails, cancellationToken);
            if (unlinked is not null)
            {
                unlinked.ClerkUserId = request.ClerkUserId;
                unlinked.UpdatedAt = DateTime.UtcNow;
                unlinked.UpdatedBy = "System:ClerkEmailReclaim";
                _patientRepository.Update(unlinked);
                try
                {
                    await _unitOfWork.SaveChangesAsync(cancellationToken);
                    reclaimedNow = true;
                }
                catch (DbUpdateException ex) when (ClerkReclaimConcurrencyHelper.IsUniqueOrConcurrencyConflict(ex))
                {
                    _unitOfWork.ClearChangeTracker();
                    patient = await _patientRepository.GetForMeByClerkUserIdAsync(request.ClerkUserId, cancellationToken);
                    if (patient is null)
                        throw;
                }

                patient ??= await _patientRepository.GetForMeByClerkUserIdAsync(request.ClerkUserId, cancellationToken);
            }
        }

        if (patient is null) return null;

        var addresses = patient.Addresses
            .Where(a => !a.IsDeleted)
            .OrderByDescending(a => a.IsPrimary)
            .ThenByDescending(a => a.UpdatedAt ?? a.CreatedAt)
            .Select(PatientAddressHelper.ToDto)
            .ToList().AsReadOnly();

        var primaryAddressEntity = patient.Addresses.FirstOrDefault(a => a.IsPrimary) 
                                   ?? patient.Addresses.FirstOrDefault();
        var formattedAddress = FormatAddress(primaryAddressEntity);

        var governmentIds = patient.GovernmentIds
            .Select(g => new PatientGovernmentIdDto(
                g.Id, g.ClientId, g.IdType.ToString().ToUpperInvariant(), g.IdNumber,
                g.IssuedAt, g.ExpiresAt, g.UpdatedAt,
                g.PhilhealthCategory, g.SponsorPin, g.SponsorLastName, g.SponsorFirstName,
                g.SponsorMiddleName, g.SponsorSuffix, g.SponsorDob, g.SponsorRelationship,
                g.DisabilityType, g.HmoProvider, g.HmoPlanType))
            .ToList().AsReadOnly();

        var philHealthPin = patient.GovernmentIds
            .FirstOrDefault(g => g.IdType == GovernmentIdType.PhilHealth)?.IdNumber;

        var allergies = patient.Allergies
            .Select(a => new PatientAllergyDto(
                a.Id, a.ClientId, a.AllergenName, a.AllergyType.ToString(), a.Severity.ToString(),
                a.Reaction, a.OnsetDate, a.Notes, a.UpdatedAt))
            .ToList().AsReadOnly();

        var clinicMemberships = (patient.ClinicMemberships ?? [])
            .Where(m => !m.IsDeleted && (m.Status == ClinicMembershipStatus.Active || m.Status == ClinicMembershipStatus.Pending))
            .Select(m => MapMembership(m, patient, isSelf: true))
            .Concat((patient.ManagedDependents ?? [])
                .Where(d => !d.IsDeleted)
                .SelectMany(d => (d.ClinicMemberships ?? [])
                    .Where(m => !m.IsDeleted && (m.Status == ClinicMembershipStatus.Active || m.Status == ClinicMembershipStatus.Pending))
                    .Select(m => MapMembership(m, d, isSelf: false))))
            .ToList()
            .AsReadOnly();

        return new PatientMeDto(
            Id: patient.Id,
            ClinicEzId: patient.ClinicEzId,
            FirstName: patient.FirstName,
            MiddleName: patient.MiddleName,
            LastName: patient.LastName,
            Suffix: patient.Suffix,
            Sex: patient.Sex?.ToString(),
            DateOfBirth: patient.DateOfBirth,
            CivilStatus: patient.CivilStatus?.ToString(),
            ContactNumber: patient.Mobile ?? patient.AltPhone,
            Mobile: patient.Mobile,
            Email: patient.Email,
            Address: formattedAddress,
            Addresses: addresses,
            PhilHealthPin: philHealthPin,
            GovernmentIds: governmentIds,
            Allergies: allergies,
            IsLegacyAccountReclaimed: reclaimedNow || string.Equals(patient.UpdatedBy, "System:ClerkEmailReclaim", StringComparison.Ordinal),
            ClinicMemberships: clinicMemberships
        );
    }

    private static PatientClinicMembershipSummaryDto MapMembership(
        ClinicMembership m,
        Domain.Entities.Patient owner,
        bool isSelf) => new(
            ClinicId: m.ClinicId,
            ClinicSlug: m.Clinic?.Slug,
            ClinicName: m.Clinic?.Name,
            Status: m.Status.ToString(),
            IsSelf: isSelf,
            PatientId: owner.Id,
            PatientFirstName: owner.FirstName,
            PatientLastName: owner.LastName,
            PatientDateOfBirth: owner.DateOfBirth,
            ClinicEzId: owner.ClinicEzId);

    private static string? FormatAddress(PatientAddress? address)
    {
        if (address is null) return null;
        var parts = new[]
        {
            address.HouseStreet,
            address.Barangay,
            address.CityMunicipality,
            address.Province,
            address.Region,
            address.ZipCode
        }
        .Where(p => !string.IsNullOrWhiteSpace(p))
        .Select(p => p!.Trim());

        var formatted = string.Join(", ", parts);
        return string.IsNullOrWhiteSpace(formatted) ? null : formatted;
    }
}
