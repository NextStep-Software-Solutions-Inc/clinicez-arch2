import React, { useEffect, useState } from 'react';
import { View, StyleSheet, Platform } from 'react-native';
import { theme } from '../../../constants/theme';
import { ensureChartMotionStyles } from '../chartMotion';
import {
  ThemedText,
  Badge,
  Button,
} from '../../ui';
import Tabs from '../../ui/Tabs';
import { useBreakpoint } from '../../../utils/useBreakpoint';
import { formatLongAge } from '../../../utils/age';
import PatientSummarySpine, { formatBloodTypeLabel } from '../PatientSummarySpine';
import { selectLatestMeasuredVitals } from '../vitalsSelector';
import ChartLayoutSwitcher from '../ChartLayoutSwitcher';
import ChartTabContentView from '../ChartTabContentView';
import { CHART_TABS, type ChartLayoutProps } from '../types';
import { isPatientCloudAccountLinked } from '../../../services/clinicService';

export default function CenteredModalChartLayout(props: ChartLayoutProps) {
  const {
    patient,
    patientChart,
    loadingChart,
    activeTab,
    onTabChange,
    onClose,
    onRefreshChart,
    onEditDemographics,
    onUnlinkCloudAccount,
    currentLayout,
    onSwitchLayout,
  } = props;

  const [isMaximized, setIsMaximized] = useState(false);
  const { isCompact } = useBreakpoint();
  const isFullScreen = isMaximized || isCompact;
  const resolvedClinicEzId =
    patient?.clinicEzId?.trim() || patientChart?.demographics?.clinicEzId?.trim() || null;
  const isCloudLinked = isPatientCloudAccountLinked({
    clinicEzId: resolvedClinicEzId,
    syncPatientId: patient?.syncPatientId ?? patientChart?.demographics?.syncPatientId,
  });

  useEffect(() => {
    ensureChartMotionStyles();
  }, []);

  return (
    <View
      style={[styles.overlay, isFullScreen && styles.overlayFullScreen]}
      {...(Platform.OS === 'web'
        ? ({ dataSet: { chartOverlayEnter: 'true' } } as Record<string, unknown>)
        : null)}
    >
      <View
        style={[styles.modalCard, isFullScreen && styles.modalCardFullScreen]}
        aria-modal={true}
        accessibilityLabel={`Medical Chart for ${patient?.fullName || 'Patient'}`}
        {...(Platform.OS === 'web'
          ? ({ dataSet: { chartModalEnter: 'true' } } as Record<string, unknown>)
          : null)}
      >
        {/* ========================================================================= */}
        {/* WORKSTATION MODAL HEADER BAR                                              */}
        {/* ========================================================================= */}
        <View style={[styles.header, isCompact && styles.headerCompact]}>
          <View style={styles.headerTitleContainer}>
            {patient?.fullName ? (
              <>
                <ThemedText variant="captionBold" color={theme.colors.primaryDark} style={styles.headerEyebrow}>
                  Patient Chart
                </ThemedText>
                <ThemedText
                  variant={isCompact ? 'title' : 'h2'}
                  color={theme.colors.text}
                  numberOfLines={1}
                  style={styles.patientHeadline}
                >
                  {patient.fullName}
                </ThemedText>
              </>
            ) : (
              <ThemedText variant={isCompact ? 'title' : 'h2'} color={theme.colors.text}>
                Patient Chart
              </ThemedText>
            )}

            {patient ? (
              <View style={[styles.headerMetaRow, isCompact && styles.headerMetaRowCompact]}>
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  Code:{' '}
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {patient.patientCode || '—'}
                  </ThemedText>
                </ThemedText>
                {!isCompact ? (
                  <ThemedText variant="small" color={theme.colors.borderDark}>•</ThemedText>
                ) : null}
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  {patient.dateOfBirth
                    ? `${formatLongAge(patient.dateOfBirth)}, ${patient.sex}`
                    : `${patient.age ? `${patient.age} yrs, ` : ''}${patient.sex}`}
                </ThemedText>
                {patient.dateOfBirth ? (
                  <>
                    {!isCompact ? (
                      <ThemedText variant="small" color={theme.colors.borderDark}>•</ThemedText>
                    ) : null}
                    <ThemedText variant="small" color={theme.colors.textSecondary}>
                      DOB: {patient.dateOfBirth}
                    </ThemedText>
                  </>
                ) : null}
                {patient.verificationStatus === 'Verified' ? (
                  <Badge label="Verified" variant="success" size="sm" icon="checkCircle" />
                ) : (
                  <Badge label="Unverified" variant="warning" size="sm" icon="alert" />
                )}
                {formatBloodTypeLabel(patient.bloodType || patientChart?.demographics?.bloodType) ? (
                  <Badge label={formatBloodTypeLabel(patient.bloodType || patientChart?.demographics?.bloodType)!} variant="neutral" size="sm" icon="droplet" />
                ) : null}
                {resolvedClinicEzId ? (
                  <Badge
                    label={`ClinicEZ ID: ${resolvedClinicEzId}`}
                    variant="primary"
                    size="sm"
                    icon="link"
                  />
                ) : isCloudLinked ? (
                  <Badge label="Cloud Linked" variant="primary" size="sm" icon="link" />
                ) : null}
              </View>
            ) : null}
          </View>

          {/* Header Action Controls */}
          <View style={styles.headerActions}>
            {!isCompact ? (
              <ChartLayoutSwitcher
                currentLayout={currentLayout}
                onSwitchLayout={onSwitchLayout}
              />
            ) : null}

            {onUnlinkCloudAccount ? (
              <Button
                variant="ghost"
                size="sm"
                icon="unlink"
                iconOnly
                tooltip="Unlink ClinicEZ patient account"
                accessibilityLabel="Unlink ClinicEZ Patient Account"
                onPress={onUnlinkCloudAccount}
              />
            ) : isCloudLinked ? (
              <Button
                variant="ghost"
                size="sm"
                icon="link"
                iconOnly
                disabled
                tooltip={
                  resolvedClinicEzId
                    ? `Linked to ClinicEZ patient account (${resolvedClinicEzId})`
                    : 'Linked to ClinicEZ patient account'
                }
                accessibilityLabel="Linked to ClinicEZ Patient Account"
              />
            ) : null}

            <Button
              variant="ghost"
              size="sm"
              icon="edit"
              iconOnly
              tooltip="Edit demographics"
              accessibilityLabel="Edit Demographics"
              onPress={onEditDemographics}
            />

            {onRefreshChart ? (
              <Button
                variant="ghost"
                size="sm"
                icon="refresh"
                iconOnly
                tooltip="Refresh chart"
                accessibilityLabel="Refresh patient chart"
                loading={loadingChart}
                disabled={loadingChart}
                onPress={onRefreshChart}
              />
            ) : null}

            {!isCompact ? (
              <Button
                variant="ghost"
                size="sm"
                icon={isMaximized ? 'minimize' : 'maximize'}
                iconOnly
                tooltip={isMaximized ? 'Restore window' : 'Maximize window'}
                accessibilityLabel={isMaximized ? 'Restore chart window' : 'Maximize chart window'}
                onPress={() => setIsMaximized(!isMaximized)}
              />
            ) : null}

            <Button
              variant="ghost"
              size="sm"
              icon="close"
              iconOnly
              tooltip="Close chart"
              accessibilityLabel="Close medical chart"
              onPress={onClose}
            />
          </View>
        </View>

        {/* ========================================================================= */}
        {/* PATIENT CLINICAL SNAPSHOT SPINE (DEDUPLICATED FROM HEADER)                */}
        {/* ========================================================================= */}
        {patient ? (
          <View style={[styles.spineWrapper, isCompact && styles.spineWrapperCompact]}>
            <PatientSummarySpine
              patient={patient}
              chart={patientChart}
              vitals={selectLatestMeasuredVitals(patientChart?.vitalsHistory)}
              loading={loadingChart}
              hideIdentityHeader
              defaultCollapsed={isCompact || activeTab === 'summary' || activeTab === 'dental'}
              onPressRecordVitals={props.onPressRecordVitals}
              onPressViewVitalsHistory={() =>
                props.onNavigateToVitalsSection
                  ? props.onNavigateToVitalsSection('vitals')
                  : onTabChange('vitals')
              }
            />
          </View>
        ) : null}

        {/* ========================================================================= */}
        {/* TAB NAVIGATION BAR (CANONICAL UNDERLINE TABS)                             */}
        {/* ========================================================================= */}
        <View style={[styles.tabBarContainer, isCompact && styles.tabBarCompact]}>
          {props.canGoBackTab && props.onBackTab ? (
            <Button
              variant="ghost"
              size="sm"
              icon="arrowLeft"
              iconOnly
              tooltip={
                props.previousTabLabel
                  ? `Back to ${props.previousTabLabel}`
                  : 'Back to previous section'
              }
              accessibilityLabel={
                props.previousTabLabel
                  ? `Back to ${props.previousTabLabel}`
                  : 'Back to previous section'
              }
              onPress={props.onBackTab}
            />
          ) : null}
          <View style={styles.tabBarScrollWrap}>
            <Tabs
              variant="underline"
              size="md"
              autoRevealActive
              edgeFade
              constantLabelWeight
              options={props.availableTabs || CHART_TABS}
              value={activeTab}
              onChange={onTabChange}
            />
          </View>
        </View>

        {/* ========================================================================= */}
        {/* MAIN VIEWPORT: ACTIVE TAB CONTENT                                         */}
        {/* ========================================================================= */}
        <View style={[styles.viewport, isCompact && styles.viewportCompact]}>
          <ChartTabContentView {...props} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    justifyContent: 'center',
    alignItems: 'center',
    padding: theme.spacing.md,
  },
  overlayFullScreen: {
    padding: 0,
  },
  modalCard: {
    width: '95%',
    maxWidth: 1400,
    height: '92%',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    overflow: 'hidden',
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    display: 'flex',
    flexDirection: 'column',
    ...theme.shadows.lg,
  },
  modalCardFullScreen: {
    width: '100%',
    maxWidth: '100%',
    height: '100%',
    borderRadius: 0,
    borderWidth: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.xl,
    paddingVertical: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surface,
  },
  headerCompact: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    alignItems: 'flex-start',
  },
  headerTitleContainer: {
    flex: 1,
    minWidth: 0,
    marginRight: theme.spacing.sm,
  },
  headerEyebrow: {
    letterSpacing: 0.3,
    marginBottom: 1,
  },
  patientHeadline: {
    fontWeight: '700',
  },
  headerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  headerMetaRowCompact: {
    columnGap: theme.spacing.sm,
    rowGap: 3,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 0,
  },
  spineWrapper: {
    paddingHorizontal: theme.spacing.xl,
    paddingVertical: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceMuted,
  },
  spineWrapperCompact: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs + 2,
  },
  tabBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.xl,
    backgroundColor: theme.colors.surface,
  },
  tabBarCompact: {
    paddingHorizontal: theme.spacing.md,
  },
  tabBarScrollWrap: {
    flex: 1,
    minWidth: 0,
  },
  viewport: {
    flex: 1,
    minHeight: 0,
    paddingHorizontal: theme.spacing.xl,
    paddingVertical: theme.spacing.md,
    backgroundColor: theme.colors.background,
  },
  viewportCompact: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
  },
});
