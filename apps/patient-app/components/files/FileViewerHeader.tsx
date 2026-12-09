import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BackButton from '@ui/BackButton';
import IconButton from '@ui/IconButton';
import ThemedText from '@ui/ThemedText';
import { useAppTheme } from '../../contexts/ThemeContext';

interface FileViewerHeaderProps {
  title: string;
  subtitle?: string;
  categoryLabel?: string | null;
  onBack: () => void;
  onShare?: () => void;
}

export default function FileViewerHeader({
  title,
  subtitle,
  categoryLabel,
  onBack,
  onShare,
}: FileViewerHeaderProps) {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const insets = useSafeAreaInsets();
  const actionBtnSize = Platform.OS === 'web' ? sizes.controlSm + spacing.xs : sizes.touchTarget;

  return (
    <View
      accessibilityRole="header"
      style={[
        styles.header,
        {
          backgroundColor: colors.background,
          borderBottomColor: colors.borderLight,
          paddingTop: Math.max(insets.top, spacing.xs),
          paddingHorizontal: spacing.lg,
        },
      ]}
    >
      <View style={[styles.inner, { height: sizes.headerHeight, gap: spacing.md }]}>
        <BackButton onPress={onBack} />

        <View style={styles.titleColumn}>
          <View style={styles.titleRow}>
            <ThemedText variant="bodyBold" numberOfLines={1} style={styles.titleText}>
              {title}
            </ThemedText>
            {categoryLabel ? (
              <View
                style={[
                  styles.categoryBadge,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderRadius: radii.sm,
                    borderColor: colors.borderLight,
                  },
                ]}
              >
                <ThemedText variant="caption" color="textMuted" numberOfLines={1}>
                  {categoryLabel}
                </ThemedText>
              </View>
            ) : null}
          </View>
          {subtitle ? (
            <ThemedText variant="caption" color="textMuted" numberOfLines={1}>
              {subtitle}
            </ThemedText>
          ) : null}
        </View>

        {onShare ? (
          <IconButton
            icon="share"
            color="primary"
            tone="outline"
            accessibilityLabel="Share file"
            tooltipPlacement="bottom"
            onPress={onShare}
          />
        ) : (
          <View style={{ width: actionBtnSize }} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    width: '100%',
    borderBottomWidth: StyleSheet.hairlineWidth,
    zIndex: 20,
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  titleColumn: {
    flex: 1,
    justifyContent: 'center',
    minWidth: 0,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  titleText: {
    flexShrink: 1,
  },
  categoryBadge: {
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 6,
    paddingVertical: 1,
    flexShrink: 0,
  },
});
