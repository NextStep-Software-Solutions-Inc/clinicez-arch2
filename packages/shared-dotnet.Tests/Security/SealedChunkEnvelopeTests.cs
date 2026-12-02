using System;
using System.Buffers.Binary;
using System.Text;
using ClinicEz.Shared.Security;
using FluentAssertions;

namespace ClinicEz.Shared.Tests.Security;

public class SealedChunkEnvelopeTests
{
    [Fact]
    public void PackAndTryUnseal_ValidEnvelope_RoundTripsAllFields()
    {
        var ivBase64 = Convert.ToBase64String(new byte[12] { 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12 });
        var tagBase64 = Convert.ToBase64String(new byte[16] { 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26 });
        const string wrappedKeyJson = "{\"Alg\":\"AES-256-GCM\",\"Kid\":\"abcd1234\",\"Iv\":\"AAA=\",\"Tag\":\"BBB=\",\"CipherText\":\"CCC=\"}";
        var ciphertext = Encoding.UTF8.GetBytes("encrypted-chunk-ciphertext-payload");

        var sealedBytes = SealedChunkEnvelope.Pack("AES-256-GCM", "abcd1234", ivBase64, tagBase64, wrappedKeyJson, ciphertext);

        SealedChunkEnvelope.IsSealed(sealedBytes).Should().BeTrue();
        SealedChunkEnvelope.TryUnseal(sealedBytes, out var parts).Should().BeTrue();
        parts.Should().NotBeNull();
        parts!.Algorithm.Should().Be("AES-256-GCM");
        parts.KeyId.Should().Be("abcd1234");
        parts.IvBase64.Should().Be(ivBase64);
        parts.TagBase64.Should().Be(tagBase64);
        parts.WrappedKeyJson.Should().Be(wrappedKeyJson);
        parts.Ciphertext.Should().Equal(ciphertext);
    }

    [Fact]
    public void IsSealedAndTryUnseal_RejectsPlaintextOrCorruptedHeader()
    {
        var plaintext = Encoding.UTF8.GetBytes("%PDF-1.7 plaintext file that must never be staged");
        SealedChunkEnvelope.IsSealed(plaintext).Should().BeFalse();
        SealedChunkEnvelope.TryUnseal(plaintext, out _).Should().BeFalse();

        var ivBase64 = Convert.ToBase64String(new byte[12]);
        var tagBase64 = Convert.ToBase64String(new byte[16]);
        var sealedBytes = SealedChunkEnvelope.Pack("AES-256-GCM", "kid12345", ivBase64, tagBase64, "{\"Kid\":\"kid12345\"}", [0xAA, 0xBB]);

        // Bad version
        var badVersion = (byte[])sealedBytes.Clone();
        badVersion[4] = 99;
        SealedChunkEnvelope.IsSealed(badVersion).Should().BeFalse();
        SealedChunkEnvelope.TryUnseal(badVersion, out _).Should().BeFalse();

        // Header length exceeding payload length
        var truncatedToHeaderOnly = sealedBytes[..^2];
        SealedChunkEnvelope.IsSealed(truncatedToHeaderOnly).Should().BeFalse();
        SealedChunkEnvelope.TryUnseal(truncatedToHeaderOnly, out _).Should().BeFalse();

        // Corrupted header length pointing beyond bounds
        var oversizedHeader = (byte[])sealedBytes.Clone();
        BinaryPrimitives.WriteInt32BigEndian(oversizedHeader.AsSpan(5, 4), 99999);
        SealedChunkEnvelope.IsSealed(oversizedHeader).Should().BeFalse();
        SealedChunkEnvelope.TryUnseal(oversizedHeader, out _).Should().BeFalse();
    }

    [Fact]
    public void InnerPayload_BindsAttachmentKeyAndChunkIndex_RejectsSwapAndReplay()
    {
        var chunkData = Encoding.UTF8.GetBytes("sensitive patient lab result chunk");
        var inner = SealedChunkEnvelope.BuildInnerPayload("comms/attachments/patient-1/att-a/lab.pdf", 0, chunkData);

        // Exact match succeeds
        SealedChunkEnvelope.TryExtractInnerPayload(inner, "comms/attachments/patient-1/att-a/lab.pdf", 0, out var extracted)
            .Should().BeTrue();
        extracted.Should().Equal(chunkData);

        // Chunk index swap (chunk 0 replayed as chunk 1) MUST fail
        SealedChunkEnvelope.TryExtractInnerPayload(inner, "comms/attachments/patient-1/att-a/lab.pdf", 1, out _)
            .Should().BeFalse();

        // Cross-attachment replay (att-a replayed as att-b) MUST fail
        SealedChunkEnvelope.TryExtractInnerPayload(inner, "comms/attachments/patient-1/att-b/lab.pdf", 0, out _)
            .Should().BeFalse();

        // Tampered inner magic MUST fail
        var badMagic = (byte[])inner.Clone();
        badMagic[0] = (byte)'X';
        SealedChunkEnvelope.TryExtractInnerPayload(badMagic, "comms/attachments/patient-1/att-a/lab.pdf", 0, out _)
            .Should().BeFalse();
    }
}
