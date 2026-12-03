using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace ClinicEz.Clinic.Application.Features.CustomFields.Helpers;

public static class CustomFieldDefinitionHelper
{
    private static readonly Regex MultiWhitespaceRegex = new(@"\s+", RegexOptions.Compiled);

    /// <summary>
    /// Canonical v1/legacy field key aliases mapped onto standard v2 template keys.
    /// </summary>
    public static IReadOnlyDictionary<string, string> CanonicalFieldKeyAliases { get; } =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["degree_program"] = "program",
            ["academic_program"] = "program",
            ["degree_academic_program"] = "program",
            ["college_faculty"] = "college",
            ["college_name"] = "college",
            ["student_number"] = "student_id",
            ["student_id_lrn"] = "student_id",
            ["employee_number"] = "employee_id",
            ["department_office"] = "department",
            ["campus"] = "campus_location",
            ["primary_zip_code"] = "secondary_postal_code"
        };

    public static bool IsPatientEntityType(string? entityType)
    {
        if (string.IsNullOrWhiteSpace(entityType)) return true;
        var trimmed = entityType.Trim();
        return string.Equals(trimmed, "Patient", StringComparison.OrdinalIgnoreCase) ||
               string.Equals(trimmed, "ClinicPatient", StringComparison.OrdinalIgnoreCase);
    }

    public static string ResolveCanonicalKey(string? fieldKey)
    {
        if (string.IsNullOrWhiteSpace(fieldKey)) return string.Empty;
        var normalized = MultiWhitespaceRegex.Replace(fieldKey.Trim().ToLowerInvariant(), "_");
        return CanonicalFieldKeyAliases.TryGetValue(normalized, out var canonical)
            ? canonical
            : normalized;
    }

    public static string NormalizeLabelForComparison(string? label)
    {
        if (string.IsNullOrWhiteSpace(label)) return string.Empty;
        return MultiWhitespaceRegex.Replace(label.Trim(), " ").ToLowerInvariant();
    }
}
