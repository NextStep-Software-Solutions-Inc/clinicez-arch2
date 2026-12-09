using MediatR;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Application.Common.Errors;
using ClinicEz.Patient.Application.Features.Appointments;
using ClinicEz.Patient.Application.Features.Sharing;
using ClinicEz.Shared.Interoperability;
using FluentValidation;

namespace ClinicEz.Patient.Application.Features.BookingDrafts.Commands.CreateBookingDraft;

public sealed record CreateBookingDraftCommand(
    Guid PatientId,
    Guid ClinicId,
    Guid? OrganizationId,
    DateOnly? PreferredDate,
    string? PreferredTime,
    string? Reason,
    string? Notes,
    string ShareFieldsJson,
    string AttachedFileIdsJson,
    IReadOnlyList<string>? ShareSections = null,
    string? RemoteIp = null,
    Guid? ProviderId = null,
    string? ProviderName = null,
    string? AppointmentType = null,
    string? ChiefComplaint = null,
    bool? TermsAccepted = null) : IRequest<Guid>;

public sealed class CreateBookingDraftCommandValidator : AbstractValidator<CreateBookingDraftCommand>
{
    private readonly TimeProvider _timeProvider;

    public CreateBookingDraftCommandValidator(TimeProvider? timeProvider = null)
    {
        _timeProvider = timeProvider ?? TimeProvider.System;

        const SharingScopes personalIdentityScopes =
            SharingScopes.Demographics | SharingScopes.GovernmentIds | SharingScopes.Addresses | SharingScopes.EmergencyContacts;

        RuleFor(x => x.ShareSections)
            .Must(sections => sections is null || sections.Count == 0 || (SharingScopeMap.TryParse(sections, out var scopes) && (scopes & personalIdentityScopes) == SharingScopes.None))
            .WithErrorCode(ErrorCodes.InvalidEnumValue)
            .WithMessage("Booking sections must be clinical record categories such as Allergies or Medications; personal details are chosen with the share fields.");

        RuleFor(x => x.ChiefComplaint)
            .MaximumLength(1000)
            .When(x => x.ChiefComplaint is not null);

        RuleFor(x => x.TermsAccepted)
            .Must(accepted => accepted != false)
            .WithMessage("You must accept the clinic booking terms and conditions before booking.");

        RuleFor(x => x)
            .Custom((command, context) =>
            {
                if (!BookingScheduleValidation.TryValidateBookingSchedule(
                        command.PreferredDate,
                        command.PreferredTime,
                        _timeProvider,
                        out var fieldName,
                        out var errorMessage))
                {
                    context.AddFailure(fieldName, errorMessage);
                }
            });
    }
}
