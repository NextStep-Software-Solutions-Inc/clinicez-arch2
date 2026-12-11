using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Workspace;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Messaging;

/// <summary>
/// Ingests public patient registration requests (<c>patient.join.requested</c>) into the addressed clinic facility.
/// Resolves target clinic jurisdiction via <see cref="ClinicRecipientResolver"/> (using <c>IgnoreQueryFilters()</c>),
/// validates clinic join toggle, verifies join code and expiration, assigns sequential <c>PAT-{yyyy}-{seq:D5}</c> codes,
/// places patient and attachments into quarantine (<c>PendingVerification</c>), maps PhilHealth Member Type credentials
/// into <c>CustomFields["philhealth_profile"]</c>, persists structured allergies, and allocates daily queue tickets (<c>Q-{seq:D3}</c>).
/// </summary>
public sealed class PatientJoinRequestedHandler : IInteropHandler<PatientJoinRequestedPayload>
{
    private readonly ApplicationDbContext _dbContext;
    private readonly ClinicRecipientResolver _recipient;
    private readonly IPatientCodeGenerator _codeGenerator;
    private readonly ILogger<PatientJoinRequestedHandler> _logger;
    private readonly IWorkspaceProfileProvider? _workspaceProfiles;

    public PatientJoinRequestedHandler(
        ApplicationDbContext dbContext,
        ClinicRecipientResolver recipient,
        ILogger<PatientJoinRequestedHandler> logger,
        IPatientCodeGenerator? codeGenerator = null,
        IWorkspaceProfileProvider? workspaceProfiles = null)
    {
        _dbContext = dbContext;
        _recipient = recipient;
        _logger = logger;
        _codeGenerator = codeGenerator ?? new PatientCodeGenerator(dbContext);
        _workspaceProfiles = workspaceProfiles;
    }

    public async Task HandleAsync(PatientJoinRequestedPayload message, InteropMessageContext context, CancellationToken ct)
    {
        var clinic = await _recipient.ResolveAsync(context, ct);
        if (clinic == null) return;

        // Facility Slug check if message specifies one and clinic has a configured facility slug
        if (!string.IsNullOrWhiteSpace(clinic.FacilitySlug) &&
            !string.IsNullOrWhiteSpace(message.FacilitySlug) &&
            !string.Equals(clinic.FacilitySlug, message.FacilitySlug, StringComparison.OrdinalIgnoreCase))
        {
            _logger.LogWarning(
                "[PatientJoinRequestedHandler] FacilitySlug mismatch for message {MessageId}: addressed {ClinicFacilitySlug} vs requested {RequestedFacilitySlug}",
                context.MessageId, clinic.FacilitySlug, message.FacilitySlug);
            return;
        }

        // Validate clinic join link status
        if (!clinic.IsJoinEnabled)
        {
            _logger.LogWarning(
                "[PatientJoinRequestedHandler] Join link is disabled for clinic {ClinicId}. Dropping message {MessageId}.",
                clinic.ClinicId, context.MessageId);
            return;
        }

        // Validate join code & expiration whenever Members-Only or a join passcode is active
        var requiresJoinCode = clinic.IsMembersOnly || !string.IsNullOrWhiteSpace(clinic.JoinCode);
        if (requiresJoinCode)
        {
            if (string.IsNullOrWhiteSpace(clinic.JoinCode))
            {
                _logger.LogWarning(
                    "[PatientJoinRequestedHandler] Members-only clinic {ClinicId} has no JoinCode configured. Dropping message {MessageId}.",
                    clinic.ClinicId, context.MessageId);
                return;
            }

            var normalizedProvidedCode = message.JoinCode?.Trim().ToUpperInvariant();
            var normalizedClinicCode = clinic.JoinCode.Trim().ToUpperInvariant();
            if (!string.Equals(normalizedProvidedCode, normalizedClinicCode, StringComparison.Ordinal))
            {
                _logger.LogWarning(
                    "[PatientJoinRequestedHandler] Invalid JoinCode for clinic {ClinicId}. Provided: {ProvidedCode}, Expected: {ExpectedCode}. Dropping message {MessageId}.",
                    clinic.ClinicId, normalizedProvidedCode, normalizedClinicCode, context.MessageId);
                return;
            }

            if (clinic.JoinCodeExpiresAt.HasValue && clinic.JoinCodeExpiresAt.Value < DateTime.UtcNow)
            {
                _logger.LogWarning(
                    "[PatientJoinRequestedHandler] JoinCode for clinic {ClinicId} expired at {ExpiredAt}. Dropping message {MessageId}.",
                    clinic.ClinicId, clinic.JoinCodeExpiresAt.Value, context.MessageId);
                return;
            }
        }

        // Check idempotency using JoinRequestId / CorrelationId (never overload CloudPatientId)
        var correlationIdStr = context.CorrelationId.ToString();
        var existingPatient = await ClinicJoinPatientLookup.FindByJoinIdentifiersAsync(
            _dbContext,
            clinic.ClinicId,
            message.JoinRequestId,
            context.CorrelationId,
            ct);

        if (existingPatient != null)
        {
            _logger.LogInformation(
                "[PatientJoinRequestedHandler] Patient join request with correlation ID {CorrelationId} or join request ID {JoinRequestId} already processed ({PatientId}). Skipping.",
                context.CorrelationId, message.JoinRequestId, existingPatient.Id);
            return;
        }

        // Atomic sequential PatientCode generation: PAT-{yyyy}-{seq:D5}
        var year = DateTime.UtcNow.Year;
        var patientCode = await _codeGenerator.GenerateNextCodeAsync(clinic.TenantId, clinic.ClinicId, year, ct);

        // Patient ID allocation
        var patientId = message.JoinRequestId ?? Guid.NewGuid();
        var idExists = await _dbContext.Patients.IgnoreQueryFilters().AnyAsync(p => p.Id == patientId, ct);
        if (idExists) patientId = Guid.NewGuid();

        var customFields = message.CustomFields != null
            ? new Dictionary<string, object?>(message.CustomFields)
            : new Dictionary<string, object?>();

        customFields["join_tracking_id"] = correlationIdStr;
        if (message.JoinRequestId.HasValue && message.JoinRequestId.Value != Guid.Empty)
        {
            customFields["join_request_id"] = message.JoinRequestId.Value.ToString();
        }

        if (!string.IsNullOrWhiteSpace(message.Address) && !customFields.ContainsKey("primary_address_line"))
        {
            customFields["primary_address_line"] = message.Address.Trim();
        }

        // Duplicate detection against active unarchived clinic charts (stored strictly clinic-internal for RA 10173 compliance)
        var duplicateMatches = await DetectPotentialDuplicatesAsync(clinic.ClinicId, message, ct);
        if (duplicateMatches.Count > 0)
        {
            customFields["potential_duplicate_matches"] = duplicateMatches;
        }

        // Create Patient in quarantine (CloudPatientId remains null until claimed/linked)
        var clinicPatient = new Patient
        {
            Id = patientId,
            TenantId = clinic.TenantId,
            ClinicId = clinic.ClinicId,
            CloudPatientId = null,
            PatientCode = patientCode,
            FirstName = message.FirstName.Trim(),
            LastName = message.LastName.Trim(),
            MiddleName = message.MiddleName?.Trim(),
            Suffix = message.Suffix?.Trim(),
            DateOfBirth = message.DateOfBirth,
            Sex = string.IsNullOrWhiteSpace(message.Sex)
                ? BiologicalSex.Unknown
                : ClinicEz.Clinic.Application.Features.Patients.Commands.RegisterClinicPatientCommandHandler.ParseBiologicalSex(message.Sex),
            CivilStatus = Enum.TryParse<CivilStatus>(message.CivilStatus, true, out var cs) ? cs : null,
            ContactNumber = !string.IsNullOrWhiteSpace(message.ContactNumber) ? message.ContactNumber.Trim() : "N/A",
            Email = message.Email?.Trim(),
            PhilHealthNumber = message.PhilHealthPin?.Trim(),
            SeniorCitizenId = message.SeniorCitizenId?.Trim(),
            PwdId = message.PwdId?.Trim(),
            VerificationStatus = PatientVerificationStatus.PendingVerification,
            CustomFields = customFields,
            CreatedAt = DateTime.UtcNow,
            CreatedBy = "System:PatientJoin"
        };

        // Map PhilHealth Member Type credentials into relational PatientPhilHealthMembership
        if (!string.IsNullOrWhiteSpace(message.PhilHealthPin) || string.Equals(message.MemberType, "DD", StringComparison.OrdinalIgnoreCase))
        {
            var isDependent = string.Equals(message.MemberType, "DD", StringComparison.OrdinalIgnoreCase);
            var (principalFirstName, principalLastName) = SplitFullName(message.PrincipalFullName);

            var membership = new PatientPhilHealthMembership
            {
                Id = Guid.NewGuid(),
                TenantId = clinic.TenantId,
                ClinicId = clinic.ClinicId,
                PatientId = clinicPatient.Id,
                MemberPin = isDependent ? message.PrincipalMemberPin?.Trim() : message.PhilHealthPin?.Trim(),
                MemberType = isDependent ? PhilHealthMemberType.DD : PhilHealthMemberType.MM,
                PrincipalMemberPin = isDependent ? message.PrincipalMemberPin?.Trim() : null,
                PrincipalLastName = isDependent ? principalLastName : null,
                PrincipalFirstName = isDependent ? principalFirstName : null,
                PrincipalDateOfBirth = isDependent ? message.PrincipalDateOfBirth : null,
                DependentRelationship = isDependent && Enum.TryParse<PhilHealthDependentRelationship>(NormalizeRelationship(message.PrincipalRelationship), true, out var rel) ? rel : null,
                DefaultWalkInAtc = "A",
                CreatedAt = DateTime.UtcNow,
                CreatedBy = "System:PatientJoin"
            };

            clinicPatient.PhilHealthMembership = membership;
            await _dbContext.PatientPhilHealthMemberships.AddAsync(membership, ct);
        }

        // Persist structured allergies in PatientAllergy
        if (message.Allergies != null && message.Allergies.Count > 0)
        {
            var allergyNames = new List<string>();
            foreach (var item in message.Allergies)
            {
                if (string.IsNullOrWhiteSpace(item.Allergen)) continue;

                var category = Enum.TryParse<AllergyCategory>(item.Category, true, out var cat) ? cat : AllergyCategory.Medication;
                var severity = Enum.TryParse<AllergySeverity>(item.Severity, true, out var sev)
                    ? sev
                    : (item.IsAnaphylactic ? AllergySeverity.LifeThreatening : AllergySeverity.Moderate);

                var allergy = new PatientAllergy
                {
                    Id = Guid.NewGuid(),
                    TenantId = clinic.TenantId,
                    ClinicId = clinic.ClinicId,
                    PatientId = clinicPatient.Id,
                    Allergen = item.Allergen.Trim(),
                    Category = category,
                    Severity = severity,
                    IsAnaphylactic = item.IsAnaphylactic,
                    AllergenDrugCode = item.AllergenDrugCode?.Trim(),
                    ReactionManifestation = item.ReactionManifestation?.Trim(),
                    OnsetDate = item.OnsetDate,
                    Notes = item.Notes?.Trim(),
                    Status = AllergyStatus.Active,
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = "System:PatientJoin"
                };

                await _dbContext.PatientAllergies.AddAsync(allergy, ct);
                (clinicPatient.Allergies ??= new List<PatientAllergy>()).Add(allergy);
            }
        }

        DateOnly today;
        if (!string.IsNullOrWhiteSpace(clinic.TimeZoneId) || _workspaceProfiles != null)
        {
            WorkspaceProfile? workspaceProfile = null;
            if (_workspaceProfiles != null && !string.IsNullOrWhiteSpace(clinic.TenantId))
            {
                workspaceProfile = await _workspaceProfiles.GetAsync(clinic.TenantId, ct);
            }

            var effectiveTzId = ClinicTimeZoneResolver.ResolveEffectiveTimeZoneId(clinic, workspaceProfile);
            var tz = ClinicTimeZoneResolver.ResolveTimeZone(effectiveTzId);
            today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, tz));
        }
        else
        {
            today = DateOnly.FromDateTime(DateTime.UtcNow);
        }

        var middleInitial = !string.IsNullOrWhiteSpace(clinicPatient.MiddleName) ? $" {clinicPatient.MiddleName[0]}." : "";
        var suffixStr = !string.IsNullOrWhiteSpace(clinicPatient.Suffix) ? $" {clinicPatient.Suffix}" : "";
        var fullPatientName = $"{clinicPatient.LastName}, {clinicPatient.FirstName}{middleInitial}{suffixStr}";

        // Quarantined attachments persistence into ClinicRecordAttachments
        if (message.Attachments != null && message.Attachments.Count > 0)
        {
            foreach (var att in message.Attachments)
            {
                var storageUri = att.StorageKey ?? att.StorageUri ?? $"tenants/{clinic.TenantId}/clinics/{clinic.ClinicId}/records/{Guid.NewGuid():N}.cez";
                var title = !string.IsNullOrWhiteSpace(att.Title)
                    ? att.Title.Trim()
                    : (!string.IsNullOrWhiteSpace(att.FileName) ? att.FileName.Trim() : "External Document");
                var fileName = !string.IsNullOrWhiteSpace(att.FileName) ? att.FileName.Trim() : "document.pdf";
                var contentType = !string.IsNullOrWhiteSpace(att.FileType)
                    ? att.FileType.Trim()
                    : (!string.IsNullOrWhiteSpace(att.ContentType) ? att.ContentType.Trim() : "application/pdf");
                var recordType = MapRecordType(att.Category ?? att.RecordType);

                var attachment = new RecordAttachment
                {
                    Id = att.Id.HasValue && att.Id.Value != Guid.Empty ? att.Id.Value : Guid.NewGuid(),
                    TenantId = clinic.TenantId,
                    ClinicId = clinic.ClinicId,
                    PatientId = clinicPatient.Id,
                    RecordType = recordType,
                    Title = title,
                    FileName = fileName,
                    ContentType = contentType,
                    FileSizeBytes = att.FileSizeBytes,
                    StorageUri = storageUri,
                    DocumentDate = att.DocumentDate ?? today,
                    Notes = att.Notes?.Trim() ?? "Uploaded by patient via public join registration",
                    UploadedByStaffName = "Patient Public Join Intake",
                    VerificationStatus = "PendingVerification",
                    EncryptionAlgorithm = "AES-256-GCM",
                    EncryptionKeyId = "cmk-v1",
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = "System:PatientJoin"
                };

                await _dbContext.RecordAttachments.AddAsync(attachment, ct);
            }
        }

        await _dbContext.Patients.AddAsync(clinicPatient, ct);

        string queueNumber = string.Empty;
        var queueGateKey = ClinicConcurrencyGate.QueueKey(clinic.ClinicId, today);
        await ClinicConcurrencyGate.ExecuteAsync(queueGateKey, async () =>
        {
            var existingActive = await ActiveQueueTicketHelper.FindActiveTicketAsync(
                _dbContext.QueueItems.IgnoreQueryFilters(),
                _dbContext.Patients.IgnoreQueryFilters(),
                clinic.ClinicId,
                today,
                clinicPatient.Id,
                clinicPatient.CloudPatientId,
                ct);

            if (existingActive != null)
            {
                queueNumber = existingActive.QueueNumber;
            }
            else
            {
                var (nextQueueSeq, allocatedQueueNumber) = await QueueSeriesHelper.GetNextQueueSequenceAsync(
                    _dbContext.QueueItems
                        .IgnoreQueryFilters()
                        .Where(q => !q.IsDeleted && q.ClinicId == clinic.ClinicId && q.QueueDate == today),
                    "Q",
                    ct);

                queueNumber = allocatedQueueNumber;

                var queueItem = new QueueItem
                {
                    Id = Guid.NewGuid(),
                    TenantId = clinic.TenantId,
                    ClinicId = clinic.ClinicId,
                    QueueNumber = queueNumber,
                    SequenceNumber = nextQueueSeq,
                    QueueDate = today,
                    PatientId = clinicPatient.Id,
                    CloudPatientId = clinicPatient.CloudPatientId,
                    PatientName = fullPatientName,
                    Priority = QueuePriority.Routine,
                    Status = QueueStatus.Waiting,
                    VisitType = VisitType.RoutineCheckup,
                    CheckInTime = DateTime.UtcNow,
                    ChiefComplaint = message.ReasonForVisit?.Trim(),
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = "System:PatientJoin"
                };

                await _dbContext.QueueItems.AddAsync(queueItem, ct);
            }

            var joinSourceId = clinicPatient.Id.ToString();
            var joinNotifExists = await _dbContext.StaffNotifications
                .IgnoreQueryFilters()
                .AnyAsync(n =>
                    n.ClinicId == clinic.ClinicId &&
                    n.SourceType == "PatientJoin" &&
                    n.SourceId == joinSourceId,
                    ct);

            if (!joinNotifExists)
            {
                var dupCount = duplicateMatches.Count;
                var notifTitle = dupCount > 0
                    ? $"Verification Required ({dupCount} possible duplicate{(dupCount == 1 ? "" : "s")}): {fullPatientName}"
                    : $"Verification Required: {fullPatientName}";
                var notifBody = dupCount > 0
                    ? $"{fullPatientName} self-registered via reception link/QR ({queueNumber}). {dupCount} existing active chart match(es) detected — review whether to verify as new or attach visit to an existing chart."
                    : $"{fullPatientName} self-registered via reception link/QR ({queueNumber}) and requires staff verification.";

                await _dbContext.StaffNotifications.AddAsync(new StaffNotification
                {
                    Id = Guid.NewGuid(),
                    TenantId = clinic.TenantId,
                    ClinicId = clinic.ClinicId,
                    RecipientStaffId = null,
                    RecipientRole = null,
                    Title = notifTitle,
                    Body = notifBody,
                    Category = StaffNotificationCategory.Queue,
                    Urgency = NotificationUrgency.Urgent,
                    ActionRoute = "Patients",
                    ActionParamsJson = $"{{\"patientId\":\"{clinicPatient.Id}\",\"verificationFilter\":\"PendingVerification\"}}",
                    SourceType = "PatientJoin",
                    SourceId = joinSourceId,
                    IsRead = false,
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = "System:PatientJoin"
                }, ct);
            }

            _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
                tenantId: clinic.TenantId,
                clinicId: clinic.ClinicId,
                category: ClinicAuditCategories.Patient,
                severity: ClinicAuditSeverities.Routine,
                action: "patient.interop.join_requested",
                targetEntityType: "Patient",
                targetEntityId: clinicPatient.Id.ToString("D"),
                outcome: ClinicAuditOutcomes.Success,
                description: $"Ingested public patient join request ({clinicPatient.PatientCode}, queue {queueNumber}).",
                sourceService: "portal",
                messageId: context.MessageId,
                correlationId: context.CorrelationId,
                patientId: clinicPatient.Id,
                patientName: fullPatientName,
                patientPin: clinicPatient.PhilHealthNumber,
                metadata: new
                {
                    PatientCode = clinicPatient.PatientCode,
                    QueueNumber = queueNumber,
                    JoinRequestId = message.JoinRequestId,
                    DuplicateCandidateCount = duplicateMatches.Count
                }));

            const int maxAttempts = 3;
            for (var attempt = 1; attempt <= maxAttempts; attempt++)
            {
                try
                {
                    await _dbContext.SaveChangesAsync(ct);
                    break;
                }
                catch (DbUpdateException ex) when (PatientCodeCollisionDetector.IsPatientCodeCollision(ex))
                {
                    if (attempt >= maxAttempts)
                    {
                        throw new InvalidOperationException($"Failed to ingest patient join request after {maxAttempts} sequence allocation attempts.", ex);
                    }

                    await _codeGenerator.SynchronizeTrackerWithMaxExistingAsync(clinic.TenantId, clinic.ClinicId, year, ct);
                    var nextCode = await _codeGenerator.GenerateNextCodeAsync(clinic.TenantId, clinic.ClinicId, year, ct);
                    clinicPatient.PatientCode = nextCode;
                }
            }
        }, ct);

        _logger.LogInformation(
            "[PatientJoinRequestedHandler] Successfully ingested join request for patient {PatientId} ({PatientCode}) at clinic {ClinicId} with queue ticket {QueueNumber}.",
            clinicPatient.Id, clinicPatient.PatientCode, clinic.ClinicId, queueNumber);
    }

    private static string? NormalizeRelationship(string? rel)
    {
        if (string.IsNullOrWhiteSpace(rel)) return null;
        return rel.Trim().ToUpperInvariant() switch
        {
            "S" or "SPOUSE" => "S",
            "C" or "CHILD" => "C",
            "P" or "PARENT" => "P",
            "D" or "DISABLED" => "D",
            _ => rel.Length == 1 ? rel.ToUpperInvariant() : "C"
        };
    }

    private static (string? FirstName, string? LastName) SplitFullName(string? fullName)
    {
        if (string.IsNullOrWhiteSpace(fullName)) return (null, null);
        var parts = fullName.Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 1) return (parts[0], parts[0]);
        var firstName = string.Join(" ", parts[..^1]);
        var lastName = parts[^1];
        return (firstName, lastName);
    }

    internal static string MapRecordType(string? docTypeCode)
    {
        if (string.IsNullOrWhiteSpace(docTypeCode)) return "LabResult";
        return docTypeCode.Trim().ToLowerInvariant() switch
        {
            "xray" or "outsidechestxray" or "chest-xray" or "radiology" => "OutsideChestXRay",
            "lab-result" or "labresult" or "lab" => "LabResult",
            "imaging" or "imagingreport" => "ImagingReport",
            "medical-certificate" or "medicalcertificate" or "medcert" => "MedicalCertificate",
            "referral" or "externalreferral" => "ExternalReferral",
            "pulmonary" or "spirometry" => "DiagnosticReport",
            "immunization" => "ImmunizationRecord",
            _ => "LabResult"
        };
    }

    private async Task<List<Dictionary<string, object?>>> DetectPotentialDuplicatesAsync(
        Guid clinicId,
        PatientJoinRequestedPayload message,
        CancellationToken ct)
    {
        var rawPin = message.PhilHealthPin?.Trim();
        var digitsPin = !string.IsNullOrWhiteSpace(rawPin) ? FuzzyMatcher.NormalizePhilHealthPin(rawPin) : null;
        var contact = message.ContactNumber?.Trim();
        var normContact = !string.IsNullOrWhiteSpace(contact) ? FuzzyMatcher.NormalizePhone(contact) : null;
        var firstName = message.FirstName?.Trim();
        var lastName = message.LastName?.Trim();
        var dob = message.DateOfBirth;

        bool hasPin = !string.IsNullOrWhiteSpace(rawPin);
        bool hasContact = !string.IsNullOrWhiteSpace(contact) && !string.IsNullOrWhiteSpace(normContact);
        bool hasNameDob = !string.IsNullOrWhiteSpace(firstName) && !string.IsNullOrWhiteSpace(lastName) && dob != default;

        if (!hasPin && !hasContact && !hasNameDob)
        {
            return new List<Dictionary<string, object?>>();
        }

        var candidates = await _dbContext.Patients
            .IgnoreQueryFilters()
            .AsNoTracking()
            .Where(p => !p.IsDeleted &&
                        !p.IsArchived &&
                        p.ClinicId == clinicId &&
                        ((hasPin && p.PhilHealthNumber != null && p.PhilHealthNumber.Trim().Length > 0) ||
                         (hasContact && p.ContactNumber.Length > 0) ||
                         (hasNameDob && p.DateOfBirth == dob)))
            .Take(200)
            .ToListAsync(ct);

        var scored = new List<(Patient Patient, int Score, List<string> Signals)>();
        foreach (var p in candidates)
        {
            var score = 0;
            var signals = new List<string>();

            if (hasPin && !string.IsNullOrWhiteSpace(p.PhilHealthNumber))
            {
                var candPin = FuzzyMatcher.NormalizePhilHealthPin(p.PhilHealthNumber);
                if (p.PhilHealthNumber.Trim().Equals(rawPin, StringComparison.OrdinalIgnoreCase) ||
                    (!string.IsNullOrEmpty(digitsPin) && candPin == digitsPin))
                {
                    score += 60;
                    signals.Add("PhilHealth PIN");
                }
            }

            if (hasContact && !string.IsNullOrWhiteSpace(p.ContactNumber))
            {
                var candPhone = FuzzyMatcher.NormalizePhone(p.ContactNumber);
                if (!string.IsNullOrEmpty(candPhone) && candPhone == normContact)
                {
                    score += 50;
                    signals.Add("Contact Number");
                }
            }

            if (hasNameDob && p.DateOfBirth == dob)
            {
                if (p.FirstName.Trim().Equals(firstName, StringComparison.OrdinalIgnoreCase) &&
                    p.LastName.Trim().Equals(lastName, StringComparison.OrdinalIgnoreCase))
                {
                    score += 60;
                    signals.Add("Full Name + DOB");
                }
                else
                {
                    var distFirst = FuzzyMatcher.LevenshteinDistance(p.FirstName, firstName!);
                    var distLast = FuzzyMatcher.LevenshteinDistance(p.LastName, lastName!);
                    var sim = FuzzyMatcher.CalculateSimilarity($"{p.FirstName} {p.LastName}", $"{firstName} {lastName}");
                    if ((distFirst <= 2 && distLast <= 2) || sim >= 0.80)
                    {
                        score += 50;
                        signals.Add("Similar Name + DOB");
                    }
                }
            }

            if (score >= 50)
            {
                scored.Add((p, score, signals));
            }
        }

        if (scored.Count == 0)
        {
            return new List<Dictionary<string, object?>>();
        }

        var top = scored
            .OrderByDescending(x => x.Score)
            .ThenBy(x => x.Patient.LastName)
            .Take(10)
            .ToList();

        var topIds = top.Select(x => x.Patient.Id).ToList();
        var consultCounts = await _dbContext.Consultations
            .IgnoreQueryFilters()
            .AsNoTracking()
            .Where(c => !c.IsDeleted && c.ClinicId == clinicId && topIds.Contains(c.PatientId))
            .GroupBy(c => c.PatientId)
            .Select(g => new { PatientId = g.Key, Count = g.Count(), LastAt = g.Max(x => (DateTime?)x.EncounterDate) })
            .ToDictionaryAsync(x => x.PatientId, ct);

        return top.Select(x =>
        {
            consultCounts.TryGetValue(x.Patient.Id, out var cs);
            return new Dictionary<string, object?>
            {
                ["patientId"] = x.Patient.Id,
                ["patientCode"] = x.Patient.PatientCode,
                ["fullName"] = $"{x.Patient.LastName}, {x.Patient.FirstName}",
                ["dateOfBirth"] = x.Patient.DateOfBirth?.ToString("yyyy-MM-dd"),
                ["contactNumber"] = x.Patient.ContactNumber,
                ["philHealthNumber"] = x.Patient.PhilHealthNumber,
                ["score"] = x.Score,
                ["matchedSignals"] = x.Signals,
                ["consultationCount"] = cs?.Count ?? 0,
                ["lastVisitAt"] = cs?.LastAt?.ToString("O")
            };
        }).ToList();
    }
}
