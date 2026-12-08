using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.BookingDrafts.Commands.SubmitBookingDraft;
using ClinicEz.Patient.Application.Features.Sharing;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;
using NSubstitute;

namespace ClinicEz.Patient.Application.Tests.Features.BookingDrafts.Commands;

using Patient = ClinicEz.Patient.Domain.Entities.Patient;

public sealed class SubmitBookingDraftCommandHandlerTests
{
    private readonly IBookingDraftRepository _draftRepo = Substitute.For<IBookingDraftRepository>();
    private readonly IClinicRepository _clinicRepo = Substitute.For<IClinicRepository>();
    private readonly IUnitOfWork _uow = Substitute.For<IUnitOfWork>();
    private readonly IClinicMembershipRepository _membershipRepo = Substitute.For<IClinicMembershipRepository>();
    private readonly IInteropPublisher _publisher = Substitute.For<IInteropPublisher>();
    private readonly IPatientRepository _patientRepo = Substitute.For<IPatientRepository>();
    private readonly IFileRecordRepository _fileRepo = Substitute.For<IFileRecordRepository>();
    private readonly IPatientAccessRepository _accessRepo = Substitute.For<IPatientAccessRepository>();
    private readonly IStorageService _storage = Substitute.For<IStorageService>();

    private readonly Guid _patientId = Guid.NewGuid();
    private readonly Guid _draftId = Guid.NewGuid();
    private readonly Guid _clinicId = Guid.NewGuid();

    private AppointmentBookedEvent? _published;
    private Party? _from;
    private Party? _to;
    private Guid? _correlationId;
    private string? _type;

    public SubmitBookingDraftCommandHandlerTests()
    {
        _publisher.Enqueue(
                Arg.Any<string>(), Arg.Any<Party>(), Arg.Any<Party>(), Arg.Any<Guid>(),
                Arg.Any<AppointmentBookedEvent>(), Arg.Any<int>(), Arg.Any<TimeSpan?>())
            .Returns(call =>
            {
                _type = call.ArgAt<string>(0);
                _from = call.ArgAt<Party>(1);
                _to = call.ArgAt<Party>(2);
                _correlationId = call.ArgAt<Guid>(3);
                _published = call.ArgAt<AppointmentBookedEvent>(4);
                return InteropEnvelope.Create(_type, _from, _to, _correlationId.Value, _published);
            });
        _uow.SaveChangesAsync(Arg.Any<CancellationToken>()).Returns(1);
    }

    private SubmitBookingDraftCommandHandler CreateHandler() =>
        new(_draftRepo, _clinicRepo, _uow, _membershipRepo, _publisher, _patientRepo, _accessRepo, _storage,
            Options.Create(new SharingOptions { BookingGrantDays = 30 }),
            new PatientShareSnapshotBuilder(_patientRepo, Substitute.For<IPatientDocumentRepository>()), _fileRepo);

    private static readonly DateOnly FuturePreferredDate =
        DateOnly.FromDateTime(DateTime.UtcNow.AddHours(8).AddDays(7));

    private BookingDraft ArrangeDraft(
        string shareFieldsJson = "[]", string attachedFileIdsJson = "[]", string? clinicTenant = "tenant-a", AccessScopes shareSections = AccessScopes.None)
    {
        var draft = new BookingDraft
        {
            Id = _draftId,
            PatientId = _patientId,
            ClinicId = _clinicId,
            Status = BookingDraftStatus.Draft,
            PreferredDate = FuturePreferredDate,
            PreferredTime = "14:00",
            Reason = "General Checkup",
            ShareFieldsJson = shareFieldsJson,
            ShareSections = shareSections,
            AttachedFileIdsJson = attachedFileIdsJson
        };
        var clinic = new Clinic { Id = _clinicId, Name = "City Health Clinic", TenantId = clinicTenant, IsPublic = true };
        var patient = new Patient
        {
            Id = _patientId,
            FirstName = "Juan",
            LastName = "Dela Cruz",
            Mobile = "+639171234567",
            Email = "juan@example.test",
            DateOfBirth = new DateOnly(1990, 1, 2),
            Sex = SexType.Male,
            Allergies = [new PatientAllergy { AllergenName = "Penicillin", Severity = AllergySeverity.Severe }],
            Medications = [new PatientMedication { MedicationName = "Metformin", Dosage = "500 mg", IsCurrentlyTaking = true }],
            GovernmentIds = new List<PatientGovernmentId>
            {
                new()
                {
                    PatientId = _patientId,
                    IdType = GovernmentIdType.PhilHealth,
                    IdNumber = "123456789012",
                    PhilhealthCategory = "DD",
                    SponsorPin = "987654321098",
                    SponsorFirstName = "Maria",
                    SponsorLastName = "Dela Cruz",
                    SponsorRelationship = "Spouse"
                }
            }
        };

        _draftRepo.GetByIdAsync(_draftId, Arg.Any<CancellationToken>()).Returns(draft);
        _clinicRepo.GetByIdAsync(_clinicId, Arg.Any<CancellationToken>()).Returns(clinic);
        _patientRepo.GetWithProfileAsync(_patientId, Arg.Any<CancellationToken>()).Returns(patient);
        _membershipRepo.GetByPatientAndClinicAsync(_patientId, _clinicId, Arg.Any<CancellationToken>())
            .Returns((ClinicMembership?)null);
        return draft;
    }

    [Fact]
    public async Task Handle_ValidDraft_EnqueuesBookingToTheClinicBeforeSavingAndEnsuresMembership()
    {
        var draft = ArrangeDraft(shareFieldsJson: "[\"fullName\",\"mobile\"]");

        var result = await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        result.Should().Be($"PENDING-{_draftId:N}");
        draft.Status.Should().Be(BookingDraftStatus.Ready);

        _type.Should().Be(InteropTypes.PatientAppointmentBooked);
        _correlationId.Should().Be(_draftId);
        _from.Should().Be(Party.ForPatient(_patientId.ToString()));
        _to.Should().Be(Party.ForFacility("tenant-a", _clinicId.ToString(), FacilityType.Clinic));
        _published.Should().NotBeNull();
        _published!.DraftId.Should().Be(_draftId);
        _published.PatientId.Should().Be(_patientId);
        _published.ClinicId.Should().Be(_clinicId);
        _published.TenantId.Should().Be("tenant-a");
        _published.PreferredDate.Should().Be(FuturePreferredDate);
        _published.PreferredTime.Should().Be("14:00");
        _published.Reason.Should().Be("General Checkup");
        _published.PatientFirstName.Should().Be("Juan");
        _published.PatientLastName.Should().Be("Dela Cruz");
        _published.ContactNumber.Should().Be("+639171234567");

        await _membershipRepo.Received(1).AddAsync(
            Arg.Is<ClinicMembership>(m =>
                m.PatientId == _patientId &&
                m.ClinicId == _clinicId &&
                m.Status == ClinicMembershipStatus.Active),
            Arg.Any<CancellationToken>());

        _draftRepo.Received(1).Update(draft);
        Received.InOrder(() =>
        {
            _publisher.Enqueue(
                Arg.Any<string>(), Arg.Any<Party>(), Arg.Any<Party>(), Arg.Any<Guid>(),
                Arg.Any<AppointmentBookedEvent>(), Arg.Any<int>(), Arg.Any<TimeSpan?>());
            _uow.SaveChangesAsync(Arg.Any<CancellationToken>());
        });
    }

    [Fact]
    public async Task Handle_WithoutExplicitShareChoices_SendsOnlyIdentityAndContactNumber()
    {
        ArrangeDraft(shareFieldsJson: "[\"fullName\",\"mobile\"]");

        await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        _published!.DateOfBirth.Should().BeNull();
        _published.Gender.Should().BeNull();
        _published.Email.Should().BeNull();
        _published.PhilHealthNumber.Should().BeNull();
        _published.PhilHealthCategory.Should().BeNull();
        _published.SponsorPin.Should().BeNull();
        _published.SponsorFirstName.Should().BeNull();
        _published.SponsorRelationship.Should().BeNull();
    }

    [Fact]
    public async Task Handle_WithPatientChosenSections_IncludesExactlyThoseSections()
    {
        ArrangeDraft(shareFieldsJson: "[\"fullName\",\"mobile\",\"dateOfBirth\",\"philhealthId\"]");

        await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        _published!.DateOfBirth.Should().Be(new DateOnly(1990, 1, 2));
        _published.PhilHealthNumber.Should().Be("123456789012");
        _published.PhilHealthCategory.Should().Be("DD");
        _published.SponsorPin.Should().Be("987654321098");
        _published.SponsorFirstName.Should().Be("Maria");
        _published.SponsorRelationship.Should().Be("Spouse");
        _published.Gender.Should().BeNull();
        _published.Email.Should().BeNull();
    }

    [Fact]
    public async Task Handle_WhenMembershipIsCreated_DoesNotPresumeAnyConsent()
    {
        ArrangeDraft();

        await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        await _membershipRepo.Received(1).AddAsync(
            Arg.Is<ClinicMembership>(m =>
                !m.ConsentPrivacyPolicy &&
                !m.ConsentTermsAndConditions &&
                !m.ConsentDataSharing &&
                m.ConsentedAt == null),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_WhenDraftNotOwnedByPatient_ThrowsForbiddenException()
    {
        var differentPatientId = Guid.NewGuid();
        _draftRepo.GetByIdAsync(_draftId, Arg.Any<CancellationToken>()).Returns(new BookingDraft
        {
            Id = _draftId,
            PatientId = differentPatientId,
            Status = BookingDraftStatus.Draft
        });

        var act = async () => await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        await act.Should().ThrowAsync<ForbiddenException>();
        _published.Should().BeNull();
        await _uow.DidNotReceive().SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_WhenDraftAlreadyReady_ThrowsConflictException()
    {
        _draftRepo.GetByIdAsync(_draftId, Arg.Any<CancellationToken>()).Returns(new BookingDraft
        {
            Id = _draftId,
            PatientId = _patientId,
            Status = BookingDraftStatus.Ready
        });

        var act = async () => await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        await act.Should().ThrowAsync<ConflictException>();
        _published.Should().BeNull();
    }

    [Fact]
    public async Task Handle_WhenClinicHasNoTenantInTheDirectory_ThrowsConflictAndEnqueuesNothing()
    {
        ArrangeDraft(clinicTenant: null);

        var act = async () => await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        await act.Should().ThrowAsync<ConflictException>();
        _published.Should().BeNull();
        await _uow.DidNotReceive().SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_WithAttachedFiles_PopulatesAttachedFilesMetadataOnEvent()
    {
        var fileId = Guid.NewGuid();
        ArrangeDraft(attachedFileIdsJson: System.Text.Json.JsonSerializer.Serialize(new[] { fileId }));
        _fileRepo.GetByIdAsync(fileId, Arg.Any<CancellationToken>()).Returns(new FileRecord
        {
            Id = fileId,
            PatientId = _patientId,
            FileName = "chest_xray.pdf",
            MimeType = "application/pdf",
            SizeBytes = 204800,
            DocumentType = new DocumentType { Code = "xray", Label = "X-Ray" }
        });

        await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        _published!.AttachedFiles.Should().ContainSingle();
        _published.AttachedFiles[0].FileId.Should().Be(fileId);
        _published.AttachedFiles[0].FileName.Should().Be("chest_xray.pdf");
        _published.AttachedFiles[0].DocumentTypeCode.Should().Be("xray");
        _published.AttachedFiles[0].SizeBytes.Should().Be(204800);
    }

    [Fact]
    public async Task Handle_WithAttachedFileOwnedBySomeoneElse_LeavesItOut()
    {
        var fileId = Guid.NewGuid();
        ArrangeDraft(attachedFileIdsJson: System.Text.Json.JsonSerializer.Serialize(new[] { fileId }));
        _fileRepo.GetByIdAsync(fileId, Arg.Any<CancellationToken>()).Returns(new FileRecord
        {
            Id = fileId,
            PatientId = Guid.NewGuid(),
            FileName = "not_yours.pdf"
        });

        await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        _published!.AttachedFiles.Should().BeEmpty();
    }

    [Fact]
    public async Task Handle_RecordsABookingGrantForTheClinicAndLogsWhatWasShared()
    {
        ArrangeDraft(shareFieldsJson: "[\"fullName\",\"mobile\",\"dateOfBirth\"]");
        PatientAccessGrant? grant = null;
        PatientAccessLog? log = null;
        await _accessRepo.AddGrantAsync(Arg.Do<PatientAccessGrant>(g => grant = g), Arg.Any<CancellationToken>());
        await _accessRepo.AddLogAsync(Arg.Do<PatientAccessLog>(l => log = l), Arg.Any<CancellationToken>());

        await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        grant.Should().NotBeNull();
        grant!.PatientId.Should().Be(_patientId);
        grant.TenantId.Should().Be("tenant-a");
        grant.FacilityId.Should().Be(_clinicId);
        grant.Source.Should().Be(AccessGrantSource.Booking);
        grant.DraftId.Should().Be(_draftId);
        grant.Scopes.Should().Be(AccessScopes.Demographics);
        grant.ExpiresAt.Should().BeCloseTo(DateTime.UtcNow.AddDays(30), TimeSpan.FromMinutes(1));
        log.Should().NotBeNull();
        log!.GrantId.Should().Be(grant.Id);
        log.Action.Should().Be("BookingShared");
        log.Detail.Should().Contain("name").And.Contain("mobile number").And.Contain("dateOfBirth").And.NotContain("email");
    }

    [Fact]
    public async Task Handle_WithNoChosenSections_SendsNoRecordItemsAndGrantsOnlyDemographics()
    {
        ArrangeDraft();
        PatientAccessGrant? grant = null;
        await _accessRepo.AddGrantAsync(Arg.Do<PatientAccessGrant>(g => grant = g), Arg.Any<CancellationToken>());

        await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        _published!.SharedItems.Should().BeEmpty();
        _published.SharedScopes.Should().Be(SharingScopes.Demographics);
        grant!.Scopes.Should().Be(AccessScopes.Demographics);
    }

    [Fact]
    public async Task Handle_SendsOnlyTheSectionsThePatientChose_AndGrantsExactlyThose()
    {
        ArrangeDraft(shareSections: AccessScopes.Allergies);
        PatientAccessGrant? grant = null;
        PatientAccessLog? log = null;
        await _accessRepo.AddGrantAsync(Arg.Do<PatientAccessGrant>(g => grant = g), Arg.Any<CancellationToken>());
        await _accessRepo.AddLogAsync(Arg.Do<PatientAccessLog>(l => log = l), Arg.Any<CancellationToken>());

        await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        _published!.SharedItems.Should().ContainSingle().Which.Should().Match<ShareItemDto>(i => i.Kind == "allergy" && i.Name == "Penicillin");
        _published.SharedItems.Select(i => i.Kind).Should().NotContain("medication");
        _published.SharedScopes.Should().Be(SharingScopes.Demographics | SharingScopes.Allergies);
        grant!.Scopes.Should().Be(AccessScopes.Demographics | AccessScopes.Allergies);
        log!.Detail.Should().Contain("Allergies").And.NotContain("Medications");
    }

    private FileRecord Attachment(Guid id, string? encryptionKeyId = null, string storageKey = "patients/p/file.pdf", long size = 1024) => new()
    {
        Id = id,
        PatientId = _patientId,
        Title = "Chest X-Ray",
        FileName = "chest_xray.pdf",
        MimeType = "application/pdf",
        SizeBytes = size,
        StorageKey = storageKey,
        EncryptionKeyId = encryptionKeyId,
        DocumentType = new DocumentType { Code = "xray", Label = "X-Ray" }
    };

    [Fact]
    public async Task Handle_SharesAnUnencryptedAttachmentWithTheClinicByReferenceNotByContent()
    {
        var fileId = Guid.NewGuid();
        ArrangeDraft(attachedFileIdsJson: System.Text.Json.JsonSerializer.Serialize(new[] { fileId }));
        _fileRepo.GetByIdAsync(fileId, Arg.Any<CancellationToken>()).Returns(Attachment(fileId));
        _storage.GeneratePresignedDownloadUrlAsync("patients/p/file.pdf", Arg.Any<TimeSpan>(), Arg.Any<CancellationToken>())
            .Returns("https://files.example.test/signed");

        await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        _publisher.Received(1).Enqueue(
            InteropTypes.PatientRecordShared,
            Party.ForPatient(_patientId.ToString()),
            Party.ForFacility("tenant-a", _clinicId.ToString(), FacilityType.Clinic),
            _draftId,
            Arg.Is<PatientRecordSharedPayload>(p =>
                p.FileId == fileId && p.DraftId == _draftId && p.PatientId == _patientId &&
                p.DownloadUrl == "https://files.example.test/signed" && p.SizeBytes == 1024 &&
                p.ExpiresAtUtc > DateTime.UtcNow.AddHours(23)),
            Arg.Any<int>(), Arg.Any<TimeSpan?>());
        Received.InOrder(() =>
        {
            _publisher.Enqueue(
                InteropTypes.PatientRecordShared, Arg.Any<Party>(), Arg.Any<Party>(), Arg.Any<Guid>(),
                Arg.Any<PatientRecordSharedPayload>(), Arg.Any<int>(), Arg.Any<TimeSpan?>());
            _uow.SaveChangesAsync(Arg.Any<CancellationToken>());
        });
    }

    [Fact]
    public async Task Handle_SharesServerEncryptedAttachmentWithTheClinicByReference()
    {
        var encryptedId = Guid.NewGuid();
        var hugeId = Guid.NewGuid();
        ArrangeDraft(attachedFileIdsJson: System.Text.Json.JsonSerializer.Serialize(new[] { encryptedId, hugeId }));
        _fileRepo.GetByIdAsync(encryptedId, Arg.Any<CancellationToken>()).Returns(Attachment(encryptedId, encryptionKeyId: "pmk-1"));
        _fileRepo.GetByIdAsync(hugeId, Arg.Any<CancellationToken>()).Returns(Attachment(hugeId, size: 10 * 1024 * 1024 + 1));
        _storage.GeneratePresignedDownloadUrlAsync(Arg.Any<string>(), Arg.Any<TimeSpan>(), Arg.Any<CancellationToken>())
            .Returns("https://files.example.test/signed");

        await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        _publisher.Received(1).Enqueue(
            InteropTypes.PatientRecordShared, Arg.Any<Party>(), Arg.Any<Party>(), Arg.Any<Guid>(),
            Arg.Is<PatientRecordSharedPayload>(p => p.FileId == encryptedId), Arg.Any<int>(), Arg.Any<TimeSpan?>());
        _published!.AttachedFiles.Should().HaveCount(2);
    }

    [Fact]
    public async Task Handle_SharesAttachmentWithDecryptedFileBase64()
    {
        var fileId = Guid.NewGuid();
        var storageKey = $"patients/{_patientId}/records/{fileId}.cez";
        var fakePlaintext = "Plaintext Lab Data"u8.ToArray();
        var fakeCiphertext = "Ciphertext"u8.ToArray();

        var record = new FileRecord
        {
            Id = fileId,
            PatientId = _patientId,
            FileName = "lab_report.pdf",
            MimeType = "application/pdf",
            SizeBytes = fakePlaintext.Length,
            StorageKey = storageKey,
            EncryptionIvBase64 = "ivBase64==",
            EncryptionTagBase64 = "tagBase64==",
            WrappedKeyJson = "{\"kid\":\"key-1\"}"
        };

        ArrangeDraft(attachedFileIdsJson: System.Text.Json.JsonSerializer.Serialize(new[] { fileId }));
        _fileRepo.GetByIdAsync(fileId, Arg.Any<CancellationToken>()).Returns(record);
        _storage.GeneratePresignedDownloadUrlAsync(storageKey, Arg.Any<TimeSpan>(), Arg.Any<CancellationToken>())
            .Returns("https://files.example.test/signed");
        _storage.DownloadAsync(storageKey, Arg.Any<CancellationToken>())
            .Returns(fakeCiphertext);

        var encryption = Substitute.For<IPatientEncryptionService>();
        encryption.DecryptAsync(fakeCiphertext, "ivBase64==", "tagBase64==", "{\"kid\":\"key-1\"}", _patientId, Arg.Any<CancellationToken>())
            .Returns(fakePlaintext);

        var handler = new SubmitBookingDraftCommandHandler(
            _draftRepo, _clinicRepo, _uow, _membershipRepo, _publisher, _patientRepo, _accessRepo, _storage,
            Microsoft.Extensions.Options.Options.Create(new SharingOptions { BookingGrantDays = 30 }),
            new PatientShareSnapshotBuilder(_patientRepo, Substitute.For<IPatientDocumentRepository>()),
            _fileRepo,
            encryption);

        await handler.Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        _publisher.Received(1).Enqueue(
            InteropTypes.PatientRecordShared,
            Arg.Any<Party>(),
            Arg.Any<Party>(),
            _draftId,
            Arg.Is<PatientRecordSharedPayload>(p =>
                p.FileId == fileId &&
                p.FileBase64 == Convert.ToBase64String(fakePlaintext)),
            Arg.Any<int>(),
            Arg.Any<TimeSpan?>());
    }

    [Fact]
    public async Task Handle_WhenClinicBookingIsPaused_ThrowsConflictAndEnqueuesNothing()
    {
        var draft = ArrangeDraft();
        _clinicRepo.GetByIdAsync(_clinicId, Arg.Any<CancellationToken>())
            .Returns(new Clinic
            {
                Id = _clinicId,
                Name = "Paused Clinic",
                TenantId = "tenant-a",
                SupportsAppointments = false
            });

        var act = async () => await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        await act.Should().ThrowAsync<ConflictException>()
            .WithMessage("Online booking is currently paused for this clinic.");
        _published.Should().BeNull();
        draft.Status.Should().Be(BookingDraftStatus.Draft);
        await _uow.DidNotReceive().SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_WithProviderOnDraft_PopulatesProviderAndCanonicalProviderIdOnBookedEvent()
    {
        var draft = ArrangeDraft();
        var providerId = Guid.NewGuid();
        var canonicalId = Guid.NewGuid();
        draft.ProviderId = providerId;
        draft.ProviderName = "Dr. Maria Santos";

        _clinicRepo.GetByIdAsync(_clinicId, Arg.Any<CancellationToken>())
            .Returns(new Clinic
            {
                Id = _clinicId,
                Name = "City Health Clinic",
                TenantId = "tenant-a",
                IsPublic = true,
                SupportsAppointments = true,
                HealthcareProviders =
                [
                    new ClinicHealthcareProvider
                    {
                        Id = providerId,
                        ClinicId = _clinicId,
                        PractitionerId = canonicalId,
                        Name = "Dr. Maria Santos"
                    }
                ]
            });

        await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        _published.Should().NotBeNull();
        _published!.ProviderId.Should().Be(providerId);
        _published.ProviderName.Should().Be("Dr. Maria Santos");
        _published.CanonicalProviderId.Should().Be(canonicalId);
    }

    [Fact]
    public async Task Handle_ValidDraftWithPatientEmail_EnqueuesBookingConfirmationEmailBeforeSaving()
    {
        var draft = ArrangeDraft();
        draft.ProviderName = "Dr. Maria Santos";
        draft.Notes = "Provider: Dr. Maria Santos\nMode: Telehealth Video";

        var clinic = new Clinic
        {
            Id = _clinicId,
            Name = "Nextstep OPD",
            Address = "123 Ayala Ave, Makati",
            TenantId = "tenant-a",
            IsPublic = true,
            SupportsAppointments = true,
            SupportsTeleconsult = true
        };
        _clinicRepo.GetByIdAsync(_clinicId, Arg.Any<CancellationToken>()).Returns(clinic);

        NotificationEmailRequestedPayload? capturedEmail = null;
        Party? emailFrom = null;
        Party? emailTo = null;
        _publisher.Enqueue(
                InteropTypes.NotificationEmailRequested,
                Arg.Any<Party>(),
                Arg.Any<Party>(),
                _draftId,
                Arg.Any<NotificationEmailRequestedPayload>(),
                Arg.Any<int>(),
                Arg.Any<TimeSpan?>())
            .Returns(call =>
            {
                emailFrom = call.ArgAt<Party>(1);
                emailTo = call.ArgAt<Party>(2);
                capturedEmail = call.ArgAt<NotificationEmailRequestedPayload>(4);
                return InteropEnvelope.Create(InteropTypes.NotificationEmailRequested, emailFrom, emailTo, _draftId, capturedEmail);
            });

        var config = new Microsoft.Extensions.Configuration.ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Facility:BaseDomain"] = "dev.clinicez.net"
            })
            .Build();

        var handler = new SubmitBookingDraftCommandHandler(
            _draftRepo, _clinicRepo, _uow, _membershipRepo, _publisher, _patientRepo, _accessRepo, _storage,
            Options.Create(new SharingOptions { BookingGrantDays = 30 }),
            new PatientShareSnapshotBuilder(_patientRepo, Substitute.For<IPatientDocumentRepository>()),
            _fileRepo,
            configuration: config);

        await handler.Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        var expectedRef = $"EZ-{_draftId.ToString("N")[..7].ToUpperInvariant()}";
        emailFrom.Should().Be(Party.PatientPlane);
        emailTo.Should().Be(Party.Portal);
        capturedEmail.Should().NotBeNull();
        capturedEmail!.To.Should().Be("juan@example.test");
        capturedEmail.TemplateKey.Should().Be(NotificationEmailTemplates.AppointmentBookingConfirmation);
        capturedEmail.Subject.Should().Contain(expectedRef).And.Contain("Nextstep OPD");
        capturedEmail.FromFacilityName.Should().Be("Nextstep OPD");
        capturedEmail.Model["patientName"].Should().Be("Juan Dela Cruz");
        capturedEmail.Model["bookingReference"].Should().Be(expectedRef);
        capturedEmail.Model["clinicName"].Should().Be("Nextstep OPD");
        capturedEmail.Model["clinicAddress"].Should().Be("123 Ayala Ave, Makati");
        capturedEmail.Model["doctorName"].Should().Be("Dr. Maria Santos");
        capturedEmail.Model["scheduledTime"].Should().Be("2:00 PM PHT");
        capturedEmail.Model["consultationMode"].Should().Be("Telehealth Video");
        capturedEmail.Model["reason"].Should().Be("General Checkup");
        capturedEmail.Model["appointmentsUrl"].Should().Be("https://my.dev.clinicez.net/appointments");

        Received.InOrder(() =>
        {
            _publisher.Enqueue(
                InteropTypes.NotificationEmailRequested, Arg.Any<Party>(), Arg.Any<Party>(), _draftId,
                Arg.Any<NotificationEmailRequestedPayload>(), Arg.Any<int>(), Arg.Any<TimeSpan?>());
            _uow.SaveChangesAsync(Arg.Any<CancellationToken>());
        });
    }

    [Fact]
    public async Task Handle_WhenPatientProfileEmailMissing_FallsBackToVerifiedJwtEmail()
    {
        ArrangeDraft();
        _patientRepo.GetWithProfileAsync(_patientId, Arg.Any<CancellationToken>()).Returns(new Patient
        {
            Id = _patientId,
            FirstName = "Justine",
            LastName = "Tabasan",
            Mobile = "+639171234567",
            Email = null
        });

        await CreateHandler().Handle(
            new SubmitBookingDraftCommand(_patientId, _draftId, "justinemae.tabasan@nextstep-software.com"),
            CancellationToken.None);

        _publisher.Received(1).Enqueue(
            InteropTypes.NotificationEmailRequested,
            Party.PatientPlane,
            Party.Portal,
            _draftId,
            Arg.Is<NotificationEmailRequestedPayload>(p =>
                p.To == "justinemae.tabasan@nextstep-software.com" &&
                p.TemplateKey == NotificationEmailTemplates.AppointmentBookingConfirmation),
            Arg.Any<int>(),
            Arg.Any<TimeSpan?>());
    }

    [Fact]
    public async Task Handle_WhenNoValidEmailExists_SkipsConfirmationEmailWithoutFailingBooking()
    {
        ArrangeDraft();
        _patientRepo.GetWithProfileAsync(_patientId, Arg.Any<CancellationToken>()).Returns(new Patient
        {
            Id = _patientId,
            FirstName = "NoEmail",
            LastName = "Patient",
            Mobile = "+639171234567",
            Email = "   "
        });

        var result = await CreateHandler().Handle(
            new SubmitBookingDraftCommand(_patientId, _draftId, "not-an-email"),
            CancellationToken.None);

        result.Should().Be($"PENDING-{_draftId:N}");
        _publisher.DidNotReceiveWithAnyArgs().Enqueue<NotificationEmailRequestedPayload>(default!, default!, default!, default, default!);
    }

    [Theory]
    [InlineData("https://my.clinicez.net", "https://my.clinicez.net/appointments")]
    [InlineData("https://my.clinicez.net/", "https://my.clinicez.net/appointments")]
    [InlineData("https://my.clinicez.net/appointments", "https://my.clinicez.net/appointments")]
    [InlineData("https://my.clinicez.net/appointments/", "https://my.clinicez.net/appointments")]
    public async Task Handle_WithExplicitPatientAppBaseUrl_DeepLinksDirectlyToAppointments(
        string configuredBaseUrl,
        string expectedAppointmentsUrl)
    {
        ArrangeDraft();

        NotificationEmailRequestedPayload? capturedEmail = null;
        _publisher.Enqueue(
                InteropTypes.NotificationEmailRequested,
                Arg.Any<Party>(),
                Arg.Any<Party>(),
                _draftId,
                Arg.Any<NotificationEmailRequestedPayload>(),
                Arg.Any<int>(),
                Arg.Any<TimeSpan?>())
            .Returns(call =>
            {
                capturedEmail = call.ArgAt<NotificationEmailRequestedPayload>(4);
                return InteropEnvelope.Create(
                    InteropTypes.NotificationEmailRequested,
                    call.ArgAt<Party>(1),
                    call.ArgAt<Party>(2),
                    _draftId,
                    capturedEmail);
            });

        var config = new Microsoft.Extensions.Configuration.ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["PatientApp:BaseUrl"] = configuredBaseUrl
            })
            .Build();

        var handler = new SubmitBookingDraftCommandHandler(
            _draftRepo, _clinicRepo, _uow, _membershipRepo, _publisher, _patientRepo, _accessRepo, _storage,
            Options.Create(new SharingOptions { BookingGrantDays = 30 }),
            new PatientShareSnapshotBuilder(_patientRepo, Substitute.For<IPatientDocumentRepository>()),
            _fileRepo,
            configuration: config);

        await handler.Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        capturedEmail.Should().NotBeNull();
        capturedEmail!.Model["appointmentsUrl"].Should().Be(expectedAppointmentsUrl);
    }

    [Fact]
    public async Task Handle_ClinicAssignedDraftWithoutProviderOrTime_SendsRequestReceivedSubjectAndNullProvider()
    {
        var draft = ArrangeDraft();
        draft.ProviderId = null;
        draft.ProviderName = null;
        draft.PreferredTime = null;

        NotificationEmailRequestedPayload? capturedEmail = null;
        _publisher.Enqueue(
                InteropTypes.NotificationEmailRequested,
                Arg.Any<Party>(),
                Arg.Any<Party>(),
                _draftId,
                Arg.Any<NotificationEmailRequestedPayload>(),
                Arg.Any<int>(),
                Arg.Any<TimeSpan?>())
            .Returns(call =>
            {
                capturedEmail = call.ArgAt<NotificationEmailRequestedPayload>(4);
                return InteropEnvelope.Create(
                    InteropTypes.NotificationEmailRequested,
                    call.ArgAt<Party>(1),
                    call.ArgAt<Party>(2),
                    _draftId,
                    capturedEmail);
            });

        var result = await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        result.Should().StartWith("PENDING-");
        _published.Should().NotBeNull();
        _published!.ProviderId.Should().BeNull();
        _published.PreferredTime.Should().BeNull();
        _published.PreferredDate.Should().Be(FuturePreferredDate);
        _published.RequiresClinicAssignment.Should().BeTrue();

        capturedEmail.Should().NotBeNull();
        capturedEmail!.Subject.Should().StartWith("Appointment Request Received");
        capturedEmail.Model["doctorName"].Should().Be("To be assigned");
        capturedEmail.Model["scheduledTime"].Should().Be("To be confirmed");
    }

    [Fact]
    public async Task Handle_WhenPatientProfileAndJwtEmailMissing_UsesFallbackEmailAndBackfillsProfile()
    {
        ArrangeDraft();
        var patient = new Patient
        {
            Id = _patientId,
            FirstName = "Maria",
            LastName = "Clara",
            Mobile = "+639171234567",
            Email = null
        };
        _patientRepo.GetWithProfileAsync(_patientId, Arg.Any<CancellationToken>()).Returns(patient);

        await CreateHandler().Handle(
            new SubmitBookingDraftCommand(_patientId, _draftId, FallbackEmail: "  local.patient+clerk_test@example.com "),
            CancellationToken.None);

        patient.Email.Should().Be("local.patient+clerk_test@example.com");
        _patientRepo.Received(1).Update(patient);
        _publisher.Received(1).Enqueue(
            InteropTypes.NotificationEmailRequested,
            Party.PatientPlane,
            Party.Portal,
            _draftId,
            Arg.Is<NotificationEmailRequestedPayload>(p =>
                p.To == "local.patient+clerk_test@example.com" &&
                p.TemplateKey == NotificationEmailTemplates.AppointmentBookingConfirmation),
            Arg.Any<int>(),
            Arg.Any<TimeSpan?>());
    }

    [Fact]
    public async Task Handle_WhenPatientProfileEmailAlreadyExists_DoesNotOverrideWithFallbackEmail()
    {
        ArrangeDraft();

        await CreateHandler().Handle(
            new SubmitBookingDraftCommand(_patientId, _draftId, FallbackEmail: "other@example.com"),
            CancellationToken.None);

        _publisher.Received(1).Enqueue(
            InteropTypes.NotificationEmailRequested,
            Party.PatientPlane,
            Party.Portal,
            _draftId,
            Arg.Is<NotificationEmailRequestedPayload>(p => p.To == "juan@example.test"),
            Arg.Any<int>(),
            Arg.Any<TimeSpan?>());
        _patientRepo.DidNotReceive().Update(Arg.Any<Patient>());
    }

    [Fact]
    public async Task Handle_WhenOpenClinicMembershipAlreadyPending_DoesNotAddDuplicateMembership()
    {
        ArrangeDraft();
        _membershipRepo.GetByPatientAndClinicAsync(_patientId, _clinicId, Arg.Any<CancellationToken>())
            .Returns(new ClinicMembership
            {
                PatientId = _patientId,
                ClinicId = _clinicId,
                Status = ClinicMembershipStatus.Pending,
                ConsentedAt = DateTime.UtcNow
            });

        await CreateHandler().Handle(new SubmitBookingDraftCommand(_patientId, _draftId), CancellationToken.None);

        await _membershipRepo.DidNotReceive().AddAsync(Arg.Any<ClinicMembership>(), Arg.Any<CancellationToken>());
    }
}