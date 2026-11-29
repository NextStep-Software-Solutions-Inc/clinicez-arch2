using System.Net;
using ClinicEz.Clinic.Application.Common.Exceptions;
using ClinicEz.Shared.Common;
using Microsoft.AspNetCore.Diagnostics;

namespace ClinicEz.Clinic.Api.Middlewares;

/// <summary>
/// Clinic-specific failures that carry a machine-readable error code the apps react to:
/// <c>paid_at_billing_counter</c> for a local payment on an invoice the shared billing counter collects. Registered before
/// the shared handler, which maps everything else.
/// </summary>
public sealed class ClinicExceptionHandler : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        if (exception is ActiveQueueTicketConflictException conflictEx)
        {
            httpContext.Response.StatusCode = (int)HttpStatusCode.Conflict;
            var response = new ApiResponse<ActiveQueueTicketConflictData>
            {
                Succeeded = false,
                Message = conflictEx.Message,
                ErrorCode = ActiveQueueTicketConflictException.ErrorCode,
                Data = new ActiveQueueTicketConflictData(
                    conflictEx.TicketId,
                    conflictEx.QueueNumber,
                    conflictEx.Status,
                    conflictEx.PatientName),
                Errors = [new ApiFieldError(null, ActiveQueueTicketConflictException.ErrorCode, conflictEx.Message)]
            };
            await httpContext.Response.WriteAsJsonAsync(response, cancellationToken);
            return true;
        }

        if (exception is PaidAtBillingCounterException)
        {
            httpContext.Response.StatusCode = (int)HttpStatusCode.Conflict;
            await httpContext.Response.WriteAsJsonAsync(
                ApiResponse<object>.Fail(exception.Message, [new ApiFieldError(null, PaidAtBillingCounterException.ErrorCode, exception.Message)]),
                cancellationToken);
            return true;
        }

        if (exception is TeleconsultPaymentRequiredException paymentEx)
        {
            httpContext.Response.StatusCode = (int)HttpStatusCode.Conflict;
            var response = new ApiResponse<object>
            {
                Succeeded = false,
                Message = paymentEx.Message,
                ErrorCode = TeleconsultPaymentRequiredException.ErrorCode,
                Errors = [new ApiFieldError(null, TeleconsultPaymentRequiredException.ErrorCode, paymentEx.Message)]
            };
            await httpContext.Response.WriteAsJsonAsync(response, cancellationToken);
            return true;
        }

        if (exception is DuplicatePatientCodeConflictException duplicateCodeEx)
        {
            httpContext.Response.StatusCode = (int)HttpStatusCode.Conflict;
            await httpContext.Response.WriteAsJsonAsync(
                ApiResponse<object>.Fail(
                    duplicateCodeEx.Message,
                    [new ApiFieldError(DuplicatePatientCodeConflictException.FieldName, DuplicatePatientCodeConflictException.ErrorCode, duplicateCodeEx.Message)],
                    DuplicatePatientCodeConflictException.ErrorCode),
                cancellationToken);
            return true;
        }

        if (exception is VerificationConflictException verificationConflictEx)
        {
            httpContext.Response.StatusCode = (int)HttpStatusCode.Conflict;
            var response = new ApiResponse<VerificationConflictData>
            {
                Succeeded = false,
                Message = verificationConflictEx.Message,
                ErrorCode = VerificationConflictException.ErrorCode,
                Data = new VerificationConflictData(
                    verificationConflictEx.CurrentStatus,
                    verificationConflictEx.RequestId),
                Errors = [new ApiFieldError(null, VerificationConflictException.ErrorCode, verificationConflictEx.Message)]
            };
            await httpContext.Response.WriteAsJsonAsync(response, cancellationToken);
            return true;
        }

        if (exception is ConcurrencyConflictException concurrencyEx)
        {
            httpContext.Response.StatusCode = (int)HttpStatusCode.Conflict;
            var response = new ApiResponse<ConcurrencyConflictData>
            {
                Succeeded = false,
                Message = concurrencyEx.Message,
                ErrorCode = ConcurrencyConflictException.ErrorCode,
                Data = new ConcurrencyConflictData(
                    concurrencyEx.EntityType,
                    concurrencyEx.EntityId,
                    concurrencyEx.CurrentUpdatedAt),
                Errors = [new ApiFieldError(null, ConcurrencyConflictException.ErrorCode, concurrencyEx.Message)]
            };
            await httpContext.Response.WriteAsJsonAsync(response, cancellationToken);
            return true;
        }

        return false;
    }
}
