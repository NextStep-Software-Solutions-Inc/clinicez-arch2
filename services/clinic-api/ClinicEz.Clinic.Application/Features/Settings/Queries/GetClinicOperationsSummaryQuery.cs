using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.Settings.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Settings.Queries;

public sealed record GetClinicOperationsSummaryQuery : IRequest<ClinicOperationsSummaryDto>;

public sealed class GetClinicOperationsSummaryQueryHandler : IRequestHandler<GetClinicOperationsSummaryQuery, ClinicOperationsSummaryDto>
{
    private readonly IRepository<FacilitySettings> _settingsRepo;
    private readonly IClinicContext _clinicContext;

    public GetClinicOperationsSummaryQueryHandler(
        IRepository<FacilitySettings> settingsRepo,
        IClinicContext clinicContext)
    {
        _settingsRepo = settingsRepo;
        _clinicContext = clinicContext;
    }

    public async Task<ClinicOperationsSummaryDto> Handle(GetClinicOperationsSummaryQuery request, CancellationToken ct)
    {
        var settings = await _settingsRepo.Query()
            .AsNoTracking()
            .FirstOrDefaultAsync(ct);

        if (settings == null)
        {
            return ClinicOperationsSummaryDto.CreateDefault(_clinicContext.ClinicId, _clinicContext.TenantId);
        }

        return ClinicOperationsSummaryDto.FromEntity(settings);
    }
}
