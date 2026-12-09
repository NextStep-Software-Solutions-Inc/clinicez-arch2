using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Application.Common.Helpers;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interfaces;
using MediatR;

namespace ClinicEz.Patient.Application.Features.Patients.Commands.DeletePatientAvatar;

public sealed record DeletePatientAvatarCommand(Guid PatientId) : IRequest<PatientSummaryDto>;

public sealed class DeletePatientAvatarCommandHandler : IRequestHandler<DeletePatientAvatarCommand, PatientSummaryDto>
{
    private readonly IPatientRepository _patientRepository;
    private readonly IStorageService _storageService;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ICurrentUserService? _currentUserService;

    public DeletePatientAvatarCommandHandler(
        IPatientRepository patientRepository,
        IStorageService storageService,
        IUnitOfWork unitOfWork,
        ICurrentUserService? currentUserService = null)
    {
        _patientRepository = patientRepository;
        _storageService = storageService;
        _unitOfWork = unitOfWork;
        _currentUserService = currentUserService;
    }

    public async Task<PatientSummaryDto> Handle(DeletePatientAvatarCommand request, CancellationToken cancellationToken)
    {
        var patient = await _patientRepository.GetByIdAsync(request.PatientId, cancellationToken)
            ?? throw new NotFoundException($"Patient '{request.PatientId}' was not found.");

        var previousStorageKey = string.Equals(patient.AvatarEncryptionAlgorithm, "AES-256-GCM", StringComparison.OrdinalIgnoreCase)
            ? patient.AvatarUrl
            : null;

        patient.AvatarUrl = null;
        patient.AvatarContentType = null;
        patient.AvatarEncryptionAlgorithm = null;
        patient.AvatarEncryptionKeyId = null;
        patient.AvatarEncryptionIvBase64 = null;
        patient.AvatarEncryptionTagBase64 = null;
        patient.AvatarEncryptedSizeBytes = null;
        patient.AvatarEncryptedHash = null;
        patient.AvatarWrappedKeyJson = null;
        patient.UpdatedAt = DateTime.UtcNow;
        patient.UpdatedBy = _currentUserService?.UserId ?? patient.Id.ToString();

        _patientRepository.Update(patient);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        if (!string.IsNullOrWhiteSpace(previousStorageKey))
        {
            try
            {
                await _storageService.DeleteAsync(previousStorageKey, cancellationToken);
            }
            catch
            {
                // Best-effort cleanup so storage errors never fail an already persisted avatar removal.
            }
        }

        return PatientSummaryMapper.ToDto(patient);
    }
}
