namespace ClinicEz.Patient.Domain.Common;

/// <summary>
/// Common AES-256-GCM envelope-encrypted storage metadata for patient document artifacts (.cez blobs in object storage).
/// </summary>
public interface IPatientEncryptedDocumentFile
{
    string? FileStorageKey { get; set; }
    string? FileName { get; set; }
    string? FileContentType { get; set; }
    string? EncryptionAlgorithm { get; set; }
    string? EncryptionIvBase64 { get; set; }
    string? EncryptionTagBase64 { get; set; }
    string? EncryptedHash { get; set; }
    long? EncryptedSizeBytes { get; set; }
    string? WrappedKeyJson { get; set; }
}
