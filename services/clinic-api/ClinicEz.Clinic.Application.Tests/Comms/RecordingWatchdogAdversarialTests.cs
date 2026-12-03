using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Controllers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Clinic.Infrastructure.Services;
using ClinicEz.Clinic.Infrastructure.Services.Storage;
using FluentAssertions;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Comms;

public sealed class RecordingWatchdogAdversarialTests
{
    private const string SigningKey = "watchdog-test-playback-signing-key-2026-secure";

    private sealed class ThreadSafeMemoryStorage : IClinicStorageService
    {
        public ConcurrentDictionary<string, byte[]> Files { get; } = new();
        public Func<string, bool>? ShouldFailWrite { get; set; }

        public Task<string> SaveEncryptedFileAsync(string storageKey, byte[] ciphertext, CancellationToken ct = default)
        {
            if (ShouldFailWrite?.Invoke(storageKey) == true)
            {
                throw new IOException($"Simulated vault write outage for key {storageKey}");
            }
            Files[storageKey] = ciphertext.ToArray();
            return Task.FromResult(storageKey);
        }

        public async Task<string> SaveEncryptedStreamAsync(string storageKey, Stream ciphertextStream, CancellationToken ct = default)
        {
            using var ms = new MemoryStream();
            await ciphertextStream.CopyToAsync(ms, ct);
            return await SaveEncryptedFileAsync(storageKey, ms.ToArray(), ct);
        }

        public Task<byte[]> ReadEncryptedFileAsync(string storageKey, CancellationToken ct = default)
        {
            if (!Files.TryGetValue(storageKey, out var bytes))
                throw new FileNotFoundException(storageKey);
            return Task.FromResult(bytes.ToArray());
        }

        public Task<Stream> OpenReadEncryptedStreamAsync(string storageKey, CancellationToken ct = default)
        {
            if (!Files.TryGetValue(storageKey, out var bytes))
                throw new FileNotFoundException(storageKey);
            return Task.FromResult<Stream>(new MemoryStream(bytes.ToArray()));
        }

        public Task DeleteEncryptedFileAsync(string storageKey, CancellationToken ct = default)
        {
            Files.TryRemove(storageKey, out _);
            return Task.CompletedTask;
        }

        public Task<bool> FileExistsAsync(string storageKey, CancellationToken ct = default)
            => Task.FromResult(Files.ContainsKey(storageKey));
    }

    private static (ServiceProvider Provider, string DbName, ThreadSafeMemoryStorage Storage, IConfiguration Config, ClinicEncryptionService Encryption) CreateHarness(int idleTimeoutSeconds = 60)
    {
        var dbName = $"WatchdogTest_{Guid.NewGuid():N}";
        var storage = new ThreadSafeMemoryStorage();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["RecordingWatchdog:IdleTimeoutSeconds"] = idleTimeoutSeconds.ToString(),
                ["RecordingWatchdog:SweepIntervalSeconds"] = "15",
                ["RecordingPlayback:SigningKey"] = SigningKey,
                [ClinicEncryptionKeyRing.MasterSecretKey] = "watchdog-cmk-master-secret-32-bytes-minimum-2026"
            })
            .Build();

        var keyRing = ClinicEncryptionKeyRing.FromConfiguration(config);
        var encryption = new ClinicEncryptionService(keyRing);

        var services = new ServiceCollection();
        var bgClinicContext = Substitute.For<IClinicContext>();
        bgClinicContext.ClinicId.Returns(Guid.Empty);
        bgClinicContext.TenantId.Returns(string.Empty);

        services.AddSingleton(bgClinicContext);
        services.AddSingleton<IConfiguration>(config);
        services.AddSingleton<IClinicStorageService>(storage);
        services.AddSingleton<IClinicEncryptionService>(encryption);
        services.AddDbContext<ApplicationDbContext>(opt => opt.UseInMemoryDatabase(dbName));

        var provider = services.BuildServiceProvider();
        return (provider, dbName, storage, config, encryption);
    }

    private static string MintTicket(Guid sessionId, Guid clinicId)
    {
        var expires = DateTime.UtcNow.AddMinutes(15).Ticks;
        var payload = $"{sessionId:N}:{clinicId:N}:{expires}:{Guid.NewGuid()}";
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(SigningKey));
        var sig = Convert.ToBase64String(hmac.ComputeHash(Encoding.UTF8.GetBytes(payload)))
            .Replace("+", "-").Replace("/", "_").TrimEnd('=');
        return $"{payload}.{sig}";
    }

    [Fact]
    public async Task T1_ActiveSessionWithin60Seconds_IsNotPrematurelyFinalized()
    {
        var (provider, _, storage, config, _) = CreateHarness(idleTimeoutSeconds: 60);
        var clinicId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var t0 = new DateTime(2026, 11, 29, 12, 0, 0, DateTimeKind.Utc);

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            db.TeleconsultRecordingSessions.Add(new TeleconsultRecordingSession
            {
                Id = sessionId,
                TenantId = "tenant-a",
                ClinicId = clinicId,
                CallId = Guid.NewGuid(),
                PatientId = Guid.NewGuid(),
                PatientName = "Wave Ambray",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. Demo",
                ConsentStatus = "Consented",
                RecordingState = "Recording",
                StartedAtUtc = t0,
                SegmentCount = 1
            });
            db.TeleconsultRecordingSegments.Add(new TeleconsultRecordingSegment
            {
                Id = Guid.NewGuid(),
                TenantId = "tenant-a",
                ClinicId = clinicId,
                SessionId = sessionId,
                SegmentIndex = 0,
                DurationMs = 10000,
                StorageKey = $"tenant-a/{clinicId}/{sessionId}/seg_00000.cez",
                SizeBytes = 1024,
                Sha256Checksum = "h0",
                IvBase64 = "iv0",
                TagBase64 = "tag0",
                ReceivedAtUtc = t0.AddSeconds(10)
            });
            await db.SaveChangesAsync();
        }

        var watchdog = new RecordingSessionWatchdog(provider, config, NullLogger<RecordingSessionWatchdog>.Instance);

        // 59 seconds after last segment: still inside the 60s reconnect window
        var sweep = await watchdog.SweepStaleSessionsAsync(utcNow: t0.AddSeconds(69));

        sweep.InspectedCount.Should().Be(1);
        sweep.StillActiveCount.Should().Be(1);
        sweep.AutoFinalizedCount.Should().Be(0);
        sweep.AutoAbortedCount.Should().Be(0);
        storage.Files.Should().BeEmpty();

        using (var verifyScope = provider.CreateScope())
        {
            var db = verifyScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var session = await db.TeleconsultRecordingSessions.IgnoreQueryFilters().FirstAsync(s => s.Id == sessionId);
            session.RecordingState.Should().Be("Recording");
            session.ConsentStatus.Should().Be("Consented");
            session.ManifestStorageKey.Should().BeNull();
        }
    }

    [Fact]
    public async Task T2_TotalParticipantDropout_Exceeding60Seconds_AutoFinalizesToVault_AndIsImmediatelyPlayable()
    {
        var (provider, _, storage, config, encryption) = CreateHarness(idleTimeoutSeconds: 60);
        var tenantId = "tenant-dropout";
        var clinicId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var t0 = new DateTime(2026, 11, 29, 12, 0, 0, DateTimeKind.Utc);

        // Simulate 3 real WebM chunks encrypted with CMK AES-256-GCM before all participants abruptly disconnect
        var chunk0 = new byte[] { 0x1A, 0x45, 0xDF, 0xA3, 0x11, 0x22, 0x33, 0x44 };
        var chunk1 = new byte[] { 0x55, 0x66, 0x77, 0x88, 0x99 };
        var chunk2 = new byte[] { 0xAA, 0xBB, 0xCC, 0xDD };
        var rawChunks = new[] { chunk0, chunk1, chunk2 };

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            db.TeleconsultRecordingSessions.Add(new TeleconsultRecordingSession
            {
                Id = sessionId,
                TenantId = tenantId,
                ClinicId = clinicId,
                CallId = Guid.NewGuid(),
                PatientId = Guid.NewGuid(),
                PatientName = "Wave Ambray",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. Demo",
                ConsentStatus = "Consented",
                RecordingState = "Recording",
                RetentionPolicyDays = 90,
                ContainerFormat = "video/webm; codecs=vp8,opus",
                StartedAtUtc = t0,
                SegmentCount = 3
            });

            for (var i = 0; i < rawChunks.Length; i++)
            {
                var enc = await encryption.EncryptAsync(new MemoryStream(rawChunks[i]), tenantId, clinicId, CancellationToken.None);
                var segKey = $"{tenantId}/{clinicId}/{sessionId}/seg_{i:D5}.cez";
                await storage.SaveEncryptedFileAsync(segKey, enc.Ciphertext);
                await storage.SaveEncryptedFileAsync($"{segKey}.key", Encoding.UTF8.GetBytes(enc.WrappedKeyJson));

                db.TeleconsultRecordingSegments.Add(new TeleconsultRecordingSegment
                {
                    Id = Guid.NewGuid(),
                    TenantId = tenantId,
                    ClinicId = clinicId,
                    SessionId = sessionId,
                    SegmentIndex = i,
                    DurationMs = 10000,
                    StorageKey = segKey,
                    SizeBytes = enc.EncryptedSizeBytes,
                    Sha256Checksum = enc.EncryptedHash,
                    IvBase64 = enc.IvBase64,
                    TagBase64 = enc.TagBase64,
                    ReceivedAtUtc = t0.AddSeconds((i + 1) * 10)
                });
            }
            await db.SaveChangesAsync();
        }

        // All participants disconnect at t0 + 30s; nobody reconnects for 61s -> sweep at t0 + 91s
        var watchdog = new RecordingSessionWatchdog(provider, config, NullLogger<RecordingSessionWatchdog>.Instance);
        var sweepTime = t0.AddSeconds(91);
        var sweep = await watchdog.SweepStaleSessionsAsync(utcNow: sweepTime);

        sweep.AutoFinalizedCount.Should().Be(1);
        sweep.ErrorCount.Should().Be(0);

        using (var verifyScope = provider.CreateScope())
        {
            var db = verifyScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var session = await db.TeleconsultRecordingSessions.IgnoreQueryFilters().FirstAsync(s => s.Id == sessionId);
            session.RecordingState.Should().Be("Completed");
            session.ConsentStatus.Should().Be("Revoked");
            session.SegmentCount.Should().Be(3);
            session.TotalDurationSeconds.Should().Be(30);
            session.HasGaps.Should().BeFalse();
            session.ManifestStorageKey.Should().Be($"{tenantId}/{clinicId}/{sessionId}/manifest.cez");
            session.ExpiresAtUtc.Should().BeCloseTo(sweepTime.AddDays(90), TimeSpan.FromSeconds(1));

            storage.Files.Should().ContainKey(session.ManifestStorageKey!);

            var audit = await db.AuditEntries.IgnoreQueryFilters()
                .FirstOrDefaultAsync(a => a.TargetEntityId == sessionId.ToString() && a.Action == "teleconsult.recording.auto_finalized");
            audit.Should().NotBeNull();
            audit!.ActorName.Should().Be("System.RecordingWatchdog");
            audit.MetadataJson.Should().Contain("IdleTimeoutAfterParticipantDisconnect");

            // Prove immediate anonymous HMAC-ticketed video playback decrypts back to exact WebM bytes!
            var anonContext = Substitute.For<IClinicContext>();
            anonContext.ClinicId.Returns(Guid.Empty);
            var controller = new TeleconsultRecordingsController(
                Substitute.For<ISender>(), anonContext, storage, encryption, config, db,
                NullLogger<TeleconsultRecordingsController>.Instance);
            controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() };

            var playResult = await controller.StreamRecordingMedia(sessionId, MintTicket(sessionId, clinicId), clip: null, CancellationToken.None);
            var fileResult = playResult.Should().BeOfType<FileStreamResult>().Subject;
            fileResult.ContentType.Should().Be("video/webm");
            fileResult.EnableRangeProcessing.Should().BeTrue();

            using var outMs = new MemoryStream();
            await fileResult.FileStream.CopyToAsync(outMs);
            outMs.ToArray().Should().Equal(chunk0.Concat(chunk1).Concat(chunk2).ToArray());
        }
    }

    [Fact]
    public async Task T3_TotalDropout_WithMissingIntermediateSegment_AutoFinalizesWithHasGapsTrue()
    {
        var (provider, _, storage, config, _) = CreateHarness(idleTimeoutSeconds: 60);
        var clinicId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var t0 = new DateTime(2026, 11, 29, 12, 0, 0, DateTimeKind.Utc);

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            db.TeleconsultRecordingSessions.Add(new TeleconsultRecordingSession
            {
                Id = sessionId,
                TenantId = "tenant-gap",
                ClinicId = clinicId,
                CallId = Guid.NewGuid(),
                PatientId = Guid.NewGuid(),
                PatientName = "Gap Patient",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. Gap",
                ConsentStatus = "Consented",
                RecordingState = "Recording",
                StartedAtUtc = t0
            });
            db.TeleconsultRecordingSegments.AddRange(
                new TeleconsultRecordingSegment { Id = Guid.NewGuid(), TenantId = "tenant-gap", ClinicId = clinicId, SessionId = sessionId, SegmentIndex = 0, DurationMs = 10000, StorageKey = $"tenant-gap/{clinicId}/{sessionId}/seg_00000.cez", SizeBytes = 500, Sha256Checksum = "h0", IvBase64 = "i0", TagBase64 = "t0", ReceivedAtUtc = t0.AddSeconds(10) },
                new TeleconsultRecordingSegment { Id = Guid.NewGuid(), TenantId = "tenant-gap", ClinicId = clinicId, SessionId = sessionId, SegmentIndex = 2, DurationMs = 10000, StorageKey = $"tenant-gap/{clinicId}/{sessionId}/seg_00002.cez", SizeBytes = 600, Sha256Checksum = "h2", IvBase64 = "i2", TagBase64 = "t2", ReceivedAtUtc = t0.AddSeconds(30) }
            );
            await db.SaveChangesAsync();
        }

        var watchdog = new RecordingSessionWatchdog(provider, config, NullLogger<RecordingSessionWatchdog>.Instance);
        var sweep = await watchdog.SweepStaleSessionsAsync(utcNow: t0.AddSeconds(95));

        sweep.AutoFinalizedCount.Should().Be(1);
        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var session = await verifyDb.TeleconsultRecordingSessions.IgnoreQueryFilters().FirstAsync(s => s.Id == sessionId);
        session.RecordingState.Should().Be("Completed");
        session.HasGaps.Should().BeTrue();
        session.SegmentCount.Should().Be(2);
        session.TotalSizeBytes.Should().Be(1100);
        storage.Files.Should().ContainKey(session.ManifestStorageKey!);
    }

    [Fact]
    public async Task T4_TotalDropout_BeforeAnySegmentUploaded_AutoAbortsWithoutEmptyManifest()
    {
        var (provider, _, storage, config, _) = CreateHarness(idleTimeoutSeconds: 60);
        var clinicId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var t0 = new DateTime(2026, 11, 29, 12, 0, 0, DateTimeKind.Utc);

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            db.TeleconsultRecordingSessions.Add(new TeleconsultRecordingSession
            {
                Id = sessionId,
                TenantId = "tenant-empty",
                ClinicId = clinicId,
                CallId = Guid.NewGuid(),
                PatientId = Guid.NewGuid(),
                PatientName = "Crash Patient",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. Demo",
                ConsentStatus = "Consented",
                RecordingState = "ReadyToRecord",
                PatientConsentAtUtc = t0
            });
            await db.SaveChangesAsync();
        }

        var watchdog = new RecordingSessionWatchdog(provider, config, NullLogger<RecordingSessionWatchdog>.Instance);
        var sweep = await watchdog.SweepStaleSessionsAsync(utcNow: t0.AddSeconds(65));

        sweep.AutoAbortedCount.Should().Be(1);
        sweep.AutoFinalizedCount.Should().Be(0);
        storage.Files.Should().BeEmpty();

        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var session = await verifyDb.TeleconsultRecordingSessions.IgnoreQueryFilters().FirstAsync(s => s.Id == sessionId);
        session.RecordingState.Should().Be("Aborted");
        session.ConsentStatus.Should().Be("Revoked");
        session.ManifestStorageKey.Should().BeNull();

        var audit = await verifyDb.AuditEntries.IgnoreQueryFilters()
            .FirstOrDefaultAsync(a => a.TargetEntityId == sessionId.ToString() && a.Action == "teleconsult.recording.auto_aborted");
        audit.Should().NotBeNull();
    }

    [Fact]
    public async Task T5_ReconnectBefore60Seconds_ExtendsActivityAndPreventsPrematureAutoFinalization()
    {
        var (provider, _, storage, config, _) = CreateHarness(idleTimeoutSeconds: 60);
        var clinicId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var t0 = new DateTime(2026, 11, 29, 12, 0, 0, DateTimeKind.Utc);

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            db.TeleconsultRecordingSessions.Add(new TeleconsultRecordingSession
            {
                Id = sessionId,
                TenantId = "tenant-reconn",
                ClinicId = clinicId,
                CallId = Guid.NewGuid(),
                PatientId = Guid.NewGuid(),
                PatientName = "Reconnect Patient",
                DoctorId = Guid.NewGuid(),
                DoctorName = "Dr. Demo",
                ConsentStatus = "Consented",
                RecordingState = "Recording",
                StartedAtUtc = t0,
                SegmentCount = 1
            });
            db.TeleconsultRecordingSegments.Add(new TeleconsultRecordingSegment
            {
                Id = Guid.NewGuid(),
                TenantId = "tenant-reconn",
                ClinicId = clinicId,
                SessionId = sessionId,
                SegmentIndex = 0,
                DurationMs = 10000,
                StorageKey = $"tenant-reconn/{clinicId}/{sessionId}/seg_00000.cez",
                SizeBytes = 1000,
                Sha256Checksum = "h0",
                IvBase64 = "i0",
                TagBase64 = "t0",
                ReceivedAtUtc = t0.AddSeconds(10)
            });
            await db.SaveChangesAsync();
        }

        var watchdog = new RecordingSessionWatchdog(provider, config, NullLogger<RecordingSessionWatchdog>.Instance);

        // Sweep 1 at +55s (45s idle): stays active!
        var sweep1 = await watchdog.SweepStaleSessionsAsync(utcNow: t0.AddSeconds(55));
        sweep1.StillActiveCount.Should().Be(1);
        sweep1.AutoFinalizedCount.Should().Be(0);

        // Host reconnects and uploads segment 1 at +60s
        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            db.TeleconsultRecordingSegments.Add(new TeleconsultRecordingSegment
            {
                Id = Guid.NewGuid(),
                TenantId = "tenant-reconn",
                ClinicId = clinicId,
                SessionId = sessionId,
                SegmentIndex = 1,
                DurationMs = 10000,
                StorageKey = $"tenant-reconn/{clinicId}/{sessionId}/seg_00001.cez",
                SizeBytes = 1200,
                Sha256Checksum = "h1",
                IvBase64 = "i1",
                TagBase64 = "t1",
                ReceivedAtUtc = t0.AddSeconds(60)
            });
            await db.SaveChangesAsync();
        }

        // Sweep 2 at +105s (only 45s since segment 1): STILL active!
        var sweep2 = await watchdog.SweepStaleSessionsAsync(utcNow: t0.AddSeconds(105));
        sweep2.StillActiveCount.Should().Be(1);
        sweep2.AutoFinalizedCount.Should().Be(0);

        // Sweep 3 at +121s (61s of true silence after segment 1): NOW auto-finalizes with BOTH segments!
        var sweep3 = await watchdog.SweepStaleSessionsAsync(utcNow: t0.AddSeconds(121));
        sweep3.AutoFinalizedCount.Should().Be(1);

        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var finalSession = await verifyDb.TeleconsultRecordingSessions.IgnoreQueryFilters().FirstAsync(s => s.Id == sessionId);
        finalSession.RecordingState.Should().Be("Completed");
        finalSession.SegmentCount.Should().Be(2);
        finalSession.TotalSizeBytes.Should().Be(2200);
        storage.Files.Should().ContainKey(finalSession.ManifestStorageKey!);
    }

    [Fact]
    public async Task T6_MultiTenantDropout_FaultInClinicA_DoesNotBlockAutoFinalizationInClinicB()
    {
        var (provider, _, storage, config, _) = CreateHarness(idleTimeoutSeconds: 60);
        var clinicA = Guid.NewGuid();
        var clinicB = Guid.NewGuid();
        var sessionA = Guid.NewGuid();
        var sessionB = Guid.NewGuid();
        var t0 = new DateTime(2026, 11, 29, 12, 0, 0, DateTimeKind.Utc);

        storage.ShouldFailWrite = key => key.StartsWith($"tenant-a/{clinicA}/", StringComparison.OrdinalIgnoreCase);

        using (var scope = provider.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            foreach (var (tenant, clinic, sid) in new[] { ("tenant-a", clinicA, sessionA), ("tenant-b", clinicB, sessionB) })
            {
                db.TeleconsultRecordingSessions.Add(new TeleconsultRecordingSession
                {
                    Id = sid,
                    TenantId = tenant,
                    ClinicId = clinic,
                    CallId = Guid.NewGuid(),
                    PatientId = Guid.NewGuid(),
                    PatientName = "Patient " + tenant,
                    DoctorId = Guid.NewGuid(),
                    DoctorName = "Dr. Demo",
                    ConsentStatus = "Consented",
                    RecordingState = "Recording",
                    StartedAtUtc = t0
                });
                db.TeleconsultRecordingSegments.Add(new TeleconsultRecordingSegment
                {
                    Id = Guid.NewGuid(),
                    TenantId = tenant,
                    ClinicId = clinic,
                    SessionId = sid,
                    SegmentIndex = 0,
                    DurationMs = 10000,
                    StorageKey = $"{tenant}/{clinic}/{sid}/seg_00000.cez",
                    SizeBytes = 900,
                    Sha256Checksum = "h0",
                    IvBase64 = "i0",
                    TagBase64 = "t0",
                    ReceivedAtUtc = t0.AddSeconds(10)
                });
            }
            await db.SaveChangesAsync();
        }

        var watchdog = new RecordingSessionWatchdog(provider, config, NullLogger<RecordingSessionWatchdog>.Instance);
        var sweep = await watchdog.SweepStaleSessionsAsync(utcNow: t0.AddSeconds(80));

        sweep.InspectedCount.Should().Be(2);
        sweep.ErrorCount.Should().Be(1);
        sweep.AutoFinalizedCount.Should().Be(1);

        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var a = await verifyDb.TeleconsultRecordingSessions.IgnoreQueryFilters().FirstAsync(s => s.Id == sessionA);
        var b = await verifyDb.TeleconsultRecordingSessions.IgnoreQueryFilters().FirstAsync(s => s.Id == sessionB);
        a.RecordingState.Should().Be("Recording"); // Retriable on next sweep
        b.RecordingState.Should().Be("Completed"); // Isolated from Clinic A's storage fault
        storage.Files.Should().ContainKey($"tenant-b/{clinicB}/{sessionB}/manifest.cez");
    }
}
