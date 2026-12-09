namespace ClinicEz.Shared.Interop;

/// <summary>
/// Catalog of envelope <c>Type</c> strings. One constant per message; the payload record that
/// belongs to each type is documented next to it. New types are added here and nowhere else.
/// </summary>
public static class InteropTypes
{
    // Provisioning / control plane (portal-api <-> facilities)
    /// <summary>Portal -> facility. Payload: <c>FacilityCreatedEvent</c> (license token, limits, console url).</summary>
    public const string FacilityLicenseIssued = "facility.license.issued";
    /// <summary>Facility -> portal. Payload: <c>FacilityProvisionedEvent</c>.</summary>
    public const string FacilityProvisioned = "facility.provisioned";
    /// <summary>Portal -> patient-api. Payload: <c>FacilityCreatedEvent</c> (clinic catalogue for patients).</summary>
    public const string FacilityDirectoryUpdated = "facility.directory.updated";
    /// <summary>Portal -> facility. Payload: <c>WorkspaceProfileUpdatedEvent</c>.</summary>
    public const string WorkspaceProfileUpdated = "workspace.profile.updated";
    /// <summary>Portal -> facility. Payload: <c>EntitlementsChangedEvent</c> (re-minted license).</summary>
    public const string EntitlementsChanged = "entitlements.changed";
    /// <summary>Facility -> portal. Payload: <c>FacilityHeartbeatPayload</c> (liveness, app version, license expiry). Only accepted from the facility it describes.</summary>
    public const string FacilityHeartbeat = "facility.heartbeat";

    // Portal projections (clinic/lab -> portal-api)
    /// <summary>Clinic -> portal. Payload: <c>FacilityJoinSettingsUpdatedPayload</c> (join link settings, operating hours, address).</summary>
    public const string FacilityJoinSettingsUpdated = "facility.join-settings.updated";
    /// <summary>Clinic or Laboratory -> portal. Payload: <c>DocumentAttestationPublishedPayload</c> (zero-PHI cryptographic attestation for public verification).</summary>
    public const string DocumentAttestationPublished = "document.attestation.published";
    /// <summary>Clinic -> portal. Payload: <c>QueueBoardUpdatedPayload</c> (zero-PHI public waiting-area TV queue snapshot).</summary>
    public const string QueueBoardUpdated = "facility.queue-board.updated";

    // Directory & practitioner verification (clinic <-> portal <-> patient-api)
    /// <summary>Clinic -> portal. Payload: <c>FacilityVerificationRequestedPayload</c>.</summary>
    public const string FacilityVerificationRequested = "facility.verification.requested";
    /// <summary>Clinic -> portal. Payload: <c>FacilityVerificationWithdrawnPayload</c>.</summary>
    public const string FacilityVerificationWithdrawn = "facility.verification.withdrawn";
    /// <summary>Portal -> clinic. Payload: <c>FacilityVerificationRejectedPayload</c>.</summary>
    public const string FacilityVerificationRejected = "facility.verification.rejected";
    /// <summary>Clinic -> portal. Payload: <c>PractitionerVerificationRequestedPayload</c>.</summary>
    public const string PractitionerVerificationRequested = "practitioner.verification.requested";
    /// <summary>Portal -> clinic / patient-api. Payload: <c>PractitionerIdentityUpdatedPayload</c>.</summary>
    public const string PractitionerIdentityUpdated = "practitioner.identity.updated";
    /// <summary>Portal -> clinic / patient-api. Payload: <c>PractitionerVerificationRevokedPayload</c>.</summary>
    public const string PractitionerVerificationRevoked = "practitioner.verification.revoked";
    /// <summary>Portal -> clinic. Payload: <c>VerificationEvidenceRequestedPayload</c>. Reply type: <see cref="VerificationEvidenceResponded"/>.</summary>
    public const string VerificationEvidenceRequested = "verification.evidence.requested";
    /// <summary>Clinic -> portal. Payload: <c>VerificationEvidenceRespondedPayload</c>.</summary>
    public const string VerificationEvidenceResponded = "verification.evidence.responded";
    /// <summary>Clinic -> portal. Payload: <c>FacilityVerificationUpdateRequestedPayload</c>. Reply type: <see cref="FacilityVerificationUpdateResponded"/>.</summary>
    public const string FacilityVerificationUpdateRequested = "facility.verification.update.requested";
    /// <summary>Portal -> clinic. Payload: <c>VerificationUpdateRespondedPayload</c>.</summary>
    public const string FacilityVerificationUpdateResponded = "facility.verification.update.responded";
    /// <summary>Clinic -> portal. Payload: <c>PractitionerVerificationUpdateRequestedPayload</c>. Reply type: <see cref="PractitionerVerificationUpdateResponded"/>.</summary>
    public const string PractitionerVerificationUpdateRequested = "practitioner.verification.update.requested";
    /// <summary>Portal -> clinic. Payload: <c>VerificationUpdateRespondedPayload</c>.</summary>
    public const string PractitionerVerificationUpdateResponded = "practitioner.verification.update.responded";

    // Hub directory feed (portal -> hub). Handled by the hub itself.
    public const string DirectoryCellUpserted = "directory.cell.upserted";
    public const string DirectoryFacilityUpserted = "directory.facility.upserted";
    public const string DirectoryLinkUpserted = "directory.link.upserted";

    // Patient <-> clinic
    /// <summary>Patient-api -> clinic. Payload: <c>AppointmentBookedEvent</c> (scope-filtered).</summary>
    public const string PatientAppointmentBooked = "patient.appointment.booked";
    /// <summary>Patient-api -> clinic. Payload: <c>AppointmentCancelledEvent</c> (patient-initiated cancellation).</summary>
    public const string PatientAppointmentCancelled = "patient.appointment.cancelled";
    /// <summary>Clinic -> patient-api. Payload: <c>ClinicAppointmentUpdatedEvent</c>.</summary>
    public const string ClinicAppointmentUpdated = "clinic.appointment.updated";
    /// <summary>Clinic -> patient-api. Payload: <c>ClinicRecordVerifiedEvent</c>.</summary>
    public const string ClinicRecordVerified = "clinic.record.verified";
    /// <summary>Patient-api -> clinic. A patient-shared attachment (blob reference).</summary>
    public const string PatientRecordShared = "patient.record.shared";
    /// <summary>Clinic -> patient-api. Redeem a patient share token. Reply type: <see cref="PatientShareSnapshot"/> (payload <c>PatientShareSnapshotPayload</c>).</summary>
    public const string PatientShareRedeem = "patient.share.redeem";
    public const string PatientShareSnapshot = "patient.share.snapshot";
    /// <summary>Any issuing facility -> patient-api. Rx, lab request, lab result, medical certificate.</summary>
    public const string PatientDocumentIssued = "patient.document.issued";
    /// <summary>Clinic -> patient-api. Payload: <c>ClinicalImmunizationAdministeredEvent</c>.</summary>
    public const string ClinicalImmunizationAdministered = "clinical.immunization.administered";
    /// <summary>Portal -> clinic. Payload: <c>PatientJoinRequestedPayload</c> (public join link registration request with document quarantine).</summary>
    public const string PatientJoinRequested = "patient.join.requested";
    /// <summary>Portal -> clinic. Queries assigned PatientCode and QueueNumber by join TrackingId. Reply type: <see cref="PatientJoinStatusResponded"/>.</summary>
    public const string PatientJoinStatusRequested = "patient.join.status.requested";
    /// <summary>Clinic -> portal. Zero-PHI assignment status for a join request. Payload: <c>PatientJoinStatusRespondedPayload</c>.</summary>
    public const string PatientJoinStatusResponded = "patient.join.status.responded";
    /// <summary>Patient-api -> clinic. Payload: <c>PatientClaimReconciledPayload</c> (binds claimed CloudPatientId/ClinicEzId to a clinic's join request patient record).</summary>
    public const string PatientClaimReconciled = "patient.claim.reconciled";
    /// <summary>Patient-api -> clinic. Payload: <c>PatientLinkRequestedPayload</c> (staff-verified patient-to-clinic chart linkage request).</summary>
    public const string PatientLinkRequested = "patient.link.requested";
    /// <summary>Clinic -> patient-api. Payload: <c>ClinicLinkResolvedPayload</c> (staff approval or rejection of a chart linkage request).</summary>
    public const string ClinicLinkResolved = "clinic.link.resolved";
    /// <summary>Clinic -> patient-api. Payload: <c>ClinicPatientCloudUnlinkedPayload</c> (clinic staff unlinked a mobile account from a clinic chart).</summary>
    public const string ClinicPatientCloudUnlinked = "clinic.patient.cloud-unlinked";
    /// <summary>Clinic -> patient-api. Payload: <c>PatientQueueAlertPayload</c> (ticket issued, called, approaching, cancelled, no-show, or on-hold queue alert).</summary>
    public const string PatientQueueAlert = "patient.queue.alert";
    /// <summary>Clinic -> patient-api. Payload: <c>PatientAppointmentAlertPayload</c> (appointment lifecycle and reminder push alert).</summary>
    public const string PatientAppointmentAlert = "patient.appointment.alert";
    /// <summary>Patient-api -> clinic. Queries live clinic capabilities, active services, doctor duty status, and open slots. Reply type: <see cref="ClinicBookingCapabilitiesResponded"/>.</summary>
    public const string ClinicBookingCapabilitiesRequested = "clinic.booking.capabilities.requested";
    /// <summary>Clinic -> patient-api. Returns live clinic capabilities, teleconsult support, and available slots. Payload: <c>ClinicBookingCapabilitiesRespondedPayload</c>.</summary>
    public const string ClinicBookingCapabilitiesResponded = "clinic.booking.capabilities.responded";
    /// <summary>Patient-api -> clinic. Validates an appointment booking/reschedule against live clinic rules, teleconsult entitlement, and slot availability. Reply type: <see cref="ClinicBookingValidationResponded"/>.</summary>
    public const string ClinicBookingValidationRequested = "clinic.booking.validation.requested";
    /// <summary>Clinic -> patient-api. Returns live booking validation result. Payload: <c>ClinicBookingValidationRespondedPayload</c>.</summary>
    public const string ClinicBookingValidationResponded = "clinic.booking.validation.responded";

    // Laboratory
    public const string LabOrderIssued = "lab.order.issued";
    public const string LabOrderStatusChanged = "lab.order.status.changed";
    public const string LabResultFinalized = "lab.result.finalized";
    public const string LabResultPanic = "lab.result.panic";
    public const string LabResultExternalSubmitted = "lab.result.external.submitted";
    public const string LabResultReviewed = "lab.result.reviewed";

    // Pharmacy
    public const string RxIssued = "rx.issued";
    public const string RxStatusChanged = "rx.status.changed";
    public const string RxDispensed = "rx.dispensed";
    /// <summary>Patient or Portal -> clinic. Payload: <c>ExternalPrescriptionDispensedEvent</c> (community pharmacy external dispensation with optional receipt).</summary>
    public const string RxExternalDispensed = "rx.external.dispensed";
    /// <summary>Clinic -> pharmacy. Payload: <c>PharmacyOtcDispensedPayload</c>. Decrements retail/OTC medication and supply lots via FEFO.</summary>
    public const string PharmacyOtcDispensed = "pharmacy.otc.dispensed";

    // Platform services (request/reply through the hub; replace direct service-to-service HTTP)
    /// <summary>Clinic -> pharmacy. Payload: <c>GamotLookupRequestedPayload</c>. Reply type: <see cref="GamotLookupResponded"/>.</summary>
    public const string GamotLookupRequested = "gamot.lookup.requested";
    /// <summary>Pharmacy -> clinic. Payload: <c>GamotLookupRespondedPayload</c>.</summary>
    public const string GamotLookupResponded = "gamot.lookup.responded";
    /// <summary>Facility -> PhilHealth proxy (<c>Party.PhilHealth</c>). Payload: <c>PhilHealthRequestPayload</c>. Reply type: <see cref="PhilHealthResponse"/>.</summary>
    public const string PhilHealthRequest = "philhealth.request";
    /// <summary>PhilHealth proxy -> requesting facility. Payload: <c>PhilHealthResponsePayload</c>.</summary>
    public const string PhilHealthResponse = "philhealth.response";
    /// <summary>PhilHealth proxy -> portal. Payload: <c>PhilHealthConfigRequestedPayload</c>. Reply type: <see cref="PhilHealthConfigResponded"/>.</summary>
    public const string PhilHealthConfigRequested = "philhealth.config.requested";
    /// <summary>Portal -> PhilHealth proxy. Payload: <c>PhilHealthConfigRespondedPayload</c> (carries credentials; addressed to the proxy only).</summary>
    public const string PhilHealthConfigResponded = "philhealth.config.responded";
    /// <summary>PhilHealth proxy -> portal. Payload: <c>PhilHealthConfigPayload</c>. Reply type: <see cref="PhilHealthConfigUpsertResponded"/>.</summary>
    public const string PhilHealthConfigUpsertRequested = "philhealth.config.upsert.requested";
    /// <summary>Portal -> PhilHealth proxy. Payload: <c>PhilHealthConfigUpsertRespondedPayload</c>.</summary>
    public const string PhilHealthConfigUpsertResponded = "philhealth.config.upsert.responded";

    // Billing (per-cell cashiering)
    public const string BillingInvoiceRequested = "billing.invoice.requested";
    public const string BillingPaymentConfirmed = "billing.payment.confirmed";
    public const string BillingInvoicePaid = "billing.invoice.paid";
    /// <summary>Billing -> requesting facility and portal. Payload: <c>BillingInvoiceVoidedPayload</c> (void of an unpaid invoice, or refund of a paid one).</summary>
    public const string BillingInvoiceVoided = "billing.invoice.voided";

    // Notifications (any facility -> portal mail, and portal -> facility delivery status callback)
    public const string NotificationEmailRequested = "notification.email.requested";
    /// <summary>Portal -> requesting facility. Payload: <c>NotificationEmailStatusPayload</c> (async delivery result: Sent or Failed).</summary>
    public const string NotificationEmailStatus = "notification.email.status";

    // PhilHealth YAKAP 2.0 Submissions (Portal <-> Clinic request/reply through the hub)
    /// <summary>Portal -> clinic. Payload: <c>YakapSubmissionRequestedPayload</c>. Reply type: <see cref="YakapSubmissionResponded"/>.</summary>
    public const string YakapSubmissionRequested = "yakap.submission.requested";
    /// <summary>Clinic -> portal. Payload: <c>YakapSubmissionRespondedPayload</c>.</summary>
    public const string YakapSubmissionResponded = "yakap.submission.responded";

    // Patient Identity Directory (Portal <-> Patient-api request/reply through the hub — non-clinical metadata only)
    /// <summary>Portal -> patient-api. Payload: <c>PatientIdentityDirectoryRequestedPayload</c>. Reply type: <see cref="PatientIdentityDirectoryResponded"/>.</summary>
    public const string PatientIdentityDirectoryRequested = "patient.identity.directory.requested";
    /// <summary>Patient-api -> portal. Payload: <c>PatientIdentityDirectoryRespondedPayload</c>.</summary>
    public const string PatientIdentityDirectoryResponded = "patient.identity.directory.responded";
    /// <summary>Portal -> patient-api. Payload: <c>PatientIdentityReconcileRequestedPayload</c>. Reply type: <see cref="PatientIdentityReconcileResponded"/>.</summary>
    public const string PatientIdentityReconcileRequested = "patient.identity.reconcile.requested";
    /// <summary>Patient-api -> portal. Payload: <c>PatientIdentityReconcileRespondedPayload</c>.</summary>
    public const string PatientIdentityReconcileResponded = "patient.identity.reconcile.responded";

    // Communications (comms-api <-> facilities / patient-api / portal-api)
    /// <summary>Facility service -> comms. Payload: <c>CommsEligibilityGrantedPayload</c>.</summary>
    public const string CommsEligibilityGranted = "comms.eligibility.granted";
    /// <summary>Facility service -> comms. Payload: <c>CommsEligibilityRevokedPayload</c>.</summary>
    public const string CommsEligibilityRevoked = "comms.eligibility.revoked";
    /// <summary>Comms -> patient-api. Payload: <c>CommsEligibilitySyncedPayload</c>.</summary>
    public const string CommsEligibilitySynced = "comms.eligibility.synced";
    /// <summary>Patient-api -> comms. Payload: <c>CommsRequestSubmitPayload</c>.</summary>
    public const string CommsRequestSubmit = "comms.request.submit";
    /// <summary>Patient-api or cell replica -> home comms. Payload: <c>CommsMessageSubmitPayload</c>.</summary>
    public const string CommsMessageSubmit = "comms.message.submit";
    /// <summary>Home comms -> replicas. Payload: <c>CommsMessageReplicatePayload</c>.</summary>
    public const string CommsMessageReplicate = "comms.message.replicate";
    /// <summary>Recipient -> sender. Payload: <c>CommsMessageReceivedPayload</c>.</summary>
    public const string CommsMessageReceived = "comms.message.received";
    /// <summary>Patient-api -> comms. Payload: <c>CommsMessageAcknowledgedPayload</c>.</summary>
    public const string CommsMessageAcknowledged = "comms.message.acknowledged";
    /// <summary>Home comms -> replicas. Payload: <c>CommsThreadStateChangedPayload</c>.</summary>
    public const string CommsThreadStateChanged = "comms.thread.state.changed";
    /// <summary>Comms <-> patient-api / guest relay. Payload: <c>CommsCallStateChangedPayload</c>.</summary>
    public const string CommsCallStateChanged = "comms.call.state.changed";
    /// <summary>Patient-api -> clinic. Requests a fresh patient LiveKit join token when the cached token is expired or near expiry. Payload: <c>CommsCallTokenRefreshRequestedPayload</c>. Reply type: <see cref="CommsCallTokenRefreshResponded"/>.</summary>
    public const string CommsCallTokenRefreshRequested = "comms.call.token.refresh.requested";
    /// <summary>Clinic -> patient-api. Returns a refreshed patient LiveKit join token or reports that the call has ended. Payload: <c>CommsCallTokenRefreshRespondedPayload</c>.</summary>
    public const string CommsCallTokenRefreshResponded = "comms.call.token.refresh.responded";
    /// <summary>Patient-api -> comms. Payload: <c>CommsCallEventPayload</c>.</summary>
    public const string CommsCallEvent = "comms.call.event";
    /// <summary>Clinic -> comms. Payload: <c>CommsCallPaymentClearedPayload</c>.</summary>
    public const string CommsCallPaymentCleared = "comms.call.payment.cleared";
    /// <summary>Comms -> clinic. Payload: <c>CommsRecordingConsentLoggedPayload</c>.</summary>
    public const string CommsRecordingConsentLogged = "comms.recording.consent.logged";
    /// <summary>Comms -> facility. Payload: <c>CommsConversationArchivedPayload</c>.</summary>
    public const string CommsConversationArchived = "comms.conversation.archived";
    /// <summary>Comms -> facility. Auto-archival of closed patient conversation transcript. Payload: <c>CommsTranscriptArchivedPayload</c>.</summary>
    public const string CommsTranscriptArchived = "comms.transcript.archived";
    /// <summary>Comms -> clinic. Explicit clinician filing of attachment into EMR chart. Payload: <c>CommsAttachmentFiledPayload</c>.</summary>
    public const string CommsAttachmentFiled = "comms.attachment.filed";
    /// <summary>Patient-api <-> comms. Chunked attachment byte transfer. Payload: <c>CommsAttachmentChunkPayload</c>.</summary>
    public const string CommsAttachmentChunk = "comms.attachment.chunk";
    /// <summary>Portal -> comms. Payload: <c>GuestCallJoinRequestedPayload</c>.</summary>
    public const string GuestCallJoinRequested = "comms.guest.call.join.requested";
    /// <summary>Clinic -> portal. Payload: <c>GuestTeleconsultInviteIssuedPayload</c>.</summary>
    public const string GuestTeleconsultInviteIssued = "portal.teleconsult.guest_invite_issued";
    /// <summary>Facility -> portal. Payload: <c>GuestTeleconsultInviteRevokedPayload</c>.</summary>
    public const string GuestTeleconsultInviteRevoked = "portal.teleconsult.guest_invite_revoked";

    // Media broker (cloud platform service: room tokens & metering)
    /// <summary>Comms -> Media. Payload: <c>MediaRoomRequestedPayload</c>. Reply type: <see cref="MediaRoomResponded"/>.</summary>
    public const string MediaRoomRequested = "media.room.requested";
    /// <summary>Media -> comms. Payload: <c>MediaRoomRespondedPayload</c>.</summary>
    public const string MediaRoomResponded = "media.room.responded";
    /// <summary>Facility -> Media. Payload: <c>MediaRoomEndedPayload</c>.</summary>
    public const string MediaRoomEnded = "media.room.ended";
    /// <summary>Portal -> Media. Payload: <c>MediaEntitlementUpdatedPayload</c>.</summary>
    public const string MediaEntitlementUpdated = "media.entitlement.updated";
    /// <summary>Media -> Portal. Payload: <c>MediaUsageRecordedPayload</c>.</summary>
    public const string MediaUsageRecorded = "media.usage.recorded";

    /// <summary>Marker type so catalog consumers can detect hub-internal messages.</summary>
    public static bool IsHubInternal(string type) => type.StartsWith("directory.", StringComparison.Ordinal);
}
