import React, { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type NativeSyntheticEvent,
  type PressableStateCallbackType,
  type StyleProp,
  type TextInputFocusEventData,
  type TextInputKeyPressEventData,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { typography as tokenTypography } from '@clinicez/design-tokens';
import { applyFontFamily } from '../../constants/fontFamily';
import { useAppTheme } from '../../contexts/ThemeContext';
import { AppIcon } from './Icon';

export type SearchBarVariant = 'pill' | 'outline' | 'filled';
export type SearchBarSize = 'sm' | 'md' | 'lg';

export interface SearchBarProps
  extends Omit<TextInputProps, 'style' | 'value' | 'onChangeText'> {
  value: string;
  onChangeText: (text: string) => void;
  onClear?: () => void;
  variant?: SearchBarVariant;
  size?: SearchBarSize;
  disabled?: boolean;
  loading?: boolean;
  /** Optional trailing slot inside the bar (e.g. an inline filter IconButton). */
  rightSlot?: React.ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  inputRef?: React.Ref<TextInput>;
  inputTestID?: string;
  clearButtonTestID?: string;
  clearAccessibilityLabel?: string;
}

type InteractionState = PressableStateCallbackType & { hovered?: boolean; focused?: boolean };

/**
 * Sealed, cross-platform SearchBar primitive (`@ui`).
 * Supports `pill | outline | filled` variants and `sm | md | lg` sizes with
 * full hover, focus-halo (with suppressed inner browser outline), loading, clear,
 * Escape-to-clear, and disabled states.
 */
export default function SearchBar({
  value,
  onChangeText,
  onClear,
  placeholder = 'Search...',
  variant = 'pill',
  size = 'md',
  disabled = false,
  loading = false,
  rightSlot,
  containerStyle,
  inputStyle,
  inputRef,
  inputTestID,
  clearButtonTestID,
  clearAccessibilityLabel = 'Clear search',
  onFocus,
  onBlur,
  onKeyPress,
  accessibilityLabel,
  testID,
  ...rest
}: SearchBarProps) {
  const { colors, radii, sizes, spacing, typography } = useAppTheme();
  const resolvedTypography = typography ?? tokenTypography;
  const [isFocused, setIsFocused] = useState(false);
  const [isHovered, setIsHovered] = useState(false);

  const minHeight =
    size === 'sm' ? sizes.controlSm : size === 'lg' ? sizes.controlLg : sizes.controlMd;
  const iconSize = size === 'sm' ? sizes.iconSm - 2 : size === 'lg' ? sizes.iconMd - 2 : sizes.iconSm;
  const textTypography =
    size === 'sm'
      ? resolvedTypography.small
      : size === 'lg'
        ? resolvedTypography.bodyLarge
        : resolvedTypography.body;
  const borderRadius = variant === 'pill' ? radii.full : radii.md;

  const hasValue = value.length > 0;

  const backgroundColor = disabled
    ? colors.surfaceSubtle
    : variant === 'filled' && !isFocused
      ? colors.surfaceSubtle
      : colors.inputBackground;

  const borderColor = isFocused
    ? colors.primary
    : isHovered && !disabled
      ? colors.borderDark
      : variant === 'filled'
        ? colors.transparent
        : colors.border;

  const webContainerExtras: ViewStyle =
    Platform.OS === 'web'
      ? ({
          transition: 'border-color 140ms ease, box-shadow 140ms ease, background-color 140ms ease',
          cursor: disabled ? 'not-allowed' : 'text',
          ...(isFocused && !disabled ? { boxShadow: `0 0 0 3px ${colors.primaryLight}` } : {}),
        } as unknown as ViewStyle)
      : {};

  const handleClear = () => {
    onChangeText('');
    onClear?.();
  };

  return (
    <View
      testID={testID}
      {...(Platform.OS === 'web'
        ? ({
            onMouseEnter: () => setIsHovered(true),
            onMouseLeave: () => setIsHovered(false),
          } as object)
        : {})}
      style={[
        styles.wrapper,
        {
          minHeight,
          borderRadius,
          borderWidth: sizes.borderWidth,
          borderColor,
          backgroundColor,
          paddingLeft: size === 'sm' ? spacing.md : spacing.lg,
          paddingRight: rightSlot ? spacing.xs : spacing.md,
          gap: spacing.sm,
          opacity: disabled ? 0.6 : 1,
        },
        webContainerExtras,
        containerStyle,
      ]}
    >
      <View style={styles.leadingIcon}>
        {loading ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <AppIcon
            name="search"
            size={iconSize}
            color={isFocused ? colors.primary : colors.textMuted}
          />
        )}
      </View>

      <TextInput
        ref={inputRef}
        testID={inputTestID}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textLight}
        editable={!disabled}
        numberOfLines={1}
        returnKeyType="search"
        accessibilityLabel={accessibilityLabel ?? placeholder}
        style={applyFontFamily([
          styles.input,
          textTypography,
          {
            color: disabled ? colors.textMuted : colors.text,
            paddingVertical: size === 'sm' ? spacing.xs : spacing.sm,
          },
          Platform.OS === 'web'
            ? ({
                outlineStyle: 'none',
                outlineWidth: 0,
              } as unknown as TextStyle)
            : null,
          inputStyle,
        ])}
        onFocus={(e) => {
          setIsFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setIsFocused(false);
          onBlur?.(e);
        }}
        onKeyPress={(e: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
          if (e?.nativeEvent?.key === 'Escape' && hasValue && !disabled) {
            (e as unknown as { preventDefault?: () => void }).preventDefault?.();
            handleClear();
          }
          onKeyPress?.(e);
        }}
        {...rest}
      />

      {hasValue && !disabled ? (
        <Pressable
          testID={clearButtonTestID}
          onPress={handleClear}
          accessibilityRole="button"
          accessibilityLabel={clearAccessibilityLabel}
          hitSlop={spacing.sm}
          style={(state: InteractionState) => [
            styles.clearBtn,
            {
              width: sizes.iconLg,
              height: sizes.iconLg,
              borderRadius: radii.full,
              backgroundColor: state.hovered ? colors.surfaceSubtle : colors.transparent,
              opacity: state.pressed ? 0.75 : 1,
            },
            Platform.OS === 'web' ? ({ cursor: 'pointer' } as ViewStyle) : null,
            Platform.OS === 'web' && state.focused
              ? ({
                  outlineColor: colors.focusRing,
                  outlineWidth: 2,
                  outlineStyle: 'solid',
                } as ViewStyle)
              : null,
          ]}
        >
          <AppIcon name="close" size={sizes.iconSm - 2} color={colors.textMuted} />
        </Pressable>
      ) : null}

      {rightSlot ? <View style={styles.rightSlot}>{rightSlot}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    maxWidth: '100%',
  },
  leadingIcon: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    minWidth: 0,
  },
  clearBtn: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rightSlot: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
});
