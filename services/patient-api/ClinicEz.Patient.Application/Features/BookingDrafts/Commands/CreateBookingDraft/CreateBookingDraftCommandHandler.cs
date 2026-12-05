using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Appointments;
using ClinicEz.Patient.Application.Features.Clinics;
using ClinicEz.Patient.Application.Features.Sharing;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using MediatR;

namespace ClinicEz.Patient.Application.Features.BookingDrafts.Commands.CreateBookingDraft;

public sealed class CreateBookingDraftCommandHandler : IRequestHandler<CreateBookingDraftCommand, Guid>
{
    public const int MaxActiveDraftsPerPatient = 5;

    private readonly IPatientRepository _patientRepo;
    private readonly IBookingDraftRepository _draftRepo;
    private readonly IUnitOfWork _uow;
    private readonly IClinicRepository? _clinicRepo;
    private readonly TimeProvider _timeProvider;
    private readonly IClinicMembershipRepository? _membershipRepo;
    private readonly IOrganizationMembershipRepository? _orgMembershipRepo;
    private readonly ILiveClinicBookingGateway? _liveGateway;
    private readonly IPatientBookingQuotaService? _quotaService;

    public CreateBookingDraftCommandHandler(
        IPatientRepository patientRepo,
        IBookingDraftRepository draftRepo,
        IUnitOfWork uow,
        IClinicRepository? clinicRepo = null,
        TimeProvider? timeProvider = null,
        IClinicMembershipRepository? membershipRepo = null,
        IOrganizationMembershipRepository? orgMembershipRepo = null,
        ILiveClinicBookingGateway? liveGateway = null,
        IPatientBookingQuotaService? quotaService = null)
    {
        _patientRepo = patientRepo;
        _draftRepo = draftRepo;
        _uow = uow;
        _clinicRepo = clinicRepo;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _membershipRepo = membershipRepo;
        _orgMembershipRepo = orgMembershipRepo;
        _liveGateway = liveGateway;
        _quotaService = quotaService;
    }

    public async Task<Guid> Handle(CreateBookingDraftCommand request, CancellationToken cancellationToken)
    {
        _ = await _patientRepo.GetByIdAsync(request.PatientId, cancellationToken)
            ?? throw new NotFoundException($"Patient '{request.PatientId}' was not found.");

        if (request.TermsAccepted == false)
        {
            throw new BadRequestException("You must accept the clinic booking terms and conditions before booking.");
        }

        Clinic? clinic = null;
        if (_clinicRepo is not null)
        {
            clinic = await _clinicRepo.GetByIdAsync(request.ClinicId, cancellationToken)
                ?? throw new NotFoundException($"Clinic '{request.ClinicId}' was not found.");

            var access = await ClinicAccessHelper.EvaluateAccessAsync(
                clinic,
                request.PatientId,
                _membershipRepo,
                _orgMembershipRepo,
                cancellationToken);
            if (!access.IsUnlocked)
            {
                throw new ConflictException(access.BlockReason ?? "Active clinic membership is required before booking.");
            }

            if (!clinic.SupportsAppointments)
                throw new ConflictException("Online booking is currently paused for this clinic.");
        }

        var existingDrafts = await _draftRepo.GetByPatientAsync(request.PatientId, BookingDraftStatus.Draft, cancellationToken);
        if (existingDrafts.Count >= MaxActiveDraftsPerPatient)
        {
            throw new BadRequestException("Maximum active booking drafts reached.");
        }

        BookingScheduleValidation.ValidateBookingSchedule(
            request.PreferredDate,
            request.PreferredTime,
            _timeProvider);

        var resolvedProviderId = request.ProviderId;
        var resolvedProviderName = string.IsNullOrWhiteSpace(request.ProviderName) ? null : request.ProviderName.Trim();
        if (clinic is not null && request.ProviderId is { } requestedProviderId)
        {
            var matchedProvider = clinic.HealthcareProviders.FirstOrDefault(p => p.Id == requestedProviderId)
                ?? clinic.HealthcareProviders.FirstOrDefault(p => p.PractitionerId == requestedProviderId);
            if (matchedProvider is not null)
            {
                resolvedProviderId = matchedProvider.Id;
                resolvedProviderName ??= matchedProvider.Name;
            }
        }

        var normalizedType = BookingRequestHelper.NormalizeAppointmentType(
            request.AppointmentType,
            request.Notes,
            request.Reason);

        if (clinic is not null)
        {
            await BookingRequestHelper.ValidateLiveAndQuotaAsync(
                _liveGateway,
                _quotaService,
                clinic,
                request.PatientId,
                resolvedProviderId,
                request.PreferredDate,
                request.PreferredTime,
                normalizedType,
                excludeDraftId: null,
                cancellationToken);
        }

        var trimmedComplaint = string.IsNullOrWhiteSpace(request.ChiefComplaint)
            ? null
            : request.ChiefComplaint.Trim();
        var termsAccepted = request.TermsAccepted ?? false;

        var draft = new BookingDraft
        {
            ClientId = Guid.NewGuid(),
            PatientId = request.PatientId,
            ClinicId = request.ClinicId,
            ProviderId = resolvedProviderId,
            ProviderName = resolvedProviderName,
            OrganizationId = request.OrganizationId,
            PreferredDate = request.PreferredDate,
            PreferredTime = request.PreferredTime,
            AppointmentType = normalizedType,
            Reason = request.Reason,
            ChiefComplaint = trimmedComplaint,
            Notes = request.Notes,
            TermsAccepted = termsAccepted,
            TermsAcceptedAtUtc = termsAccepted ? _timeProvider.GetUtcNow().UtcDateTime : null,
            ShareFieldsJson = request.ShareFieldsJson,
            ShareSections = ParseSections(request.ShareSections),
            AttachedFileIdsJson = request.AttachedFileIdsJson,
        };

        await _draftRepo.AddAsync(draft, cancellationToken);
        await _uow.SaveChangesAsync(cancellationToken);
        return draft.Id;
    }

    private static AccessScopes ParseSections(IReadOnlyList<string>? sections) =>
        sections is { Count: > 0 } && SharingScopeMap.TryParse(sections, out var scopes) ? (AccessScopes)(int)scopes : AccessScopes.None;
}
