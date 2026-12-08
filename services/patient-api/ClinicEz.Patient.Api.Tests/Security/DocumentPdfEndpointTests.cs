using System.Net;
using System.Text;
using ClinicEz.Patient.Api.Middleware;
using ClinicEz.Patient.Api.Tests.Infrastructure;
using ClinicEz.Patient.Application.Features.Documents.Queries;
using ClinicEz.Patient.Application.Features.Records.DTOs;
using ClinicEz.Patient.Infrastructure.Options;
using FluentAssertions;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;
using NSubstitute;

namespace ClinicEz.Patient.Api.Tests.Security;

public sealed class DocumentPdfEndpointTests : IAsyncLifetime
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

    public static TheoryData<string, PatientDocumentPdfKind, string> PdfRoutes => new()
    {
        { "prescriptions", PatientDocumentPdfKind.Prescription, "Prescription-RX-001.pdf" },
        { "lab-requests", PatientDocumentPdfKind.LabRequest, "LabRequest-ACC-001.pdf" },
        { "medical-certificates", PatientDocumentPdfKind.MedicalCertificate, "MedicalCertificate-MC-001.pdf" },
        { "lab-results", PatientDocumentPdfKind.LabResult, "LabResult-CBC.pdf" },
    };

    [Theory]
    [InlineData("prescriptions")]
    [InlineData("lab-requests")]
    [InlineData("medical-certificates")]
    [InlineData("lab-results")]
    public async Task Unauthenticated_and_foreign_callers_are_rejected(string segment)
    {
        var path = $"/api/v1/patients/{_patientId}/documents/{segment}/{Guid.NewGuid()}/pdf";

        var unauth = await _host.Client.GetAsync(path);
        unauth.StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        var forbiddenReq = new HttpRequestMessage(HttpMethod.Get, path);
        forbiddenReq.Headers.Add(PatientApiTestHost.UserHeader, Intruder);
        var forbidden = await _host.Client.SendAsync(forbiddenReq);
        forbidden.StatusCode.Should().Be(HttpStatusCode.Forbidden);

        _host.Sender.ReceivedCalls().Should().BeEmpty();
    }

    [Theory]
    [MemberData(nameof(PdfRoutes))]
    public async Task Owner_streams_inline_or_attachment_pdf_with_descriptive_filename(
        string segment, PatientDocumentPdfKind expectedKind, string fileName)
    {
        var docId = Guid.NewGuid();
        var pdfBytes = "%PDF-1.4\n%%EOF"u8.ToArray();

        _host.Sender
            .Send(
                Arg.Is<GetPatientDocumentPdfQuery>(q =>
                    q.PatientId == _patientId && q.Kind == expectedKind && q.DocumentId == docId),
                Arg.Any<CancellationToken>())
            .Returns(_ => new DecryptedFileStreamResult(new MemoryStream(pdfBytes), "application/pdf", fileName));

        var inlineReq = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/patients/{_patientId}/documents/{segment}/{docId}/pdf");
        inlineReq.Headers.Add(PatientApiTestHost.UserHeader, Owner);
        var inlineRes = await _host.Client.SendAsync(inlineReq);
        inlineRes.StatusCode.Should().Be(HttpStatusCode.OK);
        inlineRes.Content.Headers.ContentType?.MediaType.Should().Be("application/pdf");
        inlineRes.Content.Headers.ContentDisposition?.DispositionType.Should().Be("inline");
        inlineRes.Content.Headers.ContentDisposition?.FileName.Should().Contain(fileName);

        var downloadReq = new HttpRequestMessage(HttpMethod.Get, $"/api/v1/patients/{_patientId}/documents/{segment}/{docId}/pdf?download=true");
        downloadReq.Headers.Add(PatientApiTestHost.UserHeader, Owner);
        var downloadRes = await _host.Client.SendAsync(downloadReq);
        downloadRes.StatusCode.Should().Be(HttpStatusCode.OK);
        downloadRes.Content.Headers.ContentDisposition?.DispositionType.Should().Be("attachment");
        downloadRes.Content.Headers.ContentDisposition?.FileName.Should().Contain(fileName);
    }

    [Fact]
    public async Task PayloadEncryptionMiddleware_bypasses_pdf_and_stream_binary_endpoints()
    {
        var rawPdf = "%PDF-1.4\nhello"u8.ToArray();
        var options = Options.Create(new EncryptionOptions
        {
            Enabled = true,
            Base64Key = Convert.ToBase64String(Enumerable.Range(1, 32).Select(i => (byte)i).ToArray()),
        });

        var middleware = new PayloadEncryptionMiddleware(
            async ctx =>
            {
                ctx.Response.ContentType = "application/pdf";
                await ctx.Response.Body.WriteAsync(rawPdf);
            },
            options);

        foreach (var path in new[]
                 {
                     "/api/v1/patients/11111111-1111-4111-8111-111111111111/documents/prescriptions/22222222-2222-4222-8222-222222222222/pdf",
                     "/api/v1/patients/11111111-1111-4111-8111-111111111111/documents/lab-results/22222222-2222-4222-8222-222222222222/stream",
                 })
        {
            var ctx = new DefaultHttpContext();
            ctx.Request.Path = path;
            await using var body = new MemoryStream();
            ctx.Response.Body = body;

            await middleware.InvokeAsync(ctx);
            Encoding.ASCII.GetString(body.ToArray()).Should().Be("%PDF-1.4\nhello");
        }
    }
}
