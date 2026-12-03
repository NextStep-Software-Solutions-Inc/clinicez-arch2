using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Clinic.Infrastructure.Messaging;
using ClinicEz.Clinic.Infrastructure.Messaging.Responders;
using ClinicEz.Clinic.Infrastructure.Persistence;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Interop;
using ClinicEz.Shared.Interop.Contracts;
using ClinicEz.Shared.Interop.Handling;
using ClinicEz.Shared.Interop.Requests;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Teleconsult;

public sealed class TeleconsultPatientTokenRefreshResponderTests : IDisposable
{
    private readonly ApplicationDbContext _db;
    private readonly IClinicScopeSetter _scope;
    private readonly ClinicRecipientResolver _recipientResolver;
    private readonly IInteropRequestClient _requestClient;
    private readonly TeleconsultPatientTokenRefreshResponder _sut;

    private readonly Guid _clinicId = Guid.NewGuid();
    private const string TenantId = "tenant-1";

    public TeleconsultPatientTokenRefreshResponderTests()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;

        var config = new ConfigurationBuilder().Build();
        _db = new ApplicationDbContext(options, config, Substitute.For<IClinicContext>());
        _db.Settings.Add(new FacilitySettings
        {
            TenantId = TenantId,
            ClinicId = _clinicId,
            ClinicName = "ClinicEZ Test Clinic"
        });
        _db.SaveChanges();

        _scope = Substitute.For<IClinicScopeSetter>();
        _recipientResolver = new ClinicRecipientResolver(_db, NullLogger<ClinicRecipientResolver>.Instance);
        _requestClient = Substitute.For<IInteropRequestClient>();

        _sut = new TeleconsultPatientTokenRefreshResponder(
            _db,
            _recipientResolver,
            _scope,
            _requestClient,
            NullLogger<TeleconsultPatientTokenRefreshResponder>.Instance);
    }

    public void Dispose()
    {
        _db.Database.EnsureDeleted();
        _db.Dispose();
    }

    private InteropMessageContext CreateContext(Party from, Party? to = null)
    {
        var envelope = new InteropEnvelope
        {
            MessageId = Guid.NewGuid(),
            CorrelationId = Guid.NewGuid(),
            Type = InteropTypes.CommsCallTokenRefreshRequested,
            From = from,
            To = to ?? Party.ForFacility(TenantId, _clinicId.ToString(), FacilityType.Clinic)
        };
        return new InteropMessageContext(envelope);
    }

    [Fact]
    public async Task RespondAsync_WhenAdmittedTeleconsultMatchesCloudPatientId_MintsFreshTokenFromMediaBroker()
    {
        var callId = Guid.NewGuid();
        var clinicPatientId = Guid.NewGuid();
        var cloudPatientId = Guid.NewGuid();
        var patientIdentity = $"patient:{clinicPatientId:N}";
        var roomName = $"call-{callId:N}";

        var patient = new Clinic.Domain.Entities.Patient
        {
            Id = clinicPatientId,
            ClinicId = _clinicId,
            TenantId = TenantId,
            CloudPatientId = cloudPatientId,
            PatientCode = "PAT-001",
            FirstName = "Wave",
            LastName = "Ambray",
            ContactNumber = "09171234567",
            DateOfBirth = new DateOnly(1995, 3, 14)
        };
        _db.Patients.Add(patient);
        _db.Appointments.Add(new Appointment
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = TenantId,
            PatientId = clinicPatientId,
            PatientName = "Wave Ambray",
            AppointmentType = AppointmentType.Teleconsult,
            Status = AppointmentStatus.InConsultation,
            CallId = callId,
            AdmittedAtUtc = DateTime.UtcNow.AddHours(-3),
            ScheduledAt = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();

        _requestClient.RequestAsync<MediaRoomRequestedPayload, MediaRoomRespondedPayload>(
                InteropTypes.MediaRoomRequested,
                InteropTypes.MediaRoomResponded,
                Arg.Any<Party>(),
                Party.Media,
                Arg.Is<MediaRoomRequestedPayload>(p =>
                    p.CallId == callId &&
                    p.RoomName == roomName &&
                    p.TenantId == TenantId &&
                    p.ParticipantIdentities.Count == 1 &&
                    p.ParticipantIdentities[0] == patientIdentity),
                Arg.Any<TimeSpan?>(),
                Arg.Any<CancellationToken>())
            .Returns(new MediaRoomRespondedPayload(
                CallId: callId,
                RoomName: roomName,
                RelayUrl: "wss://livekit.clinicez.cloud",
                ParticipantTokens: new Dictionary<string, string> { [patientIdentity] = "fresh-jwt-token" },
                Success: true,
                ErrorMessage: null));

        var request = new CommsCallTokenRefreshRequestedPayload(callId, TenantId, _clinicId.ToString(), cloudPatientId, DateTime.UtcNow);
        var response = await _sut.RespondAsync(request, CreateContext(Party.ForPatient(cloudPatientId.ToString())), CancellationToken.None);

        response.Success.Should().BeTrue();
        response.CallEnded.Should().BeFalse();
        response.JoinToken.Should().Be("fresh-jwt-token");
        response.RelayUrl.Should().Be("wss://livekit.clinicez.cloud");
        response.RoomName.Should().Be(roomName);
    }

    [Fact]
    public async Task RespondAsync_WhenAppointmentIsCompleted_ReturnsCallEndedAndNeverCallsMediaBroker()
    {
        var callId = Guid.NewGuid();
        var patientId = Guid.NewGuid();

        _db.Appointments.Add(new Appointment
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = TenantId,
            PatientId = patientId,
            PatientName = "Wave Ambray",
            AppointmentType = AppointmentType.Teleconsult,
            Status = AppointmentStatus.Completed,
            CallId = callId,
            AdmittedAtUtc = DateTime.UtcNow.AddHours(-2),
            ScheduledAt = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();

        var request = new CommsCallTokenRefreshRequestedPayload(callId, TenantId, _clinicId.ToString(), patientId, DateTime.UtcNow);
        var response = await _sut.RespondAsync(request, CreateContext(Party.ForPatient(patientId.ToString())), CancellationToken.None);

        response.Success.Should().BeFalse();
        response.CallEnded.Should().BeTrue();
        response.JoinToken.Should().BeNull();
        await _requestClient.DidNotReceiveWithAnyArgs()
            .RequestAsync<MediaRoomRequestedPayload, MediaRoomRespondedPayload>(default!, default!, default!, default!, default!, default, default);
    }

    [Fact]
    public async Task RespondAsync_WhenAppointmentNotYetAdmitted_RejectsWithoutCallingMediaBroker()
    {
        var callId = Guid.NewGuid();
        var patientId = Guid.NewGuid();

        _db.Appointments.Add(new Appointment
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = TenantId,
            PatientId = patientId,
            PatientName = "Wave Ambray",
            AppointmentType = AppointmentType.Teleconsult,
            Status = AppointmentStatus.Confirmed,
            CallId = callId,
            AdmittedAtUtc = null,
            ScheduledAt = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();

        var request = new CommsCallTokenRefreshRequestedPayload(callId, TenantId, _clinicId.ToString(), patientId, DateTime.UtcNow);
        var response = await _sut.RespondAsync(request, CreateContext(Party.ForPatient(patientId.ToString())), CancellationToken.None);

        response.Success.Should().BeFalse();
        response.CallEnded.Should().BeFalse();
        response.JoinToken.Should().BeNull();
        await _requestClient.DidNotReceiveWithAnyArgs()
            .RequestAsync<MediaRoomRequestedPayload, MediaRoomRespondedPayload>(default!, default!, default!, default!, default!, default, default);
    }

    [Fact]
    public async Task RespondAsync_WhenCallerIsDifferentPatientOrNonPatient_RejectsWithoutCallingMediaBroker()
    {
        var callId = Guid.NewGuid();
        var ownerPatientId = Guid.NewGuid();
        var otherPatientId = Guid.NewGuid();

        _db.Appointments.Add(new Appointment
        {
            Id = Guid.NewGuid(),
            ClinicId = _clinicId,
            TenantId = TenantId,
            PatientId = ownerPatientId,
            PatientName = "Wave Ambray",
            AppointmentType = AppointmentType.Teleconsult,
            Status = AppointmentStatus.InConsultation,
            CallId = callId,
            AdmittedAtUtc = DateTime.UtcNow.AddMinutes(-30),
            ScheduledAt = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();

        var wrongPatientResp = await _sut.RespondAsync(
            new CommsCallTokenRefreshRequestedPayload(callId, TenantId, _clinicId.ToString(), otherPatientId, DateTime.UtcNow),
            CreateContext(Party.ForPatient(otherPatientId.ToString())),
            CancellationToken.None);
        wrongPatientResp.Success.Should().BeFalse();
        wrongPatientResp.JoinToken.Should().BeNull();

        var nonPatientResp = await _sut.RespondAsync(
            new CommsCallTokenRefreshRequestedPayload(callId, TenantId, _clinicId.ToString(), ownerPatientId, DateTime.UtcNow),
            CreateContext(Party.Portal),
            CancellationToken.None);
        nonPatientResp.Success.Should().BeFalse();
        nonPatientResp.JoinToken.Should().BeNull();

        await _requestClient.DidNotReceiveWithAnyArgs()
            .RequestAsync<MediaRoomRequestedPayload, MediaRoomRespondedPayload>(default!, default!, default!, default!, default!, default, default);
    }
}
