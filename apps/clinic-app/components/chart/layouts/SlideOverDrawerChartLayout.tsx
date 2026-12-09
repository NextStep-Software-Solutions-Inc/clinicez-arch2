import React, { useEffect } from 'react';
import {
  View,
  StyleSheet,
  Pressable,
  Platform,
} from 'react-native';
import { theme } from '../../../constants/theme';
import { ensureChartMotionStyles } from '../chartMotion';
import {
  ThemedText,
  Badge,
  Icon,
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

export default function SlideOverDrawerChartLayout(props: ChartLayoutProps) {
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

  const { isCompact } = useBreakpoint();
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
      style={styles.overlayContainer}
      {...(Platform.OS === 'web'
        ? ({ dataSet: { chartOverlayEnter: 'true' } } as Record<string, unknown>)
        : null)}
    >
      {/* Backdrop Area on the left: Clicking dismisses drawer back to queue */}
      {!isCompact && (
        <Pressable
          style={styles.backdropDismiss}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Dismiss chart drawer"
        >
          <View
            style={styles.backdropHint}
            {...(Platform.OS === 'web'
              ? ({ dataSet: { chartInteractive: 'true' } } as Record<string, unknown>)
              : null)}
          >
            <Icon name="arrowRight" size={theme.sizes.iconSm} color={theme.colors.onPrimary} />
            <ThemedText variant="caption" color={theme.colors.onPrimary} style={styles.backdropHintText}>
              Click to close chart
            </ThemedText>
          </View>
        </Pressable>
      )}

      {/* Right Docked Offcanvas Sheet */}
      <View
        style={[styles.drawerSheet, isCompact && styles.drawerSheetCompact]}
        aria-modal={true}
        accessibilityLabel={`Medical Chart Drawer for ${patient?.fullName || 'Patient'}`}
        {...(Platform.OS === 'web'
          ? ({ dataSet: { chartDrawerEnter: 'true' } } as Record<string, unknown>)
          : null)}
      >
        {/* ========================================================================= */}
        {/* DRAWER HEADER BAR                                                         */}
        {/* ========================================================================= */}
        <View style={[styles.drawerHeader, isCompact && styles.drawerHeaderCompact]}>
          <View style={styles.headerLeft}>
            <Button
              variant="ghost"
              size="sm"
              icon="close"
              iconOnly
              tooltip="Close drawer"
              accessibilityLabel="Close Drawer"
              onPress={onClose}
            />

            <View style={styles.titleBlock}>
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
                <View style={[styles.metaRow, isCompact && styles.metaRowCompact]}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {patient.patientCode || '—'}
                  </ThemedText>
                  {!isCompact ? (
                    <ThemedText variant="small" color={theme.colors.borderDark}>•</ThemedText>
                  ) : null}
                  <ThemedText variant="small" color={theme.colors.textSecondary}>
                    {patient.dateOfBirth
                      ? `${formatLongAge(patient.dateOfBirth)}, ${patient.sex}`
                      : `${patient.age ? `${patient.age} yrs, ` : ''}${patient.sex}`}
                  </ThemedText>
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
          </View>

          {/* Header Controls */}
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
          </View>
        </View>

        {/* ========================================================================= */}
        {/* COMPACT PATIENT SUMMARY SPINE (DEDUPLICATED FROM HEADER)                  */}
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
        {/* TAB BAR (CANONICAL UNDERLINE TABS)                                        */}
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
        {/* MAIN DRAWER CONTENT VIEWPORT                                              */}
        {/* ========================================================================= */}
        <View style={[styles.viewport, isCompact && styles.viewportCompact]}>
          <ChartTabContentView {...props} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlayContainer: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: theme.colors.overlay,
  },
  backdropDismiss: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  backdropHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.overlay,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderDark,
  },
  backdropHintText: {
    fontWeight: '600',
  },
  drawerSheet: {
    width: '75%',
    maxWidth: 1200,
    height: '100%',
    backgroundColor: theme.colors.surface,
    display: 'flex',
    flexDirection: 'column',
    shadowColor: theme.colors.shadow,
    shadowOffset: { width: -6, height: 0 },
    shadowOpacity: 0.2,
    shadowRadius: 18,
    elevation: 16,
    borderLeftWidth: theme.sizes.borderWidth,
    borderLeftColor: theme.colors.border,
  },
  drawerSheetCompact: {
    width: '100%',
    maxWidth: '100%',
    borderLeftWidth: 0,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.xl,
    paddingVertical: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surface,
  },
  drawerHeaderCompact: {
    paddingHorizontal: theme.spacing.md,
    alignItems: 'flex-start',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flex: 1,
    minWidth: 0,
    marginRight: theme.spacing.sm,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
  },
  headerEyebrow: {
    letterSpacing: 0.3,
    marginBottom: 1,
  },
  patientHeadline: {
    fontWeight: '700',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  metaRowCompact: {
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
