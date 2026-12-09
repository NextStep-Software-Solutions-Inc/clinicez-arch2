using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Features.Communications;
using ClinicEz.Patient.Application.Features.Communications.DTOs;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using MediatR;

namespace ClinicEz.Patient.Application.Features.Communications.Queries;

public sealed record GetPatientConversationMessagesQuery(
    Guid ConversationId,
    string ClerkUserId,
    long? BeforeSeq = null,
    Guid? BeforeMessageId = null,
    int Limit = 30) : IRequest<PaginatedPatientMessagesDto>;

public sealed class GetPatientConversationMessagesQueryHandler
    : IRequestHandler<GetPatientConversationMessagesQuery, PaginatedPatientMessagesDto>
{
    private readonly IPatientRepository _patientRepo;
    private readonly IPatientCommunicationsRepository _commsRepo;
    private readonly IUnitOfWork _uow;

    public GetPatientConversationMessagesQueryHandler(
        IPatientRepository patientRepo,
        IPatientCommunicationsRepository commsRepo,
        IUnitOfWork uow)
    {
        _patientRepo = patientRepo;
        _commsRepo = commsRepo;
        _uow = uow;
    }

    public async Task<PaginatedPatientMessagesDto> Handle(
        GetPatientConversationMessagesQuery request,
        CancellationToken ct)
    {
        var conversation = await _commsRepo.GetConversationMetadataAsync(request.ConversationId, ct);
        if (conversation == null)
        {
            throw new NotFoundException($"Conversation '{request.ConversationId}' was not found.");
        }

        var isOwned = await _patientRepo.IsOwnedByAsync(conversation.PatientId, request.ClerkUserId, ct);
        if (!isOwned)
        {
            throw new ForbiddenException("You do not have access to this conversation.");
        }

        if (conversation.UnreadCount > 0)
        {
            conversation.UnreadCount = 0;
            _commsRepo.UpdateConversation(conversation);
            await _uow.SaveChangesAsync(ct);
        }

        var patientFullName = conversation.Patient != null
            ? $"{conversation.Patient.FirstName} {conversation.Patient.LastName}".Trim()
            : null;

        var (rows, hasMore, nextBeforeSeq, nextBeforeMessageId) = await _commsRepo.GetPaginatedMessagesAsync(
            request.ConversationId,
            request.BeforeSeq,
            request.BeforeMessageId,
            request.Limit,
            ct);

        var items = rows.Select(m => new PatientMessageDto(
            m.Id,
            m.ConversationId,
            m.Seq,
            m.ClientMessageId,
            m.SenderType,
            m.SenderId,
            CommsAttachmentHelpers.ResolveSenderDisplayName(
                m.SenderType,
                m.SenderName,
                conversation.FacilityName,
                patientFullName,
                conversation.SubmittingAccountName),
            m.ContentText,
            m.RequiresAcknowledgement,
            m.IsAcknowledged,
            m.AcknowledgedAtUtc,
            m.AcknowledgedByAccountId,
            m.AcknowledgedByName,
            m.DeliveryState,
            m.CreatedAtUtc,
            m.ReceivedAtUtc,
            m.RetentionDeadlineUtc,
            m.Attachments.Select(a => new PatientMessageAttachmentDto(
                a.Id,
                a.MessageId,
                a.StorageKey,
                a.FileName,
                a.ContentType,
                a.FileSizeBytes,
                a.HashSha256,
                a.ScanStatus
            )).ToList()
        )).ToList();

        return new PaginatedPatientMessagesDto(items, hasMore, nextBeforeSeq, nextBeforeMessageId);
    }
}
