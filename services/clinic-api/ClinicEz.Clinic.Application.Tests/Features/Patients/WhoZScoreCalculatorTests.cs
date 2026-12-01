using System;
using ClinicEz.Clinic.Infrastructure.PhilHealth.Services;
using FluentAssertions;
using Xunit;

namespace ClinicEz.Clinic.Application.Tests.Features.Patients;

public class WhoZScoreCalculatorTests
{
    private readonly WhoZScoreCalculator _calculator;

    public WhoZScoreCalculatorTests()
    {
        _calculator = new WhoZScoreCalculator();
    }

    [Fact]
    public void Calculate_ChildOver60Months_ReturnsNull()
    {
        // 61 months old (5 years + 1 month)
        var today = new DateOnly(2026, 10, 1);
        var dob = new DateOnly(2021, 9, 1); // 61 months

        var result = _calculator.Calculate(dob, "Male", 110m, 18m, assessmentDate: today);

        result.Should().BeNull("statutory dataset boundary is Under-5 (0 to 60 months)");
    }

    [Fact]
    public void Calculate_NegativeAge_ReturnsNull()
    {
        var today = new DateOnly(2026, 10, 1);
        var dob = new DateOnly(2026, 11, 1); // Future DOB

        var result = _calculator.Calculate(dob, "Female", 50m, 3.5m, assessmentDate: today);

        result.Should().BeNull();
    }

    [Fact]
    public void Calculate_ValidUnder5Boy_ReturnsEvaluationWithZScoresAndCategory()
    {
        // 12 months old boy, 75 cm length, 10 kg weight
        var today = new DateOnly(2026, 10, 1);
        var dob = new DateOnly(2025, 10, 1); // 12 months

        var result = _calculator.Calculate(dob, "Male", 75.0m, 10.0m, isMeasuredRecumbent: true, assessmentDate: today);

        result.Should().NotBeNull();
        result!.PhilHealthZScoreCategory.Should().NotBeNullOrWhiteSpace();
        result.PhilHealthZScoreCode.Should().NotBeNullOrWhiteSpace();
        result.WeightForHeightZScore.Should().NotBeNull();
        result.WeightForAgeZScore.Should().NotBeNull();
        result.HeightForAgeZScore.Should().NotBeNull();
    }

    [Fact]
    public void Calculate_BoyWithLengthTriggering7DotDot9CatalogEntry_SanitizesTypoGracefully()
    {
        // lib_zscore.json line 1386: code "boys-0-23/0285" length 62.5cm, weight "7..9"
        var today = new DateOnly(2026, 10, 1);
        var dob = new DateOnly(2026, 1, 1); // 9 months boy

        var result = _calculator.Calculate(dob, "M", 71.0m, 8.0m, isMeasuredRecumbent: true, assessmentDate: today);

        result.Should().NotBeNull();
        result!.PhilHealthZScoreCategory.Should().Be("Normal");
    }

    [Fact]
    public void Calculate_PostureAdjustment_AffectsEffectiveLength()
    {
        var today = new DateOnly(2026, 10, 1);
        var dob = new DateOnly(2025, 10, 1); // 12 months old (< 24m)

        // Measured standing (not recumbent) should have +0.7cm posture adjustment applied
        var evalStanding = _calculator.Calculate(dob, "Male", 74.3m, 9.5m, isMeasuredRecumbent: false, assessmentDate: today);
        var evalRecumbent = _calculator.Calculate(dob, "Male", 75.0m, 9.5m, isMeasuredRecumbent: true, assessmentDate: today);

        evalStanding.Should().NotBeNull();
        evalRecumbent.Should().NotBeNull();
        // 74.3 + 0.7 = 75.0 cm => identical adjusted length, HAZ, and WHZ bracket!
        evalStanding!.AdjustedLengthHeightCm.Should().Be(75.0m);
        evalStanding.PhilHealthZScoreCode.Should().Be(evalRecumbent!.PhilHealthZScoreCode);
        evalStanding.HeightForAgeZScore.Should().Be(evalRecumbent.HeightForAgeZScore);
    }

    // Official WHO 2006 Weight-for-Age (WAZ) LMS accuracy checks across Boys & Girls at 0, 3, 6, 12, 24, 36, 60 months
    // Exact age in days = round(months * 30.4375) so exactMonths matches integer WHO table points precisely.
    [Theory]
    // Boys: 0m, 3m, 6m, 12m, 24m, 36m, 60m — exact WHO 2006 -3SD, -2SD, 0SD, +2SD, +3SD from wfa_boys_0-to-5-years_zscores.xlsx
    [InlineData("M", 0, 0, 2.08, 2.46, 3.35, 4.42, 5.03)]
    [InlineData("M", 3, 91, 4.44, 5.02, 6.38, 8.02, 8.97)]
    [InlineData("M", 6, 183, 5.67, 6.35, 7.93, 9.85, 10.95)]
    [InlineData("M", 12, 365, 6.93, 7.74, 9.65, 11.99, 13.34)]
    [InlineData("M", 24, 731, 8.63, 9.67, 12.15, 15.28, 17.13)]
    [InlineData("M", 36, 1096, 10.02, 11.28, 14.34, 18.31, 20.73)]
    [InlineData("M", 60, 1826, 12.37, 14.07, 18.34, 24.16, 27.86)]
    // Girls: 0m, 3m, 6m, 12m, 24m, 36m, 60m — exact WHO 2006 -3SD, -2SD, 0SD, +2SD, +3SD from wfa_girls_0-to-5-years_zscores.xlsx
    [InlineData("F", 0, 0, 2.03, 2.39, 3.23, 4.23, 4.79)]
    [InlineData("F", 3, 91, 3.99, 4.54, 5.85, 7.51, 8.51)]
    [InlineData("F", 6, 183, 5.09, 5.73, 7.30, 9.34, 10.58)]
    [InlineData("F", 12, 365, 6.27, 7.04, 8.95, 11.51, 13.12)]
    [InlineData("F", 24, 731, 8.07, 9.04, 11.48, 14.85, 17.01)]
    [InlineData("F", 36, 1096, 9.61, 10.81, 13.85, 18.14, 20.95)]
    [InlineData("F", 60, 1826, 12.05, 13.74, 18.22, 24.92, 29.55)]
    public void Calculate_OfficialWho2006WazLms_MatchesReferenceThresholdsWithin005Sd(
        string sex,
        int targetMonths,
        int exactDays,
        decimal wNeg3,
        decimal wNeg2,
        decimal w0,
        decimal wPos2,
        decimal wPos3)
    {
        var assessmentDate = new DateOnly(2026, 10, 15);
        var dob = assessmentDate.AddDays(-exactDays);
        var recumbent = targetMonths < 24;
        var nominalHeight = targetMonths < 24 ? 65m : 95m;

        var eval0 = _calculator.Calculate(dob, sex, nominalHeight, w0, recumbent, assessmentDate);
        var evalNeg2 = _calculator.Calculate(dob, sex, nominalHeight, wNeg2, recumbent, assessmentDate);
        var evalNeg3 = _calculator.Calculate(dob, sex, nominalHeight, wNeg3, recumbent, assessmentDate);
        var evalPos2 = _calculator.Calculate(dob, sex, nominalHeight, wPos2, recumbent, assessmentDate);
        var evalPos3 = _calculator.Calculate(dob, sex, nominalHeight, wPos3, recumbent, assessmentDate);

        eval0!.WeightForAgeZScore.Should().BeApproximately(0.00m, 0.05m);
        evalNeg2!.WeightForAgeZScore.Should().BeApproximately(-2.00m, 0.05m);
        evalNeg3!.WeightForAgeZScore.Should().BeApproximately(-3.00m, 0.05m);
        evalPos2!.WeightForAgeZScore.Should().BeApproximately(2.00m, 0.05m);
        evalPos3!.WeightForAgeZScore.Should().BeApproximately(3.00m, 0.05m);
    }

    // Official WHO 2006 Length/Height-for-Age (LAZ/HAZ) LMS accuracy checks across Boys & Girls
    // including the 24.0m standing height transition (87.12 cm boys, 85.72 cm girls)
    [Theory]
    [InlineData("M", 0, 0, 44.20, 46.10, 49.88, 53.67, 55.56)]
    [InlineData("M", 3, 91, 55.30, 57.34, 61.43, 65.52, 67.56)]
    [InlineData("M", 6, 183, 61.20, 63.34, 67.62, 71.90, 74.04)]
    [InlineData("M", 12, 365, 68.62, 71.00, 75.75, 80.50, 82.88)]
    [InlineData("M", 24, 731, 77.95, 81.01, 87.12, 93.23, 96.28)]
    [InlineData("M", 36, 1096, 84.96, 88.67, 96.08, 103.50, 107.20)]
    [InlineData("M", 60, 1826, 96.06, 100.70, 109.96, 119.23, 123.87)]
    [InlineData("F", 0, 0, 43.56, 45.42, 49.15, 52.87, 54.74)]
    [InlineData("F", 3, 91, 53.49, 55.59, 59.80, 64.01, 66.12)]
    [InlineData("F", 6, 183, 58.93, 61.20, 65.73, 70.26, 72.53)]
    [InlineData("F", 12, 365, 66.29, 68.87, 74.02, 79.16, 81.74)]
    [InlineData("F", 24, 731, 76.04, 79.26, 85.72, 92.17, 95.40)]
    [InlineData("F", 36, 1096, 83.63, 87.44, 95.05, 102.67, 106.47)]
    [InlineData("F", 60, 1826, 95.15, 99.91, 109.42, 118.94, 123.69)]
    public void Calculate_OfficialWho2006LazHazLms_MatchesReferenceThresholdsWithin005Sd(
        string sex,
        int targetMonths,
        int exactDays,
        decimal hNeg3,
        decimal hNeg2,
        decimal h0,
        decimal hPos2,
        decimal hPos3)
    {
        var assessmentDate = new DateOnly(2026, 10, 15);
        var dob = assessmentDate.AddDays(-exactDays);
        var recumbent = targetMonths < 24;
        var nominalWeight = 10m;

        var eval0 = _calculator.Calculate(dob, sex, h0, nominalWeight, recumbent, assessmentDate);
        var evalNeg2 = _calculator.Calculate(dob, sex, hNeg2, nominalWeight, recumbent, assessmentDate);
        var evalNeg3 = _calculator.Calculate(dob, sex, hNeg3, nominalWeight, recumbent, assessmentDate);
        var evalPos2 = _calculator.Calculate(dob, sex, hPos2, nominalWeight, recumbent, assessmentDate);
        var evalPos3 = _calculator.Calculate(dob, sex, hPos3, nominalWeight, recumbent, assessmentDate);

        eval0!.HeightForAgeZScore.Should().BeApproximately(0.00m, 0.05m);
        evalNeg2!.HeightForAgeZScore.Should().BeApproximately(-2.00m, 0.05m);
        evalNeg3!.HeightForAgeZScore.Should().BeApproximately(-3.00m, 0.05m);
        evalPos2!.HeightForAgeZScore.Should().BeApproximately(2.00m, 0.05m);
        evalPos3!.HeightForAgeZScore.Should().BeApproximately(3.00m, 0.05m);
    }

    [Fact]
    public void Calculate_RestrictedTailLinearization_AppliesCleanlyBeyondPlusMinus3Sd()
    {
        var assessmentDate = new DateOnly(2026, 10, 15);
        var dob = assessmentDate.AddDays(-1826); // 60 months girl (L = -0.3518, strong negative skewness)

        // At 60m girls: SD2pos = 24.9163, SD3pos = 29.5475 (SD23pos = 4.6312 kg).
        // Without WHO restricted-tail correction, raw Box-Cox at 38.81 kg would wildly blow up;
        // with WHO restricted tail: 3 + (38.81 - 29.5475) / 4.6312 = +5.00 SD.
        var evalExtremeHigh = _calculator.Calculate(dob, "F", 109.4m, 38.81m, isMeasuredRecumbent: false, assessmentDate);
        evalExtremeHigh!.WeightForAgeZScore.Should().BeApproximately(5.00m, 0.05m);

        // SD3neg = 12.0538, SD2neg = 13.7429 (SD23neg = 1.6891 kg). At 10.36 kg -> -4.00 SD.
        var evalExtremeLow = _calculator.Calculate(dob, "F", 109.4m, 10.36m, isMeasuredRecumbent: false, assessmentDate);
        evalExtremeLow!.WeightForAgeZScore.Should().BeApproximately(-4.00m, 0.05m);
    }

    [Fact]
    public void Calculate_SanitizesAllCorruptedPhilHealthSeedEntries_AndPreservesWhzCategoryParity()
    {
        var today = new DateOnly(2026, 10, 15);
        var dob12m = new DateOnly(2025, 10, 15); // 12m (0-23 band)
        var dob36m = new DateOnly(2023, 10, 15); // 36m (24-60 band)

        // 1. boys-0-23 72.5cm +2SD was 40.5 -> sanitized to 10.5
        var b725Normal = _calculator.Calculate(dob12m, "M", 72.5m, 10.5m, true, today)!;
        b725Normal.PhilHealthZScoreCategory.Should().Be("Normal");
        b725Normal.WeightForHeightZScore.Should().Be(2.00m);

        var b725Overweight = _calculator.Calculate(dob12m, "M", 72.5m, 11.0m, true, today)!;
        b725Overweight.PhilHealthZScoreCategory.Should().Be("Overweight");
        b725Overweight.WeightForHeightZScore.Should().BeGreaterThan(2.00m).And.BeLessThanOrEqualTo(3.00m);

        // 2. boys-0-23 73cm +2SD was 40.8 -> sanitized to 10.8
        var b730Overweight = _calculator.Calculate(dob12m, "M", 73.0m, 11.2m, true, today)!;
        b730Overweight.PhilHealthZScoreCategory.Should().Be("Overweight");
        b730Overweight.WeightForHeightZScore.Should().BeGreaterThan(2.00m).And.BeLessThanOrEqualTo(3.00m);

        // 3. boys-0-23 58.5cm >+3SD was 7.9 -> sanitized to 7.4 (+3SD is 7.2)
        var b585Obese = _calculator.Calculate(dob12m, "M", 58.5m, 7.4m, true, today)!;
        b585Obese.PhilHealthZScoreCategory.Should().Be("Obese");
        b585Obese.WeightForHeightZScore.Should().BeGreaterThan(3.00m);

        // 4. girls-0-23 64.5cm <-3SD was 5.6 -> sanitized to 5.3 (-3SD is 5.4)
        var g645ModWasted = _calculator.Calculate(dob12m, "F", 64.5m, 5.4m, true, today)!;
        g645ModWasted.PhilHealthZScoreCategory.Should().Be("Moderately Wasted");
        g645ModWasted.WeightForHeightZScore.Should().Be(-3.00m);

        var g645SevWasted = _calculator.Calculate(dob12m, "F", 64.5m, 5.3m, true, today)!;
        g645SevWasted.PhilHealthZScoreCategory.Should().Be("Severely Wasted");
        g645SevWasted.WeightForHeightZScore.Should().BeLessThan(-3.00m);

        // 5. girls-24-60 79.5cm +3SD was 3.4 -> sanitized to 13.4
        var g795Overweight = _calculator.Calculate(dob36m, "F", 79.5m, 13.0m, false, today)!;
        g795Overweight.PhilHealthZScoreCategory.Should().Be("Overweight");
        g795Overweight.WeightForHeightZScore.Should().BeGreaterThan(2.00m).And.BeLessThanOrEqualTo(3.00m);

        // 6. girls-24-60 99cm <-3SD was 1.4 -> sanitized to 11.4 (-3SD is 11.5)
        var g990SevWasted = _calculator.Calculate(dob36m, "F", 99.0m, 11.0m, false, today)!;
        g990SevWasted.PhilHealthZScoreCategory.Should().Be("Severely Wasted");
        g990SevWasted.WeightForHeightZScore.Should().BeLessThan(-3.00m);

        // 7. boys-24-60 102.5cm -3SD was 2.6 -> sanitized to 12.6
        var b1025SevWasted = _calculator.Calculate(dob36m, "M", 102.5m, 12.5m, false, today)!;
        b1025SevWasted.PhilHealthZScoreCategory.Should().Be("Severely Wasted");
        b1025SevWasted.WeightForHeightZScore.Should().BeLessThan(-3.00m);

        var b1025ModWasted = _calculator.Calculate(dob36m, "M", 102.5m, 12.6m, false, today)!;
        b1025ModWasted.PhilHealthZScoreCategory.Should().Be("Moderately Wasted");
        b1025ModWasted.WeightForHeightZScore.Should().Be(-3.00m);

        // 8. boys-24-60 106cm -2SD was 15.5 -> sanitized to 14.5
        var b1060Normal = _calculator.Calculate(dob36m, "M", 106.0m, 14.5m, false, today)!;
        b1060Normal.PhilHealthZScoreCategory.Should().Be("Normal");
        b1060Normal.WeightForHeightZScore.Should().Be(-2.00m);
    }

    [Fact]
    public void Calculate_InterpolatesMissingHeightBrackets_Girls69Point5AndBoys108Point0()
    {
        var today = new DateOnly(2026, 10, 15);
        var dob36m = new DateOnly(2023, 10, 15);

        // Missing in lib_zscore.json: girls-24-60 69.5cm (between 69.0 and 70.0)
        var girl695 = _calculator.Calculate(dob36m, "F", 69.5m, 8.2m, isMeasuredRecumbent: false, today);
        girl695.Should().NotBeNull();
        girl695!.PhilHealthZScoreCategory.Should().Be("Normal");
        girl695.PhilHealthZScoreCode.Should().NotBeNullOrWhiteSpace();
        girl695.WeightForHeightZScore.Should().BeInRange(-2.00m, 2.00m);

        // Missing in lib_zscore.json: boys-24-60 108.0cm (between 107.5 and 108.5)
        var boy1080 = _calculator.Calculate(dob36m, "M", 108.0m, 17.8m, isMeasuredRecumbent: false, today);
        boy1080.Should().NotBeNull();
        boy1080!.PhilHealthZScoreCategory.Should().Be("Normal");
        boy1080.PhilHealthZScoreCode.Should().NotBeNullOrWhiteSpace();
        boy1080.WeightForHeightZScore.Should().BeInRange(-2.00m, 2.00m);

        // Check overweight & severely wasted on interpolated 108.0cm bracket
        var boy1080Obese = _calculator.Calculate(dob36m, "M", 108.0m, 25.0m, isMeasuredRecumbent: false, today)!;
        boy1080Obese.PhilHealthZScoreCategory.Should().Be("Obese");
        boy1080Obese.WeightForHeightZScore.Should().BeGreaterThan(3.00m);
    }

    [Fact]
    public void Calculate_WhenAssessmentDateOmitted_UsesAsiaManilaToday_AcceptsEarlyMorningPhtNewborn()
    {
        // 2026-10-10 18:30 UTC == 2026-10-11 02:30 Asia/Manila (PHT)
        var utcDuringEarlyMorningPht = new DateTime(2026, 10, 10, 18, 30, 0, DateTimeKind.Utc);
        var phtCalculator = new WhoZScoreCalculator(catalogLookup: null, utcNowProvider: () => utcDuringEarlyMorningPht);

        // Newborn delivered on 2026-10-11 PHT (would be rejected as "future DOB" if DateTime.UtcNow were used!)
        var newbornDob = new DateOnly(2026, 10, 11);
        var result = phtCalculator.Calculate(newbornDob, "Male", 49.9m, 3.35m, isMeasuredRecumbent: true, assessmentDate: null);

        result.Should().NotBeNull("Asia/Manila date is 2026-10-11 even when UTC is still 2026-10-10");
        result!.AgeInMonths.Should().Be(0);
        result.WeightForAgeZScore.Should().BeApproximately(0.00m, 0.05m);
        result.HeightForAgeZScore.Should().BeApproximately(0.00m, 0.05m);
    }
}
