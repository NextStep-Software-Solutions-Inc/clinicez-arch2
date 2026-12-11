using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Appointments.Services;
using ClinicEz.Clinic.Application.Features.Settings.Services;
using ClinicEz.Clinic.Application.Features.Staff;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using ClinicEz.Shared.Licensing;
using ClinicEz.Shared.Workspace;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Messaging;

/// <summary>
/// Ingests a patient's booking (<c>patient.appointment.booked</c>) into the addressed clinic and confirms it back to
/// the patient. Idempotent per booking draft: a redelivered message finds the appointment it already created.
/// </summary>
public sealed class AppointmentBookedHandler : IInteropHandler<AppointmentBookedEvent>
{
    private readonly ApplicationDbContext _dbContext;
    private readonly ClinicRecipientResolver _recipient;
    private readonly IInteropPublisher _publisher;
    private readonly ILogger<AppointmentBookedHandler> _logger;
    private readonly ICommsEligibilityPublisher? _eligibilityPublisher;
    private readonly IWorkspaceProfileProvider? _workspaceProfiles;
    private readonly IFacilityLicenseValidator? _licenseValidator;
    private readonly IAppointmentNotificationDispatcher? _dispatcher;

    public AppointmentBookedHandler(
        ApplicationDbContext dbContext,
        ClinicRecipientResolver recipient,
        IInteropPublisher publisher,
        ILogger<AppointmentBookedHandler> logger,
        ICommsEligibilityPublisher? eligibilityPublisher = null,
        IWorkspaceProfileProvider? workspaceProfiles = null,
        IFacilityLicenseValidator? licenseValidator = null,
        IAppointmentNotificationDispatcher? dispatcher = null)
    {
        _dbContext = dbContext;
        _recipient = recipient;
        _publisher = publisher;
        _logger = logger;
        _eligibilityPublisher = eligibilityPublisher;
        _workspaceProfiles = workspaceProfiles;
        _licenseValidator = licenseValidator;
        _dispatcher = dispatcher;
    }

    public async Task HandleAsync(AppointmentBookedEvent message, InteropMessageContext context, CancellationToken ct)
    {
        var clinic = await _recipient.ResolveAsync(context, ct);
        if (clinic == null) return;

        // Clinic jurisdiction validation: only ingest appointments intended for the addressed clinic facility.
        if (message.ClinicId != clinic.ClinicId ||
            (!string.IsNullOrWhiteSpace(message.TenantId) &&
             !string.Equals(message.TenantId, clinic.TenantId, StringComparison.OrdinalIgnoreCase)))
        {
            _logger.LogWarning(
                "[AppointmentBookedHandler] Ignoring booking {DraftId}: its clinic {MessageClinicId} does not match the addressed clinic {ClinicId}",
                message.DraftId, message.ClinicId, clinic.ClinicId);
            return;
        }

        _logger.LogInformation(
            "[AppointmentBookedHandler] Ingesting appointment booking Draft {DraftId} for Patient {PatientId} at Clinic {ClinicId}",
            message.DraftId, message.PatientId, message.ClinicId);

        // Check if already ingested idempotently or if this is a patient-initiated reschedule request
        var existing = await _dbContext.Appointments
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(a =>
                a.ClinicId == clinic.ClinicId &&
                ((message.RescheduledAppointmentId.HasValue && a.Id == message.RescheduledAppointmentId.Value) ||
                 a.DraftId == message.DraftId), ct);

        if (existing != null)
        {
            if (message.RescheduledAppointmentId.HasValue)
            {
                var (rescheduleDoctorId, rescheduleDoctorName, rescheduleSpecialty, rescheduleAvatarUrl) =
                    await ResolveBookedDoctorAsync(clinic.ClinicId, existing.DoctorId, existing.DoctorName, message, ct);
                var targetDoctorId = rescheduleDoctorId ?? existing.DoctorId;
                var effectiveDuration = existing.DurationMinutes > 0 ? existing.DurationMinutes : 30;

                if (existing.Status is AppointmentStatus.Cancelled or AppointmentStatus.Completed or AppointmentStatus.NoShow or AppointmentStatus.InConsultation or AppointmentStatus.CheckedIn)
                {
                    _logger.LogWarning(
                        "[AppointmentBookedHandler] Ignoring patient reschedule for appointment {AppointmentId} in status {Status}; pushing authoritative snapshot.",
                        existing.Id, existing.Status);

                    EnqueueAppointmentSnapshot(
                        clinic,
                        message.PatientId,
                        existing,
                        existing.DraftId ?? message.DraftId,
                        targetDoctorId,
                        rescheduleDoctorName ?? existing.DoctorName,
                        rescheduleSpecialty,
                        rescheduleAvatarUrl);
                    await _dbContext.SaveChangesAsync(ct);
                    return;
                }

                var candidateScheduledAt = existing.ScheduledAt;
                if (message.PreferredDate.HasValue)
                {
                    var clinicTimeZoneId = await ResolveClinicTimeZoneIdAsync(clinic, ct);
                    candidateScheduledAt = ResolveScheduledAtUtc(
                        message.PreferredDate.Value,
                        message.PreferredTime,
                        clinicTimeZoneId);
                }
                var candidateEndUtc = candidateScheduledAt.AddMinutes(effectiveDuration);

                if (targetDoctorId.HasValue && await HasDoctorSlotCollisionAsync(
                        clinic.ClinicId, targetDoctorId.Value, candidateScheduledAt, candidateEndUtc, existing.Id, ct))
                {
                    _logger.LogWarning(
                        "[AppointmentBookedHandler] Reschedule collision for appointment {AppointmentId} doctor {DoctorId} at {ScheduledAt}; retaining previous slot.",
                        existing.Id, targetDoctorId.Value, candidateScheduledAt);

                    existing.Notes = string.IsNullOrWhiteSpace(existing.Notes)
                        ? "Reschedule declined: selected time slot was already booked."
                        : $"{existing.Notes} | Reschedule declined: selected time slot was already booked.";
                    existing.UpdatedAt = DateTime.UtcNow;
                    _dbContext.Appointments.Update(existing);

                    EnqueueAppointmentSnapshot(
                        clinic,
                        message.PatientId,
                        existing,
                        existing.DraftId ?? message.DraftId,
                        targetDoctorId,
                        rescheduleDoctorName ?? existing.DoctorName,
                        rescheduleSpecialty,
                        rescheduleAvatarUrl);
                    await _dbContext.SaveChangesAsync(ct);
                    return;
                }

                existing.ScheduledAt = candidateScheduledAt;
                existing.EndTimeUtc = candidateEndUtc;
                existing.Status = AppointmentStatus.Pending;
                existing.IsTimeSlotUnassigned =
                    message.RequiresClinicAssignment &&
                    !ClinicTimeZoneResolver.TryParseClinicWallClockTime(message.PreferredTime, out _);
                existing.Reminder24hSent = false;
                existing.Reminder2hSent = false;
                existing.Reminder24hSentAt = null;
                existing.Reminder2hSentAt = null;
                existing.StaffPreSlotNotifiedAt = null;
                existing.StaffOverdueNotifiedAt = null;

                if (!string.IsNullOrWhiteSpace(message.Notes))
                {
                    existing.Notes = message.Notes;
                }

                if (rescheduleDoctorId.HasValue)
                {
                    existing.DoctorId = rescheduleDoctorId;
                }
                if (!string.IsNullOrWhiteSpace(rescheduleDoctorName))
                {
                    existing.DoctorName = rescheduleDoctorName;
                }

                existing.UpdatedAt = DateTime.UtcNow;
                _dbContext.Appointments.Update(existing);

                EnqueueAppointmentSnapshot(
                    clinic,
                    message.PatientId,
                    existing,
                    existing.DraftId ?? message.DraftId,
                    existing.DoctorId,
                    existing.DoctorName,
                    rescheduleSpecialty,
                    rescheduleAvatarUrl);

                var rescheduleNow = DateTime.UtcNow;
                var rescheduleEnd = (existing.ScheduledAt > rescheduleNow ? existing.ScheduledAt : rescheduleNow).AddDays(7);
                CommsEligibilityOutboxHelper.EnqueueGrant(
                    _publisher,
                    clinic.TenantId,
                    clinic.ClinicId,
                    message.PatientId,
                    "Appointment",
                    existing.Id.ToString(),
                    rescheduleNow,
                    rescheduleEnd,
                    CommsEligibilityVersions.ForUpdate(rescheduleNow));

                _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
                    tenantId: clinic.TenantId,
                    clinicId: clinic.ClinicId,
                    category: ClinicAuditCategories.Appointments,
                    severity: ClinicAuditSeverities.Routine,
                    action: "appointments.interop.rescheduled",
                    targetEntityType: "Appointment",
                    targetEntityId: existing.Id.ToString("D"),
                    outcome: ClinicAuditOutcomes.Success,
                    description: $"Rescheduled patient portal appointment {existing.Id} to {existing.ScheduledAt:O}.",
                    sourceService: "patient",
                    messageId: context.MessageId,
                    correlationId: context.CorrelationId,
                    patientId: existing.PatientId,
                    patientName: existing.PatientName,
                    metadata: new
                    {
                        AppointmentId = existing.Id,
                        DraftId = existing.DraftId,
                        ScheduledAtUtc = existing.ScheduledAt,
                        DoctorId = existing.DoctorId
                    }));

                try
                {
                    await _dbContext.SaveChangesAsync(ct);
                }
                catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: "23P01" })
                {
                    _dbContext.ChangeTracker.Clear();
                    _logger.LogWarning(
                        ex,
                        "[AppointmentBookedHandler] Postgres 23P01 collision while rescheduling appointment {AppointmentId}; reverting to authoritative schedule.",
                        existing.Id);

                    var authoritative = await _dbContext.Appointments
                        .IgnoreQueryFilters()
                        .AsNoTracking()
                        .FirstOrDefaultAsync(a => a.Id == existing.Id, ct);
                    if (authoritative != null)
                    {
                        EnqueueAppointmentSnapshot(
                            clinic,
                            message.PatientId,
                            authoritative,
                            authoritative.DraftId ?? message.DraftId,
                            authoritative.DoctorId,
                            authoritative.DoctorName,
                            rescheduleSpecialty,
                            rescheduleAvatarUrl);
                        await _dbContext.SaveChangesAsync(ct);
                    }
                    return;
                }

                if (_dispatcher != null)
                {
                    await _dispatcher.DispatchStaffNotificationAsync(existing, "rescheduled", ct);
                    await _dispatcher.DispatchAlertAsync(existing, AppointmentAlertKinds.Rescheduled, ct);
                    await _dbContext.SaveChangesAsync(ct);
                }

                _logger.LogInformation(
                    "[AppointmentBookedHandler] Rescheduled appointment {AppointmentId} for Patient {PatientId} at Clinic {ClinicId} to {ScheduledAt}",
                    existing.Id, message.PatientId, clinic.ClinicId, existing.ScheduledAt);
                return;
            }

            _logger.LogInformation("[AppointmentBookedHandler] Appointment for draft {DraftId} already exists ({Id}). Skipping.", message.DraftId, existing.Id);
            return;
        }

        // Locate or auto-provision ClinicPatient
        var tenantId = clinic.TenantId;

        var wasUnlinked = false;
        // 1. Locate existing ClinicPatient strictly by CloudPatientId or Id first
        var clinicPatient = await _dbContext.Patients
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(p =>
                !p.IsDeleted && p.ClinicId == clinic.ClinicId &&
                (p.Id == message.PatientId || p.CloudPatientId == message.PatientId),
                ct);

        // 2. If not found by ID, attempt match by PhilHealthNumber ONLY with strict PIN validation & demographic verification
        if (clinicPatient == null && !string.IsNullOrWhiteSpace(message.PhilHealthNumber) && PhilHealthPinNormalizer.IsValidPin(message.PhilHealthNumber))
        {
            var normalizedPin = PhilHealthPinNormalizer.Normalize(message.PhilHealthNumber);
            var candidate = await _dbContext.Patients
                .IgnoreQueryFilters()
                .FirstOrDefaultAsync(p =>
                    !p.IsDeleted && p.ClinicId == clinic.ClinicId &&
                    p.PhilHealthNumber == normalizedPin,
                    ct);

            // Verify demographic alignment (LastName and DateOfBirth) before linking
            if (candidate != null && candidate.CloudPatientId == null)
            {
                var lastNameMatches = !string.IsNullOrWhiteSpace(message.PatientLastName) &&
                                      string.Equals(candidate.LastName, message.PatientLastName.Trim(), StringComparison.OrdinalIgnoreCase);
                var dobMatches = message.DateOfBirth.HasValue && candidate.DateOfBirth == message.DateOfBirth.Value;

                if (lastNameMatches && dobMatches)
                {
                    // Verify message.PatientId is not already bound to another patient
                    var idAlreadyTaken = await _dbContext.Patients
                        .IgnoreQueryFilters()
                        .AnyAsync(p => !p.IsDeleted && p.ClinicId == clinic.ClinicId && p.CloudPatientId == message.PatientId, ct);

                    if (!idAlreadyTaken)
                    {
                        clinicPatient = candidate;
                        clinicPatient.CloudPatientId = message.PatientId;
                        wasUnlinked = true;
                    }
                }
            }
        }

        var isNewPatient = false;
        if (clinicPatient == null)
        {
            isNewPatient = true;
            var hasPendingJoinRequest = await _dbContext.PatientLinkRequests
                .IgnoreQueryFilters()
                .AsNoTracking()
                .AnyAsync(r =>
                    !r.IsDeleted &&
                    r.ClinicId == clinic.ClinicId &&
                    r.CloudPatientId == message.PatientId &&
                    r.Status == PatientLinkRequestStatus.PendingReview,
                    ct);
            var idTaken = await _dbContext.Patients
                .IgnoreQueryFilters()
                .AnyAsync(p => p.Id == message.PatientId, ct);
            clinicPatient = new Patient
            {
                Id = idTaken ? Guid.NewGuid() : message.PatientId,
                CloudPatientId = message.PatientId,
                TenantId = tenantId,
                ClinicId = clinic.ClinicId,
                PatientCode = $"PAT-EXT-{DateTime.UtcNow:yyyyMMdd}-{message.PatientId.ToString("N")[..6].ToUpperInvariant()}",
                FirstName = !string.IsNullOrWhiteSpace(message.PatientFirstName) ? message.PatientFirstName : "Patient",
                LastName = !string.IsNullOrWhiteSpace(message.PatientLastName) ? message.PatientLastName : message.PatientId.ToString()[..8],
                MiddleName = message.PatientMiddleName,
                Suffix = message.PatientSuffix,
                DateOfBirth = message.DateOfBirth,
                Sex = ClinicEz.Clinic.Application.Features.Patients.Commands.RegisterClinicPatientCommandHandler.ParseBiologicalSex(message.Gender),
                ContactNumber = !string.IsNullOrWhiteSpace(message.ContactNumber) ? message.ContactNumber : "N/A",
                Email = message.Email,
                PhilHealthNumber = PhilHealthPinNormalizer.Normalize(message.PhilHealthNumber),
                VerificationStatus = (clinic.IsMembersOnly || hasPendingJoinRequest)
                    ? PatientVerificationStatus.PendingVerification
                    : PatientVerificationStatus.Verified,
                CustomFields = new Dictionary<string, object?>(),
                CreatedAt = DateTime.UtcNow,
                CreatedBy = "System:PatientBookingEvent"
            };

            // Booking Duplicate Safety Net: detect probable unlinked historical charts (never auto-merge blindly)
            var msgEmailLower = message.Email?.Trim().ToLowerInvariant();
            var msgLastLower = message.PatientLastName?.Trim().ToLowerInvariant();
            var msgFirstLower = message.PatientFirstName?.Trim().ToLowerInvariant();
            if (!string.IsNullOrEmpty(msgEmailLower) || (!string.IsNullOrEmpty(msgLastLower) && !string.IsNullOrEmpty(msgFirstLower)))
            {
                var unlinkedCandidates = await _dbContext.Patients
                    .IgnoreQueryFilters()
                    .AsNoTracking()
                    .Where(p => !p.IsDeleted && p.ClinicId == clinic.ClinicId && p.CloudPatientId == null &&
                        ((!string.IsNullOrEmpty(msgEmailLower) && p.Email != null && p.Email.ToLower() == msgEmailLower) ||
                         (!string.IsNullOrEmpty(msgLastLower) && !string.IsNullOrEmpty(msgFirstLower) &&
                          p.LastName.ToLower() == msgLastLower && p.FirstName.ToLower() == msgFirstLower &&
                          (!message.DateOfBirth.HasValue || !p.DateOfBirth.HasValue || p.DateOfBirth == message.DateOfBirth.Value))))
                    .Select(p => new { p.Id, p.PatientCode })
                    .Take(5)
                    .ToListAsync(ct);

                if (unlinkedCandidates.Count > 0)
                {
                    var nowUtc = DateTime.UtcNow;
                    clinicPatient.CustomFields["potential_historical_chart_matches"] =
                        string.Join(", ", unlinkedCandidates.Select(c => $"{c.PatientCode}:{c.Id}"));
                    await _dbContext.PatientAlerts.AddAsync(new PatientAlert
                    {
                        Id = Guid.NewGuid(),
                        TenantId = tenantId,
                        ClinicId = clinic.ClinicId,
                        PatientId = clinicPatient.Id,
                        Category = PatientAlertCategory.Administrative,
                        Title = "Potential Historical Chart Match — Verify & Link",
                        Severity = PatientAlertSeverity.Info,
                        Status = PatientAlertStatus.Active,
                        Notes = $"Unlinked historical chart candidate(s): {string.Join(", ", unlinkedCandidates.Select(c => c.PatientCode))}. Verify identity before merging or linking.",
                        CreatedAt = nowUtc,
                        CreatedBy = "System:BookingDuplicateGuard"
                    }, ct);

                    foreach (var candidate in unlinkedCandidates)
                    {
                        await _dbContext.PatientAlerts.AddAsync(new PatientAlert
                        {
                            Id = Guid.NewGuid(),
                            TenantId = tenantId,
                            ClinicId = clinic.ClinicId,
                            PatientId = candidate.Id,
                            Category = PatientAlertCategory.Administrative,
                            Title = "Potential Duplicate Booking Chart Created — Verify & Link",
                            Severity = PatientAlertSeverity.Info,
                            Status = PatientAlertStatus.Active,
                            Notes = $"A new booking created chart {clinicPatient.PatientCode} ({clinicPatient.Id}) that may match this unlinked historical chart. Verify identity before merging or linking.",
                            CreatedAt = nowUtc,
                            CreatedBy = "System:BookingDuplicateGuard"
                        }, ct);
                    }
                }
            }
        }
        else
        {
            if (string.IsNullOrWhiteSpace(clinicPatient.PhilHealthNumber) && PhilHealthPinNormalizer.IsValidPin(message.PhilHealthNumber))
            {
                clinicPatient.PhilHealthNumber = PhilHealthPinNormalizer.Normalize(message.PhilHealthNumber);
            }
            if (clinicPatient.CloudPatientId == null)
            {
                var idAlreadyTaken = await _dbContext.Patients
                    .IgnoreQueryFilters()
                    .AnyAsync(p => !p.IsDeleted && p.ClinicId == clinic.ClinicId && p.CloudPatientId == message.PatientId, ct);

                if (!idAlreadyTaken)
                {
                    clinicPatient.CloudPatientId = message.PatientId;
                    wasUnlinked = true;
                }
            }
            if (string.IsNullOrWhiteSpace(clinicPatient.Email) && !string.IsNullOrWhiteSpace(message.Email))
            {
                clinicPatient.Email = message.Email;
            }
            if ((string.IsNullOrWhiteSpace(clinicPatient.ContactNumber) || clinicPatient.ContactNumber == "N/A")
                && !string.IsNullOrWhiteSpace(message.ContactNumber))
            {
                clinicPatient.ContactNumber = message.ContactNumber;
            }
            if (string.IsNullOrWhiteSpace(clinicPatient.MiddleName) && !string.IsNullOrWhiteSpace(message.PatientMiddleName))
            {
                clinicPatient.MiddleName = message.PatientMiddleName;
            }
            if (string.IsNullOrWhiteSpace(clinicPatient.Suffix) && !string.IsNullOrWhiteSpace(message.PatientSuffix))
            {
                clinicPatient.Suffix = message.PatientSuffix;
            }
            clinicPatient.CustomFields ??= new Dictionary<string, object?>();
        }

        // Prepopulate PhilHealth & Dependent Sponsor profile in relational PatientPhilHealthMembership
        if (!string.IsNullOrWhiteSpace(message.PhilHealthNumber))
        {
            var isDependent = string.Equals(message.PhilHealthCategory, "DD", StringComparison.OrdinalIgnoreCase);
            var membership = await _dbContext.PatientPhilHealthMemberships
                .IgnoreQueryFilters()
                .FirstOrDefaultAsync(m => m.PatientId == clinicPatient.Id, ct);

            if (membership == null)
            {
                membership = new PatientPhilHealthMembership
                {
                    Id = Guid.NewGuid(),
                    TenantId = tenantId,
                    ClinicId = clinic.ClinicId,
                    PatientId = clinicPatient.Id,
                    MemberPin = message.PhilHealthNumber,
                    MemberType = isDependent ? PhilHealthMemberType.DD : PhilHealthMemberType.MM,
                    PrincipalMemberPin = isDependent ? message.SponsorPin : null,
                    PrincipalLastName = isDependent ? message.SponsorLastName : null,
                    PrincipalFirstName = isDependent ? message.SponsorFirstName : null,
                    PrincipalMiddleName = isDependent ? message.SponsorMiddleName : null,
                    PrincipalSuffix = isDependent ? message.SponsorSuffix : null,
                    PrincipalDateOfBirth = isDependent ? message.SponsorDob : null,
                    DependentRelationship = isDependent && Enum.TryParse<PhilHealthDependentRelationship>(NormalizeRelationship(message.SponsorRelationship), true, out var rel) ? rel : null,
                    DefaultWalkInAtc = "A",
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = "System:PatientBookingEvent"
                };
                clinicPatient.PhilHealthMembership = membership;
                await _dbContext.PatientPhilHealthMemberships.AddAsync(membership, ct);
            }
            else
            {
                membership.MemberPin = message.PhilHealthNumber;
                membership.MemberType = isDependent ? PhilHealthMemberType.DD : PhilHealthMemberType.MM;
                if (isDependent)
                {
                    membership.PrincipalMemberPin = message.SponsorPin;
                    membership.PrincipalLastName = message.SponsorLastName;
                    membership.PrincipalFirstName = message.SponsorFirstName;
                    membership.PrincipalMiddleName = message.SponsorMiddleName;
                    membership.PrincipalSuffix = message.SponsorSuffix;
                    membership.PrincipalDateOfBirth = message.SponsorDob;
                    if (Enum.TryParse<PhilHealthDependentRelationship>(NormalizeRelationship(message.SponsorRelationship), true, out var rel))
                    {
                        membership.DependentRelationship = rel;
                    }
                }
                _dbContext.PatientPhilHealthMemberships.Update(membership);
            }
        }

        if (isNewPatient)
        {
            await _dbContext.Patients.AddAsync(clinicPatient, ct);
        }
        else
        {
            _dbContext.Patients.Update(clinicPatient);
        }

        // Parse scheduled time in clinic local timezone (default Asia/Manila, UTC+8) and convert to UTC
        var scheduledAt = DateTime.UtcNow;
        if (message.PreferredDate.HasValue)
        {
            var clinicTimeZoneId = await ResolveClinicTimeZoneIdAsync(clinic, ct);
            scheduledAt = ResolveScheduledAtUtc(
                message.PreferredDate.Value,
                message.PreferredTime,
                clinicTimeZoneId);
        }

        var patientDisplayName = $"{clinicPatient.FirstName} {clinicPatient.LastName}".Trim();
        if (string.IsNullOrWhiteSpace(patientDisplayName))
        {
            patientDisplayName = $"Patient-{message.PatientId.ToString()[..8]}";
        }

        var hasExplicitAppointmentType = !string.IsNullOrWhiteSpace(message.AppointmentType);
        var isTeleconsultModality = hasExplicitAppointmentType
            ? (string.Equals(message.AppointmentType, "Teleconsult", StringComparison.OrdinalIgnoreCase) ||
               string.Equals(message.AppointmentType, "Teleconsultation", StringComparison.OrdinalIgnoreCase))
            : (string.Equals(message.Reason, "Teleconsult", StringComparison.OrdinalIgnoreCase) ||
               string.Equals(message.Reason, "Teleconsultation", StringComparison.OrdinalIgnoreCase) ||
               (!string.IsNullOrWhiteSpace(message.Notes) &&
                (message.Notes.Contains("Mode: Telehealth", StringComparison.OrdinalIgnoreCase) ||
                 message.Notes.Contains("Telehealth Video", StringComparison.OrdinalIgnoreCase))));

        if (isTeleconsultModality && !ClinicTeleconsultEntitlementHelper.IsEffectivelyEnabled(clinic, _licenseValidator))
        {
            _logger.LogWarning(
                "[AppointmentBookedHandler] Rejecting teleconsultation booking Draft {DraftId} for Clinic {ClinicId}: teleconsultation is disabled or unentitled.",
                message.DraftId, clinic.ClinicId);

            _publisher.Enqueue(
                InteropTypes.ClinicAppointmentUpdated,
                ClinicParties.Clinic(clinic.TenantId, clinic.ClinicId.ToString()),
                Party.ForPatient(message.PatientId.ToString()),
                message.DraftId,
                new ClinicAppointmentUpdatedEvent
                {
                    ClinicId = clinic.ClinicId,
                    TenantId = clinic.TenantId,
                    PatientId = message.PatientId,
                    Appointments =
                    {
                        new ClinicAppointmentSnapshotDto
                        {
                            Id = message.DraftId.ToString(),
                            ClinicId = clinic.ClinicId.ToString(),
                            ClinicName = clinic.ClinicName,
                            Provider = BuildProviderSnapshot(message.ProviderId, message.ProviderName, null, null),
                            ServiceType = "Teleconsult",
                            ScheduledAt = scheduledAt.ToString("O"),
                            DurationMinutes = clinic.DefaultSlotDurationMinutes > 0 ? clinic.DefaultSlotDurationMinutes : 30,
                            Status = AppointmentStatus.Cancelled.ToString(),
                            Notes = "Booking cancelled: teleconsultation is not enabled for this clinic.",
                            Subject = message.Reason,
                            ChiefComplaint = message.ChiefComplaint ?? message.Reason,
                            DraftId = message.DraftId,
                            AppointmentType = AppointmentType.Teleconsult.ToString(),
                            IsTeleconsult = true
                        }
                    }
                });
            await _dbContext.SaveChangesAsync(ct);
            return;
        }

        var appointmentType = isTeleconsultModality ? AppointmentType.Teleconsult : AppointmentType.InPerson;

        var appointmentId = Guid.NewGuid();
        Guid? callId = isTeleconsultModality ? Guid.NewGuid() : null;

        FacilitySettings? facilitySettings = null;
        if (isTeleconsultModality)
        {
            facilitySettings = await _dbContext.Settings
                .IgnoreQueryFilters()
                .FirstOrDefaultAsync(s => s.ClinicId == clinic.ClinicId, ct);
        }

        var defaultPolicyStr = facilitySettings?.TeleconsultPaymentPolicy ?? "Prepaid";
        var paymentPolicy = string.Equals(defaultPolicyStr, "Exempt", StringComparison.OrdinalIgnoreCase)
            ? TeleconsultPaymentPolicy.Postpaid
            : (Enum.TryParse<TeleconsultPaymentPolicy>(defaultPolicyStr, true, out var pol)
                ? pol
                : TeleconsultPaymentPolicy.Prepaid);

        var paymentStatus = TeleconsultPaymentStatus.Pending;

        Guid? invoiceId = null;
        Guid? invoiceRequestId = null;

        if (isTeleconsultModality && paymentPolicy == TeleconsultPaymentPolicy.Prepaid)
        {
            var fee = facilitySettings?.TeleconsultDefaultFee ?? 400.00m;
            invoiceId = Guid.NewGuid();
            invoiceRequestId = invoiceId;

            var now = DateTime.UtcNow;
            var invoice = new Invoice
            {
                Id = invoiceId.Value,
                InvoiceNumber = $"INV-{now:yyyyMMdd}-{Guid.NewGuid().ToString("N")[..6].ToUpperInvariant()}",
                TenantId = tenantId,
                ClinicId = message.ClinicId,
                AppointmentId = appointmentId,
                PatientId = clinicPatient.Id,
                PatientName = patientDisplayName,
                GrossAmount = fee,
                NetAmount = fee,
                BalanceDue = fee,
                AmountPaid = 0m,
                Status = InvoiceStatus.Draft,
                InvoiceDate = now,
                CreatedBy = "System:AppointmentBookedHandler",
                LineItems = new List<InvoiceLineItem>
                {
                    new InvoiceLineItem
                    {
                        Id = Guid.NewGuid(),
                        InvoiceId = invoiceId.Value,
                        TenantId = tenantId,
                        ClinicId = message.ClinicId,
                        Description = "Teleconsultation Consultation Fee",
                        Category = "Teleconsultation",
                        UnitPrice = fee,
                        Quantity = 1,
                        TotalPrice = fee
                    }
                }
            };

            await _dbContext.Invoices.AddAsync(invoice, ct);

            if (string.Equals(facilitySettings?.CashierMode, "CashierCounter", StringComparison.OrdinalIgnoreCase))
            {
                invoice.BillingRequestedAt = now;
                var facilityIdStr = clinic.ClinicId.ToString();
                var billingPayload = new BillingInvoiceRequestedPayload
                {
                    InvoiceRequestId = invoice.Id,
                    TenantId = tenantId,
                    FacilityId = facilityIdStr,
                    FacilityType = FacilityType.Clinic,
                    PatientId = clinicPatient.Id,
                    PatientName = patientDisplayName,
                    VisitKey = appointmentId.ToString(),
                    SourceType = "Teleconsult",
                    SourceId = appointmentId,
                    Lines = new List<BillingLineDto>
                    {
                        new BillingLineDto
                        {
                            Code = "TELECONSULT",
                            Description = "Teleconsultation Fee",
                            Quantity = 1,
                            UnitPrice = fee
                        }
                    }
                };

                _publisher.Enqueue(
                    InteropTypes.BillingInvoiceRequested,
                    Party.ForFacility(tenantId, facilityIdStr, FacilityType.Clinic),
                    Party.ForFacility(tenantId, facilityIdStr, FacilityType.Clinic, InteropServices.Billing),
                    invoice.Id,
                    billingPayload);
            }
        }

        var (resolvedDoctorId, resolvedDoctorName, resolvedDoctorSpecialty, resolvedDoctorAvatarUrl) =
            await ResolveBookedDoctorAsync(message.ClinicId, null, null, message, ct);

        var hasExplicitPreferredTime = ClinicTimeZoneResolver.TryParseClinicWallClockTime(message.PreferredTime, out _);
        var isClinicAssignedRequest = message.RequiresClinicAssignment;
        var isTimeSlotUnassigned = isClinicAssignedRequest && !hasExplicitPreferredTime;

        var durationMinutes = clinic.DefaultSlotDurationMinutes > 0 ? clinic.DefaultSlotDurationMinutes : 30;
        var cleanChiefComplaint = string.IsNullOrWhiteSpace(message.ChiefComplaint)
            ? null
            : message.ChiefComplaint.Trim();
        var bookingEndUtc = scheduledAt.AddMinutes(durationMinutes);

        if (resolvedDoctorId.HasValue && await HasDoctorSlotCollisionAsync(
                clinic.ClinicId, resolvedDoctorId.Value, scheduledAt, bookingEndUtc, ignoreAppointmentId: null, ct))
        {
            _logger.LogWarning(
                "[AppointmentBookedHandler] Rejecting overlapping portal booking Draft {DraftId} for Doctor {DoctorId} at {ScheduledAt}.",
                message.DraftId, resolvedDoctorId.Value, scheduledAt);

            _dbContext.ChangeTracker.Clear();
            EnqueueSlotCollisionCancellation(
                clinic,
                message,
                scheduledAt,
                durationMinutes,
                resolvedDoctorId,
                resolvedDoctorName,
                resolvedDoctorSpecialty,
                resolvedDoctorAvatarUrl,
                isTeleconsultModality);
            await _dbContext.SaveChangesAsync(ct);
            return;
        }

        var requiresPatientVerification =
            clinicPatient.VerificationStatus == PatientVerificationStatus.PendingVerification ||
            clinicPatient.VerificationStatus == PatientVerificationStatus.Rejected;

        var appointment = new Appointment
        {
            Id = appointmentId,
            DraftId = message.DraftId,
            TenantId = tenantId,
            ClinicId = message.ClinicId,
            PatientId = clinicPatient.Id,
            PatientName = patientDisplayName,
            DoctorId = resolvedDoctorId,
            DoctorName = resolvedDoctorName,
            ScheduledAt = scheduledAt,
            DurationMinutes = durationMinutes,
            IsTimeSlotUnassigned = isTimeSlotUnassigned,
            EndTimeUtc = bookingEndUtc,
            Status = (isClinicAssignedRequest || requiresPatientVerification)
                ? AppointmentStatus.Pending
                : AppointmentStatus.Confirmed,
            AppointmentType = appointmentType,
            ServiceType = isTeleconsultModality ? "Teleconsult" : null,
            PaymentPolicy = paymentPolicy,
            PaymentStatus = paymentStatus,
            InvoiceId = invoiceId,
            InvoiceRequestId = invoiceRequestId,
            CallId = callId,
            Reason = message.Reason ?? "General Consultation",
            ChiefComplaint = cleanChiefComplaint,
            Notes = message.Notes,
            TermsAccepted = message.TermsAccepted ?? false,
            TermsAcceptedAtUtc = message.TermsAcceptedAtUtc,
            ShareFieldsJson = message.ShareFieldsJson,
            AttachedFileIdsJson = message.AttachedFileIdsJson,
            SharedScopes = message.SharedScopes,
            SharedItemsJson = JsonSerializer.Serialize(message.SharedItems),
            CreatedAt = message.CreatedAt,
            CreatedBy = "System:PatientBookingEvent"
        };

        await _dbContext.Appointments.AddAsync(appointment, ct);

        // Ingest any patient-attached external files as ClinicRecordAttachment rows
        if (message.AttachedFiles != null && message.AttachedFiles.Count > 0)
        {
            foreach (var file in message.AttachedFiles)
            {
                var storageKey = $"tenants/{tenantId}/clinics/{message.ClinicId}/records/{file.FileId}.cez";
                var existingAttachment = await _dbContext.RecordAttachments
                    .IgnoreQueryFilters()
                    .FirstOrDefaultAsync(a => a.ClinicId == message.ClinicId && (a.Id == file.FileId || a.StorageUri == storageKey), ct);

                if (existingAttachment == null)
                {
                    var attachment = new RecordAttachment
                    {
                        Id = file.FileId != Guid.Empty ? file.FileId : Guid.NewGuid(),
                        TenantId = tenantId,
                        ClinicId = message.ClinicId,
                        PatientId = clinicPatient.Id,
                        RecordType = MapRecordType(file.DocumentTypeCode),
                        Title = !string.IsNullOrWhiteSpace(file.FileName) ? file.FileName : "Attached Document",
                        FileName = !string.IsNullOrWhiteSpace(file.FileName) ? file.FileName : "attachment.bin",
                        ContentType = file.MimeType ?? "application/pdf",
                        FileSizeBytes = file.SizeBytes,
                        StorageUri = storageKey,
                        DocumentDate = DateOnly.FromDateTime(DateTime.UtcNow),
                        Notes = $"Attached by patient during booking (Draft #{message.DraftId:N})",
                        UploadedByStaffName = "Student Self-Upload (Mobile Portal)",
                        VerificationStatus = "PendingVerification",
                        EncryptionAlgorithm = "AES-256-GCM",
                        EncryptionKeyId = "cmk-v1",
                        CreatedAt = DateTime.UtcNow,
                        CreatedBy = "System:PatientBookingEvent"
                    };
                    await _dbContext.RecordAttachments.AddAsync(attachment, ct);
                }
                else
                {
                    // Prohibit cross-patient attachment hijacking: if the existing attachment belongs
                    // to another patient, log a security warning and do not reassign ownership.
                    if (existingAttachment.PatientId != clinicPatient.Id)
                    {
                        _logger.LogWarning(
                            "[AppointmentBookedHandler] Cross-patient attachment hijacking blocked: attachment {FileId} belongs to patient {ExistingPatientId}, not {BookingPatientId}",
                            file.FileId, existingAttachment.PatientId, clinicPatient.Id);
                        continue;
                    }

                    existingAttachment.PatientId = clinicPatient.Id;
                    _dbContext.RecordAttachments.Update(existingAttachment);
                }
            }
        }

        // Confirm the booking to the patient in the same transaction as the ingested appointment.
        EnqueueAppointmentSnapshot(
            clinic,
            message.PatientId,
            appointment,
            message.DraftId,
            appointment.DoctorId,
            appointment.DoctorName,
            resolvedDoctorSpecialty,
            resolvedDoctorAvatarUrl);

        var grantNow = DateTime.UtcNow;
        var grantEnd = (appointment.ScheduledAt > grantNow ? appointment.ScheduledAt : grantNow).AddDays(7);
        CommsEligibilityOutboxHelper.EnqueueGrant(
            _publisher,
            clinic.TenantId,
            clinic.ClinicId,
            message.PatientId,
            "Appointment",
            appointment.Id.ToString(),
            grantNow,
            grantEnd,
            CommsEligibilityVersions.Initial);

        if (wasUnlinked && _eligibilityPublisher != null)
        {
            await _eligibilityPublisher.SyncActiveEligibilityForLinkedPatientAsync(
                clinic.TenantId,
                clinic.ClinicId,
                clinicPatient.Id,
                message.PatientId,
                ct);
        }

        _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
            tenantId: clinic.TenantId,
            clinicId: clinic.ClinicId,
            category: ClinicAuditCategories.Appointments,
            severity: ClinicAuditSeverities.Routine,
            action: "appointments.interop.booked",
            targetEntityType: "Appointment",
            targetEntityId: appointment.Id.ToString("D"),
            outcome: ClinicAuditOutcomes.Success,
            description: $"Ingested patient portal {appointment.AppointmentType} appointment {appointment.Id} for {scheduledAt:O}.",
            sourceService: "patient",
            messageId: context.MessageId,
            correlationId: context.CorrelationId,
            patientId: clinicPatient.Id,
            patientName: patientDisplayName,
            metadata: new
            {
                AppointmentId = appointment.Id,
                DraftId = message.DraftId,
                AppointmentType = appointment.AppointmentType.ToString(),
                Status = appointment.Status.ToString(),
                ScheduledAtUtc = scheduledAt,
                InvoiceId = invoiceId,
                IsNewPatient = isNewPatient
            }));

        try
        {
            await _dbContext.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: "23P01" })
        {
            _logger.LogWarning(
                ex,
                "[AppointmentBookedHandler] Postgres 23P01 race collision while ingesting booking Draft {DraftId}; cancelling back to patient.",
                message.DraftId);

            _dbContext.ChangeTracker.Clear();
            EnqueueSlotCollisionCancellation(
                clinic,
                message,
                scheduledAt,
                durationMinutes,
                resolvedDoctorId,
                resolvedDoctorName,
                resolvedDoctorSpecialty,
                resolvedDoctorAvatarUrl,
                isTeleconsultModality);
            await _dbContext.SaveChangesAsync(ct);
            return;
        }

        if (requiresPatientVerification)
        {
            var verifySourceId = appointment.Id.ToString();
            var verifyNotifExists = await _dbContext.StaffNotifications
                .IgnoreQueryFilters()
                .AnyAsync(n =>
                    n.ClinicId == clinic.ClinicId &&
                    n.SourceType == "AppointmentVerification" &&
                    n.SourceId == verifySourceId,
                    ct);

            if (!verifyNotifExists)
            {
                var tzId = await ResolveClinicTimeZoneIdAsync(clinic, ct);
                var tz = ClinicTimeZoneResolver.ResolveTimeZone(tzId);
                var scheduledLocalDate = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(appointment.ScheduledAt, tz));

                await _dbContext.StaffNotifications.AddAsync(new StaffNotification
                {
                    Id = Guid.NewGuid(),
                    TenantId = tenantId,
                    ClinicId = clinic.ClinicId,
                    RecipientStaffId = null,
                    RecipientRole = null,
                    Title = $"Verification Required — New Appointment: {patientDisplayName}",
                    Body = $"{patientDisplayName} submitted a booking while membership verification is pending. Verify the patient before confirming or checking in.",
                    Category = StaffNotificationCategory.Appointment,
                    Urgency = NotificationUrgency.Urgent,
                    ActionRoute = "Appointments",
                    ActionParamsJson = $"{{\"appointmentId\":\"{appointment.Id}\",\"date\":\"{scheduledLocalDate:yyyy-MM-dd}\"}}",
                    SourceType = "AppointmentVerification",
                    SourceId = verifySourceId,
                    IsRead = false,
                    CreatedAt = DateTime.UtcNow,
                    CreatedBy = "System:AppointmentBookedHandler"
                }, ct);
                await _dbContext.SaveChangesAsync(ct);
            }
        }

        if (_dispatcher != null)
        {
            await _dispatcher.DispatchStaffNotificationAsync(appointment, "booked", ct);
            await _dispatcher.DispatchAlertAsync(appointment, AppointmentAlertKinds.Booked, ct);
            await _dbContext.SaveChangesAsync(ct);
        }

        _logger.LogInformation("[AppointmentBookedHandler] Ingested appointment {AppointmentId} and synchronized patient {PatientId} successfully", appointment.Id, clinicPatient.Id);
    }

    private Task<bool> HasDoctorSlotCollisionAsync(
        Guid clinicId,
        Guid doctorId,
        DateTime startUtc,
        DateTime endUtc,
        Guid? ignoreAppointmentId,
        CancellationToken ct) =>
        _dbContext.Appointments
            .IgnoreQueryFilters()
            .AsNoTracking()
            .AnyAsync(a =>
                a.ClinicId == clinicId &&
                a.DoctorId == doctorId &&
                !a.IsDeleted &&
                a.Status != AppointmentStatus.Cancelled &&
                (!ignoreAppointmentId.HasValue || a.Id != ignoreAppointmentId.Value) &&
                a.ScheduledAt < endUtc &&
                startUtc < a.EndTimeUtc,
                ct);

    private void EnqueueAppointmentSnapshot(
        FacilitySettings clinic,
        Guid cloudPatientId,
        Appointment appointment,
        Guid draftId,
        Guid? doctorId,
        string? doctorName,
        string? specialty,
        string? avatarUrl)
    {
        _publisher.Enqueue(
            InteropTypes.ClinicAppointmentUpdated,
            ClinicParties.Clinic(clinic.TenantId, clinic.ClinicId.ToString()),
            Party.ForPatient(cloudPatientId.ToString()),
            draftId,
            new ClinicAppointmentUpdatedEvent
            {
                ClinicId = clinic.ClinicId,
                TenantId = clinic.TenantId,
                PatientId = cloudPatientId,
                Appointments =
                {
                    new ClinicAppointmentSnapshotDto
                    {
                        Id = appointment.Id.ToString(),
                        ClinicId = clinic.ClinicId.ToString(),
                        ClinicName = clinic.ClinicName,
                        Provider = BuildProviderSnapshot(doctorId, doctorName, specialty, avatarUrl, appointment.Status),
                        ServiceType = appointment.ServiceType,
                        ScheduledAt = appointment.ScheduledAt.ToString("O"),
                        DurationMinutes = appointment.DurationMinutes,
                        Status = appointment.Status.ToString(),
                        Notes = appointment.Notes,
                        Subject = appointment.Reason,
                        ChiefComplaint = !string.IsNullOrWhiteSpace(appointment.ChiefComplaint)
                            ? appointment.ChiefComplaint
                            : appointment.Reason,
                        DraftId = draftId,
                        AppointmentType = appointment.AppointmentType.ToString(),
                        IsTeleconsult = appointment.IsTeleconsult,
                        CallId = appointment.CallId,
                        PaymentPolicy = appointment.PaymentPolicy.ToString(),
                        PaymentStatus = appointment.PaymentStatus.ToString(),
                        IsTimeSlotUnassigned = appointment.IsTimeSlotUnassigned
                    }
                }
            });
    }

    private void EnqueueSlotCollisionCancellation(
        FacilitySettings clinic,
        AppointmentBookedEvent message,
        DateTime scheduledAt,
        int durationMinutes,
        Guid? doctorId,
        string? doctorName,
        string? specialty,
        string? avatarUrl,
        bool isTeleconsultModality)
    {
        _publisher.Enqueue(
            InteropTypes.ClinicAppointmentUpdated,
            ClinicParties.Clinic(clinic.TenantId, clinic.ClinicId.ToString()),
            Party.ForPatient(message.PatientId.ToString()),
            message.DraftId,
            new ClinicAppointmentUpdatedEvent
            {
                ClinicId = clinic.ClinicId,
                TenantId = clinic.TenantId,
                PatientId = message.PatientId,
                Appointments =
                {
                    new ClinicAppointmentSnapshotDto
                    {
                        Id = message.DraftId.ToString(),
                        ClinicId = clinic.ClinicId.ToString(),
                        ClinicName = clinic.ClinicName,
                        Provider = BuildProviderSnapshot(doctorId, doctorName, specialty, avatarUrl),
                        ServiceType = isTeleconsultModality ? "Teleconsult" : null,
                        ScheduledAt = scheduledAt.ToString("O"),
                        DurationMinutes = durationMinutes,
                        Status = AppointmentStatus.Cancelled.ToString(),
                        Notes = "This time slot was just booked by another patient. Please select another available time.",
                        Subject = message.Reason,
                        ChiefComplaint = message.ChiefComplaint ?? message.Reason,
                        DraftId = message.DraftId,
                        AppointmentType = isTeleconsultModality ? AppointmentType.Teleconsult.ToString() : AppointmentType.InPerson.ToString(),
                        IsTeleconsult = isTeleconsultModality
                    }
                }
            });
    }

    private async Task<string> ResolveClinicTimeZoneIdAsync(FacilitySettings clinic, CancellationToken ct)
    {
        if (!string.IsNullOrWhiteSpace(clinic.TimeZoneId))
        {
            return clinic.TimeZoneId.Trim();
        }

        WorkspaceProfile? workspaceProfile = null;
        if (_workspaceProfiles is not null && !string.IsNullOrWhiteSpace(clinic.TenantId))
        {
            try
            {
                workspaceProfile = await _workspaceProfiles.GetAsync(clinic.TenantId, ct);
            }
            catch
            {
                // Fall back to default clinic timezone when workspace profile lookup is unavailable
            }
        }

        return ClinicTimeZoneResolver.ResolveEffectiveTimeZoneId(clinic, workspaceProfile);
    }

    private static DateTime ResolveScheduledAtUtc(DateOnly date, string? preferredTime, string timeZoneId)
    {
        var wallClockTime = ClinicTimeZoneResolver.TryParseClinicWallClockTime(preferredTime, out var parsedTime)
            ? parsedTime
            : new TimeOnly(9, 0);
        return ClinicTimeZoneResolver.ConvertClinicLocalToUtc(date, wallClockTime, timeZoneId);
    }

    private async Task<(Guid? DoctorId, string? DoctorName, string? Specialty, string? AvatarUrl)> ResolveBookedDoctorAsync(
        Guid clinicId,
        Guid? existingDoctorId,
        string? existingDoctorName,
        AppointmentBookedEvent message,
        CancellationToken ct)
    {
        var requestedProviderId = message.ProviderId is { } pid && pid != Guid.Empty ? pid : (Guid?)null;
        var canonicalProviderId = message.CanonicalProviderId is { } cid && cid != Guid.Empty ? cid : (Guid?)null;
        var candidateId = requestedProviderId ?? (existingDoctorId is { } eid && eid != Guid.Empty ? eid : (Guid?)null);

        StaffMember? staff = null;
        if (candidateId.HasValue)
        {
            staff = await _dbContext.StaffMembers
                .IgnoreQueryFilters()
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    s => s.ClinicId == clinicId &&
                         !s.IsDeleted &&
                         (s.Id == candidateId.Value || s.CanonicalProviderId == candidateId.Value),
                    ct);
        }

        if (staff == null && canonicalProviderId.HasValue)
        {
            staff = await _dbContext.StaffMembers
                .IgnoreQueryFilters()
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    s => s.ClinicId == clinicId &&
                         !s.IsDeleted &&
                         s.CanonicalProviderId == canonicalProviderId.Value,
                    ct);
        }

        var doctorId = staff?.Id ?? candidateId;

        var incomingName = !string.IsNullOrWhiteSpace(message.ProviderName) ? message.ProviderName.Trim() : null;
        var normalizedExistingName = !string.IsNullOrWhiteSpace(existingDoctorName) &&
                                     !string.Equals(existingDoctorName.Trim(), "Attending Physician", StringComparison.OrdinalIgnoreCase)
            ? existingDoctorName.Trim()
            : null;
        var staffFormattedName = staff != null ? ClinicDirectorySnapshotBuilder.FormatProviderName(staff) : null;

        var doctorName = incomingName ?? normalizedExistingName ?? staffFormattedName;
        var specialty = staff != null ? ClinicDirectorySnapshotBuilder.ResolveSpecialty(staff) : null;
        var avatarUrl = StaffAvatarUrlResolver.ResolveForPublicDirectory(staff?.AvatarUrl);

        return (doctorId, doctorName, specialty, avatarUrl);
    }

    private static ClinicAppointmentProviderDto BuildProviderSnapshot(
        Guid? doctorId,
        string? doctorName,
        string? specialty,
        string? avatarUrl,
        AppointmentStatus status = AppointmentStatus.Confirmed) => new()
    {
        Id = (doctorId ?? Guid.Empty).ToString(),
        Name = !string.IsNullOrWhiteSpace(doctorName)
            ? doctorName.Trim()
            : (status == AppointmentStatus.Pending ? "To be assigned" : "Attending Physician"),
        Specialty = specialty,
        AvatarUrl = avatarUrl
    };

    internal static string MapRecordType(string? docTypeCode)
    {
        if (string.IsNullOrWhiteSpace(docTypeCode)) return "Other";
        return docTypeCode.Trim().ToLowerInvariant() switch
        {
            "xray" or "outsidechestxray" or "chest-xray" => "OutsideChestXRay",
            "lab-result" or "labresult" or "lab" => "LabResult",
            "medical-certificate" or "medicalcertificate" or "medcert" => "MedicalCertificate",
            "id" or "certificateofregistration" or "cor" or "student-id" => "CertificateOfRegistration",
            _ => "Other"
        };
    }

    private static string? NormalizeRelationship(string? rel)
    {
        if (string.IsNullOrWhiteSpace(rel)) return null;
        return rel.Trim().ToUpperInvariant() switch
        {
            "S" or "SPOUSE" => "S",
            "C" or "CHILD" => "C",
            "P" or "PARENT" => "P",
            "D" or "DISABLED" => "D",
            _ => rel.Length == 1 ? rel.ToUpperInvariant() : "C"
        };
    }
}
