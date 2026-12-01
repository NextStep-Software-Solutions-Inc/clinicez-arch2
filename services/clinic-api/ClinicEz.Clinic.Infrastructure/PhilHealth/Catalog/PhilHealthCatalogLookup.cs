using System.Collections.Concurrent;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace ClinicEz.Clinic.Infrastructure.PhilHealth.Catalog;

/// <summary>Cache that must be told when a library changed.</summary>
public interface IPhilHealthCatalogCache
{
    void Invalidate(string library);
}

/// <summary>
/// In-memory snapshot of the catalog, loaded lazily per library from the database (or fixed from files for tests) and
/// dropped whenever an import changes that library.
/// </summary>
public sealed class PhilHealthCatalogLookup : IPhilHealthCatalogLookup, IPhilHealthCatalogCache
{
    private sealed class Snapshot
    {
        public required IReadOnlyList<PhilHealthCatalogRecord> Records { get; init; }
        public required Dictionary<string, PhilHealthCatalogRecord> ByCode { get; init; }
        public required Dictionary<string, PhilHealthCatalogRecord> ByDescription { get; init; }
        public required string[] LowerDescriptions { get; init; }
    }

    private readonly IServiceScopeFactory? _scopes;
    private readonly IReadOnlyDictionary<string, IReadOnlyList<PhilHealthCatalogRecord>>? _fixed;
    private readonly ConcurrentDictionary<string, Lazy<Snapshot>> _snapshots = new(StringComparer.Ordinal);

    public PhilHealthCatalogLookup(IServiceScopeFactory scopes) => _scopes = scopes;

    private PhilHealthCatalogLookup(IReadOnlyDictionary<string, IReadOnlyList<PhilHealthCatalogRecord>> fixedData) => _fixed = fixedData;

    /// <summary>A lookup over the given files (used by tests and tools; not backed by the database).</summary>
    public static PhilHealthCatalogLookup FromFiles(IEnumerable<PhilHealthCatalogFile> files) =>
        new(files.ToDictionary(
            f => f.Library,
            f => (IReadOnlyList<PhilHealthCatalogRecord>)f.Items
                .Select(i => new PhilHealthCatalogRecord(f.Library, i.Code, i.Description, i.IsActive, i.Attributes))
                .ToList()));

    /// <summary>A lookup over the bundled PhilHealth Catalog seed.</summary>
    public static PhilHealthCatalogLookup FromBundledSeed() => FromFiles(PhilHealthCatalogEmbeddedSeed.ReadAll());

    public void Invalidate(string library) => _snapshots.TryRemove(library, out _);

    public IReadOnlyList<PhilHealthCatalogRecord> List(string library) => Get(library).Records;


    public PhilHealthCatalogRecord? Find(string library, string code) =>
        string.IsNullOrWhiteSpace(code) ? null : Get(library).ByCode.GetValueOrDefault(code.Trim());

    public PhilHealthCatalogRecord? FindByDescription(string library, string description) =>
        string.IsNullOrWhiteSpace(description) ? null : Get(library).ByDescription.GetValueOrDefault(description.Trim().ToLowerInvariant());

    public IReadOnlyList<PhilHealthCatalogRecord> Search(string library, IReadOnlyCollection<string> tokens, int limit = 20)
    {
        var wanted = tokens.Where(t => !string.IsNullOrWhiteSpace(t)).Select(t => t.Trim().ToLowerInvariant()).ToArray();
        if (wanted.Length == 0) return [];

        var snapshot = Get(library);
        var matches = new List<PhilHealthCatalogRecord>();
        for (var i = 0; i < snapshot.Records.Count; i++)
        {
            var record = snapshot.Records[i];
            if (!record.IsActive) continue;
            var description = snapshot.LowerDescriptions[i];
            if (wanted.All(description.Contains)) matches.Add(record);
        }

        return matches
            .OrderBy(r => r.Description.Length)
            .ThenBy(r => r.Code, StringComparer.Ordinal)
            .Take(Math.Max(1, limit))
            .ToList();
    }

    public IReadOnlyList<PhilHealthCatalogRecord> SearchByCodeOrDescription(string library, string query, int limit = 20)
    {
        if (string.IsNullOrWhiteSpace(query)) return [];

        var needle = query.Trim();
        var lowerNeedle = needle.ToLowerInvariant();
        var words = lowerNeedle.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        var snapshot = Get(library);

        var byCode = new Dictionary<string, RankedCatalogCandidate>(StringComparer.Ordinal);
        for (var i = 0; i < snapshot.Records.Count; i++)
        {
            var record = snapshot.Records[i];
            if (!record.IsActive) continue;

            var codeMatch = record.Code.StartsWith(needle, StringComparison.OrdinalIgnoreCase);
            var lowerDescription = snapshot.LowerDescriptions[i];
            var descMatch = words.All(lowerDescription.Contains);
            if (!codeMatch && !descMatch) continue;

            var wordBoundaryMatch = descMatch && words.All(w => ContainsWholeWord(lowerDescription, w));
            var tier = ComputeDescriptionPreferenceTier(record.Description, lowerDescription, lowerNeedle, descMatch, wordBoundaryMatch);
            var candidate = new RankedCatalogCandidate(record, codeMatch, descMatch, wordBoundaryMatch, tier);

            if (!byCode.TryGetValue(record.Code, out var existing) || IsBetterCandidateForCode(candidate, existing))
            {
                byCode[record.Code] = candidate;
            }
        }

        return byCode.Values
            .OrderByDescending(v => v.CodeMatch)
            .ThenByDescending(v => !v.CodeMatch && v.WordBoundaryMatch)
            .ThenBy(v => v.CodeMatch ? v.Record.Code.Length : v.Record.Description.Length)
            .ThenBy(v => v.Record.Code, StringComparer.Ordinal)
            .Take(Math.Max(1, limit))
            .Select(v => v.Record)
            .ToList();
    }

    private readonly record struct RankedCatalogCandidate(
        PhilHealthCatalogRecord Record,
        bool CodeMatch,
        bool DescMatch,
        bool WordBoundaryMatch,
        int Tier);

    private static bool IsBetterCandidateForCode(RankedCatalogCandidate candidate, RankedCatalogCandidate existing)
    {
        if (candidate.CodeMatch != existing.CodeMatch) return candidate.CodeMatch;
        if (candidate.DescMatch != existing.DescMatch) return candidate.DescMatch;
        if (candidate.Tier != existing.Tier) return candidate.Tier < existing.Tier;
        if (candidate.Record.Description.Length != existing.Record.Description.Length)
            return candidate.Record.Description.Length < existing.Record.Description.Length;
        return string.CompareOrdinal(candidate.Record.Description, existing.Record.Description) < 0;
    }

    private static int ComputeDescriptionPreferenceTier(
        string description,
        string lowerDescription,
        string lowerNeedle,
        bool descMatch,
        bool wordBoundaryMatch)
    {
        var malformed = IsMalformedOrAliasDumpDescription(description);
        if (descMatch)
        {
            if (!malformed && string.Equals(lowerDescription, lowerNeedle, StringComparison.Ordinal)) return 0;
            if (!malformed && lowerDescription.StartsWith(lowerNeedle, StringComparison.Ordinal)) return 1;
            if (!malformed && wordBoundaryMatch) return 2;
            return malformed ? 4 : 3;
        }

        // Code-prefix deduplication: avoid malformed alias dumps and overly curt 1-word sub-conditions
        // (e.g., "Urosepsis" < 12 chars) when a clean primary clinical title (12..45 chars) exists.
        if (malformed) return 3;
        if (description.Length >= 12 && description.Length <= 45) return 0;
        return description.Length > 45 ? 1 : 2;
    }

    private static bool IsMalformedOrAliasDumpDescription(string description)
    {
        var depth = 0;
        var letterCount = 0;
        var allUpperLetters = true;
        var hasParen = false;

        for (var i = 0; i < description.Length; i++)
        {
            var ch = description[i];
            if (ch == '(')
            {
                hasParen = true;
                depth++;
                if (i > 0 && char.IsLetterOrDigit(description[i - 1]))
                {
                    return true;
                }
            }
            else if (ch == ')')
            {
                depth--;
                if (depth < 0)
                {
                    return true;
                }
            }
            else if (char.IsLetter(ch))
            {
                letterCount++;
                if (!char.IsUpper(ch))
                {
                    allUpperLetters = false;
                }
            }
        }

        if (depth != 0) return true;
        if (hasParen && letterCount >= 15 && allUpperLetters) return true;
        return false;
    }

    private static bool ContainsWholeWord(string text, string word)
    {
        if (word.Length == 0) return false;
        var searchStart = 0;
        while (searchStart <= text.Length - word.Length)
        {
            var pos = text.IndexOf(word, searchStart, StringComparison.Ordinal);
            if (pos < 0) return false;

            var beforeOk = pos == 0 || !char.IsLetterOrDigit(text[pos - 1]);
            var afterIndex = pos + word.Length;
            var afterOk = afterIndex == text.Length || !char.IsLetterOrDigit(text[afterIndex]);
            if (beforeOk && afterOk) return true;

            searchStart = pos + 1;
        }
        return false;
    }

    private Snapshot Get(string library) =>
        _snapshots.GetOrAdd(library, key => new Lazy<Snapshot>(() => Load(key), LazyThreadSafetyMode.ExecutionAndPublication)).Value;

    private Snapshot Load(string library)
    {
        IReadOnlyList<PhilHealthCatalogRecord> records;
        if (_fixed is not null)
        {
            records = _fixed.GetValueOrDefault(library) ?? [];
        }
        else
        {
            using var scope = _scopes!.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            records = db.PhilHealthCatalogItems
                .AsNoTracking()
                .Where(i => i.Library == library)
                .OrderBy(i => i.CreatedAt)
                .ThenBy(i => i.Code)
                .AsEnumerable()
                .Select(i => new PhilHealthCatalogRecord(library, i.Code, i.Description, i.IsActive, PhilHealthCatalogKeys.ParseAttributes(i.AttributesJson)))
                .ToList();
        }

        var byCode = new Dictionary<string, PhilHealthCatalogRecord>(StringComparer.Ordinal);
        var byDescription = new Dictionary<string, PhilHealthCatalogRecord>(StringComparer.Ordinal);
        foreach (var record in records)
        {
            byCode.TryAdd(record.Code, record);
            if (record.IsActive) byDescription.TryAdd(record.Description.Trim().ToLowerInvariant(), record);
        }

        return new Snapshot
        {
            Records = records,
            ByCode = byCode,
            ByDescription = byDescription,
            LowerDescriptions = records.Select(r => r.Description.ToLowerInvariant()).ToArray(),
        };
    }
}
