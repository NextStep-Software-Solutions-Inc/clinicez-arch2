using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Communications.DTOs;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using MediatR;

namespace ClinicEz.Patient.Application.Features.Communications.Commands;

public sealed record SubmitPatientMessageCommand(
    Guid ConversationId,
    string ClerkUserId,
    string ContentText,
    Guid? ClientMessageId = null,
    IReadOnlyList<CommsAttachmentReference>? Attachments = null) : IRequest<PatientMessageDto>;

public sealed class SubmitPatientMessageCommandHandler : IRequestHandler<SubmitPatientMessageCommand, PatientMessageDto>
{
    private readonly IPatientRepository _patientRepo;
    private readonly IPatientCommunicationsRepository _commsRepo;
    private readonly IUnitOfWork _uow;
    private readonly IInteropPublisher _publisher;
    private readonly IStorageService? _storageService;
    private readonly IPatientEncryptionService? _encryptionService;

    public SubmitPatientMessageCommandHandler(
        IPatientRepository patientRepo,
        IPatientCommunicationsRepository commsRepo,
        IUnitOfWork uow,
        IInteropPublisher publisher,
        IStorageService? storageService = null,
        IPatientEncryptionService? encryptionService = null)
    {
        _patientRepo = patientRepo;
        _commsRepo = commsRepo;
        _uow = uow;
        _publisher = publisher;
        _storageService = storageService;
        _encryptionService = encryptionService;
    }

    public async Task<PatientMessageDto> Handle(
        SubmitPatientMessageCommand request,
        CancellationToken ct)
    {
        var conversation = await _commsRepo.GetConversationByIdAsync(request.ConversationId, ct);
        if (conversation == null)
        {
            throw new NotFoundException($"Conversation '{request.ConversationId}' was not found.");
        }

        var isOwned = await _patientRepo.IsOwnedByAsync(conversation.PatientId, request.ClerkUserId, ct);
        if (!isOwned)
        {
            throw new ForbiddenException("You do not have access to this conversation.");
        }

        if (CommunicationCommandRules.IsConversationClosed(conversation))
        {
            throw new ValidationException("Cannot send a message to a closed conversation.");
        }

        CommunicationCommandRules.ValidateContentText(request.ContentText);

        // Idempotency guard: if the client retries sendMessage with the same ClientMessageId after a transient failure,
        // return the already-persisted message instead of violating the unique ClientMessageId index.
        if (request.ClientMessageId.HasValue)
        {
            var existing = await _commsRepo.GetMessageByClientMessageIdAsync(
                conversation.Id,
                request.ClientMessageId.Value,
                ct);

            if (existing != null)
            {
                var existingAttachmentDtos = existing.Attachments.Select(attachment => new PatientMessageAttachmentDto(
                    attachment.Id,
                    attachment.MessageId,
                    attachment.StorageKey,
                    attachment.FileName,
                    attachment.ContentType,
                    attachment.FileSizeBytes,
                    attachment.HashSha256,
                    attachment.ScanStatus)).ToList();

                return new PatientMessageDto(
                    existing.Id,
                    existing.ConversationId,
                    existing.Seq,
                    existing.ClientMessageId,
                    existing.SenderType,
                    existing.SenderId,
                    existing.SenderName,
                    existing.ContentText,
                    existing.RequiresAcknowledgement,
                    existing.IsAcknowledged,
                    existing.AcknowledgedAtUtc,
                    existing.AcknowledgedByAccountId,
                    existing.AcknowledgedByName,
                    existing.DeliveryState,
                    existing.CreatedAtUtc,
                    existing.ReceivedAtUtc,
                    existing.RetentionDeadlineUtc,
                    existingAttachmentDtos
                );
            }
        }

        var callerPatient = await _patientRepo.GetByClerkUserIdWithDetailsAsync(request.ClerkUserId, ct);
        var senderName = callerPatient != null
            ? $"{callerPatient.FirstName} {callerPatient.LastName}".Trim()
            : "Patient";

        var now = DateTime.UtcNow;
        var clientMsgId = request.ClientMessageId ?? Guid.NewGuid();
        var nextSeq = await _commsRepo.GetNextSequenceForConversationAsync(conversation.Id, ct);
        var retentionDeadline = now.AddDays(7);

        var message = new PatientMessage
        {
            Id = Guid.NewGuid(),
            ConversationId = conversation.Id,
            Seq = nextSeq,
            ClientMessageId = clientMsgId,
            SenderType = "Patient",
            SenderId = callerPatient?.Id,
            SenderName = senderName,
            ContentText = request.ContentText,
            DeliveryState = DeliveryState.Waiting,
            CreatedAtUtc = now,
            RetentionDeadlineUtc = retentionDeadline
        };

        var targetFacilityType = CommunicationCommandRules.ResolveFacilityType(conversation.HomeFacilityType);

        var outboundAttachments = await CommunicationCommandRules.AttachAndEnqueueChunksAsync(
            _commsRepo,
            _publisher,
            _storageService,
            _encryptionService,
            message,
            request.Attachments,
            conversation.PatientId,
            callerPatient?.Id ?? conversation.PatientId,
            conversation.HomeTenantId,
            conversation.HomeFacilityId,
            targetFacilityType,
            conversation.HomeFacilityType,
            conversation.Id,
            ct);

        var attachmentDtos = message.Attachments.Select(attachment => new PatientMessageAttachmentDto(
            attachment.Id,
            attachment.MessageId,
            attachment.StorageKey,
            attachment.FileName,
            attachment.ContentType,
            attachment.FileSizeBytes,
            attachment.HashSha256,
            attachment.ScanStatus)).ToList();

        await _commsRepo.AddMessageAsync(message, ct);

        // Update conversation last message preview & timestamp
        conversation.LastMessageAtUtc = now;
        conversation.LastMessagePreview = request.ContentText.Length > 100
            ? request.ContentText[..100]
            : request.ContentText;
        _commsRepo.UpdateConversation(conversation);

        // Enqueue comms.message.submit
        var payload = new CommsMessageSubmitPayload(
            ClientMessageId: clientMsgId,
            ConversationId: conversation.Id,
            TenantId: conversation.HomeTenantId,
            FacilityId: conversation.HomeFacilityId,
            SenderType: "Patient",
            SenderId: callerPatient?.Id,
            SenderDisplayName: senderName,
            ContentText: request.ContentText,
            Visibility: MessageVisibility.Public,
            RequiresAcknowledgement: false,
            Attachments: outboundAttachments,
            ClientSentAtUtc: now,
            RetentionDeadlineUtc: retentionDeadline
        );

        _publisher.Enqueue(
            InteropTypes.CommsMessageSubmit,
            Party.ForPatient(conversation.PatientId.ToString()),
            Party.ForFacility(conversation.HomeTenantId, conversation.HomeFacilityId, targetFacilityType, InteropServices.Comms),
            conversation.Id,
            payload
        );

        await _uow.SaveChangesAsync(ct);

        return new PatientMessageDto(
            message.Id,
            message.ConversationId,
            message.Seq,
            message.ClientMessageId,
            message.SenderType,
            message.SenderId,
            message.SenderName,
            message.ContentText,
            message.RequiresAcknowledgement,
            message.IsAcknowledged,
            message.AcknowledgedAtUtc,
            message.AcknowledgedByAccountId,
            message.AcknowledgedByName,
            message.DeliveryState,
            message.CreatedAtUtc,
            message.ReceivedAtUtc,
            message.RetentionDeadlineUtc,
            attachmentDtos
        );
    }
}
