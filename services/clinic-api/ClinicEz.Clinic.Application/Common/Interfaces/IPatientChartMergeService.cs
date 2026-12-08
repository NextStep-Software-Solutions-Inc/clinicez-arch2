using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace ClinicEz.Clinic.Application.Common.Interfaces;

public sealed record MergeClinicPatientsResultDto(
    Guid SurvivorPatientId,
    string SurvivorPatientCode,
    IReadOnlyList<Guid> MergedSourcePatientIds,
    int RepointedRecordCount,
    bool TransferredCloudLink,
    DateTime MergedAtUtc);

public interface IPatientChartMergeService
{
    Task<MergeClinicPatientsResultDto> MergeAsync(
        Guid survivorPatientId,
        IReadOnlyList<Guid> sourcePatientIds,
        string? notes,
        CancellationToken ct = default);

    Task<bool> HasClinicalOrBillingRecordsAsync(Guid patientId, CancellationToken ct = default);
}
