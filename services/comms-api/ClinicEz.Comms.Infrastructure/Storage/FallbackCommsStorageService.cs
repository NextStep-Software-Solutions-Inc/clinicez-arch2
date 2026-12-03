using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Interfaces;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Comms.Infrastructure.Storage;

/// <summary>
/// Dual-backend storage coordinator mirroring <c>FallbackClinicStorageService</c>:
/// all writes go strictly to primary storage (R2/S3), reads fall back to local storage on miss
/// (for seamless cutover from legacy local disks), and deletes clean both backends.
/// </summary>
public sealed class FallbackCommsStorageService : ICommsStorageService
{
    private readonly ICommsStorageService _primary;
    private readonly ICommsStorageService _fallback;
    private readonly ILogger<FallbackCommsStorageService> _logger;

    public FallbackCommsStorageService(
        ICommsStorageService primary,
        ICommsStorageService fallback,
        ILogger<FallbackCommsStorageService> logger)
    {
        _primary = primary ?? throw new ArgumentNullException(nameof(primary));
        _fallback = fallback ?? throw new ArgumentNullException(nameof(fallback));
        _logger = logger ?? throw new ArgumentNullException(nameof(logger));
    }

    public Task<string> SaveEncryptedAttachmentAsync(
        string tenantId,
        string facilityId,
        Guid attachmentId,
        byte[] ciphertext,
        CancellationToken ct = default)
    {
        // Writes ALWAYS go to primary (R2/S3).
        return _primary.SaveEncryptedAttachmentAsync(tenantId, facilityId, attachmentId, ciphertext, ct);
    }

    public async Task<byte[]?> ReadEncryptedAttachmentAsync(string storagePath, CancellationToken ct = default)
    {
        try
        {
            var bytes = await _primary.ReadEncryptedAttachmentAsync(storagePath, ct);
            if (bytes is not null)
            {
                return bytes;
            }
        }
        catch (FileNotFoundException)
        {
            // Fall through to local fallback.
        }

        _logger.LogWarning("Comms attachment {Key} not found in primary storage; attempting fallback storage read.", storagePath);
        return await _fallback.ReadEncryptedAttachmentAsync(storagePath, ct);
    }

    public async Task<bool> DeleteAttachmentAsync(string storagePath, CancellationToken ct = default)
    {
        var primaryDeleted = await _primary.DeleteAttachmentAsync(storagePath, ct);
        var fallbackDeleted = await _fallback.DeleteAttachmentAsync(storagePath, ct);
        return primaryDeleted || fallbackDeleted;
    }

    public Task SaveChunkAsync(
        string tenantId,
        string facilityId,
        string attachmentKey,
        int chunkIndex,
        byte[] sealedChunkBytes,
        CancellationToken ct = default)
    {
        // Staged chunk writes ALWAYS go to primary (R2/S3).
        return _primary.SaveChunkAsync(tenantId, facilityId, attachmentKey, chunkIndex, sealedChunkBytes, ct);
    }

    public async Task<byte[]?> ReadChunkAsync(
        string tenantId,
        string facilityId,
        string attachmentKey,
        int chunkIndex,
        CancellationToken ct = default)
    {
        try
        {
            var bytes = await _primary.ReadChunkAsync(tenantId, facilityId, attachmentKey, chunkIndex, ct);
            if (bytes is not null)
            {
                return bytes;
            }
        }
        catch (FileNotFoundException)
        {
            // Fall through to local fallback.
        }

        return await _fallback.ReadChunkAsync(tenantId, facilityId, attachmentKey, chunkIndex, ct);
    }

    public async Task<IReadOnlyList<int>> ListChunkIndicesAsync(
        string tenantId,
        string facilityId,
        string attachmentKey,
        CancellationToken ct = default)
    {
        var primaryIndices = await _primary.ListChunkIndicesAsync(tenantId, facilityId, attachmentKey, ct);
        var fallbackIndices = await _fallback.ListChunkIndicesAsync(tenantId, facilityId, attachmentKey, ct);

        if (fallbackIndices.Count == 0)
        {
            return primaryIndices;
        }

        if (primaryIndices.Count == 0)
        {
            return fallbackIndices;
        }

        var merged = new SortedSet<int>(primaryIndices);
        foreach (var index in fallbackIndices)
        {
            merged.Add(index);
        }

        return merged.ToArray();
    }

    public async Task DeleteChunksAsync(
        string tenantId,
        string facilityId,
        string attachmentKey,
        int totalChunks,
        CancellationToken ct = default)
    {
        await _primary.DeleteChunksAsync(tenantId, facilityId, attachmentKey, totalChunks, ct);
        await _fallback.DeleteChunksAsync(tenantId, facilityId, attachmentKey, totalChunks, ct);
    }
}
