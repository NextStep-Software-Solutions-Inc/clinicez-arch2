using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using FluentValidation;
using ValidationException = ClinicEz.Shared.Exceptions.ValidationException;
using MediatR;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace ClinicEz.Patient.Application.Features.Clinics.Commands.UnlockClinicAccess;

public sealed record UnlockClinicAccessCommand(
    Guid ClinicId,
    Guid PatientId,
    string? JoinCode = null,
    Guid? OrganizationId = null,
    bool ConsentPrivacyPolicy = true,
    bool ConsentTermsAndConditions = true,
    bool ConsentDataSharing = true) : IRequest<UnlockClinicResultDto>;

public sealed record UnlockClinicResultDto(
    bool Success,
    bool IsUnlocked,
    Guid? MembershipId = null,
    string? Message = null,
    string? MembershipStatus = null);

public sealed class UnlockClinicAccessCommandValidator : AbstractValidator<UnlockClinicAccessCommand>
{
    public UnlockClinicAccessCommandValidator()
    {
        RuleFor(x => x.ClinicId).NotEmpty().WithMessage("Clinic ID is required.");
        RuleFor(x => x.PatientId).NotEmpty().WithMessage("Patient ID is required.");

        When(x => !string.IsNullOrWhiteSpace(x.JoinCode), () =>
        {
            RuleFor(x => x.JoinCode)
                .Must(PublicRoutes.IsValidJoinCode)
                .WithMessage("Join code must be a valid clinic passcode (3-50 alphanumeric characters, or a 4-character clinic prefix with a hyphen such as 45F9-LF9ZS5LT).");
        });

        When(x => !x.OrganizationId.HasValue, () =>
        {
            RuleFor(x => x.JoinCode)
                .NotEmpty().WithMessage("Either JoinCode or OrganizationId must be provided.");
        });
    }
}

public sealed class UnlockClinicAccessCommandHandler 
    : IRequestHandler<UnlockClinicAccessCommand, UnlockClinicResultDto>
{
    private readonly IPatientRepository _patientRepo;
    private readonly IClinicRepository _clinicRepo;
    private readonly IClinicMembershipRepository _membershipRepo;
    private readonly IOrganizationMembershipRepository _orgMembershipRepo;
    private readonly IUnitOfWork _uow;
    private readonly IInteropPublisher? _interopPublisher;

    public UnlockClinicAccessCommandHandler(
        IPatientRepository patientRepo,
        IClinicRepository clinicRepo,
        IClinicMembershipRepository membershipRepo,
        IOrganizationMembershipRepository orgMembershipRepo,
        IUnitOfWork uow,
        IInteropPublisher? interopPublisher = null)
    {
        _patientRepo = patientRepo;
        _clinicRepo = clinicRepo;
        _membershipRepo = membershipRepo;
        _orgMembershipRepo = orgMembershipRepo;
        _uow = uow;
        _interopPublisher = interopPublisher;
    }

    public async Task<UnlockClinicResultDto> Handle(
        UnlockClinicAccessCommand request, CancellationToken cancellationToken)
    {
        var patient = await _patientRepo.GetByIdAsync(request.PatientId, cancellationToken)
            ?? throw new NotFoundException($"Patient '{request.PatientId}' was not found.");

        var clinic = await _clinicRepo.GetByIdAsync(request.ClinicId, cancellationToken)
            ?? throw new NotFoundException($"Clinic '{request.ClinicId}' was not found.");

        // If clinic is not gated, access is already open
        if (!clinic.IsGated)
        {
            return new UnlockClinicResultDto(true, true, null, "Clinic is open; gated unlock is not required.");
        }

        bool isAuthorized = false;
        string unlockMethod = "join_code";

        // Verification Path 1: Join Code
        if (!string.IsNullOrWhiteSpace(request.JoinCode))
        {
            var code = PublicRoutes.NormalizeJoinCode(request.JoinCode);
            var expectedCode = PublicRoutes.NormalizeJoinCode(clinic.JoinCode);

            if (clinic.JoinCodeExpiresAt.HasValue && clinic.JoinCodeExpiresAt.Value < DateTime.UtcNow)
            {
                throw new ValidationException("The join code for this clinic has expired.");
            }

            if (string.IsNullOrEmpty(expectedCode) || !string.Equals(expectedCode, code, StringComparison.Ordinal))
            {
                throw new ValidationException("Invalid clinic join code.");
            }

            isAuthorized = true;
            unlockMethod = "join_code";
        }
        // Verification Path 2: Linked Partner Organization Membership
        else if (request.OrganizationId.HasValue)
        {
            var isLinked = clinic.OrganizationLinks.Any(
                l => l.OrganizationId == request.OrganizationId.Value && l.IsActive);
            if (!isLinked)
            {
                throw new ValidationException("The specified organization is not linked to this clinic.");
            }

            var orgMembership = await _orgMembershipRepo.GetByPatientAndOrgAsync(
                patient.Id, request.OrganizationId.Value, cancellationToken);
            if (orgMembership is null || orgMembership.Status != ClinicMembershipStatus.Active)
            {
                throw new ValidationException("Patient does not have an active membership in the linked organization.");
            }

            isAuthorized = true;
            unlockMethod = "organization_link";
        }

        if (!isAuthorized)
        {
            throw new ValidationException("Could not verify authorization to unlock this clinic.");
        }

        // Handle Join Code vs. Partner Organization membership transition
        var existing = await _membershipRepo.GetByPatientAndClinicWithDeletedAsync(
            patient.Id, clinic.Id, cancellationToken);

        Guid membershipId;
        var now = DateTime.UtcNow;

        if (unlockMethod == "join_code")
        {
            if (existing is { IsDeleted: false, Status: ClinicMembershipStatus.Active })
            {
                return new UnlockClinicResultDto(
                    Success: true,
                    IsUnlocked: true,
                    MembershipId: existing.Id,
                    Message: "You are already an active member of this clinic.",
                    MembershipStatus: nameof(ClinicMembershipStatus.Active));
            }

            if (existing is { IsDeleted: false, Status: ClinicMembershipStatus.Pending })
            {
                return new UnlockClinicResultDto(
                    Success: true,
                    IsUnlocked: true,
                    MembershipId: existing.Id,
                    Message: "Your join request is pending clinic verification. You can view services and request an appointment while staff verify your membership.",
                    MembershipStatus: nameof(ClinicMembershipStatus.Pending));
            }

            if (existing is not null)
            {
                existing.IsDeleted = false;
                existing.DeletedAt = null;
                existing.DeletedBy = null;
                existing.Status = ClinicMembershipStatus.Pending;
                existing.ConsentPrivacyPolicy = request.ConsentPrivacyPolicy;
                existing.ConsentTermsAndConditions = request.ConsentTermsAndConditions;
                existing.ConsentDataSharing = request.ConsentDataSharing;
                existing.ConsentedAt = now;
                existing.UpdatedAt = now;

                _membershipRepo.Update(existing);
                membershipId = existing.Id;
            }
            else
            {
                var membership = new ClinicMembership
                {
                    Id = Guid.NewGuid(),
                    ClientId = Guid.NewGuid(),
                    PatientId = patient.Id,
                    ClinicId = clinic.Id,
                    Status = ClinicMembershipStatus.Pending,
                    ConsentPrivacyPolicy = request.ConsentPrivacyPolicy,
                    ConsentTermsAndConditions = request.ConsentTermsAndConditions,
                    ConsentDataSharing = request.ConsentDataSharing,
                    ConsentedAt = now,
                    CreatedAt = now,
                    UpdatedAt = now
                };

                await _membershipRepo.AddAsync(membership, cancellationToken);
                membershipId = membership.Id;
            }

            if (_interopPublisher is not null && !string.IsNullOrWhiteSpace(clinic.TenantId))
            {
                _interopPublisher.Enqueue(
                    InteropTypes.PatientLinkRequested,
                    Party.ForPatient(patient.Id.ToString()),
                    Party.ForFacility(clinic.TenantId, clinic.Id.ToString(), FacilityType.Clinic),
                    membershipId,
                    new PatientLinkRequestedPayload
                    {
                        LinkRequestId = membershipId,
                        PatientId = patient.Id,
                        ClinicEzId = patient.ClinicEzId,
                        TenantId = clinic.TenantId,
                        ClinicId = clinic.Id,
                        FirstName = patient.FirstName,
                        MiddleName = patient.MiddleName,
                        LastName = patient.LastName,
                        Suffix = patient.Suffix,
                        DateOfBirth = patient.DateOfBirth,
                        VerifiedEmail = patient.Email,
                        ContactNumber = patient.Mobile ?? patient.AltPhone,
                        ConsentPrivacyPolicy = request.ConsentPrivacyPolicy,
                        ConsentTermsAndConditions = request.ConsentTermsAndConditions,
                        ConsentDataSharing = request.ConsentDataSharing,
                        RequestedAtUtc = now
                    });
            }

            await _uow.SaveChangesAsync(cancellationToken);

            return new UnlockClinicResultDto(
                Success: true,
                IsUnlocked: true,
                MembershipId: membershipId,
                Message: "Join request sent for clinic verification. You can now view services and request an appointment while staff verify your membership.",
                MembershipStatus: nameof(ClinicMembershipStatus.Pending));
        }

        if (existing is not null)
        {
            var wasInactive = existing.IsDeleted || existing.Status != ClinicMembershipStatus.Active;
            existing.IsDeleted = false;
            existing.DeletedAt = null;
            existing.DeletedBy = null;
            existing.Status = ClinicMembershipStatus.Active;
            existing.ConsentPrivacyPolicy = request.ConsentPrivacyPolicy;
            existing.ConsentTermsAndConditions = request.ConsentTermsAndConditions;
            existing.ConsentDataSharing = request.ConsentDataSharing;
            existing.ConsentedAt = now;
            existing.UpdatedAt = now;

            _membershipRepo.Update(existing);
            membershipId = existing.Id;
            if (wasInactive)
            {
                clinic.ActiveMemberCount++;
                _clinicRepo.Update(clinic);
            }
        }
        else
        {
            var membership = new ClinicMembership
            {
                Id = Guid.NewGuid(),
                ClientId = Guid.NewGuid(),
                PatientId = patient.Id,
                ClinicId = clinic.Id,
                Status = ClinicMembershipStatus.Active,
                ConsentPrivacyPolicy = request.ConsentPrivacyPolicy,
                ConsentTermsAndConditions = request.ConsentTermsAndConditions,
                ConsentDataSharing = request.ConsentDataSharing,
                ConsentedAt = now,
                CreatedAt = now,
                UpdatedAt = now
            };

            await _membershipRepo.AddAsync(membership, cancellationToken);
            membershipId = membership.Id;
            clinic.ActiveMemberCount++;
            _clinicRepo.Update(clinic);
        }

        await _uow.SaveChangesAsync(cancellationToken);

        return new UnlockClinicResultDto(
            Success: true,
            IsUnlocked: true,
            MembershipId: membershipId,
            Message: "Clinic unlocked successfully via partner organization membership.",
            MembershipStatus: nameof(ClinicMembershipStatus.Active));
    }
}
