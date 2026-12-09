using System;
using System.Collections.Concurrent;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Application.Features.Communications;
using ClinicEz.Patient.Application.Features.Communications.Commands;
using ClinicEz.Patient.Application.Tests.Interop;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Infrastructure;
using ClinicEz.Patient.Infrastructure.BackgroundServices;
using ClinicEz.Patient.Infrastructure.Interop;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Security;
using FluentAssertions;
using Hangfire;
using Hangfire.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Patient.Application.Tests.Comms;

public class StagedAttachmentCleanupTests
{
    private static async Task<Guid> SeedPatientAsync(PatientInteropHarness harness, string clerkUserId)
    {
        var patientId = Guid.NewGuid();
        await harness.WithDbAsync(async db =>
        {
            db.Patients.Add(new Domain.Entities.Patient
            {
                Id = patientId,
                ClerkUserId = clerkUserId,
                FirstName = "Clara",
                LastName = "Santos",
                ClinicEzId = $"CE-{patientId.ToString("N")[..8]}"
            });
            await db.SaveChangesAsync();
        });
        return patientId;
    }

    private static PatientMessageAttachment CreateAttachment(Guid patientId, string storageKey, Guid? messageId = null) =>
        new()
        {
            Id = Guid.NewGuid(),
            MessageId = messageId,
            PatientId = patientId,
            FileName = "scan.jpg",
            ContentType = "image/jpeg",
            FileSizeBytes = 1024,
            StorageKey = storageKey,
            IsClean = true,
            ScanStatus = "Clean",
            EncryptionAlgorithm = "AES-256-GCM",
            EncryptionIvBase64 = "AAAAAAAAAAAAAAAA",
            EncryptionTagBase64 = "BBBBBBBBBBBBBBBBBBBBBB==",
            WrappedKeyJson = "{}"
        };

    [Fact]
    public async Task DeleteStagedPatientAttachmentCommand_DeletesOwnedUnlinkedAttachmentFromStorageAndDb()
    {
        using var harness = new PatientInteropHarness();
        const string ownerUser = "user_staged_del_1";
        var patientId = await SeedPatientAsync(harness, ownerUser);
        var storageKey = $"comms/attachments/{patientId}/{Guid.NewGuid():N}/scan.jpg";
        var staged = CreateAttachment(patientId, storageKey);

        await harness.WithDbAsync(async db =>
        {
            db.PatientMessageAttachments.Add(staged);
            await db.SaveChangesAsync();
        });

        using var scope = harness.Provider.CreateScope();
        var handler = scope.ServiceProvider.GetRequiredService<MediatR.ISender>();
        var result = await handler.Send(new DeleteStagedPatientAttachmentCommand(staged.Id, ownerUser));

        result.Should().BeTrue();
        await harness.Storage.Received(1).DeleteAsync(storageKey, Arg.Any<CancellationToken>());

        await harness.WithDbAsync(async db =>
        {
            var found = await db.PatientMessageAttachments.IgnoreQueryFilters().FirstOrDefaultAsync(a => a.Id == staged.Id);
            found.Should().BeNull();
        });
    }

    [Fact]
    public async Task DeleteStagedPatientAttachmentCommand_WhenAlreadyLinkedToSentMessage_ThrowsConflictAndKeepsObject()
    {
        using var harness = new PatientInteropHarness();
        const string ownerUser = "user_staged_del_2";
        var patientId = await SeedPatientAsync(harness, ownerUser);
        var convId = Guid.NewGuid();
        var msgId = Guid.NewGuid();
        var storageKey = $"comms/attachments/{patientId}/{Guid.NewGuid():N}/sent.jpg";
        var linked = CreateAttachment(patientId, storageKey, messageId: msgId);

        await harness.WithDbAsync(async db =>
        {
            db.PatientConversations.Add(new PatientConversation
            {
                Id = convId,
                PatientId = patientId,
                HomeTenantId = "tenant-1",
                HomeFacilityId = "fac-1",
                HomeFacilityType = "Clinic",
                FacilityName = "Nextstep OPD",
                Category = MessageCategory.PostVisitFollowUp,
                Status = RequestStatus.Routed
            });
            db.PatientMessages.Add(new PatientMessage
            {
                Id = msgId,
                ConversationId = convId,
                Seq = 1,
                ClientMessageId = Guid.NewGuid(),
                SenderType = "Patient",
                ContentText = "Sent",
                DeliveryState = DeliveryState.Received,
                CreatedAtUtc = DateTime.UtcNow,
                RetentionDeadlineUtc = DateTime.UtcNow.AddDays(7)
            });
            db.PatientMessageAttachments.Add(linked);
            await db.SaveChangesAsync();
        });

        using var scope = harness.Provider.CreateScope();
        var sender = scope.ServiceProvider.GetRequiredService<MediatR.ISender>();

        await Assert.ThrowsAsync<ConflictException>(() =>
            sender.Send(new DeleteStagedPatientAttachmentCommand(linked.Id, ownerUser)));

        await harness.Storage.DidNotReceive().DeleteAsync(Arg.Any<string>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task DeleteStagedPatientAttachmentCommand_WhenUnauthorizedUserOrMissing_ThrowsExpectedException()
    {
        using var harness = new PatientInteropHarness();
        var patientId = await SeedPatientAsync(harness, "user_owner_3");
        var storageKey = $"comms/attachments/{patientId}/{Guid.NewGuid():N}/secret.jpg";
        var staged = CreateAttachment(patientId, storageKey);

        await harness.WithDbAsync(async db =>
        {
            db.PatientMessageAttachments.Add(staged);
            await db.SaveChangesAsync();
        });

        using var scope = harness.Provider.CreateScope();
        var sender = scope.ServiceProvider.GetRequiredService<MediatR.ISender>();

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            sender.Send(new DeleteStagedPatientAttachmentCommand(staged.Id, "user_intruder")));
        await Assert.ThrowsAsync<NotFoundException>(() =>
            sender.Send(new DeleteStagedPatientAttachmentCommand(Guid.NewGuid(), "user_owner_3")));

        await harness.Storage.DidNotReceive().DeleteAsync(Arg.Any<string>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task StagedAttachmentCleanupSweeper_PurgesOnlyExpiredUnlinkedAttachments_AndHandlesStorageErrorsGracefully()
    {
        using var harness = new PatientInteropHarness();
        var patientId = await SeedPatientAsync(harness, "user_sweeper_1");
        var convId = Guid.NewGuid();
        var msgId = Guid.NewGuid();

        var expiredKey = $"comms/attachments/{patientId}/{Guid.NewGuid():N}/expired.jpg";
        var alreadyGoneKey = $"comms/attachments/{patientId}/{Guid.NewGuid():N}/gone.jpg";
        var transientErrorKey = $"comms/attachments/{patientId}/{Guid.NewGuid():N}/transient.jpg";
        var freshKey = $"comms/attachments/{patientId}/{Guid.NewGuid():N}/fresh.jpg";
        var sentKey = $"comms/attachments/{patientId}/{Guid.NewGuid():N}/sent.jpg";

        var expired = CreateAttachment(patientId, expiredKey);
        var alreadyGone = CreateAttachment(patientId, alreadyGoneKey);
        var transientErr = CreateAttachment(patientId, transientErrorKey);
        var fresh = CreateAttachment(patientId, freshKey);
        var sent = CreateAttachment(patientId, sentKey, messageId: msgId);

        await harness.WithDbAsync(async db =>
        {
            db.PatientConversations.Add(new PatientConversation
            {
                Id = convId,
                PatientId = patientId,
                HomeTenantId = "tenant-1",
                HomeFacilityId = "fac-1",
                HomeFacilityType = "Clinic",
                FacilityName = "Nextstep OPD",
                Category = MessageCategory.PostVisitFollowUp,
                Status = RequestStatus.Routed
            });
            db.PatientMessages.Add(new PatientMessage
            {
                Id = msgId,
                ConversationId = convId,
                Seq = 1,
                ClientMessageId = Guid.NewGuid(),
                SenderType = "Patient",
                ContentText = "Attached",
                DeliveryState = DeliveryState.Received,
                CreatedAtUtc = DateTime.UtcNow,
                RetentionDeadlineUtc = DateTime.UtcNow.AddDays(7)
            });
            db.PatientMessageAttachments.AddRange(expired, alreadyGone, transientErr, fresh, sent);
            await db.SaveChangesAsync();
        });

        var now = DateTime.UtcNow;
        await harness.WithDbAsync(async db =>
        {
            foreach (var oldAtt in new[] { expired, alreadyGone, transientErr, sent })
            {
                var tracked = await db.PatientMessageAttachments.FirstAsync(a => a.Id == oldAtt.Id);
                tracked.CreatedAt = now.AddHours(-30);
            }
            var trackedFresh = await db.PatientMessageAttachments.FirstAsync(a => a.Id == fresh.Id);
            trackedFresh.CreatedAt = now.AddHours(-2);
            await db.SaveChangesAsync();
        });

        harness.Storage.DeleteAsync(alreadyGoneKey, Arg.Any<CancellationToken>())
            .Returns(_ => Task.FromException(new FileNotFoundException("Already removed", alreadyGoneKey)));
        harness.Storage.DeleteAsync(transientErrorKey, Arg.Any<CancellationToken>())
            .Returns(_ => Task.FromException(new InvalidOperationException("Transient R2 outage")));

        var sweeper = new StagedAttachmentCleanupSweeper(
            harness.Provider,
            NullLogger<StagedAttachmentCleanupSweeper>.Instance,
            TimeSpan.FromHours(24));

        var purged = await sweeper.SweepExpiredStagedAttachmentsAsync(now);
        purged.Should().Be(2);

        await harness.Storage.Received(1).DeleteAsync(expiredKey, Arg.Any<CancellationToken>());
        await harness.Storage.Received(1).DeleteAsync(alreadyGoneKey, Arg.Any<CancellationToken>());
        await harness.Storage.Received(1).DeleteAsync(transientErrorKey, Arg.Any<CancellationToken>());
        await harness.Storage.DidNotReceive().DeleteAsync(freshKey, Arg.Any<CancellationToken>());
        await harness.Storage.DidNotReceive().DeleteAsync(sentKey, Arg.Any<CancellationToken>());

        await harness.WithDbAsync(async db =>
        {
            (await db.PatientMessageAttachments.AnyAsync(a => a.Id == expired.Id)).Should().BeFalse();
            (await db.PatientMessageAttachments.AnyAsync(a => a.Id == alreadyGone.Id)).Should().BeFalse();
            (await db.PatientMessageAttachments.AnyAsync(a => a.Id == transientErr.Id)).Should().BeTrue("Transient error must keep DB row for retry");
            (await db.PatientMessageAttachments.AnyAsync(a => a.Id == fresh.Id)).Should().BeTrue();
            (await db.PatientMessageAttachments.AnyAsync(a => a.Id == sent.Id)).Should().BeTrue();
        });
    }

    [Fact]
    public void CommsAttachmentHelpers_GeneratesZeroPhiCezAndPartCezStorageKeys()
    {
        var patientId = Guid.NewGuid();
        var attachmentId = Guid.NewGuid();
        const string sourceKey = "tenants/t1/clinics/c1/comms/attachments/2026/12/patient-juan-secret.pdf";

        var stagedKey = CommsAttachmentHelpers.ComputeStagedStorageKey(patientId, attachmentId);
        var inboundKey = CommsAttachmentHelpers.ComputeInboundStorageKey(patientId, sourceKey, "Juan_Dela_Cruz_Lab.pdf");
        var chunkKey = CommsAttachmentHelpers.ComputeChunkStorageKey(patientId, sourceKey, 0);

        stagedKey.Should().Be($"comms/attachments/{patientId}/{attachmentId:N}.cez");
        inboundKey.Should().StartWith($"comms/attachments/{patientId}/").And.EndWith(".cez");
        inboundKey.Should().NotContain("Juan_Dela_Cruz_Lab").And.NotContain(".pdf");
        chunkKey.Should().StartWith($"comms/chunks/{patientId}/").And.EndWith("/0000.part.cez");
    }

    [Fact]
    public async Task CommsAttachmentChunkInteropHandler_SealsChunksAndStoresFinalEncryptedCezWithoutFilename()
    {
        using var harness = new PatientInteropHarness();
        var patientId = await SeedPatientAsync(harness, "user_chunk_cez");
        var attachmentId = Guid.NewGuid();
        var sourceKey = "tenants/t1/clinics/c1/comms/attachments/2026/12/secret.pdf";
        var part1 = "ChunkOnePlaintext"u8.ToArray();
        var part2 = "ChunkTwoPlaintext"u8.ToArray();
        var combined = part1.Concat(part2).ToArray();
        var sha = Convert.ToHexString(SHA256.HashData(combined)).ToLowerInvariant();

        var r2 = new ConcurrentDictionary<string, byte[]>();
        harness.Storage.SaveEncryptedAsync(Arg.Any<string>(), Arg.Any<byte[]>(), Arg.Any<CancellationToken>())
            .Returns(call =>
            {
                var k = call.ArgAt<string>(0);
                r2[k] = call.ArgAt<byte[]>(1);
                return k;
            });
        harness.Storage.ObjectExistsAsync(Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(call => r2.ContainsKey(call.ArgAt<string>(0)));
        harness.Storage.DownloadAsync(Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(call => r2[call.ArgAt<string>(0)]);
        harness.Storage.DeleteAsync(Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(call =>
            {
                r2.TryRemove(call.ArgAt<string>(0), out _);
                return Task.CompletedTask;
            });

        var context = new InteropMessageContext(new InteropEnvelope
        {
            MessageId = Guid.NewGuid(),
            Type = InteropTypes.CommsAttachmentChunk,
            From = Party.ForFacility("t1", "c1", FacilityType.Clinic, InteropServices.Comms),
            To = Party.ForPatient(patientId.ToString()),
            CorrelationId = attachmentId
        });

        using var scope = harness.Provider.CreateScope();
        var handler = scope.ServiceProvider.GetRequiredService<CommsAttachmentChunkInteropHandler>();
        var convId = Guid.NewGuid();
        var msgId = Guid.NewGuid();

        // 1. Deliver chunk 0 -> sealed with SealedChunkEnvelope under .part.cez
        await handler.HandleAsync(new CommsAttachmentChunkPayload(
            AttachmentKey: sourceKey,
            ConversationId: convId,
            MessageId: msgId,
            TenantId: "t1",
            FacilityId: "c1",
            FacilityType: "Clinic",
            PatientId: patientId,
            FileName: "Juan_Dela_Cruz_Labs.pdf",
            ContentType: "application/pdf",
            TotalSizeBytes: combined.Length,
            HashSha256: sha,
            ChunkIndex: 0,
            TotalChunks: 2,
            ContentBase64: Convert.ToBase64String(part1)), context, CancellationToken.None);

        var chunk0Key = CommsAttachmentHelpers.ComputeChunkStorageKey(patientId, sourceKey, 0);
        r2.Should().ContainKey(chunk0Key);
        chunk0Key.Should().EndWith(".part.cez");
        r2[chunk0Key].Should().NotEqual(part1);
        SealedChunkEnvelope.TryUnseal(r2[chunk0Key], out _).Should().BeTrue();

        // 2. Deliver chunk 1 -> reassembles, encrypts final .cez object without filename, cleans .part.cez chunks
        await handler.HandleAsync(new CommsAttachmentChunkPayload(
            AttachmentKey: sourceKey,
            ConversationId: convId,
            MessageId: msgId,
            TenantId: "t1",
            FacilityId: "c1",
            FacilityType: "Clinic",
            PatientId: patientId,
            FileName: "Juan_Dela_Cruz_Labs.pdf",
            ContentType: "application/pdf",
            TotalSizeBytes: combined.Length,
            HashSha256: sha,
            ChunkIndex: 1,
            TotalChunks: 2,
            ContentBase64: Convert.ToBase64String(part2)), context, CancellationToken.None);

        var finalKey = CommsAttachmentHelpers.ComputeInboundStorageKey(patientId, sourceKey);
        finalKey.Should().EndWith(".cez").And.NotContain("Juan_Dela_Cruz_Labs");
        r2.Should().ContainKey(finalKey);
        r2.Keys.Should().NotContain(k => k.EndsWith(".part.cez", StringComparison.Ordinal));

        await harness.WithDbAsync(async db =>
        {
            var saved = await db.PatientMessageAttachments.SingleAsync(a => a.StorageKey == finalKey);
            saved.FileName.Should().Be("Juan_Dela_Cruz_Labs.pdf");
            saved.EncryptionAlgorithm.Should().Be("AES-256-GCM");

            using var verifyScope = harness.Provider.CreateScope();
            var crypto = verifyScope.ServiceProvider.GetRequiredService<IPatientEncryptionService>();
            var decrypted = await crypto.DecryptAsync(
                patientId,
                r2[finalKey],
                saved.EncryptionIvBase64!,
                saved.EncryptionTagBase64!,
                saved.WrappedKeyJson!);
            decrypted.Should().Equal(combined);
        });
    }

    [Fact]
    public void BothSweepers_ConfigureHangfireRetryAndConcurrencyAttributes_AndAreNotHostedServices()
    {
        typeof(DeliveryRetentionSweeper).IsAssignableTo(typeof(IHostedService)).Should().BeFalse();
        typeof(StagedAttachmentCleanupSweeper).IsAssignableTo(typeof(IHostedService)).Should().BeFalse();

        var deliveryRun = typeof(DeliveryRetentionSweeper).GetMethod(nameof(DeliveryRetentionSweeper.RunAsync))!;
        deliveryRun.GetCustomAttributes(typeof(AutomaticRetryAttribute), false).Cast<AutomaticRetryAttribute>()
            .Should().ContainSingle().Which.Attempts.Should().Be(3);
        deliveryRun.GetCustomAttributes(typeof(DisableConcurrentExecutionAttribute), false)
            .Should().ContainSingle();
        deliveryRun.GetCustomAttributes(typeof(JobDisplayNameAttribute), false).Cast<JobDisplayNameAttribute>()
            .Should().ContainSingle().Which.DisplayName.Should().NotBeNullOrWhiteSpace();

        var cleanupRun = typeof(StagedAttachmentCleanupSweeper).GetMethod(nameof(StagedAttachmentCleanupSweeper.RunAsync))!;
        cleanupRun.GetCustomAttributes(typeof(AutomaticRetryAttribute), false).Cast<AutomaticRetryAttribute>()
            .Should().ContainSingle().Which.Attempts.Should().Be(5);
        cleanupRun.GetCustomAttributes(typeof(DisableConcurrentExecutionAttribute), false)
            .Should().ContainSingle();
        cleanupRun.GetCustomAttributes(typeof(JobDisplayNameAttribute), false).Cast<JobDisplayNameAttribute>()
            .Should().ContainSingle().Which.DisplayName.Should().NotBeNullOrWhiteSpace();
    }

    [Fact]
    public async Task StagedAttachmentCleanupSweeper_RunAsync_ThrowsOnTransientStorageErrorToTriggerHangfireRetry_WhileCommittingSucceededDeletions()
    {
        using var harness = new PatientInteropHarness();
        var patientId = await SeedPatientAsync(harness, "user_sweeper_retry");
        var okKey = $"comms/attachments/{patientId}/{Guid.NewGuid():N}.cez";
        var failKey = $"comms/attachments/{patientId}/{Guid.NewGuid():N}.cez";
        var okAtt = CreateAttachment(patientId, okKey);
        var failAtt = CreateAttachment(patientId, failKey);

        await harness.WithDbAsync(async db =>
        {
            db.PatientMessageAttachments.AddRange(okAtt, failAtt);
            await db.SaveChangesAsync();
        });

        await harness.WithDbAsync(async db =>
        {
            foreach (var item in new[] { okAtt, failAtt })
            {
                var tracked = await db.PatientMessageAttachments.FirstAsync(a => a.Id == item.Id);
                tracked.CreatedAt = DateTime.UtcNow.AddHours(-30);
            }
            await db.SaveChangesAsync();
        });

        harness.Storage.DeleteAsync(failKey, Arg.Any<CancellationToken>())
            .Returns(_ => Task.FromException(new InvalidOperationException("Transient storage timeout")));

        var sweeper = new StagedAttachmentCleanupSweeper(
            harness.Provider,
            NullLogger<StagedAttachmentCleanupSweeper>.Instance,
            TimeSpan.FromHours(24));

        await Assert.ThrowsAsync<InvalidOperationException>(() => sweeper.RunAsync(CancellationToken.None));

        await harness.WithDbAsync(async db =>
        {
            (await db.PatientMessageAttachments.AnyAsync(a => a.Id == okAtt.Id)).Should().BeFalse();
            (await db.PatientMessageAttachments.AnyAsync(a => a.Id == failAtt.Id)).Should().BeTrue();
        });
    }

    [Fact]
    public void RegisterPatientRecurringJobs_RegistersDeliveryAndStagedAttachmentCronJobsWithHangfire()
    {
        var recurringJobs = Substitute.For<IRecurringJobManager>();
        var services = new ServiceCollection();
        services.AddSingleton(recurringJobs);
        using var provider = services.BuildServiceProvider();

        var config = new ConfigurationBuilder().Build();
        ClinicEz.Patient.Infrastructure.DependencyInjection.RegisterPatientRecurringJobs(provider, config);

        recurringJobs.Received(1).AddOrUpdate(
            ClinicEz.Patient.Infrastructure.DependencyInjection.DeliveryRetentionJobId,
            Arg.Is<Job>(j => j.Type == typeof(DeliveryRetentionSweeper) && j.Method.Name == nameof(DeliveryRetentionSweeper.RunAsync)),
            Cron.Minutely(),
            Arg.Is<RecurringJobOptions>(o => o.TimeZone == TimeZoneInfo.Utc));

        recurringJobs.Received(1).AddOrUpdate(
            ClinicEz.Patient.Infrastructure.DependencyInjection.StagedAttachmentCleanupJobId,
            Arg.Is<Job>(j => j.Type == typeof(StagedAttachmentCleanupSweeper) && j.Method.Name == nameof(StagedAttachmentCleanupSweeper.RunAsync)),
            Cron.Hourly(),
            Arg.Is<RecurringJobOptions>(o => o.TimeZone == TimeZoneInfo.Utc));
    }
}
