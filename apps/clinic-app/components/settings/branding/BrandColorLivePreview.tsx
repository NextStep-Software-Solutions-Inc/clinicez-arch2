import React from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Icon from '../../ui/Icon';
import { theme, buildPreviewShadowStyle } from '../../../constants/theme';
import { type DerivedBrandPalette } from '../../../constants/color';

export interface BrandColorLivePreviewProps {
  selectedColor: string;
  previewPalette: DerivedBrandPalette;
  isDesktop: boolean;
}

export default function BrandColorLivePreview({
  selectedColor,
  previewPalette,
  isDesktop,
}: BrandColorLivePreviewProps) {
  return (
    <View style={[styles.previewBox, isDesktop && styles.previewBoxDesktop]}>
      <View style={styles.previewHeader}>
        <Icon name="eye" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
        <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
          Live Preview
        </ThemedText>
        <View style={styles.previewActiveSwatchWrapper}>
          <View style={[styles.miniSwatch, { backgroundColor: previewPalette.primary }]} />
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            {selectedColor}
          </ThemedText>
        </View>
      </View>

      <View style={styles.previewComponentsStack}>
        {/* Primary + Outline Buttons */}
        <View style={styles.previewItem}>
          <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.previewSubLabel}>
            Primary &amp; Outline Buttons
          </ThemedText>
          <View style={styles.previewButtonRow}>
            <Button
              title="Save Changes"
              icon="check"
              variant="primary"
              size="sm"
              accessibilityLabel="Preview Primary Button"
              onPress={() => {}}
              style={{
                backgroundColor: previewPalette.primary,
                borderColor: previewPalette.primary,
                ...buildPreviewShadowStyle(previewPalette.primaryShadowSm, 'sm'),
              }}
              textStyle={{ color: previewPalette.onPrimary }}
            />

            <Button
              title="Outline Action"
              variant="secondary"
              size="sm"
              accessibilityLabel="Preview Outline Button"
              onPress={() => {}}
              style={{
                borderColor: previewPalette.primary,
                backgroundColor: theme.colors.surface,
                ...buildPreviewShadowStyle(previewPalette.primaryShadowSubtle, 'subtle'),
              }}
              textStyle={{ color: previewPalette.primary }}
            />
          </View>
        </View>

        {/* Active Menu Item & Tab */}
        <View style={styles.previewItem}>
          <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.previewSubLabel}>
            Active Menu Item &amp; Tab
          </ThemedText>
          <View
            style={[
              styles.simulatedSidebarItem,
              {
                backgroundColor: previewPalette.primaryLight,
                borderColor: previewPalette.primaryBorder,
                ...buildPreviewShadowStyle(previewPalette.primaryShadowSubtle, 'subtle'),
              },
            ]}
          >
            <View style={[styles.simulatedPill, { backgroundColor: previewPalette.primary }]} />
            <Icon name="calendar" size={theme.sizes.iconSm} color={previewPalette.primaryDark} />
            <ThemedText variant="captionBold" color={previewPalette.primaryDark}>
              Appointments
            </ThemedText>
          </View>
        </View>

        {/* Alert Banner */}
        <View style={styles.previewItem}>
          <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.previewSubLabel}>
            Alert Banner
          </ThemedText>
          <View
            style={[
              styles.simulatedAlertBanner,
              {
                backgroundColor: previewPalette.primaryLight,
                borderColor: previewPalette.primaryBorder,
              },
            ]}
          >
            <Icon name="info" size={theme.sizes.iconSm} color={previewPalette.primaryDark} />
            <ThemedText
              variant="captionBold"
              color={previewPalette.primaryDark}
              style={styles.simulatedAlertText}
            >
              Clinic schedule updated
            </ThemedText>
          </View>
        </View>

        {/* Status Badge */}
        <View style={styles.previewItem}>
          <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.previewSubLabel}>
            Status Badge
          </ThemedText>
          <View
            style={[
              styles.simulatedBadge,
              {
                backgroundColor: previewPalette.primaryLight,
                borderColor: previewPalette.primaryBorder,
              },
            ]}
          >
            <View style={[styles.simulatedDot, { backgroundColor: previewPalette.primary }]} />
            <ThemedText variant="captionBold" color={previewPalette.primaryDark}>
              Routine Visit
            </ThemedText>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  previewBox: {
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    borderRadius: theme.radii.lg,
    backgroundColor: theme.colors.surfaceSubtle,
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
  },
  previewBoxDesktop: {
    width: 340,
    flexShrink: 0,
  },
  previewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  previewActiveSwatchWrapper: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  miniSwatch: {
    width: 14,
    height: 14,
    borderRadius: theme.radii.full,
  },
  previewComponentsStack: {
    flexDirection: 'column',
    gap: theme.spacing.md,
  },
  previewButtonRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    alignItems: 'center',
  },
  previewItem: {
    gap: theme.spacing.xs,
  },
  previewSubLabel: {
    textTransform: 'uppercase',
  },
  simulatedSidebarItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.md,
    gap: theme.spacing.sm,
    borderWidth: theme.sizes.borderWidth,
    alignSelf: 'flex-start',
    ...theme.shadows.brandSubtle,
  },
  simulatedPill: {
    width: 3,
    height: 16,
    borderRadius: theme.radii.full,
  },
  simulatedAlertBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    gap: theme.spacing.sm,
  },
  simulatedAlertText: {
    flex: 1,
  },
  simulatedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    gap: theme.spacing.xs,
  },
  simulatedDot: {
    width: 6,
    height: 6,
    borderRadius: theme.radii.full,
  },
});
