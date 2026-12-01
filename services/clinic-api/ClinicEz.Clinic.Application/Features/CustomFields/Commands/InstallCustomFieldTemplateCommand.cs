using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.CustomFields.DTOs;
using ClinicEz.Clinic.Application.Features.CustomFields.Helpers;
using ClinicEz.Clinic.Application.Features.CustomFields.Templates;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.CustomFields.Commands;

public sealed record InstallCustomFieldTemplateCommand(
    string TemplateKey,
    string? EntityType = "Patient") : IRequest<IReadOnlyList<ClinicCustomFieldDefinitionDto>>;

public sealed class InstallCustomFieldTemplateCommandValidator : AbstractValidator<InstallCustomFieldTemplateCommand>
{
    public InstallCustomFieldTemplateCommandValidator()
    {
        RuleFor(x => x.TemplateKey)
            .NotEmpty().WithMessage("Template key is required.");
    }
}

public sealed class InstallCustomFieldTemplateCommandHandler : IRequestHandler<InstallCustomFieldTemplateCommand, IReadOnlyList<ClinicCustomFieldDefinitionDto>>
{
    private readonly IRepository<CustomFieldDefinition> _repo;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicContext _clinicContext;

    public InstallCustomFieldTemplateCommandHandler(
        IRepository<CustomFieldDefinition> repo,
        IUnitOfWork unitOfWork,
        IClinicContext clinicContext)
    {
        _repo = repo;
        _unitOfWork = unitOfWork;
        _clinicContext = clinicContext;
    }

    public async Task<IReadOnlyList<ClinicCustomFieldDefinitionDto>> Handle(InstallCustomFieldTemplateCommand request, CancellationToken ct)
    {
        var template = ClinicCustomFieldTemplatesCatalog.GetTemplate(request.TemplateKey);
        if (template == null)
        {
            throw new KeyNotFoundException($"Template '{request.TemplateKey}' was not found in the custom field templates catalog.");
        }

        var targetEntityType = string.IsNullOrWhiteSpace(request.EntityType) ? template.EntityType : request.EntityType.Trim();
        var isPatientEntity = CustomFieldDefinitionHelper.IsPatientEntityType(targetEntityType);

        var existingFields = await _repo.Query()
            .Where(f => isPatientEntity
                ? (f.EntityType == "Patient" || f.EntityType == "ClinicPatient")
                : f.EntityType == targetEntityType)
            .ToListAsync(ct);

        if (string.Equals(template.Key, ClinicCustomFieldTemplatesCatalog.PatientIntakeContactsKey, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(template.Key, ClinicCustomFieldTemplatesCatalog.PatientIntakeAddressKey, StringComparison.OrdinalIgnoreCase))
        {
            var retiredPrimaryAddressKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "primary_address_line",
                "primary_barangay",
                "primary_city",
                "primary_province",
                "primary_postal_code",
                "secondary_city_province"
            };

            foreach (var obsolete in existingFields.Where(f => retiredPrimaryAddressKeys.Contains(f.FieldKey) && f.IsActive))
            {
                obsolete.IsActive = false;
                obsolete.UpdatedAt = DateTime.UtcNow;
                obsolete.UpdatedBy = "ClinicAdmin";
            }
        }

        var templateKeys = new HashSet<string>(template.Fields.Select(f => f.FieldKey), StringComparer.OrdinalIgnoreCase);
        var claimedIds = new HashSet<Guid>();

        foreach (var fieldTemplate in template.Fields)
        {
            var normalizedTemplateLabel = CustomFieldDefinitionHelper.NormalizeLabelForComparison(fieldTemplate.Label);
            var matches = existingFields
                .Where(f => !claimedIds.Contains(f.Id))
                .Where(f =>
                    string.Equals(f.FieldKey, fieldTemplate.FieldKey, StringComparison.OrdinalIgnoreCase) ||
                    (!templateKeys.Contains(f.FieldKey) &&
                     (string.Equals(CustomFieldDefinitionHelper.ResolveCanonicalKey(f.FieldKey), fieldTemplate.FieldKey, StringComparison.OrdinalIgnoreCase) ||
                      (!string.IsNullOrEmpty(normalizedTemplateLabel) &&
                       string.Equals(CustomFieldDefinitionHelper.NormalizeLabelForComparison(f.Label), normalizedTemplateLabel, StringComparison.Ordinal)))))
                .OrderBy(f => string.Equals(f.FieldKey, fieldTemplate.FieldKey, StringComparison.OrdinalIgnoreCase) ? 0 : 1)
                .ThenBy(f => string.Equals(f.EntityType, targetEntityType, StringComparison.Ordinal) ? 0 : 1)
                .ThenBy(f => f.IsActive ? 0 : 1)
                .ThenBy(f => f.DisplayOrder)
                .ToList();

            if (matches.Count > 0)
            {
                foreach (var m in matches) claimedIds.Add(m.Id);

                var existing = matches[0];
                foreach (var dup in matches.Skip(1))
                {
                    dup.IsActive = false;
                    dup.IsDeleted = true;
                    dup.DeletedAt = DateTime.UtcNow;
                    dup.DeletedBy = "ClinicAdmin";
                    dup.UpdatedAt = DateTime.UtcNow;
                    dup.UpdatedBy = "ClinicAdmin";
                }

                // Update in place (idempotent installation + canonicalize alias/label match)
                existing.EntityType = targetEntityType;
                existing.FieldKey = fieldTemplate.FieldKey;
                existing.Label = fieldTemplate.Label;
                existing.DataType = fieldTemplate.DataType;
                existing.Category = fieldTemplate.Category;
                existing.IsRequired = fieldTemplate.IsRequired;
                existing.DisplayOrder = fieldTemplate.DisplayOrder;
                existing.OptionsJson = fieldTemplate.OptionsJson;
                existing.Placeholder = fieldTemplate.Placeholder;
                existing.VisibilityRuleJson = fieldTemplate.VisibilityRuleJson;
                existing.ConditionalOptionsJson = fieldTemplate.ConditionalOptionsJson;
                existing.BoundaryMode = fieldTemplate.BoundaryMode;
                existing.IsActive = true;
                existing.IsDeleted = false;
                existing.DeletedAt = null;
                existing.DeletedBy = null;
                existing.UpdatedAt = DateTime.UtcNow;
                existing.UpdatedBy = "ClinicAdmin";
            }
            else
            {
                // Create new field definition
                var newEntity = new CustomFieldDefinition
                {
                    Id = Guid.NewGuid(),
                    TenantId = _clinicContext.TenantId,
                    ClinicId = _clinicContext.ClinicId,
                    EntityType = targetEntityType,
                    FieldKey = fieldTemplate.FieldKey,
                    Label = fieldTemplate.Label,
                    DataType = fieldTemplate.DataType,
                    Category = fieldTemplate.Category,
                    IsRequired = fieldTemplate.IsRequired,
                    DisplayOrder = fieldTemplate.DisplayOrder,
                    OptionsJson = fieldTemplate.OptionsJson,
                    Placeholder = fieldTemplate.Placeholder,
                    VisibilityRuleJson = fieldTemplate.VisibilityRuleJson,
                    ConditionalOptionsJson = fieldTemplate.ConditionalOptionsJson,
                    BoundaryMode = fieldTemplate.BoundaryMode,
                    IsActive = true,
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = "ClinicAdmin"
                };

                await _repo.AddAsync(newEntity, ct);
            }
        }

        await _unitOfWork.SaveChangesAsync(ct);

        // Return all active definitions for this entity type ordered deterministically
        var activeFields = await _repo.Query()
            .AsNoTracking()
            .Where(f => f.IsActive && (isPatientEntity
                ? (f.EntityType == "Patient" || f.EntityType == "ClinicPatient")
                : f.EntityType == targetEntityType))
            .OrderBy(f => f.DisplayOrder)
            .ThenBy(f => f.Label)
            .ToListAsync(ct);

        return activeFields.Select(f => new ClinicCustomFieldDefinitionDto(
            f.Id,
            f.TenantId,
            f.ClinicId,
            f.EntityType,
            f.FieldKey,
            f.Label,
            f.DataType,
            f.Category,
            f.IsRequired,
            f.DisplayOrder,
            f.OptionsJson,
            f.Placeholder,
            f.IsActive,
            f.CreatedAt,
            f.VisibilityRuleJson,
            f.ConditionalOptionsJson,
            f.BoundaryMode
        )).ToList().AsReadOnly();
    }
}
