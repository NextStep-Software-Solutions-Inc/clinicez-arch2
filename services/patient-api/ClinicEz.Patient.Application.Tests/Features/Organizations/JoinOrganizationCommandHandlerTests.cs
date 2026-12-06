using System;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Features.Organizations.Commands.JoinOrganization;
using ClinicEz.Patient.Domain.Entities;
using ClinicEz.Patient.Domain.Interfaces;
using FluentAssertions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Patient.Application.Tests.Features.Organizations;

using PatientEntity = ClinicEz.Patient.Domain.Entities.Patient;

public sealed class JoinOrganizationCommandHandlerTests
{
    private readonly IPatientRepository _patientRepo = Substitute.For<IPatientRepository>();
    private readonly IOrganizationRepository _orgRepo = Substitute.For<IOrganizationRepository>();
    private readonly IOrganizationMembershipRepository _membershipRepo = Substitute.For<IOrganizationMembershipRepository>();
    private readonly IUnitOfWork _uow = Substitute.For<IUnitOfWork>();

    [Fact]
    public async Task Handle_WhenRolesJsonIsStringArray_ResolvesRoleAndCreatesMembership()
    {
        var patientId = Guid.NewGuid();
        var orgId = Guid.NewGuid();

        _patientRepo.GetByIdAsync(patientId, Arg.Any<CancellationToken>())
            .Returns(new PatientEntity { Id = patientId, Email = "maria@example.com" });
        _orgRepo.GetByIdAsync(orgId, Arg.Any<CancellationToken>())
            .Returns(new Organization
            {
                Id = orgId,
                Slug = "summit-network",
                Name = "Summit Corporate Health Network",
                IsPublic = true,
                RolesJson = "[\"Employee\",\"Dependent\",\"Institutional Member\"]",
            });
        _membershipRepo.GetByPatientAndOrgWithDeletedAsync(patientId, orgId, Arg.Any<CancellationToken>())
            .Returns((OrganizationMembership?)null);

        var handler = new JoinOrganizationCommandHandler(_patientRepo, _orgRepo, _membershipRepo, _uow);

        var result = await handler.Handle(
            new JoinOrganizationCommand(
                PatientId: patientId,
                OrganizationId: orgId,
                InviteCode: null,
                RoleId: "institutional_member",
                ConsentPrivacyPolicy: true,
                ConsentTermsAndConditions: true,
                ConsentDataSharing: true),
            CancellationToken.None);

        result.RoleId.Should().Be("institutional_member");
        result.RoleName.Should().Be("Institutional Member");
        await _membershipRepo.Received(1).AddAsync(Arg.Is<OrganizationMembership>(m =>
            m.OrganizationId == orgId &&
            m.PatientId == patientId &&
            m.RoleId == "institutional_member" &&
            m.RoleName == "Institutional Member"), Arg.Any<CancellationToken>());
        await _uow.Received(1).SaveChangesAsync(Arg.Any<CancellationToken>());
    }
}
