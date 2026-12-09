import React, { useEffect, useRef } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../hooks/useScreenLayout';
import { useHomeDashboard } from '../../hooks/useHomeDashboard';
import { AppIcon } from '../../components/ui/Icon';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { SectionHeader } from '../../components/ui/Primitives';
import AfterVisitSummaryCard from '../../components/records/AfterVisitSummaryCard';
import HomeHeader from '../../components/home/HomeHeader';
import HomeSearchBar from '../../components/home/HomeSearchBar';
import HealthPassCard from '../../components/home/HealthPassCard';
import LegacyRecordsLinkedBanner from '../../components/home/LegacyRecordsLinkedBanner';
import WelcomeChecklistBanner from '../../components/home/WelcomeChecklistBanner';
import QuickActionsGrid from '../../components/home/QuickActionsGrid';
import AppointmentCarouselSection from '../../components/home/AppointmentCarouselSection';
import RecentVitalsGrid from '../../components/home/RecentVitalsGrid';
import LogVitalsModal from '../../components/home/LogVitalsModal';
import TodayScheduleSection from '../../components/home/TodayScheduleSection';
import HomeOfflinePillBanner from '../../components/home/HomeOfflinePillBanner';
import { TourTarget, useOptionalTour } from '@clinicez/guided-tour';
import {
  isPatientTourSampleId,
  SAMPLE_HOME_APPOINTMENTS,
  SAMPLE_HOME_SCHEDULE,
  SAMPLE_HOME_VITALS,
  useOptionalPatientTour,
} from '../../components/tour';
import { useClinicalEmpathyTheme } from '../../constants/clinicalEmpathy';

export default function HomeScreenWeb() {
  const { colors, typography, radii, spacing } = useClinicalEmpathyTheme();
  const layout = useScreenLayout();
  const { isDesktop, isWorkstation } = layout;
  const scrollY = useRef(new Animated.Value(0)).current;

  const {
    user,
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
  } = useHomeDashboard();
  const patientTour = useOptionalPatientTour();
  const tour = useOptionalTour();
  const isTourSample = Boolean(tour?.isActive && tour?.isSampleModeActive);
  const isFocused = useIsFocused();
  const setHomeReady = patientTour?.setHomeReady;

  const displayAppointments =
    isTourSample && dashboard && dashboard.appointments.upcomingItems.length === 0
      ? SAMPLE_HOME_APPOINTMENTS
      : dashboard?.appointments;
  const displayVitals =
    isTourSample && dashboard && !dashboard.recentVitals.hasAnyReadings
      ? SAMPLE_HOME_VITALS
      : dashboard?.recentVitals;
  const displaySchedule =
    isTourSample && dashboard && dashboard.todaySchedule.items.length === 0
      ? SAMPLE_HOME_SCHEDULE
      : dashboard?.todaySchedule;

  useEffect(() => {
    setHomeReady?.(isFocused && !isLoading && Boolean(dashboard));
  }, [isFocused, isLoading, dashboard, setHomeReady]);

  return (
    <View style={[styles.root, { backgroundColor: colors.canvas }]}>
      <HomeHeader
        scrollY={scrollY}
        title={headerTitle}
        subtitle={headerSubtitle}
        fullName={dashboard?.healthPass.fullName ?? user?.fullName ?? 'Patient'}
        avatarUrl={resolvedAvatarUrl}
        unreadCount={effectiveUnreadCount}
        showBrand={!isWorkstation}
        alwaysShowTitle={isWorkstation}
        showAccountActions={!isWorkstation}
        maxContentWidth={isWorkstation ? SCREEN_MAX_WIDTH.content : undefined}
        horizontalPadding={layout.horizontalPadding}
        centerSlot={
          isWorkstation ? (
            <TourTarget id="patient.home.search">
              <HomeSearchBar
                compact
                onPressSearch={() => openSearchScreen({ autoFocus: true })}
                onPressFilter={() => openSearchScreen({ openFilters: true })}
              />
            </TourTarget>
          ) : undefined
        }
        onNotificationsPress={() => navigateToMainRoute('NotificationScreen')}
        onAvatarPress={() => navigateToMainRoute('ProfileScreen')}
      />

      <Animated.ScrollView
        style={styles.flex}
        showsVerticalScrollIndicator={false}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: false },
        )}
        scrollEventThrottle={16}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: layout.horizontalPadding,
            paddingTop: layout.headerBelowTopPadding,
            paddingBottom: layout.getTabBottomPadding(0, { isOnline }),
            gap: spacing.lg,
          },
        ]}
      >
        <View style={[styles.maxContainer, { gap: spacing.lg }]}>
          {!isWorkstation ? (
            <TourTarget id="patient.home.search">
              <HomeSearchBar
                onPressSearch={() => openSearchScreen({ autoFocus: true })}
                onPressFilter={() => openSearchScreen({ openFilters: true })}
              />
            </TourTarget>
          ) : null}

          {dashboardError ? (
            <View
              accessibilityRole="alert"
              style={[
                styles.errorBanner,
                {
                  backgroundColor: colors.amberSoftBg,
                  borderColor: colors.borderSubtle,
                  borderRadius: radii.lg,
                  paddingHorizontal: spacing.base,
                  paddingVertical: spacing.sm,
                  gap: spacing.sm,
                },
              ]}
            >
              <AppIcon name="warning" size={16} color={colors.amberText} />
              <Text style={[typography.bodySmMedium, styles.errorCopy, { color: colors.navyText }]}>
                {dashboardError}
              </Text>
              <Pressable
                onPress={() => void loadDashboard(true)}
                disabled={isRefreshing}
                accessibilityRole="button"
                accessibilityLabel="Retry loading dashboard"
                hitSlop={6}
                style={({ pressed }) => [
                  styles.retryBtn,
                  {
                    backgroundColor: colors.surface,
                    borderRadius: radii.full,
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.xs,
                    opacity: pressed || isRefreshing ? 0.7 : 1,
                  },
                ]}
              >
                <Text style={[typography.labelSm, { color: colors.primary }]}>
                  {isRefreshing ? 'Retrying...' : 'Retry'}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {isLoading && !dashboard ? (
            <View style={{ gap: spacing.base }}>
              <SkeletonCard />
              <SkeletonCard />
              <SkeletonCard />
            </View>
          ) : dashboard ? (
            <View
              style={[
                isDesktop ? styles.desktopGrid : styles.mobileStack,
                { gap: spacing.lg },
              ]}
            >
              <View
                style={[
                  isDesktop ? styles.primaryCol : styles.fullCol,
                  { gap: spacing.lg },
                ]}
              >
                <TourTarget id="patient.home.healthPass">
                  <HealthPassCard
                    healthPass={dashboard.healthPass}
                    onViewCardPress={() => navigateToMainRoute('ShareRecordsScreen')}
                    onBloodTypePress={() => navigateToMainRoute('PersonalDemographicsScreen')}
                  />
                </TourTarget>

                <LegacyRecordsLinkedBanner
                  visible={showLegacyBanner}
                  onViewRecords={() => {
                    void handleDismissLegacyBanner();
                    navigateToTab('RecordsScreen');
                  }}
                  onDismiss={() => void handleDismissLegacyBanner()}
                />

                <WelcomeChecklistBanner
                  checklist={dashboard.welcomeChecklist}
                  dismissed={welcomeDismissed}
                  onStepPress={handleWelcomeStepPress}
                  onDismiss={() => void handleDismissWelcomeChecklist()}
                />

                <TourTarget id="patient.home.quickActions">
                  <QuickActionsGrid onSelectAction={handleQuickAction} />
                </TourTarget>

                <TourTarget id="patient.home.appointments">
                  <AppointmentCarouselSection
                    section={displayAppointments ?? dashboard.appointments}
                    onBookAppointmentPress={() => navigateToMainRoute('BookingDraftScreen')}
                    onExploreClinicsPress={() => navigateToMainRoute('ExploreClinicsScreen')}
                    onViewAllPress={() => navigateToTab('AppointmentsScreen')}
                    onViewHistoryPress={() => navigateToTab('AppointmentsScreen')}
                    onAppointmentPress={(item) => {
                      if (!isPatientTourSampleId(item.id)) {
                        navigateToMainRoute('AppointmentDetailScreen', {
                          appointmentId: item.id,
                          id: item.id,
                        });
                      }
                    }}
                    onDirectionsPress={(item) => {
                      if (!isPatientTourSampleId(item.id)) {
                        void handleDirections(item);
                      }
                    }}
                  />
                </TourTarget>

                {recentConsultation ? (
                  <View style={{ gap: spacing.sm }}>
                    <SectionHeader title="Recent Visit Summary" />
                    <AfterVisitSummaryCard
                      consultation={recentConsultation}
                      vitals={recentVitalsRow}
                      isPinned={true}
                      onBookFollowUp={() => navigateToMainRoute('BookingDraftScreen')}
                      onMessageClinic={() => navigateToTab('MessagesScreen')}
                    />
                  </View>
                ) : null}
              </View>

              <View
                style={[
                  isDesktop ? styles.secondaryCol : styles.fullCol,
                  { gap: spacing.lg },
                ]}
              >
                <TourTarget id="patient.home.vitals">
                  <RecentVitalsGrid
                    vitals={displayVitals ?? dashboard.recentVitals}
                    onHistoryPress={() => navigateToMainRoute('VitalSignsScreen')}
                    onMetricPress={(metric) =>
                      navigateToMainRoute('VitalSignsScreen', {
                        initialView: 'trends',
                        initialMetric: metric,
                      })
                    }
                    onConnectOrLogPress={() => setVitalsModalVisible(true)}
                  />
                </TourTarget>

                <TourTarget id="patient.home.medications">
                  <TodayScheduleSection
                    schedule={displaySchedule ?? dashboard.todaySchedule}
                    loggingMedicationId={loggingMedicationId}
                    onAddOrManagePress={() => navigateToMainRoute('MedicationsScreen')}
                    onLogMedicationPress={(item) => {
                      if (!isPatientTourSampleId(item.medicationId)) {
                        void handleLogMedication(item);
                      }
                    }}
                  />
                </TourTarget>
              </View>
            </View>
          ) : null}
        </View>
      </Animated.ScrollView>

      <LogVitalsModal
        visible={vitalsModalVisible}
        isSubmitting={isSavingVitals}
        onClose={() => setVitalsModalVisible(false)}
        onSubmit={handleSaveVitals}
      />

      <HomeOfflinePillBanner
        isOnline={isOnline}
        bottomOffset={!isWorkstation ? 72 : 16}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    minWidth: 0,
    overflow: 'hidden',
    position: 'relative',
  },
  flex: {
    flex: 1,
    width: '100%',
    minWidth: 0,
  },
  scrollContent: {
    width: '100%',
    maxWidth: '100%',
    alignItems: 'center',
    boxSizing: 'border-box',
  } as any,
  maxContainer: {
    width: '100%',
    maxWidth: SCREEN_MAX_WIDTH.content,
    minWidth: 0,
  },
  desktopGrid: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  mobileStack: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'column',
  },
  primaryCol: {
    flex: 1.15,
    flexBasis: 0,
    minWidth: 0,
    overflow: 'hidden',
  },
  secondaryCol: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
    overflow: 'hidden',
  },
  fullCol: {
    width: '100%',
    minWidth: 0,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  errorCopy: {
    flex: 1,
  },
  retryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
