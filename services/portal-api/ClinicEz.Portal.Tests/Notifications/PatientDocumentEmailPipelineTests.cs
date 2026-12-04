using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Portal.Application.Features.Notifications;
using ClinicEz.Portal.Application.Interfaces;
using ClinicEz.Portal.Domain.Entities;
using ClinicEz.Portal.Infrastructure.Notifications;
using ClinicEz.Portal.Infrastructure.Persistence;
using ClinicEz.Portal.Tests.Support;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using MimeKit;
using Xunit;

namespace ClinicEz.Portal.Tests.Notifications;

public class PatientDocumentEmailPipelineTests : IDisposable
{
    private readonly ApplicationDbContext _context = TestSupport.NewContext();
    private readonly RecordingEmailSender _sender = new();
    private readonly Guid _tenantId = Guid.NewGuid();
    private readonly Facility _facility;

    public PatientDocumentEmailPipelineTests()
    {
        _facility = new Facility
        {
            Id = Guid.NewGuid(),
            TenantId = _tenantId,
            Name = "St. Jude Family Clinic",
            FacilityType = FacilityType.Clinic,
            Status = FacilityStatus.Active
        };
        _context.Facilities.Add(_facility);
        _context.SaveChanges();
    }

    public void Dispose()
    {
        _context.Database.EnsureDeleted();
        _context.Dispose();
    }

    private Party FacilityParty => Party.ForFacility(_tenantId.ToString(), _facility.Id.ToString(), FacilityType.Clinic);

    private static NotificationEmailRequestedPayload ValidDocumentEmail(
        string to = "patient@example.com",
        List<EmailAttachmentDto>? attachments = null,
        EmailDeliveryContextDto? deliveryContext = null) => new()
    {
        To = to,
        Subject = "Your Signed Clinic Documents from St. Jude Family Clinic",
        TemplateKey = EmailTemplateKeys.ClinicPatientDocuments,
        FromFacilityName = "St. Jude Family Clinic",
        Model = new Dictionary<string, string>
        {
            ["patientName"] = "Maria Santos",
            ["clinicName"] = "St. Jude Family Clinic",
            ["documentDate"] = "December 04, 2026",
            ["documentList"] = "Electronic Prescription (Ref: RX-20261204-0001)\nMedical Certificate (Ref: MC-20261204-0001)",
            ["clinicContact"] = "Tel: (02) 8876-5432"
        },
        Attachments = attachments ??
        [
            new EmailAttachmentDto
            {
                FileName = "Prescription-RX-20261204-0001.pdf",
                ContentType = "application/pdf",
                ContentBase64 = Convert.ToBase64String("%PDF-1.4 sample-rx"u8.ToArray())
            }
        ],
        DeliveryContext = deliveryContext ?? new EmailDeliveryContextDto
        {
            RequestedByStaffId = Guid.NewGuid(),
            RequestedByName = "Dr. Cruz",
            DocumentSummary = "Prescription RX-20261204-0001",
            SourceType = "Prescription",
            SourceId = Guid.NewGuid().ToString(),
            PatientId = Guid.NewGuid()
        }
    };

    // ----- 1. Template rendering & RA 10173 PHI minimization -----

    [Fact]
    public void TemplateRenderer_ClinicPatientDocuments_RendersHtmlAndTextAndEncodesHtml()
    {
        var renderer = new EmailTemplateRenderer();
        var rendered = renderer.Render(EmailTemplateKeys.ClinicPatientDocuments, "Your Signed Clinic Documents", new Dictionary<string, string>
        {
            ["patientName"] = "Maria <script>alert(1)</script> Santos",
            ["clinicName"] = "St. Jude & Sons Clinic",
            ["documentDate"] = "December 04, 2026",
            ["documentList"] = "Electronic Prescription (Ref: RX-001)\nMedical Certificate (Ref: MC-001)",
            ["clinicContact"] = "Tel: (02) 8876-5432",
            ["noticeNote"] = "PDEA S2 wet signature reminder."
        });

        Assert.DoesNotContain("<script>", rendered.Html);
        Assert.Contains("&lt;script&gt;", rendered.Html);
        Assert.Contains("St. Jude &amp; Sons Clinic", rendered.Html);
        Assert.Contains("Electronic Prescription (Ref: RX-001)", rendered.Html);
        Assert.Contains("Medical Certificate (Ref: MC-001)", rendered.Html);
        Assert.Contains("RA 10173", rendered.Html);
        Assert.Contains("PDEA S2 wet signature reminder.", rendered.Html);

        Assert.Contains("Maria <script>alert(1)</script> Santos", rendered.Text);
        Assert.Contains("- Electronic Prescription (Ref: RX-001)", rendered.Text);
        Assert.Contains("RA 10173", rendered.Text);
    }

    [Fact]
    public void TemplateRenderer_ClinicPatientDocuments_ThrowsWhenRequiredFieldsMissing()
    {
        var renderer = new EmailTemplateRenderer();
        Assert.Throws<EmailTemplateException>(() =>
            renderer.Render(EmailTemplateKeys.ClinicPatientDocuments, "Your Signed Clinic Documents", new Dictionary<string, string>
            {
                ["patientName"] = "Maria Santos"
            }));
    }

    // ----- 2. EmailAttachmentValidator -----

    [Fact]
    public void AttachmentValidator_AcceptsValidPdfAndImageAttachmentsAndSanitizesFileNames()
    {
        var attachments = new List<EmailAttachmentDto>
        {
            new()
            {
                FileName = "../../evil\r\nPrescription;1.pdf",
                ContentType = "application/pdf; charset=binary",
                ContentBase64 = Convert.ToBase64String("%PDF-1.4"u8.ToArray())
            },
            new()
            {
                FileName = "LabScan.png",
                ContentType = "image/png",
                ContentBase64 = Convert.ToBase64String(new byte[] { 0x89, 0x50, 0x4E, 0x47 })
            }
        };

        var ok = EmailAttachmentValidator.TryValidateAndDecode(
            EmailTemplateKeys.ClinicPatientDocuments,
            attachments,
            out var decoded,
            out var error);

        Assert.True(ok, error);
        Assert.NotNull(decoded);
        Assert.Equal(2, decoded!.Count);
        Assert.DoesNotContain("/", decoded[0].FileName);
        Assert.DoesNotContain("\r", decoded[0].FileName);
        Assert.DoesNotContain("\n", decoded[0].FileName);
        Assert.Equal("application/pdf", decoded[0].ContentType);
        Assert.Equal("image/png", decoded[1].ContentType);
    }

    [Fact]
    public void AttachmentValidator_RejectsDisallowedTemplateAndDisallowedMimeAndOversizedPayload()
    {
        var singlePdf = new List<EmailAttachmentDto>
        {
            new()
            {
                FileName = "rx.pdf",
                ContentType = "application/pdf",
                ContentBase64 = Convert.ToBase64String("%PDF-1.4"u8.ToArray())
            }
        };

        Assert.False(EmailAttachmentValidator.TryValidateAndDecode(
            EmailTemplateKeys.StaffInvitation, singlePdf, out _, out var templateErr));
        Assert.Contains("does not permit", templateErr);

        var badMime = new List<EmailAttachmentDto>
        {
            new()
            {
                FileName = "payload.zip",
                ContentType = "application/zip",
                ContentBase64 = Convert.ToBase64String(new byte[] { 1, 2, 3 })
            }
        };
        Assert.False(EmailAttachmentValidator.TryValidateAndDecode(
            EmailTemplateKeys.ClinicPatientDocuments, badMime, out _, out var mimeErr));
        Assert.Contains("not allowed", mimeErr);

        var tooMany = Enumerable.Range(0, 11).Select(i => new EmailAttachmentDto
        {
            FileName = $"doc-{i}.pdf",
            ContentType = "application/pdf",
            ContentBase64 = Convert.ToBase64String("%PDF"u8.ToArray())
        }).ToList();
        Assert.False(EmailAttachmentValidator.TryValidateAndDecode(
            EmailTemplateKeys.ClinicPatientDocuments, tooMany, out _, out var countErr));
        Assert.Contains("maximum allowed is 10", countErr);

        var oversized = new List<EmailAttachmentDto>
        {
            new()
            {
                FileName = "huge.pdf",
                ContentType = "application/pdf",
                ContentBase64 = Convert.ToBase64String(new byte[EmailAttachmentValidator.MaxTotalDecodedBytes + 1])
            }
        };
        Assert.False(EmailAttachmentValidator.TryValidateAndDecode(
            EmailTemplateKeys.ClinicPatientDocuments, oversized, out _, out var sizeErr));
        Assert.Contains("5 MB", sizeErr);
    }

    // ----- 3. SmtpEmailSender MIME multi-attachment construction -----

    [Fact]
    public void SmtpEmailSender_BuildMimeMessage_AttachesMultiplePdfFilesIntact()
    {
        var rxBytes = Encoding.UTF8.GetBytes("%PDF-1.4 prescription-content");
        var mcBytes = Encoding.UTF8.GetBytes("%PDF-1.4 medcert-content");

        var message = new EmailMessage(
            To: "patient@example.com",
            Subject: "Your Signed Clinic Documents",
            HtmlBody: "<p>Hello</p>",
            TextBody: "Hello",
            FromDisplayName: "St. Jude Clinic",
            Attachments:
            [
                new EmailAttachment("Prescription-RX-001.pdf", "application/pdf", rxBytes),
                new EmailAttachment("MedicalCertificate-MC-001.pdf", "application/pdf", mcBytes)
            ]);

        var mime = SmtpEmailSender.BuildMimeMessage("Clinic EZ", "no-reply@clinicez.ph", null, message);
        var parts = mime.Attachments.OfType<MimePart>().ToList();

        Assert.Equal(2, parts.Count);
        Assert.Equal("Prescription-RX-001.pdf", parts[0].FileName);
        Assert.Equal("application/pdf", parts[0].ContentType.MimeType);
        Assert.Equal("MedicalCertificate-MC-001.pdf", parts[1].FileName);

        using var ms0 = new MemoryStream();
        parts[0].Content!.DecodeTo(ms0);
        Assert.Equal(rxBytes, ms0.ToArray());

        using var ms1 = new MemoryStream();
        parts[1].Content!.DecodeTo(ms1);
        Assert.Equal(mcBytes, ms1.ToArray());
    }

    // ----- 4. NotificationEmailRequestedHandler Hangfire async hand-off -----

    [Fact]
    public async Task InteropHandler_WhenNotificationServiceConfigured_EnqueuesToHangfireWithoutBlockingOnSmtp()
    {
        var notifications = new CapturingNotificationService();
        var publisher = new InteropPublisher(_context);
        var handler = new NotificationEmailRequestedHandler(
            _context,
            new EmailTemplateRenderer(),
            _sender,
            NullLogger<NotificationEmailRequestedHandler>.Instance,
            environment: null,
            notifications: notifications,
            publisher: publisher);

        var correlationId = Guid.NewGuid();
        var payload = ValidDocumentEmail();
        var ctx = new InteropMessageContext(InteropEnvelope.Create(
            InteropTypes.NotificationEmailRequested, FacilityParty, Party.Portal, correlationId, payload));

        await handler.HandleAsync(payload, ctx, CancellationToken.None);

        // Did NOT block on synchronous SMTP send
        Assert.Empty(_sender.Sent);
        var enqueued = Assert.Single(notifications.Enqueued);
        Assert.Equal(correlationId, enqueued.CorrelationId);
        Assert.Equal(FacilityParty.Address, enqueued.ReplyTo?.Address);
        Assert.Equal("patient@example.com", enqueued.Payload.To);
    }

    [Fact]
    public async Task InteropHandler_WhenTrustedFacilitySendsInvalidAttachment_PublishesImmediateFailedCallback()
    {
        var notifications = new CapturingNotificationService();
        var publisher = new InteropPublisher(_context);
        var handler = new NotificationEmailRequestedHandler(
            _context,
            new EmailTemplateRenderer(),
            _sender,
            NullLogger<NotificationEmailRequestedHandler>.Instance,
            environment: null,
            notifications: notifications,
            publisher: publisher);

        var correlationId = Guid.NewGuid();
        var payload = ValidDocumentEmail(attachments:
        [
            new EmailAttachmentDto
            {
                FileName = "bad.exe",
                ContentType = "application/x-msdownload",
                ContentBase64 = Convert.ToBase64String(new byte[] { 1, 2, 3 })
            }
        ]);
        var ctx = new InteropMessageContext(InteropEnvelope.Create(
            InteropTypes.NotificationEmailRequested, FacilityParty, Party.Portal, correlationId, payload));

        await handler.HandleAsync(payload, ctx, CancellationToken.None);

        Assert.Empty(notifications.Enqueued);
        Assert.Empty(_sender.Sent);

        var outbox = await _context.InteropOutbox
            .Where(m => m.Type == InteropTypes.NotificationEmailStatus)
            .SingleAsync();
        Assert.Equal(InteropTypes.NotificationEmailStatus, outbox.Type);
        var envelope = InteropEnvelope.FromJson(outbox.EnvelopeJson);
        Assert.Equal(FacilityParty.Address, envelope.To.Address);
        var status = envelope.GetPayload<NotificationEmailStatusPayload>();
        Assert.Equal("Failed", status.Status);
        Assert.Equal(correlationId, status.RequestCorrelationId);
        Assert.Contains("not allowed", status.ErrorMessage);
    }

    // ----- 5. EmailDispatchJob Hangfire execution & callback lifecycle -----

    [Fact]
    public async Task EmailDispatchJob_OnSuccess_SendsAttachmentsAndPublishesSentCallback()
    {
        var publisher = new InteropPublisher(_context);
        var job = new EmailDispatchJob(
            new EmailTemplateRenderer(),
            _sender,
            NullLogger<EmailDispatchJob>.Instance,
            publisher,
            _context);

        var correlationId = Guid.NewGuid();
        var payload = ValidDocumentEmail();

        await job.ExecuteSendAsync(payload, correlationId, FacilityParty, retryCount: 0, CancellationToken.None);

        var sentMail = Assert.Single(_sender.Sent);
        Assert.Equal("patient@example.com", sentMail.To);
        Assert.NotNull(sentMail.Attachments);
        Assert.Single(sentMail.Attachments!);

        var outbox = await _context.InteropOutbox
            .Where(m => m.Type == InteropTypes.NotificationEmailStatus)
            .SingleAsync();
        Assert.Equal(InteropTypes.NotificationEmailStatus, outbox.Type);
        var envelope = InteropEnvelope.FromJson(outbox.EnvelopeJson);
        Assert.Equal(Party.Portal.Address, envelope.From.Address);
        Assert.Equal(FacilityParty.Address, envelope.To.Address);
        var status = envelope.GetPayload<NotificationEmailStatusPayload>();
        Assert.Equal("Sent", status.Status);
        Assert.Equal(correlationId, status.RequestCorrelationId);
        Assert.Equal("patient@example.com", status.RecipientEmail);
        Assert.Equal(payload.DeliveryContext!.RequestedByStaffId, status.DeliveryContext!.RequestedByStaffId);
    }

    [Fact]
    public async Task EmailDispatchJob_OnTransientSmtpError_SuppressesCallbackUntilFinalExhaustedRetry()
    {
        var failingSender = new ThrowingEmailSender(new InvalidOperationException("SMTP 421 temporary failure"));
        var publisher = new InteropPublisher(_context);
        var job = new EmailDispatchJob(
            new EmailTemplateRenderer(),
            failingSender,
            NullLogger<EmailDispatchJob>.Instance,
            publisher,
            _context);

        var correlationId = Guid.NewGuid();
        var payload = ValidDocumentEmail();

        // Intermediate retries (0 and 4) must NOT emit a Failed callback yet
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            job.ExecuteSendAsync(payload, correlationId, FacilityParty, retryCount: 0, CancellationToken.None));
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            job.ExecuteSendAsync(payload, correlationId, FacilityParty, retryCount: 4, CancellationToken.None));
        Assert.Empty(await _context.InteropOutbox
            .Where(m => m.Type == InteropTypes.NotificationEmailStatus)
            .ToListAsync());

        // Final exhausted retry (retryCount == MaxRetryAttempts == 5) emits a sanitized Failed callback
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            job.ExecuteSendAsync(payload, correlationId, FacilityParty, retryCount: EmailDispatchJob.MaxRetryAttempts, CancellationToken.None));

        var outbox = await _context.InteropOutbox
            .Where(m => m.Type == InteropTypes.NotificationEmailStatus)
            .SingleAsync();
        Assert.Equal(InteropTypes.NotificationEmailStatus, outbox.Type);
        var status = InteropEnvelope.FromJson(outbox.EnvelopeJson).GetPayload<NotificationEmailStatusPayload>();
        Assert.Equal("Failed", status.Status);
        Assert.Equal(correlationId, status.RequestCorrelationId);
        Assert.DoesNotContain("SMTP 421", status.ErrorMessage); // sanitized message only
        Assert.False(string.IsNullOrWhiteSpace(status.ErrorMessage));
    }

    [Fact]
    public async Task EmailDispatchJob_WhenCallbackPersistenceThrowsAfterSmtpSuccess_DoesNotRethrow()
    {
        var failingPublisher = new ThrowingInteropPublisher();
        var job = new EmailDispatchJob(
            new EmailTemplateRenderer(),
            _sender,
            NullLogger<EmailDispatchJob>.Instance,
            failingPublisher,
            _context);

        var correlationId = Guid.NewGuid();
        var payload = ValidDocumentEmail();

        // Should NOT throw so Hangfire does not retry and duplicate-send the patient email
        await job.ExecuteSendAsync(payload, correlationId, FacilityParty, retryCount: 0, CancellationToken.None);

        Assert.Single(_sender.Sent);
    }

    private sealed class CapturingNotificationService : INotificationService
    {
        public List<(NotificationEmailRequestedPayload Payload, Guid CorrelationId, Party? ReplyTo)> Enqueued { get; } = new();

        public string EnqueueEmail(NotificationEmailRequestedPayload payload, Guid correlationId)
        {
            Enqueued.Add((payload, correlationId, null));
            return $"job-{Enqueued.Count}";
        }

        public string EnqueueEmail(NotificationEmailRequestedPayload payload, Guid correlationId, Party? replyTo)
        {
            Enqueued.Add((payload, correlationId, replyTo));
            return $"job-{Enqueued.Count}";
        }
    }

    private sealed class ThrowingEmailSender(Exception ex) : IEmailSender
    {
        public Task SendAsync(EmailMessage message, CancellationToken ct = default) => Task.FromException(ex);
    }

    private sealed class ThrowingInteropPublisher : IInteropPublisher
    {
        public InteropEnvelope Enqueue<T>(string type, Party from, Party to, Guid correlationId, T payload, int schemaVersion = 1, TimeSpan? ttl = null) =>
            throw new InvalidOperationException("Simulated outbox error");

        public void Enqueue(InteropEnvelope envelope) =>
            throw new InvalidOperationException("Simulated outbox error");
    }
}
