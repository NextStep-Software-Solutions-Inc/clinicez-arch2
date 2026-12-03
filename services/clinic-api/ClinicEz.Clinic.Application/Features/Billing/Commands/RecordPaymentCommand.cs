using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Exceptions;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Features.Billing.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using MediatR;
using Microsoft.EntityFrameworkCore;

using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interoperability;

namespace ClinicEz.Clinic.Application.Features.Billing.Commands;

public record RecordPaymentCommand(
    Guid InvoiceId,
    decimal Amount,
    PaymentMethod Method,
    string? ReferenceNumber = null,
    string? Notes = null
) : IRequest<InvoiceDto>;

public class RecordPaymentCommandHandler : IRequestHandler<RecordPaymentCommand, InvoiceDto>
{
    private readonly IRepository<Invoice> _invoiceRepo;
    private readonly IRepository<PaymentRecord>? _paymentRepo;
    private readonly IRepository<Appointment>? _appointmentRepo;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicContext _clinicContext;
    private readonly IInteropPublisher? _interopPublisher;

    public RecordPaymentCommandHandler(
        IRepository<Invoice> invoiceRepo,
        IUnitOfWork unitOfWork,
        IClinicContext clinicContext)
        : this(invoiceRepo, null, null, unitOfWork, clinicContext, null)
    {
    }

    public RecordPaymentCommandHandler(
        IRepository<Invoice> invoiceRepo,
        IRepository<PaymentRecord>? paymentRepo,
        IUnitOfWork unitOfWork,
        IClinicContext clinicContext)
        : this(invoiceRepo, paymentRepo, null, unitOfWork, clinicContext, null)
    {
    }

    public RecordPaymentCommandHandler(
        IRepository<Invoice> invoiceRepo,
        IRepository<PaymentRecord>? paymentRepo,
        IUnitOfWork unitOfWork,
        IClinicContext clinicContext,
        IInteropPublisher? interopPublisher)
        : this(invoiceRepo, paymentRepo, null, unitOfWork, clinicContext, interopPublisher)
    {
    }

    public RecordPaymentCommandHandler(
        IRepository<Invoice> invoiceRepo,
        IRepository<PaymentRecord>? paymentRepo,
        IRepository<Appointment>? appointmentRepo,
        IUnitOfWork unitOfWork,
        IClinicContext clinicContext,
        IInteropPublisher? interopPublisher)
    {
        _invoiceRepo = invoiceRepo;
        _paymentRepo = paymentRepo;
        _appointmentRepo = appointmentRepo;
        _unitOfWork = unitOfWork;
        _clinicContext = clinicContext;
        _interopPublisher = interopPublisher;
    }

    public Task<InvoiceDto> Handle(RecordPaymentCommand request, CancellationToken cancellationToken)
    {
        var key = ClinicConcurrencyGate.BillingKey(_clinicContext.ClinicId);
        return ClinicConcurrencyGate.ExecuteAsync(key, () => HandleCoreAsync(request, cancellationToken), cancellationToken);
    }

    private async Task<InvoiceDto> HandleCoreAsync(RecordPaymentCommand request, CancellationToken cancellationToken)
    {
        if (request.Amount < 0)
        {
            throw new BadRequestException("Payment amount cannot be negative.");
        }

        var invoice = await _invoiceRepo.Query(i => i.Id == request.InvoiceId)
            .Include(i => i.LineItems)
            .Include(i => i.Payments)
            .FirstOrDefaultAsync(cancellationToken);

        if (invoice == null)
        {
            throw new NotFoundException($"Invoice with ID '{request.InvoiceId}' not found.");
        }

        if (invoice.Status == InvoiceStatus.Voided)
        {
            throw new BadRequestException("Cannot accept payment for a voided invoice.");
        }

        if (invoice.Status == InvoiceStatus.Refunded)
        {
            throw new BadRequestException("Cannot accept payment for a refunded invoice.");
        }

        if (request.Amount == 0 && invoice.BalanceDue > 0)
        {
            throw new BadRequestException("Payment amount must be greater than zero when an outstanding balance is due.");
        }

        if (invoice.Status == InvoiceStatus.Paid && invoice.BalanceDue <= 0 && invoice.Payments.Any())
        {
            throw new BadRequestException("This invoice has already been settled and paid.");
        }

        // The shared billing counter collects what was requested to it; a local payment would charge the patient twice.
        // Local cashiering stays for charges that were never sent to billing.
        if (invoice.BillingRequestedAt.HasValue)
        {
            throw new PaidAtBillingCounterException(invoice.InvoiceNumber);
        }

        var today = DateTime.UtcNow.Date;
        var tomorrow = today.AddDays(1);
        var dateTag = today.ToString("yyyyMMdd");
        var receiptPrefix = $"OR-{dateTag}-";

        List<string> existingReceiptNumbers;
        if (_paymentRepo != null)
        {
            existingReceiptNumbers = await _paymentRepo
                .Query(p => p.ClinicId == _clinicContext.ClinicId && ((p.PaymentDate >= today && p.PaymentDate < tomorrow) || p.PaymentNumber.StartsWith(receiptPrefix)))
                .Select(p => p.PaymentNumber)
                .ToListAsync(cancellationToken);
        }
        else
        {
            existingReceiptNumbers = await _invoiceRepo
                .Query(i => i.ClinicId == _clinicContext.ClinicId)
                .SelectMany(i => i.Payments)
                .Where(p => (p.PaymentDate >= today && p.PaymentDate < tomorrow) || p.PaymentNumber.StartsWith(receiptPrefix))
                .Select(p => p.PaymentNumber)
                .ToListAsync(cancellationToken);
        }

        int dailySequence = existingReceiptNumbers.Count;
        foreach (var num in existingReceiptNumbers)
        {
            if (num != null &&
                num.StartsWith(receiptPrefix, StringComparison.OrdinalIgnoreCase) &&
                int.TryParse(num[receiptPrefix.Length..], out var parsed) &&
                parsed > dailySequence)
            {
                dailySequence = parsed;
            }
        }

        var receiptNumber = $"{receiptPrefix}{(dailySequence + 1):D3}";

        var payment = new PaymentRecord
        {
            InvoiceId = invoice.Id,
            TenantId = _clinicContext.TenantId,
            ClinicId = _clinicContext.ClinicId,
            PaymentNumber = receiptNumber,
            PaymentDate = DateTime.UtcNow,
            Amount = request.Amount,
            Method = request.Method,
            ReferenceNumber = request.ReferenceNumber?.Trim(),
            ReceivedByStaffId = _clinicContext.StaffId,
            ReceivedByStaffName = "Cashier Station",
            Notes = request.Notes?.Trim()
        };

        invoice.Payments.Add(payment);
        invoice.AmountPaid += request.Amount;
        invoice.BalanceDue = Math.Max(0m, invoice.NetAmount - invoice.AmountPaid);

        if (invoice.BalanceDue <= 0m)
        {
            invoice.Status = InvoiceStatus.Paid;
        }
        else
        {
            invoice.Status = InvoiceStatus.PartiallyPaid;
        }

        // ── Teleconsultation Appointment Clearance Linkage ───────────────────
        if (invoice.Status == InvoiceStatus.Paid && _appointmentRepo != null)
        {
            var appointment = await _appointmentRepo.Query(a =>
                !a.IsDeleted && a.ClinicId == _clinicContext.ClinicId &&
                ((invoice.AppointmentId.HasValue && a.Id == invoice.AppointmentId.Value) ||
                 a.InvoiceId == invoice.Id ||
                 (a.InvoiceRequestId.HasValue && a.InvoiceRequestId.Value == invoice.Id)))
                .FirstOrDefaultAsync(cancellationToken);

            if (appointment != null && appointment.IsTeleconsult)
            {
                appointment.PaymentStatus = TeleconsultPaymentStatus.Paid;
                appointment.PaidAmount = invoice.AmountPaid > 0m ? invoice.AmountPaid : invoice.NetAmount;
                appointment.PaidAt = payment.PaymentDate;
                appointment.PaymentReceiptNumber = receiptNumber;
                appointment.PaymentMethod = request.Method.ToString();
                if (!appointment.InvoiceId.HasValue) appointment.InvoiceId = invoice.Id;
                if (!invoice.AppointmentId.HasValue) invoice.AppointmentId = appointment.Id;

                var callId = appointment.CallId ?? Guid.NewGuid();
                appointment.CallId = callId;

                if (_interopPublisher != null && !string.IsNullOrWhiteSpace(_clinicContext.TenantId))
                {
                    _interopPublisher.Enqueue(
                        InteropTypes.CommsCallPaymentCleared,
                        Party.ForFacility(_clinicContext.TenantId, _clinicContext.ClinicId.ToString(), FacilityType.Clinic),
                        Party.ForFacility(_clinicContext.TenantId, _clinicContext.ClinicId.ToString(), FacilityType.Clinic, InteropServices.Comms),
                        callId,
                        new CommsCallPaymentClearedPayload(
                            callId,
                            _clinicContext.TenantId,
                            _clinicContext.ClinicId.ToString(),
                            invoice.Id,
                            request.Method.ToString(),
                            payment.PaymentDate,
                            IsEmergencyOverride: false,
                            OverrideReason: null
                        ));
                }
            }
        }

        var otcItems = invoice.LineItems
            .Where(li => string.Equals(li.Category, "Medicine", StringComparison.OrdinalIgnoreCase)
                      || string.Equals(li.Category, "Medication", StringComparison.OrdinalIgnoreCase)
                      || string.Equals(li.Category, "Supply", StringComparison.OrdinalIgnoreCase)
                      || string.Equals(li.Category, "OTC", StringComparison.OrdinalIgnoreCase)
                      || string.Equals(li.Category, "NonClinical", StringComparison.OrdinalIgnoreCase))
            .Select(li => new OtcDispensedItemDto(
                li.ServiceItemId,
                li.ItemCode,
                li.Description,
                li.Category,
                li.Quantity,
                li.UnitPrice,
                li.TotalPrice))
            .ToList();

        if (otcItems.Count > 0 && _interopPublisher != null && !string.IsNullOrWhiteSpace(_clinicContext.TenantId))
        {
            var payload = new PharmacyOtcDispensedPayload(
                Guid.NewGuid(),
                invoice.Id,
                invoice.InvoiceNumber,
                _clinicContext.ClinicId,
                payment.PaymentDate,
                otcItems
            );

            var from = Party.ForFacility(_clinicContext.TenantId, _clinicContext.ClinicId.ToString(), FacilityType.Clinic);
            var to = Party.ForFacility(_clinicContext.TenantId, _clinicContext.ClinicId.ToString(), FacilityType.Pharmacy);

            _interopPublisher.Enqueue(
                type: InteropTypes.PharmacyOtcDispensed,
                from: from,
                to: to,
                correlationId: invoice.Id,
                payload: payload
            );
        }

        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return new InvoiceDto(
            invoice.Id,
            invoice.TenantId ?? string.Empty,
            invoice.ClinicId,
            invoice.InvoiceNumber,
            invoice.InvoiceDate,
            invoice.PatientId,
            invoice.PatientName,
            invoice.QueueItemId,
            invoice.AppointmentId,
            invoice.ConsultationId,
            invoice.AttendingDoctorId,
            invoice.GrossAmount,
            invoice.DiscountType,
            invoice.DiscountIdNumber,
            invoice.DiscountPercentage,
            invoice.DiscountAmount,
            invoice.NetAmount,
            invoice.AmountPaid,
            invoice.BalanceDue,
            invoice.Status,
            invoice.Notes,
            invoice.BilledByStaffName,
            invoice.LineItems.Select(l => new InvoiceLineItemDto(
                l.Id,
                l.DoctorId,
                l.DoctorName,
                l.ServiceItemId,
                l.ItemCode,
                l.Description,
                l.Category,
                l.UnitPrice,
                l.Quantity,
                l.TotalPrice
            )).ToList(),
            invoice.Payments.Select(p => new PaymentRecordDto(
                p.Id,
                p.PaymentNumber,
                p.PaymentDate,
                p.Amount,
                p.Method,
                p.ReferenceNumber,
                p.ReceivedByStaffName,
                p.Notes
            )).ToList()
        );
    }
}
