using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Appointments;

public sealed record GetAppointmentByIdQuery(Guid AppointmentId) : IRequest<AppointmentDto>;

public sealed class GetAppointmentByIdQueryHandler : IRequestHandler<GetAppointmentByIdQuery, AppointmentDto>
{
    private readonly IRepository<Appointment> _appointmentRepo;
    private readonly IClinicContext? _clinicContext;
    private readonly IRepository<Patient>? _patientRepo;

    public GetAppointmentByIdQueryHandler(
        IRepository<Appointment> appointmentRepo,
        IClinicContext? clinicContext = null,
        IRepository<Patient>? patientRepo = null)
    {
        _appointmentRepo = appointmentRepo;
        _clinicContext = clinicContext;
        _patientRepo = patientRepo;
    }

    public async Task<AppointmentDto> Handle(GetAppointmentByIdQuery request, CancellationToken ct)
    {
        // Do not .Include(a => a.Patient): Appointment.Patient is inferred as required (non-nullable PatientId),
        // which combined with Patient's global query filter would drop appointments whose Patient is soft-deleted or absent.
        var appointment = await _appointmentRepo.Query()
            .AsNoTracking()
            .FirstOrDefaultAsync(a => a.Id == request.AppointmentId && !a.IsDeleted, ct);

        if (appointment == null || (_clinicContext != null && _clinicContext.ClinicId != Guid.Empty && appointment.ClinicId != _clinicContext.ClinicId))
        {
            throw new NotFoundException($"Appointment with ID '{request.AppointmentId}' was not found.");
        }

        bool? patientHasDob = null;
        if (_patientRepo is not null)
        {
            patientHasDob = await _patientRepo.Query(p => p.Id == appointment.PatientId)
                .Select(p => (bool?)p.DateOfBirth.HasValue)
                .FirstOrDefaultAsync(ct);
        }

        return AppointmentDto.From(appointment, patientHasDob);
    }
}
