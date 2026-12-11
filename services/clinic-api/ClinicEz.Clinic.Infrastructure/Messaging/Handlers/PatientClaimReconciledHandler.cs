using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Messaging;

/// <summary>
/// Reconciles a clinic's quarantined or joined patient record when the patient claims their
/// Progressive Patient Account pass in <c>patient-api</c>, binding <c>CloudPatientId</c> and <c>ClinicEzId</c>.
/// </summary>
public sealed class PatientClaimReconciledHandler : IInteropHandler<PatientClaimReconciledPayload>
{
    private readonly ApplicationDbContext _dbContext;
    private readonly ClinicRecipientResolver _recipient;
    private readonly ILogger<PatientClaimReconciledHandler> _logger;

    public PatientClaimReconciledHandler(
        ApplicationDbContext dbContext,
        ClinicRecipientResolver recipient,
        ILogger<PatientClaimReconciledHandler> logger)
    {
        _dbContext = dbContext;
        _recipient = recipient;
        _logger = logger;
    }

    public async Task HandleAsync(PatientClaimReconciledPayload message, InteropMessageContext context, CancellationToken ct)
    {
        var clinic = await _recipient.ResolveAsync(context, ct);
        if (clinic is null) return;

        // 1. Primary deterministic lookup by JoinRequestId (Patient.Id / CustomFields["join_request_id"] / join_tracking_id)
        var patient = await ClinicJoinPatientLookup.FindByJoinIdentifiersAsync(
            _dbContext,
            clinic.ClinicId,
            message.JoinRequestId,
            context.CorrelationId,
            ct);

        // 2. Backwards-compatible lookup for legacy charts where CloudPatientId held JoinRequestId
        if (patient is null)
        {
            patient = await _dbContext.Patients
                .IgnoreQueryFilters()
                .FirstOrDefaultAsync(p =>
                    !p.IsDeleted &&
                    p.ClinicId == clinic.ClinicId &&
                    p.CloudPatientId == message.JoinRequestId,
                    ct);
        }

        // 3. Fallback lookup by CloudPatientId only when no JoinRequestId match exists
        if (patient is null)
        {
            patient = await _dbContext.Patients
                .IgnoreQueryFilters()
                .FirstOrDefaultAsync(p =>
                    !p.IsDeleted &&
                    p.ClinicId == clinic.ClinicId &&
                    p.CloudPatientId == message.CloudPatientId,
                    ct);
        }

        if (patient is null)
        {
            _logger.LogWarning(
                "[PatientClaimReconciledHandler] No clinic patient found for JoinRequestId {JoinRequestId} / CloudPatientId {CloudPatientId} at clinic {ClinicId}.",
                message.JoinRequestId, message.CloudPatientId, clinic.ClinicId);
            return;
        }

        // Follow duplicate-merge tombstone so claims arriving after staff attached a join stub
        // to an existing chart reconcile onto the surviving active chart.
        if (patient.IsArchived && patient.MergedIntoPatientId.HasValue)
        {
            var survivor = await _dbContext.Patients
                .IgnoreQueryFilters()
                .FirstOrDefaultAsync(p =>
                    !p.IsDeleted &&
                    !p.IsArchived &&
                    p.ClinicId == clinic.ClinicId &&
                    p.Id == patient.MergedIntoPatientId.Value,
                    ct);
            if (survivor is not null)
            {
                patient = survivor;
            }
        }

        if (patient.CloudPatientId == message.CloudPatientId &&
            string.Equals(patient.ClinicEzId, message.ClinicEzId, StringComparison.Ordinal))
        {
            return;
        }

        // Guard against IX_Patients_ClinicId_CloudPatientId unique index collision when another active chart
        // at this clinic is already linked to the same CloudPatientId.
        var existingLinkedChart = await _dbContext.Patients
            .IgnoreQueryFilters()
            .AsNoTracking()
            .FirstOrDefaultAsync(p =>
                !p.IsDeleted &&
                p.ClinicId == clinic.ClinicId &&
                p.Id != patient.Id &&
                p.CloudPatientId == message.CloudPatientId,
                ct);

        if (existingLinkedChart is not null)
        {
            _logger.LogWarning(
                "[PatientClaimReconciledHandler] Skipping CloudPatientId binding for clinic patient {PatientId} ({PatientCode}): CloudPatientId {CloudPatientId} is already linked to chart {ExistingPatientId} ({ExistingPatientCode}) at clinic {ClinicId}.",
                patient.Id, patient.PatientCode, message.CloudPatientId, existingLinkedChart.Id, existingLinkedChart.PatientCode, clinic.ClinicId);
            return;
        }

        patient.LinkCloudAccount(message.CloudPatientId, message.ClinicEzId);
        if (string.IsNullOrWhiteSpace(patient.Email) && !string.IsNullOrWhiteSpace(message.VerifiedEmail))
        {
            patient.Email = message.VerifiedEmail.Trim();
        }
        patient.UpdatedAt = DateTime.UtcNow;
        patient.UpdatedBy = "System:PatientClaimReconciled";

        _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
            tenantId: clinic.TenantId,
            clinicId: clinic.ClinicId,
            category: ClinicAuditCategories.Patient,
            severity: ClinicAuditSeverities.Urgent,
            action: "patient.interop.claim_reconciled",
            targetEntityType: "Patient",
            targetEntityId: patient.Id.ToString("D"),
            outcome: ClinicAuditOutcomes.Success,
            description: $"Reconciled patient cloud account pass onto chart {patient.PatientCode}.",
            sourceService: "patient",
            messageId: context.MessageId,
            correlationId: context.CorrelationId,
            patientId: patient.Id,
            patientName: $"{patient.FirstName} {patient.LastName}".Trim(),
            patientPin: patient.PhilHealthNumber,
            metadata: new
            {
                PatientCode = patient.PatientCode,
                CloudPatientId = message.CloudPatientId,
                ClinicEzId = message.ClinicEzId,
                JoinRequestId = message.JoinRequestId
            }));

        await _dbContext.SaveChangesAsync(ct);

        _logger.LogInformation(
            "[PatientClaimReconciledHandler] Linked clinic patient {PatientId} ({PatientCode}) to CloudPatientId {CloudPatientId} ({ClinicEzId}) at clinic {ClinicId}.",
            patient.Id, patient.PatientCode, message.CloudPatientId, message.ClinicEzId, clinic.ClinicId);
    }
}
