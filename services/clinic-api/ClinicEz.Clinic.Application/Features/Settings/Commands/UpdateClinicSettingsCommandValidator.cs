using System;
using ClinicEz.Shared.Interop.Contracts;
using FluentValidation;

namespace ClinicEz.Clinic.Application.Features.Settings.Commands;

public sealed class UpdateClinicSettingsCommandValidator : AbstractValidator<UpdateClinicSettingsCommand>
{
    public UpdateClinicSettingsCommandValidator()
    {
        When(x => x.TeleconsultRecordingPolicy != null, () =>
        {
            RuleFor(x => x.TeleconsultRecordingPolicy!)
                .Must(p => !string.IsNullOrWhiteSpace(p) &&
                           (p.Trim().Equals("Disabled", StringComparison.OrdinalIgnoreCase) ||
                            p.Trim().Equals("WorkspaceVaultOnly", StringComparison.OrdinalIgnoreCase) ||
                            p.Trim().Equals("Both", StringComparison.OrdinalIgnoreCase) ||
                            p.Trim().Equals("LocalDeviceOnly", StringComparison.OrdinalIgnoreCase)))
                .OverridePropertyName(nameof(UpdateClinicSettingsCommand.TeleconsultRecordingPolicy))
                .WithMessage("TeleconsultRecordingPolicy must be 'Disabled', 'WorkspaceVaultOnly', 'Both', or 'LocalDeviceOnly'.");
        });

        When(x => x.TeleconsultRecordingRetentionDays.HasValue, () =>
        {
            RuleFor(x => x.TeleconsultRecordingRetentionDays!.Value)
                .GreaterThanOrEqualTo(0)
                .OverridePropertyName(nameof(UpdateClinicSettingsCommand.TeleconsultRecordingRetentionDays))
                .WithMessage("TeleconsultRecordingRetentionDays must be greater than or equal to 0.");
        });

        When(x => x.TeleconsultPaymentPolicy.HasValue, () =>
        {
            RuleFor(x => x.TeleconsultPaymentPolicy!.Value)
                .IsInEnum()
                .OverridePropertyName(nameof(UpdateClinicSettingsCommand.TeleconsultPaymentPolicy))
                .WithMessage("TeleconsultPaymentPolicy must be 'Prepaid', 'Postpaid', or 'Exempt'.");
        });

        When(x => x.TeleconsultDefaultFee.HasValue, () =>
        {
            RuleFor(x => x.TeleconsultDefaultFee!.Value)
                .GreaterThanOrEqualTo(0)
                .OverridePropertyName(nameof(UpdateClinicSettingsCommand.TeleconsultDefaultFee))
                .WithMessage("TeleconsultDefaultFee must be greater than or equal to 0.");
        });

        When(x => x.DefaultHealthScreeningServiceCode != null, () =>
        {
            RuleFor(x => x.DefaultHealthScreeningServiceCode!)
                .Must(code => code.Trim().Length <= 50)
                .OverridePropertyName(nameof(UpdateClinicSettingsCommand.DefaultHealthScreeningServiceCode))
                .WithMessage("DefaultHealthScreeningServiceCode must not exceed 50 characters.");
        });

        When(x => x.IdleLockMinutes.HasValue, () =>
        {
            RuleFor(x => x.IdleLockMinutes!.Value)
                .Must(m => m == 0 || (m >= 5 && m <= 120))
                .OverridePropertyName(nameof(UpdateClinicSettingsCommand.IdleLockMinutes))
                .WithMessage("IdleLockMinutes must be 0 (off) or between 5 and 120 minutes.");
        });

        When(x => x.MaxLockedSessionHours.HasValue, () =>
        {
            RuleFor(x => x.MaxLockedSessionHours!.Value)
                .InclusiveBetween(1, 24)
                .OverridePropertyName(nameof(UpdateClinicSettingsCommand.MaxLockedSessionHours))
                .WithMessage("MaxLockedSessionHours must be between 1 and 24 hours.");
        });

        When(x => !x.ClearCoordinates && (x.Latitude.HasValue || x.Longitude.HasValue), () =>
        {
            RuleFor(x => x.Latitude)
                .NotNull()
                .OverridePropertyName(nameof(UpdateClinicSettingsCommand.Latitude))
                .WithMessage("Latitude and Longitude must both be provided.");

            RuleFor(x => x.Longitude)
                .NotNull()
                .OverridePropertyName(nameof(UpdateClinicSettingsCommand.Longitude))
                .WithMessage("Latitude and Longitude must both be provided.");

            RuleFor(x => x.Latitude!.Value)
                .InclusiveBetween(-90, 90)
                .When(x => x.Latitude.HasValue)
                .OverridePropertyName(nameof(UpdateClinicSettingsCommand.Latitude))
                .WithMessage("Latitude must be between -90 and 90.");

            RuleFor(x => x.Longitude!.Value)
                .InclusiveBetween(-180, 180)
                .When(x => x.Longitude.HasValue)
                .OverridePropertyName(nameof(UpdateClinicSettingsCommand.Longitude))
                .WithMessage("Longitude must be between -180 and 180.");
        });
    }
}
