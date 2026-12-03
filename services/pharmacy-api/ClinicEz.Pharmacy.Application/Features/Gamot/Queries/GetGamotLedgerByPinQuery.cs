using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Pharmacy.Application.Features.Gamot.DTOs;
using ClinicEz.Pharmacy.Domain.Entities;
using ClinicEz.Pharmacy.Domain.Interfaces;
using ClinicEz.Shared.Common;
using ClinicEz.Shared.Exceptions;
using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace ClinicEz.Pharmacy.Application.Features.Gamot.Queries;

public sealed record GetGamotLedgerByPinQuery(
    string PhilHealthIdentificationNumber,
    string? BenefitYear = null) : IRequest<ApiResponse<GamotBeneficiaryLedgerDto>>;

public sealed class GetGamotLedgerByPinQueryValidator : AbstractValidator<GetGamotLedgerByPinQuery>
{
    public GetGamotLedgerByPinQueryValidator()
    {
        RuleFor(x => x.PhilHealthIdentificationNumber)
            .NotEmpty().WithMessage("PhilHealth Identification Number (PIN) is required.")
            .Must(pin => GetGamotLedgerByPinQueryHandler.TryNormalizeValidMod11Pin(pin, out _))
            .WithMessage("Enter a valid 12-digit PhilHealth Identification Number (PIN) with a valid Modulus-11 check digit.");
    }
}

public sealed class GetGamotLedgerByPinQueryHandler : IRequestHandler<GetGamotLedgerByPinQuery, ApiResponse<GamotBeneficiaryLedgerDto>>
{
    private const string ManilaTimeZoneId = "Asia/Manila";
    private static readonly int[] Mod11Weights = [6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2];

    private readonly IRepository<GamotBeneficiaryLedger> _ledgerRepo;
    private readonly IRepository<PrescriptionOrder> _orderRepo;
    private readonly Func<DateTime> _utcNowProvider;

    [ActivatorUtilitiesConstructor]
    public GetGamotLedgerByPinQueryHandler(
        IRepository<GamotBeneficiaryLedger> ledgerRepo,
        IRepository<PrescriptionOrder> orderRepo)
        : this(ledgerRepo, orderRepo, () => DateTime.UtcNow)
    {
    }

    public GetGamotLedgerByPinQueryHandler(
        IRepository<GamotBeneficiaryLedger> ledgerRepo,
        IRepository<PrescriptionOrder> orderRepo,
        Func<DateTime> utcNowProvider)
    {
        _ledgerRepo = ledgerRepo;
        _orderRepo = orderRepo;
        _utcNowProvider = utcNowProvider ?? (() => DateTime.UtcNow);
    }

    public async Task<ApiResponse<GamotBeneficiaryLedgerDto>> Handle(
        GetGamotLedgerByPinQuery request,
        CancellationToken cancellationToken)
    {
        if (!TryNormalizeValidMod11Pin(request.PhilHealthIdentificationNumber, out var pin))
        {
            throw new BadRequestException(
                "Enter a valid 12-digit PhilHealth Identification Number (PIN) with a valid Modulus-11 check digit.");
        }

        var year = !string.IsNullOrWhiteSpace(request.BenefitYear)
            ? request.BenefitYear.Trim()
            : ResolveManilaYear(_utcNowProvider()).ToString();

        var ledger = await _ledgerRepo.Query(l => l.PhilHealthIdentificationNumber == pin && l.BenefitYear == year)
            .Include(l => l.Transactions)
            .FirstOrDefaultAsync(cancellationToken);

        if (ledger == null)
        {
            // Lookup patient name from previous prescription if available
            var patientName = await _orderRepo.Query(o => o.PhilHealthIdentificationNumber == pin)
                .OrderByDescending(o => o.IssuedAt)
                .Select(o => o.PatientName)
                .FirstOrDefaultAsync(cancellationToken) ?? "Eligible PhilHealth Beneficiary";

            var defaultDto = new GamotBeneficiaryLedgerDto(
                Id: Guid.Empty,
                PatientName: patientName,
                PhilHealthIdentificationNumber: pin,
                MemberPhilHealthIdentificationNumber: null,
                BenefitYear: year,
                AnnualAllocation: GamotBeneficiaryLedger.DefaultAnnualAllocation,
                TotalAmountUtilized: 0.00m,
                RemainingBalance: GamotBeneficiaryLedger.DefaultAnnualAllocation,
                Transactions: Array.Empty<GamotLedgerTransactionDto>());

            return ApiResponse<GamotBeneficiaryLedgerDto>.Success(defaultDto, "Beneficiary has an available annual GAMOT benefit allocation of PHP 20,000.00.");
        }

        var transactionDtos = ledger.Transactions
            .OrderByDescending(t => t.TransactionDate)
            .Select(t => new GamotLedgerTransactionDto(
                t.Id,
                t.PrescriptionOrderId,
                t.PrescriptionOrderItemId,
                t.PrescriptionNumber,
                t.TransactionDate,
                t.PhilHealthDrugCode,
                t.GenericName,
                t.BrandName,
                t.QuantityDispensed,
                t.PhilHealthReferencePrice,
                t.TotalGamotAmount,
                t.PatientCoPay,
                t.UniquePrescriptionSecurityCode,
                t.DispensingPharmacistName,
                t.DispensingPharmacistPrc,
                t.HciAccreditationNumber,
                t.Status,
                t.Notes))
            .ToList();

        var dto = new GamotBeneficiaryLedgerDto(
            Id: ledger.Id,
            PatientName: ledger.PatientName,
            PhilHealthIdentificationNumber: ledger.PhilHealthIdentificationNumber,
            MemberPhilHealthIdentificationNumber: ledger.MemberPhilHealthIdentificationNumber,
            BenefitYear: ledger.BenefitYear,
            AnnualAllocation: ledger.AnnualAllocation,
            TotalAmountUtilized: ledger.TotalAmountUtilized,
            RemainingBalance: ledger.RemainingBalance,
            Transactions: transactionDtos);

        return ApiResponse<GamotBeneficiaryLedgerDto>.Success(dto);
    }

    public static bool TryNormalizeValidMod11Pin(string? rawPin, out string normalizedPin)
    {
        normalizedPin = string.Empty;
        if (string.IsNullOrWhiteSpace(rawPin))
        {
            return false;
        }

        Span<char> buffer = stackalloc char[12];
        var digitCount = 0;
        var hasNonZero = false;

        foreach (var ch in rawPin)
        {
            if (char.IsDigit(ch))
            {
                if (digitCount == 12)
                {
                    return false;
                }
                buffer[digitCount++] = ch;
                if (ch != '0')
                {
                    hasNonZero = true;
                }
            }
            else if (ch is not ('-' or ' ' or '\t'))
            {
                return false;
            }
        }

        if (digitCount != 12 || !hasNonZero)
        {
            return false;
        }

        var sum = 0;
        for (var i = 0; i < 11; i++)
        {
            sum += (buffer[i] - '0') * Mod11Weights[i];
        }

        var remainder = sum % 11;
        var expectedCheckDigit = (11 - remainder) % 11;
        if (expectedCheckDigit == 10)
        {
            expectedCheckDigit = 0;
        }

        if (buffer[11] - '0' != expectedCheckDigit)
        {
            return false;
        }

        normalizedPin = new string(buffer);
        return true;
    }

    private static int ResolveManilaYear(DateTime utcNow)
    {
        var normalizedUtc = utcNow.Kind == DateTimeKind.Utc
            ? utcNow
            : DateTime.SpecifyKind(utcNow, DateTimeKind.Utc);
        TimeZoneInfo tz;
        try
        {
            tz = TimeZoneInfo.FindSystemTimeZoneById(ManilaTimeZoneId);
        }
        catch
        {
            tz = TimeZoneInfo.CreateCustomTimeZone("PHT", TimeSpan.FromHours(8), "Philippine Standard Time", "PHT");
        }

        return TimeZoneInfo.ConvertTimeFromUtc(normalizedUtc, tz).Year;
    }
}
