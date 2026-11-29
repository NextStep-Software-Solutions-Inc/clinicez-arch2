using System;
using System.Collections.Concurrent;
using System.Threading;
using System.Threading.Tasks;

namespace ClinicEz.Clinic.Application.Common.Helpers;

/// <summary>
/// Process-wide keyed async mutex for serializing critical sections per clinic/entity/date key
/// (e.g. queue sequence allocation, direct-visit reuse, optimistic patient updates, invoice numbering).
/// </summary>
public static class ClinicConcurrencyGate
{
    private static readonly ConcurrentDictionary<string, SemaphoreSlim> Gates = new(StringComparer.Ordinal);

    public static async Task<T> ExecuteAsync<T>(
        string key,
        Func<Task<T>> action,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(key))
        {
            throw new ArgumentException("Concurrency gate key is required.", nameof(key));
        }

        var gate = Gates.GetOrAdd(key, static _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            return await action();
        }
        finally
        {
            gate.Release();
        }
    }

    public static async Task ExecuteAsync(
        string key,
        Func<Task> action,
        CancellationToken ct = default)
    {
        await ExecuteAsync<object?>(key, async () =>
        {
            await action();
            return null;
        }, ct);
    }

    public static string QueueKey(Guid clinicId, DateOnly queueDate) =>
        $"queue:{clinicId:N}:{queueDate:yyyy-MM-dd}";

    public static string PatientWriteKey(Guid clinicId, Guid patientId) =>
        $"patient:{clinicId:N}:{patientId:N}";

    public static string DoctorScheduleKey(Guid clinicId, Guid doctorId, DateOnly scheduleDate) =>
        $"doctor-schedule:{clinicId:N}:{doctorId:N}:{scheduleDate:yyyy-MM-dd}";

    public static string BillingKey(Guid clinicId) =>
        $"billing:{clinicId:N}";

    public static string DocumentSequenceKey(Guid clinicId, string documentType, DateOnly issueDate) =>
        $"doc-seq:{clinicId:N}:{documentType}:{issueDate:yyyy-MM-dd}";

    public static string QueueItemWriteKey(Guid clinicId, Guid queueItemId) =>
        $"queue-item:{clinicId:N}:{queueItemId:N}";

    public static string ConsultationWriteKey(Guid clinicId, Guid consultationId) =>
        $"consultation:{clinicId:N}:{consultationId:N}";
}
