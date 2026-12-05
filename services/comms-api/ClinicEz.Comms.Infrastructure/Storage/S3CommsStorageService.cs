using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Security;
using System.Threading;
using System.Threading.Tasks;
using Amazon;
using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using ClinicEz.Comms.Application.Common.Helpers;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Infrastructure.Options;
using ClinicEz.Shared.Security;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace ClinicEz.Comms.Infrastructure.Storage;

/// <summary>
/// Generalized S3-compatible object storage adapter for encrypted messaging attachments and sealed staging chunks.
/// Supports Cloudflare R2, AWS S3, and private/on-premise S3 servers (MinIO, Ceph, Wasabi, Garage),
/// mirroring <c>S3ClinicStorageAdapter</c> in <c>clinic-api</c>.
/// </summary>
public class S3CommsStorageService : ICommsStorageService, IAsyncDisposable
{
    private readonly Lazy<IAmazonS3> _lazyS3Client;
    private readonly string _bucketName;
    private readonly ILogger<S3CommsStorageService> _logger;
    private readonly bool _useHttps;

    public S3CommsStorageService(
        IOptions<S3Options> s3Options,
        IOptions<R2Options>? r2Options,
        ILogger<S3CommsStorageService> logger)
    {
        _logger = logger ?? throw new ArgumentNullException(nameof(logger));
        var s3 = s3Options?.Value ?? new S3Options();
        var r2 = r2Options?.Value;

        var bucket = !string.IsNullOrWhiteSpace(s3.BucketName) ? s3.BucketName : r2?.BucketName ?? string.Empty;
        var accountId = !string.IsNullOrWhiteSpace(s3.AccountId) ? s3.AccountId : r2?.AccountId;
        var accessKeyId = !string.IsNullOrWhiteSpace(s3.AccessKeyId) ? s3.AccessKeyId : r2?.AccessKeyId ?? string.Empty;
        var secretAccessKey = !string.IsNullOrWhiteSpace(s3.SecretAccessKey) ? s3.SecretAccessKey : r2?.SecretAccessKey ?? string.Empty;
        var serviceUrl = s3.ServiceUrl;
        var region = string.IsNullOrWhiteSpace(s3.Region) ? "auto" : s3.Region;
        var forcePathStyle = s3.ForcePathStyle;

        _bucketName = bucket;
        _useHttps = string.IsNullOrWhiteSpace(serviceUrl) ||
                    !serviceUrl.Trim().StartsWith("http://", StringComparison.OrdinalIgnoreCase);

        _lazyS3Client = new Lazy<IAmazonS3>(() =>
        {
            if (string.IsNullOrWhiteSpace(_bucketName))
            {
                throw new InvalidOperationException(
                    "S3 comms storage adapter requires S3:BucketName or R2:BucketName to be configured.");
            }

            var config = new AmazonS3Config
            {
                ForcePathStyle = forcePathStyle,
                Timeout = TimeSpan.FromSeconds(30),
                MaxErrorRetry = 3
            };

            if (!string.IsNullOrWhiteSpace(serviceUrl))
            {
                config.ServiceURL = serviceUrl.TrimEnd('/');
                config.AuthenticationRegion = region;
            }
            else if (!string.IsNullOrWhiteSpace(accountId))
            {
                config.ServiceURL = $"https://{accountId}.r2.cloudflarestorage.com";
                config.AuthenticationRegion = "auto";
            }
            else if (!string.IsNullOrWhiteSpace(region) && !string.Equals(region, "auto", StringComparison.OrdinalIgnoreCase))
            {
                config.RegionEndpoint = RegionEndpoint.GetBySystemName(region);
            }
            else
            {
                throw new InvalidOperationException(
                    "S3 comms storage adapter requires either S3:ServiceUrl (for MinIO/private S3), R2:AccountId (for Cloudflare R2), or S3:Region (for AWS S3).");
            }

            AWSCredentials credentials = (!string.IsNullOrWhiteSpace(accessKeyId) && !string.IsNullOrWhiteSpace(secretAccessKey))
                ? new BasicAWSCredentials(accessKeyId, secretAccessKey)
                : new AnonymousAWSCredentials();

            return new AmazonS3Client(credentials, config);
        });
    }

    /// <summary>
    /// Testing / mock injection constructor.
    /// </summary>
    public S3CommsStorageService(
        IAmazonS3 s3Client,
        string bucketName,
        ILogger<S3CommsStorageService> logger)
    {
        ArgumentNullException.ThrowIfNull(s3Client);
        _bucketName = bucketName ?? throw new ArgumentNullException(nameof(bucketName));
        _logger = logger ?? throw new ArgumentNullException(nameof(logger));
        _useHttps = true;
        _lazyS3Client = new Lazy<IAmazonS3>(() => s3Client);
    }

    protected IAmazonS3 S3Client => _lazyS3Client.Value;
    public string BucketName => _bucketName;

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

        var storageKey = CommsStoragePathHelper.BuildAttachmentStorageKey(tenantId, facilityId, attachmentId);
        return await PutEncryptedBytesAsync(storageKey, ciphertext, ct);
    }

    public async Task<byte[]?> ReadEncryptedAttachmentAsync(string storagePath, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(storagePath))
        {
            return null;
        }

        var normalizedKey = ValidateAndNormalizeKey(storagePath);

        try
        {
            var request = new GetObjectRequest
            {
                BucketName = _bucketName,
                Key = normalizedKey
            };

            using var response = await S3Client.GetObjectAsync(request, ct);
            using var memoryStream = new MemoryStream();
            await response.ResponseStream.CopyToAsync(memoryStream, ct);
            return memoryStream.ToArray();
        }
        catch (AmazonS3Exception ex) when (ex.StatusCode == HttpStatusCode.NotFound ||
                                           string.Equals(ex.ErrorCode, "NoSuchKey", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }
    }

    public async Task<bool> DeleteAttachmentAsync(string storagePath, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(storagePath))
        {
            return false;
        }

        var normalizedKey = ValidateAndNormalizeKey(storagePath);

        try
        {
            var request = new DeleteObjectRequest
            {
                BucketName = _bucketName,
                Key = normalizedKey
            };

            await S3Client.DeleteObjectAsync(request, ct);
            _logger.LogInformation("Deleted encrypted comms object from S3 storage: {Bucket}/{Key}", _bucketName, normalizedKey);
            return true;
        }
        catch (AmazonS3Exception ex) when (ex.StatusCode == HttpStatusCode.NotFound)
        {
            return false;
        }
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

        var storageKey = CommsStoragePathHelper.BuildChunkStorageKey(tenantId, facilityId, attachmentKey, chunkIndex);
        await PutEncryptedBytesAsync(storageKey, sealedChunkBytes, ct);
    }

    public Task<byte[]?> ReadChunkAsync(
        string tenantId,
        string facilityId,
        string attachmentKey,
        int chunkIndex,
        CancellationToken ct = default)
    {
        var storageKey = CommsStoragePathHelper.BuildChunkStorageKey(tenantId, facilityId, attachmentKey, chunkIndex);
        return ReadEncryptedAttachmentAsync(storageKey, ct);
    }

    public async Task<IReadOnlyList<int>> ListChunkIndicesAsync(
        string tenantId,
        string facilityId,
        string attachmentKey,
        CancellationToken ct = default)
    {
        var prefix = CommsStoragePathHelper.BuildChunkPrefix(tenantId, facilityId, attachmentKey) + "/";
        var indices = new SortedSet<int>();
        string? continuationToken = null;

        do
        {
            var request = new ListObjectsV2Request
            {
                BucketName = _bucketName,
                Prefix = prefix,
                ContinuationToken = continuationToken
            };

            var response = await S3Client.ListObjectsV2Async(request, ct);
            if (response?.S3Objects is { Count: > 0 })
            {
                foreach (var obj in response.S3Objects)
                {
                    if (CommsStoragePathHelper.TryParseChunkIndex(obj.Key, out var idx))
                    {
                        indices.Add(idx);
                    }
                }
            }

            continuationToken = response?.IsTruncated == true ? response.NextContinuationToken : null;
        }
        while (!string.IsNullOrEmpty(continuationToken));

        return indices.ToArray();
    }

    public async Task DeleteChunksAsync(
        string tenantId,
        string facilityId,
        string attachmentKey,
        int totalChunks,
        CancellationToken ct = default)
    {
        var prefix = CommsStoragePathHelper.BuildChunkPrefix(tenantId, facilityId, attachmentKey) + "/";
        var keysToDelete = new HashSet<string>(StringComparer.Ordinal);
        string? continuationToken = null;

        try
        {
            do
            {
                var response = await S3Client.ListObjectsV2Async(new ListObjectsV2Request
                {
                    BucketName = _bucketName,
                    Prefix = prefix,
                    ContinuationToken = continuationToken
                }, ct);

                if (response?.S3Objects is { Count: > 0 })
                {
                    foreach (var obj in response.S3Objects)
                    {
                        if (!string.IsNullOrWhiteSpace(obj.Key))
                        {
                            keysToDelete.Add(obj.Key);
                        }
                    }
                }

                continuationToken = response?.IsTruncated == true ? response.NextContinuationToken : null;
            }
            while (!string.IsNullOrEmpty(continuationToken));
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "Listing chunks prior to cleanup failed for prefix {Prefix}; falling back to index-based deletion.", prefix);
        }

        if (keysToDelete.Count == 0 && totalChunks > 0)
        {
            for (var i = 0; i < totalChunks; i++)
            {
                keysToDelete.Add(CommsStoragePathHelper.BuildChunkStorageKey(tenantId, facilityId, attachmentKey, i));
            }
        }

        foreach (var key in keysToDelete)
        {
            try
            {
                await S3Client.DeleteObjectAsync(new DeleteObjectRequest
                {
                    BucketName = _bucketName,
                    Key = key
                }, ct);
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Best-effort S3 chunk deletion failed for key {Key}", key);
            }
        }
    }

    public virtual ValueTask DisposeAsync()
    {
        if (_lazyS3Client.IsValueCreated)
        {
            _lazyS3Client.Value.Dispose();
        }
        return ValueTask.CompletedTask;
    }

    private async Task<string> PutEncryptedBytesAsync(string storageKey, byte[] ciphertext, CancellationToken ct)
    {
        var normalizedKey = ValidateAndNormalizeKey(storageKey);
        using var memoryStream = new MemoryStream(ciphertext, writable: false);

        var request = new PutObjectRequest
        {
            BucketName = _bucketName,
            Key = normalizedKey,
            InputStream = memoryStream,
            ContentType = "application/octet-stream",
            AutoCloseStream = false,
            DisablePayloadSigning = _useHttps,
            UseChunkEncoding = false,
            DisableDefaultChecksumValidation = true
        };

        request.Metadata.Add("x-amz-meta-encryption", "AES-256-GCM");
        request.Metadata.Add("x-amz-meta-key-scheme", "cmk-v1");

        await S3Client.PutObjectAsync(request, ct);
        _logger.LogInformation("Saved encrypted comms object ({Size} bytes) to S3-compatible storage: {Bucket}/{Key}",
            ciphertext.Length, _bucketName, normalizedKey);

        return normalizedKey;
    }

    private static string ValidateAndNormalizeKey(string storageKey)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(storageKey);

        string unescaped;
        try
        {
            unescaped = Uri.UnescapeDataString(storageKey);
        }
        catch (UriFormatException)
        {
            throw new SecurityException($"Storage path traversal attempt detected for key: '{storageKey}'.");
        }

        if (storageKey.Contains("..", StringComparison.Ordinal) ||
            unescaped.Contains("..", StringComparison.Ordinal) ||
            storageKey.Contains("%2e", StringComparison.OrdinalIgnoreCase) ||
            unescaped.Contains("%2e", StringComparison.OrdinalIgnoreCase) ||
            storageKey.Contains("%00", StringComparison.OrdinalIgnoreCase) ||
            unescaped.Contains('\0'))
        {
            throw new SecurityException($"Storage path traversal attempt detected for key: '{storageKey}'.");
        }

        return unescaped.Replace('\\', '/').TrimStart('/');
    }
}
