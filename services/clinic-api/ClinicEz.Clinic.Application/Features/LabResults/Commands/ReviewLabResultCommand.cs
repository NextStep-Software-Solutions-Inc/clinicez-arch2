using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ClinicEz.Clinic.Application.Common.Interfaces;
using ClinicEz.Clinic.Application.Features.LabOrders;
using ClinicEz.Clinic.Application.Features.LabResults.DTOs;
using ClinicEz.Clinic.Domain.Entities;
using ClinicEz.Clinic.Domain.Interfaces;
using ClinicEz.Shared.Exceptions;
using ClinicEz.Shared.Interoperability;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace ClinicEz.Clinic.Application.Features.LabResults.Commands;

public record ReviewLabResultCommand(Guid ResultId, bool Accepted, string? Remarks) : IRequest<LabResultReviewItemDto>;

/// <summary>
/// A doctor accepts or rejects an unverified (external-lab or patient-uploaded) result. Only an Unverified result can be
/// reviewed, once; a ClinicEZ-lab result is verified by its lab and is not reviewable. The review is announced to the
/// laboratory (when routed) and to the patient, and the patient's copy of the document is updated, all in the same
/// <c>SaveChanges</c> as the decision.
/// </summary>
public class ReviewLabResultCommandHandler : IRequestHandler<ReviewLabResultCommand, LabResultReviewItemDto>
{
    private readonly IRepository<LabResult> _resultRepo;
    private readonly IRepository<LabOrder> _orderRepo;
    private readonly IRepository<StaffMember> _staffRepo;
    private readonly IUnitOfWork _unitOfWork;
    private readonly IClinicContext _clinicContext;
    private readonly ILabResultReviewedPublisher _reviewPublisher;
    private readonly IPatientDocumentPublisher _documents;
    private readonly ILabResultFileStore? _labFiles;

    public ReviewLabResultCommandHandler(
        IRepository<LabResult> resultRepo,
        IRepository<LabOrder> orderRepo,
        IRepository<StaffMember> staffRepo,
        IUnitOfWork unitOfWork,
        IClinicContext clinicContext,
        ILabResultReviewedPublisher reviewPublisher,
        IPatientDocumentPublisher documents,
        ILabResultFileStore? labFiles = null)
    {
        _resultRepo = resultRepo;
        _orderRepo = orderRepo;
        _staffRepo = staffRepo;
        _unitOfWork = unitOfWork;
        _clinicContext = clinicContext;
        _reviewPublisher = reviewPublisher;
        _documents = documents;
        _labFiles = labFiles;
    }

    public async Task<LabResultReviewItemDto> Handle(ReviewLabResultCommand request, CancellationToken cancellationToken)
    {
        var remarks = request.Remarks?.Trim();
        if (!request.Accepted && string.IsNullOrEmpty(remarks))
        {
            throw new BadRequestException("Remarks are required when rejecting a result.");
        }

        if (remarks != null && remarks.Length > 1000)
        {
            throw new BadRequestException("Review remarks cannot exceed 1000 characters.");
        }

        var result = await _resultRepo.Query(r => r.Id == request.ResultId).FirstOrDefaultAsync(cancellationToken)
            ?? throw new NotFoundException($"Lab result '{request.ResultId}' was not found.");

        if (result.Source == ResultSource.ClinicEzLab)
        {
            throw new ConflictException("A Clinic EZ laboratory result is verified by the laboratory and cannot be reviewed here.");
        }

        if (result.Verification != VerificationState.Unverified)
        {
            throw new ConflictException($"This result was already reviewed ({result.Verification}).");
        }

        var order = await _orderRepo.Query(o => o.Id == result.LabOrderId)
            .Include(o => o.Items)
            .Include(o => o.Observations)
            .AsSplitQuery()
            .FirstOrDefaultAsync(cancellationToken)
            ?? throw new NotFoundException($"Clinic lab order '{result.LabOrderId}' was not found.");

        var staffId = _clinicContext.StaffId
            ?? throw new BadRequestException("Only a signed-in staff member can review a result.");
        var reviewer = await _staffRepo.Query(s => s.Id == staffId && s.ClinicId == _clinicContext.ClinicId)
            .FirstOrDefaultAsync(cancellationToken)
            ?? throw new BadRequestException("The reviewing staff member was not found in this clinic.");

        var otherVerifiedResults = await _resultRepo.Query(r =>
                r.LabOrderId == order.Id
                && r.Id != result.Id
                && r.Verification == VerificationState.Verified)
            .AsNoTracking()
            .Select(r => new { r.Source })
            .ToListAsync(cancellationToken);

        var hasFinalizedClinicEzReport = order.Stage == LabOrderStage.ResultFinalized
            || otherVerifiedResults.Any(r => r.Source == ResultSource.ClinicEzLab);
        var hasOtherVerifiedResult = otherVerifiedResults.Count > 0;

        var now = DateTime.UtcNow;
        var reviewerName = $"{reviewer.Title} {reviewer.FirstName} {reviewer.LastName}".Trim();

        result.Verification = request.Accepted ? VerificationState.Verified : VerificationState.Rejected;
        result.VerifiedByStaffId = reviewer.Id;
        result.VerifiedByName = reviewerName;
        result.VerifiedByPrc = reviewer.PrcLicenseNumber;
        result.VerifiedAt = now;
        result.ReviewRemarks = remarks;
        result.UpdatedAt = now;
        result.UpdatedBy = reviewerName;

        if (!hasFinalizedClinicEzReport)
        {
            if (request.Accepted)
            {
                order.Stage = LabOrderStage.Reviewed;
                order.StageChangedAt = now;
                order.StageReason = null;
            }
            else if (!hasOtherVerifiedResult)
            {
                order.Stage = LabOrderStage.Rejected;
                order.StageChangedAt = now;
                order.StageReason = remarks is { Length: > 500 } ? remarks[..500] : remarks;
            }
        }

        // Queued in the interop outbox: it commits in the same SaveChanges as the decision, or not at all.
        await _reviewPublisher.PublishAsync(order, new LabResultReviewedPayload
        {
            RequisitionId = order.Id,
            ReportId = result.ReportId,
            State = result.Verification,
            ReviewedByName = reviewerName,
            ReviewedByPrc = reviewer.PrcLicenseNumber,
            Remarks = remarks,
            ReviewedAtUtc = now
        }, cancellationToken);
        byte[]? resultBytes = null;
        if (_labFiles != null && !string.IsNullOrWhiteSpace(result.StorageKey))
        {
            try
            {
                resultBytes = await _labFiles.ReadAsync(result, cancellationToken);
            }
            catch (Exception ex) when (ex is System.IO.FileNotFoundException or System.IO.DirectoryNotFoundException)
            {
                resultBytes = null;
            }
        }

        await _documents.PublishAsync(LabResultDocuments.For(order, result, fileBytes: resultBytes), cancellationToken);

        try
        {
            await _unitOfWork.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateConcurrencyException ex)
        {
            throw new ConflictException("This result was already reviewed by another clinician.", ex);
        }

        return LabResultReviewItemDto.From(result, order);
    }
}
