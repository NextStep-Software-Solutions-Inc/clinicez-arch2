using System;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Helpers;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Application.Features.Attachments.Commands;
using ClinicEz.Comms.Application.Models;
using ClinicEz.Comms.Domain.Entities;
using ClinicEz.Comms.Domain.Enums;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Security;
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

        var (tenantId, facilityId) = ResolveTenantAndFacilityClaims();
        if (string.IsNullOrWhiteSpace(tenantId) || string.IsNullOrWhiteSpace(facilityId))
        {
            return Unauthorized(new { message = "Tenant and clinic (facility) context are required." });
        }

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
        var (tenantId, facilityId) = ResolveTenantAndFacilityClaims();
        if (string.IsNullOrWhiteSpace(tenantId) || string.IsNullOrWhiteSpace(facilityId))
        {
            return Unauthorized(new { message = "Tenant and clinic (facility) context are required." });
        }

        var branchId = User.FindFirstValue("branch_id") ?? User.FindFirstValue("BranchId");
        var staffId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub");
        var hasTriagePerm = HasTriagePermission();

        var attachment = await AuthorizeAttachmentAccessAsync(
            id,
            tenantId,
            facilityId,
            branchId,
            staffId,
            hasTriagePerm,
            requireDirectFacilityMatch: false,
            ct);

        if (attachment == null)
        {
            return NotFound();
        }

        var (outputBytes, errorResult) = await ReadAndDecryptAttachmentAsync(attachment, ct);
        if (errorResult != null)
        {
            return errorResult;
        }

        var contentType = string.IsNullOrWhiteSpace(attachment.ContentType)
            ? "application/octet-stream"
            : attachment.ContentType;

        if (string.Equals(variant, "thumbnail", StringComparison.OrdinalIgnoreCase) &&
            TryGenerateThumbnail(outputBytes!, contentType, maxWidth ?? 360, out var thumbBytes, out var thumbMime))
        {
            Response.Headers["Cache-Control"] = "private, max-age=3600";
            Response.Headers["X-Attachment-Variant"] = "thumbnail";
            var thumbName = System.IO.Path.ChangeExtension(attachment.SafeFileName, ".webp");
            return File(thumbBytes, thumbMime, thumbName);
        }

        Response.Headers["X-Attachment-Variant"] = "original";
        return File(outputBytes!, contentType, attachment.SafeFileName);
    }

    [HttpPost("{id:guid}/view-link")]
    public async Task<IActionResult> CreateViewLink(Guid id, CancellationToken ct = default)
    {
        var (tenantId, facilityId) = ResolveTenantAndFacilityClaims();
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? "staff";
        if (string.IsNullOrWhiteSpace(tenantId) || string.IsNullOrWhiteSpace(facilityId))
        {
            return Unauthorized(new { message = "Tenant and clinic (facility) context are required." });
        }

        var branchId = User.FindFirstValue("branch_id") ?? User.FindFirstValue("BranchId");
        var hasTriagePerm = HasTriagePermission();

        var attachment = await AuthorizeAttachmentAccessAsync(
            id,
            tenantId,
            facilityId,
            branchId,
            userId,
            hasTriagePerm,
            requireDirectFacilityMatch: false,
            ct);

        if (attachment == null)
        {
            return NotFound();
        }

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
        var sig = ComputeViewSignature(id, tenantId, facilityId, userId, exp, sessionBindingToken);
        var viewUrl = $"/api/v1/comms/attachments/{id}/view?t={Uri.EscapeDataString(tenantId)}&f={Uri.EscapeDataString(facilityId)}&u={Uri.EscapeDataString(userId)}&exp={exp}&sig={sig}";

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
        [FromQuery(Name = "f")] string? facilityId,
        [FromQuery(Name = "u")] string? userId,
        [FromQuery] long exp,
        [FromQuery] string? sig,
        CancellationToken ct = default)
    {
        var sessionBindingToken = Request.Cookies[ViewSessionCookieName];
        if (string.IsNullOrWhiteSpace(sessionBindingToken) ||
            string.IsNullOrWhiteSpace(tenantId) ||
            string.IsNullOrWhiteSpace(facilityId) ||
            string.IsNullOrWhiteSpace(userId) ||
            string.IsNullOrWhiteSpace(sig) ||
            exp < DateTimeOffset.UtcNow.ToUnixTimeSeconds() ||
            !VerifyViewSignature(id, tenantId, facilityId, userId, exp, sessionBindingToken, sig))
        {
            return Unauthorized(new { message = "Attachment preview link is restricted to the active session or has expired." });
        }

        var attachment = await AuthorizeAttachmentAccessAsync(
            id,
            tenantId,
            facilityId,
            branchId: null,
            staffId: userId,
            hasTriagePerm: true, // Triage permission was validated when CreateViewLink minted the signed token.
            requireDirectFacilityMatch: false,
            ct);

        if (attachment == null)
        {
            return NotFound();
        }

        var (outputBytes, errorResult) = await ReadAndDecryptAttachmentAsync(attachment, ct);
        if (errorResult != null)
        {
            return errorResult;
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

        return File(outputBytes!, contentType);
    }

    private (string TenantId, string FacilityId) ResolveTenantAndFacilityClaims()
    {
        var tenantId = (User.FindFirstValue("tenant_id") ?? User.FindFirstValue("TenantId") ?? string.Empty).Trim();
        var facilityId = (User.FindFirstValue("facility_id") ?? User.FindFirstValue("FacilityId") ?? string.Empty).Trim();
        return (tenantId, facilityId);
    }

    private bool HasTriagePermission() =>
        User.HasClaim("permission", CommsPermissions.MessagingTriage) ||
        User.HasClaim("permissions", CommsPermissions.MessagingTriage) ||
        User.IsInRole("Admin");

    private async Task<MessageAttachment?> AuthorizeAttachmentAccessAsync(
        Guid id,
        string tenantId,
        string facilityId,
        string? branchId,
        string? staffId,
        bool hasTriagePerm,
        bool requireDirectFacilityMatch,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(tenantId) || string.IsNullOrWhiteSpace(facilityId))
        {
            return null;
        }

        var attachment = await _db.MessageAttachments
            .Include(a => a.Message)
                .ThenInclude(m => m!.Conversation)
                    .ThenInclude(c => c!.Participants)
            .FirstOrDefaultAsync(a => a.Id == id && a.TenantId == tenantId, ct);

        if (attachment == null)
        {
            return null;
        }

        if (requireDirectFacilityMatch)
        {
            return string.Equals(attachment.FacilityId, facilityId, StringComparison.OrdinalIgnoreCase)
                ? attachment
                : null;
        }

        var conversation = attachment.Message?.Conversation;
        if (conversation == null)
        {
            // Unattached uploads belong strictly to the clinic (facility) that uploaded them.
            return string.Equals(attachment.FacilityId, facilityId, StringComparison.OrdinalIgnoreCase)
                ? attachment
                : null;
        }

        if (!string.Equals(conversation.TenantId, tenantId, StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        if (conversation.Scope != ConversationScope.Workspace &&
            conversation.Scope != ConversationScope.Branch)
        {
            if (!string.Equals(conversation.FacilityId, facilityId, StringComparison.OrdinalIgnoreCase) ||
                !string.Equals(attachment.FacilityId, facilityId, StringComparison.OrdinalIgnoreCase))
            {
                return null;
            }
        }
        else if (conversation.Scope == ConversationScope.Branch &&
                 !string.IsNullOrWhiteSpace(conversation.BranchId) &&
                 !string.IsNullOrWhiteSpace(branchId) &&
                 !string.Equals(conversation.BranchId, branchId, StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        if (conversation.Scope == ConversationScope.Direct)
        {
            var isParticipant = !string.IsNullOrWhiteSpace(staffId) &&
                conversation.Participants.Any(p =>
                    string.Equals(p.ParticipantId, staffId, StringComparison.OrdinalIgnoreCase) &&
                    p.LeftAtUtc == null);

            if (!isParticipant)
            {
                return null;
            }
        }

        if (!hasTriagePerm &&
            conversation.Scope == ConversationScope.PatientFacility &&
            (conversation.Status == RequestStatus.Submitted || conversation.Status == RequestStatus.WithTriage))
        {
            var isAssignedStaff = !string.IsNullOrWhiteSpace(staffId) &&
                !string.IsNullOrWhiteSpace(conversation.AssignedStaffId) &&
                string.Equals(conversation.AssignedStaffId, staffId, StringComparison.OrdinalIgnoreCase);

            if (!isAssignedStaff)
            {
                return null;
            }
        }

        return attachment;
    }

    private async Task<(byte[]? Plaintext, IActionResult? ErrorResult)> ReadAndDecryptAttachmentAsync(
        MessageAttachment attachment,
        CancellationToken ct)
    {
        if (attachment.Status == AttachmentStatus.Quarantined)
        {
            return (null, StatusCode(
                StatusCodes.Status403Forbidden,
                new { message = "Attachment is quarantined due to security violation." }));
        }

        var hasCryptoMetadata = HasCryptoMetadata(attachment);
        var pathWithinScope = CommsStoragePathHelper.IsPathWithinScope(
            attachment.StoragePath,
            attachment.TenantId,
            attachment.FacilityId);

        if (!pathWithinScope)
        {
            if (!hasCryptoMetadata)
            {
                return (null, NotFound(new { message = "Attachment has not been encrypted and materialized in clinic storage yet." }));
            }

            return (null, StatusCode(
                StatusCodes.Status403Forbidden,
                new { message = "Attachment storage path violates tenant and clinic isolation policy." }));
        }

        if (!hasCryptoMetadata)
        {
            if (attachment.StoragePath.EndsWith(CommsStoragePathHelper.EncryptedExtension, StringComparison.OrdinalIgnoreCase) ||
                attachment.StoragePath.EndsWith(".enc", StringComparison.OrdinalIgnoreCase))
            {
                return (null, Conflict(new { message = "Encrypted attachment metadata is missing or corrupted; refusing plaintext fallback." }));
            }

            return (null, NotFound(new { message = "Attachment has not been encrypted and materialized yet." }));
        }

        var ciphertext = await _storage.ReadEncryptedAttachmentAsync(attachment.StoragePath, ct);
        if (ciphertext == null || ciphertext.Length == 0)
        {
            return (null, NotFound());
        }

        var metadata = new AttachmentCryptoMetadata(
            attachment.EncryptionAlgorithm,
            attachment.EncryptionKeyId,
            attachment.EncryptionIvBase64,
            attachment.EncryptionTagBase64,
            attachment.WrappedKeyJson);

        var plaintext = await _crypto.DecryptAsync(ciphertext, metadata, attachment.TenantId, attachment.FacilityId, ct);
        return (plaintext, null);
    }

    private static bool HasCryptoMetadata(MessageAttachment attachment) =>
        !string.IsNullOrWhiteSpace(attachment.EncryptionIvBase64) &&
        !string.IsNullOrWhiteSpace(attachment.EncryptionTagBase64) &&
        !string.IsNullOrWhiteSpace(attachment.WrappedKeyJson);

    private byte[] ResolveViewSigningKey()
    {
        var configuredSecret =
            _configuration?["Comms:AttachmentViewSigningKey"] ??
            _configuration?["Jwt:Secret"] ??
            _configuration?["Jwt:Key"] ??
            _configuration?["JwtSettings:Secret"] ??
            _configuration?["JwtSettings:SecretKey"] ??
            _configuration?["ClinicEncryption:MasterSecret"] ??
            _configuration?["AttachmentCrypto:MasterKey"];

        if (!string.IsNullOrWhiteSpace(configuredSecret))
        {
            return SHA256.HashData(Encoding.UTF8.GetBytes($"clinicez-comms-attachment-view-v1:{configuredSecret}"));
        }

        return EphemeralProcessSigningKey;
    }

    private string ComputeViewSignature(
        Guid attachmentId,
        string tenantId,
        string facilityId,
        string userId,
        long exp,
        string sessionBindingToken)
    {
        var payload = $"{attachmentId:N}:{tenantId}:{facilityId}:{userId}:{exp}:{sessionBindingToken}";
        using var hmac = new HMACSHA256(ResolveViewSigningKey());
        var hash = hmac.ComputeHash(Encoding.UTF8.GetBytes(payload));
        return Convert.ToBase64String(hash).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    private bool VerifyViewSignature(
        Guid attachmentId,
        string tenantId,
        string facilityId,
        string userId,
        long exp,
        string sessionBindingToken,
        string providedSig)
    {
        var expected = ComputeViewSignature(attachmentId, tenantId, facilityId, userId, exp, sessionBindingToken);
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
        var (tenantId, facilityId) = ResolveTenantAndFacilityClaims();
        if (string.IsNullOrWhiteSpace(tenantId) || string.IsNullOrWhiteSpace(facilityId))
        {
            return Unauthorized(new { message = "Tenant and clinic (facility) context are required." });
        }

        var staffId = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub") ?? "system";
        var staffName = User.FindFirstValue(ClaimTypes.Name) ?? User.FindFirstValue("name") ?? "Staff Member";
        var branchId = User.FindFirstValue("branch_id") ?? User.FindFirstValue("BranchId");
        var hasTriagePerm = HasTriagePermission();

        var attachment = await AuthorizeAttachmentAccessAsync(
            id,
            tenantId,
            facilityId,
            branchId,
            staffId,
            hasTriagePerm,
            requireDirectFacilityMatch: true,
            ct);

        if (attachment == null)
        {
            return NotFound();
        }

        if (attachment.Status != AttachmentStatus.Clean)
        {
            return BadRequest(new { message = $"Cannot file attachment with status '{attachment.Status}' to chart; scan status must be Clean." });
        }

        if (!HasCryptoMetadata(attachment) ||
            !CommsStoragePathHelper.IsPathWithinScope(attachment.StoragePath, attachment.TenantId, attachment.FacilityId))
        {
            return Conflict(new { message = "Attachment is not encrypted and stored in this clinic's partition; cannot file to chart." });
        }

        Conversation? conversation = attachment.Message?.Conversation;
        if (conversation == null && attachment.Message != null)
        {
            conversation = await _db.Conversations.FirstOrDefaultAsync(
                c => c.Id == attachment.Message.ConversationId && c.TenantId == attachment.TenantId, ct);
        }

        var fileSizeBytes = attachment.SanitizedSizeBytes > 0 ? attachment.SanitizedSizeBytes : attachment.OriginalSizeBytes;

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
                FileSizeBytes: fileSizeBytes,
                SHA256Checksum: attachment.SHA256Checksum,
                StoragePath: attachment.StoragePath,
                FiledByStaffId: staffId,
                FiledByStaffName: staffName,
                FiledAtUtc: DateTime.UtcNow,
                Notes: request.Notes,
                Version: 1,
                EncryptionAlgorithm: string.IsNullOrWhiteSpace(attachment.EncryptionAlgorithm) ? "AES-256-GCM" : attachment.EncryptionAlgorithm,
                EncryptionKeyId: attachment.EncryptionKeyId,
                EncryptionIvBase64: attachment.EncryptionIvBase64,
                EncryptionTagBase64: attachment.EncryptionTagBase64,
                WrappedKeyJson: attachment.WrappedKeyJson,
                EncryptedSizeBytes: fileSizeBytes);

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
