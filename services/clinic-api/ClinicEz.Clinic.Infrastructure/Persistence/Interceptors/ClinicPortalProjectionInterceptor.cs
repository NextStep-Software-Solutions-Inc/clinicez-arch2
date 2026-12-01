using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Documents.Security;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Persistence;
using ClinicEz.Shared.Interoperability;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace ClinicEz.Clinic.Infrastructure.Persistence.Interceptors;

public sealed class ClinicPortalProjectionInterceptor : SaveChangesInterceptor
{
    private readonly IDocumentSecurityService _securityService;
    private readonly HashSet<Guid> _pendingLogoChangedClinics = new();
    private readonly HashSet<Guid> _justAttestedDocumentIds = new();
    private bool _isResettingLogoAttestations;

    public ClinicPortalProjectionInterceptor(IDocumentSecurityService? securityService = null)
    {
        _securityService = securityService ?? new DocumentSecurityService();
    }

    public override InterceptionResult<int> SavingChanges(DbContextEventData eventData, InterceptionResult<int> result)
    {
        if (_isResettingLogoAttestations) return result;
        StageProjectionsAsync(eventData.Context, CancellationToken.None).GetAwaiter().GetResult();
        return result;
    }

    public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData eventData,
        InterceptionResult<int> result,
        CancellationToken cancellationToken = default)
    {
        if (_isResettingLogoAttestations) return result;
        await StageProjectionsAsync(eventData.Context, cancellationToken);
        return result;
    }

    public override int SavedChanges(SaveChangesCompletedEventData eventData, int result)
    {
        if (!_isResettingLogoAttestations && _pendingLogoChangedClinics.Count > 0)
        {
            ResetAttestationsForLogoChangesAsync(eventData.Context, CancellationToken.None).GetAwaiter().GetResult();
        }
        return result;
    }

    public override async ValueTask<int> SavedChangesAsync(
        SaveChangesCompletedEventData eventData,
        int result,
        CancellationToken cancellationToken = default)
    {
        if (!_isResettingLogoAttestations && _pendingLogoChangedClinics.Count > 0)
        {
            await ResetAttestationsForLogoChangesAsync(eventData.Context, cancellationToken);
        }
        return result;
    }

    public override void SaveChangesFailed(DbContextErrorEventData eventData)
    {
        _pendingLogoChangedClinics.Clear();
        _justAttestedDocumentIds.Clear();
    }

    public override Task SaveChangesFailedAsync(DbContextErrorEventData eventData, CancellationToken cancellationToken = default)
    {
        _pendingLogoChangedClinics.Clear();
        _justAttestedDocumentIds.Clear();
        return Task.CompletedTask;
    }

    private async Task StageProjectionsAsync(DbContext? context, CancellationToken cancellationToken)
    {
        if (context is not ApplicationDbContext db) return;

        db.ChangeTracker.DetectChanges();

        var settingEntries = db.ChangeTracker.Entries<FacilitySettings>()
            .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
            .ToList();

        var queueEntries = db.ChangeTracker.Entries<QueueItem>()
            .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
            .ToList();

        var medCertEntries = db.ChangeTracker.Entries<MedicalCertificate>()
            .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
            .ToList();

        var referralEntries = db.ChangeTracker.Entries<ReferralLetter>()
            .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
            .ToList();

        var encounterEntries = db.ChangeTracker.Entries<ConsultationEncounter>()
            .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
            .ToList();

        var labOrderEntries = db.ChangeTracker.Entries<LabOrder>()
            .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
            .ToList();

        var invoiceEntries = db.ChangeTracker.Entries<Invoice>()
            .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
            .ToList();

        if (settingEntries.Count == 0 && queueEntries.Count == 0 &&
            medCertEntries.Count == 0 && referralEntries.Count == 0 &&
            encounterEntries.Count == 0 && labOrderEntries.Count == 0 &&
            invoiceEntries.Count == 0)
        {
            return;
        }

        var publisher = new InteropPublisher(db);
        var clinicSettingsCache = new Dictionary<Guid, FacilitySettings>();

        // Cache existing outbox correlations already queued in this transaction to prevent duplicates
        var alreadyStaged = db.ChangeTracker.Entries<InteropOutboxMessage>()
            .Where(e => e.State == EntityState.Added)
            .Select(e => (e.Entity.Type, e.Entity.CorrelationId))
            .ToHashSet();

        // 1. Process ClinicSettings -> FacilityJoinSettingsUpdated
        _pendingLogoChangedClinics.Clear();
        _justAttestedDocumentIds.Clear();
        foreach (var entry in settingEntries)
        {
            var settings = entry.Entity;
            clinicSettingsCache[settings.ClinicId] = settings;

            if (entry.State == EntityState.Deleted) continue;

            if (entry.State == EntityState.Modified)
            {
                var origLogo = DocumentAttestationPayloadBuilder.NormalizeLogoUrl(
                    entry.OriginalValues.GetValue<string?>(nameof(FacilitySettings.PrimaryLogoUrl)));
                var nextLogo = DocumentAttestationPayloadBuilder.NormalizeLogoUrl(settings.PrimaryLogoUrl);
                if (!string.Equals(origLogo, nextLogo, StringComparison.Ordinal))
                {
                    _pendingLogoChangedClinics.Add(settings.ClinicId);
                }
            }
            else if (entry.State == EntityState.Added && !string.IsNullOrWhiteSpace(settings.PrimaryLogoUrl))
            {
                _pendingLogoChangedClinics.Add(settings.ClinicId);
            }

            // Prefix auto-generated join code with 4-char clinic discriminator if un-prefixed
            var discriminator = settings.ClinicId.ToString("N")[..4].ToUpperInvariant();
            if (!string.IsNullOrWhiteSpace(settings.JoinCode) && !settings.JoinCode.Contains('-'))
            {
                settings.JoinCode = $"{discriminator}-{settings.JoinCode.Trim().ToUpperInvariant()}";
            }

            if (alreadyStaged.Contains((InteropTypes.FacilityJoinSettingsUpdated, settings.ClinicId)))
            {
                continue;
            }

            var joinPayload = new FacilityJoinSettingsUpdatedPayload
            {
                TenantId = settings.TenantId,
                FacilityId = settings.ClinicId,
                IsJoinEnabled = settings.IsJoinEnabled,
                JoinCode = settings.JoinCode,
                JoinCodeExpiresAtUtc = settings.JoinCodeExpiresAt,
                FacilityAddress = settings.LetterheadAddress,
                OperatingHours = settings.OperatingHours,
                UpdatedAtUtc = DateTime.UtcNow
            };

            publisher.Enqueue(
                InteropTypes.FacilityJoinSettingsUpdated,
                Party.ForFacility(settings.TenantId, settings.ClinicId.ToString(), FacilityType.Clinic),
                Party.Portal,
                settings.ClinicId,
                joinPayload);

            alreadyStaged.Add((InteropTypes.FacilityJoinSettingsUpdated, settings.ClinicId));
        }

        // 2. Process QueueItems & ClinicSettings -> QueueBoardUpdated (Zero PHI, Manila Day)
        var affectedClinicsForQueue = queueEntries.Select(q => (q.Entity.TenantId, q.Entity.ClinicId))
            .Concat(settingEntries.Select(s => (s.Entity.TenantId, s.Entity.ClinicId)))
            .Distinct()
            .ToList();

        if (affectedClinicsForQueue.Count > 0)
        {
            foreach (var (tenantId, clinicId) in affectedClinicsForQueue)
            {
                var settings = await GetClinicSettingsAsync(db, clinicId, clinicSettingsCache, cancellationToken);
                var isAcceptingWalkIns = settings == null || !settings.IsOnlineBookingPaused;
                var tz = ClinicTimeZoneResolver.ResolveTimeZone(settings?.TimeZoneId);
                var todayClinic = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, tz));

                // Load existing persisted tickets for today
                var dbTickets = await db.QueueItems.IgnoreQueryFilters().AsNoTracking()
                    .Where(q => q.ClinicId == clinicId && q.QueueDate == todayClinic && !q.IsDeleted && !q.IsDirectVisit)
                    .ToListAsync(cancellationToken);

                // Overlay change tracker modifications
                var activeTickets = dbTickets.ToDictionary(t => t.Id);

                foreach (var qEntry in queueEntries.Where(e => e.Entity.ClinicId == clinicId))
                {
                    if (qEntry.State == EntityState.Deleted || qEntry.Entity.IsDeleted || qEntry.Entity.IsDirectVisit)
                    {
                        activeTickets.Remove(qEntry.Entity.Id);
                    }
                    else if (qEntry.Entity.QueueDate == todayClinic)
                    {
                        activeTickets[qEntry.Entity.Id] = qEntry.Entity;
                    }
                }

                var allTickets = activeTickets.Values.ToList();

                var nowServing = allTickets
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

                var upNext = allTickets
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

                var queuePayload = new QueueBoardUpdatedPayload
                {
                    TenantId = tenantId,
                    FacilityId = clinicId,
                    QueueDate = todayClinic,
                    GeneratedAtUtc = DateTime.UtcNow,
                    IsAcceptingWalkIns = isAcceptingWalkIns,
                    PatientsWaitingCount = upNext.Count,
                    TvDisplayPin = settings?.TvDisplayPin,
                    TvDisplaySoundTheme = settings?.TvDisplaySoundTheme ?? "classicChime",
                    TvDisplayVoiceEnabled = settings?.TvDisplayVoiceEnabled ?? false,
                    TvDisplayShowPhysicianName = settings?.TvDisplayShowPhysicianName ?? true,
                    NowServing = nowServing,
                    UpNext = upNext
                };

                publisher.Enqueue(
                    InteropTypes.QueueBoardUpdated,
                    Party.ForFacility(tenantId, clinicId.ToString(), FacilityType.Clinic),
                    Party.Portal,
                    Guid.NewGuid(),
                    queuePayload);
            }
        }

        var attestedNowUtc = DateTime.UtcNow;

        // 3. Process Medical Certificates -> DocumentAttestationPublished
        foreach (var entry in medCertEntries)
        {
            var cert = entry.Entity;
            if (!WasEverSigned(entry, cert.IsSigned)) continue;

            if (alreadyStaged.Contains((InteropTypes.DocumentAttestationPublished, cert.Id))) continue;

            var settings = await GetClinicSettingsAsync(db, cert.ClinicId, clinicSettingsCache, cancellationToken);
            var payload = DocumentAttestationPayloadBuilder.BuildMedicalCertificate(cert, settings, _securityService);

            publisher.Enqueue(
                InteropTypes.DocumentAttestationPublished,
                Party.ForFacility(cert.TenantId, cert.ClinicId.ToString(), FacilityType.Clinic),
                Party.Portal,
                cert.Id,
                payload);

            cert.PortalAttestedAt = attestedNowUtc;
            _justAttestedDocumentIds.Add(cert.Id);
            alreadyStaged.Add((InteropTypes.DocumentAttestationPublished, cert.Id));
        }

        // 4. Process Referral Letters -> DocumentAttestationPublished
        foreach (var entry in referralEntries)
        {
            var referral = entry.Entity;
            if (!WasEverSigned(entry, referral.IsSigned)) continue;

            if (alreadyStaged.Contains((InteropTypes.DocumentAttestationPublished, referral.Id))) continue;

            var settings = await GetClinicSettingsAsync(db, referral.ClinicId, clinicSettingsCache, cancellationToken);
            var payload = DocumentAttestationPayloadBuilder.BuildReferralLetter(referral, settings, _securityService);

            publisher.Enqueue(
                InteropTypes.DocumentAttestationPublished,
                Party.ForFacility(referral.TenantId, referral.ClinicId.ToString(), FacilityType.Clinic),
                Party.Portal,
                referral.Id,
                payload);

            referral.PortalAttestedAt = attestedNowUtc;
            _justAttestedDocumentIds.Add(referral.Id);
            alreadyStaged.Add((InteropTypes.DocumentAttestationPublished, referral.Id));
        }

        // 5. Process Consultation Encounters (Prescriptions) -> DocumentAttestationPublished
        foreach (var entry in encounterEntries)
        {
            var encounter = entry.Entity;
            if (!WasEverSigned(entry, encounter.IsSigned)) continue;
            if (string.IsNullOrWhiteSpace(encounter.PrescriptionNumber) && encounter.Prescriptions.Count == 0) continue;

            if (alreadyStaged.Contains((InteropTypes.DocumentAttestationPublished, encounter.Id))) continue;

            var settings = await GetClinicSettingsAsync(db, encounter.ClinicId, clinicSettingsCache, cancellationToken);
            var payload = DocumentAttestationPayloadBuilder.BuildPrescription(encounter, settings, _securityService);

            publisher.Enqueue(
                InteropTypes.DocumentAttestationPublished,
                Party.ForFacility(encounter.TenantId, encounter.ClinicId.ToString(), FacilityType.Clinic),
                Party.Portal,
                encounter.Id,
                payload);

            encounter.PortalAttestedAt = attestedNowUtc;
            _justAttestedDocumentIds.Add(encounter.Id);
            alreadyStaged.Add((InteropTypes.DocumentAttestationPublished, encounter.Id));
        }

        // 6. Process Lab Orders -> DocumentAttestationPublished
        foreach (var entry in labOrderEntries)
        {
            var order = entry.Entity;
            if (!WasEverSigned(entry, order.IsSigned)) continue;
            if (alreadyStaged.Contains((InteropTypes.DocumentAttestationPublished, order.Id))) continue;

            var settings = await GetClinicSettingsAsync(db, order.ClinicId, clinicSettingsCache, cancellationToken);
            var payload = DocumentAttestationPayloadBuilder.BuildLabOrder(order, settings, _securityService);

            publisher.Enqueue(
                InteropTypes.DocumentAttestationPublished,
                Party.ForFacility(order.TenantId ?? "default", order.ClinicId.ToString(), FacilityType.Clinic),
                Party.Portal,
                order.Id,
                payload);

            order.PortalAttestedAt = attestedNowUtc;
            _justAttestedDocumentIds.Add(order.Id);
            alreadyStaged.Add((InteropTypes.DocumentAttestationPublished, order.Id));
        }

        // 7. Process Invoices (Official Receipts) -> DocumentAttestationPublished
        foreach (var entry in invoiceEntries)
        {
            var invoice = entry.Entity;
            var isPaid = invoice.Status == InvoiceStatus.Paid;
            var wasPaidAndVoided = (invoice.Status == InvoiceStatus.Voided || invoice.Status == InvoiceStatus.Refunded) &&
                                   entry.OriginalValues.Properties.Any(p => p.Name == nameof(Invoice.Status)) &&
                                   entry.OriginalValues.GetValue<InvoiceStatus>(nameof(Invoice.Status)) == InvoiceStatus.Paid;
            var isDeletedPaid = invoice.IsDeleted && isPaid;

            if (!isPaid && !wasPaidAndVoided && !isDeletedPaid)
            {
                continue;
            }

            if (alreadyStaged.Contains((InteropTypes.DocumentAttestationPublished, invoice.Id))) continue;

            var settings = await GetClinicSettingsAsync(db, invoice.ClinicId, clinicSettingsCache, cancellationToken);
            var payload = DocumentAttestationPayloadBuilder.BuildInvoice(invoice, settings, _securityService);

            publisher.Enqueue(
                InteropTypes.DocumentAttestationPublished,
                Party.ForFacility(invoice.TenantId ?? "default", invoice.ClinicId.ToString(), FacilityType.Clinic),
                Party.Portal,
                invoice.Id,
                payload);

            invoice.PortalAttestedAt = attestedNowUtc;
            _justAttestedDocumentIds.Add(invoice.Id);
            alreadyStaged.Add((InteropTypes.DocumentAttestationPublished, invoice.Id));
        }
    }

    private async Task ResetAttestationsForLogoChangesAsync(DbContext? context, CancellationToken ct)
    {
        var clinicIds = _pendingLogoChangedClinics.ToArray();
        var excludedDocIds = _justAttestedDocumentIds.ToArray();
        _pendingLogoChangedClinics.Clear();
        _justAttestedDocumentIds.Clear();
        if (clinicIds.Length == 0 || context is not ApplicationDbContext db) return;

        if (db.Database.IsRelational())
        {
            await db.MedicalCertificates.IgnoreQueryFilters()
                .Where(m => clinicIds.Contains(m.ClinicId) && !m.IsDeleted && m.IsSigned && m.PortalAttestedAt != null && !excludedDocIds.Contains(m.Id))
                .ExecuteUpdateAsync(s => s.SetProperty(m => m.PortalAttestedAt, (DateTime?)null), ct);
            await db.ReferralLetters.IgnoreQueryFilters()
                .Where(r => clinicIds.Contains(r.ClinicId) && !r.IsDeleted && r.IsSigned && r.PortalAttestedAt != null && !excludedDocIds.Contains(r.Id))
                .ExecuteUpdateAsync(s => s.SetProperty(r => r.PortalAttestedAt, (DateTime?)null), ct);
            await db.Consultations.IgnoreQueryFilters()
                .Where(e => clinicIds.Contains(e.ClinicId) && !e.IsDeleted && e.IsSigned && e.PortalAttestedAt != null && !excludedDocIds.Contains(e.Id))
                .ExecuteUpdateAsync(s => s.SetProperty(e => e.PortalAttestedAt, (DateTime?)null), ct);
            await db.LabOrders.IgnoreQueryFilters()
                .Where(o => clinicIds.Contains(o.ClinicId) && !o.IsDeleted && o.IsSigned && o.PortalAttestedAt != null && !excludedDocIds.Contains(o.Id))
                .ExecuteUpdateAsync(s => s.SetProperty(o => o.PortalAttestedAt, (DateTime?)null), ct);
            await db.Invoices.IgnoreQueryFilters()
                .Where(i => clinicIds.Contains(i.ClinicId) && !i.IsDeleted && i.Status == InvoiceStatus.Paid && i.PortalAttestedAt != null && !excludedDocIds.Contains(i.Id))
                .ExecuteUpdateAsync(s => s.SetProperty(i => i.PortalAttestedAt, (DateTime?)null), ct);
            return;
        }

        // Non-relational (InMemory test provider) fallback
        _isResettingLogoAttestations = true;
        try
        {
            var dirty = false;
            var medCerts = await db.MedicalCertificates.IgnoreQueryFilters()
                .Where(m => clinicIds.Contains(m.ClinicId) && !m.IsDeleted && m.IsSigned && m.PortalAttestedAt != null && !excludedDocIds.Contains(m.Id))
                .ToListAsync(ct);
            foreach (var m in medCerts) { m.PortalAttestedAt = null; dirty = true; }

            var referrals = await db.ReferralLetters.IgnoreQueryFilters()
                .Where(r => clinicIds.Contains(r.ClinicId) && !r.IsDeleted && r.IsSigned && r.PortalAttestedAt != null && !excludedDocIds.Contains(r.Id))
                .ToListAsync(ct);
            foreach (var r in referrals) { r.PortalAttestedAt = null; dirty = true; }

            var encounters = await db.Consultations.IgnoreQueryFilters()
                .Where(e => clinicIds.Contains(e.ClinicId) && !e.IsDeleted && e.IsSigned && e.PortalAttestedAt != null && !excludedDocIds.Contains(e.Id))
                .ToListAsync(ct);
            foreach (var e in encounters) { e.PortalAttestedAt = null; dirty = true; }

            var orders = await db.LabOrders.IgnoreQueryFilters()
                .Where(o => clinicIds.Contains(o.ClinicId) && !o.IsDeleted && o.IsSigned && o.PortalAttestedAt != null && !excludedDocIds.Contains(o.Id))
                .ToListAsync(ct);
            foreach (var o in orders) { o.PortalAttestedAt = null; dirty = true; }

            var invoices = await db.Invoices.IgnoreQueryFilters()
                .Where(i => clinicIds.Contains(i.ClinicId) && !i.IsDeleted && i.Status == InvoiceStatus.Paid && i.PortalAttestedAt != null && !excludedDocIds.Contains(i.Id))
                .ToListAsync(ct);
            foreach (var i in invoices) { i.PortalAttestedAt = null; dirty = true; }

            if (dirty)
            {
                await db.SaveChangesAsync(ct);
            }
        }
        finally
        {
            _isResettingLogoAttestations = false;
        }
    }

    private static async Task<FacilitySettings?> GetClinicSettingsAsync(
        ApplicationDbContext db,
        Guid clinicId,
        Dictionary<Guid, FacilitySettings> cache,
        CancellationToken ct)
    {
        if (cache.TryGetValue(clinicId, out var existing)) return existing;

        var loaded = await db.Settings.IgnoreQueryFilters().AsNoTracking()
            .FirstOrDefaultAsync(s => s.ClinicId == clinicId && !s.IsDeleted, ct);

        if (loaded != null) cache[clinicId] = loaded;
        return loaded;
    }

    private static bool WasEverSigned(EntityEntry entry, bool currentIsSigned)
    {
        if (currentIsSigned) return true;
        if (entry.State == EntityState.Added) return false;

        var prop = entry.Metadata.FindProperty("IsSigned");
        if (prop == null) return false;

        return entry.OriginalValues[prop] is true;
    }
}
