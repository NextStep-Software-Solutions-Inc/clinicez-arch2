import React, { useCallback, useLayoutEffect, useMemo, useRef, useState, useEffect } from 'react';
import {
  Animated,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useAuth as useClerkAuth, useUser } from '@clerk/expo';
import { isToday, isFuture, isPast, parseISO } from 'date-fns';
import { and, eq, desc, isNull } from 'drizzle-orm';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import { MotionCardEnter, MotionTransitionStage } from '../../components/ui/Motion';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { ActiveSearchBanner, SearchModal } from '../../components/ui/SearchModal';
import ThemedText from '../../components/ui/ThemedText';
import {
  DetailHeroTitle,
  formatDoctorDisplayName,
} from '../../components/discovery/DetailUiParts';
import { editorialType } from '../../constants/editorialTypography';
import BottomTabsHeaderRight from '../../components/BottomTabsHeaderRight';
import HomeHeader from '../../components/home/HomeHeader';
import HomeOfflinePillBanner from '../../components/home/HomeOfflinePillBanner';
import AppointmentsFilterBar, {
  type AppointmentFilterTab,
} from '../../components/appointments/AppointmentsFilterBar';
import UpcomingAppointmentCard from '../../components/appointments/UpcomingAppointmentCard';
import PastAppointmentCard from '../../components/appointments/PastAppointmentCard';
import EmptyAppointmentsView, {
  type SuggestedCareServiceItem,
} from '../../components/appointments/EmptyAppointmentsView';
import { useNotificationContext } from '../../contexts/NotificationContext';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useContentInsets } from '../../hooks/useContentInsets';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../hooks/useScreenLayout';
import { useNetworkOnline } from '../../hooks/useNetworkOnline';
import { usePatientId } from '../../hooks/usePatientId';
import { db } from '../../db/index';
import { TourTarget, useOptionalTour } from '@clinicez/guided-tour';
import { isPatientTourSampleId, SAMPLE_APPOINTMENTS_LIST } from '../../components/tour';
import { bookingDrafts } from '../../db/schema/bookingDrafts';
import { clinics as clinicsTable } from '../../db/schema/clinics';
import { patients as patientsTable } from '../../db/schema/patients';
import { notifications as notificationsTable } from '../../db/schema/notifications';
import {
  fetchAppointments,
  getCachedAppointmentsWithLocalBookings,
} from '../../services/appointments/appointmentsService';
import type { AppointmentItem } from '../../services/appointments/types';
import { buildMapsDirectionsUrl } from '@shared/safe';
import { queryDirectorySearchCatalog } from '../../services/search/directorySearchService';

interface DraftSummary {
  id: string;
  clinicId: string;
  clinicName: string | null;
  reason: string | null;
  preferredDate: string | null;
  updatedAt: Date;
}

function isUpcoming(item: AppointmentItem): boolean {
  try {
    const d = parseISO(item.scheduledAt);
    const active =
      item.status !== 'canceled' &&
      item.status !== 'completed' &&
      item.status !== 'no_show';
    return active && (isToday(d) || isFuture(d));
  } catch {
    return false;
  }
}

function isPastItem(item: AppointmentItem): boolean {
  try {
    const d = parseISO(item.scheduledAt);
    const terminal =
      item.status === 'completed' ||
      item.status === 'no_show' ||
      item.status === 'canceled';
    return terminal || (!isToday(d) && isPast(d));
  } catch {
    return false;
  }
}

const TAB_ORDER: Record<AppointmentFilterTab, number> = {
  all: 0,
  upcoming: 1,
  past: 2,
  drafts: 3,
};

export default function AppointmentsScreen() {
  const { colors, spacing, radii, sizes, shadows } = useAppTheme();
  const navigation = useNavigation<any>();
  const patientId = usePatientId();
  const { getToken } = useClerkAuth();
  const { user } = useUser();
  const { unreadCount } = useNotificationContext();
  const { isOnline } = useNetworkOnline();
  const contentInsets = useContentInsets();
  const layout = useScreenLayout();

  const scrollY = useRef(new Animated.Value(0)).current;

  const [appointments, setAppointments] = useState<AppointmentItem[]>([]);
  const [drafts, setDrafts] = useState<DraftSummary[]>([]);
  const tour = useOptionalTour();
  const isTourSample = Boolean(tour?.isActive && tour?.isSampleModeActive);
  const effectiveAppointments = useMemo(
    () => (isTourSample && appointments.length === 0 ? SAMPLE_APPOINTMENTS_LIST : appointments),
    [isTourSample, appointments],
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<AppointmentFilterTab>('all');
  const prevTabRef = useRef<AppointmentFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);

  const tabDirection: -1 | 0 | 1 = useMemo(() => {
    const diff = TAB_ORDER[activeTab] - TAB_ORDER[prevTabRef.current];
    if (diff > 0) return 1;
    if (diff < 0) return -1;
    return 0;
  }, [activeTab]);

  useEffect(() => {
    prevTabRef.current = activeTab;
  }, [activeTab]);
  const [patientProfile, setPatientProfile] = useState<{
    fullName: string;
    avatarUrl?: string | null;
  }>({
    fullName: user?.fullName || 'Patient',
    avatarUrl: user?.imageUrl || null,
  });
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [suggestedServices, setSuggestedServices] = useState<SuggestedCareServiceItem[]>([]);

  const hasActiveSearch = searchQuery.trim().length > 0;
  const openSearchDialog = useCallback(() => {
    setIsSearchModalOpen(true);
  }, []);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <BottomTabsHeaderRight
          onOpenSearch={openSearchDialog}
          hasActiveSearch={hasActiveSearch}
        />
      ),
    });
  }, [navigation, openSearchDialog, hasActiveSearch]);

  const navigateToMainRoute = useCallback(
    (screenName: string, params?: Record<string, unknown>) => {
      const parent = navigation.getParent?.();
      const grandParent = parent?.getParent?.();
      if (grandParent) {
        grandParent.navigate(screenName, params);
        return;
      }
      if (parent) {
        parent.navigate(screenName, params);
        return;
      }
      navigation.navigate('Main', { screen: screenName, params });
    },
    [navigation],
  );

  const navigateToTab = useCallback(
    (tabName: 'HomeScreen' | 'RecordsScreen' | 'AppointmentsScreen' | 'MessagesScreen') => {
      const parent = navigation.getParent?.();
      if (parent) {
        if (tabName === 'RecordsScreen') {
          parent.navigate('RecordsScreen', { screen: 'FilesBrowserScreen' });
        } else {
          parent.navigate(tabName);
        }
        return;
      }
      navigation.navigate('Main', {
        screen: 'BottomTabs',
        params: { screen: tabName },
      });
    },
    [navigation],
  );

  const dbRef = useRef(db);
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  // Load patient metadata
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        if (patientId) {
          const pRows = await dbRef.current
            .select()
            .from(patientsTable)
            .where(eq(patientsTable.id, patientId));
          if (mounted && pRows.length > 0) {
            const p = pRows[0];
            const name = [p.firstName, p.lastName].filter(Boolean).join(' ') || 'Patient';
            setPatientProfile({
              fullName: name,
              avatarUrl: user?.imageUrl || null,
            });
          }
        }
      } catch {
        // Safe fallback
      }
    })();
    return () => {
      mounted = false;
    };
  }, [patientId, user]);

  // Keep local unread notification count synced when notifications change
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        if (patientId) {
          const nRows = await dbRef.current
            .select()
            .from(notificationsTable)
            .where(
              and(
                eq(notificationsTable.patientId, patientId),
                eq(notificationsTable.isRead, false),
                isNull(notificationsTable.deletedAt),
              ),
            );
          if (mounted) {
            setUnreadNotificationsCount(nRows.length);
          }
        }
      } catch {
        // Safe fallback
      }
    })();
    return () => {
      mounted = false;
    };
  }, [patientId, unreadCount]);

  // Load live suggested services catalog from backend/SQLite
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data } = await queryDirectorySearchCatalog(getTokenRef.current, patientId);
        if (!active) return;

        const items: SuggestedCareServiceItem[] = [];

        if (data.doctors && data.doctors.length > 0) {
          const doc =
            data.doctors.find((d) => d.clinicSupportsAppointments) ?? data.doctors[0];
          const canBookDoc = doc.clinicSupportsAppointments;
          const displayDocName = formatDoctorDisplayName(doc.name);
          items.push({
            id: `doc-${doc.id}`,
            title: doc.specialty || 'General Consultation',
            subtitle: displayDocName,
            detail: canBookDoc
              ? `${doc.clinicName} • Available`
              : `${doc.clinicName} • Booking Paused`,
            badgeType: 'doctor',
            imageUrl: doc.avatarUrl,
            buttonLabel: canBookDoc ? 'Book Slot' : 'View Profile',
            buttonVariant: 'primary',
            onPress: () => {
              if (canBookDoc) {
                navigateToMainRoute('BookingDraftScreen', {
                  clinicId: doc.clinicId,
                  providerId: doc.id,
                  practitionerId: doc.practitionerId ?? undefined,
                  providerName: displayDocName,
                });
                return;
              }
              navigateToMainRoute('ProviderProfileScreen', {
                id: doc.practitionerId ?? doc.id,
                directoryDoctor: doc,
              });
            },
          });
        }

        const teleClinic = data.clinics.find((c) => c.supportsAppointments) || data.clinics[0];
        if (teleClinic) {
          items.push({
            id: `tele-${teleClinic.id}`,
            title: 'Telehealth Quick Care',
            subtitle: 'Virtual consultation',
            detail: `${teleClinic.name}`,
            badgeType: 'video',
            buttonLabel: 'Book Virtual',
            buttonVariant: 'mint',
            onPress: () =>
              navigateToMainRoute('BookingDraftScreen', {
                clinicId: teleClinic.id,
                reason: 'Telehealth Consultation',
              }),
          });
        }

        if (data.clinics.length > 1) {
          const wellnessClinic = data.clinics[1];
          items.push({
            id: `well-${wellnessClinic.id}`,
            title: wellnessClinic.name,
            subtitle: wellnessClinic.primarySpecialty || 'Outpatient Care Center',
            detail: wellnessClinic.openStatusLabel || 'Open network clinic',
            badgeType: 'shield',
            buttonLabel: 'Explore Clinic',
            buttonVariant: 'outline',
            onPress: () => {
              navigateToMainRoute('ClinicDetailsScreen', {
                clinicId: wellnessClinic.id,
                id: wellnessClinic.id,
              });
            },
          });
        }

        if (active) {
          setSuggestedServices(items);
        }
      } catch {
        // Keep empty if catalog cannot be read
      }
    })();
    return () => {
      active = false;
    };
  }, [patientId, navigateToMainRoute]);

  const loadDrafts = useCallback(async () => {
    try {
      const rows = await dbRef.current
        .select({
          id: bookingDrafts.id,
          clinicId: bookingDrafts.clinicId,
          clinicName: clinicsTable.name,
          reason: bookingDrafts.reason,
          preferredDate: bookingDrafts.preferredDate,
          updatedAt: bookingDrafts.updatedAt,
        })
        .from(bookingDrafts)
        .leftJoin(clinicsTable, eq(bookingDrafts.clinicId, clinicsTable.id))
        .where(and(eq(bookingDrafts.patientId, patientId), eq(bookingDrafts.status, 'draft')))
        .orderBy(desc(bookingDrafts.updatedAt));

      setDrafts(
        rows.map((r) => ({
          id: r.id,
          clinicId: r.clinicId,
          clinicName: r.clinicName ?? null,
          reason: r.reason ?? null,
          preferredDate: r.preferredDate ?? null,
          updatedAt: r.updatedAt,
        })),
      );
    } catch {
      // Drafts failure should not crash screen
    }
  }, [patientId]);

  const loadData = useCallback(
    async (isManualRefresh = false) => {
      if (isManualRefresh) setIsRefreshing(true);

      const [cached] = await Promise.all([
        getCachedAppointmentsWithLocalBookings(patientId, dbRef.current),
        loadDrafts(),
      ]);

      if (cached.items.length > 0) {
        setAppointments(cached.items);
        setIsLoading(false);
      }

      try {
        const live = await fetchAppointments(patientId, dbRef.current, getTokenRef.current);
        setAppointments(live.items);
      } catch {
        // Cache is already displayed
      } finally {
        setIsLoading(false);
        if (isManualRefresh) setIsRefreshing(false);
      }
    },
    [patientId, loadDrafts],
  );

  useFocusEffect(
    useCallback(() => {
      void loadData();
    }, [loadData]),
  );

  const filteredAppointments = useMemo(() => {
    let result = effectiveAppointments;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(
        (a) =>
          a.provider.name.toLowerCase().includes(q) ||
          a.clinic.name.toLowerCase().includes(q) ||
          (a.serviceType && a.serviceType.toLowerCase().includes(q)) ||
          (a.notes && a.notes.toLowerCase().includes(q)),
      );
    }

    if (activeTab === 'upcoming') {
      return result.filter(isUpcoming);
    }
    if (activeTab === 'past') {
      return result.filter(isPastItem);
    }
    if (activeTab === 'drafts') {
      return [];
    }
    return result;
  }, [effectiveAppointments, searchQuery, activeTab]);

  const upcomingList = useMemo(
    () => filteredAppointments.filter(isUpcoming),
    [filteredAppointments],
  );

  const pastList = useMemo(
    () => filteredAppointments.filter(isPastItem),
    [filteredAppointments],
  );

  const countUpcoming = useMemo(() => effectiveAppointments.filter(isUpcoming).length, [effectiveAppointments]);
  const countPast = useMemo(() => effectiveAppointments.filter(isPastItem).length, [effectiveAppointments]);

  const handleCardPress = useCallback(
    (id: string) => {
      if (isPatientTourSampleId(id)) return;
      navigateToMainRoute('AppointmentDetailScreen', { id, appointmentId: id });
    },
    [navigateToMainRoute],
  );

  const handleGetDirections = useCallback((clinicName: string, clinicAddress?: string) => {
    const url = buildMapsDirectionsUrl({
      query: [clinicName, clinicAddress].filter(Boolean).join(', '),
      platform: Platform.OS,
    });
    if (url) {
      Linking.openURL(url).catch(() => {});
    }
  }, []);

  const handleReschedule = useCallback(
    (item: AppointmentItem) => {
      navigateToMainRoute('RescheduleScreen', {
        appointmentId: item.id,
        id: item.id,
        clinicId: item.clinic.id,
        currentScheduledAt: item.scheduledAt,
      });
    },
    [navigateToMainRoute],
  );

  const handleBookAgain = useCallback(
    (appt: AppointmentItem) => {
      navigateToMainRoute('BookingDraftScreen', {
        clinicId: appt.clinic.id,
        providerId: appt.provider.id !== 'local-pending' ? appt.provider.id : undefined,
      });
    },
    [navigateToMainRoute],
  );

  const effectiveUnreadCount = Math.max(unreadCount, unreadNotificationsCount);

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.root, { backgroundColor: colors.background }]}
    >
      <HomeHeader
        scrollY={scrollY}
        title="Appointments"
        subtitle="Scheduled visits across open network"
        fullName={patientProfile.fullName}
        avatarUrl={patientProfile.avatarUrl}
        unreadCount={effectiveUnreadCount}
        showBrand={true}
        alwaysShowTitle={false}
        maxContentWidth={layout.isWorkstation ? SCREEN_MAX_WIDTH.content : undefined}
        horizontalPadding={layout.horizontalPadding}
        onBrandPress={() => navigateToTab('HomeScreen')}
        onNotificationsPress={() => navigateToMainRoute('NotificationScreen')}
        onAvatarPress={() => navigateToMainRoute('ProfileScreen')}
      />

      <Animated.ScrollView
        style={styles.flex}
        overScrollMode="never"
        bounces={false}
        showsVerticalScrollIndicator={false}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: true },
        )}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void loadData(true)}
            tintColor={colors.primary}
          />
        }
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: layout.horizontalPadding,
            paddingTop:
              Platform.OS === 'web' && layout.isWorkstation
                ? layout.pageTopPadding
                : layout.headerBelowTopPadding,
            paddingBottom: layout.getTabBottomPadding(contentInsets.bottom, { isOnline }),
          },
        ]}
      >
        <View style={styles.maxContainer}>
        {/* Inline Title & Action Row: animates into HomeHeader when scrolled past */}
        <View style={[styles.compactTitleRow, { marginBottom: spacing.lg }]}>
          <View style={styles.titleCol}>
            <DetailHeroTitle style={editorialType.hero}>Appointments</DetailHeroTitle>
            <ThemedText
              variant="small"
              color="textSecondary"
              numberOfLines={2}
              style={[editorialType.subtitle, { marginTop: spacing.xxs }]}
            >
              Scheduled visits across open network
            </ThemedText>
          </View>

          <Button
            label="Book New"
            variant="primary"
            size="md"
            shape="pill"
            accessibilityLabel="Book New Appointment"
            onPress={() => navigateToMainRoute('BookingDraftScreen')}
          />
        </View>

        {/* Canonical @ui SearchBar + FilterChipBar */}
        <AppointmentsFilterBar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          counts={{
            all: effectiveAppointments.length,
            upcoming: countUpcoming,
            past: countPast,
            drafts: drafts.length,
          }}
        />

        {searchQuery.trim().length > 0 ? (
          <View style={{ marginTop: spacing.sm }}>
            <ActiveSearchBanner
              query={searchQuery}
              onEdit={openSearchDialog}
              onClear={() => setSearchQuery('')}
            />
          </View>
        ) : null}

        {/* Content Body with Canonical Tab Transition */}
        <MotionTransitionStage
          stageKey={`${activeTab}:${searchQuery.trim() ? 'q' : 'all'}`}
          direction={tabDirection}
          style={{ marginTop: spacing.xl }}
        >
          {isLoading ? (
            <View style={{ gap: spacing.md }}>
              <SkeletonCard />
              <SkeletonCard />
            </View>
          ) : activeTab === 'drafts' ? (
            <View style={{ gap: spacing.md }}>
              <View style={styles.sectionHeaderRow}>
                <ThemedText variant="h3" accessibilityRole="header">
                  Booking Drafts
                </ThemedText>
                <ThemedText variant="small" color="textSecondary">
                  {drafts.length} {drafts.length === 1 ? 'Draft' : 'Drafts'}
                </ThemedText>
              </View>

              {drafts.length === 0 ? (
                <EmptyAppointmentsView
                  title="No Booking Drafts Yet"
                  subtitle="Unfinished appointment bookings will appear here."
                  onFindDoctorPress={() => navigateToMainRoute('BookingDraftScreen')}
                  suggestedServices={suggestedServices}
                />
              ) : (
                <View style={{ gap: spacing.md }}>
                  {drafts.map((d, index) => (
                    <MotionCardEnter key={d.id} index={index}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Continue booking draft for ${d.clinicName || 'Clinic'}`}
                        onPress={() =>
                          navigateToMainRoute('BookingDraftScreen', {
                            draftId: d.id,
                            clinicId: d.clinicId,
                          })
                        }
                        style={({ pressed }) => [
                          styles.draftCard,
                          shadows.sm,
                          {
                            backgroundColor: colors.card,
                            borderColor: colors.border,
                            borderWidth: sizes.borderWidth,
                            borderRadius: radii.xl,
                            padding: spacing.lg,
                            opacity: pressed ? 0.94 : 1,
                          },
                        ]}
                      >
                        <View style={[styles.draftHeaderRow, { gap: spacing.sm }]}>
                          <ThemedText variant="bodyBold" style={styles.flexText}>
                            {d.clinicName || 'Clinic'}
                          </ThemedText>
                          <Badge label="Draft" tone="warning" size="sm" />
                        </View>
                        <ThemedText
                          variant="small"
                          color="textSecondary"
                          style={{ marginTop: spacing.xs }}
                        >
                          {d.reason || 'General Consultation'}
                        </ThemedText>
                      </Pressable>
                    </MotionCardEnter>
                  ))}
                </View>
              )}
            </View>
          ) : filteredAppointments.length === 0 ? (
            <TourTarget id="patient.appointments.list">
              <EmptyAppointmentsView
                title={
                  searchQuery.trim().length > 0
                    ? 'No Matching Appointments'
                    : activeTab === 'past'
                      ? 'No Past Consultations'
                      : undefined
                }
                subtitle={
                  searchQuery.trim().length > 0
                    ? 'Try adjusting your search keyword or switching filter tabs.'
                    : activeTab === 'past'
                      ? 'Completed and past visits across your care network will appear here.'
                      : undefined
                }
                onFindDoctorPress={() => navigateToMainRoute('BookingDraftScreen')}
                suggestedServices={suggestedServices}
              />
            </TourTarget>
          ) : (
            <TourTarget id="patient.appointments.list">
              <View style={{ gap: spacing.xl }}>
                {upcomingList.length > 0 ? (
                  <View style={{ gap: spacing.md }}>
                    <View style={styles.sectionHeaderRow}>
                      <ThemedText variant="h3" accessibilityRole="header">
                        Upcoming Visits
                      </ThemedText>
                      <ThemedText variant="small" color="textSecondary">
                        {upcomingList.length} {upcomingList.length === 1 ? 'Visit' : 'Visits'}
                      </ThemedText>
                    </View>

                    <View style={{ gap: spacing.md }}>
                      {upcomingList.map((item, index) => (
                        <MotionCardEnter key={item.id} index={index}>
                          <UpcomingAppointmentCard
                            appointment={item}
                            onPressCard={() => handleCardPress(item.id)}
                            onCheckInPassPress={() => handleCardPress(item.id)}
                            onGetDirectionsPress={() => {
                              if (!isPatientTourSampleId(item.id)) {
                                handleGetDirections(item.clinic.name, item.clinic.address);
                              }
                            }}
                            onReschedulePress={() => {
                              if (!isPatientTourSampleId(item.id)) {
                                handleReschedule(item);
                              }
                            }}
                          />
                        </MotionCardEnter>
                      ))}
                    </View>
                  </View>
                ) : null}

                {pastList.length > 0 ? (
                  <View style={{ gap: spacing.md }}>
                    <View style={styles.sectionHeaderRow}>
                      <ThemedText variant="h3" accessibilityRole="header">
                        Past Consultations
                      </ThemedText>
                      <ThemedText variant="small" color="textSecondary">
                        {pastList.length} {pastList.length === 1 ? 'Record' : 'Records'}
                      </ThemedText>
                    </View>

                    <View style={{ gap: spacing.md }}>
                      {pastList.map((item, index) => (
                        <MotionCardEnter key={item.id} index={index}>
                          <PastAppointmentCard
                            appointment={item}
                            onPressCard={() => handleCardPress(item.id)}
                            onViewSummaryPress={() => handleCardPress(item.id)}
                            onBookAgainPress={() => {
                              if (!isPatientTourSampleId(item.id)) {
                                handleBookAgain(item);
                              }
                            }}
                          />
                        </MotionCardEnter>
                      ))}
                    </View>
                  </View>
                ) : null}
              </View>
            </TourTarget>
          )}
        </MotionTransitionStage>
        </View>
      </Animated.ScrollView>

      <HomeOfflinePillBanner isOnline={isOnline} />

      <SearchModal
        visible={isSearchModalOpen}
        value={searchQuery}
        onClose={() => setIsSearchModalOpen(false)}
        onApply={(keyword) => {
          setSearchQuery(keyword);
          setIsSearchModalOpen(false);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    width: '100%',
    alignItems: 'center',
  },
  maxContainer: {
    width: '100%',
    maxWidth: SCREEN_MAX_WIDTH.content,
  },
  compactTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  titleCol: {
    flex: 1,
    minWidth: 0,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  draftCard: {
    width: '100%',
  },
  draftHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  flexText: {
    flex: 1,
    minWidth: 0,
  },
});
