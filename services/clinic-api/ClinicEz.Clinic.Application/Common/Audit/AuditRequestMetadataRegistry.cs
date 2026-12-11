namespace ClinicEz.Clinic.Application.Common.Audit;

using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Linq.Expressions;
using System.Reflection;
using System.Text.RegularExpressions;
using ClinicEz.Clinic.Domain.Entities;

public sealed record AuditRequestDescriptor
{
    public bool IsAuditable { get; init; }
    public string Action { get; init; } = string.Empty;
    public string Category { get; init; } = string.Empty;
    public string Severity { get; init; } = string.Empty;
    public Func<object, string>? SeverityResolver { get; init; }
    public string TargetEntityType { get; init; } = string.Empty;
    public Func<object, string?> TargetEntityIdGetter { get; init; } = _ => null;
    public Func<object, string?>? ResponseIdGetter { get; init; }
    public Func<object, Guid?> PatientIdGetter { get; init; } = _ => null;
    public Func<object, string?> PatientNameGetter { get; init; } = _ => null;
    public Func<object, Guid?>? ResponsePatientIdGetter { get; init; }
    public Func<object, string?>? ResponsePatientNameGetter { get; init; }
    public Func<object, string?> PatientPinGetter { get; init; } = _ => null;
    public Func<object, string?, string?, string> DescriptionFormatter { get; init; } = (_, id, _) => $"Executed operation on entity {id}";

    public string ResolveSeverity(object? request) =>
        request != null && SeverityResolver != null ? SeverityResolver(request) : Severity;
}

/// <summary>
/// High-performance compiled property expression registry for fast, non-blocking MediatR audit interception.
/// Caches reflection property accessors as compiled delegates so property retrieval runs in O(1) time without runtime reflection overhead.
/// </summary>
public static class AuditRequestMetadataRegistry
{
    private static readonly ConcurrentDictionary<Type, AuditRequestDescriptor> Cache = new();

    private static readonly Regex LegacyPatientLabelRegex = new(
        @"(?i)\bPatient:\s*([^)\r\n;|]+?)(\s*(?=[)\r\n;|]|$))",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    public static AuditRequestDescriptor GetDescriptor<TRequest>() =>
        Cache.GetOrAdd(typeof(TRequest), BuildDescriptor);

    public static AuditRequestDescriptor GetDescriptor(Type requestType) =>
        Cache.GetOrAdd(requestType, BuildDescriptor);

    public static AuditRequestDescriptor BuildDescriptor(Type type)
    {
        var name = type.Name;

        // Skip non-command and non-audited requests
        if (!name.EndsWith("Command", StringComparison.OrdinalIgnoreCase) && !IsAuditableQuery(name))
        {
            return new AuditRequestDescriptor { IsAuditable = false };
        }

        var (category, action, severity, targetEntity, defaultDesc) = ResolveMetadata(name);

        return new AuditRequestDescriptor
        {
            IsAuditable = true,
            Action = action,
            Category = category,
            Severity = severity,
            SeverityResolver = CreateSeverityResolver(type, name, severity),
            TargetEntityType = targetEntity,
            TargetEntityIdGetter = CreatePropertyGetter(type, "Id", "LinkRequestId", "DocumentId", "LogIds", "HealthScreeningId", "InvoiceId", "PatientId", "AppointmentId", "ConsultationId", "QueueItemId", "StaffId", "RoleId", "RoomId", "NotificationId", "ResultId", "AllergyId", "TransmittalId", "LeaveId", "TemplateId", "PrescriptionItemId", "LabOrderId", "OrderId", "SessionId", "SubmissionId", "CallId", "ProcedureId", "DispensingLogId", "SourcePatientId", "TargetPatientId", "TokenId", "InvitationId", "AttachmentId", "BranchId", "PrescriptionNumber", "Token"),
            ResponseIdGetter = ExtractResponseId,
            PatientIdGetter = CreateGuidPropertyGetter(type, "PatientId"),
            PatientNameGetter = CreateStringPropertyGetter(type, "PatientName"),
            ResponsePatientIdGetter = ExtractResponsePatientId,
            ResponsePatientNameGetter = ExtractResponsePatientName,
            PatientPinGetter = CreateStringPropertyGetter(type, "PhilHealthPin", "PhilHealthNumber", "Pin"),
            DescriptionFormatter = (req, id, pName) =>
            {
                var maskedName = !string.IsNullOrWhiteSpace(pName) ? MaskPatientName(pName) : null;
                if (!string.IsNullOrWhiteSpace(id) && !string.IsNullOrWhiteSpace(maskedName))
                    return $"{defaultDesc} (Target ID: {id}, Patient: {maskedName})";
                if (!string.IsNullOrWhiteSpace(id))
                    return $"{defaultDesc} (Target ID: {id})";
                if (!string.IsNullOrWhiteSpace(maskedName))
                    return $"{defaultDesc} (Patient: {maskedName})";
                return defaultDesc;
            }
        };
    }

    /// <summary>
    /// Deterministically masks a patient's full name per Philippine DPA RA 10173
    /// (e.g. "Dela Cruz, Sofia A." -> "D*** C***, S*** A***"). Idempotent on already-masked inputs.
    /// </summary>
    public static string MaskPatientName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name))
            return string.Empty;

        var trimmed = name.Trim();

        if (trimmed.Contains(','))
        {
            var parts = trimmed.Split(',', 2, StringSplitOptions.TrimEntries);
            var maskedLast = MaskNameSegment(parts[0]);
            var maskedFirst = parts.Length > 1 ? MaskNameSegment(parts[1]) : string.Empty;

            if (string.IsNullOrEmpty(maskedFirst))
                return maskedLast;

            return $"{maskedLast}, {maskedFirst}";
        }

        return MaskNameSegment(trimmed);
    }

    /// <summary>
    /// Read-time DPA RA 10173 guard for legacy persisted audit descriptions containing
    /// "Patient: &lt;Real Name&gt;". Replaces the patient name with <paramref name="patientNameMasked"/>
    /// whenever <paramref name="patientNameMasked"/> is non-empty.
    /// </summary>
    public static string SanitizeDescription(string? description, string? patientNameMasked)
    {
        if (string.IsNullOrWhiteSpace(description) || string.IsNullOrWhiteSpace(patientNameMasked))
            return description ?? string.Empty;

        if (description.IndexOf("Patient:", StringComparison.OrdinalIgnoreCase) < 0)
            return description;

        var masked = patientNameMasked.Trim();

        // Exact handling for DescriptionFormatter parenthetical suffix:
        // "... (Target ID: <id>, Patient: <name>)" or "... (Patient: <name>)"
        if (description.EndsWith(')'))
        {
            var markerIndex = description.LastIndexOf(", Patient:", StringComparison.OrdinalIgnoreCase);
            if (markerIndex >= 0)
            {
                var openParenIndex = description.LastIndexOf('(', markerIndex);
                if (openParenIndex >= 0)
                {
                    return $"{description[..markerIndex]}, Patient: {masked})";
                }
            }

            var standaloneIndex = description.LastIndexOf("(Patient:", StringComparison.OrdinalIgnoreCase);
            if (standaloneIndex >= 0)
            {
                return $"{description[..standaloneIndex]}(Patient: {masked})";
            }
        }

        return LegacyPatientLabelRegex.Replace(description, match => $"Patient: {masked}{match.Groups[2].Value}");
    }

    private static string MaskNameSegment(string segment)
    {
        if (string.IsNullOrWhiteSpace(segment))
            return string.Empty;

        var tokens = segment.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        if (tokens.Length == 0)
            return string.Empty;

        var maskedTokens = new string[tokens.Length];
        for (var i = 0; i < tokens.Length; i++)
        {
            var token = tokens[i];
            if (token.Contains('-'))
            {
                var subParts = token.Split('-', StringSplitOptions.RemoveEmptyEntries);
                maskedTokens[i] = string.Join("-", subParts.Select(MaskSingleWord));
            }
            else
            {
                maskedTokens[i] = MaskSingleWord(token);
            }
        }

        return string.Join(" ", maskedTokens);
    }

    private static string MaskSingleWord(string word)
    {
        if (string.IsNullOrWhiteSpace(word))
            return string.Empty;

        if (word.All(c => c == '*'))
            return "***";

        for (var j = 0; j < word.Length; j++)
        {
            if (char.IsLetter(word[j]))
            {
                return $"{char.ToUpperInvariant(word[j])}***";
            }
        }

        return $"{char.ToUpperInvariant(word[0])}***";
    }

    public static bool HasExplicitMapping(Type requestType)
    {
        ArgumentNullException.ThrowIfNull(requestType);
        return ResolveExplicitMetadata(requestType.Name).HasValue;
    }

    private static bool IsAuditableQuery(string typeName) =>
        typeName is "GetPatientChartQuery"
            or "GetAuditLogsQuery"
            or "GetAuditLogDetailQuery"
            or "ExportAuditLogsQuery"
            or "VerifyAuditChainIntegrityQuery"
            or "GetLabResultFileQuery"
            or "GetLabOrderReportFileQuery"
            or "GetYakapAvailmentSlipQuery"
            or "DownloadRecordAttachmentQuery"
            or "GetClinicLabOrderSlipQuery"
            or "GetPrescriptionSlipQuery"
            or "GetLtoProofEvidenceQuery"
            or "GetStaffPrcProofEvidenceQuery"
            or "VerifyPhilHealthPinQuery"
            or "GetDailyEodReportQuery"
            or "GetMorbidityReportQuery"
            or "GetTaxDiscountAuditReportQuery"
            or "GetDoctorSharesReportQuery"
            or "GetClinicAnalyticsQuery"
            or "GetClinicCensusReportQuery";

    private static (string Category, string Action, string Severity, string TargetEntity, string DefaultDesc) ResolveMetadata(string name)
    {
        var explicitMapping = ResolveExplicitMetadata(name);
        if (explicitMapping.HasValue)
        {
            return explicitMapping.Value;
        }

        // 2. Generic heuristic fallback for any future command
        var cleanName = name.EndsWith("Command", StringComparison.OrdinalIgnoreCase)
            ? name[..^7]
            : (name.EndsWith("Query", StringComparison.OrdinalIgnoreCase) ? name[..^5] : name);

        var words = Regex.Split(cleanName, @"(?<!^)(?=[A-Z])");
        var verb = words.Length > 0 ? words[0].ToLowerInvariant() : "executed";
        var entity = words.Length > 1 ? string.Join("", words.Skip(1)) : cleanName;

        string category;
        if (cleanName.Contains("Staff", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Role", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Password", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Kiosk", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Invitation", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Auth", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Credential", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("License", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("LegalHold", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("PlaybackTicket", StringComparison.OrdinalIgnoreCase))
            category = ClinicAuditCategories.Security;
        else if (cleanName.Contains("Invoice", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Payment", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Billing", StringComparison.OrdinalIgnoreCase))
            category = ClinicAuditCategories.Billing;
        else if (cleanName.Contains("Appointment", StringComparison.OrdinalIgnoreCase))
            category = ClinicAuditCategories.Appointments;
        else if (cleanName.Contains("Queue", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("CheckIn", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Visit", StringComparison.OrdinalIgnoreCase))
            category = ClinicAuditCategories.Queue;
        else if (cleanName.Contains("Consultation", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Triage", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Lab", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Prescription", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Vaccine", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Procedure", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Dispensing", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Dental", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Teleconsult", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Recording", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Screening", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Document", StringComparison.OrdinalIgnoreCase))
            category = ClinicAuditCategories.Clinical;
        else if (cleanName.Contains("Yakap", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("PhilHealth", StringComparison.OrdinalIgnoreCase))
            category = ClinicAuditCategories.PhilHealth;
        else if (cleanName.Contains("Patient", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Allergy", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Problem", StringComparison.OrdinalIgnoreCase) || cleanName.Contains("Ncd", StringComparison.OrdinalIgnoreCase))
            category = ClinicAuditCategories.Patient;
        else
            category = ClinicAuditCategories.Operations;

        var actionKey = $"{category.ToLowerInvariant()}.{entity.ToLowerInvariant()}.{verb}";
        var severity = verb is "void" or "deactivate" or "reset" or "suspend" or "remove" or "merge" or "divert"
            ? ClinicAuditSeverities.Emergency
            : (verb is "delete" or "cancel" or "revoke" or "archive" or "abandon" or "escalate" or "override" or "revert"
                ? ClinicAuditSeverities.Urgent
                : ClinicAuditSeverities.Routine);

        return (category, actionKey, severity, entity, $"Executed {cleanName}");
    }

    private static (string Category, string Action, string Severity, string TargetEntity, string DefaultDesc)? ResolveExplicitMetadata(string name)
    {
        switch (name)
        {
            // Security
            case "CreateStaffMemberCommand":
                return (ClinicAuditCategories.Security, "security.staff.created", ClinicAuditSeverities.Urgent, "StaffMember", "Created new clinic staff member account");
            case "UpdateStaffMemberCommand":
                return (ClinicAuditCategories.Security, "security.staff.updated", ClinicAuditSeverities.Urgent, "StaffMember", "Updated staff profile, roles, or room assignments");
            case "ActivateStaffMemberCommand":
                return (ClinicAuditCategories.Security, "security.staff.activated", ClinicAuditSeverities.Urgent, "StaffMember", "Activated staff member login and access permissions");
            case "ReactivateStaffMemberCommand":
                return (ClinicAuditCategories.Security, "security.staff.reactivated", ClinicAuditSeverities.Urgent, "StaffMember", "Reactivated suspended or inactive staff member account");
            case "DeactivateStaffMemberCommand":
                return (ClinicAuditCategories.Security, "security.staff.deactivated", ClinicAuditSeverities.Emergency, "StaffMember", "Deactivated staff member and terminated active sessions");
            case "SuspendStaffMemberCommand":
                return (ClinicAuditCategories.Security, "security.staff.suspended", ClinicAuditSeverities.Emergency, "StaffMember", "Suspended staff member access and revoked active sessions");
            case "RemoveStaffMemberCommand":
                return (ClinicAuditCategories.Security, "security.staff.removed", ClinicAuditSeverities.Emergency, "StaffMember", "Removed staff member account from clinic");
            case "ResetStaffPasswordCommand":
                return (ClinicAuditCategories.Security, "security.staff_password.reset", ClinicAuditSeverities.Emergency, "StaffMember", "Administrator reset password for staff member");
            case "UpdateMyProfileCommand":
                return (ClinicAuditCategories.Security, "security.profile.updated", ClinicAuditSeverities.Routine, "StaffMember", "Staff member updated own profile credentials");
            case "UploadMyStaffAvatarCommand":
                return (ClinicAuditCategories.Security, "security.staff_avatar.uploaded", ClinicAuditSeverities.Routine, "StaffMember", "Staff member uploaded profile avatar");
            case "DeleteMyStaffAvatarCommand":
                return (ClinicAuditCategories.Security, "security.staff_avatar.deleted", ClinicAuditSeverities.Routine, "StaffMember", "Staff member removed profile avatar");
            case "AcceptClinicStaffInvitationCommand":
                return (ClinicAuditCategories.Security, "security.staff_invitation.accepted", ClinicAuditSeverities.Urgent, "StaffMember", "Staff member accepted clinic invitation");
            case "ReinviteStaffMemberCommand":
                return (ClinicAuditCategories.Security, "security.staff_invitation.reinvited", ClinicAuditSeverities.Urgent, "StaffMember", "Re-invited staff member to clinic workspace");
            case "ResendStaffInvitationCommand":
                return (ClinicAuditCategories.Security, "security.staff_invitation.resent", ClinicAuditSeverities.Routine, "StaffMember", "Resent pending staff invitation link");
            case "RevokeStaffInvitationCommand":
                return (ClinicAuditCategories.Security, "security.staff_invitation.revoked", ClinicAuditSeverities.Urgent, "StaffMember", "Revoked pending staff invitation");
            case "CreateClinicRoleCommand":
                return (ClinicAuditCategories.Security, "security.role.created", ClinicAuditSeverities.Urgent, "Role", "Created custom clinical role with specific permissions");
            case "UpdateClinicRoleCommand":
                return (ClinicAuditCategories.Security, "security.role.updated", ClinicAuditSeverities.Urgent, "Role", "Modified permissions assigned to clinic role");
            case "DeleteClinicRoleCommand":
                return (ClinicAuditCategories.Security, "security.role.deleted", ClinicAuditSeverities.Urgent, "Role", "Deleted clinic role definition");
            case "MintKioskTokenCommand":
                return (ClinicAuditCategories.Security, "security.kiosk_token.minted", ClinicAuditSeverities.Urgent, "KioskToken", "Minted clinic queue kiosk authentication token");
            case "RevokeKioskTokenCommand":
                return (ClinicAuditCategories.Security, "security.kiosk_token.revoked", ClinicAuditSeverities.Urgent, "KioskToken", "Revoked clinic queue kiosk authentication token");

            // Operations & Admin
            case "UpdateClinicSettingsCommand":
                return (ClinicAuditCategories.Operations, "operations.settings.updated", ClinicAuditSeverities.Urgent, "FacilitySettings", "Updated clinic profile, facility details, or queue config");
            case "PublishClinicToDirectoryCommand":
                return (ClinicAuditCategories.Operations, "operations.directory_publishing.updated", ClinicAuditSeverities.Urgent, "FacilitySettings", "Updated clinic public directory publishing state");
            case "UpdatePendingFacilityVerificationCommand":
                return (ClinicAuditCategories.Operations, "operations.facility_verification.updated", ClinicAuditSeverities.Urgent, "FacilitySettings", "Updated pending facility directory verification submission");
            case "WithdrawFacilityVerificationCommand":
                return (ClinicAuditCategories.Operations, "operations.facility_verification.withdrawn", ClinicAuditSeverities.Urgent, "FacilitySettings", "Withdrew clinic facility directory verification submission");
            case "UploadLtoProofCommand":
                return (ClinicAuditCategories.Operations, "operations.lto_proof.uploaded", ClinicAuditSeverities.Routine, "FacilitySettings", "Uploaded DOH LTO evidence document");
            case "GetLtoProofEvidenceQuery":
                return (ClinicAuditCategories.Operations, "operations.lto_proof.downloaded", ClinicAuditSeverities.Routine, "FacilitySettings", "Downloaded DOH LTO evidence document");
            case "ToggleOnlineBookingPauseCommand":
                return (ClinicAuditCategories.Operations, "operations.booking_pause.updated", ClinicAuditSeverities.Routine, "FacilitySettings", "Updated online booking pause state");
            case "UploadStaffPrcProofCommand":
                return (ClinicAuditCategories.Security, "security.practitioner_prc_proof.uploaded", ClinicAuditSeverities.Routine, "StaffMember", "Uploaded practitioner PRC proof evidence document");
            case "GetStaffPrcProofEvidenceQuery":
                return (ClinicAuditCategories.Security, "security.practitioner_prc_proof.downloaded", ClinicAuditSeverities.Routine, "StaffMember", "Downloaded practitioner PRC proof evidence document");
            case "SubmitPractitionerVerificationCommand":
                return (ClinicAuditCategories.Security, "security.practitioner_verification.submitted", ClinicAuditSeverities.Urgent, "StaffMember", "Submitted practitioner directory verification request");
            case "UpdatePendingPractitionerVerificationCommand":
                return (ClinicAuditCategories.Security, "security.practitioner_verification.updated", ClinicAuditSeverities.Urgent, "StaffMember", "Updated pending practitioner directory verification request");
            case "WithdrawPractitionerVerificationCommand":
                return (ClinicAuditCategories.Security, "security.practitioner_verification.withdrawn", ClinicAuditSeverities.Urgent, "StaffMember", "Withdrew practitioner directory verification");
            case "CreateClinicRoomCommand":
                return (ClinicAuditCategories.Operations, "operations.room.created", ClinicAuditSeverities.Routine, "Room", "Created new clinic consultation room or station");
            case "UpdateClinicRoomCommand":
                return (ClinicAuditCategories.Operations, "operations.room.updated", ClinicAuditSeverities.Routine, "Room", "Updated clinic room details and staff coverage");
            case "DeleteClinicRoomCommand":
                return (ClinicAuditCategories.Operations, "operations.room.deleted", ClinicAuditSeverities.Urgent, "Room", "Deleted clinic consultation room");
            case "ReorderClinicRoomsCommand":
                return (ClinicAuditCategories.Operations, "operations.rooms.reordered", ClinicAuditSeverities.Routine, "Room", "Reordered clinic room workstation sequence");
            case "UpsertDoctorScheduleTemplateCommand":
                return (ClinicAuditCategories.Operations, "operations.doctor_schedule.upserted", ClinicAuditSeverities.Routine, "DoctorScheduleTemplate", "Configured recurring doctor shift availability template");
            case "DeleteDoctorScheduleTemplateCommand":
                return (ClinicAuditCategories.Operations, "operations.doctor_schedule.deleted", ClinicAuditSeverities.Emergency, "DoctorScheduleTemplate", "Deleted doctor shift availability template");
            case "CreateDoctorLeaveCommand":
                return (ClinicAuditCategories.Operations, "operations.doctor_leave.created", ClinicAuditSeverities.Urgent, "DoctorLeave", "Recorded doctor blackout leave / schedule override");
            case "DeleteDoctorLeaveCommand":
                return (ClinicAuditCategories.Operations, "operations.doctor_leave.deleted", ClinicAuditSeverities.Urgent, "DoctorLeave", "Cancelled doctor blackout leave");
            case "CreateClinicServiceItemCommand":
                return (ClinicAuditCategories.Operations, "operations.service_item.created", ClinicAuditSeverities.Routine, "ServiceItem", "Created new item in clinic fee schedule catalog");
            case "UpdateClinicServiceItemCommand":
                return (ClinicAuditCategories.Operations, "operations.service_item.updated", ClinicAuditSeverities.Routine, "ServiceItem", "Updated item pricing or PhilHealth code in fee catalog");
            case "BulkImportServicesCommand":
                return (ClinicAuditCategories.Operations, "operations.services.bulk_imported", ClinicAuditSeverities.Urgent, "ServiceItem", "Bulk imported service catalog fee items");
            case "SeedDentalServicesCommand":
                return (ClinicAuditCategories.Operations, "operations.dental_services.seeded", ClinicAuditSeverities.Routine, "ServiceItem", "Seeded default dental service catalog items");
            case "CreateProductCommand":
                return (ClinicAuditCategories.Operations, "operations.product.created", ClinicAuditSeverities.Routine, "Product", "Created new inventory product record");
            case "CreateCustomFieldDefinitionCommand":
                return (ClinicAuditCategories.Operations, "operations.custom_field.created", ClinicAuditSeverities.Routine, "CustomFieldDefinition", "Defined new custom demographic/clinical intake field");
            case "UpdateCustomFieldDefinitionCommand":
                return (ClinicAuditCategories.Operations, "operations.custom_field.updated", ClinicAuditSeverities.Routine, "CustomFieldDefinition", "Updated custom field definition, visibility, or options");
            case "DeleteCustomFieldDefinitionCommand":
                return (ClinicAuditCategories.Operations, "operations.custom_field.deleted", ClinicAuditSeverities.Urgent, "CustomFieldDefinition", "Deleted custom intake field definition");
            case "InstallCustomFieldTemplateCommand":
                return (ClinicAuditCategories.Operations, "operations.custom_field_template.installed", ClinicAuditSeverities.Routine, "CustomFieldDefinition", "Installed pre-configured custom fields template bundle");
            case "ReorderCustomFieldsCommand":
                return (ClinicAuditCategories.Operations, "operations.custom_fields.reordered", ClinicAuditSeverities.Routine, "CustomFieldDefinition", "Reordered custom field display sequence");
            case "MarkStaffNotificationReadCommand":
                return (ClinicAuditCategories.Operations, "operations.notification.read", ClinicAuditSeverities.Routine, "StaffNotification", "Marked staff broadcast notification as read");
            case "MarkAllStaffNotificationsReadCommand":
                return (ClinicAuditCategories.Operations, "operations.notifications.all_read", ClinicAuditSeverities.Routine, "StaffNotification", "Marked all staff broadcast notifications as read");
            case "ReconcileEodCommand":
                return (ClinicAuditCategories.Operations, "operations.eod.reconciled", ClinicAuditSeverities.Urgent, "EodReconciliationAudit", "Executed End-of-Day clinic reconciliation closure");

            // Patient
            case "RegisterClinicPatientCommand":
                return (ClinicAuditCategories.Patient, "patient.registration.created", ClinicAuditSeverities.Routine, "Patient", "Registered new patient in clinic master directory");
            case "UpdateClinicPatientCommand":
                return (ClinicAuditCategories.Patient, "patient.demographics.updated", ClinicAuditSeverities.Routine, "Patient", "Updated patient demographics and PhilHealth identifiers");
            case "VerifyClinicPatientCommand":
                return (ClinicAuditCategories.Patient, "patient.verification.updated", ClinicAuditSeverities.Urgent, "Patient", "Staff verified or declined pending patient record");
            case "ApprovePatientLinkRequestCommand":
                return (ClinicAuditCategories.Patient, "patient.link_request.approved", ClinicAuditSeverities.Urgent, "PatientLinkRequest", "Staff approved patient join request and verified clinic chart");
            case "RejectPatientLinkRequestCommand":
                return (ClinicAuditCategories.Patient, "patient.link_request.rejected", ClinicAuditSeverities.Urgent, "PatientLinkRequest", "Staff declined patient join request");
            case "BulkRegisterClinicPatientsCommand":
                return (ClinicAuditCategories.Patient, "patient.bulk_registration.completed", ClinicAuditSeverities.Routine, "Patient", "Bulk registered patient cohort into directory");
            case "PublicStudentSelfEnrollCommand":
                return (ClinicAuditCategories.Patient, "patient.self_enrollment.created", ClinicAuditSeverities.Routine, "Patient", "Public self-intake registration completed");
            case "RedeemPatientShareCommand":
                return (ClinicAuditCategories.Patient, "patient.share.redeemed", ClinicAuditSeverities.Routine, "Patient", "Redeemed cross-facility patient shared record grant");
            case "AddPatientSurgicalHistoryCommand":
                return (ClinicAuditCategories.Patient, "patient.surgical_history.added", ClinicAuditSeverities.Routine, "PatientSurgicalHistory", "Recorded surgical history entry for patient");
            case "UpdatePatientSurgicalHistoryCommand":
                return (ClinicAuditCategories.Patient, "patient.surgical_history.updated", ClinicAuditSeverities.Routine, "PatientSurgicalHistory", "Updated patient surgical history findings");
            case "DeletePatientSurgicalHistoryCommand":
                return (ClinicAuditCategories.Patient, "patient.surgical_history.deleted", ClinicAuditSeverities.Urgent, "PatientSurgicalHistory", "Removed surgical history record");
            case "SavePatientMedicalHistoriesCommand":
                return (ClinicAuditCategories.Patient, "patient.medical_history.saved", ClinicAuditSeverities.Routine, "PatientPastMedicalHistory", "Updated personal past medical conditions (lib_mdiseases)");
            case "SavePatientFamilyHistoriesCommand":
                return (ClinicAuditCategories.Patient, "patient.family_history.saved", ClinicAuditSeverities.Routine, "PatientFamilyHistory", "Updated family hereditary conditions (lib_mdiseases)");
            case "UpdatePatientSocialHistoryCommand":
                return (ClinicAuditCategories.Patient, "patient.social_history.updated", ClinicAuditSeverities.Routine, "PatientSocialHistory", "Updated lifestyle/social risk factors (smoking/alcohol)");
            case "UpdatePatientReproductiveHistoryCommand":
                return (ClinicAuditCategories.Patient, "patient.reproductive_history.updated", ClinicAuditSeverities.Routine, "PatientReproductiveHistory", "Updated OB-GYN and reproductive health profile");
            case "UpdatePatientPhysicalExamCommand":
                return (ClinicAuditCategories.Patient, "patient.physical_exam.updated", ClinicAuditSeverities.Routine, "PatientPhysicalExamProfile", "Updated baseline 9-system physical examination profile");
            case "SaveNcdRiskAssessmentCommand":
                return (ClinicAuditCategories.Patient, "patient.ncd_assessment.saved", ClinicAuditSeverities.Routine, "NcdRiskAssessment", "Completed PhilHealth PhilPEN 24-question NCD assessment");
            case "UpdateNcdRiskAssessmentCommand":
                return (ClinicAuditCategories.Patient, "patient.ncd_assessment.updated", ClinicAuditSeverities.Routine, "NcdRiskAssessment", "Updated cardiometabolic NCD risk assessment");
            case "VoidNcdRiskAssessmentCommand":
                return (ClinicAuditCategories.Patient, "patient.ncd_assessment.voided", ClinicAuditSeverities.Emergency, "NcdRiskAssessment", "Voided cardiometabolic NCD risk assessment");
            case "CreatePatientAllergyCommand":
                return (ClinicAuditCategories.Patient, "patient.allergy.created", ClinicAuditSeverities.Routine, "PatientAllergy", "Documented patient drug/food/environmental allergy");
            case "DeletePatientAllergyCommand":
                return (ClinicAuditCategories.Patient, "patient.allergy.deleted", ClinicAuditSeverities.Urgent, "PatientAllergy", "Removed documented patient allergy");
            case "CreatePatientProblemCommand":
                return (ClinicAuditCategories.Patient, "patient.problem.created", ClinicAuditSeverities.Routine, "PatientProblem", "Documented active problem diagnosis (ICD-10)");
            case "UpdatePatientProblemStatusCommand":
                return (ClinicAuditCategories.Patient, "patient.problem.status_updated", ClinicAuditSeverities.Routine, "PatientProblem", "Updated problem lifecycle status (Active/Resolved)");
            case "GetPatientChartQuery":
                return (ClinicAuditCategories.Patient, "patient.chart.viewed", ClinicAuditSeverities.Routine, "Patient", "Clinician viewed comprehensive patient medical chart");
            case "ArchiveClinicPatientCommand":
                return (ClinicAuditCategories.Patient, "patient.chart.archived", ClinicAuditSeverities.Urgent, "Patient", "Archived patient chart");
            case "UnarchiveClinicPatientCommand":
                return (ClinicAuditCategories.Patient, "patient.chart.unarchived", ClinicAuditSeverities.Urgent, "Patient", "Restored archived patient chart");
            case "MergeClinicPatientsCommand":
                return (ClinicAuditCategories.Patient, "patient.chart.merged", ClinicAuditSeverities.Emergency, "Patient", "Merged duplicate patient charts");
            case "UnlinkClinicPatientCloudAccountCommand":
                return (ClinicAuditCategories.Patient, "patient.cloud_account.unlinked", ClinicAuditSeverities.Urgent, "Patient", "Unlinked ClinicEZ patient account from patient chart");

            // Appointments & Queue
            case "CreateAppointmentCommand":
                return (ClinicAuditCategories.Appointments, "appointments.appointment.created", ClinicAuditSeverities.Routine, "Appointment", "Booked scheduled clinic appointment");
            case "ConfirmAppointmentCommand":
                return (ClinicAuditCategories.Appointments, "appointments.appointment.confirmed", ClinicAuditSeverities.Routine, "Appointment", "Confirmed scheduled clinic appointment");
            case "RescheduleAppointmentCommand":
                return (ClinicAuditCategories.Appointments, "appointments.appointment.rescheduled", ClinicAuditSeverities.Routine, "Appointment", "Rescheduled existing clinic appointment slot");
            case "CancelAppointmentCommand":
                return (ClinicAuditCategories.Appointments, "appointments.appointment.cancelled", ClinicAuditSeverities.Urgent, "Appointment", "Cancelled booked clinic appointment");
            case "MarkAppointmentNoShowCommand":
                return (ClinicAuditCategories.Appointments, "appointments.appointment.no_show", ClinicAuditSeverities.Urgent, "Appointment", "Marked booked clinic appointment as no-show");
            case "SendAppointmentReminderCommand":
                return (ClinicAuditCategories.Appointments, "appointments.reminder.sent", ClinicAuditSeverities.Routine, "Appointment", "Sent appointment reminder notification to patient");
            case "CheckInPatientCommand":
                return (ClinicAuditCategories.Queue, "queue.patient.checked_in", ClinicAuditSeverities.Routine, "QueueItem", "Checked in patient and generated queue ticket");
            case "EnsureDirectVisitCommand":
                return (ClinicAuditCategories.Queue, "queue.direct_visit.ensured", ClinicAuditSeverities.Routine, "QueueItem", "Ensured direct visit queue record");
            case "CallQueueItemCommand":
                return (ClinicAuditCategories.Queue, "queue.patient.called", ClinicAuditSeverities.Routine, "QueueItem", "Called patient ticket to consultation room/station");
            case "ReassignQueueItemCommand":
                return (ClinicAuditCategories.Queue, "queue.ticket.reassigned", ClinicAuditSeverities.Routine, "QueueItem", "Reassigned patient queue ticket to another room or clinician");
            case "PutQueueItemOnHoldCommand":
                return (ClinicAuditCategories.Queue, "queue.patient.held", ClinicAuditSeverities.Routine, "QueueItem", "Placed patient queue ticket on temporary hold");
            case "ReactivateQueueItemCommand":
                return (ClinicAuditCategories.Queue, "queue.patient.reactivated", ClinicAuditSeverities.Routine, "QueueItem", "Reactivated on-hold patient queue ticket");
            case "EscalateQueueItemPriorityCommand":
                return (ClinicAuditCategories.Queue, "queue.priority.escalated", ClinicAuditSeverities.Urgent, "QueueItem", "Escalated patient queue ticket priority");
            case "DivertEmergencyPatientCommand":
                return (ClinicAuditCategories.Queue, "queue.emergency.diverted", ClinicAuditSeverities.Emergency, "QueueItem", "Recorded emergency diversion of patient queue visit");
            case "MarkQueueItemNoShowCommand":
                return (ClinicAuditCategories.Queue, "queue.patient.no_show", ClinicAuditSeverities.Urgent, "QueueItem", "Marked patient as no-show in clinic queue");
            case "CancelQueueTicketCommand":
                return (ClinicAuditCategories.Queue, "queue.ticket.cancelled", ClinicAuditSeverities.Urgent, "QueueItem", "Cancelled active patient queue ticket");
            case "CompleteQueueItemCommand":
                return (ClinicAuditCategories.Queue, "queue.ticket.completed", ClinicAuditSeverities.Routine, "QueueItem", "Discharged and completed patient queue visit");
            case "CompleteNonDoctorVisitCommand":
                return (ClinicAuditCategories.Queue, "queue.non_doctor_visit.completed", ClinicAuditSeverities.Routine, "QueueItem", "Completed non-doctor clinic visit");

            // Clinical
            case "RecordTriageVitalsCommand":
                return (ClinicAuditCategories.Clinical, "clinical.triage_vitals.recorded", ClinicAuditSeverities.Routine, "PatientVitals", "Nurse recorded triage vitals and WHO Z-scores");
            case "UpdateTriageVitalsCommand":
                return (ClinicAuditCategories.Clinical, "clinical.triage_vitals.updated", ClinicAuditSeverities.Routine, "PatientVitals", "Nurse updated triage vitals and WHO Z-scores");
            case "EscalateVitalsToConsultationCommand":
                return (ClinicAuditCategories.Clinical, "clinical.triage.escalated_to_consultation", ClinicAuditSeverities.Urgent, "QueueItem", "Escalated triage visit to physician consultation");
            case "CreateConsultationCommand":
                return (ClinicAuditCategories.Clinical, "clinical.consultation.created", ClinicAuditSeverities.Routine, "ConsultationEncounter", "Initiated clinical consultation encounter");
            case "UpdateConsultationCommand":
                return (ClinicAuditCategories.Clinical, "clinical.consultation.updated", ClinicAuditSeverities.Routine, "ConsultationEncounter", "Updated draft clinical consultation documentation");
            case "SignConsultationCommand":
                return (ClinicAuditCategories.Clinical, "clinical.consultation.signed", ClinicAuditSeverities.Routine, "ConsultationEncounter", "Doctor signed and finalized consultation encounter");
            case "AbandonConsultationCommand":
                return (ClinicAuditCategories.Clinical, "clinical.consultation.abandoned", ClinicAuditSeverities.Urgent, "ConsultationEncounter", "Abandoned draft clinical consultation encounter");
            case "UpsertDentalToothRecordCommand":
                return (ClinicAuditCategories.Clinical, "clinical.dental_tooth.upserted", ClinicAuditSeverities.Routine, "DentalToothRecord", "Updated patient odontogram tooth record");
            case "BatchSaveDentalChartCommand":
                return (ClinicAuditCategories.Clinical, "clinical.dental_chart.batch_saved", ClinicAuditSeverities.Routine, "DentalToothRecord", "Batch saved dental odontogram chart records");
            case "VoidDentalToothRecordCommand":
                return (ClinicAuditCategories.Clinical, "clinical.dental_tooth.voided", ClinicAuditSeverities.Emergency, "DentalToothRecord", "Voided patient dental tooth record");
            case "AdministerVaccineCommand":
                return (ClinicAuditCategories.Clinical, "clinical.immunization.administered", ClinicAuditSeverities.Routine, "PatientImmunization", "Administered vaccine dose (lot, batch, expiry)");
            case "RecordHistoricalImmunizationCommand":
                return (ClinicAuditCategories.Clinical, "clinical.immunization.historical_recorded", ClinicAuditSeverities.Routine, "PatientImmunization", "Recorded outside historical immunization entry");
            case "RecordImmunizationAefiCommand":
                return (ClinicAuditCategories.Clinical, "clinical.immunization.aefi_recorded", ClinicAuditSeverities.Urgent, "PatientImmunization", "Documented Adverse Event Following Immunization");
            case "OrderProcedureCommand":
                return (ClinicAuditCategories.Clinical, "clinical.procedure.ordered", ClinicAuditSeverities.Routine, "Procedure", "Doctor ordered in-clinic nursing procedure");
            case "RecordProcedureExecutionCommand":
                return (ClinicAuditCategories.Clinical, "clinical.procedure.executed", ClinicAuditSeverities.Routine, "Procedure", "Nurse recorded completed procedure execution and vitals");
            case "CancelProcedureCommand":
                return (ClinicAuditCategories.Clinical, "clinical.procedure.cancelled", ClinicAuditSeverities.Urgent, "Procedure", "Cancelled ordered in-clinic nursing procedure");
            case "CreateClinicLabOrderCommand":
                return (ClinicAuditCategories.Clinical, "clinical.lab_order.created", ClinicAuditSeverities.Routine, "LabOrder", "Ordered clinical diagnostic laboratory tests");
            case "CancelClinicLabOrderCommand":
                return (ClinicAuditCategories.Clinical, "clinical.lab_order.cancelled", ClinicAuditSeverities.Urgent, "LabOrder", "Cancelled clinical diagnostic laboratory order");
            case "GetClinicLabOrderSlipQuery":
                return (ClinicAuditCategories.Clinical, "clinical.lab_order.slip_generated", ClinicAuditSeverities.Routine, "LabOrder", "Generated clinical diagnostic laboratory requisition slip");
            case "AttachExternalLabResultCommand":
                return (ClinicAuditCategories.Clinical, "clinical.lab_result.attached", ClinicAuditSeverities.Routine, "LabOrder", "Attached external laboratory diagnostic report");
            case "AcknowledgePanicAlertCommand":
                return (ClinicAuditCategories.Clinical, "clinical.panic_alert.acknowledged", ClinicAuditSeverities.Urgent, "LabOrder", "Acknowledged critical panic lab value alert");
            case "ReviewLabResultCommand":
                return (ClinicAuditCategories.Clinical, "clinical.lab_result.reviewed", ClinicAuditSeverities.Routine, "LabResult", "Physician reviewed diagnostic laboratory results");
            case "GetLabResultFileQuery":
                return (ClinicAuditCategories.Clinical, "clinical.lab_result.file_downloaded", ClinicAuditSeverities.Routine, "LabResult", "Clinician downloaded or previewed encrypted laboratory result document");
            case "GetLabOrderReportFileQuery":
                return (ClinicAuditCategories.Clinical, "clinical.lab_order.report_downloaded", ClinicAuditSeverities.Routine, "LabOrder", "Clinician downloaded signed diagnostic laboratory PDF report");
            case "RecordExternalDispenseCommand":
                return (ClinicAuditCategories.Clinical, "clinical.prescription.external_dispensed", ClinicAuditSeverities.Routine, "PrescriptionItem", "Recorded external pharmacy dispensation");
            case "SubmitPublicRxDispenseCommand":
                return (ClinicAuditCategories.Clinical, "clinical.prescription.public_dispensed", ClinicAuditSeverities.Routine, "PrescriptionItem", "Public pharmacy verified and dispensed prescription");
            case "GetPrescriptionSlipQuery":
                return (ClinicAuditCategories.Clinical, "clinical.prescription.slip_generated", ClinicAuditSeverities.Routine, "ConsultationEncounter", "Generated clinical prescription slip");
            case "IssueMedicalCertificateCommand":
                return (ClinicAuditCategories.Clinical, "clinical.medical_certificate.issued", ClinicAuditSeverities.Routine, "MedicalCertificate", "Issued authenticated clinical medical certificate");
            case "IssueReferralLetterCommand":
                return (ClinicAuditCategories.Clinical, "clinical.referral_letter.issued", ClinicAuditSeverities.Routine, "ReferralLetter", "Issued clinical specialist referral letter");
            case "EmailConsultationDocumentsCommand":
                return (ClinicAuditCategories.Clinical, "clinical.consultation.documents_emailed", ClinicAuditSeverities.Routine, "ConsultationEncounter", "Queued signed consultation documents for patient email delivery");
            case "EmailDocumentCopyCommand":
                return (ClinicAuditCategories.Clinical, "clinical.document.copy_emailed", ClinicAuditSeverities.Routine, "ClinicalDocument", "Queued signed clinical document copy for patient email delivery");
            case "UploadRecordAttachmentCommand":
                return (ClinicAuditCategories.Clinical, "clinical.record_attachment.uploaded", ClinicAuditSeverities.Routine, "RecordAttachment", "Uploaded document/film to patient medical chart");
            case "UploadAndEncryptRecordAttachmentCommand":
                return (ClinicAuditCategories.Clinical, "clinical.record_attachment.encrypted_uploaded", ClinicAuditSeverities.Routine, "RecordAttachment", "Uploaded and encrypted sensitive chart document");
            case "VerifyRecordAttachmentCommand":
                return (ClinicAuditCategories.Clinical, "clinical.record_attachment.verified", ClinicAuditSeverities.Routine, "RecordAttachment", "Clinician verified authenticity of attached document");
            case "DownloadRecordAttachmentQuery":
                return (ClinicAuditCategories.Clinical, "clinical.record_attachment.downloaded", ClinicAuditSeverities.Routine, "RecordAttachment", "Clinician downloaded patient chart attachment");
            case "IntakePatientSharedFileCommand":
                return (ClinicAuditCategories.Clinical, "clinical.shared_file.ingested", ClinicAuditSeverities.Routine, "RecordAttachment", "Ingested shared document from patient portal");
            case "SaveHealthScreeningProgressCommand":
                return (ClinicAuditCategories.Clinical, "clinical.health_screening.saved", ClinicAuditSeverities.Routine, "HealthScreening", "Saved health screening station progress");
            case "CompleteHealthScreeningCommand":
                return (ClinicAuditCategories.Clinical, "clinical.health_screening.completed", ClinicAuditSeverities.Routine, "HealthScreening", "Completed and signed off clinical health screening");
            case "EscalateHealthScreeningCommand":
                return (ClinicAuditCategories.Clinical, "clinical.health_screening.escalated", ClinicAuditSeverities.Urgent, "HealthScreening", "Escalated health screening to physician consultation");
            case "ReviewClinicDispensingLogCommand":
                return (ClinicAuditCategories.Clinical, "clinical.dispensing_log.review", ClinicAuditSeverities.Routine, "ClinicDispensingLog", "Physician reviewed nurse-dispensed OTC medicine or medical supply");
            case "BatchReviewClinicDispensingLogsCommand":
                return (ClinicAuditCategories.Clinical, "clinical.dispensing_log.review_batch", ClinicAuditSeverities.Routine, "ClinicDispensingLog", "Physician batch-reviewed nurse-dispensed OTC items for visit");
            case "ResolveDispensingInterventionCommand":
                return (ClinicAuditCategories.Clinical, "clinical.dispensing_log.resolve_intervention", ClinicAuditSeverities.Routine, "ClinicDispensingLog", "Clinician resolved flagged OTC dispensing intervention follow-up");

            // Teleconsult & Recordings
            case "AdmitTeleconsultPatientCommand":
                return (ClinicAuditCategories.Clinical, "teleconsult.patient.admitted", ClinicAuditSeverities.Routine, "Appointment", "Admitted patient into teleconsultation call");
            case "JoinTeleconsultCallCommand":
                return (ClinicAuditCategories.Clinical, "teleconsult.session.started", ClinicAuditSeverities.Routine, "Appointment", "Clinician joined teleconsultation session");
            case "EndTeleconsultCallCommand":
                return (ClinicAuditCategories.Clinical, "teleconsult.session.ended", ClinicAuditSeverities.Routine, "Appointment", "Ended teleconsultation call session");
            case "CreateTeleconsultGuestInviteCommand":
                return (ClinicAuditCategories.Security, "teleconsult.guest_invite.created", ClinicAuditSeverities.Urgent, "Appointment", "Generated teleconsultation guest join invitation");
            case "UpdateTeleconsultPaymentPolicyCommand":
                return (ClinicAuditCategories.Billing, "teleconsult.payment_policy.updated", ClinicAuditSeverities.Urgent, "Appointment", "Updated teleconsultation payment gate policy");
            case "RequestRecordingConsentCommand":
                return (ClinicAuditCategories.Clinical, "teleconsult.recording.consent_requested", ClinicAuditSeverities.Routine, "TeleconsultRecordingSession", "Requested patient consent for teleconsultation recording");
            case "SubmitPatientConsentCommand":
                return (ClinicAuditCategories.Clinical, "teleconsult.recording.consent_submitted", ClinicAuditSeverities.Routine, "TeleconsultRecordingSession", "Recorded patient teleconsultation recording consent decision");
            case "RevokeRecordingConsentCommand":
                return (ClinicAuditCategories.Clinical, "teleconsult.recording.consent_revoked", ClinicAuditSeverities.Urgent, "TeleconsultRecordingSession", "Revoked teleconsultation recording consent");
            case "UploadRecordingSegmentCommand":
                return (ClinicAuditCategories.Clinical, "teleconsult.recording.segment_uploaded", ClinicAuditSeverities.Routine, "TeleconsultRecordingSession", "Uploaded encrypted teleconsultation recording segment");
            case "FinalizeRecordingSessionCommand":
                return (ClinicAuditCategories.Clinical, "teleconsult.recording.finalized", ClinicAuditSeverities.Routine, "TeleconsultRecordingSession", "Finalized teleconsultation recording session");
            case "PlaceLegalHoldCommand":
                return (ClinicAuditCategories.Security, "teleconsult.recording.legal_hold_placed", ClinicAuditSeverities.Emergency, "TeleconsultRecordingSession", "Placed legal hold on teleconsultation recording session");
            case "ReleaseLegalHoldCommand":
                return (ClinicAuditCategories.Security, "teleconsult.recording.legal_hold_released", ClinicAuditSeverities.Emergency, "TeleconsultRecordingSession", "Released legal hold on teleconsultation recording session");
            case "CreatePlaybackTicketCommand":
                return (ClinicAuditCategories.Security, "teleconsult.recording.playback.ticket_issued", ClinicAuditSeverities.Urgent, "TeleconsultRecordingSession", "Issued time-limited teleconsultation recording playback ticket");

            // Billing & Reports
            case "CreateInvoiceCommand":
                return (ClinicAuditCategories.Billing, "billing.invoice.created", ClinicAuditSeverities.Routine, "Invoice", "Generated billing invoice with line items and discounts");
            case "UpdateInvoiceCommand":
                return (ClinicAuditCategories.Billing, "billing.invoice.updated", ClinicAuditSeverities.Routine, "Invoice", "Updated billing invoice line items or discounts");
            case "RecordPaymentCommand":
                return (ClinicAuditCategories.Billing, "billing.payment.received", ClinicAuditSeverities.Routine, "Invoice", "Collected payment and issued official receipt number");
            case "VoidInvoiceCommand":
                return (ClinicAuditCategories.Billing, "billing.invoice.voided", ClinicAuditSeverities.Emergency, "Invoice", "Cashier voided official billing invoice with mandatory reason");
            case "RefundPaymentCommand":
                return (ClinicAuditCategories.Billing, "billing.payment.refunded", ClinicAuditSeverities.Urgent, "PaymentRecord", "Processed payment refund");
            case "GetDailyEodReportQuery":
                return (ClinicAuditCategories.Billing, "reports.daily_eod.exported", ClinicAuditSeverities.Routine, "ClinicReport", "Generated daily end-of-day financial report");
            case "GetMorbidityReportQuery":
                return (ClinicAuditCategories.Clinical, "reports.morbidity.exported", ClinicAuditSeverities.Routine, "ClinicReport", "Generated clinical morbidity report");
            case "GetTaxDiscountAuditReportQuery":
                return (ClinicAuditCategories.Billing, "reports.tax_discount.exported", ClinicAuditSeverities.Routine, "ClinicReport", "Generated tax and statutory discount audit report");
            case "GetDoctorSharesReportQuery":
                return (ClinicAuditCategories.Billing, "reports.doctor_shares.exported", ClinicAuditSeverities.Routine, "ClinicReport", "Generated doctor professional fee shares report");
            case "GetClinicAnalyticsQuery":
                return (ClinicAuditCategories.Operations, "reports.analytics.exported", ClinicAuditSeverities.Routine, "ClinicReport", "Generated clinic operational analytics report");
            case "GetClinicCensusReportQuery":
                return (ClinicAuditCategories.Clinical, "reports.census.exported", ClinicAuditSeverities.Routine, "ClinicReport", "Generated patient clinical census report");

            // PhilHealth
            case "CreateYakapSubmissionCommand":
                return (ClinicAuditCategories.PhilHealth, "philhealth.submission.created", ClinicAuditSeverities.Routine, "YakapSubmission", "Created PhilHealth Yakap 2.0 direct API submission");
            case "SubmitYakapSubmissionCommand":
                return (ClinicAuditCategories.PhilHealth, "philhealth.submission.submitted", ClinicAuditSeverities.Routine, "YakapSubmission", "Transmitted PhilHealth Yakap 2.0 encrypted JSON payload");
            case "CancelYakapSubmissionCommand":
                return (ClinicAuditCategories.PhilHealth, "philhealth.submission.cancelled", ClinicAuditSeverities.Emergency, "YakapSubmission", "Cancelled PhilHealth Yakap 2.0 submission");
            case "UpsertPatientPhilHealthMembershipCommand":
                return (ClinicAuditCategories.PhilHealth, "philhealth.membership.upserted", ClinicAuditSeverities.Routine, "PatientPhilHealthMembership", "Updated patient PhilHealth membership and sponsor details");
            case "ValidatePatientYakapStandingCommand":
                return (ClinicAuditCategories.PhilHealth, "yakap.standing.validated", ClinicAuditSeverities.Routine, "PhilHealthMember", "Checked patient PhilHealth YAKAP standing");
            case "StartPatientPcuSessionCommand":
            case "VerifyPatientPcuSessionCommand":
            case "ValidatePatientOtpCommand":
            case "RecordValidIdVerificationCommand":
                return (ClinicAuditCategories.PhilHealth, "yakap.identity.verified", ClinicAuditSeverities.Routine, "PatientIdentityVerification", "Confirmed patient identity for PhilHealth YAKAP");
            case "SubmitPatientYakapSelectionCommand":
                return (ClinicAuditCategories.PhilHealth, "yakap.selection.submitted", ClinicAuditSeverities.Routine, "PatientYakapEnlistment", "Assigned patient to clinic in PhilHealth YAKAP");
            case "SubmitHealthScreeningYakapFpeCommand":
                return (ClinicAuditCategories.PhilHealth, "yakap.fpe.uploaded", ClinicAuditSeverities.Routine, "YakapSubmission", "Submitted health screening to PhilHealth YAKAP");
            case "PollYakapSubmissionStatusCommand":
            case "RetryYakapSubmissionCommand":
                return (ClinicAuditCategories.PhilHealth, "yakap.submission.polled", ClinicAuditSeverities.Routine, "YakapSubmission", "Checked or retried PhilHealth YAKAP submission");
            case "SyncYakapMasterlistCommand":
                return (ClinicAuditCategories.PhilHealth, "yakap.masterlist.synced", ClinicAuditSeverities.Routine, "PhilHealthMasterlist", "Synchronized clinic PhilHealth YAKAP roster");
            case "GetYakapAvailmentSlipQuery":
                return (ClinicAuditCategories.PhilHealth, "yakap.availment_slip.generated", ClinicAuditSeverities.Routine, "PhilHealthAvailmentSlip", "Generated PhilHealth YAKAP confirmation slip");
            case "VerifyPhilHealthPinQuery":
                return (ClinicAuditCategories.PhilHealth, "yakap.pin.verified", ClinicAuditSeverities.Routine, "PhilHealthMember", "Verified PhilHealth PIN sequence and registry membership");
            case "OverridePhilHealthSettingsCommand":
                return (ClinicAuditCategories.PhilHealth, "philhealth.settings.overridden", ClinicAuditSeverities.Urgent, "FacilitySettings", "Overrode branch-level PhilHealth accreditation settings");
            case "RevertPhilHealthToBranchCommand":
                return (ClinicAuditCategories.PhilHealth, "philhealth.settings.reverted_to_branch", ClinicAuditSeverities.Urgent, "FacilitySettings", "Reverted facility PhilHealth settings to branch defaults");

            // Auditing the Auditor
            case "GetAuditLogsQuery":
                return (ClinicAuditCategories.Audit, "audit.log.viewed", ClinicAuditSeverities.Routine, "AuditEntry", "Administrator queried clinic forensic audit trail");
            case "GetAuditLogDetailQuery":
                return (ClinicAuditCategories.Audit, "audit.log.viewed", ClinicAuditSeverities.Routine, "AuditEntry", "Administrator viewed single audit log entry detail");
            case "ExportAuditLogsQuery":
                return (ClinicAuditCategories.Audit, "audit.log.exported", ClinicAuditSeverities.Urgent, "AuditEntry", "Administrator exported forensic audit trail archive");
            case "VerifyAuditChainIntegrityQuery":
                return (ClinicAuditCategories.Audit, "audit.integrity.verified", ClinicAuditSeverities.Urgent, "AuditEntry", "Administrator verified forensic audit log hash-chain integrity");

            default:
                return null;
        }
    }

    private static Func<object, string>? CreateSeverityResolver(Type type, string name, string defaultSeverity)
    {
        if (name is not ("ReviewClinicDispensingLogCommand" or "BatchReviewClinicDispensingLogsCommand"))
        {
            return null;
        }

        var flagProp = type.GetProperty("InterventionFlagged", BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
        if (flagProp == null || flagProp.PropertyType != typeof(bool))
        {
            return null;
        }

        var param = Expression.Parameter(typeof(object), "obj");
        var castParam = Expression.Convert(param, type);
        var flagAccess = Expression.Property(castParam, flagProp);
        var body = Expression.Condition(
            flagAccess,
            Expression.Constant(ClinicAuditSeverities.Urgent),
            Expression.Constant(defaultSeverity));

        return Expression.Lambda<Func<object, string>>(body, param).Compile();
    }

    private static Func<object, string?> CreatePropertyGetter(Type type, params string[] propertyNames)
    {
        foreach (var name in propertyNames)
        {
            var prop = type.GetProperty(name, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
            if (prop != null)
            {
                if (typeof(IEnumerable<Guid>).IsAssignableFrom(prop.PropertyType))
                {
                    return req =>
                    {
                        if (prop.GetValue(req) is not IEnumerable<Guid> ids)
                            return null;
                        var list = ids.Where(id => id != Guid.Empty).Distinct().ToList();
                        if (list.Count == 0)
                            return null;
                        return list.Count == 1
                            ? list[0].ToString()
                            : $"{list[0]} (+{list.Count - 1} more)";
                    };
                }

                var param = Expression.Parameter(typeof(object), "obj");
                var castParam = Expression.Convert(param, type);
                var propAccess = Expression.Property(castParam, prop);

                Expression body;
                if (prop.PropertyType == typeof(string))
                {
                    body = propAccess;
                }
                else if (prop.PropertyType == typeof(Guid))
                {
                    var toStringMethod = typeof(object).GetMethod("ToString", Type.EmptyTypes)!;
                    body = Expression.Call(Expression.Convert(propAccess, typeof(object)), toStringMethod);
                }
                else if (prop.PropertyType == typeof(Guid?))
                {
                    var hasValueProp = Expression.Property(propAccess, "HasValue");
                    var valueProp = Expression.Property(propAccess, "Value");
                    var toStringMethod = typeof(object).GetMethod("ToString", Type.EmptyTypes)!;
                    var callToString = Expression.Call(Expression.Convert(valueProp, typeof(object)), toStringMethod);
                    body = Expression.Condition(hasValueProp, callToString, Expression.Constant(null, typeof(string)));
                }
                else
                {
                    var toStringMethod = typeof(object).GetMethod("ToString", Type.EmptyTypes)!;
                    body = Expression.Condition(
                        Expression.Equal(Expression.Convert(propAccess, typeof(object)), Expression.Constant(null, typeof(object))),
                        Expression.Constant(null, typeof(string)),
                        Expression.Call(Expression.Convert(propAccess, typeof(object)), toStringMethod));
                }

                return Expression.Lambda<Func<object, string?>>(body, param).Compile();
            }
        }

        return _ => null;
    }

    private static Func<object, string?> CreateStringPropertyGetter(Type type, params string[] propertyNames)
    {
        foreach (var name in propertyNames)
        {
            var prop = type.GetProperty(name, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
            if (prop != null && prop.PropertyType == typeof(string))
            {
                var param = Expression.Parameter(typeof(object), "obj");
                var castParam = Expression.Convert(param, type);
                var propAccess = Expression.Property(castParam, prop);
                return Expression.Lambda<Func<object, string?>>(propAccess, param).Compile();
            }
        }

        return _ => null;
    }

    private static Func<object, Guid?> CreateGuidPropertyGetter(Type type, params string[] propertyNames)
    {
        foreach (var name in propertyNames)
        {
            var prop = type.GetProperty(name, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
            if (prop != null)
            {
                if (prop.PropertyType == typeof(Guid))
                {
                    var param = Expression.Parameter(typeof(object), "obj");
                    var castParam = Expression.Convert(param, type);
                    var propAccess = Expression.Property(castParam, prop);
                    var body = Expression.Convert(propAccess, typeof(Guid?));
                    return Expression.Lambda<Func<object, Guid?>>(body, param).Compile();
                }

                if (prop.PropertyType == typeof(Guid?))
                {
                    var param = Expression.Parameter(typeof(object), "obj");
                    var castParam = Expression.Convert(param, type);
                    var propAccess = Expression.Property(castParam, prop);
                    return Expression.Lambda<Func<object, Guid?>>(propAccess, param).Compile();
                }

                if (prop.PropertyType == typeof(string))
                {
                    return req =>
                    {
                        var str = prop.GetValue(req) as string;
                        return Guid.TryParse(str, out var g) ? g : null;
                    };
                }
            }
        }

        return _ => null;
    }

    public static string? ExtractResponseId(object? response)
    {
        if (response == null) return null;
        if (response is Guid g && g != Guid.Empty) return g.ToString();

        var type = response.GetType();
        if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(ClinicEz.Shared.Common.ApiResponse<>))
        {
            var dataProp = type.GetProperty("Data");
            var dataVal = dataProp?.GetValue(response);
            if (dataVal == null) return null;
            if (dataVal is Guid dg && dg != Guid.Empty) return dg.ToString();

            var idProp = dataVal.GetType().GetProperty("Id", BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
            var idVal = idProp?.GetValue(dataVal);
            if (idVal != null) return idVal.ToString();
        }

        var directIdProp = type.GetProperty("Id", BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
        if (directIdProp != null)
        {
            var idVal = directIdProp.GetValue(response);
            if (idVal != null) return idVal.ToString();
        }

        return null;
    }

    public static Guid? ExtractResponsePatientId(object? response)
    {
        var payload = UnwrapResponsePayload(response);
        if (payload == null) return null;

        if (payload is System.Collections.IEnumerable enumerable && payload is not string)
        {
            Guid? sharedPatientId = null;
            foreach (var item in enumerable)
            {
                var itemPatientId = ReadGuidProperty(item, "PatientId");
                if (!itemPatientId.HasValue || itemPatientId.Value == Guid.Empty)
                {
                    continue;
                }

                if (!sharedPatientId.HasValue)
                {
                    sharedPatientId = itemPatientId.Value;
                }
                else if (sharedPatientId.Value != itemPatientId.Value)
                {
                    return null;
                }
            }

            return sharedPatientId;
        }

        return ReadGuidProperty(payload, "PatientId")
            ?? ReadGuidProperty(payload, "MatchedPatientId");
    }

    public static string? ExtractResponsePatientName(object? response)
    {
        var payload = UnwrapResponsePayload(response);
        if (payload == null) return null;

        if (payload is System.Collections.IEnumerable enumerable && payload is not string)
        {
            string? sharedPatientName = null;
            var distinctCount = 0;
            var seenNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (var item in enumerable)
            {
                var itemPatientName = ReadStringProperty(item, "PatientName");
                if (string.IsNullOrWhiteSpace(itemPatientName))
                {
                    continue;
                }

                var trimmed = itemPatientName.Trim();
                if (seenNames.Add(trimmed))
                {
                    distinctCount++;
                    sharedPatientName ??= trimmed;
                }
            }

            return distinctCount == 1 ? sharedPatientName : null;
        }

        var directName = ReadStringProperty(payload, "PatientName");
        return string.IsNullOrWhiteSpace(directName) ? null : directName.Trim();
    }

    private static object? UnwrapResponsePayload(object? response)
    {
        if (response == null) return null;

        var type = response.GetType();
        if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(ClinicEz.Shared.Common.ApiResponse<>))
        {
            return type.GetProperty("Data")?.GetValue(response);
        }

        return response;
    }

    private static Guid? ReadGuidProperty(object? obj, string propertyName)
    {
        if (obj == null) return null;
        var prop = obj.GetType().GetProperty(propertyName, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
        if (prop == null) return null;

        var val = prop.GetValue(obj);
        return val switch
        {
            Guid g when g != Guid.Empty => g,
            string s when Guid.TryParse(s, out var parsed) && parsed != Guid.Empty => parsed,
            _ => null
        };
    }

    private static string? ReadStringProperty(object? obj, string propertyName)
    {
        if (obj == null) return null;
        var prop = obj.GetType().GetProperty(propertyName, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
        if (prop == null || prop.PropertyType != typeof(string)) return null;

        return prop.GetValue(obj) as string;
    }
}
