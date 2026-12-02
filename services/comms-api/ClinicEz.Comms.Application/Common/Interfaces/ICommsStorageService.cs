using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace ClinicEz.Comms.Application.Common.Interfaces;

public interface ICommsStorageService
{
    Task<string> SaveEncryptedAttachmentAsync(string tenantId, string facilityId, Guid attachmentId, byte[] ciphertext, CancellationToken ct = default);
    Task<byte[]?> ReadEncryptedAttachmentAsync(string storagePath, CancellationToken ct = default);
    Task<bool> DeleteAttachmentAsync(string storagePath, CancellationToken ct = default);

    /// <summary>
    /// Persists a single sealed (AEAD-encrypted) staging chunk isolated under the target tenant and clinic prefix.
    /// Implementations must reject unsealed/plaintext payloads.
    /// </summary>
    Task SaveChunkAsync(string tenantId, string facilityId, string attachmentKey, int chunkIndex, byte[] sealedChunkBytes, CancellationToken ct = default)
        => Task.CompletedTask;

    /// <summary>
    /// Reads a single sealed staging chunk from the target tenant and clinic prefix, or null if absent.
    /// </summary>
    Task<byte[]?> ReadChunkAsync(string tenantId, string facilityId, string attachmentKey, int chunkIndex, CancellationToken ct = default)
        => Task.FromResult<byte[]?>(null);

    /// <summary>
    /// Lists the sorted chunk indices currently staged for the given tenant, clinic, and attachment key.
    /// </summary>
    Task<IReadOnlyList<int>> ListChunkIndicesAsync(string tenantId, string facilityId, string attachmentKey, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<int>>(Array.Empty<int>());

    /// <summary>
    /// Deletes staged chunks under the target tenant and clinic prefix.
    /// </summary>
    Task DeleteChunksAsync(string tenantId, string facilityId, string attachmentKey, int totalChunks, CancellationToken ct = default)
        => Task.CompletedTask;
}
