using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Messaging.Handlers;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Documents.Security;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interoperability;
using ClinicEz.Shared.Licensing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Services;

/// <summary>
/// Background service executing on application boot (and periodically thereafter for post-boot v1 migrations)
/// to idempotently backfill portal and directory projections:
/// 1. Facility join settings with 4-char clinic discriminator.
/// 2. Active Manila queue board snapshots (zero-PHI).
/// 3. Unbounded, batched document attestations for all unattested signed/paid clinical documents (no 365-day or 500-row cap).
/// 4. Verified and published live directory snapshots to <c>patient-api</c>.
/// </summary>
public sealed class ClinicPortalStartupBackfillHostedService : BackgroundService
{
    public const int DefaultAttestationBatchSize = 250;
    public const int DefaultPatientDocumentBatchSize = 25;
    public static readonly TimeSpan DefaultSweepInterval = TimeSpan.FromSeconds(15);

    private readonly IServiceProvider _services;
    private readonly ILogger<ClinicPortalStartupBackfillHostedService> _logger;
    private readonly int _attestationBatchSize;
    private readonly int _patientDocumentBatchSize;
    private readonly TimeSpan _sweepInterval;

    [ActivatorUtilitiesConstructor]
    public ClinicPortalStartupBackfillHostedService(
        IServiceProvider services,
        ILogger<ClinicPortalStartupBackfillHostedService> logger)
        : this(services, logger, DefaultAttestationBatchSize, DefaultSweepInterval, DefaultPatientDocumentBatchSize)
    {
    }

    public ClinicPortalStartupBackfillHostedService(
        IServiceProvider services,
        ILogger<ClinicPortalStartupBackfillHostedService> logger,
        int attestationBatchSize,
        TimeSpan? sweepInterval = null,
        int patientDocumentBatchSize = DefaultPatientDocumentBatchSize)
    {
        _services = services;
        _logger = logger;
        _attestationBatchSize = Math.Max(1, attestationBatchSize);
        _patientDocumentBatchSize = Math.Max(1, patientDocumentBatchSize);
        _sweepInterval = sweepInterval is { TotalSeconds: > 0 } interval ? interval : DefaultSweepInterval;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await BackfillAsync(stoppingToken);

        using var timer = new PeriodicTimer(_sweepInterval);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                if (!await timer.WaitForNextTickAsync(stoppingToken))
                    break;

                await BackfillPendingDocumentAttestationsAsync(stoppingToken);
                await BackfillPendingPatientDocumentsAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "[ClinicEz.Clinic] ClinicPortalStartupBackfillHostedService: Periodic attestation sweep failed.");
            }
        }
    }

    /// <summary>Executes all portal/directory startup backfill phases once. Public for tests.</summary>
    public async Task BackfillAsync(CancellationToken stoppingToken)
    {
        try
        {
            using var scope = _services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();

            _logger.LogInformation("[ClinicEz.Clinic] ClinicPortalStartupBackfillHostedService: Starting portal projection backfill...");

            var clinics = await db.Settings.IgnoreQueryFilters()
                .Where(s => !s.IsDeleted)
                .ToListAsync(stoppingToken);

            if (clinics.Count == 0)
            {
                _logger.LogInformation("[ClinicEz.Clinic] ClinicPortalStartupBackfillHostedService: No clinics found to backfill.");
                return;
            }

            var publisher = new InteropPublisher(db);
            var licenseValidator = scope.ServiceProvider.GetService<IFacilityLicenseValidator>();
            var storageService = scope.ServiceProvider.GetService<IClinicStorageService>();
            var encryptionService = scope.ServiceProvider.GetService<IClinicEncryptionService>();
            var tz = ClinicTimeZoneResolver.ResolveTimeZone("Asia/Manila");
            var todayManila = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, tz));

            foreach (var clinic in clinics)
            {
                // Phase 1: Join settings
                var disc = clinic.ClinicId.ToString("N")[..4].ToUpperInvariant();
                if (!string.IsNullOrWhiteSpace(clinic.JoinCode) && !clinic.JoinCode.Contains('-'))
                {
                    clinic.JoinCode = $"{disc}-{clinic.JoinCode.Trim().ToUpperInvariant()}";
                }

                publisher.Enqueue(
                    InteropTypes.FacilityJoinSettingsUpdated,
                    Party.ForFacility(clinic.TenantId, clinic.ClinicId.ToString(), FacilityType.Clinic),
                    Party.Portal,
                    clinic.ClinicId,
                    new FacilityJoinSettingsUpdatedPayload
                    {
                        TenantId = clinic.TenantId,
                        FacilityId = clinic.ClinicId,
                        IsJoinEnabled = clinic.IsJoinEnabled,
                        IsMembersOnly = clinic.IsMembersOnly,
                        JoinCode = clinic.JoinCode,
                        JoinCodeExpiresAtUtc = clinic.JoinCodeExpiresAt,
                        FacilityAddress = clinic.LetterheadAddress,
                        OperatingHours = clinic.OperatingHours,
                        UpdatedAtUtc = DateTime.UtcNow
                    });

                // Phase 2: Active Manila queue board snapshot
                var dbTickets = await db.QueueItems.IgnoreQueryFilters().AsNoTracking()
                    .Where(q => q.ClinicId == clinic.ClinicId && q.QueueDate == todayManila && !q.IsDeleted)
                    .ToListAsync(stoppingToken);

                var nowServing = dbTickets
                    .Where(q => q.Status == QueueStatus.InConsultation)
                    .OrderByDescending(q => q.CalledTime ?? DateTime.MinValue)
                    .ThenBy(q => q.SequenceNumber)
                    .Select(q => new QueueBoardServingItemDto
                    {
                        QueueItemId = q.Id,
                        TicketNumber = q.QueueNumber,
                        DoctorName = q.DoctorName,
                        RoomOrStation = q.RoomOrStation,
                        CalledTime = q.CalledTime,
                        Status = q.Status.ToString()
                    })
                    .ToList();

                var upNext = dbTickets
                    .Where(q => q.Status != QueueStatus.Diverted &&
                                q.Status != QueueStatus.DischargedNonDoctor &&
                                ((q.VisitType.IsPhysicianConsultation() &&
                                  (q.Status == QueueStatus.Waiting || q.Status == QueueStatus.Triaged || q.Status == QueueStatus.OnHold))
                                 || q.Status == QueueStatus.PendingProcedure
                                 || q.Status == QueueStatus.ReEvaluation))
                    .OrderByDescending(q => q.Priority)
                    .ThenBy(q => q.SequenceNumber)
                    .Select(q => new QueueBoardUpcomingItemDto
                    {
                        QueueItemId = q.Id,
                        TicketNumber = q.QueueNumber,
                        DisplayName = null, // STRICT ZERO PHI ENFORCEMENT
                        Priority = q.Priority.ToString(),
                        Status = q.Status.ToString(),
                        SequenceNumber = q.SequenceNumber,
                        CheckInTime = q.CheckInTime
                    })
                    .ToList();

                publisher.Enqueue(
                    InteropTypes.QueueBoardUpdated,
                    Party.ForFacility(clinic.TenantId, clinic.ClinicId.ToString(), FacilityType.Clinic),
                    Party.Portal,
                    Guid.NewGuid(),
                    new QueueBoardUpdatedPayload
                    {
                        TenantId = clinic.TenantId,
                        FacilityId = clinic.ClinicId,
                        QueueDate = todayManila,
                        GeneratedAtUtc = DateTime.UtcNow,
                        IsAcceptingWalkIns = !clinic.IsOnlineBookingPaused,
                        PatientsWaitingCount = upNext.Count,
                        TvDisplayPin = clinic.TvDisplayPin,
                        TvDisplaySoundTheme = clinic.TvDisplaySoundTheme ?? "classicChime",
                        TvDisplayVoiceEnabled = clinic.TvDisplayVoiceEnabled,
                        TvDisplayShowPhysicianName = clinic.TvDisplayShowPhysicianName,
                        NowServing = nowServing,
                        UpNext = upNext
                    });

                // Phase 4: Self-heal live patient directory snapshot for verified & published clinics
                await DirectoryInteropSyncHelper.EnqueueDirectorySnapshotIfVerifiedAndPublishedAsync(
                    db,
                    publisher,
                    clinic,
                    stoppingToken,
                    licenseValidator,
                    storageService,
                    encryptionService);
            }

            await db.SaveChangesAsync(stoppingToken);

            // Phase 3: Unbounded, idempotent batched document attestation backfill
            var totalAttested = await BackfillPendingDocumentAttestationsAsync(stoppingToken);
            var totalPatientDocs = await BackfillPendingPatientDocumentsAsync(stoppingToken);
            _logger.LogInformation(
                "[ClinicEz.Clinic] ClinicPortalStartupBackfillHostedService: Completed portal projection backfill successfully ({TotalAttested} document attestations staged, {TotalPatientDocs} official patient documents queued).",
                totalAttested, totalPatientDocs);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "[ClinicEz.Clinic] ClinicPortalStartupBackfillHostedService: Failed to backfill portal projections.");
        }
    }

    /// <summary>
    /// Drains all unattested signed/paid clinical documents across all clinics in bounded batches
    /// (no 365-day cutoff and no 500-row ceiling). Idempotent via <c>PortalAttestedAt</c>.
    /// </summary>
    public async Task<int> BackfillPendingDocumentAttestationsAsync(CancellationToken stoppingToken)
    {
        using var scope = _services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var securityService = scope.ServiceProvider.GetRequiredService<IDocumentSecurityService>();

        // Fast short-circuit on periodic sweeps when nothing needs attestation
        var hasPending =
            await db.MedicalCertificates.IgnoreQueryFilters().AsNoTracking()
                .AnyAsync(m => !m.IsDeleted && m.IsSigned && m.PortalAttestedAt == null, stoppingToken)
            || await db.ReferralLetters.IgnoreQueryFilters().AsNoTracking()
                .AnyAsync(r => !r.IsDeleted && r.IsSigned && r.PortalAttestedAt == null, stoppingToken)
            || await db.Consultations.IgnoreQueryFilters().AsNoTracking()
                .AnyAsync(e => !e.IsDeleted && e.PortalAttestedAt == null &&
                               (e.IsSigned || e.Prescriptions.Any(p => p.IsDispensed || p.IsClinicDispensed)) &&
                               (!string.IsNullOrEmpty(e.PrescriptionNumber) || e.Prescriptions.Any()), stoppingToken)
            || await db.LabOrders.IgnoreQueryFilters().AsNoTracking()
                .AnyAsync(o => !o.IsDeleted && o.IsSigned && o.PortalAttestedAt == null, stoppingToken)
            || await db.Invoices.IgnoreQueryFilters().AsNoTracking()
                .AnyAsync(i => !i.IsDeleted && i.Status == InvoiceStatus.Paid && i.PortalAttestedAt == null, stoppingToken);

        if (!hasPending) return 0;

        var clinics = await db.Settings.IgnoreQueryFilters().AsNoTracking()
            .Where(s => !s.IsDeleted)
            .ToListAsync(stoppingToken);

        if (clinics.Count == 0) return 0;

        var publisher = new InteropPublisher(db);
        var totalAttested = 0;

        foreach (var clinic in clinics)
        {
            totalAttested += await DrainMedicalCertificatesAsync(db, publisher, securityService, clinic, stoppingToken);
            totalAttested += await DrainReferralLettersAsync(db, publisher, securityService, clinic, stoppingToken);
            totalAttested += await DrainPrescriptionsAsync(db, publisher, securityService, clinic, stoppingToken);
            totalAttested += await DrainLabOrdersAsync(db, publisher, securityService, clinic, stoppingToken);
            totalAttested += await DrainInvoicesAsync(db, publisher, securityService, clinic, stoppingToken);
        }

        if (totalAttested > 0)
        {
            _logger.LogInformation(
                "[ClinicEz.Clinic] ClinicPortalStartupBackfillHostedService: Staged {Count} pending document attestations across {ClinicCount} clinic(s).",
                totalAttested, clinics.Count);
        }

        return totalAttested;
    }

    private async Task<int> DrainMedicalCertificatesAsync(
        ApplicationDbContext db,
        InteropPublisher publisher,
        IDocumentSecurityService securityService,
        FacilitySettings clinic,
        CancellationToken ct)
    {
        var count = 0;
        while (!ct.IsCancellationRequested)
        {
            var batch = await db.MedicalCertificates.IgnoreQueryFilters()
                .Where(m => m.ClinicId == clinic.ClinicId && !m.IsDeleted && m.IsSigned && m.PortalAttestedAt == null)
                .OrderBy(m => m.Id)
                .Take(_attestationBatchSize)
                .ToListAsync(ct);

            if (batch.Count == 0) break;

            var attestedAt = DateTime.UtcNow;
            foreach (var cert in batch)
            {
                var payload = DocumentAttestationPayloadBuilder.BuildMedicalCertificate(cert, clinic, securityService);
                publisher.Enqueue(
                    InteropTypes.DocumentAttestationPublished,
                    Party.ForFacility(payload.TenantId, cert.ClinicId.ToString(), FacilityType.Clinic),
                    Party.Portal,
                    cert.Id,
                    payload);
                cert.PortalAttestedAt = attestedAt;
            }

            await db.SaveChangesAsync(ct);
            db.ChangeTracker.Clear();
            count += batch.Count;

            if (batch.Count < _attestationBatchSize) break;
        }
        return count;
    }

    private async Task<int> DrainReferralLettersAsync(
        ApplicationDbContext db,
        InteropPublisher publisher,
        IDocumentSecurityService securityService,
        FacilitySettings clinic,
        CancellationToken ct)
    {
        var count = 0;
        while (!ct.IsCancellationRequested)
        {
            var batch = await db.ReferralLetters.IgnoreQueryFilters()
                .Where(r => r.ClinicId == clinic.ClinicId && !r.IsDeleted && r.IsSigned && r.PortalAttestedAt == null)
                .OrderBy(r => r.Id)
                .Take(_attestationBatchSize)
                .ToListAsync(ct);

            if (batch.Count == 0) break;

            var attestedAt = DateTime.UtcNow;
            foreach (var referral in batch)
            {
                var payload = DocumentAttestationPayloadBuilder.BuildReferralLetter(referral, clinic, securityService);
                publisher.Enqueue(
                    InteropTypes.DocumentAttestationPublished,
                    Party.ForFacility(payload.TenantId, referral.ClinicId.ToString(), FacilityType.Clinic),
                    Party.Portal,
                    referral.Id,
                    payload);
                referral.PortalAttestedAt = attestedAt;
            }

            await db.SaveChangesAsync(ct);
            db.ChangeTracker.Clear();
            count += batch.Count;

            if (batch.Count < _attestationBatchSize) break;
        }
        return count;
    }

    private async Task<int> DrainPrescriptionsAsync(
        ApplicationDbContext db,
        InteropPublisher publisher,
        IDocumentSecurityService securityService,
        FacilitySettings clinic,
        CancellationToken ct)
    {
        var count = 0;
        while (!ct.IsCancellationRequested)
        {
            var batch = await db.Consultations.IgnoreQueryFilters()
                .Include(e => e.Prescriptions)
                .Where(e => e.ClinicId == clinic.ClinicId && !e.IsDeleted && e.PortalAttestedAt == null &&
                            (e.IsSigned || e.Prescriptions.Any(p => p.IsDispensed || p.IsClinicDispensed)) &&
                            (!string.IsNullOrEmpty(e.PrescriptionNumber) || e.Prescriptions.Any()))
                .OrderBy(e => e.Id)
                .Take(_attestationBatchSize)
                .ToListAsync(ct);

            if (batch.Count == 0) break;

            var attestedAt = DateTime.UtcNow;
            var stagedInBatch = 0;
            foreach (var encounter in batch)
            {
                var payloads = DocumentAttestationPayloadBuilder.BuildPrescriptions(encounter, clinic, securityService);
                foreach (var payload in payloads)
                {
                    publisher.Enqueue(
                        InteropTypes.DocumentAttestationPublished,
                        Party.ForFacility(payload.TenantId, encounter.ClinicId.ToString(), FacilityType.Clinic),
                        Party.Portal,
                        payload.SourceDocumentId,
                        payload);
                    stagedInBatch++;
                }
                encounter.PortalAttestedAt = attestedAt;
            }

            await db.SaveChangesAsync(ct);
            db.ChangeTracker.Clear();
            count += stagedInBatch;

            if (batch.Count < _attestationBatchSize) break;
        }
        return count;
    }

    private async Task<int> DrainLabOrdersAsync(
        ApplicationDbContext db,
        InteropPublisher publisher,
        IDocumentSecurityService securityService,
        FacilitySettings clinic,
        CancellationToken ct)
    {
        var count = 0;
        while (!ct.IsCancellationRequested)
        {
            var batch = await db.LabOrders.IgnoreQueryFilters()
                .Include(o => o.Items)
                .Where(o => o.ClinicId == clinic.ClinicId && !o.IsDeleted && o.IsSigned && o.PortalAttestedAt == null)
                .OrderBy(o => o.Id)
                .Take(_attestationBatchSize)
                .ToListAsync(ct);

            if (batch.Count == 0) break;

            var attestedAt = DateTime.UtcNow;
            foreach (var order in batch)
            {
                var payload = DocumentAttestationPayloadBuilder.BuildLabOrder(order, clinic, securityService, clinic.TenantId);
                publisher.Enqueue(
                    InteropTypes.DocumentAttestationPublished,
                    Party.ForFacility(payload.TenantId, order.ClinicId.ToString(), FacilityType.Clinic),
                    Party.Portal,
                    order.Id,
                    payload);
                order.PortalAttestedAt = attestedAt;
            }

            await db.SaveChangesAsync(ct);
            db.ChangeTracker.Clear();
            count += batch.Count;

            if (batch.Count < _attestationBatchSize) break;
        }
        return count;
    }

    private async Task<int> DrainInvoicesAsync(
        ApplicationDbContext db,
        InteropPublisher publisher,
        IDocumentSecurityService securityService,
        FacilitySettings clinic,
        CancellationToken ct)
    {
        var count = 0;
        while (!ct.IsCancellationRequested)
        {
            var batch = await db.Invoices.IgnoreQueryFilters()
                .Include(i => i.LineItems)
                .Where(i => i.ClinicId == clinic.ClinicId && !i.IsDeleted && i.Status == InvoiceStatus.Paid && i.PortalAttestedAt == null)
                .OrderBy(i => i.Id)
                .Take(_attestationBatchSize)
                .ToListAsync(ct);

            if (batch.Count == 0) break;

            var attestedAt = DateTime.UtcNow;
            foreach (var invoice in batch)
            {
                var payload = DocumentAttestationPayloadBuilder.BuildInvoice(invoice, clinic, securityService, clinic.TenantId);
                publisher.Enqueue(
                    InteropTypes.DocumentAttestationPublished,
                    Party.ForFacility(payload.TenantId, invoice.ClinicId.ToString(), FacilityType.Clinic),
                    Party.Portal,
                    invoice.Id,
                    payload);
                invoice.PortalAttestedAt = attestedAt;
            }

            await db.SaveChangesAsync(ct);
            db.ChangeTracker.Clear();
            count += batch.Count;

            if (batch.Count < _attestationBatchSize) break;
        }
        return count;
    }

    /// <summary>
    /// Renders official clinic QuestPDFs and queues <c>patient.document.issued</c> interop messages for signed/dispensed
    /// documents belonging to patients linked to a patient-app account (<see cref="Patient.CloudPatientId"/>), so V1-synced
    /// and pre-existing clinical records achieve visual and byte parity with Clinic App downloads. Idempotent via
    /// <c>PatientDocumentSyncedAt</c>; capped per sweep at <see cref="_patientDocumentBatchSize"/> so PDF generation never
    /// starves the host.
    /// </summary>
    public async Task<int> BackfillPendingPatientDocumentsAsync(CancellationToken stoppingToken)
    {
        using var scope = _services.CreateScope();
        var pdfService = scope.ServiceProvider.GetService<IClinicDocumentPdfService>();
        var patientDocuments = scope.ServiceProvider.GetService<IPatientDocumentPublisher>();
        if (pdfService == null || patientDocuments == null)
            return 0;

        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var securityService = scope.ServiceProvider.GetService<IDocumentSecurityService>() ?? new DocumentSecurityService();
        var configuration = scope.ServiceProvider.GetService<IConfiguration>();
        var uploadGrantService = scope.ServiceProvider.GetService<IUploadGrantService>();

        var hasPending =
            await db.Consultations.IgnoreQueryFilters().AsNoTracking()
                .AnyAsync(e => !e.IsDeleted && e.PatientDocumentSyncedAt == null &&
                               (e.IsSigned || e.Prescriptions.Any(rx => rx.IsDispensed || rx.IsClinicDispensed)) &&
                               e.Prescriptions.Any() &&
                               db.Patients.IgnoreQueryFilters().Any(p =>
                                   !p.IsDeleted && p.ClinicId == e.ClinicId && p.Id == e.PatientId &&
                                   p.CloudPatientId != null && p.CloudPatientId != Guid.Empty), stoppingToken)
            || await db.MedicalCertificates.IgnoreQueryFilters().AsNoTracking()
                .AnyAsync(m => !m.IsDeleted && m.IsSigned && m.PatientDocumentSyncedAt == null &&
                               db.Patients.IgnoreQueryFilters().Any(p =>
                                   !p.IsDeleted && p.ClinicId == m.ClinicId && p.Id == m.PatientId &&
                                   p.CloudPatientId != null && p.CloudPatientId != Guid.Empty), stoppingToken)
            || await db.ReferralLetters.IgnoreQueryFilters().AsNoTracking()
                .AnyAsync(r => !r.IsDeleted && r.IsSigned && r.PatientDocumentSyncedAt == null &&
                               db.Patients.IgnoreQueryFilters().Any(p =>
                                   !p.IsDeleted && p.ClinicId == r.ClinicId && p.Id == r.PatientId &&
                                   p.CloudPatientId != null && p.CloudPatientId != Guid.Empty), stoppingToken)
            || await db.LabOrders.IgnoreQueryFilters().AsNoTracking()
                .AnyAsync(o => !o.IsDeleted && o.IsSigned && o.PatientDocumentSyncedAt == null &&
                               db.Patients.IgnoreQueryFilters().Any(p =>
                                   !p.IsDeleted && p.ClinicId == o.ClinicId && p.Id == o.PatientId &&
                                   p.CloudPatientId != null && p.CloudPatientId != Guid.Empty), stoppingToken);

        if (!hasPending) return 0;

        var clinics = await db.Settings.IgnoreQueryFilters().AsNoTracking()
            .Where(s => !s.IsDeleted)
            .ToListAsync(stoppingToken);
        if (clinics.Count == 0) return 0;

        var remaining = _patientDocumentBatchSize;
        var totalSynced = 0;

        foreach (var clinic in clinics)
        {
            if (remaining <= 0 || stoppingToken.IsCancellationRequested) break;
            var identity = new ClinicIdentity(clinic.TenantId, clinic.ClinicId, clinic.ClinicName);

            var rxCount = await BackfillClinicPrescriptionsAsync(
                db, pdfService, patientDocuments, configuration, clinic, identity, remaining, stoppingToken);
            totalSynced += rxCount;
            remaining -= rxCount;
            if (remaining <= 0 || stoppingToken.IsCancellationRequested) break;

            var mcCount = await BackfillClinicMedicalCertificatesAsync(
                db, pdfService, patientDocuments, securityService, configuration, clinic, identity, remaining, stoppingToken);
            totalSynced += mcCount;
            remaining -= mcCount;
            if (remaining <= 0 || stoppingToken.IsCancellationRequested) break;

            var refCount = await BackfillClinicReferralLettersAsync(
                db, pdfService, patientDocuments, securityService, configuration, clinic, identity, remaining, stoppingToken);
            totalSynced += refCount;
            remaining -= refCount;
            if (remaining <= 0 || stoppingToken.IsCancellationRequested) break;

            var labCount = await BackfillClinicLabOrdersAsync(
                db, pdfService, patientDocuments, uploadGrantService, clinic, identity, remaining, stoppingToken);
            totalSynced += labCount;
            remaining -= labCount;
        }

        if (totalSynced > 0)
        {
            _logger.LogInformation(
                "[ClinicEz.Clinic] ClinicPortalStartupBackfillHostedService: Queued {Count} official patient documents across {ClinicCount} clinic(s).",
                totalSynced, clinics.Count);
        }

        return totalSynced;
    }

    private async Task<int> BackfillClinicPrescriptionsAsync(
        ApplicationDbContext db,
        IClinicDocumentPdfService pdfService,
        IPatientDocumentPublisher patientDocuments,
        IConfiguration? configuration,
        FacilitySettings clinic,
        ClinicIdentity identity,
        int limit,
        CancellationToken ct)
    {
        var batch = await db.Consultations.IgnoreQueryFilters()
            .Include(e => e.Prescriptions)
            .Include(e => e.Diagnoses)
            .Where(e => e.ClinicId == clinic.ClinicId && !e.IsDeleted && e.PatientDocumentSyncedAt == null &&
                        (e.IsSigned || e.Prescriptions.Any(rx => rx.IsDispensed || rx.IsClinicDispensed)) &&
                        e.Prescriptions.Any() &&
                        db.Patients.IgnoreQueryFilters().Any(p =>
                            !p.IsDeleted && p.ClinicId == e.ClinicId && p.Id == e.PatientId &&
                            p.CloudPatientId != null && p.CloudPatientId != Guid.Empty))
            .OrderBy(e => e.Id)
            .Take(limit)
            .ToListAsync(ct);

        if (batch.Count == 0) return 0;

        var patientIds = batch.Select(e => e.PatientId).Distinct().ToList();
        var doctorIds = batch.Select(e => e.DoctorId).Where(id => id != Guid.Empty).Distinct().ToList();

        var patients = await db.Patients.IgnoreQueryFilters().AsNoTracking()
            .Include(p => p.Allergies)
            .Where(p => p.ClinicId == clinic.ClinicId && patientIds.Contains(p.Id))
            .ToDictionaryAsync(p => p.Id, ct);

        var doctors = doctorIds.Count > 0
            ? await db.StaffMembers.IgnoreQueryFilters().AsNoTracking()
                .Where(s => s.ClinicId == clinic.ClinicId && doctorIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id, ct)
            : new Dictionary<Guid, StaffMember>();

        var nowUtc = DateTime.UtcNow;
        var synced = 0;

        foreach (var encounter in batch)
        {
            try
            {
                patients.TryGetValue(encounter.PatientId, out var patient);
                doctors.TryGetValue(encounter.DoctorId, out var doctor);

                var (pdfBytes, pdfFileName) = ClinicOfficialDocumentPdfHelper.RenderPrescriptionPdf(
                    pdfService, encounter, patient, doctor, clinic, configuration, out _);

                var effectivePrc = !string.IsNullOrWhiteSpace(encounter.DoctorPrcLicense)
                    ? encounter.DoctorPrcLicense.Trim()
                    : doctor?.PrcLicenseNumber?.Trim() ?? string.Empty;

                var rxEvent = ClinicOfficialDocumentPdfHelper.BuildPrescriptionIssuedEvent(
                    encounter, identity, patient, doctor, effectivePrc, branchId: null, pharmacy: null, configuration);

                if (await patientDocuments.PublishAsync(new PatientDocumentDraft(
                    encounter.ClinicId,
                    encounter.PatientId,
                    encounter.Id,
                    PatientDocumentKind.Prescription,
                    $"Prescription {rxEvent.PrescriptionNumber}",
                    rxEvent.IssuedAt,
                    Status: encounter.RxDispenseStatus.ToString(),
                    VerificationToken: rxEvent.PublicVerificationToken,
                    VerificationUrl: rxEvent.PublicVerificationUrl,
                    ClaimToken: encounter.RxClaimToken,
                    Body: rxEvent,
                    OfficialPdfBytes: pdfBytes,
                    OfficialPdfFileName: pdfFileName), ct))
                {
                    encounter.PatientDocumentSyncedAt = nowUtc;
                    synced++;
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogWarning(ex,
                    "[ClinicEz.Clinic] ClinicPortalStartupBackfillHostedService: Failed to backfill official Rx PDF for consultation {ConsultationId}.",
                    encounter.Id);
            }
        }

        await db.SaveChangesAsync(ct);
        db.ChangeTracker.Clear();
        return synced;
    }

    private async Task<int> BackfillClinicMedicalCertificatesAsync(
        ApplicationDbContext db,
        IClinicDocumentPdfService pdfService,
        IPatientDocumentPublisher patientDocuments,
        IDocumentSecurityService securityService,
        IConfiguration? configuration,
        FacilitySettings clinic,
        ClinicIdentity identity,
        int limit,
        CancellationToken ct)
    {
        var batch = await db.MedicalCertificates.IgnoreQueryFilters()
            .Where(m => m.ClinicId == clinic.ClinicId && !m.IsDeleted && m.IsSigned && m.PatientDocumentSyncedAt == null &&
                        db.Patients.IgnoreQueryFilters().Any(p =>
                            !p.IsDeleted && p.ClinicId == m.ClinicId && p.Id == m.PatientId &&
                            p.CloudPatientId != null && p.CloudPatientId != Guid.Empty))
            .OrderBy(m => m.Id)
            .Take(limit)
            .ToListAsync(ct);

        if (batch.Count == 0) return 0;

        var patientIds = batch.Select(m => m.PatientId).Distinct().ToList();
        var doctorIds = batch.Select(m => m.DoctorId).Where(id => id != Guid.Empty).Distinct().ToList();

        var patients = await db.Patients.IgnoreQueryFilters().AsNoTracking()
            .Where(p => p.ClinicId == clinic.ClinicId && patientIds.Contains(p.Id))
            .ToDictionaryAsync(p => p.Id, ct);

        var doctors = doctorIds.Count > 0
            ? await db.StaffMembers.IgnoreQueryFilters().AsNoTracking()
                .Where(s => s.ClinicId == clinic.ClinicId && doctorIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id, ct)
            : new Dictionary<Guid, StaffMember>();

        var portalBase = VerificationUrlResolver.Resolve(configuration);
        var nowUtc = DateTime.UtcNow;
        var synced = 0;

        foreach (var cert in batch)
        {
            try
            {
                patients.TryGetValue(cert.PatientId, out var patient);
                doctors.TryGetValue(cert.DoctorId, out var doctor);

                var issuedAt = cert.SignedAt ?? cert.CreatedAt;
                cert.SecurityDigest ??= securityService.ComputeDocumentDigest(
                    cert.TenantId, "MED-CERT", cert.CertificateNumber, cert.PatientId, cert.PrcLicenseNumber, issuedAt);
                var verifyUrl = securityService.GenerateVerificationUrl(portalBase, "med-cert", cert.CertificateNumber, cert.SecurityDigest);

                var (pdfBytes, pdfFileName) = ClinicOfficialDocumentPdfHelper.RenderMedicalCertificatePdf(
                    pdfService, cert, patient, doctor, clinic);

                if (await patientDocuments.PublishAsync(new PatientDocumentDraft(
                    cert.ClinicId,
                    cert.PatientId,
                    cert.Id,
                    PatientDocumentKind.MedicalCertificate,
                    $"Medical certificate {cert.CertificateNumber}",
                    issuedAt,
                    Status: "Issued",
                    VerificationToken: cert.CertificateNumber,
                    VerificationUrl: verifyUrl,
                    Body: ClinicOfficialDocumentPdfHelper.BuildMedicalCertificateIssuedPayload(
                        cert, identity, issuedAt, verifyUrl),
                    OfficialPdfBytes: pdfBytes,
                    OfficialPdfFileName: pdfFileName), ct))
                {
                    cert.PatientDocumentSyncedAt = nowUtc;
                    synced++;
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogWarning(ex,
                    "[ClinicEz.Clinic] ClinicPortalStartupBackfillHostedService: Failed to backfill official MedCert PDF for {CertificateId}.",
                    cert.Id);
            }
        }

        await db.SaveChangesAsync(ct);
        db.ChangeTracker.Clear();
        return synced;
    }

    private async Task<int> BackfillClinicReferralLettersAsync(
        ApplicationDbContext db,
        IClinicDocumentPdfService pdfService,
        IPatientDocumentPublisher patientDocuments,
        IDocumentSecurityService securityService,
        IConfiguration? configuration,
        FacilitySettings clinic,
        ClinicIdentity identity,
        int limit,
        CancellationToken ct)
    {
        var batch = await db.ReferralLetters.IgnoreQueryFilters()
            .Where(r => r.ClinicId == clinic.ClinicId && !r.IsDeleted && r.IsSigned && r.PatientDocumentSyncedAt == null &&
                        db.Patients.IgnoreQueryFilters().Any(p =>
                            !p.IsDeleted && p.ClinicId == r.ClinicId && p.Id == r.PatientId &&
                            p.CloudPatientId != null && p.CloudPatientId != Guid.Empty))
            .OrderBy(r => r.Id)
            .Take(limit)
            .ToListAsync(ct);

        if (batch.Count == 0) return 0;

        var patientIds = batch.Select(r => r.PatientId).Distinct().ToList();
        var doctorIds = batch.Select(r => r.ReferringDoctorId).Where(id => id != Guid.Empty).Distinct().ToList();

        var patients = await db.Patients.IgnoreQueryFilters().AsNoTracking()
            .Where(p => p.ClinicId == clinic.ClinicId && patientIds.Contains(p.Id))
            .ToDictionaryAsync(p => p.Id, ct);

        var doctors = doctorIds.Count > 0
            ? await db.StaffMembers.IgnoreQueryFilters().AsNoTracking()
                .Where(s => s.ClinicId == clinic.ClinicId && doctorIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id, ct)
            : new Dictionary<Guid, StaffMember>();

        var portalBase = VerificationUrlResolver.Resolve(configuration);
        var nowUtc = DateTime.UtcNow;
        var synced = 0;

        foreach (var referral in batch)
        {
            try
            {
                patients.TryGetValue(referral.PatientId, out var patient);
                doctors.TryGetValue(referral.ReferringDoctorId, out var doctor);

                var issuedAt = referral.SignedAt ?? referral.CreatedAt;
                var prc = referral.ReferringDoctorPrcNumber ?? doctor?.PrcLicenseNumber ?? "PRC-DOCTOR";
                referral.ReferringDoctorPrcNumber ??= prc;
                referral.SecurityDigest ??= securityService.ComputeDocumentDigest(
                    referral.TenantId, "REFERRAL", referral.ReferralNumber, referral.PatientId, prc, issuedAt);
                var verifyUrl = securityService.GenerateVerificationUrl(portalBase, "referral", referral.ReferralNumber, referral.SecurityDigest);

                var (pdfBytes, pdfFileName) = ClinicOfficialDocumentPdfHelper.RenderReferralLetterPdf(
                    pdfService, referral, patient, doctor, clinic);

                if (await patientDocuments.PublishAsync(new PatientDocumentDraft(
                    referral.ClinicId,
                    referral.PatientId,
                    referral.Id,
                    PatientDocumentKind.ReferralLetter,
                    $"Referral letter {referral.ReferralNumber}",
                    issuedAt,
                    Status: "Issued",
                    VerificationToken: referral.ReferralNumber,
                    VerificationUrl: verifyUrl,
                    Body: ClinicOfficialDocumentPdfHelper.BuildReferralLetterIssuedPayload(
                        referral, identity.TenantId, identity.ClinicId, identity.Name, prc, issuedAt, verifyUrl),
                    OfficialPdfBytes: pdfBytes,
                    OfficialPdfFileName: pdfFileName), ct))
                {
                    referral.PatientDocumentSyncedAt = nowUtc;
                    synced++;
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogWarning(ex,
                    "[ClinicEz.Clinic] ClinicPortalStartupBackfillHostedService: Failed to backfill official Referral PDF for {ReferralId}.",
                    referral.Id);
            }
        }

        await db.SaveChangesAsync(ct);
        db.ChangeTracker.Clear();
        return synced;
    }

    private async Task<int> BackfillClinicLabOrdersAsync(
        ApplicationDbContext db,
        IClinicDocumentPdfService pdfService,
        IPatientDocumentPublisher patientDocuments,
        IUploadGrantService? uploadGrantService,
        FacilitySettings clinic,
        ClinicIdentity identity,
        int limit,
        CancellationToken ct)
    {
        var batch = await db.LabOrders.IgnoreQueryFilters()
            .Include(o => o.Items)
            .Where(o => o.ClinicId == clinic.ClinicId && !o.IsDeleted && o.IsSigned && o.PatientDocumentSyncedAt == null &&
                        db.Patients.IgnoreQueryFilters().Any(p =>
                            !p.IsDeleted && p.ClinicId == o.ClinicId && p.Id == o.PatientId &&
                            p.CloudPatientId != null && p.CloudPatientId != Guid.Empty))
            .OrderBy(o => o.Id)
            .Take(limit)
            .ToListAsync(ct);

        if (batch.Count == 0) return 0;

        var patientIds = batch.Select(o => o.PatientId).Distinct().ToList();
        var doctorIds = batch
            .Where(o => o.OrderedByDoctorId.HasValue && o.OrderedByDoctorId.Value != Guid.Empty)
            .Select(o => o.OrderedByDoctorId!.Value)
            .Distinct()
            .ToList();

        var patients = await db.Patients.IgnoreQueryFilters().AsNoTracking()
            .Where(p => p.ClinicId == clinic.ClinicId && patientIds.Contains(p.Id))
            .ToDictionaryAsync(p => p.Id, ct);

        var doctors = doctorIds.Count > 0
            ? await db.StaffMembers.IgnoreQueryFilters().AsNoTracking()
                .Where(s => s.ClinicId == clinic.ClinicId && doctorIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id, ct)
            : new Dictionary<Guid, StaffMember>();

        var nowUtc = DateTime.UtcNow;
        var synced = 0;

        foreach (var order in batch)
        {
            try
            {
                patients.TryGetValue(order.PatientId, out var patient);
                StaffMember? doctor = order.OrderedByDoctorId.HasValue && doctors.TryGetValue(order.OrderedByDoctorId.Value, out var d)
                    ? d
                    : null;

                var upload = new MintedUploadGrant(string.Empty, string.Empty, nowUtc.AddDays(30));
                if (uploadGrantService != null)
                {
                    try
                    {
                        upload = await uploadGrantService.MintAsync(order, UploaderKind.ExternalLab, ct);
                    }
                    catch (InvalidOperationException)
                    {
                        // Clinic:PortalBaseUrl not configured in minimal environments; still emit the official PDF.
                    }
                }

                var issuedAt = order.StageChangedAt != default ? order.StageChangedAt : order.OrderDate;
                var prc = order.RequestingPhysicianPrcNo ?? doctor?.PrcLicenseNumber;
                var requisition = ClinicOfficialDocumentPdfHelper.BuildLabRequisitionIssuedEvent(
                    order,
                    identity,
                    patient,
                    doctor,
                    prc,
                    doctor?.PtrNumber,
                    order.OrderedByDoctorName,
                    branchId: null,
                    (order.QueueItemId ?? order.ConsultationId ?? order.Id).ToString(),
                    upload,
                    issuedAt);

                var (pdfBytes, _) = ClinicOfficialDocumentPdfHelper.RenderLabRequisitionPdf(
                    pdfService, order, patient, doctor, clinic, upload.Url);

                if (await patientDocuments.PublishAsync(new PatientDocumentDraft(
                    order.ClinicId,
                    order.PatientId,
                    order.Id,
                    PatientDocumentKind.LabRequest,
                    $"Laboratory request {order.OrderNumber}",
                    issuedAt,
                    Status: order.Stage.ToString(),
                    ClaimToken: order.ClaimToken,
                    Body: requisition,
                    OfficialPdfBytes: pdfBytes,
                    OfficialPdfFileName: $"LabRequest-{order.OrderNumber}.pdf"), ct))
                {
                    order.PatientDocumentSyncedAt = nowUtc;
                    synced++;
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogWarning(ex,
                    "[ClinicEz.Clinic] ClinicPortalStartupBackfillHostedService: Failed to backfill official LabRequest PDF for {LabOrderId}.",
                    order.Id);
            }
        }

        await db.SaveChangesAsync(ct);
        db.ChangeTracker.Clear();
        return synced;
    }
}
