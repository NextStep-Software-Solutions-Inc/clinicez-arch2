using System.Globalization;

namespace ClinicEz.Shared.Auditing;

/// <summary>
/// RFC 4180 CSV field escaper with OWASP spreadsheet formula-injection neutralization.
/// </summary>
public static class AuditCsvSanitizer
{
    public static string EscapeField(string? field)
    {
        if (string.IsNullOrEmpty(field)) return string.Empty;

        var neutralized = NeutralizeFormula(field);

        if (neutralized.Contains(',') || neutralized.Contains('"') || neutralized.Contains('\n') || neutralized.Contains('\r'))
        {
            return $"\"{neutralized.Replace("\"", "\"\"")}\"";
        }

        return neutralized;
    }

    private static string NeutralizeFormula(string value)
    {
        var firstChar = value[0];
        if (firstChar is '=' or '+' or '@' or '\t' or '\r')
        {
            return "'" + value;
        }

        if (firstChar == '-' && !decimal.TryParse(value, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out _))
        {
            return "'" + value;
        }

        var trimmedStart = value.TrimStart();
        if (trimmedStart.Length > 0 && trimmedStart.Length != value.Length)
        {
            var trimmedFirst = trimmedStart[0];
            if (trimmedFirst is '=' or '+' or '@' ||
                (trimmedFirst == '-' && !decimal.TryParse(trimmedStart, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out _)))
            {
                return "'" + value;
            }
        }

        return value;
    }
}
