using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.V1Sync.Api.Data;
using ClinicEz.V1Sync.Api.Models;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Npgsql;
using NpgsqlTypes;

namespace ClinicEz.V1Sync.Api.Services;

/// <summary>
/// Track 1 (clinic-api / CLINICEZ-CLINIC_DB) migration & indefinite one-way sync engine.
/// Completely decoupled from clinic-api: connects directly to V1Source (read-only),
/// ClinicDb (target), and SyncLedgerDb.
/// </summary>
public sealed class Track1ClinicSyncEngine
{
    private const int DefaultBatchSize = 200;
    private static readonly TimeSpan ManilaOffset = TimeSpan.FromHours(8);
    private static readonly AsyncLocal<RunProgressState?> ActiveRunProgress = new();

    private sealed class RunProgressState
    {
        public Guid RunId { get; init; }
        public int BatchSize { get; init; }
        public Stopwatch Stopwatch { get; init; } = null!;
        public SyncRunSummary Summary { get; init; } = null!;
        public bool TrackLiveProgress { get; init; }
        public bool ForceRemigrate { get; init; }
        public string[] AcceptableTenantIds { get; set; } = Array.Empty<string>();
        public int StageIndex { get; set; }
        public int TotalStages { get; set; }
        public string StageName { get; set; } = string.Empty;
        public long LastFlushElapsedMs { get; set; } = -1000;
    }

    private int EffectiveBatchSize => ActiveRunProgress.Value?.BatchSize ?? DefaultBatchSize;
    private bool IsForceRemigrate => ActiveRunProgress.Value?.ForceRemigrate == true;

    private string[] GetAcceptableTenantIds(SyncBinding binding)
    {
        var active = ActiveRunProgress.Value?.AcceptableTenantIds;
        if (active is { Length: > 0 }) return active;
        return string.IsNullOrWhiteSpace(binding.V2TenantId)
            ? Array.Empty<string>()
            : new[] { binding.V2TenantId! };
    }

    private static string[] BuildAcceptableTenantIds(params string?[] candidates) =>
        candidates
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => s!.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();

    /// <summary>
    /// Resolves the canonical Tenant GUID for <see cref="SyncBinding.V2ClinicId"/> from <c>public."Settings"</c>.
    /// Existing Track 1 bindings created in admin-web may store the tenant slug (e.g. "ustp-cdo") in
    /// <see cref="SyncBinding.V2TenantId"/>, whereas <c>clinic-api</c>, <c>interop-hub</c>, and <c>portal-api</c>
    /// require the canonical Tenant GUID for document attestations and facility identity validation.
    /// Falls back cleanly to <paramref name="binding"/> when <c>public."Settings"</c> is absent in test schemas.
    /// </summary>
    private static async Task<(SyncBinding EffectiveBinding, string[] AcceptableTenantIds)> ResolveEffectiveBindingAsync(
        NpgsqlConnection v2,
        SyncBinding binding,
        CancellationToken ct)
    {
        var rawTenantId = binding.V2TenantId?.Trim();
        if (!binding.V2ClinicId.HasValue || string.IsNullOrWhiteSpace(rawTenantId))
        {
            return (binding, BuildAcceptableTenantIds(rawTenantId));
        }

        if (Guid.TryParse(rawTenantId, out var parsed))
        {
            var normalized = parsed.ToString("D");
            return (binding with { V2TenantId = normalized }, BuildAcceptableTenantIds(normalized, rawTenantId));
        }

        try
        {
            await using var cmd = new NpgsqlCommand("""
                SELECT "TenantId"
                FROM public."Settings"
                WHERE "ClinicId" = @cid AND "IsDeleted" = false
                LIMIT 1
                """, v2);
            cmd.Parameters.AddWithValue("cid", binding.V2ClinicId.Value);
            var resolved = await cmd.ExecuteScalarAsync(ct) as string;
            if (!string.IsNullOrWhiteSpace(resolved) && Guid.TryParse(resolved.Trim(), out var canonicalGuid))
            {
                var canonical = canonicalGuid.ToString("D");
                return (binding with { V2TenantId = canonical }, BuildAcceptableTenantIds(canonical, rawTenantId));
            }
        }
        catch (PostgresException ex) when (ex.SqlState is "42P01" or "42703")
        {
            // Isolated test schemas without public."Settings" fall back cleanly to binding.V2TenantId
        }

        return (binding, BuildAcceptableTenantIds(rawTenantId));
    }

    private static async Task ClearStalePendingAttestationOutboxAsync(
        NpgsqlConnection v2,
        IReadOnlyCollection<Guid> documentIds,
        CancellationToken ct)
    {
        if (documentIds.Count == 0) return;

        try
        {
            await using var cmd = new NpgsqlCommand("""
                DELETE FROM public.interop_outbox
                WHERE "Type" = 'document.attestation.published'
                  AND "DispatchedAtUtc" IS NULL
                  AND "CorrelationId" = ANY(@ids)
                """, v2);
            cmd.Parameters.AddWithValue("ids", documentIds.Distinct().ToArray());
            await cmd.ExecuteNonQueryAsync(ct);
        }
        catch (PostgresException ex) when (ex.SqlState is "42P01" or "42703")
        {
            // Isolated test schemas without interop_outbox skip outbox cleanup cleanly
        }
    }

    private async Task BeginStageAsync(
        int stageIndex,
        int totalStages,
        string stageName,
        int totalItems,
        CancellationToken ct)
    {
        var state = ActiveRunProgress.Value;
        if (state is null) return;

        state.StageIndex = stageIndex;
        state.TotalStages = totalStages;
        state.StageName = stageName;
        state.Summary.StageIndex = stageIndex;
        state.Summary.TotalStages = totalStages;
        state.Summary.CurrentStage = stageName;
        state.Summary.ProcessedItems = 0;
        state.Summary.TotalItems = totalItems;
        state.Summary.DurationMs = state.Stopwatch.ElapsedMilliseconds;
        state.Summary.PercentComplete = totalStages > 0
            ? Math.Clamp((int)Math.Floor(((stageIndex - 1) / (double)totalStages) * 100.0), 0, 99)
            : 0;
        state.Summary.LastProgressAtUtc = DateTimeOffset.UtcNow;

        var totalBatches = totalItems > 0 ? (int)Math.Ceiling(totalItems / (double)state.BatchSize) : 0;
        state.Summary.AppendVerboseLog(
            $"Stage {stageIndex}/{totalStages}: {stageName} — starting ({totalItems:N0} patient(s), {totalBatches} batch(es) of {state.BatchSize})");

        if (state.TrackLiveProgress)
        {
            state.LastFlushElapsedMs = state.Stopwatch.ElapsedMilliseconds;
            await _ledger.UpdateRunProgressAsync(state.RunId, state.Summary, ct);
        }
    }

    private async Task ReportBatchProgressAsync(
        int processedInStage,
        int totalInStage,
        int batchNumber,
        int totalBatches,
        bool forceFlush,
        CancellationToken ct)
    {
        var state = ActiveRunProgress.Value;
        if (state is null) return;

        state.Summary.ProcessedItems = processedInStage;
        state.Summary.TotalItems = totalInStage;
        state.Summary.DurationMs = state.Stopwatch.ElapsedMilliseconds;
        state.Summary.LastProgressAtUtc = DateTimeOffset.UtcNow;

        if (state.TotalStages > 0)
        {
            var stageFraction = totalInStage > 0 ? Math.Clamp(processedInStage / (double)totalInStage, 0.0, 1.0) : 1.0;
            var overall = ((Math.Max(0, state.StageIndex - 1) + stageFraction) / state.TotalStages) * 100.0;
            state.Summary.PercentComplete = Math.Clamp((int)Math.Floor(overall), 0, 99);
        }

        var totals = state.Summary.Entities.Values;
        var createdSum = totals.Sum(e => e.Created);
        var updatedSum = totals.Sum(e => e.Updated);
        var unchangedSum = totals.Sum(e => e.Unchanged);
        var skippedSum = totals.Sum(e => e.SkippedV2Wins);
        state.Summary.AppendVerboseLog(
            $"Stage {state.StageIndex}/{state.TotalStages} batch {batchNumber}/{totalBatches} ({processedInStage:N0}/{totalInStage:N0}) — +{createdSum:N0} added, {updatedSum:N0} updated, {unchangedSum:N0} unchanged, {skippedSum:N0} kept v2");

        if (state.TrackLiveProgress &&
            (forceFlush || state.Stopwatch.ElapsedMilliseconds - state.LastFlushElapsedMs >= 300))
        {
            state.LastFlushElapsedMs = state.Stopwatch.ElapsedMilliseconds;
            await _ledger.UpdateRunProgressAsync(state.RunId, state.Summary, ct);
        }
    }

    private async IAsyncEnumerable<int[]> EnumerateBatchesAsync(
        IReadOnlyList<int> ids,
        [EnumeratorCancellation] CancellationToken ct)
    {
        var batchSize = EffectiveBatchSize;
        var totalBatches = ids.Count > 0 ? (int)Math.Ceiling(ids.Count / (double)batchSize) : 0;
        var processed = 0;
        var batchNumber = 0;
        foreach (var chunk in ids.Chunk(batchSize))
        {
            ct.ThrowIfCancellationRequested();
            batchNumber++;
            yield return chunk;
            processed += chunk.Length;
            await ReportBatchProgressAsync(processed, ids.Count, batchNumber, totalBatches, processed >= ids.Count, ct);
        }
    }

    private readonly SyncConnectionFactory _connections;
    private readonly SyncLedgerRepository _ledger;
    private readonly ILogger<Track1ClinicSyncEngine> _logger;
    private readonly ScopedCdcIdResolver _cdcResolver;

    public Track1ClinicSyncEngine(
        SyncConnectionFactory connections,
        SyncLedgerRepository ledger,
        ILogger<Track1ClinicSyncEngine> logger,
        ScopedCdcIdResolver? cdcResolver = null)
    {
        _connections = connections;
        _ledger = ledger;
        _logger = logger;
        _cdcResolver = cdcResolver ?? new ScopedCdcIdResolver();
    }

    public async Task<SyncRunRecord> RunAsync(
        SyncBinding binding,
        string mode,
        int? sampleLimit,
        bool forceV1OnConflict,
        string triggeredBy,
        CancellationToken ct,
        Guid? existingRunId = null,
        int? batchSizeOverride = null,
        bool forceRemigrate = false)
    {
        if (!binding.V1ClinicId.HasValue || string.IsNullOrWhiteSpace(binding.V2TenantId) || !binding.V2ClinicId.HasValue)
        {
            throw new InvalidOperationException(
                "Track 1 binding requires explicit V1ClinicId, V2TenantId, and V2ClinicId.");
        }

        var isDryRun = string.Equals(mode, SyncRunMode.DryRun, StringComparison.OrdinalIgnoreCase);
        var isIncremental = string.Equals(mode, SyncRunMode.Incremental, StringComparison.OrdinalIgnoreCase);
        var isFinalSweep = string.Equals(mode, SyncRunMode.FinalSweep, StringComparison.OrdinalIgnoreCase);
        var effectiveBatchSize = Math.Clamp(batchSizeOverride ?? binding.BatchSize, 10, 1000);
        var summary = new SyncRunSummary
        {
            Track = binding.Track,
            Mode = mode,
            SampleLimit = sampleLimit,
            BatchSize = effectiveBatchSize,
            CurrentStage = "Preparing cohort & custom fields...",
            StageIndex = 0,
            TotalStages = 9,
            PercentComplete = 0,
            LastProgressAtUtc = DateTimeOffset.UtcNow
        };
        summary.AppendVerboseLog($"Initialized Track 1 {mode} (batch size: {effectiveBatchSize}, dryRun: {isDryRun}, forceRemigrate: {forceRemigrate})");
        if (forceRemigrate)
        {
            summary.Notes.Add("Force Re-Migrate enabled: previously v1-migrated records will be re-applied and clinical documents queued for fresh attestation without touching non-migrated v2 records.");
        }

        var runId = existingRunId ?? await _ledger.StartRunAsync(binding.Id, mode, sampleLimit, triggeredBy, ct, summary);
        var sw = Stopwatch.StartNew();
        var prevProgress = ActiveRunProgress.Value;
        var runState = new RunProgressState
        {
            RunId = runId,
            BatchSize = effectiveBatchSize,
            Stopwatch = sw,
            Summary = summary,
            TrackLiveProgress = !isIncremental,
            ForceRemigrate = forceRemigrate,
            AcceptableTenantIds = BuildAcceptableTenantIds(binding.V2TenantId)
        };
        ActiveRunProgress.Value = runState;

        try
        {
            if (!isIncremental)
            {
                await _ledger.UpdateRunProgressAsync(runId, summary, ct);
            }
            await using var v1 = await _connections.OpenV1SourceAsync(ct);
            await using var v2 = await _connections.OpenClinicDbAsync(ct);

            var (effectiveBinding, acceptableTenantIds) = await ResolveEffectiveBindingAsync(v2, binding, ct);
            binding = effectiveBinding;
            runState.AcceptableTenantIds = acceptableTenantIds;

            var startSeq = await _ledger.GetCursorAsync(binding.Id, ct);
            var (changelogExists, rawMaxSeq, safeMaxSeq) = await ReadV1ChangelogBoundsAsync(v1, ct);
            if (changelogExists && startSeq > rawMaxSeq)
            {
                _logger.LogWarning(
                    "Track 1 detected v1 changelog sequence reset for binding {BindingId} (cursor #{StartSeq} > max #{RawMaxSeq}); resetting cursor to 0.",
                    binding.Id, startSeq, rawMaxSeq);
                startSeq = 0;
                if (!isDryRun)
                {
                    await _ledger.UpdateCursorAsync(binding.Id, 0, ct, allowReset: true);
                }
            }
            var maxSeq = safeMaxSeq;
            summary.StartChangelogSeq = startSeq;
            summary.EndChangelogSeq = maxSeq;

            // 1. Auto-provision lossless CustomFieldDefinitions (university_ustp + patient_intake_contacts + 9 dynamic v1 fields)
            //    and reconcile any duplicate/alias definitions & legacy patient CustomFields payloads.
            var (provisionedFields, discoveredCustomFieldAliases) = await ProvisionCustomFieldDefinitionsAsync(v1, v2, binding, isDryRun, summary, ct);
            summary.CustomFieldsProvisioned.AddRange(provisionedFields);
            await ReconcileExistingPatientCustomFieldsAsync(v2, binding, discoveredCustomFieldAliases, isDryRun, summary, ct);

            var systems = await LoadV1LookupIntStringAsync(v1, """SELECT id, name FROM public."System" """, ct);
            var fileTypes = await LoadV1LookupIntStringAsync(v1, """SELECT id, name FROM public."FileType" """, ct);
            var clinicians = await LoadV1ClinicianSnapshotsAsync(v1, ct);

            // 2. Resolve target v1 user IDs (Incremental from _v1_sync.changelog, FinalSweep dual-drain, Sample Cohort, or Full Cohort)
            List<int> cohortUserIds;
            if (isIncremental)
            {
                var drain = changelogExists
                    ? await DrainIncrementalChangelogAsync(v1, binding, startSeq, ct)
                    : new ChangelogDrainResult(new List<int>(), new List<DeletedCdcEvent>(), startSeq, 0);
                summary.EndChangelogSeq = drain.MaxSeq;

                if (drain.DeletedEvents.Count > 0)
                {
                    await ApplyCdcDeletionShieldAsync(v1, v2, binding, runId, drain.DeletedEvents, isDryRun, summary, ct);
                }

                cohortUserIds = drain.ScopedUserIds;
                if (cohortUserIds.Count == 0)
                {
                    if (!isDryRun && changelogExists)
                    {
                        await _ledger.UpdateCursorAsync(binding.Id, drain.MaxSeq, ct);
                    }
                    if (!changelogExists)
                    {
                        summary.Notes.Add("Live change tracking is not enabled on Classic Clinic EZ (v1); skipped incremental changelog poll. Install Live Tracking SQL or run Full Migration / Final Sweep.");
                    }
                    else if (drain.DeletedEvents.Count == 0)
                    {
                        summary.Notes.Add("No scoped Track 1 changes since last changelog cursor.");
                    }
                    sw.Stop();
                    summary.DurationMs = sw.ElapsedMilliseconds;
                    if (drain.DeletedEvents.Count == 0 &&
                        existingRunId is null &&
                        string.Equals(triggeredBy, "AutoSyncWorker", StringComparison.Ordinal))
                    {
                        // Avoid burying real migrations in `sync_runs` with idle 0-change AutoSyncWorker polls
                        await _ledger.DeleteRunAsync(runId, ct);
                        var nowUtc = DateTimeOffset.UtcNow;
                        return new SyncRunRecord(
                            runId, binding.Id, mode, sampleLimit, SyncRunStatus.Completed, triggeredBy,
                            nowUtc.AddMilliseconds(-summary.DurationMs), nowUtc,
                            JsonSerializer.SerializeToElement(summary, new JsonSerializerOptions(JsonSerializerDefaults.Web)),
                            null);
                    }
                    await _ledger.CompleteRunAsync(runId, summary, ct);
                    return (await _ledger.ListRunsAsync(binding.Id, 1, ct)).First();
                }
            }
            else if (isFinalSweep)
            {
                // Pre-sweep CDC drain + Deletion Shield (skipped cleanly when live change tracking is not installed on v1)
                ChangelogDrainResult preDrain;
                if (changelogExists)
                {
                    preDrain = await DrainIncrementalChangelogAsync(v1, binding, startSeq, ct);
                    if (preDrain.DeletedEvents.Count > 0)
                    {
                        await ApplyCdcDeletionShieldAsync(v1, v2, binding, runId, preDrain.DeletedEvents, isDryRun, summary, ct);
                    }
                }
                else
                {
                    preDrain = new ChangelogDrainResult(new List<int>(), new List<DeletedCdcEvent>(), startSeq, 0);
                    summary.Notes.Add("Live change tracking is not enabled on Classic Clinic EZ (v1); running full-cohort Final Verification Sweep without changelog drain.");
                    summary.AppendVerboseLog("Live change tracking not installed on v1; skipping pre-sweep changelog drain.");
                }

                cohortUserIds = await LoadFullScopedCohortAsync(v1, binding, ct);
                await ApplyMappedPatientsDeletionShieldAsync(v1, v2, binding, runId, cohortUserIds, isDryRun, summary, ct);

                summary.CohortPatientCount = cohortUserIds.Count;
                _logger.LogInformation(
                    "Track 1 {Mode} starting for binding {BindingId}: {Count} patients (dryRun={DryRun}).",
                    mode, binding.Id, cohortUserIds.Count, isDryRun);

                if (cohortUserIds.Count > 0)
                {
                    await ExecuteTrack1PipelineAsync(
                        v1, v2, binding, runId, cohortUserIds, systems, fileTypes, clinicians,
                        isDryRun, forceV1OnConflict, summary, ct);
                }

                // Post-sweep CDC drain to capture writes that landed during the sweep
                ChangelogDrainResult postDrain;
                if (changelogExists)
                {
                    postDrain = await DrainIncrementalChangelogAsync(v1, binding, preDrain.MaxSeq, ct);
                    if (postDrain.DeletedEvents.Count > 0)
                    {
                        await ApplyCdcDeletionShieldAsync(v1, v2, binding, runId, postDrain.DeletedEvents, isDryRun, summary, ct);
                    }
                    if (postDrain.ScopedUserIds.Count > 0)
                    {
                        await ExecuteTrack1PipelineAsync(
                            v1, v2, binding, runId, postDrain.ScopedUserIds, systems, fileTypes, clinicians,
                            isDryRun, forceV1OnConflict, summary, ct);
                    }
                }
                else
                {
                    postDrain = preDrain;
                }

                summary.EndChangelogSeq = postDrain.MaxSeq;
                if (!isDryRun && changelogExists && summary.EndChangelogSeq >= startSeq)
                {
                    await _ledger.UpdateCursorAsync(binding.Id, summary.EndChangelogSeq, ct);
                }

                sw.Stop();
                summary.DurationMs = sw.ElapsedMilliseconds;
                summary.CurrentStage = "Completed";
                summary.StageIndex = summary.TotalStages;
                summary.PercentComplete = 100;
                summary.LastProgressAtUtc = DateTimeOffset.UtcNow;
                summary.AppendVerboseLog($"Completed Track 1 {mode} in {summary.DurationMs:N0} ms (cursor #{summary.EndChangelogSeq:N0})");
                await _ledger.CompleteRunAsync(runId, summary, ct);
                await _ledger.AppendAuditAsync(binding.Id, $"TRACK1_{mode}_COMPLETED", triggeredBy, new
                {
                    runId,
                    cohortCount = summary.CohortPatientCount,
                    durationMs = summary.DurationMs,
                    isDryRun
                }, ct);

                return (await _ledger.ListRunsAsync(binding.Id, 1, ct)).First();
            }
            else if (sampleLimit is > 0)
            {
                cohortUserIds = await SelectDiverseSampleCohortAsync(v1, binding, sampleLimit.Value, ct);
            }
            else
            {
                cohortUserIds = await LoadFullScopedCohortAsync(v1, binding, ct);
                await ApplyMappedPatientsDeletionShieldAsync(v1, v2, binding, runId, cohortUserIds, isDryRun, summary, ct);
            }

            summary.CohortPatientCount = cohortUserIds.Count;
            _logger.LogInformation(
                "Track 1 {Mode} starting for binding {BindingId}: {Count} patients (dryRun={DryRun}).",
                mode, binding.Id, cohortUserIds.Count, isDryRun);

            if (cohortUserIds.Count > 0)
            {
                await ExecuteTrack1PipelineAsync(
                    v1, v2, binding, runId, cohortUserIds, systems, fileTypes, clinicians,
                    isDryRun, forceV1OnConflict, summary, ct);
            }

            if (!isDryRun && summary.EndChangelogSeq >= startSeq)
            {
                await _ledger.UpdateCursorAsync(binding.Id, summary.EndChangelogSeq, ct);
            }

            sw.Stop();
            summary.DurationMs = sw.ElapsedMilliseconds;
            summary.CurrentStage = "Completed";
            summary.StageIndex = summary.TotalStages;
            summary.PercentComplete = 100;
            summary.LastProgressAtUtc = DateTimeOffset.UtcNow;
            summary.AppendVerboseLog($"Completed Track 1 {mode} in {summary.DurationMs:N0} ms (cursor #{summary.EndChangelogSeq:N0})");
            await _ledger.CompleteRunAsync(runId, summary, ct);
            await _ledger.AppendAuditAsync(binding.Id, $"TRACK1_{mode}_COMPLETED", triggeredBy, new
            {
                runId,
                cohortCount = summary.CohortPatientCount,
                durationMs = summary.DurationMs,
                batchSize = effectiveBatchSize,
                isDryRun
            }, ct);

            return (await _ledger.ListRunsAsync(binding.Id, 1, ct)).First();
        }
        catch (Exception ex)
        {
            sw.Stop();
            summary.DurationMs = sw.ElapsedMilliseconds;
            summary.CurrentStage = "Failed";
            summary.LastProgressAtUtc = DateTimeOffset.UtcNow;
            summary.AppendVerboseLog($"Failed: {SyncTransforms.SanitizeErrorMessage(ex)}");
            _logger.LogError(
                "Track 1 {Mode} failed for binding {BindingId}: {SanitizedError}",
                mode, binding.Id, SyncTransforms.SanitizeErrorMessage(ex));
            await _ledger.FailRunAsync(runId, summary, ex, ct);
            throw;
        }
        finally
        {
            ActiveRunProgress.Value = prevProgress;
        }
    }

    private async Task ExecuteTrack1PipelineAsync(
        NpgsqlConnection v1,
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        List<int> cohortUserIds,
        Dictionary<int, string> systems,
        Dictionary<int, string> fileTypes,
        Dictionary<int, ClinicianSnapshot> clinicians,
        bool isDryRun,
        bool forceV1OnConflict,
        SyncRunSummary summary,
        CancellationToken ct)
    {
        const int totalStages = 9;

        // 4. Sync Patients (with v2-wins guard + Deletion Shield + lossless CustomFields)
        await BeginStageAsync(1, totalStages, "Patients & Custom Profiles", cohortUserIds.Count, ct);
        var (patientNameMap, activeCohortUserIds) = await SyncPatientsAsync(
            v1, v2, binding, runId, cohortUserIds, isDryRun, forceV1OnConflict, summary, ct);
        if (activeCohortUserIds.Count == 0)
        {
            return;
        }

        // 5. Sync Patient Child Profiles (Addresses, Guardians, Allergies, Histories, Immunizations, PhilHealth, Alerts)
        await BeginStageAsync(2, totalStages, "Addresses, Guardians & Medical Histories", activeCohortUserIds.Count, ct);
        await SyncPatientProfilesAsync(
            v1, v2, binding, runId, activeCohortUserIds, patientNameMap, isDryRun, forceV1OnConflict, summary, ct);

        // 6. Sync Visit Spine: Appointments -> Historical QueueItems (ChiefComplaint) -> Consultations (SOAP + ROS) -> Vitals & Pre-Assessments
        await BeginStageAsync(3, totalStages, "Appointments, Queue, Consultations & Vitals", activeCohortUserIds.Count, ct);
        var (_, consultToQueueMap) = await SyncVisitSpineAsync(
            v1, v2, binding, runId, activeCohortUserIds, patientNameMap, systems, clinicians, isDryRun, forceV1OnConflict, summary, ct);

        // 7. Sync Prescriptions + ClinicDispensingLogs
        await BeginStageAsync(4, totalStages, "Prescriptions & Dispensing Logs", activeCohortUserIds.Count, ct);
        await SyncPrescriptionsAndDispensingAsync(
            v1, v2, binding, runId, activeCohortUserIds, patientNameMap, consultToQueueMap, systems, clinicians, isDryRun, forceV1OnConflict, summary, ct);

        // 8. Sync Unified Lab / Imaging / HeartStation Orders + Items
        await BeginStageAsync(5, totalStages, "Lab, Imaging & Heart Station Orders", activeCohortUserIds.Count, ct);
        await SyncDiagnosticOrdersAsync(
            v1, v2, binding, runId, activeCohortUserIds, patientNameMap, consultToQueueMap, clinicians, isDryRun, forceV1OnConflict, summary, ct);

        // 9. Sync Medical Certificates
        await BeginStageAsync(6, totalStages, "Medical Certificates", activeCohortUserIds.Count, ct);
        await SyncMedicalCertificatesAsync(
            v1, v2, binding, runId, activeCohortUserIds, patientNameMap, consultToQueueMap, clinicians, isDryRun, forceV1OnConflict, summary, ct);

        // 10. Sync Non-Private Clinic/Org Attachments (STRICTLY excluding FileSetting.privacy = 'PRIVATE' & FolderSetting.privacy = 'PRIVATE'!)
        await BeginStageAsync(7, totalStages, "Clinical Attachments", activeCohortUserIds.Count, ct);
        await SyncClinicRecordAttachmentsAsync(
            v1, v2, binding, runId, activeCohortUserIds, fileTypes, isDryRun, forceV1OnConflict, summary, ct);

        // 11. Sync Physical Examinations & Findings
        await BeginStageAsync(8, totalStages, "Physical Examinations", activeCohortUserIds.Count, ct);
        await SyncPhysicalExaminationsAsync(
            v1, v2, binding, runId, activeCohortUserIds, consultToQueueMap, clinicians, isDryRun, forceV1OnConflict, summary, ct);

        // 12. Sync Home Medications (Medication + MedicationDrug + Drug)
        await BeginStageAsync(9, totalStages, "Home Medications", activeCohortUserIds.Count, ct);
        await SyncHomeMedicationsAsync(
            v1, v2, binding, runId, activeCohortUserIds, clinicians, isDryRun, forceV1OnConflict, summary, ct);
    }

    public async Task<SyncRunRecord> ForceSyncEntityAsync(
        SyncBinding binding,
        string entityType,
        string v1Id,
        Guid v2Id,
        string triggeredBy,
        CancellationToken ct)
    {
        if (!binding.V1ClinicId.HasValue || string.IsNullOrWhiteSpace(binding.V2TenantId) || !binding.V2ClinicId.HasValue)
        {
            throw new InvalidOperationException(
                "Track 1 binding requires explicit V1ClinicId, V2TenantId, and V2ClinicId.");
        }

        var canonicalEntityType = string.Equals(entityType, "PatientPhilHealth", StringComparison.OrdinalIgnoreCase)
            ? "PatientPhilHealthMembership"
            : entityType;

        var runId = await _ledger.StartRunAsync(binding.Id, SyncRunMode.Incremental, 1, triggeredBy, ct);
        var sw = Stopwatch.StartNew();
        var summary = new SyncRunSummary
        {
            Track = binding.Track,
            Mode = SyncRunMode.Incremental,
            SampleLimit = 1
        };

        try
        {
            await using var v1 = await _connections.OpenV1SourceAsync(ct);
            await using var v2 = await _connections.OpenClinicDbAsync(ct);

            var (effectiveBinding, _) = await ResolveEffectiveBindingAsync(v2, binding, ct);
            binding = effectiveBinding;

            var v1UserId = await ResolveForceSyncOwnerUserIdAsync(v1, binding, canonicalEntityType, v1Id, ct);
            if (!v1UserId.HasValue ||
                !await IsUserInBindingScopeAsync(v1, v1UserId.Value, binding.V1ClinicId, binding.V1OrgId, ct) ||
                !await IsUserActiveInV1Async(v1, v1UserId.Value, ct))
            {
                throw new InvalidOperationException(
                    "Cannot FORCE_V1 because the v1 source record is deleted or out of scope for this binding; Deletion Shield preserved the v2 record.");
            }

            summary.CohortPatientCount = 1;
            var cohort = new List<int> { v1UserId.Value };
            var patientNames = await LoadSinglePatientDisplayNameMapAsync(v1, v1UserId.Value, ct);

            switch (canonicalEntityType)
            {
                case "Patient":
                    _ = await SyncPatientsAsync(
                        v1, v2, binding, runId, cohort,
                        isDryRun: false, forceV1OnConflict: true, summary, ct);
                    break;

                case "PatientAddress":
                case "PatientGuardian":
                case "PatientAllergy":
                case "PatientMedicalHistory":
                case "PatientFamilyHistory":
                case "PatientSocialHistory":
                case "PatientReproductiveHistory":
                case "PatientSurgicalHistory":
                case "PatientImmunization":
                case "PatientPhilHealthMembership":
                case "PatientAlert":
                case "NcdRiskAssessment":
                    await SyncPatientProfilesAsync(
                        v1, v2, binding, runId, cohort, patientNames,
                        isDryRun: false, forceV1OnConflict: true, summary, ct,
                        targetEntityTypeFilter: canonicalEntityType, targetV1IdFilter: v1Id);
                    break;

                case "Appointment":
                case "Consultation":
                case "PatientVitals":
                {
                    var systems = await LoadV1LookupIntStringAsync(v1, """SELECT id, name FROM public."System" """, ct);
                    var clinicians = await LoadV1ClinicianSnapshotsAsync(v1, ct);
                    await SyncVisitSpineAsync(
                        v1, v2, binding, runId, cohort, patientNames, systems, clinicians,
                        isDryRun: false, forceV1OnConflict: true, summary, ct,
                        targetEntityTypeFilter: canonicalEntityType, targetV1IdFilter: v1Id);
                    break;
                }

                case "Prescription":
                case "ClinicDispensingLog":
                {
                    var systems = await LoadV1LookupIntStringAsync(v1, """SELECT id, name FROM public."System" """, ct);
                    var clinicians = await LoadV1ClinicianSnapshotsAsync(v1, ct);
                    var consultQueue = await LoadExistingConsultationQueueMapAsync(v1, v2, binding, cohort, ct);
                    await SyncPrescriptionsAndDispensingAsync(
                        v1, v2, binding, runId, cohort, patientNames, consultQueue, systems, clinicians,
                        isDryRun: false, forceV1OnConflict: true, summary, ct,
                        targetEntityTypeFilter: canonicalEntityType, targetV1IdFilter: v1Id);
                    break;
                }

                case "LabOrder":
                case "LabOrderItem":
                {
                    var clinicians = await LoadV1ClinicianSnapshotsAsync(v1, ct);
                    var consultQueue = await LoadExistingConsultationQueueMapAsync(v1, v2, binding, cohort, ct);
                    await SyncDiagnosticOrdersAsync(
                        v1, v2, binding, runId, cohort, patientNames, consultQueue, clinicians,
                        isDryRun: false, forceV1OnConflict: true, summary, ct,
                        targetEntityTypeFilter: canonicalEntityType, targetV1IdFilter: v1Id);
                    break;
                }

                case "MedicalCertificate":
                {
                    var clinicians = await LoadV1ClinicianSnapshotsAsync(v1, ct);
                    var consultQueue = await LoadExistingConsultationQueueMapAsync(v1, v2, binding, cohort, ct);
                    await SyncMedicalCertificatesAsync(
                        v1, v2, binding, runId, cohort, patientNames, consultQueue, clinicians,
                        isDryRun: false, forceV1OnConflict: true, summary, ct,
                        targetV1IdFilter: v1Id);
                    break;
                }

                case "RecordAttachment":
                {
                    var fileTypes = await LoadV1LookupIntStringAsync(v1, """SELECT id, name FROM public."FileType" """, ct);
                    await SyncClinicRecordAttachmentsAsync(
                        v1, v2, binding, runId, cohort, fileTypes,
                        isDryRun: false, forceV1OnConflict: true, summary, ct,
                        targetV1IdFilter: v1Id);
                    break;
                }

                case "PatientPhysicalExam":
                {
                    var clinicians = await LoadV1ClinicianSnapshotsAsync(v1, ct);
                    var consultQueue = await LoadExistingConsultationQueueMapAsync(v1, v2, binding, cohort, ct);
                    await SyncPhysicalExaminationsAsync(
                        v1, v2, binding, runId, cohort, consultQueue, clinicians,
                        isDryRun: false, forceV1OnConflict: true, summary, ct,
                        targetV1IdFilter: v1Id);
                    break;
                }

                case "PatientHomeMedication":
                {
                    var clinicians = await LoadV1ClinicianSnapshotsAsync(v1, ct);
                    await SyncHomeMedicationsAsync(
                        v1, v2, binding, runId, cohort, clinicians,
                        isDryRun: false, forceV1OnConflict: true, summary, ct,
                        targetV1IdFilter: v1Id);
                    break;
                }

                default:
                    throw new InvalidOperationException(
                        $"Single-entity FORCE_V1 is not supported for Track 1 entity '{entityType}'.");
            }

            var entityCounter = summary.For(canonicalEntityType);
            if (entityCounter.ShieldedDeletes > 0 || (entityCounter.Updated == 0 && entityCounter.Created == 0))
            {
                throw new InvalidOperationException(
                    "Cannot FORCE_V1 because the v1 source record is deleted or missing; Deletion Shield preserved the v2 record.");
            }

            sw.Stop();
            summary.DurationMs = sw.ElapsedMilliseconds;
            await _ledger.CompleteRunAsync(runId, summary, ct);
            await _ledger.AppendAuditAsync(binding.Id, "TRACK1_FORCE_V1_COMPLETED", triggeredBy, new
            {
                runId,
                entityType = canonicalEntityType,
                v1Id,
                v2Id,
                durationMs = summary.DurationMs
            }, ct);

            return (await _ledger.ListRunsAsync(binding.Id, 1, ct)).First();
        }
        catch (Exception ex)
        {
            sw.Stop();
            summary.DurationMs = sw.ElapsedMilliseconds;
            _logger.LogError(
                "Track 1 FORCE_V1 failed for binding {BindingId} entity {EntityType}: {SanitizedError}",
                binding.Id, canonicalEntityType, SyncTransforms.SanitizeErrorMessage(ex));
            await _ledger.FailRunAsync(runId, summary, ex, ct);
            throw;
        }
    }

    public async Task<ParityReportResponse> BuildParityReportAsync(SyncBinding binding, CancellationToken ct)
    {
        if (!binding.V1ClinicId.HasValue || !binding.V2ClinicId.HasValue || string.IsNullOrWhiteSpace(binding.V2TenantId))
        {
            throw new InvalidOperationException("Track 1 binding is missing Clinic/Tenant mapping.");
        }

        await using var v1 = await _connections.OpenV1SourceAsync(ct);
        await using var v2 = await _connections.OpenClinicDbAsync(ct);

        var (effectiveBinding, acceptableTenantIds) = await ResolveEffectiveBindingAsync(v2, binding, ct);
        binding = effectiveBinding;

        var maxSeq = await ReadV1MaxChangelogSeqAsync(v1, ct);
        var lastSeq = await _ledger.GetCursorAsync(binding.Id, ct);
        var openConflicts = await _ledger.CountOpenConflictsAsync(binding.Id, ct);
        var mapped = await _ledger.GetMappedCountsByEntityAsync(binding.Id, ct);

        var clinicId = binding.V1ClinicId!.Value;
        var orgId = binding.V1OrgId;
        var v2ClinicId = binding.V2ClinicId!.Value;
        var v2TenantIds = acceptableTenantIds;
        var hasClinicOrgTable = await TableExistsAsync(v1, "ClinicOrganization", ct);
        var hasFileTypesAndSettings = await TableExistsAsync(v1, "FileClinicShare", ct) &&
                                      await TableExistsAsync(v1, "FileSetting", ct) &&
                                      await TableExistsAsync(v1, "FolderSetting", ct);
        var hasFolderActiveCols = await ColumnExistsAsync(v1, "Folder", "deletedAt", ct) &&
                                  await ColumnExistsAsync(v1, "Folder", "isActive", ct);

        const string scopeUserFilter = """
            u."isActive" = true AND u."deletedAt" IS NULL
            AND (
                EXISTS (SELECT 1 FROM public."ClinicPatient" cp WHERE cp."patientId" = u.id AND cp."clinicId" = @cid AND cp."deletedAt" IS NULL)
                OR (
                    @oid IS NOT NULL
                    AND EXISTS (SELECT 1 FROM public."OrganizationMember" om WHERE om."userId" = u.id AND om."organizationId" = @oid)
                    AND NOT EXISTS (SELECT 1 FROM public."ClinicPatient" cp_del WHERE cp_del."patientId" = u.id AND cp_del."clinicId" = @cid AND cp_del."deletedAt" IS NOT NULL)
                )
            )
            """;

        const string activeCohortUserFilter = """
            u."isActive" = true AND u."deletedAt" IS NULL
            AND NOT EXISTS (SELECT 1 FROM public."ClinicPatient" cp_del WHERE cp_del."patientId" = u.id AND cp_del."clinicId" = @cid AND cp_del."deletedAt" IS NOT NULL)
            """;

        var scopeParams = new[] { ("cid", (object)clinicId), ("oid", (object?)orgId ?? DBNull.Value) };
        var cidParams = new[] { ("cid", (object)clinicId) };
        var v2Params = new[] { ("tids", (object)v2TenantIds), ("cid", (object)v2ClinicId) };

        long v1Patients = await ScalarInt64Async(v1, $"""
            SELECT COUNT(DISTINCT u.id)
            FROM public."User" u
            WHERE {scopeUserFilter}
            """, scopeParams, ct);

        long v1Addresses = await ScalarInt64Async(v1, $"""
            SELECT COUNT(*) FROM (
                SELECT DISTINCT ua."userId", ua."isPrimary"
                FROM public."UserAddress" ua
                JOIN public."User" u ON u.id = ua."userId"
                WHERE ua."deletedAt" IS NULL AND ua."isActive" = true AND {scopeUserFilter}
            ) sub
            """, scopeParams, ct);

        long v1Guardians = await ScalarInt64Async(v1, $"""
            SELECT COUNT(*) FROM public."UserEmergencyContact" ec
            JOIN public."User" u ON u.id = ec."userId"
            WHERE ec."deletedAt" IS NULL AND ec."isActive" = true AND {scopeUserFilter}
            """, scopeParams, ct);

        long v1Allergies = await ScalarInt64Async(v1, $"""
            SELECT COUNT(*) FROM public."UserAllergy" ua
            JOIN public."User" u ON u.id = ua."userId"
            WHERE {scopeUserFilter}
            """, scopeParams, ct);

        long v1MedHist = await ScalarInt64Async(v1, $"""
            SELECT
                (SELECT COUNT(*) FROM public."UserHealthCondition" uhc JOIN public."User" u ON u.id = uhc."userId" WHERE {scopeUserFilter}) +
                (SELECT COUNT(*) FROM public."MedicalHistory" mh JOIN public."User" u ON u.id = mh."userId" WHERE {scopeUserFilter}) +
                (SELECT COUNT(*) FROM public."UserDisability" ud JOIN public."User" u ON u.id = ud."userId" WHERE {scopeUserFilter})
            """, scopeParams, ct);

        long v1FamHist = await ScalarInt64Async(v1, $"""
            SELECT COUNT(*) FROM public."FamilyMedicalHistory" fmh
            JOIN public."User" u ON u.id = fmh."userId"
            WHERE fmh."deletedAt" IS NULL AND {scopeUserFilter}
            """, scopeParams, ct);

        long v1SocialHist = await ScalarInt64Async(v1, $"""
            SELECT COUNT(DISTINCT ph."userId") FROM public."PersonalHistory" ph
            JOIN public."User" u ON u.id = ph."userId"
            WHERE ph."deletedAt" IS NULL AND {scopeUserFilter}
            """, scopeParams, ct);

        long v1ReproHist = await ScalarInt64Async(v1, $"""
            SELECT COUNT(DISTINCT og."userId") FROM public."ObGyneHistory" og
            JOIN public."User" u ON u.id = og."userId"
            WHERE og."deletedAt" IS NULL AND {scopeUserFilter}
            """, scopeParams, ct);

        long v1SurgHist = await ScalarInt64Async(v1, $"""
            SELECT COUNT(*) FROM public."SurgicalHistory" sh
            JOIN public."User" u ON u.id = sh."userId"
            WHERE sh."deletedAt" IS NULL AND {scopeUserFilter}
            """, scopeParams, ct);

        var hasUserVaccinationTable = await TableExistsAsync(v1, "UserVaccination", ct);
        var hasPatientImmunizationTable = !hasUserVaccinationTable && await TableExistsAsync(v1, "PatientImmunization", ct);

        long v1Immunizations = hasUserVaccinationTable
            ? await ScalarInt64Async(v1, $"""
                SELECT COUNT(*) FROM public."UserVaccination" uv
                JOIN public."User" u ON u.id = uv."userId"
                WHERE uv."deletedAt" IS NULL AND uv."isActive" = true AND {scopeUserFilter}
                """, scopeParams, ct)
            : hasPatientImmunizationTable
                ? await ScalarInt64Async(v1, $"""
                    SELECT COUNT(*) FROM public."PatientImmunization" pi
                    JOIN public."User" u ON u.id = pi."userId"
                    WHERE pi."deletedAt" IS NULL AND pi."isActive" = true AND {scopeUserFilter}
                    """, scopeParams, ct)
                : 0;

        long v1PhilHealth = await ScalarInt64Async(v1, $"""
            SELECT COUNT(DISTINCT pr."userId") FROM public."PhilHealthRecord" pr
            JOIN public."User" u ON u.id = pr."userId"
            WHERE pr."deletedAt" IS NULL AND pr."isActive" = true
              AND pr.pin IS NOT NULL AND trim(pr.pin) <> ''
              AND {scopeUserFilter}
            """, scopeParams, ct);

        long v1Alerts = await ScalarInt64Async(v1, $"""
            SELECT COUNT(*) FROM public."PatientInsight" pi
            JOIN public."User" u ON u.id = pi."patientId"
            WHERE pi."clinicId" = @cid AND {scopeUserFilter}
            """, scopeParams, ct);

        var hasNcdQuestionnaireTable = await TableExistsAsync(v1, "PatientNcdQuestionnaire", ct)
            && await ColumnExistsAsync(v1, "PatientNcdQuestionnaire", "q1", ct);
        var hasV2NcdTable = await TableExistsAsync(v2, "NcdRiskAssessments", ct);

        long v1Ncd = hasNcdQuestionnaireTable && hasV2NcdTable
            ? await ScalarInt64Async(v1, $"""
                SELECT COUNT(DISTINCT ncd."patientId") FROM public."PatientNcdQuestionnaire" ncd
                JOIN public."User" u ON u.id = ncd."patientId"
                WHERE {V1NcdHasAnswerPredicate} AND {scopeUserFilter}
                """, scopeParams, ct)
            : 0;

        long v1Appts = await ScalarInt64Async(v1, $"""
            SELECT COUNT(*) FROM public."Appointment" a
            JOIN public."AppointmentRequester" ar ON ar."appointmentId" = a.id
            JOIN public."User" u ON u.id = ar."userId"
            WHERE a."clinicId" = @cid AND a."deletedAt" IS NULL
              AND {activeCohortUserFilter}
            """, cidParams, ct);

        long v1Consults = await ScalarInt64Async(v1, $"""
            SELECT COUNT(*) FROM public."ConsultationTicket" ct
            LEFT JOIN public."ClinicPatient" cp ON cp.id = ct."clinicPatientId"
            LEFT JOIN public."AppointmentRequester" ar ON ar."appointmentId" = ct."appointmentId"
            JOIN public."User" u ON u.id = COALESCE(cp."patientId", ar."userId")
            WHERE ct."clinicId" = @cid AND ct."isActive" = true
              AND {activeCohortUserFilter}
            """, cidParams, ct);

        long v1SharedConsultAppts = await ScalarInt64Async(v1, $"""
            SELECT COUNT(DISTINCT ct."appointmentId")
            FROM public."ConsultationTicket" ct
            LEFT JOIN public."ClinicPatient" cp ON cp.id = ct."clinicPatientId"
            LEFT JOIN public."AppointmentRequester" ar ON ar."appointmentId" = ct."appointmentId"
            JOIN public."User" u ON u.id = COALESCE(cp."patientId", ar."userId")
            WHERE ct."clinicId" = @cid AND ct."isActive" = true
              AND {activeCohortUserFilter}
              AND ct."appointmentId" IS NOT NULL
              AND EXISTS (
                  SELECT 1 FROM public."Appointment" a
                  JOIN public."AppointmentRequester" ar2 ON ar2."appointmentId" = a.id
                  JOIN public."User" u2 ON u2.id = ar2."userId"
                  WHERE a.id = ct."appointmentId" AND a."clinicId" = @cid AND a."deletedAt" IS NULL
                    AND u2."isActive" = true AND u2."deletedAt" IS NULL
                    AND NOT EXISTS (SELECT 1 FROM public."ClinicPatient" cp_del2 WHERE cp_del2."patientId" = u2.id AND cp_del2."clinicId" = @cid AND cp_del2."deletedAt" IS NOT NULL)
              )
            """, cidParams, ct);
        long v1QueueItems = v1Appts + Math.Max(0, v1Consults - v1SharedConsultAppts);

        long v1VitalSigns = await ScalarInt64Async(v1, $"""
            SELECT COUNT(*) FROM public."VitalSign" vs
            JOIN public."User" u ON u.id = vs."userId"
            WHERE vs."deletedAt" IS NULL AND vs."isActive" = true
              AND (vs."consultationTicketId" IS NULL OR EXISTS (
                  SELECT 1 FROM public."ConsultationTicket" ct WHERE ct.id = vs."consultationTicketId" AND ct."clinicId" = @cid
              ))
              AND {scopeUserFilter}
            """, scopeParams, ct);

        long v1DistinctUnclaimedPreAssess = await ScalarInt64Async(v1, $"""
            SELECT COUNT(DISTINCT pa."appointmentId")
            FROM public."PreAssessmentNote" pa
            JOIN public."AppointmentRequester" ar ON ar."appointmentId" = pa."appointmentId"
            JOIN public."User" u ON u.id = ar."userId"
            WHERE pa."clinicId" = @cid
              AND {activeCohortUserFilter}
              AND (
                  NULLIF(BTRIM(pa.assessment), '') IS NOT NULL
                  OR NULLIF(BTRIM(pa."homeInstructions"), '') IS NOT NULL
                  OR NULLIF(BTRIM(pa.remarks), '') IS NOT NULL
              )
              AND NOT EXISTS (
                  SELECT 1 FROM public."VitalSign" vs
                  JOIN public."ConsultationTicket" ct ON ct.id = vs."consultationTicketId"
                  WHERE vs."deletedAt" IS NULL AND vs."isActive" = true
                    AND ct."clinicId" = @cid AND ct."appointmentId" = pa."appointmentId"
              )
            """, cidParams, ct);
        long v1Vitals = v1VitalSigns + v1DistinctUnclaimedPreAssess;

        long v1MedCerts = await ScalarInt64Async(v1, $"""
            SELECT COUNT(*) FROM public."ClinicMedicalCertificate" mc
            JOIN public."ClinicPatient" cp ON cp.id = mc."clinicPatientId"
            JOIN public."User" u ON u.id = cp."patientId"
            WHERE mc."clinicId" = @cid AND mc."deletedAt" IS NULL AND mc."isActive" = true
              AND {activeCohortUserFilter}
            """, cidParams, ct);

        long v1RxItems = await ScalarInt64Async(v1, $"""
            SELECT COUNT(DISTINCT m.id) FROM public."Medicine" m
            JOIN public."Prescription" p ON p.id = m."prescriptionId"
            JOIN public."ConsultationTicket" ct ON ct.id = p."consultationTicketId" AND ct."isActive" = true AND ct."clinicId" = @cid
            LEFT JOIN public."ClinicPatient" cp ON cp.id = p."patientId"
            LEFT JOIN public."ClinicPatient" cp2 ON cp2."patientId" = p."patientId" AND cp2."clinicId" = @cid
            LEFT JOIN public."AppointmentRequester" ar ON ar."appointmentId" = ct."appointmentId"
            JOIN public."User" u ON u.id = COALESCE(cp."patientId", cp2."patientId", ar."userId")
            WHERE p."clinicId" = @cid AND p."isActive" = true AND m."deletedAt" IS NULL AND m."isActive" = true
              AND {activeCohortUserFilter}
            """, cidParams, ct);

        long v1DispLogs = await ScalarInt64Async(v1, $"""
            SELECT COUNT(DISTINCT md.id) FROM public."MedicineDispenseRecord" md
            JOIN public."Medicine" m ON m.id = md."medicineId"
            JOIN public."Prescription" p ON p.id = m."prescriptionId"
            JOIN public."ConsultationTicket" ct ON ct.id = p."consultationTicketId" AND ct."isActive" = true AND ct."clinicId" = @cid
            LEFT JOIN public."ClinicPatient" cp ON cp.id = p."patientId"
            LEFT JOIN public."ClinicPatient" cp2 ON cp2."patientId" = p."patientId" AND cp2."clinicId" = @cid
            LEFT JOIN public."AppointmentRequester" ar ON ar."appointmentId" = ct."appointmentId"
            JOIN public."User" u ON u.id = COALESCE(cp."patientId", cp2."patientId", ar."userId")
            WHERE md."isDispensed" = true
              AND p."clinicId" = @cid AND p."isActive" = true AND m."deletedAt" IS NULL AND m."isActive" = true
              AND {activeCohortUserFilter}
            """, cidParams, ct);

        long v1Orders = await ScalarInt64Async(v1, $"""
            SELECT
                (SELECT COUNT(*) FROM public."ClinicLaboratoryRequest" r JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId" JOIN public."User" u ON u.id = cp."patientId" WHERE r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true AND {activeCohortUserFilter}) +
                (SELECT COUNT(*) FROM public."ClinicImagingRequest" r JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId" JOIN public."User" u ON u.id = cp."patientId" WHERE r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true AND {activeCohortUserFilter}) +
                (SELECT COUNT(*) FROM public."ClinicHeartStationRequest" r JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId" JOIN public."User" u ON u.id = cp."patientId" WHERE r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true AND {activeCohortUserFilter})
            """, cidParams, ct);

        long v1OrderItems = await ScalarInt64Async(v1, $"""
            SELECT
                (SELECT COUNT(*) FROM public."ClinicLaboratoryRequestProcedure" rp JOIN public."ClinicLaboratoryRequest" r ON r.id = rp."clinicLaboratoryRequestId" JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId" JOIN public."User" u ON u.id = cp."patientId" WHERE r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true AND {activeCohortUserFilter}) +
                (SELECT COUNT(*) FROM public."ClinicImagingRequestProcedure" rp JOIN public."ClinicImagingRequest" r ON r.id = rp."clinicImagingRequestId" JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId" JOIN public."User" u ON u.id = cp."patientId" WHERE r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true AND {activeCohortUserFilter}) +
                (SELECT COUNT(*) FROM public."ClinicHeartStationRequestProcedure" rp JOIN public."ClinicHeartStationRequest" r ON r.id = rp."clinicHeartStationRequestId" JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId" JOIN public."User" u ON u.id = cp."patientId" WHERE r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true AND {activeCohortUserFilter})
            """, cidParams, ct);

        var omrfClinicFilter = hasClinicOrgTable
            ? """
              JOIN public."ClinicOrganization" co ON co."organizationId" = om."organizationId"
              WHERE omrf."fileId" = f.id
                AND om."organizationId" = @oid
                AND co."clinicId" = @cid
                AND (
                    fs.privacy::text = 'PUBLIC'
                    OR NOT EXISTS (
                        SELECT 1 FROM public."ClinicOrganization" co2
                        WHERE co2."organizationId" = om."organizationId" AND co2."clinicId" <> @cid
                    )
                )
              """
            : """
              WHERE omrf."fileId" = f.id AND om."organizationId" = @oid
              """;

        var folderActiveFilter = hasFolderActiveCols
            ? """AND (f."folderId" IS NULL OR (fo.id IS NOT NULL AND fo."deletedAt" IS NULL AND fo."isActive" = true))"""
            : string.Empty;

        long v1FileAttachments = hasFileTypesAndSettings
            ? await ScalarInt64Async(v1, $"""
                SELECT COUNT(DISTINCT f.id)
                FROM public."File" f
                LEFT JOIN public."Folder" fo ON fo.id = f."folderId"
                JOIN public."User" u ON u.id = fo."userId"
                LEFT JOIN public."FileSetting" fs ON fs."fileId" = f.id
                LEFT JOIN public."FolderSetting" fos ON fos."folderId" = fo.id
                WHERE f."isActive" = true AND f."deletedAt" IS NULL
                  {folderActiveFilter}
                  AND f.url IS NOT NULL AND trim(f.url) <> ''
                  AND COALESCE(fs.privacy::text, 'PRIVATE') <> 'PRIVATE'
                  AND COALESCE(fos.privacy::text, 'CLINIC') <> 'PRIVATE'
                  AND {scopeUserFilter}
                  AND (
                      fs."scopeClinicId" = @cid
                      OR fos."scopeClinicId" = @cid
                      OR EXISTS (SELECT 1 FROM public."FileClinicShare" fcs WHERE fcs."fileSettingId" = fs.id AND fcs."clinicId" = @cid)
                      OR EXISTS (SELECT 1 FROM public."FolderClinicShare" flcs WHERE flcs."folderSettingId" = fos.id AND flcs."clinicId" = @cid)
                      OR (@oid IS NOT NULL AND EXISTS (
                          SELECT 1 FROM public."OrgMemberRequirementFile" omrf
                          JOIN public."OrganizationMember" om ON om.id = omrf."orgMemberId"
                          {omrfClinicFilter}
                      ))
                  )
                """, scopeParams, ct)
            : 0;

        long v1ApptAttachments = await TableExistsAsync(v1, "AppointmentAttachment", ct)
            ? await ScalarInt64Async(v1, $"""
                SELECT COUNT(*)
                FROM public."AppointmentAttachment" aa
                JOIN public."Appointment" a ON a.id = aa."appointmentId"
                JOIN public."AppointmentRequester" ar ON ar."appointmentId" = a.id
                JOIN public."User" u ON u.id = ar."userId"
                WHERE a."clinicId" = @cid AND a."deletedAt" IS NULL
                  AND {activeCohortUserFilter}
                  AND aa.url IS NOT NULL AND trim(aa.url) <> ''
                """, cidParams, ct)
            : 0;
        long v1Attachments = v1FileAttachments + v1ApptAttachments;

        long v1PhysicalExams = await ScalarInt64Async(v1, $"""
            SELECT COUNT(*) FROM public."PhysicalExamination" pe
            JOIN public."User" u ON u.id = pe."userId"
            WHERE pe."deletedAt" IS NULL
              AND (pe."consultationTicketId" IS NULL OR EXISTS (
                  SELECT 1 FROM public."ConsultationTicket" ct WHERE ct.id = pe."consultationTicketId" AND ct."clinicId" = @cid
              ))
              AND {scopeUserFilter}
            """, scopeParams, ct);

        long v1HomeMeds = await ScalarInt64Async(v1, $"""
            SELECT COUNT(*) FROM public."Medication" m
            JOIN public."User" u ON u.id = m."patientId"
            LEFT JOIN public."MedicationDrug" md ON md."medicationId" = m.id
            WHERE m."clinicId" = @cid AND {scopeUserFilter}
            """, scopeParams, ct);

        long v2Patients = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."Patients" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2Addresses = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientAddresses" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2Guardians = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientGuardians" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2Allergies = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientAllergies" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2MedHist = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientMedicalHistories" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2FamHist = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientFamilyHistories" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2SocialHist = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientSocialHistories" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2ReproHist = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientReproductiveHistories" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2SurgHist = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientSurgicalHistories" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2Immunizations = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientImmunizations" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2PhilHealth = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientPhilHealthMemberships" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2Alerts = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientAlerts" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2Ncd = hasV2NcdTable
            ? await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."NcdRiskAssessments" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct)
            : 0;
        long v2Appts = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."Appointments" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2Queue = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."QueueItems" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2Consults = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."Consultations" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2Vitals = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientVitals" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2MedCerts = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."MedicalCertificates" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2Rx = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."Prescriptions" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2DispLogs = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."ClinicDispensingLogs" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2Orders = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."LabOrders" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2OrderItems = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."LabOrderItems" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2Attachments = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."RecordAttachments" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2PhysicalExams = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientPhysicalExams" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);
        long v2HomeMeds = await ScalarInt64Async(v2, """SELECT COUNT(*) FROM public."PatientHomeMedications" WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false""", v2Params, ct);

        long MapCnt(string key) => mapped.TryGetValue(key, out var c) ? c : 0;

        var checks = new List<ParityEntityCheck>
        {
            new("Patients", v1Patients, v2Patients, MapCnt("Patient"), v2Patients >= v1Patients),
            new("PatientAddresses", v1Addresses, v2Addresses, MapCnt("PatientAddress"), v2Addresses >= v1Addresses),
            new("PatientGuardians", v1Guardians, v2Guardians, MapCnt("PatientGuardian"), v2Guardians >= v1Guardians),
            new("PatientAllergies", v1Allergies, v2Allergies, MapCnt("PatientAllergy"), v2Allergies >= v1Allergies),
            new("PatientMedicalHistories", v1MedHist, v2MedHist, MapCnt("PatientMedicalHistory"), v2MedHist >= v1MedHist),
            new("PatientFamilyHistories", v1FamHist, v2FamHist, MapCnt("PatientFamilyHistory"), v2FamHist >= v1FamHist),
            new("PatientSocialHistories", v1SocialHist, v2SocialHist, MapCnt("PatientSocialHistory"), v2SocialHist >= v1SocialHist),
            new("PatientReproductiveHistories", v1ReproHist, v2ReproHist, MapCnt("PatientReproductiveHistory"), v2ReproHist >= v1ReproHist),
            new("PatientSurgicalHistories", v1SurgHist, v2SurgHist, MapCnt("PatientSurgicalHistory"), v2SurgHist >= v1SurgHist),
            new("PatientImmunizations", v1Immunizations, v2Immunizations, MapCnt("PatientImmunization"), v2Immunizations >= v1Immunizations),
            new("PatientPhilHealthMemberships", v1PhilHealth, v2PhilHealth, MapCnt("PatientPhilHealthMembership"), v2PhilHealth >= v1PhilHealth),
            new("PatientAlerts", v1Alerts, v2Alerts, MapCnt("PatientAlert"), v2Alerts >= v1Alerts),
            new("NcdRiskAssessments", v1Ncd, v2Ncd, MapCnt("NcdRiskAssessment"), v2Ncd >= v1Ncd),
            new("Appointments", v1Appts, v2Appts, MapCnt("Appointment"), v2Appts >= v1Appts),
            new("HistoricalQueueItems", v1QueueItems, v2Queue, MapCnt("QueueItem"), v2Queue >= v1QueueItems, "Visit spine + dedicated consultation queue items"),
            new("Consultations", v1Consults, v2Consults, MapCnt("Consultation"), v2Consults >= v1Consults),
            new("PatientVitals", v1Vitals, v2Vitals, MapCnt("PatientVitals"), v2Vitals >= v1Vitals, "VitalSign + unmerged PreAssessmentNote"),
            new("Prescriptions", v1RxItems, v2Rx, MapCnt("Prescription"), v2Rx >= v1RxItems),
            new("ClinicDispensingLogs", v1DispLogs, v2DispLogs, MapCnt("ClinicDispensingLog"), v2DispLogs >= v1DispLogs, "Dispensed MedicineDispenseRecord items (isDispensed=true)"),
            new("DiagnosticLabOrders", v1Orders, v2Orders, MapCnt("LabOrder"), v2Orders >= v1Orders, "Lab + Imaging + HeartStation unified"),
            new("LabOrderItems", v1OrderItems, v2OrderItems, MapCnt("LabOrderItem"), v2OrderItems >= v1OrderItems),
            new("MedicalCertificates", v1MedCerts, v2MedCerts, MapCnt("MedicalCertificate"), v2MedCerts >= v1MedCerts),
            new("RecordAttachments", v1Attachments, v2Attachments, MapCnt("RecordAttachment"), v2Attachments >= v1Attachments, "Clinic/Org non-private files + AppointmentAttachments (PRIVATE excluded)"),
            new("PatientPhysicalExams", v1PhysicalExams, v2PhysicalExams, MapCnt("PatientPhysicalExam"), v2PhysicalExams >= v1PhysicalExams),
            new("PatientHomeMedications", v1HomeMeds, v2HomeMeds, MapCnt("PatientHomeMedication"), v2HomeMeds >= v1HomeMeds)
        };

        var effectiveLastSeq = lastSeq > maxSeq ? 0 : lastSeq;
        var lag = Math.Max(0, maxSeq - effectiveLastSeq);
        var readyToFreeze = lag == 0 && openConflicts == 0 && checks.All(c => c.IsMatched);

        return new ParityReportResponse(
            binding.Id,
            binding.Track,
            binding.Name,
            binding.IsFrozen,
            maxSeq,
            lastSeq,
            lag,
            openConflicts,
            readyToFreeze,
            checks,
            DateTimeOffset.UtcNow
        );
    }

    // -------------------------------------------------------------------------
    // Step 1: Dynamic CustomFieldDefinitions Provisioning (Lossless Expansion)
    // -------------------------------------------------------------------------
    private sealed record ExistingCustomFieldRow(
        Guid Id,
        string EntityType,
        string FieldKey,
        string Label,
        string DataType,
        bool IsRequired,
        string? OptionsJson,
        string? ConditionalOptionsJson,
        string? BoundaryMode,
        bool IsActive,
        int DisplayOrder);

    private async Task<(List<string> Provisioned, Dictionary<string, string> DiscoveredKeyAliases)> ProvisionCustomFieldDefinitionsAsync(
        NpgsqlConnection v1,
        NpgsqlConnection v2,
        SyncBinding binding,
        bool isDryRun,
        SyncRunSummary summary,
        CancellationToken ct)
    {
        var orgId = binding.V1OrgId;
        var colleges = new SortedSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "College of Engineering and Architecture",
            "College of Information Technology and Computing",
            "College of Science and Mathematics",
            "College of Technology",
            "College of Science and Technology Education"
        };
        var programs = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
        var yearLevels = new SortedSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "1st Year", "2nd Year", "3rd Year", "4th Year", "5th Year", "Graduate Studies"
        };
        var studentLevels = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
        var discoveredCollegePrograms = new Dictionary<string, SortedSet<string>>(StringComparer.OrdinalIgnoreCase);

        void RecordCollegeProgram(string? rawCollege, string? rawProgram)
        {
            var canonicalCollege = SyncTransforms.NormalizeCollegeName(rawCollege);
            var cleanProgram = SyncTransforms.Clean(rawProgram);
            if (canonicalCollege is not null) colleges.Add(canonicalCollege);
            if (cleanProgram is not null) programs.Add(cleanProgram);
            if (canonicalCollege is null || cleanProgram is null) return;
            if (!discoveredCollegePrograms.TryGetValue(canonicalCollege, out var set))
            {
                set = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
                discoveredCollegePrograms[canonicalCollege] = set;
            }
            set.Add(cleanProgram);
        }

        if (orgId.HasValue)
        {
            var rawColleges = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
            await LoadNamesIntoSetAsync(v1, """SELECT name FROM public."OrganizationCollege" WHERE "organizationId" = @oid AND "deletedAt" IS NULL""", orgId.Value, rawColleges, ct);
            foreach (var rawCollege in rawColleges)
            {
                var normalized = SyncTransforms.NormalizeCollegeName(rawCollege);
                if (normalized is not null) colleges.Add(normalized);
            }

            await LoadNamesIntoSetAsync(v1, """SELECT name FROM public."OrganizationProgram" WHERE "organizationId" = @oid AND "deletedAt" IS NULL""", orgId.Value, programs, ct);

            var rawYearLevels = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
            await LoadNamesIntoSetAsync(v1, """SELECT name FROM public."OrganizationYearLevel" WHERE "organizationId" = @oid AND "deletedAt" IS NULL""", orgId.Value, rawYearLevels, ct);
            foreach (var rawYl in rawYearLevels)
            {
                var normalizedYl = SyncTransforms.NormalizeYearLevel(rawYl);
                if (!string.IsNullOrWhiteSpace(normalizedYl)) yearLevels.Add(normalizedYl);
            }

            if (await ColumnExistsAsync(v1, "OrganizationProgram", "collegeId", ct))
            {
                await using var progCollegeCmd = new NpgsqlCommand("""
                    SELECT oc.name, op.name
                    FROM public."OrganizationProgram" op
                    JOIN public."OrganizationCollege" oc ON oc.id = op."collegeId"
                    WHERE op."organizationId" = @oid
                      AND op."deletedAt" IS NULL
                      AND oc."deletedAt" IS NULL
                    """, v1);
                progCollegeCmd.Parameters.AddWithValue("oid", orgId.Value);
                await using var pr = await progCollegeCmd.ExecuteReaderAsync(ct);
                while (await pr.ReadAsync(ct))
                {
                    RecordCollegeProgram(GetStr(pr, 0), GetStr(pr, 1));
                }
            }
        }

        await LoadNamesIntoSetAsync(v1, """SELECT name FROM public."StudentLevel" WHERE "deletedAt" IS NULL""", null, studentLevels, ct);

        // Discover real (college -> program) relationships directly from student records so every
        // migrated student's college resolves valid program choices in ConditionalOptionsJson.
        {
            const string studentPairsSql = """
                SELECT DISTINCT oc.name, op.name
                FROM public."UserStudentRecord" sr
                JOIN public."OrganizationCollege" oc ON oc.id = sr."collegeId"
                JOIN public."OrganizationProgram" op ON op.id = sr."programId"
                WHERE sr."deletedAt" IS NULL
                  AND oc."deletedAt" IS NULL
                  AND op."deletedAt" IS NULL
                  AND (
                      (@oid IS NOT NULL AND sr."organizationId" = @oid)
                      OR (
                          @oid IS NULL
                          AND @cid IS NOT NULL
                          AND EXISTS (
                              SELECT 1 FROM public."ClinicPatient" cp
                              WHERE cp."patientId" = sr."userId" AND cp."clinicId" = @cid AND cp."deletedAt" IS NULL
                          )
                      )
                  )
                """;
            await using var pairsCmd = new NpgsqlCommand(studentPairsSql, v1);
            pairsCmd.Parameters.Add(new NpgsqlParameter("oid", NpgsqlDbType.Integer) { Value = (object?)orgId ?? DBNull.Value });
            pairsCmd.Parameters.Add(new NpgsqlParameter("cid", NpgsqlDbType.Integer) { Value = (object?)binding.V1ClinicId ?? DBNull.Value });
            await using var pairReader = await pairsCmd.ExecuteReaderAsync(ct);
            while (await pairReader.ReadAsync(ct))
            {
                RecordCollegeProgram(GetStr(pairReader, 0), GetStr(pairReader, 1));
            }
        }

        var retiredKeys = new[]
        {
            "primary_address_line",
            "primary_barangay",
            "primary_city",
            "primary_province",
            "primary_postal_code",
            "secondary_city_province"
        };

        var acceptableTenantIds = GetAcceptableTenantIds(binding);
        if (!isDryRun)
        {
            await using var retireCmd = new NpgsqlCommand("""
                UPDATE public."CustomFieldDefinitions"
                SET "IsActive" = false, "UpdatedAt" = now(), "UpdatedBy" = @actor
                WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid
                  AND "EntityType" IN ('Patient', 'ClinicPatient')
                  AND "IsDeleted" = false
                  AND "FieldKey" = ANY(@retired) AND "IsActive" = true
                """, v2);
            retireCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
            retireCmd.Parameters.AddWithValue("tids", acceptableTenantIds);
            retireCmd.Parameters.AddWithValue("cid", binding.V2ClinicId!.Value);
            retireCmd.Parameters.AddWithValue("retired", retiredKeys);
            await retireCmd.ExecuteNonQueryAsync(ct);
        }

        // Load all non-deleted Patient/ClinicPatient definitions so we can reconcile exact keys,
        // known v1 aliases (e.g. degree_program -> program), and case-insensitive label duplicates.
        var existingRows = new List<ExistingCustomFieldRow>();
        await using (var cmd = new NpgsqlCommand("""
            SELECT "Id", "EntityType", "FieldKey", "Label", "DataType", "IsRequired",
                   "OptionsJson", "ConditionalOptionsJson", "BoundaryMode", "IsActive", "DisplayOrder"
            FROM public."CustomFieldDefinitions"
            WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid
              AND "EntityType" IN ('Patient', 'ClinicPatient')
              AND "IsDeleted" = false
            """, v2))
        {
            cmd.Parameters.AddWithValue("tids", acceptableTenantIds);
            cmd.Parameters.AddWithValue("cid", binding.V2ClinicId!.Value);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                existingRows.Add(new ExistingCustomFieldRow(
                    Id: r.GetGuid(0),
                    EntityType: r.GetString(1),
                    FieldKey: r.GetString(2),
                    Label: r.GetString(3),
                    DataType: r.GetString(4),
                    IsRequired: r.GetBoolean(5),
                    OptionsJson: r.IsDBNull(6) ? null : r.GetString(6),
                    ConditionalOptionsJson: r.IsDBNull(7) ? null : r.GetString(7),
                    BoundaryMode: r.IsDBNull(8) ? null : r.GetString(8),
                    IsActive: r.GetBoolean(9),
                    DisplayOrder: r.GetInt32(10)));
            }
        }

        // Preserve any custom clinic-configured colleges/programs from existing v2 definitions
        // (normalized to canonical college names) and merge existing program conditional mappings.
        static void MergeJsonStringArray(string? optionsJson, Action<string> onItem)
        {
            if (string.IsNullOrWhiteSpace(optionsJson)) return;
            try
            {
                using var doc = JsonDocument.Parse(optionsJson);
                if (doc.RootElement.ValueKind != JsonValueKind.Array) return;
                foreach (var el in doc.RootElement.EnumerateArray())
                {
                    if (el.ValueKind == JsonValueKind.String)
                    {
                        var val = SyncTransforms.Clean(el.GetString());
                        if (val is not null) onItem(val);
                    }
                }
            }
            catch (JsonException) { }
        }

        string? existingProgramCondJson = null;
        foreach (var row in existingRows)
        {
            var resolvedKey = SyncTransforms.ResolveCanonicalCustomFieldKey(row.FieldKey);
            var normLabel = SyncTransforms.NormalizeCustomFieldLabel(row.Label);

            if (string.Equals(resolvedKey, "college", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(normLabel, "college / faculty", StringComparison.Ordinal))
            {
                MergeJsonStringArray(row.OptionsJson, opt =>
                {
                    var normCollege = SyncTransforms.NormalizeCollegeName(opt);
                    if (normCollege is not null) colleges.Add(normCollege);
                });
            }
            else if (string.Equals(resolvedKey, "program", StringComparison.OrdinalIgnoreCase) ||
                     string.Equals(normLabel, "degree / academic program", StringComparison.Ordinal))
            {
                MergeJsonStringArray(row.OptionsJson, opt => programs.Add(opt));
                if (!string.IsNullOrWhiteSpace(row.ConditionalOptionsJson))
                {
                    // Merge all existing conditional mappings deterministically
                    existingProgramCondJson = existingProgramCondJson is null
                        ? row.ConditionalOptionsJson
                        : SyncTransforms.BuildProgramConditionalOptionsJson(
                            existingProgramCondJson,
                            ExtractConditionalMappingSets(row.ConditionalOptionsJson));
                }
            }
        }

        var programConditionalOptionsJson = SyncTransforms.BuildProgramConditionalOptionsJson(
            existingProgramCondJson,
            discoveredCollegePrograms);

        const string relationshipOptionsJson = "[\"Parent\",\"Spouse\",\"Child\",\"Sibling\",\"Guardian\",\"Relative\",\"Friend\",\"Workplace Colleague\",\"Other\"]";

        var defs = new List<(string Key, string Label, string DataType, string Category, bool Required, int Order, string? OptionsJson, string? Placeholder, string? VisibilityJson, string? ConditionalOptionsJson)>
        {
            // 8 university_ustp template fields
            ("affiliation", "Affiliation", "Select", "Institutional", false, 1, JsonSerializer.Serialize(new[] { "Student", "Employee/Faculty", "Dependent", "Guest" }), "Select institutional affiliation", null, null),
            ("student_id", "Student ID", "Text", "Student", false, 2, null, "e.g. 2024301234", "{\"source\":\"custom_field\",\"field\":\"affiliation\",\"operator\":\"equals\",\"value\":\"Student\"}", null),
            ("college", "College / Faculty", "Select", "Student", false, 3, JsonSerializer.Serialize(colleges.ToArray()), "Select college", "{\"source\":\"custom_field\",\"field\":\"affiliation\",\"operator\":\"equals\",\"value\":\"Student\"}", null),
            ("program", "Degree / Academic Program", "Select", "Student", false, 4, JsonSerializer.Serialize(programs.ToArray()), "Select academic program", "{\"source\":\"custom_field\",\"field\":\"affiliation\",\"operator\":\"equals\",\"value\":\"Student\"}", programConditionalOptionsJson),
            ("year_level", "Year Level", "Select", "Student", false, 5, JsonSerializer.Serialize(yearLevels.ToArray()), "Select year level", "{\"source\":\"custom_field\",\"field\":\"affiliation\",\"operator\":\"equals\",\"value\":\"Student\"}", null),
            ("employee_id", "Employee ID", "Text", "Employee", false, 6, null, "e.g. EMP-2024-889", "{\"source\":\"custom_field\",\"field\":\"affiliation\",\"operator\":\"equals\",\"value\":\"Employee/Faculty\"}", null),
            ("department", "Department", "Text", "Employee", false, 7, null, "e.g. Office of Student Affairs", "{\"source\":\"custom_field\",\"field\":\"affiliation\",\"operator\":\"equals\",\"value\":\"Employee/Faculty\"}", null),
            ("campus_location", "Campus Location", "Select", "Institutional", false, 8, JsonSerializer.Serialize(new[] { "Cagayan de Oro (Main)", "Claveria", "Jasaan", "Panaon", "Oroquieta", "Villanueva", "Balubal" }), "Select campus", null, null),

            // 9 Auto-created lossless dynamic v1 fields
            ("lrn", "Learner Reference Number (LRN)", "Text", "Student", false, 9, null, "12-digit DepEd LRN", "{\"source\":\"custom_field\",\"field\":\"affiliation\",\"operator\":\"equals\",\"value\":\"Student\"}", null),
            ("student_level", "Academic Level", "Select", "Student", false, 10, JsonSerializer.Serialize(studentLevels.Count > 0 ? studentLevels.ToArray() : new[] { "Senior High School", "Undergraduate", "Graduate" }), "Select academic level", "{\"source\":\"custom_field\",\"field\":\"affiliation\",\"operator\":\"equals\",\"value\":\"Student\"}", null),
            ("office", "Assigned Office / Unit", "Text", "Employee", false, 11, null, "Assigned campus office", "{\"source\":\"custom_field\",\"field\":\"affiliation\",\"operator\":\"equals\",\"value\":\"Employee/Faculty\"}", null),
            ("position", "Job Position", "Text", "Employee", false, 12, null, "Job position", "{\"source\":\"custom_field\",\"field\":\"affiliation\",\"operator\":\"equals\",\"value\":\"Employee/Faculty\"}", null),
            ("designation", "Official Designation", "Text", "Employee", false, 13, null, "Official designation", "{\"source\":\"custom_field\",\"field\":\"affiliation\",\"operator\":\"equals\",\"value\":\"Employee/Faculty\"}", null),
            ("place_of_birth", "Place of Birth", "Text", "Demographics", false, 14, null, "City / Province of birth", null, null),
            ("legacy_case_number", "Legacy Case Number", "Text", "Institutional", false, 15, null, "ClinicEZ v1 case number", null, null),
            ("tin", "Tax Identification Number (TIN)", "Text", "Statutory IDs", false, 16, null, "BIR TIN", null, null),
            ("philsys_id", "PhilSys National ID (PSN)", "Text", "Statutory IDs", false, 17, null, "Philippine Identification Number", null, null),

            // 13 patient_intake_contacts fields (5 secondary_address_* + 8 emergency contacts)
            ("secondary_address_line", "Secondary Street Address", "Text", "Address", false, 18, null, "Dormitory, Boarding House, Work, or Provincial Street Address", null, null),
            ("secondary_barangay", "Secondary Barangay", "Text", "Address", false, 19, null, "e.g. Barangay San Antonio, Poblacion", null, null),
            ("secondary_city", "Secondary City / Municipality", "Text", "Address", false, 20, null, "e.g. Cagayan de Oro City, Manila, Cebu City", null, null),
            ("secondary_province", "Secondary Province / Region", "Text", "Address", false, 21, null, "e.g. Misamis Oriental, Metro Manila, Cebu", null, null),
            ("secondary_postal_code", "Secondary Postal / ZIP Code", "Text", "Address", false, 22, null, "e.g. 9000, 1100", null, null),
            ("emergency_contact_name", "Primary Emergency Contact Name", "Text", "Emergency Contacts", false, 23, null, "Full name of primary emergency contact", null, null),
            ("emergency_contact_relationship", "Relationship to Patient", "Select", "Emergency Contacts", false, 24, relationshipOptionsJson, "Select relationship", null, null),
            ("emergency_contact_phone", "Emergency Contact Phone Number", "Text", "Emergency Contacts", false, 25, null, "e.g. 0917-123-4567 or (02) 8123-4567", null, null),
            ("emergency_contact_address", "Emergency Contact Address", "Text", "Emergency Contacts", false, 26, null, "Complete residential or workplace address", null, null),
            ("secondary_emergency_contact_name", "Secondary Emergency Contact Name", "Text", "Emergency Contacts", false, 27, null, "Full name of secondary / backup contact", null, null),
            ("secondary_emergency_contact_relationship", "Secondary Contact Relationship", "Select", "Emergency Contacts", false, 28, relationshipOptionsJson, "Select relationship", null, null),
            ("secondary_emergency_contact_phone", "Secondary Contact Phone Number", "Text", "Emergency Contacts", false, 29, null, "e.g. 0918-987-6543", null, null),
            ("secondary_emergency_contact_address", "Secondary Contact Address", "Text", "Emergency Contacts", false, 30, null, "Complete residential or workplace address", null, null)
        };

        var canonicalDefKeys = new HashSet<string>(defs.Select(x => x.Key), StringComparer.OrdinalIgnoreCase);
        var retiredKeySet = new HashSet<string>(retiredKeys, StringComparer.OrdinalIgnoreCase);
        var claimedIds = new HashSet<Guid>();
        var discoveredKeyAliases = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var provisioned = new List<string>();
        var counter = summary.For("CustomFieldDefinition");
        var hasDeletedAuditCols = await ColumnExistsAsync(v2, "CustomFieldDefinitions", "DeletedAt", ct) &&
                                  await ColumnExistsAsync(v2, "CustomFieldDefinitions", "DeletedBy", ct);

        foreach (var d in defs)
        {
            var normalizedDefLabel = SyncTransforms.NormalizeCustomFieldLabel(d.Label);
            var matches = existingRows
                .Where(row => !claimedIds.Contains(row.Id) && !retiredKeySet.Contains(row.FieldKey))
                .Where(row =>
                    string.Equals(row.FieldKey, d.Key, StringComparison.OrdinalIgnoreCase) ||
                    (!canonicalDefKeys.Contains(row.FieldKey) &&
                     (string.Equals(SyncTransforms.ResolveCanonicalCustomFieldKey(row.FieldKey), d.Key, StringComparison.OrdinalIgnoreCase) ||
                      (!string.IsNullOrEmpty(normalizedDefLabel) &&
                       string.Equals(SyncTransforms.NormalizeCustomFieldLabel(row.Label), normalizedDefLabel, StringComparison.Ordinal)))))
                .OrderBy(row => string.Equals(row.FieldKey, d.Key, StringComparison.OrdinalIgnoreCase) ? 0 : 1)
                .ThenBy(row => string.Equals(row.EntityType, "Patient", StringComparison.Ordinal) ? 0 : 1)
                .ThenBy(row => row.IsActive ? 0 : 1)
                .ThenBy(row => !string.IsNullOrWhiteSpace(row.ConditionalOptionsJson) ? 0 : 1)
                .ThenBy(row => row.IsRequired ? 0 : 1)
                .ThenBy(row => row.DisplayOrder)
                .ThenBy(row => row.Id)
                .ToList();

            if (matches.Count > 0)
            {
                foreach (var m in matches)
                {
                    claimedIds.Add(m.Id);
                    if (!string.Equals(m.FieldKey, d.Key, StringComparison.OrdinalIgnoreCase))
                    {
                        discoveredKeyAliases[m.FieldKey] = d.Key;
                    }
                }

                var keeper = matches[0];
                var duplicates = matches.Skip(1).ToList();
                var mergedIsRequired = keeper.IsRequired || d.Required || duplicates.Any(dup => dup.IsRequired);

                var needsHeal = !string.Equals(keeper.FieldKey, d.Key, StringComparison.Ordinal) ||
                                !string.Equals(keeper.EntityType, "Patient", StringComparison.Ordinal) ||
                                !string.Equals(keeper.DataType, d.DataType, StringComparison.Ordinal) ||
                                keeper.BoundaryMode is not null ||
                                !keeper.IsActive ||
                                mergedIsRequired != keeper.IsRequired ||
                                duplicates.Count > 0 ||
                                (d.OptionsJson is not null && !string.Equals(keeper.OptionsJson, d.OptionsJson, StringComparison.Ordinal)) ||
                                (d.ConditionalOptionsJson is not null && !string.Equals(keeper.ConditionalOptionsJson, d.ConditionalOptionsJson, StringComparison.Ordinal));

                if (!needsHeal)
                {
                    counter.Unchanged++;
                    continue;
                }

                counter.Updated++;
                provisioned.Add(d.Key);
                if (isDryRun) continue;

                // Soft-delete duplicate alias/label rows BEFORE updating keeper's EntityType/FieldKey
                // so IX_CustomFieldDefinitions_TenantId_ClinicId_EntityType_FieldKey never collides.
                if (duplicates.Count > 0)
                {
                    var dupIds = duplicates.Select(x => x.Id).ToArray();
                    var dedupSql = hasDeletedAuditCols
                        ? """
                          UPDATE public."CustomFieldDefinitions"
                          SET "IsActive" = false,
                              "IsDeleted" = true,
                              "DeletedAt" = now(),
                              "DeletedBy" = @actor,
                              "UpdatedAt" = now(),
                              "UpdatedBy" = @actor
                          WHERE "Id" = ANY(@dupIds)
                          """
                        : """
                          UPDATE public."CustomFieldDefinitions"
                          SET "IsActive" = false,
                              "IsDeleted" = true,
                              "UpdatedAt" = now(),
                              "UpdatedBy" = @actor
                          WHERE "Id" = ANY(@dupIds)
                          """;
                    await using var dedupCmd = new NpgsqlCommand(dedupSql, v2);
                    dedupCmd.Parameters.AddWithValue("dupIds", dupIds);
                    dedupCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                    await dedupCmd.ExecuteNonQueryAsync(ct);
                }

                const string healSql = """
                    UPDATE public."CustomFieldDefinitions"
                    SET "EntityType" = 'Patient',
                        "FieldKey" = @key,
                        "Label" = @label,
                        "DataType" = @dataType,
                        "Category" = @category,
                        "IsRequired" = @req,
                        "DisplayOrder" = @ord,
                        "OptionsJson" = @opts,
                        "Placeholder" = @ph,
                        "VisibilityRuleJson" = @vis,
                        "ConditionalOptionsJson" = COALESCE(@condOpts, "ConditionalOptionsJson"),
                        "BoundaryMode" = NULL,
                        "IsActive" = true,
                        "UpdatedAt" = now(),
                        "UpdatedBy" = @actor
                    WHERE "Id" = @id
                    """;
                await using var healCmd = new NpgsqlCommand(healSql, v2);
                healCmd.Parameters.AddWithValue("id", keeper.Id);
                healCmd.Parameters.AddWithValue("key", d.Key);
                healCmd.Parameters.AddWithValue("label", d.Label);
                healCmd.Parameters.AddWithValue("dataType", d.DataType);
                healCmd.Parameters.AddWithValue("category", d.Category);
                healCmd.Parameters.AddWithValue("req", mergedIsRequired);
                healCmd.Parameters.AddWithValue("ord", d.Order);
                healCmd.Parameters.AddWithValue("opts", (object?)d.OptionsJson ?? DBNull.Value);
                healCmd.Parameters.AddWithValue("ph", (object?)d.Placeholder ?? DBNull.Value);
                healCmd.Parameters.AddWithValue("vis", (object?)d.VisibilityJson ?? DBNull.Value);
                healCmd.Parameters.AddWithValue("condOpts", (object?)d.ConditionalOptionsJson ?? DBNull.Value);
                healCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                await healCmd.ExecuteNonQueryAsync(ct);
                continue;
            }

            provisioned.Add(d.Key);
            counter.Created++;
            if (isDryRun) continue;

            var defId = DeterministicUuid.CustomFieldDefId(binding.V2ClinicId!.Value, d.Key);
            const string insertSql = """
                INSERT INTO public."CustomFieldDefinitions" (
                    "Id", "EntityType", "FieldKey", "Label", "DataType", "Category",
                    "IsRequired", "DisplayOrder", "OptionsJson", "Placeholder", "IsActive",
                    "VisibilityRuleJson", "ConditionalOptionsJson", "BoundaryMode",
                    "CreatedAt", "CreatedBy", "UpdatedAt", "UpdatedBy", "IsDeleted",
                    "TenantId", "ClinicId"
                ) VALUES (
                    @id, 'Patient', @key, @label, @dataType, @category,
                    @req, @ord, @opts, @ph, true,
                    @vis, @condOpts, NULL,
                    now(), @actor, now(), @actor, false,
                    @tid, @cid
                ) ON CONFLICT ("Id") DO NOTHING
                """;
            await using var cmd = new NpgsqlCommand(insertSql, v2);
            cmd.Parameters.AddWithValue("id", defId);
            cmd.Parameters.AddWithValue("key", d.Key);
            cmd.Parameters.AddWithValue("label", d.Label);
            cmd.Parameters.AddWithValue("dataType", d.DataType);
            cmd.Parameters.AddWithValue("category", d.Category);
            cmd.Parameters.AddWithValue("req", d.Required);
            cmd.Parameters.AddWithValue("ord", d.Order);
            cmd.Parameters.AddWithValue("opts", (object?)d.OptionsJson ?? DBNull.Value);
            cmd.Parameters.AddWithValue("ph", (object?)d.Placeholder ?? DBNull.Value);
            cmd.Parameters.AddWithValue("vis", (object?)d.VisibilityJson ?? DBNull.Value);
            cmd.Parameters.AddWithValue("condOpts", (object?)d.ConditionalOptionsJson ?? DBNull.Value);
            cmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
            cmd.Parameters.AddWithValue("tid", binding.V2TenantId!);
            cmd.Parameters.AddWithValue("cid", binding.V2ClinicId!.Value);
            await cmd.ExecuteNonQueryAsync(ct);
        }

        return (provisioned, discoveredKeyAliases);
    }

    private static Dictionary<string, SortedSet<string>> ExtractConditionalMappingSets(string conditionalOptionsJson)
    {
        var result = new Dictionary<string, SortedSet<string>>(StringComparer.OrdinalIgnoreCase);
        try
        {
            using var doc = JsonDocument.Parse(conditionalOptionsJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return result;
            if (!doc.RootElement.TryGetProperty("mapping", out var mapEl) || mapEl.ValueKind != JsonValueKind.Object) return result;
            foreach (var prop in mapEl.EnumerateObject())
            {
                if (prop.Value.ValueKind != JsonValueKind.Array) continue;
                var college = SyncTransforms.NormalizeCollegeName(prop.Name);
                if (college is null) continue;
                if (!result.TryGetValue(college, out var set))
                {
                    set = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);
                    result[college] = set;
                }
                foreach (var item in prop.Value.EnumerateArray())
                {
                    if (item.ValueKind == JsonValueKind.String)
                    {
                        var prog = SyncTransforms.Clean(item.GetString());
                        if (prog is not null) set.Add(prog);
                    }
                }
            }
        }
        catch (JsonException) { }
        return result;
    }

    /// <summary>
    /// Idempotently reconciles already-migrated <c>Patients.CustomFields</c> JSONB rows in v2:
    /// folds alias keys (e.g. <c>degree_program</c> -> <c>program</c>) without overwriting non-empty
    /// canonical values, normalizes v1 college acronyms (<c>CEA</c> -> full v2 college name), and
    /// refreshes <c>sync_row_hashes.v2_expected_hash</c> for unmodified v1-synced patients so
    /// subsequent syncs never report false <c>V2Modified</c> conflicts.
    /// </summary>
    private async Task ReconcileExistingPatientCustomFieldsAsync(
        NpgsqlConnection v2,
        SyncBinding binding,
        IReadOnlyDictionary<string, string> discoveredKeyAliases,
        bool isDryRun,
        SyncRunSummary summary,
        CancellationToken ct)
    {
        var aliasKeys = new HashSet<string>(SyncTransforms.CanonicalCustomFieldKeyAliases.Keys, StringComparer.OrdinalIgnoreCase);
        foreach (var k in discoveredKeyAliases.Keys) aliasKeys.Add(k);
        var aliasKeysArr = aliasKeys.ToArray();
        var collegeAliasesArr = SyncTransforms.NonCanonicalCollegeTokens;

        var candidateRows = new List<(Guid Id, string CustomFieldsJson)>();
        await using (var cmd = new NpgsqlCommand("""
            SELECT "Id", "CustomFields"::text
            FROM public."Patients"
            WHERE "TenantId" = ANY(@tids)
              AND "ClinicId" = @cid
              AND "IsDeleted" = false
              AND (
                  "CustomFields" ?| @aliasKeys
                  OR regexp_replace(upper(trim(COALESCE("CustomFields"->>'college', ''))), '\s+', ' ', 'g') = ANY(@collegeAliases)
              )
            """, v2))
        {
            cmd.Parameters.AddWithValue("tids", GetAcceptableTenantIds(binding));
            cmd.Parameters.AddWithValue("cid", binding.V2ClinicId!.Value);
            cmd.Parameters.AddWithValue("aliasKeys", aliasKeysArr);
            cmd.Parameters.AddWithValue("collegeAliases", collegeAliasesArr);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                candidateRows.Add((r.GetGuid(0), r.IsDBNull(1) ? "{}" : r.GetString(1)));
            }
        }

        if (candidateRows.Count == 0) return;

        if (isDryRun)
        {
            summary.Notes.Add($"Dry-run detected {candidateRows.Count} patient custom-field payload(s) requiring canonical key or college normalization.");
            return;
        }

        var storedHashes = await _ledger.LoadRowHashesAsync(binding.Id, "Patient", ct);
        var storedHashesByV2Id = new Dictionary<Guid, (string V1Id, StoredRowHash Hash)>();
        foreach (var kv in storedHashes)
        {
            storedHashesByV2Id[kv.Value.V2Id] = (kv.Key, kv.Value);
        }

        var hasAvatarCol = await ColumnExistsAsync(v2, "Patients", "AvatarUrl", ct);
        var hasAvatarCryptoCol = hasAvatarCol && await ColumnExistsAsync(v2, "Patients", "AvatarEncryptionAlgorithm", ct);
        var updatedCount = 0;

        for (var offset = 0; offset < candidateRows.Count; offset += 250)
        {
            var slice = candidateRows.GetRange(offset, Math.Min(250, candidateRows.Count - offset));
            var sliceIds = slice.Select(x => x.Id).ToArray();
            var existingStates = await LoadExistingClinicPatientStatesAsync(v2, sliceIds, hasAvatarCol, hasAvatarCryptoCol, ct);

            await using var writeBatch = new NpgsqlBatch(v2);
            var expectedHashUpdates = new List<(string V1Id, string V2ExpectedHash)>();

            foreach (var (patientId, rawCf) in slice)
            {
                var cfDict = JsonSerializer.Deserialize<Dictionary<string, object?>>(rawCf) ?? new Dictionary<string, object?>();
                var reconciled = SyncTransforms.ReconcilePatientCustomFieldsDictionary(cfDict, out var changed, discoveredKeyAliases);
                if (!changed) continue;

                var reconciledJson = SyncTransforms.SerializeSortedJson(reconciled);
                var updateCmd = new NpgsqlBatchCommand("""
                    UPDATE public."Patients"
                    SET "CustomFields" = @cf::jsonb,
                        "UpdatedAt" = now(),
                        "UpdatedBy" = @actor
                    WHERE "Id" = @id
                    """);
                updateCmd.Parameters.AddWithValue("id", patientId);
                updateCmd.Parameters.AddWithValue("cf", reconciledJson);
                updateCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                writeBatch.BatchCommands.Add(updateCmd);
                updatedCount++;

                if (storedHashesByV2Id.TryGetValue(patientId, out var stored) &&
                    existingStates.TryGetValue(patientId, out var state))
                {
                    var preHash = DeterministicUuid.ComputeCanonicalHash(state.Fields);
                    var matchesExpected = string.Equals(preHash, stored.Hash.V2ExpectedHash, StringComparison.Ordinal) ||
                        (hasAvatarCol &&
                         state.Fields.GetValueOrDefault("avatarUrl") is null &&
                         string.Equals(ComputeCanonicalHashWithoutKey(state.Fields, "avatarUrl"), stored.Hash.V2ExpectedHash, StringComparison.Ordinal));

                    if (matchesExpected)
                    {
                        var updatedFields = new Dictionary<string, string?>(state.Fields, StringComparer.Ordinal)
                        {
                            ["customFields"] = reconciledJson
                        };
                        var postHash = DeterministicUuid.ComputeCanonicalHash(updatedFields);
                        expectedHashUpdates.Add((stored.V1Id, postHash));
                    }
                }
            }

            if (writeBatch.BatchCommands.Count > 0)
            {
                await writeBatch.ExecuteNonQueryAsync(ct);
            }
            if (expectedHashUpdates.Count > 0)
            {
                await _ledger.UpdateV2ExpectedHashBatchAsync(binding.Id, "Patient", expectedHashUpdates, ct);
            }
        }

        if (updatedCount > 0)
        {
            summary.Notes.Add($"Canonicalized custom-field keys and college values on {updatedCount} existing patient record(s).");
        }
    }

    // -------------------------------------------------------------------------
    // Step 2: Cohort Selection (Full / Diverse Sample / Incremental CDC Drain)
    // -------------------------------------------------------------------------
    private async Task<List<int>> LoadFullScopedCohortAsync(NpgsqlConnection v1, SyncBinding binding, CancellationToken ct)
    {
        var ids = new List<int>(16000);
        const string sql = """
            SELECT DISTINCT u.id
            FROM public."User" u
            WHERE u."isActive" = true AND u."deletedAt" IS NULL
              AND (
                  EXISTS (SELECT 1 FROM public."ClinicPatient" cp WHERE cp."patientId" = u.id AND cp."clinicId" = @cid AND cp."deletedAt" IS NULL)
                  OR (
                      @oid IS NOT NULL
                      AND EXISTS (SELECT 1 FROM public."OrganizationMember" om WHERE om."userId" = u.id AND om."organizationId" = @oid)
                      AND NOT EXISTS (SELECT 1 FROM public."ClinicPatient" cp_del WHERE cp_del."patientId" = u.id AND cp_del."clinicId" = @cid AND cp_del."deletedAt" IS NOT NULL)
                  )
              )
            ORDER BY u.id ASC
            """;
        await using var cmd = new NpgsqlCommand(sql, v1);
        cmd.Parameters.AddWithValue("cid", binding.V1ClinicId!.Value);
        cmd.Parameters.Add(new NpgsqlParameter("oid", NpgsqlDbType.Integer) { Value = (object?)binding.V1OrgId ?? DBNull.Value });
        await using var r = await cmd.ExecuteReaderAsync(ct);
        while (await r.ReadAsync(ct)) ids.Add(r.GetInt32(0));
        return ids;
    }

    /// <summary>
    /// Deliberately selects a rich edge-case sample cohort (up to `limit` patients) covering:
    /// missing DOB, student with LRN, employee with office/position/designation, PhilHealth holder,
    /// pre-assessment without consult, full consultation + Rx + dispense + lab/img/ECG + med cert + attachments.
    /// </summary>
    private async Task<List<int>> SelectDiverseSampleCohortAsync(NpgsqlConnection v1, SyncBinding binding, int limit, CancellationToken ct)
    {
        var selected = new LinkedList<int>();
        var seen = new HashSet<int>();
        void AddIds(IEnumerable<int> list)
        {
            foreach (var id in list)
            {
                if (seen.Count >= limit) break;
                if (seen.Add(id)) selected.AddLast(id);
            }
        }

        var cid = binding.V1ClinicId!.Value;
        var oid = binding.V1OrgId;
        var bucketSize = Math.Max(2, limit / 6);

        // Bucket A: Patients with Consultation + Rx + Vitals + MedCert
        AddIds(await QueryIdBucketAsync(v1, """
            SELECT DISTINCT cp."patientId" FROM public."ClinicPatient" cp
            JOIN public."User" u ON u.id = cp."patientId" AND u."isActive" = true AND u."deletedAt" IS NULL
            JOIN public."ConsultationTicket" t ON t."clinicPatientId" = cp.id AND t."clinicId" = @cid AND t."isActive" = true
            WHERE cp."clinicId" = @cid AND cp."deletedAt" IS NULL
              AND EXISTS (SELECT 1 FROM public."Prescription" p WHERE p."consultationTicketId" = t.id AND p."isActive" = true)
            ORDER BY cp."patientId" DESC LIMIT @lim
            """, cid, oid, bucketSize, ct));

        // Bucket B: Patients with Missing DOB (testing nullable DateOfBirth!)
        AddIds(await QueryIdBucketAsync(v1, """
            SELECT DISTINCT u.id FROM public."User" u
            WHERE u."isActive" = true AND u."deletedAt" IS NULL AND u.dob IS NULL
              AND (EXISTS (SELECT 1 FROM public."ClinicPatient" cp WHERE cp."patientId" = u.id AND cp."clinicId" = @cid AND cp."deletedAt" IS NULL)
                   OR (@oid IS NOT NULL AND EXISTS (SELECT 1 FROM public."OrganizationMember" om WHERE om."userId" = u.id AND om."organizationId" = @oid)))
              AND NOT EXISTS (SELECT 1 FROM public."ClinicPatient" cp_del WHERE cp_del."patientId" = u.id AND cp_del."clinicId" = @cid AND cp_del."deletedAt" IS NOT NULL)
            ORDER BY u.id ASC LIMIT @lim
            """, cid, oid, bucketSize, ct));

        // Bucket C: Students with LRN (testing dynamic custom field `lrn`!)
        AddIds(await QueryIdBucketAsync(v1, """
            SELECT DISTINCT sr."userId" FROM public."UserStudentRecord" sr
            JOIN public."User" u ON u.id = sr."userId" AND u."isActive" = true AND u."deletedAt" IS NULL
            WHERE sr."deletedAt" IS NULL AND sr.lrn IS NOT NULL AND trim(sr.lrn) <> ''
              AND (@oid IS NULL OR sr."organizationId" = @oid)
              AND NOT EXISTS (SELECT 1 FROM public."ClinicPatient" cp_del WHERE cp_del."patientId" = u.id AND cp_del."clinicId" = @cid AND cp_del."deletedAt" IS NOT NULL)
            ORDER BY sr."userId" ASC LIMIT @lim
            """, cid, oid, bucketSize, ct));

        // Bucket D: Employees with office / position / designation
        AddIds(await QueryIdBucketAsync(v1, """
            SELECT DISTINCT er."userId" FROM public."UserEmploymentRecord" er
            JOIN public."User" u ON u.id = er."userId" AND u."isActive" = true AND u."deletedAt" IS NULL
            WHERE er."deletedAt" IS NULL AND (@oid IS NULL OR er."organizationId" = @oid)
              AND NOT EXISTS (SELECT 1 FROM public."ClinicPatient" cp_del WHERE cp_del."patientId" = u.id AND cp_del."clinicId" = @cid AND cp_del."deletedAt" IS NOT NULL)
            ORDER BY er."userId" ASC LIMIT @lim
            """, cid, oid, bucketSize, ct));

        // Bucket E: Patients with PreAssessmentNote WITHOUT ConsultationTicket (visit spine bridge!)
        AddIds(await QueryIdBucketAsync(v1, """
            SELECT DISTINCT ar."userId" FROM public."PreAssessmentNote" pa
            JOIN public."AppointmentRequester" ar ON ar."appointmentId" = pa."appointmentId"
            JOIN public."User" u ON u.id = ar."userId" AND u."isActive" = true AND u."deletedAt" IS NULL
            WHERE pa."clinicId" = @cid
              AND NOT EXISTS (SELECT 1 FROM public."ConsultationTicket" t WHERE t."appointmentId" = pa."appointmentId")
              AND NOT EXISTS (SELECT 1 FROM public."ClinicPatient" cp_del WHERE cp_del."patientId" = u.id AND cp_del."clinicId" = @cid AND cp_del."deletedAt" IS NOT NULL)
            ORDER BY ar."userId" DESC LIMIT @lim
            """, cid, oid, bucketSize, ct));

        // Bucket F: Patients with Lab/Imaging/HeartStation requests or PhilHealth or Legacy Auth0
        AddIds(await QueryIdBucketAsync(v1, """
            SELECT DISTINCT cp."patientId" FROM public."ClinicPatient" cp
            JOIN public."User" u ON u.id = cp."patientId" AND u."isActive" = true AND u."deletedAt" IS NULL
            WHERE cp."clinicId" = @cid AND cp."deletedAt" IS NULL
              AND (EXISTS (SELECT 1 FROM public."ClinicLaboratoryRequest" lr WHERE lr."clinicPatientId" = cp.id)
                   OR EXISTS (SELECT 1 FROM public."PhilHealthRecord" pr WHERE pr."userId" = u.id AND pr."deletedAt" IS NULL)
                   OR u."userId" LIKE 'auth0|%')
            ORDER BY cp."patientId" DESC LIMIT @lim
            """, cid, oid, limit, ct));

        // Fill remainder if needed
        if (seen.Count < limit)
        {
            AddIds(await QueryIdBucketAsync(v1, """
                SELECT DISTINCT u.id FROM public."User" u
                WHERE u."isActive" = true AND u."deletedAt" IS NULL
                  AND EXISTS (SELECT 1 FROM public."ClinicPatient" cp WHERE cp."patientId" = u.id AND cp."clinicId" = @cid AND cp."deletedAt" IS NULL)
                ORDER BY u.id ASC LIMIT @lim
                """, cid, oid, limit, ct));
        }

        return selected.OrderBy(x => x).ToList();
    }

    private sealed record ChangelogDrainResult(
        List<int> ScopedUserIds,
        List<DeletedCdcEvent> DeletedEvents,
        long MaxSeq,
        int RawEventCount);

    private async Task<ChangelogDrainResult> DrainIncrementalChangelogAsync(
        NpgsqlConnection v1,
        SyncBinding binding,
        long afterSeq,
        CancellationToken ct)
    {
        var userIds = new SortedSet<int>();
        var deletedEvents = new List<DeletedCdcEvent>();
        long cursor = afterSeq;
        var rawCount = 0;

        CdcBatchResolution batch;
        do
        {
            batch = await _cdcResolver.ResolveBatchAsync(
                v1, cursor, binding.V1ClinicId, binding.V1OrgId, isGlobal: false, batchLimit: 5000, ct);

            foreach (var uid in batch.ScopedUserIds)
            {
                userIds.Add(uid);
            }
            if (batch.DeletedEvents.Count > 0)
            {
                deletedEvents.AddRange(batch.DeletedEvents);
            }
            rawCount += batch.RawEventCount;
            if (batch.MaxSeq > cursor)
            {
                cursor = batch.MaxSeq;
            }
            else if (batch.HasMore)
            {
                break;
            }
        } while (batch.HasMore);

        return new ChangelogDrainResult(userIds.ToList(), deletedEvents, cursor, rawCount);
    }

    private static string NormalizeTrack1EntityType(string resolverEntityType) =>
        string.Equals(resolverEntityType, "PatientPhilHealth", StringComparison.OrdinalIgnoreCase)
            ? "PatientPhilHealthMembership"
            : resolverEntityType;

    private async Task ApplyCdcDeletionShieldAsync(
        NpgsqlConnection v1,
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        IReadOnlyList<DeletedCdcEvent> deletedEvents,
        bool isDryRun,
        SyncRunSummary summary,
        CancellationToken ct)
    {
        if (deletedEvents.Count == 0) return;

        var candidatesByEntity = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
        foreach (var evt in deletedEvents)
        {
            foreach (var (rawType, v1Id) in ScopedCdcIdResolver.GetTrack1DeleteMapKeys(evt, binding.V1ClinicId))
            {
                var entityType = NormalizeTrack1EntityType(rawType);
                if (!candidatesByEntity.TryGetValue(entityType, out var set))
                {
                    set = new HashSet<string>(StringComparer.Ordinal);
                    candidatesByEntity[entityType] = set;
                }
                set.Add(v1Id);
            }
        }

        if (candidatesByEntity.Count == 0) return;

        HashSet<string>? activePatientIdsInScope = null;
        if (candidatesByEntity.TryGetValue("Patient", out var patientCandidateIds) && patientCandidateIds.Count > 0)
        {
            activePatientIdsInScope = await LoadActiveScopedPatientIdStringsAsync(v1, binding, patientCandidateIds, ct);
        }

        var diffBatch = new List<(string EntityType, string V1Id, Guid? V2Id, string Action, IReadOnlyList<string> ChangedFields)>();
        foreach (var (entityType, v1Ids) in candidatesByEntity)
        {
            var mappings = await _ledger.GetIdMappingsByV1IdsAsync(binding.Id, entityType, v1Ids, ct);
            if (string.Equals(entityType, "PatientHomeMedication", StringComparison.Ordinal))
            {
                foreach (var baseId in v1Ids)
                {
                    var prefixed = await _ledger.GetIdMappingsByV1IdPrefixAsync(binding.Id, entityType, baseId + ":", ct);
                    foreach (var kv in prefixed) mappings[kv.Key] = kv.Value;
                }
            }
            if (mappings.Count == 0) continue;

            var existingActiveV2 = await FilterExistingV2IdsForEntityAsync(v2, entityType, GetAcceptableTenantIds(binding), binding.V2ClinicId!.Value, mappings.Values.ToArray(), ct);
            foreach (var (v1Id, v2Id) in mappings)
            {
                if (!existingActiveV2.Contains(v2Id)) continue;
                if (string.Equals(entityType, "Patient", StringComparison.Ordinal) &&
                    activePatientIdsInScope is not null &&
                    activePatientIdsInScope.Contains(v1Id))
                {
                    continue;
                }
                await RecordShieldedDeleteAsync(binding, runId, entityType, v1Id, v2Id, isDryRun, summary, diffBatch, ct);
            }
        }

        if (diffBatch.Count > 0)
        {
            await _ledger.RecordDiffsBatchAsync(runId, binding.Id, diffBatch, ct);
        }
    }

    private static async Task<HashSet<string>> LoadActiveScopedPatientIdStringsAsync(
        NpgsqlConnection v1,
        SyncBinding binding,
        HashSet<string> candidateV1Ids,
        CancellationToken ct)
    {
        var result = new HashSet<string>(StringComparer.Ordinal);
        var numericIds = new List<int>(candidateV1Ids.Count);
        foreach (var raw in candidateV1Ids)
        {
            if (int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var uid))
            {
                numericIds.Add(uid);
            }
        }
        if (numericIds.Count == 0) return result;

        const string sql = """
            SELECT u.id
            FROM public."User" u
            WHERE u.id = ANY(@ids)
              AND u."isActive" = true AND u."deletedAt" IS NULL
              AND (
                  EXISTS (SELECT 1 FROM public."ClinicPatient" cp WHERE cp."patientId" = u.id AND cp."clinicId" = @cid AND cp."deletedAt" IS NULL)
                  OR (
                      @oid IS NOT NULL
                      AND EXISTS (SELECT 1 FROM public."OrganizationMember" om WHERE om."userId" = u.id AND om."organizationId" = @oid)
                      AND NOT EXISTS (SELECT 1 FROM public."ClinicPatient" cp_del WHERE cp_del."patientId" = u.id AND cp_del."clinicId" = @cid AND cp_del."deletedAt" IS NOT NULL)
                  )
              )
            """;
        await using var cmd = new NpgsqlCommand(sql, v1);
        cmd.Parameters.AddWithValue("ids", numericIds.ToArray());
        cmd.Parameters.AddWithValue("cid", binding.V1ClinicId!.Value);
        cmd.Parameters.Add(new NpgsqlParameter("oid", NpgsqlDbType.Integer) { Value = (object?)binding.V1OrgId ?? DBNull.Value });
        await using var r = await cmd.ExecuteReaderAsync(ct);
        while (await r.ReadAsync(ct))
        {
            result.Add(r.GetInt32(0).ToString(CultureInfo.InvariantCulture));
        }
        return result;
    }

    private async Task ApplyMappedPatientsDeletionShieldAsync(
        NpgsqlConnection v1,
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        IReadOnlyCollection<int> activeCohortUserIds,
        bool isDryRun,
        SyncRunSummary summary,
        CancellationToken ct)
    {
        var mappedPatients = await _ledger.GetAllIdMappingsForEntityAsync(binding.Id, "Patient", ct);
        if (mappedPatients.Count == 0) return;

        var activeSet = activeCohortUserIds as HashSet<int> ?? new HashSet<int>(activeCohortUserIds);
        var missingOrInactive = new List<(string V1Id, Guid V2Id)>();
        foreach (var (v1Id, v2Id) in mappedPatients)
        {
            if (!int.TryParse(v1Id, out var uid) || !activeSet.Contains(uid))
            {
                missingOrInactive.Add((v1Id, v2Id));
            }
        }

        if (missingOrInactive.Count == 0) return;

        var existingV2 = await FilterExistingV2IdsForEntityAsync(
            v2, "Patient", GetAcceptableTenantIds(binding), binding.V2ClinicId!.Value,
            missingOrInactive.Select(x => x.V2Id).ToArray(), ct);
        if (existingV2.Count == 0) return;

        var diffBatch = new List<(string EntityType, string V1Id, Guid? V2Id, string Action, IReadOnlyList<string> ChangedFields)>();
        foreach (var (v1Id, v2Id) in missingOrInactive)
        {
            if (!existingV2.Contains(v2Id)) continue;
            await RecordShieldedDeleteAsync(binding, runId, "Patient", v1Id, v2Id, isDryRun, summary, diffBatch, ct);
        }

        if (diffBatch.Count > 0)
        {
            await _ledger.RecordDiffsBatchAsync(runId, binding.Id, diffBatch, ct);
        }
    }

    private async Task RecordShieldedDeleteAsync(
        SyncBinding binding,
        Guid runId,
        string entityType,
        string v1Id,
        Guid v2Id,
        bool isDryRun,
        SyncRunSummary summary,
        List<(string EntityType, string V1Id, Guid? V2Id, string Action, IReadOnlyList<string> ChangedFields)> diffBatch,
        CancellationToken ct)
    {
        summary.For(entityType).ShieldedDeletes++;
        diffBatch.Add((entityType, v1Id, v2Id, SyncDiffAction.ShieldDelete, new[] { "isDeleted" }));
        if (!isDryRun)
        {
            await _ledger.RecordConflictAsync(
                binding.Id, runId, entityType, v1Id, v2Id,
                SyncConflictType.V1SoftDeletedShielded, new[] { "isDeleted" }, ct);
        }
    }

    private async Task ApplyChildDeletionShieldAsync(
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        string entityType,
        Guid[] v2PatientIds,
        IReadOnlySet<string> activeV1IdsForChunk,
        bool isDryRun,
        SyncRunSummary summary,
        List<(string EntityType, string V1Id, Guid? V2Id, string Action, IReadOnlyList<string> ChangedFields)> diffBatch,
        CancellationToken ct)
    {
        if (v2PatientIds.Length == 0) return;
        var tableName = GetV2TableNameForEntity(entityType);
        if (tableName is null) return;

        var activeV2Rows = new List<Guid>();
        var sql = string.Equals(entityType, "LabOrderItem", StringComparison.Ordinal)
            ? """
              SELECT i."Id"
              FROM public."LabOrderItems" i
              JOIN public."LabOrders" o ON o."Id" = i."LabOrderId"
              WHERE o."TenantId" = ANY(@tids) AND o."ClinicId" = @cid
                AND o."PatientId" = ANY(@pids) AND i."IsDeleted" = false
              """
            : string.Equals(entityType, "Prescription", StringComparison.Ordinal)
            ? """
              SELECT p."Id"
              FROM public."Prescriptions" p
              JOIN public."Consultations" c ON c."Id" = p."ConsultationEncounterId"
              WHERE c."TenantId" = ANY(@tids) AND c."ClinicId" = @cid
                AND c."PatientId" = ANY(@pids) AND p."IsDeleted" = false
              """
            : $"""
              SELECT "Id"
              FROM public."{tableName}"
              WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid
                AND "PatientId" = ANY(@pids) AND "IsDeleted" = false
              """;

        await using (var cmd = new NpgsqlCommand(sql, v2))
        {
            cmd.Parameters.AddWithValue("tids", GetAcceptableTenantIds(binding));
            cmd.Parameters.AddWithValue("cid", binding.V2ClinicId!.Value);
            cmd.Parameters.AddWithValue("pids", v2PatientIds);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct)) activeV2Rows.Add(r.GetGuid(0));
        }

        if (activeV2Rows.Count == 0) return;

        var v2Set = new HashSet<Guid>(activeV2Rows);
        var mapped = await _ledger.GetAllIdMappingsForEntityAsync(binding.Id, entityType, ct);
        foreach (var (v1Id, v2Id) in mapped)
        {
            if (!v2Set.Contains(v2Id)) continue;
            if (activeV1IdsForChunk.Contains(v1Id)) continue;
            await RecordShieldedDeleteAsync(binding, runId, entityType, v1Id, v2Id, isDryRun, summary, diffBatch, ct);
        }
    }

    // -------------------------------------------------------------------------
    // Step 4: Sync Patients (Lossless Dynamic CustomFields + v2-wins + Deletion Shield)
    // -------------------------------------------------------------------------
    private async Task<(Dictionary<int, string> PatientNames, List<int> ActiveCohortUserIds)> SyncPatientsAsync(
        NpgsqlConnection v1,
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        List<int> cohortUserIds,
        bool isDryRun,
        bool forceV1OnConflict,
        SyncRunSummary summary,
        CancellationToken ct)
    {
        var patientNames = new Dictionary<int, string>(cohortUserIds.Count);
        var activeCohortUserIds = new List<int>(cohortUserIds.Count);
        var counter = summary.For("Patient");
        var storedHashes = await _ledger.LoadRowHashesAsync(binding.Id, "Patient", ct);
        var v1ClinicId = binding.V1ClinicId!.Value;
        var v2ClinicId = binding.V2ClinicId!.Value;
        var v2TenantId = binding.V2TenantId!;
        var oid = binding.V1OrgId;

        var hasAddrZip = await ColumnExistsAsync(v1, "UserAddress", "zipCode", ct);
        var hasEcAddr = await ColumnExistsAsync(v1, "UserEmergencyContact", "address", ct);
        var hasPhDepCols = await ColumnExistsAsync(v1, "PhilHealthDependent", "firstName", ct);
        var hasAvatarCol = await ColumnExistsAsync(v2, "Patients", "AvatarUrl", ct);
        var hasAvatarCryptoCol = hasAvatarCol && await ColumnExistsAsync(v2, "Patients", "AvatarEncryptionAlgorithm", ct);

        var secZipExpr = hasAddrZip ? """a."zipCode" """ : "NULL::text";
        var ecAddrExpr = hasEcAddr ? "c.address" : "NULL::text";

        await foreach (var chunk in EnumerateBatchesAsync(cohortUserIds, ct))
        {
            var chunkIds = chunk.ToArray();
            var v2Ids = chunkIds.Select(uid => DeterministicUuid.ClinicPatientId(v2ClinicId, uid)).ToArray();

            // Read existing v2 rows for v2-wins drift check
            var existingV2 = await LoadExistingClinicPatientStatesAsync(v2, v2Ids, hasAvatarCol, hasAvatarCryptoCol, ct);
            var v1CreatedPatientIds = IsForceRemigrate
                ? await LoadV1MigratedTargetIdsAsync(v2, "Patient", v2Ids, ct)
                : [];

            // Pre-query natural unique PatientCode owners (IX_Patients_TenantId_ClinicId_PatientCode)
            var candidateCodes = chunkIds.Select(uid => $"V1-{uid:D6}").ToArray();
            var existingCodeOwners = new Dictionary<string, Guid>(StringComparer.OrdinalIgnoreCase);
            await using (var codeCmd = new NpgsqlCommand("""
                SELECT "PatientCode", "Id"
                FROM public."Patients"
                WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false
                  AND "PatientCode" = ANY(@codes)
                """, v2))
            {
                codeCmd.Parameters.AddWithValue("tids", GetAcceptableTenantIds(binding));
                codeCmd.Parameters.AddWithValue("cid", v2ClinicId);
                codeCmd.Parameters.AddWithValue("codes", candidateCodes);
                await using var cr = await codeCmd.ExecuteReaderAsync(ct);
                while (await cr.ReadAsync(ct)) existingCodeOwners[cr.GetString(0)] = cr.GetGuid(1);
            }

            // Load PhilHealthDependent snapshots for chunk when schema supports dependent detail columns
            var dependentsByUser = new Dictionary<int, List<IReadOnlyDictionary<string, object?>>>();
            if (hasPhDepCols)
            {
                const string depSql = """
                    SELECT pr."userId", pd."firstName", pd."lastName", pd.relationship, pd.gender, pd."isPermanentlyDisabled", pd.citizenship
                    FROM public."PhilHealthDependent" pd
                    JOIN public."PhilHealthRecord" pr ON pr.id = pd."philHealthRecordId"
                    WHERE pr."userId" = ANY(@ids)
                      AND pr."deletedAt" IS NULL AND pr."isActive" = true
                      AND pd."deletedAt" IS NULL
                    ORDER BY pd.id ASC
                    """;
                await using var depCmd = new NpgsqlCommand(depSql, v1);
                depCmd.Parameters.AddWithValue("ids", chunkIds);
                await using var dr = await depCmd.ExecuteReaderAsync(ct);
                while (await dr.ReadAsync(ct))
                {
                    var uid = dr.GetInt32(0);
                    if (!dependentsByUser.TryGetValue(uid, out var list))
                    {
                        list = new List<IReadOnlyDictionary<string, object?>>();
                        dependentsByUser[uid] = list;
                    }
                    var depObj = new SortedDictionary<string, object?>(StringComparer.Ordinal);
                    void PutDep(string k, string? v)
                    {
                        var c = SyncTransforms.Clean(v);
                        if (c is not null) depObj[k] = c;
                    }
                    PutDep("firstName", GetStr(dr, 1));
                    PutDep("lastName", GetStr(dr, 2));
                    PutDep("relationship", GetStr(dr, 3));
                    PutDep("gender", GetStr(dr, 4));
                    depObj["isPermanentlyDisabled"] = !dr.IsDBNull(5) && dr.GetBoolean(5);
                    PutDep("citizenship", GetStr(dr, 6));
                    list.Add(depObj);
                }
            }

            var sql = $"""
                SELECT u.id, u."firstName", u."lastName", u."middleName", u.suffix, u.dob,
                       u.gender::text, u."civilStatus"::text, u."bloodType"::text,
                       u.mobile, u.telephone, u.email, u.nationality, u.religion,
                       u.nickname, u."placeOfBirth", u."caseNumber",
                       u."accountType"::text, u."onboardingStatus"::text, u."verificationStatus"::text,
                       u."createdAt", u."updatedAt", u."deletedAt", u."isActive",
                       sr."studentId", sr.lrn, sl.name AS student_level, oc.name AS student_college,
                       op.name AS student_program, yl.name AS year_level,
                       er."employeeId", ed.name AS emp_dept, eo.name AS emp_office,
                       er.position AS emp_pos, er.designation AS emp_desig, ec.name AS emp_college,
                       pr.pin AS philhealth_pin, pr.tin, pr."philSysId",
                       addr.address_line, addr.barangay, addr.city, addr.province,
                       emc.ec_name, emc.ec_phone, emc.ec_rel, emc.ec_addr,
                       sec_addr.address_line, sec_addr.barangay, sec_addr.city, sec_addr.province, sec_addr.zip_code,
                       (
                           EXISTS (SELECT 1 FROM public."ClinicPatient" cp WHERE cp."patientId" = u.id AND cp."clinicId" = @cid AND cp."deletedAt" IS NULL)
                           OR (
                               @oid IS NOT NULL
                               AND EXISTS (SELECT 1 FROM public."OrganizationMember" om WHERE om."userId" = u.id AND om."organizationId" = @oid)
                               AND NOT EXISTS (SELECT 1 FROM public."ClinicPatient" cp_del WHERE cp_del."patientId" = u.id AND cp_del."clinicId" = @cid AND cp_del."deletedAt" IS NOT NULL)
                           )
                       ) AS in_active_scope,
                       u.picture,
                       sec_emc.sec_ec_name, sec_emc.sec_ec_phone, sec_emc.sec_ec_rel, sec_emc.sec_ec_addr
                FROM public."User" u
                LEFT JOIN LATERAL (
                    SELECT s."studentId", s.lrn, s.level, s."collegeId", s."programId", s."yearLevel"
                    FROM public."UserStudentRecord" s
                    WHERE s."userId" = u.id AND s."deletedAt" IS NULL
                      AND (@oid IS NULL OR s."organizationId" = @oid)
                    ORDER BY s."isActive" DESC, s."updatedAt" DESC NULLS LAST, s.id DESC LIMIT 1
                ) sr ON true
                LEFT JOIN public."StudentLevel" sl ON sl.id = sr.level
                LEFT JOIN public."OrganizationCollege" oc ON oc.id = sr."collegeId"
                LEFT JOIN public."OrganizationProgram" op ON op.id = sr."programId"
                LEFT JOIN public."OrganizationYearLevel" yl ON yl.id = sr."yearLevel"
                LEFT JOIN LATERAL (
                    SELECT e."employeeId", e."departmentId", e."officeId", e."collegeId", e.position, e.designation
                    FROM public."UserEmploymentRecord" e
                    WHERE e."userId" = u.id AND e."deletedAt" IS NULL
                      AND (@oid IS NULL OR e."organizationId" = @oid)
                    ORDER BY e."isActive" DESC, e."updatedAt" DESC NULLS LAST, e.id DESC LIMIT 1
                ) er ON true
                LEFT JOIN public."OrganizationDepartment" ed ON ed.id = er."departmentId"
                LEFT JOIN public."OrganizationOffice" eo ON eo.id = er."officeId"
                LEFT JOIN public."OrganizationCollege" ec ON ec.id = er."collegeId"
                LEFT JOIN LATERAL (
                    SELECT p.pin, p.tin, p."philSysId"
                    FROM public."PhilHealthRecord" p
                    WHERE p."userId" = u.id AND p."deletedAt" IS NULL
                    ORDER BY p."isActive" DESC, p."updatedAt" DESC NULLS LAST, p.id DESC LIMIT 1
                ) pr ON true
                LEFT JOIN LATERAL (
                    SELECT COALESCE(NULLIF(trim(a."addressLine"), ''), NULLIF(trim(a.street), ''), NULLIF(trim(a.address), '')) AS address_line,
                           a.barangay, a.city, COALESCE(NULLIF(trim(a.state), ''), a.region) AS province
                    FROM public."UserAddress" a
                    WHERE a."userId" = u.id AND a."deletedAt" IS NULL AND a."isActive" = true
                    ORDER BY a."isPrimary" DESC, a.id DESC LIMIT 1
                ) addr ON true
                LEFT JOIN LATERAL (
                    SELECT COALESCE(NULLIF(trim(a."addressLine"), ''), NULLIF(trim(a.street), ''), NULLIF(trim(a.address), '')) AS address_line,
                           a.barangay, a.city, COALESCE(NULLIF(trim(a.state), ''), a.region) AS province,
                           {secZipExpr} AS zip_code
                    FROM public."UserAddress" a
                    WHERE a."userId" = u.id AND a."deletedAt" IS NULL AND a."isActive" = true AND a."isPrimary" = false
                    ORDER BY a.id DESC LIMIT 1
                ) sec_addr ON true
                LEFT JOIN LATERAL (
                    SELECT c.id AS ec_id,
                           COALESCE(NULLIF(trim(c.name), ''), trim(concat_ws(' ', c."firstName", c."middleName", c."lastName", c.suffix))) AS ec_name,
                           c.phone AS ec_phone, c.relationship AS ec_rel, {ecAddrExpr} AS ec_addr
                    FROM public."UserEmergencyContact" c
                    WHERE c."userId" = u.id AND c."deletedAt" IS NULL AND c."isActive" = true
                    ORDER BY c."isPrimary" DESC, c.id DESC LIMIT 1
                ) emc ON true
                LEFT JOIN LATERAL (
                    SELECT COALESCE(NULLIF(trim(c.name), ''), trim(concat_ws(' ', c."firstName", c."middleName", c."lastName", c.suffix))) AS sec_ec_name,
                           c.phone AS sec_ec_phone, c.relationship AS sec_ec_rel, {ecAddrExpr} AS sec_ec_addr
                    FROM public."UserEmergencyContact" c
                    WHERE c."userId" = u.id AND c."deletedAt" IS NULL AND c."isActive" = true
                      AND c."isPrimary" = false
                      AND c.id IS DISTINCT FROM emc.ec_id
                    ORDER BY c.id ASC LIMIT 1
                ) sec_emc ON true
                WHERE u.id = ANY(@ids)
                ORDER BY u.id ASC
                """;

            var ledgerUpdates = new List<(string V1Id, Guid V2Id, string V1Hash, string V2ExpectedHash)>();
            var fieldHistoryUpdates = new List<FieldHistoryBatchItem>();
            var diffBatch = new List<(string EntityType, string V1Id, Guid? V2Id, string Action, IReadOnlyList<string> ChangedFields)>();
            var seenInV1 = new HashSet<int>();

            await using var cmd = new NpgsqlCommand(sql, v1);
            cmd.Parameters.AddWithValue("ids", chunkIds);
            cmd.Parameters.AddWithValue("cid", v1ClinicId);
            cmd.Parameters.Add(new NpgsqlParameter("oid", NpgsqlDbType.Integer) { Value = (object?)oid ?? DBNull.Value });

            await using var writeBatch = new NpgsqlBatch(v2);

            await using (var r = await cmd.ExecuteReaderAsync(ct))
            {
                while (await r.ReadAsync(ct))
                {
                    var v1UserId = r.GetInt32(0);
                    seenInV1.Add(v1UserId);
                    var v1IdStr = v1UserId.ToString(CultureInfo.InvariantCulture);
                    var v2PatientId = DeterministicUuid.ClinicPatientId(v2ClinicId, v1UserId);

                    var firstName = SyncTransforms.CleanRequired(GetStr(r, 1), "Unknown", 100);
                    var lastName = SyncTransforms.CleanRequired(GetStr(r, 2), "Patient", 100);
                    var middleName = SyncTransforms.Clean(GetStr(r, 3), 100);
                    var suffix = SyncTransforms.Clean(GetStr(r, 4), 20);
                    DateOnly? dob = r.IsDBNull(5) ? null : r.GetFieldValue<DateOnly>(5);
                    if (dob.HasValue && (dob.Value.Year < 1900 || dob.Value > DateOnly.FromDateTime(DateTime.UtcNow.AddDays(1))))
                        dob = null;

                    var sex = SyncTransforms.MapClinicSex(GetStr(r, 6));
                    var civilStatus = SyncTransforms.MapClinicCivilStatus(GetStr(r, 7));
                    var bloodType = SyncTransforms.MapBloodType(GetStr(r, 8));
                    var mobile = SyncTransforms.Clean(GetStr(r, 9), 50);
                    var landline = SyncTransforms.Clean(GetStr(r, 10), 50);
                    var contactNumber = mobile ?? landline ?? "N/A";
                    var email = SyncTransforms.Clean(GetStr(r, 11), 255);
                    var nationality = SyncTransforms.Clean(GetStr(r, 12), 100);
                    var religion = SyncTransforms.Clean(GetStr(r, 13), 100);
                    var nickname = SyncTransforms.Clean(GetStr(r, 14), 100);
                    var placeOfBirth = SyncTransforms.Clean(GetStr(r, 15), 200);
                    var legacyCaseNo = SyncTransforms.Clean(GetStr(r, 16), 100);
                    var v1AccountType = SyncTransforms.Clean(GetStr(r, 17));
                    var v1OnboardingStatus = SyncTransforms.Clean(GetStr(r, 18));
                    var verificationStatus = SyncTransforms.MapClinicVerificationStatus(GetStr(r, 19));
                    var createdAt = GetUtc(r, 20) ?? DateTimeOffset.UtcNow;
                    var updatedAt = GetUtc(r, 21) ?? createdAt;
                    var inActiveScope = !r.IsDBNull(52) && r.GetBoolean(52);
                    var avatarUrl = hasAvatarCol ? SyncTransforms.NormalizeAvatarUrl(GetStr(r, 53)) : null;
                    var isV1Deleted = !r.IsDBNull(22) || (!r.IsDBNull(23) && !r.GetBoolean(23)) || !inActiveScope;

                    var studentId = SyncTransforms.Clean(GetStr(r, 24));
                    var lrn = SyncTransforms.Clean(GetStr(r, 25));
                    var studentLevel = SyncTransforms.Clean(GetStr(r, 26));
                    var studentCollege = SyncTransforms.Clean(GetStr(r, 27));
                    var studentProgram = SyncTransforms.Clean(GetStr(r, 28));
                    var yearLevel = SyncTransforms.Clean(GetStr(r, 29));
                    var employeeId = SyncTransforms.Clean(GetStr(r, 30));
                    var empDept = SyncTransforms.Clean(GetStr(r, 31));
                    var empOffice = SyncTransforms.Clean(GetStr(r, 32));
                    var empPosRaw = SyncTransforms.Clean(GetStr(r, 33));
                    var empPos = SyncTransforms.Clean(empPosRaw, 100);
                    var empDesig = SyncTransforms.Clean(GetStr(r, 34));
                    var empCollege = SyncTransforms.Clean(GetStr(r, 35));
                    var philHealthPin = SyncTransforms.Clean(GetStr(r, 36), 30);
                    var tin = SyncTransforms.Clean(GetStr(r, 37), 50);
                    var philSysId = SyncTransforms.Clean(GetStr(r, 38), 50);

                    var addrLine = SyncTransforms.Clean(GetStr(r, 39));
                    var barangay = SyncTransforms.Clean(GetStr(r, 40));
                    var city = SyncTransforms.Clean(GetStr(r, 41));
                    var province = SyncTransforms.Clean(GetStr(r, 42));
                    var ecName = SyncTransforms.Clean(GetStr(r, 43));
                    var ecPhone = SyncTransforms.Clean(GetStr(r, 44));
                    var ecRel = SyncTransforms.NormalizeEmergencyContactRelationship(GetStr(r, 45));
                    var ecAddr = SyncTransforms.Clean(GetStr(r, 46));
                    var secAddrLine = SyncTransforms.Clean(GetStr(r, 47));
                    var secBarangay = SyncTransforms.Clean(GetStr(r, 48));
                    var secCity = SyncTransforms.Clean(GetStr(r, 49));
                    var secProvince = SyncTransforms.Clean(GetStr(r, 50));
                    var secZip = SyncTransforms.Clean(GetStr(r, 51), 10);
                    var secEcName = SyncTransforms.Clean(GetStr(r, 54));
                    var secEcPhone = SyncTransforms.Clean(GetStr(r, 55));
                    var secEcRel = SyncTransforms.NormalizeEmergencyContactRelationship(GetStr(r, 56));
                    var secEcAddr = SyncTransforms.Clean(GetStr(r, 57));

                    var affiliation = studentId is not null || studentProgram is not null
                        ? "Student"
                        : (employeeId is not null || empOffice is not null || empPosRaw is not null ? "Employee/Faculty" : null);

                    dependentsByUser.TryGetValue(v1UserId, out var phDeps);

                    var customFields = SyncTransforms.BuildClinicPatientCustomFields(
                        affiliation: affiliation,
                        studentId: studentId,
                        lrn: lrn,
                        studentLevel: studentLevel,
                        collegeName: studentCollege ?? empCollege,
                        programName: studentProgram,
                        yearLevel: yearLevel,
                        employeeId: employeeId,
                        departmentName: empDept,
                        officeName: empOffice,
                        position: empPosRaw,
                        designation: empDesig,
                        placeOfBirth: placeOfBirth,
                        legacyCaseNumber: legacyCaseNo,
                        tin: tin,
                        philSysId: philSysId,
                        addressLine: addrLine,
                        barangay: barangay,
                        city: city,
                        province: province,
                        emergencyContactName: ecName,
                        emergencyContactPhone: ecPhone,
                        emergencyContactRelationship: ecRel,
                        v1AccountType: v1AccountType,
                        v1OnboardingStatus: v1OnboardingStatus,
                        v1Nickname: nickname,
                        secondaryAddressLine: secAddrLine,
                        secondaryBarangay: secBarangay,
                        secondaryCity: secCity,
                        secondaryProvince: secProvince,
                        secondaryPostalCode: secZip,
                        emergencyContactAddress: ecAddr,
                        philHealthDependents: phDeps,
                        secondaryEmergencyContactName: secEcName,
                        secondaryEmergencyContactPhone: secEcPhone,
                        secondaryEmergencyContactRelationship: secEcRel,
                        secondaryEmergencyContactAddress: secEcAddr);

                    var customFieldsJson = SyncTransforms.SerializeSortedJson(customFields);
                    var patientCode = $"V1-{v1UserId:D6}";
                    if (existingCodeOwners.TryGetValue(patientCode, out var ownerId) && ownerId != v2PatientId)
                    {
                        patientCode = $"V1-{v1UserId:D6}-{v2PatientId.ToString("N")[..4]}";
                    }

                    var displayName = SyncTransforms.CleanRequired($"{lastName}, {firstName}", "Patient", 150);
                    patientNames[v1UserId] = displayName;

                    // Medico-Legal Deletion Shield: NEVER delete an existing v2 patient when v1 soft-deletes
                    if (isV1Deleted)
                    {
                        if (existingV2.ContainsKey(v2PatientId))
                        {
                            await RecordShieldedDeleteAsync(binding, runId, "Patient", v1IdStr, v2PatientId, isDryRun, summary, diffBatch, ct);
                        }
                        continue;
                    }

                    activeCohortUserIds.Add(v1UserId);

                    var canonicalFields = BuildClinicPatientCanonicalMap(
                        firstName, lastName, middleName, suffix, dob, sex, civilStatus, bloodType,
                        contactNumber, landline, email, empPos, nationality, religion, nickname, philHealthPin,
                        ecName, ecPhone, ecRel, verificationStatus, customFieldsJson,
                        avatarUrl, includeAvatar: hasAvatarCol);
                    var v1Hash = DeterministicUuid.ComputeCanonicalHash(canonicalFields);

                    var existsInV2 = existingV2.TryGetValue(v2PatientId, out var currentV2State);
                    if (existsInV2 && storedHashes.TryGetValue(v1IdStr, out var prevHash))
                    {
                        if (!forceV1OnConflict && !IsForceRemigrate && string.Equals(prevHash.V1PayloadHash, v1Hash, StringComparison.Ordinal))
                        {
                            counter.Unchanged++;
                            continue;
                        }

                        // v2-wins guard: check if staff edited the patient directly in v2 since our last sync
                        var liveV2Hash = DeterministicUuid.ComputeCanonicalHash(currentV2State!.Fields);
                        var changedFields = DeterministicUuid.ComputeChangedFieldNames(currentV2State.Fields, canonicalFields);
                        var matchesExpected = string.Equals(liveV2Hash, prevHash.V2ExpectedHash, StringComparison.Ordinal);

                        // Schema-evolution guard: upgrade legacy pre-avatar hashes cleanly without raising false V2_MODIFIED conflicts
                        if (!matchesExpected && hasAvatarCol && currentV2State.Fields.GetValueOrDefault("avatarUrl") is null)
                        {
                            var legacyLiveV2Hash = ComputeCanonicalHashWithoutKey(currentV2State.Fields, "avatarUrl");
                            if (string.Equals(legacyLiveV2Hash, prevHash.V2ExpectedHash, StringComparison.Ordinal))
                            {
                                matchesExpected = true;
                                if (!forceV1OnConflict && !IsForceRemigrate && changedFields.Count == 0)
                                {
                                    counter.Unchanged++;
                                    if (!isDryRun)
                                    {
                                        ledgerUpdates.Add((v1IdStr, v2PatientId, v1Hash, v1Hash));
                                        fieldHistoryUpdates.Add(new FieldHistoryBatchItem(v1IdStr, canonicalFields, canonicalFields, updatedAt));
                                    }
                                    continue;
                                }
                            }
                        }

                        if (!forceV1OnConflict && !IsForceRemigrate && !matchesExpected)
                        {
                            counter.SkippedV2Wins++;
                            diffBatch.Add(("Patient", v1IdStr, v2PatientId, SyncDiffAction.SkipV2Wins, changedFields));
                            if (!isDryRun)
                            {
                                await _ledger.RecordConflictAsync(binding.Id, runId, "Patient", v1IdStr, v2PatientId,
                                    SyncConflictType.V2Modified, changedFields, ct, v1Hash, liveV2Hash);
                                await _ledger.ObserveFieldHistoryOnConflictAsync(
                                    binding.Id, "Patient", v1IdStr, canonicalFields, currentV2State.Fields,
                                    v1ObservedAtUtc: updatedAt, v2ObservedAtUtc: null, ct: ct);
                            }
                            continue;
                        }

                        counter.Updated++;
                        if (diffBatch.Count < 500)
                            diffBatch.Add(("Patient", v1IdStr, v2PatientId, forceV1OnConflict ? SyncDiffAction.ForceV1 : SyncDiffAction.Update, changedFields));
                    }
                    else if (existsInV2)
                    {
                        var changedFields = DeterministicUuid.ComputeChangedFieldNames(currentV2State!.Fields, canonicalFields);
                        var isPreviouslyMigratedV1Row = IsForceRemigrate && v1CreatedPatientIds.Contains(v2PatientId);
                        if (!isPreviouslyMigratedV1Row && changedFields.Count == 0)
                        {
                            counter.Unchanged++;
                            if (!isDryRun)
                            {
                                ledgerUpdates.Add((v1IdStr, v2PatientId, v1Hash, v1Hash));
                                fieldHistoryUpdates.Add(new FieldHistoryBatchItem(v1IdStr, canonicalFields, canonicalFields, updatedAt));
                            }
                            continue;
                        }
                        if (!forceV1OnConflict && !isPreviouslyMigratedV1Row)
                        {
                            var liveV2Hash = DeterministicUuid.ComputeCanonicalHash(currentV2State.Fields);
                            counter.SkippedV2Wins++;
                            diffBatch.Add(("Patient", v1IdStr, v2PatientId, SyncDiffAction.SkipV2Wins, changedFields));
                            if (!isDryRun)
                            {
                                await _ledger.RecordConflictAsync(binding.Id, runId, "Patient", v1IdStr, v2PatientId,
                                    SyncConflictType.V2Modified, changedFields, ct, v1Hash, liveV2Hash);
                                await _ledger.ObserveFieldHistoryOnConflictAsync(
                                    binding.Id, "Patient", v1IdStr, canonicalFields, currentV2State.Fields,
                                    v1ObservedAtUtc: updatedAt, v2ObservedAtUtc: null, ct: ct);
                            }
                            continue;
                        }
                        counter.Updated++;
                        if (diffBatch.Count < 500)
                            diffBatch.Add(("Patient", v1IdStr, v2PatientId, forceV1OnConflict ? SyncDiffAction.ForceV1 : SyncDiffAction.Update, changedFields));
                    }
                    else
                    {
                        counter.Created++;
                        if (diffBatch.Count < 500)
                            diffBatch.Add(("Patient", v1IdStr, v2PatientId, SyncDiffAction.Create, canonicalFields.Keys.ToList()));
                    }

                    if (!isDryRun)
                    {
                        var preserveEncryptedAvatar = hasAvatarCryptoCol
                            && existsInV2
                            && currentV2State!.IsAvatarEncrypted
                            && string.Equals(currentV2State.MigratedAvatarSourceUrl, avatarUrl, StringComparison.Ordinal);

                        string upsertSql;
                        if (hasAvatarCol && hasAvatarCryptoCol)
                        {
                            upsertSql = """
                                INSERT INTO public."Patients" (
                                    "Id", "PatientCode", "FirstName", "LastName", "MiddleName", "Suffix",
                                    "DateOfBirth", "Sex", "CivilStatus", "BloodType",
                                    "ContactNumber", "LandlineNumber", "Email", "Occupation",
                                    "EmergencyContactName", "EmergencyContactNumber", "EmergencyContactRelationship",
                                    "PhilHealthNumber", "PreferredName", "Nationality", "Religion",
                                    "AvatarUrl", "AvatarEncryptionAlgorithm",
                                    "IsDeceased", "CustomFields", "HasActiveSafetyAlert", "VerificationStatus", "ShareGrantScopes",
                                    "CreatedAt", "CreatedBy", "UpdatedAt", "UpdatedBy", "IsDeleted",
                                    "TenantId", "ClinicId"
                                ) VALUES (
                                    @id, @code, @fn, @ln, @mn, @suf,
                                    @dob, @sex, @civil, @blood,
                                    @contact, @landline, @email, @occ,
                                    @ecName, @ecPhone, @ecRel,
                                    @phPin, @prefName, @nat, @rel,
                                    @avatar, @avatarAlg,
                                    false, @cf::jsonb, false, @vs, '',
                                    @cat, @actor, @uat, @actor, false,
                                    @tid, @cid
                                )
                                ON CONFLICT ("Id") DO UPDATE SET
                                    "FirstName" = EXCLUDED."FirstName",
                                    "LastName" = EXCLUDED."LastName",
                                    "MiddleName" = EXCLUDED."MiddleName",
                                    "Suffix" = EXCLUDED."Suffix",
                                    "DateOfBirth" = EXCLUDED."DateOfBirth",
                                    "Sex" = EXCLUDED."Sex",
                                    "CivilStatus" = EXCLUDED."CivilStatus",
                                    "BloodType" = EXCLUDED."BloodType",
                                    "ContactNumber" = EXCLUDED."ContactNumber",
                                    "LandlineNumber" = EXCLUDED."LandlineNumber",
                                    "Email" = EXCLUDED."Email",
                                    "Occupation" = EXCLUDED."Occupation",
                                    "EmergencyContactName" = EXCLUDED."EmergencyContactName",
                                    "EmergencyContactNumber" = EXCLUDED."EmergencyContactNumber",
                                    "EmergencyContactRelationship" = EXCLUDED."EmergencyContactRelationship",
                                    "PhilHealthNumber" = EXCLUDED."PhilHealthNumber",
                                    "PreferredName" = EXCLUDED."PreferredName",
                                    "Nationality" = EXCLUDED."Nationality",
                                    "Religion" = EXCLUDED."Religion",
                                    "AvatarUrl" = CASE WHEN @preserveAvatar THEN public."Patients"."AvatarUrl" ELSE EXCLUDED."AvatarUrl" END,
                                    "AvatarContentType" = CASE WHEN @preserveAvatar THEN public."Patients"."AvatarContentType" ELSE NULL END,
                                    "AvatarEncryptionAlgorithm" = CASE WHEN @preserveAvatar THEN public."Patients"."AvatarEncryptionAlgorithm" ELSE EXCLUDED."AvatarEncryptionAlgorithm" END,
                                    "AvatarEncryptionKeyId" = CASE WHEN @preserveAvatar THEN public."Patients"."AvatarEncryptionKeyId" ELSE NULL END,
                                    "AvatarEncryptionIvBase64" = CASE WHEN @preserveAvatar THEN public."Patients"."AvatarEncryptionIvBase64" ELSE NULL END,
                                    "AvatarEncryptionTagBase64" = CASE WHEN @preserveAvatar THEN public."Patients"."AvatarEncryptionTagBase64" ELSE NULL END,
                                    "AvatarEncryptedSizeBytes" = CASE WHEN @preserveAvatar THEN public."Patients"."AvatarEncryptedSizeBytes" ELSE NULL END,
                                    "AvatarEncryptedHash" = CASE WHEN @preserveAvatar THEN public."Patients"."AvatarEncryptedHash" ELSE NULL END,
                                    "AvatarWrappedKeyJson" = CASE WHEN @preserveAvatar THEN public."Patients"."AvatarWrappedKeyJson" ELSE NULL END,
                                    "VerificationStatus" = EXCLUDED."VerificationStatus",
                                    "CustomFields" = EXCLUDED."CustomFields",
                                    "TenantId" = EXCLUDED."TenantId",
                                    "UpdatedAt" = now(),
                                    "UpdatedBy" = @actor
                                """;
                        }
                        else if (hasAvatarCol)
                        {
                            upsertSql = """
                                INSERT INTO public."Patients" (
                                    "Id", "PatientCode", "FirstName", "LastName", "MiddleName", "Suffix",
                                    "DateOfBirth", "Sex", "CivilStatus", "BloodType",
                                    "ContactNumber", "LandlineNumber", "Email", "Occupation",
                                    "EmergencyContactName", "EmergencyContactNumber", "EmergencyContactRelationship",
                                    "PhilHealthNumber", "PreferredName", "Nationality", "Religion", "AvatarUrl",
                                    "IsDeceased", "CustomFields", "HasActiveSafetyAlert", "VerificationStatus", "ShareGrantScopes",
                                    "CreatedAt", "CreatedBy", "UpdatedAt", "UpdatedBy", "IsDeleted",
                                    "TenantId", "ClinicId"
                                ) VALUES (
                                    @id, @code, @fn, @ln, @mn, @suf,
                                    @dob, @sex, @civil, @blood,
                                    @contact, @landline, @email, @occ,
                                    @ecName, @ecPhone, @ecRel,
                                    @phPin, @prefName, @nat, @rel, @avatar,
                                    false, @cf::jsonb, false, @vs, '',
                                    @cat, @actor, @uat, @actor, false,
                                    @tid, @cid
                                )
                                ON CONFLICT ("Id") DO UPDATE SET
                                    "FirstName" = EXCLUDED."FirstName",
                                    "LastName" = EXCLUDED."LastName",
                                    "MiddleName" = EXCLUDED."MiddleName",
                                    "Suffix" = EXCLUDED."Suffix",
                                    "DateOfBirth" = EXCLUDED."DateOfBirth",
                                    "Sex" = EXCLUDED."Sex",
                                    "CivilStatus" = EXCLUDED."CivilStatus",
                                    "BloodType" = EXCLUDED."BloodType",
                                    "ContactNumber" = EXCLUDED."ContactNumber",
                                    "LandlineNumber" = EXCLUDED."LandlineNumber",
                                    "Email" = EXCLUDED."Email",
                                    "Occupation" = EXCLUDED."Occupation",
                                    "EmergencyContactName" = EXCLUDED."EmergencyContactName",
                                    "EmergencyContactNumber" = EXCLUDED."EmergencyContactNumber",
                                    "EmergencyContactRelationship" = EXCLUDED."EmergencyContactRelationship",
                                    "PhilHealthNumber" = EXCLUDED."PhilHealthNumber",
                                    "PreferredName" = EXCLUDED."PreferredName",
                                    "Nationality" = EXCLUDED."Nationality",
                                    "Religion" = EXCLUDED."Religion",
                                    "AvatarUrl" = EXCLUDED."AvatarUrl",
                                    "VerificationStatus" = EXCLUDED."VerificationStatus",
                                    "CustomFields" = EXCLUDED."CustomFields",
                                    "TenantId" = EXCLUDED."TenantId",
                                    "UpdatedAt" = now(),
                                    "UpdatedBy" = @actor
                                """;
                        }
                        else
                        {
                            upsertSql = """
                                INSERT INTO public."Patients" (
                                    "Id", "PatientCode", "FirstName", "LastName", "MiddleName", "Suffix",
                                    "DateOfBirth", "Sex", "CivilStatus", "BloodType",
                                    "ContactNumber", "LandlineNumber", "Email", "Occupation",
                                    "EmergencyContactName", "EmergencyContactNumber", "EmergencyContactRelationship",
                                    "PhilHealthNumber", "PreferredName", "Nationality", "Religion",
                                    "IsDeceased", "CustomFields", "HasActiveSafetyAlert", "VerificationStatus", "ShareGrantScopes",
                                    "CreatedAt", "CreatedBy", "UpdatedAt", "UpdatedBy", "IsDeleted",
                                    "TenantId", "ClinicId"
                                ) VALUES (
                                    @id, @code, @fn, @ln, @mn, @suf,
                                    @dob, @sex, @civil, @blood,
                                    @contact, @landline, @email, @occ,
                                    @ecName, @ecPhone, @ecRel,
                                    @phPin, @prefName, @nat, @rel,
                                    false, @cf::jsonb, false, @vs, '',
                                    @cat, @actor, @uat, @actor, false,
                                    @tid, @cid
                                )
                                ON CONFLICT ("Id") DO UPDATE SET
                                    "FirstName" = EXCLUDED."FirstName",
                                    "LastName" = EXCLUDED."LastName",
                                    "MiddleName" = EXCLUDED."MiddleName",
                                    "Suffix" = EXCLUDED."Suffix",
                                    "DateOfBirth" = EXCLUDED."DateOfBirth",
                                    "Sex" = EXCLUDED."Sex",
                                    "CivilStatus" = EXCLUDED."CivilStatus",
                                    "BloodType" = EXCLUDED."BloodType",
                                    "ContactNumber" = EXCLUDED."ContactNumber",
                                    "LandlineNumber" = EXCLUDED."LandlineNumber",
                                    "Email" = EXCLUDED."Email",
                                    "Occupation" = EXCLUDED."Occupation",
                                    "EmergencyContactName" = EXCLUDED."EmergencyContactName",
                                    "EmergencyContactNumber" = EXCLUDED."EmergencyContactNumber",
                                    "EmergencyContactRelationship" = EXCLUDED."EmergencyContactRelationship",
                                    "PhilHealthNumber" = EXCLUDED."PhilHealthNumber",
                                    "PreferredName" = EXCLUDED."PreferredName",
                                    "Nationality" = EXCLUDED."Nationality",
                                    "Religion" = EXCLUDED."Religion",
                                    "VerificationStatus" = EXCLUDED."VerificationStatus",
                                    "CustomFields" = EXCLUDED."CustomFields",
                                    "TenantId" = EXCLUDED."TenantId",
                                    "UpdatedAt" = now(),
                                    "UpdatedBy" = @actor
                                """;
                        }

                        var upsert = new NpgsqlBatchCommand(upsertSql);
                        upsert.Parameters.AddWithValue("id", v2PatientId);
                        upsert.Parameters.AddWithValue("code", patientCode);
                        upsert.Parameters.AddWithValue("fn", firstName);
                        upsert.Parameters.AddWithValue("ln", lastName);
                        upsert.Parameters.AddWithValue("mn", (object?)middleName ?? DBNull.Value);
                        upsert.Parameters.AddWithValue("suf", (object?)suffix ?? DBNull.Value);
                        upsert.Parameters.Add(new NpgsqlParameter("dob", NpgsqlDbType.Date) { Value = dob.HasValue ? dob.Value : DBNull.Value });
                        upsert.Parameters.AddWithValue("sex", sex);
                        upsert.Parameters.AddWithValue("civil", (object?)civilStatus ?? DBNull.Value);
                        upsert.Parameters.AddWithValue("blood", (object?)bloodType ?? DBNull.Value);
                        upsert.Parameters.AddWithValue("contact", contactNumber);
                        upsert.Parameters.AddWithValue("landline", (object?)landline ?? DBNull.Value);
                        upsert.Parameters.AddWithValue("email", (object?)email ?? DBNull.Value);
                        upsert.Parameters.AddWithValue("occ", (object?)empPos ?? DBNull.Value);
                        upsert.Parameters.AddWithValue("ecName", (object?)ecName ?? DBNull.Value);
                        upsert.Parameters.AddWithValue("ecPhone", (object?)ecPhone ?? DBNull.Value);
                        upsert.Parameters.AddWithValue("ecRel", (object?)ecRel ?? DBNull.Value);
                        upsert.Parameters.AddWithValue("phPin", (object?)philHealthPin ?? DBNull.Value);
                        upsert.Parameters.AddWithValue("prefName", (object?)nickname ?? DBNull.Value);
                        upsert.Parameters.AddWithValue("nat", (object?)nationality ?? DBNull.Value);
                        upsert.Parameters.AddWithValue("rel", (object?)religion ?? DBNull.Value);
                        if (hasAvatarCol)
                        {
                            upsert.Parameters.AddWithValue("avatar", (object?)avatarUrl ?? DBNull.Value);
                        }
                        if (hasAvatarCryptoCol)
                        {
                            upsert.Parameters.AddWithValue("avatarAlg", avatarUrl is null ? DBNull.Value : (object)SyncTransforms.LegacyUnencryptedAlgorithm);
                            upsert.Parameters.AddWithValue("preserveAvatar", preserveEncryptedAvatar);
                        }
                        upsert.Parameters.AddWithValue("cf", customFieldsJson);
                        upsert.Parameters.AddWithValue("vs", verificationStatus);
                        upsert.Parameters.AddWithValue("cat", createdAt);
                        upsert.Parameters.AddWithValue("uat", updatedAt);
                        upsert.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                        upsert.Parameters.AddWithValue("tid", v2TenantId);
                        upsert.Parameters.AddWithValue("cid", v2ClinicId);
                        writeBatch.BatchCommands.Add(upsert);

                        ledgerUpdates.Add((v1IdStr, v2PatientId, v1Hash, v1Hash));
                        fieldHistoryUpdates.Add(new FieldHistoryBatchItem(v1IdStr, canonicalFields, canonicalFields, updatedAt));
                    }
                }
            }

            // Shield any hard-deleted User in chunkIds that already exists in v2
            foreach (var uid in chunkIds)
            {
                if (seenInV1.Contains(uid)) continue;
                var v2Pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                if (existingV2.ContainsKey(v2Pid))
                {
                    await RecordShieldedDeleteAsync(
                        binding, runId, "Patient", uid.ToString(CultureInfo.InvariantCulture), v2Pid,
                        isDryRun, summary, diffBatch, ct);
                }
            }

            if (!isDryRun && writeBatch.BatchCommands.Count > 0)
            {
                await writeBatch.ExecuteNonQueryAsync(ct);
            }
            if (!isDryRun && ledgerUpdates.Count > 0)
            {
                await _ledger.UpsertIdMapAndHashBatchAsync(binding.Id, "Patient", ledgerUpdates, ct);
            }
            if (!isDryRun && fieldHistoryUpdates.Count > 0)
            {
                await _ledger.UpsertFieldHistoryBatchAsync(binding.Id, "Patient", fieldHistoryUpdates, ct);
            }
            if (diffBatch.Count > 0)
            {
                await _ledger.RecordDiffsBatchAsync(runId, binding.Id, diffBatch, ct);
            }
        }

        if (!isDryRun && _connections.HasPatientDb && activeCohortUserIds.Count > 0)
        {
            await BackfillPatientCloudLinksFromPatientDbAsync(v1, v2, v2ClinicId, activeCohortUserIds, ct);
        }

        return (patientNames, activeCohortUserIds);
    }

    private async Task BackfillPatientCloudLinksFromPatientDbAsync(
        NpgsqlConnection v1,
        NpgsqlConnection clinicDb,
        Guid v2ClinicId,
        List<int> activeCohortUserIds,
        CancellationToken ct)
    {
        await using var patientDb = await _connections.OpenPatientDbAsync(ct);
        if (!await TableExistsAsync(patientDb, "patients", ct)) return;

        var clerkByUid = new Dictionary<int, string>();
        var clerkToUid = new Dictionary<string, int>(StringComparer.Ordinal);
        await using (var uCmd = new NpgsqlCommand("""
            SELECT id, "userId"
            FROM public."User"
            WHERE id = ANY(@ids) AND "userId" IS NOT NULL AND BTRIM("userId") <> ''
            """, v1))
        {
            uCmd.Parameters.AddWithValue("ids", activeCohortUserIds.ToArray());
            await using var ur = await uCmd.ExecuteReaderAsync(ct);
            while (await ur.ReadAsync(ct))
            {
                var uid = ur.GetInt32(0);
                var sub = ur.GetString(1).Trim();
                if (sub.StartsWith("user_", StringComparison.Ordinal))
                {
                    clerkByUid[uid] = sub;
                    clerkToUid.TryAdd(sub, uid);
                }
            }
        }

        var detIdToUid = new Dictionary<Guid, int>(activeCohortUserIds.Count);
        foreach (var uid in activeCohortUserIds)
        {
            detIdToUid[DeterministicUuid.PatientAccountId(uid)] = uid;
        }

        var detIds = detIdToUid.Keys.ToArray();
        var clerkIds = clerkToUid.Keys.ToArray();
        var linksByUid = new Dictionary<int, (Guid ClinicPatientId, Guid CloudPatientId, string? ClinicEzId)>();

        await using (var pCmd = new NpgsqlCommand("""
            SELECT id, clinic_ez_id, clerk_user_id
            FROM public.patients
            WHERE is_deleted = false
              AND (id = ANY(@detIds) OR (cardinality(@clerkIds) > 0 AND clerk_user_id = ANY(@clerkIds)))
            """, patientDb))
        {
            pCmd.Parameters.AddWithValue("detIds", detIds);
            pCmd.Parameters.AddWithValue("clerkIds", clerkIds);
            await using var pr = await pCmd.ExecuteReaderAsync(ct);
            while (await pr.ReadAsync(ct))
            {
                var cloudId = pr.GetGuid(0);
                var ezId = pr.IsDBNull(1) ? null : pr.GetString(1);
                var clerkId = pr.IsDBNull(2) ? null : pr.GetString(2);

                int? matchedUid = null;
                if (!string.IsNullOrWhiteSpace(clerkId) && clerkToUid.TryGetValue(clerkId.Trim(), out var clerkUid))
                {
                    matchedUid = clerkUid;
                }
                else if (detIdToUid.TryGetValue(cloudId, out var detUid))
                {
                    matchedUid = detUid;
                }

                if (matchedUid.HasValue)
                {
                    linksByUid[matchedUid.Value] = (
                        DeterministicUuid.ClinicPatientId(v2ClinicId, matchedUid.Value),
                        cloudId,
                        ezId);
                }
            }
        }

        await SyncTransforms.BackfillClinicPatientCloudLinksAsync(clinicDb, v2ClinicId, linksByUid.Values.ToArray(), ct);
    }

    // -------------------------------------------------------------------------
    // Step 5: Sync Patient Sub-Profiles (Addresses, Guardians, Allergies, Histories, Immunizations, PhilHealth, Alerts)
    // -------------------------------------------------------------------------
    private async Task SyncPatientProfilesAsync(
        NpgsqlConnection v1,
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        List<int> cohortUserIds,
        Dictionary<int, string> patientNames,
        bool isDryRun,
        bool forceV1OnConflict,
        SyncRunSummary summary,
        CancellationToken ct,
        string? targetEntityTypeFilter = null,
        string? targetV1IdFilter = null)
    {
        var v2ClinicId = binding.V2ClinicId!.Value;
        var v2TenantId = binding.V2TenantId!;
        bool ShouldRun(string et) => targetEntityTypeFilter is null || string.Equals(targetEntityTypeFilter, et, StringComparison.OrdinalIgnoreCase);

        var hasUserVaccinationTable = ShouldRun("PatientImmunization") && await TableExistsAsync(v1, "UserVaccination", ct);
        var hasVaccineTable = hasUserVaccinationTable && await TableExistsAsync(v1, "Vaccine", ct);
        var hasDoseTable = hasUserVaccinationTable && await TableExistsAsync(v1, "Dose", ct);
        var hasRouteTable = hasUserVaccinationTable && await TableExistsAsync(v1, "Route", ct);
        var hasPatientImmunizationTable = ShouldRun("PatientImmunization") && !hasUserVaccinationTable && await TableExistsAsync(v1, "PatientImmunization", ct);
        var hasPhilHealthImmunLibTable = hasPatientImmunizationTable && await TableExistsAsync(v1, "PhilHealthImmunizationLibrary", ct);
        var hasNcdQuestionnaireTable = ShouldRun("NcdRiskAssessment")
            && await TableExistsAsync(v1, "PatientNcdQuestionnaire", ct)
            && await ColumnExistsAsync(v1, "PatientNcdQuestionnaire", "q1", ct)
            && await TableExistsAsync(v2, "NcdRiskAssessments", ct);

        await foreach (var chunk in EnumerateBatchesAsync(cohortUserIds, ct))
        {
            var ids = chunk.ToArray();
            var v2Pids = ids.Select(uid => DeterministicUuid.ClinicPatientId(v2ClinicId, uid)).ToArray();

            // 5a. PatientAddresses (natural unique (ClinicId, PatientId, AddressType) where !IsDeleted)
            if (ShouldRun("PatientAddress"))
            {
                var natKeyMap = new Dictionary<(Guid PatientId, string AddressType), Guid>();
                await using (var natCmd = new NpgsqlCommand("""
                    SELECT "Id", "PatientId", "AddressType"
                    FROM public."PatientAddresses"
                    WHERE "ClinicId" = @cid AND "PatientId" = ANY(@pids) AND "IsDeleted" = false
                    """, v2))
                {
                    natCmd.Parameters.AddWithValue("cid", v2ClinicId);
                    natCmd.Parameters.AddWithValue("pids", v2Pids);
                    await using var nr = await natCmd.ExecuteReaderAsync(ct);
                    while (await nr.ReadAsync(ct))
                    {
                        natKeyMap[(nr.GetGuid(1), nr.GetString(2))] = nr.GetGuid(0);
                    }
                }

                var candidates = new List<ChildSyncCandidate>();
                await using (var cmd = new NpgsqlCommand("""
                    SELECT DISTINCT ON ("userId", "isPrimary")
                           id, "userId", "isPrimary", COALESCE(NULLIF(trim("addressLine"),''), NULLIF(trim(street),''), NULLIF(trim(address),''), 'N/A'),
                           barangay, city, COALESCE(NULLIF(trim(state),''), region), region, "zipCode", "createdAt", "updatedAt"
                    FROM public."UserAddress"
                    WHERE "userId" = ANY(@ids) AND "deletedAt" IS NULL AND "isActive" = true
                    ORDER BY "userId", "isPrimary", "updatedAt" DESC NULLS LAST, id DESC
                    """, v1))
                {
                    cmd.Parameters.AddWithValue("ids", ids);
                    await using var r = await cmd.ExecuteReaderAsync(ct);
                    while (await r.ReadAsync(ct))
                    {
                        var v1Id = r.GetInt32(0).ToString(CultureInfo.InvariantCulture);
                        var uid = r.GetInt32(1);
                        var addrType = r.GetBoolean(2) ? "Permanent" : "Current";
                        var detId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_addr:{uid}:{addrType}");
                        var pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                        Guid? adoptedId = natKeyMap.TryGetValue((pid, addrType), out var existingNatId) ? existingNatId : null;

                        var street = SyncTransforms.CleanRequired(GetStr(r, 3), "N/A", 250);
                        var reg = SyncTransforms.Clean(GetStr(r, 7), 100);
                        var prov = SyncTransforms.Clean(GetStr(r, 6), 100);
                        var city = SyncTransforms.Clean(GetStr(r, 5), 100);
                        var brgy = SyncTransforms.Clean(GetStr(r, 4), 100);
                        var zip = SyncTransforms.Clean(GetStr(r, 8), 10);
                        var cat = GetUtc(r, 9) ?? DateTimeOffset.UtcNow;
                        var uat = GetUtc(r, 10) ?? cat;

                        var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["addressType"] = addrType,
                            ["regionName"] = reg,
                            ["provinceName"] = prov,
                            ["cityMunicipalityName"] = city,
                            ["barangayName"] = brgy,
                            ["zipCode"] = zip,
                            ["streetAddress"] = street
                        };

                        candidates.Add(new ChildSyncCandidate(v1Id, detId, adoptedId, canonical, targetId =>
                        {
                            var c = new NpgsqlBatchCommand("""
                                INSERT INTO public."PatientAddresses" (
                                    "Id","PatientId","AddressType","IsSameAsPermanent","RegionName","ProvinceName","CityMunicipalityName","BarangayName","ZipCode","StreetAddress",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,@type,false,@reg,@prov,@city,@brgy,@zip,@street,
                                    @cat,@actor,@uat,@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "AddressType"=EXCLUDED."AddressType","RegionName"=EXCLUDED."RegionName","ProvinceName"=EXCLUDED."ProvinceName",
                                    "CityMunicipalityName"=EXCLUDED."CityMunicipalityName","BarangayName"=EXCLUDED."BarangayName",
                                    "ZipCode"=EXCLUDED."ZipCode","StreetAddress"=EXCLUDED."StreetAddress","UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            c.Parameters.AddWithValue("id", targetId);
                            c.Parameters.AddWithValue("pid", pid);
                            c.Parameters.AddWithValue("type", addrType);
                            c.Parameters.AddWithValue("reg", (object?)reg ?? DBNull.Value);
                            c.Parameters.AddWithValue("prov", (object?)prov ?? DBNull.Value);
                            c.Parameters.AddWithValue("city", (object?)city ?? DBNull.Value);
                            c.Parameters.AddWithValue("brgy", (object?)brgy ?? DBNull.Value);
                            c.Parameters.AddWithValue("zip", (object?)zip ?? DBNull.Value);
                            c.Parameters.AddWithValue("street", street);
                            c.Parameters.AddWithValue("cat", cat);
                            c.Parameters.AddWithValue("uat", uat);
                            c.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            c.Parameters.AddWithValue("tid", v2TenantId);
                            c.Parameters.AddWithValue("cid", v2ClinicId);
                            return c;
                        }));
                    }
                }

                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "PatientAddress", v2Pids, candidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","AddressType","RegionName","ProvinceName","CityMunicipalityName","BarangayName","ZipCode","StreetAddress"
                        FROM public."PatientAddresses"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["addressType"] = GetStr(r, 1),
                            ["regionName"] = GetStr(r, 2),
                            ["provinceName"] = GetStr(r, 3),
                            ["cityMunicipalityName"] = GetStr(r, 4),
                            ["barangayName"] = GetStr(r, 5),
                            ["zipCode"] = GetStr(r, 6),
                            ["streetAddress"] = GetStr(r, 7)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct);
            }

            // 5b. PatientGuardians (from UserEmergencyContact)
            if (ShouldRun("PatientGuardian"))
            {
                var candidates = new List<ChildSyncCandidate>();
                await using (var cmd = new NpgsqlCommand("""
                    SELECT id, "userId", "isPrimary", "firstName", "lastName", "middleName", suffix, name, relationship, phone, "createdAt", "updatedAt"
                    FROM public."UserEmergencyContact"
                    WHERE "userId" = ANY(@ids) AND "deletedAt" IS NULL AND "isActive" = true
                    """, v1))
                {
                    cmd.Parameters.AddWithValue("ids", ids);
                    await using var r = await cmd.ExecuteReaderAsync(ct);
                    while (await r.ReadAsync(ct))
                    {
                        var v1Id = r.GetInt32(0).ToString(CultureInfo.InvariantCulture);
                        var uid = r.GetInt32(1);
                        var detId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_ec:{v1Id}");
                        var pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                        var fullName = SyncTransforms.Clean(GetStr(r, 7));
                        var fn = SyncTransforms.Clean(GetStr(r, 3), 100);
                        var ln = SyncTransforms.Clean(GetStr(r, 4), 100);
                        if (fn is null && fullName is not null)
                        {
                            var parts = fullName.Split(' ', 2, StringSplitOptions.RemoveEmptyEntries);
                            fn = parts.Length > 0 ? SyncTransforms.Clean(parts[0], 100) : "Emergency";
                            ln ??= parts.Length > 1 ? SyncTransforms.Clean(parts[1], 100) : "Contact";
                        }
                        fn ??= "Emergency";
                        ln ??= "Contact";
                        var mn = SyncTransforms.Clean(GetStr(r, 5), 100);
                        var suf = SyncTransforms.Clean(GetStr(r, 6), 20);
                        var rel = SyncTransforms.CleanRequired(GetStr(r, 8), "Other", 100);
                        var relCode = rel.Length > 50 ? rel[..50] : rel;
                        var phone = SyncTransforms.CleanRequired(GetStr(r, 9), "N/A", 30);
                        var isPrimary = r.GetBoolean(2);
                        var cat = GetUtc(r, 10) ?? DateTimeOffset.UtcNow;
                        var uat = GetUtc(r, 11) ?? cat;

                        var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["firstName"] = fn,
                            ["lastName"] = ln,
                            ["contactNumber"] = phone,
                            ["relationshipCode"] = relCode
                        };

                        candidates.Add(new ChildSyncCandidate(v1Id, detId, null, canonical, targetId =>
                        {
                            var c = new NpgsqlBatchCommand("""
                                INSERT INTO public."PatientGuardians" (
                                    "Id","PatientId","LastName","FirstName","MiddleName","Suffix","ContactNumber",
                                    "RelationshipCode","RelationshipOtherSpecify","IsPrimaryGuardian","IsEmergencyContact",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,@ln,@fn,@mn,@suf,@phone,
                                    @rel,@relOther,@prim,true,
                                    @cat,@actor,@uat,@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "LastName"=EXCLUDED."LastName","FirstName"=EXCLUDED."FirstName","ContactNumber"=EXCLUDED."ContactNumber",
                                    "RelationshipCode"=EXCLUDED."RelationshipCode","UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            c.Parameters.AddWithValue("id", targetId);
                            c.Parameters.AddWithValue("pid", pid);
                            c.Parameters.AddWithValue("ln", ln);
                            c.Parameters.AddWithValue("fn", fn);
                            c.Parameters.AddWithValue("mn", (object?)mn ?? DBNull.Value);
                            c.Parameters.AddWithValue("suf", (object?)suf ?? DBNull.Value);
                            c.Parameters.AddWithValue("phone", phone);
                            c.Parameters.AddWithValue("rel", relCode);
                            c.Parameters.AddWithValue("relOther", (object?)rel ?? DBNull.Value);
                            c.Parameters.AddWithValue("prim", isPrimary);
                            c.Parameters.AddWithValue("cat", cat);
                            c.Parameters.AddWithValue("uat", uat);
                            c.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            c.Parameters.AddWithValue("tid", v2TenantId);
                            c.Parameters.AddWithValue("cid", v2ClinicId);
                            return c;
                        }));
                    }
                }

                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "PatientGuardian", v2Pids, candidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","FirstName","LastName","ContactNumber","RelationshipCode"
                        FROM public."PatientGuardians"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["firstName"] = GetStr(r, 1),
                            ["lastName"] = GetStr(r, 2),
                            ["contactNumber"] = GetStr(r, 3),
                            ["relationshipCode"] = GetStr(r, 4)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct);
            }

            // 5c. PatientAllergies
            if (ShouldRun("PatientAllergy"))
            {
                var candidates = new List<ChildSyncCandidate>();
                await using (var cmd = new NpgsqlCommand("""
                    SELECT ua.id, ua."userId", COALESCE(a.name, 'Unspecified Allergen'), ua.reaction, ua.notes
                    FROM public."UserAllergy" ua
                    LEFT JOIN public."Allergen" a ON a.id = ua."allergenId"
                    WHERE ua."userId" = ANY(@ids)
                    """, v1))
                {
                    cmd.Parameters.AddWithValue("ids", ids);
                    await using var r = await cmd.ExecuteReaderAsync(ct);
                    while (await r.ReadAsync(ct))
                    {
                        var v1Id = r.GetInt32(0).ToString(CultureInfo.InvariantCulture);
                        var uid = r.GetInt32(1);
                        var detId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_allergy:{v1Id}");
                        var pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                        var allergen = SyncTransforms.CleanRequired(GetStr(r, 2), "Unspecified Allergen", 150);
                        var cat = SyncTransforms.MapAllergyCategory(allergen);
                        var react = SyncTransforms.Clean(GetStr(r, 3), 250);
                        var notes = SyncTransforms.Clean(GetStr(r, 4), 500);

                        var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["category"] = cat,
                            ["allergen"] = allergen,
                            ["reactionManifestation"] = react,
                            ["notes"] = notes
                        };

                        candidates.Add(new ChildSyncCandidate(v1Id, detId, null, canonical, targetId =>
                        {
                            var c = new NpgsqlBatchCommand("""
                                INSERT INTO public."PatientAllergies" (
                                    "Id","PatientId","Category","Allergen","Severity","ReactionManifestation","IsAnaphylactic","Status","Notes",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,@cat,@allergen,'Moderate',@react,false,'Active',@notes,
                                    now(),@actor,now(),@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "Category"=EXCLUDED."Category","Allergen"=EXCLUDED."Allergen","ReactionManifestation"=EXCLUDED."ReactionManifestation",
                                    "Notes"=EXCLUDED."Notes","UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            c.Parameters.AddWithValue("id", targetId);
                            c.Parameters.AddWithValue("pid", pid);
                            c.Parameters.AddWithValue("cat", cat);
                            c.Parameters.AddWithValue("allergen", allergen);
                            c.Parameters.AddWithValue("react", (object?)react ?? DBNull.Value);
                            c.Parameters.AddWithValue("notes", (object?)notes ?? DBNull.Value);
                            c.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            c.Parameters.AddWithValue("tid", v2TenantId);
                            c.Parameters.AddWithValue("cid", v2ClinicId);
                            return c;
                        }));
                    }
                }

                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "PatientAllergy", v2Pids, candidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","Category","Allergen","ReactionManifestation","Notes"
                        FROM public."PatientAllergies"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["category"] = GetStr(r, 1),
                            ["allergen"] = GetStr(r, 2),
                            ["reactionManifestation"] = GetStr(r, 3),
                            ["notes"] = GetStr(r, 4)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct);
            }

            // 5d. PatientMedicalHistories (UserHealthCondition -> ProblemListItem; MedicalHistory & UserDisability -> MedicalHistory)
            if (ShouldRun("PatientMedicalHistory"))
            {
                var candidates = new List<ChildSyncCandidate>();
                await using (var cmd = new NpgsqlCommand("""
                    SELECT 'hc:' || uhc.id, uhc."userId", COALESCE(hc.name, 'Health Condition'), hc.code, uhc.severity::text, uhc.status, uhc."dateDiagnosed", uhc."dateResolved", uhc.notes
                    FROM public."UserHealthCondition" uhc
                    LEFT JOIN public."HealthCondition" hc ON hc.id = uhc."healthConditionId"
                    WHERE uhc."userId" = ANY(@ids)
                    UNION ALL
                    SELECT 'mh:' || mh.id, mh."userId", COALESCE(hc.name, 'Past Medical History'), hc.code, 'MODERATE', 'ACTIVE', mh."createdAt", NULL, mh.details
                    FROM public."MedicalHistory" mh
                    LEFT JOIN public."HealthCondition" hc ON hc.id = mh."conditionId"
                    WHERE mh."userId" = ANY(@ids)
                    UNION ALL
                    SELECT 'dis:' || ud.id, ud."userId", 'Disability: ' || COALESCE(d.name, 'Unspecified'), NULL, ud.severity::text, 'ACTIVE', ud."dateDiagnosed", NULL, COALESCE(ud.notes, ud.reason)
                    FROM public."UserDisability" ud
                    LEFT JOIN public."Disability" d ON d.id = ud."disabilityId"
                    WHERE ud."userId" = ANY(@ids)
                    """, v1))
                {
                    cmd.Parameters.AddWithValue("ids", ids);
                    await using var r = await cmd.ExecuteReaderAsync(ct);
                    while (await r.ReadAsync(ct))
                    {
                        var v1Key = r.GetString(0);
                        var uid = r.GetInt32(1);
                        var detId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_mh:{v1Key}");
                        var pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                        var category = v1Key.StartsWith("hc:", StringComparison.Ordinal) ? "ProblemListItem" : "MedicalHistory";
                        var title = SyncTransforms.CleanRequired(GetStr(r, 2), "Medical Condition", 200);
                        var code = SyncTransforms.Clean(GetStr(r, 3), 30);
                        var isResolved = string.Equals(GetStr(r, 5), "RESOLVED", StringComparison.OrdinalIgnoreCase) || !r.IsDBNull(7);
                        var status = isResolved ? "Resolved" : "Active";
                        var sev = SyncTransforms.MapSeverity(GetStr(r, 4));
                        var onset = r.IsDBNull(6) ? null : SyncTransforms.ToSafeDateOnly(r.GetDateTime(6));
                        var res = r.IsDBNull(7) ? null : SyncTransforms.ToSafeDateOnly(r.GetDateTime(7));
                        var notes = SyncTransforms.Clean(GetStr(r, 8), 500);

                        var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["category"] = category,
                            ["conditionTitle"] = title,
                            ["philHealthMdiseaseCode"] = code,
                            ["status"] = status,
                            ["severity"] = sev,
                            ["clinicalNotes"] = notes
                        };

                        candidates.Add(new ChildSyncCandidate(v1Key, detId, null, canonical, targetId =>
                        {
                            var c = new NpgsqlBatchCommand("""
                                INSERT INTO public."PatientMedicalHistories" (
                                    "Id","PatientId","Category","VerificationStatus","ConditionTitle","PhilHealthMdiseaseCode",
                                    "Status","Severity","IsChronicNcd","OnsetDate","ResolvedDate","IsOnDialysis","ClinicalNotes",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,@cat,'Confirmed',@title,@code,
                                    @status,@sev,false,@onset,@resolved,false,@notes,
                                    now(),@actor,now(),@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "Category"=EXCLUDED."Category","ConditionTitle"=EXCLUDED."ConditionTitle","Status"=EXCLUDED."Status","ClinicalNotes"=EXCLUDED."ClinicalNotes",
                                    "UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            c.Parameters.AddWithValue("id", targetId);
                            c.Parameters.AddWithValue("pid", pid);
                            c.Parameters.AddWithValue("cat", category);
                            c.Parameters.AddWithValue("title", title);
                            c.Parameters.AddWithValue("code", (object?)code ?? DBNull.Value);
                            c.Parameters.AddWithValue("status", status);
                            c.Parameters.AddWithValue("sev", sev);
                            c.Parameters.Add(new NpgsqlParameter("onset", NpgsqlDbType.Date) { Value = onset.HasValue ? onset.Value : DBNull.Value });
                            c.Parameters.Add(new NpgsqlParameter("resolved", NpgsqlDbType.Date) { Value = res.HasValue ? res.Value : DBNull.Value });
                            c.Parameters.AddWithValue("notes", (object?)notes ?? DBNull.Value);
                            c.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            c.Parameters.AddWithValue("tid", v2TenantId);
                            c.Parameters.AddWithValue("cid", v2ClinicId);
                            return c;
                        }));
                    }
                }

                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "PatientMedicalHistory", v2Pids, candidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","Category","ConditionTitle","PhilHealthMdiseaseCode","Status","Severity","ClinicalNotes"
                        FROM public."PatientMedicalHistories"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["category"] = GetStr(r, 1),
                            ["conditionTitle"] = GetStr(r, 2),
                            ["philHealthMdiseaseCode"] = GetStr(r, 3),
                            ["status"] = GetStr(r, 4),
                            ["severity"] = GetStr(r, 5),
                            ["clinicalNotes"] = GetStr(r, 6)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct);
            }

            // 5e. PatientFamilyHistories (Relationship = 'Other', valid FamilyRelationship enum)
            if (ShouldRun("PatientFamilyHistory"))
            {
                var candidates = new List<ChildSyncCandidate>();
                await using (var cmd = new NpgsqlCommand("""
                    SELECT fmh.id, fmh."userId", COALESCE(hc.name, 'Family Condition'), hc.code, fmh.details, fmh."createdAt", fmh."updatedAt"
                    FROM public."FamilyMedicalHistory" fmh
                    LEFT JOIN public."HealthCondition" hc ON hc.id = fmh."conditionId"
                    WHERE fmh."userId" = ANY(@ids) AND fmh."deletedAt" IS NULL
                    """, v1))
                {
                    cmd.Parameters.AddWithValue("ids", ids);
                    await using var r = await cmd.ExecuteReaderAsync(ct);
                    while (await r.ReadAsync(ct))
                    {
                        var v1Id = r.GetInt32(0).ToString(CultureInfo.InvariantCulture);
                        var uid = r.GetInt32(1);
                        var detId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_fmh:{v1Id}");
                        var pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                        var title = SyncTransforms.CleanRequired(GetStr(r, 2), "Family Condition", 200);
                        var code = SyncTransforms.Clean(GetStr(r, 3), 30);
                        var notes = SyncTransforms.Clean(GetStr(r, 4), 500);
                        var cat = GetUtc(r, 5) ?? DateTimeOffset.UtcNow;
                        var uat = GetUtc(r, 6) ?? cat;

                        var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["conditionTitle"] = title,
                            ["philHealthMdiseaseCode"] = code,
                            ["relationship"] = "Other",
                            ["clinicalNotes"] = notes
                        };

                        candidates.Add(new ChildSyncCandidate(v1Id, detId, null, canonical, targetId =>
                        {
                            var c = new NpgsqlBatchCommand("""
                                INSERT INTO public."PatientFamilyHistories" (
                                    "Id","PatientId","ConditionTitle","PhilHealthMdiseaseCode","Relationship","ClinicalNotes",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,@title,@code,'Other',@notes,
                                    @cat,@actor,@uat,@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "ConditionTitle"=EXCLUDED."ConditionTitle","Relationship"=EXCLUDED."Relationship","ClinicalNotes"=EXCLUDED."ClinicalNotes",
                                    "UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            c.Parameters.AddWithValue("id", targetId);
                            c.Parameters.AddWithValue("pid", pid);
                            c.Parameters.AddWithValue("title", title);
                            c.Parameters.AddWithValue("code", (object?)code ?? DBNull.Value);
                            c.Parameters.AddWithValue("notes", (object?)notes ?? DBNull.Value);
                            c.Parameters.AddWithValue("cat", cat);
                            c.Parameters.AddWithValue("uat", uat);
                            c.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            c.Parameters.AddWithValue("tid", v2TenantId);
                            c.Parameters.AddWithValue("cid", v2ClinicId);
                            return c;
                        }));
                    }
                }

                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "PatientFamilyHistory", v2Pids, candidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","ConditionTitle","PhilHealthMdiseaseCode","Relationship","ClinicalNotes"
                        FROM public."PatientFamilyHistories"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["conditionTitle"] = GetStr(r, 1),
                            ["philHealthMdiseaseCode"] = GetStr(r, 2),
                            ["relationship"] = GetStr(r, 3),
                            ["clinicalNotes"] = GetStr(r, 4)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct);
            }

            // 5f. PatientSocialHistories (1:1 unfiltered UNIQUE ("PatientId") -> latest PersonalHistory)
            if (ShouldRun("PatientSocialHistory"))
            {
                var natKeyMap = new Dictionary<Guid, Guid>();
                await using (var natCmd = new NpgsqlCommand("""
                    SELECT "Id", "PatientId"
                    FROM public."PatientSocialHistories"
                    WHERE "PatientId" = ANY(@pids)
                    """, v2))
                {
                    natCmd.Parameters.AddWithValue("pids", v2Pids);
                    await using var nr = await natCmd.ExecuteReaderAsync(ct);
                    while (await nr.ReadAsync(ct)) natKeyMap[nr.GetGuid(1)] = nr.GetGuid(0);
                }

                var candidates = new List<ChildSyncCandidate>();
                await using (var cmd = new NpgsqlCommand("""
                    SELECT DISTINCT ON (ph."userId") ph.id, ph."userId", ph."smokingStatus", ph."numberOfPacksPerYear",
                           ph."alcoholStatus", ph."numberOfBottlesPerDay", ph."illicitDrugUse", ph."sexuallyActive", ph."createdAt", ph."updatedAt"
                    FROM public."PersonalHistory" ph
                    WHERE ph."userId" = ANY(@ids) AND ph."deletedAt" IS NULL
                    ORDER BY ph."userId", ph."updatedAt" DESC NULLS LAST, ph.id DESC
                    """, v1))
                {
                    cmd.Parameters.AddWithValue("ids", ids);
                    await using var r = await cmd.ExecuteReaderAsync(ct);
                    while (await r.ReadAsync(ct))
                    {
                        var v1Id = r.GetInt32(0).ToString(CultureInfo.InvariantCulture);
                        var uid = r.GetInt32(1);
                        var pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                        var detId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_social_user:{uid}");
                        Guid? adoptedId = natKeyMap.TryGetValue(pid, out var existingNatId) ? existingNatId : null;

                        var smoke = SyncTransforms.Clean(GetStr(r, 2), 50);
                        var alc = SyncTransforms.Clean(GetStr(r, 4), 50);
                        var drug = SyncTransforms.Clean(GetStr(r, 6), 50);
                        var sexAct = SyncTransforms.Clean(GetStr(r, 7), 50);
                        var isSmoke = SyncTransforms.IsActiveSmoker(smoke);
                        var packYears = SyncTransforms.SanitizeSmokingPackYears(GetDecNullable(r, 3));
                        var isAlc = SyncTransforms.IsActiveAlcoholDrinker(alc);
                        var bottles = r.IsDBNull(5) ? (int?)null : r.GetInt32(5);
                        var isDrug = SyncTransforms.IsYesStatus(drug);
                        var isSex = SyncTransforms.IsYesStatus(sexAct);
                        var cat = GetUtc(r, 8) ?? DateTimeOffset.UtcNow;
                        var uat = GetUtc(r, 9) ?? cat;

                        var canonical = BuildClinicSocialHistoryCanonicalMap(
                            isSmoke, smoke, isAlc, alc, isDrug, isSex);

                        candidates.Add(new ChildSyncCandidate(v1Id, detId, adoptedId, canonical, targetId =>
                        {
                            var c = new NpgsqlBatchCommand("""
                                INSERT INTO public."PatientSocialHistories" (
                                    "Id","PatientId","IsSmoker","SmokingPackYears","SmokingStatus",
                                    "IsAlcoholDrinker","AlcoholBottlesPerDay","AlcoholStatus",
                                    "UsesIllicitDrugs","IsSexuallyActive","IsPhysicallyActive","UsesFluorideToothpaste",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,@isSmoke,@packYears,@smokeStatus,
                                    @isAlc,@bottles,@alcStatus,
                                    @isDrug,@isSex,false,false,
                                    @cat,@actor,@uat,@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "IsSmoker"=EXCLUDED."IsSmoker","SmokingPackYears"=EXCLUDED."SmokingPackYears","SmokingStatus"=EXCLUDED."SmokingStatus",
                                    "IsAlcoholDrinker"=EXCLUDED."IsAlcoholDrinker","AlcoholBottlesPerDay"=EXCLUDED."AlcoholBottlesPerDay","AlcoholStatus"=EXCLUDED."AlcoholStatus",
                                    "UsesIllicitDrugs"=EXCLUDED."UsesIllicitDrugs","IsSexuallyActive"=EXCLUDED."IsSexuallyActive",
                                    "IsDeleted"=false,"UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            c.Parameters.AddWithValue("id", targetId);
                            c.Parameters.AddWithValue("pid", pid);
                            c.Parameters.AddWithValue("isSmoke", isSmoke);
                            c.Parameters.AddWithValue("packYears", (object?)packYears ?? DBNull.Value);
                            c.Parameters.AddWithValue("smokeStatus", (object?)smoke ?? DBNull.Value);
                            c.Parameters.AddWithValue("isAlc", isAlc);
                            c.Parameters.AddWithValue("bottles", (object?)bottles ?? DBNull.Value);
                            c.Parameters.AddWithValue("alcStatus", (object?)alc ?? DBNull.Value);
                            c.Parameters.AddWithValue("isDrug", isDrug);
                            c.Parameters.AddWithValue("isSex", isSex);
                            c.Parameters.AddWithValue("cat", cat);
                            c.Parameters.AddWithValue("uat", uat);
                            c.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            c.Parameters.AddWithValue("tid", v2TenantId);
                            c.Parameters.AddWithValue("cid", v2ClinicId);
                            return c;
                        }));
                    }
                }

                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "PatientSocialHistory", v2Pids, candidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","IsSmoker","SmokingStatus","IsAlcoholDrinker","AlcoholStatus","UsesIllicitDrugs","IsSexuallyActive"
                        FROM public."PatientSocialHistories"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => BuildClinicSocialHistoryCanonicalMap(
                            r.GetBoolean(1), GetStr(r, 2), r.GetBoolean(3), GetStr(r, 4), r.GetBoolean(5), r.GetBoolean(6)), ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct);
            }

            // 5g. PatientReproductiveHistories (1:1 unfiltered UNIQUE ("PatientId") -> latest ObGyneHistory)
            if (ShouldRun("PatientReproductiveHistory"))
            {
                var natKeyMap = new Dictionary<Guid, Guid>();
                var v1UntouchedReproIds = new HashSet<Guid>();
                await using (var natCmd = new NpgsqlCommand("""
                    SELECT "Id", "PatientId", COALESCE("UpdatedBy", "CreatedBy")
                    FROM public."PatientReproductiveHistories"
                    WHERE "PatientId" = ANY(@pids)
                    """, v2))
                {
                    natCmd.Parameters.AddWithValue("pids", v2Pids);
                    await using var nr = await natCmd.ExecuteReaderAsync(ct);
                    while (await nr.ReadAsync(ct))
                    {
                        var rowId = nr.GetGuid(0);
                        natKeyMap[nr.GetGuid(1)] = rowId;
                        if (string.Equals(GetStr(nr, 2), SyncTransforms.SyncActor, StringComparison.Ordinal))
                        {
                            v1UntouchedReproIds.Add(rowId);
                        }
                    }
                }

                var candidates = new List<ChildSyncCandidate>();
                await using (var cmd = new NpgsqlCommand("""
                    SELECT DISTINCT ON (og."userId") og.id, og."userId", og.menarche, og."lastMenstrualPeriod", og."menopauseAge",
                           og."menopauseStatus", og."ageAtFirstSexualIntercourse", og."birthControlMethod",
                           og."menstrualPeriodDuration", og."menstrualCycleInterval", og."numberOfPadsPerDay",
                           og.gravidity, og.parity, og."fullTerm", og.premature, og.abortion, og."livingChildren",
                           og."typeOfDelivery", og."hasPreEclampsia", og."isFamilyPlanning", og."createdAt", og."updatedAt"
                    FROM public."ObGyneHistory" og
                    WHERE og."userId" = ANY(@ids) AND og."deletedAt" IS NULL
                    ORDER BY og."userId", og."updatedAt" DESC NULLS LAST, og.id DESC
                    """, v1))
                {
                    cmd.Parameters.AddWithValue("ids", ids);
                    await using var r = await cmd.ExecuteReaderAsync(ct);
                    while (await r.ReadAsync(ct))
                    {
                        var v1Id = r.GetInt32(0).ToString(CultureInfo.InvariantCulture);
                        var uid = r.GetInt32(1);
                        var pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                        var detId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_repro_user:{uid}");
                        Guid? adoptedId = natKeyMap.TryGetValue(pid, out var existingNatId) ? existingNatId : null;

                        var menarche = r.IsDBNull(2) ? (int?)null : r.GetInt32(2);
                        var lmp = GetSafeDateOnly(r, 3);
                        var menoAge = r.IsDBNull(4) ? (int?)null : r.GetInt32(4);
                        var isMeno = SyncTransforms.MapIsMenopausal(GetStr(r, 5));
                        var coit = r.IsDBNull(6) ? (int?)null : r.GetInt32(6);
                        var contra = SyncTransforms.MapContraceptiveMethod(GetStr(r, 7));
                        var dur = r.IsDBNull(8) ? (int?)null : r.GetInt32(8);
                        var cyc = r.IsDBNull(9) ? (int?)null : r.GetInt32(9);
                        var pads = r.IsDBNull(10) ? (int?)null : r.GetInt32(10);
                        var g = r.IsDBNull(11) ? 0 : Math.Max(0, r.GetInt32(11));
                        var p = r.IsDBNull(12) ? 0 : Math.Max(0, r.GetInt32(12));
                        var t = r.IsDBNull(13) ? 0 : Math.Max(0, r.GetInt32(13));
                        var pre = r.IsDBNull(14) ? 0 : Math.Max(0, r.GetInt32(14));
                        var a = r.IsDBNull(15) ? 0 : Math.Max(0, r.GetInt32(15));
                        var l = r.IsDBNull(16) ? 0 : Math.Max(0, r.GetInt32(16));
                        var delType = SyncTransforms.MapDeliveryType(GetStr(r, 17));
                        var preEc = !r.IsDBNull(18) && r.GetBoolean(18);
                        var fp = !r.IsDBNull(19) && r.GetBoolean(19);
                        var cat = GetUtc(r, 20) ?? DateTimeOffset.UtcNow;
                        var uat = GetUtc(r, 21) ?? cat;

                        var canonical = BuildClinicReproductiveHistoryCanonicalMap(
                            isApplicable: true,
                            menarcheAge: menarche,
                            lastMenstrualPeriod: lmp,
                            menopauseAge: menoAge,
                            isMenopausal: isMeno,
                            coitarcheAge: coit,
                            contraceptiveMethod: contra,
                            periodDurationDays: dur,
                            cycleIntervalDays: cyc,
                            padsPerDay: pads,
                            gravidity: g,
                            parity: p,
                            termBirths: t,
                            pretermBirths: pre,
                            abortions: a,
                            livingChildren: l,
                            deliveryType: delType,
                            hadPreEclampsiaHypertension: preEc,
                            receivedFamilyPlanningCounseling: fp);

                        candidates.Add(new ChildSyncCandidate(v1Id, detId, adoptedId, canonical, targetId =>
                        {
                            var c = new NpgsqlBatchCommand("""
                                INSERT INTO public."PatientReproductiveHistories" (
                                    "Id","PatientId","IsApplicable","MenarcheAge","LastMenstrualPeriod","MenopauseAge","IsMenopausal",
                                    "CoitarcheAge","ContraceptiveMethod","PeriodDurationDays","CycleIntervalDays","PadsPerDay",
                                    "IsCurrentlyPregnant","Gravidity","Parity","TermBirths","PretermBirths","Abortions","LivingChildren",
                                    "MiscarriagesCount","EctopicCount","StillbirthsCount","HadGestationalDiabetes","HadPostpartumHemorrhage",
                                    "DeliveryType","HadPreEclampsiaHypertension","ReceivedFamilyPlanningCounseling",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,true,@menarche,@lmp,@menoAge,@isMeno,
                                    @coit,@contra,@dur,@cyc,@pads,
                                    false,@g,@p,@t,@pre,@a,@l,
                                    0,0,0,false,false,
                                    @delType,@preEc,@fp,
                                    @cat,@actor,@uat,@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "IsApplicable"=EXCLUDED."IsApplicable",
                                    "MenarcheAge"=EXCLUDED."MenarcheAge","LastMenstrualPeriod"=EXCLUDED."LastMenstrualPeriod",
                                    "MenopauseAge"=EXCLUDED."MenopauseAge","IsMenopausal"=EXCLUDED."IsMenopausal",
                                    "CoitarcheAge"=EXCLUDED."CoitarcheAge","ContraceptiveMethod"=EXCLUDED."ContraceptiveMethod",
                                    "PeriodDurationDays"=EXCLUDED."PeriodDurationDays","CycleIntervalDays"=EXCLUDED."CycleIntervalDays",
                                    "PadsPerDay"=EXCLUDED."PadsPerDay",
                                    "Gravidity"=EXCLUDED."Gravidity","Parity"=EXCLUDED."Parity",
                                    "TermBirths"=EXCLUDED."TermBirths","PretermBirths"=EXCLUDED."PretermBirths",
                                    "Abortions"=EXCLUDED."Abortions","LivingChildren"=EXCLUDED."LivingChildren",
                                    "DeliveryType"=EXCLUDED."DeliveryType",
                                    "HadPreEclampsiaHypertension"=EXCLUDED."HadPreEclampsiaHypertension",
                                    "ReceivedFamilyPlanningCounseling"=EXCLUDED."ReceivedFamilyPlanningCounseling",
                                    "IsDeleted"=false,"UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            c.Parameters.AddWithValue("id", targetId);
                            c.Parameters.AddWithValue("pid", pid);
                            c.Parameters.AddWithValue("menarche", (object?)menarche ?? DBNull.Value);
                            c.Parameters.Add(new NpgsqlParameter("lmp", NpgsqlDbType.Date) { Value = lmp.HasValue ? lmp.Value : DBNull.Value });
                            c.Parameters.AddWithValue("menoAge", (object?)menoAge ?? DBNull.Value);
                            c.Parameters.AddWithValue("isMeno", isMeno);
                            c.Parameters.AddWithValue("coit", (object?)coit ?? DBNull.Value);
                            c.Parameters.AddWithValue("contra", (object?)contra ?? DBNull.Value);
                            c.Parameters.AddWithValue("dur", (object?)dur ?? DBNull.Value);
                            c.Parameters.AddWithValue("cyc", (object?)cyc ?? DBNull.Value);
                            c.Parameters.AddWithValue("pads", (object?)pads ?? DBNull.Value);
                            c.Parameters.AddWithValue("g", g);
                            c.Parameters.AddWithValue("p", p);
                            c.Parameters.AddWithValue("t", t);
                            c.Parameters.AddWithValue("pre", pre);
                            c.Parameters.AddWithValue("a", a);
                            c.Parameters.AddWithValue("l", l);
                            c.Parameters.AddWithValue("delType", (object?)delType ?? DBNull.Value);
                            c.Parameters.AddWithValue("preEc", preEc);
                            c.Parameters.AddWithValue("fp", fp);
                            c.Parameters.AddWithValue("cat", cat);
                            c.Parameters.AddWithValue("uat", uat);
                            c.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            c.Parameters.AddWithValue("tid", v2TenantId);
                            c.Parameters.AddWithValue("cid", v2ClinicId);
                            return c;
                        }));
                    }
                }

                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "PatientReproductiveHistory", v2Pids, candidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","IsApplicable","MenarcheAge","LastMenstrualPeriod","MenopauseAge","IsMenopausal",
                               "CoitarcheAge","ContraceptiveMethod","PeriodDurationDays","CycleIntervalDays","PadsPerDay",
                               "Gravidity","Parity","TermBirths","PretermBirths","Abortions","LivingChildren",
                               "DeliveryType","HadPreEclampsiaHypertension","ReceivedFamilyPlanningCounseling"
                        FROM public."PatientReproductiveHistories"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => BuildClinicReproductiveHistoryCanonicalMap(
                            isApplicable: !r.IsDBNull(1) && r.GetBoolean(1),
                            menarcheAge: r.IsDBNull(2) ? null : r.GetInt32(2),
                            lastMenstrualPeriod: GetSafeDateOnly(r, 3),
                            menopauseAge: r.IsDBNull(4) ? null : r.GetInt32(4),
                            isMenopausal: !r.IsDBNull(5) && r.GetBoolean(5),
                            coitarcheAge: r.IsDBNull(6) ? null : r.GetInt32(6),
                            contraceptiveMethod: GetStr(r, 7),
                            periodDurationDays: r.IsDBNull(8) ? null : r.GetInt32(8),
                            cycleIntervalDays: r.IsDBNull(9) ? null : r.GetInt32(9),
                            padsPerDay: r.IsDBNull(10) ? null : r.GetInt32(10),
                            gravidity: r.IsDBNull(11) ? 0 : r.GetInt32(11),
                            parity: r.IsDBNull(12) ? 0 : r.GetInt32(12),
                            termBirths: r.IsDBNull(13) ? 0 : r.GetInt32(13),
                            pretermBirths: r.IsDBNull(14) ? 0 : r.GetInt32(14),
                            abortions: r.IsDBNull(15) ? 0 : r.GetInt32(15),
                            livingChildren: r.IsDBNull(16) ? 0 : r.GetInt32(16),
                            deliveryType: GetStr(r, 17),
                            hadPreEclampsiaHypertension: !r.IsDBNull(18) && r.GetBoolean(18),
                            receivedFamilyPlanningCounseling: !r.IsDBNull(19) && r.GetBoolean(19)), ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct,
                    matchesLegacyExpectedHash: (targetId, liveFields, expectedHash) =>
                        v1UntouchedReproIds.Contains(targetId) &&
                        string.Equals(ComputeLegacyReproductiveHistory5KeyHash(liveFields), expectedHash, StringComparison.Ordinal));
            }

            // 5h. PatientSurgicalHistories
            if (ShouldRun("PatientSurgicalHistory"))
            {
                var candidates = new List<ChildSyncCandidate>();
                await using (var cmd = new NpgsqlCommand("""
                    SELECT id, "userId", "operationName", "operationDate", notes, "createdAt", "updatedAt"
                    FROM public."SurgicalHistory"
                    WHERE "userId" = ANY(@ids) AND "deletedAt" IS NULL
                    """, v1))
                {
                    cmd.Parameters.AddWithValue("ids", ids);
                    await using var r = await cmd.ExecuteReaderAsync(ct);
                    while (await r.ReadAsync(ct))
                    {
                        var v1Id = r.GetInt32(0).ToString(CultureInfo.InvariantCulture);
                        var uid = r.GetInt32(1);
                        var detId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_surg:{v1Id}");
                        var pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                        var proc = SyncTransforms.CleanRequired(GetStr(r, 2), "Surgical Procedure", 200);
                        var sdate = r.IsDBNull(3) ? (DateOnly?)null : r.GetFieldValue<DateOnly>(3);
                        var rem = SyncTransforms.Clean(GetStr(r, 4), 500);
                        var cat = GetUtc(r, 5) ?? DateTimeOffset.UtcNow;
                        var uat = GetUtc(r, 6) ?? cat;

                        var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["procedureName"] = proc,
                            ["surgeryDate"] = sdate?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                            ["remarks"] = rem
                        };

                        candidates.Add(new ChildSyncCandidate(v1Id, detId, null, canonical, targetId =>
                        {
                            var c = new NpgsqlBatchCommand("""
                                INSERT INTO public."PatientSurgicalHistories" (
                                    "Id","PatientId","ProcedureName","SurgeryDate","Remarks",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,@proc,@sdate,@rem,
                                    @cat,@actor,@uat,@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "ProcedureName"=EXCLUDED."ProcedureName","SurgeryDate"=EXCLUDED."SurgeryDate","Remarks"=EXCLUDED."Remarks",
                                    "UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            c.Parameters.AddWithValue("id", targetId);
                            c.Parameters.AddWithValue("pid", pid);
                            c.Parameters.AddWithValue("proc", proc);
                            c.Parameters.Add(new NpgsqlParameter("sdate", NpgsqlDbType.Date) { Value = sdate.HasValue ? sdate.Value : DBNull.Value });
                            c.Parameters.AddWithValue("rem", (object?)rem ?? DBNull.Value);
                            c.Parameters.AddWithValue("cat", cat);
                            c.Parameters.AddWithValue("uat", uat);
                            c.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            c.Parameters.AddWithValue("tid", v2TenantId);
                            c.Parameters.AddWithValue("cid", v2ClinicId);
                            return c;
                        }));
                    }
                }

                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "PatientSurgicalHistory", v2Pids, candidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","ProcedureName","SurgeryDate","Remarks"
                        FROM public."PatientSurgicalHistories"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["procedureName"] = GetStr(r, 1),
                            ["surgeryDate"] = r.IsDBNull(2) ? null : r.GetFieldValue<DateOnly>(2).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                            ["remarks"] = GetStr(r, 3)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct);
            }

            // 5i. PatientImmunizations (VaccineName clamped to 150; supports legacy UserVaccination and modern PatientImmunization)
            if (ShouldRun("PatientImmunization") && (hasUserVaccinationTable || hasPatientImmunizationTable))
            {
                var candidates = new List<ChildSyncCandidate>();
                var immSql = hasUserVaccinationTable
                    ? $"""
                        SELECT uv.id, uv."userId",
                               {(hasVaccineTable ? "COALESCE(v.name, 'Vaccine')" : "'Vaccine'::text")},
                               {(hasDoseTable ? "d.dose" : "NULL::text")},
                               {(hasRouteTable ? "rt.route" : "NULL::text")},
                               uv."dateGiven", uv."administeredBy", uv.notes, uv."createdAt", uv."updatedAt"
                        FROM public."UserVaccination" uv
                        {(hasVaccineTable ? "LEFT JOIN public.\"Vaccine\" v ON v.id = uv.\"vaccineId\"" : string.Empty)}
                        {(hasDoseTable ? "LEFT JOIN public.\"Dose\" d ON d.id = uv.\"doseId\"" : string.Empty)}
                        {(hasRouteTable ? "LEFT JOIN public.\"Route\" rt ON rt.id = uv.\"routeId\"" : string.Empty)}
                        WHERE uv."userId" = ANY(@ids) AND uv."deletedAt" IS NULL AND uv."isActive" = true
                        """
                    : $"""
                        SELECT pi.id, pi."userId",
                               COALESCE(NULLIF(trim(pi."vaccineName"), ''), {(hasPhilHealthImmunLibTable ? "NULLIF(trim(lib.name), ''), " : string.Empty)}'Vaccine'),
                               COALESCE(NULLIF(trim(pi."doseNumber"), ''), {(hasPhilHealthImmunLibTable ? "NULLIF(trim(lib.\"defaultDoseLabel\"), ''), " : string.Empty)}NULL::text),
                               COALESCE(NULLIF(trim(pi.route), ''), {(hasPhilHealthImmunLibTable ? "NULLIF(trim(lib.\"defaultRoute\"), ''), " : string.Empty)}NULL::text),
                               pi."dateGiven", pi."administeredBy", pi.notes, pi."createdAt", pi."updatedAt"
                        FROM public."PatientImmunization" pi
                        {(hasPhilHealthImmunLibTable ? "LEFT JOIN public.\"PhilHealthImmunizationLibrary\" lib ON lib.id = pi.\"immunizationLibId\"" : string.Empty)}
                        WHERE pi."userId" = ANY(@ids) AND pi."deletedAt" IS NULL AND pi."isActive" = true
                        """;
                await using (var cmd = new NpgsqlCommand(immSql, v1))
                {
                    cmd.Parameters.AddWithValue("ids", ids);
                    await using var r = await cmd.ExecuteReaderAsync(ct);
                    while (await r.ReadAsync(ct))
                    {
                        var v1Id = r.GetInt32(0).ToString(CultureInfo.InvariantCulture);
                        var uid = r.GetInt32(1);
                        var detId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_imm:{v1Id}");
                        var pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                        var vname = SyncTransforms.CleanRequired(GetStr(r, 2), "Vaccine", 150);
                        var pname = patientNames.TryGetValue(uid, out var n) ? n : "Patient";
                        var route = SyncTransforms.Clean(GetStr(r, 4), 50);
                        var adminAt = GetUtc(r, 5) ?? GetUtc(r, 8) ?? DateTimeOffset.UtcNow;
                        var adminBy = SyncTransforms.Clean(GetStr(r, 6), 150);
                        var remJoined = string.Join(" | ", new[] { SyncTransforms.Clean(GetStr(r, 3)), SyncTransforms.Clean(GetStr(r, 7)) }.Where(x => x is not null));
                        var rem = string.IsNullOrEmpty(remJoined) ? null : (remJoined.Length > 500 ? remJoined[..500] : remJoined);
                        var cat = GetUtc(r, 8) ?? adminAt;
                        var uat = GetUtc(r, 9) ?? adminAt;

                        var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["vaccineName"] = vname,
                            ["administeredAtUtc"] = adminAt.UtcDateTime.ToString("O", CultureInfo.InvariantCulture),
                            ["remarks"] = rem
                        };

                        candidates.Add(new ChildSyncCandidate(v1Id, detId, null, canonical, targetId =>
                        {
                            var c = new NpgsqlBatchCommand("""
                                INSERT INTO public."PatientImmunizations" (
                                    "Id","PatientId","PatientName","VaccineName","DoseSequence","IsSeriesCompleted",
                                    "Route","AdministeredAtUtc","AdministeredByStaffName","HasAdverseReaction","AdverseReactionSeverity",
                                    "IsHistorical","Remarks","IsSynchronizedToPatientApp",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,@pname,@vname,1,false,
                                    @route,@adminAt,@adminBy,false,'None',
                                    true,@rem,false,
                                    @cat,@actor,@uat,@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "VaccineName"=EXCLUDED."VaccineName","AdministeredAtUtc"=EXCLUDED."AdministeredAtUtc",
                                    "Remarks"=EXCLUDED."Remarks","UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            c.Parameters.AddWithValue("id", targetId);
                            c.Parameters.AddWithValue("pid", pid);
                            c.Parameters.AddWithValue("pname", pname);
                            c.Parameters.AddWithValue("vname", vname);
                            c.Parameters.AddWithValue("route", (object?)route ?? DBNull.Value);
                            c.Parameters.AddWithValue("adminAt", adminAt);
                            c.Parameters.AddWithValue("adminBy", (object?)adminBy ?? DBNull.Value);
                            c.Parameters.AddWithValue("rem", (object?)rem ?? DBNull.Value);
                            c.Parameters.AddWithValue("cat", cat);
                            c.Parameters.AddWithValue("uat", uat);
                            c.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            c.Parameters.AddWithValue("tid", v2TenantId);
                            c.Parameters.AddWithValue("cid", v2ClinicId);
                            return c;
                        }));
                    }
                }

                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "PatientImmunization", v2Pids, candidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","VaccineName","AdministeredAtUtc","Remarks"
                        FROM public."PatientImmunizations"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["vaccineName"] = GetStr(r, 1),
                            ["administeredAtUtc"] = (GetUtc(r, 2) ?? DateTimeOffset.MinValue).UtcDateTime.ToString("O", CultureInfo.InvariantCulture),
                            ["remarks"] = GetStr(r, 3)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct);
            }

            // 5j. PatientPhilHealthMemberships (1:1 unfiltered UNIQUE ("PatientId"), MemberType 'MM'/'DD', MemberPin/PrincipalMemberPin MaxLength(20))
            if (ShouldRun("PatientPhilHealthMembership"))
            {
                var natKeyMap = new Dictionary<Guid, Guid>();
                await using (var natCmd = new NpgsqlCommand("""
                    SELECT "Id", "PatientId"
                    FROM public."PatientPhilHealthMemberships"
                    WHERE "PatientId" = ANY(@pids)
                    """, v2))
                {
                    natCmd.Parameters.AddWithValue("pids", v2Pids);
                    await using var nr = await natCmd.ExecuteReaderAsync(ct);
                    while (await nr.ReadAsync(ct)) natKeyMap[nr.GetGuid(1)] = nr.GetGuid(0);
                }

                var hasDepRel = await ColumnExistsAsync(v1, "PhilHealthDependent", "relationship", ct);
                var depRelJoin = hasDepRel
                    ? """
                      LEFT JOIN LATERAL (
                          SELECT pd.relationship
                          FROM public."PhilHealthDependent" pd
                          WHERE pd."philHealthRecordId" = pr.id AND pd."deletedAt" IS NULL
                          ORDER BY pd.id ASC LIMIT 1
                      ) pdep ON true
                      """
                    : "LEFT JOIN LATERAL (SELECT NULL::text AS relationship) pdep ON true";

                var candidates = new List<ChildSyncCandidate>();
                await using (var cmd = new NpgsqlCommand($"""
                    SELECT DISTINCT ON (pr."userId") pr.id, pr."userId", pr.pin, pr."memberType", pr."principalMemberPin",
                           pdep.relationship, pr."createdAt", pr."updatedAt"
                    FROM public."PhilHealthRecord" pr
                    {depRelJoin}
                    WHERE pr."userId" = ANY(@ids) AND pr."deletedAt" IS NULL AND pr."isActive" = true
                    ORDER BY pr."userId", pr."updatedAt" DESC NULLS LAST, pr.id DESC
                    """, v1))
                {
                    cmd.Parameters.AddWithValue("ids", ids);
                    await using var r = await cmd.ExecuteReaderAsync(ct);
                    while (await r.ReadAsync(ct))
                    {
                        var v1Id = r.GetInt32(0).ToString(CultureInfo.InvariantCulture);
                        var uid = r.GetInt32(1);
                        var pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                        var detId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_ph_user:{uid}");
                        Guid? adoptedId = natKeyMap.TryGetValue(pid, out var existingNatId) ? existingNatId : null;

                        var pin = SyncTransforms.CleanRequired(GetStr(r, 2), "", 20);
                        if (string.IsNullOrEmpty(pin)) continue;
                        var mType = SyncTransforms.MapClinicPhilHealthMemberType(GetStr(r, 3));
                        var ppin = SyncTransforms.Clean(GetStr(r, 4), 20);
                        var depRel = string.Equals(mType, "DD", StringComparison.Ordinal)
                            ? SyncTransforms.MapPhilHealthDependentRelationship(GetStr(r, 5))
                            : null;
                        var cat = GetUtc(r, 6) ?? DateTimeOffset.UtcNow;
                        var uat = GetUtc(r, 7) ?? cat;

                        var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["memberType"] = mType,
                            ["dependentRelationship"] = depRel,
                            ["memberPin"] = pin,
                            ["principalMemberPin"] = ppin
                        };

                        candidates.Add(new ChildSyncCandidate(v1Id, detId, adoptedId, canonical, targetId =>
                        {
                            var c = new NpgsqlBatchCommand("""
                                INSERT INTO public."PatientPhilHealthMemberships" (
                                    "Id","PatientId","MemberType","DependentRelationship","MemberPin","PrincipalMemberPin",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,@mtype,@depRel,@pin,@ppin,
                                    @cat,@actor,@uat,@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "MemberType"=EXCLUDED."MemberType","DependentRelationship"=EXCLUDED."DependentRelationship",
                                    "MemberPin"=EXCLUDED."MemberPin","PrincipalMemberPin"=EXCLUDED."PrincipalMemberPin",
                                    "IsDeleted"=false,"UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            c.Parameters.AddWithValue("id", targetId);
                            c.Parameters.AddWithValue("pid", pid);
                            c.Parameters.AddWithValue("mtype", mType);
                            c.Parameters.AddWithValue("depRel", (object?)depRel ?? DBNull.Value);
                            c.Parameters.AddWithValue("pin", pin);
                            c.Parameters.AddWithValue("ppin", (object?)ppin ?? DBNull.Value);
                            c.Parameters.AddWithValue("cat", cat);
                            c.Parameters.AddWithValue("uat", uat);
                            c.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            c.Parameters.AddWithValue("tid", v2TenantId);
                            c.Parameters.AddWithValue("cid", v2ClinicId);
                            return c;
                        }));
                    }
                }

                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "PatientPhilHealthMembership", v2Pids, candidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","MemberType","DependentRelationship","MemberPin","PrincipalMemberPin"
                        FROM public."PatientPhilHealthMemberships"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["memberType"] = GetStr(r, 1),
                            ["dependentRelationship"] = GetStr(r, 2),
                            ["memberPin"] = GetStr(r, 3),
                            ["principalMemberPin"] = GetStr(r, 4)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct);
            }

            // 5k. PatientAlerts (from PatientInsight for this clinic)
            if (ShouldRun("PatientAlert"))
            {
                var candidates = new List<ChildSyncCandidate>();
                await using (var cmd = new NpgsqlCommand("""
                    SELECT pi.id, pi."patientId", pi.content, pi."validUntil", pi."createdAt"
                    FROM public."PatientInsight" pi
                    WHERE pi."patientId" = ANY(@ids) AND pi."clinicId" = @clinicFilter
                    """, v1))
                {
                    cmd.Parameters.AddWithValue("ids", ids);
                    cmd.Parameters.AddWithValue("clinicFilter", binding.V1ClinicId!.Value);
                    await using var r = await cmd.ExecuteReaderAsync(ct);
                    while (await r.ReadAsync(ct))
                    {
                        var v1Id = r.GetInt32(0).ToString(CultureInfo.InvariantCulture);
                        var uid = r.GetInt32(1);
                        var detId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_insight:{v1Id}");
                        var pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                        var content = SyncTransforms.CleanRequired(GetStr(r, 2), "Legacy Patient Insight", 1000);
                        var exp = GetUtc(r, 3);
                        var cat = GetUtc(r, 4) ?? DateTimeOffset.UtcNow;

                        var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["notes"] = content,
                            ["expiresAt"] = exp?.UtcDateTime.ToString("O", CultureInfo.InvariantCulture)
                        };

                        candidates.Add(new ChildSyncCandidate(v1Id, detId, null, canonical, targetId =>
                        {
                            var c = new NpgsqlBatchCommand("""
                                INSERT INTO public."PatientAlerts" (
                                    "Id","PatientId","Category","Title","Severity","Status","ExpiresAt","Notes",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,'Other','Legacy Clinical Insight','Info','Active',@exp,@notes,
                                    @cat,@actor,@cat,@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "Notes"=EXCLUDED."Notes","ExpiresAt"=EXCLUDED."ExpiresAt","UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            c.Parameters.AddWithValue("id", targetId);
                            c.Parameters.AddWithValue("pid", pid);
                            c.Parameters.AddWithValue("exp", (object?)exp ?? DBNull.Value);
                            c.Parameters.AddWithValue("notes", content);
                            c.Parameters.AddWithValue("cat", cat);
                            c.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            c.Parameters.AddWithValue("tid", v2TenantId);
                            c.Parameters.AddWithValue("cid", v2ClinicId);
                            return c;
                        }));
                    }
                }

                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "PatientAlert", v2Pids, candidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","Notes","ExpiresAt"
                        FROM public."PatientAlerts"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["notes"] = GetStr(r, 1),
                            ["expiresAt"] = GetUtc(r, 2)?.UtcDateTime.ToString("O", CultureInfo.InvariantCulture)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct);
            }

            // 5l. NcdRiskAssessments (from v1 PatientNcdQuestionnaire -> Cardiometabolic & NCD)
            if (hasNcdQuestionnaireTable)
            {
                var candidates = new List<ChildSyncCandidate>();
                await using (var cmd = new NpgsqlCommand($"""
                    SELECT DISTINCT ON (ncd."patientId")
                           ncd.id, ncd."patientId",
                           ncd.q1, ncd.q2, ncd.q3, ncd.q4, ncd.q5, ncd.q6, ncd.q7, ncd.q8,
                           ncd.q9, ncd.q10, ncd.q11, ncd.q12, ncd.q13, ncd.q14, ncd.q15, ncd.q16,
                           ncd.q17, ncd.q18, ncd.q19, ncd.q20, ncd.q21, ncd.q22, ncd.q23, ncd.q24,
                           ncd."q19_Fbsmg", ncd."q19_Fbsmmol", ncd."q19_Fbsdate",
                           ncd."q20_Choleval", ncd."q20_Choledate",
                           ncd."q21_Ketonval", ncd."q21_Ketondate",
                           ncd."q22_Proteinval", ncd."q22_Proteindate",
                           ncd."createdAt", ncd."updatedAt"
                    FROM public."PatientNcdQuestionnaire" ncd
                    WHERE ncd."patientId" = ANY(@ids)
                      AND {V1NcdHasAnswerPredicate}
                    ORDER BY ncd."patientId", ncd."updatedAt" DESC NULLS LAST, ncd.id DESC
                    """, v1))
                {
                    cmd.Parameters.AddWithValue("ids", ids);
                    await using var r = await cmd.ExecuteReaderAsync(ct);
                    while (await r.ReadAsync(ct))
                    {
                        var v1Id = r.GetInt32(0).ToString(CultureInfo.InvariantCulture);
                        var uid = r.GetInt32(1);
                        var pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                        var detId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_ncd_user:{uid}");

                        var mapped = MapV1NcdToClinicFields(
                            q1: GetStr(r, 2), q2: GetStr(r, 3), q3: GetStr(r, 4), q4: GetStr(r, 5),
                            q5: GetStr(r, 6), q6: GetStr(r, 7), q7: GetStr(r, 8), q8: GetStr(r, 9),
                            q9: GetStr(r, 10), q10: GetStr(r, 11), q11: GetStr(r, 12), q12: GetStr(r, 13),
                            q13: GetStr(r, 14), q14: GetStr(r, 15), q15: GetStr(r, 16), q16: GetStr(r, 17),
                            q17: GetStr(r, 18), q18: GetStr(r, 19), q19: GetStr(r, 20), q20: GetStr(r, 21),
                            q21: GetStr(r, 22), q22: GetStr(r, 23), q23: GetStr(r, 24), q24: GetStr(r, 25),
                            q19FbsMg: GetStr(r, 26), q19FbsMmol: GetStr(r, 27), q19FbsDate: GetSafeDateOnly(r, 28),
                            q20CholeVal: GetStr(r, 29), q20CholeDate: GetSafeDateOnly(r, 30),
                            q21KetonVal: GetStr(r, 31), q21KetonDate: GetSafeDateOnly(r, 32),
                            q22ProteinVal: GetStr(r, 33), q22ProteinDate: GetSafeDateOnly(r, 34));

                        var cat = GetUtc(r, 35) ?? DateTimeOffset.UtcNow;
                        var uat = GetUtc(r, 36) ?? cat;
                        var assessmentDate = uat;

                        var canonical = BuildClinicNcdCanonicalMap(mapped);

                        candidates.Add(new ChildSyncCandidate(v1Id, detId, null, canonical, targetId =>
                        {
                            var c = new NpgsqlBatchCommand("""
                                INSERT INTO public."NcdRiskAssessments" (
                                    "Id","PatientId","ConsultationEncounterId","AssessmentDate","AssessedByStaffId","AssessedByStaffName",
                                    "EatsProcessedFoodWeekly","ThreeServingsVegetablesDaily","TwoToThreeServingsFruitDaily","PhysicalActivityAtLeast150MinsWeekly",
                                    "DiagnosedDiabetes","HasPolyphagia","HasPolydipsia","HasPolyuria","DiabetesMedicationStatus",
                                    "HasRaisedBloodGlucose","FastingBloodSugarMgDl","FastingBloodSugarMmolL","FastingBloodSugarDate",
                                    "HasChestPain","PainInCenterOfChestOrLeftArm","PainWhenWalkingUphill","SlowsDownWhenPainOccurs",
                                    "PainRelievedWithin10Mins","PainRelievedByNitrates","PainRelievedWithin10MinsOrNitrates",
                                    "SevereChestPainOver30Mins","TransientNeurologicalDeficits",
                                    "HasRaisedBloodLipids","TotalCholesterolMgDl","TotalCholesterolDate",
                                    "HasHistoryAnginaHeartAttack","HasHistoryStrokeOrTia",
                                    "UrineKetonesPresent","UrineKetonesValue","UrineKetonesDate",
                                    "UrineProteinPresent","UrineProteinValue","UrineProteinDate",
                                    "RiskBand","CvdRiskLevelCode","CalculatedRiskScorePercent",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,NULL,@assessDate,NULL,'Clinic EZ (v1)',
                                    @q1,@q2,@q3,@q4,
                                    @q5,@q6,@q7,@q8,@q18,
                                    @q19,@fbsMg,@fbsMmol,@fbsDate,
                                    @q9,@q10,@q11,@q12,
                                    @q14,@q13,@q13or14,
                                    @q15,@q16,
                                    @q20,@cholVal,@cholDate,
                                    @q23,@q24,
                                    @q21,@ketVal,@ketDate,
                                    @q22,@protVal,@protDate,
                                    @riskBand,@cvdCode,@scorePct,
                                    @cat,@actor,@uat,@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "AssessmentDate"=EXCLUDED."AssessmentDate",
                                    "EatsProcessedFoodWeekly"=EXCLUDED."EatsProcessedFoodWeekly",
                                    "ThreeServingsVegetablesDaily"=EXCLUDED."ThreeServingsVegetablesDaily",
                                    "TwoToThreeServingsFruitDaily"=EXCLUDED."TwoToThreeServingsFruitDaily",
                                    "PhysicalActivityAtLeast150MinsWeekly"=EXCLUDED."PhysicalActivityAtLeast150MinsWeekly",
                                    "DiagnosedDiabetes"=EXCLUDED."DiagnosedDiabetes",
                                    "HasPolyphagia"=EXCLUDED."HasPolyphagia",
                                    "HasPolydipsia"=EXCLUDED."HasPolydipsia",
                                    "HasPolyuria"=EXCLUDED."HasPolyuria",
                                    "DiabetesMedicationStatus"=EXCLUDED."DiabetesMedicationStatus",
                                    "HasRaisedBloodGlucose"=EXCLUDED."HasRaisedBloodGlucose",
                                    "FastingBloodSugarMgDl"=EXCLUDED."FastingBloodSugarMgDl",
                                    "FastingBloodSugarMmolL"=EXCLUDED."FastingBloodSugarMmolL",
                                    "FastingBloodSugarDate"=EXCLUDED."FastingBloodSugarDate",
                                    "HasChestPain"=EXCLUDED."HasChestPain",
                                    "PainInCenterOfChestOrLeftArm"=EXCLUDED."PainInCenterOfChestOrLeftArm",
                                    "PainWhenWalkingUphill"=EXCLUDED."PainWhenWalkingUphill",
                                    "SlowsDownWhenPainOccurs"=EXCLUDED."SlowsDownWhenPainOccurs",
                                    "PainRelievedWithin10Mins"=EXCLUDED."PainRelievedWithin10Mins",
                                    "PainRelievedByNitrates"=EXCLUDED."PainRelievedByNitrates",
                                    "PainRelievedWithin10MinsOrNitrates"=EXCLUDED."PainRelievedWithin10MinsOrNitrates",
                                    "SevereChestPainOver30Mins"=EXCLUDED."SevereChestPainOver30Mins",
                                    "TransientNeurologicalDeficits"=EXCLUDED."TransientNeurologicalDeficits",
                                    "HasRaisedBloodLipids"=EXCLUDED."HasRaisedBloodLipids",
                                    "TotalCholesterolMgDl"=EXCLUDED."TotalCholesterolMgDl",
                                    "TotalCholesterolDate"=EXCLUDED."TotalCholesterolDate",
                                    "HasHistoryAnginaHeartAttack"=EXCLUDED."HasHistoryAnginaHeartAttack",
                                    "HasHistoryStrokeOrTia"=EXCLUDED."HasHistoryStrokeOrTia",
                                    "UrineKetonesPresent"=EXCLUDED."UrineKetonesPresent",
                                    "UrineKetonesValue"=EXCLUDED."UrineKetonesValue",
                                    "UrineKetonesDate"=EXCLUDED."UrineKetonesDate",
                                    "UrineProteinPresent"=EXCLUDED."UrineProteinPresent",
                                    "UrineProteinValue"=EXCLUDED."UrineProteinValue",
                                    "UrineProteinDate"=EXCLUDED."UrineProteinDate",
                                    "RiskBand"=EXCLUDED."RiskBand",
                                    "CvdRiskLevelCode"=EXCLUDED."CvdRiskLevelCode",
                                    "CalculatedRiskScorePercent"=EXCLUDED."CalculatedRiskScorePercent",
                                    "IsDeleted"=false,"UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            c.Parameters.AddWithValue("id", targetId);
                            c.Parameters.AddWithValue("pid", pid);
                            c.Parameters.AddWithValue("assessDate", assessmentDate);
                            c.Parameters.AddWithValue("q1", (object?)mapped.EatsProcessedFoodWeekly ?? DBNull.Value);
                            c.Parameters.AddWithValue("q2", (object?)mapped.ThreeServingsVegetablesDaily ?? DBNull.Value);
                            c.Parameters.AddWithValue("q3", (object?)mapped.TwoToThreeServingsFruitDaily ?? DBNull.Value);
                            c.Parameters.AddWithValue("q4", (object?)mapped.PhysicalActivityAtLeast150MinsWeekly ?? DBNull.Value);
                            c.Parameters.AddWithValue("q5", (object?)mapped.DiagnosedDiabetes ?? DBNull.Value);
                            c.Parameters.AddWithValue("q6", (object?)mapped.HasPolyphagia ?? DBNull.Value);
                            c.Parameters.AddWithValue("q7", (object?)mapped.HasPolydipsia ?? DBNull.Value);
                            c.Parameters.AddWithValue("q8", (object?)mapped.HasPolyuria ?? DBNull.Value);
                            c.Parameters.AddWithValue("q18", (object?)mapped.DiabetesMedicationStatus ?? DBNull.Value);
                            c.Parameters.AddWithValue("q19", (object?)mapped.HasRaisedBloodGlucose ?? DBNull.Value);
                            c.Parameters.Add(new NpgsqlParameter("fbsMg", NpgsqlDbType.Numeric) { Value = mapped.FastingBloodSugarMgDl.HasValue ? mapped.FastingBloodSugarMgDl.Value : DBNull.Value });
                            c.Parameters.Add(new NpgsqlParameter("fbsMmol", NpgsqlDbType.Numeric) { Value = mapped.FastingBloodSugarMmolL.HasValue ? mapped.FastingBloodSugarMmolL.Value : DBNull.Value });
                            c.Parameters.Add(new NpgsqlParameter("fbsDate", NpgsqlDbType.Date) { Value = mapped.FastingBloodSugarDate.HasValue ? mapped.FastingBloodSugarDate.Value : DBNull.Value });
                            c.Parameters.AddWithValue("q9", (object?)mapped.HasChestPain ?? DBNull.Value);
                            c.Parameters.AddWithValue("q10", (object?)mapped.PainInCenterOfChestOrLeftArm ?? DBNull.Value);
                            c.Parameters.AddWithValue("q11", (object?)mapped.PainWhenWalkingUphill ?? DBNull.Value);
                            c.Parameters.AddWithValue("q12", (object?)mapped.SlowsDownWhenPainOccurs ?? DBNull.Value);
                            c.Parameters.AddWithValue("q14", (object?)mapped.PainRelievedWithin10Mins ?? DBNull.Value);
                            c.Parameters.AddWithValue("q13", (object?)mapped.PainRelievedByNitrates ?? DBNull.Value);
                            c.Parameters.AddWithValue("q13or14", (object?)mapped.PainRelievedWithin10MinsOrNitrates ?? DBNull.Value);
                            c.Parameters.AddWithValue("q15", (object?)mapped.SevereChestPainOver30Mins ?? DBNull.Value);
                            c.Parameters.AddWithValue("q16", (object?)mapped.TransientNeurologicalDeficits ?? DBNull.Value);
                            c.Parameters.AddWithValue("q20", (object?)mapped.HasRaisedBloodLipids ?? DBNull.Value);
                            c.Parameters.Add(new NpgsqlParameter("cholVal", NpgsqlDbType.Numeric) { Value = mapped.TotalCholesterolMgDl.HasValue ? mapped.TotalCholesterolMgDl.Value : DBNull.Value });
                            c.Parameters.Add(new NpgsqlParameter("cholDate", NpgsqlDbType.Date) { Value = mapped.TotalCholesterolDate.HasValue ? mapped.TotalCholesterolDate.Value : DBNull.Value });
                            c.Parameters.AddWithValue("q23", (object?)mapped.HasHistoryAnginaHeartAttack ?? DBNull.Value);
                            c.Parameters.AddWithValue("q24", (object?)mapped.HasHistoryStrokeOrTia ?? DBNull.Value);
                            c.Parameters.AddWithValue("q21", (object?)mapped.UrineKetonesPresent ?? DBNull.Value);
                            c.Parameters.AddWithValue("ketVal", (object?)mapped.UrineKetonesValue ?? DBNull.Value);
                            c.Parameters.Add(new NpgsqlParameter("ketDate", NpgsqlDbType.Date) { Value = mapped.UrineKetonesDate.HasValue ? mapped.UrineKetonesDate.Value : DBNull.Value });
                            c.Parameters.AddWithValue("q22", (object?)mapped.UrineProteinPresent ?? DBNull.Value);
                            c.Parameters.AddWithValue("protVal", (object?)mapped.UrineProteinValue ?? DBNull.Value);
                            c.Parameters.Add(new NpgsqlParameter("protDate", NpgsqlDbType.Date) { Value = mapped.UrineProteinDate.HasValue ? mapped.UrineProteinDate.Value : DBNull.Value });
                            c.Parameters.AddWithValue("riskBand", mapped.RiskBand);
                            c.Parameters.AddWithValue("cvdCode", (object?)mapped.CvdRiskLevelCode ?? DBNull.Value);
                            c.Parameters.Add(new NpgsqlParameter("scorePct", NpgsqlDbType.Numeric) { Value = mapped.CalculatedRiskScorePercent.HasValue ? mapped.CalculatedRiskScorePercent.Value : DBNull.Value });
                            c.Parameters.AddWithValue("cat", cat);
                            c.Parameters.AddWithValue("uat", uat);
                            c.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            c.Parameters.AddWithValue("tid", v2TenantId);
                            c.Parameters.AddWithValue("cid", v2ClinicId);
                            return c;
                        }));
                    }
                }

                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "NcdRiskAssessment", v2Pids, candidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id",
                               "EatsProcessedFoodWeekly","ThreeServingsVegetablesDaily","TwoToThreeServingsFruitDaily","PhysicalActivityAtLeast150MinsWeekly",
                               "DiagnosedDiabetes","HasPolyphagia","HasPolydipsia","HasPolyuria","DiabetesMedicationStatus",
                               "HasRaisedBloodGlucose","FastingBloodSugarMgDl","FastingBloodSugarMmolL","FastingBloodSugarDate",
                               "HasChestPain","PainInCenterOfChestOrLeftArm","PainWhenWalkingUphill","SlowsDownWhenPainOccurs",
                               "PainRelievedWithin10Mins","PainRelievedByNitrates","PainRelievedWithin10MinsOrNitrates",
                               "SevereChestPainOver30Mins","TransientNeurologicalDeficits",
                               "HasRaisedBloodLipids","TotalCholesterolMgDl","TotalCholesterolDate",
                               "HasHistoryAnginaHeartAttack","HasHistoryStrokeOrTia",
                               "UrineKetonesPresent","UrineKetonesValue","UrineKetonesDate",
                               "UrineProteinPresent","UrineProteinValue","UrineProteinDate",
                               "RiskBand","CvdRiskLevelCode","CalculatedRiskScorePercent"
                        FROM public."NcdRiskAssessments"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => BuildClinicNcdCanonicalMap(new MappedClinicNcdFields(
                            EatsProcessedFoodWeekly: GetBoolNullable(r, 1),
                            ThreeServingsVegetablesDaily: GetBoolNullable(r, 2),
                            TwoToThreeServingsFruitDaily: GetBoolNullable(r, 3),
                            PhysicalActivityAtLeast150MinsWeekly: GetBoolNullable(r, 4),
                            DiagnosedDiabetes: GetStr(r, 5),
                            HasPolyphagia: GetBoolNullable(r, 6),
                            HasPolydipsia: GetBoolNullable(r, 7),
                            HasPolyuria: GetBoolNullable(r, 8),
                            DiabetesMedicationStatus: GetStr(r, 9),
                            HasRaisedBloodGlucose: GetBoolNullable(r, 10),
                            FastingBloodSugarMgDl: GetDecNullable(r, 11),
                            FastingBloodSugarMmolL: GetDecNullable(r, 12),
                            FastingBloodSugarDate: GetSafeDateOnly(r, 13),
                            HasChestPain: GetBoolNullable(r, 14),
                            PainInCenterOfChestOrLeftArm: GetBoolNullable(r, 15),
                            PainWhenWalkingUphill: GetBoolNullable(r, 16),
                            SlowsDownWhenPainOccurs: GetBoolNullable(r, 17),
                            PainRelievedWithin10Mins: GetBoolNullable(r, 18),
                            PainRelievedByNitrates: GetBoolNullable(r, 19),
                            PainRelievedWithin10MinsOrNitrates: GetBoolNullable(r, 20),
                            SevereChestPainOver30Mins: GetBoolNullable(r, 21),
                            TransientNeurologicalDeficits: GetBoolNullable(r, 22),
                            HasRaisedBloodLipids: GetBoolNullable(r, 23),
                            TotalCholesterolMgDl: GetDecNullable(r, 24),
                            TotalCholesterolDate: GetSafeDateOnly(r, 25),
                            HasHistoryAnginaHeartAttack: GetBoolNullable(r, 26),
                            HasHistoryStrokeOrTia: GetBoolNullable(r, 27),
                            UrineKetonesPresent: GetBoolNullable(r, 28),
                            UrineKetonesValue: GetStr(r, 29),
                            UrineKetonesDate: GetSafeDateOnly(r, 30),
                            UrineProteinPresent: GetBoolNullable(r, 31),
                            UrineProteinValue: GetStr(r, 32),
                            UrineProteinDate: GetSafeDateOnly(r, 33),
                            RiskBand: GetStr(r, 34) ?? "BandA",
                            CvdRiskLevelCode: GetStr(r, 35),
                            CalculatedRiskScorePercent: GetDecNullable(r, 36))), ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct);
            }
        }
    }

    // -------------------------------------------------------------------------
    // Step 6: Visit Spine (Appointments -> Historical QueueItems -> Consultations -> PatientVitals)
    // -------------------------------------------------------------------------
    private async Task<(Dictionary<int, Guid> ApptToQueue, Dictionary<int, Guid> ConsultToQueue)> SyncVisitSpineAsync(
        NpgsqlConnection v1,
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        List<int> cohortUserIds,
        Dictionary<int, string> patientNames,
        Dictionary<int, string> systems,
        Dictionary<int, ClinicianSnapshot> clinicians,
        bool isDryRun,
        bool forceV1OnConflict,
        SyncRunSummary summary,
        CancellationToken ct,
        string? targetEntityTypeFilter = null,
        string? targetV1IdFilter = null)
    {
        var v1ClinicId = binding.V1ClinicId!.Value;
        var v2ClinicId = binding.V2ClinicId!.Value;
        var v2TenantId = binding.V2TenantId!;
        var hasConsultPortalAttestedAt = await ColumnExistsAsync(v2, "Consultations", "PortalAttestedAt", ct);
        var hasConsultPatientDocSyncedAt = await ColumnExistsAsync(v2, "Consultations", "PatientDocumentSyncedAt", ct);
        var consultPortalAttestResetSql = string.Concat(
            hasConsultPortalAttestedAt ? "\"PortalAttestedAt\"=NULL," : string.Empty,
            hasConsultPatientDocSyncedAt ? "\"PatientDocumentSyncedAt\"=NULL," : string.Empty);
        var apptToQueue = new Dictionary<int, Guid>();
        var consultToQueue = new Dictionary<int, Guid>();

        bool RunSection(string et) => targetEntityTypeFilter is null || string.Equals(targetEntityTypeFilter, et, StringComparison.OrdinalIgnoreCase);

        var queueCounter = summary.For("QueueItem");

        await foreach (var chunk in EnumerateBatchesAsync(cohortUserIds, ct))
        {
            var ids = chunk.ToArray();
            var v2Pids = ids.Select(uid => DeterministicUuid.ClinicPatientId(v2ClinicId, uid)).ToArray();

            // 6a. Appointments + Historical QueueItems (IsDirectVisit=true, carrying ChiefComplaint!)
            const string apptSql = """
                SELECT a.id, ar."userId", a.subject, a.complaint, a."createdAt", a."updatedAt", a."caseNumber",
                       aa.date, aa."timeStart", aa."maxDuration", aa.status, aa."systemId", aa."isWalkIn",
                       aa."completedAt", aa."receivedAt", aa."meetingUrl",
                       EXISTS (SELECT 1 FROM public."ConsultationTicket" t WHERE t."appointmentId" = a.id AND t."isActive" = true) AS has_consult,
                       am.name AS mode_name,
                       atp.name AS type_name,
                       svc.name AS service_name,
                       aa."aiSymptomAnalysis", aa."rejectedReason", aa."rescheduledReason", aa."dropReason",
                       COALESCE(
                           aa."preferredAppointee",
                           (SELECT ar2."routedTo" FROM public."AppointmentRouting" ar2
                            WHERE ar2."appointmentId" = a.id AND ar2.status = 'ACCEPTED' AND ar2."routedTo" IS NOT NULL
                            ORDER BY ar2.id DESC LIMIT 1),
                           (SELECT at2."healthcareProviderId" FROM public."AppointmentTag" at2
                            WHERE at2."appointmentId" = a.id AND at2."healthcareProviderId" IS NOT NULL
                            ORDER BY at2.id DESC LIMIT 1),
                           (SELECT thp."hpId" FROM public."ConsultationTicket" ct_hp
                            JOIN public."ConsultationTicketHP" thp ON thp."consultationTicketId" = ct_hp.id
                            WHERE ct_hp."appointmentId" = a.id AND ct_hp."isActive" = true AND thp."hpId" IS NOT NULL
                            ORDER BY ct_hp.id ASC, thp.id ASC LIMIT 1)
                       ) AS resolved_hp_id,
                       (SELECT string_agg(concat_ws(' / ', NULLIF(trim(ar3.amendment), ''), NULLIF(trim(ar3."returnReason"), '')), ' | ' ORDER BY ar3.id ASC)
                        FROM public."AppointmentRouting" ar3
                        WHERE ar3."appointmentId" = a.id
                          AND (NULLIF(trim(ar3.amendment), '') IS NOT NULL OR NULLIF(trim(ar3."returnReason"), '') IS NOT NULL)) AS routing_notes
                FROM public."Appointment" a
                JOIN public."AppointmentRequester" ar ON ar."appointmentId" = a.id
                LEFT JOIN public."AppointmentAttribute" aa ON aa."appointmentId" = a.id
                LEFT JOIN public."AppointmentMode" am ON am.id = aa."modeId"
                LEFT JOIN public."AppointmentType" atp ON atp.id = aa."typeId"
                LEFT JOIN public."Service" svc ON svc.id = aa."serviceId"
                WHERE a."clinicId" = @cid AND a."deletedAt" IS NULL AND ar."userId" = ANY(@ids)
                ORDER BY a.id ASC
                """;

            var queueLedger = new List<(string, Guid, string, string)>();
            var apptMeta = new Dictionary<int, (int UserId, DateTimeOffset ScheduledAt, string? Complaint, string? RosCat, bool IsWalkIn)>();
            var apptCandidates = new List<ChildSyncCandidate>();
            var pendingApptQueues = new List<(int ApptId, Guid QueueId, DateOnly QueueDate, Guid PatientId, string PatientName, Guid ApptV2Id, string Status, DateTimeOffset CheckIn, DateTimeOffset Completed, string? ChiefComplaint, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt)>();
            var queueBatch = new NpgsqlBatch(v2);
            var apptActiveForShield = new HashSet<string>(StringComparer.Ordinal);

            await using (var cmd = new NpgsqlCommand(apptSql, v1))
            {
                cmd.Parameters.AddWithValue("cid", v1ClinicId);
                cmd.Parameters.AddWithValue("ids", ids);
                await using (var r = await cmd.ExecuteReaderAsync(ct))
                {
                    while (await r.ReadAsync(ct))
                    {
                        var apptId = r.GetInt32(0);
                        var v1IdStr = apptId.ToString(CultureInfo.InvariantCulture);
                        apptActiveForShield.Add(v1IdStr);
                        var uid = r.GetInt32(1);
                        var v2ApptId = DeterministicUuid.SharedAppointmentId(v2ClinicId, apptId);
                        var v2QueueId = DeterministicUuid.SharedQueueItemForAppointmentId(v2ClinicId, apptId);
                        var v2PatientId = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                        var pname = patientNames.TryGetValue(uid, out var n) ? n : "Patient";

                        var subject = SyncTransforms.Clean(GetStr(r, 2), 250);
                        var complaintFull = SyncTransforms.Clean(GetStr(r, 3), 2000);
                        var complaint = SyncTransforms.Clean(complaintFull, 250);
                        var createdAt = GetUtc(r, 4) ?? DateTimeOffset.UtcNow;
                        var updatedAt = GetUtc(r, 5) ?? createdAt;
                        var caseNumber = SyncTransforms.Clean(GetStr(r, 6));
                        DateOnly? apptDate = r.IsDBNull(7) ? null : r.GetFieldValue<DateOnly>(7);
                        var timeStart = GetStr(r, 8);
                        var duration = r.IsDBNull(9) ? 15 : Math.Clamp(r.GetInt32(9), 5, 240);
                        var v1Status = GetStr(r, 10);
                        var sysId = r.IsDBNull(11) ? (int?)null : r.GetInt32(11);
                        var isWalkIn = !r.IsDBNull(12) && r.GetBoolean(12);
                        var completedAt = GetUtc(r, 13);
                        var receivedAt = GetUtc(r, 14);
                        var meetingUrl = SyncTransforms.Clean(GetStr(r, 15));
                        var hasConsult = r.GetBoolean(16);
                        var modeName = SyncTransforms.Clean(GetStr(r, 17));
                        var typeName = SyncTransforms.Clean(GetStr(r, 18));
                        var serviceName = SyncTransforms.Clean(GetStr(r, 19), 255);
                        var aiSymptom = SyncTransforms.Clean(GetStr(r, 20));
                        var rejectedReason = SyncTransforms.Clean(GetStr(r, 21));
                        var rescheduledReason = SyncTransforms.Clean(GetStr(r, 22));
                        var dropReason = SyncTransforms.Clean(GetStr(r, 23));
                        var resolvedHpId = r.IsDBNull(24) ? (int?)null : r.GetInt32(24);
                        var routingNotes = SyncTransforms.Clean(GetStr(r, 25));

                        var noteParts = new List<string>();
                        if (caseNumber is not null) noteParts.Add($"Legacy Case #: {caseNumber}");
                        if (typeName is not null) noteParts.Add($"Type: {typeName}");
                        if (complaintFull is not null && complaintFull.Length > 250) noteParts.Add(complaintFull);
                        if (aiSymptom is not null) noteParts.Add($"AI Symptom Analysis: {aiSymptom}");
                        if (rejectedReason is not null) noteParts.Add($"Rejected/Cancelled Reason: {rejectedReason}");
                        if (rescheduledReason is not null) noteParts.Add($"Rescheduled Reason: {rescheduledReason}");
                        if (dropReason is not null) noteParts.Add($"Drop Reason: {dropReason}");
                        if (routingNotes is not null) noteParts.Add($"Routing Notes: {routingNotes}");
                        var apptNotes = noteParts.Count > 0 ? string.Join("\n", noteParts) : null;

                        var scheduledAt = CombineManilaDateTime(apptDate, timeStart, createdAt);
                        var queueDate = apptDate ?? DateOnly.FromDateTime(scheduledAt.ToOffset(ManilaOffset).DateTime);
                        var rosCat = sysId.HasValue && systems.TryGetValue(sysId.Value, out var sName)
                            ? SyncTransforms.MapRosCategory(sName) : null;

                        var v2Status = SyncTransforms.MapClinicAppointmentStatus(v1Status);
                        var serviceType = serviceName ?? subject;
                        var reason = complaint ?? subject;
                        var apptType = SyncTransforms.MapClinicAppointmentType(modeName, meetingUrl);

                        Guid? doctorId = resolvedHpId.HasValue
                            ? DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"v1_hp:{resolvedHpId.Value}")
                            : null;
                        string? doctorName = resolvedHpId.HasValue
                            ? (clinicians.TryGetValue(resolvedHpId.Value, out var docSnap) ? docSnap.Name : "Clinic Physician")
                            : null;

                        apptToQueue[apptId] = v2QueueId;
                        apptMeta[apptId] = (uid, scheduledAt, complaint, rosCat, isWalkIn);

                        if (!RunSection("Appointment")) continue;

                        var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["scheduledAt"] = scheduledAt.UtcDateTime.ToString("O", CultureInfo.InvariantCulture),
                            ["status"] = v2Status,
                            ["serviceType"] = serviceType,
                            ["reason"] = reason,
                            ["notes"] = apptNotes,
                            ["appointmentType"] = apptType,
                            ["doctorId"] = doctorId?.ToString("D"),
                            ["doctorName"] = doctorName
                        };

                        apptCandidates.Add(new ChildSyncCandidate(v1IdStr, v2ApptId, null, canonical, targetId =>
                        {
                            var aCmd = new NpgsqlBatchCommand("""
                                INSERT INTO public."Appointments" (
                                    "Id","PatientId","PatientName","DoctorId","DoctorName","ScheduledAt","DurationMinutes","EndTimeUtc",
                                    "Status","VisitWorkflowMode","ServiceType","Reason","Notes",
                                    "ShareFieldsJson","AttachedFileIdsJson","SharedScopes","SharedItemsJson",
                                    "Reminder24hSent","Reminder2hSent","AppointmentType","PaymentPolicy","PaymentStatus",
                                    "IsEmergencyOverride","CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,@pname,@did,@dname,@sched,@dur,@endUtc,
                                    @status,'Regular',@svc,@reason,@notes,
                                    '[]','[]','None','[]',
                                    false,false,@atype,'Postpaid','Pending',
                                    false,@cat,@actor,@uat,@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "DoctorId"=EXCLUDED."DoctorId","DoctorName"=EXCLUDED."DoctorName",
                                    "ScheduledAt"=EXCLUDED."ScheduledAt","Status"=EXCLUDED."Status",
                                    "ServiceType"=EXCLUDED."ServiceType","AppointmentType"=EXCLUDED."AppointmentType",
                                    "PaymentPolicy"='Postpaid',"PaymentStatus"='Pending',
                                    "Reason"=EXCLUDED."Reason","Notes"=EXCLUDED."Notes","UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            aCmd.Parameters.AddWithValue("id", targetId);
                            aCmd.Parameters.AddWithValue("pid", v2PatientId);
                            aCmd.Parameters.AddWithValue("pname", pname);
                            aCmd.Parameters.AddWithValue("did", (object?)doctorId ?? DBNull.Value);
                            aCmd.Parameters.AddWithValue("dname", (object?)doctorName ?? DBNull.Value);
                            aCmd.Parameters.AddWithValue("sched", scheduledAt);
                            aCmd.Parameters.AddWithValue("dur", duration);
                            aCmd.Parameters.AddWithValue("endUtc", scheduledAt.AddMinutes(duration));
                            aCmd.Parameters.AddWithValue("status", v2Status);
                            aCmd.Parameters.AddWithValue("svc", (object?)serviceType ?? DBNull.Value);
                            aCmd.Parameters.AddWithValue("reason", (object?)reason ?? DBNull.Value);
                            aCmd.Parameters.AddWithValue("notes", (object?)apptNotes ?? DBNull.Value);
                            aCmd.Parameters.AddWithValue("atype", apptType);
                            aCmd.Parameters.AddWithValue("cat", createdAt);
                            aCmd.Parameters.AddWithValue("uat", updatedAt);
                            aCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            aCmd.Parameters.AddWithValue("tid", v2TenantId);
                            aCmd.Parameters.AddWithValue("cid", v2ClinicId);
                            return aCmd;
                        }));

                        if (!isDryRun && (targetV1IdFilter is null || string.Equals(targetV1IdFilter, v1IdStr, StringComparison.Ordinal)))
                        {
                            pendingApptQueues.Add((
                                apptId,
                                v2QueueId,
                                queueDate,
                                v2PatientId,
                                pname,
                                v2ApptId,
                                SyncTransforms.MapHistoricalQueueStatus(v1Status, hasConsult),
                                receivedAt ?? scheduledAt,
                                completedAt ?? scheduledAt,
                                SyncTransforms.Clean(complaint ?? subject, 255),
                                createdAt,
                                updatedAt));
                        }
                    }
                }
            }

            if (RunSection("Appointment") && !isDryRun && pendingApptQueues.Count > 0)
            {
                var existingApptQueues = new Dictionary<Guid, (string? ChiefComplaint, string Status, DateTimeOffset? CompletedTime, bool IsDeleted)>();
                await using (var qExistingCmd = new NpgsqlCommand("""
                    SELECT "Id", "ChiefComplaint", "Status", "CompletedTime", "IsDeleted"
                    FROM public."QueueItems"
                    WHERE "Id" = ANY(@qids)
                    """, v2))
                {
                    qExistingCmd.Parameters.AddWithValue("qids", pendingApptQueues.Select(x => x.QueueId).Distinct().ToArray());
                    await using var qr = await qExistingCmd.ExecuteReaderAsync(ct);
                    while (await qr.ReadAsync(ct))
                    {
                        existingApptQueues[qr.GetGuid(0)] = (GetStr(qr, 1), qr.GetString(2), GetUtc(qr, 3), qr.GetBoolean(4));
                    }
                }

                foreach (var q in pendingApptQueues)
                {
                    var isExisting = existingApptQueues.TryGetValue(q.QueueId, out var eq);
                    if (isExisting &&
                        !eq.IsDeleted &&
                        string.Equals(eq.ChiefComplaint, q.ChiefComplaint, StringComparison.Ordinal) &&
                        string.Equals(eq.Status, q.Status, StringComparison.Ordinal) &&
                        eq.CompletedTime.HasValue &&
                        Math.Abs((eq.CompletedTime.Value.UtcDateTime - q.Completed.UtcDateTime).TotalMilliseconds) < 1.0)
                    {
                        queueCounter.Unchanged++;
                        continue;
                    }

                    var qCmd = new NpgsqlBatchCommand("""
                        INSERT INTO public."QueueItems" (
                            "Id","QueueNumber","SequenceNumber","QueueDate","PatientId","PatientName",
                            "AppointmentId","Priority","Status","VisitWorkflowMode","CheckInTime","CompletedTime",
                            "ChiefComplaint","VisitType","IsDirectVisit",
                            "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                        ) VALUES (
                            @qid,@qnum,@seq,@qdate,@pid,@pname,
                            @aid,'Routine',@qstat,'Regular',@chk,@comp,
                            @cc,'Consultation',true,
                            @cat,@actor,@uat,@actor,false,@tid,@cid
                        ) ON CONFLICT ("Id") DO UPDATE SET
                            "ChiefComplaint"=EXCLUDED."ChiefComplaint","Status"=EXCLUDED."Status",
                            "CompletedTime"=EXCLUDED."CompletedTime","IsDeleted"=false,"UpdatedAt"=now(),"UpdatedBy"=@actor
                        """);
                    qCmd.Parameters.AddWithValue("qid", q.QueueId);
                    qCmd.Parameters.AddWithValue("qnum", SyncTransforms.CleanRequired($"V1-{q.ApptId}", "V1-0", 20));
                    qCmd.Parameters.AddWithValue("seq", q.ApptId);
                    qCmd.Parameters.Add(new NpgsqlParameter("qdate", NpgsqlDbType.Date) { Value = q.QueueDate });
                    qCmd.Parameters.AddWithValue("pid", q.PatientId);
                    qCmd.Parameters.AddWithValue("pname", q.PatientName);
                    qCmd.Parameters.AddWithValue("aid", q.ApptV2Id);
                    qCmd.Parameters.AddWithValue("qstat", q.Status);
                    qCmd.Parameters.AddWithValue("chk", q.CheckIn);
                    qCmd.Parameters.AddWithValue("comp", q.Completed);
                    qCmd.Parameters.AddWithValue("cc", (object?)q.ChiefComplaint ?? DBNull.Value);
                    qCmd.Parameters.AddWithValue("cat", q.CreatedAt);
                    qCmd.Parameters.AddWithValue("uat", q.UpdatedAt);
                    qCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                    qCmd.Parameters.AddWithValue("tid", v2TenantId);
                    qCmd.Parameters.AddWithValue("cid", v2ClinicId);
                    queueBatch.BatchCommands.Add(qCmd);

                    if (isExisting) queueCounter.Updated++;
                    else queueCounter.Created++;
                    queueLedger.Add(($"appt:{q.ApptId}", q.QueueId, "queue", "queue"));
                }
            }

            if (RunSection("Appointment"))
            {
                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "Appointment", v2Pids, apptCandidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","ScheduledAt","Status","ServiceType","Reason","Notes","AppointmentType","DoctorId","DoctorName"
                        FROM public."Appointments"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["scheduledAt"] = (GetUtc(r, 1) ?? DateTimeOffset.MinValue).UtcDateTime.ToString("O", CultureInfo.InvariantCulture),
                            ["status"] = GetStr(r, 2),
                            ["serviceType"] = GetStr(r, 3),
                            ["reason"] = GetStr(r, 4),
                            ["notes"] = GetStr(r, 5),
                            ["appointmentType"] = GetStr(r, 6),
                            ["doctorId"] = r.IsDBNull(7) ? null : r.GetGuid(7).ToString("D"),
                            ["doctorName"] = GetStr(r, 8)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct, apptActiveForShield);

                if (!isDryRun && queueBatch.BatchCommands.Count > 0)
                {
                    await queueBatch.ExecuteNonQueryAsync(ct);
                    await _ledger.UpsertIdMapAndHashBatchAsync(binding.Id, "QueueItem", queueLedger, ct);
                }
            }

            // 6b. Consultations (with SOAP from ConsultationNote, RosCategory from System, IsWalkedIn, PhilHealth metadata, DB-backed QueueItemId safety)
            const string consultSql = """
                SELECT t.id, COALESCE(cp."patientId", ar."userId") AS resolved_uid, t."appointmentId", t."systemId", t.subject,
                       t."createdAt", t."updatedAt", t."caseNumber",
                       t."konsultaAtc", t."konsultaAtcCode", t."konsultaHciCaseNo", t."soapTransNo",
                       t."konsultaIsWalkedIn", t."isPhilHealthKonsulta",
                       cta.status AS ticket_status,
                       (SELECT thp."hpId" FROM public."ConsultationTicketHP" thp WHERE thp."consultationTicketId" = t.id ORDER BY thp.id ASC LIMIT 1) AS hp_id,
                       (SELECT string_agg(cn.content, E'\n\n' ORDER BY cn.id) FROM public."ConsultationNote" cn WHERE cn."consultationTicketId" = t.id AND lower(cn.section) IN ('subjective','s','chief_complaint','history')) AS subj,
                       (SELECT string_agg(cn.content, E'\n\n' ORDER BY cn.id) FROM public."ConsultationNote" cn WHERE cn."consultationTicketId" = t.id AND lower(cn.section) IN ('objective','o','physical_exam','pe')) AS obj,
                       (SELECT string_agg(cn.content, E'\n\n' ORDER BY cn.id) FROM public."ConsultationNote" cn WHERE cn."consultationTicketId" = t.id AND lower(cn.section) IN ('assessment','a','diagnosis','impression')) AS assess,
                       (SELECT string_agg(cn.content, E'\n\n' ORDER BY cn.id) FROM public."ConsultationNote" cn WHERE cn."consultationTicketId" = t.id AND lower(cn.section) IN ('plan','p','management','treatment','notes')) AS plan_txt,
                       (SELECT string_agg(cn.section || ': ' || cn.content, E'\n\n' ORDER BY cn.id) FROM public."ConsultationNote" cn WHERE cn."consultationTicketId" = t.id AND lower(cn.section) NOT IN ('subjective','s','chief_complaint','history','objective','o','physical_exam','pe','assessment','a','diagnosis','impression','plan','p','management','treatment','notes')) AS other_notes,
                       t."konsultaCoPay", t."konsultaAdvice"::text, t."konsultaRecommendedDiagnosticOptions"::text, t."ekasAuthorizationCode",
                       (SELECT string_agg(kmc.code, ',' ORDER BY kmc."sortOrder" ASC, cm.id ASC)
                        FROM public."ConsultationManagement" cm
                        JOIN public."KonsultaManagementCode" kmc ON kmc.id = cm."managementCodeId"
                        WHERE cm."consultationTicketId" = t.id) AS ph_mgmt_codes
                FROM public."ConsultationTicket" t
                LEFT JOIN public."ClinicPatient" cp ON cp.id = t."clinicPatientId"
                LEFT JOIN public."AppointmentRequester" ar ON ar."appointmentId" = t."appointmentId"
                LEFT JOIN public."ConsultationTicketAttribute" cta ON cta."consultationTicketId" = t.id
                WHERE t."clinicId" = @cid AND t."isActive" = true AND COALESCE(cp."patientId", ar."userId") = ANY(@ids)
                ORDER BY t.id ASC
                """;

            var rawConsultRows = new List<(
                int TicketId, int Uid, int? ApptId, int? SysId, string? Subject,
                DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt, string? CaseNumber,
                string? Atc, string? AtcCode, string? HciCaseNo, string? SoapNo,
                bool IsWalkIn, bool IsYakap, string? TicketStatus, int? HpId,
                string Subj, string Obj, string Assess, string PlanTxt,
                decimal? CoPay, string? HomeInst, string? DiagOpts, string? EkasAuth, string? MgmtCodes)>();

            await using (var cmd = new NpgsqlCommand(consultSql, v1))
            {
                cmd.Parameters.AddWithValue("cid", v1ClinicId);
                cmd.Parameters.AddWithValue("ids", ids);
                await using var r = await cmd.ExecuteReaderAsync(ct);
                while (await r.ReadAsync(ct))
                {
                    var ticketId = r.GetInt32(0);
                    var uid = r.GetInt32(1);
                    var apptId = r.IsDBNull(2) ? (int?)null : r.GetInt32(2);
                    var sysId = r.IsDBNull(3) ? (int?)null : r.GetInt32(3);
                    var subject = SyncTransforms.Clean(GetStr(r, 4));
                    var createdAt = GetUtc(r, 5) ?? DateTimeOffset.UtcNow;
                    var updatedAt = GetUtc(r, 6) ?? createdAt;
                    var isWalkIn = (!r.IsDBNull(12) && r.GetBoolean(12)) ||
                                   (apptId.HasValue && apptMeta.TryGetValue(apptId.Value, out var am2) && am2.IsWalkIn);
                    var isYakap = !r.IsDBNull(13) && r.GetBoolean(13);
                    var hpId = r.IsDBNull(15) ? (int?)null : r.GetInt32(15);
                    var subj = SyncTransforms.Clean(GetStr(r, 16)) ?? subject ?? string.Empty;
                    var obj = SyncTransforms.Clean(GetStr(r, 17)) ?? string.Empty;
                    var assess = SyncTransforms.Clean(GetStr(r, 18)) ?? string.Empty;
                    var planTxt = string.Join("\n\n", new[] { SyncTransforms.Clean(GetStr(r, 19)), SyncTransforms.Clean(GetStr(r, 20)) }.Where(x => x is not null));
                    var coPay = r.IsDBNull(21) ? (decimal?)null : r.GetDecimal(21);
                    var homeInst = SyncTransforms.ExtractKonsultaAdviceText(GetStr(r, 22));
                    var diagOpts = SyncTransforms.ExtractDiagnosticServicesOptionCode(GetStr(r, 23));
                    var ekasAuth = SyncTransforms.Clean(GetStr(r, 24), 500);
                    var mgmtCodes = SyncTransforms.Clean(GetStr(r, 25));

                    rawConsultRows.Add((
                        ticketId, uid, apptId, sysId, subject,
                        createdAt, updatedAt, GetStr(r, 7),
                        GetStr(r, 8), GetStr(r, 9), GetStr(r, 10), GetStr(r, 11),
                        isWalkIn, isYakap, GetStr(r, 14), hpId,
                        subj, obj, assess, planTxt,
                        coPay, homeInst, diagOpts, ekasAuth, mgmtCodes));
                }
            }

            // DB-backed QueueItemId & AppointmentId lookup across runs (IX_Consultations_QueueItemId is UNIQUE)
            var candidateConsultQueueIds = new HashSet<Guid>();
            var candidateConsultIds = new List<Guid>(rawConsultRows.Count);
            var candidateApptIds = new HashSet<Guid>();
            foreach (var row in rawConsultRows)
            {
                candidateConsultIds.Add(DeterministicUuid.SharedConsultationId(v2ClinicId, row.TicketId));
                candidateConsultQueueIds.Add(DeterministicUuid.SharedQueueItemForConsultationId(v2ClinicId, row.TicketId));
                if (row.ApptId.HasValue)
                {
                    candidateConsultQueueIds.Add(DeterministicUuid.SharedQueueItemForAppointmentId(v2ClinicId, row.ApptId.Value));
                    candidateApptIds.Add(DeterministicUuid.SharedAppointmentId(v2ClinicId, row.ApptId.Value));
                }
            }

            var dbConsultQueueOwner = new Dictionary<Guid, Guid>();
            var dbExistingConsultQueue = new Dictionary<Guid, Guid>();
            if (candidateConsultQueueIds.Count > 0)
            {
                await using var qLookup = new NpgsqlCommand("""
                    SELECT "Id", "QueueItemId"
                    FROM public."Consultations"
                    WHERE "QueueItemId" = ANY(@qids) OR "Id" = ANY(@cids)
                    """, v2);
                qLookup.Parameters.AddWithValue("qids", candidateConsultQueueIds.ToArray());
                qLookup.Parameters.AddWithValue("cids", candidateConsultIds.ToArray());
                await using var qr = await qLookup.ExecuteReaderAsync(ct);
                while (await qr.ReadAsync(ct))
                {
                    var cidVal = qr.GetGuid(0);
                    if (!qr.IsDBNull(1))
                    {
                        var qidVal = qr.GetGuid(1);
                        dbConsultQueueOwner[qidVal] = cidVal;
                        dbExistingConsultQueue[cidVal] = qidVal;
                    }
                }
            }

            var existingV2Appts = new HashSet<Guid>();
            if (candidateApptIds.Count > 0)
            {
                await using var aLookup = new NpgsqlCommand("""
                    SELECT "Id" FROM public."Appointments" WHERE "Id" = ANY(@aids) AND "IsDeleted" = false
                    """, v2);
                aLookup.Parameters.AddWithValue("aids", candidateApptIds.ToArray());
                await using var ar = await aLookup.ExecuteReaderAsync(ct);
                while (await ar.ReadAsync(ct)) existingV2Appts.Add(ar.GetGuid(0));
            }

            var existingV2QueueItems = new HashSet<Guid>();
            if (candidateConsultQueueIds.Count > 0)
            {
                await using var qiLookup = new NpgsqlCommand("""
                    SELECT "Id" FROM public."QueueItems" WHERE "Id" = ANY(@qids)
                    """, v2);
                qiLookup.Parameters.AddWithValue("qids", candidateConsultQueueIds.ToArray());
                await using var qir = await qiLookup.ExecuteReaderAsync(ct);
                while (await qir.ReadAsync(ct)) existingV2QueueItems.Add(qir.GetGuid(0));
            }

            var usedQueueIds = new HashSet<Guid>(dbConsultQueueOwner.Keys);
            var consultPatientMap = new Dictionary<int, (Guid ConsultId, Guid? QueueId, string? RosCat)>();
            var consultCandidates = new List<ChildSyncCandidate>();
            var dedicatedQueueBatch = new NpgsqlBatch(v2);
            var dedicatedQueueLedger = new List<(string, Guid, string, string)>();
            var consultActiveForShield = new HashSet<string>(StringComparer.Ordinal);

            foreach (var row in rawConsultRows)
            {
                var v1IdStr = row.TicketId.ToString(CultureInfo.InvariantCulture);
                consultActiveForShield.Add(v1IdStr);
                var v2ConsultId = DeterministicUuid.SharedConsultationId(v2ClinicId, row.TicketId);
                var v2PatientId = DeterministicUuid.ClinicPatientId(v2ClinicId, row.Uid);
                var pname = patientNames.TryGetValue(row.Uid, out var n) ? n : "Patient";

                Guid? v2ApptId = null;
                if (row.ApptId.HasValue)
                {
                    var detApptId = DeterministicUuid.SharedAppointmentId(v2ClinicId, row.ApptId.Value);
                    if (apptToQueue.ContainsKey(row.ApptId.Value) || existingV2Appts.Contains(detApptId))
                    {
                        v2ApptId = detApptId;
                    }
                }

                Guid v2QueueId;
                bool needDedicatedQueueItem = false;
                if (dbExistingConsultQueue.TryGetValue(v2ConsultId, out var existingOwnQueue))
                {
                    v2QueueId = existingOwnQueue;
                }
                else if (row.ApptId.HasValue)
                {
                    var candidateSharedQ = apptToQueue.TryGetValue(row.ApptId.Value, out var qFromAppt)
                        ? qFromAppt
                        : DeterministicUuid.SharedQueueItemForAppointmentId(v2ClinicId, row.ApptId.Value);

                    var sharedQAvailableInV2 = apptToQueue.ContainsKey(row.ApptId.Value) || existingV2QueueItems.Contains(candidateSharedQ);
                    if (sharedQAvailableInV2 &&
                        (!dbConsultQueueOwner.TryGetValue(candidateSharedQ, out var qOwner) || qOwner == v2ConsultId) &&
                        usedQueueIds.Add(candidateSharedQ))
                    {
                        v2QueueId = candidateSharedQ;
                        dbConsultQueueOwner[v2QueueId] = v2ConsultId;
                    }
                    else
                    {
                        v2QueueId = DeterministicUuid.SharedQueueItemForConsultationId(v2ClinicId, row.TicketId);
                        usedQueueIds.Add(v2QueueId);
                        dbConsultQueueOwner[v2QueueId] = v2ConsultId;
                        needDedicatedQueueItem = !existingV2QueueItems.Contains(v2QueueId);
                    }
                }
                else
                {
                    v2QueueId = DeterministicUuid.SharedQueueItemForConsultationId(v2ClinicId, row.TicketId);
                    usedQueueIds.Add(v2QueueId);
                    dbConsultQueueOwner[v2QueueId] = v2ConsultId;
                    needDedicatedQueueItem = !existingV2QueueItems.Contains(v2QueueId);
                }

                consultToQueue[row.TicketId] = v2QueueId;

                string? rosCat = row.SysId.HasValue && systems.TryGetValue(row.SysId.Value, out var sName)
                    ? SyncTransforms.MapRosCategory(sName)
                    : (row.ApptId.HasValue && apptMeta.TryGetValue(row.ApptId.Value, out var am) ? am.RosCat : null);
                consultPatientMap[row.TicketId] = (v2ConsultId, v2QueueId, rosCat);

                if (!RunSection("Consultation")) continue;

                var doc = row.HpId.HasValue && clinicians.TryGetValue(row.HpId.Value, out var c)
                    ? c : new ClinicianSnapshot("Clinic Physician", null, null);
                var docId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"v1_hp:{row.HpId ?? 0}");
                var isSigned = string.Equals(row.TicketStatus, "RESOLVED", StringComparison.OrdinalIgnoreCase);
                var hasCoPayment = row.CoPay.HasValue && row.CoPay.Value > 0m;
                var workflowMode = row.IsYakap ? "YakapAvailment" : "Regular";
                var phCase = SyncTransforms.Clean(row.HciCaseNo, 50) ?? SyncTransforms.Clean(row.CaseNumber, 50);
                var soapNo = SyncTransforms.Clean(row.SoapNo, 50);
                var atc = SyncTransforms.Clean(row.AtcCode, 50) ?? SyncTransforms.Clean(row.Atc, 50);

                if (needDedicatedQueueItem && !isDryRun &&
                    (targetV1IdFilter is null || string.Equals(targetV1IdFilter, v1IdStr, StringComparison.Ordinal)))
                {
                    var qDate = DateOnly.FromDateTime(row.CreatedAt.ToOffset(ManilaOffset).DateTime);
                    var qCmd = new NpgsqlBatchCommand("""
                        INSERT INTO public."QueueItems" (
                            "Id","QueueNumber","SequenceNumber","QueueDate","PatientId","PatientName",
                            "AppointmentId","Priority","Status","VisitWorkflowMode","CheckInTime","CompletedTime",
                            "ChiefComplaint","VisitType","IsDirectVisit",
                            "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                        ) VALUES (
                            @qid,@qnum,@seq,@qdate,@pid,@pname,
                            @aid,'Routine','Completed','Regular',@chk,@chk,
                            @cc,'Consultation',true,
                            @cat,@actor,@uat,@actor,false,@tid,@cid
                        ) ON CONFLICT ("Id") DO NOTHING
                        """);
                    qCmd.Parameters.AddWithValue("qid", v2QueueId);
                    qCmd.Parameters.AddWithValue("qnum", SyncTransforms.CleanRequired($"V1-C{row.TicketId}", "V1-C0", 20));
                    qCmd.Parameters.AddWithValue("seq", row.TicketId);
                    qCmd.Parameters.Add(new NpgsqlParameter("qdate", NpgsqlDbType.Date) { Value = qDate });
                    qCmd.Parameters.AddWithValue("pid", v2PatientId);
                    qCmd.Parameters.AddWithValue("pname", pname);
                    qCmd.Parameters.AddWithValue("aid", (object?)v2ApptId ?? DBNull.Value);
                    qCmd.Parameters.AddWithValue("chk", row.CreatedAt);
                    qCmd.Parameters.AddWithValue("cc", (object?)SyncTransforms.Clean(row.Subject, 255) ?? DBNull.Value);
                    qCmd.Parameters.AddWithValue("cat", row.CreatedAt);
                    qCmd.Parameters.AddWithValue("uat", row.UpdatedAt);
                    qCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                    qCmd.Parameters.AddWithValue("tid", v2TenantId);
                    qCmd.Parameters.AddWithValue("cid", v2ClinicId);
                    dedicatedQueueBatch.BatchCommands.Add(qCmd);
                    queueCounter.Created++;
                    dedicatedQueueLedger.Add(($"consult:{row.TicketId}", v2QueueId, "queue", "queue"));
                }
                else if (!needDedicatedQueueItem &&
                         !isDryRun &&
                         v2QueueId == DeterministicUuid.SharedQueueItemForConsultationId(v2ClinicId, row.TicketId) &&
                         (targetV1IdFilter is null || string.Equals(targetV1IdFilter, v1IdStr, StringComparison.Ordinal)))
                {
                    queueCounter.Unchanged++;
                }

                var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                {
                    ["subjective"] = row.Subj,
                    ["objective"] = row.Obj,
                    ["assessment"] = row.Assess,
                    ["plan"] = row.PlanTxt,
                    ["rosCategory"] = rosCat,
                    ["isWalkedIn"] = row.IsWalkIn ? "true" : "false",
                    ["isSigned"] = isSigned ? "true" : "false",
                    ["hasCoPayment"] = hasCoPayment ? "true" : "false",
                    ["coPaymentAmount"] = row.CoPay?.ToString("0.00", CultureInfo.InvariantCulture),
                    ["homeInstructions"] = row.HomeInst,
                    ["diagnosticServicesOption"] = row.DiagOpts,
                    ["otherMedicalAdviceSpec"] = row.EkasAuth,
                    ["philHealthManagementCodes"] = row.MgmtCodes
                };

                consultCandidates.Add(new ChildSyncCandidate(v1IdStr, v2ConsultId, null, canonical, targetId =>
                {
                    var cCmd = new NpgsqlBatchCommand($"""
                        INSERT INTO public."Consultations" (
                            "Id","QueueItemId","AppointmentId","PatientId","PatientName",
                            "DoctorId","DoctorName","DoctorPrcLicense","DoctorPtr",
                            "EncounterDate","Subjective","Objective","Assessment","Plan",
                            "IsSigned","SignedAt","VisitWorkflowMode","IsYakapEligible",
                            "PhilHealthCaseNo","PhilHealthSoapTransNo","PhilHealthAtc","IsWalkedIn",
                            "ServiceDeliveryMethod","RxDispenseStatus","RxStage","RosCategory",
                            "HasCoPayment","CoPaymentAmount","HomeInstructions","DiagnosticServicesOption",
                            "OtherMedicalAdviceSpec","PhilHealthManagementCodes",
                            "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                        ) VALUES (
                            @id,@qid,@aid,@pid,@pname,
                            @did,@dname,@dprc,@dptr,
                            @edate,@subj,@obj,@assess,@plan,
                            @signed,@signedAt,@mode,@yakap,
                            @phCase,@soapNo,@atc,@walkIn,
                            'FacilityBased','Issued','Issued',@ros,
                            @hasCopay,@copayAmt,@homeInst,@diagOpt,
                            @otherAdvice,@mgmtCodes,
                            @cat,@actor,@uat,@actor,false,@tid,@cid
                        ) ON CONFLICT ("Id") DO UPDATE SET
                            "DoctorId"=EXCLUDED."DoctorId","DoctorName"=EXCLUDED."DoctorName",
                            "DoctorPrcLicense"=EXCLUDED."DoctorPrcLicense","DoctorPtr"=EXCLUDED."DoctorPtr",
                            "Subjective"=EXCLUDED."Subjective","Objective"=EXCLUDED."Objective",
                            "Assessment"=EXCLUDED."Assessment","Plan"=EXCLUDED."Plan",
                            "VisitWorkflowMode"=EXCLUDED."VisitWorkflowMode","IsYakapEligible"=EXCLUDED."IsYakapEligible",
                            "PhilHealthCaseNo"=EXCLUDED."PhilHealthCaseNo","PhilHealthSoapTransNo"=EXCLUDED."PhilHealthSoapTransNo",
                            "PhilHealthAtc"=EXCLUDED."PhilHealthAtc","ServiceDeliveryMethod"='FacilityBased',
                            "HasCoPayment"=EXCLUDED."HasCoPayment","CoPaymentAmount"=EXCLUDED."CoPaymentAmount",
                            "HomeInstructions"=EXCLUDED."HomeInstructions","DiagnosticServicesOption"=EXCLUDED."DiagnosticServicesOption",
                            "OtherMedicalAdviceSpec"=EXCLUDED."OtherMedicalAdviceSpec","PhilHealthManagementCodes"=EXCLUDED."PhilHealthManagementCodes",
                            "RosCategory"=EXCLUDED."RosCategory","IsWalkedIn"=EXCLUDED."IsWalkedIn",
                            "IsSigned"=EXCLUDED."IsSigned","SignedAt"=EXCLUDED."SignedAt",
                            "TenantId"=EXCLUDED."TenantId",{consultPortalAttestResetSql}
                            "UpdatedAt"=now(),"UpdatedBy"=@actor
                        """);
                    cCmd.Parameters.AddWithValue("id", targetId);
                    cCmd.Parameters.AddWithValue("qid", v2QueueId);
                    cCmd.Parameters.AddWithValue("aid", (object?)v2ApptId ?? DBNull.Value);
                    cCmd.Parameters.AddWithValue("pid", v2PatientId);
                    cCmd.Parameters.AddWithValue("pname", pname);
                    cCmd.Parameters.AddWithValue("did", docId);
                    cCmd.Parameters.AddWithValue("dname", doc.Name);
                    cCmd.Parameters.AddWithValue("dprc", (object?)doc.PrcLicense ?? DBNull.Value);
                    cCmd.Parameters.AddWithValue("dptr", (object?)doc.PtrNumber ?? DBNull.Value);
                    cCmd.Parameters.AddWithValue("edate", row.CreatedAt);
                    cCmd.Parameters.AddWithValue("subj", row.Subj);
                    cCmd.Parameters.AddWithValue("obj", row.Obj);
                    cCmd.Parameters.AddWithValue("assess", row.Assess);
                    cCmd.Parameters.AddWithValue("plan", row.PlanTxt);
                    cCmd.Parameters.AddWithValue("signed", isSigned);
                    cCmd.Parameters.AddWithValue("signedAt", isSigned ? row.UpdatedAt : DBNull.Value);
                    cCmd.Parameters.AddWithValue("mode", workflowMode);
                    cCmd.Parameters.AddWithValue("yakap", row.IsYakap);
                    cCmd.Parameters.AddWithValue("phCase", (object?)phCase ?? DBNull.Value);
                    cCmd.Parameters.AddWithValue("soapNo", (object?)soapNo ?? DBNull.Value);
                    cCmd.Parameters.AddWithValue("atc", (object?)atc ?? DBNull.Value);
                    cCmd.Parameters.AddWithValue("walkIn", row.IsWalkIn);
                    cCmd.Parameters.AddWithValue("ros", (object?)rosCat ?? DBNull.Value);
                    cCmd.Parameters.AddWithValue("hasCopay", hasCoPayment);
                    cCmd.Parameters.Add(new NpgsqlParameter("copayAmt", NpgsqlDbType.Numeric) { Value = (object?)row.CoPay ?? DBNull.Value });
                    cCmd.Parameters.AddWithValue("homeInst", (object?)row.HomeInst ?? DBNull.Value);
                    cCmd.Parameters.AddWithValue("diagOpt", (object?)row.DiagOpts ?? DBNull.Value);
                    cCmd.Parameters.AddWithValue("otherAdvice", (object?)row.EkasAuth ?? DBNull.Value);
                    cCmd.Parameters.AddWithValue("mgmtCodes", (object?)row.MgmtCodes ?? DBNull.Value);
                    cCmd.Parameters.AddWithValue("cat", row.CreatedAt);
                    cCmd.Parameters.AddWithValue("uat", row.UpdatedAt);
                    cCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                    cCmd.Parameters.AddWithValue("tid", v2TenantId);
                    cCmd.Parameters.AddWithValue("cid", v2ClinicId);
                    return cCmd;
                }));
            }

            if (RunSection("Consultation"))
            {
                if (!isDryRun && dedicatedQueueBatch.BatchCommands.Count > 0)
                {
                    await dedicatedQueueBatch.ExecuteNonQueryAsync(ct);
                    await _ledger.UpsertIdMapAndHashBatchAsync(binding.Id, "QueueItem", dedicatedQueueLedger, ct);
                }

                var consultOutcome = await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "Consultation", v2Pids, consultCandidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","Subjective","Objective","Assessment","Plan","RosCategory","IsWalkedIn","IsSigned",
                               "HasCoPayment","CoPaymentAmount","HomeInstructions","DiagnosticServicesOption",
                               "OtherMedicalAdviceSpec","PhilHealthManagementCodes"
                        FROM public."Consultations"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["subjective"] = GetStr(r, 1) ?? string.Empty,
                            ["objective"] = GetStr(r, 2) ?? string.Empty,
                            ["assessment"] = GetStr(r, 3) ?? string.Empty,
                            ["plan"] = GetStr(r, 4) ?? string.Empty,
                            ["rosCategory"] = GetStr(r, 5),
                            ["isWalkedIn"] = r.GetBoolean(6) ? "true" : "false",
                            ["isSigned"] = r.GetBoolean(7) ? "true" : "false",
                            ["hasCoPayment"] = r.GetBoolean(8) ? "true" : "false",
                            ["coPaymentAmount"] = r.IsDBNull(9) ? null : r.GetDecimal(9).ToString("0.00", CultureInfo.InvariantCulture),
                            ["homeInstructions"] = GetStr(r, 10),
                            ["diagnosticServicesOption"] = GetStr(r, 11),
                            ["otherMedicalAdviceSpec"] = GetStr(r, 12),
                            ["philHealthManagementCodes"] = GetStr(r, 13)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct, consultActiveForShield);
                if (!isDryRun && consultOutcome.WrittenTargetIds.Count > 0)
                {
                    await ClearStalePendingAttestationOutboxAsync(v2, consultOutcome.WrittenTargetIds, ct);
                }
            }

            if (!RunSection("PatientVitals")) continue;

            // 6c & 6d. PatientVitals: DB-backed QueueItemId lookup across runs (IX_PatientVitals_QueueItemId is UNIQUE)
            var candidateVitalQueueIds = new HashSet<Guid>(apptToQueue.Values);
            foreach (var cm in consultPatientMap.Values)
            {
                if (cm.QueueId.HasValue) candidateVitalQueueIds.Add(cm.QueueId.Value);
            }

            var queueVitalOwner = new Dictionary<Guid, (Guid VitalsId, string? CreatedBy, string? UpdatedBy)>();
            if (candidateVitalQueueIds.Count > 0)
            {
                await using var voCmd = new NpgsqlCommand("""
                    SELECT "QueueItemId", "Id", "CreatedBy", "UpdatedBy"
                    FROM public."PatientVitals"
                    WHERE "QueueItemId" = ANY(@qids)
                    """, v2);
                voCmd.Parameters.AddWithValue("qids", candidateVitalQueueIds.ToArray());
                await using var vor = await voCmd.ExecuteReaderAsync(ct);
                while (await vor.ReadAsync(ct))
                {
                    if (!vor.IsDBNull(0))
                    {
                        queueVitalOwner[vor.GetGuid(0)] = (vor.GetGuid(1), GetStr(vor, 2), GetStr(vor, 3));
                    }
                }
            }

            var vitalsCandidates = new List<ChildSyncCandidate>();
            var vitalsActiveForShield = new HashSet<string>(StringComparer.Ordinal);

            // 6c. PatientVitals: Part 1 -> VitalSign rows (with numeric sanitizers!)
            const string vitalSql = """
                SELECT vs.id, vs."userId", vs."dateTaken", vs.height, vs.weight, vs.bmi,
                       vs."bpSystolic", vs."bpDiastolic", vs."pulseRate", vs.temp, vs.spo2, vs."respRate",
                       vs.notes, vs."headCircumference", vs."hipCircumference", vs.length, vs."limbCircumference",
                       vs."midUpperArmCircumference", vs."skinfoldThickness", vs."visualAcuityLeft", vs."visualAcuityRight",
                       vs."waistCircumference", vs."consultationTicketId", vs."createdAt", vs."updatedAt"
                FROM public."VitalSign" vs
                WHERE vs."userId" = ANY(@ids) AND vs."deletedAt" IS NULL AND vs."isActive" = true
                  AND (vs."consultationTicketId" IS NULL OR EXISTS (
                      SELECT 1 FROM public."ConsultationTicket" ct WHERE ct.id = vs."consultationTicketId" AND ct."clinicId" = @cid
                  ))
                ORDER BY vs.id ASC
                """;

            await using (var cmd = new NpgsqlCommand(vitalSql, v1))
            {
                cmd.Parameters.AddWithValue("ids", ids);
                cmd.Parameters.AddWithValue("cid", v1ClinicId);
                await using var r = await cmd.ExecuteReaderAsync(ct);
                while (await r.ReadAsync(ct))
                {
                    var vId = r.GetInt32(0);
                    var v1Key = $"vital:{vId}";
                    vitalsActiveForShield.Add(v1Key);
                    var uid = r.GetInt32(1);
                    var v2Id = DeterministicUuid.SharedVitalsId(v2ClinicId, vId);
                    var v2Pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                    var ticketId = r.IsDBNull(22) ? (int?)null : r.GetInt32(22);
                    Guid? v2ConsultId = null;
                    Guid? v2QueueId = null;
                    string? rosCat = null;
                    if (ticketId.HasValue && consultPatientMap.TryGetValue(ticketId.Value, out var cm))
                    {
                        v2ConsultId = cm.ConsultId;
                        if (cm.QueueId.HasValue && (!queueVitalOwner.TryGetValue(cm.QueueId.Value, out var existingOwner) || existingOwner.VitalsId == v2Id))
                        {
                            queueVitalOwner[cm.QueueId.Value] = (v2Id, SyncTransforms.SyncActor, SyncTransforms.SyncActor);
                            v2QueueId = cm.QueueId.Value;
                        }
                        rosCat = cm.RosCat;
                    }

                    var recAt = GetUtc(r, 2) ?? GetUtc(r, 23) ?? DateTimeOffset.UtcNow;
                    var sbp = r.IsDBNull(6) ? (int?)null : r.GetInt32(6);
                    var dbp = r.IsDBNull(7) ? (int?)null : r.GetInt32(7);
                    var hr = r.IsDBNull(8) ? (int?)null : r.GetInt32(8);
                    var temp = SyncTransforms.SanitizeTemperatureCelsius(GetDecNullable(r, 9));
                    var rr = r.IsDBNull(11) ? (int?)null : r.GetInt32(11);
                    var spo2 = SyncTransforms.SanitizeOxygenSaturationPercent(GetDecNullable(r, 10));
                    var ht = SyncTransforms.SanitizePositiveNumeric6_2(GetDecNullable(r, 3));
                    var wt = SyncTransforms.SanitizePositiveNumeric6_2(GetDecNullable(r, 4));
                    var bmi = SyncTransforms.SanitizeBmi(GetDecNullable(r, 5));
                    var notes = SyncTransforms.Clean(GetStr(r, 12));
                    var head = SyncTransforms.SanitizePositiveNumeric6_2(GetDecNullable(r, 13));
                    var hip = SyncTransforms.SanitizePositiveNumeric6_2(GetDecNullable(r, 14));
                    var len = SyncTransforms.SanitizePositiveNumeric6_2(GetDecNullable(r, 15));
                    var limb = SyncTransforms.SanitizePositiveNumeric6_2(GetDecNullable(r, 16));
                    var muac = SyncTransforms.SanitizePositiveNumeric6_2(GetDecNullable(r, 17));
                    var skin = SyncTransforms.SanitizePositiveNumeric6_2(GetDecNullable(r, 18));
                    var val = SyncTransforms.Clean(GetStr(r, 19), 50);
                    var varRight = SyncTransforms.Clean(GetStr(r, 20), 50);
                    var waist = SyncTransforms.SanitizePositiveNumeric6_2(GetDecNullable(r, 21));
                    var cat = GetUtc(r, 23) ?? recAt;
                    var uat = GetUtc(r, 24) ?? recAt;

                    var canonical = BuildClinicVitalsCanonicalMap(
                        sbp, dbp, hr, temp, spo2, ht, wt, bmi, notes, rr);

                    vitalsCandidates.Add(new ChildSyncCandidate(v1Key, v2Id, null, canonical, targetId =>
                    {
                        var vCmd = new NpgsqlBatchCommand("""
                            INSERT INTO public."PatientVitals" (
                                "Id","QueueItemId","ConsultationEncounterId","PatientId","RecordedAt",
                                "SystolicBp","DiastolicBp","HeartRateBpm","TemperatureCelsius","RespiratoryRateBreathsPerMin",
                                "OxygenSaturationPercent","HeightCm","WeightKg","Bmi","Notes",
                                "HeadCircumferenceCm","HipCircumferenceCm","BodyLengthCm","LimbsCircumferenceCm",
                                "MidUpperArmCircumferenceCm","SkinfoldThicknessMm","VisualAcuityLeft","VisualAcuityRight",
                                "WaistCircumferenceCm","IsMeasuredRecumbent","RosCategory",
                                "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                            ) VALUES (
                                @id,@qid,@cidEnc,@pid,@recAt,
                                @sbp,@dbp,@hr,@temp,@rr,
                                @spo2,@ht,@wt,@bmi,@notes,
                                @head,@hip,@len,@limb,
                                @muac,@skin,@val,@var,
                                @waist,false,@ros,
                                @cat,@actor,@uat,@actor,false,@tid,@cid
                            ) ON CONFLICT ("Id") DO UPDATE SET
                                "QueueItemId"=COALESCE(EXCLUDED."QueueItemId", public."PatientVitals"."QueueItemId"),
                                "ConsultationEncounterId"=COALESCE(EXCLUDED."ConsultationEncounterId", public."PatientVitals"."ConsultationEncounterId"),
                                "RecordedAt"=EXCLUDED."RecordedAt",
                                "SystolicBp"=EXCLUDED."SystolicBp","DiastolicBp"=EXCLUDED."DiastolicBp",
                                "HeartRateBpm"=EXCLUDED."HeartRateBpm","TemperatureCelsius"=EXCLUDED."TemperatureCelsius",
                                "RespiratoryRateBreathsPerMin"=EXCLUDED."RespiratoryRateBreathsPerMin",
                                "OxygenSaturationPercent"=EXCLUDED."OxygenSaturationPercent",
                                "HeightCm"=EXCLUDED."HeightCm","WeightKg"=EXCLUDED."WeightKg","Bmi"=EXCLUDED."Bmi",
                                "Notes"=EXCLUDED."Notes",
                                "HeadCircumferenceCm"=EXCLUDED."HeadCircumferenceCm",
                                "HipCircumferenceCm"=EXCLUDED."HipCircumferenceCm",
                                "BodyLengthCm"=EXCLUDED."BodyLengthCm",
                                "LimbsCircumferenceCm"=EXCLUDED."LimbsCircumferenceCm",
                                "MidUpperArmCircumferenceCm"=EXCLUDED."MidUpperArmCircumferenceCm",
                                "SkinfoldThicknessMm"=EXCLUDED."SkinfoldThicknessMm",
                                "VisualAcuityLeft"=EXCLUDED."VisualAcuityLeft",
                                "VisualAcuityRight"=EXCLUDED."VisualAcuityRight",
                                "WaistCircumferenceCm"=EXCLUDED."WaistCircumferenceCm",
                                "RosCategory"=COALESCE(EXCLUDED."RosCategory", public."PatientVitals"."RosCategory"),
                                "TenantId"=EXCLUDED."TenantId",
                                "UpdatedAt"=now(),"UpdatedBy"=@actor
                            """);
                        vCmd.Parameters.AddWithValue("id", targetId);
                        vCmd.Parameters.AddWithValue("qid", (object?)v2QueueId ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("cidEnc", (object?)v2ConsultId ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("pid", v2Pid);
                        vCmd.Parameters.AddWithValue("recAt", recAt);
                        vCmd.Parameters.AddWithValue("sbp", (object?)sbp ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("dbp", (object?)dbp ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("hr", (object?)hr ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("temp", (object?)temp ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("rr", (object?)rr ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("spo2", (object?)spo2 ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("ht", (object?)ht ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("wt", (object?)wt ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("bmi", (object?)bmi ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("notes", (object?)notes ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("head", (object?)head ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("hip", (object?)hip ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("len", (object?)len ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("limb", (object?)limb ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("muac", (object?)muac ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("skin", (object?)skin ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("val", (object?)val ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("var", (object?)varRight ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("waist", (object?)waist ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("ros", (object?)rosCat ?? DBNull.Value);
                        vCmd.Parameters.AddWithValue("cat", cat);
                        vCmd.Parameters.AddWithValue("uat", uat);
                        vCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                        vCmd.Parameters.AddWithValue("tid", v2TenantId);
                        vCmd.Parameters.AddWithValue("cid", v2ClinicId);
                        return vCmd;
                    }));
                }
            }

            await ExecuteChildSyncBatchAsync(
                v2, binding, runId, "PatientVitals", v2Pids, vitalsCandidates,
                targetIds => LoadStringMapRowsAsync(v2, """
                    SELECT "Id","SystolicBp","DiastolicBp","HeartRateBpm","TemperatureCelsius","OxygenSaturationPercent",
                           "HeightCm","WeightKg","Bmi","Notes","RespiratoryRateBreathsPerMin"
                    FROM public."PatientVitals"
                    WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                    """, targetIds, r => BuildClinicVitalsCanonicalMap(
                        r.IsDBNull(1) ? null : r.GetInt32(1),
                        r.IsDBNull(2) ? null : r.GetInt32(2),
                        r.IsDBNull(3) ? null : r.GetInt32(3),
                        r.IsDBNull(4) ? null : r.GetDecimal(4),
                        r.IsDBNull(5) ? null : r.GetDecimal(5),
                        r.IsDBNull(6) ? null : r.GetDecimal(6),
                        r.IsDBNull(7) ? null : r.GetDecimal(7),
                        r.IsDBNull(8) ? null : r.GetDecimal(8),
                        GetStr(r, 9),
                        r.IsDBNull(10) ? null : r.GetInt32(10)), ct),
                isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct, skipChildDeletionShield: true);

            // 6d. PatientVitals: Part 2 -> PreAssessmentNote bridge (aggregated deterministically per appointmentId)
            const string preAssessSql = """
                SELECT pa.id, pa."appointmentId", ar."userId", pa.assessment, pa."homeInstructions", pa.remarks, pa."createdAt", pa."updatedAt",
                       (SELECT t.id FROM public."ConsultationTicket" t WHERE t."appointmentId" = pa."appointmentId" AND t."isActive" = true ORDER BY t.id ASC LIMIT 1) AS ticket_id
                FROM public."PreAssessmentNote" pa
                JOIN public."AppointmentRequester" ar ON ar."appointmentId" = pa."appointmentId"
                WHERE pa."clinicId" = @cid AND ar."userId" = ANY(@ids)
                ORDER BY pa."appointmentId" ASC, pa.id ASC
                """;
            var preAssessCandidates = new List<ChildSyncCandidate>();
            var preAssessMergeItems = new List<(string V1Key, Guid OwnerId, string? PaNotes, string? PaRem, string? HomeInst)>();
            var preAssessMergeLedger = new List<(string V1Id, Guid V2Id, string V1Hash, string V2ExpectedHash)>();
            var preAssessMergeBatch = new NpgsqlBatch(v2);
            var preAssessDiffs = new List<(string EntityType, string V1Id, Guid? V2Id, string Action, IReadOnlyList<string> ChangedFields)>();
            var vitalsCounter = summary.For("PatientVitals");

            var rawPreAssessGroups = new Dictionary<int, List<(int PaId, int ApptId, int Uid, string? Assessment, string? HomeInst, string? Remarks, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt, int? TicketId)>>();
            var orderedApptIds = new List<int>();

            await using (var cmd = new NpgsqlCommand(preAssessSql, v1))
            {
                cmd.Parameters.AddWithValue("cid", v1ClinicId);
                cmd.Parameters.AddWithValue("ids", ids);
                await using var r = await cmd.ExecuteReaderAsync(ct);
                while (await r.ReadAsync(ct))
                {
                    var paId = r.GetInt32(0);
                    var apptId = r.GetInt32(1);
                    var uid = r.GetInt32(2);
                    var assessment = SyncTransforms.Clean(GetStr(r, 3));
                    var homeInst = SyncTransforms.Clean(GetStr(r, 4));
                    var remarks = SyncTransforms.Clean(GetStr(r, 5));
                    var createdAt = GetUtc(r, 6) ?? DateTimeOffset.UtcNow;
                    var updatedAt = GetUtc(r, 7) ?? createdAt;
                    var ticketId = r.IsDBNull(8) ? (int?)null : r.GetInt32(8);

                    if (!rawPreAssessGroups.TryGetValue(apptId, out var list))
                    {
                        list = new List<(int, int, int, string?, string?, string?, DateTimeOffset, DateTimeOffset, int?)>();
                        rawPreAssessGroups[apptId] = list;
                        orderedApptIds.Add(apptId);
                    }
                    list.Add((paId, apptId, uid, assessment, homeInst, remarks, createdAt, updatedAt, ticketId));
                }
            }

            foreach (var apptId in orderedApptIds)
            {
                var group = rawPreAssessGroups[apptId];
                var noteParts = group.Select(x => x.Assessment).Where(x => x is not null).Cast<string>().ToList();
                var homeParts = group.Select(x => x.HomeInst).Where(x => x is not null).Cast<string>().ToList();
                var remParts = group.Select(x => x.Remarks).Where(x => x is not null).Cast<string>().ToList();
                var paNotes = noteParts.Count > 0 ? string.Join("\n\n", noteParts) : null;
                var homeInst = homeParts.Count > 0 ? string.Join("\n\n", homeParts) : null;
                var paRem = remParts.Count > 0 ? string.Join("\n\n", remParts) : null;

                // Never emit an all-blank PreAssessmentNote stub row into PatientVitals, which would shadow standalone vitals.
                if (paNotes is null && homeInst is null && paRem is null)
                {
                    continue;
                }

                var primary = group[0];
                var paId = primary.PaId;
                var v1Key = $"preassess:{paId}";
                vitalsActiveForShield.Add(v1Key);
                var uid = primary.Uid;
                var v2Id = DeterministicUuid.SharedPreAssessmentVitalsId(v2ClinicId, paId);
                var v2Pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                var rawQueueId = apptToQueue.TryGetValue(apptId, out var q) ? q : (Guid?)null;
                Guid? v2QueueId = null;
                Guid? mergeIntoOwnerId = null;
                if (rawQueueId.HasValue)
                {
                    if (!queueVitalOwner.TryGetValue(rawQueueId.Value, out var existingOwner) || existingOwner.VitalsId == v2Id)
                    {
                        queueVitalOwner[rawQueueId.Value] = (v2Id, SyncTransforms.SyncActor, SyncTransforms.SyncActor);
                        v2QueueId = rawQueueId.Value;
                    }
                    else
                    {
                        mergeIntoOwnerId = existingOwner.VitalsId;
                    }
                }

                var recAt = group.Min(x => x.CreatedAt);
                var uat = group.Max(x => x.UpdatedAt);
                var ticketId = group.Select(x => x.TicketId).FirstOrDefault(x => x.HasValue);
                Guid? v2ConsultId = ticketId.HasValue && consultPatientMap.TryGetValue(ticketId.Value, out var cm) ? cm.ConsultId : null;
                var rosCat = apptMeta.TryGetValue(apptId, out var am) ? am.RosCat : null;

                if (mergeIntoOwnerId.HasValue)
                {
                    if (targetV1IdFilter is not null && !string.Equals(targetV1IdFilter, v1Key, StringComparison.Ordinal))
                        continue;

                    preAssessMergeItems.Add((v1Key, mergeIntoOwnerId.Value, paNotes, paRem, homeInst));
                    continue;
                }

                var canonical = BuildClinicPreAssessCanonicalMap(
                    paNotes, paRem, homeInst, includeRosCategory: true, rosCategory: rosCat);

                preAssessCandidates.Add(new ChildSyncCandidate(v1Key, v2Id, null, canonical, targetId =>
                {
                    var pCmd = new NpgsqlBatchCommand("""
                        INSERT INTO public."PatientVitals" (
                            "Id","QueueItemId","ConsultationEncounterId","PatientId","RecordedAt",
                            "PreAssessmentNotes","PreAssessmentRemarks","HomeInstructions","IsMeasuredRecumbent","RosCategory",
                            "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                        ) VALUES (
                            @id,@qid,@cidEnc,@pid,@recAt,
                            @paNotes,@paRem,@homeInst,false,@ros,
                            @cat,@actor,@uat,@actor,false,@tid,@cid
                        ) ON CONFLICT ("Id") DO UPDATE SET
                            "PreAssessmentNotes"=EXCLUDED."PreAssessmentNotes",
                            "PreAssessmentRemarks"=EXCLUDED."PreAssessmentRemarks",
                            "HomeInstructions"=EXCLUDED."HomeInstructions",
                            "RosCategory"=EXCLUDED."RosCategory",
                            "TenantId"=EXCLUDED."TenantId","UpdatedAt"=now(),"UpdatedBy"=@actor
                        """);
                    pCmd.Parameters.AddWithValue("id", targetId);
                    pCmd.Parameters.AddWithValue("qid", (object?)v2QueueId ?? DBNull.Value);
                    pCmd.Parameters.AddWithValue("cidEnc", (object?)v2ConsultId ?? DBNull.Value);
                    pCmd.Parameters.AddWithValue("pid", v2Pid);
                    pCmd.Parameters.AddWithValue("recAt", recAt);
                    pCmd.Parameters.AddWithValue("paNotes", (object?)paNotes ?? DBNull.Value);
                    pCmd.Parameters.AddWithValue("paRem", (object?)paRem ?? DBNull.Value);
                    pCmd.Parameters.AddWithValue("homeInst", (object?)homeInst ?? DBNull.Value);
                    pCmd.Parameters.AddWithValue("ros", (object?)rosCat ?? DBNull.Value);
                    pCmd.Parameters.AddWithValue("cat", recAt);
                    pCmd.Parameters.AddWithValue("uat", uat);
                    pCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                    pCmd.Parameters.AddWithValue("tid", v2TenantId);
                    pCmd.Parameters.AddWithValue("cid", v2ClinicId);
                    return pCmd;
                }));
            }

            var preAssessFieldHistory = new List<FieldHistoryBatchItem>();
            if (preAssessMergeItems.Count > 0)
            {
                var mergeV1Keys = preAssessMergeItems.Select(m => m.V1Key).Distinct().ToArray();
                var mergeOwnerIds = preAssessMergeItems.Select(m => m.OwnerId).Distinct().ToArray();
                var mergeStoredHashes = await _ledger.LoadRowHashesForIdsAsync(binding.Id, "PatientVitals", mergeV1Keys, ct);

                var liveMergeStates = new Dictionary<Guid, (string? Notes, string? Remarks, string? HomeInst)>();
                await using (var lmCmd = new NpgsqlCommand("""
                    SELECT "Id", "PreAssessmentNotes", "PreAssessmentRemarks", "HomeInstructions"
                    FROM public."PatientVitals"
                    WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                    """, v2))
                {
                    lmCmd.Parameters.AddWithValue("ids", mergeOwnerIds);
                    await using var lmr = await lmCmd.ExecuteReaderAsync(ct);
                    while (await lmr.ReadAsync(ct))
                    {
                        liveMergeStates[lmr.GetGuid(0)] = (GetStr(lmr, 1), GetStr(lmr, 2), GetStr(lmr, 3));
                    }
                }

                foreach (var m in preAssessMergeItems)
                {
                    var canonical = BuildClinicPreAssessCanonicalMap(
                        m.PaNotes, m.PaRem, m.HomeInst, includeRosCategory: false, rosCategory: null);
                    var v1Hash = DeterministicUuid.ComputeCanonicalHash(canonical);

                    if (!liveMergeStates.TryGetValue(m.OwnerId, out var live))
                    {
                        if (isDryRun)
                        {
                            vitalsCounter.Updated++;
                            preAssessDiffs.Add(("PatientVitals", m.V1Key, m.OwnerId,
                                forceV1OnConflict ? SyncDiffAction.ForceV1 : SyncDiffAction.Update,
                                new[] { "preAssessmentNotes", "preAssessmentRemarks", "homeInstructions" }));
                        }
                        continue;
                    }

                    var liveFields = BuildClinicPreAssessCanonicalMap(
                        live.Notes, live.Remarks, live.HomeInst, includeRosCategory: false, rosCategory: null);
                    var liveV2Hash = DeterministicUuid.ComputeCanonicalHash(liveFields);
                    var changedFields = DeterministicUuid.ComputeChangedFieldNames(liveFields, canonical);

                    if (mergeStoredHashes.TryGetValue(m.V1Key, out var prevHash))
                    {
                        if (!forceV1OnConflict && !IsForceRemigrate && string.Equals(prevHash.V1PayloadHash, v1Hash, StringComparison.Ordinal))
                        {
                            vitalsCounter.Unchanged++;
                            continue;
                        }

                        if (!forceV1OnConflict && !IsForceRemigrate && !string.Equals(liveV2Hash, prevHash.V2ExpectedHash, StringComparison.Ordinal))
                        {
                            vitalsCounter.SkippedV2Wins++;
                            if (preAssessDiffs.Count < 500)
                                preAssessDiffs.Add(("PatientVitals", m.V1Key, m.OwnerId, SyncDiffAction.SkipV2Wins, changedFields));
                            if (!isDryRun)
                            {
                                await _ledger.RecordConflictAsync(binding.Id, runId, "PatientVitals", m.V1Key, m.OwnerId,
                                    SyncConflictType.V2Modified, changedFields, ct, v1Hash, liveV2Hash);
                                await _ledger.ObserveFieldHistoryOnConflictAsync(
                                    binding.Id, "PatientVitals", m.V1Key, canonical, liveFields, ct: ct);
                            }
                            continue;
                        }

                        if (!IsForceRemigrate && changedFields.Count == 0)
                        {
                            vitalsCounter.Unchanged++;
                            if (!isDryRun)
                            {
                                preAssessMergeLedger.Add((m.V1Key, m.OwnerId, v1Hash, v1Hash));
                                preAssessFieldHistory.Add(new FieldHistoryBatchItem(m.V1Key, canonical, canonical));
                            }
                            continue;
                        }

                        vitalsCounter.Updated++;
                        if (preAssessDiffs.Count < 500)
                            preAssessDiffs.Add(("PatientVitals", m.V1Key, m.OwnerId,
                                forceV1OnConflict ? SyncDiffAction.ForceV1 : SyncDiffAction.Update, changedFields));
                    }
                    else
                    {
                        if (changedFields.Count == 0)
                        {
                            vitalsCounter.Unchanged++;
                            if (!isDryRun)
                            {
                                preAssessMergeLedger.Add((m.V1Key, m.OwnerId, v1Hash, v1Hash));
                                preAssessFieldHistory.Add(new FieldHistoryBatchItem(m.V1Key, canonical, canonical));
                            }
                            continue;
                        }

                        var hasExistingPreAssessInV2 = live.Notes is not null || live.Remarks is not null || live.HomeInst is not null;
                        if (hasExistingPreAssessInV2 && !forceV1OnConflict)
                        {
                            vitalsCounter.SkippedV2Wins++;
                            if (preAssessDiffs.Count < 500)
                                preAssessDiffs.Add(("PatientVitals", m.V1Key, m.OwnerId, SyncDiffAction.SkipV2Wins, changedFields));
                            if (!isDryRun)
                            {
                                await _ledger.RecordConflictAsync(binding.Id, runId, "PatientVitals", m.V1Key, m.OwnerId,
                                    SyncConflictType.V2Modified, changedFields, ct, v1Hash, liveV2Hash);
                                await _ledger.ObserveFieldHistoryOnConflictAsync(
                                    binding.Id, "PatientVitals", m.V1Key, canonical, liveFields, ct: ct);
                            }
                            continue;
                        }

                        vitalsCounter.Updated++;
                        if (preAssessDiffs.Count < 500)
                            preAssessDiffs.Add(("PatientVitals", m.V1Key, m.OwnerId,
                                forceV1OnConflict ? SyncDiffAction.ForceV1 : SyncDiffAction.Update, changedFields));
                    }

                    if (!isDryRun)
                    {
                        var uCmd = new NpgsqlBatchCommand("""
                            UPDATE public."PatientVitals"
                            SET "PreAssessmentNotes" = @paNotes,
                                "PreAssessmentRemarks" = @paRem,
                                "HomeInstructions" = @homeInst,
                                "UpdatedAt" = now(),
                                "UpdatedBy" = @actor
                            WHERE "Id" = @ownerId
                            """);
                        uCmd.Parameters.AddWithValue("ownerId", m.OwnerId);
                        uCmd.Parameters.AddWithValue("paNotes", (object?)m.PaNotes ?? DBNull.Value);
                        uCmd.Parameters.AddWithValue("paRem", (object?)m.PaRem ?? DBNull.Value);
                        uCmd.Parameters.AddWithValue("homeInst", (object?)m.HomeInst ?? DBNull.Value);
                        uCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                        preAssessMergeBatch.BatchCommands.Add(uCmd);
                        preAssessMergeLedger.Add((m.V1Key, m.OwnerId, v1Hash, v1Hash));
                        preAssessFieldHistory.Add(new FieldHistoryBatchItem(m.V1Key, canonical, canonical));
                    }
                }
            }

            if (!isDryRun && preAssessMergeBatch.BatchCommands.Count > 0)
            {
                await preAssessMergeBatch.ExecuteNonQueryAsync(ct);
                await _ledger.UpsertIdMapAndHashBatchAsync(binding.Id, "PatientVitals", preAssessMergeLedger, ct);
            }
            else if (!isDryRun && preAssessMergeLedger.Count > 0)
            {
                await _ledger.UpsertIdMapAndHashBatchAsync(binding.Id, "PatientVitals", preAssessMergeLedger, ct);
            }
            if (!isDryRun && preAssessFieldHistory.Count > 0)
            {
                await _ledger.UpsertFieldHistoryBatchAsync(binding.Id, "PatientVitals", preAssessFieldHistory, ct);
            }
            if (preAssessDiffs.Count > 0)
            {
                await _ledger.RecordDiffsBatchAsync(runId, binding.Id, preAssessDiffs, ct);
            }

            await ExecuteChildSyncBatchAsync(
                v2, binding, runId, "PatientVitals", v2Pids, preAssessCandidates,
                targetIds => LoadStringMapRowsAsync(v2, """
                    SELECT "Id","PreAssessmentNotes","PreAssessmentRemarks","HomeInstructions","RosCategory"
                    FROM public."PatientVitals"
                    WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                    """, targetIds, r => BuildClinicPreAssessCanonicalMap(
                        GetStr(r, 1), GetStr(r, 2), GetStr(r, 3), includeRosCategory: true, rosCategory: GetStr(r, 4)), ct),
                isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct, vitalsActiveForShield);
        }

        return (apptToQueue, consultToQueue);
    }

    // -------------------------------------------------------------------------
    // Step 7: Prescriptions & ClinicDispensingLogs
    // -------------------------------------------------------------------------
    private async Task SyncPrescriptionsAndDispensingAsync(
        NpgsqlConnection v1,
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        List<int> cohortUserIds,
        Dictionary<int, string> patientNames,
        Dictionary<int, Guid> consultToQueue,
        Dictionary<int, string> systems,
        Dictionary<int, ClinicianSnapshot> clinicians,
        bool isDryRun,
        bool forceV1OnConflict,
        SyncRunSummary summary,
        CancellationToken ct,
        string? targetEntityTypeFilter = null,
        string? targetV1IdFilter = null)
    {
        var v1ClinicId = binding.V1ClinicId!.Value;
        var v2ClinicId = binding.V2ClinicId!.Value;
        var v2TenantId = binding.V2TenantId!;
        bool RunSection(string et) => targetEntityTypeFilter is null || string.Equals(targetEntityTypeFilter, et, StringComparison.OrdinalIgnoreCase);

        var hasRxSecurityCode = await ColumnExistsAsync(v2, "Prescriptions", "UniquePrescriptionSecurityCode", ct);
        var hasConsultRxNumber = await ColumnExistsAsync(v2, "Consultations", "PrescriptionNumber", ct);
        var hasConsultRxDispensedAt = await ColumnExistsAsync(v2, "Consultations", "RxDispensedAt", ct);
        var hasConsultPortalAttestedAt = await ColumnExistsAsync(v2, "Consultations", "PortalAttestedAt", ct);
        var hasConsultPatientDocSyncedAt = await ColumnExistsAsync(v2, "Consultations", "PatientDocumentSyncedAt", ct);

        await foreach (var chunk in EnumerateBatchesAsync(cohortUserIds, ct))
        {
            var ids = chunk.ToArray();
            var v2Pids = ids.Select(uid => DeterministicUuid.ClinicPatientId(v2ClinicId, uid)).ToArray();

            const string sql = """
                SELECT m.id, p.id AS rx_id, p."consultationTicketId",
                       COALESCE(cp."patientId", cp2."patientId", ar."userId") AS resolved_uid,
                       p."hpId", p."serialNumber", p.remarks AS rx_remarks,
                       m.name, m."genericName", m."brandName", m.dosage, m.frequency, m.unit, m.notes, m.duration, m.qty,
                       m."createdAt", m."updatedAt",
                       md.id AS disp_id, md."isDispensed", md."dateDispensed", md."dispensingPersonnel",
                       mp."drugCode", mp.route, mp."actualUnitPrice", mp."totalAmtPrice", mp.category,
                       ct."systemId"
                FROM public."Medicine" m
                JOIN public."Prescription" p ON p.id = m."prescriptionId"
                JOIN public."ConsultationTicket" ct ON ct.id = p."consultationTicketId" AND ct."isActive" = true AND ct."clinicId" = @cid
                LEFT JOIN public."ClinicPatient" cp ON cp.id = p."patientId"
                LEFT JOIN public."ClinicPatient" cp2 ON cp2."patientId" = p."patientId" AND cp2."clinicId" = @cid
                LEFT JOIN public."AppointmentRequester" ar ON ar."appointmentId" = ct."appointmentId"
                LEFT JOIN public."MedicineDispenseRecord" md ON md."medicineId" = m.id
                LEFT JOIN public."MedicinePhilHealthData" mp ON mp."medicineId" = m.id
                WHERE p."clinicId" = @cid AND p."isActive" = true AND m."deletedAt" IS NULL AND m."isActive" = true
                  AND COALESCE(cp."patientId", cp2."patientId", ar."userId") = ANY(@ids)
                ORDER BY p.id ASC, m.id ASC, md.id ASC
                """;

            var rxCandidates = new List<ChildSyncCandidate>();
            var dispCandidates = new List<ChildSyncCandidate>();
            var rxActiveForShield = new HashSet<string>(StringComparer.Ordinal);
            var dispActiveForShield = new HashSet<string>(StringComparer.Ordinal);
            var seenDispIds = new HashSet<int>();
            var medToConsult = new Dictionary<Guid, Guid>();
            var consultRxSerials = new Dictionary<Guid, List<(int RxId, string Serial)>>();
            var consultDispMeta = new Dictionary<Guid, (bool AnyDispensed, DateTimeOffset? LatestDispensedAt)>();

            var medRowsById = new Dictionary<int, (
                int MedId, int RxId, int TicketId, int Uid, int? HpId, string? SerialNumber,
                string GenericName, string? BrandName, string Dosage, string Unit, string Freq, string? Notes, string Sig,
                int Qty, int? DurDays, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt,
                bool IsDispensed, DateTimeOffset? DispAt, string? DispBy,
                string? DrugCode, string Route, decimal? UPrice, decimal? TCost, string? PhCat, string? RosCat)>();
            var orderedMedIds = new List<int>();

            await using (var cmd = new NpgsqlCommand(sql, v1))
            {
                cmd.Parameters.AddWithValue("cid", v1ClinicId);
                cmd.Parameters.AddWithValue("ids", ids);
                await using var r = await cmd.ExecuteReaderAsync(ct);
                while (await r.ReadAsync(ct))
                {
                    var medId = r.GetInt32(0);
                    var rxId = r.GetInt32(1);
                    if (r.IsDBNull(2) || r.IsDBNull(3)) continue;
                    var ticketId = r.GetInt32(2);
                    var uid = r.GetInt32(3);

                    var v2RxId = DeterministicUuid.SharedPrescriptionId(v2ClinicId, medId);
                    var v2ConsultId = DeterministicUuid.SharedConsultationId(v2ClinicId, ticketId);
                    var v2Pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                    var pname = patientNames.TryGetValue(uid, out var n) ? n : "Patient";

                    var serialNumber = SyncTransforms.Clean(GetStr(r, 5), 100);
                    var genericName = SyncTransforms.CleanRequired(GetStr(r, 8) ?? GetStr(r, 7), "Medication", 150);
                    var brandName = SyncTransforms.Clean(GetStr(r, 9), 150);
                    var dosage = SyncTransforms.CleanRequired(GetStr(r, 10), "As directed", 50);
                    var unit = SyncTransforms.CleanRequired(GetStr(r, 12), "unit", 50);
                    var freq = SyncTransforms.Clean(GetStr(r, 11), 50) ?? "As directed";
                    var notes = SyncTransforms.Clean(GetStr(r, 13)) ?? SyncTransforms.Clean(GetStr(r, 6));
                    var sig = SyncTransforms.BuildPrescriptionSig(GetStr(r, 10), GetStr(r, 11), GetStr(r, 13), GetStr(r, 6));

                    var qty = r.IsDBNull(15) ? 1 : Math.Max(1, r.GetInt32(15));
                    var durDays = r.IsDBNull(14) ? (int?)null : r.GetInt32(14);
                    var createdAt = GetUtc(r, 16) ?? DateTimeOffset.UtcNow;
                    var updatedAt = GetUtc(r, 17) ?? createdAt;

                    var dispId = r.IsDBNull(18) ? (int?)null : r.GetInt32(18);
                    var isDispensed = !r.IsDBNull(19) && r.GetBoolean(19);
                    var dispAt = GetUtc(r, 20);
                    var dispBy = SyncTransforms.Clean(GetStr(r, 21), 150);
                    var drugCode = SyncTransforms.Clean(GetStr(r, 22), 50);
                    var route = SyncTransforms.CleanRequired(GetStr(r, 23), "Oral", 50);
                    var uprice = GetDecNullable(r, 24);
                    var tcost = GetDecNullable(r, 25);
                    var phCat = SyncTransforms.Clean(GetStr(r, 26), 50);
                    var hpId = r.IsDBNull(4) ? (int?)null : r.GetInt32(4);
                    var sysId = r.IsDBNull(27) ? (int?)null : r.GetInt32(27);
                    var rosCat = sysId.HasValue && systems.TryGetValue(sysId.Value, out var sn) ? SyncTransforms.MapRosCategory(sn) : null;

                    if (!medRowsById.TryGetValue(medId, out var existingMed))
                    {
                        orderedMedIds.Add(medId);
                        medRowsById[medId] = (
                            medId, rxId, ticketId, uid, hpId, serialNumber,
                            genericName, brandName, dosage, unit, freq, notes, sig,
                            qty, durDays, createdAt, updatedAt,
                            isDispensed, isDispensed ? dispAt : null, isDispensed ? dispBy : null,
                            drugCode, route, uprice, tcost, phCat, rosCat);
                    }
                    else if (isDispensed)
                    {
                        var mergedDispAt = existingMed.DispAt;
                        if (dispAt.HasValue && (!mergedDispAt.HasValue || dispAt.Value > mergedDispAt.Value))
                            mergedDispAt = dispAt;
                        var mergedDispBy = dispBy ?? existingMed.DispBy;
                        medRowsById[medId] = existingMed with
                        {
                            IsDispensed = true,
                            DispAt = mergedDispAt,
                            DispBy = mergedDispBy
                        };
                    }

                    if (!string.IsNullOrWhiteSpace(serialNumber))
                    {
                        if (!consultRxSerials.TryGetValue(v2ConsultId, out var serialList))
                        {
                            serialList = new List<(int, string)>();
                            consultRxSerials[v2ConsultId] = serialList;
                        }
                        if (!serialList.Any(s => string.Equals(s.Serial, serialNumber, StringComparison.OrdinalIgnoreCase)))
                        {
                            serialList.Add((rxId, serialNumber));
                        }
                    }

                    if (!consultDispMeta.TryGetValue(v2ConsultId, out var curDispMeta))
                    {
                        curDispMeta = (false, null);
                    }
                    if (isDispensed)
                    {
                        var effectiveDispAt = dispAt ?? createdAt;
                        var latest = curDispMeta.LatestDispensedAt.HasValue && curDispMeta.LatestDispensedAt.Value >= effectiveDispAt
                            ? curDispMeta.LatestDispensedAt
                            : effectiveDispAt;
                        curDispMeta = (true, latest);
                    }
                    consultDispMeta[v2ConsultId] = curDispMeta;

                    if (RunSection("ClinicDispensingLog") && dispId.HasValue && isDispensed && seenDispIds.Add(dispId.Value) && consultToQueue.TryGetValue(ticketId, out var qId))
                    {
                        var v1DispId = dispId.Value.ToString(CultureInfo.InvariantCulture);
                        dispActiveForShield.Add(v1DispId);
                        var v2DispId = DeterministicUuid.SharedDispensingLogId(v2ClinicId, dispId.Value);
                        var dispByEff = dispBy ?? "Clinic Staff";
                        var dispAtEff = dispAt ?? createdAt;

                        var dispCanonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["itemName"] = genericName,
                            ["quantityDispensed"] = qty.ToString(CultureInfo.InvariantCulture),
                            ["dispensedByStaffName"] = dispByEff,
                            ["dispensedAt"] = dispAtEff.UtcDateTime.ToString("O", CultureInfo.InvariantCulture)
                        };

                        dispCandidates.Add(new ChildSyncCandidate(v1DispId, v2DispId, null, dispCanonical, targetId =>
                        {
                            var dCmd = new NpgsqlBatchCommand("""
                                INSERT INTO public."ClinicDispensingLogs" (
                                    "Id","PatientId","PatientName","QueueItemId","Source","ConsultationEncounterId","PrescriptionItemId",
                                    "ItemName","ItemCategory","DosageOrSpec","FormOrUnit","QuantityDispensed","DirectionsOrInstructions",
                                    "RosCategory","IsConsultationValidated","DispensedByStaffName","DispensedByRole","DispensedAt",
                                    "RequiresDoctorReview","InterventionFlagged",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@pid,@pname,@qid,'DoctorConsultation',@cidEnc,@rxId,
                                    @iname,'Medicine',@dos,@form,@qty,@sig,
                                    @ros,true,@dby,'ClinicStaff',@dat,
                                    false,false,
                                    @cat,@actor,@uat,@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "Source"='DoctorConsultation',"ItemCategory"='Medicine',
                                    "QuantityDispensed"=EXCLUDED."QuantityDispensed","DispensedAt"=EXCLUDED."DispensedAt",
                                    "DispensedByStaffName"=EXCLUDED."DispensedByStaffName",
                                    "TenantId"=EXCLUDED."TenantId",
                                    "UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            dCmd.Parameters.AddWithValue("id", targetId);
                            dCmd.Parameters.AddWithValue("pid", v2Pid);
                            dCmd.Parameters.AddWithValue("pname", pname);
                            dCmd.Parameters.AddWithValue("qid", qId);
                            dCmd.Parameters.AddWithValue("cidEnc", v2ConsultId);
                            dCmd.Parameters.AddWithValue("rxId", v2RxId);
                            dCmd.Parameters.AddWithValue("iname", genericName);
                            dCmd.Parameters.AddWithValue("dos", dosage);
                            dCmd.Parameters.AddWithValue("form", unit);
                            dCmd.Parameters.AddWithValue("qty", qty);
                            dCmd.Parameters.AddWithValue("sig", sig);
                            dCmd.Parameters.AddWithValue("ros", (object?)rosCat ?? "General");
                            dCmd.Parameters.AddWithValue("dby", dispByEff);
                            dCmd.Parameters.AddWithValue("dat", dispAtEff);
                            dCmd.Parameters.AddWithValue("cat", createdAt);
                            dCmd.Parameters.AddWithValue("uat", updatedAt);
                            dCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            dCmd.Parameters.AddWithValue("tid", v2TenantId);
                            dCmd.Parameters.AddWithValue("cid", v2ClinicId);
                            return dCmd;
                        }));
                    }
                }
            }

            foreach (var medId in orderedMedIds)
            {
                var row = medRowsById[medId];
                var v1RxId = row.MedId.ToString(CultureInfo.InvariantCulture);
                rxActiveForShield.Add(v1RxId);
                var v2RxId = DeterministicUuid.SharedPrescriptionId(v2ClinicId, row.MedId);
                var v2ConsultId = DeterministicUuid.SharedConsultationId(v2ClinicId, row.TicketId);
                medToConsult[v2RxId] = v2ConsultId;

                if (!RunSection("Prescription")) continue;

                var doc = row.HpId.HasValue && clinicians.TryGetValue(row.HpId.Value, out var c) ? c : new ClinicianSnapshot("Clinic Physician", null, null);
                var dispDateOnly = row.IsDispensed && row.DispAt.HasValue ? DateOnly.FromDateTime(row.DispAt.Value.ToOffset(ManilaOffset).DateTime) : (DateOnly?)null;
                var dispAtTs = row.IsDispensed ? (row.DispAt ?? row.CreatedAt) : (DateTimeOffset?)null;
                var dispQtyVal = row.IsDispensed ? row.Qty : (int?)null;

                var rxCanonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                {
                    ["genericName"] = row.GenericName,
                    ["brandName"] = row.BrandName,
                    ["dosage"] = row.Dosage,
                    ["sig"] = row.Sig,
                    ["quantity"] = row.Qty.ToString(CultureInfo.InvariantCulture),
                    ["durationDays"] = row.DurDays?.ToString(CultureInfo.InvariantCulture),
                    ["remarks"] = row.Notes,
                    ["philHealthDrugCode"] = row.DrugCode,
                    ["isDispensed"] = row.IsDispensed ? "true" : "false",
                    ["dispensedQuantity"] = dispQtyVal?.ToString(CultureInfo.InvariantCulture),
                    ["dispensedDate"] = dispDateOnly?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                    ["dispensingPersonnel"] = row.DispBy,
                    ["isClinicDispensed"] = row.IsDispensed ? "true" : "false"
                };
                if (hasRxSecurityCode)
                {
                    rxCanonical["uniquePrescriptionSecurityCode"] = row.SerialNumber;
                }

                var secColInsert = hasRxSecurityCode ? ",\"UniquePrescriptionSecurityCode\"" : string.Empty;
                var secColVal = hasRxSecurityCode ? ",@secCode" : string.Empty;
                var secColUpdate = hasRxSecurityCode ? "\"UniquePrescriptionSecurityCode\"=EXCLUDED.\"UniquePrescriptionSecurityCode\"," : string.Empty;

                rxCandidates.Add(new ChildSyncCandidate(v1RxId, v2RxId, null, rxCanonical, targetId =>
                {
                    var pCmd = new NpgsqlBatchCommand($"""
                        INSERT INTO public."Prescriptions" (
                            "Id","ConsultationEncounterId","GenericName","BrandName","Dosage","Form","Sig",
                            "Quantity","DurationDays","Refills","DoseQuantity","IsDangerousDrug","Remarks","PhilHealthDrugCode",
                            "Route","DoseUnit","Frequency","UnitPrice","TotalCost","PhilHealthCategory",
                            "PrescriptionDate","PrescribingPhysicianName","PrescribingPhysicianPrcNo",
                            "IsDispensed","DispensedQuantity","DispensedDate","DispensingPersonnel",
                            "IsGamotCovered","IsClinicDispensed","ClinicDispensedAt","ClinicDispensedBy","ClinicDispensedQuantity",
                            "RosCategory"{secColInsert},"CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                        ) VALUES (
                            @id,@cidEnc,@gen,@brand,@dos,@form,@sig,
                            @qty,@dur,0,0,false,@rem,@drugCode,
                            @route,@unit,@freq,@uprice,@tcost,@phCat,
                            @rxDate,@docName,@docPrc,
                            @isDisp,@dQty,@dDate,@dBy,
                            false,@isDisp,@dAt,@cDispBy,@cDispQty,
                            @ros{secColVal},@cat,@actor,@uat,@actor,false,@tid,@cid
                        ) ON CONFLICT ("Id") DO UPDATE SET
                            "GenericName"=EXCLUDED."GenericName","BrandName"=EXCLUDED."BrandName",
                            "Dosage"=EXCLUDED."Dosage","Sig"=EXCLUDED."Sig",
                            "Quantity"=EXCLUDED."Quantity","DurationDays"=EXCLUDED."DurationDays",
                            "Remarks"=EXCLUDED."Remarks","PhilHealthDrugCode"=EXCLUDED."PhilHealthDrugCode",
                            "IsDispensed"=EXCLUDED."IsDispensed","DispensedDate"=EXCLUDED."DispensedDate",
                            "DispensingPersonnel"=EXCLUDED."DispensingPersonnel","DispensedQuantity"=EXCLUDED."DispensedQuantity",
                            "IsClinicDispensed"=EXCLUDED."IsClinicDispensed","ClinicDispensedAt"=EXCLUDED."ClinicDispensedAt",
                            "ClinicDispensedBy"=EXCLUDED."ClinicDispensedBy","ClinicDispensedQuantity"=EXCLUDED."ClinicDispensedQuantity",
                            {secColUpdate}"TenantId"=EXCLUDED."TenantId",
                            "UpdatedAt"=now(),"UpdatedBy"=@actor
                        """);
                    pCmd.Parameters.AddWithValue("id", targetId);
                    pCmd.Parameters.AddWithValue("cidEnc", v2ConsultId);
                    pCmd.Parameters.AddWithValue("gen", row.GenericName);
                    pCmd.Parameters.AddWithValue("brand", (object?)row.BrandName ?? DBNull.Value);
                    pCmd.Parameters.AddWithValue("dos", row.Dosage);
                    pCmd.Parameters.AddWithValue("form", row.Unit);
                    pCmd.Parameters.AddWithValue("sig", row.Sig);
                    pCmd.Parameters.AddWithValue("qty", row.Qty);
                    pCmd.Parameters.AddWithValue("dur", (object?)row.DurDays ?? DBNull.Value);
                    pCmd.Parameters.AddWithValue("rem", (object?)row.Notes ?? DBNull.Value);
                    pCmd.Parameters.AddWithValue("drugCode", (object?)row.DrugCode ?? DBNull.Value);
                    pCmd.Parameters.AddWithValue("route", row.Route);
                    pCmd.Parameters.AddWithValue("unit", row.Unit);
                    pCmd.Parameters.AddWithValue("freq", row.Freq);
                    pCmd.Parameters.AddWithValue("uprice", (object?)row.UPrice ?? DBNull.Value);
                    pCmd.Parameters.AddWithValue("tcost", (object?)row.TCost ?? DBNull.Value);
                    pCmd.Parameters.AddWithValue("phCat", (object?)row.PhCat ?? DBNull.Value);
                    pCmd.Parameters.Add(new NpgsqlParameter("rxDate", NpgsqlDbType.Date) { Value = DateOnly.FromDateTime(row.CreatedAt.ToOffset(ManilaOffset).DateTime) });
                    pCmd.Parameters.AddWithValue("docName", doc.Name);
                    pCmd.Parameters.AddWithValue("docPrc", (object?)doc.PrcLicense ?? DBNull.Value);
                    pCmd.Parameters.AddWithValue("isDisp", row.IsDispensed);
                    pCmd.Parameters.Add(new NpgsqlParameter("dQty", NpgsqlDbType.Integer) { Value = (object?)dispQtyVal ?? DBNull.Value });
                    pCmd.Parameters.Add(new NpgsqlParameter("dDate", NpgsqlDbType.Date) { Value = (object?)dispDateOnly ?? DBNull.Value });
                    pCmd.Parameters.Add(new NpgsqlParameter("dAt", NpgsqlDbType.TimestampTz) { Value = (object?)dispAtTs ?? DBNull.Value });
                    pCmd.Parameters.Add(new NpgsqlParameter("dBy", NpgsqlDbType.Text) { Value = (object?)row.DispBy ?? DBNull.Value });
                    pCmd.Parameters.Add(new NpgsqlParameter("cDispBy", NpgsqlDbType.Varchar) { Value = (object?)row.DispBy ?? DBNull.Value });
                    pCmd.Parameters.Add(new NpgsqlParameter("cDispQty", NpgsqlDbType.Integer) { Value = (object?)dispQtyVal ?? DBNull.Value });
                    pCmd.Parameters.AddWithValue("ros", (object?)row.RosCat ?? DBNull.Value);
                    if (hasRxSecurityCode)
                    {
                        pCmd.Parameters.AddWithValue("secCode", (object?)row.SerialNumber ?? DBNull.Value);
                    }
                    pCmd.Parameters.AddWithValue("cat", row.CreatedAt);
                    pCmd.Parameters.AddWithValue("uat", row.UpdatedAt);
                    pCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                    pCmd.Parameters.AddWithValue("tid", v2TenantId);
                    pCmd.Parameters.AddWithValue("cid", v2ClinicId);
                    return pCmd;
                }));
            }

            if (RunSection("Prescription"))
            {
                var secSelect = hasRxSecurityCode ? ",\"UniquePrescriptionSecurityCode\"" : string.Empty;
                var rxOutcome = await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "Prescription", v2Pids, rxCandidates,
                    targetIds => LoadStringMapRowsAsync(v2, $"""
                        SELECT "Id","GenericName","BrandName","Dosage","Sig","Quantity","DurationDays",
                               "Remarks","PhilHealthDrugCode","IsDispensed","DispensedQuantity","DispensedDate","DispensingPersonnel","IsClinicDispensed"{secSelect}
                        FROM public."Prescriptions"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r =>
                        {
                            var map = new Dictionary<string, string?>(StringComparer.Ordinal)
                            {
                                ["genericName"] = GetStr(r, 1),
                                ["brandName"] = GetStr(r, 2),
                                ["dosage"] = GetStr(r, 3),
                                ["sig"] = GetStr(r, 4),
                                ["quantity"] = r.GetInt32(5).ToString(CultureInfo.InvariantCulture),
                                ["durationDays"] = r.IsDBNull(6) ? null : r.GetInt32(6).ToString(CultureInfo.InvariantCulture),
                                ["remarks"] = GetStr(r, 7),
                                ["philHealthDrugCode"] = GetStr(r, 8),
                                ["isDispensed"] = r.GetBoolean(9) ? "true" : "false",
                                ["dispensedQuantity"] = r.IsDBNull(10) ? null : r.GetInt32(10).ToString(CultureInfo.InvariantCulture),
                                ["dispensedDate"] = r.IsDBNull(11) ? null : r.GetFieldValue<DateOnly>(11).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                                ["dispensingPersonnel"] = GetStr(r, 12),
                                ["isClinicDispensed"] = r.GetBoolean(13) ? "true" : "false"
                            };
                            if (hasRxSecurityCode)
                            {
                                map["uniquePrescriptionSecurityCode"] = GetStr(r, 14);
                            }
                            return map;
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct, rxActiveForShield);

                if (!isDryRun && consultDispMeta.Count > 0)
                {
                    var writtenConsultIds = new HashSet<Guid>();
                    foreach (var writtenRxId in rxOutcome.WrittenTargetIds)
                    {
                        if (medToConsult.TryGetValue(writtenRxId, out var cId))
                        {
                            writtenConsultIds.Add(cId);
                        }
                    }

                    var consultIdsToInspect = consultDispMeta.Keys.ToArray();
                    var existingConsultRx = new Dictionary<Guid, (string? RxNo, string? DispStatus)>();
                    var consultRxSelect = hasConsultRxNumber
                        ? """SELECT "Id", "PrescriptionNumber", "RxDispenseStatus" FROM public."Consultations" WHERE "Id" = ANY(@ids) AND "IsDeleted" = false"""
                        : """SELECT "Id", NULL::text, "RxDispenseStatus" FROM public."Consultations" WHERE "Id" = ANY(@ids) AND "IsDeleted" = false""";
                    await using (var qCmd = new NpgsqlCommand(consultRxSelect, v2))
                    {
                        qCmd.Parameters.AddWithValue("ids", consultIdsToInspect);
                        await using var qr = await qCmd.ExecuteReaderAsync(ct);
                        while (await qr.ReadAsync(ct))
                        {
                            existingConsultRx[qr.GetGuid(0)] = (GetStr(qr, 1), GetStr(qr, 2));
                        }
                    }

                    var consultMetaBatch = new NpgsqlBatch(v2);
                    var updatedConsultIds = new List<Guid>();
                    foreach (var (v2ConsultId, dispMeta) in consultDispMeta)
                    {
                        if (!existingConsultRx.TryGetValue(v2ConsultId, out var existing)) continue;

                        var primarySerial = consultRxSerials.TryGetValue(v2ConsultId, out var sList) && sList.Count > 0
                            ? sList.OrderBy(s => s.RxId).First().Serial
                            : null;

                        var needsRxNoUpdate = hasConsultRxNumber &&
                            !string.IsNullOrWhiteSpace(primarySerial) &&
                            !string.Equals(existing.RxNo, primarySerial, StringComparison.OrdinalIgnoreCase) &&
                            (string.IsNullOrWhiteSpace(existing.RxNo) ||
                             existing.RxNo.StartsWith("RX-", StringComparison.OrdinalIgnoreCase) ||
                             forceV1OnConflict ||
                             IsForceRemigrate);

                        var needsDispUpgrade = dispMeta.AnyDispensed &&
                            string.Equals(existing.DispStatus, "Issued", StringComparison.OrdinalIgnoreCase);

                        var rxRowsWritten = writtenConsultIds.Contains(v2ConsultId);

                        if (!needsRxNoUpdate && !needsDispUpgrade && !rxRowsWritten) continue;

                        var setClauses = new List<string>();
                        if (needsRxNoUpdate) setClauses.Add("\"PrescriptionNumber\"=@rxNo");
                        if (needsDispUpgrade)
                        {
                            setClauses.Add("\"RxDispenseStatus\"='DispensedExternally'");
                            if (hasConsultRxDispensedAt && dispMeta.LatestDispensedAt.HasValue)
                            {
                                setClauses.Add("\"RxDispensedAt\"=COALESCE(\"RxDispensedAt\", @dispAt)");
                            }
                        }
                        if (hasConsultPortalAttestedAt) setClauses.Add("\"PortalAttestedAt\"=NULL");
                        if (hasConsultPatientDocSyncedAt) setClauses.Add("\"PatientDocumentSyncedAt\"=NULL");

                        if (setClauses.Count == 0) continue;

                        var uCmd = new NpgsqlBatchCommand($"""
                            UPDATE public."Consultations"
                            SET {string.Join(", ", setClauses)}, "UpdatedAt"=now(), "UpdatedBy"=@actor
                            WHERE "Id"=@cidEnc AND "IsDeleted"=false
                            """);
                        uCmd.Parameters.AddWithValue("cidEnc", v2ConsultId);
                        uCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                        if (needsRxNoUpdate) uCmd.Parameters.AddWithValue("rxNo", primarySerial!);
                        if (needsDispUpgrade && hasConsultRxDispensedAt && dispMeta.LatestDispensedAt.HasValue)
                        {
                            uCmd.Parameters.Add(new NpgsqlParameter("dispAt", NpgsqlDbType.TimestampTz) { Value = dispMeta.LatestDispensedAt.Value });
                        }
                        consultMetaBatch.BatchCommands.Add(uCmd);
                        updatedConsultIds.Add(v2ConsultId);
                    }

                    if (consultMetaBatch.BatchCommands.Count > 0)
                    {
                        await consultMetaBatch.ExecuteNonQueryAsync(ct);
                        await ClearStalePendingAttestationOutboxAsync(v2, updatedConsultIds, ct);
                    }
                }
            }

            if (RunSection("ClinicDispensingLog"))
            {
                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "ClinicDispensingLog", v2Pids, dispCandidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","ItemName","QuantityDispensed","DispensedByStaffName","DispensedAt"
                        FROM public."ClinicDispensingLogs"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["itemName"] = GetStr(r, 1),
                            ["quantityDispensed"] = r.GetInt32(2).ToString(CultureInfo.InvariantCulture),
                            ["dispensedByStaffName"] = GetStr(r, 3),
                            ["dispensedAt"] = (GetUtc(r, 4) ?? DateTimeOffset.MinValue).UtcDateTime.ToString("O", CultureInfo.InvariantCulture)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct, dispActiveForShield);
            }
        }
    }

    // -------------------------------------------------------------------------
    // Step 8: Unified Lab + Imaging + HeartStation Orders & Items
    // -------------------------------------------------------------------------
    private async Task SyncDiagnosticOrdersAsync(
        NpgsqlConnection v1,
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        List<int> cohortUserIds,
        Dictionary<int, string> patientNames,
        Dictionary<int, Guid> consultToQueue,
        Dictionary<int, ClinicianSnapshot> clinicians,
        bool isDryRun,
        bool forceV1OnConflict,
        SyncRunSummary summary,
        CancellationToken ct,
        string? targetEntityTypeFilter = null,
        string? targetV1IdFilter = null)
    {
        var v1ClinicId = binding.V1ClinicId!.Value;
        var v2ClinicId = binding.V2ClinicId!.Value;
        var v2TenantId = binding.V2TenantId!;
        var hasLabOrderPortalAttestedAt = await ColumnExistsAsync(v2, "LabOrders", "PortalAttestedAt", ct);
        var hasLabOrderPatientDocSyncedAt = await ColumnExistsAsync(v2, "LabOrders", "PatientDocumentSyncedAt", ct);
        var labOrderPortalAttestResetSql = string.Concat(
            hasLabOrderPortalAttestedAt ? "\"PortalAttestedAt\"=NULL," : string.Empty,
            hasLabOrderPatientDocSyncedAt ? "\"PatientDocumentSyncedAt\"=NULL," : string.Empty);
        bool RunSection(string et) => targetEntityTypeFilter is null || string.Equals(targetEntityTypeFilter, et, StringComparison.OrdinalIgnoreCase);

        await foreach (var chunk in EnumerateBatchesAsync(cohortUserIds, ct))
        {
            var ids = chunk.ToArray();
            var v2Pids = ids.Select(uid => DeterministicUuid.ClinicPatientId(v2ClinicId, uid)).ToArray();

            // Unified query across Lab, Imaging, and HeartStation requests
            const string orderSql = """
                SELECT 'lab' AS kind, r.id, cp."patientId", r."consultationTicketId", r."hpId", r."serialNumber", r.impression, NULL::text AS notes, r."createdAt", r."updatedAt"
                FROM public."ClinicLaboratoryRequest" r
                JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId"
                WHERE r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true AND cp."patientId" = ANY(@ids)
                UNION ALL
                SELECT 'img' AS kind, r.id, cp."patientId", r."consultationTicketId", r."hpId", r."serialNumber", r.impression, COALESCE(r.reason, r.history), r."createdAt", r."updatedAt"
                FROM public."ClinicImagingRequest" r
                JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId"
                WHERE r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true AND cp."patientId" = ANY(@ids)
                UNION ALL
                SELECT 'ecg' AS kind, r.id, cp."patientId", r."consultationTicketId", r."hpId", r."serialNumber", r.impression, COALESCE(r.reason, r.history), r."createdAt", r."updatedAt"
                FROM public."ClinicHeartStationRequest" r
                JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId"
                WHERE r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true AND cp."patientId" = ANY(@ids)
                """;

            var rawOrderRows = new List<(string Kind, int ReqId, int Uid, int? TicketId, int? HpId, string OrderNum, string? Diag, string? Notes, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt)>();
            await using (var cmd = new NpgsqlCommand(orderSql, v1))
            {
                cmd.Parameters.AddWithValue("cid", v1ClinicId);
                cmd.Parameters.AddWithValue("ids", ids);
                await using var r = await cmd.ExecuteReaderAsync(ct);
                while (await r.ReadAsync(ct))
                {
                    var kind = r.GetString(0);
                    var reqId = r.GetInt32(1);
                    var uid = r.GetInt32(2);
                    var ticketId = r.IsDBNull(3) ? (int?)null : r.GetInt32(3);
                    var hpId = r.IsDBNull(4) ? (int?)null : r.GetInt32(4);
                    var serial = SyncTransforms.Clean(GetStr(r, 5));
                    var diag = SyncTransforms.Clean(GetStr(r, 6));
                    var notes = string.Join(" | ", new[] { serial is not null ? $"Legacy Serial: {serial}" : null, SyncTransforms.Clean(GetStr(r, 7)) }.Where(x => x is not null));
                    var createdAt = GetUtc(r, 8) ?? DateTimeOffset.UtcNow;
                    var updatedAt = GetUtc(r, 9) ?? createdAt;
                    var orderNum = $"V1-{kind.ToUpperInvariant()}-{reqId}";
                    rawOrderRows.Add((kind, reqId, uid, ticketId, hpId, orderNum, diag, string.IsNullOrEmpty(notes) ? null : notes, createdAt, updatedAt));
                }
            }

            if (RunSection("LabOrder"))
            {
                var orderNumOwners = new Dictionary<string, Guid>(StringComparer.OrdinalIgnoreCase);
                if (rawOrderRows.Count > 0)
                {
                    await using var onCmd = new NpgsqlCommand("""
                        SELECT "OrderNumber", "Id"
                        FROM public."LabOrders"
                        WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false
                          AND "OrderNumber" = ANY(@onums)
                        """, v2);
                    onCmd.Parameters.AddWithValue("tids", GetAcceptableTenantIds(binding));
                    onCmd.Parameters.AddWithValue("cid", v2ClinicId);
                    onCmd.Parameters.AddWithValue("onums", rawOrderRows.Select(x => x.OrderNum).Distinct().ToArray());
                    await using var onr = await onCmd.ExecuteReaderAsync(ct);
                    while (await onr.ReadAsync(ct)) orderNumOwners[onr.GetString(0)] = onr.GetGuid(1);
                }

                var orderCandidates = new List<ChildSyncCandidate>();
                var orderActiveForShield = new HashSet<string>(StringComparer.Ordinal);
                foreach (var row in rawOrderRows)
                {
                    var v1Key = $"{row.Kind}:{row.ReqId}";
                    orderActiveForShield.Add(v1Key);
                    var v2OrderId = DeterministicUuid.SharedLabOrderId(v2ClinicId, row.Kind, row.ReqId);
                    var v2Pid = DeterministicUuid.ClinicPatientId(v2ClinicId, row.Uid);
                    Guid? v2ConsultId = row.TicketId.HasValue && consultToQueue.ContainsKey(row.TicketId.Value)
                        ? DeterministicUuid.SharedConsultationId(v2ClinicId, row.TicketId.Value) : null;
                    Guid? v2QueueId = row.TicketId.HasValue && consultToQueue.TryGetValue(row.TicketId.Value, out var q) ? q : null;
                    var doc = row.HpId.HasValue && clinicians.TryGetValue(row.HpId.Value, out var c) ? c : new ClinicianSnapshot("Clinic Physician", null, null);

                    var orderNum = row.OrderNum;
                    if (orderNumOwners.TryGetValue(orderNum, out var ownerId) && ownerId != v2OrderId)
                    {
                        orderNum = $"{orderNum}-{v2OrderId.ToString("N")[..4]}";
                    }

                    var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                    {
                        ["orderNumber"] = orderNum,
                        ["clinicalDiagnosis"] = row.Diag,
                        ["notes"] = row.Notes,
                        ["stage"] = "Issued"
                    };

                    orderCandidates.Add(new ChildSyncCandidate(v1Key, v2OrderId, null, canonical, targetId =>
                    {
                        var oCmd = new NpgsqlBatchCommand($"""
                            INSERT INTO public."LabOrders" (
                                "Id","OrderNumber","PatientId","PatientName","ConsultationId","QueueItemId",
                                "OrderedByDoctorName","RequestingPhysicianName","RequestingPhysicianPrcNo",
                                "OrderDate","Status","ClinicalDiagnosis","Notes","Stage","StageChangedAt","PaymentRequired","HasCriticalPanicAlert","IsSigned",
                                "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                            ) VALUES (
                                @id,@onum,@pid,@pname,@cidEnc,@qid,
                                @dname,@dname,@dprc,
                                @odate,'Completed',@diag,@notes,'Issued',@cat,false,false,true,
                                @cat,@actor,@uat,@actor,false,@tid,@cid
                            ) ON CONFLICT ("Id") DO UPDATE SET
                                "ClinicalDiagnosis"=EXCLUDED."ClinicalDiagnosis","Notes"=EXCLUDED."Notes",
                                "Stage"='Issued',"IsSigned"=true,"TenantId"=EXCLUDED."TenantId",{labOrderPortalAttestResetSql}
                                "UpdatedAt"=now(),"UpdatedBy"=@actor
                            """);
                        oCmd.Parameters.AddWithValue("id", targetId);
                        oCmd.Parameters.AddWithValue("onum", orderNum);
                        oCmd.Parameters.AddWithValue("pid", v2Pid);
                        oCmd.Parameters.AddWithValue("pname", patientNames.TryGetValue(row.Uid, out var pn) ? pn : "Patient");
                        oCmd.Parameters.AddWithValue("cidEnc", (object?)v2ConsultId ?? DBNull.Value);
                        oCmd.Parameters.AddWithValue("qid", (object?)v2QueueId ?? DBNull.Value);
                        oCmd.Parameters.AddWithValue("dname", doc.Name);
                        oCmd.Parameters.AddWithValue("dprc", (object?)doc.PrcLicense ?? DBNull.Value);
                        oCmd.Parameters.AddWithValue("odate", row.CreatedAt);
                        oCmd.Parameters.AddWithValue("diag", (object?)row.Diag ?? DBNull.Value);
                        oCmd.Parameters.AddWithValue("notes", (object?)row.Notes ?? DBNull.Value);
                        oCmd.Parameters.AddWithValue("cat", row.CreatedAt);
                        oCmd.Parameters.AddWithValue("uat", row.UpdatedAt);
                        oCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                        oCmd.Parameters.AddWithValue("tid", v2TenantId);
                        oCmd.Parameters.AddWithValue("cid", v2ClinicId);
                        return oCmd;
                    }));
                }

                var labOrderOutcome = await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "LabOrder", v2Pids, orderCandidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","OrderNumber","ClinicalDiagnosis","Notes","Stage"
                        FROM public."LabOrders"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["orderNumber"] = GetStr(r, 1),
                            ["clinicalDiagnosis"] = GetStr(r, 2),
                            ["notes"] = GetStr(r, 3),
                            ["stage"] = GetStr(r, 4)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct, orderActiveForShield);
                if (!isDryRun && labOrderOutcome.WrittenTargetIds.Count > 0)
                {
                    await ClearStalePendingAttestationOutboxAsync(v2, labOrderOutcome.WrittenTargetIds, ct);
                }
            }

            if (RunSection("LabOrderItem"))
            {
                const string itemSql = """
                    SELECT 'lab' AS kind, rp.id, r.id AS req_id, COALESCE(p.name, 'Laboratory Test'), COALESCE(p.category, 'Laboratory'), p."rvsCode", NULL::text
                    FROM public."ClinicLaboratoryRequestProcedure" rp
                    JOIN public."ClinicLaboratoryRequest" r ON r.id = rp."clinicLaboratoryRequestId"
                    JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId"
                    LEFT JOIN public."ClinicLaboratoryProcedure" p ON p.id = rp."clinicLaboratoryProcedureId"
                    WHERE r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true AND cp."patientId" = ANY(@ids)
                    UNION ALL
                    SELECT 'img' AS kind, rp.id, r.id AS req_id, COALESCE(p.name, 'Imaging Study'), COALESCE(p.category, 'Imaging'), p."rvsCode", concat_ws(' - ', rp."bodyPart", rp.notes)
                    FROM public."ClinicImagingRequestProcedure" rp
                    JOIN public."ClinicImagingRequest" r ON r.id = rp."clinicImagingRequestId"
                    JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId"
                    LEFT JOIN public."ClinicImagingProcedure" p ON p.id = rp."clinicImagingProcedureId"
                    WHERE r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true AND cp."patientId" = ANY(@ids)
                    UNION ALL
                    SELECT 'ecg' AS kind, rp.id, r.id AS req_id, COALESCE(p.name, 'Cardiology / ECG'), COALESCE(p.category, 'Cardiology'), p."rvsCode", NULL::text
                    FROM public."ClinicHeartStationRequestProcedure" rp
                    JOIN public."ClinicHeartStationRequest" r ON r.id = rp."clinicHeartStationRequestId"
                    JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId"
                    LEFT JOIN public."ClinicHeartStationProcedure" p ON p.id = rp."clinicHeartStationProcedureId"
                    WHERE r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true AND cp."patientId" = ANY(@ids)
                    """;

                var itemCandidates = new List<ChildSyncCandidate>();
                var itemActiveForShield = new HashSet<string>(StringComparer.Ordinal);
                await using (var cmd = new NpgsqlCommand(itemSql, v1))
                {
                    cmd.Parameters.AddWithValue("cid", v1ClinicId);
                    cmd.Parameters.AddWithValue("ids", ids);
                    await using var r = await cmd.ExecuteReaderAsync(ct);
                    while (await r.ReadAsync(ct))
                    {
                        var kind = r.GetString(0);
                        var rpId = r.GetInt32(1);
                        var reqId = r.GetInt32(2);
                        var v1Key = $"{kind}:{rpId}";
                        itemActiveForShield.Add(v1Key);
                        var v2ItemId = DeterministicUuid.SharedLabOrderItemId(v2ClinicId, kind, rpId);
                        var v2OrderId = DeterministicUuid.SharedLabOrderId(v2ClinicId, kind, reqId);
                        var testName = SyncTransforms.CleanRequired(GetStr(r, 3), "Diagnostic Procedure", 150);
                        var category = SyncTransforms.CleanRequired(GetStr(r, 4), "Laboratory", 50);
                        var inst = SyncTransforms.Clean(GetStr(r, 6));
                        var tcode = SyncTransforms.Clean(GetStr(r, 5), 20);

                        var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["testName"] = testName,
                            ["category"] = category,
                            ["instructions"] = inst,
                            ["testCode"] = tcode
                        };

                        itemCandidates.Add(new ChildSyncCandidate(v1Key, v2ItemId, null, canonical, targetId =>
                        {
                            var iCmd = new NpgsqlBatchCommand("""
                                INSERT INTO public."LabOrderItems" (
                                    "Id","LabOrderId","TestName","Category","Instructions","Status","TestCode",
                                    "IsPhysicianRecommended","IsDoneOutsideFacility",
                                    "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                                ) VALUES (
                                    @id,@oid,@tname,@catName,@inst,'Completed',@tcode,
                                    true,false,
                                    now(),@actor,now(),@actor,false,@tid,@cid
                                ) ON CONFLICT ("Id") DO UPDATE SET
                                    "TestName"=EXCLUDED."TestName","Instructions"=EXCLUDED."Instructions","TestCode"=EXCLUDED."TestCode",
                                    "UpdatedAt"=now(),"UpdatedBy"=@actor
                                """);
                            iCmd.Parameters.AddWithValue("id", targetId);
                            iCmd.Parameters.AddWithValue("oid", v2OrderId);
                            iCmd.Parameters.AddWithValue("tname", testName);
                            iCmd.Parameters.AddWithValue("catName", category);
                            iCmd.Parameters.AddWithValue("inst", (object?)inst ?? DBNull.Value);
                            iCmd.Parameters.AddWithValue("tcode", (object?)tcode ?? DBNull.Value);
                            iCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                            iCmd.Parameters.AddWithValue("tid", v2TenantId);
                            iCmd.Parameters.AddWithValue("cid", v2ClinicId);
                            return iCmd;
                        }));
                    }
                }

                await ExecuteChildSyncBatchAsync(
                    v2, binding, runId, "LabOrderItem", v2Pids, itemCandidates,
                    targetIds => LoadStringMapRowsAsync(v2, """
                        SELECT "Id","TestName","Category","Instructions","TestCode"
                        FROM public."LabOrderItems"
                        WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                        """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                        {
                            ["testName"] = GetStr(r, 1),
                            ["category"] = GetStr(r, 2),
                            ["instructions"] = GetStr(r, 3),
                            ["testCode"] = GetStr(r, 4)
                        }, ct),
                    isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct, itemActiveForShield);
            }
        }
    }

    // -------------------------------------------------------------------------
    // Step 9: Medical Certificates
    // -------------------------------------------------------------------------
    private async Task SyncMedicalCertificatesAsync(
        NpgsqlConnection v1,
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        List<int> cohortUserIds,
        Dictionary<int, string> patientNames,
        Dictionary<int, Guid> consultToQueue,
        Dictionary<int, ClinicianSnapshot> clinicians,
        bool isDryRun,
        bool forceV1OnConflict,
        SyncRunSummary summary,
        CancellationToken ct,
        string? targetV1IdFilter = null)
    {
        var v1ClinicId = binding.V1ClinicId!.Value;
        var v2ClinicId = binding.V2ClinicId!.Value;
        var v2TenantId = binding.V2TenantId!;
        var hasMcPortalAttestedAt = await ColumnExistsAsync(v2, "MedicalCertificates", "PortalAttestedAt", ct);
        var hasMcPatientDocSyncedAt = await ColumnExistsAsync(v2, "MedicalCertificates", "PatientDocumentSyncedAt", ct);
        var mcPortalAttestResetSql = string.Concat(
            hasMcPortalAttestedAt ? "\"PortalAttestedAt\"=NULL," : string.Empty,
            hasMcPatientDocSyncedAt ? "\"PatientDocumentSyncedAt\"=NULL," : string.Empty);

        await foreach (var chunk in EnumerateBatchesAsync(cohortUserIds, ct))
        {
            var ids = chunk.ToArray();
            var v2Pids = ids.Select(uid => DeterministicUuid.ClinicPatientId(v2ClinicId, uid)).ToArray();

            const string sql = """
                SELECT mc.id, cp."patientId", mc."consultationTicketId", mc."hpId", mc."serialNumber",
                       mc.impression, mc.remarks, mc."createdAt", mc."updatedAt",
                       mr.name AS reason_name, mf.name AS finding_name, mcl.name AS class_name
                FROM public."ClinicMedicalCertificate" mc
                JOIN public."ClinicPatient" cp ON cp.id = mc."clinicPatientId"
                LEFT JOIN public."MedicalCertificateReason" mr ON mr.id = mc."reasonId"
                LEFT JOIN public."MedicalCertificateFinding" mf ON mf.id = mc."findingId"
                LEFT JOIN public."MedicalCertificateClassification" mcl ON mcl.id = mc."classificationId"
                WHERE mc."clinicId" = @cid AND mc."deletedAt" IS NULL AND mc."isActive" = true
                  AND cp."patientId" = ANY(@ids)
                ORDER BY mc.id ASC
                """;

            var rawMcRows = new List<(
                int McId, int Uid, int? TicketId, int? HpId, string CertNum,
                string Diagnosis, string? Findings, string Purpose, string Fitness, string? Remarks,
                DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt, DateOnly IssueDate)>();

            await using (var cmd = new NpgsqlCommand(sql, v1))
            {
                cmd.Parameters.AddWithValue("cid", v1ClinicId);
                cmd.Parameters.AddWithValue("ids", ids);
                await using var r = await cmd.ExecuteReaderAsync(ct);
                while (await r.ReadAsync(ct))
                {
                    var mcId = r.GetInt32(0);
                    var uid = r.GetInt32(1);
                    var ticketId = r.IsDBNull(2) ? (int?)null : r.GetInt32(2);
                    var hpId = r.IsDBNull(3) ? (int?)null : r.GetInt32(3);
                    var serial = SyncTransforms.Clean(GetStr(r, 4), 40);
                    var certNum = serial is not null ? $"{serial}-V1-{mcId}" : $"V1-MC-{mcId:D6}";
                    if (certNum.Length > 50) certNum = $"V1-MC-{mcId:D6}";

                    var createdAt = GetUtc(r, 7) ?? DateTimeOffset.UtcNow;
                    var updatedAt = GetUtc(r, 8) ?? createdAt;
                    var issueDate = DateOnly.FromDateTime(createdAt.ToOffset(ManilaOffset).DateTime);
                    var diagnosis = SyncTransforms.CleanRequired(GetStr(r, 5), "Medical Evaluation", 1000);
                    var findings = SyncTransforms.Clean(GetStr(r, 10));
                    var rawReason = SyncTransforms.Clean(GetStr(r, 9));
                    var purpose = SyncTransforms.CleanRequired(rawReason, "Medical Clearance", 50);
                    var fitness = SyncTransforms.MapFitnessStatus(GetStr(r, 11));
                    var rawRemarks = SyncTransforms.Clean(GetStr(r, 6));
                    string? remarks = rawRemarks;
                    if (rawReason is not null && rawReason.Length > 50)
                    {
                        remarks = rawRemarks is not null
                            ? $"Reason: {rawReason}\n{rawRemarks}"
                            : $"Reason: {rawReason}";
                    }

                    rawMcRows.Add((mcId, uid, ticketId, hpId, certNum, diagnosis, findings, purpose, fitness, remarks, createdAt, updatedAt, issueDate));
                }
            }

            var certNumOwners = new Dictionary<string, Guid>(StringComparer.OrdinalIgnoreCase);
            if (rawMcRows.Count > 0)
            {
                await using var cnCmd = new NpgsqlCommand("""
                    SELECT "CertificateNumber", "Id"
                    FROM public."MedicalCertificates"
                    WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false
                      AND "CertificateNumber" = ANY(@cnums)
                    """, v2);
                cnCmd.Parameters.AddWithValue("tids", GetAcceptableTenantIds(binding));
                cnCmd.Parameters.AddWithValue("cid", v2ClinicId);
                cnCmd.Parameters.AddWithValue("cnums", rawMcRows.Select(x => x.CertNum).Distinct().ToArray());
                await using var cnr = await cnCmd.ExecuteReaderAsync(ct);
                while (await cnr.ReadAsync(ct)) certNumOwners[cnr.GetString(0)] = cnr.GetGuid(1);
            }

            var mcCandidates = new List<ChildSyncCandidate>();
            var mcActiveForShield = new HashSet<string>(StringComparer.Ordinal);
            foreach (var row in rawMcRows)
            {
                var v1IdStr = row.McId.ToString(CultureInfo.InvariantCulture);
                mcActiveForShield.Add(v1IdStr);
                var v2McId = DeterministicUuid.SharedMedicalCertificateId(v2ClinicId, row.McId);
                var v2Pid = DeterministicUuid.ClinicPatientId(v2ClinicId, row.Uid);
                Guid? v2ConsultId = row.TicketId.HasValue && consultToQueue.ContainsKey(row.TicketId.Value)
                    ? DeterministicUuid.SharedConsultationId(v2ClinicId, row.TicketId.Value) : null;
                Guid? v2QueueId = row.TicketId.HasValue && consultToQueue.TryGetValue(row.TicketId.Value, out var q) ? q : null;
                var doc = row.HpId.HasValue && clinicians.TryGetValue(row.HpId.Value, out var c) ? c : new ClinicianSnapshot("Clinic Physician", null, null);
                var docId = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"v1_hp:{row.HpId ?? 0}");

                var certNum = row.CertNum;
                if (certNumOwners.TryGetValue(certNum, out var ownerId) && ownerId != v2McId)
                {
                    certNum = $"V1-MC-{row.McId}-{v2McId.ToString("N")[..4]}";
                    if (certNum.Length > 50) certNum = certNum[..50];
                }

                var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                {
                    ["certificateNumber"] = certNum,
                    ["diagnosis"] = row.Diagnosis,
                    ["clinicalFindings"] = row.Findings,
                    ["fitnessStatus"] = row.Fitness,
                    ["purpose"] = row.Purpose,
                    ["remarks"] = row.Remarks
                };

                mcCandidates.Add(new ChildSyncCandidate(v1IdStr, v2McId, null, canonical, targetId =>
                {
                    var mCmd = new NpgsqlBatchCommand($"""
                        INSERT INTO public."MedicalCertificates" (
                            "Id","CertificateNumber","PatientId","PatientName","ConsultationId","QueueItemId",
                            "DoctorId","DoctorName","PrcLicenseNumber","PtrNumber","IssueDate",
                            "Diagnosis","ClinicalFindings","FitnessStatus","Purpose","Remarks",
                            "IsSigned","SignedAt","SecurityDigest",
                            "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                        ) VALUES (
                            @id,@cnum,@pid,@pname,@cidEnc,@qid,
                            @did,@dname,@dprc,@dptr,@idate,
                            @diag,@find,@fit,@purp,@rem,
                            true,@cat,@dig,
                            @cat,@actor,@uat,@actor,false,@tid,@cid
                        ) ON CONFLICT ("Id") DO UPDATE SET
                            "Diagnosis"=EXCLUDED."Diagnosis","ClinicalFindings"=EXCLUDED."ClinicalFindings",
                            "FitnessStatus"=EXCLUDED."FitnessStatus","Purpose"=EXCLUDED."Purpose",
                            "Remarks"=EXCLUDED."Remarks","IsSigned"=true,
                            "SignedAt"=COALESCE(public."MedicalCertificates"."SignedAt", EXCLUDED."SignedAt"),
                            "TenantId"=EXCLUDED."TenantId",{mcPortalAttestResetSql}
                            "UpdatedAt"=now(),"UpdatedBy"=@actor
                        """);
                    mCmd.Parameters.AddWithValue("id", targetId);
                    mCmd.Parameters.AddWithValue("cnum", certNum);
                    mCmd.Parameters.AddWithValue("pid", v2Pid);
                    mCmd.Parameters.AddWithValue("pname", patientNames.TryGetValue(row.Uid, out var pn) ? pn : "Patient");
                    mCmd.Parameters.AddWithValue("cidEnc", (object?)v2ConsultId ?? DBNull.Value);
                    mCmd.Parameters.AddWithValue("qid", (object?)v2QueueId ?? DBNull.Value);
                    mCmd.Parameters.AddWithValue("did", docId);
                    mCmd.Parameters.AddWithValue("dname", doc.Name);
                    mCmd.Parameters.AddWithValue("dprc", doc.PrcLicense ?? "LEGACY-V1");
                    mCmd.Parameters.AddWithValue("dptr", (object?)doc.PtrNumber ?? DBNull.Value);
                    mCmd.Parameters.Add(new NpgsqlParameter("idate", NpgsqlDbType.Date) { Value = row.IssueDate });
                    mCmd.Parameters.AddWithValue("diag", row.Diagnosis);
                    mCmd.Parameters.AddWithValue("find", (object?)row.Findings ?? DBNull.Value);
                    mCmd.Parameters.AddWithValue("fit", row.Fitness);
                    mCmd.Parameters.AddWithValue("purp", row.Purpose);
                    mCmd.Parameters.AddWithValue("rem", (object?)row.Remarks ?? DBNull.Value);
                    // Leave SecurityDigest NULL on v1 migration so clinic-api computes the canonical SEC-SHA256-* HMAC digest and stages portal attestation
                    mCmd.Parameters.Add(new NpgsqlParameter("dig", NpgsqlDbType.Text) { Value = DBNull.Value });
                    mCmd.Parameters.AddWithValue("cat", row.CreatedAt);
                    mCmd.Parameters.AddWithValue("uat", row.UpdatedAt);
                    mCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                    mCmd.Parameters.AddWithValue("tid", v2TenantId);
                    mCmd.Parameters.AddWithValue("cid", v2ClinicId);
                    return mCmd;
                }));
            }

            var mcOutcome = await ExecuteChildSyncBatchAsync(
                v2, binding, runId, "MedicalCertificate", v2Pids, mcCandidates,
                targetIds => LoadStringMapRowsAsync(v2, """
                    SELECT "Id","CertificateNumber","Diagnosis","ClinicalFindings","FitnessStatus","Purpose","Remarks"
                    FROM public."MedicalCertificates"
                    WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                    """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                    {
                        ["certificateNumber"] = GetStr(r, 1),
                        ["diagnosis"] = GetStr(r, 2),
                        ["clinicalFindings"] = GetStr(r, 3),
                        ["fitnessStatus"] = GetStr(r, 4),
                        ["purpose"] = GetStr(r, 5),
                        ["remarks"] = GetStr(r, 6)
                    }, ct),
                isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct, mcActiveForShield);
            if (!isDryRun && mcOutcome.WrittenTargetIds.Count > 0)
            {
                await ClearStalePendingAttestationOutboxAsync(v2, mcOutcome.WrittenTargetIds, ct);
            }
        }
    }

    // -------------------------------------------------------------------------
    // Step 10: Clinic/Org Non-Private RecordAttachments (STRICTLY EXCLUDES PRIVATE!)
    // -------------------------------------------------------------------------
    private async Task SyncClinicRecordAttachmentsAsync(
        NpgsqlConnection v1,
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        List<int> cohortUserIds,
        Dictionary<int, string> fileTypes,
        bool isDryRun,
        bool forceV1OnConflict,
        SyncRunSummary summary,
        CancellationToken ct,
        string? targetV1IdFilter = null)
    {
        var v1ClinicId = binding.V1ClinicId!.Value;
        var v1OrgId = binding.V1OrgId;
        var v2ClinicId = binding.V2ClinicId!.Value;
        var v2TenantId = binding.V2TenantId!;
        var hasClinicOrgTable = await TableExistsAsync(v1, "ClinicOrganization", ct);
        var hasApptAttTable = await TableExistsAsync(v1, "AppointmentAttachment", ct);
        var hasFolderActiveCols = await ColumnExistsAsync(v1, "Folder", "deletedAt", ct) &&
                                  await ColumnExistsAsync(v1, "Folder", "isActive", ct);

        var omrfFilter = hasClinicOrgTable
            ? """
              JOIN public."ClinicOrganization" co ON co."organizationId" = om."organizationId"
              WHERE omrf."fileId" = f.id
                AND om."organizationId" = @oid
                AND co."clinicId" = @cid
                AND (
                    fs.privacy::text = 'PUBLIC'
                    OR NOT EXISTS (
                        SELECT 1 FROM public."ClinicOrganization" co2
                        WHERE co2."organizationId" = om."organizationId" AND co2."clinicId" <> @cid
                    )
                )
              """
            : """
              WHERE omrf."fileId" = f.id AND om."organizationId" = @oid
              """;

        var folderActiveFilter = hasFolderActiveCols
            ? """AND (f."folderId" IS NULL OR (fo.id IS NOT NULL AND fo."deletedAt" IS NULL AND fo."isActive" = true))"""
            : string.Empty;

        await foreach (var chunk in EnumerateBatchesAsync(cohortUserIds, ct))
        {
            var ids = chunk.ToArray();
            var v2Pids = ids.Select(uid => DeterministicUuid.ClinicPatientId(v2ClinicId, uid)).ToArray();
            var attCandidates = new List<ChildSyncCandidate>();
            var attActiveForShield = new HashSet<string>(StringComparer.Ordinal);

            // Strict privacy boundary: ONLY files explicitly shared with Clinic or submitted as Org requirement files for that clinic,
            // AND NEVER FileSetting.privacy = 'PRIVATE' OR FolderSetting.privacy = 'PRIVATE', nor files in deleted/inactive Folders.
            var sql = $"""
                SELECT DISTINCT f.id, fo."userId", f."fileTypeId", f.name, f.size, f.url, f."mimeType", f."dateTaken", f."createdAt", f."updatedAt"
                FROM public."File" f
                LEFT JOIN public."Folder" fo ON fo.id = f."folderId"
                LEFT JOIN public."FileSetting" fs ON fs."fileId" = f.id
                LEFT JOIN public."FolderSetting" fos ON fos."folderId" = fo.id
                WHERE f."isActive" = true AND f."deletedAt" IS NULL
                  {folderActiveFilter}
                  AND f.url IS NOT NULL AND trim(f.url) <> ''
                  AND fo."userId" = ANY(@ids)
                  AND COALESCE(fs.privacy::text, 'PRIVATE') <> 'PRIVATE'
                  AND COALESCE(fos.privacy::text, 'CLINIC') <> 'PRIVATE'
                  AND (
                      fs."scopeClinicId" = @cid
                      OR fos."scopeClinicId" = @cid
                      OR EXISTS (SELECT 1 FROM public."FileClinicShare" fcs WHERE fcs."fileSettingId" = fs.id AND fcs."clinicId" = @cid)
                      OR EXISTS (SELECT 1 FROM public."FolderClinicShare" flcs WHERE flcs."folderSettingId" = fos.id AND flcs."clinicId" = @cid)
                      OR (@oid IS NOT NULL AND EXISTS (
                          SELECT 1 FROM public."OrgMemberRequirementFile" omrf
                          JOIN public."OrganizationMember" om ON om.id = omrf."orgMemberId"
                          {omrfFilter}
                      ))
                  )
                ORDER BY f.id ASC
                """;

            await using (var cmd = new NpgsqlCommand(sql, v1))
            {
                cmd.Parameters.AddWithValue("ids", ids);
                cmd.Parameters.AddWithValue("cid", v1ClinicId);
                cmd.Parameters.Add(new NpgsqlParameter("oid", NpgsqlDbType.Integer) { Value = (object?)v1OrgId ?? DBNull.Value });
                await using var r = await cmd.ExecuteReaderAsync(ct);
                while (await r.ReadAsync(ct))
                {
                    var fileId = r.GetInt32(0);
                    var uid = r.GetInt32(1);
                    var ftId = r.IsDBNull(2) ? (int?)null : r.GetInt32(2);
                    var ftName = ftId.HasValue && fileTypes.TryGetValue(ftId.Value, out var n) ? n : null;
                    var v2AttId = DeterministicUuid.ClinicAttachmentFromFileId(v2ClinicId, fileId);
                    var v2Pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                    var fname = SyncTransforms.CleanRequired(GetStr(r, 3), $"file-{fileId}", 255);
                    var url = SyncTransforms.CleanRequired(GetStr(r, 5), "", 2000);
                    if (string.IsNullOrEmpty(url)) continue;

                    var v1Key = $"file:{fileId}";
                    attActiveForShield.Add(v1Key);
                    var rtype = SyncTransforms.MapClinicRecordAttachmentType(ftName);
                    var titleRaw = ftName is not null ? $"{ftName}: {fname}" : fname;
                    var title = titleRaw.Length > 200 ? titleRaw[..200] : titleRaw;
                    var ctype = SyncTransforms.CleanRequired(GetStr(r, 6), "application/octet-stream", 100);
                    var fsize = r.IsDBNull(4) ? 0L : Math.Max(0L, r.GetInt64(4));
                    var createdAt = GetUtc(r, 8) ?? DateTimeOffset.UtcNow;
                    var updatedAt = GetUtc(r, 9) ?? createdAt;
                    var docDate = DateOnly.FromDateTime((GetUtc(r, 7) ?? createdAt).ToOffset(ManilaOffset).DateTime);

                    var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                    {
                        ["recordType"] = rtype,
                        ["title"] = title,
                        ["fileName"] = fname,
                        ["contentType"] = ctype,
                        ["storageUri"] = url
                    };

                    attCandidates.Add(new ChildSyncCandidate(v1Key, v2AttId, null, canonical, targetId =>
                    {
                        var aCmd = new NpgsqlBatchCommand("""
                            INSERT INTO public."RecordAttachments" (
                                "Id","PatientId","RecordType","Title","FileName","ContentType","FileSizeBytes",
                                "StorageUri","DocumentDate","VerificationStatus","EncryptionAlgorithm",
                                "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                            ) VALUES (
                                @id,@pid,@rtype,@title,@fname,@ctype,@fsize,
                                @uri,@ddate,'Verified','NONE',
                                @cat,@actor,@uat,@actor,false,@tid,@cid
                            ) ON CONFLICT ("Id") DO UPDATE SET
                                "RecordType"=EXCLUDED."RecordType","Title"=EXCLUDED."Title","FileName"=EXCLUDED."FileName",
                                "ContentType"=CASE WHEN COALESCE(public."RecordAttachments"."EncryptionAlgorithm", 'NONE') = 'NONE' THEN EXCLUDED."ContentType" ELSE public."RecordAttachments"."ContentType" END,
                                "StorageUri"=CASE WHEN COALESCE(public."RecordAttachments"."EncryptionAlgorithm", 'NONE') = 'NONE' THEN EXCLUDED."StorageUri" ELSE public."RecordAttachments"."StorageUri" END,
                                "UpdatedAt"=now(),"UpdatedBy"=@actor
                            """);
                        aCmd.Parameters.AddWithValue("id", targetId);
                        aCmd.Parameters.AddWithValue("pid", v2Pid);
                        aCmd.Parameters.AddWithValue("rtype", rtype);
                        aCmd.Parameters.AddWithValue("title", title);
                        aCmd.Parameters.AddWithValue("fname", fname);
                        aCmd.Parameters.AddWithValue("ctype", ctype);
                        aCmd.Parameters.AddWithValue("fsize", fsize);
                        aCmd.Parameters.AddWithValue("uri", url);
                        aCmd.Parameters.Add(new NpgsqlParameter("ddate", NpgsqlDbType.Date) { Value = docDate });
                        aCmd.Parameters.AddWithValue("cat", createdAt);
                        aCmd.Parameters.AddWithValue("uat", updatedAt);
                        aCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                        aCmd.Parameters.AddWithValue("tid", v2TenantId);
                        aCmd.Parameters.AddWithValue("cid", v2ClinicId);
                        return aCmd;
                    }));
                }
            }

            if (hasApptAttTable)
            {
                const string apptAttSql = """
                    SELECT aa.id, ar."userId", aa.name, aa.url, a."createdAt"
                    FROM public."AppointmentAttachment" aa
                    JOIN public."Appointment" a ON a.id = aa."appointmentId"
                    JOIN public."AppointmentRequester" ar ON ar."appointmentId" = a.id
                    WHERE a."clinicId" = @cid AND a."deletedAt" IS NULL AND ar."userId" = ANY(@ids)
                      AND aa.url IS NOT NULL AND trim(aa.url) <> ''
                    """;
                await using var cmd = new NpgsqlCommand(apptAttSql, v1);
                cmd.Parameters.AddWithValue("cid", v1ClinicId);
                cmd.Parameters.AddWithValue("ids", ids);
                await using var r = await cmd.ExecuteReaderAsync(ct);
                while (await r.ReadAsync(ct))
                {
                    var aaId = r.GetInt32(0);
                    var uid = r.GetInt32(1);
                    var v2AttId = DeterministicUuid.ClinicAttachmentFromApptAttachmentId(v2ClinicId, aaId);
                    var v2Pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                    var fname = SyncTransforms.CleanRequired(GetStr(r, 2), $"appointment-attachment-{aaId}", 255);
                    var title = fname.Length > 200 ? fname[..200] : fname;
                    var url = SyncTransforms.CleanRequired(GetStr(r, 3), "", 2000);
                    if (string.IsNullOrEmpty(url)) continue;
                    var createdAt = GetUtc(r, 4) ?? DateTimeOffset.UtcNow;
                    var v1Key = $"appt_att:{aaId}";
                    attActiveForShield.Add(v1Key);

                    var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                    {
                        ["recordType"] = "Other",
                        ["title"] = title,
                        ["fileName"] = fname,
                        ["contentType"] = "application/octet-stream",
                        ["storageUri"] = url
                    };

                    attCandidates.Add(new ChildSyncCandidate(v1Key, v2AttId, null, canonical, targetId =>
                    {
                        var aCmd = new NpgsqlBatchCommand("""
                            INSERT INTO public."RecordAttachments" (
                                "Id","PatientId","RecordType","Title","FileName","ContentType","FileSizeBytes",
                                "StorageUri","DocumentDate","VerificationStatus","EncryptionAlgorithm",
                                "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                            ) VALUES (
                                @id,@pid,'Other',@title,@fname,'application/octet-stream',0,
                                @uri,@ddate,'Verified','NONE',
                                @cat,@actor,@cat,@actor,false,@tid,@cid
                            ) ON CONFLICT ("Id") DO UPDATE SET
                                "Title"=EXCLUDED."Title","FileName"=EXCLUDED."FileName",
                                "StorageUri"=CASE WHEN COALESCE(public."RecordAttachments"."EncryptionAlgorithm", 'NONE') = 'NONE' THEN EXCLUDED."StorageUri" ELSE public."RecordAttachments"."StorageUri" END,
                                "UpdatedAt"=now(),"UpdatedBy"=@actor
                            """);
                        aCmd.Parameters.AddWithValue("id", targetId);
                        aCmd.Parameters.AddWithValue("pid", v2Pid);
                        aCmd.Parameters.AddWithValue("title", title);
                        aCmd.Parameters.AddWithValue("fname", fname);
                        aCmd.Parameters.AddWithValue("uri", url);
                        aCmd.Parameters.Add(new NpgsqlParameter("ddate", NpgsqlDbType.Date) { Value = DateOnly.FromDateTime(createdAt.ToOffset(ManilaOffset).DateTime) });
                        aCmd.Parameters.AddWithValue("cat", createdAt);
                        aCmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                        aCmd.Parameters.AddWithValue("tid", v2TenantId);
                        aCmd.Parameters.AddWithValue("cid", v2ClinicId);
                        return aCmd;
                    }));
                }
            }

            var encryptedAttachmentIds = new HashSet<Guid>();
            var attOutcome = await ExecuteChildSyncBatchAsync(
                v2, binding, runId, "RecordAttachment", v2Pids, attCandidates,
                targetIds => LoadRecordAttachmentStatesAsync(v2, targetIds, encryptedAttachmentIds, ct),
                isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct, attActiveForShield);

            if (!isDryRun && attOutcome.WrittenV1Ids.Count > 0 && encryptedAttachmentIds.Count > 0)
            {
                var baselineUpdates = attCandidates
                    .Where(c => attOutcome.WrittenV1Ids.Contains(c.V1Id) &&
                                encryptedAttachmentIds.Contains(c.AdoptedV2Id ?? c.DeterministicV2Id))
                    .Select(c => new MigratedStorageBaselineUpdate(
                        TargetEntityId: c.AdoptedV2Id ?? c.DeterministicV2Id,
                        SourceUrl: c.CanonicalFields.GetValueOrDefault("storageUri") ?? string.Empty,
                        SourceContentType: c.CanonicalFields.GetValueOrDefault("contentType")))
                    .ToList();
                if (baselineUpdates.Count > 0)
                {
                    await _ledger.RefreshMigratedSourceBaselineAsync(
                        SyncStoragePlane.ClinicAttachment, baselineUpdates, ct);
                }
            }
        }
    }

    private async Task<Dictionary<Guid, Dictionary<string, string?>>> LoadRecordAttachmentStatesAsync(
        NpgsqlConnection v2,
        Guid[] ids,
        HashSet<Guid> encryptedIdsOut,
        CancellationToken ct)
    {
        var map = new Dictionary<Guid, Dictionary<string, string?>>();
        if (ids.Length == 0) return map;

        var encryptedIds = new List<Guid>();
        const string sql = """
            SELECT "Id","RecordType","Title","FileName","ContentType","StorageUri","EncryptionAlgorithm"
            FROM public."RecordAttachments"
            WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
            """;

        await using (var cmd = new NpgsqlCommand(sql, v2))
        {
            cmd.Parameters.AddWithValue("ids", ids);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                var id = r.GetGuid(0);
                var encAlg = r.IsDBNull(6) ? null : r.GetString(6);
                if (!string.Equals(encAlg ?? SyncTransforms.LegacyUnencryptedAlgorithm, SyncTransforms.LegacyUnencryptedAlgorithm, StringComparison.OrdinalIgnoreCase))
                {
                    encryptedIds.Add(id);
                    encryptedIdsOut.Add(id);
                }

                map[id] = new Dictionary<string, string?>(StringComparer.Ordinal)
                {
                    ["recordType"] = GetStr(r, 1),
                    ["title"] = GetStr(r, 2),
                    ["fileName"] = GetStr(r, 3),
                    ["contentType"] = GetStr(r, 4),
                    ["storageUri"] = GetStr(r, 5)
                };
            }
        }

        if (encryptedIds.Count > 0)
        {
            var sources = await _ledger.LoadMigratedSourceInfoByPlaneAsync(
                SyncStoragePlane.ClinicAttachment, encryptedIds, ct);
            foreach (var (id, src) in sources)
            {
                if (!map.TryGetValue(id, out var fields)) continue;
                fields["storageUri"] = src.SourceUrl;
                if (src.SourceContentTypeCaptured)
                {
                    fields["contentType"] = src.SourceContentType;
                }
            }
        }

        return map;
    }

    // -------------------------------------------------------------------------
    // Step 11: Physical Examinations & Findings
    // -------------------------------------------------------------------------
    private async Task SyncPhysicalExaminationsAsync(
        NpgsqlConnection v1,
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        List<int> cohortUserIds,
        Dictionary<int, Guid> consultToQueue,
        Dictionary<int, ClinicianSnapshot> clinicians,
        bool isDryRun,
        bool forceV1OnConflict,
        SyncRunSummary summary,
        CancellationToken ct,
        string? targetV1IdFilter = null)
    {
        var v1ClinicId = binding.V1ClinicId!.Value;
        var v2ClinicId = binding.V2ClinicId!.Value;
        var v2TenantId = binding.V2TenantId!;

        var peLib = new Dictionary<string, (string Category, string Code, string Description)>(StringComparer.Ordinal);
        if (await TableExistsAsync(v1, "PhysicalExamLibrary", ct))
        {
            await using var libCmd = new NpgsqlCommand("""SELECT id, category, code, description FROM public."PhysicalExamLibrary" """, v1);
            await using var lr = await libCmd.ExecuteReaderAsync(ct);
            while (await lr.ReadAsync(ct))
            {
                peLib[lr.GetString(0)] = (
                    GetStr(lr, 1) ?? string.Empty,
                    GetStr(lr, 2) ?? string.Empty,
                    GetStr(lr, 3) ?? string.Empty);
            }
        }

        await foreach (var chunk in EnumerateBatchesAsync(cohortUserIds, ct))
        {
            var ids = chunk.ToArray();
            var v2Pids = ids.Select(uid => DeterministicUuid.ClinicPatientId(v2ClinicId, uid)).ToArray();

            const string sql = """
                SELECT pe.id, pe."userId", pe."consultationTicketId", pe."dateTaken",
                       pe."generalSurveyId", pe."generalSurveyRemarks",
                       pe."skinId", pe."skinRemarks",
                       pe."heentId", pe."heentRemarks",
                       pe."chestId", pe."chestRemarks",
                       pe."heartId", pe."heartRemarks",
                       pe."abdomenId", pe."abdomenRemarks",
                       pe."neuroId", pe."neuroRemarks",
                       pe."rectalId", pe."rectalRemarks",
                       pe."guId", pe."guRemarks",
                       pe."createdAt", pe."updatedAt",
                       (SELECT thp."hpId" FROM public."ConsultationTicketHP" thp WHERE thp."consultationTicketId" = pe."consultationTicketId" ORDER BY thp.id ASC LIMIT 1) AS hp_id
                FROM public."PhysicalExamination" pe
                WHERE pe."userId" = ANY(@ids) AND pe."deletedAt" IS NULL
                  AND (pe."consultationTicketId" IS NULL OR EXISTS (
                      SELECT 1 FROM public."ConsultationTicket" ct WHERE ct.id = pe."consultationTicketId" AND ct."clinicId" = @cid
                  ))
                ORDER BY pe.id ASC
                """;

            var rawRows = new List<(
                string PeId, int Uid, int? TicketId, DateTimeOffset DateTaken,
                string? GenId, string? GenRem, string? SkinId, string? SkinRem,
                string? HeentId, string? HeentRem, string? ChestId, string? ChestRem,
                string? HeartId, string? HeartRem, string? AbdId, string? AbdRem,
                string? NeuroId, string? NeuroRem, string? RectalId, string? RectalRem,
                string? GuId, string? GuRem, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt, int? HpId)>();

            await using (var cmd = new NpgsqlCommand(sql, v1))
            {
                cmd.Parameters.AddWithValue("ids", ids);
                cmd.Parameters.AddWithValue("cid", v1ClinicId);
                await using var r = await cmd.ExecuteReaderAsync(ct);
                while (await r.ReadAsync(ct))
                {
                    rawRows.Add((
                        r.GetString(0),
                        r.GetInt32(1),
                        r.IsDBNull(2) ? (int?)null : r.GetInt32(2),
                        GetUtc(r, 3) ?? GetUtc(r, 22) ?? DateTimeOffset.UtcNow,
                        SyncTransforms.Clean(GetStr(r, 4), 50), SyncTransforms.Clean(GetStr(r, 5), 1000),
                        SyncTransforms.Clean(GetStr(r, 6), 50), SyncTransforms.Clean(GetStr(r, 7), 1000),
                        SyncTransforms.Clean(GetStr(r, 8), 50), SyncTransforms.Clean(GetStr(r, 9), 1000),
                        SyncTransforms.Clean(GetStr(r, 10), 50), SyncTransforms.Clean(GetStr(r, 11), 1000),
                        SyncTransforms.Clean(GetStr(r, 12), 50), SyncTransforms.Clean(GetStr(r, 13), 1000),
                        SyncTransforms.Clean(GetStr(r, 14), 50), SyncTransforms.Clean(GetStr(r, 15), 1000),
                        SyncTransforms.Clean(GetStr(r, 16), 50), SyncTransforms.Clean(GetStr(r, 17), 1000),
                        SyncTransforms.Clean(GetStr(r, 18), 50), SyncTransforms.Clean(GetStr(r, 19), 1000),
                        SyncTransforms.Clean(GetStr(r, 20), 50), SyncTransforms.Clean(GetStr(r, 21), 1000),
                        GetUtc(r, 22) ?? DateTimeOffset.UtcNow,
                        GetUtc(r, 23) ?? GetUtc(r, 22) ?? DateTimeOffset.UtcNow,
                        r.IsDBNull(24) ? (int?)null : r.GetInt32(24)));
                }
            }

            var existingConsultIds = new HashSet<Guid>();
            var candidateConsults = rawRows
                .Where(x => x.TicketId.HasValue)
                .Select(x => DeterministicUuid.SharedConsultationId(v2ClinicId, x.TicketId!.Value))
                .Distinct()
                .ToArray();
            if (candidateConsults.Length > 0)
            {
                await using var ecCmd = new NpgsqlCommand("""SELECT "Id" FROM public."Consultations" WHERE "Id" = ANY(@ids) AND "IsDeleted" = false""", v2);
                ecCmd.Parameters.AddWithValue("ids", candidateConsults);
                await using var ecr = await ecCmd.ExecuteReaderAsync(ct);
                while (await ecr.ReadAsync(ct)) existingConsultIds.Add(ecr.GetGuid(0));
            }

            var candidates = new List<ChildSyncCandidate>();
            var activeForShield = new HashSet<string>(StringComparer.Ordinal);
            var findingsToSync = new List<(string PeId, Guid ExamId, string SystemName, string? LibId, string? Remarks)>();

            foreach (var row in rawRows)
            {
                activeForShield.Add(row.PeId);
                var v2ExamId = DeterministicUuid.Create(DeterministicUuid.SharedClinicalNamespace, $"clinic:{v2ClinicId:D}:v1_pe:{row.PeId}");
                var v2Pid = DeterministicUuid.ClinicPatientId(v2ClinicId, row.Uid);
                Guid? v2ConsultId = null;
                if (row.TicketId.HasValue)
                {
                    var cand = DeterministicUuid.SharedConsultationId(v2ClinicId, row.TicketId.Value);
                    if (consultToQueue.ContainsKey(row.TicketId.Value) || existingConsultIds.Contains(cand))
                    {
                        v2ConsultId = cand;
                    }
                }

                string? staffName = row.HpId.HasValue && clinicians.TryGetValue(row.HpId.Value, out var doc) ? doc.Name : null;
                var genInfo = row.GenId is not null && peLib.TryGetValue(row.GenId, out var g) ? g : default;
                var genStatus = SyncTransforms.MapGeneralSurveyStatus(genInfo.Description ?? genInfo.Code ?? row.GenId);
                var genCodes = SyncTransforms.CleanRequired(genInfo.Code, "1", 100);

                var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                {
                    ["examDate"] = row.DateTaken.UtcDateTime.ToString("O", CultureInfo.InvariantCulture),
                    ["generalSurveyStatus"] = genStatus,
                    ["generalSurveyCodes"] = genCodes,
                    ["generalSurveyRemarks"] = row.GenRem,
                    ["skinRemarks"] = row.SkinRem,
                    ["heentRemarks"] = row.HeentRem,
                    ["chestLungsRemarks"] = row.ChestRem,
                    ["heartRemarks"] = row.HeartRem,
                    ["abdomenRemarks"] = row.AbdRem,
                    ["neurologicalRemarks"] = row.NeuroRem,
                    ["digitalRectalRemarks"] = row.RectalRem,
                    ["genitourinaryRemarks"] = row.GuRem
                };

                candidates.Add(new ChildSyncCandidate(row.PeId, v2ExamId, null, canonical, targetId =>
                {
                    var cmd = new NpgsqlBatchCommand("""
                        INSERT INTO public."PatientPhysicalExams" (
                            "Id","PatientId","ConsultationEncounterId","ExamDate","ExaminedByStaffName",
                            "GeneralSurveyStatus","GeneralSurveyCodes","GeneralSurveyRemarks",
                            "SkinRemarks","HeentRemarks","ChestLungsRemarks","HeartRemarks","AbdomenRemarks",
                            "NeurologicalRemarks","DigitalRectalRemarks","GenitourinaryRemarks",
                            "GenSurveyId","SkinId","HeentId","ChestId","HeartId","AbdomenId","NeuroId","RectalId","GuId",
                            "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                        ) VALUES (
                            @id,@pid,@cidEnc,@edate,@staff,
                            @gstat,@gcodes,@grem,
                            @srem,@hrem,@crem,@htrem,@arem,
                            @nrem,@rrem,@gurem,
                            @gid,@sid,@hid,@chid,@htid,@aid,@nid,@rid,@guid,
                            @cat,@actor,@uat,@actor,false,@tid,@cid
                        ) ON CONFLICT ("Id") DO UPDATE SET
                            "ExamDate"=EXCLUDED."ExamDate",
                            "GeneralSurveyStatus"=EXCLUDED."GeneralSurveyStatus","GeneralSurveyCodes"=EXCLUDED."GeneralSurveyCodes",
                            "GeneralSurveyRemarks"=EXCLUDED."GeneralSurveyRemarks",
                            "SkinRemarks"=EXCLUDED."SkinRemarks","HeentRemarks"=EXCLUDED."HeentRemarks",
                            "ChestLungsRemarks"=EXCLUDED."ChestLungsRemarks","HeartRemarks"=EXCLUDED."HeartRemarks",
                            "AbdomenRemarks"=EXCLUDED."AbdomenRemarks","NeurologicalRemarks"=EXCLUDED."NeurologicalRemarks",
                            "DigitalRectalRemarks"=EXCLUDED."DigitalRectalRemarks","GenitourinaryRemarks"=EXCLUDED."GenitourinaryRemarks",
                            "UpdatedAt"=now(),"UpdatedBy"=@actor
                        """);
                    cmd.Parameters.AddWithValue("id", targetId);
                    cmd.Parameters.AddWithValue("pid", v2Pid);
                    cmd.Parameters.AddWithValue("cidEnc", (object?)v2ConsultId ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("edate", row.DateTaken);
                    cmd.Parameters.AddWithValue("staff", (object?)staffName ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("gstat", genStatus);
                    cmd.Parameters.AddWithValue("gcodes", genCodes);
                    cmd.Parameters.AddWithValue("grem", (object?)row.GenRem ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("srem", (object?)row.SkinRem ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("hrem", (object?)row.HeentRem ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("crem", (object?)row.ChestRem ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("htrem", (object?)row.HeartRem ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("arem", (object?)row.AbdRem ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("nrem", (object?)row.NeuroRem ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("rrem", (object?)row.RectalRem ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("gurem", (object?)row.GuRem ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("gid", (object?)row.GenId ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("sid", (object?)row.SkinId ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("hid", (object?)row.HeentId ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("chid", (object?)row.ChestId ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("htid", (object?)row.HeartId ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("aid", (object?)row.AbdId ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("nid", (object?)row.NeuroId ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("rid", (object?)row.RectalId ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("guid", (object?)row.GuId ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("cat", row.CreatedAt);
                    cmd.Parameters.AddWithValue("uat", row.UpdatedAt);
                    cmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                    cmd.Parameters.AddWithValue("tid", v2TenantId);
                    cmd.Parameters.AddWithValue("cid", v2ClinicId);
                    return cmd;
                }));

                if (targetV1IdFilter is null || string.Equals(targetV1IdFilter, row.PeId, StringComparison.Ordinal))
                {
                    void QueueFinding(string sys, string? libId, string? rem)
                    {
                        if (libId is not null || rem is not null)
                        {
                            findingsToSync.Add((row.PeId, v2ExamId, sys, libId, rem));
                        }
                    }
                    QueueFinding("Skin", row.SkinId, row.SkinRem);
                    QueueFinding("Heent", row.HeentId, row.HeentRem);
                    QueueFinding("Chest", row.ChestId, row.ChestRem);
                    QueueFinding("Heart", row.HeartId, row.HeartRem);
                    QueueFinding("Abdomen", row.AbdId, row.AbdRem);
                    QueueFinding("Neurological", row.NeuroId, row.NeuroRem);
                    QueueFinding("Rectal", row.RectalId, row.RectalRem);
                    QueueFinding("Genitourinary", row.GuId, row.GuRem);
                }
            }

            var examOutcome = await ExecuteChildSyncBatchAsync(
                v2, binding, runId, "PatientPhysicalExam", v2Pids, candidates,
                targetIds => LoadStringMapRowsAsync(v2, """
                    SELECT "Id","ExamDate","GeneralSurveyStatus","GeneralSurveyCodes","GeneralSurveyRemarks",
                           "SkinRemarks","HeentRemarks","ChestLungsRemarks","HeartRemarks","AbdomenRemarks",
                           "NeurologicalRemarks","DigitalRectalRemarks","GenitourinaryRemarks"
                    FROM public."PatientPhysicalExams"
                    WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                    """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                    {
                        ["examDate"] = (GetUtc(r, 1) ?? DateTimeOffset.MinValue).UtcDateTime.ToString("O", CultureInfo.InvariantCulture),
                        ["generalSurveyStatus"] = GetStr(r, 2),
                        ["generalSurveyCodes"] = GetStr(r, 3),
                        ["generalSurveyRemarks"] = GetStr(r, 4),
                        ["skinRemarks"] = GetStr(r, 5),
                        ["heentRemarks"] = GetStr(r, 6),
                        ["chestLungsRemarks"] = GetStr(r, 7),
                        ["heartRemarks"] = GetStr(r, 8),
                        ["abdomenRemarks"] = GetStr(r, 9),
                        ["neurologicalRemarks"] = GetStr(r, 10),
                        ["digitalRectalRemarks"] = GetStr(r, 11),
                        ["genitourinaryRemarks"] = GetStr(r, 12)
                    }, ct),
                isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct, activeForShield);

            if (!isDryRun && findingsToSync.Count > 0 && examOutcome.WrittenV1Ids.Count > 0)
            {
                await using var fBatch = new NpgsqlBatch(v2);
                foreach (var f in findingsToSync)
                {
                    if (!examOutcome.WrittenV1Ids.Contains(f.PeId)) continue;
                    var fId = DeterministicUuid.Create(DeterministicUuid.SharedClinicalNamespace, $"clinic:{v2ClinicId:D}:v1_pe_find:{f.PeId}:{f.SystemName}");
                    var info = f.LibId is not null && peLib.TryGetValue(f.LibId, out var li) ? li : default;
                    var title = SyncTransforms.CleanRequired(info.Description ?? f.Remarks, $"{f.SystemName} Examination", 255);
                    var code = SyncTransforms.Clean(info.Code, 50);
                    var isNormal = info.Code == "1" ||
                                   (!string.IsNullOrEmpty(info.Description) &&
                                    (info.Description.Contains("normal", StringComparison.OrdinalIgnoreCase) ||
                                     info.Description.Contains("unremarkable", StringComparison.OrdinalIgnoreCase)) &&
                                    !info.Description.Contains("abnormal", StringComparison.OrdinalIgnoreCase));
                    if (string.IsNullOrEmpty(info.Description) && string.IsNullOrEmpty(info.Code))
                    {
                        isNormal = string.IsNullOrWhiteSpace(f.Remarks);
                    }

                    var fc = new NpgsqlBatchCommand("""
                        INSERT INTO public."PatientPhysicalExamFindings" (
                            "Id","PhysicalExamId","System","IsNormal","FindingTitle","PhilHealthFindingCode","Remarks",
                            "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                        ) VALUES (
                            @id,@peid,@sys,@norm,@title,@code,@rem,
                            now(),@actor,now(),@actor,false,@tid,@cid
                        ) ON CONFLICT ("Id") DO UPDATE SET
                            "IsNormal"=EXCLUDED."IsNormal","FindingTitle"=EXCLUDED."FindingTitle",
                            "PhilHealthFindingCode"=EXCLUDED."PhilHealthFindingCode","Remarks"=EXCLUDED."Remarks",
                            "UpdatedAt"=now(),"UpdatedBy"=@actor
                        """);
                    fc.Parameters.AddWithValue("id", fId);
                    fc.Parameters.AddWithValue("peid", f.ExamId);
                    fc.Parameters.AddWithValue("sys", f.SystemName);
                    fc.Parameters.AddWithValue("norm", isNormal);
                    fc.Parameters.AddWithValue("title", title);
                    fc.Parameters.AddWithValue("code", (object?)code ?? DBNull.Value);
                    fc.Parameters.AddWithValue("rem", (object?)f.Remarks ?? DBNull.Value);
                    fc.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                    fc.Parameters.AddWithValue("tid", v2TenantId);
                    fc.Parameters.AddWithValue("cid", v2ClinicId);
                    fBatch.BatchCommands.Add(fc);
                }
                if (fBatch.BatchCommands.Count > 0) await fBatch.ExecuteNonQueryAsync(ct);
            }
        }
    }

    // -------------------------------------------------------------------------
    // Step 12: Home Medications (Medication + MedicationDrug + Drug)
    // -------------------------------------------------------------------------
    private async Task SyncHomeMedicationsAsync(
        NpgsqlConnection v1,
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        List<int> cohortUserIds,
        Dictionary<int, ClinicianSnapshot> clinicians,
        bool isDryRun,
        bool forceV1OnConflict,
        SyncRunSummary summary,
        CancellationToken ct,
        string? targetV1IdFilter = null)
    {
        var v1ClinicId = binding.V1ClinicId!.Value;
        var v2ClinicId = binding.V2ClinicId!.Value;
        var v2TenantId = binding.V2TenantId!;
        var hasDrugTable = await TableExistsAsync(v1, "Drug", ct);
        var drugJoin = hasDrugTable
            ? """LEFT JOIN public."Drug" d ON d.id = md."drugId" """
            : """LEFT JOIN LATERAL (SELECT NULL::text AS "genericName", NULL::text AS "brandName") d ON true""";

        await foreach (var chunk in EnumerateBatchesAsync(cohortUserIds, ct))
        {
            var ids = chunk.ToArray();
            var v2Pids = ids.Select(uid => DeterministicUuid.ClinicPatientId(v2ClinicId, uid)).ToArray();

            var sql = $"""
                SELECT m.id, m."patientId", m."hpId", m.name, m."createdAt", m."updatedAt", m."completedAt",
                       md.id AS md_id, md."isGeneric", md.dosage, md.frequency, md.unit, md.notes, md.duration,
                       d."genericName", d."brandName"
                FROM public."Medication" m
                LEFT JOIN public."MedicationDrug" md ON md."medicationId" = m.id
                {drugJoin}
                WHERE m."clinicId" = @cid AND m."patientId" = ANY(@ids)
                ORDER BY m.id ASC, md.id ASC NULLS LAST
                """;

            var candidates = new List<ChildSyncCandidate>();
            var activeForShield = new HashSet<string>(StringComparer.Ordinal);

            await using (var cmd = new NpgsqlCommand(sql, v1))
            {
                cmd.Parameters.AddWithValue("cid", v1ClinicId);
                cmd.Parameters.AddWithValue("ids", ids);
                await using var r = await cmd.ExecuteReaderAsync(ct);
                while (await r.ReadAsync(ct))
                {
                    var medId = r.GetInt32(0);
                    var uid = r.GetInt32(1);
                    var hpId = r.IsDBNull(2) ? (int?)null : r.GetInt32(2);
                    var medName = SyncTransforms.Clean(GetStr(r, 3));
                    var createdAt = GetUtc(r, 4) ?? DateTimeOffset.UtcNow;
                    var updatedAt = GetUtc(r, 5) ?? createdAt;
                    var completedAt = GetUtc(r, 6);
                    var mdId = r.IsDBNull(7) ? (int?)null : r.GetInt32(7);
                    var dosage = SyncTransforms.Clean(GetStr(r, 9), 100);
                    var frequency = SyncTransforms.Clean(GetStr(r, 10), 100);
                    var unit = SyncTransforms.Clean(GetStr(r, 11));
                    var notes = SyncTransforms.Clean(GetStr(r, 12));
                    var durationDays = r.IsDBNull(13) ? (int?)null : r.GetInt32(13);
                    var drugGeneric = SyncTransforms.Clean(GetStr(r, 14), 200);
                    var drugBrand = SyncTransforms.Clean(GetStr(r, 15), 200);

                    // Key MedicationDrug rows stably as medId:mdId; only drugless Medication uses medId
                    var v1Key = mdId.HasValue
                        ? $"{medId}:{mdId.Value}"
                        : medId.ToString(CultureInfo.InvariantCulture);
                    activeForShield.Add(v1Key);

                    var v2Id = DeterministicUuid.Create(DeterministicUuid.ClinicNamespace, $"clinic:{v2ClinicId:D}:v1_homemed:{v1Key}");
                    var v2Pid = DeterministicUuid.ClinicPatientId(v2ClinicId, uid);
                    var genericName = SyncTransforms.CleanRequired(drugGeneric ?? medName ?? drugBrand, "Home Medication", 200);
                    var durationStr = durationDays.HasValue ? $"{durationDays.Value} days" : null;
                    if (durationStr is not null && durationStr.Length > 50) durationStr = durationStr[..50];
                    var startDate = DateOnly.FromDateTime(createdAt.ToOffset(ManilaOffset).DateTime);
                    DateOnly? stoppedDate = completedAt.HasValue ? DateOnly.FromDateTime(completedAt.Value.ToOffset(ManilaOffset).DateTime) : null;
                    var isActive = !completedAt.HasValue;
                    var physician = hpId.HasValue && clinicians.TryGetValue(hpId.Value, out var doc) ? doc.Name : null;

                    var canonical = new Dictionary<string, string?>(StringComparer.Ordinal)
                    {
                        ["genericDrugName"] = genericName,
                        ["brandName"] = drugBrand,
                        ["doseStrength"] = dosage,
                        ["form"] = unit,
                        ["frequency"] = frequency,
                        ["duration"] = durationStr,
                        ["isActive"] = isActive ? "true" : "false",
                        ["indication"] = notes
                    };

                    candidates.Add(new ChildSyncCandidate(v1Key, v2Id, null, canonical, targetId =>
                    {
                        var mc = new NpgsqlBatchCommand("""
                            INSERT INTO public."PatientHomeMedications" (
                                "Id","PatientId","GenericDrugName","BrandName","DoseStrength","Form","Frequency","Duration",
                                "IsPndfListed","PrescribingPhysicianName","StartDate","StoppedDate","IsActive","Indication","Source",
                                "CreatedAt","CreatedBy","UpdatedAt","UpdatedBy","IsDeleted","TenantId","ClinicId"
                            ) VALUES (
                                @id,@pid,@gen,@brand,@dos,@form,@freq,@dur,
                                false,@phys,@sdate,@edate,@act,@ind,'V1Medication',
                                @cat,@actor,@uat,@actor,false,@tid,@cid
                            ) ON CONFLICT ("Id") DO UPDATE SET
                                "GenericDrugName"=EXCLUDED."GenericDrugName","BrandName"=EXCLUDED."BrandName",
                                "DoseStrength"=EXCLUDED."DoseStrength","Form"=EXCLUDED."Form",
                                "Frequency"=EXCLUDED."Frequency","Duration"=EXCLUDED."Duration",
                                "StoppedDate"=EXCLUDED."StoppedDate","IsActive"=EXCLUDED."IsActive",
                                "Indication"=EXCLUDED."Indication","UpdatedAt"=now(),"UpdatedBy"=@actor
                            """);
                        mc.Parameters.AddWithValue("id", targetId);
                        mc.Parameters.AddWithValue("pid", v2Pid);
                        mc.Parameters.AddWithValue("gen", genericName);
                        mc.Parameters.AddWithValue("brand", (object?)drugBrand ?? DBNull.Value);
                        mc.Parameters.AddWithValue("dos", (object?)dosage ?? DBNull.Value);
                        mc.Parameters.AddWithValue("form", (object?)unit ?? DBNull.Value);
                        mc.Parameters.AddWithValue("freq", (object?)frequency ?? DBNull.Value);
                        mc.Parameters.AddWithValue("dur", (object?)durationStr ?? DBNull.Value);
                        mc.Parameters.AddWithValue("phys", (object?)physician ?? DBNull.Value);
                        mc.Parameters.Add(new NpgsqlParameter("sdate", NpgsqlDbType.Date) { Value = startDate });
                        mc.Parameters.Add(new NpgsqlParameter("edate", NpgsqlDbType.Date) { Value = stoppedDate.HasValue ? stoppedDate.Value : DBNull.Value });
                        mc.Parameters.AddWithValue("act", isActive);
                        mc.Parameters.AddWithValue("ind", (object?)notes ?? DBNull.Value);
                        mc.Parameters.AddWithValue("cat", createdAt);
                        mc.Parameters.AddWithValue("uat", updatedAt);
                        mc.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
                        mc.Parameters.AddWithValue("tid", v2TenantId);
                        mc.Parameters.AddWithValue("cid", v2ClinicId);
                        return mc;
                    }));
                }
            }

            await ExecuteChildSyncBatchAsync(
                v2, binding, runId, "PatientHomeMedication", v2Pids, candidates,
                targetIds => LoadStringMapRowsAsync(v2, """
                    SELECT "Id","GenericDrugName","BrandName","DoseStrength","Form","Frequency","Duration","IsActive","Indication"
                    FROM public."PatientHomeMedications"
                    WHERE "Id" = ANY(@ids) AND "IsDeleted" = false
                    """, targetIds, r => new Dictionary<string, string?>(StringComparer.Ordinal)
                    {
                        ["genericDrugName"] = GetStr(r, 1),
                        ["brandName"] = GetStr(r, 2),
                        ["doseStrength"] = GetStr(r, 3),
                        ["form"] = GetStr(r, 4),
                        ["frequency"] = GetStr(r, 5),
                        ["duration"] = GetStr(r, 6),
                        ["isActive"] = r.GetBoolean(7) ? "true" : "false",
                        ["indication"] = GetStr(r, 8)
                    }, ct),
                isDryRun, forceV1OnConflict, targetV1IdFilter, summary, ct, activeForShield);
        }
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------
    private sealed record ExistingPatientState(
        Dictionary<string, string?> Fields,
        bool IsAvatarEncrypted = false,
        string? MigratedAvatarSourceUrl = null);
    private sealed record ClinicianSnapshot(string Name, string? PrcLicense, string? PtrNumber);
    private sealed record ChildSyncCandidate(
        string V1Id,
        Guid DeterministicV2Id,
        Guid? AdoptedV2Id,
        Dictionary<string, string?> CanonicalFields,
        Func<Guid, NpgsqlBatchCommand> BuildUpsertCommand);
    private sealed record ChildSyncOutcome(HashSet<string> WrittenV1Ids, List<Guid> WrittenTargetIds);

    private async Task<ChildSyncOutcome> ExecuteChildSyncBatchAsync(
        NpgsqlConnection v2,
        SyncBinding binding,
        Guid runId,
        string entityType,
        Guid[] chunkV2PatientIds,
        IReadOnlyList<ChildSyncCandidate> candidates,
        Func<Guid[], Task<Dictionary<Guid, Dictionary<string, string?>>>> loadExistingStatesAsync,
        bool isDryRun,
        bool forceV1OnConflict,
        string? targetV1IdFilter,
        SyncRunSummary summary,
        CancellationToken ct,
        HashSet<string>? overrideActiveV1Ids = null,
        bool skipChildDeletionShield = false,
        Func<Guid, Dictionary<string, string?>, string, bool>? matchesLegacyExpectedHash = null)
    {
        var writtenV1Ids = new HashSet<string>(StringComparer.Ordinal);
        var writtenTargetIds = new List<Guid>();
        var counter = summary.For(entityType);
        var diffBatch = new List<(string EntityType, string V1Id, Guid? V2Id, string Action, IReadOnlyList<string> ChangedFields)>();

        var filtered = targetV1IdFilter is null
            ? candidates
            : candidates.Where(c => string.Equals(c.V1Id, targetV1IdFilter, StringComparison.Ordinal)).ToList();

        if (filtered.Count > 0)
        {
            var v1Ids = filtered.Select(c => c.V1Id).Distinct().ToArray();
            var targetIds = filtered.Select(c => c.AdoptedV2Id ?? c.DeterministicV2Id).Distinct().ToArray();

            var storedHashes = await _ledger.LoadRowHashesForIdsAsync(binding.Id, entityType, v1Ids, ct);
            var existingStates = await loadExistingStatesAsync(targetIds);
            var v1CreatedTargetIds = IsForceRemigrate
                ? await LoadV1MigratedTargetIdsAsync(v2, entityType, targetIds, ct)
                : [];

            var ledgerUpdates = new List<(string V1Id, Guid V2Id, string V1Hash, string V2ExpectedHash)>();
            var trackFieldHistory = SyncLedgerRepository.IsFieldHistoryTrackedEntity(entityType);
            var fieldHistoryUpdates = trackFieldHistory ? new List<FieldHistoryBatchItem>() : null;
            await using var writeBatch = new NpgsqlBatch(v2);

            foreach (var c in filtered)
            {
                var targetId = c.AdoptedV2Id ?? c.DeterministicV2Id;
                var v1Hash = DeterministicUuid.ComputeCanonicalHash(c.CanonicalFields);
                var existsInV2 = existingStates.TryGetValue(targetId, out var liveFields);

                if (existsInV2 && storedHashes.TryGetValue(c.V1Id, out var prevHash))
                {
                    if (!forceV1OnConflict && !IsForceRemigrate && string.Equals(prevHash.V1PayloadHash, v1Hash, StringComparison.Ordinal))
                    {
                        counter.Unchanged++;
                        continue;
                    }

                    var liveV2Hash = DeterministicUuid.ComputeCanonicalHash(liveFields!);
                    var changedFields = DeterministicUuid.ComputeChangedFieldNames(liveFields!, c.CanonicalFields);
                    var matchesExpected = string.Equals(liveV2Hash, prevHash.V2ExpectedHash, StringComparison.Ordinal) ||
                        (matchesLegacyExpectedHash is not null && matchesLegacyExpectedHash(targetId, liveFields!, prevHash.V2ExpectedHash));
                    if (!forceV1OnConflict && !IsForceRemigrate && !matchesExpected)
                    {
                        counter.SkippedV2Wins++;
                        if (diffBatch.Count < 500)
                            diffBatch.Add((entityType, c.V1Id, targetId, SyncDiffAction.SkipV2Wins, changedFields));
                        if (!isDryRun)
                        {
                            await _ledger.RecordConflictAsync(binding.Id, runId, entityType, c.V1Id, targetId,
                                SyncConflictType.V2Modified, changedFields, ct, v1Hash, liveV2Hash);
                            if (trackFieldHistory)
                            {
                                await _ledger.ObserveFieldHistoryOnConflictAsync(
                                    binding.Id, entityType, c.V1Id, c.CanonicalFields, liveFields!, ct: ct);
                            }
                        }
                        continue;
                    }

                    counter.Updated++;
                    if (diffBatch.Count < 500)
                        diffBatch.Add((entityType, c.V1Id, targetId, forceV1OnConflict ? SyncDiffAction.ForceV1 : SyncDiffAction.Update, changedFields));
                }
                else if (existsInV2)
                {
                    var changedFields = DeterministicUuid.ComputeChangedFieldNames(liveFields!, c.CanonicalFields);
                    var isPreviouslyMigratedV1Row = IsForceRemigrate && v1CreatedTargetIds.Contains(targetId);
                    if (!isPreviouslyMigratedV1Row && changedFields.Count == 0)
                    {
                        counter.Unchanged++;
                        if (!isDryRun)
                        {
                            ledgerUpdates.Add((c.V1Id, targetId, v1Hash, v1Hash));
                            fieldHistoryUpdates?.Add(new FieldHistoryBatchItem(c.V1Id, c.CanonicalFields, c.CanonicalFields));
                        }
                        continue;
                    }
                    if (!forceV1OnConflict && !isPreviouslyMigratedV1Row)
                    {
                        var liveV2Hash = DeterministicUuid.ComputeCanonicalHash(liveFields!);
                        counter.SkippedV2Wins++;
                        if (diffBatch.Count < 500)
                            diffBatch.Add((entityType, c.V1Id, targetId, SyncDiffAction.SkipV2Wins, changedFields));
                        if (!isDryRun)
                        {
                            await _ledger.RecordConflictAsync(binding.Id, runId, entityType, c.V1Id, targetId,
                                SyncConflictType.V2Modified, changedFields, ct, v1Hash, liveV2Hash);
                            if (trackFieldHistory)
                            {
                                await _ledger.ObserveFieldHistoryOnConflictAsync(
                                    binding.Id, entityType, c.V1Id, c.CanonicalFields, liveFields!, ct: ct);
                            }
                        }
                        continue;
                    }

                    counter.Updated++;
                    if (diffBatch.Count < 500)
                        diffBatch.Add((entityType, c.V1Id, targetId, forceV1OnConflict ? SyncDiffAction.ForceV1 : SyncDiffAction.Update, changedFields));
                }
                else
                {
                    counter.Created++;
                    if (diffBatch.Count < 500)
                        diffBatch.Add((entityType, c.V1Id, targetId, SyncDiffAction.Create, c.CanonicalFields.Keys.ToList()));
                }

                writtenV1Ids.Add(c.V1Id);
                writtenTargetIds.Add(targetId);
                if (!isDryRun)
                {
                    writeBatch.BatchCommands.Add(c.BuildUpsertCommand(targetId));
                    ledgerUpdates.Add((c.V1Id, targetId, v1Hash, v1Hash));
                    fieldHistoryUpdates?.Add(new FieldHistoryBatchItem(c.V1Id, c.CanonicalFields, c.CanonicalFields));
                }
            }

            if (!isDryRun && writeBatch.BatchCommands.Count > 0)
            {
                await writeBatch.ExecuteNonQueryAsync(ct);
            }
            if (!isDryRun && ledgerUpdates.Count > 0)
            {
                await _ledger.UpsertIdMapAndHashBatchAsync(binding.Id, entityType, ledgerUpdates, ct);
            }
            if (!isDryRun && fieldHistoryUpdates is { Count: > 0 })
            {
                await _ledger.UpsertFieldHistoryBatchAsync(binding.Id, entityType, fieldHistoryUpdates, ct);
            }
        }

        if (!skipChildDeletionShield && targetV1IdFilter is null)
        {
            var activeSet = overrideActiveV1Ids ?? new HashSet<string>(candidates.Select(c => c.V1Id), StringComparer.Ordinal);
            await ApplyChildDeletionShieldAsync(
                v2, binding, runId, entityType, chunkV2PatientIds, activeSet,
                isDryRun, summary, diffBatch, ct);
        }

        if (diffBatch.Count > 0)
        {
            await _ledger.RecordDiffsBatchAsync(runId, binding.Id, diffBatch, ct);
        }

        return new ChildSyncOutcome(writtenV1Ids, writtenTargetIds);
    }

    private static async Task<HashSet<Guid>> LoadV1MigratedTargetIdsAsync(
        NpgsqlConnection v2,
        string entityType,
        Guid[] targetIds,
        CancellationToken ct)
    {
        var result = new HashSet<Guid>();
        if (targetIds.Length == 0) return result;

        var tableName = GetV2TableNameForEntity(entityType);
        if (tableName is null) return result;

        try
        {
            await using var cmd = new NpgsqlCommand($"""
                SELECT "Id"
                FROM public."{tableName}"
                WHERE "Id" = ANY(@ids)
                  AND "CreatedBy" = @actor
                  AND "IsDeleted" = false
                """, v2);
            cmd.Parameters.AddWithValue("ids", targetIds);
            cmd.Parameters.AddWithValue("actor", SyncTransforms.SyncActor);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                result.Add(r.GetGuid(0));
            }
        }
        catch (PostgresException ex) when (ex.SqlState is "42P01" or "42703")
        {
            // Minimal test tables without CreatedBy fall back strictly to sync_row_hashes tracking
        }

        return result;
    }

    private static async Task<Dictionary<Guid, Dictionary<string, string?>>> LoadStringMapRowsAsync(
        NpgsqlConnection v2,
        string sql,
        Guid[] ids,
        Func<NpgsqlDataReader, Dictionary<string, string?>> mapRow,
        CancellationToken ct)
    {
        var map = new Dictionary<Guid, Dictionary<string, string?>>();
        if (ids.Length == 0) return map;

        await using var cmd = new NpgsqlCommand(sql, v2);
        cmd.Parameters.AddWithValue("ids", ids);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        while (await r.ReadAsync(ct))
        {
            map[r.GetGuid(0)] = mapRow(r);
        }
        return map;
    }

    private static string? GetV2TableNameForEntity(string entityType) => entityType switch
    {
        "Patient" => "Patients",
        "PatientAddress" => "PatientAddresses",
        "PatientGuardian" => "PatientGuardians",
        "PatientAllergy" => "PatientAllergies",
        "PatientMedicalHistory" => "PatientMedicalHistories",
        "PatientFamilyHistory" => "PatientFamilyHistories",
        "PatientSocialHistory" => "PatientSocialHistories",
        "PatientReproductiveHistory" => "PatientReproductiveHistories",
        "PatientSurgicalHistory" => "PatientSurgicalHistories",
        "PatientImmunization" => "PatientImmunizations",
        "PatientPhilHealthMembership" => "PatientPhilHealthMemberships",
        "PatientAlert" => "PatientAlerts",
        "NcdRiskAssessment" => "NcdRiskAssessments",
        "Appointment" => "Appointments",
        "QueueItem" => "QueueItems",
        "Consultation" => "Consultations",
        "PatientVitals" => "PatientVitals",
        "Prescription" => "Prescriptions",
        "ClinicDispensingLog" => "ClinicDispensingLogs",
        "LabOrder" => "LabOrders",
        "LabOrderItem" => "LabOrderItems",
        "MedicalCertificate" => "MedicalCertificates",
        "RecordAttachment" => "RecordAttachments",
        "PatientPhysicalExam" => "PatientPhysicalExams",
        "PatientHomeMedication" => "PatientHomeMedications",
        _ => null
    };

    private static async Task<HashSet<Guid>> FilterExistingV2IdsForEntityAsync(
        NpgsqlConnection v2,
        string entityType,
        string[] acceptableTenantIds,
        Guid clinicId,
        Guid[] candidateIds,
        CancellationToken ct)
    {
        var result = new HashSet<Guid>();
        if (candidateIds.Length == 0) return result;
        var tableName = GetV2TableNameForEntity(entityType);
        if (tableName is null) return result;

        await using var cmd = new NpgsqlCommand($"""
            SELECT "Id"
            FROM public."{tableName}"
            WHERE "TenantId" = ANY(@tids) AND "ClinicId" = @cid AND "IsDeleted" = false AND "Id" = ANY(@ids)
            """, v2);
        cmd.Parameters.AddWithValue("tids", acceptableTenantIds);
        cmd.Parameters.AddWithValue("cid", clinicId);
        cmd.Parameters.AddWithValue("ids", candidateIds);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        while (await r.ReadAsync(ct)) result.Add(r.GetGuid(0));
        return result;
    }

    private async Task<int?> ResolveForceSyncOwnerUserIdAsync(
        NpgsqlConnection v1,
        SyncBinding binding,
        string entityType,
        string v1Id,
        CancellationToken ct)
    {
        var cid = binding.V1ClinicId!.Value;
        switch (entityType)
        {
            case "Patient":
                return int.TryParse(v1Id, out var uid) ? uid : null;
            case "PatientAddress":
                return int.TryParse(v1Id, out var aid)
                    ? await QueryOptionalIntAsync(v1, """SELECT "userId" FROM public."UserAddress" WHERE id = @id AND "deletedAt" IS NULL AND "isActive" = true""", aid, null, ct)
                    : null;
            case "PatientGuardian":
                return int.TryParse(v1Id, out var gid)
                    ? await QueryOptionalIntAsync(v1, """SELECT "userId" FROM public."UserEmergencyContact" WHERE id = @id AND "deletedAt" IS NULL AND "isActive" = true""", gid, null, ct)
                    : null;
            case "PatientAllergy":
                return int.TryParse(v1Id, out var alId)
                    ? await QueryOptionalIntAsync(v1, """SELECT "userId" FROM public."UserAllergy" WHERE id = @id""", alId, null, ct)
                    : null;
            case "PatientMedicalHistory":
                if (v1Id.StartsWith("hc:", StringComparison.Ordinal) && int.TryParse(v1Id[3..], out var hcId))
                    return await QueryOptionalIntAsync(v1, """SELECT "userId" FROM public."UserHealthCondition" WHERE id = @id""", hcId, null, ct);
                if (v1Id.StartsWith("mh:", StringComparison.Ordinal) && int.TryParse(v1Id[3..], out var mhId))
                    return await QueryOptionalIntAsync(v1, """SELECT "userId" FROM public."MedicalHistory" WHERE id = @id""", mhId, null, ct);
                if (v1Id.StartsWith("dis:", StringComparison.Ordinal) && int.TryParse(v1Id[4..], out var disId))
                    return await QueryOptionalIntAsync(v1, """SELECT "userId" FROM public."UserDisability" WHERE id = @id""", disId, null, ct);
                return null;
            case "PatientFamilyHistory":
                return int.TryParse(v1Id, out var fmhId)
                    ? await QueryOptionalIntAsync(v1, """SELECT "userId" FROM public."FamilyMedicalHistory" WHERE id = @id AND "deletedAt" IS NULL""", fmhId, null, ct)
                    : null;
            case "PatientSocialHistory":
                return int.TryParse(v1Id, out var shId)
                    ? await QueryOptionalIntAsync(v1, """SELECT "userId" FROM public."PersonalHistory" WHERE id = @id AND "deletedAt" IS NULL""", shId, null, ct)
                    : null;
            case "PatientReproductiveHistory":
                return int.TryParse(v1Id, out var ogId)
                    ? await QueryOptionalIntAsync(v1, """SELECT "userId" FROM public."ObGyneHistory" WHERE id = @id AND "deletedAt" IS NULL""", ogId, null, ct)
                    : null;
            case "PatientSurgicalHistory":
                return int.TryParse(v1Id, out var surgId)
                    ? await QueryOptionalIntAsync(v1, """SELECT "userId" FROM public."SurgicalHistory" WHERE id = @id AND "deletedAt" IS NULL""", surgId, null, ct)
                    : null;
            case "PatientImmunization":
                if (!int.TryParse(v1Id, out var immId)) return null;
                if (await TableExistsAsync(v1, "UserVaccination", ct))
                    return await QueryOptionalIntAsync(v1, """SELECT "userId" FROM public."UserVaccination" WHERE id = @id AND "deletedAt" IS NULL AND "isActive" = true""", immId, null, ct);
                if (await TableExistsAsync(v1, "PatientImmunization", ct))
                    return await QueryOptionalIntAsync(v1, """SELECT "userId" FROM public."PatientImmunization" WHERE id = @id AND "deletedAt" IS NULL AND "isActive" = true""", immId, null, ct);
                return null;
            case "PatientPhilHealthMembership":
                return int.TryParse(v1Id, out var phId)
                    ? await QueryOptionalIntAsync(v1, """SELECT "userId" FROM public."PhilHealthRecord" WHERE id = @id AND "deletedAt" IS NULL AND "isActive" = true""", phId, null, ct)
                    : null;
            case "PatientAlert":
                return int.TryParse(v1Id, out var piId)
                    ? await QueryOptionalIntAsync(v1, """SELECT "patientId" FROM public."PatientInsight" WHERE id = @id AND "clinicId" = @cid""", piId, cid, ct)
                    : null;
            case "NcdRiskAssessment":
                if (!int.TryParse(v1Id, out var ncdId) || !await TableExistsAsync(v1, "PatientNcdQuestionnaire", ct))
                    return null;
                return await QueryOptionalIntAsync(v1, """SELECT "patientId" FROM public."PatientNcdQuestionnaire" WHERE id = @id""", ncdId, null, ct);
            case "Appointment":
                return int.TryParse(v1Id, out var apptId)
                    ? await QueryOptionalIntAsync(v1, """SELECT ar."userId" FROM public."Appointment" a JOIN public."AppointmentRequester" ar ON ar."appointmentId" = a.id WHERE a.id = @id AND a."clinicId" = @cid AND a."deletedAt" IS NULL LIMIT 1""", apptId, cid, ct)
                    : null;
            case "Consultation":
                return int.TryParse(v1Id, out var ctId)
                    ? await QueryOptionalIntAsync(v1, """SELECT COALESCE(cp."patientId", ar."userId") FROM public."ConsultationTicket" t LEFT JOIN public."ClinicPatient" cp ON cp.id = t."clinicPatientId" LEFT JOIN public."AppointmentRequester" ar ON ar."appointmentId" = t."appointmentId" WHERE t.id = @id AND t."clinicId" = @cid AND t."isActive" = true LIMIT 1""", ctId, cid, ct)
                    : null;
            case "PatientVitals":
                if (v1Id.StartsWith("vital:", StringComparison.Ordinal) && int.TryParse(v1Id[6..], out var vsId))
                    return await QueryOptionalIntAsync(v1, """SELECT vs."userId" FROM public."VitalSign" vs WHERE vs.id = @id AND vs."deletedAt" IS NULL AND vs."isActive" = true AND (vs."consultationTicketId" IS NULL OR EXISTS (SELECT 1 FROM public."ConsultationTicket" t WHERE t.id = vs."consultationTicketId" AND t."clinicId" = @cid))""", vsId, cid, ct);
                if (v1Id.StartsWith("preassess:", StringComparison.Ordinal) && int.TryParse(v1Id[10..], out var paId))
                    return await QueryOptionalIntAsync(v1, """SELECT ar."userId" FROM public."PreAssessmentNote" pa JOIN public."AppointmentRequester" ar ON ar."appointmentId" = pa."appointmentId" WHERE pa.id = @id AND pa."clinicId" = @cid LIMIT 1""", paId, cid, ct);
                return null;
            case "Prescription":
                return int.TryParse(v1Id, out var medId)
                    ? await QueryOptionalIntAsync(v1, """SELECT COALESCE(cp."patientId", cp2."patientId", ar."userId") FROM public."Medicine" m JOIN public."Prescription" p ON p.id = m."prescriptionId" JOIN public."ConsultationTicket" t ON t.id = p."consultationTicketId" AND t."isActive" = true AND t."clinicId" = @cid LEFT JOIN public."ClinicPatient" cp ON cp.id = p."patientId" LEFT JOIN public."ClinicPatient" cp2 ON cp2."patientId" = p."patientId" AND cp2."clinicId" = @cid LEFT JOIN public."AppointmentRequester" ar ON ar."appointmentId" = t."appointmentId" WHERE m.id = @id AND p."clinicId" = @cid AND p."isActive" = true AND m."deletedAt" IS NULL AND m."isActive" = true LIMIT 1""", medId, cid, ct)
                    : null;
            case "ClinicDispensingLog":
                return int.TryParse(v1Id, out var dispId)
                    ? await QueryOptionalIntAsync(v1, """SELECT COALESCE(cp."patientId", cp2."patientId", ar."userId") FROM public."MedicineDispenseRecord" md JOIN public."Medicine" m ON m.id = md."medicineId" JOIN public."Prescription" p ON p.id = m."prescriptionId" JOIN public."ConsultationTicket" t ON t.id = p."consultationTicketId" AND t."isActive" = true AND t."clinicId" = @cid LEFT JOIN public."ClinicPatient" cp ON cp.id = p."patientId" LEFT JOIN public."ClinicPatient" cp2 ON cp2."patientId" = p."patientId" AND cp2."clinicId" = @cid LEFT JOIN public."AppointmentRequester" ar ON ar."appointmentId" = t."appointmentId" WHERE md.id = @id AND md."isDispensed" = true AND p."clinicId" = @cid AND p."isActive" = true AND m."deletedAt" IS NULL AND m."isActive" = true LIMIT 1""", dispId, cid, ct)
                    : null;
            case "LabOrder":
                if (v1Id.StartsWith("lab:", StringComparison.Ordinal) && int.TryParse(v1Id[4..], out var labId))
                    return await QueryOptionalIntAsync(v1, """SELECT cp."patientId" FROM public."ClinicLaboratoryRequest" r JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId" WHERE r.id = @id AND r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true""", labId, cid, ct);
                if (v1Id.StartsWith("img:", StringComparison.Ordinal) && int.TryParse(v1Id[4..], out var imgId))
                    return await QueryOptionalIntAsync(v1, """SELECT cp."patientId" FROM public."ClinicImagingRequest" r JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId" WHERE r.id = @id AND r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true""", imgId, cid, ct);
                if (v1Id.StartsWith("ecg:", StringComparison.Ordinal) && int.TryParse(v1Id[4..], out var ecgId))
                    return await QueryOptionalIntAsync(v1, """SELECT cp."patientId" FROM public."ClinicHeartStationRequest" r JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId" WHERE r.id = @id AND r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true""", ecgId, cid, ct);
                return null;
            case "LabOrderItem":
                if (v1Id.StartsWith("lab:", StringComparison.Ordinal) && int.TryParse(v1Id[4..], out var labItemId))
                    return await QueryOptionalIntAsync(v1, """SELECT cp."patientId" FROM public."ClinicLaboratoryRequestProcedure" rp JOIN public."ClinicLaboratoryRequest" r ON r.id = rp."clinicLaboratoryRequestId" JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId" WHERE rp.id = @id AND r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true""", labItemId, cid, ct);
                if (v1Id.StartsWith("img:", StringComparison.Ordinal) && int.TryParse(v1Id[4..], out var imgItemId))
                    return await QueryOptionalIntAsync(v1, """SELECT cp."patientId" FROM public."ClinicImagingRequestProcedure" rp JOIN public."ClinicImagingRequest" r ON r.id = rp."clinicImagingRequestId" JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId" WHERE rp.id = @id AND r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true""", imgItemId, cid, ct);
                if (v1Id.StartsWith("ecg:", StringComparison.Ordinal) && int.TryParse(v1Id[4..], out var ecgItemId))
                    return await QueryOptionalIntAsync(v1, """SELECT cp."patientId" FROM public."ClinicHeartStationRequestProcedure" rp JOIN public."ClinicHeartStationRequest" r ON r.id = rp."clinicHeartStationRequestId" JOIN public."ClinicPatient" cp ON cp.id = r."clinicPatientId" WHERE rp.id = @id AND r."clinicId" = @cid AND r."deletedAt" IS NULL AND r."isActive" = true""", ecgItemId, cid, ct);
                return null;
            case "MedicalCertificate":
                return int.TryParse(v1Id, out var mcId)
                    ? await QueryOptionalIntAsync(v1, """SELECT cp."patientId" FROM public."ClinicMedicalCertificate" mc JOIN public."ClinicPatient" cp ON cp.id = mc."clinicPatientId" WHERE mc.id = @id AND mc."clinicId" = @cid AND mc."deletedAt" IS NULL AND mc."isActive" = true""", mcId, cid, ct)
                    : null;
            case "RecordAttachment":
                if (v1Id.StartsWith("file:", StringComparison.Ordinal) && int.TryParse(v1Id[5..], out var fileId))
                {
                    var hasFolderCols = await ColumnExistsAsync(v1, "Folder", "deletedAt", ct) &&
                                        await ColumnExistsAsync(v1, "Folder", "isActive", ct);
                    var folderCond = hasFolderCols
                        ? """AND (f."folderId" IS NULL OR (fo.id IS NOT NULL AND fo."deletedAt" IS NULL AND fo."isActive" = true))"""
                        : string.Empty;
                    return await QueryOptionalIntAsync(v1, $"""SELECT fo."userId" FROM public."File" f LEFT JOIN public."Folder" fo ON fo.id = f."folderId" LEFT JOIN public."FileSetting" fs ON fs."fileId" = f.id LEFT JOIN public."FolderSetting" fos ON fos."folderId" = fo.id WHERE f.id = @id AND f."isActive" = true AND f."deletedAt" IS NULL {folderCond} AND COALESCE(fs.privacy::text, 'PRIVATE') <> 'PRIVATE' AND COALESCE(fos.privacy::text, 'CLINIC') <> 'PRIVATE'""", fileId, null, ct);
                }
                if (v1Id.StartsWith("appt_att:", StringComparison.Ordinal) && int.TryParse(v1Id[9..], out var aaId))
                    return await QueryOptionalIntAsync(v1, """SELECT ar."userId" FROM public."AppointmentAttachment" aa JOIN public."Appointment" a ON a.id = aa."appointmentId" JOIN public."AppointmentRequester" ar ON ar."appointmentId" = a.id WHERE aa.id = @id AND a."clinicId" = @cid AND a."deletedAt" IS NULL LIMIT 1""", aaId, cid, ct);
                return null;
            case "PatientPhysicalExam":
            {
                await using var cmd = new NpgsqlCommand("""
                    SELECT pe."userId"
                    FROM public."PhysicalExamination" pe
                    WHERE pe.id = @id AND pe."deletedAt" IS NULL
                      AND (pe."consultationTicketId" IS NULL OR EXISTS (
                          SELECT 1 FROM public."ConsultationTicket" ct WHERE ct.id = pe."consultationTicketId" AND ct."clinicId" = @cid
                      ))
                    """, v1);
                cmd.Parameters.AddWithValue("id", v1Id);
                cmd.Parameters.AddWithValue("cid", cid);
                var obj = await cmd.ExecuteScalarAsync(ct);
                return obj is int i ? i : null;
            }
            case "PatientHomeMedication":
            {
                var basePart = v1Id.Contains(':', StringComparison.Ordinal) ? v1Id.Split(':')[0] : v1Id;
                return int.TryParse(basePart, out var homeMedId)
                    ? await QueryOptionalIntAsync(v1, """SELECT m."patientId" FROM public."Medication" m WHERE m.id = @id AND m."clinicId" = @cid""", homeMedId, cid, ct)
                    : null;
            }
            default:
                return null;
        }
    }

    private static async Task<int?> QueryOptionalIntAsync(
        NpgsqlConnection v1, string sql, int id, int? cid, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand(sql, v1);
        cmd.Parameters.AddWithValue("id", id);
        if (cid.HasValue) cmd.Parameters.AddWithValue("cid", cid.Value);
        var obj = await cmd.ExecuteScalarAsync(ct);
        return obj is int i ? i : null;
    }

    private static async Task<bool> IsUserActiveInV1Async(NpgsqlConnection v1, int v1UserId, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT EXISTS (
                SELECT 1 FROM public."User" u
                WHERE u.id = @uid AND u."isActive" = true AND u."deletedAt" IS NULL
            )
            """, v1);
        cmd.Parameters.AddWithValue("uid", v1UserId);
        return await cmd.ExecuteScalarAsync(ct) is true;
    }

    private static async Task<Dictionary<int, string>> LoadSinglePatientDisplayNameMapAsync(
        NpgsqlConnection v1, int v1UserId, CancellationToken ct)
    {
        var map = new Dictionary<int, string>();
        await using var cmd = new NpgsqlCommand("""
            SELECT "firstName", "lastName" FROM public."User" WHERE id = @uid
            """, v1);
        cmd.Parameters.AddWithValue("uid", v1UserId);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        if (await r.ReadAsync(ct))
        {
            var fn = SyncTransforms.CleanRequired(GetStr(r, 0), "Unknown", 100);
            var ln = SyncTransforms.CleanRequired(GetStr(r, 1), "Patient", 100);
            map[v1UserId] = SyncTransforms.CleanRequired($"{ln}, {fn}", "Patient", 150);
        }
        return map;
    }

    private static async Task<Dictionary<int, Guid>> LoadExistingConsultationQueueMapAsync(
        NpgsqlConnection v1, NpgsqlConnection v2, SyncBinding binding, List<int> cohortUserIds, CancellationToken ct)
    {
        var map = new Dictionary<int, Guid>();
        var ticketIds = new List<int>();
        await using (var cmd = new NpgsqlCommand("""
            SELECT t.id
            FROM public."ConsultationTicket" t
            LEFT JOIN public."ClinicPatient" cp ON cp.id = t."clinicPatientId"
            LEFT JOIN public."AppointmentRequester" ar ON ar."appointmentId" = t."appointmentId"
            WHERE t."clinicId" = @cid AND t."isActive" = true AND COALESCE(cp."patientId", ar."userId") = ANY(@ids)
            """, v1))
        {
            cmd.Parameters.AddWithValue("cid", binding.V1ClinicId!.Value);
            cmd.Parameters.AddWithValue("ids", cohortUserIds.ToArray());
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct)) ticketIds.Add(r.GetInt32(0));
        }

        if (ticketIds.Count == 0) return map;

        var v2ClinicId = binding.V2ClinicId!.Value;
        var consultIdToTicket = ticketIds.ToDictionary(tid => DeterministicUuid.SharedConsultationId(v2ClinicId, tid), tid => tid);
        await using (var v2Cmd = new NpgsqlCommand("""
            SELECT "Id", "QueueItemId"
            FROM public."Consultations"
            WHERE "Id" = ANY(@cids) AND "IsDeleted" = false AND "QueueItemId" IS NOT NULL
            """, v2))
        {
            v2Cmd.Parameters.AddWithValue("cids", consultIdToTicket.Keys.ToArray());
            await using var r = await v2Cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                var cid = r.GetGuid(0);
                if (consultIdToTicket.TryGetValue(cid, out var ticketId))
                {
                    map[ticketId] = r.GetGuid(1);
                }
            }
        }
        return map;
    }

    private static async Task<bool> TableExistsAsync(NpgsqlConnection conn, string tableName, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT EXISTS (
                SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = @tbl
            )
            """, conn);
        cmd.Parameters.AddWithValue("tbl", tableName);
        return await cmd.ExecuteScalarAsync(ct) is true;
    }

    private static async Task<bool> ColumnExistsAsync(NpgsqlConnection conn, string tableName, string columnName, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = @tbl AND column_name = @col
            )
            """, conn);
        cmd.Parameters.AddWithValue("tbl", tableName);
        cmd.Parameters.AddWithValue("col", columnName);
        return await cmd.ExecuteScalarAsync(ct) is true;
    }

    public static Dictionary<string, string?> BuildClinicPatientCanonicalMap(
        string fn, string ln, string? mn, string? suf, DateOnly? dob, string sex, string? civil, string? blood,
        string contact, string? landline, string? email, string? occupation, string? nat, string? rel, string? prefName, string? phPin,
        string? ecName, string? ecPhone, string? ecRel, string verificationStatus, string customFieldsJson,
        string? avatarUrl = null, bool includeAvatar = false)
    {
        var map = new Dictionary<string, string?>(StringComparer.Ordinal)
        {
            ["firstName"] = fn,
            ["lastName"] = ln,
            ["middleName"] = mn,
            ["suffix"] = suf,
            ["dateOfBirth"] = dob?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            ["sex"] = sex,
            ["civilStatus"] = civil,
            ["bloodType"] = blood,
            ["contactNumber"] = contact,
            ["landlineNumber"] = landline,
            ["email"] = email,
            ["occupation"] = occupation,
            ["nationality"] = nat,
            ["religion"] = rel,
            ["preferredName"] = prefName,
            ["philHealthNumber"] = phPin,
            ["emergencyContactName"] = ecName,
            ["emergencyContactNumber"] = ecPhone,
            ["emergencyContactRelationship"] = ecRel,
            ["verificationStatus"] = verificationStatus,
            ["customFields"] = customFieldsJson
        };
        if (includeAvatar)
        {
            map["avatarUrl"] = avatarUrl;
        }
        return map;
    }

    public static Dictionary<string, string?> BuildClinicSocialHistoryCanonicalMap(
        bool isSmoker, string? smokingStatus, bool isAlcoholDrinker, string? alcoholStatus,
        bool usesIllicitDrugs, bool isSexuallyActive) =>
        new(StringComparer.Ordinal)
        {
            ["isSmoker"] = isSmoker ? "true" : "false",
            ["smokingStatus"] = smokingStatus,
            ["isAlcoholDrinker"] = isAlcoholDrinker ? "true" : "false",
            ["alcoholStatus"] = alcoholStatus,
            ["usesIllicitDrugs"] = usesIllicitDrugs ? "true" : "false",
            ["isSexuallyActive"] = isSexuallyActive ? "true" : "false"
        };

    public static Dictionary<string, string?> BuildClinicReproductiveHistoryCanonicalMap(
        bool isApplicable, int? menarcheAge, DateOnly? lastMenstrualPeriod, int? menopauseAge, bool isMenopausal,
        int? coitarcheAge, string? contraceptiveMethod, int? periodDurationDays, int? cycleIntervalDays, int? padsPerDay,
        int gravidity, int parity, int termBirths, int pretermBirths, int abortions, int livingChildren,
        string? deliveryType, bool hadPreEclampsiaHypertension, bool receivedFamilyPlanningCounseling) =>
        new(StringComparer.Ordinal)
        {
            ["isApplicable"] = isApplicable ? "true" : "false",
            ["menarcheAge"] = menarcheAge?.ToString(CultureInfo.InvariantCulture),
            ["lastMenstrualPeriod"] = lastMenstrualPeriod?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            ["menopauseAge"] = menopauseAge?.ToString(CultureInfo.InvariantCulture),
            ["isMenopausal"] = isMenopausal ? "true" : "false",
            ["coitarcheAge"] = coitarcheAge?.ToString(CultureInfo.InvariantCulture),
            ["contraceptiveMethod"] = contraceptiveMethod,
            ["periodDurationDays"] = periodDurationDays?.ToString(CultureInfo.InvariantCulture),
            ["cycleIntervalDays"] = cycleIntervalDays?.ToString(CultureInfo.InvariantCulture),
            ["padsPerDay"] = padsPerDay?.ToString(CultureInfo.InvariantCulture),
            ["gravidity"] = gravidity.ToString(CultureInfo.InvariantCulture),
            ["parity"] = parity.ToString(CultureInfo.InvariantCulture),
            ["termBirths"] = termBirths.ToString(CultureInfo.InvariantCulture),
            ["pretermBirths"] = pretermBirths.ToString(CultureInfo.InvariantCulture),
            ["abortions"] = abortions.ToString(CultureInfo.InvariantCulture),
            ["livingChildren"] = livingChildren.ToString(CultureInfo.InvariantCulture),
            ["deliveryType"] = deliveryType,
            ["hadPreEclampsiaHypertension"] = hadPreEclampsiaHypertension ? "true" : "false",
            ["receivedFamilyPlanningCounseling"] = receivedFamilyPlanningCounseling ? "true" : "false"
        };

    public static string ComputeLegacyReproductiveHistory5KeyHash(Dictionary<string, string?> fields) =>
        DeterministicUuid.ComputeCanonicalHash(new Dictionary<string, string?>(StringComparer.Ordinal)
        {
            ["menarcheAge"] = fields.GetValueOrDefault("menarcheAge"),
            ["lastMenstrualPeriod"] = fields.GetValueOrDefault("lastMenstrualPeriod"),
            ["gravidity"] = fields.GetValueOrDefault("gravidity"),
            ["parity"] = fields.GetValueOrDefault("parity"),
            ["deliveryType"] = fields.GetValueOrDefault("deliveryType")
        });

    internal const string V1NcdHasAnswerPredicate = """
        (
            NULLIF(BTRIM(ncd.q1), '') IS NOT NULL OR NULLIF(BTRIM(ncd.q2), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd.q3), '') IS NOT NULL OR NULLIF(BTRIM(ncd.q4), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd.q5), '') IS NOT NULL OR NULLIF(BTRIM(ncd.q6), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd.q7), '') IS NOT NULL OR NULLIF(BTRIM(ncd.q8), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd.q9), '') IS NOT NULL OR NULLIF(BTRIM(ncd.q10), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd.q11), '') IS NOT NULL OR NULLIF(BTRIM(ncd.q12), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd.q13), '') IS NOT NULL OR NULLIF(BTRIM(ncd.q14), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd.q15), '') IS NOT NULL OR NULLIF(BTRIM(ncd.q16), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd.q17), '') IS NOT NULL OR NULLIF(BTRIM(ncd.q18), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd.q19), '') IS NOT NULL OR NULLIF(BTRIM(ncd.q20), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd.q21), '') IS NOT NULL OR NULLIF(BTRIM(ncd.q22), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd.q23), '') IS NOT NULL OR NULLIF(BTRIM(ncd.q24), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd."q19_Fbsmg"), '') IS NOT NULL OR NULLIF(BTRIM(ncd."q19_Fbsmmol"), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd."q20_Choleval"), '') IS NOT NULL OR NULLIF(BTRIM(ncd."q21_Ketonval"), '') IS NOT NULL OR
            NULLIF(BTRIM(ncd."q22_Proteinval"), '') IS NOT NULL
        )
        """;

    public sealed record MappedClinicNcdFields(
        bool? EatsProcessedFoodWeekly,
        bool? ThreeServingsVegetablesDaily,
        bool? TwoToThreeServingsFruitDaily,
        bool? PhysicalActivityAtLeast150MinsWeekly,
        string? DiagnosedDiabetes,
        bool? HasPolyphagia,
        bool? HasPolydipsia,
        bool? HasPolyuria,
        string? DiabetesMedicationStatus,
        bool? HasRaisedBloodGlucose,
        decimal? FastingBloodSugarMgDl,
        decimal? FastingBloodSugarMmolL,
        DateOnly? FastingBloodSugarDate,
        bool? HasChestPain,
        bool? PainInCenterOfChestOrLeftArm,
        bool? PainWhenWalkingUphill,
        bool? SlowsDownWhenPainOccurs,
        bool? PainRelievedWithin10Mins,
        bool? PainRelievedByNitrates,
        bool? PainRelievedWithin10MinsOrNitrates,
        bool? SevereChestPainOver30Mins,
        bool? TransientNeurologicalDeficits,
        bool? HasRaisedBloodLipids,
        decimal? TotalCholesterolMgDl,
        DateOnly? TotalCholesterolDate,
        bool? HasHistoryAnginaHeartAttack,
        bool? HasHistoryStrokeOrTia,
        bool? UrineKetonesPresent,
        string? UrineKetonesValue,
        DateOnly? UrineKetonesDate,
        bool? UrineProteinPresent,
        string? UrineProteinValue,
        DateOnly? UrineProteinDate,
        string RiskBand,
        string? CvdRiskLevelCode,
        decimal? CalculatedRiskScorePercent);

    public static MappedClinicNcdFields MapV1NcdToClinicFields(
        string? q1, string? q2, string? q3, string? q4, string? q5, string? q6, string? q7, string? q8,
        string? q9, string? q10, string? q11, string? q12, string? q13, string? q14, string? q15, string? q16,
        string? q17, string? q18, string? q19, string? q20, string? q21, string? q22, string? q23, string? q24,
        string? q19FbsMg, string? q19FbsMmol, DateOnly? q19FbsDate,
        string? q20CholeVal, DateOnly? q20CholeDate,
        string? q21KetonVal, DateOnly? q21KetonDate,
        string? q22ProteinVal, DateOnly? q22ProteinDate)
    {
        var eatsProcessed = SyncTransforms.ParseYnBool(q1);
        var threeVeg = SyncTransforms.ParseYnBool(q2);
        var twoFruit = SyncTransforms.ParseYnBool(q3);
        var active150 = SyncTransforms.ParseYnBool(q4);

        var diagDiabetes = SyncTransforms.NormalizeNcdYnx(q5);
        var polyphagia = SyncTransforms.ParseYnBool(q6);
        var polydipsia = SyncTransforms.ParseYnBool(q7);
        var polyuria = SyncTransforms.ParseYnBool(q8);
        var diabetesMed = string.Equals(diagDiabetes, "Y", StringComparison.Ordinal)
            ? SyncTransforms.NormalizeNcdYn(q18)
            : null;

        var rawFbsMg = SyncTransforms.ParseNcdDecimal(q19FbsMg, 0.01m, 9999.99m);
        var rawFbsMmol = SyncTransforms.ParseNcdDecimal(q19FbsMmol, 0.01m, 9999.99m);
        var rawFbsDate = SyncTransforms.ToSafeDateOnly(q19FbsDate);
        var raisedGlucose = SyncTransforms.ParseYnBool(q19);
        if (raisedGlucose is null && (rawFbsMg.HasValue || rawFbsMmol.HasValue || rawFbsDate.HasValue))
            raisedGlucose = true;
        var fbsMg = raisedGlucose == false ? null : rawFbsMg;
        var fbsMmol = raisedGlucose == false
            ? null
            : rawFbsMmol ?? (fbsMg.HasValue ? Math.Round(fbsMg.Value / 18.0182m, 2, MidpointRounding.AwayFromZero) : null);
        var fbsDate = raisedGlucose == false ? null : rawFbsDate;

        var rawCholVal = SyncTransforms.ParseNcdDecimal(q20CholeVal, 0.01m, 9999.99m);
        var rawCholDate = SyncTransforms.ToSafeDateOnly(q20CholeDate);
        var raisedLipids = SyncTransforms.ParseYnBool(q20);
        if (raisedLipids is null && (rawCholVal.HasValue || rawCholDate.HasValue))
            raisedLipids = true;
        var cholVal = raisedLipids == false ? null : rawCholVal;
        var cholDate = raisedLipids == false ? null : rawCholDate;

        var rawKetVal = SyncTransforms.Clean(q21KetonVal, 50);
        var rawKetDate = SyncTransforms.ToSafeDateOnly(q21KetonDate);
        var ketonesPresent = SyncTransforms.ParseYnBool(q21);
        if (ketonesPresent is null && (rawKetVal is not null || rawKetDate.HasValue))
            ketonesPresent = true;
        var ketVal = ketonesPresent == false ? null : rawKetVal;
        var ketDate = ketonesPresent == false ? null : rawKetDate;

        var rawProtVal = SyncTransforms.Clean(q22ProteinVal, 50);
        var rawProtDate = SyncTransforms.ToSafeDateOnly(q22ProteinDate);
        var proteinPresent = SyncTransforms.ParseYnBool(q22);
        if (proteinPresent is null && (rawProtVal is not null || rawProtDate.HasValue))
            proteinPresent = true;
        var protVal = proteinPresent == false ? null : rawProtVal;
        var protDate = proteinPresent == false ? null : rawProtDate;

        var rawQ10 = SyncTransforms.ParseYnBool(q10);
        var rawQ11 = SyncTransforms.ParseYnBool(q11);
        var hasChestPain = SyncTransforms.ParseYnBool(q9);
        if (hasChestPain is null && (rawQ10.HasValue || rawQ11.HasValue))
            hasChestPain = true;

        bool? painCenterLeft = null;
        bool? painUphill = null;
        bool? slowsDown = null;
        bool? relievedNitrates = null; // Q13: stand still / tablet under the tongue
        bool? relieved10Mins = null;   // Q14: goes away in less than 10 minutes
        bool? relieved10OrNitrates = null;
        if (hasChestPain == true)
        {
            painCenterLeft = rawQ10;
            painUphill = rawQ11;
            if (painUphill == true)
            {
                slowsDown = SyncTransforms.ParseYnBool(q12);
                relievedNitrates = SyncTransforms.ParseYnBool(q13);
                relieved10Mins = SyncTransforms.ParseYnBool(q14);
                if (relieved10Mins.HasValue || relievedNitrates.HasValue)
                {
                    relieved10OrNitrates = (relieved10Mins == true) || (relievedNitrates == true);
                }
            }
        }

        var severePain30 = SyncTransforms.ParseYnBool(q15);
        var transientNeuro = SyncTransforms.ParseYnBool(q16);
        var historyAngina = SyncTransforms.ParseYnBool(q23);
        var historyStroke = SyncTransforms.ParseYnBool(q24);

        var (riskBand, cvdCode, scorePct) = SyncTransforms.MapNcdRiskBand(
            q17, severePain30, transientNeuro, historyAngina, historyStroke);

        return new MappedClinicNcdFields(
            EatsProcessedFoodWeekly: eatsProcessed,
            ThreeServingsVegetablesDaily: threeVeg,
            TwoToThreeServingsFruitDaily: twoFruit,
            PhysicalActivityAtLeast150MinsWeekly: active150,
            DiagnosedDiabetes: diagDiabetes,
            HasPolyphagia: polyphagia,
            HasPolydipsia: polydipsia,
            HasPolyuria: polyuria,
            DiabetesMedicationStatus: diabetesMed,
            HasRaisedBloodGlucose: raisedGlucose,
            FastingBloodSugarMgDl: fbsMg,
            FastingBloodSugarMmolL: fbsMmol,
            FastingBloodSugarDate: fbsDate,
            HasChestPain: hasChestPain,
            PainInCenterOfChestOrLeftArm: painCenterLeft,
            PainWhenWalkingUphill: painUphill,
            SlowsDownWhenPainOccurs: slowsDown,
            PainRelievedWithin10Mins: relieved10Mins,
            PainRelievedByNitrates: relievedNitrates,
            PainRelievedWithin10MinsOrNitrates: relieved10OrNitrates,
            SevereChestPainOver30Mins: severePain30,
            TransientNeurologicalDeficits: transientNeuro,
            HasRaisedBloodLipids: raisedLipids,
            TotalCholesterolMgDl: cholVal,
            TotalCholesterolDate: cholDate,
            HasHistoryAnginaHeartAttack: historyAngina,
            HasHistoryStrokeOrTia: historyStroke,
            UrineKetonesPresent: ketonesPresent,
            UrineKetonesValue: ketVal,
            UrineKetonesDate: ketDate,
            UrineProteinPresent: proteinPresent,
            UrineProteinValue: protVal,
            UrineProteinDate: protDate,
            RiskBand: riskBand,
            CvdRiskLevelCode: cvdCode,
            CalculatedRiskScorePercent: scorePct);
    }

    public static Dictionary<string, string?> BuildClinicNcdCanonicalMap(MappedClinicNcdFields f)
    {
        static string? FmtBoolNullable(bool? b) => b.HasValue ? (b.Value ? "true" : "false") : null;
        static string? FmtDecNullable(decimal? d) => d?.ToString("0.00", CultureInfo.InvariantCulture);
        static string? FmtDateNullable(DateOnly? d) => d?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

        return new Dictionary<string, string?>(StringComparer.Ordinal)
        {
            ["eatsProcessedFoodWeekly"] = FmtBoolNullable(f.EatsProcessedFoodWeekly),
            ["threeServingsVegetablesDaily"] = FmtBoolNullable(f.ThreeServingsVegetablesDaily),
            ["twoToThreeServingsFruitDaily"] = FmtBoolNullable(f.TwoToThreeServingsFruitDaily),
            ["physicalActivityAtLeast150MinsWeekly"] = FmtBoolNullable(f.PhysicalActivityAtLeast150MinsWeekly),
            ["diagnosedDiabetes"] = f.DiagnosedDiabetes,
            ["hasPolyphagia"] = FmtBoolNullable(f.HasPolyphagia),
            ["hasPolydipsia"] = FmtBoolNullable(f.HasPolydipsia),
            ["hasPolyuria"] = FmtBoolNullable(f.HasPolyuria),
            ["diabetesMedicationStatus"] = f.DiabetesMedicationStatus,
            ["hasRaisedBloodGlucose"] = FmtBoolNullable(f.HasRaisedBloodGlucose),
            ["fastingBloodSugarMgDl"] = FmtDecNullable(f.FastingBloodSugarMgDl),
            ["fastingBloodSugarMmolL"] = FmtDecNullable(f.FastingBloodSugarMmolL),
            ["fastingBloodSugarDate"] = FmtDateNullable(f.FastingBloodSugarDate),
            ["hasChestPain"] = FmtBoolNullable(f.HasChestPain),
            ["painInCenterOfChestOrLeftArm"] = FmtBoolNullable(f.PainInCenterOfChestOrLeftArm),
            ["painWhenWalkingUphill"] = FmtBoolNullable(f.PainWhenWalkingUphill),
            ["slowsDownWhenPainOccurs"] = FmtBoolNullable(f.SlowsDownWhenPainOccurs),
            ["painRelievedWithin10Mins"] = FmtBoolNullable(f.PainRelievedWithin10Mins),
            ["painRelievedByNitrates"] = FmtBoolNullable(f.PainRelievedByNitrates),
            ["painRelievedWithin10MinsOrNitrates"] = FmtBoolNullable(f.PainRelievedWithin10MinsOrNitrates),
            ["severeChestPainOver30Mins"] = FmtBoolNullable(f.SevereChestPainOver30Mins),
            ["transientNeurologicalDeficits"] = FmtBoolNullable(f.TransientNeurologicalDeficits),
            ["hasRaisedBloodLipids"] = FmtBoolNullable(f.HasRaisedBloodLipids),
            ["totalCholesterolMgDl"] = FmtDecNullable(f.TotalCholesterolMgDl),
            ["totalCholesterolDate"] = FmtDateNullable(f.TotalCholesterolDate),
            ["hasHistoryAnginaHeartAttack"] = FmtBoolNullable(f.HasHistoryAnginaHeartAttack),
            ["hasHistoryStrokeOrTia"] = FmtBoolNullable(f.HasHistoryStrokeOrTia),
            ["urineKetonesPresent"] = FmtBoolNullable(f.UrineKetonesPresent),
            ["urineKetonesValue"] = f.UrineKetonesValue,
            ["urineKetonesDate"] = FmtDateNullable(f.UrineKetonesDate),
            ["urineProteinPresent"] = FmtBoolNullable(f.UrineProteinPresent),
            ["urineProteinValue"] = f.UrineProteinValue,
            ["urineProteinDate"] = FmtDateNullable(f.UrineProteinDate),
            ["riskBand"] = f.RiskBand,
            ["cvdRiskLevelCode"] = f.CvdRiskLevelCode,
            ["calculatedRiskScorePercent"] = FmtDecNullable(f.CalculatedRiskScorePercent)
        };
    }

    public static Dictionary<string, string?> BuildClinicVitalsCanonicalMap(
        int? systolicBp, int? diastolicBp, int? heartRateBpm, decimal? temperatureCelsius,
        decimal? oxygenSaturationPercent, decimal? heightCm, decimal? weightKg, decimal? bmi,
        string? notes, int? respiratoryRateBreathsPerMin = null) =>
        new(StringComparer.Ordinal)
        {
            ["systolicBp"] = systolicBp?.ToString(CultureInfo.InvariantCulture),
            ["diastolicBp"] = diastolicBp?.ToString(CultureInfo.InvariantCulture),
            ["heartRateBpm"] = heartRateBpm?.ToString(CultureInfo.InvariantCulture),
            ["respiratoryRateBreathsPerMin"] = respiratoryRateBreathsPerMin?.ToString(CultureInfo.InvariantCulture),
            ["temperatureCelsius"] = temperatureCelsius?.ToString("0.00", CultureInfo.InvariantCulture),
            ["oxygenSaturationPercent"] = oxygenSaturationPercent?.ToString("0.00", CultureInfo.InvariantCulture),
            ["heightCm"] = heightCm?.ToString("0.00", CultureInfo.InvariantCulture),
            ["weightKg"] = weightKg?.ToString("0.00", CultureInfo.InvariantCulture),
            ["bmi"] = bmi?.ToString("0.00", CultureInfo.InvariantCulture),
            ["notes"] = notes
        };

    public static Dictionary<string, string?> BuildClinicPreAssessCanonicalMap(
        string? preAssessmentNotes, string? preAssessmentRemarks, string? homeInstructions,
        bool includeRosCategory, string? rosCategory)
    {
        var map = new Dictionary<string, string?>(StringComparer.Ordinal)
        {
            ["preAssessmentNotes"] = preAssessmentNotes,
            ["preAssessmentRemarks"] = preAssessmentRemarks,
            ["homeInstructions"] = homeInstructions
        };
        if (includeRosCategory)
        {
            map["rosCategory"] = rosCategory;
        }
        return map;
    }

    private static string ComputeCanonicalHashWithoutKey(Dictionary<string, string?> fields, string keyToOmit)
    {
        var copy = new Dictionary<string, string?>(fields.Count, StringComparer.Ordinal);
        foreach (var kv in fields)
        {
            if (!string.Equals(kv.Key, keyToOmit, StringComparison.Ordinal))
            {
                copy[kv.Key] = kv.Value;
            }
        }
        return DeterministicUuid.ComputeCanonicalHash(copy);
    }

    private async Task<Dictionary<Guid, ExistingPatientState>> LoadExistingClinicPatientStatesAsync(
        NpgsqlConnection v2, Guid[] ids, bool hasAvatarCol, bool hasAvatarCryptoCol, CancellationToken ct)
    {
        var map = new Dictionary<Guid, ExistingPatientState>();
        var encryptedAvatarIds = new List<Guid>();
        var avatarCols = hasAvatarCol
            ? (hasAvatarCryptoCol ? ""","AvatarUrl","AvatarEncryptionAlgorithm" """ : ""","AvatarUrl",NULL::text """)
            : ",NULL::text,NULL::text";

        var sql = $"""
            SELECT "Id","FirstName","LastName","MiddleName","Suffix","DateOfBirth","Sex","CivilStatus","BloodType",
                   "ContactNumber","LandlineNumber","Email","Occupation","Nationality","Religion","PreferredName","PhilHealthNumber",
                   "EmergencyContactName","EmergencyContactNumber","EmergencyContactRelationship","VerificationStatus","CustomFields"::text
                   {avatarCols}
            FROM public."Patients"
            WHERE "Id" = ANY(@ids)
            """;
        await using (var cmd = new NpgsqlCommand(sql, v2))
        {
            cmd.Parameters.AddWithValue("ids", ids);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                var id = r.GetGuid(0);
                var dob = r.IsDBNull(5) ? (DateOnly?)null : r.GetFieldValue<DateOnly>(5);
                var cfRaw = r.IsDBNull(21) ? "{}" : r.GetString(21);
                var cfDict = JsonSerializer.Deserialize<Dictionary<string, object?>>(cfRaw) ?? new();
                var cfSorted = SyncTransforms.SerializeSortedJson(cfDict);
                var liveAvatar = hasAvatarCol ? SyncTransforms.Clean(GetStr(r, 22), 500) : null;
                var avatarEncAlg = hasAvatarCryptoCol ? GetStr(r, 23) : null;
                var isEncrypted = !string.IsNullOrWhiteSpace(liveAvatar)
                    && !string.Equals(avatarEncAlg ?? SyncTransforms.LegacyUnencryptedAlgorithm, SyncTransforms.LegacyUnencryptedAlgorithm, StringComparison.OrdinalIgnoreCase);
                if (isEncrypted)
                {
                    encryptedAvatarIds.Add(id);
                }

                map[id] = new ExistingPatientState(
                    BuildClinicPatientCanonicalMap(
                        r.GetString(1), r.GetString(2), GetStr(r, 3), GetStr(r, 4), dob, r.GetString(6),
                        GetStr(r, 7), GetStr(r, 8), r.GetString(9), GetStr(r, 10), GetStr(r, 11),
                        GetStr(r, 12), GetStr(r, 13), GetStr(r, 14), GetStr(r, 15), GetStr(r, 16),
                        GetStr(r, 17), GetStr(r, 18), GetStr(r, 19), GetStr(r, 20) ?? "Verified", cfSorted,
                        liveAvatar, includeAvatar: hasAvatarCol),
                    IsAvatarEncrypted: isEncrypted,
                    MigratedAvatarSourceUrl: null);
            }
        }

        if (encryptedAvatarIds.Count > 0)
        {
            var sources = await _ledger.LoadMigratedSourceInfoByPlaneAsync(
                SyncStoragePlane.ClinicPatientAvatar, encryptedAvatarIds, ct);
            foreach (var (id, src) in sources)
            {
                if (!map.TryGetValue(id, out var st)) continue;
                var normalizedSrc = SyncTransforms.Clean(src.SourceUrl, 500);
                st.Fields["avatarUrl"] = normalizedSrc;
                map[id] = st with { MigratedAvatarSourceUrl = normalizedSrc };
            }
        }

        return map;
    }

    private static async Task<long> ReadV1MaxChangelogSeqAsync(NpgsqlConnection v1, CancellationToken ct)
    {
        var (_, rawMaxSeq, _) = await ReadV1ChangelogBoundsAsync(v1, ct);
        return rawMaxSeq;
    }

    private static async Task<(bool Exists, long RawMaxSeq, long SafeMaxSeq)> ReadV1ChangelogBoundsAsync(NpgsqlConnection v1, CancellationToken ct)
    {
        try
        {
            const string sql = """
                WITH snap AS (
                    SELECT pg_snapshot_xmin(pg_current_snapshot()) AS s_xmin,
                           pg_snapshot_xmax(pg_current_snapshot()) AS s_xmax
                ),
                unsafe_floor AS (
                    SELECT COALESCE(MIN(c2.seq), 9223372036854775807) AS min_unsafe_seq
                    FROM _v1_sync.changelog c2, snap
                    WHERE age(c2.xmin) <= age((snap.s_xmin::text::bigint & 4294967295)::text::xid)
                )
                SELECT COALESCE((SELECT MAX(seq) FROM _v1_sync.changelog), 0) AS raw_max_seq,
                       COALESCE((
                           SELECT MAX(c.seq)
                           FROM _v1_sync.changelog c, snap, unsafe_floor uf
                           WHERE c.seq < uf.min_unsafe_seq
                             AND age(c.xmin) > age((snap.s_xmin::text::bigint & 4294967295)::text::xid)
                             AND (snap.s_xmin = snap.s_xmax OR c.changed_at < now() - interval '5 seconds')
                       ), 0) AS safe_max_seq
                """;
            await using var cmd = new NpgsqlCommand(sql, v1);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            if (await r.ReadAsync(ct))
            {
                return (true, r.GetInt64(0), r.GetInt64(1));
            }
            return (true, 0, 0);
        }
        catch
        {
            return (false, 0, 0);
        }
    }

    private static async Task<List<int>> QueryIdBucketAsync(
        NpgsqlConnection v1, string sql, int cid, int? oid, int lim, CancellationToken ct)
    {
        var list = new List<int>();
        await using var cmd = new NpgsqlCommand(sql, v1);
        cmd.Parameters.AddWithValue("cid", cid);
        cmd.Parameters.Add(new NpgsqlParameter("oid", NpgsqlDbType.Integer) { Value = (object?)oid ?? DBNull.Value });
        cmd.Parameters.AddWithValue("lim", lim);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        while (await r.ReadAsync(ct)) list.Add(r.GetInt32(0));
        return list;
    }

    private static async Task LoadNamesIntoSetAsync(
        NpgsqlConnection v1, string sql, int? oid, SortedSet<string> target, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand(sql, v1);
        if (oid.HasValue) cmd.Parameters.AddWithValue("oid", oid.Value);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        while (await r.ReadAsync(ct))
        {
            var val = SyncTransforms.Clean(GetStr(r, 0));
            if (val is not null) target.Add(val);
        }
    }

    private static async Task<Dictionary<int, string>> LoadV1LookupIntStringAsync(NpgsqlConnection v1, string sql, CancellationToken ct)
    {
        var map = new Dictionary<int, string>();
        await using var cmd = new NpgsqlCommand(sql, v1);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        while (await r.ReadAsync(ct))
        {
            if (!r.IsDBNull(1)) map[r.GetInt32(0)] = r.GetString(1);
        }
        return map;
    }

    private static async Task<Dictionary<int, ClinicianSnapshot>> LoadV1ClinicianSnapshotsAsync(NpgsqlConnection v1, CancellationToken ct)
    {
        var map = new Dictionary<int, ClinicianSnapshot>();
        const string sql = """
            SELECT hp.id,
                   COALESCE(NULLIF(trim(concat_ws(' ', prof.title, prof.name, prof.suffix)), ''),
                            NULLIF(trim(concat_ws(' ', u."firstName", u."lastName")), ''),
                            'Clinic Physician') AS doc_name,
                   pd."licenseNumber",
                   pd."ptrNumber"
            FROM public."HealthcareProvider" hp
            LEFT JOIN public."HPProfile" prof ON prof."healthcareProviderId" = hp.id
            LEFT JOIN public."User" u ON u.id = hp."userId"
            LEFT JOIN public."ProfessionalDetails" pd ON pd."healthcareProverId" = hp.id
            """;
        await using var cmd = new NpgsqlCommand(sql, v1);
        await using var r = await cmd.ExecuteReaderAsync(ct);
        while (await r.ReadAsync(ct))
        {
            map[r.GetInt32(0)] = new ClinicianSnapshot(
                SyncTransforms.CleanRequired(GetStr(r, 1), "Clinic Physician", 150),
                SyncTransforms.Clean(GetStr(r, 2), 50),
                SyncTransforms.Clean(GetStr(r, 3), 50));
        }
        return map;
    }

    private static async Task<bool> IsUserInBindingScopeAsync(
        NpgsqlConnection v1,
        int v1UserId,
        int? v1ClinicId,
        int? v1OrgId,
        CancellationToken ct)
    {
        const string sql = """
            SELECT EXISTS (
                SELECT 1
                FROM public."User" u
                WHERE u.id = @uid
                  AND (
                      (@cid IS NOT NULL AND EXISTS (
                          SELECT 1 FROM public."ClinicPatient" cp
                          WHERE cp."patientId" = u.id AND cp."clinicId" = @cid AND cp."deletedAt" IS NULL
                      ))
                      OR (
                          @oid IS NOT NULL
                          AND EXISTS (
                              SELECT 1 FROM public."OrganizationMember" om
                              WHERE om."userId" = u.id AND om."organizationId" = @oid
                          )
                          AND (@cid IS NULL OR NOT EXISTS (
                              SELECT 1 FROM public."ClinicPatient" cp_del
                              WHERE cp_del."patientId" = u.id AND cp_del."clinicId" = @cid AND cp_del."deletedAt" IS NOT NULL
                          ))
                      )
                  )
            )
            """;
        await using var cmd = new NpgsqlCommand(sql, v1);
        cmd.Parameters.AddWithValue("uid", v1UserId);
        cmd.Parameters.Add(new NpgsqlParameter("cid", NpgsqlDbType.Integer) { Value = (object?)v1ClinicId ?? DBNull.Value });
        cmd.Parameters.Add(new NpgsqlParameter("oid", NpgsqlDbType.Integer) { Value = (object?)v1OrgId ?? DBNull.Value });
        var result = await cmd.ExecuteScalarAsync(ct);
        return result is true;
    }

    private static async Task<long> ScalarInt64Async(
        NpgsqlConnection conn, string sql, IEnumerable<(string Key, object Value)> parms, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand(sql, conn);
        foreach (var (k, v) in parms) cmd.Parameters.AddWithValue(k, v);
        return Convert.ToInt64(await cmd.ExecuteScalarAsync(ct));
    }

    private static DateTimeOffset CombineManilaDateTime(DateOnly? date, string? timeStart, DateTimeOffset fallback)
    {
        if (!date.HasValue) return fallback;
        TimeOnly time = new(8, 0);
        if (!string.IsNullOrWhiteSpace(timeStart) &&
            (TimeOnly.TryParse(timeStart.Trim(), CultureInfo.InvariantCulture, out var parsed) ||
             DateTime.TryParse(timeStart.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out var dtParsed) && (parsed = TimeOnly.FromDateTime(dtParsed)) != default))
        {
            time = parsed;
        }
        var local = date.Value.ToDateTime(time);
        return new DateTimeOffset(local, ManilaOffset).ToUniversalTime();
    }

    private static string? GetStr(NpgsqlDataReader r, int i) => r.IsDBNull(i) ? null : r.GetString(i);

    private static bool? GetBoolNullable(NpgsqlDataReader r, int i) => r.IsDBNull(i) ? null : r.GetBoolean(i);

    private static DateOnly? GetSafeDateOnly(NpgsqlDataReader r, int i)
    {
        if (r.IsDBNull(i)) return null;
        var val = r.GetValue(i);
        return val switch
        {
            DateOnly d => SyncTransforms.ToSafeDateOnly(d),
            DateTime dt => SyncTransforms.ToSafeDateOnly(dt),
            DateTimeOffset dto => SyncTransforms.ToSafeDateOnly(dto.UtcDateTime),
            _ => null
        };
    }

    private static DateTimeOffset? GetUtc(NpgsqlDataReader r, int i)
    {
        if (r.IsDBNull(i)) return null;
        var val = r.GetValue(i);
        return val switch
        {
            DateTimeOffset dto => dto.ToUniversalTime(),
            DateTime dt => new DateTimeOffset(DateTime.SpecifyKind(dt, DateTimeKind.Utc)),
            _ => null
        };
    }

    private static decimal? GetDecNullable(NpgsqlDataReader r, int i)
    {
        if (r.IsDBNull(i)) return null;
        var val = r.GetValue(i);
        return val switch
        {
            decimal dec => dec,
            double dbl when !double.IsNaN(dbl) && !double.IsInfinity(dbl) => Convert.ToDecimal(Math.Round(dbl, 4)),
            float flt when !float.IsNaN(flt) && !float.IsInfinity(flt) => Convert.ToDecimal(Math.Round(flt, 4)),
            int iv => (decimal)iv,
            _ => null
        };
    }
}
