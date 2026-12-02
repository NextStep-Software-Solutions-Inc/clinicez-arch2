using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Configuration;

namespace ClinicEz.Comms.Infrastructure.Services;

/// <summary>
/// Master secret key ring for encrypting clinic messaging attachments at rest.
/// Shares the exact same configuration keys (<c>ClinicEncryption:MasterSecret</c> and
/// <c>ClinicEncryption:PreviousMasterSecrets</c>), minimum secret length, and 8-char SHA-256 key IDs
/// as <c>ClinicEncryptionKeyRing</c> in <c>clinic-api</c>.
///
/// There is deliberately no compiled-in fallback secret: the service refuses to start unless a valid
/// master secret of at least <see cref="MinSecretLength"/> characters is configured.
/// </summary>
public sealed class CommsEncryptionKeyRing
{
    public const string MasterSecretKey = "ClinicEncryption:MasterSecret";
    public const string PreviousMasterSecretsKey = "ClinicEncryption:PreviousMasterSecrets";
    public const string LegacyStorageMasterSecretKey = "Storage:MasterSecret";
    public const string LegacyStoragePreviousMasterSecretsKey = "Storage:PreviousMasterSecrets";
    public const string LegacyCellMasterSecretKey = "CellMasterSecret";
    public const string LegacyStaticKeyId = "cmk-v1";
    public const int MinSecretLength = 32;

    private readonly IReadOnlyList<Entry> _entries;

    private CommsEncryptionKeyRing(IReadOnlyList<Entry> entries)
    {
        _entries = entries;
    }

    /// <summary>The active key used to wrap newly encrypted clinic messaging attachments and staged chunks.</summary>
    public (string KeyId, byte[] Secret) Current => (_entries[0].KeyId, _entries[0].Secret);

    /// <summary>
    /// Every key that may decrypt a wrapped DEK. Matches the exact <paramref name="keyId"/> when a modern
    /// key ID is stored, or tries every configured secret for legacy envelopes carrying no key ID or <c>cmk-v1</c>.
    /// </summary>
    public IEnumerable<byte[]> CandidatesFor(string? keyId) =>
        string.IsNullOrWhiteSpace(keyId) || string.Equals(keyId.Trim(), LegacyStaticKeyId, StringComparison.OrdinalIgnoreCase)
            ? _entries.Select(e => e.Secret)
            : _entries.Where(e => string.Equals(e.KeyId, keyId.Trim(), StringComparison.OrdinalIgnoreCase)).Select(e => e.Secret);

    /// <summary>Reads the key ring from configuration; throws when no valid master secret is configured.</summary>
    public static CommsEncryptionKeyRing FromConfiguration(IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);

        var current = FirstNonEmpty(
            configuration[MasterSecretKey],
            configuration[LegacyStorageMasterSecretKey],
            configuration[LegacyCellMasterSecretKey]);

        if (string.IsNullOrWhiteSpace(current))
        {
            throw new InvalidOperationException(
                $"'{MasterSecretKey}' is not configured. Set the ClinicEncryption__MasterSecret environment variable " +
                $"to the shared clinic encryption master secret (at least {MinSecretLength} characters).");
        }

        var secrets = new List<string> { current };

        // If ClinicEncryption:MasterSecret is primary and a distinct Storage:MasterSecret is also present, keep it decryptable.
        var storageFallback = configuration[LegacyStorageMasterSecretKey];
        if (!string.IsNullOrWhiteSpace(storageFallback) && !string.Equals(storageFallback, current, StringComparison.Ordinal))
        {
            secrets.Add(storageFallback);
        }

        secrets.AddRange(configuration.GetSection(PreviousMasterSecretsKey).GetChildren()
            .Select(c => c.Value)
            .Where(v => !string.IsNullOrWhiteSpace(v))!);

        secrets.AddRange(configuration.GetSection(LegacyStoragePreviousMasterSecretsKey).GetChildren()
            .Select(c => c.Value)
            .Where(v => !string.IsNullOrWhiteSpace(v))!);

        return BuildRing(secrets);
    }

    /// <summary>Creates a key ring from explicit secret string(s), enforcing the minimum length invariant.</summary>
    public static CommsEncryptionKeyRing FromSecret(string masterSecret, params string[] previousSecrets)
    {
        if (string.IsNullOrWhiteSpace(masterSecret))
        {
            throw new InvalidOperationException(
                $"Encryption master secret cannot be empty and must be at least {MinSecretLength} characters.");
        }

        var secrets = new List<string> { masterSecret };
        if (previousSecrets != null)
        {
            secrets.AddRange(previousSecrets.Where(s => !string.IsNullOrWhiteSpace(s)));
        }

        return BuildRing(secrets);
    }

    /// <summary>
    /// Creates an ephemeral in-memory key ring strictly for offline bundle signature/session-key verification
    /// in <c>ClinicEz.Comms.MigrationTool verify</c>, which never reads or writes cell storage.
    /// </summary>
    internal static CommsEncryptionKeyRing CreateEphemeralForBundleVerification()
    {
        var ephemeralBytes = RandomNumberGenerator.GetBytes(32);
        var keyId = Convert.ToHexString(SHA256.HashData(ephemeralBytes), 0, 4).ToLowerInvariant();
        return new CommsEncryptionKeyRing([new Entry(keyId, ephemeralBytes)]);
    }

    private static CommsEncryptionKeyRing BuildRing(IEnumerable<string> secrets)
    {
        var distinct = secrets.Distinct(StringComparer.Ordinal).ToList();
        if (distinct.Count == 0 || distinct.Any(s => s.Length < MinSecretLength))
        {
            throw new InvalidOperationException(
                $"Every clinic encryption secret ('{MasterSecretKey}' and '{PreviousMasterSecretsKey}') must be at least {MinSecretLength} characters.");
        }

        var entries = distinct.Select(s =>
        {
            var bytes = Encoding.UTF8.GetBytes(s);
            var keyId = Convert.ToHexString(SHA256.HashData(bytes), 0, 4).ToLowerInvariant();
            return new Entry(keyId, bytes);
        }).ToList();

        return new CommsEncryptionKeyRing(entries);
    }

    private static string? FirstNonEmpty(params string?[] candidates) =>
        candidates.FirstOrDefault(v => !string.IsNullOrWhiteSpace(v));

    private sealed record Entry(string KeyId, byte[] Secret);
}
