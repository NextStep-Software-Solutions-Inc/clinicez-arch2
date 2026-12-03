using ClinicEz.Shared.Exceptions;
using MediatR;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Domain.Interfaces;

namespace ClinicEz.Patient.Application.Features.Patients.Queries.GetPatientProfile;

public sealed class GetPatientProfileQueryHandler : IRequestHandler<GetPatientProfileQuery, PatientProfileDto>
{
    private readonly IPatientRepository _patientRepository;

    public GetPatientProfileQueryHandler(IPatientRepository patientRepository)
        => _patientRepository = patientRepository;

    public async Task<PatientProfileDto> Handle(GetPatientProfileQuery request, CancellationToken cancellationToken)
    {
        var patient = await _patientRepository.GetWithProfileAsync(request.PatientId, cancellationToken)
            ?? throw new NotFoundException($"Patient '{request.PatientId}' was not found.");

        var demographics = new PatientSummaryDto(
            patient.Id,
            patient.FirstName, patient.MiddleName, patient.LastName, patient.Suffix,
            patient.Sex?.ToString(), patient.DateOfBirth, patient.PlaceOfBirth,
            patient.BloodType?.ToString(), patient.CivilStatus?.ToString(),
            patient.Nationality, patient.Ethnicity, patient.Religion, patient.PrimaryLanguage,
            patient.EducationLevel?.ToString(),
            patient.Mobile, patient.AltPhone, patient.Email, patient.MessengerHandle,
            ClinicEz.Patient.Application.Common.Helpers.PatientAvatarUrlResolver.Resolve(patient),
            patient.ConsentToShareInfo,
            patient.ClinicEzId);

        var addresses = patient.Addresses
            .Where(a => !a.IsDeleted)
            .OrderByDescending(a => a.IsPrimary)
            .ThenByDescending(a => a.UpdatedAt ?? a.CreatedAt)
            .Select(ClinicEz.Patient.Application.Common.Helpers.PatientAddressHelper.ToDto)
            .ToList().AsReadOnly();

        var emergencyContacts = patient.EmergencyContacts
            .Select(e => new EmergencyContactDto(
                e.Id, e.ClientId, e.FullName, e.Relationship,
                e.Mobile, e.AltPhone, e.IsPrimary, e.UpdatedAt))
            .ToList().AsReadOnly();

        return new PatientProfileDto(demographics, addresses, emergencyContacts);
    }
}
