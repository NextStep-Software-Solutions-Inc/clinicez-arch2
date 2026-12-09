using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interfaces;
using MediatR;
using ClinicEz.Patient.Api.Abstractions;
using ClinicEz.Patient.Api.Auth;
using ClinicEz.Patient.Application.Features.Patients.Commands.CreatePatient;

namespace ClinicEz.Patient.Api.Endpoints.Patients;

public sealed record CreatePatientRequest(
    string ClerkUserId,
    string FirstName,
    string? MiddleName,
    string LastName,
    string? Suffix,
    string? Sex,
    DateOnly? DateOfBirth,
    string? Nationality,
    string? Email = null);

public sealed class CreatePatientEndpoint : IEndpoint
{
    public void MapEndpoint(IEndpointRouteBuilder app)
    {
        app.MapPost("/patients", async (
                CreatePatientRequest request,
                HttpContext httpContext,
                ICurrentUserService currentUser,
                ISender sender,
                CancellationToken ct) =>
            {
                if (!string.Equals(request.ClerkUserId, currentUser.UserId, StringComparison.Ordinal))
                    throw new ForbiddenException("A patient profile can only be created for the signed-in user.");

                var verifiedEmails = ClaimEmailExtractor.ExtractVerifiedEmails(httpContext.User);
                var id = await sender.Send(new CreatePatientCommand(
                    request.ClerkUserId,
                    request.FirstName,
                    request.MiddleName,
                    request.LastName,
                    request.Suffix,
                    request.Sex,
                    request.DateOfBirth,
                    request.Nationality,
                    verifiedEmails,
                    request.Email), ct);

                return Results.Created(
                    $"/api/v1/patients/{id}",
                    ApiResponse<Guid>.Success(id, "Patient profile created."));
            })
            .WithTags("Patients")
            .WithName("CreatePatient")
            .WithSummary("Create a new patient profile linked to a Clerk user")
            .WithDescription("Creates a patient profile in the backend database linked to a Clerk identity after onboarding.")
            .Produces<ApiResponse<Guid>>(StatusCodes.Status201Created)
            .Produces<ApiResponse<object>>(StatusCodes.Status403Forbidden)
            .Produces<ApiResponse<object>>(StatusCodes.Status409Conflict)
            .ProducesValidationProblem()
            .RequireAuthorization();
    }
}
