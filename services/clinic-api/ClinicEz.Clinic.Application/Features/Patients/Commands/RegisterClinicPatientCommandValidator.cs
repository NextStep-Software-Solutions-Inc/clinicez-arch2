using System;
using System.Linq;
using System.Text.RegularExpressions;
using FluentValidation;

namespace ClinicEz.Clinic.Application.Features.Patients.Commands;

public sealed class RegisterClinicPatientCommandValidator : AbstractValidator<RegisterClinicPatientCommand>
{
    private static readonly int[] Mod11Weights = [6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    private static readonly Regex PinRegex = new(@"^\d{2}-\d{9}-\d{1}$", RegexOptions.Compiled);

    public RegisterClinicPatientCommandValidator()
    {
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
            .Must(BeValidPhoneNumber).WithMessage("Enter a valid phone number (7–15 digits).");

        When(x => !string.IsNullOrWhiteSpace(x.Email), () =>
        {
            RuleFor(x => x.Email!)
                .MaximumLength(255).WithMessage("Email must not exceed 255 characters.")
                .EmailAddress().WithMessage("Enter a valid email address (e.g. patient@example.com).");
        });

        RuleFor(x => x.Sex)
            .NotEmpty().WithMessage("Sex is required.")
            .Must(BeValidPhilHealthSex)
            .WithMessage("Sex must be 'Male' or 'Female'.");

        When(x => !string.IsNullOrWhiteSpace(x.PatientCode), () =>
        {
            RuleFor(x => x.PatientCode!)
                .Must(code => code.Trim().Length <= 30)
                .WithMessage("Patient code must not exceed 30 characters.");
        });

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
                .Must(BeValidPhilHealthMod11)
                .WithMessage("PhilHealth Identification Number check digit is invalid (Mod-11 verification failed).");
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

        When(x => !string.IsNullOrEmpty(x.SeriesPrefix), () =>
        {
            RuleFor(x => x.SeriesPrefix!)
                .MaximumLength(10)
                .WithMessage("Series prefix must not exceed 10 characters.");
        });

        When(x => !string.IsNullOrWhiteSpace(x.BloodType), () =>
        {
            RuleFor(x => x.BloodType!)
                .Must(s => BloodTypeParser.TryParse(s, out _))
                .WithMessage("Blood type must be a valid ABO/Rh blood group (e.g., A+, A-, B+, B-, AB+, AB-, O+, O-, Unknown).");
        });
    }

    public static bool BeValidPhoneNumber(string? phone)
    {
        if (string.IsNullOrWhiteSpace(phone)) return false;
        var digitCount = phone.Count(char.IsAsciiDigit);
        return digitCount is >= 7 and <= 15;
    }

    public static bool BeValidPhilHealthSex(string? sex)
    {
        if (string.IsNullOrWhiteSpace(sex)) return false;
        var trimmed = sex.Trim();
        return trimmed.Equals("Male", StringComparison.OrdinalIgnoreCase)
            || trimmed.Equals("Female", StringComparison.OrdinalIgnoreCase)
            || trimmed.Equals("M", StringComparison.OrdinalIgnoreCase)
            || trimmed.Equals("F", StringComparison.OrdinalIgnoreCase);
    }

    public static bool BeValidPhilHealthMod11(string pin)
    {
        if (string.IsNullOrWhiteSpace(pin)) return false;

        var cleaned = pin.Replace("-", "").Replace(" ", "").Trim();
        if (cleaned.Length != 12 || !cleaned.All(char.IsAsciiDigit) || cleaned.All(c => c == '0')) return false;

        int sum = 0;
        for (int i = 0; i < 11; i++)
        {
            sum += (cleaned[i] - '0') * Mod11Weights[i];
        }

        int remainder = sum % 11;
        int expectedCheckDigit = (11 - remainder) % 11;
        int actualCheckDigit = cleaned[11] - '0';

        // Check digit 10 can be represented as 0 in modulus 11
        if (expectedCheckDigit == 10 && actualCheckDigit == 0)
            return true;

        return expectedCheckDigit == actualCheckDigit;
    }
}
