using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Microsoft.Extensions.Options;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Infrastructure.Options;

namespace ClinicEz.Patient.Infrastructure.Services.Storage;

public sealed class R2StorageService : IStorageService, IAsyncDisposable
{
    private readonly Lazy<IAmazonS3> _lazyS3Client;
    private readonly string _bucketName;
    private readonly string _publicUrl;
    private readonly bool _useHttps;

    public R2StorageService(IOptions<R2Options> options)
    {
        var opts = options.Value;
        _bucketName = opts.BucketName;
        _publicUrl = opts.PublicUrl?.TrimEnd('/') ?? string.Empty;
        _useHttps = string.IsNullOrWhiteSpace(opts.ServiceUrl) ||
                    !opts.ServiceUrl.Trim().StartsWith("http://", StringComparison.OrdinalIgnoreCase);

        _lazyS3Client = new Lazy<IAmazonS3>(() =>
        {
            var hasServiceUrl = !string.IsNullOrWhiteSpace(opts.ServiceUrl);
            if (!hasServiceUrl && string.IsNullOrWhiteSpace(opts.AccountId))
            {
                throw new InvalidOperationException("Cloudflare R2 AccountId or ServiceUrl is not configured. Please ensure R2:ServiceUrl or R2:AccountId is set.");
            }

            var credentials = new BasicAWSCredentials(opts.AccessKeyId, opts.SecretAccessKey);
            var config = new AmazonS3Config
            {
                ServiceURL = hasServiceUrl
                    ? opts.ServiceUrl!.TrimEnd('/')
                    : $"https://{opts.AccountId.Trim()}.r2.cloudflarestorage.com",
                ForcePathStyle = true,
                AuthenticationRegion = hasServiceUrl && !string.IsNullOrWhiteSpace(opts.Region)
                    ? opts.Region.Trim()
                    : "auto",
            };

            return new AmazonS3Client(credentials, config);
        });
    }

    private IAmazonS3 S3Client => _lazyS3Client.Value;

    public async Task<string> UploadAsync(
        Stream stream,
        string key,
        string contentType,
        CancellationToken cancellationToken = default)
    {
        var request = new PutObjectRequest
        {
            BucketName = _bucketName,
            Key = key,
            InputStream = stream,
            ContentType = contentType,
            AutoCloseStream = false,
            // Cloudflare R2 streaming compatibility over HTTPS; plain HTTP S3 endpoints (e.g. local MinIO) require signed payloads.
            DisablePayloadSigning = _useHttps,
            UseChunkEncoding = !_useHttps && !stream.CanSeek,
            DisableDefaultChecksumValidation = true,
        };

        await S3Client.PutObjectAsync(request, cancellationToken);
        return key;
    }

    public async Task<string> SaveEncryptedAsync(string key, byte[] ciphertext, CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(key);
        ArgumentNullException.ThrowIfNull(ciphertext);

        using var memoryStream = new MemoryStream(ciphertext, writable: false);
        return await SaveEncryptedStreamAsync(key, memoryStream, cancellationToken);
    }

    public async Task<string> SaveEncryptedStreamAsync(string key, Stream ciphertextStream, CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(key);
        ArgumentNullException.ThrowIfNull(ciphertextStream);

        var normalizedKey = NormalizeKey(key);
        var request = new PutObjectRequest
        {
            BucketName = _bucketName,
            Key = normalizedKey,
            InputStream = ciphertextStream,
            ContentType = "application/octet-stream",
            AutoCloseStream = false,
            DisablePayloadSigning = _useHttps,
            UseChunkEncoding = !_useHttps && !ciphertextStream.CanSeek,
            DisableDefaultChecksumValidation = true
        };
        request.Metadata.Add("x-amz-meta-encryption", "AES-256-GCM");
        request.Metadata.Add("x-amz-meta-key-scheme", "pmk-v1");

        await S3Client.PutObjectAsync(request, cancellationToken);
        return normalizedKey;
    }

    public async Task<byte[]> DownloadAsync(string key, CancellationToken cancellationToken = default)
    {
        await using var stream = await OpenReadStreamAsync(key, cancellationToken);
        using var ms = new MemoryStream();
        await stream.CopyToAsync(ms, cancellationToken);
        return ms.ToArray();
    }

    public async Task<Stream> OpenReadStreamAsync(string key, CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(key);
        var normalizedKey = NormalizeKey(key);

        try
        {
            var request = new GetObjectRequest
            {
                BucketName = _bucketName,
                Key = normalizedKey
            };
            var response = await S3Client.GetObjectAsync(request, cancellationToken);
            return response.ResponseStream;
        }
        catch (AmazonS3Exception ex) when (ex.StatusCode == System.Net.HttpStatusCode.NotFound)
        {
            throw new FileNotFoundException($"Object not found in R2 bucket {_bucketName} at key: {normalizedKey}", normalizedKey, ex);
        }
    }

    private static string NormalizeKey(string key) => key.Replace('\\', '/').TrimStart('/');

    public async Task DeleteAsync(string key, CancellationToken cancellationToken = default)
    {
        var request = new DeleteObjectRequest
        {
            BucketName = _bucketName,
            Key = key,
        };

        await S3Client.DeleteObjectAsync(request, cancellationToken);
    }

    public string GetPublicUrl(string key) => $"{_publicUrl}/{key}";

    public Task<string> GeneratePresignedUploadUrlAsync(string key, string contentType, TimeSpan expiresIn, CancellationToken cancellationToken = default)
    {
        var request = new GetPreSignedUrlRequest
        {
            BucketName = _bucketName,
            Key = key,
            Verb = HttpVerb.PUT,
            Expires = DateTime.UtcNow.Add(expiresIn),
            ContentType = contentType
        };

        return Task.FromResult(S3Client.GetPreSignedURL(request));
    }

    public Task<string> GeneratePresignedDownloadUrlAsync(string key, TimeSpan expiresIn, CancellationToken cancellationToken = default)
    {
        var request = new GetPreSignedUrlRequest
        {
            BucketName = _bucketName,
            Key = key,
            Verb = HttpVerb.GET,
            Expires = DateTime.UtcNow.Add(expiresIn)
        };

        return Task.FromResult(S3Client.GetPreSignedURL(request));
    }

    public async Task<bool> ObjectExistsAsync(string key, CancellationToken cancellationToken = default)
    {
        try
        {
            var request = new GetObjectMetadataRequest
            {
                BucketName = _bucketName,
                Key = key
            };
            await S3Client.GetObjectMetadataAsync(request, cancellationToken);
            return true;
        }
        catch (AmazonS3Exception ex) when (ex.StatusCode == System.Net.HttpStatusCode.NotFound)
        {
            return false;
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (_lazyS3Client.IsValueCreated)
        {
            _lazyS3Client.Value.Dispose();
        }
        await ValueTask.CompletedTask;
    }
}
