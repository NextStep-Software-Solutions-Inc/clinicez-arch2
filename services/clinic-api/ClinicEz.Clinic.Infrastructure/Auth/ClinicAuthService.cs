using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Auth.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Context;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Auditing;
using ClinicEz.Shared.Licensing;
using ClinicEz.Shared.LocalAuth;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Configuration;

namespace ClinicEz.Clinic.Infrastructure.Auth;

public interface IClinicAuthService
{
    Task<AuthStatusDto> GetStatusAsync(string? workspace, CancellationToken ct = default);

    Task<AuthOutcome> LoginAsync(LoginRequest request, CancellationToken ct = default);

    Task<AuthOutcome> RefreshAsync(string? refreshToken, CancellationToken ct = default);

    Task<AuthOutcome> LockSessionAsync(string? refreshToken, CancellationToken ct = default);

    Task<AuthOutcome> UnlockWithPinAsync(string? refreshToken, string? pin, CancellationToken ct = default);

    Task<AuthOutcome> UnlockWithPasswordAsync(string? refreshToken, string? password, CancellationToken ct = default);

    Task<(AuthUserDto? User, AuthFailure Failure, string? Message)> SetQuickUnlockPinAsync(Guid staffId, SetQuickUnlockPinRequest request, CancellationToken ct = default);

    Task<(AuthUserDto? User, AuthFailure Failure, string? Message)> RemoveQuickUnlockPinAsync(Guid staffId, RemoveQuickUnlockPinRequest request, CancellationToken ct = default);

    Task LogoutAsync(string? refreshToken, CancellationToken ct = default);

    Task<AuthOutcome> BootstrapAsync(BootstrapRequest request, CancellationToken ct = default);

    Task<AuthOutcome> RecoverAdminAsync(RecoverAdminRequest request, CancellationToken ct = default);

    Task<AuthOutcome> ChangePasswordAsync(Guid staffId, ChangePasswordRequest request, string? deviceLabel, CancellationToken ct = default);

    /// <summary>Admin sets a temporary password. The staff member must change it at next login.</summary>
    Task<AuthOutcome> SetTemporaryPasswordAsync(Guid staffId, string? temporaryPassword, CancellationToken ct = default);

    Task<bool> RevokeSessionsAsync(Guid staffId, CancellationToken ct = default);

    Task<AuthUserDto?> GetCurrentUserAsync(Guid staffId, CancellationToken ct = default);

    Task<ClinicStaffInvitationDetailsDto?> GetInvitationDetailsAsync(string token, CancellationToken ct = default);

    Task<AuthOutcome> AcceptInvitationAsync(string token, string password, string? deviceLabel = null, CancellationToken ct = default);
}

/// <summary>
/// Facility-local authentication: verifies credentials against the clinic database and issues short-lived JWTs plus
/// rotating refresh tokens. Needs no internet, identity provider or cloud service, so a clinic keeps working on its LAN.
/// </summary>
public sealed class ClinicAuthService : IClinicAuthService
{
    private static readonly Guid LegacyDefaultClinicId = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private const int PinLength = 6;
    private const int MaxFailedPinAttempts = 5;

    // Pre-computed hash used to equalise timing for unknown accounts.
    private readonly string _dummyHash;

    private readonly ApplicationDbContext _db;
    private readonly IWorkspaceResolver _workspaces;
    private readonly IFacilityLicenseValidator _license;
    private readonly IFacilityTokenService _tokens;
    private readonly IFacilityPasswordHasher _hasher;
    private readonly IStaffAccessCache _accessCache;
    private readonly ILogger<ClinicAuthService> _logger;
    private readonly IAuditLogQueue? _auditQueue;
    private readonly IHttpContextAccessor? _httpContextAccessor;

    public ClinicAuthService(
        ApplicationDbContext db,
        IWorkspaceResolver workspaces,
        IFacilityLicenseValidator license,
        IFacilityTokenService tokens,
        IFacilityPasswordHasher hasher,
        IStaffAccessCache accessCache,
        ILogger<ClinicAuthService> logger,
        IAuditLogQueue? auditQueue = null,
        IHttpContextAccessor? httpContextAccessor = null)
    {
        _db = db;
        _workspaces = workspaces;
        _license = license;
        _tokens = tokens;
        _hasher = hasher;
        _accessCache = accessCache;
        _logger = logger;
        _auditQueue = auditQueue;
        _httpContextAccessor = httpContextAccessor;
        _dummyHash = _hasher.Hash("dummy-password-for-timing-only-1");
    }

    private FacilityJwtOptions Options => _tokens.Options;

    public async Task<AuthStatusDto> GetStatusAsync(string? workspace, CancellationToken ct = default)
    {
        var resolved = await _workspaces.ResolveAsync(workspace, ct);
        if (resolved is null) return new AuthStatusDto(false, "WorkspaceNotFound", false, null);

        var validation = _license.Validate(resolved.Settings.LicenseToken, resolved.ClinicId, resolved.TenantId);
        var status = validation.IsMissing ? "ActivationRequired"
            : validation.IsTampered ? "Tampered"
            : validation.IsExpired ? "Expired"
            : "Active";

        var hasCredentials = await _db.StaffMembers.IgnoreQueryFilters()
            .AnyAsync(s => s.ClinicId == resolved.ClinicId && !s.IsDeleted && s.PasswordHash != null, ct);

        return new AuthStatusDto(
            true,
            status,
            status != "ActivationRequired" && status != "Tampered" && !hasCredentials,
            resolved.Settings.ClinicName);
    }

    public async Task<AuthOutcome> LoginAsync(LoginRequest request, CancellationToken ct = default)
    {
        var email = NormalizeEmail(request.Email);
        var maskedEmail = email is not null ? AuditRedactionEngine.MaskEmail(email) : null;
        if (email is null || string.IsNullOrEmpty(request.Password))
        {
            EnqueueAuthAudit("auth.login.failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffMember", null, "tenant_default", Guid.Empty, null, maskedEmail ?? "Unknown", "Unknown",
                "Failed login attempt: invalid email or empty password.",
                new { Workspace = request.Workspace, EmailMasked = maskedEmail, FailureCode = "INVALID_CREDENTIALS" });
            return AuthOutcome.Fail(AuthFailure.InvalidCredentials, "Invalid email or password.");
        }

        var resolved = await _workspaces.ResolveAsync(request.Workspace, ct);
        if (resolved is null)
        {
            EnqueueAuthAudit("auth.login.failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffMember", null, "tenant_default", Guid.Empty, null, maskedEmail!, "Unknown",
                $"Failed login attempt for '{maskedEmail}': workspace '{request.Workspace}' not found.",
                new { Workspace = request.Workspace, EmailMasked = maskedEmail, FailureCode = "WORKSPACE_NOT_FOUND" });
            return AuthOutcome.Fail(AuthFailure.WorkspaceNotFound, "Workspace was not found or is not activated.");
        }

        var gate = CheckLicense(resolved);
        if (gate is not null)
        {
            EnqueueAuthAudit("auth.login.failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffMember", null, resolved.TenantId, resolved.ClinicId, null, maskedEmail!, "Unknown",
                $"Blocked login attempt for '{maskedEmail}': {gate.Message}",
                new { Workspace = request.Workspace, EmailMasked = maskedEmail, FailureCode = gate.Failure.ToString() });
            return gate;
        }

        var matches = await _db.StaffMembers.IgnoreQueryFilters()
            .Include(s => s.ClinicRole)
            .Where(s => s.ClinicId == resolved.ClinicId && !s.IsDeleted && s.Email != null && s.Email.ToLower() == email)
            .Take(2)
            .ToListAsync(ct);

        var staff = matches.Count == 1 ? matches[0] : null;
        if (staff is null || string.IsNullOrEmpty(staff.PasswordHash) || !staff.IsActive)
        {
            _hasher.Verify(_dummyHash, request.Password);
            EnqueueAuthAudit("auth.login.failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffMember", staff?.Id.ToString("D"), resolved.TenantId, resolved.ClinicId, staff?.Id,
                staff != null ? $"{staff.FirstName} {staff.LastName}".Trim() : maskedEmail!,
                staff?.Role.ToString() ?? "Unknown",
                $"Failed login attempt for '{maskedEmail}' (unknown or inactive account).",
                new { Workspace = request.Workspace, EmailMasked = maskedEmail, FailureCode = "INVALID_CREDENTIALS" });
            return AuthOutcome.Fail(AuthFailure.InvalidCredentials, "Invalid email or password.");
        }

        var staffName = $"{staff.FirstName} {staff.LastName}".Trim();
        var staffRole = staff.ClinicRole?.Name ?? staff.Role.ToString();
        var now = DateTime.UtcNow;
        if (staff.LockoutEnd is { } lockoutEnd && lockoutEnd > now)
        {
            EnqueueAuthAudit("auth.account.locked", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                "StaffMember", staff.Id.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                $"Rejected login for locked account '{maskedEmail}' until {lockoutEnd:O}.",
                new { EmailMasked = maskedEmail, LockoutUntilUtc = lockoutEnd, FailureCode = "ACCOUNT_LOCKED" });
            return AuthOutcome.Fail(AuthFailure.AccountLocked, "Account is temporarily locked. Try again later.");
        }

        if (!_hasher.Verify(staff.PasswordHash, request.Password))
        {
            staff.FailedLoginCount++;
            var lockedOutNow = false;
            if (staff.FailedLoginCount >= Options.MaxFailedLoginAttempts)
            {
                staff.LockoutEnd = now.AddMinutes(Options.LockoutMinutes);
                staff.FailedLoginCount = 0;
                lockedOutNow = true;
                _logger.LogWarning("[Auth] Staff {StaffId} locked out after repeated failed logins.", staff.Id);
            }
            await _db.SaveChangesAsync(ct);

            EnqueueAuthAudit(
                lockedOutNow ? "auth.account.locked" : "auth.login.failed",
                lockedOutNow ? ClinicAuditSeverities.Emergency : ClinicAuditSeverities.Urgent,
                ClinicAuditOutcomes.Failure,
                "StaffMember", staff.Id.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                lockedOutNow
                    ? $"Account '{maskedEmail}' locked after reaching maximum failed login attempts."
                    : $"Failed password attempt ({staff.FailedLoginCount}/{Options.MaxFailedLoginAttempts}) for '{maskedEmail}'.",
                new
                {
                    EmailMasked = maskedEmail,
                    FailedLoginCount = staff.FailedLoginCount,
                    LockoutUntilUtc = staff.LockoutEnd,
                    FailureCode = lockedOutNow ? "ACCOUNT_LOCKED" : "INVALID_CREDENTIALS"
                });
            return AuthOutcome.Fail(AuthFailure.InvalidCredentials, "Invalid email or password.");
        }

        staff.FailedLoginCount = 0;
        staff.LockoutEnd = null;
        staff.LastLoginAt = now;

        var tokens = await IssueTokensAsync(staff, resolved, Guid.NewGuid(), request.DeviceLabel, ct);
        EnqueueAuthAudit("auth.login.succeeded", ClinicAuditSeverities.Routine, ClinicAuditOutcomes.Success,
            "StaffMember", staff.Id.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
            $"Staff member '{staffName}' signed in successfully.",
            new { EmailMasked = maskedEmail, DeviceLabel = Truncate(request.DeviceLabel, 150), MustChangePassword = staff.MustChangePassword });
        return AuthOutcome.Success(tokens);
    }

    public async Task<AuthOutcome> RefreshAsync(string? refreshToken, CancellationToken ct = default)
    {
        var (context, error) = await ValidateRefreshTokenAsync(refreshToken, ct);
        if (error is not null)
        {
            EnqueueAuthAudit("auth.token.refresh_failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffSession", null, "tenant_default", Guid.Empty, null, "Anonymous", "Unknown",
                $"Session refresh failed: {error.Message}",
                new { FailureCode = error.Failure.ToString() });
            return error;
        }

        var (stored, staff, resolved, now) = context!;
        var staffName = $"{staff.FirstName} {staff.LastName}".Trim();
        var staffRole = staff.ClinicRole?.Name ?? staff.Role.ToString();
        if (stored.LockedAtUtc is { } lockedAt)
        {
            var lockExpiresAt = GetLockExpiryUtc(lockedAt, resolved.Settings);
            if (now >= lockExpiresAt)
            {
                await RevokeFamilyAsync(stored.FamilyId, now, ct);
                EnqueueAuthAudit("auth.token.refresh_failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                    "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                    "Locked session expired during refresh; session family revoked.",
                    new { FamilyId = stored.FamilyId, FailureCode = "SESSION_EXPIRED" });
                return AuthOutcome.Fail(AuthFailure.InvalidToken, "Your locked session has expired. Please sign in again.");
            }
            return AuthOutcome.Locked(BuildLockedSession(staff, resolved.Settings, lockedAt, lockExpiresAt));
        }

        var issued = await IssueTokensAsync(staff, resolved, stored.FamilyId, stored.DeviceLabel, ct, replacing: stored);
        EnqueueAuthAudit("auth.token.refreshed", ClinicAuditSeverities.Routine, ClinicAuditOutcomes.Success,
            "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
            $"Rotated refresh token for '{staffName}'.",
            new { FamilyId = stored.FamilyId, DeviceLabel = stored.DeviceLabel });
        return AuthOutcome.Success(issued);
    }

    public async Task<AuthOutcome> LockSessionAsync(string? refreshToken, CancellationToken ct = default)
    {
        var (context, error) = await ValidateRefreshTokenAsync(refreshToken, ct);
        if (error is not null)
        {
            EnqueueAuthAudit("auth.session.lock_failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffSession", null, "tenant_default", Guid.Empty, null, "Anonymous", "Unknown",
                $"Workstation lock failed: {error.Message}",
                new { FailureCode = error.Failure.ToString() });
            return error;
        }

        var (stored, staff, resolved, now) = context!;
        var staffName = $"{staff.FirstName} {staff.LastName}".Trim();
        var staffRole = staff.ClinicRole?.Name ?? staff.Role.ToString();
        if (stored.LockedAtUtc is null)
        {
            stored.LockedAtUtc = now;
            await _db.SaveChangesAsync(ct);
        }

        var lockedAt = stored.LockedAtUtc.Value;
        var lockExpiresAt = GetLockExpiryUtc(lockedAt, resolved.Settings);
        if (now >= lockExpiresAt)
        {
            await RevokeFamilyAsync(stored.FamilyId, now, ct);
            EnqueueAuthAudit("auth.session.lock_failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                "Locked session expired during lock operation.",
                new { FamilyId = stored.FamilyId, FailureCode = "SESSION_EXPIRED" });
            return AuthOutcome.Fail(AuthFailure.InvalidToken, "Your locked session has expired. Please sign in again.");
        }

        EnqueueAuthAudit("auth.session.locked", ClinicAuditSeverities.Routine, ClinicAuditOutcomes.Success,
            "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
            $"Workstation locked by '{staffName}'.",
            new { FamilyId = stored.FamilyId, LockedAtUtc = lockedAt, LockExpiresAtUtc = lockExpiresAt });
        return AuthOutcome.Locked(BuildLockedSession(staff, resolved.Settings, lockedAt, lockExpiresAt));
    }

    public async Task<AuthOutcome> UnlockWithPinAsync(string? refreshToken, string? pin, CancellationToken ct = default)
    {
        var (context, error) = await ValidateRefreshTokenAsync(refreshToken, ct);
        if (error is not null)
        {
            EnqueueAuthAudit("auth.pin.failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffSession", null, "tenant_default", Guid.Empty, null, "Anonymous", "Unknown",
                $"Quick-unlock PIN failed: {error.Message}",
                new { FailureCode = error.Failure.ToString() });
            return error;
        }

        var (stored, staff, resolved, now) = context!;
        var staffName = $"{staff.FirstName} {staff.LastName}".Trim();
        var staffRole = staff.ClinicRole?.Name ?? staff.Role.ToString();

        if (!resolved.Settings.AllowStaffPinUnlock)
        {
            EnqueueAuthAudit("auth.pin.failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                "Quick-unlock PIN attempt rejected: feature disabled by clinic policy.",
                new { FamilyId = stored.FamilyId, FailureCode = "PIN_UNLOCK_DISABLED" });
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "Quick-unlock PIN is disabled by your clinic administrator. Use your password.");
        }

        if (string.IsNullOrEmpty(staff.QuickUnlockPinHash))
        {
            EnqueueAuthAudit("auth.pin.failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                "Quick-unlock PIN attempt rejected: no PIN configured.",
                new { FamilyId = stored.FamilyId, FailureCode = "PIN_NOT_SET" });
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "No quick-unlock PIN is set for this account. Use your password.");
        }

        var lockAnchor = stored.LockedAtUtc ?? stored.CreatedAt;
        if (now >= GetLockExpiryUtc(lockAnchor, resolved.Settings))
        {
            await RevokeFamilyAsync(stored.FamilyId, now, ct);
            EnqueueAuthAudit("auth.pin.failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                "Quick-unlock PIN attempt rejected: locked session expired.",
                new { FamilyId = stored.FamilyId, FailureCode = "SESSION_EXPIRED" });
            return AuthOutcome.Fail(AuthFailure.InvalidToken, "Your locked session has expired. Please sign in again.");
        }

        var trimmedPin = pin?.Trim() ?? string.Empty;
        if (trimmedPin.Length != PinLength || !trimmedPin.All(char.IsAsciiDigit) || !_hasher.Verify(staff.QuickUnlockPinHash, trimmedPin))
        {
            staff.FailedPinAttempts++;
            if (staff.FailedPinAttempts >= MaxFailedPinAttempts)
            {
                staff.FailedPinAttempts = 0;
                await RevokeFamilyAsync(stored.FamilyId, now, ct);
                _logger.LogWarning("[Auth] Refresh family revoked for staff {StaffId} after {Attempts} failed PIN attempts.", staff.Id, MaxFailedPinAttempts);
                EnqueueAuthAudit("auth.pin.failed", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                    "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                    $"Revoked session family for '{staffName}' after {MaxFailedPinAttempts} failed quick-unlock PIN attempts.",
                    new { FamilyId = stored.FamilyId, MaxAttemptsReached = true, FailureCode = "PIN_MAX_ATTEMPTS" });
                return AuthOutcome.Fail(AuthFailure.InvalidToken, "Too many incorrect PIN attempts. Sign in with your password.");
            }
            await _db.SaveChangesAsync(ct);
            var remaining = MaxFailedPinAttempts - staff.FailedPinAttempts;
            EnqueueAuthAudit("auth.pin.failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                $"Incorrect quick-unlock PIN for '{staffName}' ({remaining} attempt(s) remaining).",
                new { FamilyId = stored.FamilyId, RemainingAttempts = remaining, FailureCode = "INVALID_PIN" });
            return AuthOutcome.Fail(AuthFailure.InvalidCredentials, $"Incorrect PIN. {remaining} attempt{(remaining == 1 ? "" : "s")} left.");
        }

        staff.FailedPinAttempts = 0;
        staff.FailedLoginCount = 0;
        staff.LockoutEnd = null;
        staff.LastLoginAt = now;

        var issued = await IssueTokensAsync(staff, resolved, stored.FamilyId, stored.DeviceLabel, ct, replacing: stored);
        EnqueueAuthAudit("auth.pin.verified", ClinicAuditSeverities.Routine, ClinicAuditOutcomes.Success,
            "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
            $"Workstation unlocked via quick-unlock PIN for '{staffName}'.",
            new { FamilyId = stored.FamilyId, DeviceLabel = stored.DeviceLabel });
        return AuthOutcome.Success(issued);
    }

    public async Task<AuthOutcome> UnlockWithPasswordAsync(string? refreshToken, string? password, CancellationToken ct = default)
    {
        var (context, error) = await ValidateRefreshTokenAsync(refreshToken, ct);
        if (error is not null)
        {
            EnqueueAuthAudit("auth.session.unlock_failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffSession", null, "tenant_default", Guid.Empty, null, "Anonymous", "Unknown",
                $"Password unlock failed: {error.Message}",
                new { FailureCode = error.Failure.ToString() });
            return error;
        }

        var (stored, staff, resolved, now) = context!;
        var staffName = $"{staff.FirstName} {staff.LastName}".Trim();
        var staffRole = staff.ClinicRole?.Name ?? staff.Role.ToString();
        if (string.IsNullOrEmpty(staff.PasswordHash) || string.IsNullOrEmpty(password))
        {
            EnqueueAuthAudit("auth.session.unlock_failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                "Password unlock rejected: empty password.",
                new { FamilyId = stored.FamilyId, FailureCode = "EMPTY_PASSWORD" });
            return AuthOutcome.Fail(AuthFailure.InvalidCredentials, "Enter your password.");
        }

        if (staff.LockoutEnd is { } lockoutEnd && lockoutEnd > now)
        {
            EnqueueAuthAudit("auth.account.locked", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                $"Rejected password unlock for locked account '{staffName}'.",
                new { FamilyId = stored.FamilyId, LockoutUntilUtc = lockoutEnd, FailureCode = "ACCOUNT_LOCKED" });
            return AuthOutcome.Fail(AuthFailure.AccountLocked, "Account is temporarily locked. Try again later.");
        }

        if (!_hasher.Verify(staff.PasswordHash, password))
        {
            staff.FailedLoginCount++;
            if (staff.FailedLoginCount >= Options.MaxFailedLoginAttempts)
            {
                staff.LockoutEnd = now.AddMinutes(Options.LockoutMinutes);
                staff.FailedLoginCount = 0;
                await RevokeFamilyAsync(stored.FamilyId, now, ct);
                _logger.LogWarning("[Auth] Staff {StaffId} locked out after repeated failed unlock attempts.", staff.Id);
                EnqueueAuthAudit("auth.account.locked", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                    "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                    $"Account '{staffName}' locked and session revoked after repeated failed password unlock attempts.",
                    new { FamilyId = stored.FamilyId, LockoutUntilUtc = staff.LockoutEnd, FailureCode = "ACCOUNT_LOCKED" });
                return AuthOutcome.Fail(AuthFailure.InvalidToken, "Too many incorrect password attempts. Please sign in again later.");
            }
            await _db.SaveChangesAsync(ct);
            EnqueueAuthAudit("auth.session.unlock_failed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                $"Incorrect password during workstation unlock for '{staffName}'.",
                new { FamilyId = stored.FamilyId, FailedLoginCount = staff.FailedLoginCount, FailureCode = "INVALID_CREDENTIALS" });
            return AuthOutcome.Fail(AuthFailure.InvalidCredentials, "Incorrect password.");
        }

        staff.FailedLoginCount = 0;
        staff.FailedPinAttempts = 0;
        staff.LockoutEnd = null;
        staff.LastLoginAt = now;

        var issued = await IssueTokensAsync(staff, resolved, stored.FamilyId, stored.DeviceLabel, ct, replacing: stored);
        EnqueueAuthAudit("auth.session.unlocked", ClinicAuditSeverities.Routine, ClinicAuditOutcomes.Success,
            "StaffSession", stored.FamilyId.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
            $"Workstation unlocked with password for '{staffName}'.",
            new { FamilyId = stored.FamilyId, DeviceLabel = stored.DeviceLabel });
        return AuthOutcome.Success(issued);
    }

    public async Task<(AuthUserDto? User, AuthFailure Failure, string? Message)> SetQuickUnlockPinAsync(
        Guid staffId,
        SetQuickUnlockPinRequest request,
        CancellationToken ct = default)
    {
        var staff = await _db.StaffMembers.IgnoreQueryFilters()
            .Include(s => s.ClinicRole)
            .FirstOrDefaultAsync(s => s.Id == staffId && !s.IsDeleted && s.IsActive, ct);
        if (staff is null || string.IsNullOrEmpty(staff.PasswordHash))
        {
            EnqueueAuthAudit("auth.pin.configured", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffMember", staffId.ToString("D"), "tenant_default", Guid.Empty, staffId, $"Staff:{staffId:N}", "Staff",
                "Failed to configure quick-unlock PIN: account not found.",
                new { FailureCode = "NOT_FOUND" });
            return (null, AuthFailure.NotFound, "Account not found.");
        }

        var staffName = $"{staff.FirstName} {staff.LastName}".Trim();
        var staffRole = staff.ClinicRole?.Name ?? staff.Role.ToString();

        if (string.IsNullOrEmpty(request.CurrentPassword) || !_hasher.Verify(staff.PasswordHash, request.CurrentPassword))
        {
            EnqueueAuthAudit("auth.pin.configured", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffMember", staff.Id.ToString("D"), staff.TenantId, staff.ClinicId, staff.Id, staffName, staffRole,
                $"Failed to configure quick-unlock PIN for '{staffName}': incorrect current password.",
                new { FailureCode = "INVALID_CREDENTIALS" });
            return (null, AuthFailure.InvalidCredentials, "Current password is incorrect.");
        }

        var resolved = await ResolveByClinicAsync(staff.ClinicId, ct);
        if (resolved is null)
            return (null, AuthFailure.WorkspaceNotFound, "Workspace was not found or is not activated.");

        if (!resolved.Settings.AllowStaffPinUnlock)
        {
            EnqueueAuthAudit("auth.pin.configured", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffMember", staff.Id.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                $"Failed to configure quick-unlock PIN for '{staffName}': disabled by clinic policy.",
                new { FailureCode = "PIN_UNLOCK_DISABLED" });
            return (null, AuthFailure.InvalidRequest, "Quick-unlock PIN is disabled by your clinic administrator.");
        }

        var pin = request.Pin?.Trim() ?? string.Empty;
        if (IsWeakOrInvalidPin(pin))
        {
            EnqueueAuthAudit("auth.pin.configured", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffMember", staff.Id.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
                $"Rejected weak quick-unlock PIN configuration for '{staffName}'.",
                new { FailureCode = "WEAK_PIN" });
            return (null, AuthFailure.WeakPassword, $"Choose a {PinLength}-digit PIN that is not a simple sequence or repeated digit.");
        }

        staff.QuickUnlockPinHash = _hasher.Hash(pin);
        staff.QuickUnlockPinSetAtUtc = DateTime.UtcNow;
        staff.FailedPinAttempts = 0;
        await _db.SaveChangesAsync(ct);

        EnqueueAuthAudit("auth.pin.configured", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Success,
            "StaffMember", staff.Id.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
            $"Staff member '{staffName}' configured quick-unlock PIN.",
            new { SetAtUtc = staff.QuickUnlockPinSetAtUtc });
        return (ToUser(staff, resolved.Settings), AuthFailure.None, null);
    }

    public async Task<(AuthUserDto? User, AuthFailure Failure, string? Message)> RemoveQuickUnlockPinAsync(
        Guid staffId,
        RemoveQuickUnlockPinRequest request,
        CancellationToken ct = default)
    {
        var staff = await _db.StaffMembers.IgnoreQueryFilters()
            .Include(s => s.ClinicRole)
            .FirstOrDefaultAsync(s => s.Id == staffId && !s.IsDeleted && s.IsActive, ct);
        if (staff is null || string.IsNullOrEmpty(staff.PasswordHash))
            return (null, AuthFailure.NotFound, "Account not found.");

        var staffName = $"{staff.FirstName} {staff.LastName}".Trim();
        var staffRole = staff.ClinicRole?.Name ?? staff.Role.ToString();

        if (string.IsNullOrEmpty(request.CurrentPassword) || !_hasher.Verify(staff.PasswordHash, request.CurrentPassword))
        {
            EnqueueAuthAudit("auth.pin.removed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffMember", staff.Id.ToString("D"), staff.TenantId, staff.ClinicId, staff.Id, staffName, staffRole,
                $"Failed to remove quick-unlock PIN for '{staffName}': incorrect current password.",
                new { FailureCode = "INVALID_CREDENTIALS" });
            return (null, AuthFailure.InvalidCredentials, "Current password is incorrect.");
        }

        var resolved = await ResolveByClinicAsync(staff.ClinicId, ct);
        if (resolved is null)
            return (null, AuthFailure.WorkspaceNotFound, "Workspace was not found or is not activated.");

        staff.QuickUnlockPinHash = null;
        staff.QuickUnlockPinSetAtUtc = null;
        staff.FailedPinAttempts = 0;
        await _db.SaveChangesAsync(ct);

        EnqueueAuthAudit("auth.pin.removed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Success,
            "StaffMember", staff.Id.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
            $"Staff member '{staffName}' removed quick-unlock PIN.",
            new { Removed = true });
        return (ToUser(staff, resolved.Settings), AuthFailure.None, null);
    }

    private sealed record ValidatedRefreshContext(RefreshToken Stored, StaffMember Staff, ResolvedWorkspace Resolved, DateTime NowUtc);

    private async Task<(ValidatedRefreshContext? Context, AuthOutcome? Error)> ValidateRefreshTokenAsync(string? refreshToken, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(refreshToken))
            return (null, AuthOutcome.Fail(AuthFailure.InvalidToken, "Invalid refresh token."));

        var hash = _tokens.HashRefreshToken(refreshToken.Trim());
        var stored = await _db.RefreshTokens.IgnoreQueryFilters().FirstOrDefaultAsync(t => t.TokenHash == hash, ct);
        if (stored is null)
            return (null, AuthOutcome.Fail(AuthFailure.InvalidToken, "Invalid refresh token."));

        var now = DateTime.UtcNow;
        if (stored.RevokedAt is not null)
        {
            // A rotated/revoked token was presented again: assume theft and revoke the whole family.
            await RevokeFamilyAsync(stored.FamilyId, now, ct);
            _logger.LogWarning("[Auth] Refresh token reuse detected for staff {StaffId}; family revoked.", stored.StaffMemberId);
            return (null, AuthOutcome.Fail(AuthFailure.InvalidToken, "Invalid refresh token."));
        }

        if (stored.ExpiresAt <= now)
            return (null, AuthOutcome.Fail(AuthFailure.InvalidToken, "Refresh token expired."));

        var staff = await _db.StaffMembers.IgnoreQueryFilters()
            .Include(s => s.ClinicRole)
            .FirstOrDefaultAsync(s => s.Id == stored.StaffMemberId && !s.IsDeleted, ct);
        if (staff is null || !staff.IsActive)
            return (null, AuthOutcome.Fail(AuthFailure.InvalidToken, "Invalid refresh token."));

        var resolved = await ResolveByClinicAsync(staff.ClinicId, ct);
        if (resolved is null)
            return (null, AuthOutcome.Fail(AuthFailure.WorkspaceNotFound, "Workspace was not found or is not activated."));

        var gate = CheckLicense(resolved);
        if (gate is not null) return (null, gate);

        return (new ValidatedRefreshContext(stored, staff, resolved, now), null);
    }

    private static DateTime GetLockExpiryUtc(DateTime lockedAtUtc, FacilitySettings settings) =>
        lockedAtUtc.AddHours(Math.Clamp(settings.MaxLockedSessionHours, 1, 24));

    private static LockedSessionDto BuildLockedSession(StaffMember staff, FacilitySettings settings, DateTime lockedAtUtc, DateTime lockExpiresAtUtc) => new(
        staff.Id,
        $"{staff.FirstName} {staff.LastName}".Trim(),
        staff.Email,
        staff.Role.ToString(),
        staff.ClinicRole?.Name,
        settings.ClinicName,
        !string.IsNullOrEmpty(staff.QuickUnlockPinHash),
        settings.AllowStaffPinUnlock,
        lockedAtUtc,
        lockExpiresAtUtc);

    private static bool IsWeakOrInvalidPin(string pin)
    {
        if (pin.Length != PinLength || !pin.All(char.IsAsciiDigit)) return true;
        if (pin.All(c => c == pin[0])) return true;
        var ascending = true;
        var descending = true;
        for (var i = 1; i < pin.Length; i++)
        {
            if (pin[i] != pin[i - 1] + 1) ascending = false;
            if (pin[i] != pin[i - 1] - 1) descending = false;
        }
        return ascending || descending;
    }

    public async Task LogoutAsync(string? refreshToken, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(refreshToken)) return;
        var hash = _tokens.HashRefreshToken(refreshToken.Trim());
        var stored = await _db.RefreshTokens.IgnoreQueryFilters().FirstOrDefaultAsync(t => t.TokenHash == hash, ct);
        if (stored is null) return;

        var staff = await _db.StaffMembers.IgnoreQueryFilters().AsNoTracking()
            .Include(s => s.ClinicRole)
            .FirstOrDefaultAsync(s => s.Id == stored.StaffMemberId, ct);

        await RevokeFamilyAsync(stored.FamilyId, DateTime.UtcNow, ct);

        var staffName = staff != null ? $"{staff.FirstName} {staff.LastName}".Trim() : $"Staff:{stored.StaffMemberId:N}";
        var staffRole = staff?.ClinicRole?.Name ?? staff?.Role.ToString() ?? "Staff";
        EnqueueAuthAudit("auth.logout", ClinicAuditSeverities.Routine, ClinicAuditOutcomes.Success,
            "StaffSession", stored.FamilyId.ToString("D"), stored.TenantId, stored.ClinicId, stored.StaffMemberId, staffName, staffRole,
            $"Staff member '{staffName}' signed out.",
            new { FamilyId = stored.FamilyId, DeviceLabel = stored.DeviceLabel });
    }

    public async Task<AuthOutcome> BootstrapAsync(BootstrapRequest request, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(request.LicenseToken))
        {
            EnqueueAuthAudit("security.admin.bootstrapped", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                "StaffMember", null, "tenant_default", Guid.Empty, null, "Bootstrap", "System",
                "Facility admin bootstrap rejected: license key missing.",
                new { Workspace = request.Workspace, FailureCode = "INVALID_REQUEST" });
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "License key is required.");
        }

        var problems = _hasher.ValidateStrength(request.Password, Options.MinPasswordLength);
        if (problems.Count > 0)
        {
            EnqueueAuthAudit("security.admin.bootstrapped", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                "StaffMember", null, "tenant_default", Guid.Empty, null, "Bootstrap", "System",
                "Facility admin bootstrap rejected: weak password.",
                new { Workspace = request.Workspace, FailureCode = "WEAK_PASSWORD" });
            return AuthOutcome.Fail(AuthFailure.WeakPassword, problems[0], problems);
        }

        var presented = request.LicenseToken.Trim();

        // 1. Possession of a valid, untampered facility license token proves ownership (verified offline).
        var validation = _license.Validate(presented, Guid.Empty, null);
        if (validation.IsMissing || validation.IsTampered || validation.IsExpired)
        {
            var code = validation.IsMissing ? AuthFailure.ActivationRequired
                : validation.IsTampered ? AuthFailure.LicenseTampered
                : AuthFailure.ActivationRequired;
            var msg = validation.IsMissing ? "Facility activation required."
                : validation.IsTampered ? "The facility license failed verification."
                : "The facility license has expired.";
            EnqueueAuthAudit("security.admin.bootstrapped", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                "StaffMember", null, "tenant_default", Guid.Empty, null, "Bootstrap", "System",
                $"Facility admin bootstrap rejected: {msg}",
                new { Workspace = request.Workspace, FailureCode = code.ToString() });
            return AuthOutcome.Fail(code, msg);
        }

        var payload = validation.Payload;
        var tokenClinicId = payload?.FacilityId ?? Guid.Empty;

        // 2. Resolve the target facility: prefer direct binding to the token's FacilityId, fallback to workspace hint.
        ResolvedWorkspace? resolved = null;
        if (tokenClinicId != Guid.Empty)
        {
            resolved = await ResolveByClinicAsync(tokenClinicId, ct);
        }

        if (resolved is null)
        {
            resolved = await _workspaces.ResolveAsync(request.Workspace, ct);
        }

        if (resolved is null)
        {
            EnqueueAuthAudit("security.admin.bootstrapped", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                "StaffMember", null, payload?.TenantId ?? "tenant_default", tokenClinicId, null, "Bootstrap", "System",
                "Facility admin bootstrap rejected: workspace not found.",
                new { Workspace = request.Workspace, FailureCode = "WORKSPACE_NOT_FOUND" });
            return AuthOutcome.Fail(AuthFailure.WorkspaceNotFound, "Workspace was not found. Activate the facility license first.");
        }

        // 4. Verify facility/tenant binding
        var isDummyPlaceholder = resolved.ClinicId == Guid.Empty ||
                                 resolved.ClinicId == LegacyDefaultClinicId ||
                                 string.Equals(resolved.TenantId, "tenant_default", StringComparison.OrdinalIgnoreCase);

        var expectedClinicId = isDummyPlaceholder ? Guid.Empty : resolved.ClinicId;
        var expectedTenantId = isDummyPlaceholder ? null : resolved.TenantId;

        var facilityValidation = _license.Validate(presented, expectedClinicId, expectedTenantId);
        if (!facilityValidation.IsValid)
        {
            var installed = resolved.Settings.LicenseToken ?? string.Empty;
            if (!FixedTimeEquals(presented, installed))
            {
                EnqueueAuthAudit("security.admin.bootstrapped", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                    "StaffMember", null, resolved.TenantId, resolved.ClinicId, null, "Bootstrap", "System",
                    "Facility admin bootstrap rejected: license key does not match facility.",
                    new { Workspace = request.Workspace, FailureCode = "LICENSE_FACILITY_MISMATCH" });
                return AuthOutcome.Fail(AuthFailure.InvalidCredentials, "The license key does not match this facility.");
            }
        }

        // 5. Ensure settings has the validated license token stored and facility IDs synchronized
        var dbSettings = await _db.Settings.IgnoreQueryFilters()
            .FirstOrDefaultAsync(s => s.ClinicId == resolved.ClinicId && !s.IsDeleted, ct);
        if (dbSettings != null)
        {
            bool modified = false;
            if (dbSettings.LicenseToken != presented)
            {
                dbSettings.LicenseToken = presented;
                modified = true;
            }
            if (tokenClinicId != Guid.Empty && dbSettings.ClinicId != tokenClinicId)
            {
                dbSettings.ClinicId = tokenClinicId;
                modified = true;
            }
            if (!string.IsNullOrWhiteSpace(payload?.TenantId) && dbSettings.TenantId != payload.TenantId)
            {
                dbSettings.TenantId = payload.TenantId;
                modified = true;
            }
            if (!string.IsNullOrWhiteSpace(payload?.FacilityName) && dbSettings.ClinicName != payload.FacilityName)
            {
                dbSettings.ClinicName = payload.FacilityName;
                modified = true;
            }
            if (!string.IsNullOrWhiteSpace(payload?.PlanTier) && dbSettings.PlanTier != payload.PlanTier)
            {
                dbSettings.PlanTier = payload.PlanTier;
                modified = true;
            }
            if (payload?.Limits?.MaxStaff is int maxStaff && maxStaff > 0 && dbSettings.MaxStaffLimit != maxStaff)
            {
                dbSettings.MaxStaffLimit = maxStaff;
                modified = true;
            }
            if (payload?.ExpiresAtUtc != dbSettings.LicenseExpiresAt)
            {
                dbSettings.LicenseExpiresAt = payload?.ExpiresAtUtc;
                modified = true;
            }
            if (modified)
            {
                dbSettings.UpdatedAt = DateTime.UtcNow;
                await _db.SaveChangesAsync(ct);
                resolved = new ResolvedWorkspace(dbSettings, dbSettings.TenantId, dbSettings.ClinicId);
            }
        }

        var alreadyBootstrapped = await _db.StaffMembers.IgnoreQueryFilters()
            .AnyAsync(s => s.ClinicId == resolved.ClinicId && !s.IsDeleted && s.PasswordHash != null, ct);
        if (alreadyBootstrapped)
        {
            EnqueueAuthAudit("security.admin.bootstrapped", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                "StaffMember", null, resolved.TenantId, resolved.ClinicId, null, "Bootstrap", "System",
                "Facility admin bootstrap rejected: facility already bootstrapped.",
                new { FailureCode = "ALREADY_BOOTSTRAPPED" });
            return AuthOutcome.Fail(AuthFailure.AlreadyBootstrapped, "This facility already has an administrator. Sign in instead.");
        }

        var email = NormalizeEmail(request.Email) ?? NormalizeEmail(payload?.OwnerEmail);
        if (email is null)
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "An administrator email is required.");

        await ClinicRoleSeeder.SeedDefaultRolesForClinicAsync(_db, resolved.TenantId, resolved.ClinicId, ct);
        var adminRole = await _db.Roles.IgnoreQueryFilters()
            .FirstOrDefaultAsync(r => r.ClinicId == resolved.ClinicId && r.IsSystem && r.Name == "Clinic Administrator", ct);

        var staff = await _db.StaffMembers.IgnoreQueryFilters()
            .Include(s => s.ClinicRole)
            .FirstOrDefaultAsync(s => s.ClinicId == resolved.ClinicId && !s.IsDeleted && s.Email != null && s.Email.ToLower() == email, ct);

        if (staff is null)
        {
            var rawName = !string.IsNullOrWhiteSpace(request.FullName) ? request.FullName : payload?.OwnerName;
            var (first, last) = SplitName(rawName);
            staff = new StaffMember
            {
                Id = Guid.NewGuid(),
                TenantId = resolved.TenantId,
                ClinicId = resolved.ClinicId,
                FirstName = first,
                LastName = last,
                Email = email,
                Role = StaffRole.Admin,
                ClinicRoleId = adminRole?.Id,
                ClinicRole = adminRole,
                IsActive = true,
                CreatedAt = DateTime.UtcNow,
                CreatedBy = "System:Bootstrap"
            };
            _db.StaffMembers.Add(staff);
        }
        else
        {
            staff.Role = StaffRole.Admin;
            staff.ClinicRoleId = adminRole?.Id;
            staff.ClinicRole = adminRole;
            staff.IsActive = true;
        }

        staff.PasswordHash = _hasher.Hash(request.Password!);
        staff.MustChangePassword = false;
        staff.FailedLoginCount = 0;
        staff.LockoutEnd = null;
        staff.LastLoginAt = DateTime.UtcNow;

        _logger.LogInformation("[Auth] Facility {ClinicId} bootstrapped its first administrator.", resolved.ClinicId);
        var tokens = await IssueTokensAsync(staff, resolved, Guid.NewGuid(), "bootstrap", ct);

        var adminName = $"{staff.FirstName} {staff.LastName}".Trim();
        EnqueueAuthAudit("security.admin.bootstrapped", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Success,
            "StaffMember", staff.Id.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, adminName, "Clinic Administrator",
            $"Facility bootstrapped initial administrator '{adminName}'.",
            new { EmailMasked = AuditRedactionEngine.MaskEmail(email), PlanTier = resolved.Settings.PlanTier });
        return AuthOutcome.Success(tokens);
    }

    public async Task<AuthOutcome> RecoverAdminAsync(RecoverAdminRequest request, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(request.LicenseToken))
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "License key is required.");

        if (string.IsNullOrWhiteSpace(request.NewPassword))
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "New password is required.");

        var problems = _hasher.ValidateStrength(request.NewPassword, Options.MinPasswordLength);
        if (problems.Count > 0) return AuthOutcome.Fail(AuthFailure.WeakPassword, problems[0], problems);

        var presented = request.LicenseToken.Trim();

        // 1. Possession of a valid, untampered facility license token proves ownership (verified offline).
        var validation = _license.Validate(presented, Guid.Empty, null);
        if (validation.IsMissing || validation.IsTampered || validation.IsExpired)
        {
            var code = validation.IsMissing ? AuthFailure.ActivationRequired
                : validation.IsTampered ? AuthFailure.LicenseTampered
                : AuthFailure.ActivationRequired;
            var msg = validation.IsMissing ? "Facility activation required."
                : validation.IsTampered ? "The facility license failed verification."
                : "The facility license has expired.";
            EnqueueAuthAudit("security.admin.recovered", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                "StaffMember", null, "tenant_default", Guid.Empty, null, "Recovery", "System",
                $"Admin recovery rejected: {msg}",
                new { Workspace = request.Workspace, FailureCode = code.ToString() });
            return AuthOutcome.Fail(code, msg);
        }

        var payload = validation.Payload;
        var tokenClinicId = payload?.FacilityId ?? Guid.Empty;

        // 2. Resolve the target facility: prefer direct binding to the token's FacilityId, fallback to workspace hint.
        ResolvedWorkspace? resolved = null;
        if (tokenClinicId != Guid.Empty)
        {
            resolved = await ResolveByClinicAsync(tokenClinicId, ct);
        }

        if (resolved is null)
        {
            resolved = await _workspaces.ResolveAsync(request.Workspace, ct);
        }

        if (resolved is null)
        {
            return AuthOutcome.Fail(AuthFailure.WorkspaceNotFound, "Workspace was not found. Activate the facility license first.");
        }

        // 3. Verify facility/tenant binding
        var isDummyPlaceholder = resolved.ClinicId == Guid.Empty ||
                                 resolved.ClinicId == LegacyDefaultClinicId ||
                                 string.Equals(resolved.TenantId, "tenant_default", StringComparison.OrdinalIgnoreCase);

        var expectedClinicId = isDummyPlaceholder ? Guid.Empty : resolved.ClinicId;
        var expectedTenantId = isDummyPlaceholder ? null : resolved.TenantId;

        var facilityValidation = _license.Validate(presented, expectedClinicId, expectedTenantId);
        if (!facilityValidation.IsValid)
        {
            var installed = resolved.Settings.LicenseToken ?? string.Empty;
            if (!FixedTimeEquals(presented, installed))
            {
                EnqueueAuthAudit("security.admin.recovered", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                    "StaffMember", null, resolved.TenantId, resolved.ClinicId, null, "Recovery", "System",
                    "Admin recovery rejected: license key does not match facility.",
                    new { FailureCode = "LICENSE_FACILITY_MISMATCH" });
                return AuthOutcome.Fail(AuthFailure.InvalidRequest, "The license key does not match this facility.");
            }
        }

        var email = NormalizeEmail(request.Email) ?? NormalizeEmail(payload?.OwnerEmail);
        if (email is null)
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "An administrator email is required.");

        var staff = await _db.StaffMembers.IgnoreQueryFilters()
            .Include(s => s.ClinicRole)
            .FirstOrDefaultAsync(s => s.ClinicId == resolved.ClinicId && !s.IsDeleted && s.Email != null && s.Email.ToLower() == email, ct);

        if (staff is null)
        {
            EnqueueAuthAudit("security.admin.recovered", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                "StaffMember", null, resolved.TenantId, resolved.ClinicId, null, AuditRedactionEngine.MaskEmail(email), "Unknown",
                "Admin recovery rejected: staff member email not found.",
                new { EmailMasked = AuditRedactionEngine.MaskEmail(email), FailureCode = "NOT_FOUND" });
            return AuthOutcome.Fail(AuthFailure.NotFound, "No staff member matching this email address was found in this facility.");
        }

        bool isClinicAdmin = staff.Role == StaffRole.Admin ||
                             string.Equals(staff.ClinicRole?.Name, GovernanceSafetyChecker.SystemAdminRoleName, StringComparison.OrdinalIgnoreCase) ||
                             GovernanceSafetyChecker.IsSystemAdministrator(staff);

        if (!isClinicAdmin)
        {
            EnqueueAuthAudit("security.admin.recovered", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                "StaffMember", staff.Id.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, $"{staff.FirstName} {staff.LastName}".Trim(), staff.Role.ToString(),
                "Admin recovery rejected: target account is not a clinic administrator.",
                new { FailureCode = "NON_ADMIN_TARGET" });
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "Only clinic administrator accounts can be recovered using the facility license key.");
        }

        var now = DateTime.UtcNow;
        staff.PasswordHash = _hasher.Hash(request.NewPassword);
        staff.MustChangePassword = false;
        staff.FailedLoginCount = 0;
        staff.FailedPinAttempts = 0;
        staff.QuickUnlockPinHash = null;
        staff.QuickUnlockPinSetAtUtc = null;
        staff.LockoutEnd = null;
        staff.LastLoginAt = now;
        staff.TokenVersion++;
        staff.IsActive = true;
        staff.Status = StaffAccountStatus.Active;
        staff.UpdatedAt = now;
        staff.UpdatedBy = "System:AdminRecovery";

        var revokedCount = await RevokeAllRefreshTokensAsync(staff.Id, now, ct, false);
        await _db.SaveChangesAsync(ct);
        _accessCache.Invalidate(staff.Id);

        _logger.LogWarning("[Auth] Administrator {StaffId} ({Email}) credentials recovered via facility license key for clinic {ClinicId}.",
            staff.Id, staff.Email, staff.ClinicId);

        var tokens = await IssueTokensAsync(staff, resolved, Guid.NewGuid(), request.DeviceLabel ?? "admin-recovery", ct);

        var adminName = $"{staff.FirstName} {staff.LastName}".Trim();
        EnqueueAuthAudit("security.admin.recovered", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Success,
            "StaffMember", staff.Id.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, adminName, staff.ClinicRole?.Name ?? "Admin",
            $"Administrator '{adminName}' recovered credentials via facility license key.",
            new { EmailMasked = AuditRedactionEngine.MaskEmail(email), RevokedSessionCount = revokedCount });
        return AuthOutcome.Success(tokens);
    }

    public async Task<AuthOutcome> ChangePasswordAsync(Guid staffId, ChangePasswordRequest request, string? deviceLabel, CancellationToken ct = default)
    {
        var staff = await _db.StaffMembers.IgnoreQueryFilters()
            .Include(s => s.ClinicRole)
            .FirstOrDefaultAsync(s => s.Id == staffId && !s.IsDeleted && s.IsActive, ct);
        if (staff is null || string.IsNullOrEmpty(staff.PasswordHash))
            return AuthOutcome.Fail(AuthFailure.NotFound, "Account not found.");

        var staffName = $"{staff.FirstName} {staff.LastName}".Trim();
        var staffRole = staff.ClinicRole?.Name ?? staff.Role.ToString();

        if (string.IsNullOrEmpty(request.CurrentPassword) || !_hasher.Verify(staff.PasswordHash, request.CurrentPassword))
        {
            EnqueueAuthAudit("auth.password.changed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffMember", staff.Id.ToString("D"), staff.TenantId, staff.ClinicId, staff.Id, staffName, staffRole,
                $"Password change failed for '{staffName}': current password incorrect.",
                new { FailureCode = "INVALID_CREDENTIALS" });
            return AuthOutcome.Fail(AuthFailure.InvalidCredentials, "Current password is incorrect.");
        }

        var problems = _hasher.ValidateStrength(request.NewPassword, Options.MinPasswordLength);
        if (problems.Count > 0)
        {
            EnqueueAuthAudit("auth.password.changed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffMember", staff.Id.ToString("D"), staff.TenantId, staff.ClinicId, staff.Id, staffName, staffRole,
                $"Password change rejected for '{staffName}': weak password.",
                new { FailureCode = "WEAK_PASSWORD" });
            return AuthOutcome.Fail(AuthFailure.WeakPassword, problems[0], problems);
        }

        if (_hasher.Verify(staff.PasswordHash, request.NewPassword!))
        {
            EnqueueAuthAudit("auth.password.changed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Failure,
                "StaffMember", staff.Id.ToString("D"), staff.TenantId, staff.ClinicId, staff.Id, staffName, staffRole,
                $"Password change rejected for '{staffName}': new password matches current password.",
                new { FailureCode = "PASSWORD_REUSE" });
            return AuthOutcome.Fail(AuthFailure.WeakPassword, "New password must be different from the current password.");
        }

        var resolved = await ResolveByClinicAsync(staff.ClinicId, ct);
        if (resolved is null) return AuthOutcome.Fail(AuthFailure.WorkspaceNotFound, "Workspace was not found or is not activated.");

        staff.PasswordHash = _hasher.Hash(request.NewPassword!);
        staff.MustChangePassword = false;
        staff.FailedPinAttempts = 0;
        staff.TokenVersion++;
        var revokedCount = await RevokeAllRefreshTokensAsync(staff.Id, DateTime.UtcNow, ct, save: false);
        _accessCache.Invalidate(staff.Id);

        var tokens = await IssueTokensAsync(staff, resolved, Guid.NewGuid(), deviceLabel, ct);
        EnqueueAuthAudit("auth.password.changed", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Success,
            "StaffMember", staff.Id.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, staffName, staffRole,
            $"Staff member '{staffName}' changed password; revoked {revokedCount} prior session(s).",
            new { RevokedSessionCount = revokedCount, DeviceLabel = Truncate(deviceLabel, 150) });
        return AuthOutcome.Success(tokens);
    }

    public async Task<AuthOutcome> SetTemporaryPasswordAsync(Guid staffId, string? temporaryPassword, CancellationToken ct = default)
    {
        var problems = _hasher.ValidateStrength(temporaryPassword, Options.MinPasswordLength);
        if (problems.Count > 0)
        {
            EnqueueAdminAuthAudit("security.staff_credentials.temporary_password_set", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                staffId, "tenant_default", Guid.Empty, "Temporary password rejected: weak password.",
                new { FailureCode = "WEAK_PASSWORD" });
            return AuthOutcome.Fail(AuthFailure.WeakPassword, problems[0], problems);
        }

        // Default query filters apply: an admin can only manage staff of their own clinic.
        var staff = await _db.StaffMembers.FirstOrDefaultAsync(s => s.Id == staffId, ct);
        if (staff is null)
        {
            EnqueueAdminAuthAudit("security.staff_credentials.temporary_password_set", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                staffId, "tenant_default", Guid.Empty, "Temporary password failed: staff member not found.",
                new { FailureCode = "NOT_FOUND" });
            return AuthOutcome.Fail(AuthFailure.NotFound, "Staff member not found.");
        }

        var email = NormalizeEmail(staff.Email);
        if (email is null)
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "The staff member needs an email address before credentials can be set.");

        var duplicate = await _db.StaffMembers.AnyAsync(
            s => s.Id != staff.Id && s.ClinicId == staff.ClinicId && s.Email != null && s.Email.ToLower() == email && s.PasswordHash != null, ct);
        if (duplicate)
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "Another staff member with this email already has sign-in credentials.");

        staff.PasswordHash = _hasher.Hash(temporaryPassword!);
        staff.MustChangePassword = true;
        staff.FailedLoginCount = 0;
        staff.FailedPinAttempts = 0;
        staff.QuickUnlockPinHash = null;
        staff.QuickUnlockPinSetAtUtc = null;
        staff.LockoutEnd = null;
        staff.TokenVersion++;
        var revokedCount = await RevokeAllRefreshTokensAsync(staff.Id, DateTime.UtcNow, ct, save: false);
        await _db.SaveChangesAsync(ct);
        _accessCache.Invalidate(staff.Id);

        var targetName = $"{staff.FirstName} {staff.LastName}".Trim();
        EnqueueAdminAuthAudit("security.staff_credentials.temporary_password_set", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Success,
            staff.Id, staff.TenantId, staff.ClinicId,
            $"Administrator set temporary password for staff '{targetName}' and revoked {revokedCount} session(s).",
            new { TargetStaffId = staff.Id, TargetEmailMasked = AuditRedactionEngine.MaskEmail(email), RevokedSessionCount = revokedCount, MustChangePassword = true });
        return new AuthOutcome(true, null, AuthFailure.None, null);
    }

    public async Task<bool> RevokeSessionsAsync(Guid staffId, CancellationToken ct = default)
    {
        var staff = await _db.StaffMembers.FirstOrDefaultAsync(s => s.Id == staffId, ct);
        if (staff is null)
        {
            EnqueueAdminAuthAudit("security.staff_sessions.revoked", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Failure,
                staffId, "tenant_default", Guid.Empty, "Session revocation failed: staff member not found.",
                new { FailureCode = "NOT_FOUND" });
            return false;
        }

        staff.TokenVersion++;
        var revokedCount = await RevokeAllRefreshTokensAsync(staff.Id, DateTime.UtcNow, ct, save: false);
        await _db.SaveChangesAsync(ct);
        _accessCache.Invalidate(staff.Id);

        var targetName = $"{staff.FirstName} {staff.LastName}".Trim();
        EnqueueAdminAuthAudit("security.staff_sessions.revoked", ClinicAuditSeverities.Emergency, ClinicAuditOutcomes.Success,
            staff.Id, staff.TenantId, staff.ClinicId,
            $"Administrator revoked all active sessions ({revokedCount}) for staff '{targetName}'.",
            new { TargetStaffId = staff.Id, RevokedSessionCount = revokedCount, NewTokenVersion = staff.TokenVersion });
        return true;
    }

    public async Task<AuthUserDto?> GetCurrentUserAsync(Guid staffId, CancellationToken ct = default)
    {
        var staff = await _db.StaffMembers.IgnoreQueryFilters().AsNoTracking()
            .Include(s => s.ClinicRole)
            .FirstOrDefaultAsync(s => s.Id == staffId && !s.IsDeleted && s.IsActive, ct);
        if (staff is null) return null;

        var resolved = await ResolveByClinicAsync(staff.ClinicId, ct);
        return ToUser(staff, resolved?.Settings);
    }

    public async Task<ClinicStaffInvitationDetailsDto?> GetInvitationDetailsAsync(string token, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(token)) return null;

        var staff = await _db.StaffMembers.IgnoreQueryFilters()
            .Include(s => s.ClinicRole)
            .FirstOrDefaultAsync(s => s.InvitationToken == token.Trim() && !s.IsDeleted, ct);

        if (staff is null) return null;

        var resolved = await ResolveByClinicAsync(staff.ClinicId, ct);

        var now = DateTime.UtcNow;
        var isExpired = (staff.Status == StaffAccountStatus.Invited || staff.MustChangePassword) && staff.InvitationExpiresAt.HasValue && staff.InvitationExpiresAt.Value < now;
        var isAlreadyAccepted = staff.Status == StaffAccountStatus.Active && !string.IsNullOrEmpty(staff.PasswordHash) && !staff.MustChangePassword;
        var isRevoked = staff.Status == StaffAccountStatus.Revoked;
        var isSuspended = staff.Status == StaffAccountStatus.Suspended;

        return new ClinicStaffInvitationDetailsDto(
            staff.Id,
            resolved?.Settings.ClinicName ?? "Clinic EZ",
            resolved?.Settings.FacilitySlug ?? resolved?.TenantId ?? "",
            $"{staff.FirstName} {staff.LastName}".Trim(),
            staff.Email ?? "",
            staff.ClinicRole?.Name ?? staff.Role.ToString(),
            isExpired,
            isAlreadyAccepted,
            staff.InvitationExpiresAt,
            isRevoked,
            isSuspended
        );
    }

    public async Task<AuthOutcome> AcceptInvitationAsync(string token, string password, string? deviceLabel = null, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(token))
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "Invitation token is required.");

        if (string.IsNullOrWhiteSpace(password))
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "Password is required.");

        var staff = await _db.StaffMembers.IgnoreQueryFilters()
            .Include(s => s.ClinicRole)
            .FirstOrDefaultAsync(s => s.InvitationToken == token.Trim() && !s.IsDeleted, ct);

        if (staff is null)
            return AuthOutcome.Fail(AuthFailure.NotFound, "Invitation was not found or is invalid.");

        if (staff.Status == StaffAccountStatus.Revoked)
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "This invitation has been revoked.");

        if (staff.Status == StaffAccountStatus.Suspended)
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "This account is suspended.");

        var now = DateTime.UtcNow;
        if (staff.InvitationExpiresAt.HasValue && staff.InvitationExpiresAt.Value < now)
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "This invitation has expired. Please ask your clinic administrator to resend the invitation.");

        if (staff.Status == StaffAccountStatus.Active && !string.IsNullOrEmpty(staff.PasswordHash) && !staff.MustChangePassword)
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "This invitation has already been accepted. Sign in instead.");

        if (staff.Status != StaffAccountStatus.Invited && staff.Status != StaffAccountStatus.Active)
            return AuthOutcome.Fail(AuthFailure.InvalidRequest, "This invitation is no longer active.");

        var problems = _hasher.ValidateStrength(password, Options.MinPasswordLength);
        if (problems.Count > 0)
            return AuthOutcome.Fail(AuthFailure.WeakPassword, problems[0], problems);

        var email = NormalizeEmail(staff.Email);
        if (email is not null)
        {
            var duplicate = await _db.StaffMembers.IgnoreQueryFilters().AnyAsync(
                s => s.Id != staff.Id && s.ClinicId == staff.ClinicId && s.Email != null && s.Email.ToLower() == email && s.PasswordHash != null, ct);
            if (duplicate)
                return AuthOutcome.Fail(AuthFailure.InvalidRequest, "Another staff member with this email already has sign-in credentials.");
        }

        var resolved = await ResolveByClinicAsync(staff.ClinicId, ct);
        if (resolved is null)
            return AuthOutcome.Fail(AuthFailure.WorkspaceNotFound, "Workspace was not found or is not activated.");

        var gate = CheckLicense(resolved);
        if (gate is not null) return gate;

        staff.PasswordHash = _hasher.Hash(password);
        staff.MustChangePassword = false;
        staff.Status = StaffAccountStatus.Active;
        staff.IsActive = true;
        staff.InviteAcceptedAt = now;
        staff.FailedLoginCount = 0;
        staff.LockoutEnd = null;
        staff.LastLoginAt = now;
        staff.TokenVersion++;
        staff.UpdatedAt = now;
        staff.UpdatedBy = "System:InviteAccept";

        await _db.SaveChangesAsync(ct);
        _accessCache.Invalidate(staff.Id);

        _logger.LogInformation("[Auth] Staff member {StaffId} ({Email}) accepted invitation for clinic {ClinicId}.", staff.Id, staff.Email, staff.ClinicId);

        var tokens = await IssueTokensAsync(staff, resolved, Guid.NewGuid(), deviceLabel ?? "invite-accept", ct);

        var acceptedName = $"{staff.FirstName} {staff.LastName}".Trim();
        var acceptedRole = staff.ClinicRole?.Name ?? staff.Role.ToString();
        EnqueueAuthAudit("security.staff_invitation.accepted", ClinicAuditSeverities.Urgent, ClinicAuditOutcomes.Success,
            "StaffMember", staff.Id.ToString("D"), resolved.TenantId, resolved.ClinicId, staff.Id, acceptedName, acceptedRole,
            $"Staff member '{acceptedName}' accepted workspace invitation and activated credentials.",
            new { EmailMasked = email != null ? AuditRedactionEngine.MaskEmail(email) : null, DeviceLabel = Truncate(deviceLabel ?? "invite-accept", 150) });
        return AuthOutcome.Success(tokens);
    }

    // ── helpers ─────────────────────────────────────────────────────────────────────────


    private AuthOutcome? CheckLicense(ResolvedWorkspace resolved)
    {
        var validation = _license.Validate(resolved.Settings.LicenseToken, resolved.ClinicId, resolved.TenantId);
        if (validation.IsMissing)
            return AuthOutcome.Fail(AuthFailure.ActivationRequired, "Facility activation required. Apply the facility license key first.");
        if (validation.IsTampered)
            return AuthOutcome.Fail(AuthFailure.LicenseTampered, "The facility license failed verification.");
        // Expired licenses still sign in: the clinic runs in read-only grace mode rather than being locked out mid-shift.
        return null;
    }

    private async Task<ResolvedWorkspace?> ResolveByClinicAsync(Guid clinicId, CancellationToken ct)
    {
        var settings = await _db.Settings.IgnoreQueryFilters().AsNoTracking()
            .FirstOrDefaultAsync(s => s.ClinicId == clinicId && !s.IsDeleted, ct);
        return settings is null ? null : new ResolvedWorkspace(settings, settings.TenantId, settings.ClinicId);
    }

    private async Task<AuthTokensDto> IssueTokensAsync(
        StaffMember staff,
        ResolvedWorkspace resolved,
        Guid familyId,
        string? deviceLabel,
        CancellationToken ct,
        RefreshToken? replacing = null)
    {
        var now = DateTime.UtcNow;
        var claims = new List<Claim>
        {
            new(ClinicClaimTypes.Subject, staff.Id.ToString()),
            new(ClinicClaimTypes.TenantId, resolved.TenantId),
            new(ClinicClaimTypes.ClinicId, resolved.ClinicId.ToString()),
            new(ClinicClaimTypes.TokenVersion, staff.TokenVersion.ToString()),
            new(ClinicClaimTypes.StaffRole, staff.Role.ToString()),
            new(ClinicClaimTypes.Name, $"{staff.FirstName} {staff.LastName}".Trim()),
            new("jti", Guid.NewGuid().ToString("N"))
        };
        if (staff.ClinicRoleId is { } roleId) claims.Add(new Claim(ClinicClaimTypes.RoleId, roleId.ToString()));
        if (!string.IsNullOrWhiteSpace(staff.Email)) claims.Add(new Claim(ClinicClaimTypes.Email, staff.Email));

        var access = _tokens.CreateAccessToken(claims);

        var rawRefresh = _tokens.GenerateRefreshToken();
        var refreshExpires = now.AddDays(Options.RefreshTokenDays);
        var refresh = new RefreshToken
        {
            Id = Guid.NewGuid(),
            StaffMemberId = staff.Id,
            TenantId = resolved.TenantId,
            ClinicId = resolved.ClinicId,
            TokenHash = _tokens.HashRefreshToken(rawRefresh),
            FamilyId = familyId,
            ExpiresAt = refreshExpires,
            DeviceLabel = Truncate(deviceLabel, 150),
            CreatedAt = now,
            CreatedBy = "System:Auth"
        };
        _db.RefreshTokens.Add(refresh);

        if (replacing is not null)
        {
            replacing.RevokedAt = now;
            replacing.ReplacedByTokenId = refresh.Id;
        }

        await _db.SaveChangesAsync(ct);
        return new AuthTokensDto(access.Token, rawRefresh, access.ExpiresAtUtc, refreshExpires, ToUser(staff, resolved.Settings));
    }

    private static AuthUserDto ToUser(StaffMember staff, FacilitySettings? settings) => new(
        staff.Id,
        $"{staff.FirstName} {staff.LastName}".Trim(),
        staff.Role.ToString(),
        staff.ClinicRole?.Name,
        staff.ClinicId,
        staff.TenantId,
        settings?.ClinicName ?? string.Empty,
        StaffPermissions.For(staff),
        staff.MustChangePassword,
        staff.Email,
        !string.IsNullOrEmpty(staff.QuickUnlockPinHash),
        settings is null
            ? null
            : new SessionPolicyDto(
                settings.IdleLockMinutes,
                Math.Clamp(settings.MaxLockedSessionHours, 1, 24),
                settings.AllowStaffPinUnlock));

    private async Task RevokeFamilyAsync(Guid familyId, DateTime now, CancellationToken ct)
    {
        var family = await _db.RefreshTokens.IgnoreQueryFilters()
            .Where(t => t.FamilyId == familyId && t.RevokedAt == null).ToListAsync(ct);
        foreach (var t in family) t.RevokedAt = now;
        await _db.SaveChangesAsync(ct);
    }

    private async Task<int> RevokeAllRefreshTokensAsync(Guid staffId, DateTime now, CancellationToken ct, bool save)
    {
        var tokens = await _db.RefreshTokens.IgnoreQueryFilters()
            .Where(t => t.StaffMemberId == staffId && t.RevokedAt == null).ToListAsync(ct);
        foreach (var t in tokens) t.RevokedAt = now;
        if (save) await _db.SaveChangesAsync(ct);
        return tokens.Count;
    }

    private void EnqueueAuthAudit(
        string action,
        string severity,
        string outcome,
        string targetEntityType,
        string? targetEntityId,
        string tenantId,
        Guid clinicId,
        Guid? actorStaffId,
        string actorName,
        string actorRole,
        string description,
        object? metadata)
    {
        if (_auditQueue == null) return;

        var httpCtx = _httpContextAccessor?.HttpContext;
        var resolvedHttp = AuditHttpContextResolver.Resolve(
            httpCtx,
            contextTenantId: tenantId,
            contextFacilityId: clinicId,
            contextActorId: actorStaffId,
            contextActorName: actorName,
            contextActorRole: actorRole,
            defaultActorName: "System",
            defaultActorRole: "System",
            defaultUserAgent: "Internal/Auth");

        var msg = new AuditLogMessage
        {
            Id = Guid.NewGuid(),
            TenantId = resolvedHttp.TenantId,
            ClinicId = clinicId != Guid.Empty ? clinicId : resolvedHttp.FacilityId,
            Timestamp = DateTime.UtcNow,
            Category = ClinicAuditCategories.Security,
            Severity = severity,
            Action = action,
            ActorStaffId = actorStaffId ?? resolvedHttp.ActorId,
            ActorName = resolvedHttp.ActorName,
            ActorRole = resolvedHttp.ActorRole,
            ClientIpAddress = resolvedHttp.ClientIpAddress,
            UserAgent = resolvedHttp.UserAgent,
            TargetEntityType = targetEntityType,
            TargetEntityId = AuditFieldLimits.Truncate(targetEntityId, AuditFieldLimits.TargetEntityId),
            Outcome = outcome,
            Description = AuditFieldLimits.TruncateRequired(description, AuditFieldLimits.Description, action),
            MetadataJson = metadata == null ? "{}" : JsonSerializer.Serialize(metadata),
            CorrelationId = resolvedHttp.CorrelationId,
            TraceId = resolvedHttp.TraceId
        };

        ClinicAuditHelper.TryEnqueueNonBlocking(_auditQueue, msg, _logger);
    }

    private void EnqueueAdminAuthAudit(
        string action,
        string severity,
        string outcome,
        Guid targetStaffId,
        string tenantId,
        Guid clinicId,
        string description,
        object? metadata)
    {
        if (_auditQueue == null) return;

        var httpCtx = _httpContextAccessor?.HttpContext;
        var adminCtx = AuditHttpContextResolver.Resolve(
            httpCtx,
            contextTenantId: tenantId,
            contextFacilityId: clinicId,
            defaultActorName: "Clinic Administrator",
            defaultActorRole: "Admin",
            defaultUserAgent: "Internal/Auth");

        var msg = new AuditLogMessage
        {
            Id = Guid.NewGuid(),
            TenantId = adminCtx.TenantId,
            ClinicId = clinicId != Guid.Empty ? clinicId : adminCtx.FacilityId,
            Timestamp = DateTime.UtcNow,
            Category = ClinicAuditCategories.Security,
            Severity = severity,
            Action = action,
            ActorStaffId = adminCtx.ActorId,
            ActorName = adminCtx.ActorName,
            ActorRole = adminCtx.ActorRole,
            ClientIpAddress = adminCtx.ClientIpAddress,
            UserAgent = adminCtx.UserAgent,
            TargetEntityType = "StaffMember",
            TargetEntityId = targetStaffId.ToString("D"),
            Outcome = outcome,
            Description = AuditFieldLimits.TruncateRequired(description, AuditFieldLimits.Description, action),
            MetadataJson = metadata == null ? "{}" : JsonSerializer.Serialize(metadata),
            CorrelationId = adminCtx.CorrelationId,
            TraceId = adminCtx.TraceId
        };

        ClinicAuditHelper.TryEnqueueNonBlocking(_auditQueue, msg, _logger);
    }

    private static string? NormalizeEmail(string? email)
    {
        var e = email?.Trim().ToLowerInvariant();
        return string.IsNullOrEmpty(e) || !e.Contains('@') ? null : e;
    }

    private static (string First, string Last) SplitName(string? fullName)
    {
        var parts = (fullName ?? string.Empty).Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        return parts.Length switch
        {
            0 => ("Clinic", "Administrator"),
            1 => (parts[0], "Administrator"),
            _ => (string.Join(' ', parts.Take(parts.Length - 1)), parts[^1])
        };
    }

    private static string? Truncate(string? value, int max) =>
        string.IsNullOrEmpty(value) ? null : value.Length <= max ? value : value[..max];

    private static bool FixedTimeEquals(string a, string b)
    {
        var ha = SHA256.HashData(Encoding.UTF8.GetBytes(a));
        var hb = SHA256.HashData(Encoding.UTF8.GetBytes(b));
        return CryptographicOperations.FixedTimeEquals(ha, hb);
    }
}
