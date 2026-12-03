using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using ClinicEz.Clinic.Application.Common.Helpers;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Infrastructure.PhilHealth.Catalog;
using Microsoft.Extensions.DependencyInjection;

namespace ClinicEz.Clinic.Infrastructure.PhilHealth.Services;

public sealed class WhoZScoreCalculator : IWhoZScoreCalculator
{
    private const double DaysPerMonth = 30.4375;

    private readonly IPhilHealthCatalogLookup _catalogLookup;
    private readonly Func<DateTime> _utcNowProvider;
    private WhzCatalogIndex? _cachedWhzIndex;

    // Known corrupted weight values in the official PhilHealth lib_zscore.xlsx/json seed.
    // Sanitized strictly in memory so lib_zscore.json retains 1:1 parity with the official PhilHealth workbook.
    private static readonly Dictionary<string, (decimal CorruptedWeight, decimal SanitizedWeight)> KnownSeedWeightOverridesByCode =
        new(StringComparer.OrdinalIgnoreCase)
        {
            ["boys-0-23/0224"] = (7.9m, 7.4m),    // Boys 0-23m, 58.5cm > +3SD (typo 7.9 -> 7.4)
            ["boys-0-23/0445"] = (40.5m, 10.5m),  // Boys 0-23m, 72.5cm +2SD (typo 40.5 -> 10.5)
            ["boys-0-23/0453"] = (40.8m, 10.8m),  // Boys 0-23m, 73cm +2SD (typo 40.8 -> 10.8)
            ["girls-0-23/313"] = (5.6m, 5.3m),    // Girls 0-23m, 64.5cm < -3SD (typo 5.6 -> 5.3)
            ["girls-24-60/231"] = (3.4m, 13.4m),  // Girls 24-60m, 79.5cm +3SD (typo 3.4 -> 13.4)
            ["girls-24-60/537"] = (1.4m, 11.4m),  // Girls 24-60m, 99cm < -3SD (typo 1.4 -> 11.4)
            ["boys-24-60/602"] = (2.6m, 12.6m),   // Boys 24-60m, 102.5cm -3SD (typo 2.6 -> 12.6)
            ["boys-24-60/660"] = (15.5m, 14.5m),  // Boys 24-60m, 106cm -2SD (typo 15.5 -> 14.5)
        };

    [ActivatorUtilitiesConstructor]
    public WhoZScoreCalculator(IPhilHealthCatalogLookup? catalogLookup = null)
        : this(catalogLookup, () => DateTime.UtcNow)
    {
    }

    public WhoZScoreCalculator(IPhilHealthCatalogLookup? catalogLookup, Func<DateTime> utcNowProvider)
    {
        _catalogLookup = catalogLookup ?? PhilHealthCatalogLookup.FromBundledSeed();
        _utcNowProvider = utcNowProvider ?? (() => DateTime.UtcNow);
    }

    public WhoZScoreEvaluation? Calculate(
        DateOnly dateOfBirth,
        string sex,
        decimal lengthOrHeightCm,
        decimal weightKg,
        bool isMeasuredRecumbent = false,
        DateOnly? assessmentDate = null)
    {
        if (lengthOrHeightCm <= 0m || weightKg <= 0m)
        {
            return null;
        }

        var today = assessmentDate ?? GetManilaToday();
        var totalDays = today.DayNumber - dateOfBirth.DayNumber;
        if (totalDays < 0)
        {
            return null;
        }

        var ageMonths = CalculateAgeInMonths(dateOfBirth, today);

        // Strict Under-5 dataset boundary: 0 to 60 completed months
        if (ageMonths < 0 || ageMonths > 60)
        {
            return null;
        }

        var normSex = !string.IsNullOrWhiteSpace(sex) && sex.Trim().StartsWith("F", StringComparison.OrdinalIgnoreCase)
            ? "F"
            : "M";

        // Posture adjustment at 24-month boundary (WHO 2006 Child Growth Standards):
        // 0-23m: Standard is recumbent length. If measured standing, ADD 0.7 cm.
        // 24-60m: Standard is standing height. If measured recumbent, SUBTRACT 0.7 cm.
        var adjustedLengthHeight = lengthOrHeightCm;
        if (ageMonths < 24 && !isMeasuredRecumbent)
        {
            adjustedLengthHeight += 0.7m;
        }
        else if (ageMonths >= 24 && isMeasuredRecumbent)
        {
            adjustedLengthHeight -= 0.7m;
        }

        if (adjustedLengthHeight <= 0m)
        {
            return null;
        }

        // Report true unclamped posture-adjusted length/height (1 dp); only clamp for discrete WHZ catalog lookup.
        var reportedAdjustedLengthHeight = Math.Round(adjustedLengthHeight, 1, MidpointRounding.AwayFromZero);

        // Discrete range-bracket resolution for PhilHealth lib_zscore WHZ lookup: nearest 0.5 cm clamped to table bounds.
        var cohortBand = ageMonths < 24 ? "0-23" : "24-60";
        var whzBracketDim = Math.Round(adjustedLengthHeight * 2m, MidpointRounding.AwayFromZero) / 2m;
        whzBracketDim = cohortBand == "0-23"
            ? Math.Clamp(whzBracketDim, 45.0m, 110.0m)
            : Math.Clamp(whzBracketDim, 65.0m, 120.0m);

        var records = _catalogLookup.List("lib_zscore");
        if (records.Count == 0)
        {
            records = PhilHealthCatalogLookup.FromBundledSeed().List("lib_zscore");
        }

        var bracket = ResolveWhzBracket(records, normSex, cohortBand, whzBracketDim);

        string? category = null;
        string? code = null;
        decimal? zWeightForHeight = null;

        if (bracket is not null)
        {
            (category, code, zWeightForHeight) = EvaluateWhzFromBracket(bracket, weightKg);
        }

        // Official WHO 2006 Child Growth Standards LMS evaluation with fractional month interpolation
        var exactMonths = totalDays / DaysPerMonth;

        var wfaLms = InterpolateLms(
            normSex == "F" ? WfaGirlsLms : WfaBoysLms,
            startMonth: 0,
            exactMonth: Math.Clamp(exactMonths, 0.0, 60.0));
        var zWeightForAge = ComputeBoxCoxLmsZScore((double)weightKg, wfaLms);

        // Use unclamped adjustedLengthHeight for LAZ/HAZ; keep 0-23m recumbent curve separate from 24-60m standing curve
        var lhfaLms = ageMonths < 24
            ? InterpolateLms(
                normSex == "F" ? LfaGirls0To24Lms : LfaBoys0To24Lms,
                startMonth: 0,
                exactMonth: Math.Clamp(exactMonths, 0.0, 24.0))
            : InterpolateLms(
                normSex == "F" ? HfaGirls24To60Lms : HfaBoys24To60Lms,
                startMonth: 24,
                exactMonth: Math.Clamp(exactMonths, 24.0, 60.0));
        var zHeightForAge = ComputeBoxCoxLmsZScore((double)adjustedLengthHeight, lhfaLms);

        var interpretation = category != null
            ? $"{category} ({normSex}, {ageMonths} mos, {reportedAdjustedLengthHeight} cm, {weightKg:F1} kg)"
            : "Under-5 pediatric growth evaluated";

        return new WhoZScoreEvaluation(
            AgeInMonths: ageMonths,
            AdjustedLengthHeightCm: reportedAdjustedLengthHeight,
            WeightForAgeZScore: zWeightForAge,
            HeightForAgeZScore: zHeightForAge,
            WeightForHeightZScore: zWeightForHeight,
            GrowthZScoreCategory: category,
            GrowthZScoreCode: code,
            Interpretation: interpretation);
    }

    private DateOnly GetManilaToday()
    {
        var utcNow = _utcNowProvider();
        var normalizedUtc = utcNow.Kind == DateTimeKind.Utc
            ? utcNow
            : DateTime.SpecifyKind(utcNow, DateTimeKind.Utc);
        var tz = ClinicTimeZoneResolver.ResolveTimeZone(ClinicTimeZoneResolver.DefaultTimeZoneId);
        var manilaNow = TimeZoneInfo.ConvertTimeFromUtc(normalizedUtc, tz);
        return DateOnly.FromDateTime(manilaNow);
    }

    private static int CalculateAgeInMonths(DateOnly birthDate, DateOnly asOfDate)
    {
        var months = (asOfDate.Year - birthDate.Year) * 12 + asOfDate.Month - birthDate.Month;
        if (asOfDate.Day < birthDate.Day)
        {
            months--;
        }
        return months;
    }

    private WhzBracket? ResolveWhzBracket(
        IReadOnlyList<PhilHealthCatalogRecord> records,
        string normSex,
        string cohortBand,
        decimal targetDim)
    {
        var index = GetOrBuildWhzIndex(records);
        if (!index.BySexAndBand.TryGetValue((normSex, cohortBand), out var brackets) || brackets.Count == 0)
        {
            return null;
        }

        if (brackets.TryGetValue(targetDim, out var exact))
        {
            return exact;
        }

        // Interpolate missing 0.5 cm brackets (e.g., girls-24-60 69.5cm, boys-24-60 108.0cm) from immediate neighbors
        decimal? lowerDim = null;
        WhzBracket? lowerBracket = null;
        decimal? upperDim = null;
        WhzBracket? upperBracket = null;

        foreach (var kvp in brackets)
        {
            if (Math.Abs(kvp.Key - targetDim) < 0.01m)
            {
                return kvp.Value;
            }

            if (kvp.Key < targetDim)
            {
                lowerDim = kvp.Key;
                lowerBracket = kvp.Value;
            }
            else if (kvp.Key > targetDim)
            {
                upperDim = kvp.Key;
                upperBracket = kvp.Value;
                break;
            }
        }

        if (lowerBracket is not null && upperBracket is not null && lowerDim.HasValue && upperDim.HasValue && upperDim.Value > lowerDim.Value)
        {
            var t = (targetDim - lowerDim.Value) / (upperDim.Value - lowerDim.Value);
            return InterpolateBracket(lowerBracket, upperBracket, t);
        }

        return lowerBracket ?? upperBracket;
    }

    private WhzCatalogIndex GetOrBuildWhzIndex(IReadOnlyList<PhilHealthCatalogRecord> records)
    {
        var existing = Volatile.Read(ref _cachedWhzIndex);
        if (existing is not null && ReferenceEquals(existing.Source, records))
        {
            return existing;
        }

        var grouped = new Dictionary<(string Sex, string Band, decimal Dim), List<ParsedCatalogRow>>();

        for (var i = 0; i < records.Count; i++)
        {
            var record = records[i];
            var attrs = record.Attributes;
            if (attrs == null) continue;

            if (!attrs.TryGetValue("sex", out var rawSex) || string.IsNullOrWhiteSpace(rawSex)) continue;
            if (!attrs.TryGetValue("ageMonths", out var rawBand) || string.IsNullOrWhiteSpace(rawBand)) continue;

            var dimStr = attrs.TryGetValue("length", out var l) ? l : attrs.GetValueOrDefault("height");
            if (string.IsNullOrWhiteSpace(dimStr)) continue;
            if (!decimal.TryParse(dimStr, NumberStyles.Any, CultureInfo.InvariantCulture, out var parsedDim)) continue;

            var dimKey = Math.Round(parsedDim * 2m, MidpointRounding.AwayFromZero) / 2m;
            var rawWeight = attrs.GetValueOrDefault("weight") ?? "0";
            var cleanWeight = rawWeight.Replace("..", ".");
            decimal.TryParse(cleanWeight, NumberStyles.Any, CultureInfo.InvariantCulture, out var weight);

            if (KnownSeedWeightOverridesByCode.TryGetValue(record.Code, out var correction) &&
                Math.Abs(weight - correction.CorruptedWeight) < 0.01m)
            {
                weight = correction.SanitizedWeight;
            }

            var resultCode = (attrs.GetValueOrDefault("resultCode") ?? string.Empty).Trim();
            var sexKey = rawSex.Trim().StartsWith("F", StringComparison.OrdinalIgnoreCase) ? "F" : "M";
            var bandKey = rawBand.Trim();

            var groupKey = (sexKey, bandKey, dimKey);
            if (!grouped.TryGetValue(groupKey, out var list))
            {
                list = new List<ParsedCatalogRow>(8);
                grouped[groupKey] = list;
            }

            list.Add(new ParsedCatalogRow(record.Code, weight, resultCode));
        }

        var bySexAndBand = new Dictionary<(string Sex, string Band), SortedList<decimal, WhzBracket>>();
        foreach (var ((sexKey, bandKey, dimKey), rows) in grouped)
        {
            var bracket = BuildWhzBracket(rows);
            if (bracket is null) continue;

            var sbKey = (sexKey, bandKey);
            if (!bySexAndBand.TryGetValue(sbKey, out var sorted))
            {
                sorted = new SortedList<decimal, WhzBracket>();
                bySexAndBand[sbKey] = sorted;
            }
            sorted[dimKey] = bracket;
        }

        var built = new WhzCatalogIndex(records, bySexAndBand);
        Volatile.Write(ref _cachedWhzIndex, built);
        return built;
    }

    private static WhzBracket? BuildWhzBracket(List<ParsedCatalogRow> rows)
    {
        if (rows.Count == 0) return null;

        var ordered = rows.OrderBy(r => r.Weight).ToList();

        ParsedCatalogRow? sdNeg3Below = rows.FirstOrDefault(r => r.ResultCode.Contains("< -3SD", StringComparison.OrdinalIgnoreCase));
        ParsedCatalogRow? sdNeg3 = rows.FirstOrDefault(r => r.ResultCode.Equals("-3SD", StringComparison.OrdinalIgnoreCase));
        ParsedCatalogRow? sdNeg2Below = rows.FirstOrDefault(r => r.ResultCode.Contains("< -2SD", StringComparison.OrdinalIgnoreCase));
        ParsedCatalogRow? sdNeg2 = rows.FirstOrDefault(r => r.ResultCode.Equals("-2SD", StringComparison.OrdinalIgnoreCase));
        ParsedCatalogRow? sdPos2 = rows.FirstOrDefault(r => r.ResultCode.Equals("+2SD", StringComparison.OrdinalIgnoreCase));
        ParsedCatalogRow? sdPos2Above = rows.FirstOrDefault(r => r.ResultCode.Contains("> +2SD", StringComparison.OrdinalIgnoreCase));
        ParsedCatalogRow? sdPos3 = rows.FirstOrDefault(r => r.ResultCode.Equals("+3SD", StringComparison.OrdinalIgnoreCase));
        ParsedCatalogRow? sdPos3Above = rows.FirstOrDefault(r => r.ResultCode.Contains("> +3SD", StringComparison.OrdinalIgnoreCase));

        var wNeg3 = sdNeg3?.Weight ?? sdNeg3Below?.Weight ?? 0m;
        var wNeg2 = sdNeg2?.Weight ?? sdNeg2Below?.Weight ?? 0m;
        var wPos2 = sdPos2?.Weight ?? sdPos2Above?.Weight ?? 0m;
        var wPos3 = sdPos3?.Weight ?? sdPos3Above?.Weight ?? 0m;

        return new WhzBracket(
            WNeg3: wNeg3,
            WNeg2: wNeg2,
            WPos2: wPos2,
            WPos3: wPos3,
            CodeSeverelyWasted: (sdNeg3Below ?? sdNeg3 ?? ordered[0]).Code,
            CodeModeratelyWasted: (sdNeg2Below ?? sdNeg3 ?? ordered[0]).Code,
            CodeNormal: (sdPos2 ?? sdNeg2 ?? ordered[0]).Code,
            CodeOverweight: (sdPos3 ?? sdPos2Above ?? ordered[^1]).Code,
            CodeObese: (sdPos3Above ?? sdPos3 ?? ordered[^1]).Code);
    }

    private static WhzBracket InterpolateBracket(WhzBracket low, WhzBracket high, decimal t)
    {
        static decimal Lerp(decimal a, decimal b, decimal f) =>
            Math.Round(a + (b - a) * f, 2, MidpointRounding.AwayFromZero);

        return new WhzBracket(
            WNeg3: Lerp(low.WNeg3, high.WNeg3, t),
            WNeg2: Lerp(low.WNeg2, high.WNeg2, t),
            WPos2: Lerp(low.WPos2, high.WPos2, t),
            WPos3: Lerp(low.WPos3, high.WPos3, t),
            CodeSeverelyWasted: low.CodeSeverelyWasted,
            CodeModeratelyWasted: low.CodeModeratelyWasted,
            CodeNormal: low.CodeNormal,
            CodeOverweight: low.CodeOverweight,
            CodeObese: low.CodeObese);
    }

    private static (string Category, string Code, decimal? Whz) EvaluateWhzFromBracket(WhzBracket b, decimal weightKg)
    {
        string category;
        string code;

        if (b.WNeg3 > 0m && weightKg < b.WNeg3)
        {
            category = "Severely Wasted";
            code = b.CodeSeverelyWasted;
        }
        else if (b.WNeg2 > 0m && weightKg < b.WNeg2)
        {
            category = "Moderately Wasted";
            code = b.CodeModeratelyWasted;
        }
        else if (b.WPos2 > 0m && weightKg <= b.WPos2)
        {
            category = "Normal";
            code = b.CodeNormal;
        }
        else if (b.WPos3 > 0m && weightKg <= b.WPos3)
        {
            category = "Overweight";
            code = b.CodeOverweight;
        }
        else
        {
            category = "Obese";
            code = b.CodeObese;
        }

        decimal? whz = ComputePiecewiseMonotonicWhz(b, weightKg, category);
        return (category, code, whz);
    }

    /// <summary>
    /// Computes a strictly piecewise-monotonic Weight-for-Length/Height Z-score anchored to the exact
    /// PhilHealth/WHO -3SD, -2SD, 0SD (geometric median), +2SD, and +3SD thresholds so the numeric Z-score
    /// always agrees 100% with the PhilHealth WHZ category boundaries:
    /// Severely Wasted (&lt; -3.00), Moderately Wasted (-3.00..-2.01), Normal (-2.00..+2.00),
    /// Overweight (+2.01..+3.00), Obese (&gt; +3.00).
    /// </summary>
    private static decimal? ComputePiecewiseMonotonicWhz(WhzBracket b, decimal weightKg, string category)
    {
        if (b.WNeg3 <= 0m || b.WNeg2 <= b.WNeg3 || b.WPos2 <= b.WNeg2 || b.WPos3 <= b.WPos2)
        {
            return null;
        }

        // WHO WHZ distributions are mildly right-skewed (L ≈ -0.35), so the geometric mean of -2SD and +2SD
        // accurately estimates the true 0 SD median while guaranteeing wNeg2 < w0 < wPos2.
        var geomMedian = (decimal)Math.Sqrt((double)(b.WNeg2 * b.WPos2));
        var w0 = geomMedian > b.WNeg2 && geomMedian < b.WPos2
            ? geomMedian
            : (b.WNeg2 + b.WPos2) / 2m;

        decimal rawZ;
        if (weightKg < b.WNeg3)
        {
            var sd23Neg = b.WNeg2 - b.WNeg3;
            rawZ = -3m + (weightKg - b.WNeg3) / sd23Neg;
        }
        else if (weightKg < b.WNeg2)
        {
            rawZ = -3m + (weightKg - b.WNeg3) / (b.WNeg2 - b.WNeg3);
        }
        else if (weightKg < w0)
        {
            rawZ = -2m + 2m * (weightKg - b.WNeg2) / (w0 - b.WNeg2);
        }
        else if (weightKg <= b.WPos2)
        {
            rawZ = 2m * (weightKg - w0) / (b.WPos2 - w0);
        }
        else if (weightKg <= b.WPos3)
        {
            rawZ = 2m + (weightKg - b.WPos2) / (b.WPos3 - b.WPos2);
        }
        else
        {
            var sd23Pos = b.WPos3 - b.WPos2;
            rawZ = 3m + (weightKg - b.WPos3) / sd23Pos;
        }

        var rounded = Math.Round(rawZ, 2, MidpointRounding.AwayFromZero);

        // Preserve strict category-boundary consistency after 2-decimal rounding
        return category switch
        {
            "Severely Wasted" when rounded >= -3.00m => -3.01m,
            "Moderately Wasted" when rounded >= -2.00m => -2.01m,
            "Moderately Wasted" when rounded < -3.00m => -3.00m,
            "Normal" when rounded < -2.00m => -2.00m,
            "Normal" when rounded > 2.00m => 2.00m,
            "Overweight" when rounded <= 2.00m => 2.01m,
            "Overweight" when rounded > 3.00m => 3.00m,
            "Obese" when rounded <= 3.00m => 3.01m,
            _ => rounded
        };
    }

    private static LmsEntry InterpolateLms(LmsEntry[] table, int startMonth, double exactMonth)
    {
        var offset = Math.Clamp(exactMonth - startMonth, 0.0, table.Length - 1);
        var lo = (int)Math.Floor(offset);
        var hi = Math.Min((int)Math.Ceiling(offset), table.Length - 1);
        if (lo == hi)
        {
            return table[lo];
        }

        var frac = offset - lo;
        var a = table[lo];
        var b = table[hi];
        return new LmsEntry(
            L: a.L + (b.L - a.L) * frac,
            M: a.M + (b.M - a.M) * frac,
            S: a.S + (b.S - a.S) * frac);
    }

    /// <summary>
    /// Computes the exact WHO 2006 Box-Cox LMS Z-score with WHO restricted-tail linearization for |Z| &gt; 3.
    /// </summary>
    private static decimal? ComputeBoxCoxLmsZScore(double x, LmsEntry lms)
    {
        if (x <= 0.0 || lms.M <= 0.0 || lms.S <= 0.0)
        {
            return null;
        }

        double z;
        if (Math.Abs(lms.L) < 1e-6)
        {
            z = Math.Log(x / lms.M) / lms.S;
            if (z > 3.0)
            {
                var sd3Pos = lms.M * Math.Exp(3.0 * lms.S);
                var sd23Pos = sd3Pos - lms.M * Math.Exp(2.0 * lms.S);
                if (sd23Pos > 0.0)
                {
                    z = 3.0 + (x - sd3Pos) / sd23Pos;
                }
            }
            else if (z < -3.0)
            {
                var sd3Neg = lms.M * Math.Exp(-3.0 * lms.S);
                var sd23Neg = lms.M * Math.Exp(-2.0 * lms.S) - sd3Neg;
                if (sd23Neg > 0.0)
                {
                    z = -3.0 + (x - sd3Neg) / sd23Neg;
                }
            }
        }
        else
        {
            z = (Math.Pow(x / lms.M, lms.L) - 1.0) / (lms.L * lms.S);
            if (z > 3.0)
            {
                var t3 = 1.0 + lms.L * lms.S * 3.0;
                var t2 = 1.0 + lms.L * lms.S * 2.0;
                if (t3 > 0.0 && t2 > 0.0)
                {
                    var sd3Pos = lms.M * Math.Pow(t3, 1.0 / lms.L);
                    var sd23Pos = sd3Pos - lms.M * Math.Pow(t2, 1.0 / lms.L);
                    if (sd23Pos > 0.0)
                    {
                        z = 3.0 + (x - sd3Pos) / sd23Pos;
                    }
                }
            }
            else if (z < -3.0)
            {
                var t3 = 1.0 + lms.L * lms.S * (-3.0);
                var t2 = 1.0 + lms.L * lms.S * (-2.0);
                if (t3 > 0.0 && t2 > 0.0)
                {
                    var sd3Neg = lms.M * Math.Pow(t3, 1.0 / lms.L);
                    var sd23Neg = lms.M * Math.Pow(t2, 1.0 / lms.L) - sd3Neg;
                    if (sd23Neg > 0.0)
                    {
                        z = -3.0 + (x - sd3Neg) / sd23Neg;
                    }
                }
            }
        }

        if (double.IsNaN(z) || double.IsInfinity(z))
        {
            return null;
        }

        var clamped = Math.Clamp(z, -9999.0, 9999.0);
        return Math.Round((decimal)clamped, 2, MidpointRounding.AwayFromZero);
    }

    private readonly record struct LmsEntry(double L, double M, double S);

    private sealed record ParsedCatalogRow(string Code, decimal Weight, string ResultCode);

    private sealed record WhzBracket(
        decimal WNeg3,
        decimal WNeg2,
        decimal WPos2,
        decimal WPos3,
        string CodeSeverelyWasted,
        string CodeModeratelyWasted,
        string CodeNormal,
        string CodeOverweight,
        string CodeObese);

    private sealed record WhzCatalogIndex(
        IReadOnlyList<PhilHealthCatalogRecord> Source,
        Dictionary<(string Sex, string Band), SortedList<decimal, WhzBracket>> BySexAndBand);

    // Official WHO 2006 Child Growth Standards: Weight-for-Age Boys (0..60 months)
    private static readonly LmsEntry[] WfaBoysLms =
    [
        new(  0.3487,   3.3464, 0.14602), // 0m
        new(  0.2297,   4.4709, 0.13395), // 1m
        new(  0.1970,   5.5675, 0.12385), // 2m
        new(  0.1738,   6.3762, 0.11727), // 3m
        new(  0.1553,   7.0023, 0.11316), // 4m
        new(  0.1395,   7.5105, 0.11080), // 5m
        new(  0.1257,   7.9340, 0.10958), // 6m
        new(  0.1134,   8.2970, 0.10902), // 7m
        new(  0.1021,   8.6151, 0.10882), // 8m
        new(  0.0917,   8.9014, 0.10881), // 9m
        new(  0.0820,   9.1649, 0.10891), // 10m
        new(  0.0730,   9.4122, 0.10906), // 11m
        new(  0.0644,   9.6479, 0.10925), // 12m
        new(  0.0563,   9.8749, 0.10949), // 13m
        new(  0.0487,  10.0953, 0.10976), // 14m
        new(  0.0413,  10.3108, 0.11007), // 15m
        new(  0.0343,  10.5228, 0.11041), // 16m
        new(  0.0275,  10.7319, 0.11079), // 17m
        new(  0.0211,  10.9385, 0.11119), // 18m
        new(  0.0148,  11.1430, 0.11164), // 19m
        new(  0.0087,  11.3462, 0.11211), // 20m
        new(  0.0029,  11.5486, 0.11261), // 21m
        new( -0.0028,  11.7504, 0.11314), // 22m
        new( -0.0083,  11.9514, 0.11369), // 23m
        new( -0.0137,  12.1515, 0.11426), // 24m
        new( -0.0189,  12.3502, 0.11485), // 25m
        new( -0.0240,  12.5466, 0.11544), // 26m
        new( -0.0289,  12.7401, 0.11604), // 27m
        new( -0.0337,  12.9303, 0.11664), // 28m
        new( -0.0385,  13.1169, 0.11723), // 29m
        new( -0.0431,  13.3000, 0.11781), // 30m
        new( -0.0476,  13.4798, 0.11839), // 31m
        new( -0.0520,  13.6567, 0.11896), // 32m
        new( -0.0564,  13.8309, 0.11953), // 33m
        new( -0.0606,  14.0031, 0.12008), // 34m
        new( -0.0648,  14.1736, 0.12062), // 35m
        new( -0.0689,  14.3429, 0.12116), // 36m
        new( -0.0729,  14.5113, 0.12168), // 37m
        new( -0.0769,  14.6791, 0.12220), // 38m
        new( -0.0808,  14.8466, 0.12271), // 39m
        new( -0.0846,  15.0140, 0.12322), // 40m
        new( -0.0883,  15.1813, 0.12373), // 41m
        new( -0.0920,  15.3486, 0.12425), // 42m
        new( -0.0957,  15.5158, 0.12478), // 43m
        new( -0.0993,  15.6828, 0.12531), // 44m
        new( -0.1028,  15.8497, 0.12586), // 45m
        new( -0.1063,  16.0163, 0.12643), // 46m
        new( -0.1097,  16.1827, 0.12700), // 47m
        new( -0.1131,  16.3489, 0.12759), // 48m
        new( -0.1165,  16.5150, 0.12819), // 49m
        new( -0.1198,  16.6811, 0.12880), // 50m
        new( -0.1230,  16.8471, 0.12943), // 51m
        new( -0.1262,  17.0132, 0.13005), // 52m
        new( -0.1294,  17.1792, 0.13069), // 53m
        new( -0.1325,  17.3452, 0.13133), // 54m
        new( -0.1356,  17.5111, 0.13197), // 55m
        new( -0.1387,  17.6768, 0.13261), // 56m
        new( -0.1417,  17.8422, 0.13325), // 57m
        new( -0.1447,  18.0073, 0.13389), // 58m
        new( -0.1477,  18.1722, 0.13453), // 59m
        new( -0.1506,  18.3366, 0.13517), // 60m
    ];

    // Official WHO 2006 Child Growth Standards: Weight-for-Age Girls (0..60 months)
    private static readonly LmsEntry[] WfaGirlsLms =
    [
        new(  0.3809,   3.2322, 0.14171), // 0m
        new(  0.1714,   4.1873, 0.13724), // 1m
        new(  0.0962,   5.1282, 0.13000), // 2m
        new(  0.0402,   5.8458, 0.12619), // 3m
        new( -0.0050,   6.4237, 0.12402), // 4m
        new( -0.0430,   6.8985, 0.12274), // 5m
        new( -0.0756,   7.2970, 0.12204), // 6m
        new( -0.1039,   7.6422, 0.12178), // 7m
        new( -0.1288,   7.9487, 0.12181), // 8m
        new( -0.1507,   8.2254, 0.12199), // 9m
        new( -0.1700,   8.4800, 0.12223), // 10m
        new( -0.1872,   8.7192, 0.12247), // 11m
        new( -0.2024,   8.9481, 0.12268), // 12m
        new( -0.2158,   9.1699, 0.12283), // 13m
        new( -0.2278,   9.3870, 0.12294), // 14m
        new( -0.2384,   9.6008, 0.12299), // 15m
        new( -0.2478,   9.8124, 0.12303), // 16m
        new( -0.2562,  10.0226, 0.12306), // 17m
        new( -0.2637,  10.2315, 0.12309), // 18m
        new( -0.2703,  10.4393, 0.12315), // 19m
        new( -0.2762,  10.6464, 0.12323), // 20m
        new( -0.2815,  10.8534, 0.12335), // 21m
        new( -0.2862,  11.0608, 0.12350), // 22m
        new( -0.2903,  11.2688, 0.12369), // 23m
        new( -0.2941,  11.4775, 0.12390), // 24m
        new( -0.2975,  11.6864, 0.12414), // 25m
        new( -0.3005,  11.8947, 0.12441), // 26m
        new( -0.3032,  12.1015, 0.12472), // 27m
        new( -0.3057,  12.3059, 0.12506), // 28m
        new( -0.3080,  12.5073, 0.12545), // 29m
        new( -0.3101,  12.7055, 0.12587), // 30m
        new( -0.3120,  12.9006, 0.12633), // 31m
        new( -0.3138,  13.0930, 0.12683), // 32m
        new( -0.3155,  13.2837, 0.12737), // 33m
        new( -0.3171,  13.4731, 0.12794), // 34m
        new( -0.3186,  13.6618, 0.12855), // 35m
        new( -0.3201,  13.8503, 0.12919), // 36m
        new( -0.3216,  14.0385, 0.12988), // 37m
        new( -0.3230,  14.2265, 0.13059), // 38m
        new( -0.3243,  14.4140, 0.13135), // 39m
        new( -0.3257,  14.6010, 0.13213), // 40m
        new( -0.3270,  14.7873, 0.13293), // 41m
        new( -0.3283,  14.9727, 0.13376), // 42m
        new( -0.3296,  15.1573, 0.13460), // 43m
        new( -0.3309,  15.3410, 0.13545), // 44m
        new( -0.3322,  15.5240, 0.13630), // 45m
        new( -0.3335,  15.7064, 0.13716), // 46m
        new( -0.3348,  15.8882, 0.13800), // 47m
        new( -0.3361,  16.0697, 0.13884), // 48m
        new( -0.3374,  16.2511, 0.13968), // 49m
        new( -0.3387,  16.4322, 0.14051), // 50m
        new( -0.3400,  16.6133, 0.14132), // 51m
        new( -0.3414,  16.7942, 0.14213), // 52m
        new( -0.3427,  16.9748, 0.14293), // 53m
        new( -0.3440,  17.1551, 0.14371), // 54m
        new( -0.3453,  17.3347, 0.14448), // 55m
        new( -0.3466,  17.5136, 0.14525), // 56m
        new( -0.3479,  17.6916, 0.14600), // 57m
        new( -0.3492,  17.8686, 0.14675), // 58m
        new( -0.3505,  18.0445, 0.14748), // 59m
        new( -0.3518,  18.2193, 0.14821), // 60m
    ];

    // Official WHO 2006 Child Growth Standards: Recumbent Length-for-Age Boys (0..24 months)
    private static readonly LmsEntry[] LfaBoys0To24Lms =
    [
        new(  1.0000,  49.8842, 0.03795), // 0m
        new(  1.0000,  54.7244, 0.03557), // 1m
        new(  1.0000,  58.4249, 0.03424), // 2m
        new(  1.0000,  61.4292, 0.03328), // 3m
        new(  1.0000,  63.8860, 0.03257), // 4m
        new(  1.0000,  65.9026, 0.03204), // 5m
        new(  1.0000,  67.6236, 0.03165), // 6m
        new(  1.0000,  69.1645, 0.03139), // 7m
        new(  1.0000,  70.5994, 0.03124), // 8m
        new(  1.0000,  71.9687, 0.03117), // 9m
        new(  1.0000,  73.2812, 0.03118), // 10m
        new(  1.0000,  74.5388, 0.03125), // 11m
        new(  1.0000,  75.7488, 0.03137), // 12m
        new(  1.0000,  76.9186, 0.03154), // 13m
        new(  1.0000,  78.0497, 0.03174), // 14m
        new(  1.0000,  79.1458, 0.03197), // 15m
        new(  1.0000,  80.2113, 0.03222), // 16m
        new(  1.0000,  81.2487, 0.03250), // 17m
        new(  1.0000,  82.2587, 0.03279), // 18m
        new(  1.0000,  83.2418, 0.03310), // 19m
        new(  1.0000,  84.1996, 0.03342), // 20m
        new(  1.0000,  85.1348, 0.03376), // 21m
        new(  1.0000,  86.0477, 0.03410), // 22m
        new(  1.0000,  86.9410, 0.03445), // 23m
        new(  1.0000,  87.8161, 0.03479), // 24m (recumbent)
    ];

    // Official WHO 2006 Child Growth Standards: Standing Height-for-Age Boys (24..60 months)
    private static readonly LmsEntry[] HfaBoys24To60Lms =
    [
        new(  1.0000,  87.1161, 0.03507), // 24m (standing)
        new(  1.0000,  87.9720, 0.03542), // 25m
        new(  1.0000,  88.8065, 0.03576), // 26m
        new(  1.0000,  89.6197, 0.03610), // 27m
        new(  1.0000,  90.4120, 0.03642), // 28m
        new(  1.0000,  91.1828, 0.03674), // 29m
        new(  1.0000,  91.9327, 0.03704), // 30m
        new(  1.0000,  92.6631, 0.03733), // 31m
        new(  1.0000,  93.3753, 0.03761), // 32m
        new(  1.0000,  94.0711, 0.03787), // 33m
        new(  1.0000,  94.7532, 0.03812), // 34m
        new(  1.0000,  95.4236, 0.03836), // 35m
        new(  1.0000,  96.0835, 0.03858), // 36m
        new(  1.0000,  96.7337, 0.03879), // 37m
        new(  1.0000,  97.3749, 0.03900), // 38m
        new(  1.0000,  98.0073, 0.03919), // 39m
        new(  1.0000,  98.6310, 0.03937), // 40m
        new(  1.0000,  99.2459, 0.03954), // 41m
        new(  1.0000,  99.8515, 0.03971), // 42m
        new(  1.0000, 100.4485, 0.03986), // 43m
        new(  1.0000, 101.0374, 0.04002), // 44m
        new(  1.0000, 101.6186, 0.04016), // 45m
        new(  1.0000, 102.1933, 0.04031), // 46m
        new(  1.0000, 102.7625, 0.04045), // 47m
        new(  1.0000, 103.3273, 0.04059), // 48m
        new(  1.0000, 103.8886, 0.04073), // 49m
        new(  1.0000, 104.4473, 0.04086), // 50m
        new(  1.0000, 105.0041, 0.04100), // 51m
        new(  1.0000, 105.5596, 0.04113), // 52m
        new(  1.0000, 106.1138, 0.04126), // 53m
        new(  1.0000, 106.6668, 0.04139), // 54m
        new(  1.0000, 107.2188, 0.04152), // 55m
        new(  1.0000, 107.7697, 0.04165), // 56m
        new(  1.0000, 108.3198, 0.04177), // 57m
        new(  1.0000, 108.8689, 0.04190), // 58m
        new(  1.0000, 109.4170, 0.04202), // 59m
        new(  1.0000, 109.9638, 0.04214), // 60m
    ];

    // Official WHO 2006 Child Growth Standards: Recumbent Length-for-Age Girls (0..24 months)
    private static readonly LmsEntry[] LfaGirls0To24Lms =
    [
        new(  1.0000,  49.1477, 0.03790), // 0m
        new(  1.0000,  53.6872, 0.03640), // 1m
        new(  1.0000,  57.0673, 0.03568), // 2m
        new(  1.0000,  59.8029, 0.03520), // 3m
        new(  1.0000,  62.0899, 0.03486), // 4m
        new(  1.0000,  64.0301, 0.03463), // 5m
        new(  1.0000,  65.7311, 0.03448), // 6m
        new(  1.0000,  67.2873, 0.03441), // 7m
        new(  1.0000,  68.7498, 0.03440), // 8m
        new(  1.0000,  70.1435, 0.03444), // 9m
        new(  1.0000,  71.4818, 0.03452), // 10m
        new(  1.0000,  72.7710, 0.03464), // 11m
        new(  1.0000,  74.0150, 0.03479), // 12m
        new(  1.0000,  75.2176, 0.03496), // 13m
        new(  1.0000,  76.3817, 0.03514), // 14m
        new(  1.0000,  77.5099, 0.03534), // 15m
        new(  1.0000,  78.6055, 0.03555), // 16m
        new(  1.0000,  79.6710, 0.03576), // 17m
        new(  1.0000,  80.7079, 0.03598), // 18m
        new(  1.0000,  81.7182, 0.03620), // 19m
        new(  1.0000,  82.7036, 0.03643), // 20m
        new(  1.0000,  83.6654, 0.03666), // 21m
        new(  1.0000,  84.6040, 0.03688), // 22m
        new(  1.0000,  85.5202, 0.03711), // 23m
        new(  1.0000,  86.4153, 0.03734), // 24m (recumbent)
    ];

    // Official WHO 2006 Child Growth Standards: Standing Height-for-Age Girls (24..60 months)
    private static readonly LmsEntry[] HfaGirls24To60Lms =
    [
        new(  1.0000,  85.7153, 0.03764), // 24m (standing)
        new(  1.0000,  86.5904, 0.03786), // 25m
        new(  1.0000,  87.4462, 0.03808), // 26m
        new(  1.0000,  88.2830, 0.03830), // 27m
        new(  1.0000,  89.1004, 0.03851), // 28m
        new(  1.0000,  89.8991, 0.03872), // 29m
        new(  1.0000,  90.6797, 0.03893), // 30m
        new(  1.0000,  91.4430, 0.03913), // 31m
        new(  1.0000,  92.1906, 0.03933), // 32m
        new(  1.0000,  92.9239, 0.03952), // 33m
        new(  1.0000,  93.6444, 0.03971), // 34m
        new(  1.0000,  94.3533, 0.03989), // 35m
        new(  1.0000,  95.0515, 0.04006), // 36m
        new(  1.0000,  95.7399, 0.04024), // 37m
        new(  1.0000,  96.4187, 0.04041), // 38m
        new(  1.0000,  97.0885, 0.04057), // 39m
        new(  1.0000,  97.7493, 0.04073), // 40m
        new(  1.0000,  98.4015, 0.04089), // 41m
        new(  1.0000,  99.0448, 0.04105), // 42m
        new(  1.0000,  99.6795, 0.04120), // 43m
        new(  1.0000, 100.3058, 0.04135), // 44m
        new(  1.0000, 100.9238, 0.04150), // 45m
        new(  1.0000, 101.5337, 0.04164), // 46m
        new(  1.0000, 102.1360, 0.04179), // 47m
        new(  1.0000, 102.7312, 0.04193), // 48m
        new(  1.0000, 103.3197, 0.04206), // 49m
        new(  1.0000, 103.9021, 0.04220), // 50m
        new(  1.0000, 104.4786, 0.04233), // 51m
        new(  1.0000, 105.0494, 0.04246), // 52m
        new(  1.0000, 105.6148, 0.04259), // 53m
        new(  1.0000, 106.1748, 0.04272), // 54m
        new(  1.0000, 106.7295, 0.04285), // 55m
        new(  1.0000, 107.2788, 0.04298), // 56m
        new(  1.0000, 107.8227, 0.04310), // 57m
        new(  1.0000, 108.3613, 0.04322), // 58m
        new(  1.0000, 108.8948, 0.04334), // 59m
        new(  1.0000, 109.4233, 0.04347), // 60m
    ];
}
