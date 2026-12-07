import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, type StaticScreenProps } from '@react-navigation/native';
import { eq } from 'drizzle-orm';
import ThemedText from '../../../components/ui/ThemedText';
import Card from '../../../components/ui/Card';
import Badge from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import Chip from '../../../components/ui/Chip';
import CollapsibleHeader from '../../../components/ui/CollapsibleHeader';
import { AppIcon } from '../../../components/ui/Icon';
import { Divider } from '../../../components/ui/Primitives';
import { Skeleton, SkeletonCard } from '../../../components/ui/Skeleton';
import EmptyState from '../../../components/ui/EmptyState';
import { buildWebTooltipProps } from '../../../components/ui/textUtils';
import {
  ClinicSquircleThumb,
  DetailAmbientBackdrop,
  DetailHeroAvatar,
  DetailHeroTitle,
  DetailMetaRow,
  DetailMetricStrip,
  DetailSectionCard,
  StickyBottomActionBar,
  formatDoctorDisplayName,
  formatGroupedSchedule,
} from '../../../components/discovery/DetailUiParts';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { useAuth } from '../../../contexts/AuthContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../../hooks/useScreenLayout';
import { usePatientId } from '../../../hooks/usePatientId';
import {
  getPractitionerProfile,
  type DirectoryAvailabilityWindowDto,
  type DirectoryDoctorAffiliationDto,
  type DirectoryDoctorDto,
  type PractitionerProfileDto,
} from '../../../services/api/homeApi';
import {
  cachePractitionerProfile,
  getCachedPractitionerProfile,
} from '../../../services/search/networkDirectory';
import { resolveDoctorAffiliations } from '../../../services/search/directorySearchService';
import type { AffiliatedClinic, ProviderSnapshot } from '../../../services/appointments/types';
import { db } from '../../../db/index';
import { patientHealthcareProviders } from '../../../db/schema/patientHealthcareProviders';

type Props = StaticScreenProps<{
  providerData?: ProviderSnapshot;
  directoryDoctor?: DirectoryDoctorDto;
  id?: string;
}>;

interface ResolvedClinicEntry {
  clinicId: string;
  clinicName: string;
  clinicAddress?: string | null;
  logoUrl?: string | null;
  supportsAppointments: boolean;
  isClinicOnline: boolean;
  localSpecialty?: string;
  availabilities: DirectoryAvailabilityWindowDto[];
  nextAvailableLabel?: string | null;
  providerId: string;
}

export default function ProviderProfileScreen({ route }: Props) {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const layout = useScreenLayout();
  const { isDesktop } = layout;
  const insets = layout.insets;
  const navigation = useNavigation<any>();
  const { getToken } = useAuth();
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const patientId = usePatientId();
  const rawParams = (route.params ?? {}) as any;
  const initialProvider = rawParams?.providerData as ProviderSnapshot | undefined;
  const initialDoctor = rawParams?.directoryDoctor as DirectoryDoctorDto | undefined;
  const providerId = rawParams?.id ?? initialProvider?.id ?? initialDoctor?.id;

  const scrollY = useRef(new Animated.Value(0)).current;

  const [provider, setProvider] = useState<ProviderSnapshot | null>(initialProvider ?? null);
  const [directoryProfile, setDirectoryProfile] = useState<PractitionerProfileDto | null>(null);
  const [isVerified, setIsVerified] = useState<boolean>(
    Boolean(initialDoctor?.isVerified),
  );
  const [isLoading, setIsLoading] = useState(!initialProvider && !initialDoctor);
  const [selectedClinicId, setSelectedClinicId] = useState<string | null>(
    rawParams?.clinicId ??
      initialDoctor?.clinicId ??
      initialProvider?.affiliatedClinics?.[0]?.id ??
      null,
  );

  const handleGoBack = useCallback(() => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('BottomTabs', { screen: 'HomeScreen' });
    }
  }, [navigation]);

  useEffect(() => {
    let active = true;
    const targetId = providerId ? String(providerId) : '';
    if (!targetId) {
      setIsLoading(false);
      return;
    }

    (async () => {
      try {
        // 1. Try cached network practitioner profile first for instant display
        const cached = await getCachedPractitionerProfile(targetId, patientId);
        if (active && cached) {
          setDirectoryProfile(cached);
          setIsVerified(cached.isVerified);
          setProvider((prev) => ({
            id: cached.id,
            name: cached.name,
            specialty: cached.primarySpecialty || prev?.specialty || 'General Practitioner',
            avatarUrl: cached.avatarUrl ?? prev?.avatarUrl ?? undefined,
            rating: 0,
            bio: cached.bio ?? prev?.bio ?? '',
            credentials: cached.displayPrcLicenseNo
              ? [cached.displayPrcLicenseNo]
              : prev?.credentials ?? [],
            affiliatedClinics:
              cached.affiliations.map((aff) => ({
                id: aff.clinicId,
                name: aff.clinicName,
                address: aff.clinicAddress ?? '',
              })) ?? prev?.affiliatedClinics ?? [],
          }));
          setIsLoading(false);
        }

        // 2. Fetch live practitioner profile from /api/v1/practitioners/{id} when online
        try {
          const remote = await getPractitionerProfile(getTokenRef.current, targetId, patientId);
          if (active && remote) {
            setDirectoryProfile(remote);
            setIsVerified(remote.isVerified);
            setProvider({
              id: remote.id,
              name: remote.name,
              specialty: remote.primarySpecialty || 'General Practitioner',
              avatarUrl: remote.avatarUrl ?? undefined,
              rating: 0,
              bio: remote.bio ?? '',
              credentials: remote.displayPrcLicenseNo
                ? [remote.displayPrcLicenseNo]
                : [],
              affiliatedClinics: remote.affiliations.map((aff) => ({
                id: aff.clinicId,
                name: aff.clinicName,
                address: aff.clinicAddress ?? '',
              })),
            });
            await cachePractitionerProfile(remote, patientId);
            setIsLoading(false);
            return;
          }
        } catch {
          // Offline or unreachable — proceed with cached/local SQLite fallback
        }

        if (active && (cached || initialProvider || initialDoctor)) {
          if (initialDoctor && !cached) {
            setIsVerified(Boolean(initialDoctor.isVerified));
          }
          setIsLoading(false);
          return;
        }

        // 3. Fallback to personal SQLite care team contact (always unverified)
        const rows = await db
          .select()
          .from(patientHealthcareProviders)
          .where(eq(patientHealthcareProviders.id, targetId))
          .limit(1);

        if (!active) return;

        if (rows[0]) {
          setIsVerified(false);
          setProvider({
            id: rows[0].id,
            name: rows[0].name || 'Healthcare Provider',
            specialty: rows[0].specialty || 'General Medicine',
            avatarUrl: undefined,
            rating: 0,
            bio: `Attending healthcare provider at ${rows[0].clinicHospital || 'accredited facility'}.`,
            credentials: [],
            affiliatedClinics: [],
          });
        } else {
          setIsVerified(false);
          setProvider(null);
        }
      } catch {
        if (active && !initialProvider) {
          setIsVerified(false);
          setProvider(null);
        }
      } finally {
        if (active) setIsLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [initialDoctor, initialProvider, patientId, providerId]);

  const affiliations = useMemo<DirectoryDoctorAffiliationDto[]>(() => {
    if (directoryProfile?.affiliations && directoryProfile.affiliations.length > 0) {
      return directoryProfile.affiliations;
    }
    if (initialDoctor) {
      return resolveDoctorAffiliations(initialDoctor);
    }
    return [];
  }, [directoryProfile, initialDoctor]);

  const clinicEntries = useMemo<ResolvedClinicEntry[]>(() => {
    const snapshots = provider?.affiliatedClinics ?? [];
    if (affiliations.length > 0) {
      return affiliations.map((aff) => {
        const snapshot: AffiliatedClinic | undefined = snapshots.find(
          (c) => c.id === aff.clinicId,
        );
        return {
          clinicId: aff.clinicId,
          clinicName: aff.clinicName || snapshot?.name || 'Affiliated Clinic',
          clinicAddress: aff.clinicAddress ?? snapshot?.address ?? null,
          logoUrl: snapshot?.logoUrl ?? null,
          supportsAppointments: aff.supportsAppointments,
          isClinicOnline: aff.isClinicOnline !== false,
          localSpecialty: aff.localSpecialty,
          availabilities: aff.availabilities ?? [],
          nextAvailableLabel: aff.nextAvailableLabel,
          providerId: aff.providerId || provider?.id || '',
        };
      });
    }

    return snapshots.map((clinic) => ({
      clinicId: clinic.id,
      clinicName: clinic.name,
      clinicAddress: clinic.address ?? null,
      logoUrl: clinic.logoUrl ?? null,
      supportsAppointments: true,
      isClinicOnline: true,
      availabilities: [],
      nextAvailableLabel: null,
      providerId: provider?.id || '',
    }));
  }, [affiliations, provider?.affiliatedClinics, provider?.id]);

  useEffect(() => {
    if (clinicEntries.length === 0) return;
    const exists = selectedClinicId && clinicEntries.some((c) => c.clinicId === selectedClinicId);
    if (!exists) {
      const preferred =
        clinicEntries.find((c) => c.supportsAppointments && c.isClinicOnline) ??
        clinicEntries.find((c) => c.supportsAppointments) ??
        clinicEntries[0];
      setSelectedClinicId(preferred.clinicId);
    }
  }, [clinicEntries, selectedClinicId]);

  const activeEntry = useMemo(() => {
    if (clinicEntries.length === 0) return null;
    return (
      clinicEntries.find((c) => c.clinicId === selectedClinicId) ??
      clinicEntries.find((c) => c.supportsAppointments && c.isClinicOnline) ??
      clinicEntries.find((c) => c.supportsAppointments) ??
      clinicEntries[0]
    );
  }, [clinicEntries, selectedClinicId]);

  const anySupportsBooking = useMemo(
    () =>
      clinicEntries.some(
        (entry) => entry.supportsAppointments && entry.isClinicOnline && Boolean(entry.clinicId),
      ),
    [clinicEntries],
  );

  const earliestSlotLabel = useMemo(() => {
    if (activeEntry?.nextAvailableLabel) {
      return activeEntry.nextAvailableLabel;
    }
    const firstWithLabel = clinicEntries.find((entry) => entry.nextAvailableLabel);
    if (firstWithLabel?.nextAvailableLabel) {
      return firstWithLabel.nextAvailableLabel;
    }
    if (anySupportsBooking) return 'Open';
    return clinicEntries.length > 0 ? 'Booking Paused' : 'Call clinic';
  }, [activeEntry?.nextAvailableLabel, anySupportsBooking, clinicEntries]);

  const practitionerId = directoryProfile?.practitionerId ?? directoryProfile?.id ?? undefined;
  const displayName = formatDoctorDisplayName(provider?.name);

  const showRoleBadge = Boolean(
    directoryProfile?.role &&
      !/^(doctor|physician|clinician|md)$/i.test(directoryProfile.role.trim()),
  );

  const handleBookEntry = (entry: ResolvedClinicEntry) => {
    if (!provider || !entry.supportsAppointments || !entry.isClinicOnline || !entry.clinicId) return;
    navigation.navigate('BookingDraftScreen', {
      clinicId: entry.clinicId,
      providerId: entry.providerId || provider.id,
      practitionerId,
      providerName: displayName,
      reason: entry.localSpecialty
        ? `${entry.localSpecialty} Consultation`
        : `Consultation with ${displayName}`,
    });
  };

  const handleOpenClinic = (clinicId: string) => {
    if (!clinicId) return;
    navigation.navigate('ClinicDetailsScreen', { clinicId });
  };

  if (isLoading) {
    return (
      <SafeAreaView edges={['top']} style={[styles.root, { backgroundColor: colors.background }]}>
        <CollapsibleHeader
          scrollY={scrollY}
          title="Doctor Profile"
          alwaysShowTitle
          maxContentWidth={SCREEN_MAX_WIDTH.content}
          horizontalPadding={layout.horizontalPadding}
          onBackPress={handleGoBack}
        />
        <View
          style={[
            styles.scrollInner,
            {
              paddingHorizontal: layout.horizontalPadding,
              paddingTop: layout.pageTopPadding,
              gap: spacing.xl,
            },
          ]}
        >
          <View style={[isDesktop ? styles.desktopRow : styles.singleColumn, { gap: spacing.xl }]}>
            <View style={[styles.leftColumn, { gap: spacing.lg }]}>
              <Skeleton height={160} radius={radii.xl} />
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

  if (!provider) {
    return (
      <SafeAreaView edges={['top']} style={[styles.root, { backgroundColor: colors.background }]}>
        <CollapsibleHeader
          scrollY={scrollY}
          title="Doctor Profile"
          alwaysShowTitle
          maxContentWidth={SCREEN_MAX_WIDTH.content}
          horizontalPadding={layout.horizontalPadding}
          onBackPress={handleGoBack}
        />
        <View style={[styles.emptyWrap, { padding: layout.horizontalPadding }]}>
          <EmptyState
            icon="stethoscope"
            title="Provider Not Found"
            message="The healthcare provider details could not be found."
            actionLabel="Go back"
            onActionPress={handleGoBack}
          />
        </View>
      </SafeAreaView>
    );
  }

  const activeSupportsBooking = Boolean(
    activeEntry?.supportsAppointments && activeEntry?.isClinicOnline && activeEntry?.clinicId,
  );
  const isActiveClinicOffline = Boolean(activeEntry && !activeEntry.isClinicOnline);
  const isCompactLayout = !isDesktop;

  const StickyQuickBookCard = (
    <Card
      padding="lg"
      elevation="md"
      style={{ borderRadius: radii.xl, gap: spacing.md }}
    >
      <View style={[styles.stickyCardHeader, { gap: spacing.sm }]}>
        <ThemedText variant="h3" style={styles.flexTitle}>
          Book a Visit
        </ThemedText>
        {!isActiveClinicOffline && !activeSupportsBooking ? (
          <Badge label="Booking Paused" tone="warning" size="sm" />
        ) : null}
      </View>

      {clinicEntries.length > 1 ? (
        <View style={{ gap: spacing.xs }}>
          <ThemedText variant="captionBold" color="textMuted" style={styles.overline}>
            Choose Location
          </ThemedText>
          <View style={[styles.chipWrap, { gap: spacing.xs }]}>
            {clinicEntries.map((entry) => (
              <Chip
                key={`selector-${entry.clinicId}-${entry.providerId}`}
                label={entry.clinicName}
                selected={entry.clinicId === activeEntry?.clinicId}
                variant="soft"
                tone="primary"
                size="sm"
                onPress={() => setSelectedClinicId(entry.clinicId)}
              />
            ))}
          </View>
        </View>
      ) : null}

      {activeEntry ? (
        <View
          style={{
            backgroundColor: colors.surfaceSubtle,
            borderRadius: radii.md,
            padding: spacing.md,
            gap: spacing.xs,
          }}
        >
          <ThemedText variant="bodyBold" color="text" numberOfLines={2}>
            {activeEntry.clinicName}
          </ThemedText>
          {activeEntry.clinicAddress ? (
            <DetailMetaRow
              icon="building"
              iconSize={14}
              iconColor="textMuted"
              text={activeEntry.clinicAddress}
              variant="caption"
              textColor="textSecondary"
              gap={spacing.xs}
            />
          ) : null}
          {!isActiveClinicOffline ? (
            <DetailMetaRow
              icon={activeSupportsBooking ? 'clock' : 'alert'}
              iconSize={14}
              iconColor={activeSupportsBooking ? 'primaryText' : 'warningText'}
              text={
                activeEntry.nextAvailableLabel
                  ? activeSupportsBooking
                    ? `Next open slot: ${activeEntry.nextAvailableLabel}`
                    : activeEntry.nextAvailableLabel
                  : activeSupportsBooking
                    ? 'Choose a date and time next'
                    : 'Online booking is temporarily paused'
              }
              variant="captionBold"
              textColor={activeSupportsBooking ? 'primaryText' : 'warningText'}
              gap={spacing.xs}
            />
          ) : null}
        </View>
      ) : null}

      <View style={{ gap: spacing.sm }}>
        <Button
          label={
            activeSupportsBooking
              ? 'Book Appointment'
              : isActiveClinicOffline
                ? 'Clinic Offline'
                : 'Booking Paused'
          }
          variant="primary"
          size="lg"
          shape="pill"
          fullWidth
          disabled={!activeSupportsBooking}
          onPress={() => {
            if (activeEntry) handleBookEntry(activeEntry);
          }}
        />
        {activeEntry?.clinicId ? (
          <Button
            label="View Clinic"
            variant="outline"
            size="md"
            shape="pill"
            fullWidth
            onPress={() => handleOpenClinic(activeEntry.clinicId)}
          />
        ) : null}
      </View>

      <Divider />

      <ThemedText variant="caption" color="textMuted">
        Choose your time slot next and receive appointment reminders.
      </ThemedText>
    </Card>
  );

  const mobileFooter =
    isCompactLayout && activeEntry?.clinicId ? (
      <StickyBottomActionBar
        summaryLabel={activeEntry.clinicName}
        summaryValue={
          activeSupportsBooking
            ? earliestSlotLabel
            : isActiveClinicOffline
              ? 'Clinic Offline'
              : 'Booking Paused'
        }
        primaryAction={
          <Button
            label={activeSupportsBooking ? 'Book Now' : 'View Clinic'}
            variant="primary"
            size="md"
            shape="pill"
            onPress={() => {
              if (activeSupportsBooking) {
                handleBookEntry(activeEntry);
              } else {
                handleOpenClinic(activeEntry.clinicId);
              }
            }}
          />
        }
      />
    ) : undefined;

  return (
    <SafeAreaView edges={[]} style={[styles.root, { backgroundColor: colors.background }]}>
      <CollapsibleHeader
        scrollY={scrollY}
        title={displayName}
        subtitle={provider.specialty}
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
          { useNativeDriver: Platform.OS !== 'web' },
        )}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: layout.horizontalPadding,
            paddingTop: layout.overlayHeaderTopPadding,
            paddingBottom: mobileFooter
              ? layout.stickyFooterScrollBottomPadding
              : layout.pageBottomPadding,
          },
        ]}
      >
        <DetailAmbientBackdrop height={insets.top + 280} />

        <View
          style={[
            styles.scrollInner,
            isDesktop ? styles.desktopRow : styles.singleColumn,
            { gap: spacing.xl },
          ]}
        >
          {/* Left Column */}
          <View style={[styles.leftColumn, { gap: spacing.xl }]}>
            {/* Seamless Ambient Hero Header */}
            <View style={{ gap: spacing.md }}>
              <DetailHeroAvatar
                name={displayName}
                avatarUrl={provider.avatarUrl}
                kind="doctor"
              />

              <View style={{ gap: spacing.xs }}>
                <View style={[styles.titleRow, { gap: spacing.sm }]}>
                  <DetailHeroTitle>{displayName}</DetailHeroTitle>
                  <Badge
                    label={isVerified ? 'PRC Verified' : 'Care Team'}
                    tone={isVerified ? 'success' : 'neutral'}
                    icon={isVerified ? 'badgeCheck' : undefined}
                    size="sm"
                  />
                </View>
                {provider.specialty ? (
                  <ThemedText variant="bodyLarge" color="primaryText">
                    {provider.specialty}
                  </ThemedText>
                ) : null}

                {showRoleBadge && directoryProfile?.role ? (
                  <View style={[styles.badgeRow, { gap: spacing.xs, marginTop: spacing.xxs }]}>
                    <Badge label={directoryProfile.role} tone="routine" size="sm" />
                  </View>
                ) : null}
              </View>

              {provider.bio?.trim() ? (
                <ThemedText variant="body" color="textSecondary" style={styles.bioText}>
                  {provider.bio.trim()}
                </ThemedText>
              ) : null}

              <DetailMetricStrip
                items={[
                  {
                    label: 'Clinics',
                    value: `${clinicEntries.length} ${clinicEntries.length === 1 ? 'Clinic' : 'Clinics'}`,
                  },
                  {
                    label: 'Next Slot',
                    value: earliestSlotLabel,
                    tone: anySupportsBooking ? 'primary' : 'default',
                  },
                  {
                    label: 'Booking',
                    value: anySupportsBooking
                      ? 'Available'
                      : clinicEntries.some((e) => !e.isClinicOnline) &&
                          clinicEntries.every((e) => !e.supportsAppointments || !e.isClinicOnline)
                        ? 'Clinic Offline'
                        : 'Paused',
                    tone: anySupportsBooking ? 'success' : 'warning',
                  },
                ]}
              />
            </View>

            {/* Practice Locations (Single-Level Card, No Nested Borders) */}
            {clinicEntries.length > 0 ? (
              <DetailSectionCard
                title="Practice Locations"
                headerPlacement="outside"
                subtitle={
                  clinicEntries.length > 1
                    ? 'Choose a clinic to book your visit'
                    : undefined
                }
              >
                <View
                  style={{
                    gap: spacing.lg,
                    marginHorizontal:
                      clinicEntries.length === 1 && clinicEntries[0]?.clinicId
                        ? -spacing.sm
                        : 0,
                    marginVertical:
                      clinicEntries.length === 1 && clinicEntries[0]?.clinicId
                        ? -spacing.sm
                        : 0,
                  }}
                >
                  {clinicEntries.map((entry, idx) => {
                    const showLocalSpecialty = Boolean(
                      entry.localSpecialty &&
                        entry.localSpecialty.trim().toLowerCase() !==
                          provider.specialty.trim().toLowerCase(),
                    );
                    const groupedSchedule = formatGroupedSchedule(entry.availabilities);
                    const scheduleText =
                      groupedSchedule.length > 0
                        ? groupedSchedule.join(' • ')
                        : entry.nextAvailableLabel && entry.nextAvailableLabel !== 'Clinic Offline'
                          ? entry.supportsAppointments && entry.isClinicOnline
                            ? `Next open slot: ${entry.nextAvailableLabel}`
                            : entry.nextAvailableLabel
                          : '';
                    const entryCanBook = entry.supportsAppointments && entry.isClinicOnline;
                    const showLocationBadge =
                      entry.isClinicOnline && (!entry.supportsAppointments || clinicEntries.length > 1);
                    const showLocationActions = clinicEntries.length > 1;
                    const isSingleInteractiveClinic =
                      !showLocationActions && Boolean(entry.clinicId);

                    const locationBody = (
                      <View style={{ gap: spacing.sm }}>
                        <View style={[styles.affiliationHeaderRow, { gap: spacing.sm }]}>
                          <View style={[styles.clinicTitleLeft, { gap: spacing.sm }]}>
                            <ClinicSquircleThumb
                              name={entry.clinicName}
                              logoUrl={entry.logoUrl}
                              size={40}
                            />

                            <View style={styles.affiliationTitleCol}>
                              <ThemedText variant="bodyBold" color="text">
                                {entry.clinicName}
                              </ThemedText>
                              {showLocalSpecialty ? (
                                <ThemedText variant="caption" color="primaryText">
                                  {entry.localSpecialty}
                                </ThemedText>
                              ) : null}
                            </View>
                          </View>

                          <View style={[styles.affiliationHeaderRight, { gap: spacing.xs }]}>
                            {showLocationBadge ? (
                              <Badge
                                label={
                                  entry.supportsAppointments
                                    ? 'Accepting Bookings'
                                    : 'Booking Paused'
                                }
                                tone={entryCanBook ? 'success' : 'warning'}
                                size="sm"
                              />
                            ) : null}
                            {isSingleInteractiveClinic ? (
                              <AppIcon name="forward" size={sizes.iconSm} color="textMuted" />
                            ) : null}
                          </View>
                        </View>

                        {entry.clinicAddress ? (
                          <DetailMetaRow
                            icon="building"
                            iconSize={14}
                            iconColor="textMuted"
                            text={entry.clinicAddress}
                            variant="caption"
                            textColor="textSecondary"
                            gap={spacing.xs}
                          />
                        ) : null}

                        {scheduleText ? (
                          <DetailMetaRow
                            icon="clock"
                            iconSize={14}
                            iconColor="textMuted"
                            text={scheduleText}
                            variant="caption"
                            textColor="textSecondary"
                            gap={spacing.xs}
                          />
                        ) : null}

                        {showLocationActions && entry.clinicId ? (
                          <View
                            style={[
                              styles.affiliationActionsRow,
                              { gap: spacing.sm, marginTop: spacing.xxs },
                            ]}
                          >
                            <Button
                              label={
                                entryCanBook
                                  ? 'Book'
                                  : !entry.isClinicOnline
                                    ? 'Clinic Offline'
                                    : 'Booking Paused'
                              }
                              variant="primary"
                              size="sm"
                              shape="pill"
                              disabled={!entryCanBook}
                              onPress={() => handleBookEntry(entry)}
                              style={styles.multiClinicActionBtn}
                            />
                            <Button
                              label="View Clinic"
                              variant="outline"
                              size="sm"
                              shape="pill"
                              onPress={() => handleOpenClinic(entry.clinicId)}
                              style={styles.multiClinicActionBtn}
                            />
                          </View>
                        ) : null}
                      </View>
                    );

                    return (
                      <React.Fragment key={`${entry.clinicId}-${entry.providerId}`}>
                        {idx > 0 ? <Divider /> : null}
                        {isSingleInteractiveClinic ? (
                          <Pressable
                            onPress={() => handleOpenClinic(entry.clinicId)}
                            accessibilityRole="button"
                            accessibilityLabel={`View ${entry.clinicName}`}
                            {...buildWebTooltipProps({
                              slot: 'row',
                              tooltipText: `View ${entry.clinicName}`,
                              triggerMode: 'auto',
                              truncate: false,
                            })}
                            style={(s) => {
                              const state = s as {
                                pressed: boolean;
                                hovered?: boolean;
                                focused?: boolean;
                              };
                              return [
                                {
                                  backgroundColor: state.hovered
                                    ? colors.surfaceSubtle
                                    : colors.transparent,
                                  borderRadius: radii.md,
                                  paddingHorizontal: spacing.sm,
                                  paddingVertical: spacing.sm,
                                  opacity: state.pressed ? 0.8 : 1,
                                },
                                Platform.OS === 'web'
                                  ? ({
                                      cursor: 'pointer',
                                      transition: 'background-color 120ms ease',
                                    } as unknown as ViewStyle)
                                  : null,
                                Platform.OS === 'web' && state.focused
                                  ? ({
                                      outlineColor: colors.focusRing,
                                      outlineWidth: 2,
                                      outlineOffset: 2,
                                      outlineStyle: 'solid',
                                    } as unknown as ViewStyle)
                                  : null,
                              ];
                            }}
                          >
                            {locationBody}
                          </Pressable>
                        ) : (
                          locationBody
                        )}
                      </React.Fragment>
                    );
                  })}
                </View>
              </DetailSectionCard>
            ) : null}
          </View>

          {/* Sticky Right Sidebar (Desktop >= 1024px) */}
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
                {StickyQuickBookCard}
              </View>
            </View>
          ) : null}
        </View>
      </Animated.ScrollView>

      {mobileFooter}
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
  emptyWrap: {
    flex: 1,
    justifyContent: 'center',
  },
  scrollContent: {
    width: '100%',
    alignItems: 'center',
    position: 'relative',
  },
  scrollInner: {
    width: '100%',
    maxWidth: SCREEN_MAX_WIDTH.content,
    alignSelf: 'center',
  },
  desktopRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    width: '100%',
  },
  singleColumn: {
    flexDirection: 'column',
    width: '100%',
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
  titleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  bioText: {
    lineHeight: 22,
  },
  stickyCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  flexTitle: {
    flex: 1,
    minWidth: 0,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  affiliationHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  clinicTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 180,
  },
  affiliationTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  affiliationHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  affiliationActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  multiClinicActionBtn: {
    flex: 1,
    minWidth: 108,
  },
  overline: {
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
});
