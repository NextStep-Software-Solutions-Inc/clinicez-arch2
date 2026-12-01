using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Patients.Queries;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Staff.Queries;

public sealed record DownloadStaffAvatarResult(
    byte[] FileBytes,
    string ContentType,
    string? ETag = null,
    string? ExternalRedirectUrl = null);

public sealed record DownloadStaffAvatarQuery(Guid StaffId) : IRequest<DownloadStaffAvatarResult?>;

public sealed class DownloadStaffAvatarQueryHandler : IRequestHandler<DownloadStaffAvatarQuery, DownloadStaffAvatarResult?>
{
    private readonly IRepository<StaffMember> _staffRepository;
    private readonly IClinicContext _clinicContext;
    private readonly IClinicStorageService _storageService;
    private readonly IClinicEncryptionService? _encryptionService;

    public DownloadStaffAvatarQueryHandler(
        IRepository<StaffMember> staffRepository,
        IClinicContext clinicContext,
        IClinicStorageService storageService,
        IClinicEncryptionService? encryptionService = null)
    {
        _staffRepository = staffRepository;
        _clinicContext = clinicContext;
        _storageService = storageService;
        _encryptionService = encryptionService;
    }

    public async Task<DownloadStaffAvatarResult?> Handle(DownloadStaffAvatarQuery request, CancellationToken ct)
    {
        var staff = await _staffRepository
            .Query(s => s.Id == request.StaffId &&
                        !s.IsDeleted &&
                        (_clinicContext.ClinicId == Guid.Empty || s.ClinicId == _clinicContext.ClinicId))
            .AsNoTracking()
            .FirstOrDefaultAsync(ct);

        if (staff == null || string.IsNullOrWhiteSpace(staff.AvatarUrl))
        {
            return null;
        }

        var objectKey = StaffAvatarUrlResolver.ExtractStorageKey(staff.AvatarUrl);
        if (objectKey is not null)
        {
            var tenantId = !string.IsNullOrWhiteSpace(staff.TenantId)
                ? staff.TenantId
                : (_clinicContext.TenantId ?? "default");
            var clinicId = staff.ClinicId != Guid.Empty ? staff.ClinicId : _clinicContext.ClinicId;

            var evidence = await VerificationEvidenceHelper.ReadDecryptedEvidenceAsync(
                _storageService,
                _encryptionService,
                tenantId,
                clinicId,
                objectKey,
                ct);

            if (evidence == null || evidence.Bytes.Length == 0)
            {
                return null;
            }

            var contentType = StaffAvatarUrlResolver.ResolveContentType(objectKey, evidence.Bytes, evidence.ContentType);
            var etag = StaffAvatarUrlResolver.ComputeETag(objectKey);

            return new DownloadStaffAvatarResult(
                evidence.Bytes,
                contentType,
                ETag: etag);
        }

        if (PatientAvatarUrlResolver.IsAllowedExternalAvatarUrl(staff.AvatarUrl))
        {
            return new DownloadStaffAvatarResult(
                Array.Empty<byte>(),
                "image/jpeg",
                ETag: null,
                ExternalRedirectUrl: staff.AvatarUrl.Trim());
        }

        return null;
    }
}
