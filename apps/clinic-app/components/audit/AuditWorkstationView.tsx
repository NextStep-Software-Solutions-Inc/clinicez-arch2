import React, { useState, useCallback, useMemo, useRef } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Pressable,
  Platform,
  NativeSyntheticEvent,
  NativeScrollEvent,
} from 'react-native';
import { theme } from '../../constants/theme';
import {
  ErrorState,
  StatCard,
  SkeletonStat,
  AnimatedChartPanel,
  DateRangePickerModal,
} from '../ui';
import { useAuth, usePermission } from '../../context/AuthContext';
import { useClinic } from '../../context/ClinicContext';
import { PERMISSIONS } from '../../constants/permissions';
import { useAuditLogs } from '../../hooks/useAuditLogs';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useBreakpoint } from '../../utils/useBreakpoint';
import AuditFilterBar, { DATE_PRESETS } from './AuditFilterBar';
import AuditTable from './AuditTable';
import AuditInspectionDrawer from './AuditInspectionDrawer';
import AuditExportModal from './AuditExportModal';
import AuditFilterMoreSheet from './AuditFilterMoreSheet';
import type { ClinicAuditEntryDto, AuditDatePreset } from '../../services/clinicService';

export interface AuditWorkstationViewProps {
  embeddedInSettings?: boolean;
  navigation?: any;
}

export function AuditWorkstationView({
  embeddedInSettings = false,
  navigation,
}: AuditWorkstationViewProps) {
  const { user } = useAuth();
  const { dateFormat, timeFormat, timeZoneId } = useClinic();
  const { isCompact, isDesktop } = useBreakpoint();
  const canRead = usePermission(PERMISSIONS.auditRead) || user?.role === 'Admin';
  const canExport = usePermission(PERMISSIONS.auditExport) || user?.role === 'Admin';

  const [selectedEntry, setSelectedEntry] = useState<ClinicAuditEntryDto | null>(null);
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);
  const [isDateRangeModalOpen, setIsDateRangeModalOpen] = useState<boolean>(false);
  const [isMoreFiltersSheetOpen, setIsMoreFiltersSheetOpen] = useState<boolean>(false);

  // Virtualization & scroll tracking state
  const [scrollY, setScrollY] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(800);
  const [listTopOffset, setListTopOffset] = useState(0);
  const lastScrollYRef = useRef(0);
  const viewportHeightRef = useRef(800);
  const scrollViewRef = useRef<ScrollView>(null);

  // Unified Persistence & Deep Linking for Audit Filters
  const [persistedCategory, setPersistedCategory] = usePersistedTab<string>({
    storageKey: 'clinicez_audit_category',
    allowedValues: [
      'All',
      'Security',
      'Operations',
      'Billing',
      'Clinical Access',
      'PhilHealth Yakap',
      'Clinical',
      'PhilHealth',
    ],
    defaultValue: 'All',
    queryParam: 'category',
    pathnameMatcher: (p) => (p || '').includes('audit') || (p || '').includes('settings'),
    omitDefaultFromUrl: true,
    navigation,
  });

  const [persistedSeverity, setPersistedSeverity] = usePersistedTab<string>({
    storageKey: 'clinicez_audit_severity',
    allowedValues: ['All', 'Emergency', 'Urgent', 'Routine'],
    defaultValue: 'All',
    queryParam: 'severity',
    pathnameMatcher: (p) => (p || '').includes('audit') || (p || '').includes('settings'),
    omitDefaultFromUrl: true,
    navigation,
  });

  const [persistedSearch, setPersistedSearch] = usePersistedTab<string>({
    storageKey: 'clinicez_audit_search',
    defaultValue: '',
    queryParam: 'q',
    queryParamAliases: ['search'],
    pathnameMatcher: (p) => (p || '').includes('audit') || (p || '').includes('settings'),
    omitDefaultFromUrl: true,
    allowEmpty: true,
    navigation,
  });

  const [persistedDatePreset, setPersistedDatePreset] = usePersistedTab<AuditDatePreset>({
    storageKey: 'clinicez_audit_date_preset',
    allowedValues: ['today', '24h', '7d', '30d', 'all', 'custom'],
    defaultValue: '7d',
    queryParam: 'preset',
    pathnameMatcher: (p) => (p || '').includes('audit') || (p || '').includes('settings'),
    omitDefaultFromUrl: true,
    navigation,
  });

  const [persistedStartDate, setPersistedStartDate] = usePersistedTab<string>({
    storageKey: 'clinicez_audit_start_date',
    defaultValue: '',
    queryParam: 'start',
    queryParamAliases: ['startDate'],
    pathnameMatcher: (p) => (p || '').includes('audit') || (p || '').includes('settings'),
    omitDefaultFromUrl: true,
    allowEmpty: true,
    navigation,
  });

  const [persistedEndDate, setPersistedEndDate] = usePersistedTab<string>({
    storageKey: 'clinicez_audit_end_date',
    defaultValue: '',
    queryParam: 'end',
    queryParamAliases: ['endDate'],
    pathnameMatcher: (p) => (p || '').includes('audit') || (p || '').includes('settings'),
    omitDefaultFromUrl: true,
    allowEmpty: true,
    navigation,
  });

  const {
    items,
    loading,
    refreshing,
    loadingEarlier,
    error,
    dateRangeError,
    totalCount,
    category,
    setCategory,
    severity,
    setSeverity,
    search,
    setSearch,
    datePreset,
    applyDatePreset,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    resetFilters,
    hasMore,
    pageNumber,
    hasPreviousPage,
    hasNextPage,
    goToNextPage,
    goToPreviousPage,
    loadEarlierStream,
    refresh,
    selectedDetail,
    loadingDetail,
    detailError,
    openDetail,
    closeDetail,
    isExporting,
    exportLogs,
  } = useAuditLogs({
    canRead,
    initialCategory: persistedCategory,
    initialSeverity: persistedSeverity,
    initialDatePreset: persistedDatePreset,
    initialSearch: persistedSearch,
    initialStartDate: persistedDatePreset === 'custom' ? persistedStartDate || undefined : undefined,
    initialEndDate: persistedDatePreset === 'custom' ? persistedEndDate || undefined : undefined,
  });

  const handleSelectCategory = useCallback(
    (cat: string) => {
      setCategory(cat);
      setPersistedCategory(cat);
    },
    [setCategory, setPersistedCategory],
  );

  const handleSeverityFilterChange = useCallback(
    (sev: string) => {
      setSeverity(sev);
      setPersistedSeverity(sev);
    },
    [setSeverity, setPersistedSeverity],
  );

  const handleSearchChange = useCallback(
    (text: string) => {
      setSearch(text);
      setPersistedSearch(text);
    },
    [setSearch, setPersistedSearch],
  );

  const handleDatePresetChange = useCallback(
    (preset: AuditDatePreset) => {
      applyDatePreset(preset);
      setPersistedDatePreset(preset);
      if (preset !== 'custom') {
        setPersistedStartDate('');
        setPersistedEndDate('');
      }
    },
    [applyDatePreset, setPersistedDatePreset, setPersistedStartDate, setPersistedEndDate],
  );

  const handleStartDateChange = useCallback(
    (d: string) => {
      setStartDate(d);
      setPersistedDatePreset('custom');
      setPersistedStartDate(d);
    },
    [setStartDate, setPersistedDatePreset, setPersistedStartDate],
  );

  const handleEndDateChange = useCallback(
    (d: string) => {
      setEndDate(d);
      setPersistedDatePreset('custom');
      setPersistedEndDate(d);
    },
    [setEndDate, setPersistedDatePreset, setPersistedEndDate],
  );

  const handleApplyDateRange = useCallback(
    (start: string, end: string) => {
      if (!start && !end) {
        handleDatePresetChange('all');
        return;
      }
      applyDatePreset('custom');
      setPersistedDatePreset('custom');
      setStartDate(start);
      setEndDate(end);
      setPersistedStartDate(start);
      setPersistedEndDate(end);
    },
    [
      handleDatePresetChange,
      applyDatePreset,
      setPersistedDatePreset,
      setStartDate,
      setEndDate,
      setPersistedStartDate,
      setPersistedEndDate,
    ],
  );

  const handleResetFilters = useCallback(() => {
    resetFilters();
    setPersistedCategory('All');
    setPersistedSeverity('All');
    setPersistedSearch('');
    setPersistedDatePreset('7d');
    setPersistedStartDate('');
    setPersistedEndDate('');
  }, [
    resetFilters,
    setPersistedCategory,
    setPersistedSeverity,
    setPersistedSearch,
    setPersistedDatePreset,
    setPersistedStartDate,
    setPersistedEndDate,
  ]);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;

      // Update scroll position for virtualizer (throttled to 25px steps to avoid unnecessary re-renders)
      const currentY = Math.max(0, contentOffset.y);
      if (Math.abs(currentY - lastScrollYRef.current) >= 25 || currentY === 0) {
        lastScrollYRef.current = currentY;
        setScrollY(currentY);
      }
      if (
        layoutMeasurement.height > 0 &&
        Math.abs(layoutMeasurement.height - viewportHeightRef.current) >= 50
      ) {
        viewportHeightRef.current = layoutMeasurement.height;
        setViewportHeight(layoutMeasurement.height);
      }

      // Near-bottom detection for infinite scroll
      const isNearBottom = layoutMeasurement.height + contentOffset.y >= contentSize.height - 350;
      if (isNearBottom && hasMore && !loadingEarlier && !loading) {
        loadEarlierStream();
      }
    },
    [hasMore, loadingEarlier, loading, loadEarlierStream],
  );

  const handleInspect = useCallback(
    (entry: ClinicAuditEntryDto) => {
      setSelectedEntry(entry);
      openDetail(entry);
    },
    [openDetail],
  );

  const handleCloseDrawer = useCallback(() => {
    setSelectedEntry(null);
    closeDetail();
  }, [closeDetail]);

  const selectedIndex = useMemo(() => {
    if (!selectedEntry) return -1;
    return items.findIndex((item) => item.id === selectedEntry.id);
  }, [items, selectedEntry]);

  const hasPrev = selectedIndex > 0;
  const hasNext = selectedIndex >= 0 && selectedIndex < items.length - 1;

  const handleSelectPrev = useCallback(() => {
    if (selectedIndex > 0) {
      const prevEntry = items[selectedIndex - 1];
      setSelectedEntry(prevEntry);
      openDetail(prevEntry);
    }
  }, [selectedIndex, items, openDetail]);

  const handleSelectNext = useCallback(() => {
    if (selectedIndex >= 0 && selectedIndex < items.length - 1) {
      const nextEntry = items[selectedIndex + 1];
      setSelectedEntry(nextEntry);
      openDetail(nextEntry);
    }
  }, [selectedIndex, items, openDetail]);

  const handleRetryDetail = useCallback(() => {
    if (selectedEntry) {
      openDetail(selectedEntry);
    }
  }, [selectedEntry, openDetail]);

  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (category.toLowerCase() !== 'all') count++;
    if (severity.toLowerCase() !== 'all') count++;
    if (search.trim().length > 0) count++;
    const isDateFiltered =
      datePreset === 'custom'
        ? Boolean(startDate || endDate)
        : Boolean(datePreset && datePreset !== '7d');
    if (isDateFiltered) count++;
    return count;
  }, [category, severity, search, datePreset, startDate, endDate]);

  const activeDateWindowLabel = useMemo(() => {
    if (datePreset === 'custom') {
      if (startDate && endDate) {
        return startDate === endDate ? startDate : `${startDate} → ${endDate}`;
      }
      if (startDate) return `From ${startDate}`;
      if (endDate) return `Until ${endDate}`;
    }
    const preset = DATE_PRESETS.find((p) => p.key === datePreset);
    return preset ? preset.label : 'Last 7 Days';
  }, [datePreset, startDate, endDate]);

  const filterSummary = useMemo(() => {
    const parts: string[] = [];
    if (search.trim()) parts.push(search.trim());
    if (category !== 'All') parts.push(category);
    if (severity !== 'All') parts.push(severity === 'Emergency' ? 'STAT' : severity);
    if (datePreset === 'custom' && (startDate || endDate)) {
      parts.push(
        startDate && endDate
          ? startDate === endDate
            ? startDate
            : `${startDate} → ${endDate}`
          : startDate || endDate,
      );
    } else if (datePreset && datePreset !== '7d' && datePreset !== 'all') {
      const preset = DATE_PRESETS.find((p) => p.key === datePreset);
      if (preset) parts.push(preset.label);
    }
    return parts.join(' · ');
  }, [search, category, severity, datePreset, startDate, endDate]);

  const kpiMetrics = useMemo(() => {
    let statCount = 0;
    let failureCount = 0;
    let warningCount = 0;
    let patientEventsCount = 0;
    const actors = new Set<string>();

    for (const entry of items) {
      if (entry.severity === 'Emergency') statCount++;
      if (entry.outcome === 'Failure') failureCount++;
      else if (entry.outcome !== 'Success') warningCount++;
      if (entry.patientNameMasked) patientEventsCount++;
      const actorKey = (entry.actorStaffId || entry.actorName || '').trim();
      if (actorKey) actors.add(actorKey);
    }

    return {
      statCount,
      failureCount,
      warningCount,
      nonSuccessCount: failureCount + warningCount,
      uniqueActorsCount: actors.size,
      patientEventsCount,
    };
  }, [items]);

  if (!canRead) {
    return (
      <View style={styles.centerContainer}>
        <ErrorState
          title="Access Denied"
          message="You do not have administrative permission (audit:read) to view the clinic audit log."
        />
      </View>
    );
  }

  const isStatFiltered = severity === 'Emergency';
  const kpiCardLayoutStyle = isDesktop ? styles.kpiItemDesktop : styles.kpiItemGrid;
  const resolvedDetailError =
    typeof detailError === 'string' ? detailError : detailError?.message ?? null;

  const workstationContent = (
    <>
      {/* Executive 4-Card KPI Summary Strip */}
      <AnimatedChartPanel>
        <View style={isDesktop ? styles.kpiRowDesktop : styles.kpiGridCompact}>
          {loading && items.length === 0 ? (
            <>
              <SkeletonStat style={kpiCardLayoutStyle} />
              <SkeletonStat style={kpiCardLayoutStyle} />
              <SkeletonStat style={kpiCardLayoutStyle} />
              <SkeletonStat style={kpiCardLayoutStyle} />
            </>
          ) : (
            <>
              <StatCard
                label="Total Events"
                value={(totalCount > 0 ? totalCount : items.length).toLocaleString('en-US')}
                subtext={activeDateWindowLabel}
                icon="scroll"
                animated
                compact={isCompact}
                style={kpiCardLayoutStyle}
              />

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  isStatFiltered
                    ? 'Clear Critical STAT severity filter'
                    : 'Filter audit trail by Critical STAT severity'
                }
                onPress={() => handleSeverityFilterChange(isStatFiltered ? 'All' : 'Emergency')}
                style={({ hovered, pressed }: any) => [
                  kpiCardLayoutStyle,
                  styles.kpiInteractiveWrapper,
                  hovered && styles.kpiInteractiveHovered,
                  pressed && styles.kpiInteractivePressed,
                ]}
              >
                <StatCard
                  label="Critical (STAT)"
                  value={kpiMetrics.statCount}
                  valueColor={kpiMetrics.statCount > 0 ? theme.colors.emergency : undefined}
                  subtext={
                    isStatFiltered
                      ? 'STAT filter active · Tap to clear'
                      : kpiMetrics.statCount > 0
                        ? 'Tap to filter STAT events'
                        : 'No STAT alerts in view'
                  }
                  icon="emergency"
                  animated
                  compact={isCompact}
                  style={[
                    styles.kpiInteractiveCard,
                    isStatFiltered && styles.kpiStatActiveCard,
                  ]}
                />
              </Pressable>

              <StatCard
                label="Failures & Warnings"
                value={kpiMetrics.nonSuccessCount}
                valueColor={kpiMetrics.nonSuccessCount > 0 ? theme.colors.warning : undefined}
                subtext={
                  kpiMetrics.nonSuccessCount > 0
                    ? `${kpiMetrics.failureCount} failed · ${kpiMetrics.warningCount} warning`
                    : 'All events succeeded'
                }
                icon="alertCircle"
                animated
                compact={isCompact}
                style={kpiCardLayoutStyle}
              />

              <StatCard
                label="Active Staff"
                value={kpiMetrics.uniqueActorsCount}
                subtext={
                  kpiMetrics.patientEventsCount > 0
                    ? `${kpiMetrics.patientEventsCount} masked patient ${kpiMetrics.patientEventsCount === 1 ? 'event' : 'events'}`
                    : 'No patient-linked events'
                }
                icon="staff"
                animated
                compact={isCompact}
                style={kpiCardLayoutStyle}
              />
            </>
          )}
        </View>
      </AnimatedChartPanel>

      {/* Filter Controls Bar */}
      <AuditFilterBar
        selectedCategory={category}
        onSelectCategory={handleSelectCategory}
        search={search}
        onSearchChange={handleSearchChange}
        startDate={startDate}
        onStartDateChange={handleStartDateChange}
        endDate={endDate}
        onEndDateChange={handleEndDateChange}
        severityFilter={severity}
        onSeverityFilterChange={handleSeverityFilterChange}
        datePreset={datePreset}
        onDatePresetChange={handleDatePresetChange}
        dateRangeError={dateRangeError}
        onResetFilters={handleResetFilters}
        onOpenExport={canExport ? () => setIsExportModalOpen(true) : undefined}
        isExporting={isExporting}
        onRefresh={refresh}
        isRefreshing={refreshing}
        onOpenDateRangePicker={() => setIsDateRangeModalOpen(true)}
        onOpenMoreFilters={() => setIsMoreFiltersSheetOpen(true)}
      />

      {/* API Error Alert */}
      {error && (
        <ErrorState
          title="Unable to load audit logs"
          message={error.message || 'The server returned an error while querying audit records.'}
          onRetry={refresh}
          retryLabel="Retry Query"
        />
      )}

      {/* Audit Log Table with Virtualization & Infinite Scroll */}
      <View
        onLayout={(e) => {
          const layoutY = e.nativeEvent.layout.y;
          if (layoutY > 0 && Math.abs(layoutY - listTopOffset) > 10) {
            setListTopOffset(layoutY);
          }
        }}
      >
        <AuditTable
          items={items}
          loading={loading}
          loadingEarlier={loadingEarlier}
          hasMore={hasMore}
          hasPreviousPage={hasPreviousPage}
          hasNextPage={hasNextPage}
          pageNumber={pageNumber}
          totalCount={totalCount}
          selectedEntryId={selectedEntry?.id}
          onInspect={handleInspect}
          onNextPage={goToNextPage}
          onPreviousPage={goToPreviousPage}
          onLoadEarlier={loadEarlierStream}
          onResetFilters={handleResetFilters}
          filterSummary={filterSummary}
          scrollY={scrollY}
          viewportHeight={viewportHeight}
          listTopOffset={listTopOffset}
          dateFormat={dateFormat}
          timeFormat={timeFormat}
          timeZoneId={timeZoneId}
        />
      </View>
    </>
  );

  const overlays = (
    <>
      {/* Persistent Desktop Slide-Over Drawer / Mobile Modal */}
      <AuditInspectionDrawer
        entry={selectedEntry}
        detail={selectedDetail}
        loadingDetail={loadingDetail}
        detailError={resolvedDetailError}
        onRetryDetail={handleRetryDetail}
        onSelectPrev={handleSelectPrev}
        onSelectNext={handleSelectNext}
        hasPrev={hasPrev}
        hasNext={hasNext}
        onClose={handleCloseDrawer}
        dateFormat={dateFormat}
        timeFormat={timeFormat}
        timeZoneId={timeZoneId}
      />

      {/* Export Dialog Modal */}
      {canExport && (
        <AuditExportModal
          visible={isExportModalOpen}
          onClose={() => setIsExportModalOpen(false)}
          onExport={exportLogs}
          isExporting={isExporting}
          activeCategory={category}
          activeSeverity={severity}
          activeSearch={search}
          startDate={startDate}
          endDate={endDate}
          activeFilters={{
            category,
            severity,
            startDate,
            endDate,
            search,
          }}
        />
      )}

      {/* Date Range Calendar Picker Modal */}
      <DateRangePickerModal
        visible={isDateRangeModalOpen}
        onClose={() => setIsDateRangeModalOpen(false)}
        startDate={startDate}
        endDate={endDate}
        onApply={handleApplyDateRange}
        boundaryMode="pastOrToday"
      />

      {/* Mobile More Filters Sheet */}
      <AuditFilterMoreSheet
        visible={isMoreFiltersSheetOpen}
        onClose={() => setIsMoreFiltersSheetOpen(false)}
        selectedCategory={category}
        onSelectCategory={handleSelectCategory}
        severityFilter={severity}
        onSeverityFilterChange={handleSeverityFilterChange}
        datePreset={datePreset}
        onDatePresetChange={handleDatePresetChange}
        startDate={startDate}
        endDate={endDate}
        onOpenDateRangePicker={() => setIsDateRangeModalOpen(true)}
        onResetFilters={handleResetFilters}
        activeFiltersCount={activeFiltersCount}
      />
    </>
  );

  // When embedded in Settings tab, inherit outer Settings ScrollView
  if (embeddedInSettings) {
    return (
      <View style={[styles.root, styles.rootEmbedded]}>
        {workstationContent}
        {overlays}
      </View>
    );
  }

  // Standalone mode (Audit Screen): full responsive ScrollView with pull-to-refresh & infinite scroll
  return (
    <View style={styles.root}>
      <ScrollView
        ref={scrollViewRef}
        style={styles.scrollRoot}
        contentContainerStyle={styles.scrollContent}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            colors={[theme.colors.primary]}
          />
        }
      >
        {workstationContent}
      </ScrollView>

      {overlays}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  rootEmbedded: {
    padding: 0,
    backgroundColor: theme.colors.transparent,
    gap: theme.spacing.md,
  },
  scrollRoot: {
    flex: 1,
  },
  scrollContent: {
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: theme.spacing.xl,
  },
  kpiRowDesktop: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: theme.spacing.md,
  },
  kpiGridCompact: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  kpiItemDesktop: {
    flex: 1,
    minWidth: 0,
  },
  kpiItemGrid: {
    flexBasis: '47%',
    flexGrow: 1,
    minWidth: 0,
  },
  kpiInteractiveWrapper: {
    borderRadius: theme.radii.lg,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          transition: 'transform 120ms ease, opacity 120ms ease',
        } as any)
      : {}),
  },
  kpiInteractiveHovered: {
    opacity: 0.96,
  },
  kpiInteractivePressed: {
    opacity: 0.9,
  },
  kpiInteractiveCard: {
    flex: 1,
  },
  kpiStatActiveCard: {
    borderColor: theme.colors.emergency,
    backgroundColor: theme.colors.emergencySubtle,
  },
});

export default AuditWorkstationView;
