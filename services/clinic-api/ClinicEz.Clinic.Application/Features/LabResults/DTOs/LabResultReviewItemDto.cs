using System;
using System.Collections.Generic;
using System.Linq;
using ClinicEz.Clinic.Application.Features.LabOrders.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Shared.Interoperability;

namespace ClinicEz.Clinic.Application.Features.LabResults.DTOs;

public record LabResultReviewItemDto(
    Guid Id,
    Guid LabOrderId,
    string OrderNumber,
    Guid PatientId,
    string PatientName,
    string? OrderedByDoctorName,
    List<string> TestNames,
    ResultSource Source,
    VerificationState VerificationState,
    string? ExternalLabName,
    string? FileName,
    string? ContentType,
    long? FileSizeBytes,
    DateTime SubmittedAtUtc,
    string? VerifiedByName,
    DateTime? VerifiedAtUtc,
    string? Remarks,
    bool HasPanicAlert,
    bool HasFile = false,
    string? Notes = null,
    string? ClinicalDiagnosis = null,
    string? PathologistImpression = null,
    string? VerifiedByPathologist = null,
    string? PathologistPrcLicense = null,
    Guid? ConsultationId = null,
    string? VerifiedByPrc = null,
    DateTime? PanicAlertTriggeredAtUtc = null,
    DateTime? PanicAcknowledgedAtUtc = null,
    string? PanicAcknowledgedBy = null,
    List<LabObservationDto>? Observations = null
)
{
    public static LabResultReviewItemDto From(LabResult result, LabOrder order) => new(
        result.Id,
        order.Id,
        order.OrderNumber,
        order.PatientId,
        order.PatientName,
        order.OrderedByDoctorName,
        order.Items.Select(i => i.TestName).ToList(),
        result.Source,
        result.Verification,
        result.ExternalLabName,
        result.FileName,
        result.ContentType,
        string.IsNullOrEmpty(result.StorageKey) ? null : result.FileSizeBytes,
        result.SubmittedAt,
        result.VerifiedByName,
        result.VerifiedAt,
        result.ReviewRemarks,
        order.HasCriticalPanicAlert,
        HasFile: !string.IsNullOrEmpty(result.StorageKey),
        Notes: result.Notes,
        ClinicalDiagnosis: order.ClinicalDiagnosis,
        PathologistImpression: order.PathologistImpression,
        VerifiedByPathologist: order.VerifiedByPathologist,
        PathologistPrcLicense: order.PathologistPrcLicense,
        ConsultationId: order.ConsultationId,
        VerifiedByPrc: result.VerifiedByPrc,
        PanicAlertTriggeredAtUtc: order.PanicAlertTriggeredAt,
        PanicAcknowledgedAtUtc: order.PanicAcknowledgedAt,
        PanicAcknowledgedBy: order.PanicAcknowledgedBy,
        Observations: (order.Observations ?? Enumerable.Empty<LabObservation>())
            .OrderByDescending(o => o.IsCriticalPanic)
            .ThenBy(o => o.AnalyteName)
            .Select(LabObservationDto.From)
            .ToList());
}

public record LabResultReviewSummaryDto(
    int UnverifiedCount,
    int VerifiedCount,
    int RejectedCount,
    int UnacknowledgedPanicCount
);

public record ReviewLabResultRequest(bool Accepted, string? Remarks);

public record LabResultFileDto(byte[] Content, string ContentType, string FileName);
