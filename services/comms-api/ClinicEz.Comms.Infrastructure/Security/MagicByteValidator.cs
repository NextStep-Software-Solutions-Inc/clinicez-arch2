using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;

namespace ClinicEz.Comms.Infrastructure.Security;

public static class MagicByteValidator
{
    private static readonly Dictionary<string, byte[][]> MagicSignatures = new(StringComparer.OrdinalIgnoreCase)
    {
        ["application/pdf"] = [[0x25, 0x50, 0x44, 0x46, 0x2D]], // %PDF-
        ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"] = [[0x50, 0x4B, 0x03, 0x04], [0x50, 0x4B, 0x05, 0x06]], // OOXML ZIP (PK)
        ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"] = [[0x50, 0x4B, 0x03, 0x04], [0x50, 0x4B, 0x05, 0x06]], // OOXML ZIP (PK)
        ["application/msword"] = [[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]], // OLE2 Compound Document
        ["application/vnd.ms-excel"] = [[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]], // OLE2 Compound Document
        ["image/jpeg"] = [[0xFF, 0xD8, 0xFF]],
        ["image/png"] = [[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]],
        ["audio/webm"] = [[0x1A, 0x45, 0xDF, 0xA3]], // EBML / WebM
        ["audio/ogg"] = [[0x4F, 0x67, 0x67, 0x53]], // OggS
        ["audio/mpeg"] = [[0x49, 0x44, 0x33], [0xFF, 0xFB], [0xFF, 0xF3], [0xFF, 0xF2]] // ID3 or MPEG sync
    };

    private static readonly Dictionary<string, string> ExtensionToMime = new(StringComparer.OrdinalIgnoreCase)
    {
        [".pdf"] = "application/pdf",
        [".docx"] = "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        [".doc"] = "application/msword",
        [".xlsx"] = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        [".xls"] = "application/vnd.ms-excel",
        [".csv"] = "text/csv",
        [".txt"] = "text/plain",
        [".jpg"] = "image/jpeg",
        [".jpeg"] = "image/jpeg",
        [".png"] = "image/png",
        [".webp"] = "image/webp",
        [".webm"] = "audio/webm",
        [".ogg"] = "audio/ogg",
        [".oga"] = "audio/ogg",
        [".opus"] = "audio/ogg",
        [".wav"] = "audio/wav",
        [".m4a"] = "audio/mp4",
        [".mp3"] = "audio/mpeg"
    };

    private static readonly HashSet<string> DangerousExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".exe", ".bat", ".cmd", ".vbs", ".ps1", ".sh", ".msi", ".scr", ".jar", ".js", ".com", ".pif", ".wsf", ".hta"
    };

    public static string SanitizeFileName(string rawFileName)
    {
        if (string.IsNullOrWhiteSpace(rawFileName)) return "attachment";
        var normalized = rawFileName.Replace('\\', '/');
        var fileName = Path.GetFileName(normalized); // Strips path traversal across Windows and Linux
        if (string.IsNullOrWhiteSpace(fileName)) return "attachment";
        fileName = Regex.Replace(fileName, @"[^\w\.\-_]", "_");
        if (fileName.Length > 120) fileName = fileName[^120..];
        return fileName;
    }

    public static bool HasDangerousExtension(string fileName)
    {
        var lower = fileName.ToLowerInvariant();
        return DangerousExtensions.Any(ext => lower.EndsWith(ext) || lower.Contains(ext + "."));
    }

    public static (bool IsValid, string? NormalizedContentType, string? ErrorMessage) ValidateHeader(
        ReadOnlySpan<byte> headerBytes,
        string fileName,
        string declaredContentType)
    {
        if (HasDangerousExtension(fileName))
        {
            return (false, null, "File contains an executable or dangerous file extension.");
        }

        var ext = Path.GetExtension(fileName);
        if (string.IsNullOrWhiteSpace(ext) || !ExtensionToMime.TryGetValue(ext, out var expectedMime))
        {
            return (false, null, $"File extension '{ext}' is not supported. Allowed: .pdf, .docx, .doc, .xlsx, .xls, .csv, .txt, .jpg, .jpeg, .png, .webp, .webm, .ogg, .wav, .m4a, .mp3");
        }

        if (expectedMime.Equals("text/plain", StringComparison.OrdinalIgnoreCase) ||
            expectedMime.Equals("text/csv", StringComparison.OrdinalIgnoreCase))
        {
            if (headerBytes.Length == 0)
            {
                return (false, null, "Text document cannot be empty.");
            }
            // Block binary/executable payloads masquerading as .txt/.csv (MZ PE, ELF, Mach-O, ZIP, null bytes)
            var isBinaryExec =
                (headerBytes.Length >= 2 && headerBytes[0] == 0x4D && headerBytes[1] == 0x5A) || // MZ (PE/EXE)
                (headerBytes.Length >= 4 && headerBytes[0] == 0x7F && headerBytes[1] == 0x45 && headerBytes[2] == 0x4C && headerBytes[3] == 0x46) || // ELF
                (headerBytes.Length >= 4 && headerBytes[0] == 0x50 && headerBytes[1] == 0x4B && headerBytes[2] == 0x03 && headerBytes[3] == 0x04); // ZIP
            if (isBinaryExec)
            {
                return (false, null, $"Magic bytes mismatch: binary payload cannot be uploaded as {expectedMime}.");
            }
            foreach (var b in headerBytes)
            {
                if (b == 0x00)
                {
                    return (false, null, $"Magic bytes mismatch: binary null bytes detected in {expectedMime} file.");
                }
            }
            return (true, expectedMime, null);
        }

        if (!expectedMime.Equals(declaredContentType, StringComparison.OrdinalIgnoreCase))
        {
            // If declared as generic stream or slightly off, use expected from extension if magic matches
        }

        if (expectedMime.Equals("image/webp", StringComparison.OrdinalIgnoreCase))
        {
            var isWebp =
                headerBytes.Length >= 12 &&
                headerBytes[0] == 0x52 && headerBytes[1] == 0x49 && headerBytes[2] == 0x46 && headerBytes[3] == 0x46 &&
                headerBytes[8] == 0x57 && headerBytes[9] == 0x45 && headerBytes[10] == 0x42 && headerBytes[11] == 0x50;
            return isWebp
                ? (true, expectedMime, null)
                : (false, null, "Magic bytes mismatch: file content does not match expected image/webp format.");
        }

        if (expectedMime.Equals("audio/wav", StringComparison.OrdinalIgnoreCase))
        {
            var isWav =
                headerBytes.Length >= 12 &&
                headerBytes[0] == 0x52 && headerBytes[1] == 0x49 && headerBytes[2] == 0x46 && headerBytes[3] == 0x46 &&
                headerBytes[8] == 0x57 && headerBytes[9] == 0x41 && headerBytes[10] == 0x56 && headerBytes[11] == 0x45;
            return isWav
                ? (true, expectedMime, null)
                : (false, null, "Magic bytes mismatch: file content does not match expected audio/wav format.");
        }

        if (expectedMime.Equals("audio/mp4", StringComparison.OrdinalIgnoreCase))
        {
            var isMp4Audio =
                headerBytes.Length >= 8 &&
                headerBytes[4] == 0x66 && headerBytes[5] == 0x74 && headerBytes[6] == 0x79 && headerBytes[7] == 0x70;
            return isMp4Audio
                ? (true, expectedMime, null)
                : (false, null, "Magic bytes mismatch: file content does not match expected audio/mp4 format.");
        }

        if (!MagicSignatures.TryGetValue(expectedMime, out var signatures))
        {
            return (false, null, $"Unsupported MIME type: {expectedMime}");
        }

        var matchesAny = false;
        foreach (var sig in signatures)
        {
            if (headerBytes.Length >= sig.Length && headerBytes[..sig.Length].SequenceEqual(sig))
            {
                matchesAny = true;
                break;
            }
        }

        if (!matchesAny)
        {
            return (false, null, $"Magic bytes mismatch: file content does not match expected {expectedMime} format.");
        }

        return (true, expectedMime, null);
    }
}
