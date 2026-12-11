using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Messaging;

/// <summary>
/// Records a payment taken at the shared billing counter (<c>billing.payment.confirmed</c>) against the clinic invoice that
/// requested it. The invoice is matched by the request id (the envelope correlation id) inside the addressed clinic, and the
/// message must come from this clinic's own billing mailbox. The amount paid only ever moves forward, so a redelivered or
/// out-of-order confirmation never adds a payment twice.
/// </summary>
public sealed class BillingPaymentConfirmedHandler : IInteropHandler<BillingPaymentConfirmedPayload>
{
    private readonly ApplicationDbContext _dbContext;
    private readonly ClinicRecipientResolver _recipient;
    private readonly IInteropPublisher? _publisher;
    private readonly ILogger<BillingPaymentConfirmedHandler> _logger;

    public BillingPaymentConfirmedHandler(
        ApplicationDbContext dbContext,
        ClinicRecipientResolver recipient,
        ILogger<BillingPaymentConfirmedHandler> logger)
        : this(dbContext, recipient, null, logger)
    {
    }

    public BillingPaymentConfirmedHandler(
        ApplicationDbContext dbContext,
        ClinicRecipientResolver recipient,
        IInteropPublisher? publisher,
        ILogger<BillingPaymentConfirmedHandler> logger)
    {
        _dbContext = dbContext;
        _recipient = recipient;
        _publisher = publisher;
        _logger = logger;
    }

    public async Task HandleAsync(BillingPaymentConfirmedPayload message, InteropMessageContext context, CancellationToken ct)
    {
        var clinic = await _recipient.ResolveAsync(context, ct);
        if (clinic == null) return;

        var from = context.From;
        if (from.Kind != PartyKind.Facility
            || !string.Equals(from.Service, InteropServices.Billing, StringComparison.OrdinalIgnoreCase)
            || !string.Equals(from.TenantId?.Trim(), clinic.TenantId, StringComparison.OrdinalIgnoreCase)
            || !string.Equals(from.FacilityId?.Trim(), clinic.ClinicId.ToString(), StringComparison.OrdinalIgnoreCase))
        {
            Ignore(context, "the sender is not this clinic's billing counter");
            return;
        }

        var invoiceRequestId = context.CorrelationId;
        if (message.InvoiceRequestId != invoiceRequestId)
        {
            Ignore(context, $"invoice request {message.InvoiceRequestId} does not match correlation {invoiceRequestId}");
            return;
        }

        var invoice = await _dbContext.Invoices
            .IgnoreQueryFilters()
            .Include(i => i.Payments)
            .FirstOrDefaultAsync(i => !i.IsDeleted && i.ClinicId == clinic.ClinicId && i.Id == invoiceRequestId, ct);
        if (invoice == null)
        {
            Ignore(context, $"invoice {invoiceRequestId} is unknown to clinic {clinic.ClinicId}");
            return;
        }

        if (invoice.Status is InvoiceStatus.Voided or InvoiceStatus.Refunded)
        {
            Ignore(context, $"invoice {invoice.InvoiceNumber} is {invoice.Status}");
            return;
        }

        var confirmedPaid = Math.Min(Math.Max(message.AmountPaid, 0m), invoice.NetAmount);
        var delta = confirmedPaid - invoice.AmountPaid;
        if (delta <= 0m)
        {
            _logger.LogInformation("[ClinicEz.Clinic] Payment confirmation for invoice {InvoiceNumber} is already recorded.", invoice.InvoiceNumber);
            return;
        }

        var now = DateTime.UtcNow;
        _dbContext.Payments.Add(new PaymentRecord
        {
            Id = Guid.NewGuid(),
            InvoiceId = invoice.Id,
            TenantId = invoice.TenantId,
            ClinicId = invoice.ClinicId,
            PaymentNumber = ReceiptNumber(message, invoice, now),
            PaymentDate = message.PaidAtUtc,
            Amount = delta,
            Method = ParseMethod(message.PaymentMethod),
            ReferenceNumber = message.ReceiptNumber,
            Notes = "Paid at the shared billing counter.",
            CreatedAt = now,
            CreatedBy = "System:BillingPaymentConfirmed"
        });

        invoice.AmountPaid = confirmedPaid;
        invoice.BalanceDue = Math.Max(0m, invoice.NetAmount - confirmedPaid);
        invoice.Status = message.FullyPaid || invoice.BalanceDue <= 0m ? InvoiceStatus.Paid : InvoiceStatus.PartiallyPaid;
        invoice.UpdatedAt = now;

        // ── Linkage to Teleconsultation Appointment Gate ─────────────────────
        var isFullySettled = message.FullyPaid || invoice.BalanceDue <= 0m;
        if (isFullySettled)
        {
            var appointment = await _dbContext.Appointments
                .IgnoreQueryFilters()
                .FirstOrDefaultAsync(a => !a.IsDeleted && a.ClinicId == clinic.ClinicId &&
                    (a.Id == invoice.AppointmentId || a.InvoiceId == invoice.Id || a.InvoiceRequestId == invoiceRequestId), ct);

            if (appointment != null && appointment.IsTeleconsult)
            {
                appointment.PaymentStatus = TeleconsultPaymentStatus.Paid;
                appointment.PaidAmount = confirmedPaid;
                appointment.PaidAt = message.PaidAtUtc;
                appointment.PaymentReceiptNumber = message.ReceiptNumber;
                appointment.PaymentMethod = message.PaymentMethod ?? "Cashier";

                if (appointment.CallId.HasValue)
                {
                    _publisher?.Enqueue(
                        InteropTypes.CommsCallPaymentCleared,
                        Party.ForFacility(clinic.TenantId, clinic.ClinicId.ToString(), FacilityType.Clinic),
                        Party.ForFacility(clinic.TenantId, clinic.ClinicId.ToString(), FacilityType.Clinic, InteropServices.Comms),
                        appointment.CallId.Value,
                        new CommsCallPaymentClearedPayload(
                            appointment.CallId.Value,
                            clinic.TenantId,
                            clinic.ClinicId.ToString(),
                            invoice.Id,
                            message.PaymentMethod ?? "Cashier",
                            message.PaidAtUtc,
                            IsEmergencyOverride: false,
                            OverrideReason: null
                        ));
                }

                _logger.LogInformation("[ClinicEz.Clinic] Teleconsultation appointment {AppointmentId} payment cleared ({AmountPaid}). Gate opened.",
                    appointment.Id, confirmedPaid);
            }
        }

        _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
            tenantId: invoice.TenantId,
            clinicId: invoice.ClinicId,
            category: ClinicAuditCategories.Billing,
            severity: ClinicAuditSeverities.Routine,
            action: "billing.payment.confirmed",
            targetEntityType: "Invoice",
            targetEntityId: invoice.Id.ToString("D"),
            outcome: ClinicAuditOutcomes.Success,
            description: $"Confirmed shared billing counter payment of {delta:N2} for invoice {invoice.InvoiceNumber} (status: {invoice.Status}).",
            sourceService: InteropServices.Billing,
            messageId: context.MessageId,
            correlationId: context.CorrelationId,
            patientId: invoice.PatientId,
            patientName: invoice.PatientName,
            metadata: new
            {
                InvoiceNumber = invoice.InvoiceNumber,
                Delta = delta,
                AmountPaid = invoice.AmountPaid,
                Status = invoice.Status.ToString(),
                PaymentMethod = message.PaymentMethod,
                ReceiptNumber = message.ReceiptNumber,
                IsFullySettled = isFullySettled,
                MessageId = context.MessageId,
                CorrelationId = context.CorrelationId
            }));

        await _dbContext.SaveChangesAsync(ct);

        _logger.LogInformation("[ClinicEz.Clinic] Invoice {InvoiceNumber} is now {Status} ({Paid} of {Net}).",
            invoice.InvoiceNumber, invoice.Status, invoice.AmountPaid, invoice.NetAmount);
    }

    private static string ReceiptNumber(BillingPaymentConfirmedPayload message, Invoice invoice, DateTime now) =>
        !string.IsNullOrWhiteSpace(message.ReceiptNumber)
            ? message.ReceiptNumber.Trim()
            : $"OR-{now:yyyyMMdd}-{invoice.Payments.Count + 1:D3}";

    private static PaymentMethod ParseMethod(string? method) =>
        Enum.TryParse<PaymentMethod>(method?.Trim(), ignoreCase: true, out var parsed) ? parsed : PaymentMethod.Cash;

    private void Ignore(InteropMessageContext context, string reason) =>
        _logger.LogWarning("[ClinicEz.Clinic] Ignoring {Type} message {MessageId}: {Reason}.", context.Type, context.MessageId, reason);
}
