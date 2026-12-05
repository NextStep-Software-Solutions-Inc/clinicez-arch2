import React from 'react';
import { Platform, type ViewStyle } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import IconButton, { type IconButtonProps, type IconButtonTone } from './IconButton';

export type BackButtonVariant = 'default' | 'overlay';

export interface BackButtonProps
  extends Omit<IconButtonProps, 'icon' | 'accessibilityLabel' | 'tone'> {
  accessibilityLabel?: string;
  variant?: BackButtonVariant;
  tone?: IconButtonTone;
}

/**
 * Unified circular outline chevron-left header back button across Web, iOS, and Android.
 */
export default function BackButton({
  accessibilityLabel = 'Go back',
  variant = 'default',
  tone = 'outline',
  color,
  size,
  tooltipPlacement = 'bottom',
  style,
  ...rest
}: BackButtonProps) {
  const { colors, sizes } = useAppTheme();
  const isOverlay = variant === 'overlay';

  const overlayStyle: ViewStyle | undefined = isOverlay
    ? ({
        backgroundColor: colors.overlay,
        borderColor: colors.borderDark,
        ...(Platform.OS === 'web' ? { backdropFilter: 'blur(14px)' } : null),
      } as unknown as ViewStyle)
    : undefined;

  return (
    <IconButton
      icon="chevronLeft"
      tone={isOverlay ? 'outline' : tone}
      color={color ?? (isOverlay ? 'textInverted' : 'text')}
      size={size ?? sizes.iconMd}
      accessibilityLabel={accessibilityLabel}
      tooltipPlacement={tooltipPlacement}
      style={overlayStyle ? [overlayStyle, style] : style}
      {...rest}
    />
  );
}
