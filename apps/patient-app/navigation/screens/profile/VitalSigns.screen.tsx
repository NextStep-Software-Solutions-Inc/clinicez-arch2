import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRoute, type StaticScreenProps } from '@react-navigation/native';
import Button from '@ui/Button';
import EmptyState from '@ui/EmptyState';
import { FilterChipBar, type FilterChipItem } from '@ui/FilterChipBar';
import { AppIcon } from '@ui/Icon';
import ThemedText from '@ui/ThemedText';
import LogVitalsModal from 'components/home/LogVitalsModal';
import Screen from 'components/layout/Screen';
import { RecordSkeletonList } from 'components/records/RecordSkeletonList';
import {
  PatientVitalsOverview,
  PatientVitalsTableCompare,
  PatientVitalsTimeline,
  PatientVitalsTrendChart,
} from 'components/vitals';
import { PATIENT_METRIC_META } from 'components/vitals/vitalMetricMeta';
import { useAuth } from 'contexts/AuthContext';
import { useAppTheme } from 'contexts/ThemeContext';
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

  return (
    <Screen width="content" scroll={true} padded={true} onRefresh={() => void reload()} refreshing={false}>
      <View style={{ gap: spacing.md }}>
        {/* Header Bar */}
        <View style={[styles.headerRow, { gap: spacing.sm }]}>
          <View style={{ flex: 1, gap: spacing.xxs }}>
            <ThemedText variant="h2" color="text">
              Vital Signs Studio
            </ThemedText>
            <ThemedText variant="small" color="textSecondary">
              Clinic checkups and self-logged readings in one calm timeline
            </ThemedText>
          </View>
          <Button
            label="Log Vitals"
            icon="plus"
            size="sm"
            variant="primary"
            onPress={() => setLogModalVisible(true)}
          />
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
          <View style={{ gap: spacing.md }}>
            {/* Presentation Switcher */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={[styles.viewSwitcher, { gap: spacing.xs }]}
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
                        backgroundColor: isActive ? colors.primary : colors.card,
                        borderColor: isActive ? colors.primary : colors.border,
                        borderRadius: radii.md,
                        paddingHorizontal: spacing.md,
                        paddingVertical: spacing.sm,
                      },
                    ]}
                  >
                    <ThemedText
                      variant="smallBold"
                      color={isActive ? 'onPrimary' : 'textSecondary'}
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
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
  },
  viewSwitcher: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  viewTab: {
    borderWidth: 1,
  },
});
