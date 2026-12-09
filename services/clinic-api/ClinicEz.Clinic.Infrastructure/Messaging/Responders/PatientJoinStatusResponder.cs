using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interop.Requests;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Messaging.Responders;

/// <summary>
/// Answers <c>patient.join.status.requested</c> queries from <c>Party.Portal</c> with strictly zero-PHI
/// clinic assignment status (<c>PatientCode</c>, <c>QueueNumber</c>, <c>VerificationStatus</c>).
/// </summary>
public sealed class PatientJoinStatusResponder
    : IInteropResponder<PatientJoinStatusRequestedPayload, PatientJoinStatusRespondedPayload>
{
    private readonly ApplicationDbContext _dbContext;
    private readonly ClinicRecipientResolver _recipient;
    private readonly ILogger<PatientJoinStatusResponder> _logger;

    public PatientJoinStatusResponder(
        ApplicationDbContext dbContext,
        ClinicRecipientResolver recipient,
        ILogger<PatientJoinStatusResponder> logger)
    {
        _dbContext = dbContext;
        _recipient = recipient;
        _logger = logger;
    }

    public async Task<PatientJoinStatusRespondedPayload> RespondAsync(
        PatientJoinStatusRequestedPayload request,
        InteropMessageContext context,
        CancellationToken ct)
    {
        if (context.From.Kind != PartyKind.ControlPlane)
        {
            _logger.LogWarning(
                "[PatientJoinStatusResponder] Refusing request {MessageId}: sender {From} is not a control plane party.",
                context.MessageId, context.From.Address);
            return new PatientJoinStatusRespondedPayload { Found = false };
        }

        if (request.TrackingId == Guid.Empty)
        {
            return new PatientJoinStatusRespondedPayload { Found = false };
        }

        var clinic = await _recipient.ResolveAsync(context, ct);
        if (clinic is null)
        {
            return new PatientJoinStatusRespondedPayload { Found = false };
        }

        var patient = await ClinicJoinPatientLookup.FindByJoinIdentifiersAsync(
            _dbContext,
            clinic.ClinicId,
            request.TrackingId,
            request.TrackingId,
            ct);

        if (patient is null)
        {
            return new PatientJoinStatusRespondedPayload { Found = false };
        }

        var queueNumber = await _dbContext.QueueItems
            .IgnoreQueryFilters()
            .AsNoTracking()
            .Where(q => !q.IsDeleted && q.ClinicId == clinic.ClinicId && q.PatientId == patient.Id)
            .OrderByDescending(q => q.CreatedAt)
            .Select(q => q.QueueNumber)
            .FirstOrDefaultAsync(ct);

        return new PatientJoinStatusRespondedPayload
        {
            Found = true,
            PatientCode = patient.PatientCode,
            QueueNumber = queueNumber,
            VerificationStatus = patient.VerificationStatus.ToString(),
            IngestedAtUtc = patient.CreatedAt
        };
    }
}
