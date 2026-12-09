using System;
using System.Collections.Generic;
using System.Linq;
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

public sealed record DeleteMyStaffAvatarCommand(Guid StaffId) : IRequest<StaffMemberDto>;

public sealed class DeleteMyStaffAvatarCommandHandler : IRequestHandler<DeleteMyStaffAvatarCommand, StaffMemberDto>
{
    private readonly IRepository<StaffMember> _staffRepository;
    private readonly IClinicStorageService _storageService;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IRepository<AuditEntry>? _auditRepository;
    private readonly IStaffAccessInvalidator? _accessCache;
    private readonly IRepository<Room>? _roomRepository;
    private readonly IRepository<FacilitySettings>? _settingsRepository;
    private readonly IClinicDirectorySyncService? _directorySyncService;

    public DeleteMyStaffAvatarCommandHandler(
        IRepository<StaffMember> staffRepository,
        IClinicStorageService storageService,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork,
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
        _auditRepository = auditRepository;
        _accessCache = accessCache;
        _roomRepository = roomRepository;
        _settingsRepository = settingsRepository;
        _directorySyncService = directorySyncService;
    }

    public async Task<StaffMemberDto> Handle(DeleteMyStaffAvatarCommand request, CancellationToken ct)
    {
        var staff = await _staffRepository.Query(s => s.Id == request.StaffId && s.ClinicId == _clinicContext.ClinicId)
            .Include(s => s.ClinicRole)
            .FirstOrDefaultAsync(ct);

        if (staff == null)
        {
            throw new NotFoundException($"Staff member '{request.StaffId}' was not found in this clinic.");
        }

        var hadAvatar = !string.IsNullOrWhiteSpace(staff.AvatarUrl);
        var previousStorageKey = StaffAvatarUrlResolver.ExtractStorageKey(staff.AvatarUrl);

        staff.AvatarUrl = null;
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
                "staff.avatar.removed",
                "StaffMember",
                staff.Id.ToString(),
                ClinicAuditOutcomes.Success,
                "Staff member removed their profile avatar.",
                _clinicContext.StaffId ?? staff.Id,
                _clinicContext.StaffName,
                _clinicContext.StaffRole,
                new
                {
                    StaffId = staff.Id,
                    HadAvatar = hadAvatar,
                    HadStoredObject = previousStorageKey is not null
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

        if (!string.IsNullOrWhiteSpace(previousStorageKey))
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
            // Best-effort cleanup so storage errors never fail avatar removal.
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
