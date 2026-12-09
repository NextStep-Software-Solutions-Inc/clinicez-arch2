using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using MediatR;

namespace ClinicEz.Clinic.Application.Features.Patients.Commands;

public sealed record MergeClinicPatientsCommand(
    Guid SurvivorPatientId,
    IReadOnlyList<Guid> SourcePatientIds,
    string? Notes = null,
    DuplicateActiveQueueHandling DuplicateQueueHandling = DuplicateActiveQueueHandling.Reject) : IRequest<MergeClinicPatientsResultDto>;

public sealed class MergeClinicPatientsCommandHandler : IRequestHandler<MergeClinicPatientsCommand, MergeClinicPatientsResultDto>
{
    private readonly IPatientChartMergeService _mergeService;

    public MergeClinicPatientsCommandHandler(IPatientChartMergeService mergeService)
    {
        _mergeService = mergeService;
    }

    public Task<MergeClinicPatientsResultDto> Handle(MergeClinicPatientsCommand request, CancellationToken ct)
    {
        return _mergeService.MergeAsync(
            request.SurvivorPatientId,
            request.SourcePatientIds,
            request.Notes,
            ct,
            request.DuplicateQueueHandling);
    }
}
