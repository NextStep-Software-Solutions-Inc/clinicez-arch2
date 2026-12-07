import React, { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRoute, type StaticScreenProps } from '@react-navigation/native';
import Button from '@ui/Button';
import EmptyState from '@ui/EmptyState';
import { FilterChipBar, type FilterChipItem } from '@ui/FilterChipBar';
import ThemedText from '@ui/ThemedText';
import LogVitalsModal from 'components/home/LogVitalsModal';
import DetailScreenScaffold from 'components/layout/DetailScreenScaffold';
import { RecordSkeletonList } from 'components/records/RecordSkeletonList';
import {
  PatientVitalsOverview,
  PatientVitalsTableCompare,
  PatientVitalsTimeline,
  PatientVitalsTrendChart,
} from 'components/vitals';
import { PATIENT_METRIC_META } from 'components/vitals/vitalMetricMeta';
import { editorialType } from 'constants/editorialTypography';
import { useAuth } from 'contexts/AuthContext';
import { useAppTheme } from 'contexts/ThemeContext';
import { useBreakpoint } from 'hooks/useBreakpoint';
import { usePatientId } from 'hooks/usePatientId';
import {
  usePatientVitalsHistory,
  type PatientVitalsSourceFilter,
  type PatientVitalsStudioView,
} from 'hooks/usePatientVitalsHistory';
import type { LogPatientVitalsRequestDto } from 'services/api/homeApi';
import { logPatientVitals } from 'services/home/homeDashboardService';
import { dialog } from '@utils/dialog';
import {
  PLOTTABLE_VITAL_METRICS,
  type VitalMetricKey,
  type VitalTimeRange,
  type VitalTrendMetricKey,
} from '@shared/safe';

export type VitalSignsRouteParams = {
  initialMetric?: VitalTrendMetricKey | VitalMetricKey;
  initialView?: PatientVitalsStudioView;
};

type VitalSignsScreenProps = Partial<StaticScreenProps<VitalSignsRouteParams | undefined>>;

const VIEW_TABS: ReadonlyArray<{ key: PatientVitalsStudioView; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'trends', label: 'Trends' },
  { key: 'table', label: 'Table & Compare' },
  { key: 'timeline', label: 'Timeline' },
];

const VALID_VIEWS = new Set<string>(VIEW_TABS.map((t) => t.key));

function sanitizeInitialView(view: unknown): PatientVitalsStudioView | undefined {
  return typeof view === 'string' && VALID_VIEWS.has(view)
    ? (view as PatientVitalsStudioView)
    : undefined;
}

function sanitizeInitialMetric(metric: unknown): VitalTrendMetricKey | undefined {
  if (typeof metric !== 'string') return undefined;
  if (
    PLOTTABLE_VITAL_METRICS.includes(metric as VitalTrendMetricKey) &&
    Object.hasOwn(PATIENT_METRIC_META, metric)
  ) {
    return metric as VitalTrendMetricKey;
  }
  return undefined;
}

const TIME_RANGES: ReadonlyArray<FilterChipItem<VitalTimeRange>> = [
  { key: '7d', label: '7D' },
  { key: '30d', label: '30D' },
  { key: '90d', label: '90D' },
  { key: '1y', label: '1Y' },
  { key: 'all', label: 'All' },
];

export default function VitalSignsScreen(props?: VitalSignsScreenProps) {
  const hookRoute = useRoute<any>();
  const params = (props?.route?.params ?? hookRoute?.params ?? {}) as VitalSignsRouteParams;

  const patientId = usePatientId();
  const { getToken } = useAuth();
  const { colors, radii, spacing } = useAppTheme();
  const { isCompact, isDesktop } = useBreakpoint();
  const spanFooterButton = Platform.OS !== 'web' || isCompact;

  const {
    isLoading,
    error,
    allReadings,
    filteredReadings,
    hasPediatricGrowth,
    hasVisionAcuity,
    availableMetrics,
    insights,
    timeRange,
    setTimeRange,
    sourceFilter,
    setSourceFilter,
    clinicCount,
    selfCount,
    getSummaryStats,
    reload,
  } = usePatientVitalsHistory();

  const validInitialView = sanitizeInitialView(params.initialView);
  const validInitialMetric = sanitizeInitialMetric(params.initialMetric);

  const [activeView, setActiveView] = useState<PatientVitalsStudioView>(
    validInitialView ?? 'overview',
  );
  const [selectedMetric, setSelectedMetric] = useState<VitalTrendMetricKey>(
    validInitialMetric ?? 'bloodPressure',
  );
  const [logModalVisible, setLogModalVisible] = useState(false);
  const [isSavingVitals, setIsSavingVitals] = useState(false);

  useEffect(() => {
    if (validInitialView) {
      setActiveView(validInitialView);
    }
  }, [validInitialView]);

  useEffect(() => {
    if (validInitialMetric) {
      setSelectedMetric(validInitialMetric);
    }
  }, [validInitialMetric]);

  useEffect(() => {
    if (
      availableMetrics.length > 0 &&
      !availableMetrics.includes(selectedMetric) &&
      !validInitialMetric
    ) {
      setSelectedMetric(availableMetrics[0]);
    }
  }, [availableMetrics, selectedMetric, validInitialMetric]);

  const handleSelectMetricFromOverview = useCallback((metric: VitalTrendMetricKey) => {
    setSelectedMetric(metric);
    setActiveView('trends');
  }, []);

  const handleSaveVitals = useCallback(
    async (payload: LogPatientVitalsRequestDto) => {
      setIsSavingVitals(true);
      try {
        await logPatientVitals(getToken, patientId, payload);
        setLogModalVisible(false);
        await reload();
      } catch (err) {
        dialog.alert(
          'Unable to Save',
          err instanceof Error ? err.message : 'Please try saving your vital reading again.',
        );
      } finally {
        setIsSavingVitals(false);
      }
    },
    [getToken, patientId, reload],
  );

  const sourceChips: ReadonlyArray<FilterChipItem<PatientVitalsSourceFilter>> = [
    { key: 'all', label: 'All Sources', count: allReadings.length },
    { key: 'clinic', label: 'Clinic Verified', count: clinicCount },
    { key: 'self', label: 'Self-Logged', count: selfCount },
  ];

  const trendStats = getSummaryStats(selectedMetric);

  const footerNode =
    !isLoading && !error ? (
      <View
        style={[
          spanFooterButton ? styles.footerRowCompact : styles.footerRowDesktop,
          { gap: spacing.md },
        ]}
      >
        {!spanFooterButton ? (
          <View style={styles.footerSummary}>
            <ThemedText variant="body" color="text" style={editorialType.rowTitle}>
              {allReadings.length === 0
                ? 'Start your vitals log'
                : `${allReadings.length} ${allReadings.length === 1 ? 'reading' : 'readings'} tracked`}
            </ThemedText>
            <ThemedText variant="caption" color="textMuted" style={editorialType.subtitle}>
              {clinicCount} clinic verified · {selfCount} self-logged
            </ThemedText>
          </View>
        ) : null}
        <Button
          label="Log Vitals"
          variant="primary"
          size="md"
          shape="pill"
          fullWidth={spanFooterButton}
          style={spanFooterButton ? styles.footerBtnFull : undefined}
          onPress={() => setLogModalVisible(true)}
        />
      </View>
    ) : undefined;

  return (
    <DetailScreenScaffold
      headerTitle="Vital Signs Studio"
      maxWidth={isDesktop ? 1040 : 820}
      refreshing={false}
      onRefresh={() => void reload()}
      footer={footerNode}
    >
      <View style={{ gap: spacing.xl }}>
        {/* Open-Canvas Editorial Hero */}
        <View style={{ gap: spacing.xs }}>
          <ThemedText variant="caption" color="primaryText" style={editorialType.eyebrow}>
            CLINICAL VITALS & TELEMETRY
          </ThemedText>
          <ThemedText variant="h1" color="text" style={editorialType.hero}>
            Vital Signs Studio
          </ThemedText>
          <ThemedText variant="body" color="textSecondary" style={editorialType.body}>
            Clinic checkups and self-logged readings in one calm timeline.
          </ThemedText>
        </View>

        {isLoading ? (
          <RecordSkeletonList count={4} />
        ) : error ? (
          <EmptyState
            icon="alert"
            title="Could Not Load Vitals"
            message={error}
            actionLabel="Try Again"
            onActionPress={() => void reload()}
          />
        ) : allReadings.length === 0 ? (
          <EmptyState
            icon="heartPulse"
            title="No Vital Signs Recorded Yet"
            message="Readings recorded during clinic visits or logged by you will appear here with easy-to-read trends."
            actionLabel="Log Your First Reading"
            onActionPress={() => setLogModalVisible(true)}
          />
        ) : (
          <View style={{ gap: spacing.lg }}>
            {/* Pill-Track Presentation Switcher */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={isDesktop ? styles.viewSwitcherAlignStart : undefined}
              contentContainerStyle={[
                styles.viewSwitcherTrack,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderRadius: radii.full,
                  padding: spacing.xxs,
                  gap: spacing.xxs,
                },
              ]}
            >
              {VIEW_TABS.map((tab) => {
                const isActive = activeView === tab.key;
                return (
                  <Pressable
                    key={tab.key}
                    onPress={() => setActiveView(tab.key)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: isActive }}
                    style={[
                      styles.viewTab,
                      {
                        backgroundColor: isActive ? colors.primary : colors.transparent,
                        borderRadius: radii.full,
                        paddingHorizontal: isDesktop ? spacing.lg : spacing.sm,
                        paddingVertical: spacing.sm,
                      },
                    ]}
                  >
                    <ThemedText
                      variant="small"
                      color={isActive ? 'onPrimary' : 'textSecondary'}
                      style={editorialType.actionLabel}
                    >
                      {tab.label}
                    </ThemedText>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Time Range & Source Filters */}
            <View style={{ gap: spacing.sm }}>
              <FilterChipBar<VitalTimeRange>
                items={TIME_RANGES}
                selectedKey={timeRange}
                onSelect={setTimeRange}
              />
              <FilterChipBar<PatientVitalsSourceFilter>
                items={sourceChips}
                selectedKey={sourceFilter}
                onSelect={setSourceFilter}
                showZeroCount={false}
              />
            </View>

            {/* Active Filter Empty Window Notice */}
            {filteredReadings.length === 0 ? (
              <EmptyState
                icon="filter"
                title="No Readings in This Filter"
                message="Try expanding your time range or switching to All Sources to view earlier readings."
                actionLabel="Show All Readings"
                onActionPress={() => {
                  setTimeRange('all');
                  setSourceFilter('all');
                }}
              />
            ) : activeView === 'overview' ? (
              <PatientVitalsOverview
                readings={filteredReadings}
                insights={insights}
                hasPediatricGrowth={hasPediatricGrowth}
                hasVisionAcuity={hasVisionAcuity}
                onSelectMetric={handleSelectMetricFromOverview}
                onLogVitals={() => setLogModalVisible(true)}
              />
            ) : activeView === 'trends' ? (
              <PatientVitalsTrendChart
                readings={filteredReadings}
                selectedMetric={selectedMetric}
                onSelectMetric={setSelectedMetric}
                availableMetrics={
                  availableMetrics.length > 0 ? availableMetrics : [selectedMetric]
                }
                stats={trendStats}
              />
            ) : activeView === 'table' ? (
              <PatientVitalsTableCompare readings={filteredReadings} />
            ) : (
              <PatientVitalsTimeline
                readings={filteredReadings}
                onLogVitals={() => setLogModalVisible(true)}
              />
            )}
          </View>
        )}
      </View>

      <LogVitalsModal
        visible={logModalVisible}
        isSubmitting={isSavingVitals}
        onClose={() => setLogModalVisible(false)}
        onSubmit={handleSaveVitals}
      />
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  viewSwitcherAlignStart: {
    alignSelf: 'flex-start',
  },
  viewSwitcherTrack: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  viewTab: {},
  footerRowDesktop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  footerRowCompact: {
    flexDirection: 'column',
    alignItems: 'stretch',
    width: '100%',
  },
  footerBtnFull: {
    width: '100%',
    alignSelf: 'stretch',
  },
  footerSummary: {
    flex: 1,
    gap: 2,
  },
});
