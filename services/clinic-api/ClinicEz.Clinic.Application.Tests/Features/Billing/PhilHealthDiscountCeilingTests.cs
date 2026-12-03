using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.Billing.Commands;
using ClinicEz.Clinic.Application.Features.Billing.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Enums;
using ClinicEz.Clinic.Domain.Interfaces;
using FluentAssertions;
using NSubstitute;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Billing;

public class PhilHealthDiscountCeilingTests
{
    [Fact]
    public void Calculator_DefaultsToFull100PercentCoverage_WhenNoCeilingOrCustomPercentGiven()
    {
        var result = BillingDiscountCalculator.Compute(1500m, DiscountType.PhilHealthKonsulta);

        result.DiscountPercentage.Should().Be(100.00m);
        result.DiscountAmount.Should().Be(1500.00m);
        result.NetAmount.Should().Be(0m);
        result.CeilingApplied.Should().BeFalse();
    }

    [Fact]
    public void Calculator_AppliesPesoCeiling_WhenGrossExceedsPhilHealthBenefitCap()
    {
        var result = BillingDiscountCalculator.Compute(
            grossAmount: 2000m,
            discountType: DiscountType.PhilHealthKonsulta,
            customDiscountPercentage: 100m,
            discountAmountCap: 1700m);

        result.DiscountAmount.Should().Be(1700.00m);
        result.NetAmount.Should().Be(300.00m);
        result.DiscountPercentage.Should().Be(85.00m);
        result.CeilingApplied.Should().BeTrue();
    }

    [Fact]
    public void Calculator_AppliesPartialCoveragePercentage_WithoutExceedingCap()
    {
        var result = BillingDiscountCalculator.Compute(
            grossAmount: 1000m,
            discountType: DiscountType.PhilHealthKonsulta,
            customDiscountPercentage: 80m,
            discountAmountCap: 1700m);

        result.DiscountAmount.Should().Be(800.00m);
        result.NetAmount.Should().Be(200.00m);
        result.DiscountPercentage.Should().Be(80.00m);
        result.CeilingApplied.Should().BeFalse();
    }

    [Fact]
    public void Calculator_AppliesCeilingOverPartialPercentage_WhenPercentageExceedsCap()
    {
        var result = BillingDiscountCalculator.Compute(
            grossAmount: 3000m,
            discountType: DiscountType.PhilHealthKonsulta,
            customDiscountPercentage: 80m,
            discountAmountCap: 1500m);

        result.DiscountAmount.Should().Be(1500.00m);
        result.NetAmount.Should().Be(1500.00m);
        result.DiscountPercentage.Should().Be(50.00m);
        result.CeilingApplied.Should().BeTrue();
    }

    [Fact]
    public async Task CreateInvoice_And_UpdateInvoice_RespectPhilHealthCoverageCeiling()
    {
        var clinicContext = Substitute.For<IClinicContext>();
        clinicContext.ClinicId.Returns(Guid.NewGuid());
        clinicContext.TenantId.Returns("tenant-ph-cap");
        clinicContext.StaffId.Returns(Guid.NewGuid());

        var (context, uow, sieve) = TestDbHelper.CreateTestContext(clinicContext);
        var invoiceRepo = TestDbHelper.CreateRepository<Invoice>(context, sieve);
        var patientRepo = TestDbHelper.CreateRepository<Patient>(context, sieve);
        var encounterRepo = TestDbHelper.CreateRepository<ConsultationEncounter>(context, sieve);
        var publisher = Substitute.For<IBillingRequestPublisher>();

        var createHandler = new CreateInvoiceCommandHandler(invoiceRepo, patientRepo, encounterRepo, uow, clinicContext, publisher);
        var updateHandler = new UpdateInvoiceCommandHandler(invoiceRepo, patientRepo, encounterRepo, uow, clinicContext, publisher);

        var created = await createHandler.Handle(new CreateInvoiceCommand(
            PatientId: Guid.NewGuid(),
            PatientName: "Juan Dela Cruz",
            DiscountType: DiscountType.PhilHealthKonsulta,
            DiscountIdNumber: "12-345678901-2",
            CustomDiscountPercentage: 100m,
            DiscountAmountCap: 1700m,
            LineItems: new List<CreateInvoiceLineItemRequest>
            {
                new(null, null, null, "CONS", "General Consultation", "Consultation", 500m, 1),
                new(null, null, null, "LAB-PANEL", "Comprehensive Lab Panel", "Laboratory", 1500m, 1)
            }
        ), CancellationToken.None);

        created.GrossAmount.Should().Be(2000m);
        created.DiscountAmount.Should().Be(1700m);
        created.DiscountPercentage.Should().Be(85m);
        created.NetAmount.Should().Be(300m);
        created.BalanceDue.Should().Be(300m);

        var updated = await updateHandler.Handle(new UpdateInvoiceCommand(
            InvoiceId: created.Id,
            DiscountType: DiscountType.PhilHealthKonsulta,
            DiscountIdNumber: "12-345678901-2",
            CustomDiscountPercentage: 50m,
            DiscountAmountCap: 1700m
        ), CancellationToken.None);

        updated.DiscountAmount.Should().Be(1000m);
        updated.DiscountPercentage.Should().Be(50m);
        updated.NetAmount.Should().Be(1000m);
        updated.BalanceDue.Should().Be(1000m);
    }
}
