using System;
using System.Threading;
using System.Threading.Tasks;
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

        var patient = await _dbContext.Patients
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(p =>
                !p.IsDeleted &&
                p.ClinicId == clinic.ClinicId &&
                (p.Id == message.JoinRequestId ||
                 p.CloudPatientId == message.JoinRequestId ||
                 p.CloudPatientId == message.CloudPatientId),
                ct);

        if (patient is null)
        {
            _logger.LogWarning(
                "[PatientClaimReconciledHandler] No clinic patient found for JoinRequestId {JoinRequestId} / CloudPatientId {CloudPatientId} at clinic {ClinicId}.",
                message.JoinRequestId, message.CloudPatientId, clinic.ClinicId);
            return;
        }

        if (patient.CloudPatientId == message.CloudPatientId &&
            string.Equals(patient.ClinicEzId, message.ClinicEzId, StringComparison.Ordinal))
        {
            return;
        }

        patient.LinkCloudAccount(message.CloudPatientId, message.ClinicEzId);
        if (string.IsNullOrWhiteSpace(patient.Email) && !string.IsNullOrWhiteSpace(message.VerifiedEmail))
        {
            patient.Email = message.VerifiedEmail.Trim();
        }
        patient.UpdatedAt = DateTime.UtcNow;
        patient.UpdatedBy = "System:PatientClaimReconciled";

        await _dbContext.SaveChangesAsync(ct);

        _logger.LogInformation(
            "[PatientClaimReconciledHandler] Linked clinic patient {PatientId} ({PatientCode}) to CloudPatientId {CloudPatientId} ({ClinicEzId}) at clinic {ClinicId}.",
            patient.Id, patient.PatientCode, message.CloudPatientId, message.ClinicEzId, clinic.ClinicId);
    }
}
