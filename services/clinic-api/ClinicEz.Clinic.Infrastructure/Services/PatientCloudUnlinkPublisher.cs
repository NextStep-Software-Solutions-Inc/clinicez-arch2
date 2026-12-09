using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Patients.Commands;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;

namespace ClinicEz.Clinic.Infrastructure.Services;

public sealed class PatientCloudUnlinkPublisher : IPatientCloudUnlinkPublisher
{
    private readonly IClinicIdentityProvider _clinicIdentity;
    private readonly IInteropPublisher _publisher;

    public PatientCloudUnlinkPublisher(
        IClinicIdentityProvider clinicIdentity,
        IInteropPublisher publisher)
    {
        _clinicIdentity = clinicIdentity;
        _publisher = publisher;
    }

    public async Task PublishUnlinkedAsync(
        Guid unlinkEventId,
        Guid cloudPatientId,
        string? clinicEzId,
        Guid clinicPatientId,
        string reason,
        string? unlinkedByStaffName,
        DateTime unlinkedAtUtc,
        CancellationToken ct)
    {
        if (cloudPatientId == Guid.Empty)
        {
            return;
        }

        var clinic = await _clinicIdentity.GetAsync(ct);
        if (clinic is null)
        {
            return;
        }

        _publisher.Enqueue(
            InteropTypes.ClinicPatientCloudUnlinked,
            ClinicParties.Clinic(clinic.TenantId, clinic.ClinicId.ToString()),
            Party.ForPatient(cloudPatientId.ToString()),
            unlinkEventId,
            new ClinicPatientCloudUnlinkedPayload
            {
                UnlinkEventId = unlinkEventId,
                PatientId = cloudPatientId,
                ClinicEzId = clinicEzId,
                TenantId = clinic.TenantId,
                ClinicId = clinic.ClinicId,
                ClinicPatientId = clinicPatientId,
                Reason = reason,
                UnlinkedByStaffName = unlinkedByStaffName,
                UnlinkedAtUtc = unlinkedAtUtc
            });
    }
}
