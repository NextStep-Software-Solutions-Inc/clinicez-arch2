using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Helpers;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Shared.Security;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Comms.Infrastructure.Storage;

public class LocalCommsStorageService : ICommsStorageService
{
    private readonly string _basePath;
    private readonly ILogger<LocalCommsStorageService>? _logger;

    public LocalCommsStorageService(
        IConfiguration? configuration,
        ILogger<LocalCommsStorageService>? logger = null)
    {
        _logger = logger;
        var configuredPath = configuration?["Storage:BasePath"];
        var resolvedPath = !string.IsNullOrWhiteSpace(configuredPath)
            ? Path.GetFullPath(configuredPath)
            : Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "Storage", "Comms"));

        _basePath = Path.TrimEndingDirectorySeparator(resolvedPath);
    }

    public async Task<string> SaveEncryptedAttachmentAsync(
        string tenantId,
        string facilityId,
        Guid attachmentId,
        byte[] ciphertext,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(ciphertext);
        if (ciphertext.Length == 0)
        {
            throw new ArgumentException("Encrypted attachment payload cannot be empty.", nameof(ciphertext));
        }

        var relativePath = CommsStoragePathHelper.BuildAttachmentStorageKey(tenantId, facilityId, attachmentId);
        var fullPath = ResolveSafeFullPath(relativePath);
        var fullDir = Path.GetDirectoryName(fullPath);
        if (!string.IsNullOrEmpty(fullDir))
        {
            Directory.CreateDirectory(fullDir);
        }

        await File.WriteAllBytesAsync(fullPath, ciphertext, ct);
        _logger?.LogInformation("Saved encrypted comms attachment ({Size} bytes) to local storage: {Key}", ciphertext.Length, relativePath);
        return relativePath;
    }

    public async Task<byte[]?> ReadEncryptedAttachmentAsync(string storagePath, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(storagePath))
        {
            return null;
        }

        var fullPath = ResolveSafeFullPath(storagePath);
        if (!File.Exists(fullPath))
        {
            return null;
        }

        return await File.ReadAllBytesAsync(fullPath, ct);
    }

    public Task<bool> DeleteAttachmentAsync(string storagePath, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(storagePath))
        {
            return Task.FromResult(false);
        }

        var fullPath = ResolveSafeFullPath(storagePath);
        if (File.Exists(fullPath))
        {
            File.Delete(fullPath);
            _logger?.LogInformation("Deleted encrypted comms attachment from local storage: {Key}", storagePath);
            return Task.FromResult(true);
        }

        return Task.FromResult(false);
    }

    public async Task SaveChunkAsync(
        string tenantId,
        string facilityId,
        string attachmentKey,
        int chunkIndex,
        byte[] sealedChunkBytes,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(sealedChunkBytes);
        if (!SealedChunkEnvelope.IsSealed(sealedChunkBytes))
        {
            throw new InvalidOperationException(
                "Refusing to persist an unencrypted staging chunk. Chunks must be sealed with SealedChunkEnvelope before storage.");
        }

        var relativePath = CommsStoragePathHelper.BuildChunkStorageKey(tenantId, facilityId, attachmentKey, chunkIndex);
        var fullPath = ResolveSafeFullPath(relativePath);
        var dir = Path.GetDirectoryName(fullPath);
        if (!string.IsNullOrEmpty(dir))
        {
            Directory.CreateDirectory(dir);
        }

        await File.WriteAllBytesAsync(fullPath, sealedChunkBytes, ct);
    }

    public async Task<byte[]?> ReadChunkAsync(
        string tenantId,
        string facilityId,
        string attachmentKey,
        int chunkIndex,
        CancellationToken ct = default)
    {
        var relativePath = CommsStoragePathHelper.BuildChunkStorageKey(tenantId, facilityId, attachmentKey, chunkIndex);
        var fullPath = ResolveSafeFullPath(relativePath);
        if (!File.Exists(fullPath))
        {
            return null;
        }

        return await File.ReadAllBytesAsync(fullPath, ct);
    }

    public Task<IReadOnlyList<int>> ListChunkIndicesAsync(
        string tenantId,
        string facilityId,
        string attachmentKey,
        CancellationToken ct = default)
    {
        var prefix = CommsStoragePathHelper.BuildChunkPrefix(tenantId, facilityId, attachmentKey);
        var dir = ResolveSafeFullPath(prefix);
        if (!Directory.Exists(dir))
        {
            return Task.FromResult<IReadOnlyList<int>>(Array.Empty<int>());
        }

        var indices = new SortedSet<int>();
        foreach (var file in Directory.EnumerateFiles(dir, $"*{CommsStoragePathHelper.SealedChunkSuffix}"))
        {
            if (CommsStoragePathHelper.TryParseChunkIndex(file, out var idx))
            {
                indices.Add(idx);
            }
        }

        return Task.FromResult<IReadOnlyList<int>>(indices.ToArray());
    }

    public Task DeleteChunksAsync(
        string tenantId,
        string facilityId,
        string attachmentKey,
        int totalChunks,
        CancellationToken ct = default)
    {
        var prefix = CommsStoragePathHelper.BuildChunkPrefix(tenantId, facilityId, attachmentKey);
        var dir = ResolveSafeFullPath(prefix);
        if (Directory.Exists(dir))
        {
            try
            {
                Directory.Delete(dir, recursive: true);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                _logger?.LogDebug(ex, "Best-effort cleanup of local chunk directory failed for prefix {Prefix}", prefix);
            }
        }

        return Task.CompletedTask;
    }

    private string ResolveSafeFullPath(string storageKey)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(storageKey);

        string unescapedKey;
        try
        {
            unescapedKey = Uri.UnescapeDataString(storageKey);
        }
        catch (UriFormatException)
        {
            throw new SecurityException($"Storage path traversal attempt detected for key: '{storageKey}'.");
        }

        if (storageKey.Contains("..", StringComparison.Ordinal) ||
            unescapedKey.Contains("..", StringComparison.Ordinal) ||
            storageKey.Contains("%2e", StringComparison.OrdinalIgnoreCase) ||
            unescapedKey.Contains("%2e", StringComparison.OrdinalIgnoreCase) ||
            storageKey.Contains("%00", StringComparison.OrdinalIgnoreCase) ||
            unescapedKey.Contains('\0'))
        {
            throw new SecurityException($"Storage path traversal attempt detected for key: '{storageKey}'.");
        }

        var safeRelativePath = unescapedKey
            .Replace('/', Path.DirectorySeparatorChar)
            .Replace('\\', Path.DirectorySeparatorChar)
            .TrimStart(Path.DirectorySeparatorChar);

        var fullPath = Path.GetFullPath(Path.Combine(_basePath, safeRelativePath));
        var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;

        if (!fullPath.StartsWith(_basePath + Path.DirectorySeparatorChar, comparison) &&
            !string.Equals(fullPath, _basePath, comparison))
        {
            throw new SecurityException($"Storage path traversal attempt detected for key: '{storageKey}'.");
        }

        return fullPath;
    }
}
