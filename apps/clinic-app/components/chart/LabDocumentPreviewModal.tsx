import React, { useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { theme } from '../../constants/theme';
import {
  Modal,
  Button,
  Badge,
  Icon,
  ThemedText,
  SegmentedControl,
  type SegmentedOption,
} from '../ui';
import MarkdownText from '../ui/MarkdownText';
import { stripMarkdownSingleLine } from '../../utils/markdown';
import { notify } from '../../utils/feedback';
import { useIsolatedActionState } from '../../hooks/useIsolatedActionState';
import { useOptionalClinicNotificationsContext } from '../../context/ClinicNotificationsContext';
import {
  clinicService,
  formatClinicDate,
  type ClinicLabOrderRecord,
  type LabOrderSlipData,
} from '../../services/clinicService';
import { openDocument } from '../../services/documentOpener';
import {
  announceEmailQueued,
  hasPatientEmailOnFile,
  NO_PATIENT_EMAIL_NOTICE,
  NO_PATIENT_EMAIL_TOOLTIP,
} from '../../utils/documentEmailFeedback';

export interface LabDocumentPreviewModalProps {
  visible: boolean;
  onClose: () => void;
  documentKind: 'Requisition' | 'Report';
  order: ClinicLabOrderRecord | null;
  slip?: LabOrderSlipData | null;
  patientEmail?: string | null;
  dateFormat?: string;
  timeZoneId?: string;
}

const PRINT_OPTIONS: SegmentedOption<'esign' | 'wet'>[] = [
  { value: 'esign', label: 'E-Signed PDF' },
  { value: 'wet', label: 'Wet Signature (Pen)' },
];

export default function LabDocumentPreviewModal({
  visible,
  onClose,
  documentKind,
  order,
  slip,
  patientEmail,
  dateFormat,
  timeZoneId,
}: LabDocumentPreviewModalProps) {
  const { isBusy, runAction } = useIsolatedActionState();
  const notifications = useOptionalClinicNotificationsContext();
  const [printMode, setPrintMode] = useState<'esign' | 'wet'>('esign');

  useEffect(() => {
    if (visible) {
      setPrintMode('esign');
    }
  }, [visible, order?.id, documentKind]);

  if (!order && !slip) return null;

  const orderId = order?.id || slip?.orderId || '';
  const orderNumber = order?.orderNumber || slip?.orderNumber || '';
  const orderDate = order?.orderDate || slip?.orderDate || '';
  const doctorName = order?.orderedByDoctorName || slip?.doctorName || '';
  const patientName = order?.patientName || slip?.patientName || '';
  const diagnosis = order?.clinicalDiagnosis || slip?.clinicalDiagnosis || '';
  const resolvedEmail = patientEmail ?? slip?.patientEmail ?? null;
  const hasEmail = hasPatientEmailOnFile(resolvedEmail);

  const isSignedOrder =
    order?.isSigned !== false &&
    order?.status !== 'Draft' &&
    order?.status !== 'Cancelled';

  const isReport = documentKind === 'Report';
  const emailBusyKey = `lab-modal-email-${documentKind}-${orderId}`;
  const downloadBusyKey = `lab-modal-download-${documentKind}-${orderId}`;

  const handleDownload = () => {
    if (!orderId) return;
    void runAction(downloadBusyKey, async () => {
      const url = isReport
        ? clinicService.getLabReportPdfUrl(orderId)
        : clinicService.getLabOrderSlipPdfUrl(orderId, { wet: printMode === 'wet' });
      try {
        const opened = await openDocument(url);
        if (!opened) {
          notify.error(
            isReport
              ? 'Could not open diagnostic lab report PDF. Please verify the report is finalized.'
              : 'Could not open laboratory requisition slip PDF. Please check your popup blocker.'
          );
        }
      } catch (err: any) {
        notify.error(
          err?.message ||
            (isReport
              ? 'Could not open diagnostic lab report PDF.'
              : 'Could not open laboratory requisition slip PDF.')
        );
      }
    });
  };

  const handleSendEmail = () => {
    if (!orderId || !isSignedOrder || !hasEmail) return;
    void runAction(emailBusyKey, async () => {
      const [res, err] = await clinicService.emailLabOrderDocument(orderId, {
        documentKind,
        wet: !isReport ? printMode === 'wet' : undefined,
      });
      if (err || !res) {
        notify.error(err?.message || 'Failed to queue diagnostic document email.');
        return;
      }
      announceEmailQueued(res, notifications?.scheduleFastCheck);
    });
  };

  const items = order?.items || slip?.items || [];

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title={isReport ? 'Diagnostic Lab Report Preview' : 'Laboratory Requisition Slip'}
      subtitle={orderNumber ? `Order #${orderNumber}` : undefined}
      maxWidth={600}
      footer={
        <View style={styles.footerBar}>
          {isSignedOrder ? (
            <>
              <Button
                title="Send Copy via Email"
                variant="ghost"
                icon="mail"
                size="md"
                testID={isReport ? 'email-lab-report-modal-btn' : 'email-lab-slip-modal-btn'}
                loading={isBusy(emailBusyKey)}
                disabled={!hasEmail || isBusy(emailBusyKey)}
                tooltip={!hasEmail ? NO_PATIENT_EMAIL_TOOLTIP : undefined}
                onPress={handleSendEmail}
              />
              <Button
                title={
                  isReport
                    ? 'Download PDF Report'
                    : printMode === 'wet'
                      ? 'Download Requisition PDF (Wet)'
                      : 'Download Official Requisition PDF'
                }
                variant="primary"
                icon="download"
                size="md"
                testID={isReport ? 'download-lab-report-modal-btn' : 'download-lab-slip-modal-btn'}
                loading={isBusy(downloadBusyKey)}
                disabled={isBusy(downloadBusyKey)}
                onPress={handleDownload}
              />
            </>
          ) : (
            <Badge label="Sign consultation encounter to unlock PDF & email" variant="warning" />
          )}
          <Button title="Close" variant="outline" size="md" onPress={onClose} />
        </View>
      }
    >
      <View style={styles.contentStack}>
        {!isReport && isSignedOrder ? (
          <View style={styles.modeCard}>
            <View style={styles.modeHeader}>
              <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
                Signature & Print Mode
              </ThemedText>
              <Badge
                label={printMode === 'wet' ? 'Wet Signature (Pen)' : 'E-Signed PDF'}
                variant={printMode === 'wet' ? 'neutral' : 'success'}
                size="sm"
              />
            </View>
            <SegmentedControl options={PRINT_OPTIONS} value={printMode} onChange={setPrintMode} />
          </View>
        ) : null}

        {isSignedOrder && !hasEmail ? (
          <View style={styles.noEmailBanner} testID="lab-doc-no-email-notice">
            <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
            <ThemedText variant="caption" color={theme.colors.warningText} style={styles.flex}>
              {NO_PATIENT_EMAIL_NOTICE}
            </ThemedText>
          </View>
        ) : isSignedOrder && hasEmail ? (
          <View style={styles.emailTargetRow}>
            <Icon name="mail" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.flex}>
              Patient email on file:{' '}
              <ThemedText variant="captionBold" color={theme.colors.text}>
                {resolvedEmail}
              </ThemedText>
            </ThemedText>
          </View>
        ) : null}

        <View style={styles.sectionBox}>
          <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
            Order & Patient Summary
          </ThemedText>
          {patientName ? (
            <ThemedText variant="bodyBold" color={theme.colors.text}>
              {patientName}
            </ThemedText>
          ) : null}
          <ThemedText variant="small" color={theme.colors.textSecondary}>
            Order #{orderNumber}
            {orderDate ? ` • ${formatClinicDate(orderDate, { dateFormat, timeZoneId, fallback: orderDate })}` : ''}
            {doctorName ? ` • Ordering Physician: ${doctorName}` : ''}
          </ThemedText>
          {diagnosis ? (
            <ThemedText variant="small" color={theme.colors.textSecondary}>
              Diagnosis: {stripMarkdownSingleLine(diagnosis)}
            </ThemedText>
          ) : null}
        </View>

        {items.length > 0 ? (
          <View style={styles.sectionBox}>
            <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
              Requested Diagnostic Tests ({items.length})
            </ThemedText>
            {items.map((item: any, idx: number) => (
              <View key={item.id || `${item.testName}-${idx}`} style={styles.testRow}>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  • {item.testName}
                </ThemedText>
                {item.category ? (
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    ({item.category})
                  </ThemedText>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

        {isReport && order ? (
          <View style={styles.sectionBox}>
            <View style={styles.reportHeader}>
              <Icon name="checkCircle" size={theme.sizes.iconSm} color={theme.colors.successText} />
              <ThemedText variant="smallBold" color={theme.colors.successText}>
                Verified Diagnostic Report Available
              </ThemedText>
            </View>
            {order.laboratoryName || order.externalLabName ? (
              <ThemedText variant="small" color={theme.colors.textSecondary}>
                Performing Laboratory: {order.laboratoryName || order.externalLabName}
              </ThemedText>
            ) : null}
            {order.verifiedByPathologist ? (
              <ThemedText variant="small" color={theme.colors.textSecondary}>
                Pathologist: {order.verifiedByPathologist}
              </ThemedText>
            ) : null}
            {order.pathologistImpression ? (
              <View style={styles.impressionWrap}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                  Impression:
                </ThemedText>
                <MarkdownText size="small" compact>
                  {order.pathologistImpression}
                </MarkdownText>
              </View>
            ) : null}
          </View>
        ) : null}

        {!isReport && slip ? (
          <View style={styles.qrSection}>
            <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
              Verifiable Requisition QR & Upload Portal
            </ThemedText>
            <ThemedText variant="code" color={theme.colors.text}>
              {slip.qrPayload}
            </ThemedText>
            {slip.publicUploadUrl ? (
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Upload Link: {slip.publicUploadUrl}
              </ThemedText>
            ) : null}
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    minWidth: 0,
  },
  contentStack: {
    gap: theme.spacing.md,
  },
  footerBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  modeCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  modeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
  noEmailBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.sm,
  },
  emailTargetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.primaryBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.sm,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  sectionBox: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  testRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  reportHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  impressionWrap: {
    marginTop: theme.spacing.xs,
    gap: 2,
  },
  qrSection: {
    backgroundColor: theme.colors.primarySubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
});
