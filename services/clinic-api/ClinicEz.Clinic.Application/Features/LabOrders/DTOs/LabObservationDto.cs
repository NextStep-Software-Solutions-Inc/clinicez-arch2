using System;
using ClinicEz.Clinic.Domain.Entities;

namespace ClinicEz.Clinic.Application.Features.LabOrders.DTOs;

public sealed record LabObservationDto(
    Guid? Id,
    Guid LabOrderId,
    Guid? LabOrderItemId,
    string? LoincCode,
    string AnalyteCode,
    string AnalyteName,
    string ValueText,
    decimal? NumericValue = null,
    string? Unit = null,
    decimal? ReferenceRangeLow = null,
    decimal? ReferenceRangeHigh = null,
    string? AbnormalFlag = null,
    bool IsCriticalPanic = false,
    string? ReferenceRangeText = null,
    string? Method = null,
    string? Remarks = null
)
{
    public static LabObservationDto From(LabObservation observation) => new(
        observation.Id,
        observation.LabOrderId,
        observation.LabOrderItemId,
        observation.LoincCode,
        observation.AnalyteCode,
        observation.AnalyteName,
        observation.ValueText,
        observation.NumericValue,
        observation.Unit,
        observation.ReferenceRangeLow,
        observation.ReferenceRangeHigh,
        observation.AbnormalFlag,
        observation.IsCriticalPanic,
        observation.ReferenceRangeText,
        observation.Method,
        observation.Remarks
    );
}
