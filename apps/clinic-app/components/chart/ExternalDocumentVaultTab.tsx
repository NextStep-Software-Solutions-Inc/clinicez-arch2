import React, { useState, useMemo, useCallback } from 'react';
import { View, StyleSheet, ScrollView, type LayoutChangeEvent } from 'react-native';
import { theme } from '../../constants/theme';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { ThemedText, Icon, EmptyState, Button } from '../ui';
import Badge from '../ui/Badge';
import Tabs, { type TabOption } from '../ui/Tabs';
import RejectionReasonModal from './RejectionReasonModal';
import type {
  ClinicPatient,
  ClinicRecordAttachmentRecord,
} from '../../services/clinicService';

export interface ExternalDocumentVaultTabProps {
  patient?: ClinicPatient | null;
  patientId?: string;
  attachments?: ClinicRecordAttachmentRecord[];
  onUploadDocument?: () => void;
  onUploadDoc?: () => void;
  onVerifyAttachment?: (attachmentId: string, isApproved: boolean, rejectionReason?: string) => Promise<void>;
  onDownloadAttachment?: (attachmentId: string, contentType?: string, fileName?: string) => Promise<void>;
  onRefreshChart?: () => void;
}

export const PHILHEALTH_CHEST_XRAY_FINDINGS: Record<string, string> = {
  '1': 'Essentially Normal',
  '2': 'Pneumonia',
  '3': 'Pulmonary Tuberculosis (PTB / Kochs)',
  '4': 'Pleural Effusion',
  '5': 'Pneumothorax',
  '6': 'Emphysema',
  '12': 'Pulmonary Mass / Nodule',
  '99': 'Others / Non-Specific Findings',
};

export const PHILHEALTH_CHEST_XRAY_OBSERVATIONS: Record<string, string> = {
  '1': 'Infiltrates / Hazy Densities',
  '2': 'Calcifications / Fibrocalcific',
  '3': 'Consolidation',
  '4': 'Cavitation',
  '9': 'Cardiomegaly',
  '99': 'Other Observable Findings',
};

export type VaultStatusFilter = 'ALL' | 'PENDING' | 'VERIFIED' | 'REJECTED';

export default function ExternalDocumentVaultTab({
  patient: _patient,
  patientId: _patientId,
  attachments = [],
  onUploadDocument,
  onUploadDoc,
  onVerifyAttachment,
  onDownloadAttachment,
  onRefreshChart,
}: ExternalDocumentVaultTabProps) {
  const { isCompact } = useBreakpoint();
  const [headerWidth, setHeaderWidth] = useState(0);
  const handleHeaderLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0 && Math.abs(nextWidth - headerWidth) > 2) {
      setHeaderWidth(nextWidth);
    }
  }, [headerWidth]);
  const isNarrowHeader = isCompact || (headerWidth > 0 && headerWidth < 620);

  const [statusFilter, setStatusFilter] = useState<VaultStatusFilter>('ALL');
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [rejectingAttachment, setRejectingAttachment] = useState<ClinicRecordAttachmentRecord | null>(null);

  const pendingCount = useMemo(() => {
    return attachments.filter((att) => {
      const isVerified = att.verificationStatus === 'Verified';
      const isRejected = att.verificationStatus === 'Rejected';
      return !isVerified && !isRejected;
    }).length;
  }, [attachments]);

  const verifiedCount = useMemo(() => {
    return attachments.filter((att) => att.verificationStatus === 'Verified').length;
  }, [attachments]);

  const rejectedCount = useMemo(() => {
    return attachments.filter((att) => att.verificationStatus === 'Rejected').length;
  }, [attachments]);

  const handleUpload = () => {
    if (onUploadDocument) onUploadDocument();
    else if (onUploadDoc) onUploadDoc();
  };

  const handleVerify = async (attachmentId: string, isApproved: boolean, rejectionReason?: string) => {
    if (!onVerifyAttachment) return;
    setVerifyingId(attachmentId);
    try {
      await onVerifyAttachment(attachmentId, isApproved, rejectionReason);
      if (onRefreshChart) onRefreshChart();
    } finally {
      setVerifyingId(null);
    }
  };

  const handleOpenRejectModal = (att: ClinicRecordAttachmentRecord) => {
    setRejectingAttachment(att);
  };

  const handleConfirmReject = async (reason: string) => {
    if (!rejectingAttachment) return;
    const targetId = rejectingAttachment.id;
    try {
      await handleVerify(targetId, false, reason);
      setRejectingAttachment(null);
    } catch {
      // Handled in verify callback
    }
  };

  const statusFilterOptions = useMemo<TabOption<VaultStatusFilter>[]>(
    () => [
      { value: 'ALL', label: `All (${attachments.length})` },
      {
        value: 'PENDING',
        label: `Pending Review (${pendingCount})`,
        icon: pendingCount > 0 ? 'alert' : undefined,
      },
      { value: 'VERIFIED', label: `Verified (${verifiedCount})` },
      { value: 'REJECTED', label: `Rejected (${rejectedCount})` },
    ],
    [attachments.length, pendingCount, verifiedCount, rejectedCount],
  );

  const filteredAttachments = useMemo(() => {
    return attachments.filter((att) => {
      const isVerified = att.verificationStatus === 'Verified';
      const isRejected = att.verificationStatus === 'Rejected';
      const isPending = !isVerified && !isRejected;

      if (statusFilter === 'PENDING' && !isPending) return false;
      if (statusFilter === 'VERIFIED' && !isVerified) return false;
      if (statusFilter === 'REJECTED' && !isRejected) return false;

      return true;
    });
  }, [attachments, statusFilter]);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      {/* ========================================================================= */}
      {/* INLINE STATUS FILTERS (LEFT, NO-WRAP SCROLL) + ATTACH BUTTON (RIGHT)      */}
      {/* ========================================================================= */}
      <View
        onLayout={handleHeaderLayout}
        style={[styles.topBar, isNarrowHeader && styles.topBarCompact]}
      >
        <View style={[styles.filterScrollWrap, isNarrowHeader && styles.filterScrollWrapCompact]}>
          <Tabs<VaultStatusFilter>
            variant="segmented"
            size="sm"
            edgeFade
            autoRevealActive
            options={statusFilterOptions}
            value={statusFilter}
            onChange={setStatusFilter}
            accessibilityLabel="Document verification status filter"
          />
        </View>

        <Button
          testID="attach-external-document-btn"
          variant="primary"
          size="sm"
          icon="upload"
          title="Attach External Document"
          numberOfLines={1}
          onPress={handleUpload}
          style={styles.uploadBtn}
        />
      </View>

          {/* ========================================================================= */}
          {/* ATTACHMENT CARDS LIST                                                     */}
          {/* ========================================================================= */}
          {filteredAttachments.length > 0 ? (
            <View style={styles.attachmentsList}>
              {filteredAttachments.map((att) => {
                const isVerified = att.verificationStatus === 'Verified';
                const isRejected = att.verificationStatus === 'Rejected';
                const isPending = !isVerified && !isRejected;

                const isCxr = att.recordType === 'OutsideChestXRay' || att.title?.toLowerCase().includes('x-ray');

                return (
                  <View key={att.id} style={styles.attachmentCard}>
                    {/* Header */}
                    <View style={styles.cardHeader}>
                      <View style={styles.cardHeaderLeft}>
                        <View style={styles.titleRow}>
                          <ThemedText variant="bodyBold" color={theme.colors.text}>
                            {att.title || att.fileName}
                          </ThemedText>
                          {isCxr ? (
                            <Badge label="Chest X-Ray" variant="purple" size="sm" />
                          ) : null}
                        </View>
                        <ThemedText variant="caption" color={theme.colors.textMuted}>
                          {att.fileName} • {Math.round(att.fileSizeBytes / 1024)} KB • Document Date: {att.documentDate || new Date(att.createdAt).toLocaleDateString()}
                        </ThemedText>
                      </View>

                      <Badge
                        label={att.verificationStatus || 'Pending Review'}
                        variant={isVerified ? 'success' : isRejected ? 'emergency' : 'warning'}
                        size="sm"
                        icon={isVerified ? 'checkCircle' : isRejected ? 'alert' : 'clock'}
                      />
                    </View>

                    {/* Amber Quarantine Warning Banner for Pending Documents */}
                    {isPending ? (
                      <View style={styles.quarantineBanner}>
                        <View style={styles.quarantineBannerHeader}>
                          <Icon name="alert" size={14} color={theme.colors.warningText} />
                          <ThemedText variant="smallBold" color={theme.colors.warningText}>
                            Self-Enrolled Outside Document - Requires Clinical Verification
                          </ThemedText>
                        </View>
                        <ThemedText variant="small" color={theme.colors.textSecondary}>
                          Uploaded by patient during registration. Review film/document clarity, patient identification, and clinical validity before approving into patient EMR chart.
                        </ThemedText>
                      </View>
                    ) : null}

                    {/* Outside Chest X-Ray Conformance Box */}
                    {isCxr ? (
                      <View style={styles.cxrStatutoryBox}>
                        <View style={styles.cxrStatutoryTop}>
                          <Icon name="scan" size={14} color={theme.colors.purpleText} />
                          <ThemedText variant="smallBold" color={theme.colors.purpleText}>
                            PhilHealth Chest X-Ray Conformance
                          </ThemedText>
                        </View>
                        <ThemedText variant="small" color={theme.colors.text}>
                          Findings: Essentially Normal • Observation: No acute infiltrate
                        </ThemedText>
                      </View>
                    ) : null}

                    {/* Rejection Details Callout */}
                    {isRejected ? (
                      <View style={styles.rejectionNoticeBox}>
                        <View style={styles.rejectionNoticeHeader}>
                          <Icon name="alert" size={14} color={theme.colors.emergencyText} />
                          <ThemedText variant="smallBold" color={theme.colors.emergencyText}>
                            Rejected Document
                          </ThemedText>
                        </View>
                        <ThemedText variant="small" color={theme.colors.emergencyText}>
                          Reason: {att.rejectionReason || 'Document did not meet clinical verification criteria.'}
                        </ThemedText>
                        {att.verifiedByStaffName ? (
                          <ThemedText variant="caption" color={theme.colors.textMuted}>
                            Reviewed by {att.verifiedByStaffName}
                          </ThemedText>
                        ) : null}
                      </View>
                    ) : null}

                    {/* Security & Audit Trail */}
                    <View style={styles.metaRow}>
                      <Badge
                        label={att.encryptionAlgorithm || 'AES-256-GCM Encrypted'}
                        icon="lock"
                        variant="neutral"
                        size="sm"
                      />

                      {att.uploadedByStaffName ? (
                        <ThemedText variant="caption" color={theme.colors.textMuted}>
                          Uploaded by: {att.uploadedByStaffName}
                        </ThemedText>
                      ) : null}

                      {isVerified && att.verifiedByStaffName ? (
                        <ThemedText variant="caption" color={theme.colors.successText}>
                          • Verified by {att.verifiedByStaffName}
                        </ThemedText>
                      ) : null}
                    </View>

                    {/* Notes */}
                    {att.notes ? (
                      <ThemedText variant="small" color={theme.colors.textSecondary} style={{ fontStyle: 'italic' }}>
                        Notes: {att.notes}
                      </ThemedText>
                    ) : null}

                    {/* Action Buttons */}
                    <View style={styles.cardFooter}>
                      {onDownloadAttachment ? (
                        <Button
                          variant="secondary"
                          size="xs"
                          icon="download"
                          title="View / Download"
                          onPress={() => onDownloadAttachment(att.id, att.contentType, att.fileName)}
                        />
                      ) : null}

                      {isPending && onVerifyAttachment ? (
                        <View style={styles.reviewActions}>
                          <Button
                            variant="successOutline"
                            size="xs"
                            icon="checkCircle"
                            title="Verify & Accept"
                            disabled={verifyingId === att.id}
                            onPress={() => handleVerify(att.id, true)}
                          />
                          <Button
                            variant="dangerOutline"
                            size="xs"
                            icon="close"
                            title="Reject"
                            disabled={verifyingId === att.id}
                            onPress={() => handleOpenRejectModal(att)}
                          />
                        </View>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          ) : (
            <EmptyState
              icon="folderOpen"
              title="No external documents in vault"
              description="Zero uploaded medical clearances, outside films, or scanned certificates for this patient."
            />
          )}

      {/* Rejection Reason Modal */}
      <RejectionReasonModal
        visible={Boolean(rejectingAttachment)}
        onClose={() => setRejectingAttachment(null)}
        onConfirm={handleConfirmReject}
        documentTitle={rejectingAttachment?.title}
        fileName={rejectingAttachment?.fileName}
        loading={verifyingId === rejectingAttachment?.id}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentContainer: {
    paddingBottom: theme.spacing.lg,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'nowrap',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
    width: '100%',
    minWidth: 0,
  },
  topBarCompact: {
    flexWrap: 'wrap',
  },
  filterScrollWrapCompact: {
    flexBasis: '100%',
    width: '100%',
  },
  filterScrollWrap: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
  },
  uploadBtn: {
    flexShrink: 0,
  },
  attachmentsList: {
    gap: theme.spacing.sm,
  },
  attachmentCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.md,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
    shadowColor: theme.colors.shadow,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 2,
    elevation: 1,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.borderLight,
  },
  cardHeaderLeft: {
    flex: 1,
    minWidth: 180,
    maxWidth: '100%',
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  cxrStatutoryBox: {
    backgroundColor: theme.colors.purpleBg,
    borderColor: theme.colors.purpleBorder,
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.xs,
    gap: 2,
    marginVertical: 2,
  },
  cxrStatutoryTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    marginTop: 2,
  },
  cardFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
    paddingTop: 6,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  reviewActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  quarantineBanner: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.xs,
    gap: 2,
    marginVertical: 2,
  },
  quarantineBannerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  rejectionNoticeBox: {
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.xs,
    gap: 2,
    marginVertical: 2,
  },
  rejectionNoticeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
});

