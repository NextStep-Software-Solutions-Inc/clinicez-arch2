import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet, View, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useAuth as useClerkAuth } from '@clerk/expo';
import NetInfo from '@react-native-community/netinfo';
import Button from '@ui/Button';
import CollapsibleHeader from '@ui/CollapsibleHeader';
import EmptyState from '@ui/EmptyState';
import { Skeleton, SkeletonCard } from '@ui/Skeleton';
import { useAppTheme } from '../../contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../hooks/useScreenLayout';
import { useOfflineAlert } from 'contexts/OfflineAlertContext';
import { safeAwait } from '@shared/safe';
import { usePatientId } from 'hooks/usePatientId';
import {
  getClinicDetail,
  getClinicDetailOnline,
  joinClinic,
  cancelClinicMembershipOnline,
  unlockClinicAccess,
} from '../../services/discovery/discoveryService';
import { getClinicBookingCapabilities } from '../../services/api/homeApi';
import type { ClinicDetail, ConsentSelection } from '../../services/discovery/types';
import { dialog } from '@utils/dialog';
import GatedServiceCatalogLockedCard from '../../components/clinics/GatedServiceCatalogLockedCard';
import ClinicJoinCodeModal from '../../components/clinics/ClinicJoinCodeModal';
import ClinicReceptionQrModal from '../../components/clinics/ClinicReceptionQrModal';
import {
  DetailAmbientBackdrop,
  StickyBottomActionBar,
} from '../../components/discovery/DetailUiParts';
import {
  ClinicAccessActionCard,
  ClinicHeroCard,
  ClinicJoinConsentModal,
  ClinicLocationHoursCard,
  ClinicOrganizationsSection,
  ClinicPoliciesSection,
  ClinicProvidersSection,
  ClinicRequiredSharingSection,
  ClinicServicesSection,
  resolveClinicBookingState,
} from '../../components/clinics/ClinicDetailSections';

export default function ClinicDetailsScreenWeb() {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const layout = useScreenLayout();
  const { isDesktop } = layout;
  const insets = layout.insets;
  const navigation = useNavigation() as any;
  const route = useRoute() as any;
  const patientId = usePatientId();
  const { getToken } = useClerkAuth();
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const { showOfflineAlert } = useOfflineAlert();
  const clinicId = String(route.params?.clinicId ?? route.params?.id ?? '');

  const scrollY = useRef(new Animated.Value(0)).current;

  const [clinic, setClinic] = useState<ClinicDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [showJoinCodeModal, setShowJoinCodeModal] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [consent, setConsent] = useState<ConsentSelection>({
    acceptedPrivacyPolicy: false,
    acceptedTermsAndConditions: false,
    acceptedDataSharing: false,
  });

  const canJoin = useMemo(
    () =>
      consent.acceptedPrivacyPolicy &&
      consent.acceptedTermsAndConditions &&
      consent.acceptedDataSharing,
    [consent],
  );

  const handleGoBack = useCallback(() => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('BottomTabs', { screen: 'HomeScreen' });
    }
  }, [navigation]);

  useEffect(() => {
    let mounted = true;
    setClinic(null);
    setIsLoading(true);

    const loadData = async () => {
      let hasData = false;

      try {
        const state = await NetInfo.fetch();
        if (state.isConnected !== false) {
          const remoteDetail = await getClinicDetailOnline(
            patientId,
            clinicId,
            getTokenRef.current,
          );
          if (remoteDetail && mounted) {
            setClinic(remoteDetail);
            hasData = true;
            setIsLoading(false);
            if (remoteDetail.supportsAppointments && remoteDetail.isClinicOnline !== false) {
              try {
                const caps = await getClinicBookingCapabilities(
                  () => getTokenRef.current(),
                  clinicId,
                  { forPatientId: patientId },
                );
                if (mounted) {
                  setClinic((prev) =>
                    prev && prev.id === clinicId
                      ? {
                          ...prev,
                          isClinicOnline: caps.isClinicOnline,
                          supportsAppointments: caps.isClinicOnline
                            ? caps.isOnlineBookingEnabled
                            : prev.supportsAppointments,
                          supportsTeleconsult: caps.supportsTeleconsult,
                        }
                      : prev,
                  );
                }
              } catch {
                // Keep directory detail when live capability check fails transiently
              }
            }
          }
        }
      } catch (error) {
        console.log('Online load failed:', error);
      }

      if (!hasData && mounted) {
        try {
          const localDetail = await getClinicDetail(patientId, clinicId);
          if (mounted && localDetail) {
            setClinic(localDetail);
            hasData = true;
          }
        } catch (error) {
          console.log('Local load failed:', error);
        }
      }

      if (mounted) {
        setIsLoading(false);
        if (!hasData) {
          dialog.alert('Error', 'Unable to load clinic details.', [
            { text: 'OK', onPress: () => navigation.goBack() },
          ]);
        }
      }
    };

    loadData();

    return () => {
      mounted = false;
    };
  }, [clinicId, patientId, navigation]);

  const startJoin = () => {
    setConsent({
      acceptedPrivacyPolicy: false,
      acceptedTermsAndConditions: false,
      acceptedDataSharing: false,
    });
    setShowJoinModal(true);
  };

  const handleJoin = async () => {
    if (!clinic) return;
    setIsJoining(true);
    const [, error] = await safeAwait(
      joinClinic(patientId, { clinicId: clinic.id, consent }, getTokenRef.current),
    );
    if (error) {
      if (error.message === 'OFFLINE_ERROR') {
        setShowJoinModal(false);
        showOfflineAlert();
      } else {
        dialog.alert('Registration failed', error.message);
      }
      setIsJoining(false);
      return;
    }

    const [refreshed] = await safeAwait(getClinicDetail(patientId, clinic.id));
    if (refreshed) {
      setClinic(refreshed);
    }
    setShowJoinModal(false);
    setIsJoining(false);
    dialog.alert(
      'Request Submitted',
      `Your request to register at ${clinic.name} has been submitted for approval.`,
    );
  };

  const handleCancelRequest = async () => {
    if (!clinic) return;
    setIsCancelling(true);
    const [, error] = await safeAwait(
      cancelClinicMembershipOnline(patientId, clinic.id, getTokenRef.current),
    );
    if (error) {
      if (error.message === 'OFFLINE_ERROR') {
        showOfflineAlert();
      } else {
        dialog.alert('Cancel failed', error.message);
      }
      setIsCancelling(false);
      return;
    }

    const [refreshed] = await safeAwait(getClinicDetail(patientId, clinic.id));
    if (refreshed) {
      setClinic(refreshed);
    } else {
      navigation.goBack();
    }
    setIsCancelling(false);
    dialog.alert(
      'Request Cancelled',
      `Your request to register at ${clinic.name} has been cancelled.`,
    );
  };

  const navigateToBooking = () => {
    if (!clinic) return;
    navigation.navigate('Main', {
      screen: 'BookingDraftScreen',
      params: { clinicId: clinic.id },
    });
  };

  const handleUnlockWithJoinCode = async (joinCode: string) => {
    if (!clinic) return;
    const updated = await unlockClinicAccess(
      patientId,
      clinic.id,
      joinCode,
      getTokenRef.current,
    );
    setClinic(updated);
    if (updated.membershipStatus === 'pending') {
      dialog.alert(
        'Join Request Submitted',
        `Your join request has been sent to ${clinic.name} for staff verification. You can now view services and request an appointment while staff verify your membership.`,
      );
    } else {
      dialog.alert(
        'Clinic Unlocked',
        `You now have full access to ${clinic.name}'s service catalog and appointment booking.`,
      );
    }
  };

  if (isLoading) {
    return (
      <SafeAreaView edges={['top']} style={[styles.screen, { backgroundColor: colors.background }]}>
        <CollapsibleHeader
          scrollY={scrollY}
          title="Clinic Details"
          alwaysShowTitle
          maxContentWidth={SCREEN_MAX_WIDTH.content}
          horizontalPadding={layout.horizontalPadding}
          onBackPress={handleGoBack}
        />
        <View
          style={[
            styles.loadingContainer,
            {
              backgroundColor: colors.background,
              paddingHorizontal: layout.horizontalPadding,
              paddingTop: layout.pageTopPadding,
            },
          ]}
        >
          <View
            style={[
              styles.maxContainer,
              isDesktop ? styles.desktopRow : styles.singleColumn,
              { gap: spacing.xl },
            ]}
          >
            <View style={[styles.leftColumn, { gap: spacing.lg }]}>
              <Skeleton height={240} radius={radii.xl} />
              <SkeletonCard />
            </View>
            {isDesktop ? (
              <View style={styles.rightColumn}>
                <Skeleton height={240} radius={radii.xl} />
              </View>
            ) : null}
          </View>
        </View>
      </SafeAreaView>
    );
  }

  if (!clinic) {
    return (
      <SafeAreaView edges={['top']} style={[styles.screen, { backgroundColor: colors.background }]}>
        <CollapsibleHeader
          scrollY={scrollY}
          title="Clinic Details"
          alwaysShowTitle
          onBackPress={handleGoBack}
        />
        <EmptyState
          title="Clinic not found"
          message="This clinic may no longer be available in your cached catalog."
          actionLabel="Go back"
          onActionPress={handleGoBack}
        />
      </SafeAreaView>
    );
  }

  const { isLocked, isOffline, canBook } = resolveClinicBookingState(clinic);

  const mobileBottomBar = !isDesktop ? (
    isLocked ? (
      <StickyBottomActionBar
        summaryLabel={clinic.membershipStatus === 'rejected' ? 'Membership Declined' : 'Members Only'}
        summaryValue={clinic.name}
        primaryAction={
          <Button
            label="Register Now"
            variant="primary"
            size="md"
            shape="pill"
            onPress={() => setShowJoinCodeModal(true)}
          />
        }
      />
    ) : canBook ? (
      <StickyBottomActionBar
        summaryLabel={
          clinic.isGated && clinic.membershipStatus === 'pending'
            ? 'Pending Verification'
            : clinic.operatingHours || 'Online Booking Available'
        }
        summaryValue={clinic.name}
        secondaryAction={
          !clinic.isGated && !clinic.isJoined && clinic.membershipStatus !== 'pending' ? (
            <Button
              label="Register"
              variant="outline"
              size="md"
              shape="pill"
              onPress={startJoin}
            />
          ) : clinic.isGated && clinic.membershipStatus === 'pending' ? (
            <Button
              label={isCancelling ? 'Cancelling...' : 'Cancel join'}
              variant="dangerGhost"
              size="md"
              shape="pill"
              loading={isCancelling}
              onPress={handleCancelRequest}
            />
          ) : undefined
        }
        primaryAction={
          <Button
            label="Book Now"
            variant="primary"
            size="md"
            shape="pill"
            onPress={() => navigateToBooking()}
          />
        }
      />
    ) : !clinic.isJoined && clinic.membershipStatus !== 'pending' ? (
      <StickyBottomActionBar
        summaryLabel={
          isOffline
            ? 'Clinic Offline'
            : clinic.isOnlineBookingPaused
              ? 'Booking Paused'
              : 'Patient Registration'
        }
        summaryValue={clinic.name}
        primaryAction={
          <Button
            label="Register"
            variant="primary"
            size="md"
            shape="pill"
            onPress={startJoin}
          />
        }
      />
    ) : clinic.membershipStatus === 'pending' ? (
      <StickyBottomActionBar
        summaryLabel="Registration Request"
        summaryValue="Pending Verification"
        primaryAction={
          <Button
            label={isCancelling ? 'Cancelling...' : 'Cancel request'}
            variant="dangerGhost"
            size="md"
            shape="pill"
            loading={isCancelling}
            onPress={handleCancelRequest}
          />
        }
      />
    ) : null
  ) : null;

  return (
    <SafeAreaView edges={[]} style={[styles.screen, { backgroundColor: colors.background }]}>
      <CollapsibleHeader
        scrollY={scrollY}
        title={clinic.name}
        subtitle={
          clinic.isJoined ? 'Registered Clinic' : clinic.isPublic ? 'Open Clinic' : 'Partner Clinic'
        }
        revealRange={[72, 136]}
        overlay
        maxContentWidth={SCREEN_MAX_WIDTH.content}
        horizontalPadding={layout.horizontalPadding}
        onBackPress={handleGoBack}
      />

      <Animated.ScrollView
        style={styles.flex}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: false },
        )}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: layout.horizontalPadding,
            paddingTop: layout.overlayHeaderTopPadding,
            paddingBottom: mobileBottomBar
              ? layout.stickyFooterScrollBottomPadding
              : layout.pageBottomPadding,
          },
        ]}
      >
        <DetailAmbientBackdrop height={insets.top + 280} />

        <View
          style={[
            styles.maxContainer,
            isDesktop ? styles.desktopRow : styles.singleColumn,
            { gap: spacing.xl },
          ]}
        >
          {/* Left Column: Open-Canvas Hero + Single-Level Cards */}
          <View style={[styles.leftColumn, { gap: spacing.xl }]}>
            <ClinicHeroCard clinic={clinic} />

            <ClinicLocationHoursCard clinic={clinic} />

            {isLocked ? (
              <GatedServiceCatalogLockedCard
                clinic={clinic}
                onEnterJoinCode={() => setShowJoinCodeModal(true)}
                onScanQr={() => setShowQrModal(true)}
                onCancelRequest={handleCancelRequest}
                isCancelling={isCancelling}
                onJoinOrganization={(orgId) =>
                  navigation.navigate('Main', {
                    screen: 'OrganizationDetailsScreen',
                    params: { organizationId: orgId },
                  })
                }
              />
            ) : (
              <>
                <ClinicProvidersSection
                  clinic={clinic}
                  onPressProvider={(provider) =>
                    navigation.navigate('Main', {
                      screen: 'ProviderProfileScreen',
                      params: { id: provider.id },
                    })
                  }
                />

                <ClinicServicesSection clinic={clinic} />

                <ClinicRequiredSharingSection clinic={clinic} />
              </>
            )}

            <ClinicOrganizationsSection
              clinic={clinic}
              onPressOrganization={(organizationId) =>
                navigation.navigate('Main', {
                  screen: 'OrganizationDetailsScreen',
                  params: { organizationId },
                })
              }
            />

            <ClinicPoliciesSection clinic={clinic} />
          </View>

          {/* Right Column: Sticky Booking Card (Desktop >= 1024px) */}
          {isDesktop ? (
            <View style={styles.rightColumn}>
              <View
                style={
                  Platform.OS === 'web'
                    ? ({
                        position: 'sticky',
                        top: sizes.headerHeight + spacing.sm,
                      } as unknown as ViewStyle)
                    : undefined
                }
              >
                <ClinicAccessActionCard
                  clinic={clinic}
                  isCancelling={isCancelling}
                  onBookAppointment={() => navigateToBooking()}
                  onStartJoin={startJoin}
                  onCancelRequest={handleCancelRequest}
                  onEnterJoinCode={() => setShowJoinCodeModal(true)}
                />
              </View>
            </View>
          ) : null}
        </View>
      </Animated.ScrollView>

      {mobileBottomBar}

      <ClinicJoinConsentModal
        visible={showJoinModal}
        clinicName={clinic.name}
        privacyPolicyUrl={clinic.privacyPolicyUrl}
        termsAndConditionsUrl={clinic.termsAndConditionsUrl}
        consent={consent}
        canJoin={canJoin}
        isJoining={isJoining}
        onToggle={(field) => setConsent((prev) => ({ ...prev, [field]: !prev[field] }))}
        onClose={() => setShowJoinModal(false)}
        onConfirmJoin={handleJoin}
      />

      <ClinicJoinCodeModal
        visible={showJoinCodeModal}
        clinicId={clinic.id}
        clinicName={clinic.name}
        onClose={() => setShowJoinCodeModal(false)}
        onScanQr={() => {
          setShowJoinCodeModal(false);
          setShowQrModal(true);
        }}
        onUnlock={handleUnlockWithJoinCode}
      />

      <ClinicReceptionQrModal
        visible={showQrModal}
        clinicId={clinic.id}
        clinicName={clinic.name}
        onClose={() => setShowQrModal(false)}
        onEnterManualCode={() => {
          setShowQrModal(false);
          setShowJoinCodeModal(true);
        }}
        onUnlock={handleUnlockWithJoinCode}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    width: '100%',
    alignItems: 'center',
    position: 'relative',
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
  },
  maxContainer: {
    width: '100%',
    maxWidth: SCREEN_MAX_WIDTH.content,
  },
  desktopRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  singleColumn: {
    flexDirection: 'column',
  },
  leftColumn: {
    flex: 1,
    minWidth: 0,
  },
  rightColumn: {
    width: 348,
    minWidth: 320,
    flexShrink: 0,
    alignSelf: 'stretch',
  },
});
