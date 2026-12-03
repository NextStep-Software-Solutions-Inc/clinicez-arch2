using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Patients.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Patients.Commands;

public sealed record UpdatePatientSocialHistoryCommand(
    Guid PatientId,
    bool IsSmoker,
    decimal? PacksPerDay = null,
    int? CigarettesPerDay = null,
    int? YearsSmoking = null,
    decimal? SmokingPackYears = null,
    DateOnly? SmokingStoppedDate = null,
    bool IsAlcoholDrinker = false,
    int? AlcoholDrinksPerWeek = null,
    int? AlcoholBottlesPerDay = null,
    string? AlcoholFrequency = null,
    bool UsesIllicitDrugs = false,
    string? SubstanceUseHistory = null,
    string? DrugTypes = null,
    bool IsSexuallyActive = false,
    int? CoitarcheAge = null,
    string? PhysicalActivityFrequency = null,
    string? DietaryHabits = null,
    string? Remarks = null,
    string? SmokingStatus = null,
    string? AlcoholStatus = null) : IRequest<PatientSocialHistoryDto>;

public sealed class UpdatePatientSocialHistoryCommandValidator : AbstractValidator<UpdatePatientSocialHistoryCommand>
{
    public UpdatePatientSocialHistoryCommandValidator()
    {
        RuleFor(x => x.PatientId).NotEmpty();
        RuleFor(x => x.SmokingPackYears)
            .InclusiveBetween(0m, 999.99m)
            .When(x => x.SmokingPackYears.HasValue);
        RuleFor(x => x.PacksPerDay)
            .GreaterThanOrEqualTo(0m)
            .When(x => x.PacksPerDay.HasValue);
        RuleFor(x => x.YearsSmoking)
            .GreaterThanOrEqualTo(0)
            .When(x => x.YearsSmoking.HasValue);
    }
}

public sealed class UpdatePatientSocialHistoryCommandHandler : IRequestHandler<UpdatePatientSocialHistoryCommand, PatientSocialHistoryDto>
{
    private readonly IRepository<Patient> _patientRepo;
    private readonly IRepository<PatientSocialHistory> _socialRepo;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicContext _clinicContext;

    public UpdatePatientSocialHistoryCommandHandler(
        IRepository<Patient> patientRepo,
        IRepository<PatientSocialHistory> socialRepo,
        IUnitOfWork unitOfWork,
        IClinicContext clinicContext)
    {
        _patientRepo = patientRepo;
        _socialRepo = socialRepo;
        _unitOfWork = unitOfWork;
        _clinicContext = clinicContext;
    }

    public async Task<PatientSocialHistoryDto> Handle(UpdatePatientSocialHistoryCommand request, CancellationToken cancellationToken)
    {
        var patient = await _patientRepo.Query(p => p.Id == request.PatientId && p.ClinicId == _clinicContext.ClinicId)
            .FirstOrDefaultAsync(cancellationToken);

        if (patient == null)
        {
            throw new NotFoundException($"Patient '{request.PatientId}' not found in this clinic.");
        }

        var entry = await _socialRepo.Query(s => s.PatientId == request.PatientId)
            .FirstOrDefaultAsync(cancellationToken);

        // Tri-state smoking resolution
        var resolvedSmokingStatus = ResolveSmokingTriState(request.SmokingStatus, request.IsSmoker, request.SmokingStoppedDate);
        bool isSmoker = resolvedSmokingStatus == "current";
        bool hasSmokingHistory = resolvedSmokingStatus is "current" or "quit";
        DateOnly? stoppedDate = request.SmokingStoppedDate;
        if (resolvedSmokingStatus == "current")
        {
            stoppedDate = null;
        }
        else if (resolvedSmokingStatus == "quit")
        {
            stoppedDate ??= entry?.SmokingStoppedDate ?? DateOnly.FromDateTime(DateTime.UtcNow);
        }
        else
        {
            stoppedDate = null;
        }

        // Preserve direct/imported pack-years or auto-calculate from packs/day * years for current/former smokers;
        // always clear smoking metrics when resolved to Non-Smoker ('never').
        decimal? effectivePacksPerDay = hasSmokingHistory ? request.PacksPerDay : null;
        int? effectiveCigarettesPerDay = hasSmokingHistory ? request.CigarettesPerDay : null;
        int? effectiveYearsSmoking = hasSmokingHistory ? request.YearsSmoking : null;
        decimal? calculatedPackYears = hasSmokingHistory ? request.SmokingPackYears : null;
        if (hasSmokingHistory && !calculatedPackYears.HasValue && effectivePacksPerDay.HasValue && effectiveYearsSmoking.HasValue)
        {
            calculatedPackYears = Math.Round(effectivePacksPerDay.Value * effectiveYearsSmoking.Value, 2);
        }
        else if (hasSmokingHistory && !calculatedPackYears.HasValue && effectiveCigarettesPerDay.HasValue && effectiveYearsSmoking.HasValue)
        {
            calculatedPackYears = Math.Round((decimal)effectiveCigarettesPerDay.Value / 20m * effectiveYearsSmoking.Value, 2);
        }

        // Tri-state alcohol resolution
        var resolvedAlcoholStatus = ResolveAlcoholTriState(request.AlcoholStatus, request.IsAlcoholDrinker, request.AlcoholFrequency);
        bool isDrinker = resolvedAlcoholStatus == "current";
        string? alcFreq = request.AlcoholFrequency?.Trim();
        if (resolvedAlcoholStatus == "current")
        {
            if (string.Equals(alcFreq, "Quit", StringComparison.OrdinalIgnoreCase) || string.Equals(alcFreq, "Never", StringComparison.OrdinalIgnoreCase))
            {
                alcFreq = "Occasional";
            }
        }
        else if (resolvedAlcoholStatus == "quit")
        {
            alcFreq = "Quit";
        }
        else
        {
            alcFreq = null;
        }

        if (entry == null)
        {
            entry = new PatientSocialHistory
            {
                Id = Guid.NewGuid(),
                TenantId = patient.TenantId ?? _clinicContext.TenantId,
                ClinicId = _clinicContext.ClinicId,
                PatientId = request.PatientId,
                IsSmoker = isSmoker,
                SmokingStatus = resolvedSmokingStatus,
                PacksPerDay = effectivePacksPerDay,
                CigarettesPerDay = effectiveCigarettesPerDay,
                YearsSmoking = effectiveYearsSmoking,
                SmokingPackYears = calculatedPackYears,
                SmokingStoppedDate = stoppedDate,
                IsAlcoholDrinker = isDrinker,
                AlcoholStatus = resolvedAlcoholStatus,
                AlcoholDrinksPerWeek = isDrinker ? request.AlcoholDrinksPerWeek : null,
                AlcoholBottlesPerDay = isDrinker ? request.AlcoholBottlesPerDay : null,
                AlcoholFrequency = alcFreq,
                UsesIllicitDrugs = request.UsesIllicitDrugs,
                SubstanceUseHistory = request.SubstanceUseHistory?.Trim(),
                DrugTypes = request.DrugTypes?.Trim(),
                IsSexuallyActive = request.IsSexuallyActive,
                CoitarcheAge = request.CoitarcheAge,
                PhysicalActivityFrequency = request.PhysicalActivityFrequency?.Trim(),
                DietaryHabits = request.DietaryHabits?.Trim(),
                Remarks = request.Remarks?.Trim(),
                CreatedAt = DateTime.UtcNow,
                CreatedBy = _clinicContext.StaffId?.ToString() ?? "Clinician"
            };
            await _socialRepo.AddAsync(entry, cancellationToken);
        }
        else
        {
            // Preserve raw v1-migrated status strings (e.g. "YES", "CURRENT", "NO") when the effective tri-state
            // did not change, avoiding false V2_MODIFIED conflicts on unrelated edits while ensuring genuine
            // transitions (such as switching to "never") persist cleanly.
            var existingSmokingTriState = ResolveSmokingTriState(entry.SmokingStatus, entry.IsSmoker, entry.SmokingStoppedDate);
            if (string.IsNullOrWhiteSpace(entry.SmokingStatus) || existingSmokingTriState != resolvedSmokingStatus)
            {
                entry.SmokingStatus = resolvedSmokingStatus;
            }

            var existingAlcoholTriState = ResolveAlcoholTriState(entry.AlcoholStatus, entry.IsAlcoholDrinker, entry.AlcoholFrequency);
            if (string.IsNullOrWhiteSpace(entry.AlcoholStatus) || existingAlcoholTriState != resolvedAlcoholStatus)
            {
                entry.AlcoholStatus = resolvedAlcoholStatus;
            }

            entry.IsSmoker = isSmoker;
            entry.PacksPerDay = effectivePacksPerDay;
            entry.CigarettesPerDay = effectiveCigarettesPerDay;
            entry.YearsSmoking = effectiveYearsSmoking;
            entry.SmokingPackYears = calculatedPackYears;
            entry.SmokingStoppedDate = stoppedDate;
            entry.IsAlcoholDrinker = isDrinker;
            entry.AlcoholDrinksPerWeek = isDrinker ? request.AlcoholDrinksPerWeek : null;
            entry.AlcoholBottlesPerDay = isDrinker ? request.AlcoholBottlesPerDay : null;
            entry.AlcoholFrequency = alcFreq;
            entry.UsesIllicitDrugs = request.UsesIllicitDrugs;
            entry.SubstanceUseHistory = request.SubstanceUseHistory?.Trim();
            entry.DrugTypes = request.DrugTypes?.Trim();
            entry.IsSexuallyActive = request.IsSexuallyActive;
            entry.CoitarcheAge = request.CoitarcheAge;
            entry.PhysicalActivityFrequency = request.PhysicalActivityFrequency?.Trim();
            entry.DietaryHabits = request.DietaryHabits?.Trim();
            entry.Remarks = request.Remarks?.Trim();
            entry.UpdatedAt = DateTime.UtcNow;
            entry.UpdatedBy = _clinicContext.StaffId?.ToString() ?? "Clinician";

            _socialRepo.Update(entry);
        }

        // Clean up legacy CustomFields["philhealth_profile"] if present
        if (patient.CustomFields != null && patient.CustomFields.ContainsKey("philhealth_profile"))
        {
            patient.CustomFields.Remove("philhealth_profile");
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return new PatientSocialHistoryDto(
            entry.Id,
            entry.PatientId,
            entry.IsSmoker,
            entry.PacksPerDay,
            entry.CigarettesPerDay,
            entry.YearsSmoking,
            entry.SmokingPackYears,
            entry.SmokingStoppedDate,
            entry.IsAlcoholDrinker,
            entry.AlcoholDrinksPerWeek,
            entry.AlcoholBottlesPerDay,
            entry.AlcoholFrequency,
            entry.UsesIllicitDrugs,
            entry.SubstanceUseHistory,
            entry.DrugTypes,
            entry.IsSexuallyActive,
            entry.CoitarcheAge,
            entry.PhysicalActivityFrequency,
            entry.DietaryHabits,
            entry.Remarks,
            entry.SmokingStatus,
            entry.AlcoholStatus,
            entry.UpdatedAt ?? entry.CreatedAt);
    }

    private static string ResolveSmokingTriState(string? smokingStatus, bool isSmoker, DateOnly? smokingStoppedDate)
    {
        var normalized = smokingStatus?.Trim().ToLowerInvariant();
        if (normalized is "current" or "current_smoker" or "currentsmoker" or "smoker" or "yes" or "y" or "active" or "occasional" or "daily" or "regular" or "true")
        {
            return "current";
        }
        if (normalized is "quit" or "former" or "former_smoker" or "formersmoker" or "x" or "ex" or "ex-smoker" or "ex_smoker" or "previous")
        {
            return "quit";
        }
        if (normalized is "never" or "never_smoked" or "neversmoked" or "n" or "no" or "false" or "none")
        {
            return "never";
        }
        if (isSmoker)
        {
            return "current";
        }
        return smokingStoppedDate.HasValue ? "quit" : "never";
    }

    private static string ResolveAlcoholTriState(string? alcoholStatus, bool isAlcoholDrinker, string? alcoholFrequency)
    {
        var normalized = alcoholStatus?.Trim().ToLowerInvariant();
        if (normalized is "current" or "yes" or "y" or "heavy" or "heavy_drinker" or "moderate" or "moderate_drinker" or "regular" or "occasional" or "occasional_drinker" or "social" or "light" or "drinker" or "active" or "daily" or "chronic" or "true")
        {
            return "current";
        }
        if (normalized is "quit" or "former" or "former_drinker" or "x" or "ex" or "ex-drinker" or "previous")
        {
            return "quit";
        }
        if (normalized is "never" or "n" or "no" or "false" or "none")
        {
            return "never";
        }
        if (isAlcoholDrinker)
        {
            return "current";
        }
        var freq = alcoholFrequency?.Trim();
        if (string.Equals(freq, "Quit", StringComparison.OrdinalIgnoreCase) || string.Equals(freq, "Former", StringComparison.OrdinalIgnoreCase))
        {
            return "quit";
        }
        return "never";
    }
}
