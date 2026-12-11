namespace ClinicEz.Clinic.Application.Features.Audit.Services;

using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.Json;
using ClinicEz.Clinic.Application.Features.Audit.DTOs;
using ClinicEz.Shared.Auditing;

/// <summary>
/// High-performance export formatter for CSV and JSON audit datasets with strict RFC 4180 escaping,
/// OWASP CSV formula-injection neutralization, and UTF-8 BOM encoding.
/// </summary>
public static class AuditExportFormatter
{
    private static readonly UTF8Encoding Utf8WithBom = new(encoderShouldEmitUTF8Identifier: true);

    private static readonly JsonSerializerOptions JsonExportOptions = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    public static byte[] FormatCsv(IReadOnlyList<ClinicAuditEntryDto> items)
    {
        using var memoryStream = new MemoryStream();
        using (var writer = new StreamWriter(memoryStream, Utf8WithBom, bufferSize: 4096, leaveOpen: true))
        {
            writer.WriteLine("Id,TimestampUtc,Category,Severity,Action,ActorStaffId,ActorName,ActorRole,ClientIpAddress,TargetEntityType,TargetEntityId,PatientId,PatientNameMasked,PatientPinMasked,Outcome,Description,UserAgent,CorrelationId,TraceId,SequenceNumber,EntryHash");

            foreach (var item in items)
            {
                writer.WriteLine(string.Join(",",
                    AuditCsvSanitizer.EscapeField(item.Id.ToString()),
                    AuditCsvSanitizer.EscapeField(item.Timestamp.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture)),
                    AuditCsvSanitizer.EscapeField(item.Category),
                    AuditCsvSanitizer.EscapeField(item.Severity),
                    AuditCsvSanitizer.EscapeField(item.Action),
                    AuditCsvSanitizer.EscapeField(item.ActorStaffId?.ToString()),
                    AuditCsvSanitizer.EscapeField(item.ActorName),
                    AuditCsvSanitizer.EscapeField(item.ActorRole),
                    AuditCsvSanitizer.EscapeField(item.ClientIpAddress),
                    AuditCsvSanitizer.EscapeField(item.TargetEntityType),
                    AuditCsvSanitizer.EscapeField(item.TargetEntityId),
                    AuditCsvSanitizer.EscapeField(item.PatientId?.ToString()),
                    AuditCsvSanitizer.EscapeField(item.PatientNameMasked),
                    AuditCsvSanitizer.EscapeField(item.PatientPinMasked),
                    AuditCsvSanitizer.EscapeField(item.Outcome),
                    AuditCsvSanitizer.EscapeField(item.Description),
                    AuditCsvSanitizer.EscapeField(item.UserAgent),
                    AuditCsvSanitizer.EscapeField(item.CorrelationId),
                    AuditCsvSanitizer.EscapeField(item.TraceId),
                    AuditCsvSanitizer.EscapeField(item.SequenceNumber?.ToString(CultureInfo.InvariantCulture)),
                    AuditCsvSanitizer.EscapeField(item.EntryHash)
                ));
            }

            writer.Flush();
        }

        return memoryStream.ToArray();
    }

    public static byte[] FormatJson(IReadOnlyList<ClinicAuditEntryDto> items)
    {
        return JsonSerializer.SerializeToUtf8Bytes(items, JsonExportOptions);
    }
}
