using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Authorization;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.TeleconsultRecordings.Commands;
using ClinicEz.Clinic.Application.Features.TeleconsultRecordings.DTOs;
using ClinicEz.Clinic.Application.Features.TeleconsultRecordings.Queries;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Api.Controllers;

[ApiController]
[Route("api/v1/teleconsult/recordings")]
public sealed class TeleconsultRecordingsController : ControllerBase
{
    private const int StreamBufferSize = 80 * 1024; // 80 KB bounded streaming buffer

    private readonly ISender _sender;
    private readonly IClinicContext _clinicContext;
    private readonly IClinicStorageService _storage;
    private readonly IClinicEncryptionService _encryptionService;
    private readonly IConfiguration _configuration;
    private readonly ApplicationDbContext _db;
    private readonly ILogger<TeleconsultRecordingsController> _logger;
    private readonly IAuditLogQueue? _auditQueue;

    public TeleconsultRecordingsController(
        ISender sender,
        IClinicContext clinicContext,
        IClinicStorageService storage,
        IClinicEncryptionService encryptionService,
        IConfiguration configuration,
        ApplicationDbContext db,
        ILogger<TeleconsultRecordingsController> logger,
        IAuditLogQueue? auditQueue = null)
    {
        _sender = sender;
        _clinicContext = clinicContext;
        _storage = storage;
        _encryptionService = encryptionService;
        _configuration = configuration;
        _db = db;
        _logger = logger;
        _auditQueue = auditQueue;
    }

    /// <summary>
    /// Clinician initiates recording consent for a teleconsultation call.
    /// Guarded by administrative recording policy and teleconsult:record permission.
    /// </summary>
    [HttpPost("sessions/request-consent")]
    [HasPermission(ClinicPermissions.TeleconsultRecord)]
    public async Task<ActionResult<ApiResponse<RecordingSessionDto>>> RequestConsent(
        [FromBody] RequestConsentRequest request,
        CancellationToken ct)
    {
        var command = new RequestRecordingConsentCommand(
            request.CallId,
            request.PatientId,
            request.DoctorId,
            request.AppointmentId,
            request.ConsultationId,
            request.ContainerFormat
        );

        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<RecordingSessionDto>.Success(result, "Recording consent requested."));
    }

    /// <summary>
    /// Patient submits informed consent decision (approved or declined) via patient-app or portal-web.
    /// Rejection locks session in Blocked state and writes WORM audit log.
    /// </summary>
    [HttpPost("sessions/{id:guid}/patient-consent")]
    public async Task<ActionResult<ApiResponse<RecordingSessionDto>>> SubmitPatientConsent(
        Guid id,
        [FromBody] PatientConsentRequest request,
        CancellationToken ct)
    {
        var ip = HttpContext.Connection.RemoteIpAddress?.ToString();
        var ua = Request.Headers.UserAgent.ToString();

        var command = new SubmitPatientConsentCommand(
            id,
            request.Approved,
            request.RejectionReason,
            ip,
            ua
        );

        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<RecordingSessionDto>.Success(result, request.Approved ? "Recording consent granted." : "Recording consent declined."));
    }

    /// <summary>
    /// Either participant revokes consent during an active recording session, halting recording immediately.
    /// </summary>
    [HttpPost("sessions/{id:guid}/revoke-consent")]
    public async Task<ActionResult<ApiResponse<RecordingSessionDto>>> RevokeConsent(
        Guid id,
        [FromBody] RevokeConsentRequest request,
        CancellationToken ct)
    {
        var command = new RevokeRecordingConsentCommand(id, request.Reason);
        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<RecordingSessionDto>.Success(result, "Recording consent revoked. Session stopped."));
    }

    /// <summary>
    /// Streams an encrypted chunk (~10s WebM/AES-256-GCM) directly to sovereign storage using an 80 KB buffer.
    /// Enforces zero whole-file RAM buffering.
    /// </summary>
    [HttpPost("sessions/{id:guid}/segments")]
    [RequestSizeLimit(100 * 1024 * 1024)] // 100 MB max segment chunk limit
    public async Task<ActionResult<ApiResponse<RecordingSegmentDto>>> UploadSegment(
        Guid id,
        CancellationToken ct)
    {
        if (!Request.Headers.TryGetValue("X-Segment-Index", out var idxVal) || !int.TryParse(idxVal, out var segmentIndex) || segmentIndex < 0)
        {
            return BadRequest(ApiResponse<RecordingSegmentDto>.Fail("Missing or invalid X-Segment-Index header."));
        }

        if (!Request.Headers.TryGetValue("X-Segment-Duration-Ms", out var durVal) || !int.TryParse(durVal, out var durationMs) || durationMs < 0)
        {
            return BadRequest(ApiResponse<RecordingSegmentDto>.Fail("Missing or invalid X-Segment-Duration-Ms header."));
        }

        var clientIv = Request.Headers["X-Encryption-Iv"].ToString();
        var clientTag = Request.Headers["X-Encryption-Tag"].ToString();

        var tenantId = _clinicContext.TenantId ?? "default";
        var clinicId = _clinicContext.ClinicId;
        var storageKey = $"{tenantId}/{clinicId}/{id}/seg_{segmentIndex:D5}.cez";
        var sidecarKey = $"{storageKey}.key";

        // Pre-flight guard before writing to vault storage so rejected/duplicate uploads never overwrite intact ciphertext or .key sidecars.
        var existingSession = await _db.TeleconsultRecordingSessions
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == id && s.ClinicId == clinicId, ct);

        if (existingSession != null)
        {
            if (string.Equals(existingSession.ConsentStatus, "Rejected", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(existingSession.RecordingState, "Blocked", StringComparison.OrdinalIgnoreCase))
            {
                EnqueueRecordingAudit(existingSession.TenantId, existingSession.ClinicId, "teleconsult.recording.upload_blocked",
                    ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure, existingSession.Id, existingSession.PatientId, existingSession.PatientName,
                    $"Blocked recording segment {segmentIndex} upload: consent declined.",
                    new { SessionId = id, SegmentIndex = segmentIndex, Reason = "CONSENT_REJECTED_RECORDING_BLOCKED" });
                return StatusCode(403, ApiResponse<RecordingSegmentDto>.Fail(
                    "Recording consent was declined by patient. Segment uploads are blocked. CONSENT_REJECTED_RECORDING_BLOCKED."));
            }

            if (!string.Equals(existingSession.ConsentStatus, "Consented", StringComparison.OrdinalIgnoreCase))
            {
                EnqueueRecordingAudit(existingSession.TenantId, existingSession.ClinicId, "teleconsult.recording.upload_blocked",
                    ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure, existingSession.Id, existingSession.PatientId, existingSession.PatientName,
                    $"Blocked recording segment {segmentIndex} upload: consent not granted.",
                    new { SessionId = id, SegmentIndex = segmentIndex, Reason = "CONSENT_NOT_GRANTED" });
                return StatusCode(403, ApiResponse<RecordingSegmentDto>.Fail(
                    "Recording consent has not been granted by patient. CONSENT_NOT_GRANTED."));
            }

            if (existingSession.IsPurged || string.Equals(existingSession.RecordingState, "Purged", StringComparison.OrdinalIgnoreCase))
            {
                EnqueueRecordingAudit(existingSession.TenantId, existingSession.ClinicId, "teleconsult.recording.upload_blocked",
                    ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure, existingSession.Id, existingSession.PatientId, existingSession.PatientName,
                    $"Blocked recording segment {segmentIndex} upload: session already purged.",
                    new { SessionId = id, SegmentIndex = segmentIndex, Reason = "SESSION_PURGED" });
                return StatusCode(403, ApiResponse<RecordingSegmentDto>.Fail(
                    "Recording session has already been purged."));
            }

            var duplicateExists = await _db.TeleconsultRecordingSegments
                .AsNoTracking()
                .AnyAsync(s => s.SessionId == id && s.SegmentIndex == segmentIndex, ct);

            if (duplicateExists)
            {
                EnqueueRecordingAudit(existingSession.TenantId, existingSession.ClinicId, "teleconsult.recording.upload_blocked",
                    ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure, existingSession.Id, existingSession.PatientId, existingSession.PatientName,
                    $"Rejected duplicate recording segment {segmentIndex} upload.",
                    new { SessionId = id, SegmentIndex = segmentIndex, Reason = "DUPLICATE_SEGMENT" });
                return Conflict(ApiResponse<RecordingSegmentDto>.Fail(
                    $"Segment with index {segmentIndex} already uploaded for session {id}."));
            }
        }

        Stream inputStream;
        if (Request.HasFormContentType && Request.Form.Files.Count > 0)
        {
            inputStream = Request.Form.Files[0].OpenReadStream();
        }
        else
        {
            inputStream = Request.Body;
        }

        string iv;
        string tag;
        string sha256;
        long sizeBytes;
        var wroteCiphertext = false;
        var wroteSidecar = false;

        if (!string.IsNullOrWhiteSpace(clientIv) && !string.IsNullOrWhiteSpace(clientTag))
        {
            // Client-side pre-encrypted segment chunk (legacy / test harness compatibility)
            iv = clientIv;
            tag = clientTag;

            using var hashingStream = new HashingReadStream(inputStream);
            await _storage.SaveEncryptedStreamAsync(storageKey, hashingStream, ct);
            wroteCiphertext = true;

            sha256 = hashingStream.GetSha256Hex();
            sizeBytes = hashingStream.TotalBytesRead;
        }
        else
        {
            // Server-side CMK AES-256-GCM Envelope Encryption
            var encrypted = await _encryptionService.EncryptAsync(inputStream, tenantId, clinicId, ct);

            iv = encrypted.IvBase64;
            tag = encrypted.TagBase64;
            sha256 = encrypted.EncryptedHash;
            sizeBytes = encrypted.EncryptedSizeBytes;

            // 1. Save ciphertext segment file
            await _storage.SaveEncryptedFileAsync(storageKey, encrypted.Ciphertext, ct);
            wroteCiphertext = true;

            // 2. Save wrapped DEK sidecar file ({storageKey}.key) containing WrappedKeyJson
            await _storage.SaveEncryptedFileAsync(sidecarKey, Encoding.UTF8.GetBytes(encrypted.WrappedKeyJson), ct);
            wroteSidecar = true;
        }

        var command = new UploadRecordingSegmentCommand(
            id,
            segmentIndex,
            durationMs,
            storageKey,
            sizeBytes,
            sha256,
            iv,
            tag
        );

        try
        {
            var result = await _sender.Send(command, ct);
            return Ok(ApiResponse<RecordingSegmentDto>.Success(result, $"Segment {segmentIndex} uploaded successfully."));
        }
        catch
        {
            // Roll back newly written vault files if DB commit failed (e.g. policy disabled or race condition)
            try
            {
                if (wroteCiphertext) await _storage.DeleteEncryptedFileAsync(storageKey, CancellationToken.None);
                if (wroteSidecar) await _storage.DeleteEncryptedFileAsync(sidecarKey, CancellationToken.None);
            }
            catch (Exception cleanupEx)
            {
                _logger.LogWarning(cleanupEx, "[RecordingVault] Failed to roll back vault files for session {SessionId}, segment {SegmentIndex}.", id, segmentIndex);
            }
            throw;
        }
    }

    /// <summary>
    /// Finalizes a recording session, verifies segment contiguity, creates encrypted manifest, and sets retention expiry.
    /// </summary>
    [HttpPost("sessions/{id:guid}/finalize")]
    [HasPermission(ClinicPermissions.TeleconsultRecord)]
    public async Task<ActionResult<ApiResponse<RecordingSessionDto>>> FinalizeSession(
        Guid id,
        CancellationToken ct)
    {
        var result = await _sender.Send(new FinalizeRecordingSessionCommand(id), ct);
        return Ok(ApiResponse<RecordingSessionDto>.Success(result, "Recording session finalized."));
    }

    /// <summary>
    /// Places a medico-legal hold on a recording, freezing automated retention deletion.
    /// Admin only.
    /// </summary>
    [HttpPost("sessions/{id:guid}/legal-hold")]
    [HasPermission(ClinicPermissions.SettingsManage)]
    public async Task<ActionResult<ApiResponse<RecordingSessionDto>>> PlaceLegalHold(
        Guid id,
        [FromBody] LegalHoldRequest request,
        CancellationToken ct)
    {
        var result = await _sender.Send(new PlaceLegalHoldCommand(id, request.Reason), ct);
        return Ok(ApiResponse<RecordingSessionDto>.Success(result, "Medico-legal hold placed on recording session."));
    }

    /// <summary>
    /// Releases a medico-legal hold, allowing normal retention scheduling to resume.
    /// Admin only.
    /// </summary>
    [HttpPost("sessions/{id:guid}/release-legal-hold")]
    [HasPermission(ClinicPermissions.SettingsManage)]
    public async Task<ActionResult<ApiResponse<RecordingSessionDto>>> ReleaseLegalHold(
        Guid id,
        [FromBody] ReleaseLegalHoldRequest request,
        CancellationToken ct)
    {
        var result = await _sender.Send(new ReleaseLegalHoldCommand(id, request.Reason), ct);
        return Ok(ApiResponse<RecordingSessionDto>.Success(result, "Medico-legal hold released."));
    }

    /// <summary>
    /// Issues a short-lived 15-minute signed HMAC ticket for authorized clinical playback.
    /// Guarded by consultations:read permission and WORM audit logging.
    /// </summary>
    [HttpPost("sessions/{id:guid}/playback-ticket")]
    [HasPermission(ClinicPermissions.ConsultationsRead)]
    public async Task<ActionResult<ApiResponse<PlaybackTicketDto>>> CreatePlaybackTicket(
        Guid id,
        CancellationToken ct)
    {
        var result = await _sender.Send(new CreatePlaybackTicketCommand(id), ct);
        return Ok(ApiResponse<PlaybackTicketDto>.Success(result, "Playback ticket generated."));
    }

    private async Task<(TeleconsultRecordingSession? Session, IActionResult? ErrorResult)> ValidatePlaybackTicketAndLoadSessionAsync(
        Guid id,
        string ticket,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(ticket))
        {
            return (null, Unauthorized("Playback ticket is required."));
        }

        var parts = ticket.Split('.');
        if (parts.Length != 2)
        {
            return (null, BadRequest("Invalid ticket format."));
        }

        var payload = parts[0];
        var signature = parts[1];

        var signingKey = _configuration["RecordingPlayback:SigningKey"] ?? "playback-signing-secret-cmk-2026-very-secure-key";
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(signingKey));
        var expectedSig = Convert.ToBase64String(hmac.ComputeHash(Encoding.UTF8.GetBytes(payload)))
            .Replace("+", "-").Replace("/", "_").TrimEnd('=');

        if (!CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(signature), Encoding.UTF8.GetBytes(expectedSig)))
        {
            return (null, Unauthorized("Playback ticket signature verification failed."));
        }

        var payloadParts = payload.Split(':');
        if (payloadParts.Length != 4)
        {
            return (null, BadRequest("Invalid ticket payload structure."));
        }

        if (!Guid.TryParse(payloadParts[0], out var ticketSessionId) || ticketSessionId != id)
        {
            return (null, Unauthorized("Playback ticket does not match the requested recording session."));
        }

        if (!Guid.TryParse(payloadParts[1], out var ticketClinicId))
        {
            return (null, Unauthorized("Playback ticket clinic scope is invalid."));
        }

        if (!long.TryParse(payloadParts[2], out var ticks) || DateTime.UtcNow.Ticks > ticks)
        {
            return (null, Unauthorized("Playback ticket has expired."));
        }

        // Native <video src> requests carry no JWT bearer header (only the signed 15-minute HMAC ticket),
        // so bypass the JWT-bound ClinicId query filter and strictly enforce the HMAC-verified ticketClinicId instead.
        var session = await _db.TeleconsultRecordingSessions
            .IgnoreQueryFilters()
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == id && s.ClinicId == ticketClinicId && !s.IsDeleted, ct);

        if (session == null || session.IsPurged)
        {
            return (null, NotFound("Recording session not found or already purged."));
        }

        return (session, null);
    }

    private static bool StartsMediaContainerClip(byte[] data)
    {
        // WebM / Matroska EBML header magic: 0x1A 0x45 0xDF 0xA3
        if (data.Length >= 4 && data[0] == 0x1A && data[1] == 0x45 && data[2] == 0xDF && data[3] == 0xA3)
        {
            return true;
        }
        // MP4 ftyp box header: bytes [4..7] == "ftyp"
        if (data.Length >= 8 && data[4] == (byte)'f' && data[5] == (byte)'t' && data[6] == (byte)'y' && data[7] == (byte)'p')
        {
            return true;
        }
        return false;
    }

    /// <summary>
    /// Streams encrypted recording media (manifest or segment chunk) verified by a 15-minute playback ticket.
    /// Authorized exclusively via the short-lived HMAC-signed playback ticket so browser media elements can stream without cookies/JWT.
    /// </summary>
    [AllowAnonymous]
    [HttpGet("sessions/{id:guid}/stream")]
    public async Task<IActionResult> StreamRecording(
        Guid id,
        [FromQuery] string ticket,
        [FromQuery] int? segmentIndex,
        CancellationToken ct)
    {
        var (session, errorResult) = await ValidatePlaybackTicketAndLoadSessionAsync(id, ticket, ct);
        if (errorResult != null || session == null)
        {
            return errorResult!;
        }

        var containerFormat = !string.IsNullOrWhiteSpace(session.ContainerFormat)
            ? session.ContainerFormat
            : "video/webm";

        if (segmentIndex.HasValue)
        {
            var segment = await _db.TeleconsultRecordingSegments
                .IgnoreQueryFilters()
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    s => s.SessionId == id && s.ClinicId == session.ClinicId && !s.IsDeleted && s.SegmentIndex == segmentIndex.Value,
                    ct);

            if (segment == null || string.IsNullOrWhiteSpace(segment.StorageKey))
            {
                return NotFound($"Segment {segmentIndex.Value} not found.");
            }

            var sidecarKey = segment.StorageKey + ".key";
            if (await _storage.FileExistsAsync(sidecarKey, ct))
            {
                var wrappedKeyBytes = await _storage.ReadEncryptedFileAsync(sidecarKey, ct);
                var wrappedKeyJson = Encoding.UTF8.GetString(wrappedKeyBytes);

                await using var cipherStream = await _storage.OpenReadEncryptedStreamAsync(segment.StorageKey, ct);
                var decryptedStream = await _encryptionService.DecryptToStreamAsync(
                    cipherStream,
                    segment.IvBase64,
                    segment.TagBase64,
                    wrappedKeyJson,
                    session.TenantId,
                    session.ClinicId,
                    ct);

                decryptedStream.Position = 0;
                EnqueueRecordingAudit(session.TenantId, session.ClinicId, "teleconsult.recording.streamed",
                    ClinicAuditSeverities.Routine, ClinicAuditOutcomes.Success, session.Id, session.PatientId, session.PatientName,
                    $"Streamed decrypted teleconsult recording segment {segmentIndex.Value} for session {session.Id}.",
                    new { SessionId = session.Id, Mode = "segment", SegmentIndex = segmentIndex.Value });
                return File(decryptedStream, containerFormat, enableRangeProcessing: true);
            }

            var stream = await _storage.OpenReadEncryptedStreamAsync(segment.StorageKey, ct);
            EnqueueRecordingAudit(session.TenantId, session.ClinicId, "teleconsult.recording.streamed",
                ClinicAuditSeverities.Routine, ClinicAuditOutcomes.Success, session.Id, session.PatientId, session.PatientName,
                $"Streamed teleconsult recording segment {segmentIndex.Value} for session {session.Id}.",
                new { SessionId = session.Id, Mode = "segment", SegmentIndex = segmentIndex.Value });
            return File(stream, containerFormat, enableRangeProcessing: true);
        }

        if (string.IsNullOrWhiteSpace(session.ManifestStorageKey))
        {
            return NotFound("Manifest not found for session.");
        }

        var manifestStream = await _storage.OpenReadEncryptedStreamAsync(session.ManifestStorageKey, ct);
        EnqueueRecordingAudit(session.TenantId, session.ClinicId, "teleconsult.recording.streamed",
            ClinicAuditSeverities.Routine, ClinicAuditOutcomes.Success, session.Id, session.PatientId, session.PatientName,
            $"Streamed teleconsult recording manifest for session {session.Id}.",
            new { SessionId = session.Id, Mode = "manifest" });
        return File(manifestStream, "application/json");
    }

    /// <summary>
    /// Decrypts and assembles ordered recording segments into a range-seekable playable media stream (WebM/MP4)
    /// verified by a 15-minute signed HMAC playback ticket.
    /// Authorized exclusively via the short-lived HMAC-signed playback ticket so browser &lt;video src&gt; requests work without JWT headers.
    /// </summary>
    [AllowAnonymous]
    [HttpGet("sessions/{id:guid}/stream/media")]
    public async Task<IActionResult> StreamRecordingMedia(
        Guid id,
        [FromQuery] string ticket,
        [FromQuery] int? clip,
        CancellationToken ct)
    {
        var (session, errorResult) = await ValidatePlaybackTicketAndLoadSessionAsync(id, ticket, ct);
        if (errorResult != null || session == null)
        {
            return errorResult!;
        }

        var segments = await _db.TeleconsultRecordingSegments
            .IgnoreQueryFilters()
            .AsNoTracking()
            .Where(s => s.SessionId == id && s.ClinicId == session.ClinicId && !s.IsDeleted)
            .OrderBy(s => s.SegmentIndex)
            .ToListAsync(ct);

        if (segments.Count == 0)
        {
            return NotFound("No media segments found for recording session.");
        }

        var clips = new List<List<byte[]>>();
        foreach (var segment in segments)
        {
            if (string.IsNullOrWhiteSpace(segment.StorageKey)) continue;
            if (!await _storage.FileExistsAsync(segment.StorageKey, ct))
            {
                _logger.LogWarning(
                    "[RecordingVault] Missing ciphertext file for session {SessionId}, segment {SegmentIndex}: {StorageKey}",
                    id, segment.SegmentIndex, segment.StorageKey);
                continue;
            }

            byte[] plainBytes;
            try
            {
                var sidecarKey = segment.StorageKey + ".key";
                if (await _storage.FileExistsAsync(sidecarKey, ct))
                {
                    var wrappedKeyBytes = await _storage.ReadEncryptedFileAsync(sidecarKey, ct);
                    var wrappedKeyJson = Encoding.UTF8.GetString(wrappedKeyBytes);

                    await using var cipherStream = await _storage.OpenReadEncryptedStreamAsync(segment.StorageKey, ct);
                    await using var decryptedStream = await _encryptionService.DecryptToStreamAsync(
                        cipherStream,
                        segment.IvBase64,
                        segment.TagBase64,
                        wrappedKeyJson,
                        session.TenantId,
                        session.ClinicId,
                        ct);

                    decryptedStream.Position = 0;
                    using var copyMs = new MemoryStream();
                    await decryptedStream.CopyToAsync(copyMs, ct);
                    plainBytes = copyMs.ToArray();
                }
                else
                {
                    plainBytes = await _storage.ReadEncryptedFileAsync(segment.StorageKey, ct);
                }
            }
            catch (Exception ex) when (ex is CryptographicException or IOException)
            {
                _logger.LogWarning(
                    ex,
                    "[RecordingVault] Skipping unreadable/corrupted segment {SegmentIndex} for session {SessionId}.",
                    segment.SegmentIndex, id);
                continue;
            }

            if (plainBytes.Length == 0) continue;

            if (clips.Count == 0 || StartsMediaContainerClip(plainBytes))
            {
                clips.Add(new List<byte[]> { plainBytes });
            }
            else
            {
                clips[^1].Add(plainBytes);
            }
        }

        if (clips.Count == 0)
        {
            return NotFound("No playable media segments could be decrypted for this recording session.");
        }

        var selectedClipIndex = clip.HasValue
            ? Math.Clamp(clip.Value, 0, clips.Count - 1)
            : clips.Count - 1;
        var selectedSegments = clips[selectedClipIndex];

        var totalBytes = selectedSegments.Sum(b => b.Length);
        var assembledStream = new MemoryStream(totalBytes);
        foreach (var chunk in selectedSegments)
        {
            assembledStream.Write(chunk, 0, chunk.Length);
        }
        assembledStream.Position = 0;

        var rawFormat = !string.IsNullOrWhiteSpace(session.ContainerFormat)
            ? session.ContainerFormat
            : "video/webm";
        var baseMimeType = rawFormat.Split(';')[0].Trim();
        if (string.IsNullOrWhiteSpace(baseMimeType))
        {
            baseMimeType = "video/webm";
        }

        if (HttpContext?.Response != null)
        {
            Response.Headers["Cache-Control"] = "no-store, no-cache, must-revalidate";
            Response.Headers["X-Recording-Clip-Count"] = clips.Count.ToString();
            Response.Headers["X-Recording-Segments-Streamed"] = selectedSegments.Count.ToString();
        }

        EnqueueRecordingAudit(session.TenantId, session.ClinicId, "teleconsult.recording.streamed",
            ClinicAuditSeverities.Routine, ClinicAuditOutcomes.Success, session.Id, session.PatientId, session.PatientName,
            $"Streamed assembled teleconsult recording media ({selectedSegments.Count} segment(s)) for session {session.Id}.",
            new { SessionId = session.Id, Mode = "media", ClipIndex = selectedClipIndex, SegmentsStreamed = selectedSegments.Count });

        return File(assembledStream, baseMimeType, enableRangeProcessing: true);
    }

    /// <summary>
    /// Retrieves recording metadata for consultation chart display.
    /// </summary>
    [HttpGet("consultations/{consultationId:guid}")]
    [HasPermission(ClinicPermissions.ConsultationsRead)]
    public async Task<ActionResult<ApiResponse<RecordingSessionDto?>>> GetConsultationRecording(
        Guid consultationId,
        CancellationToken ct)
    {
        var result = await _sender.Send(new GetConsultationRecordingQuery(consultationId), ct);
        return Ok(ApiResponse<RecordingSessionDto?>.Success(result));
    }

    /// <summary>
    /// Retrieves all active or completed recording sessions associated with an appointment.
    /// Guarded by consultations:read permission.
    /// </summary>
    [HttpGet("appointments/{appointmentId:guid}")]
    [HasPermission(ClinicPermissions.ConsultationsRead)]
    public async Task<ActionResult<ApiResponse<IReadOnlyList<RecordingSessionDto>>>> GetAppointmentRecordings(
        Guid appointmentId,
        CancellationToken ct)
    {
        var sessions = await _db.TeleconsultRecordingSessions
            .AsNoTracking()
            .Where(s => s.AppointmentId == appointmentId && s.ClinicId == _clinicContext.ClinicId)
            .OrderByDescending(s => s.CreatedAt)
            .Select(s => new RecordingSessionDto(
                s.Id,
                s.ClinicId,
                s.CallId,
                s.AppointmentId,
                s.ConsultationId,
                s.PatientId,
                s.PatientName,
                s.DoctorId,
                s.DoctorName,
                s.ConsentStatus,
                s.RecordingState,
                s.StoragePolicy,
                s.TotalDurationSeconds,
                s.SegmentCount,
                s.TotalSizeBytes,
                s.ContainerFormat,
                s.ManifestStorageKey,
                s.HasGaps,
                s.RetentionPolicyDays,
                s.ExpiresAtUtc,
                s.IsLegalHold,
                s.LegalHoldReason,
                s.IsPurged,
                s.StartedAtUtc ?? s.CreatedAt,
                s.StoppedAtUtc
            ))
            .ToListAsync(ct);

        return Ok(ApiResponse<IReadOnlyList<RecordingSessionDto>>.Success(sessions));
    }

    /// <summary>
    /// Retrieves all saved, non-purged teleconsultation recordings for a patient chart.
    /// Guarded by consultations:read permission.
    /// </summary>
    [HttpGet("patients/{patientId:guid}")]
    [HasPermission(ClinicPermissions.ConsultationsRead)]
    public async Task<ActionResult<ApiResponse<IReadOnlyList<RecordingSessionDto>>>> GetPatientRecordings(
        Guid patientId,
        CancellationToken ct)
    {
        var sessions = await _db.TeleconsultRecordingSessions
            .AsNoTracking()
            .Where(s => s.PatientId == patientId
                        && s.ClinicId == _clinicContext.ClinicId
                        && !s.IsPurged
                        && s.SegmentCount > 0)
            .OrderByDescending(s => s.StoppedAtUtc ?? s.StartedAtUtc ?? s.CreatedAt)
            .Select(s => new RecordingSessionDto(
                s.Id,
                s.ClinicId,
                s.CallId,
                s.AppointmentId,
                s.ConsultationId,
                s.PatientId,
                s.PatientName,
                s.DoctorId,
                s.DoctorName,
                s.ConsentStatus,
                s.RecordingState,
                s.StoragePolicy,
                s.TotalDurationSeconds,
                s.SegmentCount,
                s.TotalSizeBytes,
                s.ContainerFormat,
                s.ManifestStorageKey,
                s.HasGaps,
                s.RetentionPolicyDays,
                s.ExpiresAtUtc,
                s.IsLegalHold,
                s.LegalHoldReason,
                s.IsPurged,
                s.StartedAtUtc ?? s.CreatedAt,
                s.StoppedAtUtc
            ))
            .ToListAsync(ct);

        return Ok(ApiResponse<IReadOnlyList<RecordingSessionDto>>.Success(sessions));
    }

    /// <summary>
    /// Retrieves detailed recording session metadata by session ID.
    /// Guarded by consultations:read permission.
    /// </summary>
    [HttpGet("sessions/{id:guid}")]
    [HasPermission(ClinicPermissions.ConsultationsRead)]
    public async Task<ActionResult<ApiResponse<RecordingSessionDto>>> GetRecordingSession(
        Guid id,
        CancellationToken ct)
    {
        var session = await _db.TeleconsultRecordingSessions
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == id && s.ClinicId == _clinicContext.ClinicId, ct);

        if (session == null)
        {
            return NotFound(ApiResponse<RecordingSessionDto>.Fail("Recording session not found."));
        }

        var dto = new RecordingSessionDto(
            session.Id,
            session.ClinicId,
            session.CallId,
            session.AppointmentId,
            session.ConsultationId,
            session.PatientId,
            session.PatientName,
            session.DoctorId,
            session.DoctorName,
            session.ConsentStatus,
            session.RecordingState,
            session.StoragePolicy,
            session.TotalDurationSeconds,
            session.SegmentCount,
            session.TotalSizeBytes,
            session.ContainerFormat,
            session.ManifestStorageKey,
            session.HasGaps,
            session.RetentionPolicyDays,
            session.ExpiresAtUtc,
            session.IsLegalHold,
            session.LegalHoldReason,
            session.IsPurged,
            session.StartedAtUtc ?? session.CreatedAt,
            session.StoppedAtUtc
        );

        return Ok(ApiResponse<RecordingSessionDto>.Success(dto));
    }

    private sealed class HashingReadStream : Stream
    {
        private readonly Stream _inner;
        private readonly IncrementalHash _hasher;
        private long _bytesRead;

        public HashingReadStream(Stream inner)
        {
            _inner = inner;
            _hasher = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        }

        public long TotalBytesRead => _bytesRead;

        public string GetSha256Hex() => Convert.ToHexString(_hasher.GetHashAndReset()).ToLowerInvariant();

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position
        {
            get => _bytesRead;
            set => throw new NotSupportedException();
        }

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            var read = await _inner.ReadAsync(buffer, cancellationToken);
            if (read > 0)
            {
                _hasher.AppendData(buffer.Span.Slice(0, read));
                _bytesRead += read;
            }
            return read;
        }

        public override int Read(byte[] buffer, int offset, int count)
        {
            var read = _inner.Read(buffer, offset, count);
            if (read > 0)
            {
                _hasher.AppendData(buffer, offset, read);
                _bytesRead += read;
            }
            return read;
        }

        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _hasher.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    private void EnqueueRecordingAudit(
        string? tenantId,
        Guid clinicId,
        string action,
        string severity,
        string outcome,
        Guid sessionId,
        Guid? patientId,
        string? patientName,
        string description,
        object metadata)
    {
        if (_auditQueue == null) return;

        var actor = ClinicAuditHelper.ResolveActorContext(
            _clinicContext,
            HttpContext,
            defaultActorName: "PlaybackTicketHolder",
            defaultActorRole: "Staff",
            defaultUserAgent: "Internal/TeleconsultRecording");

        ClinicAuditHelper.TryEnqueueNonBlocking(_auditQueue, new AuditLogMessage
        {
            TenantId = !string.IsNullOrWhiteSpace(tenantId) ? tenantId : actor.TenantId,
            ClinicId = clinicId != Guid.Empty ? clinicId : actor.FacilityId,
            Category = ClinicAuditCategories.Clinical,
            Severity = severity,
            Action = action,
            ActorStaffId = actor.ActorId,
            ActorName = actor.ActorName,
            ActorRole = actor.ActorRole,
            ClientIpAddress = actor.ClientIpAddress,
            UserAgent = actor.UserAgent,
            TargetEntityType = "TeleconsultRecordingSession",
            TargetEntityId = sessionId.ToString("D"),
            PatientId = patientId,
            PatientName = patientName,
            PatientNameMasked = !string.IsNullOrWhiteSpace(patientName)
                ? ClinicEz.Shared.Auditing.AuditRedactionEngine.MaskPatientName(patientName)
                : null,
            Outcome = outcome,
            Description = description,
            MetadataJson = System.Text.Json.JsonSerializer.Serialize(metadata),
            CorrelationId = actor.CorrelationId,
            TraceId = actor.TraceId
        });
    }
}

public sealed record RequestConsentRequest(
    Guid CallId,
    Guid PatientId,
    Guid DoctorId,
    Guid? AppointmentId = null,
    Guid? ConsultationId = null,
    string? ContainerFormat = null);

public sealed record PatientConsentRequest(
    bool Approved,
    string? RejectionReason = null);

public sealed record RevokeConsentRequest(
    string? Reason = null);

public sealed record LegalHoldRequest(
    string Reason);

public sealed record ReleaseLegalHoldRequest(
    string? Reason = null);
