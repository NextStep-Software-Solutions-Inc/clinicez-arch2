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
  surface?: 'plain' | 'card';
}

export default function EmptyState({
  title,
  message,
  icon,
  actionLabel,
  onActionPress,
  centered = false,
  surface = 'plain',
}: EmptyStateProps) {
  const { colors, radii, spacing, sizes } = useAppTheme();
  const isCardSurface = surface === 'card';

  return (
    <ThemedView
      style={[
        isCardSurface && styles.card,
        centered && styles.cardCentered,
        {
          backgroundColor: isCardSurface ? colors.surface : colors.transparent,
          borderColor: isCardSurface ? colors.border : colors.transparent,
          borderRadius: isCardSurface ? (centered ? radii.xl : radii.lg) : 0,
          paddingVertical: isCardSurface
            ? centered
              ? spacing.xl
              : spacing.lg
            : centered
              ? spacing['3xl']
              : spacing.xl,
          paddingHorizontal: spacing.lg,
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
              borderRadius: radii.full,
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
