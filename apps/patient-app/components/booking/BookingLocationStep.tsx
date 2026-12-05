import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewStyle,
} from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import {
  formatAvailabilitySummary,
  resolveDefaultAffiliation,
} from '../../services/search/directorySearchService';
import type {
  ClinicBookingCapabilitiesDto,
  DirectoryClinicDto,
  DirectoryDoctorDto,
} from '../../services/api/homeApi';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Card from '../ui/Card';
import Chip from '../ui/Chip';
import EmptyState from '../ui/EmptyState';
import FilterChipBar, { type FilterChipItem } from '../ui/FilterChipBar';
import { AppIcon } from '../ui/Icon';
import IconButton from '../ui/IconButton';
import { MotionCardEnter, MotionCollapsible, MotionTransitionStage } from '../ui/Motion';
import SearchBar from '../ui/SearchBar';
import ThemedText from '../ui/ThemedText';
import { SquircleThumb } from '../discovery/DetailUiParts';
import BookingFacilityCard from './BookingFacilityCard';
import BookingLocationPickerModal from './BookingLocationPickerModal';
import {
  clinicMatchesLocationFilter,
  formatDistanceLabel,
  resolveClinicDistanceMeters,
  sortClinicsByDistance,
  tryGetGrantedGpsPosition,
  type LocationDistanceSortMode,
  type LocationFilterState,
} from './bookingLocationUtils';
import {
  clinicMatchesSearch,
  clinicMatchesSpecialty,
  formatDoctorDisplayName,
  formatMiddleEllipsis,
  getClinicDoctors,
  resolveMembershipRestriction,
} from './bookingUtils';

export interface BookingLocationStepProps {
  clinics: DirectoryClinicDto[];
  doctors: DirectoryDoctorDto[];
  selectedClinicId?: string;
  capabilities?: ClinicBookingCapabilitiesDto | null;
  scrollY?: Animated.Value;
  listBottomPadding?: number;
  headerSlot?: React.ReactNode;
  onSelectClinicOnly: (clinic: DirectoryClinicDto) => void;
  onViewClinicInfo?: (clinicId: string) => void;
  onViewAllHubs?: () => void;
}

const STEP1_PAGE_SIZE = 15;

/** Step 1 (`Location`): Filter facilities by coordinates/area/PSGC, specialty, or search query. */
function BookingLocationStepComponent({
  clinics,
  doctors,
  selectedClinicId,
  capabilities,
  scrollY,
  listBottomPadding,
  headerSlot,
  onSelectClinicOnly,
  onViewClinicInfo,
  onViewAllHubs,
}: BookingLocationStepProps) {
  const { colors, radii, shadows, sizes, spacing } = useAppTheme();
  const { isDesktop, isCompact, width } = useBreakpoint();
  const ringClearance = spacing.xs + spacing.xxs;
  const listRef = useRef<any>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSpecialty, setSelectedSpecialty] = useState('all');
  const [sortBy, setSortBy] = useState<LocationDistanceSortMode>('nearest');
  const [locationFilter, setLocationFilter] = useState<LocationFilterState>({ mode: 'all' });
  const [detectedCoords, setDetectedCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [filterDirection, setFilterDirection] = useState<-1 | 0 | 1>(0);
  const [visibleCount, setVisibleCount] = useState(STEP1_PAGE_SIZE);

  useEffect(() => {
    let active = true;
    void tryGetGrantedGpsPosition().then((coords) => {
      if (active && coords) {
        setDetectedCoords(coords);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setVisibleCount(STEP1_PAGE_SIZE);
  }, [locationFilter, searchQuery, selectedSpecialty, sortBy, clinics.length, doctors.length]);

  const clinicsById = useMemo(() => {
    const map = new Map<string, DirectoryClinicDto>();
    clinics.forEach((c) => map.set(c.id, c));
    return map;
  }, [clinics]);

  const clinicDoctorsMap = useMemo(() => {
    const map = new Map<string, DirectoryDoctorDto[]>();
    for (const c of clinics) {
      map.set(c.id, getClinicDoctors(c.id, doctors));
    }
    return map;
  }, [clinics, doctors]);

  const doctorCountByClinic = useMemo(() => {
    const map = new Map<string, number>();
    clinicDoctorsMap.forEach((docs, cid) => map.set(cid, docs.length));
    return map;
  }, [clinicDoctorsMap]);

  const locationClinics = useMemo(
    () => clinics.filter((c) => clinicMatchesLocationFilter(c, locationFilter)),
    [clinics, locationFilter],
  );

  const specialtyItems = useMemo<FilterChipItem[]>(() => {
    const map = new Map<string, number>();
    const specialtyNames = new Set<string>();
    locationClinics.forEach((c) => {
      const docs = clinicDoctorsMap.get(c.id) ?? [];
      if (docs.length > 0) {
        docs.forEach((d) => {
          const affSpec = d.affiliations?.find((a) => a.clinicId === c.id)?.localSpecialty;
          specialtyNames.add(affSpec || d.specialty || 'General Practice');
        });
      } else if (c.primarySpecialty) {
        specialtyNames.add(c.primarySpecialty);
      }
    });
    specialtyNames.forEach((spec) => {
      const count = locationClinics.filter((c) =>
        clinicMatchesSpecialty(c, clinicDoctorsMap.get(c.id) ?? [], spec),
      ).length;
      if (count > 0) map.set(spec, count);
    });
    const list: FilterChipItem[] = [
      { key: 'all', label: 'All Clinics', count: locationClinics.length },
    ];
    Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .forEach(([spec, count]) => list.push({ key: spec, label: spec, count }));
    return list;
  }, [clinicDoctorsMap, locationClinics]);

  useEffect(() => {
    if (
      selectedSpecialty !== 'all' &&
      !specialtyItems.some((item) => item.key === selectedSpecialty)
    ) {
      setSelectedSpecialty('all');
    }
  }, [selectedSpecialty, specialtyItems]);

  const referenceCoords = useMemo(() => {
    if (locationFilter.mode !== 'all') {
      return locationFilter.coords;
    }
    return detectedCoords ?? null;
  }, [detectedCoords, locationFilter]);

  const filteredClinics = useMemo(() => {
    const result = locationClinics.filter((c) => {
      const cDocs = clinicDoctorsMap.get(c.id) ?? [];
      return (
        clinicMatchesSearch(c, cDocs, searchQuery) &&
        clinicMatchesSpecialty(c, cDocs, selectedSpecialty)
      );
    });
    // Recompute nearest/farthest ordering cleanly when reference origin changes
    return sortClinicsByDistance(result, sortBy, referenceCoords, doctorCountByClinic);
  }, [clinicDoctorsMap, doctorCountByClinic, locationClinics, referenceCoords, searchQuery, selectedSpecialty, sortBy]);

  const paginatedClinics = useMemo(
    () => filteredClinics.slice(0, visibleCount),
    [filteredClinics, visibleCount],
  );
  const totalCount = filteredClinics.length;
  const shownCount = paginatedClinics.length;
  const remainingCount = Math.max(0, totalCount - shownCount);
  const nextBatchSize = Math.min(STEP1_PAGE_SIZE, remainingCount);

  const selectedClinic = useMemo(
    () => (selectedClinicId ? clinicsById.get(selectedClinicId) ?? null : null),
    [clinicsById, selectedClinicId],
  );

  const membershipRestriction = useMemo(
    () => resolveMembershipRestriction(selectedClinic, capabilities, selectedClinic?.id),
    [capabilities, selectedClinic],
  );
  const isClinicOffline =
    capabilities && selectedClinic && capabilities.clinicId === selectedClinic.id
      ? !capabilities.isClinicOnline
      : selectedClinic?.isClinicOnline === false;
  const showMembershipNotice = Boolean(membershipRestriction.isRestricted && selectedClinic);

  const handleSelectSpecialty = (nextKey: string) => {
    const prevIdx = specialtyItems.findIndex((i) => i.key === selectedSpecialty);
    const nextIdx = specialtyItems.findIndex((i) => i.key === nextKey);
    setFilterDirection(
      prevIdx >= 0 && nextIdx >= 0 && prevIdx !== nextIdx ? (nextIdx > prevIdx ? 1 : -1) : 0,
    );
    setSelectedSpecialty(nextKey);
    listRef.current?.scrollToOffset?.({ offset: 0, animated: false });
  };

  const handleScroll = useMemo(
    () =>
      scrollY
        ? Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
            useNativeDriver: false,
          })
        : (_e: NativeSyntheticEvent<NativeScrollEvent>) => {},
    [scrollY],
  );

  const renderClinicItem = useCallback(
    ({ item, index }: { item: DirectoryClinicDto; index: number }) => {
      const isSelected = item.id === selectedClinicId;
      const clinicDocs = clinicDoctorsMap.get(item.id) ?? [];
      const docCount = clinicDocs.length;
      const itemOffline =
        capabilities && capabilities.clinicId === item.id
          ? !capabilities.isClinicOnline
          : item.isClinicOnline === false;
      const restriction = resolveMembershipRestriction(
        item,
        capabilities && capabilities.clinicId === item.id ? capabilities : null,
        item.id,
      );
      const showOpenStatusBadge = !itemOffline && item.supportsAppointments;
      const showMembersOnlyBadge = restriction.isRestricted;
      const showPausedBadge = !item.supportsAppointments;
      const displayName =
        Platform.OS === 'web'
          ? formatMiddleEllipsis(item.name, width < 420 ? 28 : 42)
          : item.name;
      const isShortened = displayName !== item.name;

      return (
        <View style={{ marginBottom: spacing.md }}>
          <MotionCardEnter index={index}>
            <View
              style={[
                styles.clinicCard,
                shadows.sm,
                {
                  backgroundColor: isSelected ? colors.primarySubtle : colors.card,
                  borderColor: isSelected ? colors.primary : colors.border,
                  borderWidth: isSelected ? 1.5 : sizes.borderWidth,
                  borderRadius: radii.xl,
                  padding: spacing.lg,
                },
              ]}
            >
              <Pressable
                testID={`booking-clinic-card-${item.id}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected }}
                accessibilityLabel={`Select clinic ${item.name}`}
                onPress={() => onSelectClinicOnly(item)}
                style={(state) => {
                  const s = state as { pressed: boolean };
                  return [
                    {
                      opacity: s.pressed ? 0.92 : 1,
                    },
                    Platform.OS === 'web'
                      ? ({
                          cursor: 'pointer',
                          outlineStyle: 'none',
                        } as unknown as ViewStyle)
                      : null,
                  ];
                }}
              >
                <View style={[styles.headerRow, { gap: spacing.md }]}>
                  <SquircleThumb
                    name={item.name}
                    logoUrl={item.logoUrl}
                    size={48}
                    fallbackIcon="building"
                  />

                  <View style={styles.primaryCol}>
                    <ThemedText
                      variant="h3"
                      color="text"
                      truncate
                      ellipsizeMode="middle"
                      tooltip={isShortened ? item.name : undefined}
                    >
                      {displayName}
                    </ThemedText>

                    {item.address ? (
                      <View style={[styles.metaRow, { gap: spacing.xs, marginTop: spacing.xxs }]}>
                        <AppIcon name="building" size={13} color="textMuted" />
                        <ThemedText variant="small" color="textSecondary" truncate style={styles.flexOne}>
                          {item.address}
                        </ThemedText>
                      </View>
                    ) : null}

                    <View style={[styles.badgeRow, { gap: spacing.xs, marginTop: spacing.xs }]}>
                      {showOpenStatusBadge ? (
                        <Badge
                          label={item.openStatusLabel}
                          tone={item.isOpenNow ? 'success' : 'neutral'}
                          size="sm"
                        />
                      ) : null}
                      {itemOffline ? (
                        <Badge label="Offline" tone="warning" size="sm" />
                      ) : null}
                      {showMembersOnlyBadge ? (
                        <Badge label="Members Only" icon="lock" tone="warning" size="sm" />
                      ) : null}
                      {showPausedBadge ? (
                        <Badge label="Booking Paused" icon="alert" tone="warning" size="sm" />
                      ) : null}
                      <Badge
                        label={`${docCount} ${docCount === 1 ? 'Doctor' : 'Doctors'}`}
                        icon="users"
                        tone={docCount > 1 ? 'primary' : 'neutral'}
                        size="sm"
                      />
                      {(() => {
                        const distMeters = resolveClinicDistanceMeters(item, referenceCoords);
                        const distLabel = distMeters !== null ? formatDistanceLabel(distMeters) : '';
                        return distLabel ? (
                          <Badge
                            label={distLabel}
                            icon="navigation"
                            tone="info"
                            size="sm"
                          />
                        ) : null;
                      })()}
                    </View>
                  </View>

                  <View
                    style={[
                      styles.radioCircle,
                      {
                        borderRadius: radii.full,
                        backgroundColor: isSelected ? colors.primary : colors.surfaceSubtle,
                        borderColor: isSelected ? colors.primary : colors.borderDark,
                        borderWidth: sizes.borderWidth,
                      },
                    ]}
                  >
                    {isSelected ? (
                      <View
                        style={[
                          styles.radioDot,
                          { backgroundColor: colors.onPrimary, borderRadius: radii.full },
                        ]}
                      />
                    ) : null}
                  </View>
                </View>
              </Pressable>
            </View>
          </MotionCardEnter>
        </View>
      );
    },
    [
      capabilities,
      clinicDoctorsMap,
      colors,
      locationFilter,
      onSelectClinicOnly,
      radii,
      selectedClinicId,
      shadows.sm,
      sizes.borderWidth,
      spacing,
      width,
    ],
  );

  const prerequisiteNotice = (
    <MotionCollapsible expanded={showMembershipNotice}>
      {selectedClinic ? (
        <Card
          padding="md"
          style={{
            marginBottom: spacing.md,
            backgroundColor: colors.warningBg,
            borderColor: colors.warningBorder,
          }}
        >
          <View style={[styles.sectionHeaderRow, { gap: spacing.sm, alignItems: 'flex-start' }]}>
            <AppIcon
              name={membershipRestriction.membershipStatus === 'Pending' ? 'clock' : 'lock'}
              size={18}
              color="warningText"
            />
            <View style={styles.primaryCol}>
              <ThemedText variant="bodyBold" color="warningText">
                {membershipRestriction.membershipStatus === 'Pending'
                  ? 'Clinic Membership Pending Approval'
                  : 'Clinic Membership Required'}
              </ThemedText>
              <ThemedText variant="small" color="warningText" style={{ marginTop: spacing.xxs }}>
                {membershipRestriction.reason}
              </ThemedText>
              {onViewClinicInfo ? (
                <View style={{ marginTop: spacing.sm, alignSelf: 'flex-start' }}>
                  <Button
                    label="View Clinic & Join"
                    variant="secondary"
                    size="sm"
                    shape="pill"
                    iconRight="arrowRight"
                    onPress={() => onViewClinicInfo(selectedClinic.id)}
                  />
                </View>
              ) : null}
            </View>
          </View>
        </Card>
      ) : null}
    </MotionCollapsible>
  );

  const selectedClinicDoctors = useMemo(
    () => (selectedClinic ? clinicDoctorsMap.get(selectedClinic.id) ?? [] : []),
    [clinicDoctorsMap, selectedClinic],
  );

  const facilitySection = (
    <ScrollView
      showsVerticalScrollIndicator={false}
      style={[styles.flexList, { marginHorizontal: -ringClearance }]}
      contentContainerStyle={{
        gap: spacing.md,
        paddingTop: ringClearance,
        paddingHorizontal: ringClearance,
        paddingBottom: listBottomPadding ?? spacing['2xl'],
      }}
    >
      <View style={[styles.sectionHeaderRow, { paddingVertical: spacing.xxs }]}>
        <ThemedText variant="h3" color="text" truncate style={styles.sectionHeading}>
          Selected Facility
        </ThemedText>

        {onViewAllHubs ? (
          <Button
            label="All Network Hubs"
            variant="ghost"
            size="sm"
            accessibilityLabel="View all network hubs"
            onPress={onViewAllHubs}
            style={[styles.headerActionBtn, { marginRight: spacing.xxs }]}
          />
        ) : null}
      </View>

      {selectedClinic ? (
        <>
          <BookingFacilityCard
            clinic={selectedClinic}
            isClinicOffline={isClinicOffline}
            showOfflineBadge={!isDesktop}
            unavailableReason={
              capabilities?.clinicId === selectedClinic.id ? capabilities.unavailableReason : null
            }
            distanceLabel={(() => {
              const m = resolveClinicDistanceMeters(selectedClinic, referenceCoords);
              return m !== null ? formatDistanceLabel(m) : null;
            })()}
            onViewClinicInfo={onViewClinicInfo}
          />

          <Card padding="lg" testID="booking-facility-providers-preview">
            <View style={{ gap: spacing.sm }}>
              <View style={styles.sectionHeaderRow}>
                <ThemedText variant="h3" color="text" truncate style={styles.sectionHeading}>
                  Available Providers
                </ThemedText>
                <Badge
                  label={`${selectedClinicDoctors.length} ${
                    selectedClinicDoctors.length === 1 ? 'Doctor' : 'Doctors'
                  }`}
                  icon="users"
                  tone={selectedClinicDoctors.length > 0 ? 'primary' : 'neutral'}
                  size="sm"
                />
              </View>

              <ThemedText variant="caption" color="textMuted">
                Practitioners at {selectedClinic.name}. You will select your provider in Step 2.
              </ThemedText>

              {selectedClinicDoctors.length === 0 ? (
                <ThemedText variant="small" color="textSecondary" style={{ paddingVertical: spacing.xs }}>
                  No active directory practitioners synced for this clinic yet.
                </ThemedText>
              ) : (
                <View style={{ gap: spacing.sm, marginTop: spacing.xxs }}>
                  {selectedClinicDoctors.slice(0, 8).map((doc) => {
                    const aff = resolveDefaultAffiliation(doc, selectedClinic.id);
                    const docName = formatDoctorDisplayName(doc.name);
                    const docSpecialty = aff?.localSpecialty || doc.specialty || 'General Practice';
                    const scheduleText = formatAvailabilitySummary(aff?.availabilities);

                    return (
                      <View
                        key={doc.id}
                        style={[
                          styles.previewProviderRow,
                          {
                            backgroundColor: colors.surfaceSubtle,
                            borderColor: colors.borderLight,
                            borderWidth: sizes.borderWidth,
                            borderRadius: radii.lg,
                            padding: spacing.sm,
                            gap: spacing.sm,
                          },
                        ]}
                      >
                        <SquircleThumb name={docName} logoUrl={doc.avatarUrl} size={38} />
                        <View style={styles.primaryCol}>
                          <View style={[styles.previewNameRow, { gap: spacing.xs }]}>
                            <ThemedText
                              variant="smallBold"
                              color="text"
                              numberOfLines={2}
                              style={styles.sectionHeading}
                            >
                              {docName}
                            </ThemedText>
                            {doc.isVerified ? (
                              <AppIcon name="badgeCheck" size={14} color="primary" />
                            ) : null}
                          </View>
                          <ThemedText variant="caption" color="textSecondary" numberOfLines={2}>
                            {docSpecialty}
                            {scheduleText ? ` · ${scheduleText}` : ''}
                          </ThemedText>
                        </View>
                      </View>
                    );
                  })}

                  {selectedClinicDoctors.length > 8 ? (
                    <ThemedText variant="captionBold" color="primaryText">
                      +{selectedClinicDoctors.length - 8} more providers available in Step 2
                    </ThemedText>
                  ) : null}
                </View>
              )}
            </View>
          </Card>
        </>
      ) : (
        <Card padding="lg">
          <ThemedText variant="bodyBold" color="text">
            Choose a facility
          </ThemedText>
          <ThemedText variant="small" color="textSecondary" style={{ marginTop: spacing.xs }}>
            Pick an area or select a facility on the left to preview its hours and available doctors.
          </ThemedText>
        </Card>
      )}
    </ScrollView>
  );

  const listHeaderNode = (
    <View style={styles.listHeaderPad}>
      <View
        style={[
          styles.sectionHeaderRow,
          {
            marginBottom: spacing.md,
            paddingVertical: spacing.xxs,
          },
        ]}
      >
        <View style={[styles.headingCluster, { gap: spacing.xs }]}>
          <ThemedText variant="h3" color="text" style={styles.sectionHeading}>
            Select Facility
          </ThemedText>
          {locationFilter.mode !== 'all' ? (
            <View testID="booking-active-location-badge">
              <Chip
                testID="booking-location-filter-clear"
                selected
                variant="soft"
                tone="primary"
                size="sm"
                rightIcon="close"
                label={
                  locationFilter.radiusKm !== null
                    ? `${locationFilter.shortLabel} · ${locationFilter.radiusKm} km`
                    : locationFilter.shortLabel
                }
                accessibilityLabel={`Clear location filter: ${locationFilter.shortLabel}`}
                onPress={() => setLocationFilter({ mode: 'all' })}
              />
            </View>
          ) : null}
        </View>

        {referenceCoords && filteredClinics.length > 1 ? (
          <Button
            label={sortBy === 'nearest' ? 'Sort: Nearest' : 'Sort: Farthest'}
            variant={sortBy === 'farthest' ? 'secondary' : 'outline'}
            size="sm"
            shape="pill"
            icon="sort"
            accessibilityLabel="Change distance sort order"
            accessibilityState={{ selected: sortBy === 'farthest' }}
            onPress={() => {
              setFilterDirection(0);
              setSortBy((prev) => (prev === 'nearest' ? 'farthest' : 'nearest'));
              listRef.current?.scrollToOffset?.({ offset: 0, animated: false });
            }}
            style={styles.headerActionBtn}
          />
        ) : null}
      </View>
    </View>
  );

  const listFooterNode =
    remainingCount > 0 ? (
      <View style={{ marginTop: spacing.xs }}>
        <Button
          label={`Show ${nextBatchSize} more (${remainingCount} left)`}
          variant="outline"
          size="md"
          shape="pill"
          fullWidth
          accessibilityLabel={`Show ${nextBatchSize} more results`}
          onPress={() => setVisibleCount((prev) => prev + STEP1_PAGE_SIZE)}
        />
      </View>
    ) : null;

  const isRadiusOnlyEmpty =
    locationFilter.mode !== 'all' &&
    locationFilter.radiusKm !== null &&
    !searchQuery &&
    selectedSpecialty === 'all';

  const emptyNode = (
    <EmptyState
      centered
      icon="building"
      title={
        isRadiusOnlyEmpty
          ? `No clinics within ${locationFilter.radiusKm} km of ${locationFilter.shortLabel}`
          : 'No matching clinics found'
      }
      message={
        isRadiusOnlyEmpty
          ? 'Expand your search radius to include clinics across all distances, or choose another origin.'
          : 'Try adjusting your search query, specialty filter, or search origin.'
      }
      actionLabel={
        isRadiusOnlyEmpty
          ? 'Expand to Any Distance'
          : locationFilter.mode !== 'all' || selectedSpecialty !== 'all' || searchQuery
            ? 'Reset Filters'
            : undefined
      }
      onActionPress={() => {
        if (isRadiusOnlyEmpty) {
          setLocationFilter({ ...locationFilter, radiusKm: null });
          return;
        }
        setFilterDirection(-1);
        setLocationFilter({ mode: 'all' });
        setSearchQuery('');
        setSelectedSpecialty('all');
      }}
    />
  );

  const searchLocationSlot = (
    <View style={[styles.searchRightActions, { gap: spacing.xxs }]}>
      <IconButton
        testID="booking-location-filter-trigger"
        icon={
          locationFilter.mode === 'gps' || locationFilter.mode === 'coords'
            ? 'navigation'
            : 'location'
        }
        tone={locationFilter.mode !== 'all' ? 'tinted' : 'plain'}
        color={locationFilter.mode !== 'all' ? 'primaryText' : 'textSecondary'}
        size={16}
        hitSize={32}
        accessibilityLabel={
          locationFilter.mode === 'all'
            ? 'Filter clinics by location or coordinates'
            : `Location filter: ${locationFilter.shortLabel}`
        }
        onPress={() => setShowLocationPicker(true)}
        style={
          Platform.OS === 'web'
            ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
            : undefined
        }
      />
    </View>
  );

  const virtualizedList = (
    <MotionTransitionStage
      stageKey={`loc-${locationFilter.mode}-${selectedSpecialty}-${sortBy}`}
      direction={filterDirection}
      style={styles.flexList}
    >
      <Animated.FlatList
        ref={listRef}
        data={paginatedClinics}
        keyExtractor={(item: DirectoryClinicDto) => item.id}
        renderItem={renderClinicItem}
        ListHeaderComponent={listHeaderNode}
        ListFooterComponent={listFooterNode}
        ListEmptyComponent={emptyNode}
        initialNumToRender={10}
        maxToRenderPerBatch={10}
        windowSize={5}
        updateCellsBatchingPeriod={40}
        removeClippedSubviews={Platform.OS !== 'web'}
        overScrollMode="never"
        bounces={false}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        onScroll={handleScroll}
        scrollEventThrottle={16}
        style={[
          styles.flexList,
          { marginHorizontal: -ringClearance },
          Platform.OS === 'web'
            ? ({ overscrollBehavior: 'none' } as unknown as ViewStyle)
            : null,
        ]}
        contentContainerStyle={{
          paddingTop: ringClearance,
          paddingHorizontal: ringClearance,
          paddingBottom: listBottomPadding ?? spacing['2xl'],
        }}
      />
    </MotionTransitionStage>
  );

  return (
    <View style={styles.container}>
      {headerSlot}

      <View style={{ marginBottom: spacing.md }}>
        <SearchBar
          variant="pill"
          value={searchQuery}
          onChangeText={setSearchQuery}
          onClear={() => setSearchQuery('')}
          placeholder="Search clinic, location, specialty, or doctor..."
          accessibilityLabel="Search clinic, location, specialty, or doctor"
          rightSlot={searchLocationSlot}
        />

        <FilterChipBar
          items={specialtyItems}
          selectedKey={selectedSpecialty}
          onSelect={handleSelectSpecialty}
          variant="solid"
          style={
            isCompact
              ? { marginTop: spacing.xs, marginHorizontal: -spacing.lg }
              : { marginTop: spacing.sm }
          }
          contentContainerStyle={{
            gap: spacing.sm,
            paddingHorizontal: isCompact ? spacing.lg : spacing.xs + spacing.xxs,
          }}
        />
      </View>

      {prerequisiteNotice}

      {isDesktop ? (
        <View style={[styles.desktopGrid, { gap: spacing.xl }]}>
          <View style={styles.primaryCol}>{virtualizedList}</View>
          <View style={styles.secondaryCol}>{facilitySection}</View>
        </View>
      ) : (
        virtualizedList
      )}

      <BookingLocationPickerModal
        visible={showLocationPicker}
        clinics={clinics}
        currentFilter={locationFilter}
        currentCoords={detectedCoords}
        onDetectedCoords={setDetectedCoords}
        onApplyFilter={(next) => {
          setFilterDirection(0);
          setLocationFilter(next);
          if (next.mode !== 'all') {
            setSortBy('nearest');
          }
          listRef.current?.scrollToOffset?.({ offset: 0, animated: false });
        }}
        onClose={() => setShowLocationPicker(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    minHeight: 0,
  },
  searchRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  headingCluster: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    flexShrink: 1,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  listHeaderPad: {
    overflow: 'visible',
  },
  sectionHeading: {
    flexShrink: 1,
  },
  headerActionBtn: {
    flexShrink: 0,
  },
  desktopGrid: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
    minHeight: 0,
  },
  primaryCol: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  secondaryCol: {
    width: 360,
    flexShrink: 0,
    minHeight: 0,
  },
  previewProviderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  previewNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flexList: {
    flex: 1,
    minHeight: 0,
  },
  clinicCard: {
    width: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flexOne: {
    flex: 1,
  },
  radioCircle: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  radioDot: {
    width: 10,
    height: 10,
  },
});

export const BookingLocationStep = memo(BookingLocationStepComponent);
export default BookingLocationStep;
