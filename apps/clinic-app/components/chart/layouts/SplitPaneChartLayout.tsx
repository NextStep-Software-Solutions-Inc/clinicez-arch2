import React, { useEffect, useMemo } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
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
import type { IconName } from '../../ui/Icon';
import type { TabOption } from '../../ui/Tabs';
import { useBreakpoint } from '../../../utils/useBreakpoint';
import { formatCompressedLongAge } from '../../../utils/age';
import { formatPhilHealthPin, formatBloodTypeLabel } from '../PatientSummarySpine';
import { selectLatestMeasuredVitals } from '../vitalsSelector';
import { formatVitalsRecordedTimestamp, isPatientCloudAccountLinked } from '../../../services/clinicService';
import ChartLayoutSwitcher from '../ChartLayoutSwitcher';
import ChartTabContentView from '../ChartTabContentView';
import { PatientAvatar } from '../../patient/PatientAvatar';
import {
  CHART_TABS,
  DENTAL_CHART_TAB,
  type ChartLayoutProps,
  type ChartTab,
} from '../types';

interface NavItemMeta {
  tab: ChartTab;
  label: string;
  icon: IconName;
  getCount?: (chart: any, attachments?: any[]) => number | undefined;
}

const SPLIT_NAV_LONG_LABELS: Partial<Record<ChartTab, string>> = {
  summary: 'Executive Summary',
  vitals: 'Vitals & Exams',
  encounters: 'Encounters Timeline',
  diagnostics: 'Diagnostic Labs',
  procedures: 'Nursing Procedures',
  immunizations: 'Vaccines & Immunization',
};

const SPLIT_NAV_COUNTS: Partial<
  Record<ChartTab, (chart: any, attachments?: any[]) => number | undefined>
> = {
  vitals: (chart) => chart?.vitalsHistory?.length,
  encounters: (chart) => chart?.consultations?.length,
  diagnostics: (chart) => chart?.labOrdersHistory?.length,
  procedures: (chart) => chart?.proceduresHistory?.length,
  immunizations: (chart) => chart?.immunizations?.length,
  vault: (_, attachments) => attachments?.length,
  documents: (chart) =>
    ((chart?.medicalCertificates?.length ?? 0) + (chart?.referralLetters?.length ?? 0)) || undefined,
  dental: (chart) => chart?.dentalTeeth?.length || chart?.dentalChart?.teeth?.length,
};

function toSplitNavItem(option: TabOption<ChartTab>): NavItemMeta {
  return {
    tab: option.value,
    label: SPLIT_NAV_LONG_LABELS[option.value] ?? option.label,
    icon: option.icon ?? 'folder',
    getCount: SPLIT_NAV_COUNTS[option.value],
  };
}

export const DENTAL_NAV_ITEM: NavItemMeta = toSplitNavItem(DENTAL_CHART_TAB);

export default function SplitPaneChartLayout(props: ChartLayoutProps) {
  const {
    patient,
    patientChart,
    patientAttachments = [],
    activeTab,
    onTabChange,
    onClose,
    onRefreshChart,
    onEditDemographics,
    onUnlinkCloudAccount,
    currentLayout,
    onSwitchLayout,
    loadingChart,
  } = props;

  const { isCompact } = useBreakpoint();

  useEffect(() => {
    ensureChartMotionStyles();
  }, []);

  const navItems = useMemo<readonly NavItemMeta[]>(() => {
    const sourceTabs =
      props.availableTabs && props.availableTabs.length > 0
        ? props.availableTabs
        : CHART_TABS;
    return sourceTabs.map(toSplitNavItem);
  }, [props.availableTabs]);

  const formattedPin = patient ? formatPhilHealthPin(patient.philHealthNumber) : null;
  const activeNavItem = navItems.find((item: NavItemMeta) => item.tab === activeTab);
  const allergies = patientChart?.allergies || [];
  const latestVitals = selectLatestMeasuredVitals(patientChart?.vitalsHistory);
  const latestVitalsTimestampLabel = formatVitalsRecordedTimestamp(latestVitals?.recordedAt);
  const resolvedClinicEzId =
    patient?.clinicEzId?.trim() || patientChart?.demographics?.clinicEzId?.trim() || null;
  const isCloudLinked = isPatientCloudAccountLinked({
    clinicEzId: resolvedClinicEzId,
    syncPatientId: patient?.syncPatientId ?? patientChart?.demographics?.syncPatientId,
  });

  return (
    <View
      style={styles.overlay}
      {...(Platform.OS === 'web'
        ? ({ dataSet: { chartOverlayEnter: 'true' } } as Record<string, unknown>)
        : null)}
    >
      <View
        style={styles.workstation}
        aria-modal={true}
        accessibilityLabel={`Clinical Workstation for ${patient?.fullName || 'Patient'}`}
      >
        {/* ========================================================================= */}
        {/* LEFT COLUMN: PERSISTENT CLINICAL SIDEBAR RAIL                             */}
        {/* ========================================================================= */}
        <View
          style={[styles.sidebarRail, isCompact && styles.sidebarRailCompact]}
          {...(Platform.OS === 'web'
            ? ({ dataSet: { chartSplitRailEnter: 'true' } } as Record<string, unknown>)
            : null)}
        >
          <ScrollView
            style={styles.sidebarScroll}
            contentContainerStyle={styles.sidebarContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Patient Profile Card */}
            {patient ? (
              <View style={styles.patientProfileCard}>
                <PatientAvatar
                  avatarUrl={patient.avatarUrl ?? patientChart?.demographics?.avatarUrl}
                  initials={(patient.firstName?.[0] || 'P') + (patient.lastName?.[0] || '')}
                  size={56}
                  containerStyle={styles.avatarContainer}
                  textVariant="title"
                  textColor={theme.colors.onPrimary}
                />

                <ThemedText variant="title" color={theme.colors.text} numberOfLines={2} style={styles.patientName}>
                  {patient.fullName}
                </ThemedText>

                <View style={styles.identityDetails}>
                  <View style={styles.identityRow}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      MRN:
                    </ThemedText>
                    <ThemedText
                      variant="captionBold"
                      color={theme.colors.text}
                      numberOfLines={1}
                      style={styles.identityValue}
                    >
                      {patient.patientCode || '—'}
                    </ThemedText>
                  </View>

                  {resolvedClinicEzId ? (
                    <View style={styles.identityRow}>
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>
                        ClinicEZ ID:
                      </ThemedText>
                      <Badge label={resolvedClinicEzId} variant="primary" size="sm" icon="link" />
                    </View>
                  ) : isCloudLinked ? (
                    <View style={styles.identityRow}>
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>
                        Cloud Link:
                      </ThemedText>
                      <Badge label="Cloud Linked" variant="primary" size="sm" icon="link" />
                    </View>
                  ) : null}

                  <View style={styles.identityRow}>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      Demographics:
                    </ThemedText>
                    <ThemedText
                      variant="caption"
                      color={theme.colors.text}
                      numberOfLines={1}
                      style={styles.identityValue}
                    >
                      {patient.dateOfBirth
                        ? `${formatCompressedLongAge(patient.dateOfBirth)}, ${patient.sex}`
                        : `${patient.age ? `${patient.age}Y, ` : ''}${patient.sex}`}
                    </ThemedText>
                  </View>

                  {formattedPin ? (
                    <View style={styles.identityRow}>
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>
                        PHIC:
                      </ThemedText>
                      <ThemedText
                        variant="caption"
                        color={theme.colors.text}
                        numberOfLines={1}
                        style={styles.identityValue}
                      >
                        {formattedPin}
                      </ThemedText>
                    </View>
                  ) : null}
                </View>

                <View style={styles.badgeRow}>
                  {patient.verificationStatus === 'Verified' ? (
                    <Badge label="Verified" variant="success" size="sm" icon="checkCircle" />
                  ) : (
                    <Badge label="Unverified" variant="warning" size="sm" icon="alert" />
                  )}
                  {formatBloodTypeLabel(patient.bloodType || patientChart?.demographics?.bloodType) ? (
                    <Badge label={`Type ${formatBloodTypeLabel(patient.bloodType || patientChart?.demographics?.bloodType)}`} variant="neutral" size="sm" icon="droplet" />
                  ) : null}
                </View>
              </View>
            ) : null}

            {/* Critical Allergy & Alert Banner */}
            <View style={styles.sectionHeader}>
              <Icon name="shieldAlert" size={14} color={theme.colors.emergencyText} />
              <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.sectionTitle}>
                CLINICAL ALERTS
              </ThemedText>
            </View>
            <View style={allergies.length > 0 ? styles.alertBox : styles.nkdaBox}>
              {allergies.length > 0 ? (
                allergies.map((all, i) => (
                  <View key={i} style={styles.allergyItem}>
                    <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
                    <ThemedText variant="captionBold" color={theme.colors.emergencyText} style={styles.allergyText}>
                      ALLERGY: {all.allergen}
                    </ThemedText>
                  </View>
                ))
              ) : (
                <View style={styles.allergyItem}>
                  <Icon name="checkCircle" size={theme.sizes.iconSm} color={theme.colors.successText} />
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    No known drug allergies (NKDA)
                  </ThemedText>
                </View>
              )}
            </View>

            {/* Latest Vitals Snapshot */}
            {latestVitals ? (
              <Pressable
                onPress={() =>
                  props.onNavigateToVitalsSection
                    ? props.onNavigateToVitalsSection('vitals')
                    : onTabChange('vitals')
                }
                accessibilityRole="button"
                accessibilityLabel="Open vitals history and trends"
                {...(Platform.OS === 'web'
                  ? ({ dataSet: { chartInteractive: 'true' } } as Record<string, unknown>)
                  : null)}
                style={({ pressed, hovered }: any) => [
                  styles.vitalsSnapshotBtn,
                  hovered && styles.vitalsSnapshotHovered,
                  pressed && styles.vitalsSnapshotPressed,
                ]}
              >
                <View style={[styles.sectionHeader, styles.vitalsSectionHeader]}>
                  <View style={styles.vitalsHeaderLeft}>
                    <Icon name="heartPulse" size={14} color={theme.colors.primary} />
                    <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.sectionTitle}>
                      LATEST VITALS
                    </ThemedText>
                  </View>
                  <View style={styles.vitalsTrendsHint}>
                    <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                      Trends
                    </ThemedText>
                    <Icon name="arrowRight" size={12} color={theme.colors.primaryDark} />
                  </View>
                </View>
                <View style={styles.vitalsBoxWrapper}>
                  <View style={styles.vitalsBoxRow}>
                    <View style={styles.vitalMetric}>
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>BP</ThemedText>
                      <ThemedText variant="smallBold" color={theme.colors.text}>
                        {latestVitals.systolicBp && latestVitals.diastolicBp
                          ? `${latestVitals.systolicBp}/${latestVitals.diastolicBp}`
                          : '—'}
                      </ThemedText>
                    </View>
                    <View style={styles.vitalMetric}>
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>HR</ThemedText>
                      <ThemedText variant="smallBold" color={theme.colors.text}>
                        {latestVitals.heartRateBpm ? `${latestVitals.heartRateBpm} bpm` : '—'}
                      </ThemedText>
                    </View>
                    <View style={styles.vitalMetric}>
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>Temp</ThemedText>
                      <ThemedText variant="smallBold" color={theme.colors.text}>
                        {latestVitals.temperatureCelsius ? `${latestVitals.temperatureCelsius}°C` : '—'}
                      </ThemedText>
                    </View>
                    <View style={styles.vitalMetric}>
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>SpO2</ThemedText>
                      <ThemedText variant="smallBold" color={theme.colors.text}>
                        {latestVitals.oxygenSaturationPercent ? `${latestVitals.oxygenSaturationPercent}%` : '—'}
                      </ThemedText>
                    </View>
                  </View>
                  {latestVitalsTimestampLabel ? (
                    <ThemedText
                      variant="caption"
                      color={theme.colors.textMuted}
                      numberOfLines={1}
                      style={styles.vitalsTimestamp}
                      testID="split-pane-latest-vitals-timestamp"
                    >
                      {latestVitalsTimestampLabel}
                      {latestVitals.recordedByNurseName ? ` by ${latestVitals.recordedByNurseName}` : ''}
                    </ThemedText>
                  ) : null}
                </View>
              </Pressable>
            ) : null}

            {/* Vertical Tab Navigation Rail */}
            <View style={styles.sectionHeader}>
              <Icon name="folder" size={14} color={theme.colors.textSecondary} />
              <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.sectionTitle}>
                CHART NAVIGATION
              </ThemedText>
            </View>
            <View style={styles.navCard}>
              <View style={styles.navList}>
                {navItems.map((item) => {
                  const isSelected = activeTab === item.tab;
                  const count = item.getCount?.(patientChart, patientAttachments);
                  return (
                    <Pressable
                      key={item.tab}
                      onPress={() => onTabChange(item.tab)}
                      {...(Platform.OS === 'web'
                        ? ({ dataSet: { chartInteractive: 'true' } } as Record<string, unknown>)
                        : null)}
                      style={({ pressed, hovered }: any) => [
                        styles.navItem,
                        hovered && !isSelected && styles.navItemHovered,
                        isSelected && styles.navItemActive,
                        pressed && styles.navItemPressed,
                      ]}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: isSelected }}
                      accessibilityLabel={item.label}
                    >
                      <View style={styles.navItemLeft}>
                        <Icon
                          name={item.icon}
                          size={theme.sizes.iconSm}
                          color={isSelected ? theme.colors.primaryDark : theme.colors.textSecondary}
                        />
                        <ThemedText
                          variant={isSelected ? 'smallBold' : 'small'}
                          color={isSelected ? theme.colors.primaryDark : theme.colors.text}
                          numberOfLines={1}
                          style={styles.navLabel}
                        >
                          {item.label}
                        </ThemedText>
                      </View>

                      {count !== undefined && count > 0 ? (
                        <View style={[styles.navBadge, isSelected && styles.navBadgeActive]}>
                          <ThemedText
                            variant="captionBold"
                            color={isSelected ? theme.colors.primaryDark : theme.colors.textSecondary}
                            style={styles.navBadgeText}
                          >
                            {count}
                          </ThemedText>
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </ScrollView>
        </View>

        {/* ========================================================================= */}
        {/* RIGHT COLUMN: EXPANSIVE CLINICAL WORKSPACE CANVAS                         */}
        {/* ========================================================================= */}
        <View style={styles.canvasContainer}>
          {/* Workstation Top Bar */}
          <View style={styles.canvasHeader}>
            <View style={styles.canvasHeaderLeft}>
              {props.canGoBackTab && props.onBackTab ? (
                <Button
                  variant="ghost"
                  size="sm"
                  icon="arrowLeft"
                  iconOnly
                  tooltip={
                    props.previousTabLabel
                      ? `Back to ${props.previousTabLabel}`
                      : 'Back to Summary'
                  }
                  accessibilityLabel={
                    props.previousTabLabel
                      ? `Back to ${props.previousTabLabel}`
                      : 'Back to previous section'
                  }
                  onPress={props.onBackTab}
                />
              ) : null}
              <View style={styles.canvasHeaderTitle}>
                <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                  Patient Chart
                </ThemedText>
                <ThemedText variant={isCompact ? 'title' : 'h2'} color={theme.colors.text} style={styles.canvasHeading}>
                  {activeNavItem?.label || 'Clinical View'}
                </ThemedText>
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  {(() => {
                    const base = `${patient?.fullName || 'Patient'} • Code: ${patient?.patientCode || '—'}`;
                    if (resolvedClinicEzId) return `${base} • ClinicEZ ID: ${resolvedClinicEzId}`;
                    if (isCloudLinked) return `${base} • Cloud Linked`;
                    return base;
                  })()}
                </ThemedText>
              </View>
            </View>

            <View style={styles.canvasHeaderActions}>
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

              <Button
                variant="ghost"
                size="sm"
                icon="close"
                iconOnly
                tooltip="Close chart"
                accessibilityLabel="Close Patient Chart"
                onPress={onClose}
              />
            </View>
          </View>

          {/* Active Tab Viewport */}
          <View style={styles.canvasViewport}>
            <ChartTabContentView {...props} />
          </View>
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
  },
  workstation: {
    width: '100%',
    height: '100%',
    backgroundColor: theme.colors.surface,
    flexDirection: 'row',
    overflow: 'hidden',
  },
  sidebarRail: {
    width: 310,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRightWidth: 1,
    borderRightColor: theme.colors.borderLight,
    display: 'flex',
    flexDirection: 'column',
  },
  sidebarRailCompact: {
    width: 260,
  },
  sidebarScroll: {
    flex: 1,
  },
  sidebarContent: {
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  patientProfileCard: {
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.xs,
    ...theme.shadows.sm,
  },
  avatarContainer: {
    width: 56,
    height: 56,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primaryDark,
    borderWidth: 2,
    borderColor: theme.colors.primaryLight,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: theme.spacing.sm,
  },
  patientName: {
    textAlign: 'center',
    fontWeight: '700',
    marginBottom: theme.spacing.xs,
  },
  identityDetails: {
    width: '100%',
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    gap: 4,
    marginTop: theme.spacing.xs,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
  identityValue: {
    flexShrink: 1,
    textAlign: 'right',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginTop: theme.spacing.sm,
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginTop: theme.spacing.sm,
    marginBottom: theme.spacing.xs,
    paddingHorizontal: theme.spacing.xs,
  },
  sectionTitle: {
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  alertBox: {
    backgroundColor: theme.colors.emergencyBg,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.emergencyBorder,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  nkdaBox: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.sm,
  },
  allergyItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  allergyText: {
    fontWeight: '600',
  },
  vitalsSnapshotBtn: {
    borderRadius: theme.radii.md,
  },
  vitalsSnapshotHovered: {
    opacity: 0.92,
  },
  vitalsSnapshotPressed: {
    opacity: 0.85,
  },
  vitalsSectionHeader: {
    justifyContent: 'space-between',
  },
  vitalsHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  vitalsTrendsHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  vitalsBoxWrapper: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
    ...theme.shadows.sm,
  },
  vitalsBoxRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  vitalsTimestamp: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.borderLight,
    paddingTop: theme.spacing.xs,
    textAlign: 'center',
  },
  vitalMetric: {
    alignItems: 'center',
    flex: 1,
  },
  navCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.xs,
    ...theme.shadows.sm,
  },
  navList: {
    gap: 2,
  },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: theme.colors.transparent,
  },
  navItemActive: {
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.primaryBorder,
    borderLeftWidth: 3,
    borderLeftColor: theme.colors.primary,
  },
  navItemHovered: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  navItemPressed: {
    backgroundColor: theme.colors.surfaceSubtle,
    opacity: 0.85,
  },
  navItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs + 2,
    flex: 1,
  },
  navLabel: {
    flexShrink: 1,
  },
  navBadge: {
    backgroundColor: theme.colors.surfaceSubtle,
    paddingHorizontal: theme.spacing.xs + 2,
    paddingVertical: 1,
    borderRadius: theme.radii.full,
    borderWidth: 1,
    borderColor: theme.colors.borderLight,
    minWidth: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navBadgeActive: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.primaryBorder,
  },
  navBadgeText: {
    fontWeight: '700',
  },
  canvasContainer: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: theme.colors.background,
  },
  canvasHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.xl,
    paddingVertical: theme.spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surface,
  },
  canvasHeaderLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    minWidth: 0,
    marginRight: theme.spacing.md,
  },
  canvasHeaderTitle: {
    flex: 1,
    minWidth: 0,
  },
  canvasHeading: {
    fontWeight: '700',
  },
  canvasHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  canvasViewport: {
    flex: 1,
    minHeight: 0,
    paddingHorizontal: theme.spacing.xl,
    paddingVertical: theme.spacing.md,
    backgroundColor: theme.colors.surface,
  },
});
