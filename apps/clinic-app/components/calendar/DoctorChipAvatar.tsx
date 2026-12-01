import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { theme } from '../../constants/theme';
import { useAuthenticatedAvatarUri } from '../../utils/avatarUri';
import ThemedText from '../ui/ThemedText';

const HONORIFIC_PREFIXES = new Set(['dr', 'dra', 'md', 'rn', 'mr', 'ms', 'mrs', 'prof']);

export function getDoctorInitials(name: string): string {
  const tokens = name
    .trim()
    .replace(/,/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/\.+$/, ''))
    .filter((t) => t.length > 0 && !HONORIFIC_PREFIXES.has(t.toLowerCase()));

  if (tokens.length === 0) return 'DR';
  if (tokens.length === 1) return tokens[0].slice(0, 2).toUpperCase();
  return `${tokens[0].charAt(0)}${tokens[tokens.length - 1].charAt(0)}`.toUpperCase();
}

export interface DoctorChipAvatarProps {
  name: string;
  avatarUrl?: string | null;
  active: boolean;
}

/**
 * 22x22 borderless circular avatar/initials element sized to sit concentrically
 * (2px top/bottom/left inset) inside a 28px-tall `size="sm"` `<Chip>` pill.
 */
export function DoctorChipAvatar({ name, avatarUrl, active }: DoctorChipAvatarProps) {
  const resolvedAvatarUri = useAuthenticatedAvatarUri(avatarUrl);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [resolvedAvatarUri]);

  if (resolvedAvatarUri && !imgError) {
    return (
      <Image
        source={{ uri: resolvedAvatarUri }}
        onError={() => setImgError(true)}
        style={styles.avatarImage}
        accessibilityIgnoresInvertColors
      />
    );
  }

  return (
    <View
      style={[
        styles.avatarInitials,
        active ? styles.avatarInitialsActive : styles.avatarInitialsIdle,
      ]}
    >
      <ThemedText
        variant="badge"
        color={active ? theme.colors.onPrimary : theme.colors.primaryDark}
        tooltip={false}
        style={styles.avatarInitialsText}
      >
        {getDoctorInitials(name)}
      </ThemedText>
    </View>
  );
}

/** Standard height matching concentric 22px avatar + 2px inner inset + 1px border. */
export const DOCTOR_AVATAR_CHIP_STYLE = { height: 28 } as const;

const styles = StyleSheet.create({
  avatarImage: {
    width: 22,
    height: 22,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  avatarInitials: {
    width: 22,
    height: 22,
    borderRadius: theme.radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitialsIdle: {
    backgroundColor: theme.colors.primaryLight,
  },
  avatarInitialsActive: {
    backgroundColor: theme.colors.primary,
  },
  avatarInitialsText: {
    letterSpacing: -0.2,
  },
});

export default DoctorChipAvatar;
