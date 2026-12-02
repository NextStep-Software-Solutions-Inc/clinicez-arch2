using System;
using System.Buffers.Binary;
using System.Diagnostics.CodeAnalysis;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace ClinicEz.Shared.Security;

/// <summary>
/// Unpacked components of a <see cref="SealedChunkEnvelope"/>.
/// </summary>
public sealed record SealedChunkParts(
    string Algorithm,
    string? KeyId,
    string IvBase64,
    string TagBase64,
    string WrappedKeyJson,
    byte[] Ciphertext);

/// <summary>
/// Self-contained, versioned binary envelope for encrypting staged comms attachment chunks at rest
/// before writing them to local disk or object storage (Cloudflare R2 / S3).
///
/// Wire format:
///   [4B magic "CEZC"] [1B version 0x01] [4B big-endian headerLen] [UTF-8 JSON header] [AES-256-GCM ciphertext]
///
/// Inner plaintext payload (encrypted inside AES-256-GCM to authenticate chunk identity and prevent swapping):
///   [4B magic "CZP1"] [4B big-endian chunkIndex] [32B SHA-256(attachmentKey)] [raw chunk plaintext bytes]
/// </summary>
public static class SealedChunkEnvelope
{
    private static readonly byte[] EnvelopeMagic = [(byte)'C', (byte)'E', (byte)'Z', (byte)'C'];
    private const byte EnvelopeVersion = 0x01;
    private const int EnvelopePrefixLength = 9; // 4B magic + 1B version + 4B header length
    private const int MaxHeaderLength = 65536;

    private static readonly byte[] InnerMagic = [(byte)'C', (byte)'Z', (byte)'P', (byte)'1'];
    private const int InnerHeaderLength = 4 + 4 + 32; // 4B magic + 4B chunk index + 32B SHA-256(attachmentKey)

    /// <summary>
    /// Prepends an authenticated context header binding <paramref name="attachmentKey"/> and
    /// <paramref name="chunkIndex"/> to <paramref name="plaintextChunk"/> prior to AES-256-GCM encryption.
    /// </summary>
    public static byte[] BuildInnerPayload(string attachmentKey, int chunkIndex, ReadOnlySpan<byte> plaintextChunk)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(attachmentKey);
        if (chunkIndex < 0)
        {
            throw new ArgumentOutOfRangeException(nameof(chunkIndex), "Chunk index must be non-negative.");
        }

        var keyHash = SHA256.HashData(Encoding.UTF8.GetBytes(attachmentKey));
        var payload = new byte[InnerHeaderLength + plaintextChunk.Length];

        InnerMagic.CopyTo(payload, 0);
        BinaryPrimitives.WriteInt32BigEndian(payload.AsSpan(4, 4), chunkIndex);
        keyHash.CopyTo(payload, 8);
        plaintextChunk.CopyTo(payload.AsSpan(InnerHeaderLength));

        return payload;
    }

    /// <summary>
    /// Validates the decrypted inner context header against the expected <paramref name="expectedAttachmentKey"/>
    /// and <paramref name="expectedChunkIndex"/>, preventing cross-attachment or out-of-position chunk substitution.
    /// </summary>
    public static bool TryExtractInnerPayload(
        byte[] decryptedInnerPayload,
        string expectedAttachmentKey,
        int expectedChunkIndex,
        out byte[] plaintextChunk)
    {
        plaintextChunk = [];

        if (decryptedInnerPayload == null ||
            decryptedInnerPayload.Length < InnerHeaderLength ||
            string.IsNullOrWhiteSpace(expectedAttachmentKey) ||
            expectedChunkIndex < 0)
        {
            return false;
        }

        if (!decryptedInnerPayload.AsSpan(0, 4).SequenceEqual(InnerMagic))
        {
            return false;
        }

        var embeddedIndex = BinaryPrimitives.ReadInt32BigEndian(decryptedInnerPayload.AsSpan(4, 4));
        if (embeddedIndex != expectedChunkIndex)
        {
            return false;
        }

        var expectedHash = SHA256.HashData(Encoding.UTF8.GetBytes(expectedAttachmentKey));
        var embeddedHash = decryptedInnerPayload.AsSpan(8, 32);
        if (!CryptographicOperations.FixedTimeEquals(embeddedHash, expectedHash))
        {
            return false;
        }

        var rawLen = decryptedInnerPayload.Length - InnerHeaderLength;
        plaintextChunk = new byte[rawLen];
        Buffer.BlockCopy(decryptedInnerPayload, InnerHeaderLength, plaintextChunk, 0, rawLen);
        return true;
    }

    /// <summary>
    /// Packs AES-256-GCM ciphertext and its envelope crypto metadata into a self-contained binary blob.
    /// </summary>
    public static byte[] Pack(
        string algorithm,
        string? keyId,
        string ivBase64,
        string tagBase64,
        string wrappedKeyJson,
        byte[] ciphertext)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(algorithm);
        ArgumentException.ThrowIfNullOrWhiteSpace(ivBase64);
        ArgumentException.ThrowIfNullOrWhiteSpace(tagBase64);
        ArgumentException.ThrowIfNullOrWhiteSpace(wrappedKeyJson);
        ArgumentNullException.ThrowIfNull(ciphertext);
        if (ciphertext.Length == 0)
        {
            throw new ArgumentException("Ciphertext cannot be empty.", nameof(ciphertext));
        }

        var header = new EnvelopeHeader
        {
            Alg = algorithm,
            Kid = keyId,
            Iv = ivBase64,
            Tag = tagBase64,
            WrappedKey = wrappedKeyJson
        };

        var headerBytes = JsonSerializer.SerializeToUtf8Bytes(header);
        if (headerBytes.Length == 0 || headerBytes.Length > MaxHeaderLength)
        {
            throw new InvalidOperationException($"Sealed chunk envelope header size {headerBytes.Length} is out of bounds.");
        }

        var result = new byte[EnvelopePrefixLength + headerBytes.Length + ciphertext.Length];
        EnvelopeMagic.CopyTo(result, 0);
        result[4] = EnvelopeVersion;
        BinaryPrimitives.WriteInt32BigEndian(result.AsSpan(5, 4), headerBytes.Length);
        Buffer.BlockCopy(headerBytes, 0, result, EnvelopePrefixLength, headerBytes.Length);
        Buffer.BlockCopy(ciphertext, 0, result, EnvelopePrefixLength + headerBytes.Length, ciphertext.Length);

        return result;
    }

    /// <summary>
    /// Fast structural verification used by storage layers to reject unencrypted plaintext chunks.
    /// </summary>
    public static bool IsSealed(ReadOnlySpan<byte> data)
    {
        if (data.Length <= EnvelopePrefixLength)
        {
            return false;
        }

        if (!data[..4].SequenceEqual(EnvelopeMagic) || data[4] != EnvelopeVersion)
        {
            return false;
        }

        var headerLen = BinaryPrimitives.ReadInt32BigEndian(data.Slice(5, 4));
        if (headerLen <= 0 || headerLen > MaxHeaderLength)
        {
            return false;
        }

        // Must have at least 1 byte of ciphertext beyond the header
        return EnvelopePrefixLength + headerLen < data.Length;
    }

    /// <summary>
    /// Unpacks a sealed chunk binary blob into its encryption metadata and ciphertext bytes.
    /// Returns false for unencrypted plaintext or malformed blobs.
    /// </summary>
    public static bool TryUnseal(byte[]? sealedBytes, [NotNullWhen(true)] out SealedChunkParts? parts)
    {
        parts = null;
        if (sealedBytes == null || !IsSealed(sealedBytes))
        {
            return false;
        }

        var headerLen = BinaryPrimitives.ReadInt32BigEndian(sealedBytes.AsSpan(5, 4));
        EnvelopeHeader? header;
        try
        {
            header = JsonSerializer.Deserialize<EnvelopeHeader>(sealedBytes.AsSpan(EnvelopePrefixLength, headerLen));
        }
        catch (JsonException)
        {
            return false;
        }

        if (header == null ||
            string.IsNullOrWhiteSpace(header.Alg) ||
            string.IsNullOrWhiteSpace(header.Iv) ||
            string.IsNullOrWhiteSpace(header.Tag) ||
            string.IsNullOrWhiteSpace(header.WrappedKey))
        {
            return false;
        }

        var ciphertextOffset = EnvelopePrefixLength + headerLen;
        var ciphertextLength = sealedBytes.Length - ciphertextOffset;
        if (ciphertextLength <= 0)
        {
            return false;
        }

        var ciphertext = new byte[ciphertextLength];
        Buffer.BlockCopy(sealedBytes, ciphertextOffset, ciphertext, 0, ciphertextLength);

        parts = new SealedChunkParts(
            header.Alg,
            header.Kid,
            header.Iv,
            header.Tag,
            header.WrappedKey,
            ciphertext);
        return true;
    }

    private sealed class EnvelopeHeader
    {
        public string Alg { get; set; } = string.Empty;
        public string? Kid { get; set; }
        public string Iv { get; set; } = string.Empty;
        public string Tag { get; set; } = string.Empty;
        public string WrappedKey { get; set; } = string.Empty;
    }
}
