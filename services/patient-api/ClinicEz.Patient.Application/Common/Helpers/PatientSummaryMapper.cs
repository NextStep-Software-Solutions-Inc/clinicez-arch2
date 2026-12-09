using ClinicEz.Patient.Application.Common.DTOs;

namespace ClinicEz.Patient.Application.Common.Helpers;

public static class PatientSummaryMapper
{
    public static PatientSummaryDto ToDto(
        Domain.Entities.Patient patient,
        bool isLegacyAccountReclaimed = false) =>
        new(
            patient.Id,
            patient.FirstName,
            patient.MiddleName,
            patient.LastName,
            patient.Suffix,
            patient.Sex?.ToString(),
            patient.DateOfBirth,
            patient.PlaceOfBirth,
            patient.BloodType?.ToString(),
            patient.CivilStatus?.ToString(),
            patient.Nationality,
            patient.Ethnicity,
            patient.Religion,
            patient.PrimaryLanguage,
            patient.EducationLevel?.ToString(),
            patient.Mobile,
            patient.AltPhone,
            patient.Email,
            patient.MessengerHandle,
            PatientAvatarUrlResolver.Resolve(patient),
            patient.ConsentToShareInfo,
            patient.ClinicEzId,
            isLegacyAccountReclaimed);
}
