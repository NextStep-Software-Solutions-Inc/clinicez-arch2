namespace ClinicEz.Clinic.Application.Behaviors;

using System;
using System.Diagnostics;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Audit;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Common.Privacy;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Auditing;
using MediatR;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;

/// <summary>
/// Pipeline behavior intercepting state-modifying commands and auditable queries across ClinicEZ.
/// Asynchronously enqueues sanitized audit messages to IAuditLogQueue without blocking request
/// execution or failing business transactions.
/// </summary>
public sealed class AuditLoggingBehavior<TRequest, TResponse> : IPipelineBehavior<TRequest, TResponse>
    where TRequest : notnull
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = false,
        ReferenceHandler = ReferenceHandler.IgnoreCycles,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    private readonly IAuditLogQueue _auditQueue;
    private readonly IClinicContext _clinicContext;
    private readonly IHttpContextAccessor _httpContextAccessor;
    private readonly ILogger<AuditLoggingBehavior<TRequest, TResponse>> _logger;
    private readonly IPhiRedactionService? _phiRedactionService;

    public AuditLoggingBehavior(
        IAuditLogQueue auditQueue,
        IClinicContext clinicContext,
        IHttpContextAccessor httpContextAccessor,
        ILogger<AuditLoggingBehavior<TRequest, TResponse>> logger,
        IPhiRedactionService? phiRedactionService = null)
    {
        _auditQueue = auditQueue ?? throw new ArgumentNullException(nameof(auditQueue));
        _clinicContext = clinicContext ?? throw new ArgumentNullException(nameof(clinicContext));
        _httpContextAccessor = httpContextAccessor ?? throw new ArgumentNullException(nameof(httpContextAccessor));
        _logger = logger ?? throw new ArgumentNullException(nameof(logger));
        _phiRedactionService = phiRedactionService;
    }

    public async Task<TResponse> Handle(
        TRequest request,
        RequestHandlerDelegate<TResponse> next,
        CancellationToken cancellationToken)
    {
        var descriptor = AuditRequestMetadataRegistry.GetDescriptor<TRequest>();
        if (!descriptor.IsAuditable)
        {
            return await next();
        }

        var stopwatch = Stopwatch.StartNew();
        TResponse response;

        try
        {
            response = await next();
            stopwatch.Stop();

            if (TryExtractSoftFailure(response, out var failureMessage))
            {
                TryEnqueueAuditMessage(
                    request,
                    descriptor,
                    response,
                    outcome: ClinicAuditOutcomes.Failure,
                    exception: null,
                    softFailureMessage: failureMessage,
                    stopwatch.ElapsedMilliseconds);
            }
            else
            {
                TryEnqueueAuditMessage(
                    request,
                    descriptor,
                    response,
                    outcome: ClinicAuditOutcomes.Success,
                    exception: null,
                    softFailureMessage: null,
                    stopwatch.ElapsedMilliseconds);
            }

            return response;
        }
        catch (Exception ex)
        {
            stopwatch.Stop();
            TryEnqueueAuditMessage(
                request,
                descriptor,
                default,
                outcome: ClinicAuditOutcomes.Failure,
                exception: ex,
                softFailureMessage: null,
                stopwatch.ElapsedMilliseconds);
            throw; // Re-throw to allow upstream exception handlers to format HTTP response codes
        }
    }

    private static bool TryExtractSoftFailure(object? response, out string? failureMessage)
    {
        failureMessage = null;
        if (response == null) return false;

        var type = response.GetType();
        if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(ClinicEz.Shared.Common.ApiResponse<>))
        {
            var succeededProp = type.GetProperty("Succeeded", BindingFlags.Public | BindingFlags.Instance);
            if (succeededProp?.PropertyType == typeof(bool) &&
                succeededProp.GetValue(response) is false)
            {
                failureMessage = type.GetProperty("Message", BindingFlags.Public | BindingFlags.Instance)?.GetValue(response) as string;
                return true;
            }
            return false;
        }

        var successProp = type.GetProperty("Success", BindingFlags.Public | BindingFlags.Instance);
        if (successProp?.PropertyType == typeof(bool) &&
            successProp.GetValue(response) is false)
        {
            failureMessage = type.GetProperty("Message", BindingFlags.Public | BindingFlags.Instance)?.GetValue(response) as string;
            return true;
        }

        return false;
    }

    private void TryEnqueueAuditMessage(
        TRequest request,
        AuditRequestDescriptor descriptor,
        TResponse? response,
        string outcome,
        Exception? exception,
        string? softFailureMessage,
        long elapsedMs)
    {
        try
        {
            var httpContext = _httpContextAccessor.HttpContext;
            var actorCtx = ClinicAuditHelper.ResolveActorContext(
                _clinicContext,
                httpContext,
                defaultActorName: "System",
                defaultActorRole: "System",
                defaultUserAgent: "Internal/MediatR");

            // Resolve Target Entity and Patient Identifiers
            var targetEntityId = descriptor.TargetEntityIdGetter(request);
            if (string.IsNullOrWhiteSpace(targetEntityId) && response != null)
            {
                targetEntityId = descriptor.ResponseIdGetter?.Invoke(response);
            }

            var patientId = descriptor.PatientIdGetter(request)
                ?? (response != null ? descriptor.ResponsePatientIdGetter?.Invoke(response) : null);
            var patientName = descriptor.PatientNameGetter(request)
                ?? (response != null ? descriptor.ResponsePatientNameGetter?.Invoke(response) : null);
            var patientNameMasked = !string.IsNullOrWhiteSpace(patientName)
                ? (_phiRedactionService?.MaskPatientName(patientName) ?? AuditRequestMetadataRegistry.MaskPatientName(patientName))
                : null;
            var patientPin = descriptor.PatientPinGetter(request);

            // Determine Action, Category, and Severity
            var action = descriptor.Action;
            var category = descriptor.Category;
            var resolvedSeverity = descriptor.ResolveSeverity(request);
            var severity = outcome == ClinicAuditOutcomes.Failure && resolvedSeverity == ClinicAuditSeverities.Routine
                ? ClinicAuditSeverities.Urgent
                : resolvedSeverity;

            // Format Forensic Description (always mask patient name per DPA RA 10173)
            string description;
            if (outcome == ClinicAuditOutcomes.Success)
            {
                description = descriptor.DescriptionFormatter(request, targetEntityId, patientNameMasked);
            }
            else if (exception != null)
            {
                var cleanError = exception.Message ?? "Operation failed with unhandled error.";
                description = $"Failed executing {action}: {cleanError}";
            }
            else
            {
                var cleanError = string.IsNullOrWhiteSpace(softFailureMessage)
                    ? "Operation reported unsuccessful outcome."
                    : softFailureMessage;
                description = $"Failed executing {action}: {cleanError}";
            }

            // Serialize Sanitized Metadata
            string metadataJson;
            if (outcome == ClinicAuditOutcomes.Success)
            {
                metadataJson = JsonSerializer.Serialize(request, JsonOptions);
            }
            else if (exception != null)
            {
                var errObj = new
                {
                    ExceptionType = exception.GetType().Name,
                    Message = exception.Message,
                    ElapsedMs = elapsedMs,
                    RequestPayload = JsonSerializer.Serialize(request, JsonOptions)
                };
                metadataJson = JsonSerializer.Serialize(errObj, JsonOptions);
            }
            else
            {
                var softErrObj = new
                {
                    SoftFailure = true,
                    FailureMessage = softFailureMessage,
                    ElapsedMs = elapsedMs,
                    RequestPayload = JsonSerializer.Serialize(request, JsonOptions)
                };
                metadataJson = JsonSerializer.Serialize(softErrObj, JsonOptions);
            }

            // Construct AuditLogMessage
            var auditMessage = new AuditLogMessage
            {
                Id = Guid.NewGuid(),
                TenantId = actorCtx.TenantId,
                ClinicId = actorCtx.FacilityId,
                Timestamp = DateTime.UtcNow,
                Category = AuditFieldLimits.TruncateRequired(category, AuditFieldLimits.Category, ClinicAuditCategories.Operations),
                Severity = AuditFieldLimits.TruncateRequired(severity, AuditFieldLimits.Severity, ClinicAuditSeverities.Routine),
                Action = AuditFieldLimits.TruncateRequired(action, AuditFieldLimits.Action, "unknown"),
                ActorStaffId = actorCtx.ActorId,
                ActorName = actorCtx.ActorName,
                ActorRole = actorCtx.ActorRole,
                ClientIpAddress = actorCtx.ClientIpAddress,
                UserAgent = actorCtx.UserAgent,
                TargetEntityType = AuditFieldLimits.TruncateRequired(descriptor.TargetEntityType, AuditFieldLimits.TargetEntityType, "Entity"),
                TargetEntityId = AuditFieldLimits.Truncate(targetEntityId, AuditFieldLimits.TargetEntityId),
                PatientId = patientId,
                PatientName = patientName,
                PatientNameMasked = AuditFieldLimits.Truncate(patientNameMasked, AuditFieldLimits.PatientNameMasked),
                PatientPin = patientPin,
                Outcome = outcome,
                Description = AuditFieldLimits.TruncateRequired(description, AuditFieldLimits.Description, $"Executed {action}"),
                MetadataJson = metadataJson,
                CorrelationId = actorCtx.CorrelationId,
                TraceId = actorCtx.TraceId
            };

            // Asynchronous Non-Blocking Enqueue
            ClinicAuditHelper.TryEnqueueNonBlocking(_auditQueue, auditMessage, _logger);
        }
        catch (Exception ex)
        {
            // Defensive guarantee: Auditing errors must NEVER fail the business transaction
            _logger.LogError(ex, "Unexpected error in AuditLoggingBehavior while intercepting {RequestType}", typeof(TRequest).Name);
        }
    }
}
