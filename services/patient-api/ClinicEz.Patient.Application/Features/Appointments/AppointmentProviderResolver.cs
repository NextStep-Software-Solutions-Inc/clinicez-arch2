using System.Text.Json;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Shared.Interoperability;

namespace ClinicEz.Patient.Application.Features.Appointments;

/// <summary>
/// Centralized provider resolution for patient appointments across interop ingestion,
/// appointments queries, reschedule/cancel commands, and home dashboard cards.
/// </summary>
public static class AppointmentProviderResolver
{
    private static readonly JsonSerializerOptions SnapshotJsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private static readonly HashSet<string> GenericProviderNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "Attending Physician",
        "Attending Specialist",
        "Attending Clinician",
        "Unknown Provider",
        "To be assigned",
        "Dr. Unassigned"
    };

    public static bool IsGenericOrBlankProviderName(string? name) =>
        string.IsNullOrWhiteSpace(name) || GenericProviderNames.Contains(name.Trim());

    public static ClinicAppointmentSnapshotDto? TryDeserializeSnapshot(string? rawJson)
    {
        if (string.IsNullOrWhiteSpace(rawJson))
            return null;

        try
        {
            return JsonSerializer.Deserialize<ClinicAppointmentSnapshotDto>(rawJson, SnapshotJsonOptions);
        }
        catch
        {
            return null;
        }
    }

    public static ClinicHealthcareProvider? FindClinicProvider(
        IEnumerable<ClinicHealthcareProvider>? providers,
        Guid appointmentProviderId,
        ClinicAppointmentSnapshotDto? clinicDto = null,
        BookingDraft? draft = null)
    {
        if (providers is null)
            return null;

        var providerList = providers as IList<ClinicHealthcareProvider> ?? providers.ToList();
        if (providerList.Count == 0)
            return null;

        foreach (var candidateId in EnumerateCandidateProviderIds(appointmentProviderId, clinicDto, draft))
        {
            var match = providerList.FirstOrDefault(p => p.Id == candidateId || p.PractitionerId == candidateId);
            if (match is not null)
                return match;
        }

        return null;
    }

    public static AppointmentProviderSnapshot ResolveProviderSnapshot(
        Guid appointmentProviderId,
        AppointmentStatus status,
        IEnumerable<ClinicHealthcareProvider>? clinicProviders,
        ClinicAppointmentSnapshotDto? clinicDto,
        BookingDraft? draft = null,
        string? legacyRawProviderName = null,
        string? legacyRawProviderSpecialty = null)
    {
        var matchedProvider = FindClinicProvider(clinicProviders, appointmentProviderId, clinicDto, draft);

        var resolvedId = matchedProvider?.Id
            ?? FirstNonEmptyGuid(
                appointmentProviderId,
                TryParseNonEmptyGuid(clinicDto?.Provider?.Id),
                draft?.ProviderId)
            ?? Guid.Empty;

        var resolvedName = FirstConcreteProviderName(
            matchedProvider?.Name,
            clinicDto?.Provider?.Name,
            draft?.ProviderName,
            legacyRawProviderName)
            ?? (status == AppointmentStatus.Pending ? "To be assigned" : "Attending Physician");

        var resolvedSpecialty = FirstNonBlank(
            matchedProvider?.Specialty,
            clinicDto?.Provider?.Specialty,
            legacyRawProviderSpecialty);

        var resolvedAvatarUrl = FirstNonBlank(
            matchedProvider?.AvatarUrl,
            clinicDto?.Provider?.AvatarUrl);

        return new AppointmentProviderSnapshot(
            resolvedId,
            resolvedName,
            resolvedSpecialty,
            resolvedAvatarUrl);
    }

    public static Guid? TryParseNonEmptyGuid(string? raw) =>
        Guid.TryParse(raw, out var parsed) && parsed != Guid.Empty ? parsed : null;

    public static string? FirstConcreteProviderName(params string?[] candidates)
    {
        foreach (var candidate in candidates)
        {
            if (!IsGenericOrBlankProviderName(candidate))
                return candidate!.Trim();
        }
        return null;
    }

    public static string? FirstNonBlank(params string?[] candidates)
    {
        foreach (var candidate in candidates)
        {
            if (!string.IsNullOrWhiteSpace(candidate))
                return candidate.Trim();
        }
        return null;
    }

    private static IEnumerable<Guid> EnumerateCandidateProviderIds(
        Guid appointmentProviderId,
        ClinicAppointmentSnapshotDto? clinicDto,
        BookingDraft? draft)
    {
        if (appointmentProviderId != Guid.Empty)
            yield return appointmentProviderId;

        var dtoProviderId = TryParseNonEmptyGuid(clinicDto?.Provider?.Id);
        if (dtoProviderId.HasValue && dtoProviderId.Value != appointmentProviderId)
            yield return dtoProviderId.Value;

        if (draft?.ProviderId is { } draftProviderId && draftProviderId != Guid.Empty)
            yield return draftProviderId;
    }

    private static Guid? FirstNonEmptyGuid(params Guid?[] candidates)
    {
        foreach (var candidate in candidates)
        {
            if (candidate.HasValue && candidate.Value != Guid.Empty)
                return candidate.Value;
        }
        return null;
    }
}
