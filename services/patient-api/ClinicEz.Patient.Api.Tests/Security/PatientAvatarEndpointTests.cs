using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Api.Tests.Infrastructure;
using ClinicEz.Patient.Application.Common.DTOs;
using ClinicEz.Patient.Application.Common.Helpers;
using ClinicEz.Patient.Application.Features.Patients.Commands.DeletePatientAvatar;
using ClinicEz.Patient.Application.Features.Patients.Commands.UploadPatientAvatar;
using ClinicEz.Patient.Application.Features.Patients.Queries.StreamPatientAvatar;
using ClinicEz.Shared.Common;
using FluentAssertions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Patient.Api.Tests.Security;

public sealed class PatientAvatarEndpointTests : IAsyncLifetime
{
    private const string Owner = "user_owner";
    private const string Intruder = "user_intruder";
    private readonly Guid _patientId = Guid.NewGuid();
    private PatientApiTestHost _host = null!;

    public async Task InitializeAsync()
    {
        _host = await PatientApiTestHost.StartAsync();
        _host.Patients
            .IsOwnedByAsync(Arg.Any<Guid>(), Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(call => call.ArgAt<Guid>(0) == _patientId && call.ArgAt<string>(1) == Owner);
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private static MultipartFormDataContent CreateImageForm(byte[] bytes, string fileName, string contentType)
    {
        var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue(contentType);
        return new MultipartFormDataContent
        {
            { file, "file", fileName }
        };
    }

    [Fact]
    public async Task UploadAvatar_Unauthenticated_Returns401Unauthorized()
    {
        var req = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/patients/{_patientId}/avatar")
        {
            Content = CreateImageForm([0xFF, 0xD8, 0xFF, 0xE0], "avatar.jpg", "image/jpeg")
        };

        var res = await _host.Client.SendAsync(req);

        res.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        _host.Sender.ReceivedCalls().Should().BeEmpty();
    }

    [Fact]
    public async Task UploadAvatar_ForeignPatient_Returns403Forbidden()
    {
        var req = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/patients/{_patientId}/avatar")
        {
            Content = CreateImageForm([0xFF, 0xD8, 0xFF, 0xE0], "avatar.jpg", "image/jpeg")
        };
        req.Headers.Add(PatientApiTestHost.UserHeader, Intruder);

        var res = await _host.Client.SendAsync(req);

        res.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        _host.Sender.ReceivedCalls().Should().BeEmpty();
    }

    [Fact]
    public async Task UploadAvatar_EmptyOrUnsupportedOrOversized_ReturnsExpected4xx()
    {
        // Empty file -> 400
        var emptyReq = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/patients/{_patientId}/avatar")
        {
            Content = CreateImageForm([], "empty.jpg", "image/jpeg")
        };
        emptyReq.Headers.Add(PatientApiTestHost.UserHeader, Owner);
        (await _host.Client.SendAsync(emptyReq)).StatusCode.Should().Be(HttpStatusCode.BadRequest);

        // Unsupported content type -> 415
        var badMimeReq = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/patients/{_patientId}/avatar")
        {
            Content = CreateImageForm([0x25, 0x50, 0x44, 0x46], "doc.pdf", "application/pdf")
        };
        badMimeReq.Headers.Add(PatientApiTestHost.UserHeader, Owner);
        (await _host.Client.SendAsync(badMimeReq)).StatusCode.Should().Be(HttpStatusCode.UnsupportedMediaType);

        // Oversized (> 2 MB) -> 413
        var bigBytes = new byte[PatientAvatarUrlResolver.MaxAvatarSizeBytes + 1];
        bigBytes[0] = 0xFF;
        bigBytes[1] = 0xD8;
        bigBytes[2] = 0xFF;
        var bigReq = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/patients/{_patientId}/avatar")
        {
            Content = CreateImageForm(bigBytes, "big.jpg", "image/jpeg")
        };
        bigReq.Headers.Add(PatientApiTestHost.UserHeader, Owner);
        (await _host.Client.SendAsync(bigReq)).StatusCode.Should().Be(HttpStatusCode.RequestEntityTooLarge);

        _host.Sender.ReceivedCalls().Should().BeEmpty();
    }

    [Fact]
    public async Task UploadAvatar_OwnerValidMultipart_Returns200AndDispatchesCommand()
    {
        var jpegBytes = new byte[] { 0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3 };
        var expectedUrl = $"/api/v1/patients/{_patientId:D}/avatar?v=0123456789ab";

        _host.Sender.Send(Arg.Any<UploadPatientAvatarCommand>(), Arg.Any<CancellationToken>())
            .Returns(new PatientSummaryDto(
                _patientId,
                "Maria", null, "Clara", null,
                null, null, null, null, null,
                null, null, null, null, null,
                null, null, "maria@example.com", null,
                expectedUrl,
                false,
                "CE-TEST-0001"));

        var req = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/patients/{_patientId}/avatar")
        {
            Content = CreateImageForm(jpegBytes, "avatar.jpg", "image/jpeg")
        };
        req.Headers.Add(PatientApiTestHost.UserHeader, Owner);

        var res = await _host.Client.SendAsync(req);

        res.StatusCode.Should().Be(HttpStatusCode.OK);
        var envelope = await res.Content.ReadFromJsonAsync<ApiResponse<PatientSummaryDto>>();
        envelope.Should().NotBeNull();
        envelope!.Succeeded.Should().BeTrue();
        envelope.Data!.AvatarUrl.Should().Be(expectedUrl);

        await _host.Sender.Received(1).Send(
            Arg.Is<UploadPatientAvatarCommand>(c =>
                c.PatientId == _patientId &&
                c.FileName == "avatar.jpg" &&
                c.ContentType == "image/jpeg" &&
                c.FileSizeBytes == jpegBytes.Length),
            Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task DeleteAvatar_EnforcesOwnership_AndReturnsUpdatedSummary()
    {
        var forbiddenReq = new HttpRequestMessage(HttpMethod.Delete, $"/api/v1/patients/{_patientId}/avatar");
        forbiddenReq.Headers.Add(PatientApiTestHost.UserHeader, Intruder);
        (await _host.Client.SendAsync(forbiddenReq)).StatusCode.Should().Be(HttpStatusCode.Forbidden);

        _host.Sender.Send(Arg.Any<DeletePatientAvatarCommand>(), Arg.Any<CancellationToken>())
            .Returns(new PatientSummaryDto(
                _patientId,
                "Maria", null, "Clara", null,
                null, null, null, null, null,
                null, null, null, null, null,
                null, null, "maria@example.com", null,
                null,
                false,
                "CE-TEST-0001"));

        var ownerReq = new HttpRequestMessage(HttpMethod.Delete, $"/api/v1/patients/{_patientId}/avatar");
        ownerReq.Headers.Add(PatientApiTestHost.UserHeader, Owner);
        var res = await _host.Client.SendAsync(ownerReq);

        res.StatusCode.Should().Be(HttpStatusCode.OK);
        var envelope = await res.Content.ReadFromJsonAsync<ApiResponse<PatientSummaryDto>>();
        envelope!.Succeeded.Should().BeTrue();
        envelope.Data!.AvatarUrl.Should().BeNull();
    }

    [Fact]
    public async Task StreamAvatar_MatchingIfNoneMatch_Returns304NotModified()
    {
        _host.Sender.Send(Arg.Any<StreamPatientAvatarQuery>(), Arg.Any<CancellationToken>())
            .Returns(_ => new StreamPatientAvatarResult(
                new MemoryStream([0xFF, 0xD8, 0xFF, 0xE0]),
                "image/jpeg",
                ETag: "etag-hash-123"));

        var req = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/patients/{_patientId}/avatar?v=etag-hash-12");
        req.Headers.Add(PatientApiTestHost.UserHeader, Owner);
        req.Headers.TryAddWithoutValidation("If-None-Match", "\"etag-hash-123\"");

        var res = await _host.Client.SendAsync(req);

        res.StatusCode.Should().Be(HttpStatusCode.NotModified);
        res.Headers.ETag?.Tag.Should().Be("\"etag-hash-123\"");
    }
}
