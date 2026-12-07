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
  getOrganizationDetail,
  getOrganizationDetailOnline,
  joinOrganization,
  cancelOrganizationMembershipOnline,
} from '../../services/discovery/discoveryService';
import type { ConsentSelection, OrganizationDetail } from '../../services/discovery/types';
import { dialog } from '@utils/dialog';
import {
  DetailAmbientBackdrop,
  StickyBottomActionBar,
} from '../../components/discovery/DetailUiParts';
import {
  OrganizationHeroCard,
  OrganizationJoinModal,
  OrganizationMembershipActionCard,
  OrganizationPartneredClinicsSection,
  OrganizationPoliciesSection,
  OrganizationRequiredSharingSection,
} from '../../components/organizations/OrganizationDetailSections';

export default function OrganizationDetailsScreenWeb() {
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
  const organizationId = String(route.params?.organizationId ?? route.params?.id ?? '');

  const scrollY = useRef(new Animated.Value(0)).current;

  const [organization, setOrganization] = useState<OrganizationDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [consent, setConsent] = useState<ConsentSelection>({
    acceptedPrivacyPolicy: false,
    acceptedTermsAndConditions: false,
    acceptedDataSharing: false,
  });

  const canJoin = useMemo(
    () =>
      Boolean(selectedRoleId) &&
      consent.acceptedPrivacyPolicy &&
      consent.acceptedTermsAndConditions &&
      consent.acceptedDataSharing &&
      Boolean(organization?.isPublic || inviteCode.trim()),
    [selectedRoleId, consent, inviteCode, organization],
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
    setIsLoading(true);

    const loadData = async () => {
      try {
        const localDetail = await getOrganizationDetail(patientId, organizationId);
        if (mounted && localDetail) {
          setOrganization(localDetail);
          setIsLoading(false);
        }
      } catch {
        // Offline/local miss handled cleanly after checking API
      }

      try {
        const state = await NetInfo.fetch();
        if (state.isConnected) {
          const remoteDetail = await getOrganizationDetailOnline(
            patientId,
            organizationId,
            getTokenRef.current,
          );
          if (mounted && remoteDetail) {
            setOrganization(remoteDetail);
          }
        }
      } catch (error) {
        console.log('Background online org load failed:', error);
      } finally {
        if (mounted) {
          setIsLoading(false);
        }
      }
    };

    void loadData();

    return () => {
      mounted = false;
    };
  }, [organizationId, patientId]);

  const startJoin = () => {
    if (!organization) return;
    setSelectedRoleId(organization.roles[0]?.id ?? 'member');
    setInviteCode('');
    setConsent({
      acceptedPrivacyPolicy: false,
      acceptedTermsAndConditions: false,
      acceptedDataSharing: false,
    });
    setShowJoinModal(true);
  };

  const handleJoin = async () => {
    if (!organization) return;
    setIsJoining(true);
    const [, error] = await safeAwait(
      joinOrganization(
        patientId,
        {
          organizationId: organization.id,
          roleId: selectedRoleId,
          inviteCode,
          consent,
        },
        getTokenRef.current,
      ),
    );

    if (error) {
      if (error.message === 'OFFLINE_ERROR') {
        setShowJoinModal(false);
        showOfflineAlert();
      } else {
        dialog.alert('Join failed', error.message);
      }
      setIsJoining(false);
      return;
    }

    const [refreshed] = await safeAwait(getOrganizationDetail(patientId, organization.id));
    if (refreshed) {
      setOrganization(refreshed);
    }
    setShowJoinModal(false);
    setIsJoining(false);
    dialog.alert(
      'Request Submitted',
      `Your request to join ${organization.name} has been submitted for approval.`,
    );
  };

  const handleCancelRequest = async () => {
    if (!organization) return;
    setIsCancelling(true);
    const [, error] = await safeAwait(
      cancelOrganizationMembershipOnline(patientId, organization.id, getTokenRef.current),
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

    const [refreshed] = await safeAwait(getOrganizationDetail(patientId, organization.id));
    if (refreshed) {
      setOrganization(refreshed);
    } else {
      handleGoBack();
    }
    setIsCancelling(false);
    dialog.alert(
      'Request Cancelled',
      `Your request to join ${organization.name} has been cancelled.`,
    );
  };

  const navigateToPartnerClinics = () => {
    if (!organization) return;
    navigation.navigate('Main', {
      screen: 'ExploreClinicsScreen',
      params: { organizationId: organization.id, organizationName: organization.name },
    });
  };

  if (isLoading) {
    return (
      <SafeAreaView edges={['top']} style={[styles.screen, { backgroundColor: colors.background }]}>
        <CollapsibleHeader
          scrollY={scrollY}
          title="Organization Details"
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

  if (!organization) {
    return (
      <SafeAreaView edges={['top']} style={[styles.screen, { backgroundColor: colors.background }]}>
        <CollapsibleHeader
          scrollY={scrollY}
          title="Organization Details"
          alwaysShowTitle
          onBackPress={handleGoBack}
        />
        <View style={styles.emptyWrap}>
          <EmptyState
            icon="users"
            title="Organization not found"
            message="This organization may no longer be available in your local catalog."
            actionLabel="Go back"
            onActionPress={handleGoBack}
          />
        </View>
      </SafeAreaView>
    );
  }

  const partneredCount =
    organization.linkedClinics.length > 0
      ? organization.linkedClinics.length
      : organization.partneredClinicIds.length;
  const headerSubtitle = organization.isJoined
    ? 'Joined Organization'
    : organization.isPublic
      ? 'Public Organization'
      : 'Private Organization';

  const mobileBottomBar = !isDesktop ? (
    !organization.isJoined && organization.membershipStatus !== 'pending' ? (
      <StickyBottomActionBar
        summaryLabel={
          organization.activeMemberCount > 0
            ? `${organization.activeMemberCount.toLocaleString()} active members`
            : organization.isPublic
              ? 'Open Membership'
              : 'Invite Only'
        }
        summaryValue={organization.name}
        secondaryAction={
          partneredCount > 0 ? (
            <Button
              label="Clinics"
              variant="outline"
              size="md"
              shape="pill"
              onPress={navigateToPartnerClinics}
            />
          ) : undefined
        }
        primaryAction={
          <Button
            label="Join"
            variant="primary"
            size="md"
            shape="pill"
            onPress={startJoin}
          />
        }
      />
    ) : organization.membershipStatus === 'pending' ? (
      <StickyBottomActionBar
        summaryLabel="Membership Request"
        summaryValue="Pending Approval"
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
    ) : partneredCount > 0 ? (
      <StickyBottomActionBar
        summaryLabel={`${partneredCount} ${partneredCount === 1 ? 'partnered clinic' : 'partnered clinics'}`}
        summaryValue={organization.name}
        primaryAction={
          <Button
            label="View Clinics"
            variant="primary"
            size="md"
            shape="pill"
            onPress={navigateToPartnerClinics}
          />
        }
      />
    ) : null
  ) : null;

  return (
    <SafeAreaView edges={[]} style={[styles.screen, { backgroundColor: colors.background }]}>
      <CollapsibleHeader
        scrollY={scrollY}
        title={organization.name}
        subtitle={headerSubtitle}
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
            <OrganizationHeroCard organization={organization} />

            <OrganizationPartneredClinicsSection
              organization={organization}
              onPressClinic={(clinicId) =>
                navigation.navigate('Main', {
                  screen: 'ClinicDetailsScreen',
                  params: { clinicId },
                })
              }
            />

            <OrganizationRequiredSharingSection organization={organization} />

            <OrganizationPoliciesSection organization={organization} />
          </View>

          {/* Right Column: Sticky Membership Card (Desktop >= 1024px) */}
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
                <OrganizationMembershipActionCard
                  organization={organization}
                  isCancelling={isCancelling}
                  onStartJoin={startJoin}
                  onCancelRequest={handleCancelRequest}
                  onBrowseClinics={navigateToPartnerClinics}
                />
              </View>
            </View>
          ) : null}
        </View>
      </Animated.ScrollView>

      {mobileBottomBar}

      <OrganizationJoinModal
        visible={showJoinModal}
        organizationName={organization.name}
        privacyPolicyUrl={organization.privacyPolicyUrl}
        termsAndConditionsUrl={organization.termsAndConditionsUrl}
        roles={organization.roles}
        isPublic={organization.isPublic}
        selectedRoleId={selectedRoleId}
        inviteCode={inviteCode}
        consent={consent}
        canJoin={canJoin}
        isJoining={isJoining}
        onSelectRole={setSelectedRoleId}
        onChangeInviteCode={setInviteCode}
        onToggleConsent={(field) =>
          setConsent((prev) => ({ ...prev, [field]: !prev[field] }))
        }
        onClose={() => setShowJoinModal(false)}
        onConfirmJoin={handleJoin}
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
  emptyWrap: {
    flex: 1,
    justifyContent: 'center',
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
