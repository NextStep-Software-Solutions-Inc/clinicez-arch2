using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using ClinicEz.Shared.Workspace;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Messaging;

/// <summary>
/// Completes a scan-to-fetch import (<c>patient.share.snapshot</c>). The import is found only by the envelope correlation id
/// of the redeem request this clinic made, so an unsolicited or replayed snapshot has nothing to attach to. Only the scopes
/// the patient granted are applied; the chart is matched by ClinicEZ ID, then by the patient-plane id, and a new chart
/// needs the demographics scope.
/// </summary>
public sealed class PatientShareSnapshotHandler : IInteropHandler<PatientShareSnapshotPayload>
{
    private const string AllergyKind = "allergy";
    private const string MedicationKind = "medication";
    private const string ConditionKind = "condition";
    private const string SurgicalHistoryKind = "surgicalHistory";
    private const string FamilyHistoryKind = "familyHistory";
    private const string SocialHistoryKind = "socialHistory";
    private const string ObstetricProfileKind = "obstetricProfile";
    private const string ImmunizationKind = "immunization";
    private const string LabResultKind = "labResult";
    private const string PrescriptionKind = "prescription";
    private const string VitalKind = "vital";
    private const string DisabilityKind = "disability";
    private const string TravelHistoryKind = "travelHistory";
    private const string PregnancyKind = "pregnancy";
    private const string ContraceptiveHistoryKind = "contraceptiveHistory";
    private const string MaleReproductiveKind = "maleReproductive";
    private const string MentalHealthKind = "mentalHealth";
    private const string DentalVisionKind = "dentalVision";
    private const string ImagingResultKind = "imagingResult";
    private const string ConsultationKind = "consultation";
    private const string PhysicalExamKind = "physicalExam";
    private const string NcdQuestionnaireKind = "ncdQuestionnaire";
    private const string ClinicalAssessmentKind = "clinicalAssessment";
    private const string ImportAuthor = "System:PatientShareImport";

    private const SharingScopes PersonalIdentityScopes =
        SharingScopes.Demographics |
        SharingScopes.GovernmentIds |
        SharingScopes.Addresses |
        SharingScopes.EmergencyContacts;

    private static readonly IReadOnlyDictionary<string, SharingScopes> KindScopes =
        new Dictionary<string, SharingScopes>(StringComparer.OrdinalIgnoreCase)
        {
            [AllergyKind] = SharingScopes.Allergies,
            [MedicationKind] = SharingScopes.Medications,
            [ConditionKind] = SharingScopes.Conditions,
            [SurgicalHistoryKind] = SharingScopes.SurgicalHistory,
            [FamilyHistoryKind] = SharingScopes.FamilyHistory,
            [SocialHistoryKind] = SharingScopes.SocialHistory,
            [DisabilityKind] = SharingScopes.Disabilities,
            [TravelHistoryKind] = SharingScopes.TravelHistory,
            [ObstetricProfileKind] = SharingScopes.ReproductiveHealth,
            [PregnancyKind] = SharingScopes.ReproductiveHealth,
            [ContraceptiveHistoryKind] = SharingScopes.ReproductiveHealth,
            [MaleReproductiveKind] = SharingScopes.ReproductiveHealth,
            [MentalHealthKind] = SharingScopes.MentalHealth,
            [DentalVisionKind] = SharingScopes.DentalVision,
            [ImmunizationKind] = SharingScopes.Immunizations,
            [LabResultKind] = SharingScopes.LabResults,
            [ImagingResultKind] = SharingScopes.ImagingResults,
            [PrescriptionKind] = SharingScopes.Prescriptions,
            [VitalKind] = SharingScopes.Vitals,
            [ConsultationKind] = SharingScopes.Consultations,
            [PhysicalExamKind] = SharingScopes.PhysicalExams,
            [NcdQuestionnaireKind] = SharingScopes.NcdQuestionnaire,
            [ClinicalAssessmentKind] = SharingScopes.ClinicalAssessments
        };

    private readonly ApplicationDbContext _dbContext;
    private readonly ClinicRecipientResolver _recipient;
    private readonly ILogger<PatientShareSnapshotHandler> _logger;
    private readonly ICommsEligibilityPublisher? _eligibilityPublisher;
    private readonly ClinicEz.Clinic.Application.Features.Queue.Services.IQueueNotificationDispatcher? _queueNotificationDispatcher;
    private readonly IWorkspaceProfileProvider? _workspaceProfiles;

    public PatientShareSnapshotHandler(
        ApplicationDbContext dbContext,
        ClinicRecipientResolver recipient,
        ILogger<PatientShareSnapshotHandler> logger,
        ICommsEligibilityPublisher? eligibilityPublisher = null,
        ClinicEz.Clinic.Application.Features.Queue.Services.IQueueNotificationDispatcher? queueNotificationDispatcher = null,
        IWorkspaceProfileProvider? workspaceProfiles = null)
    {
        _dbContext = dbContext;
        _recipient = recipient;
        _logger = logger;
        _eligibilityPublisher = eligibilityPublisher;
        _queueNotificationDispatcher = queueNotificationDispatcher;
        _workspaceProfiles = workspaceProfiles;
    }

    public async Task HandleAsync(PatientShareSnapshotPayload message, InteropMessageContext context, CancellationToken ct)
    {
        var clinic = await _recipient.ResolveAsync(context, ct);
        if (clinic == null) return;

        if (!IsPatientPlane(context.From, message))
        {
            Ignore(context, "the sender is not the patient plane");
            return;
        }

        var import = await _dbContext.ShareImports
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(i => !i.IsDeleted && i.ClinicId == clinic.ClinicId && i.Id == context.CorrelationId, ct);
        if (import == null)
        {
            Ignore(context, $"no import {context.CorrelationId} was requested by clinic {clinic.ClinicId}");
            return;
        }

        if (import.Status != ShareImportStatus.Pending)
        {
            Ignore(context, $"import {import.Id} is already {import.Status}");
            return;
        }

        var now = DateTime.UtcNow;

        if (!message.Granted)
        {
            import.Status = ShareImportStatus.Denied;
            import.DenialCode = message.DenialCode;
            import.DenialReason = string.IsNullOrWhiteSpace(message.DenialReason)
                ? "The patient did not grant access."
                : message.DenialReason;
            import.CompletedAt = now;
            import.UpdatedAt = now;
            _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
                tenantId: clinic.TenantId,
                clinicId: clinic.ClinicId,
                category: ClinicAuditCategories.Patient,
                severity: ClinicAuditSeverities.Routine,
                action: "patient.interop.share_snapshot_imported",
                targetEntityType: "Patient",
                targetEntityId: import.Id.ToString("D"),
                outcome: ClinicAuditOutcomes.Warning,
                description: $"Patient share import {import.Id} denied by patient ({import.DenialCode?.ToString() ?? "DENIED"}).",
                sourceService: "patient",
                messageId: context.MessageId,
                correlationId: context.CorrelationId,
                patientId: import.PatientId,
                metadata: new { ImportId = import.Id, Status = "Denied", DenialCode = message.DenialCode }));
            await _dbContext.SaveChangesAsync(ct);
            _logger.LogInformation("[ClinicEz.Clinic] Share import {ImportId} was denied.", import.Id);
            return;
        }

        var patient = await FindPatientAsync(clinic.ClinicId, message, ct);
        if (import.TargetPatientId is { } targetId)
        {
            if (targetId == Guid.Empty)
            {
                import.Status = ShareImportStatus.Failed;
                import.DenialReason = "Target clinic patient chart ID cannot be empty.";
                import.CompletedAt = now;
                import.UpdatedAt = now;
                await _dbContext.SaveChangesAsync(ct);
                return;
            }

            var targetChart = await _dbContext.Patients
                .IgnoreQueryFilters()
                .FirstOrDefaultAsync(p => !p.IsDeleted && p.ClinicId == clinic.ClinicId && p.Id == targetId, ct);

            if (targetChart == null)
            {
                import.Status = ShareImportStatus.Failed;
                import.DenialReason = "The selected target clinic patient chart was not found.";
                import.CompletedAt = now;
                import.UpdatedAt = now;
                await _dbContext.SaveChangesAsync(ct);
                _logger.LogWarning("[ClinicEz.Clinic] Share import {ImportId} failed: target patient {TargetPatientId} not found.", import.Id, targetId);
                return;
            }

            if (targetChart.CloudPatientId.HasValue && targetChart.CloudPatientId.Value != message.PatientId)
            {
                import.Status = ShareImportStatus.Failed;
                import.DenialReason = "The selected clinic chart is already linked to a different ClinicEZ patient account.";
                import.CompletedAt = now;
                import.UpdatedAt = now;
                await _dbContext.SaveChangesAsync(ct);
                return;
            }

            if (patient != null && patient.Id != targetChart.Id)
            {
                import.Status = ShareImportStatus.Failed;
                import.DenialReason = "This ClinicEZ patient account is already linked to another chart in this clinic.";
                import.CompletedAt = now;
                import.UpdatedAt = now;
                await _dbContext.SaveChangesAsync(ct);
                return;
            }

            patient = targetChart;
        }
        var demographicsShared = message.Scopes.HasFlag(SharingScopes.Demographics) && message.Demographics != null;
        var personalBlockShared = (message.Scopes & PersonalIdentityScopes) != SharingScopes.None && message.Demographics != null;

        if (patient == null && !demographicsShared)
        {
            import.Status = ShareImportStatus.Failed;
            import.DenialReason = "The patient is new to this clinic and did not share their demographics, so a chart cannot be created.";
            import.CompletedAt = now;
            import.UpdatedAt = now;
            _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
                tenantId: clinic.TenantId,
                clinicId: clinic.ClinicId,
                category: ClinicAuditCategories.Patient,
                severity: ClinicAuditSeverities.Routine,
                action: "patient.interop.share_snapshot_imported",
                targetEntityType: "Patient",
                targetEntityId: import.Id.ToString("D"),
                outcome: ClinicAuditOutcomes.Failure,
                description: $"Patient share import {import.Id} failed: missing demographics for new patient.",
                sourceService: "patient",
                messageId: context.MessageId,
                correlationId: context.CorrelationId,
                patientId: import.PatientId,
                metadata: new { ImportId = import.Id, Status = "Failed", Reason = import.DenialReason }));
            await _dbContext.SaveChangesAsync(ct);
            _logger.LogWarning("[ClinicEz.Clinic] Share import {ImportId} failed: no demographics for a new patient.", import.Id);
            return;
        }

        var isNewPatient = patient == null;
        if (patient == null)
        {
            patient = NewPatient(clinic.TenantId, clinic.ClinicId, message.Demographics!, message.PatientId, now, message.Scopes);
            await _dbContext.Patients.AddAsync(patient, ct);
        }
        else if (personalBlockShared)
        {
            MergeDemographics(patient, message.Demographics!, message.Scopes);
        }

        var wasUnlinked = patient.CloudPatientId != message.PatientId;
        patient.LinkCloudAccount(message.PatientId, message.ClinicEzId);
        patient.ShareGrantId = message.GrantId;
        patient.ShareGrantScopes = message.Scopes;
        patient.ShareGrantExpiresAt = message.ExpiresAtUtc;
        patient.UpdatedAt = now;

        if (personalBlockShared)
        {
            if (message.Scopes.HasFlag(SharingScopes.Addresses))
                await HydrateAddressesAsync(clinic, patient, isNewPatient, message.Demographics!, now, ct);
            if (message.Scopes.HasFlag(SharingScopes.GovernmentIds))
                await HydratePhilHealthMembershipAsync(clinic, patient, isNewPatient, message.Demographics!, now, ct);
        }

        var items = message.Items.Where(i => IsGranted(i, message.Scopes)).ToList();

        await HydrateAllergiesAsync(clinic, patient, isNewPatient, items, now, ct);
        await HydrateConditionsAsync(clinic, patient, isNewPatient, items, now, ct);
        await HydrateHomeMedicationsAsync(clinic, patient, isNewPatient, items, now, ct);
        await HydrateSurgicalHistoriesAsync(clinic, patient, isNewPatient, items, now, ct);
        await HydrateFamilyHistoriesAsync(clinic, patient, isNewPatient, items, now, ct);
        await HydrateSocialHistoryAsync(clinic, patient, isNewPatient, items, now, ct);
        await HydrateReproductiveHistoryAsync(clinic, patient, isNewPatient, items, now, ct);
        await HydrateImmunizationsAsync(clinic, patient, isNewPatient, items, now, ct);
        await HydrateVitalsAsync(clinic, patient, isNewPatient, items, now, ct);
        await HydrateLabResultsAsync(clinic, patient, isNewPatient, items, now, ct);

        var kept = items.Where(i => !IsMergedKind(i.Kind)).ToList();

        import.Status = ShareImportStatus.Imported;
        import.PatientId = patient.Id;
        import.PatientName = DisplayName(patient);
        import.ClinicEzId = patient.ClinicEzId;
        import.GrantId = message.GrantId;
        import.Scopes = message.Scopes;
        import.GrantExpiresAt = message.ExpiresAtUtc;
        import.ItemsImported = items.Count + (personalBlockShared ? 1 : 0);
        import.RedemptionNumber = message.RedemptionNumber > 0 ? message.RedemptionNumber : null;
        import.MaxRedemptions = message.MaxRedemptions > 0 ? message.MaxRedemptions : null;
        import.IsRefresh = message.IsRefresh;
        import.ItemsJson = kept.Count == 0 ? null : JsonSerializer.Serialize(kept);
        import.CompletedAt = now;
        import.UpdatedAt = now;

        if (import.AddToQueue)
        {
            WorkspaceProfile? workspaceProfile = null;
            if (_workspaceProfiles != null && !string.IsNullOrWhiteSpace(clinic.TenantId))
            {
                workspaceProfile = await _workspaceProfiles.GetAsync(clinic.TenantId, ct);
            }

            var effectiveTzId = ClinicTimeZoneResolver.ResolveEffectiveTimeZoneId(clinic, workspaceProfile);
            var tz = ClinicTimeZoneResolver.ResolveTimeZone(effectiveTzId);
            var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(now, tz));
            var queueGateKey = ClinicConcurrencyGate.QueueKey(clinic.ClinicId, today);

            await ClinicConcurrencyGate.ExecuteAsync(queueGateKey, async () =>
            {
                var (queueItem, isNewlyMinted) = await QueuePatientAsync(clinic, patient, import, message.PatientId, today, now, ct);
                import.QueueItemId = queueItem.Id;
                import.QueueNumber = queueItem.QueueNumber;

                if (isNewlyMinted && _queueNotificationDispatcher != null)
                {
                    await _queueNotificationDispatcher.DispatchTicketIssuedAlertAsync(queueItem, ct);
                }

                if (_eligibilityPublisher != null && (isNewlyMinted || (wasUnlinked && queueItem.PatientId != patient.Id)))
                {
                    await _eligibilityPublisher.EnqueueGrantAsync(
                        clinic.TenantId,
                        clinic.ClinicId,
                        patient.Id,
                        "QueueVisit",
                        queueItem.Id.ToString(),
                        now,
                        now.AddDays(7),
                        CommsEligibilityVersions.Initial,
                        cloudPatientIdOverride: message.PatientId,
                        ct: ct);
                }

                if (wasUnlinked && _eligibilityPublisher != null)
                {
                    await _eligibilityPublisher.SyncActiveEligibilityForLinkedPatientAsync(
                        clinic.TenantId,
                        clinic.ClinicId,
                        patient.Id,
                        message.PatientId,
                        ct);
                }

                _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
                    tenantId: clinic.TenantId,
                    clinicId: clinic.ClinicId,
                    category: ClinicAuditCategories.Patient,
                    severity: ClinicAuditSeverities.Routine,
                    action: "patient.interop.share_snapshot_imported",
                    targetEntityType: "Patient",
                    targetEntityId: patient.Id.ToString("D"),
                    outcome: ClinicAuditOutcomes.Success,
                    description: $"Imported shared patient record snapshot ({import.ItemsImported} item(s)) and queued visit {queueItem.QueueNumber}.",
                    sourceService: "patient",
                    messageId: context.MessageId,
                    correlationId: context.CorrelationId,
                    patientId: patient.Id,
                    patientName: import.PatientName,
                    metadata: new
                    {
                        ImportId = import.Id,
                        GrantId = message.GrantId,
                        ItemsImported = import.ItemsImported,
                        QueueItemId = queueItem.Id,
                        QueueNumber = queueItem.QueueNumber,
                        IsNewPatient = isNewPatient,
                        IsRefresh = message.IsRefresh
                    }));

                await _dbContext.SaveChangesAsync(ct);
            }, ct);
        }
        else
        {
            if (wasUnlinked && _eligibilityPublisher != null)
            {
                await _eligibilityPublisher.SyncActiveEligibilityForLinkedPatientAsync(
                    clinic.TenantId,
                    clinic.ClinicId,
                    patient.Id,
                    message.PatientId,
                    ct);
            }

            _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
                tenantId: clinic.TenantId,
                clinicId: clinic.ClinicId,
                category: ClinicAuditCategories.Patient,
                severity: ClinicAuditSeverities.Routine,
                action: "patient.interop.share_snapshot_imported",
                targetEntityType: "Patient",
                targetEntityId: patient.Id.ToString("D"),
                outcome: ClinicAuditOutcomes.Success,
                description: $"Imported shared patient record snapshot ({import.ItemsImported} item(s)).",
                sourceService: "patient",
                messageId: context.MessageId,
                correlationId: context.CorrelationId,
                patientId: patient.Id,
                patientName: import.PatientName,
                metadata: new
                {
                    ImportId = import.Id,
                    GrantId = message.GrantId,
                    ItemsImported = import.ItemsImported,
                    IsNewPatient = isNewPatient,
                    IsRefresh = message.IsRefresh
                }));

            await _dbContext.SaveChangesAsync(ct);
        }

        _logger.LogInformation("[ClinicEz.Clinic] Share import {ImportId} completed for clinic patient {PatientId} ({Count} items).",
            import.Id, patient.Id, import.ItemsImported);
    }

    private async Task<Patient?> FindPatientAsync(Guid clinicId, PatientShareSnapshotPayload message, CancellationToken ct)
    {
        var patients = _dbContext.Patients.IgnoreQueryFilters().Where(p => !p.IsDeleted && p.ClinicId == clinicId);

        if (!string.IsNullOrWhiteSpace(message.ClinicEzId))
        {
            var clinicEzId = message.ClinicEzId.Trim();
            var clinicEzIdUpper = clinicEzId.ToUpperInvariant();
            var byClinicEzId = await patients.FirstOrDefaultAsync(
                p => p.ClinicEzId != null && (p.ClinicEzId == clinicEzId || p.ClinicEzId.ToUpper() == clinicEzIdUpper), ct);
            if (byClinicEzId != null) return byClinicEzId;
        }

        return await patients.FirstOrDefaultAsync(p => p.CloudPatientId == message.PatientId, ct);
    }

    private static bool IsPatientPlane(Party from, PatientShareSnapshotPayload message)
    {
        if (from.Kind == PartyKind.ControlPlane)
        {
            return string.Equals(from.Service, InteropServices.Patient, StringComparison.OrdinalIgnoreCase) && !message.Granted;
        }

        return from.Kind == PartyKind.Patient
            && message.PatientId != Guid.Empty
            && string.Equals(from.PatientId, message.PatientId.ToString(), StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsGranted(ShareItemDto item, SharingScopes granted) =>
        KindScopes.TryGetValue(item.Kind, out var scope) && granted.HasFlag(scope);

    private static bool IsMergedKind(string kind) =>
        string.Equals(kind, AllergyKind, StringComparison.OrdinalIgnoreCase)
        || string.Equals(kind, ConditionKind, StringComparison.OrdinalIgnoreCase);

    private static Patient NewPatient(string tenantId, Guid clinicId, ShareDemographicsDto demographics, Guid patientPlaneId, DateTime now, SharingScopes grantedScopes)
    {
        var (first, middle, last, suffix) = ResolveNames(demographics);
        var includeAddresses = grantedScopes.HasFlag(SharingScopes.Addresses);
        var includeEmergency = grantedScopes.HasFlag(SharingScopes.EmergencyContacts);
        var includeGovIds = grantedScopes.HasFlag(SharingScopes.GovernmentIds);

        var primaryAddress = includeAddresses
            ? demographics.Addresses?.OrderByDescending(a => a.IsPrimary).FirstOrDefault()
            : null;
        var primaryEmergency = includeEmergency
            ? SelectPrimaryEmergencyContact(demographics.EmergencyContacts)
            : null;

        var customFields = new Dictionary<string, object?>();
        if (includeAddresses)
        {
            var address = Clean(demographics.Address) ?? Clean(primaryAddress?.StreetAddress);
            SetCustomFieldIfEmpty(customFields, "primary_address_line", address);
            SetCustomFieldIfEmpty(customFields, "primary_barangay", Clean(primaryAddress?.Barangay));
            SetCustomFieldIfEmpty(customFields, "primary_city", Clean(primaryAddress?.CityMunicipality));
            SetCustomFieldIfEmpty(customFields, "primary_province", Clean(primaryAddress?.Province));
            SetCustomFieldIfEmpty(customFields, "primary_postal_code", Clean(primaryAddress?.ZipCode));
        }

        var ecName = includeEmergency ? Clean(primaryEmergency?.FullName) : null;
        var ecPhone = includeEmergency ? (Clean(primaryEmergency?.Mobile) ?? Clean(primaryEmergency?.AltPhone)) : null;
        var ecRel = includeEmergency ? Clean(primaryEmergency?.Relationship) : null;
        if (includeEmergency)
        {
            SetCustomFieldIfEmpty(customFields, "emergency_contact_name", ecName);
            SetCustomFieldIfEmpty(customFields, "emergency_contact_phone", ecPhone);
            SetCustomFieldIfEmpty(customFields, "emergency_contact_relationship", ecRel);
        }

        return new Patient
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            ClinicId = clinicId,
            PatientCode = $"PAT-EXT-{now:yyyyMMdd}-{patientPlaneId.ToString("N")[..6].ToUpperInvariant()}",
            FirstName = first,
            MiddleName = middle,
            LastName = last,
            Suffix = suffix,
            DateOfBirth = ParseDate(demographics.DateOfBirth),
            Sex = ParseSex(demographics.Sex),
            BloodType = ParseBloodType(demographics.BloodType),
            CivilStatus = ParseCivilStatus(demographics.CivilStatus),
            Nationality = Clean(demographics.Nationality),
            Religion = Clean(demographics.Religion),
            Occupation = Clean(demographics.Occupation),
            ContactNumber = !string.IsNullOrWhiteSpace(demographics.MobileNumber) ? demographics.MobileNumber.Trim() : "N/A",
            AlternateContactNumber = Clean(demographics.AlternatePhone),
            Email = Clean(demographics.Email),
            EmergencyContactName = ecName,
            EmergencyContactNumber = ecPhone,
            EmergencyContactRelationship = ecRel,
            PhilHealthNumber = includeGovIds ? Clean(demographics.PhilHealthPin) : null,
            SeniorCitizenId = includeGovIds ? Clean(demographics.SeniorCitizenId) : null,
            PwdId = includeGovIds ? Clean(demographics.PersonWithDisabilityId) : null,
            CustomFields = customFields,
            CreatedAt = now,
            CreatedBy = ImportAuthor
        };
    }

    private static void MergeDemographics(Patient patient, ShareDemographicsDto demographics, SharingScopes grantedScopes)
    {
        if (grantedScopes.HasFlag(SharingScopes.Demographics))
        {
            var hasDiscreteFirst = !string.IsNullOrWhiteSpace(demographics.FirstName);
            var hasDiscreteLast = !string.IsNullOrWhiteSpace(demographics.LastName);
            var hasDiscreteMiddle = !string.IsNullOrWhiteSpace(demographics.MiddleName);
            var hasDiscreteSuffix = !string.IsNullOrWhiteSpace(demographics.Suffix);

            if (hasDiscreteFirst || hasDiscreteLast || hasDiscreteMiddle || hasDiscreteSuffix)
            {
                if (hasDiscreteFirst) patient.FirstName = demographics.FirstName!.Trim();
                if (hasDiscreteLast) patient.LastName = demographics.LastName!.Trim();
                if (hasDiscreteMiddle) patient.MiddleName = demographics.MiddleName!.Trim();
                if (hasDiscreteSuffix) patient.Suffix = demographics.Suffix!.Trim();
            }
            else if (!string.IsNullOrWhiteSpace(demographics.FullName))
            {
                var (first, middle, last, suffix) = SplitFullNameLossless(demographics.FullName);
                if (!string.IsNullOrWhiteSpace(first)) patient.FirstName = first;
                if (!string.IsNullOrWhiteSpace(last)) patient.LastName = last;
                if (!string.IsNullOrWhiteSpace(middle)) patient.MiddleName = middle;
                if (!string.IsNullOrWhiteSpace(suffix)) patient.Suffix = suffix;
            }

            var parsedDob = ParseDate(demographics.DateOfBirth);
            if (parsedDob.HasValue) patient.DateOfBirth = parsedDob.Value;

            if (!string.IsNullOrWhiteSpace(demographics.Sex))
                patient.Sex = ParseSex(demographics.Sex);

            if (ParseBloodType(demographics.BloodType) is { } bloodType &&
                (bloodType != BloodType.Unknown || patient.BloodType == null))
            {
                patient.BloodType = bloodType;
            }

            if (ParseCivilStatus(demographics.CivilStatus) is { } civilStatus)
                patient.CivilStatus = civilStatus;

            if (Clean(demographics.Nationality) is { } nationality) patient.Nationality = nationality;
            if (Clean(demographics.Religion) is { } religion) patient.Religion = religion;
            if (Clean(demographics.Occupation) is { } occupation) patient.Occupation = occupation;

            if (!string.IsNullOrWhiteSpace(demographics.MobileNumber)) patient.ContactNumber = demographics.MobileNumber.Trim();
            if (Clean(demographics.AlternatePhone) is { } altPhone) patient.AlternateContactNumber = altPhone;
            if (!string.IsNullOrWhiteSpace(demographics.Email)) patient.Email = demographics.Email.Trim();
        }

        patient.CustomFields ??= new Dictionary<string, object?>();

        if (grantedScopes.HasFlag(SharingScopes.EmergencyContacts))
        {
            var primaryEmergency = SelectPrimaryEmergencyContact(demographics.EmergencyContacts);
            var ecName = Clean(primaryEmergency?.FullName);
            var ecPhone = Clean(primaryEmergency?.Mobile) ?? Clean(primaryEmergency?.AltPhone);
            var ecRel = Clean(primaryEmergency?.Relationship);
            if (ecName != null) patient.EmergencyContactName = ecName;
            if (ecPhone != null) patient.EmergencyContactNumber = ecPhone;
            if (ecRel != null) patient.EmergencyContactRelationship = ecRel;
            SetCustomFieldIfEmpty(patient.CustomFields, "emergency_contact_name", ecName);
            SetCustomFieldIfEmpty(patient.CustomFields, "emergency_contact_phone", ecPhone);
            SetCustomFieldIfEmpty(patient.CustomFields, "emergency_contact_relationship", ecRel);
        }

        if (grantedScopes.HasFlag(SharingScopes.Addresses))
        {
            var primaryAddress = demographics.Addresses?.OrderByDescending(a => a.IsPrimary).FirstOrDefault();
            SetCustomFieldIfEmpty(patient.CustomFields, "primary_address_line", Clean(demographics.Address) ?? Clean(primaryAddress?.StreetAddress));
            SetCustomFieldIfEmpty(patient.CustomFields, "primary_barangay", Clean(primaryAddress?.Barangay));
            SetCustomFieldIfEmpty(patient.CustomFields, "primary_city", Clean(primaryAddress?.CityMunicipality));
            SetCustomFieldIfEmpty(patient.CustomFields, "primary_province", Clean(primaryAddress?.Province));
            SetCustomFieldIfEmpty(patient.CustomFields, "primary_postal_code", Clean(primaryAddress?.ZipCode));
        }

        if (grantedScopes.HasFlag(SharingScopes.GovernmentIds))
        {
            if (string.IsNullOrWhiteSpace(patient.PhilHealthNumber)) patient.PhilHealthNumber = Clean(demographics.PhilHealthPin);
            if (string.IsNullOrWhiteSpace(patient.SeniorCitizenId)) patient.SeniorCitizenId = Clean(demographics.SeniorCitizenId);
            if (string.IsNullOrWhiteSpace(patient.PwdId)) patient.PwdId = Clean(demographics.PersonWithDisabilityId);
        }
    }

    private async Task HydrateAddressesAsync(
        FacilitySettings clinic,
        Patient patient,
        bool isNewPatient,
        ShareDemographicsDto demographics,
        DateTime now,
        CancellationToken ct)
    {
        if (demographics.Addresses is not { Count: > 0 }) return;

        var existing = isNewPatient
            ? new List<PatientAddress>()
            : await _dbContext.PatientAddresses
                .IgnoreQueryFilters()
                .Where(a => !a.IsDeleted && a.ClinicId == clinic.ClinicId && a.PatientId == patient.Id)
                .ToListAsync(ct);

        var byType = existing.ToDictionary(a => a.AddressType);

        foreach (var dto in demographics.Addresses.OrderByDescending(a => a.IsPrimary))
        {
            var addressType = ParseAddressType(dto.AddressType, dto.IsPrimary);
            var street = Truncate(Clean(dto.StreetAddress), 500) ?? string.Empty;
            var barangay = Clean(dto.Barangay);
            var city = Clean(dto.CityMunicipality);
            var province = Clean(dto.Province);
            var region = Clean(dto.Region);
            var zip = Truncate(Clean(dto.ZipCode), 10);

            if (string.IsNullOrWhiteSpace(street) && barangay == null && city == null && province == null && region == null)
                continue;

            if (byType.TryGetValue(addressType, out var target))
            {
                if (string.IsNullOrWhiteSpace(target.StreetAddress) && !string.IsNullOrWhiteSpace(street)) target.StreetAddress = street;
                target.BarangayName ??= barangay;
                target.CityMunicipalityName ??= city;
                target.ProvinceName ??= province;
                target.RegionName ??= region;
                target.ZipCode ??= zip;
                target.RegionPsgc ??= Truncate(Clean(dto.RegionPsgc), 10);
                target.ProvincePsgc ??= Truncate(Clean(dto.ProvincePsgc), 10);
                target.CityMunicipalityPsgc ??= Truncate(Clean(dto.CityMunicipalityPsgc), 10);
                target.BarangayPsgc ??= Truncate(Clean(dto.BarangayPsgc), 10);
                target.UpdatedAt = now;
            }
            else
            {
                var row = new PatientAddress
                {
                    Id = Guid.NewGuid(),
                    TenantId = clinic.TenantId,
                    ClinicId = clinic.ClinicId,
                    PatientId = patient.Id,
                    AddressType = addressType,
                    IsSameAsPermanent = dto.IsSameAsPermanent,
                    StreetAddress = street,
                    BarangayName = barangay,
                    CityMunicipalityName = city,
                    ProvinceName = province,
                    RegionName = region,
                    ZipCode = zip,
                    RegionPsgc = Truncate(Clean(dto.RegionPsgc), 10),
                    ProvincePsgc = Truncate(Clean(dto.ProvincePsgc), 10),
                    CityMunicipalityPsgc = Truncate(Clean(dto.CityMunicipalityPsgc), 10),
                    BarangayPsgc = Truncate(Clean(dto.BarangayPsgc), 10),
                    CreatedAt = now,
                    CreatedBy = ImportAuthor
                };
                _dbContext.PatientAddresses.Add(row);
                byType[addressType] = row;
            }
        }
    }

    private async Task HydratePhilHealthMembershipAsync(
        FacilitySettings clinic,
        Patient patient,
        bool isNewPatient,
        ShareDemographicsDto demographics,
        DateTime now,
        CancellationToken ct)
    {
        var memberPin = Truncate(Clean(demographics.PhilHealthPin), 20);
        if (memberPin == null) return;

        var existing = isNewPatient
            ? null
            : await _dbContext.PatientPhilHealthMemberships
                .IgnoreQueryFilters()
                .FirstOrDefaultAsync(m => !m.IsDeleted && m.ClinicId == clinic.ClinicId && m.PatientId == patient.Id, ct);

        var sponsorPin = Truncate(Clean(demographics.PhilHealthSponsorPin), 20);
        var memberType = sponsorPin != null ? PhilHealthMemberType.DD : PhilHealthMemberType.MM;
        var depRel = ParseDependentRelationship(demographics.PhilHealthSponsorRelationship);
        var categoryDesc = Truncate(Clean(demographics.PhilHealthCategory), 200);

        if (existing == null)
        {
            _dbContext.PatientPhilHealthMemberships.Add(new PatientPhilHealthMembership
            {
                Id = Guid.NewGuid(),
                TenantId = clinic.TenantId,
                ClinicId = clinic.ClinicId,
                PatientId = patient.Id,
                MemberPin = memberPin,
                MemberType = memberType,
                DependentRelationship = depRel,
                PrincipalMemberPin = sponsorPin,
                PrincipalFirstName = Truncate(Clean(demographics.PhilHealthSponsorFirstName), 100),
                PrincipalMiddleName = Truncate(Clean(demographics.PhilHealthSponsorMiddleName), 100),
                PrincipalLastName = Truncate(Clean(demographics.PhilHealthSponsorLastName), 100),
                PrincipalSuffix = Truncate(Clean(demographics.PhilHealthSponsorSuffix), 20),
                PrincipalDateOfBirth = ParseDate(demographics.PhilHealthSponsorDob),
                MembershipCategoryDesc = categoryDesc,
                CreatedAt = now,
                CreatedBy = ImportAuthor
            });
            return;
        }

        if (string.IsNullOrWhiteSpace(existing.MemberPin)) existing.MemberPin = memberPin;
        if (existing.MembershipCategoryDesc == null && categoryDesc != null) existing.MembershipCategoryDesc = categoryDesc;
        if (existing.PrincipalMemberPin == null && sponsorPin != null)
        {
            existing.MemberType = PhilHealthMemberType.DD;
            existing.PrincipalMemberPin = sponsorPin;
        }
        existing.DependentRelationship ??= depRel;
        existing.PrincipalFirstName ??= Truncate(Clean(demographics.PhilHealthSponsorFirstName), 100);
        existing.PrincipalMiddleName ??= Truncate(Clean(demographics.PhilHealthSponsorMiddleName), 100);
        existing.PrincipalLastName ??= Truncate(Clean(demographics.PhilHealthSponsorLastName), 100);
        existing.PrincipalSuffix ??= Truncate(Clean(demographics.PhilHealthSponsorSuffix), 20);
        existing.PrincipalDateOfBirth ??= ParseDate(demographics.PhilHealthSponsorDob);
        existing.UpdatedAt = now;
    }

    private async Task HydrateAllergiesAsync(
        FacilitySettings clinic,
        Patient patient,
        bool isNewPatient,
        List<ShareItemDto> items,
        DateTime now,
        CancellationToken ct)
    {
        var allergyItems = items
            .Where(i => string.Equals(i.Kind, AllergyKind, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(i.Name))
            .ToList();
        if (allergyItems.Count == 0) return;

        var existing = isNewPatient
            ? new List<PatientAllergy>()
            : await _dbContext.PatientAllergies
                .IgnoreQueryFilters()
                .Where(a => !a.IsDeleted && a.ClinicId == clinic.ClinicId && a.PatientId == patient.Id)
                .ToListAsync(ct);

        var byAllergen = existing.ToDictionary(a => a.Allergen.Trim(), StringComparer.OrdinalIgnoreCase);

        foreach (var item in allergyItems)
        {
            var allergen = Truncate(item.Name.Trim(), 150)!;
            var category = ParseAllergyCategory(item.Category);
            var severity = ParseAllergySeverity(item.Severity);
            var reaction = Truncate(Attr(item, "reaction") ?? (item.Attributes == null ? Clean(item.Detail) : null), 500);
            var onset = ToDateOnly(item.RecordedAtUtc);
            var notes = Truncate(Clean(item.Notes), 1000);
            var isAnaphylactic = severity == AllergySeverity.LifeThreatening;

            if (byAllergen.TryGetValue(allergen, out var target))
            {
                if (target.Category == AllergyCategory.Other && category != AllergyCategory.Other)
                    target.Category = category;
                if (!string.IsNullOrWhiteSpace(item.Severity))
                {
                    target.Severity = severity;
                    target.IsAnaphylactic = target.IsAnaphylactic || isAnaphylactic;
                }
                if (string.IsNullOrWhiteSpace(target.ReactionManifestation) && reaction != null)
                    target.ReactionManifestation = reaction;
                target.OnsetDate ??= onset;
                if (string.IsNullOrWhiteSpace(target.Notes) && notes != null)
                    target.Notes = notes;
                target.UpdatedAt = now;
            }
            else
            {
                var row = new PatientAllergy
                {
                    Id = Guid.NewGuid(),
                    TenantId = clinic.TenantId,
                    ClinicId = clinic.ClinicId,
                    PatientId = patient.Id,
                    Category = category,
                    Allergen = allergen,
                    Severity = severity,
                    ReactionManifestation = reaction,
                    IsAnaphylactic = isAnaphylactic,
                    Status = AllergyStatus.Active,
                    OnsetDate = onset,
                    Notes = notes,
                    CreatedAt = now,
                    CreatedBy = ImportAuthor
                };
                _dbContext.PatientAllergies.Add(row);
                byAllergen[allergen] = row;
            }
        }
    }

    private async Task HydrateConditionsAsync(
        FacilitySettings clinic,
        Patient patient,
        bool isNewPatient,
        List<ShareItemDto> items,
        DateTime now,
        CancellationToken ct)
    {
        var conditionItems = items
            .Where(i => string.Equals(i.Kind, ConditionKind, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(i.Name))
            .ToList();
        if (conditionItems.Count == 0) return;

        var existing = isNewPatient
            ? new List<PatientMedicalHistory>()
            : await _dbContext.PatientMedicalHistories
                .IgnoreQueryFilters()
                .Where(m => !m.IsDeleted && m.ClinicId == clinic.ClinicId && m.PatientId == patient.Id)
                .ToListAsync(ct);

        var hasDocumentedAllergies = items.Any(i =>
                string.Equals(i.Kind, AllergyKind, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(i.Name))
            || (!isNewPatient && await _dbContext.PatientAllergies
                .IgnoreQueryFilters()
                .AnyAsync(a => !a.IsDeleted && a.ClinicId == clinic.ClinicId && a.PatientId == patient.Id, ct));

        var byProblemTitle = new Dictionary<string, PatientMedicalHistory>(StringComparer.OrdinalIgnoreCase);
        var legacyImportedMedicalByTitle = new Dictionary<string, PatientMedicalHistory>(StringComparer.OrdinalIgnoreCase);

        foreach (var e in existing)
        {
            var key = e.ConditionTitle.Trim();
            if (string.IsNullOrWhiteSpace(key)) continue;

            if (e.Category == MedicalHistoryCategory.ProblemListItem)
            {
                byProblemTitle.TryAdd(key, e);
            }
            else if (e.Category == MedicalHistoryCategory.MedicalHistory
                     && string.Equals(e.CreatedBy, ImportAuthor, StringComparison.OrdinalIgnoreCase)
                     && string.IsNullOrWhiteSpace(e.PhilHealthMdiseaseCode))
            {
                legacyImportedMedicalByTitle.TryAdd(key, e);
            }
        }

        foreach (var item in conditionItems)
        {
            var title = item.Name.Trim();
            if (string.IsNullOrWhiteSpace(title)) continue;

            // Never create a generic "Allergy" problem when verified allergies already exist in PatientAllergies.
            if (hasDocumentedAllergies && string.Equals(title, "Allergy", StringComparison.OrdinalIgnoreCase))
                continue;

            var isChronic = ParseBool(Attr(item, "isChronic"))
                ?? string.Equals(item.Category, "Chronic", StringComparison.OrdinalIgnoreCase);
            var resolvedDate = ToDateOnly(item.EndOrResolvedAtUtc);
            var status = string.Equals(item.Status, "Resolved", StringComparison.OrdinalIgnoreCase) || resolvedDate.HasValue
                ? ProblemStatus.Resolved
                : ProblemStatus.Active;
            var onsetDate = ToDateOnly(item.RecordedAtUtc);
            var notes = Clean(item.Notes) ?? Clean(item.Detail);

            if (byProblemTitle.TryGetValue(title, out var target))
            {
                UpdateConditionRow(target, isChronic, status, onsetDate, resolvedDate, notes, now);

                // Soft-delete any stale legacy PatientShareImport MedicalHistory duplicate for the same condition.
                if (legacyImportedMedicalByTitle.Remove(title, out var staleLegacy))
                {
                    staleLegacy.IsDeleted = true;
                    staleLegacy.DeletedAt = now;
                    staleLegacy.UpdatedAt = now;
                }
            }
            else if (legacyImportedMedicalByTitle.Remove(title, out var legacyRow))
            {
                // Promote pre-existing PatientShareImport MedicalHistory row to ProblemListItem in place (zero duplicates).
                legacyRow.Category = MedicalHistoryCategory.ProblemListItem;
                UpdateConditionRow(legacyRow, isChronic, status, onsetDate, resolvedDate, notes, now);
                byProblemTitle[title] = legacyRow;
            }
            else
            {
                var row = new PatientMedicalHistory
                {
                    Id = Guid.NewGuid(),
                    TenantId = clinic.TenantId,
                    ClinicId = clinic.ClinicId,
                    PatientId = patient.Id,
                    Category = MedicalHistoryCategory.ProblemListItem,
                    VerificationStatus = ConditionVerificationStatus.Confirmed,
                    ConditionTitle = title,
                    Status = status,
                    IsChronicNcd = isChronic,
                    OnsetDate = onsetDate,
                    ResolvedDate = resolvedDate,
                    ClinicalNotes = notes,
                    RecordedByStaffName = "Patient Share Import",
                    CreatedAt = now,
                    CreatedBy = ImportAuthor
                };
                _dbContext.PatientMedicalHistories.Add(row);
                byProblemTitle[title] = row;
            }
        }
    }

    private static void UpdateConditionRow(
        PatientMedicalHistory target,
        bool isChronic,
        ProblemStatus status,
        DateOnly? onsetDate,
        DateOnly? resolvedDate,
        string? notes,
        DateTime now)
    {
        if (isChronic) target.IsChronicNcd = true;
        if (status == ProblemStatus.Resolved && target.ResolvedDate == null && resolvedDate.HasValue)
        {
            target.Status = ProblemStatus.Resolved;
            target.ResolvedDate = resolvedDate;
        }
        target.OnsetDate ??= onsetDate;
        if (string.IsNullOrWhiteSpace(target.ClinicalNotes) && notes != null)
            target.ClinicalNotes = notes;
        target.UpdatedAt = now;
    }

    private async Task HydrateHomeMedicationsAsync(
        FacilitySettings clinic,
        Patient patient,
        bool isNewPatient,
        List<ShareItemDto> items,
        DateTime now,
        CancellationToken ct)
    {
        var medItems = items
            .Where(i => string.Equals(i.Kind, MedicationKind, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(i.Name))
            .ToList();
        if (medItems.Count == 0) return;

        var existing = isNewPatient
            ? new List<PatientHomeMedication>()
            : await _dbContext.PatientHomeMedications
                .IgnoreQueryFilters()
                .Where(m => !m.IsDeleted && m.ClinicId == clinic.ClinicId && m.PatientId == patient.Id)
                .ToListAsync(ct);

        foreach (var item in medItems)
        {
            var rawName = item.Name.Trim();
            var attrGeneric = Clean(Attr(item, "genericName"));
            var genericName = Truncate(attrGeneric ?? rawName, 200)!;
            var brandName = attrGeneric != null && !string.Equals(attrGeneric, rawName, StringComparison.OrdinalIgnoreCase)
                ? Truncate(rawName, 200)
                : null;
            var dose = Truncate(Attr(item, "dosage") ?? (item.Attributes == null ? Clean(item.Detail) : null), 100);
            var frequency = Truncate(Attr(item, "frequency"), 100);
            var route = Truncate(Attr(item, "route"), 50);
            var prescriber = Truncate(Attr(item, "prescribedBy"), 150);
            var indication = JoinParts("; ", Clean(Attr(item, "purpose")), Clean(item.Notes));
            var startDate = ToDateOnly(item.RecordedAtUtc);
            var stoppedDate = ToDateOnly(item.EndOrResolvedAtUtc);
            var isActive = ParseBool(Attr(item, "isCurrentlyTaking"))
                ?? !string.Equals(item.Status, "Stopped", StringComparison.OrdinalIgnoreCase);

            var match = existing.FirstOrDefault(e =>
                (string.Equals(e.GenericDrugName, genericName, StringComparison.OrdinalIgnoreCase)
                    || (brandName != null && string.Equals(e.BrandName, brandName, StringComparison.OrdinalIgnoreCase))
                    || string.Equals(e.GenericDrugName, rawName, StringComparison.OrdinalIgnoreCase))
                && string.Equals(e.DoseStrength ?? string.Empty, dose ?? string.Empty, StringComparison.OrdinalIgnoreCase));

            if (match != null)
            {
                match.BrandName ??= brandName;
                match.Frequency ??= frequency;
                match.Route ??= route;
                match.PrescribingPhysicianName ??= prescriber;
                match.StartDate ??= startDate;
                match.StoppedDate ??= stoppedDate;
                match.Indication ??= indication;
                match.IsActive = isActive;
                match.UpdatedAt = now;
            }
            else
            {
                var row = new PatientHomeMedication
                {
                    Id = Guid.NewGuid(),
                    TenantId = clinic.TenantId,
                    ClinicId = clinic.ClinicId,
                    PatientId = patient.Id,
                    GenericDrugName = genericName,
                    BrandName = brandName,
                    DoseStrength = dose,
                    Route = route,
                    Frequency = frequency,
                    PrescribingPhysicianName = prescriber,
                    StartDate = startDate,
                    StoppedDate = stoppedDate,
                    IsActive = isActive,
                    Indication = indication,
                    Source = "PatientShare",
                    CreatedAt = now,
                    CreatedBy = ImportAuthor
                };
                _dbContext.PatientHomeMedications.Add(row);
                existing.Add(row);
            }
        }
    }

    private async Task HydrateSurgicalHistoriesAsync(
        FacilitySettings clinic,
        Patient patient,
        bool isNewPatient,
        List<ShareItemDto> items,
        DateTime now,
        CancellationToken ct)
    {
        var surgicalItems = items
            .Where(i => string.Equals(i.Kind, SurgicalHistoryKind, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(i.Name))
            .ToList();
        if (surgicalItems.Count == 0) return;

        var existing = isNewPatient
            ? new List<PatientSurgicalHistory>()
            : await _dbContext.PatientSurgicalHistories
                .IgnoreQueryFilters()
                .Where(s => !s.IsDeleted && s.ClinicId == clinic.ClinicId && s.PatientId == patient.Id)
                .ToListAsync(ct);

        foreach (var item in surgicalItems)
        {
            var procedureName = item.Name.Trim();
            var surgeryDate = ToDateOnly(item.RecordedAtUtc);
            var surgeon = Clean(Attr(item, "surgeonName"));
            var hospital = Clean(Attr(item, "hospital"));
            var anesthesia = Clean(Attr(item, "anesthesiaType"));
            var complications = Clean(Attr(item, "complications"));
            var remarks = Clean(item.Notes);

            var match = existing.FirstOrDefault(e =>
                string.Equals(e.ProcedureName, procedureName, StringComparison.OrdinalIgnoreCase)
                && e.SurgeryDate == surgeryDate);

            if (match != null)
            {
                match.SurgeonName ??= surgeon;
                match.HospitalName ??= hospital;
                match.AnesthesiaType ??= anesthesia;
                match.Complications ??= complications;
                match.Remarks ??= remarks;
                match.UpdatedAt = now;
            }
            else
            {
                var row = new PatientSurgicalHistory
                {
                    Id = Guid.NewGuid(),
                    TenantId = clinic.TenantId,
                    ClinicId = clinic.ClinicId,
                    PatientId = patient.Id,
                    ProcedureName = procedureName,
                    SurgeryDate = surgeryDate,
                    SurgeryYear = surgeryDate?.Year,
                    SurgeonName = surgeon,
                    HospitalName = hospital,
                    AnesthesiaType = anesthesia,
                    Complications = complications,
                    Remarks = remarks,
                    CreatedAt = now,
                    CreatedBy = ImportAuthor
                };
                _dbContext.PatientSurgicalHistories.Add(row);
                existing.Add(row);
            }
        }
    }

    private async Task HydrateFamilyHistoriesAsync(
        FacilitySettings clinic,
        Patient patient,
        bool isNewPatient,
        List<ShareItemDto> items,
        DateTime now,
        CancellationToken ct)
    {
        var familyItems = items
            .Where(i => string.Equals(i.Kind, FamilyHistoryKind, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(i.Name))
            .ToList();
        if (familyItems.Count == 0) return;

        var existing = isNewPatient
            ? new List<PatientFamilyHistory>()
            : await _dbContext.PatientFamilyHistories
                .IgnoreQueryFilters()
                .Where(f => !f.IsDeleted && f.ClinicId == clinic.ClinicId && f.PatientId == patient.Id)
                .ToListAsync(ct);

        foreach (var item in familyItems)
        {
            var title = item.Name.Trim();
            var relationship = ParseFamilyRelationship(Attr(item, "relation") ?? item.Category);
            var ageAtOnset = ParseInt(Attr(item, "ageOfOnset"));
            var isDeceased = ParseBool(Attr(item, "isDeceased"));
            var notes = Clean(item.Notes);

            var match = existing.FirstOrDefault(e =>
                string.Equals(e.ConditionTitle, title, StringComparison.OrdinalIgnoreCase)
                && e.Relationship == relationship);

            if (match != null)
            {
                match.RelativeAgeAtOnset ??= ageAtOnset;
                match.IsRelativeDeceased ??= isDeceased;
                match.ClinicalNotes ??= notes;
                match.UpdatedAt = now;
            }
            else
            {
                var row = new PatientFamilyHistory
                {
                    Id = Guid.NewGuid(),
                    TenantId = clinic.TenantId,
                    ClinicId = clinic.ClinicId,
                    PatientId = patient.Id,
                    ConditionTitle = title,
                    Relationship = relationship,
                    RelativeAgeAtOnset = ageAtOnset,
                    IsRelativeDeceased = isDeceased,
                    ClinicalNotes = notes,
                    CreatedAt = now,
                    CreatedBy = ImportAuthor
                };
                _dbContext.PatientFamilyHistories.Add(row);
                existing.Add(row);
            }
        }
    }

    private async Task HydrateSocialHistoryAsync(
        FacilitySettings clinic,
        Patient patient,
        bool isNewPatient,
        List<ShareItemDto> items,
        DateTime now,
        CancellationToken ct)
    {
        var item = items.FirstOrDefault(i => string.Equals(i.Kind, SocialHistoryKind, StringComparison.OrdinalIgnoreCase));
        if (item == null) return;

        var target = isNewPatient
            ? null
            : await _dbContext.PatientSocialHistories
                .IgnoreQueryFilters()
                .FirstOrDefaultAsync(s => !s.IsDeleted && s.ClinicId == clinic.ClinicId && s.PatientId == patient.Id, ct);

        var isNewRow = target == null;
        target ??= new PatientSocialHistory
        {
            Id = Guid.NewGuid(),
            TenantId = clinic.TenantId,
            ClinicId = clinic.ClinicId,
            PatientId = patient.Id,
            CreatedAt = now,
            CreatedBy = ImportAuthor
        };

        var smoking = Clean(Attr(item, "smokingStatus"));
        if (smoking != null)
        {
            switch (smoking.ToLowerInvariant())
            {
                case "currentsmoker":
                case "current":
                    target.IsSmoker = true;
                    target.SmokingStatus = "current";
                    break;
                case "formersmoker":
                case "former":
                case "quit":
                    target.IsSmoker = false;
                    target.SmokingStatus = "quit";
                    break;
                case "neversmoked":
                case "never":
                    target.IsSmoker = false;
                    target.SmokingStatus = "never";
                    break;
            }
        }

        if (ParseInt(Attr(item, "cigsPerDay")) is { } cigs) target.CigarettesPerDay = cigs;
        if (ParseDecimal(Attr(item, "packYears")) is { } packYears) target.SmokingPackYears = packYears;
        if (ParseDate(Attr(item, "quitDate")) is { } quitDate)
        {
            target.SmokingStoppedDate = quitDate;
            target.SmokingQuitYear = quitDate.Year;
        }
        if (Clean(Attr(item, "otherTobaccoProducts")) is { } tobacco) target.TobaccoType = tobacco;

        var alcohol = Clean(Attr(item, "alcoholUse"));
        if (alcohol != null)
        {
            if (string.Equals(alcohol, "Never", StringComparison.OrdinalIgnoreCase))
            {
                target.IsAlcoholDrinker = false;
                target.AlcoholStatus = "never";
                target.AlcoholFrequency = "Never";
            }
            else
            {
                target.IsAlcoholDrinker = true;
                target.AlcoholStatus = "current";
                target.AlcoholFrequency = Truncate(alcohol, 50);
            }
        }

        var alcDays = ParseInt(Attr(item, "alcoholFrequencyDaysPerWeek"));
        var alcQty = ParseInt(Attr(item, "alcoholQuantityPerOccasion"));
        if (alcQty.HasValue) target.AlcoholGlassesPerOccasion = alcQty;
        if (alcDays.HasValue && alcQty.HasValue)
            target.AlcoholDrinksPerWeek = alcDays.Value * alcQty.Value;
        else if (alcQty.HasValue)
            target.AlcoholDrinksPerWeek = alcQty.Value;
        else if (alcDays.HasValue)
            target.AlcoholDrinksPerWeek = alcDays.Value;

        if (ParseBool(Attr(item, "usesSubstances")) is { } usesSub) target.UsesIllicitDrugs = usesSub;
        if (Clean(Attr(item, "substanceName")) is { } subName) target.DrugTypes = Truncate(subName, 255);
        var subHistory = JoinParts(", ", Clean(Attr(item, "substanceName")), Clean(Attr(item, "substanceRoute")), Clean(Attr(item, "substanceFrequency")));
        if (subHistory != null) target.SubstanceUseHistory = Truncate(subHistory, 500);

        var activityLevel = Clean(Attr(item, "activityLevel"));
        var exerciseType = Clean(Attr(item, "exerciseType"));
        var exerciseDays = ParseInt(Attr(item, "exerciseFrequencyDaysPerWeek"));
        var activitySummary = JoinParts(" — ", activityLevel, exerciseType, exerciseDays.HasValue ? $"{exerciseDays}x/wk" : null);
        if (activitySummary != null)
        {
            target.PhysicalActivityFrequency = Truncate(activitySummary, 100);
            target.IsPhysicallyActive = !string.Equals(activityLevel, "Sedentary", StringComparison.OrdinalIgnoreCase);
        }

        var diet = JoinParts("; ", Clean(Attr(item, "dietPattern")), Clean(Attr(item, "foodRestrictions")) is { } fr ? $"Restrictions: {fr}" : null);
        if (diet != null) target.DietaryHabits = Truncate(diet, 255);

        if (ParseDecimal(Attr(item, "sleepAvgHours")) is { } sleepHrs)
            target.SleepHoursPerNight = (int)Math.Round(sleepHrs, MidpointRounding.AwayFromZero);

        if (ParseBool(Attr(item, "isSexuallyActive")) is { } sexActive) target.IsSexuallyActive = sexActive;

        if (Clean(Attr(item, "occupation")) is { } occ) target.Occupation = Truncate(occ, 150);
        if (Clean(Attr(item, "industry")) is { } ind) target.Industry = ind;
        if (Clean(Attr(item, "educationLevel")) is { } edu) target.EducationLevel = Truncate(edu, 100);

        var remarks = JoinParts("; ",
            Clean(Attr(item, "alcoholType")) is { } at ? $"Alcohol type: {at}" : null,
            Clean(Attr(item, "sleepQuality")) is { } sq ? $"Sleep quality: {sq}" : null,
            Clean(Attr(item, "waterIntake")) is { } wi ? $"Water intake: {wi}" : null,
            Clean(Attr(item, "occupationalHazards")) is { } oh ? $"Occupational hazards: {oh}" : null);
        if (remarks != null && string.IsNullOrWhiteSpace(target.Remarks))
            target.Remarks = Truncate(remarks, 1000);

        target.UpdatedAt = now;

        if (isNewRow)
            _dbContext.PatientSocialHistories.Add(target);
    }

    private async Task HydrateReproductiveHistoryAsync(
        FacilitySettings clinic,
        Patient patient,
        bool isNewPatient,
        List<ShareItemDto> items,
        DateTime now,
        CancellationToken ct)
    {
        var item = items.FirstOrDefault(i => string.Equals(i.Kind, ObstetricProfileKind, StringComparison.OrdinalIgnoreCase));
        if (item == null) return;
        if (patient.Sex == BiologicalSex.Male) return;

        var target = isNewPatient
            ? null
            : await _dbContext.PatientReproductiveHistories
                .IgnoreQueryFilters()
                .FirstOrDefaultAsync(r => r.ClinicId == clinic.ClinicId && r.PatientId == patient.Id, ct);

        var isNewRow = target == null;
        if (target == null)
        {
            target = new PatientReproductiveHistory
            {
                Id = Guid.NewGuid(),
                TenantId = clinic.TenantId,
                ClinicId = clinic.ClinicId,
                PatientId = patient.Id,
                IsApplicable = true,
                CreatedAt = now,
                CreatedBy = ImportAuthor
            };
        }
        else if (target.IsDeleted)
        {
            target.IsDeleted = false;
            target.DeletedAt = null;
            target.IsApplicable = true;
        }

        if (ParseInt(Attr(item, "gravida")) is { } g) target.Gravidity = g;
        if (ParseInt(Attr(item, "para")) is { } p) target.Parity = p;
        if (ParseInt(Attr(item, "abortusCount")) is { } a) target.Abortions = a;
        if (ParseInt(Attr(item, "livingChildren")) is { } l) target.LivingChildren = l;

        if (ParseDate(Attr(item, "lastMenstrualPeriod")) is { } lmp)
        {
            target.LastMenstrualPeriod = lmp;
            target.HasLastMenstrualPeriod = true;
        }

        var menarcheAge = ParseInt(Attr(item, "menarcheAge") ?? Attr(item, "ageAtMenarche"))
            ?? ParseStructuredNoteInt(item.Notes, "Age at menarche:", "Menarche age:");
        if (menarcheAge == null)
        {
            var rawMenarche = Attr(item, "menarche");
            if (ParseDate(rawMenarche) is { } menarcheDate)
            {
                target.HasMenarche = true;
                if (patient.DateOfBirth is { } dob && menarcheDate > dob)
                {
                    var age = menarcheDate.Year - dob.Year;
                    if (menarcheDate < dob.AddYears(age)) age--;
                    if (age is > 0 and < 30) menarcheAge = age;
                }
            }
            else if (ParseInt(rawMenarche) is { } parsedMenarcheAge and > 0 and < 30)
            {
                menarcheAge = parsedMenarcheAge;
            }
        }
        if (menarcheAge is > 0 and < 60)
        {
            target.MenarcheAge = menarcheAge.Value;
            target.HasMenarche = true;
        }

        var periodDurationDays = ParseInt(
                Attr(item, "periodDurationDays")
                ?? Attr(item, "menstrualDurationDays")
                ?? Attr(item, "cycleDuration"))
            ?? ParseStructuredNoteInt(item.Notes, "Cycle duration:", "Menstrual duration:", "Period duration:");
        if (periodDurationDays is > 0 and <= 31)
        {
            target.PeriodDurationDays = periodDurationDays.Value;
        }

        if (ParseBool(Attr(item, "isPregnant")) is { } preg) target.IsCurrentlyPregnant = preg;
        if (ParseInt(Attr(item, "menstrualCycleLengthDays") ?? Attr(item, "cycleIntervalDays") ?? Attr(item, "cycleLength")) is { } cycle)
            target.CycleIntervalDays = cycle;

        var menopauseAge = ParseInt(Attr(item, "menopauseAge") ?? Attr(item, "ageAtMenopause"))
            ?? ParseStructuredNoteInt(item.Notes, "Age at menopause:");
        if (menopauseAge is > 0 and < 100)
        {
            target.MenopauseAge = menopauseAge.Value;
            target.IsMenopausal = true;
        }

        var menopausalStatus = Clean(Attr(item, "menopausalStatus")) ?? ParseStructuredNoteToken(item.Notes, "Menopausal:");
        if (menopausalStatus != null)
        {
            if (string.Equals(menopausalStatus, "PostMenopausal", StringComparison.OrdinalIgnoreCase)
                || string.Equals(menopausalStatus, "Menopausal", StringComparison.OrdinalIgnoreCase)
                || string.Equals(menopausalStatus, "Yes", StringComparison.OrdinalIgnoreCase))
            {
                target.IsMenopausal = true;
            }
            else if (string.Equals(menopausalStatus, "PreMenopausal", StringComparison.OrdinalIgnoreCase)
                     || string.Equals(menopausalStatus, "No", StringComparison.OrdinalIgnoreCase)
                     || string.Equals(menopausalStatus, "NA", StringComparison.OrdinalIgnoreCase))
            {
                if (!target.MenopauseAge.HasValue) target.IsMenopausal = false;
            }
        }

        var dysmenorrheaSeverity = Clean(Attr(item, "dysmenorrheaSeverity")) ?? ParseStructuredNoteToken(item.Notes, "Dysmenorrhea:");
        if (dysmenorrheaSeverity != null)
        {
            target.DysmenorrheaSeverity = Truncate(dysmenorrheaSeverity, 50);
            target.HasDysmenorrhea = !string.Equals(dysmenorrheaSeverity, "None", StringComparison.OrdinalIgnoreCase);
        }
        else if (ParseBool(Attr(item, "hasDysmenorrhea")) is { } dys)
        {
            target.HasDysmenorrhea = dys;
        }

        var deliveryType = Clean(Attr(item, "deliveryType")) ?? ParseStructuredNoteToken(item.Notes, "Delivery type:");
        if (deliveryType != null) target.DeliveryType = Truncate(deliveryType, 50);

        var pih = ParseBool(Attr(item, "hadPreEclampsiaHypertension"))
            ?? ParseYesNo(ParseStructuredNoteToken(item.Notes, "PIH:"));
        if (pih.HasValue) target.HadPreEclampsiaHypertension = pih.Value;

        var contraceptive = Clean(Attr(item, "contraceptiveMethod")) ?? ParseStructuredNoteToken(item.Notes, "Contraceptive:");
        if (contraceptive != null) target.ContraceptiveMethod = Truncate(contraceptive, 100);

        var freeformRemarks = StripStructuredObstetricNoteTokens(item.Notes);
        if (freeformRemarks != null && string.IsNullOrWhiteSpace(target.Remarks))
            target.Remarks = Truncate(freeformRemarks, 1000);

        target.UpdatedAt = now;

        if (isNewRow)
            _dbContext.PatientReproductiveHistories.Add(target);
    }

    private async Task HydrateImmunizationsAsync(
        FacilitySettings clinic,
        Patient patient,
        bool isNewPatient,
        List<ShareItemDto> items,
        DateTime now,
        CancellationToken ct)
    {
        var immItems = items
            .Where(i => string.Equals(i.Kind, ImmunizationKind, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(i.Name))
            .ToList();
        if (immItems.Count == 0) return;

        var existing = isNewPatient
            ? new List<PatientImmunization>()
            : await _dbContext.PatientImmunizations
                .IgnoreQueryFilters()
                .Where(im => !im.IsDeleted && im.ClinicId == clinic.ClinicId && im.PatientId == patient.Id)
                .ToListAsync(ct);

        var patientDisplay = Truncate(DisplayName(patient), 150) ?? "Patient";

        foreach (var item in immItems)
        {
            var vaccineName = Truncate(item.Name.Trim(), 150)!;
            var doseSeq = ParseDoseSequence(Attr(item, "doseNumber"));
            var administeredAt = item.RecordedAtUtc ?? now;
            var hasExplicitDate = item.RecordedAtUtc.HasValue;

            var duplicate = existing.Any(e =>
                string.Equals(e.VaccineName, vaccineName, StringComparison.OrdinalIgnoreCase)
                && e.DoseSequence == doseSeq
                && (!hasExplicitDate || e.AdministeredAtUtc.Date == administeredAt.Date));
            if (duplicate) continue;

            var adverseRaw = Clean(Attr(item, "adverseReaction"));
            var hasAdverse = adverseRaw != null && !string.Equals(adverseRaw, "None", StringComparison.OrdinalIgnoreCase);
            var facility = Clean(Attr(item, "facility"))
                ?? (string.Equals(Attr(item, "source"), "self-reported", StringComparison.OrdinalIgnoreCase)
                    ? "Self-reported (Patient Portal)"
                    : "Patient Share Import");

            var row = new PatientImmunization
            {
                Id = Guid.NewGuid(),
                TenantId = clinic.TenantId,
                ClinicId = clinic.ClinicId,
                PatientId = patient.Id,
                PatientName = patientDisplay,
                VaccineName = vaccineName,
                LotBatchNumber = Truncate(Clean(Attr(item, "lotNumber")), 100),
                DoseSequence = doseSeq,
                NextDueDate = ParseDate(Attr(item, "nextDueDate")),
                Route = Truncate(Clean(Attr(item, "route")) ?? "Intramuscular", 50),
                InjectionSite = Truncate(Clean(Attr(item, "injectionSite")), 100),
                AdministeredAtUtc = administeredAt,
                AdministeredByStaffName = Truncate(Clean(Attr(item, "administeredBy")), 150),
                HasAdverseReaction = hasAdverse,
                AdverseReactionSeverity = Truncate(hasAdverse ? adverseRaw : "None", 50)!,
                AdverseReactionRemarks = Truncate(Clean(Attr(item, "adverseReactionDescription")), 1000),
                IsHistorical = true,
                HistoricalFacilityName = Truncate(facility, 150),
                Remarks = Truncate(Clean(item.Detail), 1000),
                CreatedAt = now,
                CreatedBy = ImportAuthor
            };
            _dbContext.PatientImmunizations.Add(row);
            existing.Add(row);
        }
    }

    private async Task HydrateVitalsAsync(
        FacilitySettings clinic,
        Patient patient,
        bool isNewPatient,
        List<ShareItemDto> items,
        DateTime now,
        CancellationToken ct)
    {
        var vitalItems = items
            .Where(i => string.Equals(i.Kind, VitalKind, StringComparison.OrdinalIgnoreCase))
            .ToList();
        if (vitalItems.Count == 0) return;

        var existing = isNewPatient
            ? new List<PatientVitals>()
            : await _dbContext.PatientVitals
                .IgnoreQueryFilters()
                .Where(v => !v.IsDeleted && v.ClinicId == clinic.ClinicId && v.PatientId == patient.Id)
                .ToListAsync(ct);

        foreach (var item in vitalItems)
        {
            var sys = ParseInt(Attr(item, "systolicBp"));
            var dia = ParseInt(Attr(item, "diastolicBp"));
            var hr = ParseInt(Attr(item, "heartRateBpm"));
            var temp = ParseDecimal(Attr(item, "temperatureCelsius"));
            var spo2 = ParseDecimal(Attr(item, "oxygenSaturationPercent"));
            var rr = ParseInt(Attr(item, "respiratoryRateBreathsPerMin"));
            var wt = ParseDecimal(Attr(item, "weightKg"));
            var ht = ParseDecimal(Attr(item, "heightCm"));
            var bmi = ParseDecimal(Attr(item, "bmi"));
            var glucose = ParseDecimal(Attr(item, "fastingBloodGlucoseMgDl"));

            if (sys == null && dia == null && !string.IsNullOrWhiteSpace(item.Detail))
            {
                var bpMatch = Regex.Match(item.Detail, @"\b(\d{2,3})\s*/\s*(\d{2,3})\b");
                if (bpMatch.Success &&
                    int.TryParse(bpMatch.Groups[1].Value, out var parsedSys) &&
                    int.TryParse(bpMatch.Groups[2].Value, out var parsedDia))
                {
                    sys = parsedSys;
                    dia = parsedDia;
                }
            }

            if (sys == null && dia == null && hr == null && temp == null && spo2 == null && rr == null && wt == null && ht == null && glucose == null)
                continue;

            var recordedAt = item.RecordedAtUtc ?? now;
            var hasExplicitTimestamp = item.RecordedAtUtc.HasValue;

            var duplicate = existing.Any(e =>
                (!hasExplicitTimestamp || Math.Abs((e.RecordedAt - recordedAt).TotalSeconds) < 2)
                && e.SystolicBp == sys
                && e.DiastolicBp == dia
                && e.HeartRateBpm == hr
                && e.WeightKg == wt
                && e.TemperatureCelsius == temp);
            if (duplicate) continue;

            var source = Clean(Attr(item, "source"));
            var row = new PatientVitals
            {
                Id = Guid.NewGuid(),
                TenantId = clinic.TenantId,
                ClinicId = clinic.ClinicId,
                PatientId = patient.Id,
                RecordedByNurseName = "Patient Share Import",
                RecordedAt = recordedAt,
                SystolicBp = sys,
                DiastolicBp = dia,
                HeartRateBpm = hr,
                TemperatureCelsius = temp,
                OxygenSaturationPercent = spo2,
                RespiratoryRateBreathsPerMin = rr,
                WeightKg = wt,
                HeightCm = ht,
                Bmi = bmi,
                BloodGlucoseRandomMgDl = glucose,
                Notes = source != null ? $"Imported via Patient Share ({source})" : "Imported via Patient Share",
                CreatedAt = now,
                CreatedBy = ImportAuthor
            };
            _dbContext.PatientVitals.Add(row);
            existing.Add(row);
        }
    }

    private async Task HydrateLabResultsAsync(
        FacilitySettings clinic,
        Patient patient,
        bool isNewPatient,
        List<ShareItemDto> items,
        DateTime now,
        CancellationToken ct)
    {
        var labItems = items
            .Where(i => string.Equals(i.Kind, LabResultKind, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(i.Name))
            .ToList();
        if (labItems.Count == 0) return;

        var existingOrderNumbers = await _dbContext.LabOrders
            .IgnoreQueryFilters()
            .Where(l => !l.IsDeleted && l.TenantId == clinic.TenantId && l.ClinicId == clinic.ClinicId && l.PatientId == patient.Id)
            .Select(l => l.OrderNumber)
            .ToListAsync(ct);
        var orderNumberSet = new HashSet<string>(existingOrderNumbers, StringComparer.OrdinalIgnoreCase);
        var patientDisplay = Truncate(DisplayName(patient), 150) ?? "Patient";

        foreach (var item in labItems)
        {
            var reportKey = Clean(Attr(item, "reportId"))
                ?? $"{item.Name.Trim()}|{item.RecordedAtUtc:O}|{Attr(item, "laboratoryName")}";
            var orderNumber = BuildExternalLabOrderNumber(patient.Id, reportKey);
            if (!orderNumberSet.Add(orderNumber)) continue;

            var resultedAt = item.RecordedAtUtc ?? now;
            var labName = Clean(Attr(item, "laboratoryName")) ?? "External Laboratory";
            var impression = Clean(item.Notes);
            var isCritical = ParseBool(Attr(item, "isCritical")) == true;

            var order = new LabOrder
            {
                Id = Guid.NewGuid(),
                TenantId = clinic.TenantId,
                ClinicId = clinic.ClinicId,
                OrderNumber = orderNumber,
                PatientId = patient.Id,
                PatientName = patientDisplay,
                IsSigned = true,
                OrderDate = resultedAt,
                Status = LabOrderStatus.CompletedWithExternalReport,
                Stage = LabOrderStage.ResultFinalized,
                StageChangedAt = resultedAt,
                ExternalLabName = labName,
                UploadedBy = "Patient",
                PathologistImpression = impression,
                VerifiedByPathologist = Clean(Attr(item, "reviewedByName")),
                PathologistPrcLicense = Clean(Attr(item, "reviewedByPrc")),
                ReportReleasedAt = resultedAt,
                HasCriticalPanicAlert = isCritical,
                Notes = Clean(item.Detail),
                CreatedAt = now,
                CreatedBy = ImportAuthor
            };

            var orderItem = new LabOrderItem
            {
                Id = Guid.NewGuid(),
                TenantId = clinic.TenantId,
                ClinicId = clinic.ClinicId,
                LabOrderId = order.Id,
                TestName = item.Name.Trim(),
                Category = Clean(item.Children?.FirstOrDefault()?.Category) ?? "External",
                Status = LabOrderStatus.CompletedWithExternalReport,
                IsDoneOutsideFacility = true,
                ExternalFacilityName = labName,
                PerformedDate = ToDateOnly(item.RecordedAtUtc),
                ResultRemarks = impression,
                CreatedAt = now,
                CreatedBy = ImportAuthor
            };
            order.Items.Add(orderItem);

            if (item.Children is { Count: > 0 })
            {
                foreach (var child in item.Children.Where(c => !string.IsNullOrWhiteSpace(c.Name)))
                {
                    var valText = Clean(Attr(child, "value")) ?? Clean(child.Detail) ?? "-";
                    var flag = Clean(Attr(child, "flag"));
                    order.Observations.Add(new LabObservation
                    {
                        Id = Guid.NewGuid(),
                        TenantId = clinic.TenantId,
                        ClinicId = clinic.ClinicId,
                        LabOrderId = order.Id,
                        LabOrderItemId = orderItem.Id,
                        AnalyteCode = SlugCode(child.Name),
                        AnalyteName = child.Name.Trim(),
                        ValueText = valText,
                        NumericValue = ParseDecimal(valText),
                        Unit = Clean(Attr(child, "unit")),
                        ReferenceRangeText = Clean(Attr(child, "referenceRange")),
                        AbnormalFlag = flag,
                        IsCriticalPanic = string.Equals(flag, "Critical", StringComparison.OrdinalIgnoreCase),
                        CreatedAt = now,
                        CreatedBy = ImportAuthor
                    });
                }
            }

            _dbContext.LabOrders.Add(order);
        }
    }

    private static ShareEmergencyContactDto? SelectPrimaryEmergencyContact(List<ShareEmergencyContactDto>? contacts) =>
        contacts?
            .OrderByDescending(c => c.IsPrimary)
            .FirstOrDefault(c => !string.IsNullOrWhiteSpace(c.FullName));

    private static void SetCustomFieldIfEmpty(Dictionary<string, object?> customFields, string key, string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return;
        if (!customFields.TryGetValue(key, out var existing) ||
            existing == null ||
            string.IsNullOrWhiteSpace(existing.ToString()))
        {
            customFields[key] = value;
        }
    }

    private static string? Attr(ShareItemDto item, string key) =>
        item.Attributes != null && item.Attributes.TryGetValue(key, out var value) && !string.IsNullOrWhiteSpace(value)
            ? value.Trim()
            : null;

    private static BloodType? ParseBloodType(string? value) =>
        BloodTypeParser.TryParse(value, out var parsed) ? parsed : null;

    private static CivilStatus? ParseCivilStatus(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        return Enum.TryParse<CivilStatus>(value.Trim(), ignoreCase: true, out var parsed) && Enum.IsDefined(parsed)
            ? parsed
            : null;
    }

    private static PatientAddressType ParseAddressType(string? value, bool isPrimary) => value?.Trim().ToLowerInvariant() switch
    {
        "permanent" or "home" => PatientAddressType.Permanent,
        "current" or "temporary" or "work" => PatientAddressType.Current,
        "billing" => PatientAddressType.Billing,
        _ => isPrimary ? PatientAddressType.Permanent : PatientAddressType.Current
    };

    private static PhilHealthDependentRelationship? ParseDependentRelationship(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        return value.Trim().ToLowerInvariant() switch
        {
            "s" or "spouse" => PhilHealthDependentRelationship.S,
            "c" or "child" or "son" or "daughter" => PhilHealthDependentRelationship.C,
            "p" or "parent" or "mother" or "father" => PhilHealthDependentRelationship.P,
            "d" or "disabled" or "disableddependent" => PhilHealthDependentRelationship.D,
            _ => null
        };
    }

    private static AllergyCategory ParseAllergyCategory(string? value) => value?.Trim().ToLowerInvariant() switch
    {
        "drug" or "medication" => AllergyCategory.Medication,
        "food" => AllergyCategory.Food,
        "environmental" => AllergyCategory.Environmental,
        "biologic" => AllergyCategory.Biologic,
        _ => AllergyCategory.Other
    };

    private static AllergySeverity ParseAllergySeverity(string? value) => value?.Trim().ToLowerInvariant() switch
    {
        "mild" => AllergySeverity.Mild,
        "moderate" => AllergySeverity.Moderate,
        "severe" => AllergySeverity.Severe,
        "lifethreatening" or "life_threatening" or "life-threatening" or "anaphylaxis" => AllergySeverity.LifeThreatening,
        _ => AllergySeverity.Moderate
    };

    private static FamilyRelationship ParseFamilyRelationship(string? value) => value?.Trim().ToLowerInvariant() switch
    {
        "mother" => FamilyRelationship.Mother,
        "father" => FamilyRelationship.Father,
        "brother" => FamilyRelationship.Brother,
        "sister" => FamilyRelationship.Sister,
        "sibling" => FamilyRelationship.Sibling,
        "child" => FamilyRelationship.Child,
        "son" => FamilyRelationship.Son,
        "daughter" => FamilyRelationship.Daughter,
        "paternalgrandparent" or "maternalgrandparent" or "grandparent" => FamilyRelationship.Grandparent,
        "grandmother" => FamilyRelationship.Grandmother,
        "grandfather" => FamilyRelationship.Grandfather,
        "aunt" => FamilyRelationship.Aunt,
        "uncle" => FamilyRelationship.Uncle,
        "cousin" => FamilyRelationship.Cousin,
        _ => FamilyRelationship.Other
    };

    private static int ParseDoseSequence(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return 1;
        var trimmed = value.Trim();
        if (trimmed.Contains("booster", StringComparison.OrdinalIgnoreCase)) return 4;
        var match = Regex.Match(trimmed, @"\d+");
        return match.Success && int.TryParse(match.Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) && parsed > 0
            ? parsed
            : 1;
    }

    private static string BuildExternalLabOrderNumber(Guid patientId, string reportKey)
    {
        var hashBytes = SHA256.HashData(Encoding.UTF8.GetBytes($"{patientId:N}|{reportKey}"));
        var hashHex = Convert.ToHexString(hashBytes)[..12];
        return $"EXT-SH-{patientId.ToString("N")[..6].ToUpperInvariant()}-{hashHex}";
    }

    private static string SlugCode(string name)
    {
        var cleaned = Regex.Replace(name.Trim().ToUpperInvariant(), @"[^A-Z0-9]+", "_").Trim('_');
        if (string.IsNullOrEmpty(cleaned)) return "ANALYTE";
        return cleaned.Length > 40 ? cleaned[..40] : cleaned;
    }

    private static DateOnly? ToDateOnly(DateTime? utc) =>
        utc.HasValue ? DateOnly.FromDateTime(utc.Value) : null;

    private static int? ParseInt(string? value) =>
        int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) ? parsed : null;

    private static decimal? ParseDecimal(string? value) =>
        decimal.TryParse(value, NumberStyles.Number, CultureInfo.InvariantCulture, out var parsed) ? parsed : null;

    private static bool? ParseBool(string? value) =>
        bool.TryParse(value, out var parsed) ? parsed : null;

    private static bool? ParseYesNo(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        return value.Trim().ToLowerInvariant() switch
        {
            "yes" or "true" or "1" => true,
            "no" or "false" or "0" => false,
            _ => null
        };
    }

    private static readonly string[] StructuredObstetricNotePrefixes =
    {
        "Age at menarche:",
        "Menarche age:",
        "Cycle duration:",
        "Menstrual duration:",
        "Period duration:",
        "Age at menopause:",
        "Dysmenorrhea:",
        "Menopausal:",
        "Delivery type:",
        "PIH:",
        "Contraceptive:"
    };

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

    private static int? ParseStructuredNoteInt(string? notes, params string[] prefixes) =>
        ParseInt(ParseStructuredNoteToken(notes, prefixes));

    private static string? StripStructuredObstetricNoteTokens(string? notes)
    {
        if (string.IsNullOrWhiteSpace(notes)) return null;
        var remaining = notes
            .Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(seg => !StructuredObstetricNotePrefixes.Any(prefix => seg.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)))
            .ToList();
        return remaining.Count == 0 ? null : string.Join("; ", remaining);
    }

    private static string? JoinParts(string separator, params string?[] parts)
    {
        var present = parts.Where(p => !string.IsNullOrWhiteSpace(p)).Select(p => p!.Trim()).ToList();
        return present.Count == 0 ? null : string.Join(separator, present);
    }

    private static string? Truncate(string? value, int maxLength)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var trimmed = value.Trim();
        return trimmed.Length <= maxLength ? trimmed : trimmed[..maxLength];
    }

    private async Task<(QueueItem QueueItem, bool IsNewlyMinted)> QueuePatientAsync(
        FacilitySettings clinic,
        Patient patient,
        ShareImport import,
        Guid cloudPatientId,
        DateOnly today,
        DateTime now,
        CancellationToken ct)
    {
        var existingActive = await ActiveQueueTicketHelper.FindActiveTicketAsync(
            _dbContext.QueueItems.IgnoreQueryFilters(),
            _dbContext.Patients.IgnoreQueryFilters(),
            clinic.ClinicId,
            today,
            patient.Id,
            cloudPatientId,
            ct);

        if (existingActive != null)
        {
            _logger.LogInformation(
                "[ClinicEz.Clinic] Share import {ImportId} reusing existing active queue ticket {QueueNumber} ({QueueItemId}) for patient {PatientId}.",
                import.Id, existingActive.QueueNumber, existingActive.Id, patient.Id);
            return (existingActive, false);
        }

        var (sequence, queueNumber) = await QueueSeriesHelper.GetNextQueueSequenceAsync(
            _dbContext.QueueItems
                .IgnoreQueryFilters()
                .Where(q => !q.IsDeleted && q.ClinicId == clinic.ClinicId && q.QueueDate == today),
            "Q",
            ct);

        var queueItem = new QueueItem
        {
            Id = Guid.NewGuid(),
            TenantId = clinic.TenantId,
            ClinicId = clinic.ClinicId,
            QueueNumber = queueNumber,
            SequenceNumber = sequence,
            QueueDate = today,
            PatientId = patient.Id,
            CloudPatientId = cloudPatientId,
            PatientName = DisplayName(patient),
            Priority = QueuePriority.Routine,
            Status = QueueStatus.Waiting,
            VisitType = VisitType.RoutineCheckup,
            CheckInTime = now,
            ChiefComplaint = import.ChiefComplaint,
            CreatedAt = now,
            CreatedBy = import.RequestedByStaffId?.ToString() ?? ImportAuthor
        };

        await _dbContext.QueueItems.AddAsync(queueItem, ct);
        return (queueItem, true);
    }

    private static string DisplayName(Patient patient)
    {
        var parts = new[] { patient.FirstName, patient.MiddleName, patient.LastName, patient.Suffix }
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => s!.Trim());
        return string.Join(" ", parts);
    }

    private static readonly HashSet<string> KnownSuffixes = new(StringComparer.OrdinalIgnoreCase)
    {
        "Jr", "Jr.", "Sr", "Sr.", "II", "III", "IV", "V", "VI", "VII", "VIII"
    };

    private static (string FirstName, string? MiddleName, string LastName, string? Suffix) ResolveNames(ShareDemographicsDto demographics)
    {
        var hasDiscreteFirst = !string.IsNullOrWhiteSpace(demographics.FirstName);
        var hasDiscreteLast = !string.IsNullOrWhiteSpace(demographics.LastName);

        if (hasDiscreteFirst || hasDiscreteLast)
        {
            var first = hasDiscreteFirst ? demographics.FirstName!.Trim() : "Patient";
            var last = hasDiscreteLast ? demographics.LastName!.Trim() : "Unknown";
            var middle = Clean(demographics.MiddleName);
            var suffix = Clean(demographics.Suffix);
            return (first, middle, last, suffix);
        }

        return SplitFullNameLossless(demographics.FullName);
    }

    private static (string FirstName, string? MiddleName, string LastName, string? Suffix) SplitFullNameLossless(string? fullName)
    {
        if (string.IsNullOrWhiteSpace(fullName))
            return ("Patient", null, "Unknown", null);

        var parts = fullName.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        return parts.Length switch
        {
            0 => ("Patient", null, "Unknown", null),
            1 => (parts[0], null, parts[0], null),
            2 => KnownSuffixes.Contains(parts[1]) ? (parts[0], null, parts[0], parts[1]) : (parts[0], null, parts[1], null),
            _ => ResolveMultiTokenFallback(parts)
        };
    }

    private static (string FirstName, string? MiddleName, string LastName, string? Suffix) ResolveMultiTokenFallback(string[] parts)
    {
        if (parts.Length >= 3 && KnownSuffixes.Contains(parts[^1]))
        {
            var suffix = parts[^1];
            var last = parts[^2];
            var first = string.Join(" ", parts[..^2]);
            return (first, null, last, suffix);
        }

        var lastName = parts[^1];
        var firstName = string.Join(" ", parts[..^1]);
        return (firstName, null, lastName, null);
    }

    private static DateOnly? ParseDate(string? value) =>
        DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date) ? date : null;

    private static BiologicalSex ParseSex(string? sex) => sex?.Trim().ToLowerInvariant() switch
    {
        "male" or "m" => BiologicalSex.Male,
        "female" or "f" => BiologicalSex.Female,
        "intersex" or "i" => BiologicalSex.Intersex,
        _ => BiologicalSex.Unknown
    };

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private void Ignore(InteropMessageContext context, string reason) =>
        _logger.LogWarning("[ClinicEz.Clinic] Ignoring {Type} message {MessageId}: {Reason}.", context.Type, context.MessageId, reason);
}
