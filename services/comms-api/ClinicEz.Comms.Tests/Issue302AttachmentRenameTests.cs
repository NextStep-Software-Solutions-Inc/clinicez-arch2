using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Comms.Application.Common.Helpers;
using ClinicEz.Comms.Application.Common.Interfaces;
using ClinicEz.Comms.Domain.Entities;
using ClinicEz.Comms.Domain.Enums;
using ClinicEz.Comms.Infrastructure.Messaging.Handlers;
using ClinicEz.Comms.Tests.Support;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicEz.Comms.Tests;

public class Issue302AttachmentRenameTests
{
    private const string TenantId = "tenant-nextstep";
    private const string FacilityId = "11111111-1111-1111-1111-111111111111";

    [Fact]
    public void SanitizeInboundFileName_PreservesReadableName_AndCapsAt120CharsWithExtensionIntact()
    {
        Assert.Equal(
            "Lab Result - Nov 2026.pdf",
            CommsAttachmentTransferHelper.SanitizeInboundFileName("Lab Result - Nov 2026.pdf"));

        Assert.Equal(
            "etc passwd.jpg",
            CommsAttachmentTransferHelper.SanitizeInboundFileName("../../etc/passwd.jpg"));

        var overlong = new string('B', 180) + ".pdf";
        var sanitized = CommsAttachmentTransferHelper.SanitizeInboundFileName(overlong, 120);
        Assert.Equal(120, sanitized.Length);
        Assert.EndsWith(".pdf", sanitized, StringComparison.Ordinal);
    }

    [Fact]
    public async Task CommsMessageSubmitHandler_PersistsRenamedFileNameAsSafeFileName_ForClinicAppDisplay()
    {
        var db = TestDbContextFactory.CreateInMemory();
        var notifier = new Mock<ICommsRealtimeNotifier>();
        var publisher = new Mock<IInteropPublisher>();
        var convId = Guid.NewGuid();
        var patientId = Guid.NewGuid();

        db.Conversations.Add(new Conversation
        {
            Id = convId,
            TenantId = TenantId,
            FacilityId = FacilityId,
            Scope = ConversationScope.PatientFacility,
            Kind = ConversationKind.PatientTriage,
            PatientId = patientId,
            Status = RequestStatus.Routed,
            LastSeq = 1,
            MessageCount = 1,
        });
        await db.SaveChangesAsync();

        var handler = new CommsMessageSubmitHandler(
            db,
            notifier.Object,
            publisher.Object,
            NullLogger<CommsMessageSubmitHandler>.Instance);

        var payload = new CommsMessageSubmitPayload(
            ClientMessageId: Guid.NewGuid(),
            ConversationId: convId,
            TenantId: TenantId,
            FacilityId: FacilityId,
            SenderType: "Patient",
            SenderId: patientId,
            SenderDisplayName: "Justine Mae Tabasan",
            ContentText: "Attached lab results",
            Visibility: MessageVisibility.Public,
            RequiresAcknowledgement: false,
            Attachments:
            [
                new CommsAttachmentReference(
                    FileKey: $"comms/attachments/{patientId}/att1/EPRESS_12345.pdf",
                    FileName: "Lab Result - Nov 2026.pdf",
                    ContentType: "application/pdf",
                    SizeBytes: 24576,
                    HashSha256: "abc123")
            ],
            ClientSentAtUtc: DateTime.UtcNow,
            RetentionDeadlineUtc: DateTime.UtcNow.AddDays(7));

        var ctx = new InteropMessageContext(new InteropEnvelope
        {
            MessageId = Guid.NewGuid(),
            Type = InteropTypes.CommsMessageSubmit,
            From = Party.ForPatient(patientId.ToString()),
            To = Party.ForFacility(TenantId, FacilityId, FacilityType.Clinic, InteropServices.Comms),
            CorrelationId = convId,
        });

        await handler.HandleAsync(payload, ctx, CancellationToken.None);

        var savedAtt = await db.MessageAttachments.IgnoreQueryFilters().SingleAsync();
        Assert.Equal("Lab Result - Nov 2026.pdf", savedAtt.SafeFileName);
        Assert.Equal("Lab Result - Nov 2026.pdf", savedAtt.OriginalFileName);
    }
}
