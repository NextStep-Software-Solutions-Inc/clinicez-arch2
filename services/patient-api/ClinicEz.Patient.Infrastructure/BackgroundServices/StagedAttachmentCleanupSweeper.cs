using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Patient.Application.Common.Interfaces;
using ClinicEz.Patient.Infrastructure.Persistence;
using Hangfire;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace ClinicEz.Patient.Infrastructure.BackgroundServices;

/// <summary>
/// Hangfire recurring job that sweeps orphaned staged communication attachments (MessageId == null)
/// uploaded during compose and never linked to a sent message within the retention window.
/// Deletes the encrypted object from storage before removing the database record.
/// </summary>
public sealed class StagedAttachmentCleanupSweeper
{
    private const int DefaultRetentionHours = 24;
    private readonly IServiceProvider _serviceProvider;
    private readonly ILogger<StagedAttachmentCleanupSweeper> _logger;
    private readonly TimeSpan _retentionAge;

    [ActivatorUtilitiesConstructor]
    public StagedAttachmentCleanupSweeper(
        IServiceProvider serviceProvider,
        ILogger<StagedAttachmentCleanupSweeper> logger,
        IConfiguration? configuration = null)
    {
        _serviceProvider = serviceProvider;
        _logger = logger;

        var configuredHours = configuration?.GetValue<int?>("Communications:StagedAttachmentRetentionHours");
        var retentionHours = configuredHours is > 0 ? configuredHours.Value : DefaultRetentionHours;
        _retentionAge = TimeSpan.FromHours(retentionHours);
    }

    public StagedAttachmentCleanupSweeper(
        IServiceProvider serviceProvider,
        ILogger<StagedAttachmentCleanupSweeper> logger,
        TimeSpan retentionAge)
    {
        _serviceProvider = serviceProvider;
        _logger = logger;
        _retentionAge = retentionAge;
    }

    [JobDisplayName("Cleanup Orphaned Staged Attachments")]
    [AutomaticRetry(Attempts = 5, DelaysInSeconds = [60, 300, 900, 1800, 3600])]
    [DisableConcurrentExecution(timeoutInSeconds: 300)]
    public async Task RunAsync(CancellationToken ct = default)
    {
        var (_, failedCount) = await SweepCoreAsync(utcNow: null, ct);
        if (failedCount > 0)
        {
            throw new InvalidOperationException(
                $"Staged attachment cleanup completed with {failedCount} transient storage deletion failure(s); triggering Hangfire retry.");
        }
    }

    public async Task<int> SweepExpiredStagedAttachmentsAsync(DateTime? utcNow = null, CancellationToken ct = default)
    {
        var (purgedCount, _) = await SweepCoreAsync(utcNow, ct);
        return purgedCount;
    }

    private async Task<(int PurgedCount, int FailedCount)> SweepCoreAsync(DateTime? utcNow, CancellationToken ct)
    {
        using var scope = _serviceProvider.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var storageService = scope.ServiceProvider.GetRequiredService<IStorageService>();

        var cutoff = (utcNow ?? DateTime.UtcNow).Subtract(_retentionAge);

        var staleAttachments = await db.PatientMessageAttachments
            .Where(a => a.MessageId == null && a.CreatedAt <= cutoff)
            .OrderBy(a => a.CreatedAt)
            .Take(100)
            .ToListAsync(ct);

        if (staleAttachments.Count == 0)
        {
            return (0, 0);
        }

        var purgedCount = 0;
        var failedCount = 0;

        foreach (var attachment in staleAttachments)
        {
            if (!string.IsNullOrWhiteSpace(attachment.StorageKey))
            {
                try
                {
                    await storageService.DeleteAsync(attachment.StorageKey, ct);
                }
                catch (FileNotFoundException)
                {
                    // Already removed from object storage; remove stale metadata row.
                }
                catch (Exception ex)
                {
                    failedCount++;
                    _logger.LogWarning(
                        ex,
                        "Failed to delete orphaned staged attachment object {StorageKey} for attachment {AttachmentId}; will retry.",
                        attachment.StorageKey,
                        attachment.Id);
                    continue;
                }
            }

            db.PatientMessageAttachments.Remove(attachment);
            purgedCount++;
        }

        if (purgedCount > 0)
        {
            await db.SaveChangesAsync(ct);
            _logger.LogInformation("StagedAttachmentCleanupSweeper purged {Count} orphaned staged attachments.", purgedCount);
        }

        return (purgedCount, failedCount);
    }
}
