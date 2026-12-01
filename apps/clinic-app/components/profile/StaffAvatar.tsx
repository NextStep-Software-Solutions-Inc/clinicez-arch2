import React, { useEffect, useState, useSyncExternalStore } from 'react';
import {
  Image,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import ThemedText from '../ui/ThemedText';
import {
  getActiveThemeSnapshot,
  subscribeActiveTheme,
  theme,
} from '../../constants/theme';
import { useAuthenticatedAvatarUri } from '../../utils/avatarUri';
import { initialsOf } from './types';

export type StaffAvatarTone = 'primary' | 'subtle' | 'neutral';

export interface StaffAvatarProps {
  name: string;
  avatarUrl?: string | null;
  size?: number;
  tone?: StaffAvatarTone;
  style?: StyleProp<ViewStyle>;
  textColor?: string;
  testID?: string;
}

export interface StaffAvatarLookupEntry {
  id?: string;
  firstName?: string;
  lastName?: string;
  title?: string;
  name?: string;
  avatarUrl?: string | null;
}

const EXTRA_STAFF_PREFIX_RE =
  /^(?:dr\.?|dra\.?|doc\.?|prof\.?|nurse|admin|pharmd|atty\.?|engr\.?|mr\.?|ms\.?|mrs\.?)\s+/i;

const HONORIFIC_WORDS = new Set([
  'dr',
  'dra',
  'doc',
  'prof',
  'nurse',
  'admin',
  'pharmd',
  'atty',
  'engr',
  'mr',
  'ms',
  'mrs',
  'md',
  'rn',
]);

function resolveStaffInitials(name: string): string {
  let cleaned = (name ?? '').trim();
  while (EXTRA_STAFF_PREFIX_RE.test(cleaned)) {
    const next = cleaned.replace(EXTRA_STAFF_PREFIX_RE, '').trim();
    if (!next || next === cleaned) break;
    cleaned = next;
  }
  return initialsOf(cleaned || name);
}

function normalizeStaffDisplayName(value?: string | null): string {
  if (!value) return '';
  const tokens = value
    .replace(/[.,]/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const stripped = tokens.filter((t) => !HONORIFIC_WORDS.has(t));
  return (stripped.length > 0 ? stripped : tokens).join(' ');
}

function buildEntryNameCandidates(entry: StaffAvatarLookupEntry): string[] {
  const candidates: string[] = [];
  const fullWithTitle = [entry.title, entry.firstName, entry.lastName]
    .filter(Boolean)
    .join(' ')
    .trim();
  const firstLast = [entry.firstName, entry.lastName].filter(Boolean).join(' ').trim();
  const lastFirst = [entry.lastName, entry.firstName].filter(Boolean).join(' ').trim();
  const rawName = (entry.name ?? '').trim();

  if (fullWithTitle) candidates.push(fullWithTitle);
  if (firstLast && firstLast !== fullWithTitle) candidates.push(firstLast);
  if (lastFirst && lastFirst !== firstLast) candidates.push(lastFirst);
  if (rawName && !candidates.includes(rawName)) candidates.push(rawName);
  return candidates;
}

/**
 * Matches a staff member (e.g. a Direct-chat peer or Care Team participant) against
 * `useStaff().staff` by exact `staffId` first, then by exact or honorific-normalized
 * `displayName`, returning their uploaded `avatarUrl` if present.
 */
export function findStaffAvatarUrl(
  staffList: Array<{
    id?: string;
    firstName?: string;
    lastName?: string;
    title?: string;
    name?: string;
    avatarUrl?: string | null;
  }>,
  staffId?: string | null,
  displayName?: string | null,
): string | null {
  if (!Array.isArray(staffList) || staffList.length === 0) return null;

  const cleanId = staffId?.trim().toLowerCase() ?? '';
  if (cleanId) {
    const byId = staffList.find((s) => s.id && s.id.trim().toLowerCase() === cleanId);
    if (byId) {
      return byId.avatarUrl?.trim() || null;
    }
  }

  const rawTarget = displayName?.trim().toLowerCase() ?? '';
  if (!rawTarget) return null;

  for (const entry of staffList) {
    const candidates = buildEntryNameCandidates(entry);
    if (candidates.some((c) => c.toLowerCase() === rawTarget)) {
      return entry.avatarUrl?.trim() || null;
    }
  }

  const normalizedTarget = normalizeStaffDisplayName(displayName);
  if (!normalizedTarget) return null;

  for (const entry of staffList) {
    const candidates = buildEntryNameCandidates(entry);
    if (candidates.some((c) => normalizeStaffDisplayName(c) === normalizedTarget)) {
      return entry.avatarUrl?.trim() || null;
    }
  }

  return null;
}

export function StaffAvatar({
  name,
  avatarUrl,
  size = 36,
  tone = 'subtle',
  style,
  textColor,
  testID,
}: StaffAvatarProps) {
  useSyncExternalStore(
    subscribeActiveTheme,
    getActiveThemeSnapshot,
    getActiveThemeSnapshot,
  );

  const resolvedUri = useAuthenticatedAvatarUri(avatarUrl);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [resolvedUri]);

  const showPhoto = Boolean(resolvedUri && !imgError);
  const initials = resolveStaffInitials(name);

  const toneContainerStyle: ViewStyle =
    tone === 'primary'
      ? {
          backgroundColor: theme.colors.primary,
          borderColor: theme.colors.primary,
        }
      : tone === 'neutral'
        ? {
            backgroundColor: theme.colors.surfaceSubtle,
            borderColor: theme.colors.border,
          }
        : {
            backgroundColor: theme.colors.primarySubtle,
            borderColor: theme.colors.primaryBorder,
          };

  const resolvedTextColor =
    textColor ??
    (tone === 'primary'
      ? theme.colors.onPrimary
      : tone === 'neutral'
        ? theme.colors.textSecondary
        : theme.colors.primary);

  const textVariant =
    size >= 56 ? 'title' : size >= 40 ? 'bodyBold' : 'captionBold';

  return (
    <View
      testID={testID}
      style={[
        styles.container,
        toneContainerStyle,
        { width: size, height: size },
        style,
      ]}
    >
      {showPhoto ? (
        <Image
          source={{ uri: resolvedUri! }}
          style={styles.image}
          resizeMode="cover"
          onError={() => setImgError(true)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <ThemedText
          variant={textVariant}
          color={resolvedTextColor}
          numberOfLines={1}
          tooltip={false}
          style={styles.initials}
        >
          {initials}
        </ThemedText>
      )}
    </View>
  );
}

export default StaffAvatar;

const styles = StyleSheet.create({
  container: {
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  initials: {
    textAlign: 'center',
  },
});
