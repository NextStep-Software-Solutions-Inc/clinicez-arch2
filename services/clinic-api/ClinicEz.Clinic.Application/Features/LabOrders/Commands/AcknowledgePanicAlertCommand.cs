using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Features.LabOrders.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.LabOrders.Commands;

public record AcknowledgePanicAlertCommand(
    Guid LabOrderId,
    string AcknowledgedByDoctorName,
    string? Notes = null
) : IRequest<ClinicLabOrderDto>;

public class AcknowledgePanicAlertCommandHandler : IRequestHandler<AcknowledgePanicAlertCommand, ClinicLabOrderDto>
{
    private readonly IRepository<LabOrder> _orderRepo;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicContext? _clinicContext;
    private readonly IRepository<StaffMember>? _staffRepo;

    public AcknowledgePanicAlertCommandHandler(
        IRepository<LabOrder> orderRepo,
        IUnitOfWork unitOfWork,
        IClinicContext? clinicContext = null,
        IRepository<StaffMember>? staffRepo = null)
    {
        _orderRepo = orderRepo;
        _unitOfWork = unitOfWork;
        _clinicContext = clinicContext;
        _staffRepo = staffRepo;
    }

    public async Task<ClinicLabOrderDto> Handle(AcknowledgePanicAlertCommand request, CancellationToken cancellationToken)
    {
        var order = await _orderRepo.Query(o => o.Id == request.LabOrderId)
            .Include(o => o.Items)
            .Include(o => o.Observations)
            .AsSplitQuery()
            .FirstOrDefaultAsync(cancellationToken);

        if (order == null)
        {
            throw new NotFoundException($"Lab order '{request.LabOrderId}' was not found.");
        }

        string? resolvedDoctorName = null;
        if (_clinicContext?.StaffId is { } staffId && staffId != Guid.Empty && _staffRepo != null)
        {
            var staff = await _staffRepo.Query(s => s.Id == staffId && s.ClinicId == _clinicContext.ClinicId)
                .AsNoTracking()
                .FirstOrDefaultAsync(cancellationToken);

            if (staff != null)
            {
                resolvedDoctorName = $"{staff.Title} {staff.FirstName} {staff.LastName}".Trim();
            }
        }

        var acknowledgedBy = !string.IsNullOrWhiteSpace(resolvedDoctorName)
            ? resolvedDoctorName
            : (!string.IsNullOrWhiteSpace(request.AcknowledgedByDoctorName)
                ? request.AcknowledgedByDoctorName.Trim()
                : _clinicContext?.StaffName?.Trim());

        order.PanicAcknowledgedAt = DateTime.UtcNow;
        order.PanicAcknowledgedBy = acknowledgedBy;

        if (!string.IsNullOrWhiteSpace(request.Notes))
        {
            order.Notes = string.IsNullOrWhiteSpace(order.Notes)
                ? $"[Panic Acknowledgment]: {request.Notes.Trim()}"
                : $"{order.Notes}\n[Panic Acknowledgment]: {request.Notes.Trim()}";
        }

        _orderRepo.Update(order);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return CreateClinicLabOrderCommandHandler.MapToDto(order) with
        {
            Observations = order.Observations
                .OrderByDescending(obs => obs.IsCriticalPanic)
                .ThenBy(obs => obs.AnalyteName)
                .Select(LabObservationDto.From)
                .ToList()
        };
    }
}
