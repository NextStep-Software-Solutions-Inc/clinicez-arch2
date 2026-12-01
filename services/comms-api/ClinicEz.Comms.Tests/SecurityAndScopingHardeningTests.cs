using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Api.Controllers;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Application.Features.Conversations.Queries;
using ClinicEz.Comms.Application.Features.Messages.Commands;
using ClinicEz.Comms.Application.Features.Reactions.Commands;
using ClinicEz.Comms.Application.Features.Triage.Commands;
using ClinicEz.Comms.Application.Models;
using ClinicEz.Comms.Domain.Entities;
using ClinicEz.Comms.Infrastructure.Hubs;
using ClinicEz.Comms.Infrastructure.Persistence;
using ClinicEz.Comms.Tests.Support;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Security;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicEz.Comms.Tests;

public class SecurityAndScopingHardeningTests
{
    private readonly Mock<ICommsRealtimeNotifier> _notifierMock = new();

    private static ClaimsPrincipal CreatePrincipal(
        string tenantId,
        string? facilityId,
        string staffId,
        string displayName = "Staff Member",
        string? branchId = null,
        params string[] permissions)
    {
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, staffId),
            new("sub", staffId),
            new(ClaimTypes.Name, displayName),
            new("name", displayName)
        };

        if (!string.IsNullOrEmpty(tenantId))
        {
            claims.Add(new Claim("tenant_id", tenantId));
        }

        if (!string.IsNullOrEmpty(facilityId))
        {
            claims.Add(new Claim("facility_id", facilityId));
        }

        if (!string.IsNullOrEmpty(branchId))
        {
            claims.Add(new Claim("branch_id", branchId));
        }

        foreach (var perm in permissions)
        {
            claims.Add(new Claim("permission", perm));
            claims.Add(new Claim("permissions", perm));
        }

        return new ClaimsPrincipal(new ClaimsIdentity(claims, "TestAuth"));
    }

    private static CommsHub CreateHub(CommsDbContext db, ClaimsPrincipal principal, IMediator? mediator = null)
    {
        var contextMock = new Mock<HubCallerContext>();
        contextMock.Setup(c => c.User).Returns(principal);
        contextMock.Setup(c => c.ConnectionId).Returns("conn-sec-test");

        var clientProxyMock = new Mock<ICommsClient>();
        var clientsMock = new Mock<IHubCallerClients<ICommsClient>>();
        clientsMock.Setup(c => c.Group(It.IsAny<string>())).Returns(clientProxyMock.Object);

        var groupManagerMock = new Mock<IGroupManager>();

        return new CommsHub(db, mediator ?? new Mock<IMediator>().Object, NullLogger<CommsHub>.Instance)
        {
            Context = contextMock.Object,
            Groups = groupManagerMock.Object,
            Clients = clientsMock.Object
        };
    }

    private static ConversationsController CreateConversationsController(IMediator mediator, ClaimsPrincipal principal) =>
        new(mediator)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = principal }
            }
        };

    private static MessagesController CreateMessagesController(IMediator mediator, ClaimsPrincipal principal) =>
        new(mediator)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { User = principal }
            }
        };

    private static (Conversation Conversation, Message Message) SeedConversationWithMessage(
        CommsDbContext db,
        string tenantId,
        string facilityId,
        ConversationScope scope,
        RequestStatus status = RequestStatus.Routed,
        string? branchId = null,
        bool requiresAcknowledgement = false,
        params (string ParticipantId, string DisplayName, DateTime? LeftAtUtc)[] participants)
    {
        var conversation = new Conversation
        {
            Id = Guid.NewGuid(),
            TenantId = tenantId,
            FacilityId = facilityId,
            BranchId = branchId,
            Scope = scope,
            Status = status,
            Title = $"{scope} Conversation"
        };

        foreach (var (participantId, displayName, leftAtUtc) in participants)
        {
            conversation.Participants.Add(new Participant
            {
                Id = Guid.NewGuid(),
                ConversationId = conversation.Id,
                TenantId = tenantId,
                ParticipantType = "Staff",
                ParticipantId = participantId,
                DisplayName = displayName,
                Role = "Member",
                LeftAtUtc = leftAtUtc
            });
        }

        var message = new Message
        {
            Id = Guid.NewGuid(),
            ConversationId = conversation.Id,
            Conversation = conversation,
            TenantId = tenantId,
            FacilityId = facilityId,
            Seq = 1,
            SenderType = "Staff",
            SenderId = participants.FirstOrDefault().ParticipantId ?? "staff-sender",
            SenderDisplayName = "Sender",
            ContentText = "Confidential clinical payload",
            State = DeliveryState.Waiting,
            RequiresAcknowledgement = requiresAcknowledgement,
            RetentionDeadlineUtc = DateTime.UtcNow.AddDays(7)
        };

        db.Conversations.Add(conversation);
        db.Messages.Add(message);
        db.SaveChanges();

        return (conversation, message);
    }

    #region 1. CommsHub.GetMessagesAfterSeq Security Hardening

    [Fact]
    public async Task GetMessagesAfterSeq_CrossTenant_ThrowsHubException()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (conversation, _) = SeedConversationWithMessage(db, "tenant-victim", "fac-1", ConversationScope.Facility);

        var attacker = CreatePrincipal("tenant-attacker", "fac-1", "staff-attacker");
        var hub = CreateHub(db, attacker);

        var ex = await Assert.ThrowsAsync<HubException>(() => hub.GetMessagesAfterSeq(conversation.Id, 0));
        Assert.Contains("Cross-tenant access forbidden", ex.Message);
    }

    [Theory]
    [InlineData(ConversationScope.Facility)]
    [InlineData(ConversationScope.PatientFacility)]
    [InlineData(ConversationScope.StaffContext)]
    public async Task GetMessagesAfterSeq_CrossFacility_SameTenant_ThrowsHubException(ConversationScope scope)
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (conversation, _) = SeedConversationWithMessage(db, "tenant-1", "fac-clinic-a", scope, RequestStatus.Routed);

        var otherClinicUser = CreatePrincipal("tenant-1", "fac-clinic-b", "staff-b", permissions: CommsPermissions.MessagingTriage);
        var hub = CreateHub(db, otherClinicUser);

        var ex = await Assert.ThrowsAsync<HubException>(() => hub.GetMessagesAfterSeq(conversation.Id, 0));
        Assert.Contains("Facility mismatch", ex.Message);
    }

    [Fact]
    public async Task GetMessagesAfterSeq_CrossBranch_SameTenant_ThrowsHubException()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (conversation, _) = SeedConversationWithMessage(
            db, "tenant-1", "fac-1", ConversationScope.Branch, branchId: "branch-north");

        var southBranchUser = CreatePrincipal("tenant-1", "fac-1", "staff-south", branchId: "branch-south");
        var hub = CreateHub(db, southBranchUser);

        var ex = await Assert.ThrowsAsync<HubException>(() => hub.GetMessagesAfterSeq(conversation.Id, 0));
        Assert.Contains("Branch mismatch", ex.Message);
    }

    [Fact]
    public async Task GetMessagesAfterSeq_DirectConversation_BlocksOutsiderAndRemovedParticipant_AllowsActiveParticipant()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (conversation, message) = SeedConversationWithMessage(
            db,
            "tenant-1",
            "fac-1",
            ConversationScope.Direct,
            RequestStatus.Routed,
            participants:
            [
                ("staff-alice", "Dr. Alice", null),
                ("staff-bob", "Nurse Bob", null),
                ("staff-former", "Former Member", DateTime.UtcNow.AddHours(-1))
            ]);

        // 1. Non-participant outsider -> blocked
        var outsiderHub = CreateHub(db, CreatePrincipal("tenant-1", "fac-1", "staff-eve"));
        var outsiderEx = await Assert.ThrowsAsync<HubException>(() => outsiderHub.GetMessagesAfterSeq(conversation.Id, 0));
        Assert.Contains("not a participant in this direct conversation", outsiderEx.Message);

        // 2. Removed/former participant (LeftAtUtc != null) -> blocked
        var formerHub = CreateHub(db, CreatePrincipal("tenant-1", "fac-1", "staff-former"));
        var formerEx = await Assert.ThrowsAsync<HubException>(() => formerHub.GetMessagesAfterSeq(conversation.Id, 0));
        Assert.Contains("not a participant in this direct conversation", formerEx.Message);

        // 3. Active participant -> succeeds
        var aliceHub = CreateHub(db, CreatePrincipal("tenant-1", "fac-1", "staff-alice"));
        var messages = await aliceHub.GetMessagesAfterSeq(conversation.Id, 0);
        Assert.Single(messages);
        Assert.Equal(message.Id, messages[0].MessageId);
        Assert.Equal("Confidential clinical payload", messages[0].ContentText);
    }

    [Theory]
    [InlineData(RequestStatus.Submitted)]
    [InlineData(RequestStatus.WithTriage)]
    public async Task GetMessagesAfterSeq_PendingTriagePatientConversation_RequiresTriagePermission(RequestStatus pendingStatus)
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (conversation, message) = SeedConversationWithMessage(
            db, "tenant-1", "fac-1", ConversationScope.PatientFacility, pendingStatus);

        // Non-triage staff -> blocked
        var doctorHub = CreateHub(db, CreatePrincipal("tenant-1", "fac-1", "doctor-1", permissions: CommsPermissions.MessagingRead));
        var ex = await Assert.ThrowsAsync<HubException>(() => doctorHub.GetMessagesAfterSeq(conversation.Id, 0));
        Assert.Contains("pending triage routing", ex.Message);

        // Triage staff with messaging:triage -> allowed
        var triageHub = CreateHub(db, CreatePrincipal("tenant-1", "fac-1", "nurse-triage", permissions: CommsPermissions.MessagingTriage));
        var messages = await triageHub.GetMessagesAfterSeq(conversation.Id, 0);
        Assert.Single(messages);
        Assert.Equal(message.Id, messages[0].MessageId);
    }

    [Fact]
    public async Task GetMessagesAfterSeq_WorkspaceConversation_AllowsDifferentFacilitySameTenant_BlocksCrossTenant()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (conversation, message) = SeedConversationWithMessage(db, "tenant-1", "fac-hq", ConversationScope.Workspace);

        var otherFacSameTenantHub = CreateHub(db, CreatePrincipal("tenant-1", "fac-satellite", "staff-sat"));
        var messages = await otherFacSameTenantHub.GetMessagesAfterSeq(conversation.Id, 0);
        Assert.Single(messages);
        Assert.Equal(message.Id, messages[0].MessageId);

        var otherTenantHub = CreateHub(db, CreatePrincipal("tenant-2", "fac-hq", "staff-other"));
        var ex = await Assert.ThrowsAsync<HubException>(() => otherTenantHub.GetMessagesAfterSeq(conversation.Id, 0));
        Assert.Contains("Cross-tenant access forbidden", ex.Message);
    }

    [Fact]
    public async Task GetMessagesAfterSeq_UnknownConversation_ThrowsHubException()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var hub = CreateHub(db, CreatePrincipal("tenant-1", "fac-1", "staff-1"));

        var ex = await Assert.ThrowsAsync<HubException>(() => hub.GetMessagesAfterSeq(Guid.NewGuid(), 0));
        Assert.Contains("not found", ex.Message);
    }

    #endregion

    #region 2. ConfirmDeliveryCommand Security Hardening

    [Fact]
    public async Task ConfirmDelivery_CrossTenant_ThrowsNotFoundException_AndLeavesStateUnchanged()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(db, "tenant-victim", "fac-1", ConversationScope.Facility);

        var handler = new ConfirmDeliveryCommandHandler(db, _notifierMock.Object);
        var command = new ConfirmDeliveryCommand(
            message.Id,
            TenantId: "tenant-attacker",
            FacilityId: "fac-1",
            StaffId: "staff-attacker");

        await Assert.ThrowsAsync<NotFoundException>(() => handler.Handle(command, CancellationToken.None));

        var reloaded = await db.Messages.FindAsync(message.Id);
        Assert.Equal(DeliveryState.Waiting, reloaded!.State);
        _notifierMock.Verify(n => n.NotifyMessageStateChangedAsync(
            It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<DeliveryState>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task ConfirmDelivery_CrossFacility_ThrowsForbiddenException()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(db, "tenant-1", "fac-1", ConversationScope.Facility);

        var handler = new ConfirmDeliveryCommandHandler(db, _notifierMock.Object);
        var command = new ConfirmDeliveryCommand(
            message.Id,
            TenantId: "tenant-1",
            FacilityId: "fac-2",
            StaffId: "staff-other-clinic");

        var ex = await Assert.ThrowsAsync<ForbiddenException>(() => handler.Handle(command, CancellationToken.None));
        Assert.Contains("Facility mismatch", ex.Message);
        Assert.Equal(DeliveryState.Waiting, (await db.Messages.FindAsync(message.Id))!.State);
    }

    [Fact]
    public async Task ConfirmDelivery_DirectConversation_BlocksNonParticipant_AllowsParticipant()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(
            db,
            "tenant-1",
            "fac-1",
            ConversationScope.Direct,
            participants:
            [
                ("staff-alice", "Dr. Alice", null),
                ("staff-bob", "Nurse Bob", null)
            ]);

        var handler = new ConfirmDeliveryCommandHandler(db, _notifierMock.Object);

        // Non-participant -> rejected
        var outsiderCommand = new ConfirmDeliveryCommand(
            message.Id,
            TenantId: "tenant-1",
            FacilityId: "fac-1",
            StaffId: "staff-eve");

        var ex = await Assert.ThrowsAsync<ForbiddenException>(() => handler.Handle(outsiderCommand, CancellationToken.None));
        Assert.Contains("not a participant", ex.Message);
        Assert.Equal(DeliveryState.Waiting, (await db.Messages.FindAsync(message.Id))!.State);

        // Authorized participant -> succeeds
        var bobCommand = new ConfirmDeliveryCommand(
            message.Id,
            TenantId: "tenant-1",
            FacilityId: "fac-1",
            StaffId: "staff-bob");

        var confirmed = await handler.Handle(bobCommand, CancellationToken.None);
        Assert.True(confirmed);
        Assert.Equal(DeliveryState.Received, (await db.Messages.FindAsync(message.Id))!.State);
    }

    [Fact]
    public async Task ConfirmDelivery_AlreadyReceived_CrossTenantStillThrowsNotFound_NoOracleLeak()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(db, "tenant-victim", "fac-1", ConversationScope.Facility);
        message.State = DeliveryState.Received;
        await db.SaveChangesAsync();

        var handler = new ConfirmDeliveryCommandHandler(db, _notifierMock.Object);
        var command = new ConfirmDeliveryCommand(message.Id, TenantId: "tenant-attacker", FacilityId: "fac-1", StaffId: "attacker");

        await Assert.ThrowsAsync<NotFoundException>(() => handler.Handle(command, CancellationToken.None));
    }

    [Fact]
    public async Task CommsHub_ConfirmDelivery_PassesAuthenticatedClaims_AndWrapsForbiddenAsHubException()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(db, "tenant-1", "fac-1", ConversationScope.Facility);
        var confirmHandler = new ConfirmDeliveryCommandHandler(db, _notifierMock.Object);

        var mediatorMock = new Mock<IMediator>();
        mediatorMock
            .Setup(m => m.Send(It.IsAny<ConfirmDeliveryCommand>(), It.IsAny<CancellationToken>()))
            .Returns<ConfirmDeliveryCommand, CancellationToken>((cmd, ct) => confirmHandler.Handle(cmd, ct));

        var wrongFacilityHub = CreateHub(db, CreatePrincipal("tenant-1", "fac-2", "staff-2"), mediatorMock.Object);
        var hubEx = await Assert.ThrowsAsync<HubException>(() => wrongFacilityHub.ConfirmDelivery(message.Id));
        Assert.Contains("Facility mismatch", hubEx.Message);

        var authorizedHub = CreateHub(db, CreatePrincipal("tenant-1", "fac-1", "staff-1"), mediatorMock.Object);
        await authorizedHub.ConfirmDelivery(message.Id);
        Assert.Equal(DeliveryState.Received, (await db.Messages.FindAsync(message.Id))!.State);
    }

    [Fact]
    public async Task MessagesController_ConfirmDelivery_EnforcesAuthenticatedTenant_EvenWithSpoofedRecipientPartyAddress()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(db, "tenant-victim", "fac-1", ConversationScope.Facility);
        var confirmHandler = new ConfirmDeliveryCommandHandler(db, _notifierMock.Object);

        var mediatorMock = new Mock<IMediator>();
        mediatorMock
            .Setup(m => m.Send(It.IsAny<ConfirmDeliveryCommand>(), It.IsAny<CancellationToken>()))
            .Returns<ConfirmDeliveryCommand, CancellationToken>((cmd, ct) => confirmHandler.Handle(cmd, ct));

        var attackerPrincipal = CreatePrincipal("tenant-attacker", "fac-1", "staff-attacker");
        var controller = CreateMessagesController(mediatorMock.Object, attackerPrincipal);

        // Even if attacker supplies RecipientPartyAddress in HTTP JSON body, JWT TenantId is passed so tenant guard fires
        await Assert.ThrowsAsync<NotFoundException>(() =>
            controller.ConfirmDelivery(message.Id, new ConfirmDeliveryRequest("cloud:spoofed", DateTime.UtcNow), CancellationToken.None));

        Assert.Equal(DeliveryState.Waiting, (await db.Messages.FindAsync(message.Id))!.State);
    }

    #endregion

    #region 3. AcknowledgeMessageCommand Security Hardening

    [Fact]
    public async Task AcknowledgeMessage_CrossTenantOrMissingTenant_ThrowsNotFoundException()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(
            db, "tenant-victim", "fac-1", ConversationScope.Facility, requiresAcknowledgement: true);

        var handler = new AcknowledgeMessageCommandHandler(db, _notifierMock.Object);

        // Cross-tenant attempt
        await Assert.ThrowsAsync<NotFoundException>(() => handler.Handle(
            new AcknowledgeMessageCommand(message.Id, Guid.NewGuid(), "Attacker", TenantId: "tenant-attacker", FacilityId: "fac-1", StaffId: "attacker"),
            CancellationToken.None));

        // Missing/empty TenantId fails closed
        await Assert.ThrowsAsync<NotFoundException>(() => handler.Handle(
            new AcknowledgeMessageCommand(message.Id, Guid.NewGuid(), "Anon", TenantId: ""),
            CancellationToken.None));

        Assert.False((await db.Messages.FindAsync(message.Id))!.IsAcknowledged);
    }

    [Fact]
    public async Task AcknowledgeMessage_CrossFacility_ThrowsForbiddenException()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(
            db, "tenant-1", "fac-1", ConversationScope.Facility, requiresAcknowledgement: true);

        var handler = new AcknowledgeMessageCommandHandler(db, _notifierMock.Object);

        var ex = await Assert.ThrowsAsync<ForbiddenException>(() => handler.Handle(
            new AcknowledgeMessageCommand(message.Id, Guid.NewGuid(), "Clinic B Staff", TenantId: "tenant-1", FacilityId: "fac-2", StaffId: "staff-b"),
            CancellationToken.None));

        Assert.Contains("Facility mismatch", ex.Message);
        Assert.False((await db.Messages.FindAsync(message.Id))!.IsAcknowledged);
    }

    [Fact]
    public async Task AcknowledgeMessage_DirectConversation_BlocksNonParticipant_AllowsActiveParticipant()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(
            db,
            "tenant-1",
            "fac-1",
            ConversationScope.Direct,
            requiresAcknowledgement: true,
            participants:
            [
                ("staff-alice", "Dr. Alice", null),
                ("staff-bob", "Nurse Bob", null)
            ]);

        var handler = new AcknowledgeMessageCommandHandler(db, _notifierMock.Object);

        // Outsider blocked
        var ex = await Assert.ThrowsAsync<ForbiddenException>(() => handler.Handle(
            new AcknowledgeMessageCommand(message.Id, Guid.NewGuid(), "Eve", TenantId: "tenant-1", FacilityId: "fac-1", StaffId: "staff-eve"),
            CancellationToken.None));
        Assert.Contains("not a participant", ex.Message);
        Assert.False((await db.Messages.FindAsync(message.Id))!.IsAcknowledged);

        // Participant succeeds
        var bobAccountId = Guid.NewGuid();
        var acked = await handler.Handle(
            new AcknowledgeMessageCommand(message.Id, bobAccountId, "Nurse Bob", TenantId: "tenant-1", FacilityId: "fac-1", StaffId: "staff-bob"),
            CancellationToken.None);

        Assert.True(acked);
        var updated = await db.Messages.FindAsync(message.Id);
        Assert.True(updated!.IsAcknowledged);
        Assert.Equal(bobAccountId, updated.AcknowledgedByAccountId);
    }

    [Fact]
    public async Task AcknowledgeMessage_PendingTriage_WithoutPermission_ThrowsForbiddenException()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(
            db, "tenant-1", "fac-1", ConversationScope.PatientFacility, RequestStatus.WithTriage, requiresAcknowledgement: true);

        var handler = new AcknowledgeMessageCommandHandler(db, _notifierMock.Object);

        var ex = await Assert.ThrowsAsync<ForbiddenException>(() => handler.Handle(
            new AcknowledgeMessageCommand(message.Id, Guid.NewGuid(), "Doctor", TenantId: "tenant-1", FacilityId: "fac-1", StaffId: "doctor-1", HasTriagePermission: false),
            CancellationToken.None));
        Assert.Contains("pending triage routing", ex.Message);

        // Triage staff succeeds
        var ok = await handler.Handle(
            new AcknowledgeMessageCommand(message.Id, Guid.NewGuid(), "Triage Nurse", TenantId: "tenant-1", FacilityId: "fac-1", StaffId: "nurse-triage", HasTriagePermission: true),
            CancellationToken.None);
        Assert.True(ok);
    }

    [Fact]
    public async Task CommsHubAndMessagesController_Acknowledge_PassAuthenticatedClaims()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(
            db,
            "tenant-1",
            "fac-1",
            ConversationScope.Direct,
            requiresAcknowledgement: true,
            participants: [("staff-alice", "Dr. Alice", null)]);

        var ackHandler = new AcknowledgeMessageCommandHandler(db, _notifierMock.Object);
        var mediatorMock = new Mock<IMediator>();
        mediatorMock
            .Setup(m => m.Send(It.IsAny<AcknowledgeMessageCommand>(), It.IsAny<CancellationToken>()))
            .Returns<AcknowledgeMessageCommand, CancellationToken>((cmd, ct) => ackHandler.Handle(cmd, ct));

        // Hub outsider -> HubException
        var outsiderHub = CreateHub(db, CreatePrincipal("tenant-1", "fac-1", "staff-eve", "Eve"), mediatorMock.Object);
        await Assert.ThrowsAsync<HubException>(() => outsiderHub.AcknowledgeMessage(message.Id));

        // Controller cross-tenant -> NotFoundException
        var crossTenantController = CreateMessagesController(mediatorMock.Object, CreatePrincipal("tenant-2", "fac-1", "staff-alice", "Fake Alice"));
        await Assert.ThrowsAsync<NotFoundException>(() => crossTenantController.Acknowledge(message.Id, CancellationToken.None));

        // Controller authorized participant -> 200 OK
        var aliceController = CreateMessagesController(mediatorMock.Object, CreatePrincipal("tenant-1", "fac-1", "staff-alice", "Dr. Alice"));
        var okResult = await aliceController.Acknowledge(message.Id, CancellationToken.None);
        Assert.IsType<OkObjectResult>(okResult);
        Assert.True((await db.Messages.FindAsync(message.Id))!.IsAcknowledged);
    }

    #endregion

    #region 4. SendReactionCommand Security Hardening

    [Fact]
    public async Task SendReaction_CrossTenant_ThrowsNotFoundException_AndDoesNotPersistReaction()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(db, "tenant-victim", "fac-1", ConversationScope.Facility);

        var handler = new SendReactionCommandHandler(db, _notifierMock.Object);
        var cmd = new SendReactionCommand(message.Id, "staff-attacker", "Attacker", "thumbs_up", TenantId: "tenant-attacker", FacilityId: "fac-1");

        await Assert.ThrowsAsync<NotFoundException>(() => handler.Handle(cmd, CancellationToken.None));
        Assert.Empty(await db.MessageReactions.ToListAsync());
    }

    [Fact]
    public async Task SendReaction_CrossFacility_ThrowsForbiddenException()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(db, "tenant-1", "fac-1", ConversationScope.Facility);

        var handler = new SendReactionCommandHandler(db, _notifierMock.Object);
        var cmd = new SendReactionCommand(message.Id, "staff-fac2", "Clinic B Staff", "heart", TenantId: "tenant-1", FacilityId: "fac-2");

        var ex = await Assert.ThrowsAsync<ForbiddenException>(() => handler.Handle(cmd, CancellationToken.None));
        Assert.Contains("Facility mismatch", ex.Message);
        Assert.Empty(await db.MessageReactions.ToListAsync());
    }

    [Fact]
    public async Task SendReaction_DirectConversation_BlocksNonParticipantAndRemovedParticipant_AllowsActiveParticipant()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(
            db,
            "tenant-1",
            "fac-1",
            ConversationScope.Direct,
            participants:
            [
                ("staff-alice", "Dr. Alice", null),
                ("staff-bob", "Nurse Bob", null),
                ("staff-former", "Former", DateTime.UtcNow.AddMinutes(-5))
            ]);

        var handler = new SendReactionCommandHandler(db, _notifierMock.Object);

        // Outsider -> ForbiddenException
        await Assert.ThrowsAsync<ForbiddenException>(() => handler.Handle(
            new SendReactionCommand(message.Id, "staff-eve", "Eve", "thumbs_up", TenantId: "tenant-1", FacilityId: "fac-1"),
            CancellationToken.None));

        // Former participant -> ForbiddenException
        await Assert.ThrowsAsync<ForbiddenException>(() => handler.Handle(
            new SendReactionCommand(message.Id, "staff-former", "Former", "thumbs_up", TenantId: "tenant-1", FacilityId: "fac-1"),
            CancellationToken.None));

        Assert.Empty(await db.MessageReactions.ToListAsync());

        // Active participant -> succeeds
        var added = await handler.Handle(
            new SendReactionCommand(message.Id, "staff-bob", "Nurse Bob", "thumbs_up", TenantId: "tenant-1", FacilityId: "fac-1"),
            CancellationToken.None);

        Assert.True(added);
        Assert.Single(await db.MessageReactions.ToListAsync());
    }

    [Fact]
    public async Task CommsHubAndMessagesController_SendReaction_PassAuthenticatedClaims()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (_, message) = SeedConversationWithMessage(
            db,
            "tenant-1",
            "fac-1",
            ConversationScope.Direct,
            participants: [("staff-alice", "Dr. Alice", null)]);

        var reactionHandler = new SendReactionCommandHandler(db, _notifierMock.Object);
        var mediatorMock = new Mock<IMediator>();
        mediatorMock
            .Setup(m => m.Send(It.IsAny<SendReactionCommand>(), It.IsAny<CancellationToken>()))
            .Returns<SendReactionCommand, CancellationToken>((cmd, ct) => reactionHandler.Handle(cmd, ct));

        // Hub outsider -> HubException
        var outsiderHub = CreateHub(db, CreatePrincipal("tenant-1", "fac-1", "staff-eve", "Eve"), mediatorMock.Object);
        await Assert.ThrowsAsync<HubException>(() => outsiderHub.SendReaction(message.Id, "heart"));

        // Controller cross-facility -> ForbiddenException
        var otherFacController = CreateMessagesController(mediatorMock.Object, CreatePrincipal("tenant-1", "fac-2", "staff-alice", "Dr. Alice"));
        await Assert.ThrowsAsync<ForbiddenException>(() => otherFacController.SendReaction(message.Id, new SendReactionRequest("heart"), CancellationToken.None));

        // Controller authorized participant -> 200 OK
        var aliceController = CreateMessagesController(mediatorMock.Object, CreatePrincipal("tenant-1", "fac-1", "staff-alice", "Dr. Alice"));
        var okResult = await aliceController.SendReaction(message.Id, new SendReactionRequest("heart"), CancellationToken.None);
        Assert.IsType<OkObjectResult>(okResult);
        Assert.Single(await db.MessageReactions.ToListAsync());
    }

    #endregion

    #region 5. ConversationsController.GetList & GetConversationByIdQuery Cross-Facility Hardening

    [Fact]
    public async Task ConversationsController_GetList_CrossFacilityQueryOverride_Returns403Forbidden()
    {
        var mediatorMock = new Mock<IMediator>();
        var principal = CreatePrincipal("tenant-1", "fac-clinic-a", "staff-a");
        var controller = CreateConversationsController(mediatorMock.Object, principal);

        // Attacker tries to enumerate Clinic B's conversations by passing ?facilityId=fac-clinic-b
        var actionResult = await controller.GetList(
            facilityId: "fac-clinic-b",
            participantId: null,
            scope: null,
            CancellationToken.None);

        var objectResult = Assert.IsType<ObjectResult>(actionResult.Result);
        Assert.Equal(StatusCodes.Status403Forbidden, objectResult.StatusCode);

        // Mediator MUST never even be invoked on cross-facility override
        mediatorMock.Verify(
            m => m.Send(It.IsAny<GetConversationsQuery>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task ConversationsController_GetList_OmittingFacilityQueryParam_EnforcesAuthenticatedJwtFacilityId()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (facAConv, _) = SeedConversationWithMessage(db, "tenant-1", "fac-clinic-a", ConversationScope.Facility);
        var (facBConv, _) = SeedConversationWithMessage(db, "tenant-1", "fac-clinic-b", ConversationScope.Facility);
        var (workspaceConv, _) = SeedConversationWithMessage(db, "tenant-1", "fac-hq", ConversationScope.Workspace);

        var queryHandler = new GetConversationsQueryHandler(db);
        var mediatorMock = new Mock<IMediator>();
        mediatorMock
            .Setup(m => m.Send(It.IsAny<GetConversationsQuery>(), It.IsAny<CancellationToken>()))
            .Returns<GetConversationsQuery, CancellationToken>((q, ct) => queryHandler.Handle(q, ct));

        var principal = CreatePrincipal("tenant-1", "fac-clinic-a", "staff-a");
        var controller = CreateConversationsController(mediatorMock.Object, principal);

        // Caller omits facilityId query param — controller MUST enforce JWT facility_id ("fac-clinic-a")
        var actionResult = await controller.GetList(facilityId: null, participantId: null, scope: null, CancellationToken.None);

        var okResult = Assert.IsType<OkObjectResult>(actionResult.Result);
        var conversations = Assert.IsAssignableFrom<IReadOnlyList<ConversationDto>>(okResult.Value);

        Assert.Contains(conversations, c => c.Id == facAConv.Id);
        Assert.Contains(conversations, c => c.Id == workspaceConv.Id);
        Assert.DoesNotContain(conversations, c => c.Id == facBConv.Id);

        mediatorMock.Verify(
            m => m.Send(It.Is<GetConversationsQuery>(q => q.TenantId == "tenant-1" && q.FacilityId == "fac-clinic-a"), It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task ConversationsController_GetList_MatchingFacilityQueryParam_Succeeds()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (facAConv, _) = SeedConversationWithMessage(db, "tenant-1", "fac-clinic-a", ConversationScope.Facility);
        SeedConversationWithMessage(db, "tenant-1", "fac-clinic-b", ConversationScope.Facility);

        var queryHandler = new GetConversationsQueryHandler(db);
        var mediatorMock = new Mock<IMediator>();
        mediatorMock
            .Setup(m => m.Send(It.IsAny<GetConversationsQuery>(), It.IsAny<CancellationToken>()))
            .Returns<GetConversationsQuery, CancellationToken>((q, ct) => queryHandler.Handle(q, ct));

        var principal = CreatePrincipal("tenant-1", "fac-clinic-a", "staff-a");
        var controller = CreateConversationsController(mediatorMock.Object, principal);

        var actionResult = await controller.GetList(facilityId: "fac-clinic-a", participantId: null, scope: null, CancellationToken.None);

        var okResult = Assert.IsType<OkObjectResult>(actionResult.Result);
        var conversations = Assert.IsAssignableFrom<IReadOnlyList<ConversationDto>>(okResult.Value);
        Assert.Single(conversations);
        Assert.Equal(facAConv.Id, conversations[0].Id);
    }

    [Theory]
    [InlineData(ConversationScope.Facility)]
    [InlineData(ConversationScope.PatientFacility)]
    [InlineData(ConversationScope.StaffContext)]
    [InlineData(ConversationScope.Direct)]
    public async Task GetConversationByIdQuery_CrossFacilityWithinSameTenant_ReturnsNull(ConversationScope scope)
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (conversation, _) = SeedConversationWithMessage(
            db,
            "tenant-1",
            "fac-clinic-a",
            scope,
            RequestStatus.Routed,
            participants: [("staff-user", "Staff User", null)]);

        var handler = new GetConversationByIdQueryHandler(db);

        // Same tenant, DIFFERENT facility -> rejected (null)
        var crossFacilityResult = await handler.Handle(
            new GetConversationByIdQuery(conversation.Id, "tenant-1", "staff-user", FacilityId: "fac-clinic-b"),
            CancellationToken.None);
        Assert.Null(crossFacilityResult);

        // Same tenant, SAME facility -> allowed
        var sameFacilityResult = await handler.Handle(
            new GetConversationByIdQuery(conversation.Id, "tenant-1", "staff-user", FacilityId: "fac-clinic-a"),
            CancellationToken.None);
        Assert.NotNull(sameFacilityResult);
        Assert.Equal(conversation.Id, sameFacilityResult.Id);
    }

    [Fact]
    public async Task GetConversationByIdQuery_WorkspaceConversation_AllowsCrossFacilityWithinSameTenant_BlocksOtherTenant()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (workspaceConv, _) = SeedConversationWithMessage(db, "tenant-1", "fac-hq", ConversationScope.Workspace);

        var handler = new GetConversationByIdQueryHandler(db);

        var sameTenantOtherFac = await handler.Handle(
            new GetConversationByIdQuery(workspaceConv.Id, "tenant-1", "staff-b", FacilityId: "fac-satellite"),
            CancellationToken.None);
        Assert.NotNull(sameTenantOtherFac);

        var otherTenant = await handler.Handle(
            new GetConversationByIdQuery(workspaceConv.Id, "tenant-2", "staff-b", FacilityId: "fac-hq"),
            CancellationToken.None);
        Assert.Null(otherTenant);
    }

    [Fact]
    public async Task GetConversationByIdQuery_DirectConversation_NullOrNonParticipantStaffId_ReturnsNull()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (directConv, _) = SeedConversationWithMessage(
            db,
            "tenant-1",
            "fac-1",
            ConversationScope.Direct,
            participants: [("staff-alice", "Dr. Alice", null)]);

        var handler = new GetConversationByIdQueryHandler(db);

        Assert.Null(await handler.Handle(new GetConversationByIdQuery(directConv.Id, "tenant-1", StaffId: null, FacilityId: "fac-1"), CancellationToken.None));
        Assert.Null(await handler.Handle(new GetConversationByIdQuery(directConv.Id, "tenant-1", StaffId: "staff-eve", FacilityId: "fac-1"), CancellationToken.None));
        Assert.NotNull(await handler.Handle(new GetConversationByIdQuery(directConv.Id, "tenant-1", StaffId: "staff-alice", FacilityId: "fac-1"), CancellationToken.None));
    }

    [Fact]
    public async Task ConversationsController_GetById_EnforcesJwtFacilityId_ReturnsNotFoundForOtherFacility()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (facAConv, _) = SeedConversationWithMessage(db, "tenant-1", "fac-clinic-a", ConversationScope.Facility);

        var byIdHandler = new GetConversationByIdQueryHandler(db);
        var mediatorMock = new Mock<IMediator>();
        mediatorMock
            .Setup(m => m.Send(It.IsAny<GetConversationByIdQuery>(), It.IsAny<CancellationToken>()))
            .Returns<GetConversationByIdQuery, CancellationToken>((q, ct) => byIdHandler.Handle(q, ct));

        // Clinic B caller attempting direct ID lookup of Clinic A conversation -> 404 NotFound
        var clinicBController = CreateConversationsController(mediatorMock.Object, CreatePrincipal("tenant-1", "fac-clinic-b", "staff-b"));
        var notFoundAction = await clinicBController.GetById(facAConv.Id, CancellationToken.None);
        Assert.IsType<NotFoundResult>(notFoundAction.Result);

        // Clinic A caller -> 200 OK
        var clinicAController = CreateConversationsController(mediatorMock.Object, CreatePrincipal("tenant-1", "fac-clinic-a", "staff-a"));
        var okAction = await clinicAController.GetById(facAConv.Id, CancellationToken.None);
        var okResult = Assert.IsType<OkObjectResult>(okAction.Result);
        var dto = Assert.IsType<ConversationDto>(okResult.Value);
        Assert.Equal(facAConv.Id, dto.Id);
    }

    [Fact]
    public async Task ReopenConversationCommand_StaffArchiveRecovery_RecoversArchivedDirectAndFacilityThreads_AndBlocksUnauthorized()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var (directArchived, _) = SeedConversationWithMessage(
            db,
            "tenant-1",
            "fac-clinic-a",
            ConversationScope.Direct,
            RequestStatus.Closed,
            participants: [("staff-alice", "Dr. Alice", null), ("staff-bob", "Dr. Bob", null)]);
        directArchived.ClosedAtUtc = DateTime.UtcNow.AddMinutes(-10);

        var (facilityArchived, _) = SeedConversationWithMessage(
            db,
            "tenant-1",
            "fac-clinic-a",
            ConversationScope.Facility,
            RequestStatus.Closed);
        facilityArchived.ClosedAtUtc = DateTime.UtcNow.AddMinutes(-5);
        await db.SaveChangesAsync();

        var notifierMock = new Mock<ICommsRealtimeNotifier>();
        var handler = new ReopenConversationCommandHandler(db, notifierMock.Object);

        // Non-participant cannot recover someone else's archived Direct conversation
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            handler.Handle(
                new ReopenConversationCommand(
                    directArchived.Id,
                    "tenant-1",
                    Guid.Empty,
                    false,
                    "Unauthorized recovery",
                    ReopenedByStaffId: "staff-eve",
                    ReopenedByStaffName: "Eve",
                    FacilityId: "fac-clinic-a"),
                CancellationToken.None));

        // Cross-facility staff cannot recover another facility's archived Facility conversation
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            handler.Handle(
                new ReopenConversationCommand(
                    facilityArchived.Id,
                    "tenant-1",
                    Guid.Empty,
                    false,
                    "Cross-facility recovery",
                    ReopenedByStaffId: "staff-other",
                    ReopenedByStaffName: "Other Clinic Staff",
                    FacilityId: "fac-clinic-b"),
                CancellationToken.None));

        // Authorized Direct participant recovers archived Direct thread cleanly
        var recoveredDirect = await handler.Handle(
            new ReopenConversationCommand(
                directArchived.Id,
                "tenant-1",
                Guid.Empty,
                false,
                "Continuing clinical coordination",
                ReopenedByStaffId: "staff-alice",
                ReopenedByStaffName: "Dr. Alice",
                FacilityId: "fac-clinic-a"),
            CancellationToken.None);

        Assert.Equal(RequestStatus.Submitted, recoveredDirect.Status);
        Assert.Null(recoveredDirect.ClosedAtUtc);
        Assert.Equal(1, recoveredDirect.ReopenCount);

        // Authorized same-facility staff recovers archived Facility channel cleanly
        var recoveredFacility = await handler.Handle(
            new ReopenConversationCommand(
                facilityArchived.Id,
                "tenant-1",
                Guid.Empty,
                false,
                "Reopening nursing shift channel",
                ReopenedByStaffId: "staff-alice",
                ReopenedByStaffName: "Dr. Alice",
                FacilityId: "fac-clinic-a"),
            CancellationToken.None);

        Assert.Equal(RequestStatus.Submitted, recoveredFacility.Status);
        Assert.Null(recoveredFacility.ClosedAtUtc);
    }

    #endregion
}
