import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewStyle,
} from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { resolveDefaultAffiliation } from '../../services/search/directorySearchService';
import type {
  ClinicBookingCapabilitiesDto,
  DirectoryClinicDto,
  DirectoryDoctorDto,
} from '../../services/api/homeApi';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Card from '../ui/Card';
import EmptyState from '../ui/EmptyState';
import FilterChipBar, { type FilterChipItem } from '../ui/FilterChipBar';
import { AppIcon } from '../ui/Icon';
import { MotionCollapsible, MotionTransitionStage } from '../ui/Motion';
import SearchBar from '../ui/SearchBar';
import ThemedText from '../ui/ThemedText';
import { SquircleThumb } from '../discovery/DetailUiParts';
import BookingDoctorCard from './BookingDoctorCard';
import BookingFacilityCard from './BookingFacilityCard';
import {
  getClinicDoctors,
  resolveMembershipRestriction,
  sortBookingDoctors,
  type DoctorSortMode,
} from './bookingUtils';

export interface BookingDoctorStepProps {
  doctors: DirectoryDoctorDto[];
  clinics: DirectoryClinicDto[];
  selectedDoctorId?: string;
  selectedClinicId?: string;
  canChooseAnyProvider?: boolean;
  isClinicAssigned?: boolean;
  clinicProviderCount?: number;
  capabilities?: ClinicBookingCapabilitiesDto | null;
  scrollY?: Animated.Value;
  listBottomPadding?: number;
  headerSlot?: React.ReactNode;
  onSelectDoctor: (doctor: DirectoryDoctorDto) => void;
  onSelectAnyProvider?: (clinicId: string) => void;
  onSelectClinic?: (clinicId: string, doctor: DirectoryDoctorDto) => void;
  onChangeLocation?: () => void;
  onViewClinicInfo?: (clinicId: string) => void;
  onViewAllHubs?: () => void;
}

const PROVIDER_PAGE_SIZE = 15;

/** Step 2 (`Provider`): Scoped to the selected facility, with Any Available Provider + clinic doctors. */
function BookingDoctorStepComponent({
  doctors,
  clinics,
  selectedDoctorId,
  selectedClinicId,
  canChooseAnyProvider = false,
  isClinicAssigned = false,
  clinicProviderCount = 0,
  capabilities,
  scrollY,
  listBottomPadding,
  headerSlot,
  onSelectDoctor,
  onSelectAnyProvider,
  onSelectClinic,
  onChangeLocation,
  onViewClinicInfo,
  onViewAllHubs,
}: BookingDoctorStepProps) {
  const { colors, radii, shadows, sizes, spacing } = useAppTheme();
  const { isDesktop, isCompact } = useBreakpoint();
  const ringClearance = spacing.xs + spacing.xxs;
  const listRef = useRef<any>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSpecialty, setSelectedSpecialty] = useState('all');
  const [sortBy, setSortBy] = useState<DoctorSortMode>('availability');
  const [filterDirection, setFilterDirection] = useState<-1 | 0 | 1>(0);
  const [visibleCount, setVisibleCount] = useState(PROVIDER_PAGE_SIZE);

  const clinicDoctors = useMemo(
    () => (selectedClinicId ? getClinicDoctors(selectedClinicId, doctors) : doctors),
    [doctors, selectedClinicId],
  );

  useEffect(() => {
    setVisibleCount(PROVIDER_PAGE_SIZE);
  }, [searchQuery, selectedSpecialty, sortBy, clinicDoctors.length]);

  const specialtyItems = useMemo<FilterChipItem[]>(() => {
    const map = new Map<string, number>();
    clinicDoctors.forEach((doc) => {
      const affSpec = selectedClinicId
        ? doc.affiliations?.find((a) => a.clinicId === selectedClinicId)?.localSpecialty
        : undefined;
      const spec = affSpec || doc.specialty || 'General Practice';
      map.set(spec, (map.get(spec) || 0) + 1);
    });
    const list: FilterChipItem[] = [
      { key: 'all', label: 'All Specialists', count: clinicDoctors.length },
    ];
    map.forEach((count, spec) => {
      list.push({ key: spec, label: spec, count });
    });
    return list;
  }, [clinicDoctors, selectedClinicId]);

  const clinicsById = useMemo(() => {
    const map = new Map<string, DirectoryClinicDto>();
    clinics.forEach((c) => map.set(c.id, c));
    return map;
  }, [clinics]);

  const filteredDoctors = useMemo(() => {
    let result = clinicDoctors;
    const trimmed = searchQuery.trim().toLowerCase();
    if (trimmed) {
      result = result.filter(
        (d) =>
          d.name.toLowerCase().includes(trimmed) ||
          d.specialty.toLowerCase().includes(trimmed) ||
          d.clinicName.toLowerCase().includes(trimmed) ||
          (d.clinicAddress ?? '').toLowerCase().includes(trimmed) ||
          Boolean(
            d.affiliations?.some(
              (a) =>
                a.clinicName.toLowerCase().includes(trimmed) ||
                (a.clinicAddress ?? '').toLowerCase().includes(trimmed) ||
                a.localSpecialty.toLowerCase().includes(trimmed),
            ),
          ),
      );
    }
    if (selectedSpecialty !== 'all') {
      result = result.filter((d) => {
        const affSpec = selectedClinicId
          ? d.affiliations?.find((a) => a.clinicId === selectedClinicId)?.localSpecialty
          : undefined;
        return (affSpec || d.specialty || 'General Practice') === selectedSpecialty;
      });
    }
    return sortBookingDoctors(result, sortBy, clinicsById);
  }, [clinicDoctors, clinicsById, searchQuery, selectedClinicId, selectedSpecialty, sortBy]);

  const paginatedDoctors = useMemo(
    () => filteredDoctors.slice(0, visibleCount),
    [filteredDoctors, visibleCount],
  );
  const remainingCount = Math.max(0, filteredDoctors.length - paginatedDoctors.length);
  const nextBatchSize = Math.min(PROVIDER_PAGE_SIZE, remainingCount);

  const selectedDoctor = useMemo(
    () =>
      selectedDoctorId
        ? doctors.find(
            (d) =>
              d.id === selectedDoctorId ||
              d.practitionerId === selectedDoctorId ||
              Boolean(d.affiliations?.some((a) => a.providerId === selectedDoctorId)),
          ) ?? null
        : null,
    [doctors, selectedDoctorId],
  );

  const selectedAffiliation = useMemo(
    () => (selectedDoctor ? resolveDefaultAffiliation(selectedDoctor, selectedClinicId) : null),
    [selectedClinicId, selectedDoctor],
  );

  const selectedClinic = useMemo<DirectoryClinicDto | null>(() => {
    const targetClinicId = selectedClinicId ?? selectedAffiliation?.clinicId ?? selectedDoctor?.clinicId;
    if (!targetClinicId) return clinics[0] ?? null;
    const matched = clinics.find((c) => c.id === targetClinicId);
    if (matched) return matched;
    if (selectedAffiliation) {
      return {
        id: selectedAffiliation.clinicId,
        name: selectedAffiliation.clinicName,
        primarySpecialty: selectedAffiliation.localSpecialty,
        description: null,
        address: selectedAffiliation.clinicAddress,
        logoUrl: null,
        coverImageUrl: null,
        operatingHours: null,
        openStatusLabel: selectedAffiliation.supportsAppointments ? 'Open Today' : 'Booking Paused',
        isOpenNow: selectedAffiliation.supportsAppointments,
        supportsAppointments: selectedAffiliation.supportsAppointments,
        isPublic: true,
        isGated: false,
        isUnlocked: true,
        activeMemberCount: 0,
        nextAvailableAt: selectedAffiliation.nextAvailableAt,
        nextAvailableLabel: selectedAffiliation.nextAvailableLabel,
        tags: [],
      };
    }
    return clinics[0] ?? null;
  }, [clinics, selectedAffiliation, selectedDoctor]);

  const membershipRestriction = useMemo(
    () => resolveMembershipRestriction(selectedClinic, capabilities, selectedClinic?.id),
    [capabilities, selectedClinic],
  );
  const isClinicOffline =
    capabilities && selectedClinic && capabilities.clinicId === selectedClinic.id
      ? !capabilities.isClinicOnline
      : selectedClinic?.isClinicOnline === false;

  const showMembershipNotice = Boolean(membershipRestriction.isRestricted && selectedClinic);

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

  const facilitySection = selectedClinic ? (
    <View style={{ gap: spacing.md }}>
      <View style={styles.sectionHeaderRow}>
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
            style={styles.headerActionBtn}
          />
        ) : null}
      </View>

      <BookingFacilityCard
        clinic={selectedClinic}
        isClinicOffline={isClinicOffline}
        showOfflineBadge={!isDesktop}
        unavailableReason={
          capabilities?.clinicId === selectedClinic.id ? capabilities.unavailableReason : null
        }
        onViewClinicInfo={onViewClinicInfo}
      />
    </View>
  ) : null;

  const anyProviderOptionCard =
    canChooseAnyProvider && selectedClinic && onSelectAnyProvider ? (
      <Pressable
        testID="booking-any-provider-card"
        accessibilityRole="radio"
        accessibilityState={{ checked: isClinicAssigned }}
        accessibilityLabel={`Any available provider, no preference, at ${selectedClinic.name}`}
        onPress={() => onSelectAnyProvider(selectedClinic.id)}
        style={(state) => {
          const s = state as { pressed: boolean; hovered?: boolean; focused?: boolean };
          return [
            styles.anyProviderCard,
            isClinicAssigned ? shadows.sm : null,
            {
              backgroundColor: isClinicAssigned ? colors.primarySubtle : colors.surfaceSubtle,
              borderColor: isClinicAssigned
                ? colors.primary
                : s.hovered
                  ? colors.borderDark
                  : colors.border,
              borderWidth: 1.5,
              borderStyle: isClinicAssigned ? 'solid' : 'dashed',
              borderRadius: radii.xl,
              padding: spacing.lg,
              marginBottom: spacing.md,
              opacity: s.pressed ? 0.92 : 1,
            },
            Platform.OS === 'web'
              ? ({
                  cursor: 'pointer',
                  outlineStyle: 'none',
                  transition: 'all 140ms ease',
                } as unknown as ViewStyle)
              : null,
          ];
        }}
      >
        <View style={[styles.anyProviderRow, { gap: spacing.md }]}>
          <View
            style={[
              styles.noPrefIconBox,
              {
                borderRadius: radii.lg,
                backgroundColor: isClinicAssigned ? colors.primary : colors.card,
                borderColor: isClinicAssigned ? colors.primary : colors.border,
                borderWidth: sizes.borderWidth,
              },
            ]}
          >
            <AppIcon
              name="users"
              size={20}
              color={isClinicAssigned ? 'onPrimary' : 'textSecondary'}
            />
          </View>

          <View style={styles.primaryCol}>
            <View style={[styles.noPrefTitleRow, { gap: spacing.xs }]}>
              <ThemedText variant="h3" color="text" truncate style={styles.sectionHeading}>
                Any Available Provider
              </ThemedText>
            </View>
            <ThemedText variant="small" color="textSecondary" style={{ marginTop: spacing.xxs }}>
              No preferred doctor — let {selectedClinic.name} ({clinicProviderCount} doctors) assign an available clinician and time slot for your preferred date.
            </ThemedText>
          </View>

          <View
            style={[
              styles.radioCircle,
              {
                borderRadius: radii.full,
                backgroundColor: isClinicAssigned ? colors.primary : colors.surfaceSubtle,
                borderColor: isClinicAssigned ? colors.primary : colors.borderDark,
                borderWidth: sizes.borderWidth,
              },
            ]}
          >
            {isClinicAssigned ? (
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
    ) : null;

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
        <ThemedText variant="h3" color="text" style={styles.sectionHeading}>
          Recommended Providers
        </ThemedText>

        {filteredDoctors.length > 1 ? (
          <Button
            label={sortBy === 'availability' ? 'Sort: Availability' : 'Sort: Name'}
            variant={sortBy === 'name' ? 'secondary' : 'outline'}
            size="sm"
            shape="pill"
            icon="sort"
            accessibilityLabel="Change provider sort order"
            accessibilityState={{ selected: sortBy === 'name' }}
            onPress={() => {
              setFilterDirection(0);
              setSortBy((prev) => (prev === 'availability' ? 'name' : 'availability'));
              listRef.current?.scrollToOffset?.({ offset: 0, animated: false });
            }}
            style={styles.headerActionBtn}
          />
        ) : null}
      </View>

      {anyProviderOptionCard}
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
          accessibilityLabel={`Show ${nextBatchSize} more providers`}
          onPress={() => setVisibleCount((prev) => prev + PROVIDER_PAGE_SIZE)}
        />
      </View>
    ) : null;

  const emptyNode =
    clinicDoctors.length === 0 ? (
      <EmptyState
        centered
        icon="calendarX"
        title="No providers available yet"
        message="Explore partner clinics in your care network to find specialists with online booking."
        actionLabel={onViewAllHubs ? 'Explore Clinics' : undefined}
        onActionPress={onViewAllHubs}
      />
    ) : (
      <EmptyState
        centered
        icon="search"
        title="No matching specialists found"
        message="Try adjusting your search query or selecting All Specialists."
        actionLabel="Reset Filters"
        onActionPress={() => {
          setFilterDirection(-1);
          setSearchQuery('');
          setSelectedSpecialty('all');
        }}
      />
    );

  const renderDoctorItem = useCallback(
    ({ item, index }: { item: DirectoryDoctorDto; index: number }) => {
      const isSelectedItem = !isClinicAssigned && item.id === (selectedDoctor?.id ?? selectedDoctorId);
      const targetClinicId =
        isSelectedItem && selectedClinicId ? selectedClinicId : item.clinicId;
      const liveSelectedOffline =
        isSelectedItem && capabilities && capabilities.clinicId === targetClinicId
          ? !capabilities.isClinicOnline
          : undefined;
      return (
        <View style={{ marginBottom: spacing.md }}>
          <BookingDoctorCard
            doctor={item}
            index={index}
            isSelected={isSelectedItem}
            selectedClinicId={selectedClinicId}
            clinic={clinicsById.get(targetClinicId) ?? null}
            showOfflinePill={true}
            isClinicOfflineOverride={liveSelectedOffline}
            onSelectDoctor={onSelectDoctor}
            onSelectClinic={onSelectClinic}
          />
        </View>
      );
    },
    [
      capabilities,
      clinicsById,
      isClinicAssigned,
      isDesktop,
      onSelectClinic,
      onSelectDoctor,
      selectedClinicId,
      selectedDoctor?.id,
      selectedDoctorId,
      spacing.md,
    ],
  );

  const virtualizedList = (
    <MotionTransitionStage
      stageKey={`doctors-${selectedSpecialty}-${sortBy}`}
      direction={filterDirection}
      style={styles.flexList}
    >
      <Animated.FlatList
        ref={listRef}
        data={paginatedDoctors}
        keyExtractor={(item: DirectoryDoctorDto) => item.id}
        renderItem={renderDoctorItem}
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

  const selectedLocationStrip = selectedClinic ? (
    <Card
      padding="md"
      testID="booking-selected-location-banner"
      style={{
        marginBottom: spacing.md,
        backgroundColor: colors.card,
        borderColor: colors.border,
      }}
    >
      <View style={[styles.sectionHeaderRow, { gap: spacing.sm }]}>
        <View style={[styles.anyProviderRow, { gap: spacing.sm, flex: 1, minWidth: 0 }]}>
          <SquircleThumb
            name={selectedClinic.name}
            logoUrl={selectedClinic.logoUrl}
            size={38}
            fallbackIcon="building"
          />
          <View style={styles.primaryCol}>
            <View style={[styles.sectionHeaderRow, { justifyContent: 'flex-start', gap: spacing.xs }]}>
              <ThemedText variant="smallBold" color="text" truncate>
                {selectedClinic.name}
              </ThemedText>
              {isClinicOffline ? (
                <Badge label="Clinic Offline" icon="cloudOff" tone="warning" size="sm" />
              ) : !selectedClinic.supportsAppointments ? (
                <Badge label="Booking Paused" icon="alert" tone="warning" size="sm" />
              ) : (
                <Badge
                  label={`${clinicProviderCount} ${clinicProviderCount === 1 ? 'Doctor' : 'Doctors'}`}
                  tone="primary"
                  size="sm"
                />
              )}
            </View>
            {selectedClinic.address ? (
              <ThemedText variant="caption" color="textMuted" truncate>
                {selectedClinic.address}
              </ThemedText>
            ) : null}
          </View>
        </View>

        {onChangeLocation ? (
          <Button
            label="Change"
            variant="ghost"
            size="xs"
            onPress={onChangeLocation}
            accessibilityLabel="Change facility location"
          />
        ) : null}
      </View>
    </Card>
  ) : null;

  return (
    <View style={styles.container}>
      {headerSlot}

      {selectedLocationStrip}

      <View style={{ marginBottom: spacing.lg }}>
        <SearchBar
          variant="pill"
          value={searchQuery}
          onChangeText={setSearchQuery}
          onClear={() => setSearchQuery('')}
          placeholder={
            selectedClinic
              ? `Search doctors or specialties at ${selectedClinic.name}...`
              : 'Search doctor, specialty, or clinic...'
          }
          accessibilityLabel="Search doctor, specialty, or clinic"
        />

        <FilterChipBar
          items={specialtyItems}
          selectedKey={selectedSpecialty}
          onSelect={handleSelectSpecialty}
          variant="solid"
          style={
            isCompact
              ? { marginTop: spacing.xs, marginHorizontal: -spacing.lg }
              : { marginTop: spacing.xs }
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
          {facilitySection ? <View style={styles.secondaryCol}>{facilitySection}</View> : null}
        </View>
      ) : (
        virtualizedList
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    minHeight: 0,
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
    width: 340,
    flexShrink: 0,
  },
  flexList: {
    flex: 1,
    minHeight: 0,
  },
  anyProviderCard: {
    width: '100%',
  },
  anyProviderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  noPrefIconBox: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  noPrefTitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  radioCircle: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  radioDot: {
    width: 10,
    height: 10,
  },
});

export const BookingDoctorStep = memo(BookingDoctorStepComponent);
export default BookingDoctorStep;
