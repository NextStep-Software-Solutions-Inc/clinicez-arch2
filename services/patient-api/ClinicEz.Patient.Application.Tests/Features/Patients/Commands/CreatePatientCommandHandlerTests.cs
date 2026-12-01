using ClinicEz.Shared.Exceptions;
using FluentAssertions;
using NSubstitute;
using ClinicEz.Patient.Application.Features.Patients.Commands.CreatePatient;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Interfaces;

namespace ClinicEz.Patient.Application.Tests.Features.Patients.Commands;

using Patient = ClinicEz.Patient.Domain.Entities.Patient;

public sealed class CreatePatientCommandHandlerTests
{
    private readonly IPatientRepository _repo = Substitute.For<IPatientRepository>();
    private readonly IUnitOfWork _uow = Substitute.For<IUnitOfWork>();

    private CreatePatientCommandHandler CreateHandler() => new(_repo, _uow);

    private static CreatePatientCommand TestCommand(string clerkId = "clerk_test_123") =>
        new(clerkId, "Juan", null, "Dela Cruz", null, "Male", null, "Filipino");

    [Fact]
    public async Task Handle_WhenPatientDoesNotExist_CreatesPatientAndReturnsId()
    {
        // Arrange
        _repo.GetByClerkUserIdAsync("clerk_test_123", Arg.Any<CancellationToken>())
            .Returns((Patient?)null);
        _uow.SaveChangesAsync(Arg.Any<CancellationToken>()).Returns(1);

        // Act
        var id = await CreateHandler().Handle(TestCommand(), CancellationToken.None);

        // Assert
        id.Should().NotBeEmpty();

        await _repo.Received(1).AddAsync(
            Arg.Is<Patient>(p =>
                p.ClerkUserId == "clerk_test_123" &&
                p.FirstName == "Juan" &&
                p.LastName == "Dela Cruz"),
            Arg.Any<CancellationToken>());

        await _uow.Received(1).SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_WhenPatientAlreadyExists_ReturnsExistingId_WithoutSaving()
    {
        // Arrange
        var existingId = Guid.NewGuid();
        _repo.GetByClerkUserIdAsync("clerk_test_123", Arg.Any<CancellationToken>())
            .Returns(new Patient { Id = existingId, ClerkUserId = "clerk_test_123" });

        // Act
        var resultId = await CreateHandler().Handle(TestCommand(), CancellationToken.None);

        // Assert
        resultId.Should().Be(existingId);
        await _repo.DidNotReceive().AddAsync(Arg.Any<Patient>(), Arg.Any<CancellationToken>());
        await _uow.DidNotReceive().SaveChangesAsync(Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Handle_WhenVerifiedEmailsProvided_PersistsPrimaryVerifiedEmailOnNewPatient()
    {
        _repo.GetByClerkUserIdAsync("clerk_new_email", Arg.Any<CancellationToken>())
            .Returns((Patient?)null);
        _repo.GetSingleUnlinkedByVerifiedEmailsAsync(Arg.Any<IReadOnlyList<string>>(), Arg.Any<CancellationToken>())
            .Returns((Patient?)null);
        _uow.SaveChangesAsync(Arg.Any<CancellationToken>()).Returns(1);

        var cmd = new CreatePatientCommand(
            "clerk_new_email", "Justine", null, "Tabasan", null, "Female", null, "Filipino",
            ["justinemae.tabasan@nextstep-software.com"]);

        await CreateHandler().Handle(cmd, CancellationToken.None);

        await _repo.Received(1).AddAsync(
            Arg.Is<Patient>(p =>
                p.ClerkUserId == "clerk_new_email" &&
                p.Email == "justinemae.tabasan@nextstep-software.com"),
            Arg.Any<CancellationToken>());
    }
}
