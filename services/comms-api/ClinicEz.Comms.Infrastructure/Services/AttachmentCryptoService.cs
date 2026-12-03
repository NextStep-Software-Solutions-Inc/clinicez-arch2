using System;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Interfaces;
using Microsoft.Extensions.Configuration;

namespace ClinicEz.Comms.Infrastructure.Services;

/// <summary>
/// Envelope AES-256-GCM encryption service for clinic messaging attachments.
/// Shares the exact same master secret key ring (<c>ClinicEncryption:MasterSecret</c> /
/// <c>ClinicEncryption:PreviousMasterSecrets</c>), HKDF-SHA256 per-tenant + per-clinic CMK derivation,
/// and <see cref="WrappedKeyModel"/> JSON layout as <c>ClinicEncryptionService</c> in <c>clinic-api</c>.
/// </summary>
public class AttachmentCryptoService : IAttachmentCryptoService
{
    private const int DekSizeBytes = 32;
    private const int NonceSizeBytes = 12;
    private const int TagSizeBytes = 16;

    private static readonly JsonSerializerOptions JsonReadOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly CommsEncryptionKeyRing _keyRing;

    public AttachmentCryptoService(CommsEncryptionKeyRing keyRing)
    {
        _keyRing = keyRing ?? throw new ArgumentNullException(nameof(keyRing));
    }

    public static AttachmentCryptoService FromConfiguration(IConfiguration configuration) =>
        new(CommsEncryptionKeyRing.FromConfiguration(configuration));

    public AttachmentCryptoService(string masterSecret)
        : this(CommsEncryptionKeyRing.FromSecret(masterSecret))
    {
    }

    /// <summary>
    /// Creates an instance backed by an ephemeral key strictly for verifying offline migration bundles
    /// via <see cref="DecryptFromBundleAsync"/> without needing a cell master secret.
    /// </summary>
    public static AttachmentCryptoService CreateForBundleVerificationOnly() =>
        new(CommsEncryptionKeyRing.CreateEphemeralForBundleVerification());

    public Task<EncryptedAttachmentResult> EncryptAsync(
        byte[] plaintext,
        string tenantId,
        string facilityId,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(plaintext);
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        ArgumentException.ThrowIfNullOrWhiteSpace(facilityId);

        var plainSha256 = Convert.ToHexString(SHA256.HashData(plaintext)).ToLowerInvariant();
        var dek = RandomNumberGenerator.GetBytes(DekSizeBytes);
        var iv = RandomNumberGenerator.GetBytes(NonceSizeBytes);
        var tag = new byte[TagSizeBytes];
        var ciphertext = new byte[plaintext.Length];

        var (keyId, masterSecret) = _keyRing.Current;
        var cmk = DeriveClinicMasterKey(masterSecret, tenantId, facilityId);
        var wrapIv = RandomNumberGenerator.GetBytes(NonceSizeBytes);
        var wrapTag = new byte[TagSizeBytes];
        var wrappedDek = new byte[dek.Length];

        try
        {
            using (var aesGcm = new AesGcm(dek, TagSizeBytes))
            {
                aesGcm.Encrypt(iv, plaintext, ciphertext, tag);
            }

            using (var wrapGcm = new AesGcm(cmk, TagSizeBytes))
            {
                wrapGcm.Encrypt(wrapIv, dek, wrappedDek, wrapTag);
            }
        }
        finally
        {
            CryptographicOperations.ZeroMemory(dek);
            CryptographicOperations.ZeroMemory(cmk);
        }

        var wrappedModel = new WrappedKeyModel
        {
            Alg = "AES-256-GCM",
            Kid = keyId,
            Iv = Convert.ToBase64String(wrapIv),
            Tag = Convert.ToBase64String(wrapTag),
            CipherText = Convert.ToBase64String(wrappedDek)
        };

        var metadata = new AttachmentCryptoMetadata(
            Algorithm: "AES-256-GCM",
            KeyId: keyId,
            IvBase64: Convert.ToBase64String(iv),
            TagBase64: Convert.ToBase64String(tag),
            WrappedKeyJson: JsonSerializer.Serialize(wrappedModel));

        return Task.FromResult(new EncryptedAttachmentResult(ciphertext, metadata, plainSha256));
    }

    public Task<byte[]> DecryptAsync(
        byte[] ciphertext,
        AttachmentCryptoMetadata metadata,
        string tenantId,
        string facilityId,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(ciphertext);
        ArgumentNullException.ThrowIfNull(metadata);
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        ArgumentException.ThrowIfNullOrWhiteSpace(facilityId);

        if (string.IsNullOrWhiteSpace(metadata.IvBase64) ||
            string.IsNullOrWhiteSpace(metadata.TagBase64) ||
            string.IsNullOrWhiteSpace(metadata.WrappedKeyJson))
        {
            throw new CryptographicException("Encrypted attachment is missing required cryptographic metadata (IV, Tag, or WrappedKeyJson).");
        }

        byte[] iv;
        byte[] tag;
        try
        {
            iv = Convert.FromBase64String(metadata.IvBase64);
            tag = Convert.FromBase64String(metadata.TagBase64);
        }
        catch (FormatException ex)
        {
            throw new CryptographicException("Invalid Base64 IV or Tag in attachment crypto metadata.", ex);
        }

        if (iv.Length != NonceSizeBytes || tag.Length != TagSizeBytes)
        {
            throw new CryptographicException($"Invalid AES-256-GCM IV ({iv.Length}B) or Tag ({tag.Length}B) length.");
        }

        var dek = UnwrapDek(metadata, tenantId, facilityId);
        try
        {
            var plaintext = new byte[ciphertext.Length];
            using var aesGcm = new AesGcm(dek, TagSizeBytes);
            aesGcm.Decrypt(iv, ciphertext, tag, plaintext);
            return Task.FromResult(plaintext);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(dek);
        }
    }

    public Task<byte[]> EncryptForBundleAsync(
        byte[] plaintext,
        byte[] bundleSessionKey,
        out string bundleIvBase64,
        out string bundleTagBase64)
    {
        ArgumentNullException.ThrowIfNull(plaintext);
        ArgumentNullException.ThrowIfNull(bundleSessionKey);

        var iv = RandomNumberGenerator.GetBytes(NonceSizeBytes);
        var tag = new byte[TagSizeBytes];
        var ciphertext = new byte[plaintext.Length];

        using var aesGcm = new AesGcm(bundleSessionKey, TagSizeBytes);
        aesGcm.Encrypt(iv, plaintext, ciphertext, tag);

        bundleIvBase64 = Convert.ToBase64String(iv);
        bundleTagBase64 = Convert.ToBase64String(tag);

        return Task.FromResult(ciphertext);
    }

    public Task<byte[]> DecryptFromBundleAsync(
        byte[] bundleCiphertext,
        byte[] bundleSessionKey,
        string bundleIvBase64,
        string bundleTagBase64)
    {
        ArgumentNullException.ThrowIfNull(bundleCiphertext);
        ArgumentNullException.ThrowIfNull(bundleSessionKey);

        var iv = Convert.FromBase64String(bundleIvBase64);
        var tag = Convert.FromBase64String(bundleTagBase64);
        var plaintext = new byte[bundleCiphertext.Length];

        using var aesGcm = new AesGcm(bundleSessionKey, TagSizeBytes);
        aesGcm.Decrypt(iv, bundleCiphertext, tag, plaintext);

        return Task.FromResult(plaintext);
    }

    private byte[] UnwrapDek(AttachmentCryptoMetadata metadata, string tenantId, string facilityId)
    {
        WrappedKeyModel? model;
        try
        {
            model = JsonSerializer.Deserialize<WrappedKeyModel>(metadata.WrappedKeyJson, JsonReadOptions);
        }
        catch (JsonException ex)
        {
            throw new CryptographicException("Invalid wrapped key JSON format; raw unwrapped keys are forbidden.", ex);
        }

        if (model == null ||
            string.IsNullOrWhiteSpace(model.Iv) ||
            string.IsNullOrWhiteSpace(model.Tag) ||
            string.IsNullOrWhiteSpace(model.CipherText))
        {
            throw new CryptographicException("Wrapped key payload is incomplete or malformed.");
        }

        byte[] wrapIv;
        byte[] wrapTag;
        byte[] wrappedDekBytes;
        try
        {
            wrapIv = Convert.FromBase64String(model.Iv);
            wrapTag = Convert.FromBase64String(model.Tag);
            wrappedDekBytes = Convert.FromBase64String(model.CipherText);
        }
        catch (FormatException ex)
        {
            throw new CryptographicException("Invalid Base64 material inside wrapped key payload.", ex);
        }

        if (wrapIv.Length != NonceSizeBytes || wrapTag.Length != TagSizeBytes || wrappedDekBytes.Length != DekSizeBytes)
        {
            throw new CryptographicException("Wrapped DEK envelope contains invalid nonce, tag, or key length.");
        }

        var effectiveKeyId = !string.IsNullOrWhiteSpace(model.Kid) ? model.Kid : metadata.KeyId;
        var allowLegacyDerivation =
            string.IsNullOrWhiteSpace(effectiveKeyId) ||
            string.Equals(effectiveKeyId.Trim(), CommsEncryptionKeyRing.LegacyStaticKeyId, StringComparison.OrdinalIgnoreCase);

        CryptographicException? failure = null;

        // 1. Canonical ClinicEncryption:v1 HKDF-SHA256 CMK (identical to clinic-api ClinicEncryptionService)
        foreach (var masterSecret in _keyRing.CandidatesFor(effectiveKeyId))
        {
            var cmk = DeriveClinicMasterKey(masterSecret, tenantId, facilityId);
            var dek = new byte[wrappedDekBytes.Length];
            try
            {
                using var wrapGcm = new AesGcm(cmk, TagSizeBytes);
                wrapGcm.Decrypt(wrapIv, wrappedDekBytes, wrapTag, dek);
                return dek;
            }
            catch (CryptographicException ex)
            {
                CryptographicOperations.ZeroMemory(dek);
                failure = ex;
            }
            finally
            {
                CryptographicOperations.ZeroMemory(cmk);
            }
        }

        // 2. Read-only backward compatibility for legacy pre-parity comms attachments ("cmk-v1")
        if (allowLegacyDerivation)
        {
            foreach (var masterSecret in _keyRing.CandidatesFor(effectiveKeyId))
            {
                var legacyCmk = DeriveLegacyCommsMasterKey(masterSecret, tenantId, facilityId);
                var dek = new byte[wrappedDekBytes.Length];
                try
                {
                    using var wrapGcm = new AesGcm(legacyCmk, TagSizeBytes);
                    wrapGcm.Decrypt(wrapIv, wrappedDekBytes, wrapTag, dek);
                    return dek;
                }
                catch (CryptographicException ex)
                {
                    CryptographicOperations.ZeroMemory(dek);
                    failure = ex;
                }
                finally
                {
                    CryptographicOperations.ZeroMemory(legacyCmk);
                }
            }
        }

        throw new CryptographicException(
            "Failed to unwrap attachment DEK. Ensure tenant/clinic scope matches and the master secret that wrapped it " +
            "is configured in ClinicEncryption:MasterSecret or ClinicEncryption:PreviousMasterSecrets.",
            failure);
    }

    /// <summary>
    /// Derives the per-tenant + per-clinic 256-bit CMK using the exact same HKDF-SHA256 parameters as
    /// <c>ClinicEncryptionService.DeriveClinicMasterKey</c> in <c>clinic-api</c>.
    /// </summary>
    internal static byte[] DeriveClinicMasterKey(byte[] masterSecret, string tenantId, string facilityId)
    {
        var salt = Encoding.UTF8.GetBytes(tenantId.Trim().ToLowerInvariant());
        var clinicSegment = Guid.TryParse(facilityId.Trim(), out var clinicGuid)
            ? clinicGuid.ToString("N")
            : facilityId.Trim().ToLowerInvariant();
        var info = Encoding.UTF8.GetBytes($"{clinicSegment}:ClinicEz:ClinicEncryption:v1");

        return HKDF.DeriveKey(HashAlgorithmName.SHA256, masterSecret, 32, salt, info);
    }

    private static byte[] DeriveLegacyCommsMasterKey(byte[] masterSecret, string tenantId, string facilityId)
    {
        var contextInfo = Encoding.UTF8.GetBytes($"clinicez:cmk:v1:{tenantId}:{facilityId}");
        return HKDF.DeriveKey(HashAlgorithmName.SHA256, masterSecret, 32, null, contextInfo);
    }

    private sealed class WrappedKeyModel
    {
        public string Alg { get; set; } = "AES-256-GCM";
        public string? Kid { get; set; }
        public string Iv { get; set; } = string.Empty;
        public string Tag { get; set; } = string.Empty;
        public string CipherText { get; set; } = string.Empty;
    }
}
