using System;
using ClinicEz.Clinic.Domain.Enums;

namespace ClinicEz.Clinic.Application.Common.Helpers;

public readonly record struct BillingDiscountResult(
    decimal DiscountPercentage,
    decimal DiscountAmount,
    decimal NetAmount,
    bool CeilingApplied
);

/// <summary>
/// Computes invoice discount percentage, peso discount amount, and net payable amount
/// across statutory discounts (Senior Citizen, PWD), PhilHealth coverage (with optional
/// coverage percentage and peso benefit ceiling), and custom percentage discounts.
/// </summary>
public static class BillingDiscountCalculator
{
    public static BillingDiscountResult Compute(
        decimal grossAmount,
        DiscountType discountType,
        decimal? customDiscountPercentage = null,
        decimal? discountAmountCap = null)
    {
        var normalizedGross = Math.Max(0m, Math.Round(grossAmount, 2, MidpointRounding.AwayFromZero));
        var normalizedCap = discountAmountCap.HasValue
            ? Math.Max(0m, Math.Round(discountAmountCap.Value, 2, MidpointRounding.AwayFromZero))
            : (decimal?)null;

        decimal discountPercentage = 0m;
        decimal discountAmount = 0m;
        bool ceilingApplied = false;

        if (discountType == DiscountType.SeniorCitizen || discountType == DiscountType.Pwd)
        {
            discountPercentage = 20.00m;
            discountAmount = Math.Round(normalizedGross * (discountPercentage / 100m), 2, MidpointRounding.AwayFromZero);
        }
        else if (discountType == DiscountType.PhilHealthKonsulta)
        {
            var coveragePct = customDiscountPercentage.HasValue
                ? Math.Clamp(Math.Round(customDiscountPercentage.Value, 2, MidpointRounding.AwayFromZero), 0m, 100m)
                : 100.00m;
            var uncappedDiscount = Math.Round(normalizedGross * (coveragePct / 100m), 2, MidpointRounding.AwayFromZero);

            if (normalizedCap.HasValue && normalizedCap.Value < uncappedDiscount)
            {
                discountAmount = normalizedCap.Value;
                ceilingApplied = true;
                discountPercentage = normalizedGross > 0m
                    ? Math.Round((discountAmount / normalizedGross) * 100m, 2, MidpointRounding.AwayFromZero)
                    : 0m;
            }
            else
            {
                discountAmount = uncappedDiscount;
                discountPercentage = coveragePct;
            }
        }
        else if (discountType == DiscountType.Custom && customDiscountPercentage.HasValue)
        {
            discountPercentage = Math.Clamp(Math.Round(customDiscountPercentage.Value, 2, MidpointRounding.AwayFromZero), 0m, 100m);
            var uncappedDiscount = Math.Round(normalizedGross * (discountPercentage / 100m), 2, MidpointRounding.AwayFromZero);

            if (normalizedCap.HasValue && normalizedCap.Value < uncappedDiscount)
            {
                discountAmount = normalizedCap.Value;
                ceilingApplied = true;
                discountPercentage = normalizedGross > 0m
                    ? Math.Round((discountAmount / normalizedGross) * 100m, 2, MidpointRounding.AwayFromZero)
                    : 0m;
            }
            else
            {
                discountAmount = uncappedDiscount;
            }
        }

        if (discountAmount > normalizedGross)
        {
            discountAmount = normalizedGross;
        }

        var netAmount = Math.Max(0m, Math.Round(normalizedGross - discountAmount, 2, MidpointRounding.AwayFromZero));
        return new BillingDiscountResult(discountPercentage, discountAmount, netAmount, ceilingApplied);
    }
}
