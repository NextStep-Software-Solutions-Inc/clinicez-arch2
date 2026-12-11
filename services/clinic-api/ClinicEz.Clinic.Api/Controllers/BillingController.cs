using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Api.Authorization;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Billing.Commands;
using ClinicEz.Clinic.Application.Features.Billing.DTOs;
using ClinicEz.Clinic.Application.Features.Billing.Queries;
using ClinicEz.Clinic.Domain.Constants;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Common;
using MediatR;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Api.Controllers;

[ApiController]
[Route("api/v1/billing")]
public sealed class BillingController : ControllerBase
{
    private readonly ISender _sender;
    private readonly IClinicDocumentPdfService? _pdfService;
    private readonly IRepository<Invoice>? _invoiceRepo;
    private readonly IRepository<FacilitySettings>? _settingsRepo;
    private readonly IRepository<Patient>? _patientRepo;
    private readonly IRepository<StaffMember>? _staffRepo;
    private readonly IRepository<QueueItem>? _queueRepo;
    private readonly IClinicContext? _clinicContext;
    private readonly IAuditLogQueue? _auditQueue;

    public BillingController(
        ISender sender,
        IClinicDocumentPdfService? pdfService = null,
        IRepository<Invoice>? invoiceRepo = null,
        IRepository<FacilitySettings>? settingsRepo = null,
        IRepository<Patient>? patientRepo = null,
        IRepository<StaffMember>? staffRepo = null,
        IRepository<QueueItem>? queueRepo = null,
        IClinicContext? clinicContext = null,
        IAuditLogQueue? auditQueue = null)
    {
        _sender = sender;
        _pdfService = pdfService;
        _invoiceRepo = invoiceRepo;
        _settingsRepo = settingsRepo;
        _patientRepo = patientRepo;
        _staffRepo = staffRepo;
        _queueRepo = queueRepo;
        _clinicContext = clinicContext;
        _auditQueue = auditQueue;
    }

    [HttpGet("invoices")]
    [HasPermission(ClinicPermissions.BillingRead)]
    public async Task<ActionResult<ApiResponse<List<InvoiceDto>>>> GetInvoices(
        [FromQuery] DateTime? date,
        [FromQuery] Guid? patientId,
        [FromQuery] InvoiceStatus? status,
        CancellationToken ct)
    {
        var result = await _sender.Send(new GetInvoicesQuery(date, patientId, status), ct);
        return Ok(ApiResponse<List<InvoiceDto>>.Success(result));
    }

    [HttpGet("invoices/{id:guid}/pdf")]
    [HasPermission(ClinicPermissions.BillingRead)]
    public async Task<IActionResult> DownloadInvoicePdf(
        Guid id,
        [FromQuery] string? type,
        CancellationToken ct)
    {
        if (string.Equals(type, "receipt", StringComparison.OrdinalIgnoreCase))
        {
            return await DownloadReceiptPdf(id, null, ct);
        }

        if (_invoiceRepo == null || _pdfService == null)
            return StatusCode(503, "Document generation service is unavailable.");

        var invoice = await _invoiceRepo.Query(i => i.Id == id)
            .Include(i => i.LineItems)
            .Include(i => i.Payments)
            .FirstOrDefaultAsync(ct);

        if (invoice == null) return NotFound($"Invoice '{id}' not found.");

        var settings = (_settingsRepo != null ? await _settingsRepo.Query().FirstOrDefaultAsync(ct) : null) ?? new FacilitySettings
        {
            TenantId = invoice.TenantId ?? "default",
            ClinicId = invoice.ClinicId,
            ClinicName = "Clinic EZ Partner Medical Clinic"
        };

        var patient = (invoice.PatientId.HasValue && invoice.PatientId.Value != Guid.Empty && _patientRepo != null)
            ? await _patientRepo.GetByIdAsync(invoice.PatientId.Value, ct)
            : null;

        var doctor = (invoice.AttendingDoctorId.HasValue && _staffRepo != null)
            ? await _staffRepo.GetByIdAsync(invoice.AttendingDoctorId.Value, ct)
            : null;

        string? queueNumber = null;
        if (invoice.QueueItemId.HasValue && _queueRepo != null)
        {
            var qItem = await _queueRepo.GetByIdAsync(invoice.QueueItemId.Value, ct);
            queueNumber = qItem?.QueueNumber;
        }

        var pdfBytes = _pdfService.GenerateInvoicePdf(invoice, settings, doctor, patient, queueNumber);
        var filename = $"SOA-{invoice.InvoiceNumber}.pdf";

        EnqueueBillingPdfAudit(
            action: "billing.invoice.pdf_downloaded",
            targetEntityType: "Invoice",
            targetEntityId: invoice.Id.ToString("D"),
            tenantId: invoice.TenantId,
            clinicId: invoice.ClinicId,
            patientId: invoice.PatientId,
            patientName: patient != null ? $"{patient.FirstName} {patient.LastName}".Trim() : invoice.PatientName,
            description: $"Downloaded Statement of Account PDF for invoice {invoice.InvoiceNumber}.",
            metadata: new { InvoiceNumber = invoice.InvoiceNumber, FileName = filename });

        return File(pdfBytes, "application/pdf", filename);
    }

    [HttpGet("invoices/{id:guid}/receipt-pdf")]
    [HasPermission(ClinicPermissions.BillingRead)]
    public async Task<IActionResult> DownloadReceiptPdf(
        Guid id,
        [FromQuery] Guid? paymentId,
        CancellationToken ct)
    {
        if (_invoiceRepo == null || _pdfService == null)
            return StatusCode(503, "Document generation service is unavailable.");

        var invoice = await _invoiceRepo.Query(i => i.Id == id)
            .Include(i => i.LineItems)
            .Include(i => i.Payments)
            .FirstOrDefaultAsync(ct);

        if (invoice == null) return NotFound($"Invoice '{id}' not found.");

        var settings = (_settingsRepo != null ? await _settingsRepo.Query().FirstOrDefaultAsync(ct) : null) ?? new FacilitySettings
        {
            TenantId = invoice.TenantId ?? "default",
            ClinicId = invoice.ClinicId,
            ClinicName = "Clinic EZ Partner Medical Clinic"
        };

        var patient = (invoice.PatientId.HasValue && invoice.PatientId.Value != Guid.Empty && _patientRepo != null)
            ? await _patientRepo.GetByIdAsync(invoice.PatientId.Value, ct)
            : null;

        var doctor = (invoice.AttendingDoctorId.HasValue && _staffRepo != null)
            ? await _staffRepo.GetByIdAsync(invoice.AttendingDoctorId.Value, ct)
            : null;

        string? queueNumber = null;
        if (invoice.QueueItemId.HasValue && _queueRepo != null)
        {
            var qItem = await _queueRepo.GetByIdAsync(invoice.QueueItemId.Value, ct);
            queueNumber = qItem?.QueueNumber;
        }

        PaymentRecord? payment = null;
        if (paymentId.HasValue)
        {
            payment = invoice.Payments.FirstOrDefault(p => p.Id == paymentId.Value);
        }
        payment ??= invoice.Payments.OrderByDescending(p => p.PaymentDate).FirstOrDefault();

        var pdfBytes = _pdfService.GenerateOfficialReceiptPdf(invoice, payment, settings, doctor, patient, queueNumber);
        var docNumber = payment != null && !string.IsNullOrWhiteSpace(payment.PaymentNumber)
            ? payment.PaymentNumber
            : invoice.InvoiceNumber;
        var filename = $"Receipt-{docNumber}.pdf";

        EnqueueBillingPdfAudit(
            action: "billing.receipt.pdf_downloaded",
            targetEntityType: payment != null ? "PaymentRecord" : "Invoice",
            targetEntityId: (payment?.Id ?? invoice.Id).ToString("D"),
            tenantId: invoice.TenantId,
            clinicId: invoice.ClinicId,
            patientId: invoice.PatientId,
            patientName: patient != null ? $"{patient.FirstName} {patient.LastName}".Trim() : invoice.PatientName,
            description: $"Downloaded official receipt PDF ({docNumber}) for invoice {invoice.InvoiceNumber}.",
            metadata: new { InvoiceNumber = invoice.InvoiceNumber, PaymentId = payment?.Id, ReceiptNumber = docNumber });

        return File(pdfBytes, "application/pdf", filename);
    }

    [HttpPost("invoices/preview-pdf")]
    [HasPermission(ClinicPermissions.BillingRead)]
    public async Task<IActionResult> DownloadInvoicePreviewPdf(
        [FromBody] InvoicePreviewRequest request,
        CancellationToken ct)
    {
        if (_pdfService == null)
            return StatusCode(503, "Document generation service is unavailable.");

        var settings = (_settingsRepo != null ? await _settingsRepo.Query().FirstOrDefaultAsync(ct) : null) ?? new FacilitySettings
        {
            TenantId = "default",
            ClinicName = "Clinic EZ Partner Medical Clinic"
        };

        var patient = (request.PatientId.HasValue && request.PatientId.Value != Guid.Empty && _patientRepo != null)
            ? await _patientRepo.GetByIdAsync(request.PatientId.Value, ct)
            : null;

        var pdfBytes = _pdfService.GenerateInvoicePreviewPdf(request, settings, null, patient);
        var queueSuffix = !string.IsNullOrWhiteSpace(request.QueueNumber) ? $"-{request.QueueNumber}" : "";

        EnqueueBillingPdfAudit(
            action: "billing.invoice.preview_generated",
            targetEntityType: "Invoice",
            targetEntityId: request.PatientId?.ToString("D"),
            tenantId: settings.TenantId,
            clinicId: settings.ClinicId,
            patientId: request.PatientId,
            patientName: patient != null ? $"{patient.FirstName} {patient.LastName}".Trim() : request.PatientName,
            description: "Generated pre-billing Statement of Account preview PDF.",
            metadata: new { request.QueueNumber, LineItemCount = request.LineItems?.Count ?? 0 });

        return File(pdfBytes, "application/pdf", $"SOA-Preview{queueSuffix}.pdf");
    }

    [HttpPost("invoices")]
    [HasPermission(ClinicPermissions.BillingWrite)]
    public async Task<ActionResult<ApiResponse<InvoiceDto>>> CreateInvoice(
        [FromBody] CreateInvoiceRequest request,
        CancellationToken ct)
    {
        if (request.IsWalkInRetail &&
            string.IsNullOrWhiteSpace(request.WalkInCustomerName) &&
            string.IsNullOrWhiteSpace(request.PatientName))
        {
            return BadRequest(ApiResponse<InvoiceDto>.Fail(
                "Customer name is required for Walk-In Retail POS invoices.",
                [new ApiFieldError("WalkInCustomerName", "Required", "Customer name is required for Walk-In Retail POS invoices.")]));
        }

        var command = new CreateInvoiceCommand(
            request.PatientId,
            request.PatientName,
            request.QueueItemId,
            request.AppointmentId,
            request.ConsultationId,
            request.AttendingDoctorId,
            request.DiscountType,
            request.DiscountIdNumber,
            request.CustomDiscountPercentage,
            request.Notes,
            request.LineItems,
            request.AllowDuplicate,
            request.IsWalkInRetail,
            request.WalkInCustomerName,
            request.VisitType,
            request.DiscountAmountCap
        );

        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<InvoiceDto>.Success(result, "Invoice generated successfully."));
    }

    [HttpPut("invoices/{id:guid}")]
    [HasPermission(ClinicPermissions.BillingWrite)]
    public async Task<ActionResult<ApiResponse<InvoiceDto>>> UpdateInvoice(
        Guid id,
        [FromBody] UpdateInvoiceRequest request,
        CancellationToken ct)
    {
        var command = new UpdateInvoiceCommand(
            id,
            request.DiscountType,
            request.DiscountIdNumber,
            request.CustomDiscountPercentage,
            request.Notes,
            request.LineItems,
            request.DiscountAmountCap
        );

        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<InvoiceDto>.Success(result, "Invoice updated successfully."));
    }

    [HttpPost("invoices/{id:guid}/pay")]
    [HasPermission(ClinicPermissions.BillingWrite)]
    public async Task<ActionResult<ApiResponse<InvoiceDto>>> RecordPayment(
        Guid id,
        [FromBody] RecordPaymentRequest request,
        CancellationToken ct)
    {
        var command = new RecordPaymentCommand(
            id,
            request.Amount,
            request.Method,
            request.ReferenceNumber,
            request.Notes
        );

        var result = await _sender.Send(command, ct);
        return Ok(ApiResponse<InvoiceDto>.Success(result, "Payment recorded and receipt generated successfully."));
    }

    private void EnqueueBillingPdfAudit(
        string action,
        string targetEntityType,
        string? targetEntityId,
        string? tenantId,
        Guid clinicId,
        Guid? patientId,
        string? patientName,
        string description,
        object metadata)
    {
        if (_auditQueue == null) return;

        var actor = ClinicAuditHelper.ResolveActorContext(
            _clinicContext,
            HttpContext,
            defaultActorName: "Cashier",
            defaultActorRole: "Staff",
            defaultUserAgent: "Internal/Billing");

        ClinicAuditHelper.TryEnqueueNonBlocking(_auditQueue, new AuditLogMessage
        {
            TenantId = !string.IsNullOrWhiteSpace(tenantId) ? tenantId : actor.TenantId,
            ClinicId = clinicId != Guid.Empty ? clinicId : actor.FacilityId,
            Category = ClinicAuditCategories.Billing,
            Severity = ClinicAuditSeverities.Routine,
            Action = action,
            ActorStaffId = actor.ActorId,
            ActorName = actor.ActorName,
            ActorRole = actor.ActorRole,
            ClientIpAddress = actor.ClientIpAddress,
            UserAgent = actor.UserAgent,
            TargetEntityType = targetEntityType,
            TargetEntityId = targetEntityId,
            PatientId = patientId,
            PatientName = patientName,
            PatientNameMasked = !string.IsNullOrWhiteSpace(patientName)
                ? ClinicEz.Shared.Auditing.AuditRedactionEngine.MaskPatientName(patientName)
                : null,
            Outcome = ClinicAuditOutcomes.Success,
            Description = description,
            MetadataJson = JsonSerializer.Serialize(metadata),
            CorrelationId = actor.CorrelationId,
            TraceId = actor.TraceId
        });
    }
}
