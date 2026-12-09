using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using MediatR;

namespace ClinicEz.Patient.Application.Features.Clinics.Commands.JoinClinic;

public sealed class JoinClinicCommandHandler : IRequestHandler<JoinClinicCommand, Guid>
{
    private readonly IPatientRepository _patientRepo;
    private readonly IClinicRepository _clinicRepo;
    private readonly IClinicMembershipRepository _membershipRepo;
    private readonly IUnitOfWork _uow;
    private readonly IInteropPublisher? _interopPublisher;

    public JoinClinicCommandHandler(
        IPatientRepository patientRepo, IClinicRepository clinicRepo,
        IClinicMembershipRepository membershipRepo, IUnitOfWork uow,
        IInteropPublisher? interopPublisher = null)
    {
        _patientRepo = patientRepo; _clinicRepo = clinicRepo;
        _membershipRepo = membershipRepo; _uow = uow;
        _interopPublisher = interopPublisher;
    }

    public async Task<Guid> Handle(JoinClinicCommand request, CancellationToken cancellationToken)
    {
        if (!request.ConsentPrivacyPolicy)
            throw new ValidationException("Consent to the Clinic Privacy Policy is required by data privacy regulations.");

        if (!request.ConsentTermsAndConditions)
            throw new ValidationException("Consent to the Clinic Terms and Conditions is required.");

        if (!request.ConsentDataSharing)
            throw new ValidationException("Consent to health data sharing with this facility is required.");

        var patient = await _patientRepo.GetByIdAsync(request.PatientId, cancellationToken)
            ?? throw new NotFoundException($"Patient '{request.PatientId}' was not found.");

        var clinic = await _clinicRepo.GetByIdAsync(request.ClinicId, cancellationToken)
            ?? throw new NotFoundException($"Clinic '{request.ClinicId}' was not found.");

        if (clinic.IsGated)
        {
            throw new ValidationException(
                "This is a members-only clinic. Please enter a valid clinic join code or scan the reception QR code to request membership.");
        }

        var now = DateTime.UtcNow;
        var existing = await _membershipRepo.GetByPatientAndClinicWithDeletedAsync(request.PatientId, request.ClinicId, cancellationToken);
        Guid membershipId;

        if (existing is not null)
        {
            if (!existing.IsDeleted && (existing.Status == ClinicMembershipStatus.Active || existing.Status == ClinicMembershipStatus.Pending))
            {
                throw new ConflictException($"Already a member of this clinic.");
            }

            if (existing.IsDeleted)
            {
                existing.IsDeleted = false;
                existing.DeletedAt = null;
                existing.DeletedBy = null;
            }

            existing.Status = ClinicMembershipStatus.Pending;
            existing.ConsentPrivacyPolicy = request.ConsentPrivacyPolicy;
            existing.ConsentTermsAndConditions = request.ConsentTermsAndConditions;
            existing.ConsentDataSharing = request.ConsentDataSharing;
            existing.ConsentedAt = now;

            _membershipRepo.Update(existing);
            membershipId = existing.Id;
        }
        else
        {
            var membership = new ClinicMembership
            {
                Id = Guid.NewGuid(),
                ClientId = Guid.NewGuid(),
                PatientId = request.PatientId,
                ClinicId = request.ClinicId,
                Status = ClinicMembershipStatus.Pending,
                ConsentPrivacyPolicy = request.ConsentPrivacyPolicy,
                ConsentTermsAndConditions = request.ConsentTermsAndConditions,
                ConsentDataSharing = request.ConsentDataSharing,
                ConsentedAt = now,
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
                    ConsentPrivacyPolicy = true,
                    ConsentTermsAndConditions = true,
                    ConsentDataSharing = true,
                    RequestedAtUtc = now
                });
        }

        await _uow.SaveChangesAsync(cancellationToken);
        return membershipId;
    }
}
