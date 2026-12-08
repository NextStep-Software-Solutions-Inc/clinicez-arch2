using System.Globalization;
using System.Net.Mail;
using System.Text.Json;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Appointments;
using ClinicEz.Patient.Application.Features.Clinics;
using ClinicEz.Patient.Application.Features.Sharing;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using MediatR;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Patient.Domain.Entities;

namespace ClinicEz.Patient.Application.Features.BookingDrafts.Commands.SubmitBookingDraft;

public sealed record SubmitBookingDraftCommand(
    Guid PatientId,
    Guid DraftId,
    string? VerifiedEmail = null,
    bool? TermsAccepted = null,
    string? FallbackEmail = null) : IRequest<string?>;

public sealed class SubmitBookingDraftCommandHandler : IRequestHandler<SubmitBookingDraftCommand, string?>
{
    // Keys of the patient-chosen sharing scope (the app's ShareableFieldKey). Name and mobile number are
    // the minimum a booking needs, so they are always sent; everything else is sent only when chosen.
    private const string ShareDateOfBirth = "dateOfBirth";
    private const string ShareSex = "sex";
    private const string ShareEmail = "email";
    private const string SharePhilHealthId = "philhealthId";

    /// <summary>Largest unencrypted attachment shared with the clinic by reference; bigger or encrypted files travel as metadata only.</summary>
    private const long MaxSharedAttachmentBytes = 10 * 1024 * 1024;
    private static readonly TimeSpan AttachmentLinkLifetime = TimeSpan.FromHours(24);

    private readonly IBookingDraftRepository _draftRepo;
    private readonly IClinicRepository _clinicRepo;
    private readonly IUnitOfWork _uow;
    private readonly IClinicMembershipRepository _membershipRepo;
    private readonly IInteropPublisher _publisher;
    private readonly IPatientRepository _patientRepo;
    private readonly IPatientAccessRepository _accessRepo;
    private readonly IStorageService _storage;
    private readonly SharingOptions _sharingOptions;
    private readonly PatientShareSnapshotBuilder _snapshots;
    private readonly IFileRecordRepository? _fileRepo;
    private readonly IPatientEncryptionService? _encryptionService;
    private readonly TimeProvider _timeProvider;
    private readonly IConfiguration? _configuration;
    private readonly ILogger<SubmitBookingDraftCommandHandler>? _logger;
    private readonly IOrganizationMembershipRepository? _orgMembershipRepo;
    private readonly ILiveClinicBookingGateway? _liveGateway;
    private readonly IPatientBookingQuotaService? _quotaService;

    public SubmitBookingDraftCommandHandler(
        IBookingDraftRepository draftRepo, IClinicRepository clinicRepo, IUnitOfWork uow,
        IClinicMembershipRepository membershipRepo, IInteropPublisher publisher,
        IPatientRepository patientRepo, IPatientAccessRepository accessRepo, IStorageService storage,
        IOptions<SharingOptions> sharingOptions, PatientShareSnapshotBuilder snapshots,
        IFileRecordRepository? fileRepo = null,
        IPatientEncryptionService? encryptionService = null,
        TimeProvider? timeProvider = null,
        IConfiguration? configuration = null,
        ILogger<SubmitBookingDraftCommandHandler>? logger = null,
        IOrganizationMembershipRepository? orgMembershipRepo = null,
        ILiveClinicBookingGateway? liveGateway = null,
        IPatientBookingQuotaService? quotaService = null)
    {
        _draftRepo = draftRepo; _clinicRepo = clinicRepo; _uow = uow;
        _membershipRepo = membershipRepo;
        _publisher = publisher;
        _patientRepo = patientRepo;
        _accessRepo = accessRepo;
        _storage = storage;
        _sharingOptions = sharingOptions.Value;
        _snapshots = snapshots;
        _fileRepo = fileRepo;
        _encryptionService = encryptionService;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _configuration = configuration;
        _logger = logger;
        _orgMembershipRepo = orgMembershipRepo;
        _liveGateway = liveGateway;
        _quotaService = quotaService;
    }

    public async Task<string?> Handle(SubmitBookingDraftCommand request, CancellationToken cancellationToken)
    {
        var draft = await _draftRepo.GetByIdAsync(request.DraftId, cancellationToken)
            ?? throw new NotFoundException($"Booking draft '{request.DraftId}' was not found.");

        if (draft.PatientId != request.PatientId)
            throw new ForbiddenException("This booking draft does not belong to the requesting patient.");

        if (draft.Status == BookingDraftStatus.Ready)
            throw new ConflictException("Booking has already been submitted.");

        if (request.TermsAccepted == false)
            throw new BadRequestException("You must accept the clinic booking terms and conditions before booking.");

        if (request.TermsAccepted == true && !draft.TermsAccepted)
        {
            draft.TermsAccepted = true;
            draft.TermsAcceptedAtUtc = _timeProvider.GetUtcNow().UtcDateTime;
        }

        var clinic = await _clinicRepo.GetByIdAsync(draft.ClinicId, cancellationToken)
            ?? throw new NotFoundException($"Clinic '{draft.ClinicId}' was not found.");

        var access = await ClinicAccessHelper.EvaluateAccessAsync(
            clinic,
            request.PatientId,
            _membershipRepo,
            _orgMembershipRepo,
            cancellationToken);
        if (!access.IsUnlocked)
            throw new ConflictException(access.BlockReason ?? "Active clinic membership is required before booking.");

        if (!clinic.SupportsAppointments)
            throw new ConflictException("Online booking is currently paused for this clinic.");

        if (string.IsNullOrWhiteSpace(clinic.TenantId))
            throw new ConflictException($"Online booking at {clinic.Name} is currently unavailable. Please check back later or contact the clinic directly.");

        BookingScheduleValidation.ValidateBookingSchedule(
            draft.PreferredDate,
            draft.PreferredTime,
            _timeProvider);

        var selectedProviderPre = draft.ProviderId.HasValue
            ? clinic.HealthcareProviders.FirstOrDefault(p => p.Id == draft.ProviderId.Value)
                ?? clinic.HealthcareProviders.FirstOrDefault(p => p.PractitionerId == draft.ProviderId.Value)
            : null;
        var resolvedProviderIdPre = selectedProviderPre?.Id ?? draft.ProviderId;
        var normalizedType = BookingRequestHelper.NormalizeAppointmentType(
            draft.AppointmentType,
            draft.Notes,
            draft.Reason);

        await BookingRequestHelper.ValidateLiveAndQuotaAsync(
            _liveGateway,
            _quotaService,
            clinic,
            request.PatientId,
            resolvedProviderIdPre,
            draft.PreferredDate,
            draft.PreferredTime,
            normalizedType,
            excludeDraftId: draft.Id,
            cancellationToken);

        var patient = await _patientRepo.GetWithProfileAsync(request.PatientId, cancellationToken)
            ?? throw new NotFoundException($"Patient '{request.PatientId}' was not found.");

        var shared = ParseShareFields(draft.ShareFieldsJson);
        var philhealth = shared.Contains(SharePhilHealthId)
            ? patient.GovernmentIds.FirstOrDefault(g => g.IdType == GovernmentIdType.PhilHealth)
            : null;

        var attachedItems = new List<BookedAttachmentItem>();
        var attachedFiles = new List<FileRecord>();
        if (_fileRepo != null && !string.IsNullOrWhiteSpace(draft.AttachedFileIdsJson) && draft.AttachedFileIdsJson != "[]")
        {
            try
            {
                var fileIds = JsonSerializer.Deserialize<List<Guid>>(draft.AttachedFileIdsJson);
                if (fileIds != null && fileIds.Count > 0)
                {
                    foreach (var fileId in fileIds)
                    {
                        var file = await _fileRepo.GetByIdAsync(fileId, cancellationToken);
                        if (file != null && file.PatientId == request.PatientId)
                        {
                            attachedItems.Add(new BookedAttachmentItem
                            {
                                FileId = file.Id,
                                FileName = file.FileName,
                                DocumentTypeCode = file.DocumentType?.Code,
                                MimeType = file.MimeType,
                                SizeBytes = file.SizeBytes
                            });
                            attachedFiles.Add(file);
                        }
                    }
                }
            }
            catch (JsonException)
            {
                // Degrade gracefully if json parse fails
            }
        }

        // Only the clinical sections the patient ticked are read; personal-identity sub-scopes stay governed by shareFieldsJson.
        const SharingScopes personalIdentityScopes =
            SharingScopes.Demographics | SharingScopes.GovernmentIds | SharingScopes.Addresses | SharingScopes.EmergencyContacts;
        var sections = (SharingScopes)(int)draft.ShareSections & ~personalIdentityScopes;
        var sharedContent = sections == SharingScopes.None ? null : await _snapshots.BuildAsync(patient.Id, sections, cancellationToken);

        var selectedProvider = draft.ProviderId.HasValue
            ? clinic.HealthcareProviders.FirstOrDefault(p => p.Id == draft.ProviderId.Value)
                ?? clinic.HealthcareProviders.FirstOrDefault(p => p.PractitionerId == draft.ProviderId.Value)
            : null;
        var resolvedProviderId = selectedProvider?.Id ?? draft.ProviderId;
        var resolvedProviderName = !string.IsNullOrWhiteSpace(draft.ProviderName)
            ? draft.ProviderName.Trim()
            : selectedProvider?.Name;
        var resolvedCanonicalProviderId = selectedProvider?.PractitionerId;

        var booking = new AppointmentBookedEvent
        {
            DraftId = draft.Id,
            PatientId = request.PatientId,
            ClinicId = clinic.Id,
            ProviderId = resolvedProviderId,
            ProviderName = resolvedProviderName,
            CanonicalProviderId = resolvedCanonicalProviderId,
            TenantId = clinic.TenantId,
            PreferredDate = draft.PreferredDate,
            PreferredTime = draft.PreferredTime,
            RequiresClinicAssignment = !resolvedProviderId.HasValue || string.IsNullOrWhiteSpace(draft.PreferredTime),
            AppointmentType = normalizedType,
            Reason = draft.Reason,
            ChiefComplaint = draft.ChiefComplaint,
            Notes = draft.Notes,
            TermsAccepted = draft.TermsAccepted,
            TermsAcceptedAtUtc = draft.TermsAcceptedAtUtc,
            ShareFieldsJson = draft.ShareFieldsJson,
            AttachedFileIdsJson = draft.AttachedFileIdsJson,
            AttachedFiles = attachedItems,
            CreatedAt = DateTime.UtcNow,
            PatientFirstName = patient.FirstName,
            PatientMiddleName = patient.MiddleName,
            PatientLastName = patient.LastName,
            PatientSuffix = patient.Suffix,
            ContactNumber = patient.Mobile,
            DateOfBirth = shared.Contains(ShareDateOfBirth) ? patient.DateOfBirth : null,
            Gender = shared.Contains(ShareSex) ? patient.Sex?.ToString() : null,
            Email = shared.Contains(ShareEmail) ? patient.Email : null,
            PhilHealthNumber = philhealth?.IdNumber,
            PhilHealthCategory = philhealth?.PhilhealthCategory,
            SponsorPin = philhealth?.SponsorPin,
            SponsorLastName = philhealth?.SponsorLastName,
            SponsorFirstName = philhealth?.SponsorFirstName,
            SponsorMiddleName = philhealth?.SponsorMiddleName,
            SponsorSuffix = philhealth?.SponsorSuffix,
            SponsorDob = philhealth?.SponsorDob,
            SponsorRelationship = philhealth?.SponsorRelationship,
            SharedScopes = SharingScopes.Demographics | sections,
            SharedItems = sharedContent?.Items ?? []
        };

        // Enqueued before the save below, so the outbox row and the booking commit atomically.
        _publisher.Enqueue(
            InteropTypes.PatientAppointmentBooked,
            Party.ForPatient(request.PatientId.ToString()),
            Party.ForFacility(clinic.TenantId, clinic.Id.ToString(), FacilityType.Clinic),
            draft.Id,
            booking);

        var clinicParty = Party.ForFacility(clinic.TenantId, clinic.Id.ToString(), FacilityType.Clinic);
        var sharedAttachmentCount = await ShareAttachmentsAsync(draft.Id, request.PatientId, clinicParty, attachedFiles, cancellationToken);
        await RecordGrantAsync(draft, request.PatientId, clinic.TenantId, clinicParty, shared, sections, sharedAttachmentCount, cancellationToken);

        EnqueueBookingConfirmationEmail(draft, clinic, patient, resolvedProviderName, request.VerifiedEmail, request.FallbackEmail);

        var membership = await _membershipRepo.GetByPatientAndClinicAsync(request.PatientId, clinic.Id, cancellationToken);
        if (membership is null && clinic.IsPublic)
        {
            // Consents are never presumed: only an explicit join records them. What a booking shares is
            // governed by the draft's sharing scope above. Open (non-gated) clinics auto-verify patients
            // upon booking, so reflect Active membership immediately instead of stranding them in Pending.
            membership = new ClinicMembership
            {
                PatientId = request.PatientId,
                ClinicId = clinic.Id,
                Status = clinic.IsGated ? ClinicMembershipStatus.Pending : ClinicMembershipStatus.Active
            };
            await _membershipRepo.AddAsync(membership, cancellationToken);
        }

        draft.Status = BookingDraftStatus.Ready;
        _draftRepo.Update(draft);
        await _uow.SaveChangesAsync(cancellationToken);

        return $"PENDING-{draft.Id:N}";
    }

    // Attached files are decrypted with patient's PMK and shared with the clinic via FileBase64 (and fallback DownloadUrl).
    private async Task<int> ShareAttachmentsAsync(
        Guid draftId, Guid patientId, Party clinicParty, IReadOnlyList<FileRecord> files, CancellationToken cancellationToken)
    {
        var shared = 0;
        foreach (var file in files.Where(f =>
                     !string.IsNullOrEmpty(f.StorageKey) && f.SizeBytes <= MaxSharedAttachmentBytes))
        {
            var url = await _storage.GeneratePresignedDownloadUrlAsync(file.StorageKey, AttachmentLinkLifetime, cancellationToken);
            string? fileBase64 = null;

            if (_encryptionService != null
                && !string.IsNullOrWhiteSpace(file.WrappedKeyJson)
                && !string.IsNullOrWhiteSpace(file.EncryptionIvBase64)
                && !string.IsNullOrWhiteSpace(file.EncryptionTagBase64))
            {
                try
                {
                    var ciphertext = await _storage.DownloadAsync(file.StorageKey, cancellationToken);
                    var plaintext = await _encryptionService.DecryptAsync(
                        ciphertext,
                        file.EncryptionIvBase64,
                        file.EncryptionTagBase64,
                        file.WrappedKeyJson,
                        patientId,
                        cancellationToken);
                    fileBase64 = Convert.ToBase64String(plaintext);
                }
                catch
                {
                    // Fall back to DownloadUrl reference if decryption or storage download fails
                }
            }
            else
            {
                try
                {
                    var bytes = await _storage.DownloadAsync(file.StorageKey, cancellationToken);
                    fileBase64 = Convert.ToBase64String(bytes);
                }
                catch
                {
                    // Fall back to DownloadUrl reference
                }
            }

            _publisher.Enqueue(
                InteropTypes.PatientRecordShared,
                Party.ForPatient(patientId.ToString()),
                clinicParty,
                draftId,
                new PatientRecordSharedPayload
                {
                    DraftId = draftId,
                    PatientId = patientId,
                    FileId = file.Id,
                    FileName = file.FileName,
                    MimeType = file.MimeType,
                    SizeBytes = file.SizeBytes,
                    DocumentTypeCode = file.DocumentType?.Code,
                    DownloadUrl = url,
                    ExpiresAtUtc = DateTime.UtcNow.Add(AttachmentLinkLifetime),
                    FileBase64 = fileBase64
                });
            shared++;
        }

        return shared;
    }

    private async Task RecordGrantAsync(
        BookingDraft draft, Guid patientId, string tenantId, Party clinicParty, HashSet<string> shared, SharingScopes sections,
        int sharedAttachmentCount, CancellationToken cancellationToken)
    {
        var grant = new PatientAccessGrant
        {
            PatientId = patientId,
            TenantId = tenantId,
            FacilityId = draft.ClinicId,
            Scopes = AccessScopes.Demographics | (AccessScopes)(int)sections,
            Purpose = "Appointment booking",
            ExpiresAt = DateTime.UtcNow.AddDays(_sharingOptions.BookingGrantDays),
            Source = AccessGrantSource.Booking,
            DraftId = draft.Id
        };
        await _accessRepo.AddGrantAsync(grant, cancellationToken);

        var fields = new List<string> { "name", "mobile number" };
        fields.AddRange(new[] { ShareDateOfBirth, ShareSex, ShareEmail, SharePhilHealthId }.Where(shared.Contains));
        fields.AddRange(SharingScopeMap.ToNames(sections));
        if (sharedAttachmentCount > 0)
            fields.Add($"{sharedAttachmentCount} attachment(s)");

        await _accessRepo.AddLogAsync(new PatientAccessLog
        {
            PatientId = patientId,
            GrantId = grant.Id,
            Actor = clinicParty.Address,
            Action = "BookingShared",
            Detail = $"Shared with the booking: {string.Join(", ", fields)}"
        }, cancellationToken);
    }

    private void EnqueueBookingConfirmationEmail(
        BookingDraft draft,
        Clinic clinic,
        Domain.Entities.Patient patient,
        string? resolvedProviderName,
        string? verifiedEmail,
        string? fallbackEmail)
    {
        var recipientEmail = ResolveValidEmail(patient.Email)
            ?? ResolveValidEmail(verifiedEmail)
            ?? ResolveValidEmail(fallbackEmail);
        if (recipientEmail is null)
        {
            _logger?.LogInformation(
                "Skipping appointment confirmation email for booking draft {DraftId}: patient {PatientId} has no valid email address.",
                draft.Id, patient.Id);
            return;
        }

        if (string.IsNullOrWhiteSpace(patient.Email))
        {
            patient.Email = recipientEmail;
            _patientRepo.Update(patient);
        }

        var bookingReference = FormatBookingReference(draft.Id);
        var clinicName = !string.IsNullOrWhiteSpace(clinic.Name) ? clinic.Name.Trim() : "Clinic EZ";
        var safeClinicSubjectName = new string(clinicName.Where(c => !char.IsControl(c)).ToArray()).Trim();
        if (string.IsNullOrWhiteSpace(safeClinicSubjectName))
        {
            safeClinicSubjectName = "Clinic EZ";
        }

        var patientName = string.Join(
            " ",
            new[] { patient.FirstName, patient.LastName }
                .Where(s => !string.IsNullOrWhiteSpace(s))
                .Select(s => s!.Trim()));
        if (string.IsNullOrWhiteSpace(patientName))
        {
            patientName = "Patient";
        }

        var scheduledDate = draft.PreferredDate.HasValue
            ? draft.PreferredDate.Value.ToString("MMMM d, yyyy", CultureInfo.InvariantCulture)
            : "To be confirmed";

        var scheduledTime = BookingScheduleValidation.TryParsePreferredTime(draft.PreferredTime, out var parsedTime)
            ? $"{parsedTime.ToString("h:mm tt", CultureInfo.InvariantCulture)} PHT"
            : (!string.IsNullOrWhiteSpace(draft.PreferredTime) ? draft.PreferredTime.Trim() : "To be confirmed");

        var model = new Dictionary<string, string>
        {
            ["patientName"] = patientName,
            ["bookingReference"] = bookingReference,
            ["clinicName"] = clinicName,
            ["doctorName"] = !string.IsNullOrWhiteSpace(resolvedProviderName) ? resolvedProviderName.Trim() : "To be assigned",
            ["scheduledDate"] = scheduledDate,
            ["scheduledTime"] = scheduledTime,
            ["consultationMode"] = BookingRequestHelper.ResolveConsultationModeDisplay(draft.AppointmentType, draft.Notes, draft.Reason)
        };

        if (!string.IsNullOrWhiteSpace(clinic.Address))
        {
            model["clinicAddress"] = clinic.Address.Trim();
        }

        if (!string.IsNullOrWhiteSpace(draft.Reason))
        {
            model["reason"] = draft.Reason.Trim();
        }

        var appointmentsUrl = ResolvePatientAppointmentsUrl();
        if (appointmentsUrl is not null)
        {
            model["appointmentsUrl"] = appointmentsUrl;
        }

        var emailSubject = $"Appointment Request Received (#{bookingReference}) — {safeClinicSubjectName}";

        _publisher.Enqueue(
            InteropTypes.NotificationEmailRequested,
            Party.PatientPlane,
            Party.Portal,
            draft.Id,
            new NotificationEmailRequestedPayload
            {
                To = recipientEmail,
                Subject = emailSubject,
                TemplateKey = NotificationEmailTemplates.AppointmentBookingConfirmation,
                Model = model,
                FromFacilityName = clinicName
            });
    }

    internal static string FormatBookingReference(Guid draftId) =>
        $"EZ-{draftId.ToString("N")[..7].ToUpperInvariant()}";

    private string? ResolvePatientAppointmentsUrl()
    {
        var baseUrl = ResolvePatientPortalUrl();
        if (baseUrl is null)
        {
            return null;
        }

        return baseUrl.EndsWith("/appointments", StringComparison.OrdinalIgnoreCase)
            ? baseUrl
            : $"{baseUrl}/appointments";
    }

    private string? ResolvePatientPortalUrl()
    {
        var configured = _configuration?["PatientApp:BaseUrl"]?.Trim();
        if (!string.IsNullOrWhiteSpace(configured) &&
            Uri.TryCreate(configured, UriKind.Absolute, out var explicitUri) &&
            explicitUri.Scheme is "http" or "https")
        {
            return explicitUri.AbsoluteUri.TrimEnd('/');
        }

        var baseDomain = _configuration?["Facility:BaseDomain"]?.Trim().TrimStart('.');
        if (!string.IsNullOrWhiteSpace(baseDomain) &&
            !baseDomain.Equals("localhost", StringComparison.OrdinalIgnoreCase) &&
            Uri.TryCreate($"https://my.{baseDomain}", UriKind.Absolute, out var domainUri))
        {
            return domainUri.AbsoluteUri.TrimEnd('/');
        }

        return null;
    }

    internal static string? ResolveValidEmail(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var trimmed = value.Trim();
        if (trimmed.Length is 0 or > 254 || trimmed.Any(c => char.IsControl(c) || c is ',' or ';' or ' '))
        {
            return null;
        }

        return MailAddress.TryCreate(trimmed, out var parsed) && string.Equals(parsed.Address, trimmed, StringComparison.Ordinal)
            ? trimmed
            : null;
    }

    private static HashSet<string> ParseShareFields(string shareFieldsJson)
    {
        try
        {
            var keys = JsonSerializer.Deserialize<List<string>>(shareFieldsJson) ?? [];
            return new HashSet<string>(keys, StringComparer.OrdinalIgnoreCase);
        }
        catch (JsonException)
        {
            return new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        }
    }
}
