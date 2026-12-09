using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Features.Communications.Queries;
using ClinicEz.Patient.Application.Tests.Interop;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Interfaces;
using ClinicEz.Patient.Infrastructure.Services;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop.Contracts;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.PixelFormats;
using Xunit;

namespace ClinicEz.Patient.Application.Tests.Comms;

public class PatientThreadPaginationAndThumbnailTests
{
    [Fact]
    public async Task GetPatientConversationMessagesQuery_PaginatesChronologically_EvenWithDuplicateSeq()
    {
        using var harness = new PatientInteropHarness();
        var patientId = Guid.NewGuid();
        var convId = Guid.NewGuid();
        const string clerkUserId = "user_paginated_thread_1";
        var baseTime = new DateTime(2026, 12, 1, 8, 0, 0, DateTimeKind.Utc);

        await harness.WithDbAsync(async db =>
        {
            db.Patients.Add(new Domain.Entities.Patient
            {
                Id = patientId,
                ClerkUserId = clerkUserId,
                FirstName = "Elena",
                LastName = "Ramos",
                ClinicEzId = "CE-ELENA-01"
            });

            db.PatientConversations.Add(new PatientConversation
            {
                Id = convId,
                PatientId = patientId,
                HomeTenantId = "tenant-1",
                HomeFacilityId = "fac-1",
                HomeFacilityType = "Clinic",
                FacilityName = "Nextstep OPD",
                Category = MessageCategory.PostVisitFollowUp,
                Subject = "Follow Up",
                Status = RequestStatus.Routed,
                UnreadCount = 2,
                OpenedAtUtc = baseTime
            });

            // Create 45 messages with occasional duplicate Seq values (simulating concurrent patient/staff sends)
            for (var i = 1; i <= 45; i++)
            {
                db.PatientMessages.Add(new PatientMessage
                {
                    Id = Guid.NewGuid(),
                    ConversationId = convId,
                    Seq = i == 22 ? 21 : i, // duplicate Seq=21
                    ClientMessageId = Guid.NewGuid(),
                    SenderType = i % 2 == 0 ? "Staff" : "Patient",
                    SenderName = i % 2 == 0 ? "Dr. Reyes" : "Elena Ramos",
                    ContentText = $"Message #{i}",
                    DeliveryState = DeliveryState.Received,
                    CreatedAtUtc = baseTime.AddMinutes(i),
                    RetentionDeadlineUtc = baseTime.AddDays(7)
                });
            }

            await db.SaveChangesAsync();
        });

        var handler = new GetPatientConversationMessagesQueryHandler(
            harness.Provider.GetRequiredService<IPatientRepository>(),
            harness.Provider.GetRequiredService<IPatientCommunicationsRepository>(),
            harness.Provider.GetRequiredService<IUnitOfWork>());

        // 1. Initial page returns the 30 latest messages (#16..#45) in ascending order
        var page1 = await handler.Handle(
            new GetPatientConversationMessagesQuery(convId, clerkUserId, Limit: 30),
            CancellationToken.None);

        page1.Items.Should().HaveCount(30);
        page1.HasMore.Should().BeTrue();
        page1.NextBeforeMessageId.Should().Be(page1.Items[0].Id);
        page1.Items[0].ContentText.Should().Be("Message #16");
        page1.Items[^1].ContentText.Should().Be("Message #45");

        // Unread count should be reset
        await harness.WithDbAsync(async db =>
        {
            var conv = await db.PatientConversations.FindAsync(convId);
            conv!.UnreadCount.Should().Be(0);
        });

        // 2. Second page using beforeMessageId returns the remaining 15 older messages (#1..#15)
        var page2 = await handler.Handle(
            new GetPatientConversationMessagesQuery(
                convId,
                clerkUserId,
                BeforeSeq: page1.NextBeforeSeq,
                BeforeMessageId: page1.NextBeforeMessageId,
                Limit: 30),
            CancellationToken.None);

        page2.Items.Should().HaveCount(15);
        page2.HasMore.Should().BeFalse();
        page2.NextBeforeMessageId.Should().BeNull();
        page2.Items[0].ContentText.Should().Be("Message #1");
        page2.Items[^1].ContentText.Should().Be("Message #15");

        // Combined pages contain all 45 distinct messages without duplicates or gaps
        var combined = page2.Items.Concat(page1.Items).Select(m => m.ContentText).ToList();
        combined.Should().HaveCount(45);
        combined.Distinct().Should().HaveCount(45);
    }

    [Fact]
    public async Task GetPatientConversationMessagesQuery_ForbidsUnauthorizedUser()
    {
        using var harness = new PatientInteropHarness();
        var patientId = Guid.NewGuid();
        var convId = Guid.NewGuid();

        await harness.WithDbAsync(async db =>
        {
            db.Patients.Add(new Domain.Entities.Patient
            {
                Id = patientId,
                ClerkUserId = "owner_clerk_1",
                FirstName = "Ana",
                LastName = "Cruz",
                ClinicEzId = "CE-ANA-02"
            });
            db.Patients.Add(new Domain.Entities.Patient
            {
                Id = Guid.NewGuid(),
                ClerkUserId = "stranger_clerk_2",
                FirstName = "Eve",
                LastName = "Stranger",
                ClinicEzId = "CE-EVE-03"
            });
            db.PatientConversations.Add(new PatientConversation
            {
                Id = convId,
                PatientId = patientId,
                HomeTenantId = "t1",
                HomeFacilityId = "f1",
                HomeFacilityType = "Clinic",
                FacilityName = "Clinic A",
                Category = MessageCategory.Other,
                Subject = "Private",
                Status = RequestStatus.Routed
            });
            await db.SaveChangesAsync();
        });

        var handler = new GetPatientConversationMessagesQueryHandler(
            harness.Provider.GetRequiredService<IPatientRepository>(),
            harness.Provider.GetRequiredService<IPatientCommunicationsRepository>(),
            harness.Provider.GetRequiredService<IUnitOfWork>());

        var act = async () => await handler.Handle(
            new GetPatientConversationMessagesQuery(convId, "stranger_clerk_2"),
            CancellationToken.None);

        await act.Should().ThrowAsync<ForbiddenException>();
    }

    [Fact]
    public async Task GetPatientConversationDetailQuery_SupportsMetadataOnlyMode_WhenIncludeMessagesIsFalse()
    {
        using var harness = new PatientInteropHarness();
        var patientId = Guid.NewGuid();
        var convId = Guid.NewGuid();
        const string clerkUserId = "user_meta_only_1";

        await harness.WithDbAsync(async db =>
        {
            db.Patients.Add(new Domain.Entities.Patient
            {
                Id = patientId,
                ClerkUserId = clerkUserId,
                FirstName = "Marco",
                LastName = "Vega",
                ClinicEzId = "CE-MARCO-01"
            });
            db.PatientConversations.Add(new PatientConversation
            {
                Id = convId,
                PatientId = patientId,
                HomeTenantId = "t1",
                HomeFacilityId = "f1",
                HomeFacilityType = "Clinic",
                FacilityName = "Nextstep OPD",
                Category = MessageCategory.Other,
                Subject = "Checkup",
                Status = RequestStatus.Routed
            });
            db.PatientMessages.Add(new PatientMessage
            {
                Id = Guid.NewGuid(),
                ConversationId = convId,
                Seq = 1,
                ClientMessageId = Guid.NewGuid(),
                SenderType = "Patient",
                SenderName = "Marco Vega",
                ContentText = "Hello",
                DeliveryState = DeliveryState.Received,
                CreatedAtUtc = DateTime.UtcNow,
                RetentionDeadlineUtc = DateTime.UtcNow.AddDays(7)
            });
            await db.SaveChangesAsync();
        });

        var handler = new GetPatientConversationDetailQueryHandler(
            harness.Provider.GetRequiredService<IPatientRepository>(),
            harness.Provider.GetRequiredService<IPatientCommunicationsRepository>(),
            harness.Provider.GetRequiredService<IUnitOfWork>());

        var metadataOnly = await handler.Handle(
            new GetPatientConversationDetailQuery(convId, clerkUserId, IncludeMessages: false),
            CancellationToken.None);
        metadataOnly.FacilityName.Should().Be("Nextstep OPD");
        metadataOnly.Messages.Should().BeEmpty();

        var full = await handler.Handle(
            new GetPatientConversationDetailQuery(convId, clerkUserId, IncludeMessages: true),
            CancellationToken.None);
        full.Messages.Should().HaveCount(1);
    }

    [Fact]
    public void ImageConversionService_TryGenerateThumbnail_DownscalesLargeImageAndSkipsNonImages()
    {
        var svc = new ImageConversionService(NullLogger<ImageConversionService>.Instance);

        using var srcImage = new Image<Rgba32>(1280, 960);
        using var srcStream = new MemoryStream();
        srcImage.SaveAsPng(srcStream);
        var pngBytes = srcStream.ToArray();

        var ok = svc.TryGenerateThumbnail(pngBytes, "image/png", 320, out var thumbBytes, out var thumbMime);
        ok.Should().BeTrue();
        thumbMime.Should().Be("image/webp");
        thumbBytes.Should().NotBeEmpty();

        using var decoded = Image.Load(thumbBytes);
        decoded.Width.Should().Be(320);
        decoded.Height.Should().Be(240);

        var pdfOk = svc.TryGenerateThumbnail(new byte[] { 0x25, 0x50, 0x44, 0x46 }, "application/pdf", 320, out _, out _);
        pdfOk.Should().BeFalse();
    }
}
