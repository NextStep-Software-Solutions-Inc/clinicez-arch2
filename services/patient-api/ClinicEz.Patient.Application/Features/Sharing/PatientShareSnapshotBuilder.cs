using System.Globalization;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interoperability;

namespace ClinicEz.Patient.Application.Features.Sharing;

/// <summary>The part of a patient's record a grant covers, shaped for the interop contract.</summary>
public sealed record PatientShareContent(ShareDemographicsDto? Demographics, List<ShareItemDto> Items);

/// <summary>Builds the scoped snapshot a facility receives when it redeems a share token: only the categories the patient ticked.</summary>
public sealed class PatientShareSnapshotBuilder
{
    private const int MaxVitals = 20;
    private const int MaxDocuments = 50;
    private const int MaxDetailLength = 1000;

    private readonly IPatientRepository _patients;
    private readonly IPatientDocumentRepository _documents;

    public PatientShareSnapshotBuilder(IPatientRepository patients, IPatientDocumentRepository documents)
    {
        _patients = patients;
        _documents = documents;
    }

    private const SharingScopes PersonalIdentityScopes =
        SharingScopes.Demographics |
        SharingScopes.GovernmentIds |
        SharingScopes.Addresses |
        SharingScopes.EmergencyContacts;

    public async Task<PatientShareContent?> BuildAsync(Guid patientId, SharingScopes scopes, CancellationToken cancellationToken)
    {
        var patient = await _patients.GetWithProfileAsync(patientId, cancellationToken);
        if (patient is null)
            return null;

        var items = new List<ShareItemDto>();

        if (scopes.HasFlag(SharingScopes.Allergies))
            items.AddRange(patient.Allergies.Select(AllergyItem));

        if (scopes.HasFlag(SharingScopes.Medications))
            items.AddRange(patient.Medications.Where(m => m.IsCurrentlyTaking).Select(MedicationItem));

        if (scopes.HasFlag(SharingScopes.Conditions))
        {
            items.AddRange(patient.ChronicConditions.Select(ChronicConditionItem));
            items.AddRange(patient.PastIllnesses.Select(PastIllnessItem));
        }

        if (scopes.HasFlag(SharingScopes.SurgicalHistory))
            items.AddRange(patient.SurgicalHistories.Select(SurgicalHistoryItem));

        if (scopes.HasFlag(SharingScopes.FamilyHistory))
            items.AddRange(patient.FamilyHistories.Select(FamilyHistoryItem));

        if (scopes.HasFlag(SharingScopes.SocialHistory) && patient.SocialHistory is not null)
            items.Add(SocialHistoryItem(patient.SocialHistory, patient.Occupation, patient.EducationLevel));

        if (scopes.HasFlag(SharingScopes.Disabilities))
            items.AddRange(patient.Disabilities.Select(DisabilityItem));

        if (scopes.HasFlag(SharingScopes.TravelHistory))
            items.AddRange(patient.TravelHistories.Select(TravelHistoryItem));

        if (scopes.HasFlag(SharingScopes.ReproductiveHealth))
        {
            if (patient.ObstetricProfile is not null)
                items.Add(ObstetricProfileItem(patient.ObstetricProfile));
            items.AddRange(patient.Pregnancies.Select(PregnancyItem));
            items.AddRange(patient.ContraceptiveHistories.Select(ContraceptiveItem));
            if (patient.MaleReproductive is not null)
                items.Add(MaleReproductiveItem(patient.MaleReproductive));
        }

        if (scopes.HasFlag(SharingScopes.MentalHealth) && patient.MentalHealthProfile is not null)
            items.Add(MentalHealthItem(patient.MentalHealthProfile));

        if (scopes.HasFlag(SharingScopes.DentalVision) && patient.DentalVision is not null)
            items.Add(DentalVisionItem(patient.DentalVision));

        if (scopes.HasFlag(SharingScopes.Immunizations))
        {
            items.AddRange(patient.ImmunizationsSelf.Select(SelfImmunizationItem));
            var administered = await _patients.GetVaccinationsAdministeredAsync(patientId, cancellationToken) ?? [];
            items.AddRange(administered.Select(AdministeredVaccinationItem));
        }

        if (scopes.HasFlag(SharingScopes.LabResults))
        {
            var reports = await _documents.GetLabReportsAsync(patientId, cancellationToken) ?? [];
            items.AddRange(reports.Take(MaxDocuments).Select(ReportItem));
        }

        if (scopes.HasFlag(SharingScopes.ImagingResults))
        {
            var imaging = await _patients.GetRecentImagingResultsAsync(patientId, MaxDocuments, cancellationToken) ?? [];
            items.AddRange(imaging.Select(ImagingItem));
        }

        if (scopes.HasFlag(SharingScopes.Prescriptions))
        {
            var prescriptions = await _documents.GetPrescriptionsAsync(patientId, cancellationToken) ?? [];
            items.AddRange(prescriptions.Take(MaxDocuments).Select(PrescriptionItem));
        }

        if (scopes.HasFlag(SharingScopes.Vitals))
        {
            var vitals = await _patients.GetRecentVitalsAsync(patientId, MaxVitals, cancellationToken) ?? [];
            items.AddRange(vitals.Select(VitalsItem));
        }

        if (scopes.HasFlag(SharingScopes.Consultations))
        {
            var consultations = await _patients.GetRecentConsultationsAsync(patientId, MaxVitals, cancellationToken) ?? [];
            items.AddRange(consultations.Select(ConsultationItem));
        }

        if (scopes.HasFlag(SharingScopes.PhysicalExams))
        {
            var exams = await _patients.GetPhysicalExamProfilesAsync(patientId, MaxVitals, cancellationToken) ?? [];
            items.AddRange(exams.Select(PhysicalExamItem));
        }

        if (scopes.HasFlag(SharingScopes.NcdQuestionnaire) && patient.NcdQuestionnaire is not null)
            items.Add(NcdQuestionnaireItem(patient.NcdQuestionnaire));

        if (scopes.HasFlag(SharingScopes.ClinicalAssessments))
        {
            var assessments = await _patients.GetClinicalAssessmentsAsync(patientId, MaxDocuments, cancellationToken) ?? [];
            items.AddRange(assessments.Select(ClinicalAssessmentItem));
        }

        return new PatientShareContent(
            (scopes & PersonalIdentityScopes) != SharingScopes.None ? Demographics(patient, scopes) : null,
            items);
    }

    private static ShareDemographicsDto Demographics(Domain.Entities.Patient patient, SharingScopes scopes)
    {
        var includeCore = scopes.HasFlag(SharingScopes.Demographics);
        var includeGovIds = scopes.HasFlag(SharingScopes.GovernmentIds);
        var includeAddresses = scopes.HasFlag(SharingScopes.Addresses);
        var includeEmergencyContacts = scopes.HasFlag(SharingScopes.EmergencyContacts);

        var primaryAddress = includeAddresses
            ? patient.Addresses.FirstOrDefault(a => a.IsPrimary) ?? patient.Addresses.FirstOrDefault()
            : null;
        var philHealth = includeGovIds
            ? patient.GovernmentIds.FirstOrDefault(g => g.IdType == GovernmentIdType.PhilHealth)
            : null;
        var seniorId = includeGovIds
            ? patient.GovernmentIds.FirstOrDefault(g => g.IdType == GovernmentIdType.SeniorCitizen)
            : null;
        var disabilityId = includeGovIds
            ? patient.GovernmentIds.FirstOrDefault(g => g.IdType == GovernmentIdType.PWD)
            : null;

        var addresses = !includeAddresses || patient.Addresses.Count == 0
            ? null
            : patient.Addresses
                .OrderByDescending(a => a.IsPrimary)
                .Select(a => new ShareAddressDto
                {
                    AddressType = a.Type.ToString(),
                    IsPrimary = a.IsPrimary,
                    IsSameAsPermanent = a.IsSameAsPermanent,
                    StreetAddress = FirstNonEmpty(a.HouseStreet, a.StreetAddress),
                    Barangay = FirstNonEmpty(a.BarangayName, a.Barangay),
                    CityMunicipality = FirstNonEmpty(a.CityMunicipalityName, a.CityMunicipality),
                    Province = FirstNonEmpty(a.ProvinceName, a.Province),
                    Region = FirstNonEmpty(a.RegionName, a.Region),
                    ZipCode = a.ZipCode,
                    Country = a.Country,
                    RegionPsgc = a.RegionPsgc,
                    ProvincePsgc = a.ProvincePsgc,
                    CityMunicipalityPsgc = a.CityMunicipalityPsgc,
                    BarangayPsgc = a.BarangayPsgc
                })
                .ToList();

        var emergencyContacts = !includeEmergencyContacts || patient.EmergencyContacts.Count == 0
            ? null
            : patient.EmergencyContacts
                .OrderByDescending(c => c.IsPrimary)
                .Select(c => new ShareEmergencyContactDto
                {
                    FullName = c.FullName,
                    Relationship = c.Relationship,
                    Mobile = c.Mobile,
                    AltPhone = c.AltPhone,
                    IsPrimary = c.IsPrimary
                })
                .ToList();

        return new ShareDemographicsDto
        {
            FirstName = includeCore ? patient.FirstName : null,
            MiddleName = includeCore ? patient.MiddleName : null,
            LastName = includeCore ? patient.LastName : null,
            Suffix = includeCore ? patient.Suffix : null,
            FullName = includeCore ? (Join(" ", patient.FirstName, patient.MiddleName, patient.LastName, patient.Suffix) ?? string.Empty) : string.Empty,
            DateOfBirth = includeCore ? patient.DateOfBirth?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : null,
            Sex = includeCore ? patient.Sex?.ToString() : null,
            BloodType = includeCore ? FormatBloodType(patient.BloodType) : null,
            CivilStatus = includeCore ? patient.CivilStatus?.ToString() : null,
            Nationality = includeCore ? patient.Nationality : null,
            Religion = includeCore ? patient.Religion : null,
            EducationLevel = includeCore ? patient.EducationLevel?.ToString() : null,
            Occupation = includeCore ? patient.Occupation?.Occupation : null,
            MobileNumber = includeCore ? patient.Mobile : null,
            AlternatePhone = includeCore ? patient.AltPhone : null,
            Email = includeCore ? patient.Email : null,
            Address = !includeAddresses || primaryAddress is null
                ? null
                : Join(
                    ", ",
                    FirstNonEmpty(primaryAddress.HouseStreet, primaryAddress.StreetAddress),
                    FirstNonEmpty(primaryAddress.BarangayName, primaryAddress.Barangay),
                    FirstNonEmpty(primaryAddress.CityMunicipalityName, primaryAddress.CityMunicipality),
                    FirstNonEmpty(primaryAddress.ProvinceName, primaryAddress.Province),
                    primaryAddress.ZipCode),
            PhilHealthPin = philHealth?.IdNumber,
            PhilHealthCategory = philHealth?.PhilhealthCategory,
            PhilHealthSponsorPin = philHealth?.SponsorPin,
            PhilHealthSponsorFirstName = philHealth?.SponsorFirstName,
            PhilHealthSponsorMiddleName = philHealth?.SponsorMiddleName,
            PhilHealthSponsorLastName = philHealth?.SponsorLastName,
            PhilHealthSponsorSuffix = philHealth?.SponsorSuffix,
            PhilHealthSponsorDob = philHealth?.SponsorDob?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            PhilHealthSponsorRelationship = philHealth?.SponsorRelationship,
            SeniorCitizenId = seniorId?.IdNumber,
            PersonWithDisabilityId = disabilityId?.IdNumber,
            Addresses = addresses,
            EmergencyContacts = emergencyContacts
        };
    }

    private static ShareItemDto AllergyItem(PatientAllergy a) => Item(
        "allergy",
        a.AllergenName,
        Detail(a.Severity.ToString(), a.Reaction),
        AtStartOfDay(a.OnsetDate),
        category: a.AllergyType.ToString(),
        severity: a.Severity.ToString(),
        notes: a.Notes,
        attributes: Attrs(("reaction", a.Reaction)));

    private static ShareItemDto MedicationItem(PatientMedication m) => Item(
        "medication",
        m.MedicationName,
        Detail(m.Dosage, m.Frequency, m.Route),
        AtStartOfDay(m.StartDate),
        status: m.IsCurrentlyTaking ? "Active" : "Stopped",
        notes: m.Notes,
        endOrResolvedAtUtc: AtStartOfDay(m.EndDate),
        attributes: Attrs(
            ("genericName", m.GenericName),
            ("dosage", m.Dosage),
            ("frequency", m.Frequency),
            ("route", m.Route),
            ("prescribedBy", m.PrescribedBy),
            ("purpose", m.Purpose),
            ("isCurrentlyTaking", m.IsCurrentlyTaking ? "true" : "false")));

    private static ShareItemDto ChronicConditionItem(PatientChronicCondition c) => Item(
        "condition",
        c.ConditionName,
        Detail("Chronic", c.IsControlled ? "controlled" : "not controlled", c.TreatmentNotes),
        AtStartOfDay(c.DiagnosedAt),
        category: "Chronic",
        status: "Active",
        notes: Join("; ", c.TreatmentNotes, string.IsNullOrWhiteSpace(c.CurrentMedications) ? null : $"Current medications: {c.CurrentMedications}"),
        attributes: Attrs(
            ("isChronic", "true"),
            ("isControlled", c.IsControlled ? "true" : "false"),
            ("currentMedications", c.CurrentMedications)));

    private static ShareItemDto PastIllnessItem(PatientPastIllness i) => Item(
        "condition",
        i.IllnessName,
        Detail("Past illness", i.TreatmentReceived),
        AtStartOfDay(i.DiagnosedAt),
        category: "PastIllness",
        status: i.ResolvedAt.HasValue ? "Resolved" : "Active",
        notes: Join("; ", i.TreatmentReceived, i.Notes),
        endOrResolvedAtUtc: AtStartOfDay(i.ResolvedAt),
        attributes: Attrs(
            ("isChronic", "false"),
            ("treatmentReceived", i.TreatmentReceived)));

    private static ShareItemDto SurgicalHistoryItem(PatientSurgicalHistory s) => Item(
        "surgicalHistory",
        s.ProcedureName,
        Detail(s.Hospital, s.SurgeonName, s.Complications),
        AtStartOfDay(s.SurgeryDate),
        notes: s.Notes,
        attributes: Attrs(
            ("surgeonName", s.SurgeonName),
            ("hospital", s.Hospital),
            ("anesthesiaType", s.AnesthesiaType),
            ("complications", s.Complications)));

    private static ShareItemDto FamilyHistoryItem(PatientFamilyHistory f) => Item(
        "familyHistory",
        f.ConditionName,
        Detail(f.Relation.ToString(), f.AgeOfOnset is { } age ? $"onset age {age}" : null, f.IsDeceased ? "deceased" : null),
        null,
        category: f.Relation.ToString(),
        notes: f.Notes,
        attributes: Attrs(
            ("relation", f.Relation.ToString()),
            ("ageOfOnset", f.AgeOfOnset?.ToString(CultureInfo.InvariantCulture)),
            ("isDeceased", f.IsDeceased ? "true" : "false")));

    private static ShareItemDto SocialHistoryItem(
        PatientSocialHistory s,
        PatientOccupation? occupation,
        EducationLevel? educationLevel) => Item(
        "socialHistory",
        "Social History",
        Detail(
            s.SmokingStatus is { } sm ? $"Smoking: {sm}" : null,
            s.AlcoholUse is { } al ? $"Alcohol: {al}" : null,
            s.ActivityLevel is { } act ? $"Activity: {act}" : null),
        null,
        attributes: Attrs(
            ("smokingStatus", s.SmokingStatus?.ToString()),
            ("cigsPerDay", s.CigsPerDay?.ToString(CultureInfo.InvariantCulture)),
            ("packYears", s.PackYears?.ToString(CultureInfo.InvariantCulture)),
            ("quitDate", s.QuitDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)),
            ("otherTobaccoProducts", s.OtherTobaccoProducts),
            ("alcoholUse", s.AlcoholUse?.ToString()),
            ("alcoholType", s.AlcoholType),
            ("alcoholFrequencyDaysPerWeek", s.AlcoholFrequencyDaysPerWeek?.ToString(CultureInfo.InvariantCulture)),
            ("alcoholQuantityPerOccasion", s.AlcoholQuantityPerOccasion?.ToString(CultureInfo.InvariantCulture)),
            ("usesSubstances", s.UsesSubstances ? "true" : "false"),
            ("substanceName", s.SubstanceName),
            ("substanceRoute", s.SubstanceRoute),
            ("substanceFrequency", s.SubstanceFrequency),
            ("activityLevel", s.ActivityLevel?.ToString()),
            ("exerciseType", s.ExerciseType),
            ("exerciseFrequencyDaysPerWeek", s.ExerciseFrequencyDaysPerWeek?.ToString(CultureInfo.InvariantCulture)),
            ("dietPattern", s.DietPattern),
            ("foodRestrictions", s.FoodRestrictions),
            ("sleepAvgHours", s.SleepAvgHours?.ToString(CultureInfo.InvariantCulture)),
            ("sleepQuality", s.SleepQuality?.ToString()),
            ("isSexuallyActive", s.IsSexuallyActive.HasValue ? (s.IsSexuallyActive.Value ? "true" : "false") : null),
            ("waterIntake", s.WaterIntake),
            ("occupationalHazards", s.OccupationalHazards),
            ("occupation", occupation?.Occupation),
            ("industry", occupation?.Industry),
            ("educationLevel", educationLevel?.ToString())));

    private static ShareItemDto ObstetricProfileItem(PatientObstetricProfile ob)
    {
        var menarcheAge = ParseStructuredNoteInt(ob.Notes, "Age at menarche:", "Menarche age:");
        var periodDurationDays = ParseStructuredNoteInt(ob.Notes, "Cycle duration:", "Menstrual duration:", "Period duration:");
        var menopauseAge = ParseStructuredNoteInt(ob.Notes, "Age at menopause:");
        var dysmenorrheaSeverity = ParseStructuredNoteToken(ob.Notes, "Dysmenorrhea:");
        var menopausalStatus = ParseStructuredNoteToken(ob.Notes, "Menopausal:");
        var deliveryType = ParseStructuredNoteToken(ob.Notes, "Delivery type:");
        var pihToken = ParseStructuredNoteToken(ob.Notes, "PIH:");
        var hadPreEclampsiaHypertension = pihToken is null
            ? (bool?)null
            : string.Equals(pihToken, "Yes", StringComparison.OrdinalIgnoreCase)
              || string.Equals(pihToken, "true", StringComparison.OrdinalIgnoreCase);
        var contraceptiveMethod = ParseStructuredNoteToken(ob.Notes, "Contraceptive:");

        return Item(
            "obstetricProfile",
            "Obstetric & Reproductive Profile",
            Detail(
                ob.Gravida.HasValue || ob.Para.HasValue ? $"G{ob.Gravida ?? 0}P{ob.Para ?? 0}" : null,
                ob.LastMenstrualPeriod is { } lmp ? $"LMP {lmp:yyyy-MM-dd}" : null,
                ob.IsPregnant ? "Currently pregnant" : null),
            AtStartOfDay(ob.LastMenstrualPeriod),
            notes: ob.Notes,
            attributes: Attrs(
                ("gravida", ob.Gravida?.ToString(CultureInfo.InvariantCulture)),
                ("para", ob.Para?.ToString(CultureInfo.InvariantCulture)),
                ("abortusCount", ob.AbortusCount?.ToString(CultureInfo.InvariantCulture)),
                ("livingChildren", ob.LivingChildren?.ToString(CultureInfo.InvariantCulture)),
                ("lastMenstrualPeriod", ob.LastMenstrualPeriod?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)),
                ("menarche", ob.Menarche?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)),
                ("menarcheAge", menarcheAge?.ToString(CultureInfo.InvariantCulture)),
                ("periodDurationDays", periodDurationDays?.ToString(CultureInfo.InvariantCulture)),
                ("menopauseAge", menopauseAge?.ToString(CultureInfo.InvariantCulture)),
                ("menopausalStatus", menopausalStatus),
                ("dysmenorrheaSeverity", dysmenorrheaSeverity),
                ("deliveryType", deliveryType),
                ("hadPreEclampsiaHypertension", hadPreEclampsiaHypertension.HasValue ? (hadPreEclampsiaHypertension.Value ? "true" : "false") : null),
                ("contraceptiveMethod", contraceptiveMethod),
                ("isPregnant", ob.IsPregnant ? "true" : "false"),
                ("menstrualCycleLengthDays", ob.MenstrualCycleLengthDays?.ToString(CultureInfo.InvariantCulture)),
                ("hasDysmenorrhea", ob.HasDysmenorrhea ? "true" : "false")));
    }

    private static ShareItemDto DisabilityItem(PatientDisability d) => Item(
        "disability",
        FirstNonEmpty(d.Classification, d.BodyPart) ?? "Disability",
        Detail(d.BodyPart, d.Classification, d.IsPwdCertified ? "PWD certified" : null),
        null,
        category: d.Classification,
        status: d.IsPwdCertified ? "PWD Certified" : null,
        attributes: Attrs(
            ("bodyPart", d.BodyPart),
            ("classification", d.Classification),
            ("isPwdCertified", d.IsPwdCertified ? "true" : "false")));

    private static ShareItemDto TravelHistoryItem(PatientTravelHistory t) => Item(
        "travelHistory",
        FirstNonEmpty(t.CityProvince, t.Destination) ?? t.Destination,
        Detail(t.Destination, t.CityProvince, t.Purpose?.ToString(), t.IllnessDuringAfterTravel),
        AtStartOfDay(t.DepartureDate),
        category: t.Purpose?.ToString(),
        notes: t.IllnessDuringAfterTravel,
        endOrResolvedAtUtc: AtStartOfDay(t.ReturnDate),
        attributes: Attrs(
            ("destination", t.Destination),
            ("cityProvince", t.CityProvince),
            ("purpose", t.Purpose?.ToString()),
            ("illnessDuringAfterTravel", t.IllnessDuringAfterTravel)));

    private static ShareItemDto PregnancyItem(PatientPregnancy p) => Item(
        "pregnancy",
        p.Year.HasValue ? $"Pregnancy ({p.Year.Value})" : "Pregnancy",
        Detail(p.Outcome, p.DeliveryType, p.GestationalAgeWeeks.HasValue ? $"{p.GestationalAgeWeeks.Value} wks" : null, p.Facility),
        p.Year.HasValue ? new DateTime(p.Year.Value, 1, 1, 0, 0, 0, DateTimeKind.Utc) : null,
        status: p.Outcome,
        notes: p.Complications,
        attributes: Attrs(
            ("year", p.Year?.ToString(CultureInfo.InvariantCulture)),
            ("outcome", p.Outcome),
            ("gestationalAgeWeeks", p.GestationalAgeWeeks?.ToString(CultureInfo.InvariantCulture)),
            ("deliveryType", p.DeliveryType),
            ("birthWeightKg", p.BirthWeightKg?.ToString(CultureInfo.InvariantCulture)),
            ("facility", p.Facility)));

    private static ShareItemDto ContraceptiveItem(PatientContraceptiveHistory c) => Item(
        "contraceptiveHistory",
        c.Method,
        Detail(c.IsCurrent ? "Current" : "Past", c.ReasonForStopping),
        AtStartOfDay(c.DateStarted),
        status: c.IsCurrent ? "Current" : "Stopped",
        notes: c.ReasonForStopping,
        attributes: Attrs(
            ("isCurrent", c.IsCurrent ? "true" : "false"),
            ("reasonForStopping", c.ReasonForStopping)));

    private static ShareItemDto MaleReproductiveItem(PatientMaleReproductive m) => Item(
        "maleReproductive",
        "Male Reproductive Profile",
        Detail(m.HasVasectomy ? "Vasectomy" : "No vasectomy", m.VasectomyDate is { } d ? d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : null, m.Conditions),
        AtStartOfDay(m.VasectomyDate),
        notes: m.Conditions,
        attributes: Attrs(
            ("hasVasectomy", m.HasVasectomy ? "true" : "false"),
            ("vasectomyDate", m.VasectomyDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)),
            ("conditions", m.Conditions)));

    private static ShareItemDto MentalHealthItem(PatientMentalHealthProfile m) => Item(
        "mentalHealth",
        FirstNonEmpty(m.DiagnosisName, "Mental Health Profile")!,
        Detail(m.HasDiagnosis ? "Diagnosed" : "No diagnosis", m.IsOnMedication ? Join(" ", "Medicated:", m.MedicationName) : null, m.TherapyType),
        null,
        status: m.HasDiagnosis ? "Active" : null,
        notes: MarkdownTextHelper.ToSingleLinePlainTextOrNull(m.Notes),
        attributes: Attrs(
            ("hasDiagnosis", m.HasDiagnosis ? "true" : "false"),
            ("diagnosisName", m.DiagnosisName),
            ("isOnMedication", m.IsOnMedication ? "true" : "false"),
            ("medicationName", m.MedicationName),
            ("therapistName", m.TherapistName),
            ("therapyType", m.TherapyType),
            ("sessionFrequency", m.SessionFrequency)));

    private static ShareItemDto DentalVisionItem(PatientDentalVision dv) => Item(
        "dentalVision",
        "Dental & Vision Profile",
        Detail(
            dv.OrthodonticDevice is { Length: > 0 } ? $"Ortho: {dv.OrthodonticDevice}" : null,
            dv.CorrectiveLenses is { } cl ? $"Vision: {cl}" : null,
            dv.DentistName,
            dv.EyeDoctorName),
        null,
        attributes: Attrs(
            ("dentistName", dv.DentistName),
            ("dentistClinic", dv.DentistClinic),
            ("orthodonticDevice", dv.OrthodonticDevice),
            ("eyeDoctorName", dv.EyeDoctorName),
            ("correctiveLenses", dv.CorrectiveLenses?.ToString())));

    private static ShareItemDto ImagingItem(ImagingResult i) => Item(
        "imagingResult",
        Join(" - ", i.Modality.ToString(), i.BodyPart) ?? i.Modality.ToString(),
        Detail(i.Impression, i.Findings),
        i.PerformedAt,
        category: i.Modality.ToString(),
        notes: Join("; ", i.Findings, i.Impression),
        attributes: Attrs(
            ("modality", i.Modality.ToString()),
            ("bodyPart", i.BodyPart),
            ("findings", i.Findings),
            ("impression", i.Impression)));

    private static ShareItemDto ConsultationItem(Consultation c) => Item(
        "consultation",
        FirstNonEmpty(c.Diagnosis, c.ChiefComplaint, "Past Consultation")!,
        Detail(c.ChiefComplaint, c.Assessment, c.Plan),
        c.ConsultedAt,
        category: c.Icd10Code,
        notes: MarkdownTextHelper.ToSingleLinePlainTextOrNull(Join("; ", c.Assessment, c.Plan, c.Notes)),
        attributes: Attrs(
            ("chiefComplaint", c.ChiefComplaint),
            ("diagnosis", c.Diagnosis),
            ("icd10Code", c.Icd10Code),
            ("assessment", c.Assessment),
            ("plan", c.Plan)));

    private static ShareItemDto PhysicalExamItem(PatientPhysicalExamProfile pe) => Item(
        "physicalExam",
        "Physical Examination",
        Detail(pe.GenSurveyRem, pe.SkinRem, pe.HeentRem, pe.ChestRem, pe.HeartRem, pe.AbdomenRem, pe.NeuroRem),
        AtStartOfDay(pe.ExamDate),
        notes: Join("; ", pe.GenSurveyRem, pe.HeartRem, pe.ChestRem, pe.AbdomenRem, pe.NeuroRem),
        attributes: Attrs(
            ("genSurveyId", pe.GenSurveyId),
            ("genSurveyRem", pe.GenSurveyRem),
            ("skinRem", pe.SkinRem),
            ("heentRem", pe.HeentRem),
            ("chestRem", pe.ChestRem),
            ("heartRem", pe.HeartRem),
            ("abdomenRem", pe.AbdomenRem),
            ("neuroRem", pe.NeuroRem)));

    private static ShareItemDto NcdQuestionnaireItem(PatientNcdQuestionnaire q) => Item(
        "ncdQuestionnaire",
        "NCD Risk Questionnaire (PhilPEN)",
        Detail(
            q.Qid19FbsMgdl is { } fbs ? $"FBS {fbs.ToString("0.#", CultureInfo.InvariantCulture)} mg/dL" : null,
            q.Qid20CholeVal is { } chol ? $"Cholesterol {chol.ToString("0.#", CultureInfo.InvariantCulture)}" : null,
            q.Qid1Yn is { } q1 ? $"Hypertension hx: {q1}" : null,
            q.Qid2Yn is { } q2 ? $"Diabetes hx: {q2}" : null),
        null,
        attributes: Attrs(
            ("qid1Yn", q.Qid1Yn),
            ("qid2Yn", q.Qid2Yn),
            ("qid3Yn", q.Qid3Yn),
            ("qid19FbsMgdl", q.Qid19FbsMgdl?.ToString(CultureInfo.InvariantCulture)),
            ("qid20CholeVal", q.Qid20CholeVal?.ToString(CultureInfo.InvariantCulture))));

    private static ShareItemDto ClinicalAssessmentItem(ClinicalAssessment a) => Item(
        "clinicalAssessment",
        a.AssessmentType.ToString(),
        Detail(a.AssessedBy, a.ScoresJson),
        AtStartOfDay(a.Date),
        category: a.AssessmentType.ToString(),
        notes: Join("; ", a.ScoresJson, a.FindingsJson),
        attributes: Attrs(
            ("assessmentType", a.AssessmentType.ToString()),
            ("assessedBy", a.AssessedBy),
            ("scoresJson", a.ScoresJson),
            ("findingsJson", a.FindingsJson)));

    private static ShareItemDto SelfImmunizationItem(PatientImmunizationSelf i) => Item(
        "immunization",
        i.VaccineName,
        Detail(i.DoseNumber is null ? null : $"dose {i.DoseNumber}", "self-reported"),
        AtStartOfDay(i.Date),
        category: i.ImmunizationCategory?.ToString(),
        attributes: Attrs(
            ("doseNumber", i.DoseNumber),
            ("lotNumber", i.LotNumber),
            ("administeredBy", i.AdministeredBy),
            ("source", "self-reported")));

    private static ShareItemDto AdministeredVaccinationItem(VaccinationAdministered v) => Item(
        "immunization",
        v.VaccineName,
        Detail(v.DoseNumber is null ? null : $"dose {v.DoseNumber}", v.Facility),
        AtStartOfDay(v.DateAdministered),
        category: v.VaccineProgram?.ToString(),
        attributes: Attrs(
            ("doseNumber", v.DoseNumber),
            ("lotNumber", v.LotBatchNumber),
            ("administeredBy", v.AdministeredBy),
            ("facility", v.Facility),
            ("route", v.Route),
            ("injectionSite", v.InjectionSite),
            ("nextDueDate", v.NextDueDate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)),
            ("adverseReaction", v.AdverseReaction?.ToString()),
            ("adverseReactionDescription", v.AdverseReactionDescription),
            ("diseaseTargeted", v.DiseaseTargeted),
            ("source", "provider-administered")));

    private static ShareItemDto ReportItem(LabResultReport report)
    {
        var analytes = report.Observations
            .Select(o => $"{o.TestName} {o.Result} {o.Unit}".Trim() + (string.IsNullOrEmpty(o.Flag) || o.Flag == "Normal" ? string.Empty : $" ({o.Flag})"));

        var cleanImpression = MarkdownTextHelper.ToSingleLinePlainTextOrNull(report.Impression);
        var detail = Join("; ", $"{report.LaboratoryName}, {report.Verification.ToString().ToLowerInvariant()}", cleanImpression, string.Join(", ", analytes));
        var children = report.Observations.Count == 0
            ? null
            : report.Observations.Select(o => Item(
                "labObservation",
                o.TestName,
                o.Result,
                o.ResultedAt ?? o.CollectedAt,
                category: o.Category.ToString(),
                status: o.Status.ToString(),
                attributes: Attrs(
                    ("value", o.Result),
                    ("unit", o.Unit),
                    ("referenceRange", o.ReferenceRange),
                    ("flag", o.Flag),
                    ("panel", o.Panel)))).ToList();

        return Item(
            "labResult",
            report.Title,
            detail,
            report.ResultedAt,
            status: report.Verification.ToString(),
            notes: cleanImpression,
            attributes: Attrs(
                ("reportId", report.ReportId.ToString()),
                ("laboratoryName", report.LaboratoryName),
                ("source", report.Source.ToString()),
                ("verification", report.Verification.ToString()),
                ("isCritical", report.IsCritical ? "true" : "false"),
                ("reviewedByName", report.ReviewedByName),
                ("reviewedByPrc", report.ReviewedByPrc),
                ("fileName", report.FileName)),
            children: children);
    }

    private static ShareItemDto PrescriptionItem(PrescriptionDocument rx)
    {
        var orderedLines = rx.Lines.OrderBy(l => l.SortOrder).ToList();
        var medicines = string.Join(", ", orderedLines.Select(l => Join(" ", l.GenericName ?? l.MedicationName, l.Dosage)));
        var children = orderedLines.Count == 0
            ? null
            : orderedLines.Select(l => Item(
                "prescriptionLine",
                l.MedicationName,
                Detail(l.Dosage, l.Frequency, l.Duration),
                l.IssuedAt,
                notes: MarkdownTextHelper.ToSingleLinePlainTextOrNull(l.Instructions),
                attributes: Attrs(
                    ("genericName", l.GenericName),
                    ("brandName", l.BrandName),
                    ("form", l.Form),
                    ("dosage", l.Dosage),
                    ("frequency", l.Frequency),
                    ("duration", l.Duration),
                    ("quantity", l.Quantity?.ToString(CultureInfo.InvariantCulture)),
                    ("isDispensed", l.IsDispensed ? "true" : "false"),
                    ("isPhilHealthGamot", l.IsPhilHealthGamot ? "true" : "false"),
                    ("philHealthDrugCode", l.PhilHealthDrugCode)))).ToList();

        return Item(
            "prescription",
            Join(": ", rx.PrescriptionNumber, medicines) ?? "Prescription",
            Join(", ", rx.OrderingFacilityName, rx.PrescriberName, rx.Stage.ToString()),
            rx.IssuedAt,
            status: rx.Stage.ToString(),
            notes: MarkdownTextHelper.ToSingleLinePlainTextOrNull(rx.Instructions),
            attributes: Attrs(
                ("prescriptionId", rx.PrescriptionId.ToString()),
                ("prescriptionNumber", rx.PrescriptionNumber),
                ("orderingFacilityName", rx.OrderingFacilityName),
                ("prescriberName", rx.PrescriberName),
                ("prescriberPrcLicense", rx.PrescriberPrcLicense),
                ("diagnosis", MarkdownTextHelper.ToSingleLinePlainTextOrNull(rx.Diagnosis)),
                ("pharmacyName", rx.PharmacyName),
                ("externalPharmacyName", rx.ExternalPharmacyName),
                ("dispensedAt", rx.DispensedAt?.ToString("O", CultureInfo.InvariantCulture))),
            children: children);
    }

    private static ShareItemDto VitalsItem(VitalSigns v) => Item(
        "vital",
        "Vital signs",
        VitalsDetail(v),
        v.RecordedAt,
        attributes: Attrs(
            ("systolicBp", v.SystolicBp?.ToString(CultureInfo.InvariantCulture)),
            ("diastolicBp", v.DiastolicBp?.ToString(CultureInfo.InvariantCulture)),
            ("heartRateBpm", v.HeartRateBpm?.ToString(CultureInfo.InvariantCulture)),
            ("temperatureCelsius", v.TemperatureCelsius?.ToString(CultureInfo.InvariantCulture)),
            ("oxygenSaturationPercent", v.OxygenSaturationPercent?.ToString(CultureInfo.InvariantCulture)),
            ("respiratoryRateBreathsPerMin", v.RespiratoryRateBreathsPerMin?.ToString(CultureInfo.InvariantCulture)),
            ("weightKg", v.WeightKg?.ToString(CultureInfo.InvariantCulture)),
            ("heightCm", v.HeightCm?.ToString(CultureInfo.InvariantCulture)),
            ("bmi", v.Bmi?.ToString(CultureInfo.InvariantCulture)),
            ("fastingBloodGlucoseMgDl", v.FastingBloodGlucoseMgDl?.ToString(CultureInfo.InvariantCulture)),
            ("source", v.Source)));

    private static string? VitalsDetail(VitalSigns v) => Join(", ",
        v.SystolicBp is not null && v.DiastolicBp is not null ? $"BP {v.SystolicBp}/{v.DiastolicBp}" : null,
        v.HeartRateBpm is { } hr ? $"HR {hr}" : null,
        v.TemperatureCelsius is { } t ? $"Temp {t.ToString("0.#", CultureInfo.InvariantCulture)} C" : null,
        v.OxygenSaturationPercent is { } o ? $"SpO2 {o.ToString("0.#", CultureInfo.InvariantCulture)}%" : null,
        v.RespiratoryRateBreathsPerMin is { } rr ? $"RR {rr}" : null,
        v.WeightKg is { } w ? $"Wt {w.ToString("0.#", CultureInfo.InvariantCulture)} kg" : null,
        v.HeightCm is { } h ? $"Ht {h.ToString("0.#", CultureInfo.InvariantCulture)} cm" : null);

    private static ShareItemDto Item(
        string kind,
        string name,
        string? detail,
        DateTime? recordedAtUtc,
        string? category = null,
        string? severity = null,
        string? status = null,
        string? notes = null,
        DateTime? endOrResolvedAtUtc = null,
        Dictionary<string, string>? attributes = null,
        List<ShareItemDto>? children = null) => new()
    {
        Kind = kind,
        Name = name,
        Detail = detail is { Length: > MaxDetailLength } ? detail[..MaxDetailLength] : detail,
        RecordedAtUtc = recordedAtUtc,
        Category = category,
        Severity = severity,
        Status = status,
        Notes = notes is { Length: > MaxDetailLength } ? notes[..MaxDetailLength] : notes,
        EndOrResolvedAtUtc = endOrResolvedAtUtc,
        Attributes = attributes is { Count: > 0 } ? attributes : null,
        Children = children is { Count: > 0 } ? children : null
    };

    private static Dictionary<string, string>? Attrs(params (string Key, string? Value)[] entries)
    {
        Dictionary<string, string>? dict = null;
        foreach (var (key, value) in entries)
        {
            if (string.IsNullOrWhiteSpace(value)) continue;
            dict ??= new Dictionary<string, string>(StringComparer.Ordinal);
            dict[key] = value.Trim();
        }
        return dict;
    }

    private static string? FormatBloodType(BloodType? bloodType) => bloodType switch
    {
        BloodType.APositive => "A+",
        BloodType.ANegative => "A-",
        BloodType.BPositive => "B+",
        BloodType.BNegative => "B-",
        BloodType.ABPositive => "AB+",
        BloodType.ABNegative => "AB-",
        BloodType.OPositive => "O+",
        BloodType.ONegative => "O-",
        BloodType.Unknown => "Unknown",
        null => null,
        _ => bloodType.ToString()
    };

    private static string? FirstNonEmpty(params string?[] values) =>
        values.FirstOrDefault(v => !string.IsNullOrWhiteSpace(v))?.Trim();

    private static DateTime? AtStartOfDay(DateOnly? date) =>
        date?.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

    private static DateTime? AtStartOfDay(DateOnly date) => AtStartOfDay((DateOnly?)date);

    private static string? Detail(params string?[] parts) => Join(", ", parts);

    private static string? Join(string separator, params string?[] parts)
    {
        var present = parts.Where(p => !string.IsNullOrWhiteSpace(p)).ToList();
        return present.Count == 0 ? null : string.Join(separator, present);
    }

    private static string? ParseStructuredNoteToken(string? notes, params string[] prefixes)
    {
        if (string.IsNullOrWhiteSpace(notes)) return null;
        foreach (var rawSegment in notes.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            foreach (var prefix in prefixes)
            {
                if (rawSegment.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    var val = rawSegment[prefix.Length..].Trim();
                    if (!string.IsNullOrWhiteSpace(val)) return val;
                }
            }
        }
        return null;
    }

    private static int? ParseStructuredNoteInt(string? notes, params string[] prefixes)
    {
        var raw = ParseStructuredNoteToken(notes, prefixes);
        return int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) ? parsed : null;
    }
}
