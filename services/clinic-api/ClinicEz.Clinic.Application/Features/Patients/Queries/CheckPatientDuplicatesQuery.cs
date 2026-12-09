using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Patients.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Workspace;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Patients.Queries;

public sealed record CheckPatientDuplicatesQuery(
    string? PhilHealthNumber = null,
    string? ContactNumber = null,
    string? FirstName = null,
    string? LastName = null,
    DateOnly? DateOfBirth = null,
    Guid? ExcludePatientId = null
) : IRequest<DuplicatePatientCheckResultDto>;

public sealed class CheckPatientDuplicatesQueryHandler : IRequestHandler<CheckPatientDuplicatesQuery, DuplicatePatientCheckResultDto>
{
    private readonly IRepository<Patient> _patientRepo;
    private readonly IRepository<QueueItem>? _queueRepo;
    private readonly IWorkspaceProfileProvider? _workspaceProfiles;
    private readonly IRepository<FacilitySettings>? _settingsRepo;
    private readonly IClinicContext? _clinicContext;

    public CheckPatientDuplicatesQueryHandler(
        IRepository<Patient> patientRepo,
        IRepository<QueueItem>? queueRepo = null,
        IWorkspaceProfileProvider? workspaceProfiles = null,
        IRepository<FacilitySettings>? settingsRepo = null,
        IClinicContext? clinicContext = null)
    {
        _patientRepo = patientRepo;
        _queueRepo = queueRepo;
        _workspaceProfiles = workspaceProfiles;
        _settingsRepo = settingsRepo;
        _clinicContext = clinicContext;
    }

    public async Task<DuplicatePatientCheckResultDto> Handle(CheckPatientDuplicatesQuery request, CancellationToken ct)
    {
        var rawPin = request.PhilHealthNumber?.Trim();
        var digitsPin = !string.IsNullOrWhiteSpace(rawPin) ? FuzzyMatcher.NormalizePhilHealthPin(rawPin) : null;
        var contact = request.ContactNumber?.Trim();
        var normContact = !string.IsNullOrWhiteSpace(contact) ? FuzzyMatcher.NormalizePhone(contact) : null;
        var firstName = request.FirstName?.Trim();
        var lastName = request.LastName?.Trim();
        var dob = request.DateOfBirth;

        bool hasPin = !string.IsNullOrWhiteSpace(rawPin);
        bool hasContact = !string.IsNullOrWhiteSpace(contact);
        bool hasDob = dob.HasValue;
        bool hasName = !string.IsNullOrWhiteSpace(firstName) && !string.IsNullOrWhiteSpace(lastName);
        bool hasNameDob = hasName && hasDob;

        if (!hasPin && !hasContact && !hasNameDob)
        {
            return new DuplicatePatientCheckResultDto(false, Array.Empty<DuplicateMatchDto>());
        }

        // Query active clinic patients (multi-tenant query filter applied automatically)
        var query = _patientRepo.Query().AsNoTracking().Where(p => !p.IsArchived);
        if (request.ExcludePatientId.HasValue && request.ExcludePatientId.Value != Guid.Empty)
        {
            var excludeId = request.ExcludePatientId.Value;
            query = query.Where(p => p.Id != excludeId);
        }

        // Filter candidates matching any dimension to bound memory footprint
        var candidates = await query
            .Where(p =>
                (hasPin && p.PhilHealthNumber != null && (p.PhilHealthNumber == rawPin || (digitsPin != null && p.PhilHealthNumber.Replace("-", "").Trim() == digitsPin))) ||
                (hasContact && p.ContactNumber != null && (
                    p.ContactNumber == contact ||
                    (normContact != null && (
                        p.ContactNumber.Replace("-", "").Replace(" ", "").Replace("(", "").Replace(")", "").Replace("+", "").Contains(normContact) ||
                        normContact.Contains(p.ContactNumber.Replace("-", "").Replace(" ", "").Replace("(", "").Replace(")", "").Replace("+", "")))))) ||
                (hasNameDob && p.DateOfBirth == dob!.Value))
            .Take(200)
            .ToListAsync(ct);

        if (candidates.Count == 0)
        {
            return new DuplicatePatientCheckResultDto(false, Array.Empty<DuplicateMatchDto>());
        }

        var matchesMap = new Dictionary<Guid, (Patient Patient, List<string> Reasons, double MaxScore, string Confidence)>();

        foreach (var p in candidates)
        {
            var reasons = new List<string>();
            double maxScore = 0.0;

            // 1. PIN Match (Exact 12-digit or string match)
            if (hasPin && !string.IsNullOrWhiteSpace(p.PhilHealthNumber))
            {
                var patientPinRaw = p.PhilHealthNumber.Trim();
                var patientPinDigits = FuzzyMatcher.NormalizePhilHealthPin(patientPinRaw);
                if (patientPinRaw.Equals(rawPin, StringComparison.OrdinalIgnoreCase) ||
                    (!string.IsNullOrEmpty(digitsPin) && patientPinDigits == digitsPin))
                {
                    reasons.Add("PhilHealth Identification Number (PIN) match");
                    maxScore = Math.Max(maxScore, 1.00);
                }
            }

            // 2. Contact Number Match (Exact or normalized phone match)
            if (hasContact && !string.IsNullOrWhiteSpace(p.ContactNumber))
            {
                var candidateNormPhone = FuzzyMatcher.NormalizePhone(p.ContactNumber);
                bool isExactPhone = p.ContactNumber.Trim().Equals(contact, StringComparison.OrdinalIgnoreCase);
                bool isNormPhoneMatch = !string.IsNullOrEmpty(normContact) &&
                                        !string.IsNullOrEmpty(candidateNormPhone) &&
                                        candidateNormPhone == normContact;

                if (isExactPhone || isNormPhoneMatch)
                {
                    reasons.Add("Contact Number match");
                    maxScore = Math.Max(maxScore, 0.95);
                }
            }

            // 3. Name & Date of Birth Match (Exact, Fuzzy Levenshtein, Phonetic Soundex)
            if (hasNameDob && p.DateOfBirth == dob!.Value)
            {
                bool isExactName = p.FirstName.Trim().Equals(firstName, StringComparison.OrdinalIgnoreCase) &&
                                   p.LastName.Trim().Equals(lastName, StringComparison.OrdinalIgnoreCase);

                if (isExactName)
                {
                    reasons.Add("Full Name and Date of Birth match");
                    maxScore = Math.Max(maxScore, 1.00);
                }
                else
                {
                    // Fuzzy Levenshtein evaluation
                    double simFirst = FuzzyMatcher.CalculateSimilarity(p.FirstName, firstName);
                    double simLast = FuzzyMatcher.CalculateSimilarity(p.LastName, lastName);
                    int distFirst = FuzzyMatcher.LevenshteinDistance(p.FirstName, firstName);
                    int distLast = FuzzyMatcher.LevenshteinDistance(p.LastName, lastName);

                    string cleanFullP = $"{p.FirstName} {p.LastName}";
                    string cleanFullQ = $"{firstName} {lastName}";
                    double simFull = FuzzyMatcher.CalculateSimilarity(cleanFullP, cleanFullQ);
                    double maxSim = Math.Max(simFull, (simFirst + simLast) / 2.0);

                    bool isLevenshteinMatch = (distFirst <= 2 && distLast <= 2) || maxSim >= 0.80;

                    if (isLevenshteinMatch)
                    {
                        int matchPercentage = (int)Math.Round(maxSim * 100);
                        reasons.Add($"Matching Date of Birth with similar name ('{p.FirstName} {p.LastName}', {matchPercentage}% match)");
                        double fuzzyScore = Math.Round(0.80 + (maxSim * 0.15), 2);
                        maxScore = Math.Max(maxScore, fuzzyScore);
                    }

                    // Soundex Phonetic evaluation (only add separate reason if Levenshtein didn't already match)
                    string soundexFirstP = FuzzyMatcher.ToSoundex(p.FirstName);
                    string soundexFirstQ = FuzzyMatcher.ToSoundex(firstName);
                    string soundexLastP = FuzzyMatcher.ToSoundex(p.LastName);
                    string soundexLastQ = FuzzyMatcher.ToSoundex(lastName);

                    if (soundexLastP == soundexLastQ && (soundexFirstP == soundexFirstQ || simFirst >= 0.70))
                    {
                        if (!isLevenshteinMatch && !reasons.Any(r => r.Contains("similar-sounding", StringComparison.OrdinalIgnoreCase)))
                        {
                            reasons.Add("Similar-sounding name and same date of birth");
                        }
                        maxScore = Math.Max(maxScore, 0.88);
                    }
                }
            }

            if (reasons.Count > 0)
            {
                // Multi-factor boost: if multiple distinct criteria match, boost confidence to 1.0
                if (reasons.Count > 1)
                {
                    maxScore = Math.Min(1.00, Math.Max(maxScore, 0.98));
                }

                string confidence = maxScore >= 0.85 ? "High" : maxScore >= 0.70 ? "Medium" : "Low";

                if (!matchesMap.TryGetValue(p.Id, out var existing))
                {
                    matchesMap[p.Id] = (p, reasons, maxScore, confidence);
                }
                else
                {
                    existing.Reasons.AddRange(reasons.Except(existing.Reasons));
                    var updatedScore = Math.Max(existing.MaxScore, maxScore);
                    var updatedConfidence = updatedScore >= 0.85 ? "High" : updatedScore >= 0.70 ? "Medium" : "Low";
                    matchesMap[p.Id] = (existing.Patient, existing.Reasons, updatedScore, updatedConfidence);
                }
            }
        }

        Dictionary<Guid, (string QueueNumber, QueueStatus Status)>? activeTicketMap = null;
        if (_queueRepo != null && matchesMap.Count > 0)
        {
            var today = await ClinicTimeZoneResolver.ResolveTodayAsync(
                _workspaceProfiles,
                _clinicContext?.TenantId,
                ct,
                _settingsRepo);

            var matchedPatients = matchesMap.Values.Select(entry => entry.Patient).ToList();
            activeTicketMap = await ActiveQueueTicketHelper.FindActiveTicketsByPatientAsync(
                _queueRepo.Query(),
                _patientRepo.Query(),
                _clinicContext?.ClinicId,
                today,
                matchedPatients,
                ct);
        }

        var resultMatches = matchesMap.Values
            .Select(entry =>
            {
                var p = entry.Patient;
                var middleInitial = !string.IsNullOrWhiteSpace(p.MiddleName) ? $" {p.MiddleName[0]}." : "";
                var suffix = !string.IsNullOrWhiteSpace(p.Suffix) ? $" {p.Suffix}" : "";
                var fullName = $"{p.LastName}, {p.FirstName}{middleInitial}{suffix}";
                string? activeQueueTicket = null;
                string? activeQueueStatus = null;
                if (activeTicketMap != null && activeTicketMap.TryGetValue(p.Id, out var ticketInfo))
                {
                    activeQueueTicket = ticketInfo.QueueNumber;
                    activeQueueStatus = ticketInfo.Status.ToString();
                }

                return new DuplicateMatchDto(
                    p.Id,
                    p.PatientCode,
                    fullName,
                    p.DateOfBirth,
                    p.ContactNumber,
                    p.PhilHealthNumber,
                    string.Join(" • ", entry.Reasons),
                    entry.MaxScore,
                    entry.Confidence,
                    activeQueueTicket,
                    activeQueueStatus
                );
            })
            .OrderByDescending(m => m.SimilarityScore ?? 0)
            .ThenBy(m => m.FullName)
            .ToList();

        return new DuplicatePatientCheckResultDto(resultMatches.Count > 0, resultMatches);
    }
}
