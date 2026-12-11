using System;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Background;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interop.Persistence;
using ClinicEz.Shared.Interop.Requests;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Messaging.Responders;

/// <summary>
/// Handles <c>comms.call.token.refresh.requested</c> arriving over the Interop Hub from <c>patient-api</c>.
/// Verifies patient ownership and active admission status on the clinic's authoritative appointment record,
/// then requests a fresh zero-PHI patient LiveKit token from <c>Party.Media</c> off the inbox poller thread
/// (preventing single-poller re-entrant deadlock while awaiting <c>media.room.responded</c>) and publishes
/// <c>comms.call.token.refresh.responded</c> back to the requester.
/// </summary>
public sealed class TeleconsultPatientTokenRefreshResponder
    : IInteropHandler<CommsCallTokenRefreshRequestedPayload>,
      IInteropResponder<CommsCallTokenRefreshRequestedPayload, CommsCallTokenRefreshRespondedPayload>
{
    private static readonly TimeSpan ReplyTtl = TimeSpan.FromMinutes(2);

    private readonly ApplicationDbContext _db;
    private readonly ClinicRecipientResolver _recipient;
    private readonly IClinicScopeSetter _scope;
    private readonly IInteropRequestClient _requestClient;
    private readonly ILogger<TeleconsultPatientTokenRefreshResponder> _logger;
    private readonly IServiceScopeFactory? _scopeFactory;

    public TeleconsultPatientTokenRefreshResponder(
        ApplicationDbContext db,
        ClinicRecipientResolver recipient,
        IClinicScopeSetter scope,
        IInteropRequestClient requestClient,
        ILogger<TeleconsultPatientTokenRefreshResponder> logger,
        IServiceScopeFactory? scopeFactory = null)
    {
        _db = db;
        _recipient = recipient;
        _scope = scope;
        _requestClient = requestClient;
        _logger = logger;
        _scopeFactory = scopeFactory;
    }

    public async Task HandleAsync(
        CommsCallTokenRefreshRequestedPayload request,
        InteropMessageContext context,
        CancellationToken ct)
    {
        var validation = await ValidateRefreshAsync(request, context, ct);
        if (!validation.CanMint)
        {
            await EnqueueReplyInCurrentOrNewScopeAsync(
                context.MessageId,
                context.To,
                context.From,
                context.CorrelationId,
                validation.ImmediateResponse!,
                ct);
            return;
        }

        // Dispatch the nested Party.Media interop round-trip off the InteropInboxPollerService loop so the
        // inbox poller can immediately ack this request and receive media.room.responded without deadlocking.
        if (_scopeFactory is not null)
        {
            var messageId = context.MessageId;
            var replyFrom = context.To;
            var replyTo = context.From;
            var correlationId = context.CorrelationId;
            var tenantId = validation.TenantId!;
            var clinicId = validation.ClinicId;
            var callId = request.CallId;
            var roomName = validation.RoomName!;
            var patientIdentity = validation.PatientIdentity!;

            _ = Task.Run(async () =>
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                try
                {
                    using var bgScope = _scopeFactory.CreateScope();
                    var requestClient = bgScope.ServiceProvider.GetRequiredService<IInteropRequestClient>();
                    var response = await MintFromMediaBrokerAsync(
                        requestClient,
                        tenantId,
                        clinicId,
                        callId,
                        roomName,
                        patientIdentity,
                        cts.Token);

                    await PublishReplyAsync(
                        bgScope.ServiceProvider,
                        messageId,
                        replyFrom,
                        replyTo,
                        correlationId,
                        response,
                        cts.Token);
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(
                        ex,
                        "[TeleconsultTokenRefresh] Background token refresh failed for CallId {CallId}.",
                        callId);
                }
            });
            return;
        }

        // Fallback for direct unit-test invocation without a DI scope factory
        var directResponse = await MintFromMediaBrokerAsync(
            _requestClient,
            validation.TenantId!,
            validation.ClinicId,
            request.CallId,
            validation.RoomName!,
            validation.PatientIdentity!,
            ct);
        await EnqueueReplyInCurrentOrNewScopeAsync(
            context.MessageId,
            context.To,
            context.From,
            context.CorrelationId,
            directResponse,
            ct);
    }

    public async Task<CommsCallTokenRefreshRespondedPayload> RespondAsync(
        CommsCallTokenRefreshRequestedPayload request,
        InteropMessageContext context,
        CancellationToken ct)
    {
        var validation = await ValidateRefreshAsync(request, context, ct);
        if (!validation.CanMint)
        {
            return validation.ImmediateResponse!;
        }

        return await MintFromMediaBrokerAsync(
            _requestClient,
            validation.TenantId!,
            validation.ClinicId,
            request.CallId,
            validation.RoomName!,
            validation.PatientIdentity!,
            ct);
    }

    private sealed record ValidationResult(
        bool CanMint,
        CommsCallTokenRefreshRespondedPayload? ImmediateResponse = null,
        string? TenantId = null,
        Guid ClinicId = default,
        string? RoomName = null,
        string? PatientIdentity = null);

    private async Task<ValidationResult> ValidateRefreshAsync(
        CommsCallTokenRefreshRequestedPayload request,
        InteropMessageContext context,
        CancellationToken ct)
    {
        if (context.From.Kind != PartyKind.Patient || !Guid.TryParse(context.From.PatientId, out var callerPatientId))
        {
            _logger.LogWarning(
                "[TeleconsultTokenRefresh] Rejecting request {MessageId}: sender {From} is not a patient party.",
                context.MessageId, context.From.Address);
            return new ValidationResult(false, Fail(request.CallId, "Forbidden: only the patient plane may request a patient token refresh."));
        }

        var clinic = await _recipient.ResolveAsync(context, ct);
        if (clinic is null)
        {
            return new ValidationResult(false, Fail(request.CallId, "The requested clinic facility was not found on this server."));
        }

        _scope.Enter(clinic.TenantId, clinic.ClinicId, null);

        var appointment = await _db.Appointments
            .IgnoreQueryFilters()
            .AsNoTracking()
            .FirstOrDefaultAsync(
                a => !a.IsDeleted && a.ClinicId == clinic.ClinicId && a.CallId == request.CallId,
                ct);

        if (appointment is null || !appointment.IsTeleconsult)
        {
            return new ValidationResult(false, Fail(request.CallId, "Teleconsultation appointment not found."));
        }

        var ownsAppointment = appointment.PatientId == callerPatientId;
        if (!ownsAppointment)
        {
            var cloudPatientId = await _db.Patients
                .IgnoreQueryFilters()
                .AsNoTracking()
                .Where(p => p.Id == appointment.PatientId && p.ClinicId == clinic.ClinicId)
                .Select(p => p.CloudPatientId)
                .FirstOrDefaultAsync(ct);

            ownsAppointment = cloudPatientId.HasValue && cloudPatientId.Value == callerPatientId;
        }

        if (!ownsAppointment)
        {
            _logger.LogWarning(
                "[TeleconsultTokenRefresh] Rejecting token refresh for CallId {CallId}: caller patient {CallerPatientId} does not match appointment patient {AppointmentPatientId}.",
                request.CallId, callerPatientId, appointment.PatientId);
            return new ValidationResult(false, Fail(request.CallId, "Forbidden: caller does not belong to this teleconsultation."));
        }

        if (appointment.Status is AppointmentStatus.Completed or AppointmentStatus.Cancelled)
        {
            return new ValidationResult(
                false,
                new CommsCallTokenRefreshRespondedPayload(
                    CallId: request.CallId,
                    RoomName: $"call-{request.CallId:N}",
                    RelayUrl: null,
                    JoinToken: null,
                    Success: false,
                    CallEnded: true,
                    ErrorMessage: "Teleconsultation call has already ended."));
        }

        if (appointment.AdmittedAtUtc is null)
        {
            return new ValidationResult(false, Fail(request.CallId, "Patient has not been admitted to this teleconsultation yet."));
        }

        return new ValidationResult(
            CanMint: true,
            TenantId: clinic.TenantId,
            ClinicId: clinic.ClinicId,
            RoomName: $"call-{request.CallId:N}",
            PatientIdentity: $"patient:{appointment.PatientId:N}");
    }

    private async Task<CommsCallTokenRefreshRespondedPayload> MintFromMediaBrokerAsync(
        IInteropRequestClient requestClient,
        string tenantId,
        Guid clinicId,
        Guid callId,
        string roomName,
        string patientIdentity,
        CancellationToken ct)
    {
        try
        {
            var mediaResponse = await requestClient.RequestAsync<MediaRoomRequestedPayload, MediaRoomRespondedPayload>(
                requestType: InteropTypes.MediaRoomRequested,
                replyType: InteropTypes.MediaRoomResponded,
                from: Party.ForFacility(tenantId, clinicId.ToString(), FacilityType.Clinic),
                to: Party.Media,
                payload: new MediaRoomRequestedPayload(
                    tenantId,
                    callId,
                    roomName,
                    new[] { patientIdentity }),
                timeout: TimeSpan.FromSeconds(5),
                ct: ct);

            if (mediaResponse is not null &&
                mediaResponse.Success &&
                mediaResponse.ParticipantTokens is not null &&
                mediaResponse.ParticipantTokens.TryGetValue(patientIdentity, out var freshToken) &&
                !string.IsNullOrWhiteSpace(freshToken))
            {
                _logger.LogInformation(
                    "[TeleconsultTokenRefresh] Minted fresh LiveKit patient token for CallId {CallId} in clinic {ClinicId}.",
                    callId, clinicId);

                return new CommsCallTokenRefreshRespondedPayload(
                    CallId: callId,
                    RoomName: string.IsNullOrWhiteSpace(mediaResponse.RoomName) ? roomName : mediaResponse.RoomName,
                    RelayUrl: mediaResponse.RelayUrl,
                    JoinToken: freshToken,
                    Success: true,
                    CallEnded: false,
                    ErrorMessage: null);
            }

            return Fail(callId, mediaResponse?.ErrorMessage ?? "Media broker did not return a patient join token.");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(
                ex,
                "[TeleconsultTokenRefresh] Failed to refresh LiveKit patient token for CallId {CallId}.",
                callId);
            return Fail(callId, "Live video server is temporarily unavailable.");
        }
    }

    private async Task EnqueueReplyInCurrentOrNewScopeAsync(
        Guid requestMessageId,
        Party replyFrom,
        Party replyTo,
        Guid correlationId,
        CommsCallTokenRefreshRespondedPayload response,
        CancellationToken ct)
    {
        if (_scopeFactory is null) return;
        using var scope = _scopeFactory.CreateScope();
        await PublishReplyAsync(scope.ServiceProvider, requestMessageId, replyFrom, replyTo, correlationId, response, ct);
    }

    private static async Task PublishReplyAsync(
        IServiceProvider sp,
        Guid requestMessageId,
        Party replyFrom,
        Party replyTo,
        Guid correlationId,
        CommsCallTokenRefreshRespondedPayload response,
        CancellationToken ct)
    {
        var db = sp.GetRequiredService<IInteropDbContext>();
        var replyId = ComputeReplyId(requestMessageId, InteropTypes.CommsCallTokenRefreshResponded);
        if (await db.InteropOutbox.AsNoTracking().AnyAsync(x => x.MessageId == replyId, ct))
        {
            return;
        }

        var reply = InteropEnvelope.Create(
                InteropTypes.CommsCallTokenRefreshResponded,
                replyFrom,
                replyTo,
                correlationId,
                response,
                ttl: ReplyTtl)
            with { MessageId = replyId };

        sp.GetRequiredService<IInteropPublisher>().Enqueue(reply);
        await db.SaveChangesAsync(ct);
        sp.GetService<InteropRelayService>()?.Signal();
    }

    private static Guid ComputeReplyId(Guid requestMessageId, string replyType)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"{requestMessageId:N}:{replyType}"));
        return new Guid(hash.AsSpan(0, 16));
    }

    private static CommsCallTokenRefreshRespondedPayload Fail(Guid callId, string message) =>
        new(
            CallId: callId,
            RoomName: null,
            RelayUrl: null,
            JoinToken: null,
            Success: false,
            CallEnded: false,
            ErrorMessage: message);
}
