import React, { useState } from 'react';
import {
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import ThemedText from '../ui/ThemedText';
import Card from '../ui/Card';
import Badge, { type BadgeTone } from '../ui/Badge';
import Button from '../ui/Button';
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
} from '../discovery/DetailUiParts';
import { useAppTheme } from '../../contexts/ThemeContext';
import {
  getDefaultPrivacyPolicyUrl,
  getDefaultTermsUrl,
} from '../../services/config/appConfig';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { getShareFieldLabel } from '../../services/discovery/discoveryService';
import type {
  ConsentSelection,
  OrganizationDetail,
  OrganizationRole,
} from '../../services/discovery/types';

const INITIAL_LIST_LIMIT = 6;

export function resolveOrganizationAccessState(organization: OrganizationDetail): {
  statusLabel: string;
  statusTone: BadgeTone;
  accessLabel: string;
  accessTone: BadgeTone;
} {
  const statusLabel = organization.isJoined
    ? 'Joined'
    : organization.membershipStatus === 'pending'
      ? 'Pending Approval'
      : organization.membershipStatus === 'rejected'
        ? 'Declined'
        : organization.isPublic
          ? 'Open Membership'
          : 'Invite Only';

  const statusTone: BadgeTone = organization.isJoined
    ? 'success'
    : organization.membershipStatus === 'pending'
      ? 'warning'
      : organization.membershipStatus === 'rejected'
        ? 'danger'
        : organization.isPublic
          ? 'primary'
          : 'warning';

  const accessLabel = organization.isPublic ? 'Public' : 'Invite Only';
  const accessTone: BadgeTone = organization.isPublic ? 'primary' : 'warning';

  return { statusLabel, statusTone, accessLabel, accessTone };
}

export function isOrganizationCurrentlyOffline(organization: OrganizationDetail): boolean {
  if (organization.isOnline === false) return true;
  const linkedClinics = organization.linkedClinics ?? [];
  return (
    linkedClinics.length > 0 &&
    linkedClinics.every((clinic) => clinic.isClinicOnline === false)
  );
}

/**
 * Seamless ambient Organization Hero with Apple-squircle concentric logo mark and fluid title.
 */
export function OrganizationHeroCard({ organization }: { organization: OrganizationDetail }) {
  const { spacing } = useAppTheme();
  const { isDesktop } = useBreakpoint();
  const { statusLabel, statusTone, accessLabel, accessTone } =
    resolveOrganizationAccessState(organization);
  const isOffline = isOrganizationCurrentlyOffline(organization);

  const showMobileMembershipBadge =
    !isDesktop &&
    (organization.isJoined ||
      organization.membershipStatus === 'pending' ||
      organization.membershipStatus === 'rejected');

  return (
    <View style={{ gap: spacing.md }}>
      <DetailHeroAvatar
        name={organization.name}
        avatarUrl={organization.logoUrl}
        kind="clinic"
      />

      <DetailHeroTitle>{organization.name}</DetailHeroTitle>

      <View style={[styles.wrapRow, { gap: spacing.xs }]}>
        {isOffline ? (
          <Badge label="Currently Offline" icon="cloudOff" tone="warning" size="sm" />
        ) : null}
        <Badge label={accessLabel} tone={accessTone} size="sm" />
        {showMobileMembershipBadge ? (
          <Badge label={statusLabel} tone={statusTone} size="sm" />
        ) : null}
      </View>

      {organization.addressHint?.trim() ? (
        <DetailMetaRow
          icon="building"
          iconSize={14}
          iconColor="textMuted"
          text={organization.addressHint.trim()}
          variant="caption"
          textColor="textSecondary"
          gap={spacing.xs}
        />
      ) : null}

      {organization.description?.trim() ? (
        <ThemedText variant="body" color="textSecondary" style={styles.descText}>
          {organization.description.trim()}
        </ThemedText>
      ) : null}
    </View>
  );
}

export function OrganizationPartneredClinicsSection({
  organization,
  onPressClinic,
}: {
  organization: OrganizationDetail;
  onPressClinic: (clinicId: string) => void;
}) {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const [expanded, setExpanded] = useState(false);

  const clinics = organization.linkedClinics ?? [];
  const total = clinics.length;
  if (total === 0) return null;

  const hasOverflow = total > INITIAL_LIST_LIMIT;
  const visible = expanded ? clinics : clinics.slice(0, INITIAL_LIST_LIMIT);

  return (
    <DetailSectionCard
      title="Partnered Clinics"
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
        {visible.map((clinic, idx) => {
          const subtitleText =
            clinic.address?.trim() || clinic.description?.trim() || '';

          return (
            <React.Fragment key={clinic.id}>
              {idx > 0 ? <Divider /> : null}
              <Pressable
                onPress={() => onPressClinic(clinic.id)}
                accessibilityRole="button"
                accessibilityLabel={`View clinic ${clinic.name}`}
                {...buildWebTooltipProps({
                  slot: 'row',
                  tooltipText: `View clinic ${clinic.name}`,
                  triggerMode: 'auto',
                  truncate: true,
                })}
                style={(s) => {
                  const state = s as { pressed: boolean; hovered?: boolean; focused?: boolean };
                  return [
                    styles.clinicRow,
                    {
                      backgroundColor: state.hovered
                        ? colors.surfaceSubtle
                        : colors.transparent,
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
                <ClinicSquircleThumb
                  name={clinic.name}
                  logoUrl={clinic.logoUrl}
                  size={40}
                />

                <View style={styles.flexCol}>
                  <ThemedText variant="bodyMedium" color="text" truncate tooltip={false}>
                    {clinic.name}
                  </ThemedText>
                  {subtitleText ? (
                    <ThemedText variant="caption" color="textMuted" truncate tooltip={false}>
                      {subtitleText}
                    </ThemedText>
                  ) : null}
                </View>

                {!clinic.supportsAppointments || clinic.isOnlineBookingPaused ? (
                  <Badge label="Booking Paused" tone="warning" size="sm" />
                ) : null}

                <AppIcon name="forward" size={sizes.iconSm} color="textMuted" />
              </Pressable>
            </React.Fragment>
          );
        })}
      </View>
    </DetailSectionCard>
  );
}

export function OrganizationRequiredSharingSection({
  organization,
}: {
  organization: OrganizationDetail;
}) {
  const { colors, sizes, spacing } = useAppTheme();
  if (!organization.requiredShareFields || organization.requiredShareFields.length === 0) {
    return null;
  }

  return (
    <View
      testID="org-shared-profile-info-section"
      style={{
        borderTopWidth: sizes.borderWidth,
        borderTopColor: colors.borderLight,
        paddingTop: spacing.lg,
        marginTop: spacing.xs,
        gap: spacing.sm,
      }}
    >
      <View style={{ gap: spacing.xxs }}>
        <ThemedText variant="h3" color="text">
          Shared Profile Info
        </ThemedText>
        <ThemedText variant="caption" color="textMuted">
          Shared with this organization when you join
        </ThemedText>
      </View>

      <View style={[styles.wrapRow, { gap: spacing.xs }]}>
        {organization.requiredShareFields.map((field) => (
          <Badge
            key={field}
            label={getShareFieldLabel(field)}
            tone="neutral"
            icon="check"
            iconColor="successText"
            size="sm"
          />
        ))}
      </View>
    </View>
  );
}

export function OrganizationPoliciesSection({
  organization,
}: {
  organization: OrganizationDetail;
}) {
  const { colors, spacing } = useAppTheme();
  const privacyUrl = organization.privacyPolicyUrl?.trim() ?? '';
  const termsUrl = organization.termsAndConditionsUrl?.trim() ?? '';
  const hasPrivacy = Boolean(privacyUrl);
  const hasTerms = Boolean(termsUrl);

  if (!hasPrivacy && !hasTerms) return null;

  const defaultPrivacy = getDefaultPrivacyPolicyUrl();
  const defaultTerms = getDefaultTermsUrl();
  const isDefaultPolicy =
    Boolean(defaultPrivacy || defaultTerms) &&
    (!hasPrivacy || privacyUrl === defaultPrivacy) &&
    (!hasTerms || termsUrl === defaultTerms);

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
        {isDefaultPolicy ? 'Clinic EZ Standard Policies' : 'Organization Policies'}
      </ThemedText>
      <View style={[styles.wrapRow, { gap: spacing.sm }]}>
        {hasPrivacy ? (
          <Pressable
            onPress={() => void Linking.openURL(privacyUrl)}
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
            onPress={() => void Linking.openURL(termsUrl)}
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

export function OrganizationMembershipActionCard({
  organization,
  isCancelling,
  onStartJoin,
  onCancelRequest,
  onBrowseClinics,
}: {
  organization: OrganizationDetail;
  isCancelling: boolean;
  onStartJoin: () => void;
  onCancelRequest: () => void;
  onBrowseClinics: () => void;
}) {
  const { colors, spacing, radii } = useAppTheme();
  const { statusLabel, statusTone } = resolveOrganizationAccessState(organization);

  const memberCount = organization.activeMemberCount ?? 0;
  const partneredCount =
    organization.linkedClinics.length > 0
      ? organization.linkedClinics.length
      : organization.partneredClinicIds.length;
  const accessSummary =
    organization.addressHint?.trim() ||
    (organization.isPublic ? 'Open to public enrollment' : 'Invite code required');

  return (
    <Card padding="lg" elevation="md" style={{ borderRadius: radii.xl, gap: spacing.md }}>
      <View style={[styles.stickyCardHeader, { gap: spacing.sm }]}>
        <ThemedText variant="h3" style={styles.flexCol}>
          Membership
        </ThemedText>
        <Badge label={statusLabel} tone={statusTone} size="sm" />
      </View>

      <ThemedText variant="body" color="textSecondary">
        {organization.isJoined
          ? `Enrolled as ${organization.membershipRoleName ?? 'member'}.`
          : organization.membershipStatus === 'pending'
            ? `Your request to join as ${organization.membershipRoleName ?? 'member'} is awaiting approval.`
            : organization.membershipStatus === 'rejected'
              ? 'Your previous join request was declined. You can submit a new request.'
              : 'Join to unlock partnered clinics and member services.'}
      </ThemedText>

      <View
        style={{
          backgroundColor: colors.surfaceSubtle,
          borderRadius: radii.md,
          padding: spacing.md,
          gap: spacing.xs,
        }}
      >
        {memberCount > 0 ? (
          <DetailMetaRow
            icon="users"
            iconSize={14}
            iconColor="primaryText"
            text={`${memberCount.toLocaleString()} active members`}
            variant="captionBold"
            textColor="primaryText"
            gap={spacing.xs}
          />
        ) : null}
        <DetailMetaRow
          icon="building"
          iconSize={14}
          iconColor="textMuted"
          text={accessSummary}
          variant="caption"
          textColor="textSecondary"
          gap={spacing.xs}
        />
        {partneredCount > 0 ? (
          <DetailMetaRow
            icon="hospital"
            iconSize={14}
            iconColor="textMuted"
            text={`${partneredCount} ${partneredCount === 1 ? 'partnered clinic' : 'partnered clinics'}`}
            variant="caption"
            textColor="textSecondary"
            gap={spacing.xs}
          />
        ) : null}
      </View>

      <View style={{ gap: spacing.sm }}>
        {!organization.isJoined && organization.membershipStatus !== 'pending' ? (
          <>
            <Button
              label="Join Organization"
              variant="primary"
              size="lg"
              shape="pill"
              fullWidth
              onPress={onStartJoin}
            />
            {partneredCount > 0 ? (
              <Button
                label="View Partnered Clinics"
                variant="outline"
                size="md"
                shape="pill"
                fullWidth
                onPress={onBrowseClinics}
              />
            ) : null}
          </>
        ) : organization.membershipStatus === 'pending' ? (
          <>
            <Button
              label="Pending Approval"
              variant="outline"
              size="lg"
              shape="pill"
              fullWidth
              disabled
            />
            <Button
              label={isCancelling ? 'Cancelling...' : 'Cancel join request'}
              variant="dangerGhost"
              size="md"
              shape="pill"
              fullWidth
              loading={isCancelling}
              onPress={onCancelRequest}
            />
          </>
        ) : partneredCount > 0 ? (
          <Button
            label="Browse Partnered Clinics"
            variant="primary"
            size="lg"
            shape="pill"
            fullWidth
            onPress={onBrowseClinics}
          />
        ) : null}
      </View>

      <Divider />

      <ThemedText variant="caption" color="textMuted">
        Partner clinics unlock automatically once your membership is active.
      </ThemedText>
    </Card>
  );
}

export function OrganizationJoinModal({
  visible,
  organizationName,
  privacyPolicyUrl,
  termsAndConditionsUrl,
  roles,
  isPublic,
  selectedRoleId,
  inviteCode,
  consent,
  canJoin,
  isJoining,
  onSelectRole,
  onChangeInviteCode,
  onToggleConsent,
  onClose,
  onConfirmJoin,
}: {
  visible: boolean;
  organizationName: string;
  privacyPolicyUrl?: string | null;
  termsAndConditionsUrl?: string | null;
  roles: OrganizationRole[];
  isPublic: boolean;
  selectedRoleId: string;
  inviteCode: string;
  consent: ConsentSelection;
  canJoin: boolean;
  isJoining: boolean;
  onSelectRole: (roleId: string) => void;
  onChangeInviteCode: (value: string) => void;
  onToggleConsent: (field: keyof ConsentSelection) => void;
  onClose: () => void;
  onConfirmJoin: () => void;
}) {
  const { colors, spacing, radii, sizes, typography } = useAppTheme();
  const { isCompact } = useBreakpoint();
  const isWeb = Platform.OS === 'web';

  return (
    <ResponsiveModal
      visible={visible}
      onClose={onClose}
      title={`Join ${organizationName}`}
      subtitle="Select a role and provide required consent to continue."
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
              label={isJoining ? 'Joining...' : 'Confirm join'}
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
      {roles.map((role) => {
        const roleId = role.id || role.name;
        const isSelected = Boolean(roleId) && selectedRoleId === roleId;
        const hasDescription = Boolean(role.description?.trim());
        return (
          <Pressable
            key={roleId}
            onPress={() => onSelectRole(roleId)}
            accessibilityRole="radio"
            accessibilityState={{ selected: isSelected }}
            style={(s) => {
              const state = s as { pressed: boolean; hovered?: boolean; focused?: boolean };
              const pressed = state.pressed;
              const hovered = Boolean(state.hovered);
              return [
                styles.roleCard,
                {
                  alignItems: hasDescription ? 'flex-start' : 'center',
                  borderColor: isSelected
                    ? colors.primary
                    : pressed
                      ? colors.primary
                      : hovered
                        ? colors.borderDark
                        : colors.border,
                  backgroundColor: isSelected
                    ? hovered || pressed
                      ? colors.primaryLight
                      : colors.primarySubtle
                    : pressed
                      ? colors.surfaceHighlight
                      : hovered
                        ? colors.surfaceSubtle
                        : colors.surface,
                  borderRadius: radii.md,
                  borderWidth: isSelected ? 1.5 : sizes.borderWidth,
                  paddingHorizontal: spacing.md,
                  paddingVertical: spacing.sm + spacing.xxs,
                  gap: spacing.sm,
                  transform: pressed ? [{ scale: 0.992 }] : undefined,
                },
                isWeb
                  ? ({
                      cursor: 'pointer',
                      outlineStyle: 'none',
                      transition: 'background-color 120ms ease, border-color 120ms ease, box-shadow 120ms ease, transform 100ms ease',
                    } as unknown as ViewStyle)
                  : null,
                isWeb && state.focused && !pressed
                  ? ({
                      boxShadow: `0 0 0 3px ${colors.primaryLight}`,
                    } as unknown as ViewStyle)
                  : null,
              ];
            }}
          >
            <View
              style={[
                styles.radioOuter,
                {
                  marginTop: hasDescription ? 2 : 0,
                  borderColor: isSelected ? colors.primary : colors.borderDark,
                  borderRadius: radii.full,
                  borderWidth: sizes.borderWidth,
                  backgroundColor: colors.card,
                },
              ]}
            >
              {isSelected ? (
                <View
                  style={[
                    styles.radioInner,
                    {
                      backgroundColor: colors.primary,
                      borderRadius: radii.full,
                    },
                  ]}
                />
              ) : null}
            </View>
            <View style={styles.flexCol}>
              <ThemedText variant="smallBold" color={isSelected ? 'primaryText' : 'text'}>
                {role.name}
              </ThemedText>
              {hasDescription ? (
                <ThemedText variant="caption" color="textSecondary">
                  {role.description}
                </ThemedText>
              ) : null}
            </View>
          </Pressable>
        );
      })}

      {!isPublic ? (
        <View style={{ gap: spacing.xs }}>
          <ThemedText variant="smallBold" color="text">
            Invite code
          </ThemedText>
          <TextInput
            value={inviteCode}
            onChangeText={onChangeInviteCode}
            placeholder="Enter invite code"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="characters"
            style={[
              typography.body,
              {
                borderColor: colors.border,
                color: colors.text,
                backgroundColor: colors.surface,
                borderRadius: radii.md,
                borderWidth: sizes.borderWidth,
                paddingHorizontal: spacing.md,
                minHeight: sizes.controlMd,
              },
            ]}
          />
        </View>
      ) : null}

      <ConsentToggleRow
        label="I accept the privacy policy"
        value={consent.acceptedPrivacyPolicy}
        policyUrl={privacyPolicyUrl}
        policyLinkLabel="Read Privacy Policy"
        onPress={() => onToggleConsent('acceptedPrivacyPolicy')}
      />
      <ConsentToggleRow
        label="I accept the terms and conditions"
        value={consent.acceptedTermsAndConditions}
        policyUrl={termsAndConditionsUrl}
        policyLinkLabel="Read Terms & Conditions"
        onPress={() => onToggleConsent('acceptedTermsAndConditions')}
      />
      <ConsentToggleRow
        label="I agree to share my required information"
        value={consent.acceptedDataSharing}
        onPress={() => onToggleConsent('acceptedDataSharing')}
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
  flexCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  clinicRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  stickyCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  policyFooter: {
    width: '100%',
  },
  roleCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  radioOuter: {
    width: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    flexShrink: 0,
  },
  radioInner: {
    width: 10,
    height: 10,
  },
});
