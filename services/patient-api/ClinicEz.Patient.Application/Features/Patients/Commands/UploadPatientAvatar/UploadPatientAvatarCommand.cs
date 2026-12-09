using System;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Application.Common.Helpers;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interfaces;
using MediatR;

namespace ClinicEz.Patient.Application.Features.Patients.Commands.UploadPatientAvatar;

public sealed record UploadPatientAvatarCommand(
    Guid PatientId,
    string FileName,
    string ContentType,
    long FileSizeBytes,
    [property: JsonIgnore] byte[] FileBytes) : IRequest<PatientSummaryDto>;

public sealed class UploadPatientAvatarCommandHandler : IRequestHandler<UploadPatientAvatarCommand, PatientSummaryDto>
{
    private readonly IPatientRepository _patientRepository;
    private readonly IPatientEncryptionService _encryptionService;
    private readonly IStorageService _storageService;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ICurrentUserService? _currentUserService;

    public UploadPatientAvatarCommandHandler(
        IPatientRepository patientRepository,
        IPatientEncryptionService encryptionService,
        IStorageService storageService,
        IUnitOfWork unitOfWork,
        ICurrentUserService? currentUserService = null)
    {
        _patientRepository = patientRepository;
        _encryptionService = encryptionService;
        _storageService = storageService;
        _unitOfWork = unitOfWork;
        _currentUserService = currentUserService;
    }

    public async Task<PatientSummaryDto> Handle(UploadPatientAvatarCommand request, CancellationToken cancellationToken)
    {
        if (request.FileSizeBytes > PatientAvatarUrlResolver.MaxAvatarSizeBytes)
        {
            throw new ValidationException("Avatar image exceeds the maximum allowed size of 2 MB.");
        }

        var validated = PatientAvatarUrlResolver.ValidateAvatarUpload(
            request.FileName,
            request.ContentType,
            request.FileBytes);

        var patient = await _patientRepository.GetByIdAsync(request.PatientId, cancellationToken)
            ?? throw new NotFoundException($"Patient '{request.PatientId}' was not found.");

        var encrypted = await _encryptionService.EncryptAsync(
            patient.Id,
            request.FileBytes,
            cancellationToken);

        var version = Guid.NewGuid().ToString("N")[..12];
        var storageKey = $"patients/{patient.Id:D}/avatar/{version}.cez";
        var storedKey = await _storageService.SaveEncryptedAsync(storageKey, encrypted.Ciphertext, cancellationToken);

        var previousStorageKey = string.Equals(patient.AvatarEncryptionAlgorithm, "AES-256-GCM", StringComparison.OrdinalIgnoreCase)
            ? patient.AvatarUrl
            : null;

        patient.AvatarUrl = storedKey;
        patient.AvatarContentType = validated.ContentType;
        patient.AvatarEncryptionAlgorithm = encrypted.EncryptionAlgorithm;
        patient.AvatarEncryptionKeyId = ExtractKeyIdOrDefault(encrypted.WrappedKeyJson);
        patient.AvatarEncryptionIvBase64 = encrypted.IvBase64;
        patient.AvatarEncryptionTagBase64 = encrypted.TagBase64;
        patient.AvatarEncryptedSizeBytes = encrypted.EncryptedSizeBytes;
        patient.AvatarEncryptedHash = encrypted.EncryptedHash;
        patient.AvatarWrappedKeyJson = encrypted.WrappedKeyJson;
        patient.UpdatedAt = DateTime.UtcNow;
        patient.UpdatedBy = _currentUserService?.UserId ?? patient.Id.ToString();

        _patientRepository.Update(patient);

        try
        {
            await _unitOfWork.SaveChangesAsync(cancellationToken);
        }
        catch
        {
            await TryDeleteObjectAsync(storedKey, CancellationToken.None);
            throw;
        }

        if (!string.IsNullOrWhiteSpace(previousStorageKey) &&
            !string.Equals(previousStorageKey, storedKey, StringComparison.Ordinal))
        {
            await TryDeleteObjectAsync(previousStorageKey, cancellationToken);
        }

        return PatientSummaryMapper.ToDto(patient);
    }

    private async Task TryDeleteObjectAsync(string storageKey, CancellationToken cancellationToken)
    {
        try
        {
            await _storageService.DeleteAsync(storageKey, cancellationToken);
        }
        catch
        {
            // Best-effort cleanup so storage errors never mask DB commit/failure handling.
        }
    }

    private static string ExtractKeyIdOrDefault(string wrappedKeyJson)
    {
        if (!string.IsNullOrWhiteSpace(wrappedKeyJson))
        {
            try
            {
                using var doc = JsonDocument.Parse(wrappedKeyJson);
                if (doc.RootElement.ValueKind == JsonValueKind.Object &&
                    doc.RootElement.TryGetProperty("Kid", out var kidProp) &&
                    kidProp.ValueKind == JsonValueKind.String)
                {
                    var kid = kidProp.GetString();
                    if (!string.IsNullOrWhiteSpace(kid))
                    {
                        return kid;
                    }
                }
            }
            catch
            {
                // Fall back to default PMK key identifier
            }
        }

        return "pmk-v1";
    }
}
