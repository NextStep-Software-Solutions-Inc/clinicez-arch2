using System;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Application.Features.Attachments.Commands;
using ClinicEz.Comms.Application.Models;
using ClinicEz.Comms.Domain.Entities;
using ClinicEz.Comms.Domain.Enums;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.Formats.Webp;
using SixLabors.ImageSharp.Processing;

namespace ClinicEz.Comms.Api.Controllers;

[ApiController]
[Route("api/v1/comms/attachments")]
[Authorize]
public class AttachmentsController : ControllerBase
{
    private const int DefaultViewLinkTtlSeconds = 60;
    public const string ViewSessionCookieName = "clinicez_att_sess";
    private static readonly byte[] EphemeralProcessSigningKey = RandomNumberGenerator.GetBytes(32);

    private readonly IMediator _mediator;
    private readonly ICommsDbContext _db;
    private readonly ICommsStorageService _storage;
    private readonly IAttachmentCryptoService _crypto;
    private readonly IInteropPublisher? _publisher;
    private readonly IConfiguration? _configuration;

    public AttachmentsController(
        IMediator mediator,
        ICommsDbContext db,
        ICommsStorageService storage,
        IAttachmentCryptoService crypto,
        IInteropPublisher? publisher = null,
        IConfiguration? configuration = null)
    {
        _mediator = mediator;
        _db = db;
        _storage = storage;
        _crypto = crypto;
        _publisher = publisher;
        _configuration = configuration;
    }

    [HttpPost("upload")]
    [RequestSizeLimit(10 * 1024 * 1024 + 65536)]
    [RequestFormLimits(MultipartBodyLengthLimit = 10 * 1024 * 1024 + 65536)]
    public async Task<ActionResult<CommsAttachmentDto>> Upload(
        IFormFile file,
        [FromForm] string? category = null,
        CancellationToken ct = default)
    {
        if (file == null || file.Length == 0)
        {
            return BadRequest(new { message = "No file uploaded or file is empty." });
        }

        if (file.Length > UploadAttachmentCommandHandler.MaxDocumentSizeBytes)
        {
            return StatusCode(
                StatusCodes.Status413PayloadTooLarge,
                new { message = "Attachment exceeds maximum allowed size of 10 MB." });
        }

        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? "default";
        var facilityId = User.FindFirstValue("facility_id") ?? User.FindFirstValue("FacilityId") ?? "default";

        using var stream = file.OpenReadStream();
        var command = new UploadAttachmentCommand(
            stream,
            file.FileName,
            file.ContentType,
            file.Length,
            tenantId,
            facilityId,
            category);

        var result = await _mediator.Send(command, ct);
        return Ok(result);
    }

    [HttpGet("{id:guid}/download")]
    public async Task<IActionResult> Download(
        Guid id,
        CancellationToken ct = default,
        [FromQuery] string? variant = null,
        [FromQuery] int? maxWidth = null)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;

        var attachment = await _db.MessageAttachments
            .FirstOrDefaultAsync(a => a.Id == id && a.TenantId == tenantId, ct);

        if (attachment == null) return NotFound();

        if (attachment.Status == AttachmentStatus.Quarantined)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Attachment is quarantined due to security violation." });
        }

        var bytes = await _storage.ReadEncryptedAttachmentAsync(attachment.StoragePath, ct);
        if (bytes == null) return NotFound();

        byte[] outputBytes = bytes;
        if (!string.IsNullOrWhiteSpace(attachment.EncryptionIvBase64) &&
            !string.IsNullOrWhiteSpace(attachment.EncryptionTagBase64) &&
            !string.IsNullOrWhiteSpace(attachment.WrappedKeyJson))
        {
            var metadata = new AttachmentCryptoMetadata(
                attachment.EncryptionAlgorithm,
                attachment.EncryptionKeyId,
                attachment.EncryptionIvBase64,
                attachment.EncryptionTagBase64,
                attachment.WrappedKeyJson);
            outputBytes = await _crypto.DecryptAsync(bytes, metadata, attachment.TenantId, attachment.FacilityId, ct);
        }

        var contentType = string.IsNullOrWhiteSpace(attachment.ContentType)
            ? "application/octet-stream"
            : attachment.ContentType;

        if (string.Equals(variant, "thumbnail", StringComparison.OrdinalIgnoreCase) &&
            TryGenerateThumbnail(outputBytes, contentType, maxWidth ?? 360, out var thumbBytes, out var thumbMime))
        {
            Response.Headers["Cache-Control"] = "private, max-age=3600";
            Response.Headers["X-Attachment-Variant"] = "thumbnail";
            var thumbName = System.IO.Path.ChangeExtension(attachment.SafeFileName, ".webp");
            return File(thumbBytes, thumbMime, thumbName);
        }

        Response.Headers["X-Attachment-Variant"] = "original";
        return File(outputBytes, contentType, attachment.SafeFileName);
    }

    [HttpPost("{id:guid}/view-link")]
    public async Task<IActionResult> CreateViewLink(Guid id, CancellationToken ct = default)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? "staff";
        if (string.IsNullOrWhiteSpace(tenantId))
        {
            return Unauthorized(new { message = "Tenant context is required." });
        }

        var attachment = await _db.MessageAttachments
            .FirstOrDefaultAsync(a => a.Id == id && a.TenantId == tenantId, ct);

        if (attachment == null) return NotFound();

        if (attachment.Status == AttachmentStatus.Quarantined)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Attachment is quarantined due to security violation." });
        }

        // Bind preview links strictly to this browser session via an HttpOnly session-scoped cookie.
        // Any copied/shared URL opened in another browser, incognito window, or third-party client
        // lacks this cookie and is rejected with 401 Unauthorized.
        var existingCookie = Request.Cookies[ViewSessionCookieName];
        var sessionBindingToken = !string.IsNullOrWhiteSpace(existingCookie) && existingCookie.Length >= 32
            ? existingCookie
            : Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
                .TrimEnd('=').Replace('+', '-').Replace('/', '_');

        Response.Cookies.Append(
            ViewSessionCookieName,
            sessionBindingToken,
            new CookieOptions
            {
                HttpOnly = true,
                Secure = Request.IsHttps,
                SameSite = Request.IsHttps ? SameSiteMode.None : SameSiteMode.Lax,
                Path = "/api/v1/comms/attachments",
                MaxAge = TimeSpan.FromSeconds(DefaultViewLinkTtlSeconds),
                IsEssential = true
            });

        var expiresAt = DateTimeOffset.UtcNow.AddSeconds(DefaultViewLinkTtlSeconds);
        var exp = expiresAt.ToUnixTimeSeconds();
        var sig = ComputeViewSignature(id, tenantId, userId, exp, sessionBindingToken);
        var viewUrl = $"/api/v1/comms/attachments/{id}/view?t={Uri.EscapeDataString(tenantId)}&u={Uri.EscapeDataString(userId)}&exp={exp}&sig={sig}";

        Response.Headers["Cache-Control"] = "private, no-store, max-age=0";
        return Ok(new
        {
            viewUrl,
            expiresAtUtc = expiresAt.UtcDateTime,
            sessionBound = true
        });
    }

    [HttpGet("{id:guid}/view")]
    [AllowAnonymous]
    public async Task<IActionResult> ViewInline(
        Guid id,
        [FromQuery(Name = "t")] string? tenantId,
        [FromQuery(Name = "u")] string? userId,
        [FromQuery] long exp,
        [FromQuery] string? sig,
        CancellationToken ct = default)
    {
        var sessionBindingToken = Request.Cookies[ViewSessionCookieName];
        if (string.IsNullOrWhiteSpace(sessionBindingToken) ||
            string.IsNullOrWhiteSpace(tenantId) ||
            string.IsNullOrWhiteSpace(userId) ||
            string.IsNullOrWhiteSpace(sig) ||
            exp < DateTimeOffset.UtcNow.ToUnixTimeSeconds() ||
            !VerifyViewSignature(id, tenantId, userId, exp, sessionBindingToken, sig))
        {
            return Unauthorized(new { message = "Attachment preview link is restricted to the active session or has expired." });
        }

        var attachment = await _db.MessageAttachments
            .FirstOrDefaultAsync(a => a.Id == id && a.TenantId == tenantId, ct);

        if (attachment == null) return NotFound();

        if (attachment.Status == AttachmentStatus.Quarantined)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Attachment is quarantined due to security violation." });
        }

        var bytes = await _storage.ReadEncryptedAttachmentAsync(attachment.StoragePath, ct);
        if (bytes == null) return NotFound();

        byte[] outputBytes = bytes;
        if (!string.IsNullOrWhiteSpace(attachment.EncryptionIvBase64) &&
            !string.IsNullOrWhiteSpace(attachment.EncryptionTagBase64) &&
            !string.IsNullOrWhiteSpace(attachment.WrappedKeyJson))
        {
            var metadata = new AttachmentCryptoMetadata(
                attachment.EncryptionAlgorithm,
                attachment.EncryptionKeyId,
                attachment.EncryptionIvBase64,
                attachment.EncryptionTagBase64,
                attachment.WrappedKeyJson);
            outputBytes = await _crypto.DecryptAsync(bytes, metadata, attachment.TenantId, attachment.FacilityId, ct);
        }

        var contentType = string.IsNullOrWhiteSpace(attachment.ContentType)
            ? "application/octet-stream"
            : attachment.ContentType;
        var safeDispositionName = SanitizeDispositionFileName(attachment.SafeFileName);

        Response.Headers["Content-Disposition"] = $"inline; filename=\"{safeDispositionName}\"";
        Response.Headers["Cache-Control"] = "private, no-store, max-age=0";
        Response.Headers["Pragma"] = "no-cache";
        Response.Headers["X-Robots-Tag"] = "noindex, nofollow";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        Response.Headers["Referrer-Policy"] = "no-referrer";
        Response.Headers["X-Attachment-Variant"] = "original";

        return File(outputBytes, contentType);
    }

    private byte[] ResolveViewSigningKey()
    {
        var configuredSecret =
            _configuration?["Comms:AttachmentViewSigningKey"] ??
            _configuration?["Jwt:Secret"] ??
            _configuration?["Jwt:Key"] ??
            _configuration?["JwtSettings:Secret"] ??
            _configuration?["JwtSettings:SecretKey"] ??
            _configuration?["AttachmentCrypto:MasterKey"];

        if (!string.IsNullOrWhiteSpace(configuredSecret))
        {
            return SHA256.HashData(Encoding.UTF8.GetBytes($"clinicez-comms-attachment-view-v1:{configuredSecret}"));
        }

        return EphemeralProcessSigningKey;
    }

    private string ComputeViewSignature(Guid attachmentId, string tenantId, string userId, long exp, string sessionBindingToken)
    {
        var payload = $"{attachmentId:N}:{tenantId}:{userId}:{exp}:{sessionBindingToken}";
        using var hmac = new HMACSHA256(ResolveViewSigningKey());
        var hash = hmac.ComputeHash(Encoding.UTF8.GetBytes(payload));
        return Convert.ToBase64String(hash).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    private bool VerifyViewSignature(Guid attachmentId, string tenantId, string userId, long exp, string sessionBindingToken, string providedSig)
    {
        var expected = ComputeViewSignature(attachmentId, tenantId, userId, exp, sessionBindingToken);
        var expectedBytes = Encoding.UTF8.GetBytes(expected);
        var providedBytes = Encoding.UTF8.GetBytes(providedSig);
        if (expectedBytes.Length != providedBytes.Length) return false;
        return CryptographicOperations.FixedTimeEquals(expectedBytes, providedBytes);
    }

    private static string SanitizeDispositionFileName(string? fileName)
    {
        var candidate = string.IsNullOrWhiteSpace(fileName) ? "attachment" : fileName.Trim();
        var sb = new StringBuilder(candidate.Length);
        foreach (var ch in candidate)
        {
            if (ch == '"' || ch == '\\' || ch == '\r' || ch == '\n' || char.IsControl(ch))
            {
                sb.Append('_');
            }
            else
            {
                sb.Append(ch);
            }
        }
        return sb.Length > 0 ? sb.ToString() : "attachment";
    }

    public static bool TryGenerateThumbnail(
        byte[] sourceBytes,
        string contentType,
        int requestedMaxDimension,
        out byte[] thumbnailBytes,
        out string thumbnailContentType)
    {
        thumbnailBytes = [];
        thumbnailContentType = "image/webp";

        if (sourceBytes.Length == 0) return false;
        if (!contentType.Equals("image/jpeg", StringComparison.OrdinalIgnoreCase) &&
            !contentType.Equals("image/png", StringComparison.OrdinalIgnoreCase) &&
            !contentType.Equals("image/webp", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var maxDim = Math.Clamp(requestedMaxDimension, 120, 720);
        try
        {
            using var image = Image.Load(sourceBytes);
            if (image.Width > maxDim || image.Height > maxDim)
            {
                image.Mutate(x => x.Resize(new ResizeOptions
                {
                    Mode = ResizeMode.Max,
                    Size = new Size(maxDim, maxDim),
                    Sampler = KnownResamplers.Lanczos3
                }));
            }

            using var output = new System.IO.MemoryStream();
            image.Save(output, new WebpEncoder { Quality = 72 });
            thumbnailBytes = output.ToArray();
            return thumbnailBytes.Length > 0;
        }
        catch
        {
            return false;
        }
    }

    [HttpPost("{id:guid}/file-to-chart")]
    public async Task<IActionResult> FileToChart(
        Guid id,
        [FromBody] FileToChartRequest request,
        CancellationToken ct)
    {
        var tenantId = User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty;
        var staffId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? "system";
        var staffName = User.FindFirstValue(ClaimTypes.Name) ?? User.FindFirstValue("name") ?? "Staff Member";

        var attachment = await _db.MessageAttachments
            .Include(a => a.Message)
            .FirstOrDefaultAsync(a => a.Id == id && a.TenantId == tenantId, ct);

        if (attachment == null) return NotFound();

        if (attachment.Status != AttachmentStatus.Clean)
        {
            return BadRequest(new { message = $"Cannot file attachment with status '{attachment.Status}' to chart; scan status must be Clean." });
        }

        Conversation? conversation = null;
        if (attachment.Message != null)
        {
            conversation = await _db.Conversations.FirstOrDefaultAsync(c => c.Id == attachment.Message.ConversationId, ct);
        }

        attachment.IsFiledToChart = true;
        attachment.FiledAtUtc = DateTime.UtcNow;
        attachment.FiledByStaffId = staffId;

        if (_publisher != null)
        {
            var from = Party.ForFacility(attachment.TenantId, attachment.FacilityId, FacilityType.Clinic, service: InteropServices.Comms);
            var toFacility = Party.ForFacility(attachment.TenantId, attachment.FacilityId, FacilityType.Clinic);

            var payload = new CommsAttachmentFiledPayload(
                AttachmentId: attachment.Id,
                MessageId: attachment.MessageId,
                ConversationId: conversation?.Id ?? Guid.Empty,
                TenantId: attachment.TenantId,
                FacilityId: attachment.FacilityId,
                PatientId: conversation?.PatientId ?? Guid.Empty,
                ConsultationId: request.ConsultationId,
                RecordType: request.RecordType ?? "CommunicationAttachment",
                Title: string.IsNullOrWhiteSpace(request.Title) ? attachment.SafeFileName : request.Title.Trim(),
                OriginalFileName: attachment.OriginalFileName,
                SafeFileName: attachment.SafeFileName,
                ContentType: attachment.ContentType,
                FileSizeBytes: attachment.SanitizedSizeBytes > 0 ? attachment.SanitizedSizeBytes : attachment.OriginalSizeBytes,
                SHA256Checksum: attachment.SHA256Checksum,
                StoragePath: attachment.StoragePath,
                FiledByStaffId: staffId,
                FiledByStaffName: staffName,
                FiledAtUtc: DateTime.UtcNow,
                Notes: request.Notes,
                Version: 1);

            _publisher.Enqueue(
                InteropTypes.CommsAttachmentFiled,
                from,
                toFacility,
                correlationId: attachment.Id,
                payload);
        }

        await _db.SaveChangesAsync(ct);

        return Ok(new
        {
            message = "Attachment successfully filed to chart.",
            attachmentId = attachment.Id,
            filedAtUtc = attachment.FiledAtUtc
        });
    }
}

public sealed record FileToChartRequest(
    Guid? ConsultationId = null,
    string? RecordType = "CommunicationAttachment",
    string? Title = null,
    string? Notes = null);
