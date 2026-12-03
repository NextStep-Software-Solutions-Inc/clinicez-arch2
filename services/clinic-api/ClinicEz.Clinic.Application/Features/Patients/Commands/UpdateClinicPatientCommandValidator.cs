using System;
using System.Text.RegularExpressions;
using FluentValidation;

namespace ClinicEz.Clinic.Application.Features.Patients.Commands;

public sealed class UpdateClinicPatientCommandValidator : AbstractValidator<UpdateClinicPatientCommand>
{
    private static readonly Regex PinRegex = new(@"^\d{2}-\d{9}-\d{1}$", RegexOptions.Compiled);

    public UpdateClinicPatientCommandValidator()
    {
        RuleFor(x => x.Id)
            .NotEmpty().WithMessage("Patient ID is required.");

        RuleFor(x => x.FirstName)
            .NotEmpty().WithMessage("First name is required.")
            .MaximumLength(100).WithMessage("First name must not exceed 100 characters.");

        RuleFor(x => x.LastName)
            .NotEmpty().WithMessage("Last name is required.")
            .MaximumLength(100).WithMessage("Last name must not exceed 100 characters.");

        RuleFor(x => x.DateOfBirth)
            .NotEmpty().WithMessage("Date of birth is required.")
            .LessThanOrEqualTo(DateOnly.FromDateTime(DateTime.UtcNow))
            .WithMessage("Date of birth cannot be in the future.");

        RuleFor(x => x.ContactNumber)
            .NotEmpty().WithMessage("Contact number is required.")
            .MaximumLength(30).WithMessage("Contact number must not exceed 30 characters.")
            .Must(RegisterClinicPatientCommandValidator.BeValidPhoneNumber)
            .WithMessage("Enter a valid phone number (7–15 digits).");

        RuleFor(x => x.Sex)
            .NotEmpty().WithMessage("Sex is required.")
            .Must(RegisterClinicPatientCommandValidator.BeValidPhilHealthSex)
            .WithMessage("Sex must be 'Male' or 'Female'.");

        When(x => !string.IsNullOrWhiteSpace(x.GenderIdentity), () =>
        {
            RuleFor(x => x.GenderIdentity!)
                .MaximumLength(50).WithMessage("Gender identity must not exceed 50 characters.");
        });

        When(x => !string.IsNullOrWhiteSpace(x.PhilHealthNumber), () =>
        {
            RuleFor(x => x.PhilHealthNumber!)
                .Must(pin => PinRegex.IsMatch(pin.Trim()))
                .WithMessage("PhilHealth Identification Number must follow the 12-digit format 'XX-XXXXXXXXX-X' per RA 11223.")
                .Must(pin => !pin.Replace("-", "").Replace(" ", "").Trim().All(c => c == '0'))
                .WithMessage("PhilHealth Identification Number cannot be all zeros (unassigned placeholder).")
                .Must(RegisterClinicPatientCommandValidator.BeValidPhilHealthMod11)
                .WithMessage("PhilHealth Identification Number check digit is invalid (Mod-11 verification failed).");
        });

        When(x => !string.IsNullOrWhiteSpace(x.Email), () =>
        {
            RuleFor(x => x.Email!)
                .MaximumLength(255).WithMessage("Email must not exceed 255 characters.")
                .EmailAddress().WithMessage("Enter a valid email address (e.g. patient@example.com).");
        });

        When(x => !string.IsNullOrWhiteSpace(x.BloodType), () =>
        {
            RuleFor(x => x.BloodType!)
                .Must(s => BloodTypeParser.TryParse(s, out _))
                .WithMessage("Blood type must be a valid ABO/Rh blood group (e.g., A+, A-, B+, B-, AB+, AB-, O+, O-, Unknown).");
        });

        When(x => x.StructuredAllergies != null && x.StructuredAllergies.Count > 0, () =>
        {
            RuleForEach(x => x.StructuredAllergies!).ChildRules(allergy =>
            {
                allergy.RuleFor(a => a.Allergen)
                    .NotEmpty().WithMessage("Allergen name is required when submitting structured allergy.")
                    .MaximumLength(150).WithMessage("Allergen name cannot exceed 150 characters.");
            });
        });
    }
}
