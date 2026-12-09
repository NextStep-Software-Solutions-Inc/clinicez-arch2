import React, { useState } from 'react';
import {
  Image,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import ThemedText from '../ui/ThemedText';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Chip from '../ui/Chip';
import { AppIcon } from '../ui/Icon';
import { Divider } from '../ui/Primitives';
import {
  ConsentToggleRow,
  ResponsiveModal,
  ResponsiveModalActions,
} from '../ui/ResponsiveModal';
import { buildWebTooltipProps } from '../ui/textUtils';
import {
  ClinicSquircleThumb,
  DetailHeroAvatar,
  DetailHeroTitle,
  DetailMetaRow,
  DetailSectionCard,
  InteractiveLinkRow,
  extractNameInitials,
  formatDoctorDisplayName,
  formatPhpPrice,
} from '../discovery/DetailUiParts';
import { useAppTheme } from '../../contexts/ThemeContext';
import {
  buildMailtoUrl,
  buildMapsDirectionsUrl,
  buildTelUrl,
} from '@shared/safe';
import {
  getDefaultPrivacyPolicyUrl,
  getDefaultTermsUrl,
  resolvePublicMediaUrl,
} from '../../services/config/appConfig';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { getShareFieldLabel } from '../../services/discovery/discoveryService';
import type {
  ClinicDetail,
  ClinicProvider,
  ConsentSelection,
} from '../../services/discovery/types';

const INITIAL_LIST_LIMIT = 6;

export function resolveClinicBookingState(clinic: ClinicDetail) {
  const isOffline = clinic.isClinicOnline === false;
  const isLocked = Boolean(clinic.isGated && !clinic.isUnlocked);
  const canBook = Boolean(
    !isLocked && !isOffline && clinic.supportsAppointments && !clinic.isOnlineBookingPaused,
  );
  const bookingStatusShort = isLocked
    ? 'Members Only'
    : isOffline
      ? 'Clinic Offline'
      : canBook
        ? 'Open Online'
        : clinic.isOnlineBookingPaused
          ? 'Paused'
          : 'Info Only';

  return { isLocked, isOffline, canBook, bookingStatusShort };
}

export function cleanClinicDescription(
  description: string | null | undefined,
  specialties?: string[] | null,
  operatingHours?: string | null,
): string {
  const raw = description?.trim();
  if (!raw) return '';
  const specialtySet = new Set(
    (specialties ?? [])
      .slice(0, 4)
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  );
  const normalizedHours = operatingHours?.trim().toLowerCase() ?? '';
  const parts = raw
    .split(/\s*[•·]\s*/)
    .map((part) => part.trim())
    .filter((part) => {
      if (!part) return false;
      const lower = part.toLowerCase();
      if (specialtySet.has(lower)) return false;
      if (normalizedHours && (/^hours\s*:/i.test(part) || lower === normalizedHours)) {
        return false;
      }
      return true;
    });
  return parts.join(' · ');
}

/**
 * Seamless ambient Clinic Hero with elevated logo mark and single-level summary strip.
 */
export function ClinicHeroCard({ clinic }: { clinic: ClinicDetail }) {
  const { spacing } = useAppTheme();
  const { isDesktop } = useBreakpoint();
  const { isLocked, isOffline, canBook } = resolveClinicBookingState(clinic);

  const coverBadgeLabel = clinic.isJoined
    ? 'Registered'
    : clinic.membershipStatus === 'pending'
      ? 'Pending Verification'
      : clinic.membershipStatus === 'rejected'
        ? 'Declined'
        : clinic.isPublic
          ? 'Open'
          : 'Private';

  const coverBadgeTone = clinic.isJoined
    ? ('success' as const)
    : clinic.membershipStatus === 'pending'
      ? ('warning' as const)
      : clinic.membershipStatus === 'rejected'
        ? ('danger' as const)
        : clinic.isPublic
          ? ('primary' as const)
          : ('neutral' as const);

  const bookingBadgeLabel = isLocked
    ? 'Members Only'
    : isOffline
      ? 'Currently Offline'
      : canBook
        ? 'Open Online'
        : clinic.supportsAppointments && clinic.isOnlineBookingPaused
          ? 'Booking Paused'
          : 'Directory Info';

  const bookingBadgeTone =
    isLocked || isOffline || clinic.isOnlineBookingPaused
      ? ('warning' as const)
      : canBook
        ? ('success' as const)
        : ('neutral' as const);

  const bookingBadgeIcon = !isLocked && isOffline ? ('cloudOff' as const) : undefined;

  const cleanedDescription = cleanClinicDescription(
    clinic.description,
    clinic.specialties,
    clinic.operatingHours,
  );

  return (
    <View style={{ gap: spacing.md }}>
      <DetailHeroAvatar
        name={clinic.name}
        avatarUrl={clinic.logoUrl}
        kind="clinic"
      />

      <DetailHeroTitle>{clinic.name}</DetailHeroTitle>

      <View style={[styles.wrapRow, { gap: spacing.xs }]}>
        <Badge
          label={bookingBadgeLabel}
          icon={bookingBadgeIcon}
          tone={bookingBadgeTone}
          size="sm"
        />
        {!isDesktop ? (
          <Badge label={coverBadgeLabel} tone={coverBadgeTone} size="sm" />
        ) : null}
        {clinic.isPhilHealthAccredited ? (
          <Badge label="PhilHealth YAKAP" tone="routine" size="sm" />
        ) : null}
        {(clinic.specialties ?? []).slice(0, 4).map((specialty) => (
          <Chip
            key={specialty}
            label={specialty}
            variant="soft"
            tone="neutral"
            size="xs"
          />
        ))}
      </View>

      {cleanedDescription ? (
        <ThemedText variant="body" color="textSecondary" style={styles.descText}>
          {cleanedDescription}
        </ThemedText>
      ) : null}
    </View>
  );
}

export function ClinicLocationHoursCard({ clinic }: { clinic: ClinicDetail }) {
  const { spacing, sizes } = useAppTheme();
  const hasAddress = Boolean(clinic.address?.trim());
  const hasHours = Boolean(clinic.operatingHours?.trim());
  const hasContact = Boolean(clinic.contactNumber || clinic.contactEmail);

  if (!hasAddress && !hasHours && !hasContact) {
    return null;
  }

  const sectionTitle =
    hasAddress && hasHours
      ? 'Location & Hours'
      : hasAddress && hasContact
        ? 'Location & Contact'
        : hasHours && hasContact
          ? 'Hours & Contact'
          : hasAddress
            ? 'Location'
            : hasHours
              ? 'Hours'
              : 'Contact';

  const handleOpenDirections = () => {
    if (!hasAddress) return;
    const url = buildMapsDirectionsUrl({ query: clinic.address, platform: Platform.OS });
    if (url) void Linking.openURL(url);
  };

  return (
    <DetailSectionCard title={sectionTitle} headerPlacement="outside">
      <View style={{ gap: spacing.md }}>
        {hasAddress ? (
          <>
            <View
              style={[
                styles.addressRow,
                { columnGap: spacing.md, rowGap: spacing.sm },
              ]}
            >
              <DetailMetaRow
                icon="building"
                iconSize={sizes.iconSm}
                iconColor="textMuted"
                text={clinic.address}
                variant="body"
                textColor="text"
                gap={spacing.md}
                style={styles.addressMetaCol}
              />
              <Button
                label="Directions"
                variant="outline"
                size="xs"
                shape="pill"
                icon="navigation"
                onPress={handleOpenDirections}
              />
            </View>
            {hasHours || hasContact ? <Divider /> : null}
          </>
        ) : null}

        {hasHours ? (
          <>
            <DetailMetaRow
              icon="clock"
              iconSize={sizes.iconSm}
              iconColor="textMuted"
              text={clinic.operatingHours!.trim()}
              variant="body"
              textColor="text"
              gap={spacing.md}
            />
            {hasContact ? <Divider /> : null}
          </>
        ) : null}

        {hasContact ? (
          <View style={[styles.wrapRow, { gap: spacing.sm }]}>
            {clinic.contactNumber ? (
              <Button
                label={clinic.contactNumber}
                variant="outline"
                size="sm"
                shape="pill"
                icon="phone"
                tooltip={`Call ${clinic.contactNumber}`}
                onPress={() => {
                  const url = buildTelUrl(clinic.contactNumber!);
                  if (url) void Linking.openURL(url);
                }}
              />
            ) : null}
            {clinic.contactEmail ? (
              <Button
                label={clinic.contactEmail}
                variant="outline"
                size="sm"
                shape="pill"
                icon="mail"
                tooltip={`Email ${clinic.contactEmail}`}
                onPress={() => {
                  const url = buildMailtoUrl(clinic.contactEmail!);
                  if (url) void Linking.openURL(url);
                }}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </DetailSectionCard>
  );
}

export function ClinicProvidersSection({
  clinic,
  onPressProvider,
}: {
  clinic: ClinicDetail;
  onPressProvider: (provider: ClinicProvider) => void;
}) {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const [expanded, setExpanded] = useState(false);

  const total = clinic.healthcareProviders.length;
  if (total === 0) return null;

  const hasOverflow = total > INITIAL_LIST_LIMIT;
  const visible = expanded
    ? clinic.healthcareProviders
    : clinic.healthcareProviders.slice(0, INITIAL_LIST_LIMIT);

  return (
    <DetailSectionCard
      title="Doctors"
      headerPlacement="outside"
      right={
        hasOverflow ? (
          <Button
            label={expanded ? 'Show fewer' : 'View all'}
            variant="ghost"
            size="xs"
            onPress={() => setExpanded((prev) => !prev)}
          />
        ) : undefined
      }
    >
      <View
        style={{
          gap: spacing.xs,
          marginHorizontal: -spacing.sm,
          marginVertical: -spacing.sm,
        }}
      >
        {visible.map((provider, idx) => {
          const doctorName = formatDoctorDisplayName(provider.name);
          const subtitleText = provider.specialty?.trim() || '';

          return (
            <React.Fragment key={provider.id}>
              {idx > 0 ? <Divider /> : null}
              <Pressable
                onPress={() => onPressProvider(provider)}
                accessibilityRole="button"
                accessibilityLabel={`View profile of ${doctorName}`}
                {...buildWebTooltipProps({
                  slot: 'row',
                  tooltipText: `View profile of ${doctorName}`,
                  triggerMode: 'auto',
                  truncate: true,
                })}
                style={(s) => {
                  const state = s as { pressed: boolean; hovered?: boolean; focused?: boolean };
                  return [
                    styles.providerRow,
                    {
                      backgroundColor: state.hovered ? colors.surfaceSubtle : colors.transparent,
                      borderRadius: radii.md,
                      paddingVertical: spacing.sm,
                      paddingHorizontal: spacing.sm,
                      gap: spacing.md,
                      opacity: state.pressed ? 0.78 : 1,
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
                {(() => {
                  const providerAvatarUri = resolvePublicMediaUrl(provider.avatarUrl);
                  return providerAvatarUri ? (
                    <Image
                      source={{ uri: providerAvatarUri }}
                      style={[
                        styles.providerAvatar,
                        {
                          borderRadius: radii.full,
                          backgroundColor: colors.surfaceSubtle,
                        },
                      ]}
                    />
                  ) : (
                    <View
                      style={[
                        styles.providerAvatar,
                        {
                          backgroundColor: colors.primaryLight,
                          borderRadius: radii.full,
                        },
                      ]}
                    >
                      <ThemedText variant="smallBold" color="primaryText">
                        {extractNameInitials(doctorName)}
                      </ThemedText>
                    </View>
                  );
                })()}

                <View style={styles.flexCol}>
                  <ThemedText variant="bodyBold" color="text" truncate tooltip={false}>
                    {doctorName}
                  </ThemedText>
                  {subtitleText ? (
                    <ThemedText variant="caption" color="textMuted" truncate tooltip={false}>
                      {subtitleText}
                    </ThemedText>
                  ) : null}
                </View>

                <AppIcon name="forward" size={sizes.iconSm} color="textMuted" />
              </Pressable>
            </React.Fragment>
          );
        })}
      </View>
    </DetailSectionCard>
  );
}

export function ClinicServicesSection({ clinic }: { clinic: ClinicDetail }) {
  const { spacing } = useAppTheme();
  const [expanded, setExpanded] = useState(false);

  const services = clinic.services ?? [];
  const total = services.length;
  if (total === 0) return null;

  const hasOverflow = total > INITIAL_LIST_LIMIT;
  const visible = expanded ? services : services.slice(0, INITIAL_LIST_LIMIT);

  return (
    <DetailSectionCard
      title="Services & Fees"
      headerPlacement="outside"
      right={
        hasOverflow ? (
          <Button
            label={expanded ? 'Show fewer' : 'View all'}
            variant="ghost"
            size="xs"
            onPress={() => setExpanded((prev) => !prev)}
          />
        ) : undefined
      }
    >
      <View style={{ gap: spacing.xs, marginVertical: -spacing.sm }}>
        {visible.map((service, idx) => (
          <React.Fragment key={service.id}>
            {idx > 0 ? <Divider /> : null}
            <View style={[styles.serviceRow, { paddingVertical: spacing.sm, gap: spacing.md }]}>
              <View style={styles.flexCol}>
                <ThemedText variant="bodyBold" color="text">
                  {service.name}
                </ThemedText>
                {service.description ? (
                  <ThemedText variant="caption" color="textSecondary" numberOfLines={2}>
                    {service.description}
                  </ThemedText>
                ) : null}
                {service.durationMinutes ? (
                  <ThemedText
                    variant="caption"
                    color="textMuted"
                    style={{ marginTop: spacing.xxs }}
                  >
                    {service.durationMinutes} mins
                  </ThemedText>
                ) : null}
              </View>

              <View style={styles.serviceActionCol}>
                <ThemedText
                  variant="bodyBold"
                  color={service.price && service.price > 0 ? 'primaryText' : 'textSecondary'}
                >
                  {formatPhpPrice(service.price)}
                </ThemedText>
              </View>
            </View>
          </React.Fragment>
        ))}
      </View>
    </DetailSectionCard>
  );
}

export function ClinicRequiredSharingSection({ clinic }: { clinic: ClinicDetail }) {
  const { spacing } = useAppTheme();
  if (!clinic.requiredShareFields || clinic.requiredShareFields.length === 0) return null;

  return (
    <DetailSectionCard
      title="Info Shared When Booking"
      subtitle="Shared with the clinic when you book a visit"
      headerPlacement="outside"
    >
      <View style={[styles.wrapRow, { gap: spacing.xs }]}>
        {clinic.requiredShareFields.map((field) => (
          <Badge
            key={field}
            label={getShareFieldLabel(field)}
            tone="neutral"
            icon="check"
            iconColor="successText"
            size="md"
          />
        ))}
      </View>
    </DetailSectionCard>
  );
}

export function ClinicOrganizationsSection({
  clinic,
  onPressOrganization,
}: {
  clinic: ClinicDetail;
  onPressOrganization: (organizationId: string) => void;
}) {
  const { spacing } = useAppTheme();
  const [expanded, setExpanded] = useState(false);

  const organizations = clinic.linkedOrganizations ?? [];
  const total = organizations.length;
  if (total === 0) return null;

  const hasOverflow = total > INITIAL_LIST_LIMIT;
  const visible = expanded ? organizations : organizations.slice(0, INITIAL_LIST_LIMIT);

  return (
    <DetailSectionCard
      title="Partner Organizations"
      headerPlacement="outside"
      right={
        hasOverflow ? (
          <Button
            label={expanded ? 'Show fewer' : 'View all'}
            variant="ghost"
            size="xs"
            onPress={() => setExpanded((prev) => !prev)}
          />
        ) : undefined
      }
    >
      <View
        style={{
          gap: spacing.xs,
          marginHorizontal: -spacing.sm,
          marginVertical: -spacing.sm,
        }}
      >
        {visible.map((org, idx) => (
          <React.Fragment key={org.id}>
            {idx > 0 ? <Divider /> : null}
            <InteractiveLinkRow
              leading={
                <ClinicSquircleThumb name={org.name} logoUrl={org.logoUrl} size={40} />
              }
              label={org.name}
              sublabel={org.description}
              onPress={() => onPressOrganization(org.id)}
              accessibilityLabel={`View organization ${org.name}`}
            />
          </React.Fragment>
        ))}
      </View>
    </DetailSectionCard>
  );
}

export function ClinicPoliciesSection({ clinic }: { clinic: ClinicDetail }) {
  const { colors, spacing } = useAppTheme();
  const hasPrivacy = Boolean(clinic.privacyPolicyUrl?.trim());
  const hasTerms = Boolean(clinic.termsAndConditionsUrl?.trim());

  if (!hasPrivacy && !hasTerms) return null;

  const defaultPrivacy = getDefaultPrivacyPolicyUrl();
  const defaultTerms = getDefaultTermsUrl();
  const isDefaultPolicy =
    Boolean(defaultPrivacy || defaultTerms) &&
    (!hasPrivacy || clinic.privacyPolicyUrl === defaultPrivacy) &&
    (!hasTerms || clinic.termsAndConditionsUrl === defaultTerms);

  const buildLinkStyle = (s: { pressed: boolean; focused?: boolean }) => [
    { opacity: s.pressed ? 0.72 : 1 },
    Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
        } as unknown as ViewStyle)
      : null,
    Platform.OS === 'web' && s.focused
      ? ({
          outlineColor: colors.focusRing,
          outlineWidth: 2,
          outlineOffset: 2,
          outlineStyle: 'solid',
        } as unknown as ViewStyle)
      : null,
  ];

  return (
    <View
      style={[
        styles.policyFooter,
        {
          gap: spacing.xs,
          paddingHorizontal: spacing.xxs,
          paddingTop: spacing.xs,
        },
      ]}
    >
      <ThemedText variant="caption" color="textMuted">
        {isDefaultPolicy ? 'Clinic EZ Standard Policies' : 'Clinic Policies'}
      </ThemedText>
      <View style={[styles.wrapRow, { gap: spacing.sm }]}>
        {hasPrivacy ? (
          <Pressable
            onPress={() => void Linking.openURL(clinic.privacyPolicyUrl)}
            accessibilityRole="link"
            accessibilityLabel="Privacy Policy"
            style={(s) => buildLinkStyle(s as { pressed: boolean; focused?: boolean })}
          >
            <ThemedText variant="captionBold" color="primaryText">
              Privacy Policy
            </ThemedText>
          </Pressable>
        ) : null}
        {hasPrivacy && hasTerms ? (
          <ThemedText variant="caption" color="textMuted">
            ·
          </ThemedText>
        ) : null}
        {hasTerms ? (
          <Pressable
            onPress={() => void Linking.openURL(clinic.termsAndConditionsUrl)}
            accessibilityRole="link"
            accessibilityLabel="Terms & Conditions"
            style={(s) => buildLinkStyle(s as { pressed: boolean; focused?: boolean })}
          >
            <ThemedText variant="captionBold" color="primaryText">
              Terms & Conditions
            </ThemedText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function ClinicAccessActionCard({
  clinic,
  isCancelling,
  onBookAppointment,
  onStartJoin,
  onCancelRequest,
  onEnterJoinCode,
}: {
  clinic: ClinicDetail;
  isCancelling: boolean;
  onBookAppointment: () => void;
  onStartJoin: () => void;
  onCancelRequest: () => void;
  onEnterJoinCode?: () => void;
}) {
  const { colors, spacing, radii } = useAppTheme();
  const { isLocked, isOffline, canBook } = resolveClinicBookingState(clinic);

  const statusTone = clinic.isJoined
    ? 'success'
    : clinic.membershipStatus === 'pending'
      ? 'warning'
      : clinic.membershipStatus === 'rejected'
        ? 'danger'
        : 'primary';

  const statusLabel = clinic.isJoined
    ? 'Registered'
    : clinic.membershipStatus === 'pending'
      ? 'Pending Verification'
      : clinic.membershipStatus === 'rejected'
        ? 'Declined'
        : clinic.isGated
          ? 'Members Only'
          : clinic.isPublic
            ? 'Open Clinic'
            : 'Private';

  const hasAddress = Boolean(clinic.address?.trim());
  const hasHours = Boolean(clinic.operatingHours?.trim());

  return (
    <Card padding="lg" elevation="md" style={{ borderRadius: radii.xl, gap: spacing.md }}>
      <View style={[styles.stickyCardHeader, { gap: spacing.sm }]}>
        <ThemedText variant="h3" style={styles.flexCol}>
          Book a Visit
        </ThemedText>
        {!isOffline ? (
          <Badge label={statusLabel} tone={statusTone} size="sm" />
        ) : null}
      </View>

      <ThemedText variant="body" color="textSecondary">
        {clinic.isJoined
          ? 'You are registered at this clinic.'
          : clinic.membershipStatus === 'pending'
            ? clinic.isGated
              ? 'Your join request was sent for clinic verification. You can request an appointment while staff verify your membership.'
              : 'Your registration request is awaiting clinic verification.'
            : clinic.membershipStatus === 'rejected'
              ? clinic.isGated
                ? 'Your previous join request was declined. Enter a valid join code or contact the clinic.'
                : 'Your previous registration request was declined. You can register again.'
              : clinic.isGated
                ? 'Enter the clinic join code or scan the reception QR to send your membership request and book.'
                : clinic.isPublic
                  ? 'No prior registration required — booking automatically sets up your clinic chart, or register ahead anytime.'
                  : 'Join a partner organization to book at this clinic.'}
      </ThemedText>

      {hasAddress || hasHours ? (
        <View
          style={{
            backgroundColor: colors.surfaceSubtle,
            borderRadius: radii.md,
            padding: spacing.md,
            gap: spacing.xs,
          }}
        >
          {hasAddress ? (
            <DetailMetaRow
              icon="building"
              iconSize={14}
              iconColor="textMuted"
              text={clinic.address}
              variant="caption"
              textColor="textSecondary"
              gap={spacing.xs}
            />
          ) : null}
          {hasHours ? (
            <DetailMetaRow
              icon="clock"
              iconSize={14}
              iconColor="textMuted"
              text={clinic.operatingHours!.trim()}
              variant="caption"
              textColor="textSecondary"
              gap={spacing.xs}
            />
          ) : null}
        </View>
      ) : null}

      {isLocked ? (
        <View style={{ gap: spacing.sm }}>
          <View
            style={[
              styles.lockedBanner,
              {
                backgroundColor: colors.primarySubtle,
                borderRadius: radii.md,
                padding: spacing.md,
                gap: spacing.xs,
              },
            ]}
          >
            <Badge
              label={clinic.membershipStatus === 'rejected' ? 'Declined' : 'Members Only'}
              tone={clinic.membershipStatus === 'rejected' ? 'danger' : 'warning'}
              size="sm"
            />
            <ThemedText variant="smallBold" color="primaryText">
              {clinic.membershipStatus === 'rejected' ? 'Membership Declined' : 'Members-Only Clinic'}
            </ThemedText>
            <ThemedText variant="caption" color="textSecondary">
              {clinic.membershipStatus === 'rejected'
                ? 'Your previous join request was declined. Enter a valid join code or scan the reception QR to submit a new request.'
                : 'Enter your clinic join code or scan the reception QR to submit a membership request and book.'}
            </ThemedText>
          </View>

          {onEnterJoinCode ? (
            <Button
              label="Register Now"
              variant="primary"
              size="lg"
              shape="pill"
              icon="userCheck"
              fullWidth
              onPress={onEnterJoinCode}
            />
          ) : null}
        </View>
      ) : (
        <View style={{ gap: spacing.sm }}>
          {clinic.isGated && clinic.membershipStatus === 'pending' ? (
            <View
              style={[
                styles.lockedBanner,
                {
                  backgroundColor: colors.warningBg,
                  borderRadius: radii.md,
                  padding: spacing.md,
                  gap: spacing.xs,
                },
              ]}
            >
              <Badge label="Pending Verification" tone="warning" size="sm" />
              <ThemedText variant="caption" color="textSecondary">
                Your join request was sent for staff verification. You can request an appointment while they review your membership.
              </ThemedText>
            </View>
          ) : null}

          {canBook ? (
            <Button
              label="Book Appointment"
              variant="primary"
              size="lg"
              shape="pill"
              fullWidth
              onPress={onBookAppointment}
            />
          ) : isOffline ? (
            <Button
              label="Clinic Offline"
              variant="outline"
              size="lg"
              shape="pill"
              fullWidth
              disabled
            />
          ) : clinic.supportsAppointments && clinic.isOnlineBookingPaused ? (
            <Button
              label="Booking Paused"
              variant="outline"
              size="lg"
              shape="pill"
              fullWidth
              disabled
            />
          ) : null}

          {!clinic.isGated && !clinic.isJoined && clinic.membershipStatus !== 'pending' ? (
            <Button
              label="Register"
              variant={canBook ? 'ghost' : 'outline'}
              size="md"
              shape="pill"
              fullWidth
              onPress={onStartJoin}
            />
          ) : clinic.membershipStatus === 'pending' ? (
            <Button
              label={isCancelling ? 'Cancelling...' : clinic.isGated ? 'Cancel join request' : 'Cancel registration'}
              variant="dangerGhost"
              size="md"
              shape="pill"
              fullWidth
              loading={isCancelling}
              onPress={onCancelRequest}
            />
          ) : null}
        </View>
      )}

      {canBook && !isLocked ? (
        <>
          <Divider />
          <ThemedText variant="caption" color="textMuted">
            Choose your doctor and time slot next.
          </ThemedText>
        </>
      ) : null}
    </Card>
  );
}

export function ClinicJoinConsentModal({
  visible,
  clinicName,
  privacyPolicyUrl,
  termsAndConditionsUrl,
  consent,
  canJoin,
  isJoining,
  onToggle,
  onClose,
  onConfirmJoin,
}: {
  visible: boolean;
  clinicName: string;
  privacyPolicyUrl?: string | null;
  termsAndConditionsUrl?: string | null;
  consent: ConsentSelection;
  canJoin: boolean;
  isJoining: boolean;
  onToggle: (field: keyof ConsentSelection) => void;
  onClose: () => void;
  onConfirmJoin: () => void;
}) {
  const { isCompact } = useBreakpoint();

  return (
    <ResponsiveModal
      visible={visible}
      onClose={onClose}
      title={`Register at ${clinicName}`}
      subtitle="Review and accept the required clinic consents to continue."
      disableDismiss={isJoining}
      footer={
        <ResponsiveModalActions
          secondary={
            <Button
              label="Cancel"
              variant="outline"
              size="md"
              shape="pill"
              fullWidth={isCompact}
              disabled={isJoining}
              onPress={onClose}
            />
          }
          primary={
            <Button
              label={isJoining ? 'Registering...' : 'Confirm registration'}
              variant="primary"
              size="md"
              shape="pill"
              fullWidth={isCompact}
              loading={isJoining}
              disabled={!canJoin || isJoining}
              onPress={onConfirmJoin}
            />
          }
        />
      }
    >
      <ConsentToggleRow
        label="I accept the clinic privacy policy"
        value={consent.acceptedPrivacyPolicy}
        policyUrl={privacyPolicyUrl}
        policyLinkLabel="Read Privacy Policy"
        onPress={() => onToggle('acceptedPrivacyPolicy')}
      />
      <ConsentToggleRow
        label="I accept the terms and conditions"
        value={consent.acceptedTermsAndConditions}
        policyUrl={termsAndConditionsUrl}
        policyLinkLabel="Read Terms & Conditions"
        onPress={() => onToggle('acceptedTermsAndConditions')}
      />
      <ConsentToggleRow
        label="I agree to share my required information"
        value={consent.acceptedDataSharing}
        onPress={() => onToggle('acceptedDataSharing')}
      />
    </ResponsiveModal>
  );
}

const styles = StyleSheet.create({
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  descText: {
    lineHeight: 22,
  },
  addressRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  addressMetaCol: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 220,
    minWidth: 0,
  },
  flexCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  providerAvatar: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  serviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  serviceActionCol: {
    alignItems: 'flex-end',
    flexShrink: 0,
  },
  stickyCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  lockedBanner: {
    gap: 4,
  },
  policyFooter: {
    width: '100%',
  },
});
