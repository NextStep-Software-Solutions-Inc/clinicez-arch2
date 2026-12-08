import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type PressableStateCallbackType,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useUser } from '@clerk/expo';
import { useAuth } from '../../contexts/AuthContext';
import { useNotificationContext } from '../../contexts/NotificationContext';
import { useResolvedAvatarUri } from '../../hooks/useResolvedAvatarUri';
import { usePatientId } from '../../hooks/usePatientId';
import { useNetworkOnline } from '../../hooks/useNetworkOnline';
import { useContentInsets } from '../../hooks/useContentInsets';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../hooks/useScreenLayout';
import { useAppTheme } from '../../contexts/ThemeContext';
import {
  AppIcon,
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  FilterChipBar,
  IconButton,
  MotionCardEnter,
  MotionCollapsible,
  MotionTransitionStage,
  SearchBar,
  SkeletonCard,
  ThemedText,
  type FilterChipItem,
  type TextInput as RNTextInput,
} from '@ui';
import HomeHeader from '../../components/home/HomeHeader';
import HomeOfflinePillBanner from '../../components/home/HomeOfflinePillBanner';
import { SquircleThumb } from '../../components/discovery/DetailUiParts';
import {
  formatAvailabilitySummary,
  queryDirectorySearchCatalog,
  resolveDefaultAffiliation,
  resolveDoctorAffiliations,
} from '../../services/search/directorySearchService';
import type {
  DirectoryClinicDto,
  DirectoryDoctorAffiliationDto,
  DirectoryDoctorDto,
  DirectorySearchResponseDto,
  DirectoryServiceDto,
  SearchCategoryFilter,
} from '../../services/api/homeApi';

export interface DirectorySearchRouteParams {
  initialQuery?: string;
  category?: SearchCategoryFilter;
  autoFocus?: boolean;
  openFilters?: boolean;
}

type CardInteractionState = PressableStateCallbackType & {
  hovered?: boolean;
  focused?: boolean;
};

type VirtualizedDirectoryRow =
  | { kind: 'doctor'; item: DirectoryDoctorDto }
  | { kind: 'clinic'; item: DirectoryClinicDto }
  | { kind: 'service'; item: DirectoryServiceDto };

const CATEGORY_TABS: readonly { key: SearchCategoryFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'doctors', label: 'Doctors' },
  { key: 'clinics', label: 'Clinics' },
  { key: 'services', label: 'Services' },
];

const CATEGORY_ORDER: Record<SearchCategoryFilter, number> = {
  all: 0,
  doctors: 1,
  clinics: 2,
  services: 3,
};

const ALL_PREVIEW_TAKE = 25;
const CATEGORY_PAGE_SIZE = 50;

function mergeUniqueById<T extends { id: string }>(prev: T[], next: T[]): T[] {
  if (next.length === 0) return prev;
  const seen = new Set(prev.map((item) => item.id));
  const merged = [...prev];
  for (const item of next) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

function formatLoadMoreLabel(loadedCount: number, totalCount: number): string {
  const remaining = Math.max(0, totalCount - loadedCount);
  if (remaining <= CATEGORY_PAGE_SIZE) {
    return `Show remaining ${remaining}`;
  }
  return `Show ${CATEGORY_PAGE_SIZE} more (${remaining} left)`;
}

const IGNORED_SPECIALTIES = new Set([
  'multi-specialty care',
  'outpatient care center',
  'general practice',
]);

const REDUNDANT_SERVICE_TAGS = new Set([
  'booking paused',
  'transparent pricing',
  'network benefit',
  'online scheduling',
]);

function formatPascalTokens(value: string | null | undefined): string {
  if (!value) return '';
  return value.replace(/([a-z]{2})([A-Z])/g, '$1 $2').trim();
}

function formatSectionCount(shown: number, total: number): string {
  if (total > shown) {
    return `Showing ${shown} of ${total}`;
  }
  return String(total);
}

function matchesSpecialtyFilter(
  candidates: Array<string | null | undefined>,
  specialty: string | null,
): boolean {
  if (!specialty) return true;
  const target = specialty.trim().toLowerCase();
  return candidates.some((c) => (c ?? '').toLowerCase().includes(target));
}

function HorizontalScrollRow({
  children,
  gap,
}: {
  children: React.ReactNode;
  gap: number;
}) {
  const { spacing } = useAppTheme();
  const ringClearance = spacing.xs + spacing.xxs;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      nestedScrollEnabled={true}
      overScrollMode="never"
      style={[
        styles.horizontalScroll,
        {
          marginHorizontal: -ringClearance,
          marginVertical: -spacing.xs,
        },
      ]}
      contentContainerStyle={[
        styles.horizontalRow,
        {
          gap,
          paddingHorizontal: ringClearance,
          paddingVertical: ringClearance,
        },
      ]}
    >
      {children}
    </ScrollView>
  );
}

export default function DirectorySearchScreen() {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const params = (route.params ?? {}) as DirectorySearchRouteParams;

  const { getToken } = useAuth();
  const { user } = useUser();
  const patientId = usePatientId();
  const { unreadCount } = useNotificationContext();
  const { isOnline } = useNetworkOnline();
  const contentInsets = useContentInsets();
  const layout = useScreenLayout();
  const { isCompact, isDesktop, isWorkstation } = layout;
  const isWebWorkstation = Platform.OS === 'web' && isWorkstation;

  const scrollY = useRef(new Animated.Value(0)).current;
  const mainScrollRef = useRef<any>(null);
  const flatListRef = useRef<any>(null);
  const isLoadingMoreRef = useRef(false);
  const inputRef = useRef<RNTextInput | null>(null);

  const [query, setQuery] = useState<string>(params.initialQuery ?? '');
  const [debouncedQuery, setDebouncedQuery] = useState<string>(params.initialQuery ?? '');
  const [category, setCategory] = useState<SearchCategoryFilter>(params.category ?? 'all');
  const prevCategoryRef = useRef<SearchCategoryFilter>(params.category ?? 'all');
  const [filtersExpanded, setFiltersExpanded] = useState<boolean>(Boolean(params.openFilters));
  const [openNowOnly, setOpenNowOnly] = useState<boolean>(false);
  const [availableTodayOnly, setAvailableTodayOnly] = useState<boolean>(false);
  const [selectedSpecialty, setSelectedSpecialty] = useState<string | null>(null);
  const [availableSpecialties, setAvailableSpecialties] = useState<string[]>([]);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const [results, setResults] = useState<DirectorySearchResponseDto | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [isOfflineFallback, setIsOfflineFallback] = useState<boolean>(false);
  const [selectedClinicByDoctor, setSelectedClinicByDoctor] = useState<Record<string, string>>({});

  const tabDirection: -1 | 0 | 1 = useMemo(() => {
    const diff = CATEGORY_ORDER[category] - CATEGORY_ORDER[prevCategoryRef.current];
    if (diff > 0) return 1;
    if (diff < 0) return -1;
    return 0;
  }, [category]);

  useEffect(() => {
    prevCategoryRef.current = category;
  }, [category]);

  useEffect(() => {
    if (params.category) {
      setCategory(params.category);
    }
    if (params.openFilters !== undefined) {
      setFiltersExpanded(Boolean(params.openFilters));
    }
    if (params.initialQuery !== undefined) {
      setQuery(params.initialQuery);
      setDebouncedQuery(params.initialQuery);
    }
  }, [params.category, params.initialQuery, params.openFilters]);

  useEffect(() => {
    if (params.autoFocus) {
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 120);
      return () => clearTimeout(timer);
    }
  }, [params.autoFocus]);

  useEffect(() => {
    const handle = setTimeout(() => {
      setDebouncedQuery(query);
    }, 220);
    return () => clearTimeout(handle);
  }, [query]);

  useEffect(() => {
    let active = true;
    setIsLoading(true);

    const trimmedQuery = debouncedQuery.trim();
    const effectiveQuery = trimmedQuery || selectedSpecialty || '';
    const hasComposed = Boolean(trimmedQuery && selectedSpecialty);
    const requestTake = hasComposed
      ? 200
      : category === 'all'
        ? ALL_PREVIEW_TAKE
        : CATEGORY_PAGE_SIZE;

    queryDirectorySearchCatalog(getToken, patientId, {
      q: effectiveQuery,
      category,
      openNowOnly,
      availableTodayOnly,
      take: requestTake,
      skip: 0,
    })
      .then(({ data, fromServer }) => {
        if (!active) return;
        setResults(data);
        setIsOfflineFallback(!fromServer && isOnline);

        if (
          !trimmedQuery &&
          !selectedSpecialty &&
          !openNowOnly &&
          !availableTodayOnly &&
          category === 'all'
        ) {
          const tally = new Map<string, number>();
          for (const doc of data.doctors) {
            const spec = doc.specialty?.trim();
            if (spec && !IGNORED_SPECIALTIES.has(spec.toLowerCase())) {
              tally.set(spec, (tally.get(spec) ?? 0) + 1);
            }
          }
          for (const clinic of data.clinics) {
            const spec = clinic.primarySpecialty?.trim();
            if (spec && !IGNORED_SPECIALTIES.has(spec.toLowerCase())) {
              tally.set(spec, (tally.get(spec) ?? 0) + 1);
            }
          }
          const ranked = Array.from(tally.entries())
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .slice(0, 8)
            .map(([name]) => name);
          if (ranked.length > 0) {
            setAvailableSpecialties(ranked);
          }
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [
    availableTodayOnly,
    category,
    debouncedQuery,
    getToken,
    isOnline,
    openNowOnly,
    patientId,
    reloadNonce,
    selectedSpecialty,
  ]);

  const fullName = useMemo(() => {
    return (
      user?.fullName ??
      ([user?.firstName, user?.lastName].filter(Boolean).join(' ') || 'Patient')
    );
  }, [user?.firstName, user?.fullName, user?.lastName]);

  const resolvedAvatarUrl = useResolvedAvatarUri(user?.imageUrl ?? null, getToken);

  const navigateToMainRoute = useCallback(
    (screenName: string, screenParams?: Record<string, unknown>) => {
      const parent = navigation.getParent?.();
      const grandParent = parent?.getParent?.();
      if (grandParent) {
        grandParent.navigate(screenName, screenParams);
        return;
      }
      if (parent) {
        parent.navigate(screenName, screenParams);
        return;
      }
      navigation.navigate('Main', { screen: screenName, params: screenParams });
    },
    [navigation],
  );

  const handleGoBackHome = useCallback(() => {
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    navigation.navigate('Home');
  }, [navigation]);

  const handleBookDoctor = useCallback(
    (doctor: DirectoryDoctorDto, affiliation?: DirectoryDoctorAffiliationDto | null) => {
      const targetClinicId = affiliation?.clinicId ?? doctor.clinicId;
      const targetSupportsAppointments = affiliation
        ? affiliation.supportsAppointments
        : doctor.clinicSupportsAppointments;
      const targetClinicOnline = affiliation
        ? affiliation.isClinicOnline !== false
        : doctor.clinicIsOnline !== false;
      if (!targetSupportsAppointments || !targetClinicOnline || !targetClinicId) {
        return;
      }
      navigateToMainRoute('BookingDraftScreen', {
        clinicId: targetClinicId,
        providerId: affiliation?.providerId || doctor.id,
        practitionerId: doctor.practitionerId ?? undefined,
        providerName: doctor.name,
        reason: `Consultation with ${doctor.name}`,
      });
    },
    [navigateToMainRoute],
  );

  const handleOpenDoctorProfile = useCallback(
    (doctor: DirectoryDoctorDto, affiliation?: DirectoryDoctorAffiliationDto | null) => {
      const targetId = doctor.practitionerId ?? doctor.id;
      navigateToMainRoute('ProviderProfileScreen', {
        id: targetId,
        ...(affiliation?.clinicId ? { clinicId: affiliation.clinicId } : {}),
      });
    },
    [navigateToMainRoute],
  );

  const handleOpenClinic = useCallback(
    (clinic: DirectoryClinicDto) => {
      navigateToMainRoute('ClinicDetailsScreen', {
        clinicId: clinic.id,
        id: clinic.id,
      });
    },
    [navigateToMainRoute],
  );

  const handleScheduleService = useCallback(
    (service: DirectoryServiceDto, clinicPaused: boolean) => {
      if (clinicPaused) {
        navigateToMainRoute('ClinicDetailsScreen', {
          clinicId: service.clinicId,
          id: service.clinicId,
        });
        return;
      }
      navigateToMainRoute('BookingDraftScreen', {
        clinicId: service.clinicId,
        serviceId: service.id,
        reason: service.name,
      });
    },
    [navigateToMainRoute],
  );

  const handleSelectCategory = useCallback((nextCategory: SearchCategoryFilter) => {
    setCategory(nextCategory);
    scrollY.setValue(0);
    mainScrollRef.current?.scrollTo?.({ y: 0, animated: true });
    flatListRef.current?.scrollToOffset?.({ offset: 0, animated: true });
  }, [scrollY]);

  const handleClearTrayFilters = useCallback(() => {
    setOpenNowOnly(false);
    setAvailableTodayOnly(false);
    setSelectedSpecialty(null);
  }, []);

  const handleResetAll = useCallback(() => {
    setQuery('');
    setCategory('all');
    setOpenNowOnly(false);
    setAvailableTodayOnly(false);
    setSelectedSpecialty(null);
  }, []);

  const hasComposedSpecialty = Boolean(debouncedQuery.trim() && selectedSpecialty);

  const doctors = useMemo(() => {
    if (category !== 'all' && category !== 'doctors') return [];
    const raw = results?.doctors ?? [];
    if (!hasComposedSpecialty) return raw;
    return raw.filter((doc) =>
      matchesSpecialtyFilter(
        [
          doc.specialty,
          ...(doc.affiliations?.map((a) => a.localSpecialty) ?? []),
          ...doc.tags,
        ],
        selectedSpecialty,
      ),
    );
  }, [category, hasComposedSpecialty, results?.doctors, selectedSpecialty]);

  const clinics = useMemo(() => {
    if (category !== 'all' && category !== 'clinics') return [];
    const raw = results?.clinics ?? [];
    if (!hasComposedSpecialty) return raw;
    return raw.filter((clinic) =>
      matchesSpecialtyFilter([clinic.primarySpecialty, ...clinic.tags], selectedSpecialty),
    );
  }, [category, hasComposedSpecialty, results?.clinics, selectedSpecialty]);

  const services = useMemo(() => {
    if (category !== 'all' && category !== 'services') return [];
    const raw = results?.services ?? [];
    if (!hasComposedSpecialty) return raw;
    return raw.filter((svc) =>
      matchesSpecialtyFilter(
        [svc.name, svc.subtitle, svc.description, ...svc.tags],
        selectedSpecialty,
      ),
    );
  }, [category, hasComposedSpecialty, results?.services, selectedSpecialty]);

  const handleLoadMore = useCallback(async () => {
    if (
      isLoadingMoreRef.current ||
      isLoadingMore ||
      isLoading ||
      category === 'all' ||
      hasComposedSpecialty ||
      !results
    ) {
      return;
    }

    const skip =
      category === 'doctors'
        ? results.doctors.length
        : category === 'clinics'
          ? results.clinics.length
          : results.services.length;

    const totalForCategory = results.counts[category];
    if (skip >= totalForCategory) {
      return;
    }

    const trimmedQuery = debouncedQuery.trim();
    const effectiveQuery = trimmedQuery || selectedSpecialty || '';

    isLoadingMoreRef.current = true;
    setIsLoadingMore(true);
    try {
      const { data, fromServer } = await queryDirectorySearchCatalog(getToken, patientId, {
        q: effectiveQuery,
        category,
        openNowOnly,
        availableTodayOnly,
        take: CATEGORY_PAGE_SIZE,
        skip,
      });

      setIsOfflineFallback(!fromServer && isOnline);
      setResults((prev) => {
        if (!prev) return data;
        return {
          ...prev,
          counts: data.counts,
          doctors:
            category === 'doctors'
              ? mergeUniqueById(prev.doctors, data.doctors)
              : prev.doctors,
          clinics:
            category === 'clinics'
              ? mergeUniqueById(prev.clinics, data.clinics)
              : prev.clinics,
          services:
            category === 'services'
              ? mergeUniqueById(prev.services, data.services)
              : prev.services,
        };
      });
    } finally {
      isLoadingMoreRef.current = false;
      setIsLoadingMore(false);
    }
  }, [
    availableTodayOnly,
    category,
    debouncedQuery,
    getToken,
    hasComposedSpecialty,
    isLoading,
    isLoadingMore,
    isOnline,
    openNowOnly,
    patientId,
    results,
    selectedSpecialty,
  ]);

  const rawCounts = results?.counts ?? { all: 0, doctors: 0, clinics: 0, services: 0 };
  const counts = useMemo(() => {
    if (!hasComposedSpecialty) return rawCounts;
    const dCount = category === 'all' || category === 'doctors' ? doctors.length : rawCounts.doctors;
    const cCount = category === 'all' || category === 'clinics' ? clinics.length : rawCounts.clinics;
    const sCount = category === 'all' || category === 'services' ? services.length : rawCounts.services;
    return {
      all: dCount + cCount + sCount,
      doctors: dCount,
      clinics: cCount,
      services: sCount,
    };
  }, [category, clinics.length, doctors.length, hasComposedSpecialty, rawCounts, services.length]);

  const categoryItems: FilterChipItem<SearchCategoryFilter>[] = useMemo(
    () =>
      CATEGORY_TABS.map((tab) => ({
        key: tab.key,
        label: tab.label,
        count: counts[tab.key],
      })),
    [counts],
  );

  const activeFilterCount =
    (openNowOnly ? 1 : 0) + (availableTodayOnly ? 1 : 0) + (selectedSpecialty ? 1 : 0);

  const hasAnyResults = doctors.length > 0 || clinics.length > 0 || services.length > 0;
  const activeCategoryLoaded =
    category === 'doctors'
      ? doctors.length
      : category === 'clinics'
        ? clinics.length
        : category === 'services'
          ? services.length
          : 0;
  const activeCategoryTotal = category === 'all' ? 0 : counts[category];
  const virtualizedRows = useMemo<VirtualizedDirectoryRow[]>(() => {
    if (category === 'doctors') {
      return doctors.map((item) => ({ kind: 'doctor', item }));
    }
    if (category === 'clinics') {
      return clinics.map((item) => ({ kind: 'clinic', item }));
    }
    if (category === 'services') {
      return services.map((item) => ({ kind: 'service', item }));
    }
    return [];
  }, [category, clinics, doctors, services]);

  const activeCategoryHeading =
    category === 'doctors'
      ? 'Doctors & Specialists'
      : category === 'clinics'
        ? 'Clinics & Care Centers'
        : 'Clinical Services';

  const emptyActionLabel =
    query.length > 0 && activeFilterCount > 0
      ? 'Clear search & filters'
      : query.length > 0
        ? 'Clear search'
        : activeFilterCount > 0
          ? 'Clear filters'
          : category !== 'all'
            ? 'Show All Categories'
            : undefined;
  const maxWidth = isDesktop ? SCREEN_MAX_WIDTH.content : SCREEN_MAX_WIDTH.form;

  const getInteractiveCardStyle = (
    state: CardInteractionState,
    extra: ViewStyle,
  ): ViewStyle[] => {
    const hovered = Boolean(state.hovered);
    return [
      styles.resultCard,
      {
        backgroundColor: colors.card,
        borderColor: hovered ? colors.primaryBorder : colors.border,
        borderWidth: sizes.borderWidth,
        borderRadius: radii.xl,
        padding: spacing.lg,
        gap: spacing.md,
        opacity: state.pressed ? 0.96 : 1,
      },
      Platform.OS === 'web'
        ? ({
            cursor: 'pointer',
            transition: 'border-color 140ms ease, background-color 140ms ease',
          } as ViewStyle)
        : null,
      Platform.OS === 'web' && state.focused
        ? ({
            outlineColor: colors.focusRing,
            outlineWidth: 2,
            outlineOffset: 2,
            outlineStyle: 'solid',
          } as ViewStyle)
        : null,
      extra,
    ].filter(Boolean) as ViewStyle[];
  };

  const renderDoctorCard = (
    doctor: DirectoryDoctorDto,
    doctorIdx: number,
    cellStyle: ViewStyle,
  ) => {
    const doctorKey = doctor.practitionerId ?? doctor.id;
    const affiliations = resolveDoctorAffiliations(doctor);
    const activeAffiliation = resolveDefaultAffiliation(
      doctor,
      selectedClinicByDoctor[doctorKey],
    );
    const activeClinicName = activeAffiliation?.clinicName ?? doctor.clinicName;
    const activeClinicAddress =
      activeAffiliation?.clinicAddress ?? doctor.clinicAddress;
    const activeSpecialty =
      activeAffiliation?.localSpecialty || doctor.specialty;
    const activeSupportsAppointments = activeAffiliation
      ? activeAffiliation.supportsAppointments
      : doctor.clinicSupportsAppointments;
    const activeClinicOnline = activeAffiliation
      ? activeAffiliation.isClinicOnline !== false
      : doctor.clinicIsOnline !== false;
    const isDoctorBookable = Boolean(activeSupportsAppointments && activeClinicOnline);
    const activeNextAvailableLabel =
      activeAffiliation?.nextAvailableLabel || doctor.nextAvailableLabel;
    const scheduleSummary = formatAvailabilitySummary(
      activeAffiliation?.availabilities,
    );
    const facilitySubtitle = [activeClinicName, activeClinicAddress]
      .filter(Boolean)
      .join(' • ');

    const cleanTags = doctor.tags
      .filter((t) => {
        const lower = t.toLowerCase();
        return (
          lower !== 'booking paused' &&
          lower !== 'clinic offline' &&
          lower !== 'open network' &&
          lower !== 'next-day appt' &&
          lower !== activeSpecialty.toLowerCase()
        );
      })
      .slice(0, 2);

    const cardNode = (
      <Pressable
        onPress={() => handleOpenDoctorProfile(doctor, activeAffiliation)}
        accessibilityRole={Platform.OS === 'web' ? undefined : 'button'}
        accessibilityLabel={`${doctor.name}, ${activeSpecialty}`}
        style={(state) =>
          getInteractiveCardStyle(state as CardInteractionState, styles.gridInnerCard)
        }
      >
        <View style={[styles.cardHeaderRow, { gap: spacing.md }]}>
          <SquircleThumb
            name={doctor.name}
            logoUrl={doctor.avatarUrl}
            size={52}
            textVariant="bodyBold"
          />

          <View style={styles.cardMainCopy}>
            <View style={[styles.titleBadgeRow, { gap: spacing.sm }]}>
              <ThemedText variant="bodyBold" truncate style={styles.flexTitle}>
                {doctor.name}
              </ThemedText>
              <Badge
                size="sm"
                tone={doctor.isVerified ? 'success' : 'neutral'}
                icon={doctor.isVerified ? 'badgeCheck' : undefined}
                label={doctor.isVerified ? 'Verified' : 'Saved Contact'}
              />
            </View>

            <ThemedText variant="smallBold" color="primary" truncate>
              {activeSpecialty}
            </ThemedText>

            {facilitySubtitle ? (
              <ThemedText variant="small" color="textSecondary" truncate>
                {facilitySubtitle}
              </ThemedText>
            ) : null}

            {scheduleSummary ? (
              <ThemedText variant="caption" color="textMuted" truncate>
                Hours: {scheduleSummary}
              </ThemedText>
            ) : null}
          </View>
        </View>

        {affiliations.length > 1 ? (
          <View style={{ gap: spacing.xs }}>
            <ThemedText variant="caption" color="textMuted" truncate>
              Select location ({affiliations.length})
            </ThemedText>
            <HorizontalScrollRow gap={spacing.xs}>
              {affiliations.map((aff) => {
                const isClinicSelected = activeAffiliation?.clinicId === aff.clinicId;
                return (
                  <Chip
                    key={`${aff.clinicId}-${aff.providerId ?? 'primary'}`}
                    size="xs"
                    variant="soft"
                    tone="primary"
                    label={aff.clinicName}
                    active={isClinicSelected}
                    onPress={(e) => {
                      e?.stopPropagation?.();
                      setSelectedClinicByDoctor((prev) => ({
                        ...prev,
                        [doctorKey]: aff.clinicId,
                      }));
                    }}
                  />
                );
              })}
            </HorizontalScrollRow>
          </View>
        ) : null}

        {activeSupportsAppointments && cleanTags.length > 0 ? (
          <HorizontalScrollRow gap={spacing.xs}>
            {cleanTags.map((tag) => (
              <Badge key={tag} size="sm" tone="neutral" label={tag} />
            ))}
          </HorizontalScrollRow>
        ) : null}

        <View style={[styles.cardBottomRow, { gap: spacing.sm }]}>
          <View style={[styles.bottomMetaLeft, { gap: spacing.xs }]}>
            {isDoctorBookable ? (
              <>
                <AppIcon name="calendar" size={sizes.iconSm} color="primaryText" />
                <ThemedText
                  variant="small"
                  color="textSecondary"
                  truncate
                  tooltip={`Available: ${activeNextAvailableLabel}`}
                >
                  Available:{' '}
                  <ThemedText variant="smallBold" color="text">
                    {activeNextAvailableLabel}
                  </ThemedText>
                </ThemedText>
              </>
            ) : !activeSupportsAppointments ? (
              <>
                <AppIcon name="clock" size={sizes.iconSm} color="warningText" />
                <ThemedText variant="small" color="warningText" truncate>
                  Appointments unavailable
                </ThemedText>
              </>
            ) : null}
          </View>

          <Button
            label={
              !activeSupportsAppointments
                ? 'Booking Paused'
                : !activeClinicOnline
                  ? 'Clinic Offline'
                  : 'Book Visit'
            }
            variant="primary"
            size="sm"
            shape="pill"
            disabled={!isDoctorBookable}
            accessibilityLabel={
              !activeSupportsAppointments
                ? `Booking paused for ${doctor.name}`
                : !activeClinicOnline
                  ? `${activeClinicName} is currently offline`
                  : `Book visit with ${doctor.name}`
            }
            onPress={(e) => {
              e?.stopPropagation?.();
              handleBookDoctor(doctor, activeAffiliation);
            }}
          />
        </View>
      </Pressable>
    );

    if (doctorIdx < 8) {
      return (
        <MotionCardEnter key={doctor.id} index={doctorIdx} style={cellStyle}>
          {cardNode}
        </MotionCardEnter>
      );
    }

    return (
      <View key={doctor.id} style={cellStyle}>
        {cardNode}
      </View>
    );
  };

  const renderClinicCard = (
    clinic: DirectoryClinicDto,
    clinicIdx: number,
    cellStyle: ViewStyle,
  ) => {
    const imageUri = clinic.coverImageUrl ?? clinic.logoUrl;
    const isClinicPaused = !clinic.supportsAppointments;
    const isClinicOffline = clinic.isClinicOnline === false;
    const isClinicMembersOnly = Boolean(clinic.isGated && !clinic.isUnlocked);
    const primarySpecialtyLabel = clinic.primarySpecialty ?? 'Outpatient Clinic';
    const visibleClinicTags = clinic.tags
      .filter((t) => {
        const lower = t.toLowerCase();
        return (
          lower !== 'booking paused' &&
          lower !== 'clinic offline' &&
          lower !== 'open network' &&
          lower !== primarySpecialtyLabel.toLowerCase()
        );
      })
      .slice(0, 2);

    const cardNode = (
      <Pressable
        onPress={() => handleOpenClinic(clinic)}
        accessibilityRole={Platform.OS === 'web' ? undefined : 'button'}
        accessibilityLabel={`${clinic.name} clinic`}
        style={(state) =>
          getInteractiveCardStyle(state as CardInteractionState, styles.gridInnerCard)
        }
      >
        <View style={[styles.cardHeaderRow, { gap: spacing.md }]}>
          <SquircleThumb
            name={clinic.name}
            logoUrl={imageUri}
            fallbackIcon="building"
            size={52}
          />

          <View style={styles.cardMainCopy}>
            <View style={[styles.titleBadgeRow, { gap: spacing.sm }]}>
              <ThemedText variant="bodyBold" truncate style={styles.flexTitle}>
                {clinic.name}
              </ThemedText>

              {isClinicPaused || isClinicMembersOnly || !isClinicOffline ? (
                <Badge
                  size="sm"
                  icon={
                    isClinicPaused
                      ? 'alert'
                      : isClinicMembersOnly
                        ? 'lock'
                        : undefined
                  }
                  tone={
                    isClinicPaused || isClinicMembersOnly
                      ? 'warning'
                      : clinic.isOpenNow
                        ? 'success'
                        : 'neutral'
                  }
                  label={
                    isClinicPaused
                      ? 'Booking Paused'
                      : isClinicMembersOnly
                        ? 'Members Only'
                        : clinic.openStatusLabel
                  }
                />
              ) : null}
            </View>

            <ThemedText variant="smallBold" color="primary" truncate>
              {primarySpecialtyLabel}
            </ThemedText>

            {clinic.address ? (
              <ThemedText variant="small" color="textSecondary" truncate>
                {clinic.address}
              </ThemedText>
            ) : null}

            {clinic.operatingHours ? (
              <ThemedText variant="caption" color="textMuted" truncate>
                Hours: {clinic.operatingHours}
              </ThemedText>
            ) : null}
          </View>
        </View>

        {visibleClinicTags.length > 0 ? (
          <HorizontalScrollRow gap={spacing.xs}>
            {visibleClinicTags.map((tag) => (
              <Badge key={tag} size="sm" tone="neutral" label={tag} />
            ))}
          </HorizontalScrollRow>
        ) : null}

        <View style={[styles.cardBottomRow, { gap: spacing.sm }]}>
          <View style={[styles.bottomMetaLeft, { gap: spacing.xs }]}>
            <AppIcon
              name={
                isClinicPaused
                  ? 'clock'
                  : isClinicOffline
                    ? 'cloudOff'
                    : clinic.nextAvailableLabel
                      ? 'clock'
                      : 'badgeCheck'
              }
              size={sizes.iconSm}
              color={isClinicPaused || isClinicOffline ? 'warningText' : 'primaryText'}
            />
            {isClinicPaused ? (
              <ThemedText variant="small" color="warningText" truncate>
                Online booking paused
              </ThemedText>
            ) : isClinicOffline ? (
              <ThemedText variant="small" color="warningText" truncate>
                Currently Offline
              </ThemedText>
            ) : clinic.nextAvailableLabel ? (
              <ThemedText
                variant="small"
                color="textSecondary"
                truncate
                tooltip={`Available: ${clinic.nextAvailableLabel}`}
              >
                Available:{' '}
                <ThemedText variant="smallBold" color="text">
                  {clinic.nextAvailableLabel}
                </ThemedText>
              </ThemedText>
            ) : clinic.activeMemberCount > 0 ? (
              <ThemedText variant="small" color="textSecondary" truncate>
                {clinic.activeMemberCount} Specialists
              </ThemedText>
            ) : (
              <ThemedText variant="small" color="textSecondary" truncate>
                {clinic.operatingHours ?? 'Online Booking'}
              </ThemedText>
            )}
          </View>

          <Button
            label="View Clinic"
            variant="primary"
            size="sm"
            shape="pill"
            accessibilityLabel={`View ${clinic.name}`}
            onPress={(e) => {
              e?.stopPropagation?.();
              handleOpenClinic(clinic);
            }}
          />
        </View>
      </Pressable>
    );

    if (clinicIdx < 8) {
      return (
        <MotionCardEnter key={clinic.id} index={clinicIdx} style={cellStyle}>
          {cardNode}
        </MotionCardEnter>
      );
    }

    return (
      <View key={clinic.id} style={cellStyle}>
        {cardNode}
      </View>
    );
  };

  const renderServiceCard = (
    service: DirectoryServiceDto,
    serviceIdx: number,
    cellStyle: ViewStyle,
  ) => {
    const parentClinic = (results?.clinics ?? []).find((c) => c.id === service.clinicId);
    const isServicePaused = Boolean(
      service.clinicSupportsAppointments === false ||
        (parentClinic && !parentClinic.supportsAppointments) ||
        service.tags.some((t) => t.toLowerCase() === 'booking paused'),
    );
    const isServiceOffline = Boolean(
      service.isClinicOnline === false ||
        (parentClinic && parentClinic.isClinicOnline === false),
    );
    const isServiceBlocked = isServicePaused || isServiceOffline;
    const formattedDescription = formatPascalTokens(service.description);
    const showDescription =
      Boolean(formattedDescription) &&
      formattedDescription.toLowerCase() !== service.clinicName.toLowerCase();

    const meaningfulTags = service.tags
      .filter((t) => {
        const lower = t.toLowerCase();
        return !REDUNDANT_SERVICE_TAGS.has(lower) && !lower.includes('min session');
      })
      .slice(0, 2);

    const cardNode = (
      <Pressable
        onPress={() => handleScheduleService(service, isServiceBlocked)}
        accessibilityRole={Platform.OS === 'web' ? undefined : 'button'}
        accessibilityLabel={`${service.name} at ${service.clinicName}`}
        style={(state) =>
          getInteractiveCardStyle(state as CardInteractionState, styles.gridInnerCard)
        }
      >
        <View style={[styles.cardHeaderRow, { gap: spacing.md }]}>
          <SquircleThumb
            name={service.name}
            fallbackIcon="heartPulse"
            tone="secondary"
            size={52}
          />

          <View style={styles.cardMainCopy}>
            <View style={[styles.titleBadgeRow, { gap: spacing.sm }]}>
              <ThemedText variant="bodyBold" truncate style={styles.flexTitle}>
                {service.name}
              </ThemedText>

              <Badge
                size="sm"
                tone={isServicePaused ? 'warning' : 'primary'}
                label={isServicePaused ? 'Booking Paused' : service.priceBadgeLabel}
              />
            </View>

            <ThemedText variant="smallBold" color="primary" truncate>
              {service.clinicName}
            </ThemedText>

            {showDescription ? (
              <ThemedText variant="small" color="textSecondary" truncate>
                {formattedDescription}
              </ThemedText>
            ) : null}
          </View>
        </View>

        {meaningfulTags.length > 0 ? (
          <HorizontalScrollRow gap={spacing.xs}>
            {meaningfulTags.map((tag) => (
              <Badge key={tag} size="sm" tone="neutral" label={tag} />
            ))}
          </HorizontalScrollRow>
        ) : null}

        <View style={[styles.cardBottomRow, { gap: spacing.sm }]}>
          <View style={[styles.bottomMetaLeft, { gap: spacing.xs }]}>
            {service.durationMinutes != null && service.durationMinutes > 0 ? (
              <>
                <AppIcon name="clock" size={sizes.iconSm} color="primaryText" />
                <ThemedText
                  variant="small"
                  color="textSecondary"
                  truncate
                  tooltip={`Duration: ${service.durationMinutes} min`}
                >
                  Duration:{' '}
                  <ThemedText variant="smallBold" color="text">
                    {service.durationMinutes} min
                  </ThemedText>
                </ThemedText>
              </>
            ) : null}
          </View>

          <Button
            label={
              isServicePaused
                ? 'Booking Paused'
                : isServiceOffline
                  ? 'Clinic Offline'
                  : 'Schedule'
            }
            variant="primary"
            size="sm"
            shape="pill"
            disabled={isServiceBlocked}
            accessibilityLabel={
              isServicePaused
                ? `Booking paused for ${service.name}`
                : isServiceOffline
                  ? `${service.clinicName} is currently offline`
                  : `Schedule ${service.name}`
            }
            onPress={(e) => {
              e?.stopPropagation?.();
              handleScheduleService(service, isServiceBlocked);
            }}
          />
        </View>
      </Pressable>
    );

    if (serviceIdx < 8) {
      return (
        <MotionCardEnter key={service.id} index={serviceIdx} style={cellStyle}>
          {cardNode}
        </MotionCardEnter>
      );
    }

    return (
      <View key={service.id} style={cellStyle}>
        {cardNode}
      </View>
    );
  };

  const scrollBottomPadding = layout.getTabBottomPadding(contentInsets.bottom, { isOnline });
  const handleScrollEvent = Animated.event(
    [{ nativeEvent: { contentOffset: { y: scrollY } } }],
    { useNativeDriver: Platform.OS !== 'web' },
  );

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.safeRoot, { backgroundColor: colors.background }]}
    >
      <HomeHeader
        scrollY={scrollY}
        title="Find Care"
        subtitle={
          debouncedQuery.trim()
            ? `Results for "${debouncedQuery.trim()}"`
            : selectedSpecialty
              ? `Filtered by ${selectedSpecialty}`
              : 'Doctors, clinics & services'
        }
        fullName={fullName}
        avatarUrl={resolvedAvatarUrl}
        unreadCount={unreadCount}
        showBackButton={true}
        showBrand={!isWebWorkstation}
        alwaysShowTitle={true}
        showAccountActions={!isWebWorkstation}
        maxContentWidth={isDesktop ? SCREEN_MAX_WIDTH.content : undefined}
        horizontalPadding={layout.horizontalPadding}
        onBackPress={handleGoBackHome}
        onBrandPress={handleGoBackHome}
        onNotificationsPress={() => navigateToMainRoute('NotificationScreen')}
        onAvatarPress={() => navigateToMainRoute('ProfileScreen')}
      />

      {/* Sticky Search Controls, Category Tabs & Collapsible Filter Tray */}
      <View
        style={[
          styles.controlsOuter,
          {
            backgroundColor: colors.background,
            paddingHorizontal: layout.horizontalPadding,
            paddingTop: spacing.sm,
            paddingBottom: spacing.sm,
          },
        ]}
      >
        <View style={[styles.maxWidthWrap, { maxWidth, gap: spacing.md }]}>
          <SearchBar
            variant="pill"
            size="lg"
            inputRef={inputRef}
            value={query}
            onChangeText={setQuery}
            onClear={() => setQuery('')}
            loading={isLoading && Boolean(results)}
            placeholder="Search doctors, clinics, specialties, or services..."
            rightSlot={
              <IconButton
                icon="sliders"
                tone="tinted"
                active={filtersExpanded || activeFilterCount > 0}
                badgeCount={activeFilterCount}
                hitSize={sizes.controlSm + spacing.xs}
                accessibilityLabel="Toggle search filters"
                onPress={() => setFiltersExpanded((prev) => !prev)}
              />
            }
          />

          <FilterChipBar
            showZeroCount
            items={categoryItems}
            selectedKey={category}
            onSelect={handleSelectCategory}
          />

          {/* Compact active filter summary when tray is collapsed (smooth auto-height glide) */}
          <MotionCollapsible expanded={!filtersExpanded && activeFilterCount > 0}>
            <HorizontalScrollRow gap={spacing.xs}>
              {openNowOnly ? (
                <Chip
                  size="xs"
                  variant="soft"
                  tone="primary"
                  icon="clock"
                  rightIcon="close"
                  label="Open Now"
                  active
                  onPress={() => setOpenNowOnly(false)}
                />
              ) : null}
              {availableTodayOnly ? (
                <Chip
                  size="xs"
                  variant="soft"
                  tone="primary"
                  icon="calendarCheck"
                  rightIcon="close"
                  label="Available Today"
                  active
                  onPress={() => setAvailableTodayOnly(false)}
                />
              ) : null}
              {selectedSpecialty ? (
                <Chip
                  size="xs"
                  variant="soft"
                  tone="primary"
                  rightIcon="close"
                  label={selectedSpecialty}
                  active
                  onPress={() => setSelectedSpecialty(null)}
                />
              ) : null}
              <Button
                variant="ghost"
                size="xs"
                label="Clear filters"
                onPress={handleClearTrayFilters}
              />
            </HorizontalScrollRow>
          </MotionCollapsible>

          {/* Strategic Collapsible Filter Tray with smooth auto-height glide */}
          <MotionCollapsible expanded={filtersExpanded}>
            <Card
              padding="md"
              elevation="none"
              background="card"
              borderColor="border"
              style={{ gap: spacing.md, borderRadius: radii.lg }}
            >
              <View style={styles.trayHeaderRow}>
                <ThemedText variant="captionMedium" color="textSecondary" truncate>
                  Availability
                </ThemedText>
                {activeFilterCount > 0 ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    label="Clear filters"
                    onPress={handleClearTrayFilters}
                  />
                ) : null}
              </View>

              <HorizontalScrollRow gap={spacing.sm}>
                <Chip
                  size={isCompact ? 'xs' : 'sm'}
                  variant="soft"
                  tone="primary"
                  icon="clock"
                  label="Open Now"
                  active={openNowOnly}
                  onPress={() => setOpenNowOnly((v) => !v)}
                />
                <Chip
                  size={isCompact ? 'xs' : 'sm'}
                  variant="soft"
                  tone="primary"
                  icon="calendarCheck"
                  label="Available Today"
                  active={availableTodayOnly}
                  onPress={() => setAvailableTodayOnly((v) => !v)}
                />
              </HorizontalScrollRow>

              {availableSpecialties.length > 0 ? (
                <View style={{ gap: spacing.xs }}>
                  <ThemedText variant="captionMedium" color="textSecondary" truncate>
                    Specialty
                  </ThemedText>
                  <HorizontalScrollRow gap={spacing.xs}>
                    {availableSpecialties.map((spec) => (
                      <Chip
                        key={spec}
                        size={isCompact ? 'xs' : 'sm'}
                        variant="soft"
                        tone="primary"
                        label={spec}
                        active={selectedSpecialty === spec}
                        onPress={() =>
                          setSelectedSpecialty((prev) => (prev === spec ? null : spec))
                        }
                      />
                    ))}
                  </HorizontalScrollRow>
                </View>
              ) : null}
            </Card>
          </MotionCollapsible>

          {isOfflineFallback ? (
            <Card
              padding="sm"
              elevation="none"
              background="warningBg"
              borderColor="warningBorder"
              style={styles.fallbackBanner}
            >
              <View style={[styles.fallbackCopyRow, { gap: spacing.sm }]}>
                <AppIcon name="warning" size={sizes.iconSm} color="warningText" />
                <ThemedText variant="small" color="text" style={styles.flexText}>
                  Showing saved directory data. Refresh to load latest clinics.
                </ThemedText>
              </View>
              <Button
                variant="ghost"
                size="xs"
                label="Retry"
                onPress={() => setReloadNonce((n) => n + 1)}
              />
            </Card>
          ) : null}
        </View>
      </View>

      <MotionTransitionStage
        stageKey={category}
        direction={tabDirection}
        dimmed={isLoading && Boolean(results) && !isLoadingMore}
        style={styles.stageFlex}
      >
        {isLoading && !results ? (
          <View
            style={[
              styles.scrollContent,
              {
                paddingHorizontal: layout.horizontalPadding,
                paddingTop: spacing.sm,
              },
            ]}
          >
            <View
              style={[
                styles.maxWidthWrap,
                { maxWidth },
                isDesktop
                  ? [styles.cardsGridDesktop, { gap: spacing.md }]
                  : { gap: spacing.md },
              ]}
            >
              <View style={isDesktop ? styles.gridCardItem : undefined}>
                <SkeletonCard />
              </View>
              <View style={isDesktop ? styles.gridCardItem : undefined}>
                <SkeletonCard />
              </View>
            </View>
          </View>
        ) : !hasAnyResults ? (
          <View
            style={[
              styles.scrollContent,
              {
                paddingHorizontal: layout.horizontalPadding,
                paddingTop: spacing.xl,
              },
            ]}
          >
            <View style={[styles.maxWidthWrap, { maxWidth }]}>
              <EmptyState
                centered
                icon="search"
                title="No matching results"
                message="Try a different search term or clear your active filters to see more doctors, clinics, and services."
                actionLabel={emptyActionLabel}
                onActionPress={handleResetAll}
              />
            </View>
          </View>
        ) : category === 'all' ? (
          <Animated.ScrollView
            ref={mainScrollRef}
            style={styles.flex}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            onScroll={handleScrollEvent}
            scrollEventThrottle={16}
            contentContainerStyle={[
              styles.scrollContent,
              {
                paddingHorizontal: layout.horizontalPadding,
                paddingTop: spacing.sm,
                paddingBottom: scrollBottomPadding,
              },
            ]}
          >
            <View style={[styles.maxWidthWrap, { maxWidth, gap: spacing.xl }]}>
              {/* Section 1: Doctors & Specialists */}
              {doctors.length > 0 ? (
                <View style={{ gap: spacing.md }}>
                  <View style={styles.groupHeaderRow}>
                    <View style={[styles.groupLeft, { gap: spacing.sm }]}>
                      <ThemedText variant="h3" accessibilityRole="header">
                        Doctors &amp; Specialists
                      </ThemedText>
                      <Chip
                        size="xs"
                        tone="neutral"
                        variant="soft"
                        label={formatSectionCount(doctors.length, counts.doctors)}
                      />
                    </View>

                    {counts.doctors > doctors.length ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        label={`View all ${counts.doctors} doctors`}
                        iconRight="forward"
                        onPress={() => handleSelectCategory('doctors')}
                      />
                    ) : null}
                  </View>

                  <View
                    style={
                      isDesktop && doctors.length > 1
                        ? [styles.cardsGridDesktop, { gap: spacing.md }]
                        : { gap: spacing.md }
                    }
                  >
                    {doctors.map((doctor, doctorIdx) =>
                      renderDoctorCard(
                        doctor,
                        doctorIdx,
                        isDesktop && doctors.length > 1 ? styles.gridCardItem : {},
                      ),
                    )}
                  </View>
                </View>
              ) : null}

              {/* Section 2: Clinics & Care Centers */}
              {clinics.length > 0 ? (
                <View style={{ gap: spacing.md }}>
                  <View style={styles.groupHeaderRow}>
                    <View style={[styles.groupLeft, { gap: spacing.sm }]}>
                      <ThemedText variant="h3" accessibilityRole="header">
                        Clinics &amp; Care Centers
                      </ThemedText>
                      <Chip
                        size="xs"
                        tone="neutral"
                        variant="soft"
                        label={formatSectionCount(clinics.length, counts.clinics)}
                      />
                    </View>

                    {counts.clinics > clinics.length ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        label={`View all ${counts.clinics} clinics`}
                        iconRight="forward"
                        onPress={() => handleSelectCategory('clinics')}
                      />
                    ) : null}
                  </View>

                  <View
                    style={
                      isDesktop && clinics.length > 1
                        ? [styles.cardsGridDesktop, { gap: spacing.md }]
                        : { gap: spacing.md }
                    }
                  >
                    {clinics.map((clinic, clinicIdx) =>
                      renderClinicCard(
                        clinic,
                        clinicIdx,
                        isDesktop && clinics.length > 1 ? styles.gridCardItem : {},
                      ),
                    )}
                  </View>
                </View>
              ) : null}

              {/* Section 3: Clinical Services */}
              {services.length > 0 ? (
                <View style={{ gap: spacing.md }}>
                  <View style={styles.groupHeaderRow}>
                    <View style={[styles.groupLeft, { gap: spacing.sm }]}>
                      <ThemedText variant="h3" accessibilityRole="header">
                        Clinical Services
                      </ThemedText>
                      <Chip
                        size="xs"
                        tone="neutral"
                        variant="soft"
                        label={formatSectionCount(services.length, counts.services)}
                      />
                    </View>

                    {counts.services > services.length ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        label={`View all ${counts.services} services`}
                        iconRight="forward"
                        onPress={() => handleSelectCategory('services')}
                      />
                    ) : null}
                  </View>

                  <View
                    style={
                      isDesktop && services.length > 1
                        ? [styles.cardsGridDesktop, { gap: spacing.md }]
                        : { gap: spacing.md }
                    }
                  >
                    {services.map((service, serviceIdx) =>
                      renderServiceCard(
                        service,
                        serviceIdx,
                        isDesktop && services.length > 1 ? styles.gridCardItem : {},
                      ),
                    )}
                  </View>
                </View>
              ) : null}
            </View>
          </Animated.ScrollView>
        ) : (
          <Animated.FlatList
            ref={flatListRef}
            key={`${category}-${isDesktop ? 2 : 1}`}
            data={virtualizedRows}
            numColumns={isDesktop ? 2 : 1}
            keyExtractor={(row: VirtualizedDirectoryRow) => `${row.kind}-${row.item.id}`}
            renderItem={({
              item: row,
              index,
            }: {
              item: VirtualizedDirectoryRow;
              index: number;
            }) => {
              const isOddTrailing =
                isDesktop &&
                index === virtualizedRows.length - 1 &&
                virtualizedRows.length % 2 === 1;
              const cellStyle: ViewStyle = isOddTrailing
                ? styles.flatListCellHalf
                : styles.flatListCell;

              if (row.kind === 'doctor') {
                return renderDoctorCard(row.item, index, cellStyle);
              }
              if (row.kind === 'clinic') {
                return renderClinicCard(row.item, index, cellStyle);
              }
              return renderServiceCard(row.item, index, cellStyle);
            }}
            style={styles.flex}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            onScroll={handleScrollEvent}
            scrollEventThrottle={16}
            onEndReached={() => {
              void handleLoadMore();
            }}
            onEndReachedThreshold={0.45}
            initialNumToRender={10}
            maxToRenderPerBatch={12}
            windowSize={7}
            updateCellsBatchingPeriod={40}
            removeClippedSubviews={Platform.OS !== 'web'}
            columnWrapperStyle={
              isDesktop ? [styles.flatListColumnRow, { gap: spacing.md }] : undefined
            }
            contentContainerStyle={[
              styles.flatListContent,
              {
                maxWidth: layout.getPaddedColumnMaxWidth(maxWidth),
                paddingHorizontal: layout.horizontalPadding,
                paddingTop: spacing.sm,
                paddingBottom: scrollBottomPadding,
                gap: spacing.md,
              },
            ]}
            ListHeaderComponent={
              <View style={styles.groupHeaderRow}>
                <View style={[styles.groupLeft, { gap: spacing.sm }]}>
                  <ThemedText variant="h3" accessibilityRole="header">
                    {activeCategoryHeading}
                  </ThemedText>
                  <Chip
                    size="xs"
                    tone="neutral"
                    variant="soft"
                    label={formatSectionCount(activeCategoryLoaded, activeCategoryTotal)}
                  />
                </View>
              </View>
            }
            ListFooterComponent={
              !hasComposedSpecialty && activeCategoryTotal > activeCategoryLoaded ? (
                <View
                  style={[
                    styles.paginationFooter,
                    { gap: spacing.sm, paddingTop: spacing.sm, paddingBottom: spacing.xs },
                  ]}
                >
                  {isLoadingMore ? (
                    <View style={[styles.loadingMoreRow, { gap: spacing.sm }]}>
                      <ActivityIndicator size="small" color={colors.primary} />
                      <ThemedText variant="small" color="textMuted">
                        Loading more {category}...
                      </ThemedText>
                    </View>
                  ) : (
                    <>
                      <ThemedText variant="small" color="textMuted">
                        Showing {activeCategoryLoaded} of {activeCategoryTotal}
                      </ThemedText>
                      <Button
                        variant="outline"
                        size="sm"
                        shape="pill"
                        label={formatLoadMoreLabel(activeCategoryLoaded, activeCategoryTotal)}
                        onPress={handleLoadMore}
                      />
                    </>
                  )}
                </View>
              ) : activeCategoryLoaded > 0 ? (
                <View style={[styles.paginationFooter, { paddingTop: spacing.sm }]}>
                  <ThemedText variant="caption" color="textMuted">
                    Showing all {activeCategoryLoaded} {category}
                  </ThemedText>
                </View>
              ) : null
            }
          />
        )}
      </MotionTransitionStage>

      <HomeOfflinePillBanner
        isOnline={isOnline}
        bottomOffset={!isWebWorkstation ? Math.max(contentInsets.bottom, 12) + 8 : 16}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeRoot: {
    flex: 1,
    minHeight: 0,
  },
  flex: {
    flex: 1,
    minHeight: 0,
  },
  stageFlex: {
    flex: 1,
    minHeight: 0,
    width: '100%',
  },
  controlsOuter: {
    width: '100%',
    alignItems: 'center',
    flexShrink: 0,
  },
  scrollContent: {
    width: '100%',
    alignItems: 'center',
  },
  flatListContent: {
    width: '100%',
    alignSelf: 'center',
  },
  flatListColumnRow: {
    alignItems: 'stretch',
  },
  flatListCell: {
    flex: 1,
    minWidth: 0,
  },
  flatListCellHalf: {
    flex: 1,
    maxWidth: '49.2%',
    minWidth: 0,
  },
  loadingMoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  maxWidthWrap: {
    width: '100%',
    alignSelf: 'center',
  },
  trayHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  horizontalScroll: {
    flexGrow: 0,
  },
  horizontalRow: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
  },
  fallbackBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  fallbackCopyRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  flexText: {
    flex: 1,
  },
  groupHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  groupLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    flex: 1,
  },
  cardsGridDesktop: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'stretch',
  },
  gridCardItem: {
    width: '48.8%',
    flexGrow: 1,
    flexBasis: '46%',
    minWidth: 0,
  },
  gridInnerCard: {
    flex: 1,
  },
  paginationFooter: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultCard: {
    justifyContent: 'space-between',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  cardMainCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  titleBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  flexTitle: {
    flex: 1,
    minWidth: 0,
  },
  cardBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bottomMetaLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
});
