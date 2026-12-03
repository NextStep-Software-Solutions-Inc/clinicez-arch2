using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Api.Abstractions;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Application.Common.Helpers;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Infrastructure.Persistence;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using ClinicEz.Shared.Common;

namespace ClinicEz.Patient.Api.Endpoints.Patients;

public sealed record CreatePatientAddressRequest(
    Guid? ClientId,
    string? Type,
    string? HouseStreet,
    string? Barangay,
    string? CityMunicipality,
    string? Province,
    string? Region,
    string? ZipCode,
    string? Country,
    bool IsPrimary,
    string? StreetAddress = null,
    string? RegionPsgc = null,
    string? ProvincePsgc = null,
    string? CityMunicipalityPsgc = null,
    string? BarangayPsgc = null,
    string? RegionName = null,
    string? ProvinceName = null,
    string? CityMunicipalityName = null,
    string? BarangayName = null,
    bool IsSameAsPermanent = false);

public sealed record UpdatePatientAddressRequest(
    string? Type,
    string? HouseStreet,
    string? Barangay,
    string? CityMunicipality,
    string? Province,
    string? Region,
    string? ZipCode,
    string? Country,
    bool IsPrimary,
    string? StreetAddress = null,
    string? RegionPsgc = null,
    string? ProvincePsgc = null,
    string? CityMunicipalityPsgc = null,
    string? BarangayPsgc = null,
    string? RegionName = null,
    string? ProvinceName = null,
    string? CityMunicipalityName = null,
    string? BarangayName = null,
    bool IsSameAsPermanent = false);

public sealed class PatientAddressesEndpoints : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/patients/{id:guid}/addresses")
            .WithTags("Patients - Addresses");

        group.MapGet("/", GetAddresses)
            .WithName("GetPatientAddresses")
            .WithSummary("Retrieve all addresses for a patient")
            .Produces<ApiResponse<IReadOnlyList<PatientAddressDto>>>(StatusCodes.Status200OK)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound)
            .RequireAuthorization();

        group.MapPost("/", CreateAddress)
            .WithName("CreatePatientAddress")
            .WithSummary("Add or update a patient's primary or secondary address (max 1 primary + 1 secondary)")
            .Produces<ApiResponse<PatientAddressDto>>(StatusCodes.Status201Created)
            .Produces<ApiResponse<PatientAddressDto>>(StatusCodes.Status200OK)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound)
            .ProducesValidationProblem()
            .RequireAuthorization();

        group.MapPut("/{addressId:guid}", UpdateAddress)
            .WithName("UpdatePatientAddress")
            .WithSummary("Update an existing address for a patient")
            .Produces<ApiResponse<PatientAddressDto>>(StatusCodes.Status200OK)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound)
            .Produces<ApiResponse<object>>(StatusCodes.Status409Conflict)
            .ProducesValidationProblem()
            .RequireAuthorization();

        group.MapDelete("/{addressId:guid}", DeleteAddress)
            .WithName("DeletePatientAddress")
            .WithSummary("Delete an address for a patient")
            .Produces(StatusCodes.Status204NoContent)
            .Produces<ApiResponse<object>>(StatusCodes.Status404NotFound)
            .RequireAuthorization();
    }

    private static async Task<IResult> GetAddresses(Guid id, ApplicationDbContext db, CancellationToken ct)
    {
        var patientExists = await db.Patients.AnyAsync(p => p.Id == id, ct);
        if (!patientExists)
            return Results.NotFound(ApiResponse<object>.Fail($"Patient '{id}' was not found."));

        var entities = await db.PatientAddresses
            .Where(a => a.PatientId == id && !a.IsDeleted)
            .OrderByDescending(a => a.IsPrimary)
            .ThenByDescending(a => a.UpdatedAt ?? a.CreatedAt)
            .ToListAsync(ct);

        var addresses = entities
            .Select(PatientAddressHelper.ToDto)
            .ToList()
            .AsReadOnly();

        return Results.Ok(ApiResponse<IReadOnlyList<PatientAddressDto>>.Success(addresses));
    }

    private static async Task<IResult> CreateAddress(
        Guid id,
        CreatePatientAddressRequest request,
        ApplicationDbContext db,
        CancellationToken ct)
    {
        var patientExists = await db.Patients.AnyAsync(p => p.Id == id, ct);
        if (!patientExists)
            return Results.NotFound(ApiResponse<object>.Fail($"Patient '{id}' was not found."));

        var now = DateTime.UtcNow;
        var isPrimary = PatientAddressHelper.ResolveIsPrimary(request.Type, request.IsPrimary);
        var effectiveSameAsPermanent = !isPrimary && request.IsSameAsPermanent;

        var activeAddresses = await db.PatientAddresses
            .Where(a => a.PatientId == id && !a.IsDeleted)
            .OrderByDescending(a => a.UpdatedAt ?? a.CreatedAt)
            .ToListAsync(ct);

        PatientAddress? primaryAddress = null;
        if (effectiveSameAsPermanent)
        {
            primaryAddress = activeAddresses.FirstOrDefault(a => a.IsPrimary);
            if (!PatientAddressHelper.HasLocationDetails(primaryAddress))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["isSameAsPermanent"] = ["A primary home address is required before using Same as Permanent Address."],
                });
            }
        }
        else if (!PatientAddressHelper.HasLocationDetails(
                     request.RegionPsgc,
                     request.RegionName,
                     request.Region,
                     request.CityMunicipalityPsgc,
                     request.CityMunicipalityName,
                     request.CityMunicipality,
                     request.BarangayPsgc,
                     request.BarangayName,
                     request.Barangay,
                     request.HouseStreet,
                     request.StreetAddress))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["address"] = ["Address must include at least region, city/municipality, barangay, or street details."],
            });
        }

        // Upsert the matching Primary or Secondary slot (max 1 Primary + 1 Secondary per patient)
        var existingInSlot = activeAddresses.FirstOrDefault(a => a.IsPrimary == isPrimary);
        var wasUpdated = existingInSlot is not null;
        var entity = existingInSlot ?? new PatientAddress
        {
            PatientId = id,
            ClientId = request.ClientId ?? Guid.NewGuid(),
            Type = AddressType.Home,
            CreatedAt = now,
        };

        ApplyAddressFields(
            entity,
            isPrimary,
            effectiveSameAsPermanent,
            primaryAddress,
            request.HouseStreet,
            request.StreetAddress,
            request.Barangay,
            request.BarangayName,
            request.CityMunicipality,
            request.CityMunicipalityName,
            request.Province,
            request.ProvinceName,
            request.Region,
            request.RegionName,
            request.ZipCode,
            request.Country,
            request.RegionPsgc,
            request.ProvincePsgc,
            request.CityMunicipalityPsgc,
            request.BarangayPsgc,
            now);

        if (!wasUpdated)
        {
            await db.PatientAddresses.AddAsync(entity, ct);
        }

        // Soft-delete any surplus legacy duplicate rows in the same slot
        foreach (var duplicate in activeAddresses.Where(a => a.Id != entity.Id && a.IsPrimary == isPrimary))
        {
            duplicate.IsDeleted = true;
            duplicate.DeletedAt = now;
            duplicate.UpdatedAt = now;
        }

        // Sync linked Secondary address when Primary is created or updated
        if (isPrimary)
        {
            foreach (var linkedSecondary in activeAddresses.Where(a => a.Id != entity.Id && !a.IsPrimary && !a.IsDeleted && a.IsSameAsPermanent))
            {
                PatientAddressHelper.CopyLocationFrom(linkedSecondary, entity);
                linkedSecondary.UpdatedAt = now;
            }
        }

        await db.SaveChangesAsync(ct);

        var dto = PatientAddressHelper.ToDto(entity);

        return wasUpdated
            ? Results.Ok(ApiResponse<PatientAddressDto>.Success(dto, "Address updated successfully."))
            : Results.Created(
                $"/api/v1/patients/{id}/addresses/{entity.Id}",
                ApiResponse<PatientAddressDto>.Success(dto, "Address created successfully."));
    }

    private static async Task<IResult> UpdateAddress(
        Guid id,
        Guid addressId,
        UpdatePatientAddressRequest request,
        ApplicationDbContext db,
        CancellationToken ct)
    {
        var activeAddresses = await db.PatientAddresses
            .Where(a => a.PatientId == id && !a.IsDeleted)
            .OrderByDescending(a => a.UpdatedAt ?? a.CreatedAt)
            .ToListAsync(ct);

        var entity = activeAddresses.FirstOrDefault(a => a.Id == addressId);
        if (entity is null)
            return Results.NotFound(ApiResponse<object>.Fail($"Address '{addressId}' was not found."));

        var now = DateTime.UtcNow;
        var isPrimary = PatientAddressHelper.ResolveIsPrimary(request.Type, request.IsPrimary);
        var effectiveSameAsPermanent = !isPrimary && request.IsSameAsPermanent;

        if (entity.IsPrimary != isPrimary && activeAddresses.Any(a => a.Id != addressId && a.IsPrimary == isPrimary))
        {
            return Results.Conflict(ApiResponse<object>.Fail(
                isPrimary
                    ? "A primary address already exists. Edit the existing primary address instead."
                    : "A secondary address already exists. Edit the existing secondary address instead."));
        }

        PatientAddress? primaryAddress = null;
        if (effectiveSameAsPermanent)
        {
            primaryAddress = activeAddresses.FirstOrDefault(a => a.IsPrimary && a.Id != addressId);
            if (!PatientAddressHelper.HasLocationDetails(primaryAddress))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["isSameAsPermanent"] = ["A primary home address is required before using Same as Permanent Address."],
                });
            }
        }
        else if (!PatientAddressHelper.HasLocationDetails(
                     request.RegionPsgc,
                     request.RegionName,
                     request.Region,
                     request.CityMunicipalityPsgc,
                     request.CityMunicipalityName,
                     request.CityMunicipality,
                     request.BarangayPsgc,
                     request.BarangayName,
                     request.Barangay,
                     request.HouseStreet,
                     request.StreetAddress))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["address"] = ["Address must include at least region, city/municipality, barangay, or street details."],
            });
        }

        ApplyAddressFields(
            entity,
            isPrimary,
            effectiveSameAsPermanent,
            primaryAddress,
            request.HouseStreet,
            request.StreetAddress,
            request.Barangay,
            request.BarangayName,
            request.CityMunicipality,
            request.CityMunicipalityName,
            request.Province,
            request.ProvinceName,
            request.Region,
            request.RegionName,
            request.ZipCode,
            request.Country,
            request.RegionPsgc,
            request.ProvincePsgc,
            request.CityMunicipalityPsgc,
            request.BarangayPsgc,
            now);

        if (isPrimary)
        {
            foreach (var linkedSecondary in activeAddresses.Where(a => a.Id != entity.Id && !a.IsPrimary && !a.IsDeleted && a.IsSameAsPermanent))
            {
                PatientAddressHelper.CopyLocationFrom(linkedSecondary, entity);
                linkedSecondary.UpdatedAt = now;
            }
        }

        await db.SaveChangesAsync(ct);

        return Results.Ok(ApiResponse<PatientAddressDto>.Success(
            PatientAddressHelper.ToDto(entity),
            "Address updated successfully."));
    }

    private static async Task<IResult> DeleteAddress(
        Guid id,
        Guid addressId,
        ApplicationDbContext db,
        CancellationToken ct)
    {
        var entity = await db.PatientAddresses
            .FirstOrDefaultAsync(a => a.Id == addressId && a.PatientId == id, ct);

        if (entity is null)
            return Results.NotFound(ApiResponse<object>.Fail($"Address '{addressId}' was not found."));

        var deletedWasPrimary = entity.IsPrimary;
        db.PatientAddresses.Remove(entity);

        if (deletedWasPrimary)
        {
            var linkedSecondaries = await db.PatientAddresses
                .Where(a => a.PatientId == id && a.Id != addressId && !a.IsPrimary && !a.IsDeleted && a.IsSameAsPermanent)
                .ToListAsync(ct);

            var now = DateTime.UtcNow;
            foreach (var sec in linkedSecondaries)
            {
                sec.IsSameAsPermanent = false;
                sec.UpdatedAt = now;
            }
        }

        await db.SaveChangesAsync(ct);

        return Results.NoContent();
    }

    private static void ApplyAddressFields(
        PatientAddress entity,
        bool isPrimary,
        bool effectiveSameAsPermanent,
        PatientAddress? primaryAddress,
        string? houseStreet,
        string? streetAddress,
        string? barangay,
        string? barangayName,
        string? cityMunicipality,
        string? cityMunicipalityName,
        string? province,
        string? provinceName,
        string? region,
        string? regionName,
        string? zipCode,
        string? country,
        string? regionPsgc,
        string? provincePsgc,
        string? cityMunicipalityPsgc,
        string? barangayPsgc,
        DateTime now)
    {
        entity.IsPrimary = isPrimary;
        entity.IsSameAsPermanent = effectiveSameAsPermanent;

        if (effectiveSameAsPermanent && primaryAddress is not null)
        {
            PatientAddressHelper.CopyLocationFrom(entity, primaryAddress);
        }
        else
        {
            PatientAddressHelper.ApplyLocationFields(
                entity,
                houseStreet,
                streetAddress,
                barangay,
                barangayName,
                cityMunicipality,
                cityMunicipalityName,
                province,
                provinceName,
                region,
                regionName,
                zipCode,
                country,
                regionPsgc,
                provincePsgc,
                cityMunicipalityPsgc,
                barangayPsgc);
        }

        entity.UpdatedAt = now;
    }
}
