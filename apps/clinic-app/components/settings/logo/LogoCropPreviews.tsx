import React from 'react';
import { View, StyleSheet, Image } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import { theme } from '../../../constants/theme';
import { VIEWPORT_SIZE } from './useLogoCropGestures';

export interface LogoCropPreviewsProps {
  imageUri: string;
  imgLeft: number;
  imgTop: number;
  displayedWidth: number;
  displayedHeight: number;
}

const SIDEBAR_PREVIEW_SCALE = 40 / VIEWPORT_SIZE;
const CARD_PREVIEW_SCALE = 64 / VIEWPORT_SIZE;

export default function LogoCropPreviews({
  imageUri,
  imgLeft,
  imgTop,
  displayedWidth,
  displayedHeight,
}: LogoCropPreviewsProps) {
  return (
    <View style={styles.previewsCard}>
      <ThemedText variant="smallBold" color={theme.colors.text}>
        Live Placement Previews
      </ThemedText>
      <View style={styles.previewsRow}>
        {/* Sidebar Rail Preview (40x40) */}
        <View style={styles.previewItem}>
          <View style={styles.sidebarPreviewBox}>
            <Image
              source={{ uri: imageUri }}
              style={{
                position: 'absolute',
                left: imgLeft * SIDEBAR_PREVIEW_SCALE,
                top: imgTop * SIDEBAR_PREVIEW_SCALE,
                width: displayedWidth * SIDEBAR_PREVIEW_SCALE,
                height: displayedHeight * SIDEBAR_PREVIEW_SCALE,
              }}
              resizeMode="contain"
            />
          </View>
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            Sidebar (40px)
          </ThemedText>
        </View>

        {/* Settings / Card Preview (64x64) */}
        <View style={styles.previewItem}>
          <View style={styles.cardPreviewBox}>
            <Image
              source={{ uri: imageUri }}
              style={{
                position: 'absolute',
                left: imgLeft * CARD_PREVIEW_SCALE,
                top: imgTop * CARD_PREVIEW_SCALE,
                width: displayedWidth * CARD_PREVIEW_SCALE,
                height: displayedHeight * CARD_PREVIEW_SCALE,
              }}
              resizeMode="contain"
            />
          </View>
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            Settings / Card (64px)
          </ThemedText>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  previewsCard: {
    backgroundColor: theme.colors.surfaceSubtle,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.md,
  },
  previewsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing['2xl'],
  },
  previewItem: {
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  sidebarPreviewBox: {
    width: 40,
    height: 40,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.transparent,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    overflow: 'hidden',
    position: 'relative',
  },
  cardPreviewBox: {
    width: 64,
    height: 64,
    borderRadius: theme.radii.lg,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
    position: 'relative',
  },
});
