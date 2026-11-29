import React, { useEffect, useState, useCallback } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import ThemedText from './ui/ThemedText';
import Button from './ui/Button';
import Icon from './ui/Icon';
import Badge from './ui/Badge';
import Modal from './ui/Modal';
import { theme } from '../constants/theme';
import {
  CrashReport,
  clearLastCrashReport,
  formatCrashReport,
  getLastCrashReport,
  shareCrashReport,
  subscribeCrash,
} from '../services/crashReporter';
import { notify } from '../utils/feedback';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

/**
 * Checks on app startup if the app recovered from an unexpected crash or fatal exception.
 * If so, displays an unobtrusive alert bar allowing the user or clinician to inspect,
 * copy, and transmit the diagnostic log to developers/tech support immediately.
 */
export function CrashRecoveryBanner() {
  const [report, setReport] = useState<CrashReport | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    // 1. Check for last persisted crash report on mount
    const last = getLastCrashReport();
    if (last) {
      const elapsed = Date.now() - new Date(last.timestamp).getTime();
      if (elapsed < TWENTY_FOUR_HOURS_MS) {
        setReport(last);
      } else {
        clearLastCrashReport();
      }
    }

    // 2. Listen to active crash events
    return subscribeCrash((newReport) => {
      setReport(newReport);
    });
  }, []);

  const handleDismiss = useCallback(() => {
    clearLastCrashReport();
    setReport(null);
    setModalVisible(false);
  }, []);

  const handleShare = useCallback(async () => {
    if (!report) return;
    const ok = await shareCrashReport(report);
    if (ok) {
      setCopied(true);
      notify.success('Crash report copied to clipboard. Share this with support.');
      setTimeout(() => setCopied(false), 4000);
    }
  }, [report]);

  if (!report) return null;

  const formattedLog = formatCrashReport(report);

  return (
    <>
      {/* Edge-to-Edge Slim Alert Strip */}
      <View testID="crash-recovery-banner" style={styles.bannerContainer}>
        <View style={styles.bannerInner}>
          <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
          <View style={styles.bannerTextBlock}>
            <ThemedText variant="captionBold" color={theme.colors.emergencyText} numberOfLines={1}>
              Previous crash recovered: {report.name}
            </ThemedText>
            {report.message ? (
              <ThemedText
                variant="caption"
                color={theme.colors.textSecondary}
                numberOfLines={1}
                style={styles.bannerMessage}
              >
                — {report.message}
              </ThemedText>
            ) : null}
          </View>
          <View style={styles.bannerActions}>
            <Button
              title="View log"
              size="xs"
              variant="ghost"
              onPress={() => setModalVisible(true)}
            />
            <Button
              variant="ghost"
              size="xs"
              icon="close"
              iconOnly
              onPress={handleDismiss}
              accessibilityLabel="Dismiss crash banner"
            />
          </View>
        </View>
      </View>

      {/* Canonical Modal with full diagnostic details */}
      <Modal
        visible={modalVisible}
        onClose={() => setModalVisible(false)}
        title="Crash Diagnostics"
        subtitle="Share this technical report with support to resolve and patch the issue quickly."
        headerExtra={<Badge label="Diagnostic Report" variant="emergency" icon="alertCircle" />}
        maxWidth={760}
        testID="crash-diagnostics-modal"
        footer={
          <View style={styles.modalActions}>
            <Button
              title="Dismiss & clear"
              variant="secondary"
              onPress={handleDismiss}
            />
            <Button
              title={copied ? 'Copied to clipboard' : 'Copy / Share Diagnostic Report'}
              variant="primary"
              icon="copy"
              onPress={handleShare}
            />
          </View>
        }
      >
        <View style={styles.modalBody}>
          {/* Error metadata */}
          <View style={styles.metaRow}>
            <View style={styles.metaCol}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>Error Name:</ThemedText>
              <ThemedText variant="captionBold">{report.name}</ThemedText>
            </View>
            <View style={styles.metaCol}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>Platform:</ThemedText>
              <ThemedText variant="captionBold">{report.platform} (OS {report.osVersion})</ThemedText>
            </View>
            <View style={styles.metaCol}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>Workspace:</ThemedText>
              <ThemedText variant="captionBold">{report.workspace || '(none)'}</ThemedText>
            </View>
            <View style={styles.metaCol}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>Time:</ThemedText>
              <ThemedText variant="captionBold">{report.formattedTime}</ThemedText>
            </View>
          </View>

          {/* Diagnostic Log Viewer */}
          <ScrollView
            testID="crash-diagnostics-log"
            style={styles.logContainer}
            contentContainerStyle={styles.logContent}
          >
            <ThemedText selectable style={styles.logText}>
              {formattedLog}
            </ThemedText>
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  bannerContainer: {
    width: '100%',
    backgroundColor: theme.colors.emergencyBg,
    borderBottomColor: theme.colors.emergencyBorder,
    borderBottomWidth: theme.sizes.borderWidth,
    borderRadius: 0,
  },
  bannerInner: {
    width: '100%',
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  bannerTextBlock: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  bannerMessage: {
    flex: 1,
    minWidth: 0,
  },
  bannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 0,
  },
  modalBody: {
    width: '100%',
    gap: theme.spacing.lg,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.md,
  },
  metaCol: {
    minWidth: 140,
    gap: theme.spacing.xs / 2,
  },
  logContainer: {
    width: '100%',
    height: 320,
    backgroundColor: theme.colors.surfaceInverse,
    borderRadius: theme.radii.md,
  },
  logContent: {
    padding: theme.spacing.lg,
  },
  logText: {
    fontFamily: theme.fonts.mono['400'],
    fontSize: theme.fontSizes.xs,
    lineHeight: 19,
    color: theme.colors.textInverted,
  },
  modalActions: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
  },
});
