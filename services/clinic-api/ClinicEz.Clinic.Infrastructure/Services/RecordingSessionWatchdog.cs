using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.TeleconsultRecordings.DTOs;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Interop;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Services;

public sealed record RecordingWatchdogSweepResult(
    int InspectedCount,
    int AutoFinalizedCount,
    int AutoAbortedCount,
    int StillActiveCount,
    int ErrorCount);

public interface IRecordingSessionWatchdog
{
    TimeSpan IdleTimeout { get; }
    Task<RecordingWatchdogSweepResult> SweepStaleSessionsAsync(DateTime? utcNow = null, CancellationToken ct = default);
}

/// <summary>
/// Phase 1 resilience watchdog owned by clinic-api.
/// Keeps active recording sessions alive while participants are connected or briefly reconnecting
/// (&lt; IdleTimeout, default 60s), and automatically finalizes orphaned sessions into the clinic's
/// encrypted vault (manifest.cez + retention schedule + WORM audit log) once inactivity exceeds the timeout.
/// </summary>
public sealed class RecordingSessionWatchdog : BackgroundService, IRecordingSessionWatchdog
{
    public const int DefaultIdleTimeoutSeconds = 60;
    public const int DefaultSweepIntervalSeconds = 15;

    private readonly IServiceProvider _serviceProvider;
    private readonly ILogger<RecordingSessionWatchdog> _logger;
    private readonly TimeSpan _idleTimeout;
    private readonly TimeSpan _sweepInterval;

    public RecordingSessionWatchdog(
        IServiceProvider serviceProvider,
        IConfiguration configuration,
        ILogger<RecordingSessionWatchdog> logger)
    {
        _serviceProvider = serviceProvider;
        _logger = logger;

        var idleSec = configuration.GetValue<int?>("RecordingWatchdog:IdleTimeoutSeconds") ?? DefaultIdleTimeoutSeconds;
        var sweepSec = configuration.GetValue<int?>("RecordingWatchdog:SweepIntervalSeconds") ?? DefaultSweepIntervalSeconds;

        _idleTimeout = TimeSpan.FromSeconds(Math.Max(5, idleSec));
        _sweepInterval = TimeSpan.FromSeconds(Math.Max(5, sweepSec));
    }

    public TimeSpan IdleTimeout => _idleTimeout;

    public async Task<RecordingWatchdogSweepResult> SweepStaleSessionsAsync(
        DateTime? utcNow = null,
        CancellationToken ct = default)
    {
        var now = utcNow ?? DateTime.UtcNow;

        List<Guid> candidateIds;
        using (var discoveryScope = _serviceProvider.CreateScope())
        {
            var db = discoveryScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            candidateIds = await db.TeleconsultRecordingSessions
                .IgnoreQueryFilters()
                .AsNoTracking()
                .Where(s => !s.IsDeleted
                            && !s.IsPurged
                            && (s.RecordingState == "Recording"
                                || s.RecordingState == "ReadyToRecord"
                                || s.RecordingState == "Paused"))
                .OrderBy(s => s.CreatedAt)
                .Take(100)
                .Select(s => s.Id)
                .ToListAsync(ct);
        }

        var autoFinalized = 0;
        var autoAborted = 0;
        var stillActive = 0;
        var errors = 0;

        foreach (var sessionId in candidateIds)
        {
            if (ct.IsCancellationRequested) break;

            try
            {
                using var sessionScope = _serviceProvider.CreateScope();
                var db = sessionScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
                var storage = sessionScope.ServiceProvider.GetRequiredService<IClinicStorageService>();

                var session = await db.TeleconsultRecordingSessions
                    .IgnoreQueryFilters()
                    .Include(s => s.Segments)
                    .FirstOrDefaultAsync(s => s.Id == sessionId && !s.IsDeleted && !s.IsPurged, ct);

                if (session == null) continue;

                // Re-check state inside isolated scope to avoid race with explicit client finalization
                if (!string.Equals(session.RecordingState, "Recording", StringComparison.OrdinalIgnoreCase) &&
                    !string.Equals(session.RecordingState, "ReadyToRecord", StringComparison.OrdinalIgnoreCase) &&
                    !string.Equals(session.RecordingState, "Paused", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var orderedSegments = session.Segments
                    .Where(seg => !seg.IsDeleted)
                    .OrderBy(seg => seg.SegmentIndex)
                    .ToList();

                var lastActivityUtc = orderedSegments.Count > 0
                    ? orderedSegments.Max(seg => seg.ReceivedAtUtc)
                    : (session.StartedAtUtc ?? session.PatientConsentAtUtc ?? session.ClinicianConsentAtUtc ?? session.CreatedAt);

                var idleDuration = now - lastActivityUtc;
                if (idleDuration < _idleTimeout)
                {
                    stillActive++;
                    continue;
                }

                var idleSeconds = (int)Math.Round(idleDuration.TotalSeconds);

                if (orderedSegments.Count > 0)
                {
                    var hasGaps = false;
                    for (var i = 0; i < orderedSegments.Count; i++)
                    {
                        if (orderedSegments[i].SegmentIndex != i)
                        {
                            hasGaps = true;
                            break;
                        }
                    }

                    var totalSizeBytes = orderedSegments.Sum(s => s.SizeBytes);
                    var totalDurationMs = orderedSegments.Sum(s => s.DurationMs);
                    var totalDurationSec = (int)Math.Round((double)totalDurationMs / 1000);

                    var manifestObj = new RecordingManifest(
                        SessionId: session.Id,
                        ClinicId: session.ClinicId,
                        CallId: session.CallId,
                        ContainerFormat: session.ContainerFormat,
                        TotalDurationSeconds: totalDurationSec,
                        SegmentCount: orderedSegments.Count,
                        TotalSizeBytes: totalSizeBytes,
                        HasGaps: hasGaps,
                        Segments: orderedSegments.Select(s => new RecordingManifestSegmentItem(
                            s.SegmentIndex,
                            s.DurationMs,
                            s.StorageKey,
                            s.SizeBytes,
                            s.Sha256Checksum,
                            s.IvBase64,
                            s.TagBase64
                        )).ToList(),
                        CreatedAtUtc: now
                    );

                    var manifestJson = JsonSerializer.Serialize(manifestObj, InteropJson.Options);
                    var manifestBytes = Encoding.UTF8.GetBytes(manifestJson);
                    var manifestKey = $"{session.TenantId}/{session.ClinicId}/{session.Id}/manifest.cez";

                    await storage.SaveEncryptedFileAsync(manifestKey, manifestBytes, ct);

                    session.HasGaps = hasGaps;
                    session.TotalSizeBytes = totalSizeBytes;
                    session.TotalDurationSeconds = totalDurationSec;
                    session.SegmentCount = orderedSegments.Count;
                    session.ManifestStorageKey = manifestKey;
                    session.RecordingState = "Completed";
                    session.ConsentStatus = "Revoked";
                    session.StoppedAtUtc = lastActivityUtc;
                    session.ExpiresAtUtc = session.RetentionPolicyDays > 0
                        ? now.AddDays(session.RetentionPolicyDays)
                        : null;

                    db.AuditEntries.Add(new AuditEntry
                    {
                        Id = Guid.NewGuid(),
                        TenantId = session.TenantId,
                        ClinicId = session.ClinicId,
                        Timestamp = now,
                        Category = ClinicAuditCategories.Operations,
                        Severity = ClinicAuditSeverities.Urgent,
                        Action = "teleconsult.recording.auto_finalized",
                        ActorName = "System.RecordingWatchdog",
                        ActorRole = "System",
                        TargetEntityType = "TeleconsultRecordingSession",
                        TargetEntityId = session.Id.ToString(),
                        PatientId = session.PatientId,
                        Outcome = ClinicAuditOutcomes.Success,
                        Description =
                            $"Recording session {session.Id} auto-finalized by watchdog after {idleSeconds}s of inactivity ({orderedSegments.Count} segments, {totalDurationSec}s, {totalSizeBytes} bytes). HasGaps: {hasGaps}.",
                        MetadataJson = JsonSerializer.Serialize(new
                        {
                            SessionId = session.Id,
                            session.CallId,
                            Reason = "IdleTimeoutAfterParticipantDisconnect",
                            IdleSeconds = idleSeconds,
                            IdleTimeoutSeconds = (int)_idleTimeout.TotalSeconds,
                            session.SegmentCount,
                            session.TotalDurationSeconds,
                            session.TotalSizeBytes,
                            session.HasGaps,
                            ManifestKey = manifestKey,
                            session.ExpiresAtUtc
                        })
                    });

                    await db.SaveChangesAsync(ct);
                    autoFinalized++;

                    _logger.LogInformation(
                        "[RecordingWatchdog] Auto-finalized orphaned recording session {SessionId} (Clinic {ClinicId}) after {IdleSeconds}s idle with {SegmentCount} segments.",
                        session.Id, session.ClinicId, idleSeconds, orderedSegments.Count);
                }
                else
                {
                    session.RecordingState = "Aborted";
                    session.ConsentStatus = "Revoked";
                    session.StoppedAtUtc = now;

                    db.AuditEntries.Add(new AuditEntry
                    {
                        Id = Guid.NewGuid(),
                        TenantId = session.TenantId,
                        ClinicId = session.ClinicId,
                        Timestamp = now,
                        Category = ClinicAuditCategories.Operations,
                        Severity = ClinicAuditSeverities.Routine,
                        Action = "teleconsult.recording.auto_aborted",
                        ActorName = "System.RecordingWatchdog",
                        ActorRole = "System",
                        TargetEntityType = "TeleconsultRecordingSession",
                        TargetEntityId = session.Id.ToString(),
                        PatientId = session.PatientId,
                        Outcome = ClinicAuditOutcomes.Success,
                        Description =
                            $"Recording session {session.Id} auto-aborted by watchdog after {idleSeconds}s of inactivity with zero uploaded segments.",
                        MetadataJson = JsonSerializer.Serialize(new
                        {
                            SessionId = session.Id,
                            session.CallId,
                            Reason = "IdleTimeoutNoSegments",
                            IdleSeconds = idleSeconds,
                            IdleTimeoutSeconds = (int)_idleTimeout.TotalSeconds
                        })
                    });

                    await db.SaveChangesAsync(ct);
                    autoAborted++;

                    _logger.LogInformation(
                        "[RecordingWatchdog] Auto-aborted empty orphaned recording session {SessionId} (Clinic {ClinicId}) after {IdleSeconds}s idle.",
                        session.Id, session.ClinicId, idleSeconds);
                }
            }
            catch (Exception ex)
            {
                errors++;
                _logger.LogError(ex, "[RecordingWatchdog] Failed to sweep stale recording session {SessionId}.", sessionId);
            }
        }

        return new RecordingWatchdogSweepResult(
            InspectedCount: candidateIds.Count,
            AutoFinalizedCount: autoFinalized,
            AutoAbortedCount: autoAborted,
            StillActiveCount: stillActive,
            ErrorCount: errors);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _logger.LogInformation(
            "[RecordingWatchdog] Started (IdleTimeout={IdleTimeoutSeconds}s, SweepInterval={SweepIntervalSeconds}s).",
            (int)_idleTimeout.TotalSeconds,
            (int)_sweepInterval.TotalSeconds);

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await SweepStaleSessionsAsync(ct: stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "[RecordingWatchdog] Unexpected error during stale session sweep.");
            }

            try
            {
                await Task.Delay(_sweepInterval, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
        }
    }
}
