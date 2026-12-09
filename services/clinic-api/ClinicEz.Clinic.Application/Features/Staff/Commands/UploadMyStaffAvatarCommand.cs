using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Staff.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Staff.Commands;

public sealed record UploadMyStaffAvatarCommand(
    Guid StaffId,
    string FileName,
    string ContentType,
    long FileSizeBytes,
    [property: JsonIgnore] byte[] FileBytes) : IRequest<StaffMemberDto>;

public sealed class UploadMyStaffAvatarCommandHandler : IRequestHandler<UploadMyStaffAvatarCommand, StaffMemberDto>
{
    private readonly IRepository<StaffMember> _staffRepository;
    private readonly IClinicStorageService _storageService;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicEncryptionService? _encryptionService;
    private readonly IRepository<AuditEntry>? _auditRepository;
    private readonly IStaffAccessInvalidator? _accessCache;
    private readonly IRepository<Room>? _roomRepository;
    private readonly IRepository<FacilitySettings>? _settingsRepository;
    private readonly IClinicDirectorySyncService? _directorySyncService;

    public UploadMyStaffAvatarCommandHandler(
        IRepository<StaffMember> staffRepository,
        IClinicStorageService storageService,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork,
        IClinicEncryptionService? encryptionService = null,
        IRepository<AuditEntry>? auditRepository = null,
        IStaffAccessInvalidator? accessCache = null,
        IRepository<Room>? roomRepository = null,
        IRepository<FacilitySettings>? settingsRepository = null,
        IClinicDirectorySyncService? directorySyncService = null)
    {
        _staffRepository = staffRepository;
        _storageService = storageService;
        _clinicContext = clinicContext;
        _unitOfWork = unitOfWork;
        _encryptionService = encryptionService;
        _auditRepository = auditRepository;
        _accessCache = accessCache;
        _roomRepository = roomRepository;
        _settingsRepository = settingsRepository;
        _directorySyncService = directorySyncService;
    }

    public async Task<StaffMemberDto> Handle(UploadMyStaffAvatarCommand request, CancellationToken ct)
    {
        if (request.FileSizeBytes > StaffAvatarUrlResolver.MaxAvatarSizeBytes)
        {
            throw new ValidationException("Avatar image exceeds the maximum allowed size of 2 MB.");
        }

        var validated = StaffAvatarUrlResolver.ValidateAvatarUpload(
            request.FileName,
            request.ContentType,
            request.FileBytes);

        var staff = await _staffRepository.Query(s => s.Id == request.StaffId && s.ClinicId == _clinicContext.ClinicId)
            .Include(s => s.ClinicRole)
            .FirstOrDefaultAsync(ct);

        if (staff == null)
        {
            throw new NotFoundException($"Staff member '{request.StaffId}' was not found in this clinic.");
        }

        var version = Guid.NewGuid().ToString("N")[..12];
        var rawKey = $"tenants/{staff.TenantId}/clinics/{staff.ClinicId:D}/staff-avatars/{staff.Id:D}/{version}.cez";

        var storedKey = await VerificationEvidenceHelper.StoreEncryptedEvidenceAsync(
            _storageService,
            _encryptionService,
            staff.TenantId,
            staff.ClinicId,
            rawKey,
            request.FileBytes,
            ct,
            validated.ContentType,
            validated.SafeFileName);

        var previousStorageKey = StaffAvatarUrlResolver.ExtractStorageKey(staff.AvatarUrl);

        staff.AvatarUrl = StaffAvatarUrlResolver.ToStoredAvatarKey(storedKey);
        staff.UpdatedAt = DateTime.UtcNow;
        staff.UpdatedBy = staff.Id.ToString();
        _staffRepository.Update(staff);

        if (_auditRepository != null)
        {
            await _auditRepository.AddAsync(DirectoryVerificationAuditHelper.CreateEntry(
                staff.TenantId,
                staff.ClinicId,
                ClinicAuditCategories.Security,
                ClinicAuditSeverities.Routine,
                "staff.avatar.updated",
                "StaffMember",
                staff.Id.ToString(),
                ClinicAuditOutcomes.Success,
                "Staff member updated their profile avatar.",
                _clinicContext.StaffId ?? staff.Id,
                _clinicContext.StaffName,
                _clinicContext.StaffRole,
                new
                {
                    StaffId = staff.Id,
                    ContentType = validated.ContentType,
                    FileSizeBytes = request.FileBytes.LongLength,
                    ReplacedPreviousAvatar = previousStorageKey is not null
                }),
                ct);
        }

        await _unitOfWork.SaveChangesAsync(ct);

        if (_directorySyncService != null &&
            _settingsRepository != null &&
            staff.IsActive &&
            !staff.IsDeleted &&
            staff.IsDirectoryOptIn &&
            (staff.Role == StaffRole.Doctor || staff.Role == StaffRole.Nurse) &&
            !string.IsNullOrWhiteSpace(staff.PrcLicenseNumber))
        {
            var settings = await _settingsRepository.Query()
                .FirstOrDefaultAsync(s => s.ClinicId == _clinicContext.ClinicId, ct);
            if (settings?.PlatformVerificationStatus == PlatformVerificationStatus.Verified &&
                settings.IsDirectoryPublished)
            {
                await _directorySyncService.EnqueueDirectoryUpdateAsync(settings, ct);
                await _unitOfWork.SaveChangesAsync(ct);
            }
        }

        if (!string.IsNullOrWhiteSpace(previousStorageKey) &&
            !string.Equals(previousStorageKey, storedKey, StringComparison.Ordinal))
        {
            await TryDeleteStoredAvatarAsync(previousStorageKey, ct);
        }

        _accessCache?.Invalidate(staff.Id);

        var roomIds = staff.GetAssignedRoomIds();
        var roomNames = new List<string>();
        if (_roomRepository != null && roomIds.Count > 0)
        {
            var targetIds = roomIds.ToHashSet();
            var rooms = await _roomRepository.Query(r => r.ClinicId == _clinicContext.ClinicId && targetIds.Contains(r.Id))
                .ToListAsync(ct);
            var roomMap = rooms.ToDictionary(r => r.Id, r => r.Name);
            roomNames = roomIds.Where(id => roomMap.ContainsKey(id)).Select(id => roomMap[id]).ToList();
        }

        return StaffMemberDto.FromEntity(staff, staff.ClinicRole?.Name, roomNames);
    }

    private async Task TryDeleteStoredAvatarAsync(string storageKey, CancellationToken ct)
    {
        try
        {
            await _storageService.DeleteEncryptedFileAsync(storageKey, ct);
        }
        catch
        {
            // Best-effort cleanup so storage errors never fail an already persisted avatar update.
        }

        try
        {
            await _storageService.DeleteEncryptedFileAsync(storageKey + VerificationEvidenceHelper.SidecarSuffix, ct);
        }
        catch
        {
            // Best-effort cleanup of optional encryption metadata sidecar.
        }
    }
}
