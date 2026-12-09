using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interoperability;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.Appointments;

public sealed record AppointmentDto(
    Guid Id,
    string? TenantId,
    Guid ClinicId,
    Guid? DraftId,
    Guid PatientId,
    string PatientName,
    Guid? DoctorId,
    string? DoctorName,
    DateTime ScheduledAt,
    int DurationMinutes,
    AppointmentStatus Status,
    string? ServiceType,
    string? Reason,
    string? Notes,
    DateTime CreatedAt,
    string AttachedFileIdsJson,
    string ShareFieldsJson,
    IReadOnlyList<string> SharedScopes,
    IReadOnlyList<ShareItemDto> SharedItems,
    bool Reminder24hSent = false,
    bool Reminder2hSent = false,
    DateTime? Reminder24hSentAt = null,
    DateTime? Reminder2hSentAt = null,
    DateTime? LastReminderSentAt = null,
    string? LastReminderType = null,
    AppointmentType AppointmentType = AppointmentType.InPerson,
    bool IsTeleconsult = false,
    TeleconsultPaymentPolicy PaymentPolicy = TeleconsultPaymentPolicy.Prepaid,
    TeleconsultPaymentStatus PaymentStatus = TeleconsultPaymentStatus.Pending,
    Guid? InvoiceId = null,
    decimal? PaidAmount = null,
    Guid? CallId = null,
    DateTime? AdmittedAtUtc = null,
    bool IsEmergencyOverride = false,
    string? EmergencyOverrideReasonCode = null,
    DateTime? UpdatedAt = null,
    string? UpdatedBy = null,
    DateTime? StaffPreSlotNotifiedAt = null,
    DateTime? StaffOverdueNotifiedAt = null,
    bool? PatientHasDateOfBirth = null,
    string? ChiefComplaint = null,
    bool TermsAccepted = false,
    bool IsTimeSlotUnassigned = false,
    string? PatientVerificationStatus = null)
{
    public static AppointmentDto From(
        Appointment a,
        bool? patientHasDateOfBirth = null,
        string? patientVerificationStatus = null) => new(
        a.Id,
        a.TenantId,
        a.ClinicId,
        a.DraftId,
        a.PatientId,
        a.PatientName,
        a.DoctorId,
        a.DoctorName,
        a.ScheduledAt,
        a.DurationMinutes,
        a.Status,
        a.ServiceType,
        a.Reason,
        a.Notes,
        a.CreatedAt,
        a.AttachedFileIdsJson ?? "[]",
        a.ShareFieldsJson ?? "[]",
        SharingScopeNames.Of(a.SharedScopes),
        ParseItems(a.SharedItemsJson),
        a.Reminder24hSent,
        a.Reminder2hSent,
        a.Reminder24hSentAt,
        a.Reminder2hSentAt,
        a.LastReminderSentAt,
        a.LastReminderType,
        a.AppointmentType,
        a.IsTeleconsult,
        a.PaymentPolicy,
        a.PaymentStatus,
        a.InvoiceId,
        a.PaidAmount,
        a.CallId,
        a.AdmittedAtUtc,
        a.IsEmergencyOverride,
        a.EmergencyOverrideReasonCode,
        a.UpdatedAt,
        a.UpdatedBy,
        a.StaffPreSlotNotifiedAt,
        a.StaffOverdueNotifiedAt,
        patientHasDateOfBirth ?? (a.Patient != null ? a.Patient.DateOfBirth.HasValue : (bool?)null),
        a.ChiefComplaint,
        a.TermsAccepted,
        a.IsTimeSlotUnassigned,
        patientVerificationStatus ?? a.Patient?.VerificationStatus.ToString());

    private static IReadOnlyList<ShareItemDto> ParseItems(string? json) =>
        string.IsNullOrWhiteSpace(json)
            ? []
            : JsonSerializer.Deserialize<List<ShareItemDto>>(json) ?? [];
}

public sealed record GetAppointmentsQuery(
    DateOnly? Date = null,
    AppointmentStatus? Status = null,
    DateOnly? StartDate = null,
    DateOnly? EndDate = null,
    Guid? DoctorId = null) : IRequest<IReadOnlyList<AppointmentDto>>;

public sealed class GetAppointmentsQueryHandler : IRequestHandler<GetAppointmentsQuery, IReadOnlyList<AppointmentDto>>
{
    private readonly IRepository<Appointment> _appointmentRepository;
    private readonly IClinicContext _clinicContext;
    private readonly IRepository<Patient>? _patientRepository;

    public GetAppointmentsQueryHandler(
        IRepository<Appointment> appointmentRepository,
        IClinicContext clinicContext,
        IRepository<Patient>? patientRepository = null)
    {
        _appointmentRepository = appointmentRepository;
        _clinicContext = clinicContext;
        _patientRepository = patientRepository;
    }

    public async Task<IReadOnlyList<AppointmentDto>> Handle(GetAppointmentsQuery request, CancellationToken cancellationToken)
    {
        // Do not .Include(a => a.Patient): Appointment.Patient is inferred as required (non-nullable PatientId),
        // which combined with Patient's global query filter would drop appointments whose Patient is soft-deleted or absent.
        var query = _appointmentRepository.Query(a => a.ClinicId == _clinicContext.ClinicId)
            .AsNoTracking()
            .AsQueryable();

        if (request.StartDate.HasValue || request.EndDate.HasValue)
        {
            if (request.StartDate.HasValue && request.EndDate.HasValue)
            {
                var startUtc = request.StartDate.Value.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
                var endUtc = request.EndDate.Value.ToDateTime(TimeOnly.MaxValue, DateTimeKind.Utc);
                query = query.Where(a => a.ScheduledAt >= startUtc && a.ScheduledAt <= endUtc);
            }
            else if (request.StartDate.HasValue)
            {
                var startUtc = request.StartDate.Value.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
                query = query.Where(a => a.ScheduledAt >= startUtc);
            }
            else if (request.EndDate.HasValue)
            {
                var endUtc = request.EndDate.Value.ToDateTime(TimeOnly.MaxValue, DateTimeKind.Utc);
                query = query.Where(a => a.ScheduledAt <= endUtc);
            }
        }
        else if (request.Date.HasValue)
        {
            var startUtc = request.Date.Value.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
            var endUtc = request.Date.Value.ToDateTime(TimeOnly.MaxValue, DateTimeKind.Utc);
            query = query.Where(a => a.ScheduledAt >= startUtc && a.ScheduledAt <= endUtc);
        }

        if (request.DoctorId.HasValue)
        {
            query = query.Where(a => a.DoctorId == request.DoctorId.Value);
        }

        if (request.Status.HasValue)
        {
            query = query.Where(a => a.Status == request.Status.Value);
        }

        var list = await query
            .OrderBy(a => a.ScheduledAt)
            .ToListAsync(cancellationToken);

        Dictionary<Guid, (bool HasDob, string VerificationStatus)>? patientMeta = null;
        if (_patientRepository is not null && list.Count > 0)
        {
            var patientIds = list.Select(a => a.PatientId).Distinct().ToList();
            var rows = await _patientRepository.Query(p => patientIds.Contains(p.Id))
                .Select(p => new { p.Id, HasDob = p.DateOfBirth.HasValue, p.VerificationStatus })
                .ToListAsync(cancellationToken);
            patientMeta = rows.ToDictionary(x => x.Id, x => (x.HasDob, x.VerificationStatus.ToString()));
        }

        return list.Select(a =>
            patientMeta is not null && patientMeta.TryGetValue(a.PatientId, out var meta)
                ? AppointmentDto.From(a, meta.HasDob, meta.VerificationStatus)
                : AppointmentDto.From(a))
            .ToList();
    }
}
