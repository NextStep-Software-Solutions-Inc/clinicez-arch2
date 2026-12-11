using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.LabOrders;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interoperability;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Clinic.Infrastructure.Messaging;

/// <summary>
/// Attaches a laboratory's finalized report (<c>lab.result.finalized</c>) to the clinic's lab order as a Verified
/// ClinicEZ-lab result. The order is identified only by the envelope correlation id (the requisition id the clinic issued);
/// accession and order numbers are lab-assigned display values and are never used to match. The signed PDF is stored
/// encrypted in clinic storage, never in a row. Re-applying the same report (same report id) is a no-op.
/// </summary>
public sealed class DiagnosticReportFinalizedHandler : IInteropHandler<DiagnosticReportFinalizedEvent>
{
    private readonly ApplicationDbContext _dbContext;
    private readonly ClinicRecipientResolver _recipient;
    private readonly ILabResultFileStore _files;
    private readonly IPatientDocumentPublisher _documents;
    private readonly ILogger<DiagnosticReportFinalizedHandler> _logger;

    public DiagnosticReportFinalizedHandler(
        ApplicationDbContext dbContext,
        ClinicRecipientResolver recipient,
        ILabResultFileStore files,
        IPatientDocumentPublisher documents,
        ILogger<DiagnosticReportFinalizedHandler> logger)
    {
        _dbContext = dbContext;
        _recipient = recipient;
        _files = files;
        _documents = documents;
        _logger = logger;
    }

    public async Task HandleAsync(DiagnosticReportFinalizedEvent message, InteropMessageContext context, CancellationToken ct)
    {
        var clinic = await _recipient.ResolveAsync(context, ct);
        if (clinic == null) return;

        var requisitionId = context.CorrelationId;
        if (message.RequisitionId != Guid.Empty && message.RequisitionId != requisitionId)
        {
            _logger.LogWarning(
                "[ClinicEz.Clinic] Ignoring finalized report {MessageId}: requisition {PayloadRequisitionId} does not match correlation {CorrelationId}.",
                context.MessageId, message.RequisitionId, requisitionId);
            return;
        }

        _logger.LogInformation("[ClinicEz.Clinic] Ingesting DiagnosticReportFinalizedEvent for requisition {RequisitionId} from Lab {LabName}",
            requisitionId, message.LaboratoryName);

        var order = await _dbContext.LabOrders
            .IgnoreQueryFilters()
            .Include(o => o.Items)
            .Include(o => o.Observations)
            .FirstOrDefaultAsync(o => !o.IsDeleted && o.ClinicId == clinic.ClinicId && o.Id == requisitionId, ct);

        if (order == null)
        {
            _logger.LogWarning("[ClinicEz.Clinic] Lab requisition {RequisitionId} not found in clinic {ClinicId}. Skipping.",
                requisitionId, clinic.ClinicId);
            return;
        }

        var alreadyIngested = await _dbContext.LabResults
            .IgnoreQueryFilters()
            .AnyAsync(r => !r.IsDeleted && r.ClinicId == clinic.ClinicId && r.LabOrderId == order.Id && r.ReportId == message.ReportId, ct);
        if (alreadyIngested)
        {
            _logger.LogInformation("[ClinicEz.Clinic] Report {ReportId} for requisition {RequisitionId} was already ingested.",
                message.ReportId, requisitionId);
            return;
        }

        var now = DateTime.UtcNow;
        var result = new LabResult
        {
            Id = Guid.NewGuid(),
            TenantId = clinic.TenantId,
            ClinicId = clinic.ClinicId,
            LabOrderId = order.Id,
            ReportId = message.ReportId,
            Source = ResultSource.ClinicEzLab,
            Verification = VerificationState.Verified,
            ExternalLabName = message.LaboratoryName,
            FileName = $"LabReport-{order.OrderNumber}.pdf",
            ContentType = "application/pdf",
            SubmittedAt = message.ReleasedAt,
            VerifiedByName = message.PathologistName,
            VerifiedByPrc = message.PathologistPrcLicense,
            VerifiedAt = message.ReleasedAt,
            CreatedAt = now,
            CreatedBy = "ClinicEzLab"
        };

        if (!string.IsNullOrEmpty(message.SignedPdfBase64))
        {
            await _files.StoreAsync(result, Convert.FromBase64String(message.SignedPdfBase64), ct);
        }

        _dbContext.LabResults.Add(result);

        var hasAnyCriticalObservation = false;

        if (message.Observations != null)
        {
            var existingByCode = order.Observations
                .Where(o => !o.IsDeleted && !string.IsNullOrWhiteSpace(o.AnalyteCode))
                .GroupBy(o => o.AnalyteCode.Trim(), StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

            foreach (var obs in message.Observations)
            {
                var hasExplicitCode = !string.IsNullOrWhiteSpace(obs.AnalyteCode);
                var analyteCode = hasExplicitCode ? Truncate(obs.AnalyteCode.Trim(), 50)! : "ANALYTE";
                var analyteName = !string.IsNullOrWhiteSpace(obs.AnalyteName) ? Truncate(obs.AnalyteName.Trim(), 150)! : "Observation";
                var valueText = Truncate(obs.Value?.Trim() ?? string.Empty, 500)!;
                var unit = string.IsNullOrWhiteSpace(obs.Unit) ? null : Truncate(obs.Unit.Trim(), 50);
                var referenceRangeText = string.IsNullOrWhiteSpace(obs.ReferenceInterval) ? null : Truncate(obs.ReferenceInterval.Trim(), 100);
                var abnormalFlag = string.IsNullOrWhiteSpace(obs.Flag) ? null : Truncate(obs.Flag.Trim(), 20);
                var interpretation = string.IsNullOrWhiteSpace(obs.Interpretation) ? null : obs.Interpretation.Trim();
                var isCriticalPanic = IsCriticalFlag(abnormalFlag);
                decimal? numericValue = decimal.TryParse(valueText, NumberStyles.Number, CultureInfo.InvariantCulture, out var numVal)
                    ? numVal
                    : null;

                if (hasExplicitCode && existingByCode.TryGetValue(analyteCode, out var existing))
                {
                    existing.AnalyteName = analyteName;
                    existing.ValueText = valueText;
                    existing.NumericValue = numericValue;
                    if (unit != null) existing.Unit = unit;
                    if (referenceRangeText != null) existing.ReferenceRangeText = referenceRangeText;
                    if (abnormalFlag != null)
                    {
                        existing.AbnormalFlag = abnormalFlag;
                        existing.IsCriticalPanic = isCriticalPanic;
                    }
                    if (interpretation != null) existing.Remarks = interpretation;
                    existing.UpdatedAt = now;
                    existing.UpdatedBy = "DiagnosticReportFinalized";

                    if (existing.IsCriticalPanic)
                    {
                        hasAnyCriticalObservation = true;
                    }
                }
                else
                {
                    var labObs = new LabObservation
                    {
                        TenantId = clinic.TenantId,
                        ClinicId = clinic.ClinicId,
                        LabOrderId = order.Id,
                        AnalyteCode = analyteCode,
                        AnalyteName = analyteName,
                        ValueText = valueText,
                        NumericValue = numericValue,
                        Unit = unit,
                        ReferenceRangeText = referenceRangeText,
                        AbnormalFlag = abnormalFlag,
                        IsCriticalPanic = isCriticalPanic,
                        Remarks = interpretation,
                        CreatedAt = now,
                        CreatedBy = "DiagnosticReportFinalized"
                    };

                    if (labObs.IsCriticalPanic)
                    {
                        hasAnyCriticalObservation = true;
                    }

                    _dbContext.LabObservations.Add(labObs);
                    if (hasExplicitCode)
                    {
                        existingByCode[analyteCode] = labObs;
                    }
                }
            }
        }

        if (message.IsCriticalResult || hasAnyCriticalObservation)
        {
            order.HasCriticalPanicAlert = true;
            order.PanicAlertTriggeredAt ??= now;
        }

        order.ExternalLabName = message.LaboratoryName;
        order.ExternalReportType = "DigitalDiagnosticReport";
        order.PathologistImpression = message.PathologistImpression;
        order.VerifiedByPathologist = message.PathologistName;
        order.PathologistPrcLicense = message.PathologistPrcLicense;
        order.ReportReleasedAt = message.ReleasedAt;
        order.Status = LabOrderStatus.ResultsReceived;
        order.Stage = LabOrderStage.ResultFinalized;
        order.StageChangedAt = now;
        order.StageReportedAt = message.ReleasedAt;
        order.LaboratoryTenantId = message.LaboratoryTenantId;
        order.LaboratoryFacilityId = message.LaboratoryFacilityId;
        order.LaboratoryName = message.LaboratoryName;

        foreach (var item in order.Items)
        {
            item.Status = LabOrderStatus.ResultsReceived;
        }

        await _documents.PublishAsync(LabResultDocuments.For(order, result, message with { SignedPdfBase64 = null }), ct);

        _dbContext.AuditEntries.Add(ClinicAuditHelper.CreateInteropEntry(
            tenantId: clinic.TenantId,
            clinicId: clinic.ClinicId,
            category: ClinicAuditCategories.Clinical,
            severity: order.HasCriticalPanicAlert ? ClinicAuditSeverities.Urgent : ClinicAuditSeverities.Routine,
            action: "clinical.lab_report.finalized",
            targetEntityType: "LabOrder",
            targetEntityId: order.Id.ToString("D"),
            outcome: ClinicAuditOutcomes.Success,
            description: $"Ingested finalized diagnostic laboratory report {message.ReportId} for order {order.OrderNumber} from '{message.LaboratoryName}'.",
            sourceService: "laboratory",
            messageId: context.MessageId,
            correlationId: context.CorrelationId,
            patientId: order.PatientId,
            patientName: order.PatientName,
            metadata: new
            {
                OrderNumber = order.OrderNumber,
                ReportId = message.ReportId,
                LaboratoryName = message.LaboratoryName,
                PathologistName = message.PathologistName,
                ObservationCount = message.Observations?.Count ?? 0,
                HasCriticalPanicAlert = order.HasCriticalPanicAlert
            }));

        await _dbContext.SaveChangesAsync(ct);

        _logger.LogInformation("[ClinicEz.Clinic] Successfully attached verified lab results to patient EMR for requisition {RequisitionId}",
            requisitionId);
    }

    private static bool IsCriticalFlag(string? flag)
    {
        if (string.IsNullOrWhiteSpace(flag)) return false;
        var trimmed = flag.Trim();
        return string.Equals(trimmed, "Critical", StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, "LL", StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, "HH", StringComparison.OrdinalIgnoreCase)
            || string.Equals(trimmed, "Panic", StringComparison.OrdinalIgnoreCase);
    }

    private static string? Truncate(string? value, int maxLength)
    {
        if (value == null) return null;
        return value.Length <= maxLength ? value : value[..maxLength];
    }
}
