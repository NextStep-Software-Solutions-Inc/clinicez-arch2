using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using MediatR;

namespace ClinicEz.Patient.Application.Features.Communications.Commands;

public sealed record DeleteStagedPatientAttachmentCommand(
    Guid AttachmentId,
    string ClerkUserId) : IRequest<bool>;

public sealed class DeleteStagedPatientAttachmentCommandHandler : IRequestHandler<DeleteStagedPatientAttachmentCommand, bool>
{
    private readonly IPatientRepository _patientRepo;
    private readonly IPatientCommunicationsRepository _commsRepo;
    private readonly IStorageService _storageService;
    private readonly IUnitOfWork _uow;

    public DeleteStagedPatientAttachmentCommandHandler(
        IPatientRepository patientRepo,
        IPatientCommunicationsRepository commsRepo,
        IStorageService storageService,
        IUnitOfWork uow)
    {
        _patientRepo = patientRepo;
        _commsRepo = commsRepo;
        _storageService = storageService;
        _uow = uow;
    }

    public async Task<bool> Handle(DeleteStagedPatientAttachmentCommand request, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(request.ClerkUserId))
        {
            throw new UnauthorizedException("Authenticated Clerk user identity is required.");
        }

        var attachment = await _commsRepo.GetAttachmentByIdAsync(request.AttachmentId, ct);
        if (attachment == null)
        {
            throw new NotFoundException($"Attachment '{request.AttachmentId}' was not found.");
        }

        var ownerPatientId = attachment.PatientId ?? attachment.Message?.Conversation.PatientId;
        if (!ownerPatientId.HasValue || ownerPatientId.Value == Guid.Empty)
        {
            throw new ForbiddenException("Attachment ownership cannot be verified.");
        }

        var isOwned = await _patientRepo.IsOwnedByAsync(ownerPatientId.Value, request.ClerkUserId, ct);
        if (!isOwned)
        {
            var conversationPatientId = attachment.Message?.Conversation.PatientId;
            if (!conversationPatientId.HasValue || !await _patientRepo.IsOwnedByAsync(conversationPatientId.Value, request.ClerkUserId, ct))
            {
                throw new ForbiddenException("You do not have access to this attachment.");
            }
        }

        if (attachment.MessageId.HasValue)
        {
            throw new ConflictException("Attachments linked to a sent message cannot be deleted.");
        }

        if (!string.IsNullOrWhiteSpace(attachment.StorageKey))
        {
            try
            {
                await _storageService.DeleteAsync(attachment.StorageKey, ct);
            }
            catch (FileNotFoundException)
            {
                // Object already removed from storage; proceed with DB cleanup.
            }
        }

        _commsRepo.RemoveAttachment(attachment);
        await _uow.SaveChangesAsync(ct);

        return true;
    }
}
