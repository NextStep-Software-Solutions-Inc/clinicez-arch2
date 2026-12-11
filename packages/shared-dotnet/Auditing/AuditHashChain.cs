using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace ClinicEz.Shared.Auditing;

public sealed record AuditChainViolation(
    Guid EntryId,
    long? SequenceNumber,
    string ViolationType,
    string Detail);

public sealed record AuditChainVerificationResult(
    bool IsValid,
    int CheckedCount,
    int UnchainedLegacyCount,
    long? FirstSequenceNumber,
    long? LastSequenceNumber,
    IReadOnlyList<AuditChainViolation> Violations);

/// <summary>
/// Per-facility SHA-256 hash-chain generator and tamper-detection verifier for append-only audit logs.
/// </summary>
public static class AuditHashChain
{
    public const string GenesisHash = "0000000000000000000000000000000000000000000000000000000000000000";

    public static string ComputeEntryHash(IAuditChainEntry entry)
    {
        ArgumentNullException.ThrowIfNull(entry);

        var timestampUtc = entry.Timestamp.Kind == DateTimeKind.Utc
            ? entry.Timestamp
            : DateTime.SpecifyKind(entry.Timestamp, DateTimeKind.Utc);

        var canonical = string.Join(
            "|",
            entry.SequenceNumber?.ToString(CultureInfo.InvariantCulture) ?? string.Empty,
            entry.PreviousHash ?? string.Empty,
            entry.Id.ToString("D", CultureInfo.InvariantCulture),
            entry.TenantId ?? string.Empty,
            entry.FacilityId.ToString("D", CultureInfo.InvariantCulture),
            timestampUtc.ToString("O", CultureInfo.InvariantCulture),
            entry.Category ?? string.Empty,
            entry.Severity ?? string.Empty,
            entry.Action ?? string.Empty,
            entry.ActorId?.ToString("D", CultureInfo.InvariantCulture) ?? string.Empty,
            entry.ActorName ?? string.Empty,
            entry.ActorRole ?? string.Empty,
            entry.TargetEntityType ?? string.Empty,
            entry.TargetEntityId ?? string.Empty,
            entry.Outcome ?? string.Empty,
            entry.Description ?? string.Empty,
            entry.MetadataJson ?? "{}");

        var bytes = Encoding.UTF8.GetBytes(canonical);
        var hash = SHA256.HashData(bytes);
        return Convert.ToHexStringLower(hash);
    }

    public static string ComputePayloadSha256(byte[] bytes)
    {
        ArgumentNullException.ThrowIfNull(bytes);
        var hash = SHA256.HashData(bytes);
        return Convert.ToHexStringLower(hash);
    }

    public static AuditChainVerificationResult VerifyChain(IEnumerable<IAuditChainEntry> entries)
    {
        ArgumentNullException.ThrowIfNull(entries);

        var all = entries.ToList();
        var unchainedCount = 0;
        var chained = new List<IAuditChainEntry>();

        foreach (var entry in all)
        {
            if (!entry.SequenceNumber.HasValue || string.IsNullOrWhiteSpace(entry.EntryHash))
            {
                unchainedCount++;
            }
            else
            {
                chained.Add(entry);
            }
        }

        if (chained.Count == 0)
        {
            return new AuditChainVerificationResult(
                IsValid: true,
                CheckedCount: 0,
                UnchainedLegacyCount: unchainedCount,
                FirstSequenceNumber: null,
                LastSequenceNumber: null,
                Violations: Array.Empty<AuditChainViolation>());
        }

        chained.Sort((a, b) =>
        {
            var seqCmp = Nullable.Compare(a.SequenceNumber, b.SequenceNumber);
            if (seqCmp != 0) return seqCmp;
            var tsCmp = DateTime.Compare(a.Timestamp, b.Timestamp);
            return tsCmp != 0 ? tsCmp : a.Id.CompareTo(b.Id);
        });

        var violations = new List<AuditChainViolation>();
        long? expectedSeq = null;
        string? expectedPrevHash = null;

        for (var i = 0; i < chained.Count; i++)
        {
            var entry = chained[i];
            var seq = entry.SequenceNumber!.Value;

            if (i == 0)
            {
                if (seq == 1 && !string.Equals(entry.PreviousHash, GenesisHash, StringComparison.Ordinal))
                {
                    violations.Add(new AuditChainViolation(
                        entry.Id,
                        seq,
                        "GENESIS_HASH_MISMATCH",
                        $"Sequence 1 entry expected PreviousHash '{GenesisHash}' but found '{entry.PreviousHash ?? "<null>"}'."));
                }
            }
            else
            {
                if (seq != expectedSeq)
                {
                    violations.Add(new AuditChainViolation(
                        entry.Id,
                        seq,
                        "SEQUENCE_GAP",
                        $"Expected sequence {expectedSeq} after previous entry, but found {seq}."));
                }

                if (!string.Equals(entry.PreviousHash, expectedPrevHash, StringComparison.Ordinal))
                {
                    violations.Add(new AuditChainViolation(
                        entry.Id,
                        seq,
                        "PREVIOUS_HASH_MISMATCH",
                        $"Entry PreviousHash '{entry.PreviousHash ?? "<null>"}' does not match prior EntryHash '{expectedPrevHash ?? "<null>"}'."));
                }
            }

            var recomputed = ComputeEntryHash(entry);
            if (!string.Equals(recomputed, entry.EntryHash, StringComparison.Ordinal))
            {
                violations.Add(new AuditChainViolation(
                    entry.Id,
                    seq,
                    "ENTRY_HASH_MISMATCH",
                    $"Stored EntryHash '{entry.EntryHash}' does not match recomputed hash '{recomputed}'."));
            }

            expectedSeq = seq + 1;
            expectedPrevHash = entry.EntryHash;
        }

        return new AuditChainVerificationResult(
            IsValid: violations.Count == 0,
            CheckedCount: chained.Count,
            UnchainedLegacyCount: unchainedCount,
            FirstSequenceNumber: chained[0].SequenceNumber,
            LastSequenceNumber: chained[^1].SequenceNumber,
            Violations: violations);
    }
}
