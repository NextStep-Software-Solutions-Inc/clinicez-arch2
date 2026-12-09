import { useCallback, useEffect, useMemo, useState } from 'react';
import { DeviceEventEmitter, Linking, Platform } from 'react-native';
import { buildMapsDirectionsUrl } from '@shared/safe';
import { useNavigation } from '@react-navigation/native';
import { useUser } from '@clerk/expo';
import { desc, eq } from 'drizzle-orm';
import { differenceInCalendarDays, isSameDay, parseISO } from 'date-fns';
import { useAuth } from '../contexts/AuthContext';
import { useResolvedAvatarUri } from './useResolvedAvatarUri';
import { useNotificationContext } from '../contexts/NotificationContext';
import { usePatientId } from './usePatientId';
import { useNetworkOnline } from './useNetworkOnline';
import { db } from '../db/index';
import { consultations, type Consultation } from '../db/schema/consultations';
import { vitalSigns, type VitalSign } from '../db/schema/vitalSigns';
import { storage } from '../utils/storage';
import {
  dismissLegacyWelcomeBanner,
  getLegacyWelcomeBannerState,
  shouldShowLegacyRecordsLinkedBanner,
} from '../services/home/legacyWelcomeBanner';
import {
  fetchAndCacheHomeDashboard,
  loadLocalHomeDashboardSnapshot,
  logMedicationDose,
  logPatientVitals,
} from '../services/home/homeDashboardService';
import type {
  HomeAppointmentCardDto,
  LogPatientVitalsRequestDto,
  PatientHomeDashboardDto,
  TodayMedicationScheduleItemDto,
  WelcomeStepKey,
} from '../services/api/homeApi';
import type { DirectorySearchRouteParams } from '../navigation/screens/Search.screen';
import type { QuickActionKey } from '../components/home/QuickActionsGrid';

const WELCOME_DISMISSED_PREFIX = 'welcome_checklist_dismissed_';

export function useHomeDashboard() {
  const navigation = useNavigation<any>();
  const { getToken, isSessionExpired } = useAuth();
  const { user } = useUser();
  const patientId = usePatientId();
  const { unreadCount } = useNotificationContext();
  const { isOnline } = useNetworkOnline();

  const [dashboard, setDashboard] = useState<PatientHomeDashboardDto | null>(null);
  const [recentConsultation, setRecentConsultation] = useState<Consultation | null>(null);
  const [recentVitalsRow, setRecentVitalsRow] = useState<VitalSign | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [vitalsModalVisible, setVitalsModalVisible] = useState<boolean>(false);
  const [isSavingVitals, setIsSavingVitals] = useState<boolean>(false);
  const [loggingMedicationId, setLoggingMedicationId] = useState<string | null>(null);
  const [welcomeDismissed, setWelcomeDismissed] = useState<boolean>(false);
  const [legacyBannerState, setLegacyBannerState] = useState<{
    isPending: boolean;
    isDismissed: boolean;
  }>({ isPending: false, isDismissed: false });

  useEffect(() => {
    let active = true;
    void getLegacyWelcomeBannerState(patientId).then((state) => {
      if (active) setLegacyBannerState(state);
    });
    if (patientId) {
      void storage
        .getItemAsync(`${WELCOME_DISMISSED_PREFIX}${patientId}`)
        .then((val) => {
          if (active) setWelcomeDismissed(val === 'true');
        })
        .catch(() => {});
    } else {
      setWelcomeDismissed(false);
    }
    return () => {
      active = false;
    };
  }, [patientId]);

  const showLegacyBanner = shouldShowLegacyRecordsLinkedBanner({
    patientId,
    isLegacyAccountReclaimed: dashboard?.healthPass.isLegacyAccountReclaimed,
    isPendingFromAuth: legacyBannerState.isPending,
    isDismissed: legacyBannerState.isDismissed,
  });

  const handleDismissLegacyBanner = useCallback(async () => {
    if (patientId) {
      await dismissLegacyWelcomeBanner(patientId);
    }
    setLegacyBannerState({ isPending: false, isDismissed: true });
  }, [patientId]);

  const handleDismissWelcomeChecklist = useCallback(async () => {
    setWelcomeDismissed(true);
    if (patientId) {
      await storage.setItemAsync(`${WELCOME_DISMISSED_PREFIX}${patientId}`, 'true').catch(() => {});
    }
  }, [patientId]);

  const fallbackUser = useMemo(
    () => ({
      firstName: user?.firstName,
      lastName: user?.lastName,
      fullName: user?.fullName,
      imageUrl: user?.imageUrl,
    }),
    [user?.firstName, user?.fullName, user?.imageUrl, user?.lastName],
  );

  const loadDashboard = useCallback(
    async (showPullSpinner = false) => {
      if (showPullSpinner) {
        setIsRefreshing(true);
      }

      try {
        const localSnapshot = await loadLocalHomeDashboardSnapshot(patientId, fallbackUser);
        setDashboard((prev) => prev ?? localSnapshot);

        if (patientId) {
          const [cList, vList] = await Promise.all([
            db
              .select()
              .from(consultations)
              .where(eq(consultations.patientId, patientId))
              .orderBy(desc(consultations.visitDate))
              .limit(1),
            db
              .select()
              .from(vitalSigns)
              .where(eq(vitalSigns.patientId, patientId))
              .orderBy(desc(vitalSigns.measuredAt))
              .limit(10),
          ]);

          const latestConsult = cList[0] ?? null;
          if (latestConsult?.visitDate) {
            try {
              const visitDateParsed = parseISO(latestConsult.visitDate);
              const diff = differenceInCalendarDays(new Date(), visitDateParsed);
              if (diff >= 0 && diff <= 7) {
                const matchedVital =
                  vList.find((v) => {
                    try {
                      return isSameDay(parseISO(v.measuredAt), visitDateParsed);
                    } catch {
                      return false;
                    }
                  }) ?? null;
                setRecentConsultation(latestConsult);
                setRecentVitalsRow(matchedVital);
              } else {
                setRecentConsultation(null);
                setRecentVitalsRow(null);
              }
            } catch {
              setRecentConsultation(null);
              setRecentVitalsRow(null);
            }
          } else {
            setRecentConsultation(null);
            setRecentVitalsRow(null);
          }

          if (isOnline && !isSessionExpired) {
            const { data: liveData, fromServer } = await fetchAndCacheHomeDashboard(
              getToken,
              patientId,
              fallbackUser,
            );
            setDashboard(liveData);
            setDashboardError(
              fromServer ? null : 'Unable to refresh latest updates. Showing saved data.',
            );
          } else {
            setDashboard(localSnapshot);
            setDashboardError(null);
          }
        } else {
          setDashboardError(null);
        }
      } catch {
        if (isOnline) {
          setDashboardError('Unable to load latest updates. Showing saved data.');
        }
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [fallbackUser, getToken, isOnline, isSessionExpired, patientId],
  );

  useEffect(() => {
    void loadDashboard(false);
    const unsub = navigation.addListener('focus', () => {
      void loadDashboard(false);
    });
    const subProfile =
      typeof DeviceEventEmitter?.addListener === 'function'
        ? DeviceEventEmitter.addListener('profile-synced', () => {
            void loadLocalHomeDashboardSnapshot(patientId, fallbackUser)
              .then((localSnapshot) => {
                setDashboard((prev) =>
                  prev
                    ? {
                        ...prev,
                        healthPass: localSnapshot.healthPass,
                      }
                    : localSnapshot,
                );
              })
              .catch(() => {});
          })
        : null;
    return () => {
      unsub();
      subProfile?.remove();
    };
  }, [fallbackUser, loadDashboard, navigation, patientId]);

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

  const openSearchScreen = useCallback(
    (params?: DirectorySearchRouteParams) => {
      navigation.navigate('DirectorySearch', params ?? {});
    },
    [navigation],
  );

  const handleWelcomeStepPress = useCallback(
    (stepKey: WelcomeStepKey) => {
      if (stepKey === 'health_profile') {
        navigateToMainRoute('PersonalDemographicsScreen');
      } else if (stepKey === 'link_insurance') {
        navigateToMainRoute('GovernmentIdsScreen');
      } else if (stepKey === 'primary_clinic') {
        navigateToMainRoute('ExploreClinicsScreen');
      }
    },
    [navigateToMainRoute],
  );

  const handleQuickAction = useCallback(
    (action: QuickActionKey) => {
      switch (action) {
        case 'reach_dr':
          navigateToTab('MessagesScreen');
          break;
        case 'services':
          openSearchScreen({ category: 'services' });
          break;
        case 'records':
          navigateToTab('RecordsScreen');
          break;
        case 'prescriptions':
          navigateToMainRoute('PrescriptionsScreen');
          break;
      }
    },
    [navigateToMainRoute, navigateToTab, openSearchScreen],
  );

  const handleDirections = useCallback(
    async (item: HomeAppointmentCardDto) => {
      const mapUrl = buildMapsDirectionsUrl({
        query: [item.clinicName, item.clinicAddress].filter(Boolean).join(', '),
        platform: Platform.OS,
      });
      if (mapUrl) {
        const supported = await Linking.canOpenURL(mapUrl).catch(() => false);
        if (supported) {
          await Linking.openURL(mapUrl);
          return;
        }
      }
      navigateToMainRoute('ClinicDetailsScreen', {
        clinicId: item.clinicId,
        id: item.clinicId,
      });
    },
    [navigateToMainRoute],
  );

  const handleSaveVitals = useCallback(
    async (payload: LogPatientVitalsRequestDto) => {
      if (!patientId) return;
      setIsSavingVitals(true);
      try {
        await logPatientVitals(getToken, patientId, payload);
        setVitalsModalVisible(false);
        await loadDashboard(false);
      } finally {
        setIsSavingVitals(false);
      }
    },
    [getToken, loadDashboard, patientId],
  );

  const handleLogMedication = useCallback(
    async (item: TodayMedicationScheduleItemDto) => {
      if (!patientId) return;
      setLoggingMedicationId(item.medicationId);
      try {
        const updatedItem = await logMedicationDose(getToken, patientId, item.medicationId, {
          scheduledTimeLabel: item.scheduledTimeLabel,
        });
        if (updatedItem) {
          setDashboard((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              todaySchedule: {
                ...prev.todaySchedule,
                items: prev.todaySchedule.items.map((m) =>
                  m.medicationId === item.medicationId ? updatedItem : m,
                ),
              },
            };
          });
        } else {
          await loadDashboard(false);
        }
      } finally {
        setLoggingMedicationId(null);
      }
    },
    [getToken, loadDashboard, patientId],
  );

  const headerTitle = useMemo(() => {
    const first = dashboard?.healthPass.firstName ?? user?.firstName ?? 'Patient';
    return `Hi, ${first}`;
  }, [dashboard?.healthPass.firstName, user?.firstName]);

  const headerSubtitle = useMemo(() => {
    if (dashboard?.healthPass.clinicEzId) {
      return `Health Pass • ${dashboard.healthPass.clinicEzId}`;
    }
    return 'Your Care Overview';
  }, [dashboard?.healthPass.clinicEzId]);

  const effectiveUnreadCount = Math.max(
    unreadCount,
    dashboard?.healthPass.unreadNotificationsCount ?? 0,
  );

  const resolvedAvatarUrl = useResolvedAvatarUri(
    dashboard?.healthPass.avatarUrl ?? user?.imageUrl ?? null,
    getToken,
  );

  return {
    user,
    patientId,
    isOnline,
    dashboard,
    recentConsultation,
    recentVitalsRow,
    isLoading,
    isRefreshing,
    dashboardError,
    vitalsModalVisible,
    setVitalsModalVisible,
    isSavingVitals,
    loggingMedicationId,
    showLegacyBanner,
    welcomeDismissed,
    headerTitle,
    headerSubtitle,
    effectiveUnreadCount,
    resolvedAvatarUrl,
    loadDashboard,
    navigateToMainRoute,
    navigateToTab,
    openSearchScreen,
    handleWelcomeStepPress,
    handleDismissWelcomeChecklist,
    handleDismissLegacyBanner,
    handleQuickAction,
    handleDirections,
    handleSaveVitals,
    handleLogMedication,
  };
}
