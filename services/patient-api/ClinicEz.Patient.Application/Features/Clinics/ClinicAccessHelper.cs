using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Enums;
using ClinicEz.Patient.Domain.Interfaces;

namespace ClinicEz.Patient.Application.Features.Clinics;

public sealed record ClinicAccessEvaluation(
    bool IsGated,
    bool IsUnlocked,
    string? MembershipStatus,
    string? BlockReason);

/// <summary>
/// Shared helper evaluating clinic membership gating across directory queries, live capabilities,
/// slot lookups, and booking draft creation/submission.
/// </summary>
public static class ClinicAccessHelper
{
    public static async Task<ClinicAccessEvaluation> EvaluateAccessAsync(
        Clinic clinic,
        Guid? patientId,
        IClinicMembershipRepository? membershipRepository,
        IOrganizationMembershipRepository? orgMembershipRepository,
        CancellationToken ct = default)
    {
        if (!clinic.IsGated)
        {
            string? openStatus = null;
            if (patientId.HasValue && patientId.Value != Guid.Empty && membershipRepository is not null)
            {
                var m = await membershipRepository.GetByPatientAndClinicAsync(patientId.Value, clinic.Id, ct);
                openStatus = m?.Status.ToString();
            }

            return new ClinicAccessEvaluation(
                IsGated: false,
                IsUnlocked: true,
                MembershipStatus: openStatus,
                BlockReason: null);
        }

        string? membershipStatus = null;
        var isUnlocked = false;

        if (patientId.HasValue && patientId.Value != Guid.Empty)
        {
            if (membershipRepository is not null)
            {
                var membership = await membershipRepository.GetByPatientAndClinicAsync(patientId.Value, clinic.Id, ct);
                membershipStatus = membership?.Status.ToString();
                if (membership is { Status: ClinicMembershipStatus.Active or ClinicMembershipStatus.Pending })
                {
                    isUnlocked = true;
                }
            }

            if (!isUnlocked && orgMembershipRepository is not null)
            {
                var linkedOrgIds = clinic.OrganizationLinks
                    .Where(l => l.IsActive)
                    .Select(l => l.OrganizationId)
                    .ToHashSet();

                if (linkedOrgIds.Count > 0)
                {
                    var orgMemberships = await orgMembershipRepository.GetByPatientAsync(patientId.Value, ct);
                    if (orgMemberships.Any(m =>
                            m.Status == ClinicMembershipStatus.Active &&
                            linkedOrgIds.Contains(m.OrganizationId)))
                    {
                        isUnlocked = true;
                    }
                }
            }
        }

        if (isUnlocked)
        {
            return new ClinicAccessEvaluation(
                IsGated: true,
                IsUnlocked: true,
                MembershipStatus: membershipStatus,
                BlockReason: null);
        }

        var blockReason = membershipStatus switch
        {
            nameof(ClinicMembershipStatus.Pending) =>
                $"Your membership request at {clinic.Name} is still pending approval. You cannot view schedules or book appointments until an administrator approves your membership.",
            nameof(ClinicMembershipStatus.Rejected) =>
                $"Your membership request at {clinic.Name} was declined. Please contact the clinic or enter a valid join code to unlock scheduling.",
            _ =>
                $"{clinic.Name} is a members-only clinic. Please join this clinic (with a clinic join code or through a linked organization) before viewing schedules or booking an appointment."
        };

        return new ClinicAccessEvaluation(
            IsGated: true,
            IsUnlocked: false,
            MembershipStatus: membershipStatus,
            BlockReason: blockReason);
    }

    public static Guid ResolveClinicProviderId(Clinic clinic, Guid requestedProviderId)
    {
        if (requestedProviderId == Guid.Empty)
        {
            return requestedProviderId;
        }

        var matched = clinic.HealthcareProviders.FirstOrDefault(p => p.Id == requestedProviderId)
            ?? clinic.HealthcareProviders.FirstOrDefault(p => p.PractitionerId == requestedProviderId);
        return matched?.Id ?? requestedProviderId;
    }

    public static bool IsClinicEffectivelyOnline(Clinic clinic, DateTime utcNow)
    {
        if (!clinic.IsClinicOnline || string.IsNullOrWhiteSpace(clinic.TenantId))
        {
            return false;
        }

        if (string.Equals(clinic.DeploymentMode, "OnPremise", StringComparison.OrdinalIgnoreCase))
        {
            return clinic.LastHeartbeatAtUtc.HasValue &&
                   (utcNow - clinic.LastHeartbeatAtUtc.Value) <= TimeSpan.FromMinutes(45);
        }

        return true;
    }
}
