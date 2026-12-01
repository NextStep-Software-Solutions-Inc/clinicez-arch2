import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import ThemedText from '../ui/ThemedText';
import Badge, { type BadgeVariant } from '../ui/Badge';
import Button from '../ui/Button';
import Icon, { type IconName } from '../ui/Icon';
import { Card, CardContent } from '../ui/Card';
import { Skeleton } from '../ui/Skeleton';
import { theme } from '../../constants/theme';
import { useAuthenticatedAvatarUri } from '../../utils/avatarUri';
import { initialsOf } from './types';

export interface ProfileHeroVerificationBadge {
  label: string;
  variant: 'success' | 'warning' | 'info' | 'neutral' | 'error';
}

export interface ProfileHeroCardProps {
  displayName: string;
  roleArchetype: string;
  permissionProfileLabel?: string | null;
  specialty?: string | null;
  facilityName?: string | null;
  planTier?: string | null;
  accountEmail?: string | null;
  offline: boolean;
  isPhysician: boolean;
  showSkeletons?: boolean;
  clinicLoading?: boolean;
  avatarUrl?: string | null;
  assignedRoomNames?: string[] | null;
  verificationBadge?: ProfileHeroVerificationBadge | null;
  uploadingAvatar?: boolean;
  onUploadAvatar?: () => void;
  onRemoveAvatar?: () => void;
}

const AVATAR_SIZE = 60;

function mapVerificationBadgeVariant(
  variant: ProfileHeroVerificationBadge['variant'],
): BadgeVariant {
  return variant === 'error' ? 'emergency' : variant;
}

function getVerificationBadgeIcon(
  variant: ProfileHeroVerificationBadge['variant'],
): IconName {
  switch (variant) {
    case 'success':
      return 'shieldCheck';
    case 'warning':
      return 'clock';
    case 'error':
      return 'alertCircle';
    case 'info':
      return 'info';
    case 'neutral':
    default:
      return 'shield';
  }
}

export default function ProfileHeroCard({
  displayName,
  roleArchetype,
  permissionProfileLabel,
  specialty,
  facilityName,
  planTier,
  accountEmail,
  offline,
  isPhysician,
  showSkeletons = false,
  clinicLoading = false,
  avatarUrl,
  assignedRoomNames,
  verificationBadge,
  uploadingAvatar = false,
  onUploadAvatar,
  onRemoveAvatar,
}: ProfileHeroCardProps) {
  const { width } = useWindowDimensions();
  const isCompact = width < 480;

  const cleanName = displayName.trim();
  const cleanRole = roleArchetype.trim();
  const cleanProfile = (permissionProfileLabel ?? '').trim();
  const cleanFacility = (facilityName ?? '').trim();
  const cleanEmail = (accountEmail ?? '').trim();
  const cleanRooms = (assignedRoomNames ?? []).map((room) => room.trim()).filter(Boolean);

  const resolvedAvatarUri = useAuthenticatedAvatarUri(avatarUrl);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [resolvedAvatarUri]);

  const hasSavedAvatar = Boolean(avatarUrl?.trim());
  const showAvatarImage = Boolean(resolvedAvatarUri && !imgError);

  const isOverlappingRole =
    Boolean(cleanRole && cleanProfile) &&
    (cleanRole.toLowerCase() === cleanProfile.toLowerCase() ||
      cleanProfile.toLowerCase().includes(cleanRole.toLowerCase()) ||
      cleanRole.toLowerCase().includes(cleanProfile.toLowerCase()));

  const primaryRoleLabel = isOverlappingRole
    ? cleanProfile.length >= cleanRole.length
      ? cleanProfile
      : cleanRole
    : cleanRole || cleanProfile;

  const distinctPermissionProfile =
    !isOverlappingRole && cleanRole && cleanProfile ? cleanProfile : null;

  const avatarDisabled = offline || uploadingAvatar;

  const avatarVisual = (
    <View style={styles.avatarContainer}>
      <View style={styles.avatarCircle}>
        {showAvatarImage ? (
          <Image
            source={{ uri: resolvedAvatarUri! }}
            style={styles.avatarImage}
            resizeMode="cover"
            onError={() => setImgError(true)}
            accessibilityIgnoresInvertColors
          />
        ) : (
          <ThemedText variant="title" color={theme.colors.onPrimary}>
            {initialsOf(cleanName)}
          </ThemedText>
        )}

        {uploadingAvatar ? (
          <View style={styles.avatarLoadingOverlay}>
            <ActivityIndicator size="small" color={theme.colors.onPrimary} />
          </View>
        ) : null}
      </View>

      {onUploadAvatar ? (
        <View
          style={[
            styles.cameraBadge,
            avatarDisabled && styles.cameraBadgeDisabled,
          ]}
          pointerEvents="none"
        >
          <Icon name="camera" size={theme.fontSizes.xs} color={theme.colors.primary} />
        </View>
      ) : null}
    </View>
  );

  return (
    <Card style={isCompact ? styles.compactCard : undefined}>
      <CardContent style={styles.heroCard}>
        <View style={[styles.heroRow, isCompact && styles.heroRowCompact]}>
          {showSkeletons || !cleanName ? (
            <Skeleton
              width={AVATAR_SIZE}
              height={AVATAR_SIZE}
              radius={theme.radii.full}
            />
          ) : onUploadAvatar ? (
            <Pressable
              onPress={onUploadAvatar}
              disabled={avatarDisabled}
              accessibilityRole="button"
              accessibilityLabel={hasSavedAvatar ? 'Change profile photo' : 'Add profile photo'}
              testID="profile-hero-avatar-button"
              style={(state: any) => [
                styles.avatarPressable,
                state?.hovered && !avatarDisabled && styles.avatarHovered,
                avatarDisabled && styles.avatarPressableDisabled,
                state?.pressed && !avatarDisabled && styles.avatarPressed,
              ]}
              {...(Platform.OS === 'web'
                ? ({ title: hasSavedAvatar ? 'Change profile photo' : 'Add profile photo' } as any)
                : {})}
            >
              {avatarVisual}
            </Pressable>
          ) : (
            avatarVisual
          )}

          <View style={[styles.heroDetails, isCompact && styles.heroDetailsCompact]}>
            {showSkeletons ? (
              <View style={styles.heroNameRow}>
                <Skeleton width={180} height={20} />
                <Skeleton width={88} height={20} radius={theme.radii.full} />
              </View>
            ) : (
              <View style={styles.heroNameRow}>
                {cleanName ? (
                  <ThemedText variant="title" style={styles.heroNameText}>
                    {cleanName}
                  </ThemedText>
                ) : (
                  <Skeleton width={160} height={20} />
                )}
                {primaryRoleLabel ? (
                  <Badge
                    label={primaryRoleLabel}
                    variant={isPhysician ? 'primary' : 'purple'}
                    size="sm"
                    icon={isPhysician ? 'stethoscope' : 'shield'}
                  />
                ) : null}
                {distinctPermissionProfile ? (
                  <Badge
                    label={distinctPermissionProfile}
                    variant="neutral"
                    size="sm"
                    icon="shieldCheck"
                  />
                ) : null}
                {specialty?.trim() ? (
                  <Badge label={specialty.trim()} variant="outline" size="sm" />
                ) : null}
                {verificationBadge?.label?.trim() ? (
                  <Badge
                    label={verificationBadge.label.trim()}
                    variant={mapVerificationBadgeVariant(verificationBadge.variant)}
                    size="sm"
                    icon={getVerificationBadgeIcon(verificationBadge.variant)}
                  />
                ) : null}
                {cleanRooms.length > 0 ? (
                  <Badge
                    label={cleanRooms.join(', ')}
                    variant="neutral"
                    size="sm"
                    icon="clinic"
                  />
                ) : null}
              </View>
            )}

            <View style={styles.heroMetaRow}>
              {clinicLoading || (showSkeletons && !cleanFacility) ? (
                <Skeleton width={120} height={14} />
              ) : cleanFacility ? (
                <View style={styles.metaInline}>
                  <Icon name="clinic" size={theme.fontSizes.xs} color={theme.colors.textMuted} />
                  <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.metaText}>
                    {cleanFacility}
                    {planTier
                      ? ` (${planTier.charAt(0).toUpperCase()}${planTier.slice(1).toLowerCase()} Plan)`
                      : ''}
                  </ThemedText>
                </View>
              ) : null}

              {cleanEmail ? (
                <View style={styles.metaInline}>
                  <Icon name="mail" size={theme.fontSizes.xs} color={theme.colors.textMuted} />
                  <ThemedText
                    variant="caption"
                    color={theme.colors.textMuted}
                    style={styles.metaText}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                  >
                    {cleanEmail}
                  </ThemedText>
                </View>
              ) : showSkeletons ? (
                <Skeleton width={160} height={14} />
              ) : null}
            </View>

            {!showSkeletons && hasSavedAvatar && onRemoveAvatar ? (
              <View style={styles.photoActionRow}>
                <Button
                  title="Remove photo"
                  variant="dangerGhost"
                  size="xs"
                  icon="trash"
                  onPress={onRemoveAvatar}
                  disabled={avatarDisabled}
                  style={styles.photoActionBtn}
                  testID="profile-hero-remove-photo-button"
                />
              </View>
            ) : null}
          </View>

          {!showSkeletons && offline ? (
            <View style={styles.connectionColumn}>
              <Badge
                label="Offline"
                variant="warning"
                size="sm"
                icon="alert"
              />
            </View>
          ) : null}
        </View>
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  compactCard: {
    padding: theme.spacing.md,
  },
  heroCard: {
    paddingVertical: theme.spacing.xs,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  heroRowCompact: {
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
  },
  avatarPressable: {
    flexShrink: 0,
    borderRadius: theme.radii.full,
    ...Platform.select({
      web: {
        cursor: 'pointer',
      } as any,
    }),
  },
  avatarPressableDisabled: {
    opacity: 0.7,
    ...Platform.select({
      web: {
        cursor: 'not-allowed',
      } as any,
    }),
  },
  avatarHovered: {
    opacity: 0.92,
  },
  avatarPressed: {
    opacity: 0.85,
  },
  avatarContainer: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    position: 'relative',
    flexShrink: 0,
  },
  avatarCircle: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: theme.radii.full,
  },
  avatarLoadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: theme.colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 24,
    height: 24,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadows.sm,
  },
  cameraBadgeDisabled: {
    opacity: 0.6,
  },
  heroDetails: {
    flex: 1,
    minWidth: 200,
    gap: theme.spacing.xs,
  },
  heroDetailsCompact: {
    minWidth: 0,
  },
  heroNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  heroNameText: {
    flexShrink: 1,
  },
  heroMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  metaInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
  },
  metaText: {
    flexShrink: 1,
  },
  photoActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  photoActionBtn: {
    paddingHorizontal: theme.spacing.sm,
  },
  connectionColumn: {
    flexShrink: 0,
    alignItems: 'flex-end',
  },
});
