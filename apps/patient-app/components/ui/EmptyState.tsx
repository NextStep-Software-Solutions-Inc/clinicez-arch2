import React from 'react';
import { StyleSheet, View } from 'react-native';
import ThemedText from './ThemedText';
import ThemedView from './ThemedView';
import Button from './Button';
import { AppIcon, type IconName } from './Icon';
import { useAppTheme } from '../../contexts/ThemeContext';

export interface EmptyStateProps {
  title: string;
  message: string;
  icon?: IconName;
  actionLabel?: string;
  onActionPress?: () => void;
  centered?: boolean;
}

export default function EmptyState({
  title,
  message,
  icon,
  actionLabel,
  onActionPress,
  centered = false,
}: EmptyStateProps) {
  const { colors, radii, spacing, sizes } = useAppTheme();

  return (
    <ThemedView
      style={[
        styles.card,
        centered && styles.cardCentered,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderRadius: centered ? radii.xl : radii.lg,
          padding: centered ? spacing.xl : spacing.lg,
          gap: spacing.sm,
        },
      ]}
    >
      {icon ? (
        <View
          style={[
            styles.iconBox,
            {
              width: centered ? sizes.avatarMd + spacing.sm : sizes.controlMd,
              height: centered ? sizes.avatarMd + spacing.sm : sizes.controlMd,
              borderRadius: centered ? radii.full : radii.md,
              backgroundColor: colors.primaryLight,
              marginBottom: spacing.xs,
            },
          ]}
        >
          <AppIcon
            name={icon}
            size={centered ? sizes.iconLg : sizes.iconMd}
            color="primary"
          />
        </View>
      ) : null}
      <ThemedText variant={centered ? 'h3' : 'bodyBold'} style={centered && styles.centeredText}>
        {title}
      </ThemedText>
      <ThemedText
        variant="small"
        color="textSecondary"
        style={[styles.message, centered && styles.centeredText]}
      >
        {message}
      </ThemedText>
      {actionLabel && onActionPress ? (
        <Button
          label={actionLabel}
          onPress={onActionPress}
          size={centered ? 'md' : 'sm'}
          shape={centered ? 'pill' : 'rounded'}
          variant="primary"
          style={[styles.actionButton, centered && styles.actionButtonCentered]}
        />
      ) : null}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  cardCentered: {
    alignItems: 'center',
  },
  iconBox: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  message: {
    maxWidth: 380,
  },
  centeredText: {
    textAlign: 'center',
  },
  actionButton: {
    marginTop: 6,
    alignSelf: 'flex-start',
  },
  actionButtonCentered: {
    alignSelf: 'center',
  },
});
