import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { View, StyleSheet, ScrollView, Pressable, Platform, type LayoutChangeEvent } from 'react-native';
import { theme } from '../../constants/theme';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { ThemedText, Badge, Icon, EmptyState, Modal, Input } from '../ui';
import Chip from '../ui/Chip';
import Button from '../ui/Button';
import MarkdownText from '../ui/MarkdownText';
import { stripMarkdownSingleLine } from '../../utils/markdown';
import { notify } from '@utils/feedback';
import { clinicService } from '../../services/clinicService';
import { openDocument } from '../../services/documentOpener';
import { pickLabResultDocument, type PickedDocumentResult } from '../../utils/documentPickerHelper';
import { LabOrderStageChip } from '../interop/InteropBadges';
import { PERMISSIONS } from '../../constants/permissions';
import { useAuth, usePermission } from '../../context/AuthContext';
import { useStaff } from '../../context/StaffContext';
import { useOptionalClinicNotificationsContext } from '../../context/ClinicNotificationsContext';
import { useIsolatedActionState } from '../../hooks/useIsolatedActionState';
import { groupLabAnalyteTrends } from '@shared/safe';
import type {
  ClinicPatient,
  ClinicLabOrderRecord,
  LabOrderSlipData,
} from '../../services/clinicService';
import {
  announceEmailQueued,
  hasPatientEmailOnFile,
  NO_PATIENT_EMAIL_TOOLTIP,
} from '../../utils/documentEmailFeedback';
import LabDocumentPreviewModal from './LabDocumentPreviewModal';

export interface DiagnosticLabTabProps {
  patient?: ClinicPatient | null;
  patientId?: string;
  patientName?: string;
  labOrders: ClinicLabOrderRecord[];
  onViewLabSlip?: (orderId: string) => void;
  onOpenLabSlip?: (order: ClinicLabOrderRecord) => void;
  onAttachExternalResult?: (orderId: string) => void;
  onAttachExternalLab?: (orderId: string) => void;
  onOrderDiagnostic?: () => void;
  onViewLabTrends?: () => void;
  onAcknowledgePanic?: (orderId: string, readbackNotes: string) => Promise<void>;
  onRefreshChart?: () => void;
}

// Statutory mapping for PhilHealth lib_diagnostic
export const STATUTORY_DIAGNOSTIC_CODES: Record<string, { code: string; name: string }> = {
  cbc: { code: '1', name: 'Complete Blood Count (CBC)' },
  completebloodcount: { code: '1', name: 'Complete Blood Count (CBC)' },
  urinalysis: { code: '2', name: 'Routine Urinalysis' },
  urine: { code: '2', name: 'Routine Urinalysis' },
  fecalysis: { code: '3', name: 'Routine Fecalysis / Stool Exam' },
  stool: { code: '3', name: 'Routine Fecalysis / Stool Exam' },
  chestxray: { code: '4', name: 'Chest X-Ray PA/AP' },
  cxr: { code: '4', name: 'Chest X-Ray PA/AP' },
  sputum: { code: '5', name: 'Sputum Microscopy / GeneXpert' },
  lipid: { code: '6', name: 'Lipid Profile (Cholesterol, HDL, LDL, Triglycerides)' },
  lipidprofile: { code: '6', name: 'Lipid Profile (Cholesterol, HDL, LDL, Triglycerides)' },
  fbs: { code: '7', name: 'Fasting Blood Sugar (FBS)' },
  creatinine: { code: '8', name: 'Serum Creatinine' },
  ecg: { code: '9', name: '12-Lead Electrocardiogram (ECG)' },
  electrocardiogram: { code: '9', name: '12-Lead Electrocardiogram (ECG)' },
  papsmear: { code: '13', name: 'Pap Smear / Cervical Cytology' },
  ogtt: { code: '14', name: 'Oral Glucose Tolerance Test (OGTT)' },
  fobt: { code: '15', name: 'Fecal Occult Blood Test (FOBT)' },
  ppd: { code: '17', name: 'Purified Protein Derivative (PPD) Tuberculin Skin Test' },
  hba1c: { code: '18', name: 'Hemoglobin A1c (HbA1c)' },
  rbs: { code: '19', name: 'Random Blood Sugar (RBS)' },
};

export function lookupStatutoryDiagnosticCode(testName: string): { code: string; name: string } {
  const norm = testName.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const [key, val] of Object.entries(STATUTORY_DIAGNOSTIC_CODES)) {
    if (norm.includes(key)) {
      return val;
    }
  }
  return { code: '99', name: testName };
}

export default function DiagnosticLabTab({
  patient,
  patientId,
  patientName,
  labOrders = [],
  onViewLabSlip,
  onOpenLabSlip,
  onAttachExternalResult,
  onAttachExternalLab,
  onOrderDiagnostic,
  onViewLabTrends,
  onAcknowledgePanic,
  onRefreshChart,
}: DiagnosticLabTabProps) {
  const { isCompact } = useBreakpoint();
  const hasLabTrends = useMemo(
    () => groupLabAnalyteTrends({ clinicLabOrders: labOrders }, { minPoints: 1 }).length > 0,
    [labOrders]
  );
  const [topBarWidth, setTopBarWidth] = useState(0);
  const [filterScrollMetrics, setFilterScrollMetrics] = useState({
    scrollX: 0,
    viewportWidth: 0,
    contentWidth: 0,
  });

  const handleTopBarLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0 && Math.abs(nextWidth - topBarWidth) > 2) {
      setTopBarWidth(nextWidth);
    }
  }, [topBarWidth]);

  const handleFilterViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth <= 0) return;
    setFilterScrollMetrics((prev) =>
      Math.abs(prev.viewportWidth - nextWidth) < 2 ? prev : { ...prev, viewportWidth: nextWidth }
    );
  }, []);

  const handleFilterContentSize = useCallback((width: number) => {
    const nextWidth = Math.round(width);
    if (nextWidth <= 0) return;
    setFilterScrollMetrics((prev) =>
      Math.abs(prev.contentWidth - nextWidth) < 2 ? prev : { ...prev, contentWidth: nextWidth }
    );
  }, []);

  const handleFilterScroll = useCallback((event: any) => {
    const nextX = Math.max(0, Math.round(event?.nativeEvent?.contentOffset?.x ?? 0));
    setFilterScrollMetrics((prev) =>
      Math.abs(prev.scrollX - nextX) < 2 ? prev : { ...prev, scrollX: nextX }
    );
  }, []);

  const isNarrowTopBar = isCompact || (topBarWidth > 0 && topBarWidth < 600);
  const canScrollFiltersLeft = filterScrollMetrics.scrollX > 4;
  const canScrollFiltersRight =
    filterScrollMetrics.contentWidth > filterScrollMetrics.viewportWidth + 4 &&
    filterScrollMetrics.contentWidth - filterScrollMetrics.viewportWidth - filterScrollMetrics.scrollX > 4;
  const filterFadeMask =
    Platform.OS === 'web'
      ? canScrollFiltersLeft && canScrollFiltersRight
        ? 'linear-gradient(to right, transparent 0, black 22px, black calc(100% - 22px), transparent 100%)'
        : canScrollFiltersRight
          ? 'linear-gradient(to right, black 0, black calc(100% - 22px), transparent 100%)'
          : canScrollFiltersLeft
            ? 'linear-gradient(to right, transparent 0, black 22px, black 100%)'
            : undefined
      : undefined;
  const filterFadeStyle = filterFadeMask
    ? ({ maskImage: filterFadeMask, WebkitMaskImage: filterFadeMask } as Record<string, unknown>)
    : null;

  const { user } = useAuth();
  const staffCtx = useStaff();
  const currentStaff = staffCtx?.current || (staffCtx as any)?.currentStaff;

  const hasLabOrdersWrite = usePermission(PERMISSIONS.labOrdersWrite) || user?.role === 'Admin';
  const effectiveRole = currentStaff?.role || user?.role;
  const isDoctor = effectiveRole?.toLowerCase() === 'doctor';
  const prcNumber = currentStaff?.prcLicenseNumber || (user as any)?.prcLicenseNumber;
  const hasPrcLicense = Boolean(prcNumber && prcNumber.trim().length > 0);

  // Gated by permission + PRC license if doctor only
  const canOrderDiagnostic = (user ? hasLabOrdersWrite : true) && (!isDoctor || hasPrcLicense);

  const [selectedFilter, setSelectedFilter] = useState<'ALL' | 'PENDING' | 'COMPLETED' | 'EXTERNAL' | 'PANIC'>('ALL');
  const [panicModalVisible, setPanicModalVisible] = useState(false);
  const [attachModalVisible, setAttachModalVisible] = useState(false);
  const [targetAttachOrderId, setTargetAttachOrderId] = useState<string | null>(null);
  const [targetPanicOrder, setTargetPanicOrder] = useState<any | null>(null);
  const [readbackNotes, setReadbackNotes] = useState('');
  const [submittingPanic, setSubmittingPanic] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{
    kind: 'Requisition' | 'Report';
    order: ClinicLabOrderRecord;
    slip?: LabOrderSlipData | null;
  } | null>(null);
  const notifications = useOptionalClinicNotificationsContext();
  const { isBusy, runAction } = useIsolatedActionState();
  const patientEmail = patient?.email ?? null;
  const hasEmail = hasPatientEmailOnFile(patientEmail);

  // Critical panic values requiring acknowledgment
  const activePanicOrders = useMemo(() => {
    return labOrders.filter((o: any) => o.hasCriticalPanicAlert && !o.isPanicAcknowledged);
  }, [labOrders]);

  const filteredOrders = useMemo(() => {
    return labOrders.filter((o: any) => {
      if (selectedFilter === 'PENDING') {
        return o.status !== 'Completed' && o.status !== 'CompletedWithExternalReport';
      }
      if (selectedFilter === 'COMPLETED') {
        return o.status === 'Completed' || o.status === 'CompletedWithExternalReport';
      }
      if (selectedFilter === 'EXTERNAL') {
        return o.status === 'CompletedWithExternalReport' || o.resultSource === 'ExternalLab';
      }
      if (selectedFilter === 'PANIC') {
        return Boolean(o.hasCriticalPanicAlert);
      }
      return true;
    });
  }, [labOrders, selectedFilter]);

  const handleOpenPanicModal = (order: any) => {
    setTargetPanicOrder(order);
    setReadbackNotes(`Results verbally read back and confirmed with laboratory at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`);
    setPanicModalVisible(true);
  };

  const handleConfirmPanic = async () => {
    if (!targetPanicOrder) return;
    setSubmittingPanic(true);
    try {
      if (onAcknowledgePanic) {
        await onAcknowledgePanic(targetPanicOrder.id, readbackNotes);
      }
      setPanicModalVisible(false);
      setTargetPanicOrder(null);
      if (onRefreshChart) onRefreshChart();
    } finally {
      setSubmittingPanic(false);
    }
  };

  const handleSlipAction = async (order: ClinicLabOrderRecord) => {
    if (onOpenLabSlip) {
      onOpenLabSlip(order);
    } else if (onViewLabSlip) {
      onViewLabSlip(order.id);
    } else {
      const [slip] = await clinicService.getLabOrderSlip(order.id);
      setPreviewDoc({ kind: 'Requisition', order, slip: slip ?? null });
    }
  };

  const handleOpenReportPreview = (order: ClinicLabOrderRecord) => {
    setPreviewDoc({ kind: 'Report', order, slip: null });
  };

  const handleEmailLabDocument = (order: ClinicLabOrderRecord, documentKind: 'Requisition' | 'Report') => {
    if (!hasEmail) return;
    void runAction(`email-lab-${documentKind}-${order.id}`, async () => {
      const [res, err] = await clinicService.emailLabOrderDocument(order.id, { documentKind });
      if (err || !res) {
        notify.error(err?.message || 'Failed to queue diagnostic document email.');
        return;
      }
      announceEmailQueued(res, notifications?.scheduleFastCheck);
    });
  };

  const handleAttachAction = (orderId: string) => {
    if (onAttachExternalLab) {
      onAttachExternalLab(orderId);
    } else if (onAttachExternalResult) {
      onAttachExternalResult(orderId);
    } else {
      setTargetAttachOrderId(orderId);
      setAttachModalVisible(true);
    }
  };

  const handleCancelLabOrder = async (order: ClinicLabOrderRecord) => {
    const confirmed = typeof window !== 'undefined' && window.confirm
      ? window.confirm(`Cancel laboratory requisition #${order.orderNumber}? This will revoke the lab order.`)
      : true;
    if (!confirmed) return;
    const [, err] = await clinicService.cancelLabOrder(order.id);
    if (err) {
      notify.error(err.message || 'Failed to cancel laboratory order.');
      return;
    }
    notify.success(`Requisition #${order.orderNumber} cancelled.`);
    onRefreshChart?.();
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      {/* ========================================================================= */}
      {/* CRITICAL PANIC ALERT BANNER                                               */}
      {/* ========================================================================= */}
      {activePanicOrders.length > 0 ? (
        <View style={styles.panicBannerContainer}>
          {activePanicOrders.map((pOrder: any) => (
            <View key={pOrder.id} style={styles.panicCard}>
              <View style={styles.panicTop}>
                <Icon name="emergency" size={theme.sizes.iconMd} color={theme.colors.emergencyText} />
                <View style={{ flex: 1 }}>
                  <ThemedText variant="bodyBold" color={theme.colors.emergencyText}>
                    CRITICAL LAB PANIC VALUE — VERBAL READBACK REQUIRED
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.emergencyText}>
                    Order #{pOrder.orderNumber} • Reported: {new Date(pOrder.panicAlertTriggeredAt || pOrder.orderDate).toLocaleString()}
                  </ThemedText>
                  {pOrder.criticalFindings ? (
                    <ThemedText variant="smallBold" color={theme.colors.emergencyText} style={{ marginTop: 2 }}>
                      Critical Findings: {pOrder.criticalFindings}
                    </ThemedText>
                  ) : null}
                </View>
              </View>
              <Button
                variant="danger"
                size="xs"
                icon="phone"
                title="Acknowledge & Document Verbal Readback"
                onPress={() => handleOpenPanicModal(pOrder)}
                style={styles.acknowledgeBtn}
              />
            </View>
          ))}
        </View>
      ) : null}

      {/* ========================================================================= */}
      {/* FILTER BUTTONS & ACTION BAR                                               */}
      {/* ========================================================================= */}
      <View
        onLayout={handleTopBarLayout}
        style={[styles.topBar, isNarrowTopBar && styles.topBarCompact]}
      >
        <View
          onLayout={handleFilterViewportLayout}
          style={[
            styles.filterScrollWrap,
            isNarrowTopBar && styles.filterScrollWrapCompact,
            filterFadeStyle,
          ]}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            onScroll={handleFilterScroll}
            onContentSizeChange={handleFilterContentSize}
            scrollEventThrottle={16}
            style={styles.filterScroll}
            contentContainerStyle={styles.filterRow}
          >
            <Chip
              label={`All Orders (${labOrders.length})`}
              selected={selectedFilter === 'ALL'}
              tone="primary"
              size="sm"
              onPress={() => setSelectedFilter('ALL')}
            />
            <Chip
              label="Pending"
              selected={selectedFilter === 'PENDING'}
              tone="primary"
              size="sm"
              onPress={() => setSelectedFilter('PENDING')}
            />
            <Chip
              label="Completed"
              selected={selectedFilter === 'COMPLETED'}
              tone="primary"
              size="sm"
              onPress={() => setSelectedFilter('COMPLETED')}
            />
            <Chip
              label="External Reports"
              selected={selectedFilter === 'EXTERNAL'}
              tone="primary"
              size="sm"
              onPress={() => setSelectedFilter('EXTERNAL')}
            />
            <Chip
              label={`Critical / Panic (${activePanicOrders.length})`}
              selected={selectedFilter === 'PANIC'}
              tone={activePanicOrders.length > 0 || selectedFilter === 'PANIC' ? 'danger' : 'primary'}
              size="sm"
              onPress={() => setSelectedFilter('PANIC')}
            />
          </ScrollView>
        </View>

        <View style={styles.topBarActions}>
          {onViewLabTrends && hasLabTrends ? (
            <Button
              testID="lab-trends-button"
              variant="secondary"
              size="sm"
              icon="chart"
              rightIcon="arrowRight"
              title="Lab Trends"
              accessibilityLabel="View quantitative lab trends"
              onPress={onViewLabTrends}
              style={styles.orderDiagnosticBtn}
            />
          ) : null}

          {canOrderDiagnostic ? (
            <Button
              testID="order-diagnostic-button"
              variant="primary"
              size="sm"
              icon="plus"
              title="Order Diagnostic"
              numberOfLines={1}
              onPress={() => onOrderDiagnostic?.()}
              style={styles.orderDiagnosticBtn}
            />
          ) : isDoctor && (user ? hasLabOrdersWrite : true) && !hasPrcLicense ? (
            <Button
              testID="order-diagnostic-prc-required"
              variant="dangerOutline"
              size="sm"
              icon="alert"
              title="PRC License Required"
              accessibilityLabel="PRC License Required to order diagnostics"
              onPress={() => {
                notify.warning('Physicians must have a registered PRC license number on file to issue diagnostic orders.');
              }}
              style={styles.orderDiagnosticBtn}
            />
          ) : null}
        </View>
      </View>

      {/* ========================================================================= */}
      {/* LAB ORDERS LIST                                                           */}
      {/* ========================================================================= */}
      {filteredOrders.length > 0 ? (
        <View style={styles.ordersList}>
          {filteredOrders.map((order: any) => {
            const isCompleted = order.status === 'Completed' || order.status === 'CompletedWithExternalReport';
            const isPanic = Boolean(order.hasCriticalPanicAlert);

            return (
              <View key={order.id} style={[styles.orderCard, isPanic && styles.orderCard_panic]}>
                {/* Header */}
                <View style={styles.orderHeader}>
                  <View style={styles.orderHeaderLeft}>
                    <View style={styles.orderNumberRow}>
                      <ThemedText variant="bodyBold" color={theme.colors.text}>
                        Order #{order.orderNumber}
                      </ThemedText>
                      <ThemedText variant="small" color={theme.colors.textMuted}>
                        {new Date(order.orderDate).toLocaleDateString()}
                      </ThemedText>
                      {order.orderedByDoctorName ? (
                        <ThemedText variant="small" color={theme.colors.textSecondary}>
                          • Dr. {order.orderedByDoctorName}
                        </ThemedText>
                      ) : null}
                    </View>
                    {order.clinicalDiagnosis ? (
                      <ThemedText variant="small" color={theme.colors.textSecondary}>
                        Diagnosis: {stripMarkdownSingleLine(order.clinicalDiagnosis)}
                      </ThemedText>
                    ) : null}
                  </View>

                  <View style={styles.orderHeaderRight}>
                    {isPanic ? (
                      <Badge label="Panic Value" variant="emergency" size="sm" icon="emergency" />
                    ) : null}
                    <Badge
                      label={
                        order.status === 'CompletedWithExternalReport'
                          ? 'Completed (External)'
                          : order.status === 'SpecimenCollected'
                          ? 'Specimen Collected'
                          : order.status === 'ResultsReceived'
                          ? 'Results Received'
                          : order.status === 'InTesting'
                          ? 'In Testing'
                          : order.status === 'SentToLab'
                          ? 'Sent to Lab'
                          : order.status
                      }
                      variant={isCompleted ? 'success' : order.status === 'SpecimenCollected' ? 'info' : order.status === 'Draft' ? 'neutral' : 'info'}
                      size="sm"
                    />
                    <LabOrderStageChip order={order} />
                  </View>
                </View>

                {/* Test Items */}
                <View style={styles.itemsBlock}>
                  <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
                    Ordered Diagnostics:
                  </ThemedText>
                  <View style={styles.testChipsRow}>
                    {(order.items || []).map((item: any) => {
                      return (
                        <View key={item.id || item.testName} style={styles.testChip}>
                          <ThemedText variant="smallBold" color={theme.colors.text}>
                            {item.testName}
                          </ThemedText>
                          {item.category ? (
                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                              ({item.category})
                            </ThemedText>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                </View>

                {/* Results Section */}
                {isCompleted ? (
                  <View style={styles.resultsBlock}>
                    <View style={styles.resultBanner}>
                      <Icon name="checkCircle" size={14} color={theme.colors.successText} />
                      <ThemedText variant="smallBold" color={theme.colors.successText}>
                        Results Verified & Available
                      </ThemedText>
                      {order.verifiedByPathologist ? (
                        <ThemedText variant="small" color={theme.colors.textSecondary}>
                          • Pathologist: {order.verifiedByPathologist}
                        </ThemedText>
                      ) : null}
                    </View>
                    {order.pathologistImpression ? (
                      <View style={styles.impressionBlock}>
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

                {/* Actions */}
                <View style={styles.orderFooter}>
                  <Button
                    variant="secondary"
                    size="xs"
                    icon="qrCode"
                    title="View Lab Slip & QR"
                    onPress={() => handleSlipAction(order)}
                  />

                  {isCompleted && order.isSigned !== false && order.status !== 'Draft' && order.status !== 'Cancelled' ? (
                    <Button
                      testID={`view-lab-report-${order.id}`}
                      variant="outline"
                      size="xs"
                      icon="file"
                      title="PDF report"
                      onPress={() => handleOpenReportPreview(order)}
                    />
                  ) : null}

                  {order.isSigned !== false && order.status !== 'Draft' && order.status !== 'Cancelled' ? (
                    <Button
                      testID={`email-lab-order-${order.id}`}
                      variant="ghost"
                      size="xs"
                      icon="mail"
                      title="Send Copy via Email"
                      loading={isBusy(`email-lab-${isCompleted ? 'Report' : 'Requisition'}-${order.id}`)}
                      disabled={!hasEmail || isBusy(`email-lab-${isCompleted ? 'Report' : 'Requisition'}-${order.id}`)}
                      tooltip={!hasEmail ? NO_PATIENT_EMAIL_TOOLTIP : undefined}
                      onPress={() => handleEmailLabDocument(order, isCompleted ? 'Report' : 'Requisition')}
                    />
                  ) : null}

                  {!isCompleted && order.status !== 'Cancelled' ? (
                    <Button
                      testID={`attach-external-result-${order.id}`}
                      variant="secondary"
                      size="xs"
                      icon="upload"
                      title="Attach External Result"
                      onPress={() => handleAttachAction(order.id)}
                    />
                  ) : null}

                  {!isCompleted && order.status === 'Ordered' ? (
                    <Button
                      testID={`cancel-lab-order-${order.id}`}
                      variant="dangerOutline"
                      size="xs"
                      icon="close"
                      title="Cancel Requisition"
                      onPress={() => handleCancelLabOrder(order)}
                    />
                  ) : null}

                  {isPanic && !order.isPanicAcknowledged ? (
                    <Button
                      variant="dangerOutline"
                      size="xs"
                      icon="phone"
                      title="Document Readback"
                      onPress={() => handleOpenPanicModal(order)}
                    />
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      ) : (
        <EmptyState
          icon="lab"
          title="No laboratory orders"
          description="Zero diagnostic requisitions matching the selected filter."
        />
      )}

      {/* ========================================================================= */}
      {/* VERBAL READBACK ACKNOWLEDGMENT MODAL                                      */}
      {/* ========================================================================= */}
      <Modal
        visible={panicModalVisible}
        onClose={() => setPanicModalVisible(false)}
        title="Critical Value Verbal Readback"
        subtitle="Document direct laboratory confirmation and immediate action"
        maxWidth={500}
        footer={
          <View style={styles.modalActions}>
            <Button
              title="Cancel"
              variant="outline"
              onPress={() => setPanicModalVisible(false)}
              disabled={submittingPanic}
            />
            <Button
              title={submittingPanic ? 'Recording...' : 'Confirm Verbal Readback'}
              variant="danger"
              icon="phone"
              onPress={handleConfirmPanic}
              loading={submittingPanic}
              disabled={submittingPanic}
            />
          </View>
        }
      >
        <View style={styles.panicModalNotice}>
          <Icon name="emergency" size={theme.sizes.iconMd} color={theme.colors.emergencyText} />
          <ThemedText variant="body" color={theme.colors.emergencyText} style={styles.panicModalNoticeText}>
            Order #{targetPanicOrder?.orderNumber} contains critical panic findings that require clinician verbal confirmation with the reporting pathologist / laboratory technician.
          </ThemedText>
        </View>

        <Input
          label="Verbal Readback Verification Notes"
          multiline
          numberOfLines={3}
          value={readbackNotes}
          onChangeText={setReadbackNotes}
          placeholder="Document verbal readback details, clinician name, time, and patient action taken..."
        />
      </Modal>

      {/* Attach External Lab Result Modal */}
      <AttachExternalLabModal
        visible={attachModalVisible}
        orderId={targetAttachOrderId}
        pendingOrders={labOrders.filter(
          (o) => o.status !== 'Completed' && o.status !== 'CompletedWithExternalReport' && o.status !== 'Cancelled'
        )}
        onClose={() => {
          setAttachModalVisible(false);
          setTargetAttachOrderId(null);
        }}
        onSuccess={() => {
          setAttachModalVisible(false);
          setTargetAttachOrderId(null);
          onRefreshChart?.();
        }}
      />

      {/* Pre-Download Diagnostic Requisition / Lab Report Preview Modal */}
      <LabDocumentPreviewModal
        visible={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        documentKind={previewDoc?.kind ?? 'Requisition'}
        order={previewDoc?.order ?? null}
        slip={previewDoc?.slip ?? null}
        patientEmail={patientEmail}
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
  panicBannerContainer: {
    marginBottom: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  panicCard: {
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
    borderWidth: 1,
    borderRadius: theme.radii.md,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  panicTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
  },
  acknowledgeBtn: {
    alignSelf: 'flex-start',
  },
  filterScrollWrap: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
  },
  filterScroll: {
    width: '100%',
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
    gap: theme.spacing.xs,
  },
  filterBtn: {
    flexShrink: 0,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  filterBtn_active: {
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.primaryBorder,
  },
  ordersList: {
    gap: theme.spacing.sm,
  },
  orderCard: {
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
  orderCard_panic: {
    borderColor: theme.colors.emergencyBorder,
  },
  orderHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.borderLight,
  },
  orderHeaderLeft: {
    flex: 1,
    minWidth: 180,
    maxWidth: '100%',
    gap: 2,
  },
  orderHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    maxWidth: '100%',
    gap: theme.spacing.xs,
  },
  orderNumberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  itemsBlock: {
    gap: 4,
    marginVertical: 4,
  },
  testChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  testChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.surfaceSubtle,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: theme.radii.xs,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
  },
  resultsBlock: {
    backgroundColor: theme.colors.successBg,
    borderColor: theme.colors.successBorder,
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.xs,
  },
  resultBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  orderFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: theme.colors.borderLight,
  },
  panicModalNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.sm,
  },
  panicModalNoticeText: {
    flex: 1,
    minWidth: 0,
  },
  modalActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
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
  topBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    flexShrink: 0,
  },
  orderDiagnosticBtn: {
    flexShrink: 0,
  },
  modalContent: {
    padding: theme.spacing.md,
    gap: theme.spacing.md,
  },
  modalSection: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  fieldBlock: {
    gap: 6,
  },
  impressionBlock: {
    marginTop: theme.spacing.xs,
    gap: theme.spacing.xs,
  },
  classificationRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  formatChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  formatChip: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  formatChip_active: {
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.primaryBorder,
  },
  pickedFileBox: {
    gap: theme.spacing.xs,
  },
  pickedFileCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    borderRadius: theme.radii.md,
    gap: theme.spacing.sm,
  },
  pickedFileInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flex: 1,
    minWidth: 0,
  },
  pickedFileTextCol: {
    flex: 1,
    minWidth: 0,
  },
  pickedFileActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs + 2,
  },
  pickFileBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surface,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: theme.colors.primaryBorder,
    borderRadius: theme.radii.md,
    gap: 4,
  },
  orderSummaryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.primarySubtle,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: theme.colors.primaryBorder,
    marginBottom: theme.spacing.sm,
  },
  specimenCollectedBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.successBg,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: theme.colors.successBorder,
    marginTop: theme.spacing.xs,
  },
});

export function AttachExternalLabModal({
  visible,
  orderId,
  pendingOrders = [],
  onClose,
  onSuccess,
}: {
  visible: boolean;
  orderId: string | null;
  pendingOrders?: ClinicLabOrderRecord[];
  onClose: () => void;
  onSuccess?: () => void;
}) {
  const [selectedOrderId, setSelectedOrderId] = useState<string>(orderId || '');
  const [labName, setLabName] = useState('');
  const [docType, setDocType] = useState<'PDF' | 'Photo'>('PDF');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [pickedFile, setPickedFile] = useState<PickedDocumentResult | null>(null);
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    if (visible) {
      const activeId = orderId || (pendingOrders.length > 0 ? pendingOrders[0].id : '');
      setSelectedOrderId(activeId);
      setLabName('');
      setDocType('PDF');
      setNotes('');
      setPickedFile(null);
      setSaving(false);
      setPicking(false);
    }
  }, [visible, orderId, pendingOrders]);

  const activeTargetOrder = (pendingOrders || []).find((o) => o.id === selectedOrderId) ||
    (orderId ? (pendingOrders || []).find((o) => o.id === orderId) : (pendingOrders || [])[0]);

  const handlePick = async () => {
    setPicking(true);
    try {
      const res = await pickLabResultDocument();
      if (res) {
        setPickedFile(res);
        setDocType(res.documentType);
      }
    } catch (err: any) {
      notify.error(err?.message || 'Failed to select document file.');
    } finally {
      setPicking(false);
    }
  };

  const handleSave = async () => {
    const finalOrderId = selectedOrderId || orderId || activeTargetOrder?.id;
    if (!finalOrderId) {
      notify.error('Please select an active laboratory requisition to attach results.');
      return;
    }
    if (!labName.trim()) {
      notify.error('Diagnostic laboratory name is required.');
      return;
    }
    if (!pickedFile?.base64) {
      notify.error('A result file is required. Please choose a PDF or image.');
      return;
    }
    setSaving(true);
    const [, err] = await clinicService.attachExternalLabResult(finalOrderId, {
      externalLabName: labName.trim(),
      documentType: docType,
      fileBase64: pickedFile.base64,
      contentType: pickedFile.mimeType,
      fileName: pickedFile.name,
      notes: notes.trim() || undefined,
      documentUrl: 'external-labs/lab-result.pdf',
    });
    setSaving(false);
    if (err) {
      notify.error(err.message || 'Could not attach the laboratory result.');
      return;
    }
    notify.success('External laboratory result attached. Requisition marked as completed.');
    onSuccess?.();
    onClose();
  };

  return (
    <Modal
      visible={visible}
      title="Attach External Lab Result"
      subtitle="Upload outside laboratory findings to complete the patient record"
      onClose={onClose}
      footer={
        <View style={styles.modalActions}>
          <Button title="Cancel" variant="ghost" onPress={onClose} disabled={saving} />
          <Button
            testID="confirm-attach-result-button"
            title={saving ? 'Attaching...' : 'Attach Result'}
            variant="primary"
            icon="upload"
            loading={saving}
            onPress={handleSave}
          />
        </View>
      }
    >
      <View style={styles.modalSection}>
        {activeTargetOrder ? (
          <View style={styles.orderSummaryBox}>
            <Icon name="lab" size={16} color={theme.colors.primaryDark} />
            <View style={{ flex: 1 }}>
              <ThemedText variant="bodyBold" color={theme.colors.text}>
                Requisition #{activeTargetOrder.orderNumber}
              </ThemedText>
              <ThemedText variant="small" color={theme.colors.textSecondary}>
                {(activeTargetOrder.items || []).map((i: any) => i.testName).join(', ') || 'Diagnostic Panel'}
              </ThemedText>
            </View>
          </View>
        ) : null}

        {!orderId && pendingOrders.length > 1 ? (
          <View style={{ marginBottom: theme.spacing.sm }}>
            <ThemedText variant="smallBold" color={theme.colors.textSecondary} style={{ marginBottom: 4 }}>
              Select Requisition to Attach to:
            </ThemedText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {pendingOrders.map((o) => (
                <Chip
                  key={o.id}
                  label={`#${o.orderNumber}`}
                  selected={(selectedOrderId || activeTargetOrder?.id) === o.id}
                  tone="primary"
                  size="sm"
                  onPress={() => setSelectedOrderId(o.id)}
                />
              ))}
            </View>
          </View>
        ) : null}

        <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
          EXTERNAL LABORATORY DETAILS
        </ThemedText>
        <Input
          label="Diagnostic Laboratory Name"
          required
          value={labName}
          onChangeText={setLabName}
          placeholder="e.g. Hi-Precision Diagnostics / St. Luke's"
        />

        <View style={styles.fieldBlock}>
          <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
            Result File Attachment * (PDF, JPEG, PNG)
          </ThemedText>
          {pickedFile ? (
            <View style={styles.pickedFileBox}>
              <View style={styles.pickedFileCard}>
                <View style={styles.pickedFileInfo}>
                  <Icon
                    name={docType === 'PDF' ? 'file' : 'camera'}
                    size={theme.sizes.iconMd}
                    color={theme.colors.primary}
                  />
                  <View style={styles.pickedFileTextCol}>
                    <ThemedText variant="bodyBold" color={theme.colors.text} numberOfLines={1}>
                      {pickedFile.name}
                    </ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      {pickedFile.size ? `${(pickedFile.size / 1024).toFixed(1)} KB • ` : ''}
                      Ready to attach
                    </ThemedText>
                  </View>
                </View>
                <View style={styles.pickedFileActions}>
                  <Button
                    variant="secondary"
                    size="xs"
                    title="Change"
                    disabled={picking || saving}
                    onPress={handlePick}
                  />
                  <Button
                    variant="dangerOutline"
                    size="xs"
                    title="Remove"
                    disabled={saving}
                    onPress={() => setPickedFile(null)}
                  />
                </View>
              </View>

              <View style={styles.classificationRow}>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  Document Format:
                </ThemedText>
                <View style={styles.formatChipRow}>
                  {(['PDF', 'Photo'] as const).map((fmt) => (
                    <Chip
                      key={fmt}
                      label={fmt === 'PDF' ? 'Official PDF' : 'Scanned Photo'}
                      selected={docType === fmt}
                      tone="primary"
                      size="sm"
                      onPress={() => setDocType(fmt)}
                    />
                  ))}
                </View>
              </View>
            </View>
          ) : (
            <Pressable
              style={styles.pickFileBtn}
              onPress={handlePick}
              disabled={picking || saving}
            >
              <Icon name="upload" size={theme.sizes.iconMd} color={theme.colors.primaryDark} />
              <ThemedText variant="bodyBold" color={theme.colors.primaryDark}>
                {picking ? 'Opening File Browser...' : 'Select Result Document (PDF / Photo)'}
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                PDF, JPG, or PNG up to 15 MB • Auto-detected format
              </ThemedText>
            </Pressable>
          )}
        </View>

        <Input
          label="Clinical Notes / Findings Summary"
          value={notes}
          onChangeText={setNotes}
          placeholder="Pathologist findings, reference range values, notes..."
          multiline
        />
      </View>
    </Modal>
  );
}
