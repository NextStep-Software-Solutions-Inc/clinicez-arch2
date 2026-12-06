using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Settings.Commands;
using ClinicEz.Clinic.Application.Features.Settings.Queries;
using ClinicEz.Clinic.Application.Features.Settings.Services;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Common;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Settings;

public class JoinCodeSettingsExpirationTests
{
    private readonly IClinicContext _clinicContext;
    private readonly Guid _testClinicId = Guid.NewGuid();
    private const string _testTenantId = "tenant-join-code-expiration-test";

    public JoinCodeSettingsExpirationTests()
    {
        _clinicContext = Substitute.For<IClinicContext>();
        _clinicContext.ClinicId.Returns(_testClinicId);
        _clinicContext.TenantId.Returns(_testTenantId);
    }

    [Fact]
    public async Task UpdateFacilitySettings_SetJoinCodeWithExpiration_PersistsBothCodeAndExpiry()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var updateHandler = new UpdateClinicSettingsCommandHandler(settingsRepo, _clinicContext, uow);

        var expiry = DateTime.UtcNow.AddDays(7);
        var command = new UpdateClinicSettingsCommand(
            JoinCode: "pass1234",
            JoinCodeExpiresAt: expiry);

        // Act
        var result = await updateHandler.Handle(command, CancellationToken.None);

        // Assert DTO
        result.JoinCode.Should().Be("PASS1234");
        result.JoinCodeExpiresAt.Should().Be(expiry);

        // Assert DB persistence
        var persisted = await context.Settings.AsNoTracking().FirstOrDefaultAsync(s => s.ClinicId == _testClinicId);
        persisted.Should().NotBeNull();
        persisted!.JoinCode.Should().Be("PASS1234");
        persisted.JoinCodeExpiresAt.Should().Be(expiry);
    }

    [Fact]
    public async Task UpdateFacilitySettings_ClearJoinCodeExpiresAt_ClearsExpiryWhilePreservingPasscode()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var updateHandler = new UpdateClinicSettingsCommandHandler(settingsRepo, _clinicContext, uow);

        // Step 1: Seed existing passcode with expiration
        var initialExpiry = DateTime.UtcNow.AddHours(24);
        await updateHandler.Handle(new UpdateClinicSettingsCommand(
            JoinCode: "CARE2026",
            JoinCodeExpiresAt: initialExpiry), CancellationToken.None);

        // Step 2: Switch to "Never" via ClearJoinCodeExpiresAt
        var clearExpiryCommand = new UpdateClinicSettingsCommand(
            JoinCode: "CARE2026",
            ClearJoinCodeExpiresAt: true);

        // Act
        var result = await updateHandler.Handle(clearExpiryCommand, CancellationToken.None);

        // Assert DTO
        result.JoinCode.Should().Be("CARE2026");
        result.JoinCodeExpiresAt.Should().BeNull("Expiration must be cleared to null when ClearJoinCodeExpiresAt is true");

        // Assert DB persistence
        var persisted = await context.Settings.AsNoTracking().FirstOrDefaultAsync(s => s.ClinicId == _testClinicId);
        persisted.Should().NotBeNull();
        persisted!.JoinCode.Should().Be("CARE2026");
        persisted.JoinCodeExpiresAt.Should().BeNull();
    }

    [Fact]
    public async Task UpdateFacilitySettings_SetNewExpirationOnExistingPasscode_UpdatesExpiry()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var updateHandler = new UpdateClinicSettingsCommandHandler(settingsRepo, _clinicContext, uow);

        // Seed with 24h
        var initialExpiry = DateTime.UtcNow.AddHours(24);
        await updateHandler.Handle(new UpdateClinicSettingsCommand(
            JoinCode: "CARE2026",
            JoinCodeExpiresAt: initialExpiry), CancellationToken.None);

        // Update to 30d
        var updatedExpiry = DateTime.UtcNow.AddDays(30);
        var updateCommand = new UpdateClinicSettingsCommand(
            JoinCode: "CARE2026",
            JoinCodeExpiresAt: updatedExpiry);

        // Act
        var result = await updateHandler.Handle(updateCommand, CancellationToken.None);

        // Assert
        result.JoinCode.Should().Be("CARE2026");
        result.JoinCodeExpiresAt.Should().Be(updatedExpiry);

        var persisted = await context.Settings.AsNoTracking().FirstOrDefaultAsync(s => s.ClinicId == _testClinicId);
        persisted!.JoinCodeExpiresAt.Should().Be(updatedExpiry);
    }

    [Fact]
    public async Task UpdateFacilitySettings_ClearJoinCode_ClearsBothPasscodeAndExpiry()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var updateHandler = new UpdateClinicSettingsCommandHandler(settingsRepo, _clinicContext, uow);

        // Seed with passcode and expiry
        await updateHandler.Handle(new UpdateClinicSettingsCommand(
            JoinCode: "CLEARME",
            JoinCodeExpiresAt: DateTime.UtcNow.AddDays(7)), CancellationToken.None);

        // Clear join code
        var clearCommand = new UpdateClinicSettingsCommand(ClearJoinCode: true);

        // Act
        var result = await updateHandler.Handle(clearCommand, CancellationToken.None);

        // Assert
        result.JoinCode.Should().BeNull();
        result.JoinCodeExpiresAt.Should().BeNull();

        var persisted = await context.Settings.AsNoTracking().FirstOrDefaultAsync(s => s.ClinicId == _testClinicId);
        persisted!.JoinCode.Should().BeNull();
        persisted.JoinCodeExpiresAt.Should().BeNull();
    }

    [Fact]
    public async Task UpdateFacilitySettings_EmptyOrWhitespaceJoinCode_ClearsBothPasscodeAndExpiry()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var updateHandler = new UpdateClinicSettingsCommandHandler(settingsRepo, _clinicContext, uow);

        // Seed
        await updateHandler.Handle(new UpdateClinicSettingsCommand(
            JoinCode: "INITIAL",
            JoinCodeExpiresAt: DateTime.UtcNow.AddDays(7)), CancellationToken.None);

        // Update with empty/whitespace string
        var emptyCommand = new UpdateClinicSettingsCommand(JoinCode: "   ");

        // Act
        var result = await updateHandler.Handle(emptyCommand, CancellationToken.None);

        // Assert
        result.JoinCode.Should().BeNull();
        result.JoinCodeExpiresAt.Should().BeNull();

        var persisted = await context.Settings.AsNoTracking().FirstOrDefaultAsync(s => s.ClinicId == _testClinicId);
        persisted!.JoinCode.Should().BeNull();
        persisted.JoinCodeExpiresAt.Should().BeNull();
    }

    [Fact]
    public async Task UpdateFacilitySettings_UnrelatedSettingsUpdate_PreservesPasscodeAndExpiry()
    {
        // Arrange
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var updateHandler = new UpdateClinicSettingsCommandHandler(settingsRepo, _clinicContext, uow);

        var expiry = DateTime.UtcNow.AddDays(14);
        await updateHandler.Handle(new UpdateClinicSettingsCommand(
            JoinCode: "PRESERVE",
            JoinCodeExpiresAt: expiry), CancellationToken.None);

        // Update only ClinicName
        var nameCommand = new UpdateClinicSettingsCommand(ClinicName: "Renamed Clinic Facility");

        // Act
        var result = await updateHandler.Handle(nameCommand, CancellationToken.None);

        // Assert
        result.ClinicName.Should().Be("Renamed Clinic Facility");
        result.JoinCode.Should().Be("PRESERVE");
        result.JoinCodeExpiresAt.Should().Be(expiry);

        var persisted = await context.Settings.AsNoTracking().FirstOrDefaultAsync(s => s.ClinicId == _testClinicId);
        persisted!.ClinicName.Should().Be("Renamed Clinic Facility");
        persisted.JoinCode.Should().Be("PRESERVE");
        persisted.JoinCodeExpiresAt.Should().Be(expiry);
    }

    [Fact]
    public async Task UpdateFacilitySettings_ChangeOnlyJoinCodeExpiresAt_TriggersDirectorySyncWithExpiryAndPrefixedCode()
    {
        var (context, uow, sieve) = TestDbHelper.CreateTestContext(_clinicContext);
        var settingsRepo = TestDbHelper.CreateRepository<FacilitySettings>(context, sieve);
        var directorySyncService = Substitute.For<IClinicDirectorySyncService>();

        var existing = new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = _testTenantId,
            ClinicId = _testClinicId,
            ClinicName = "Nextstep OPD",
            JoinCode = "45F9-LF9ZS5LT",
            JoinCodeExpiresAt = DateTime.UtcNow.AddDays(1),
            IsJoinEnabled = true,
            IsMembersOnly = true,
            IsWorkspaceEligible = true,
            IsDirectoryPublished = true,
            PlatformVerificationStatus = PlatformVerificationStatus.Verified,
        };
        await context.Settings.AddAsync(existing);
        await context.SaveChangesAsync();

        var newExpiry = DateTime.UtcNow.AddDays(30);
        var updateHandler = new UpdateClinicSettingsCommandHandler(
            settingsRepo,
            _clinicContext,
            uow,
            directorySyncService: directorySyncService);

        await updateHandler.Handle(new UpdateClinicSettingsCommand(JoinCodeExpiresAt: newExpiry), CancellationToken.None);

        await directorySyncService.Received(1).EnqueueDirectoryUpdateAsync(
            Arg.Is<FacilitySettings>(s =>
                s.ClinicId == _testClinicId &&
                s.JoinCode == "45F9-LF9ZS5LT" &&
                s.JoinCodeExpiresAt == newExpiry),
            Arg.Any<CancellationToken>());

        var snapshot = ClinicDirectorySnapshotBuilder.BuildFacilityDirectoryEvent(
            existing,
            Array.Empty<StaffMember>(),
            Array.Empty<ServiceItem>(),
            Array.Empty<DoctorScheduleTemplate>());
        snapshot.JoinCode.Should().Be("45F9-LF9ZS5LT");
        snapshot.JoinCodeExpiresAtUtc.Should().Be(newExpiry);
        snapshot.IsJoinGated.Should().BeTrue();
    }

    [Fact]
    public void DirectorySnapshotBuilder_DecouplesWalkInQrFromMembersOnlyAccessPolicy()
    {
        // Case 1: Walk-In QR disabled + MembersOnly true -> stays gated in Patient App!
        var membersOnlyPausedQr = new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = _testTenantId,
            ClinicId = _testClinicId,
            ClinicName = "Summit Institutional Wellness Clinic",
            IsJoinEnabled = false,
            IsMembersOnly = true,
            JoinCode = "SUMM-2026VIP",
            IsWorkspaceEligible = true,
            IsDirectoryPublished = true,
            PlatformVerificationStatus = PlatformVerificationStatus.Verified,
        };

        var gatedSnapshot = ClinicDirectorySnapshotBuilder.BuildFacilityDirectoryEvent(
            membersOnlyPausedQr,
            Array.Empty<StaffMember>(),
            Array.Empty<ServiceItem>(),
            Array.Empty<DoctorScheduleTemplate>());
        gatedSnapshot.IsJoinGated.Should().BeTrue();
        gatedSnapshot.JoinCode.Should().Be("SUMM-2026VIP");

        // Case 2: Walk-In QR enabled + JoinCode anti-spam set + MembersOnly false -> stays Open in Patient App!
        var openClinicWithQrPasscode = new FacilitySettings
        {
            Id = Guid.NewGuid(),
            TenantId = _testTenantId,
            ClinicId = _testClinicId,
            ClinicName = "Open Walk-In Passcode Clinic",
            IsJoinEnabled = true,
            IsMembersOnly = false,
            JoinCode = "WALK-SPAM99",
            IsWorkspaceEligible = true,
            IsDirectoryPublished = true,
            PlatformVerificationStatus = PlatformVerificationStatus.Verified,
        };

        var openSnapshot = ClinicDirectorySnapshotBuilder.BuildFacilityDirectoryEvent(
            openClinicWithQrPasscode,
            Array.Empty<StaffMember>(),
            Array.Empty<ServiceItem>(),
            Array.Empty<DoctorScheduleTemplate>());
        openSnapshot.IsJoinGated.Should().BeFalse();
        openSnapshot.JoinCode.Should().BeNull();
    }
}
