import React, { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { TextInput } from './Text';
import Icon from './Icon';
import { theme } from '../../constants/theme';
import { useUiDensity } from '../../context/UiDensityContext';
import { buildWebTooltipProps } from './textUtils';

export type SearchBarSize = 'sm' | 'md';

export interface SearchBarProps
  extends Omit<TextInputProps, 'style' | 'value' | 'onChangeText'> {
  value: string;
  onChangeText: (text: string) => void;
  onClear?: () => void;
  size?: SearchBarSize;
  disabled?: boolean;
  loading?: boolean;
  /** Optional trailing slot (e.g. keyboard shortcut hint or inline filter trigger). */
  rightSlot?: React.ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  inputRef?: React.Ref<any>;
}

/**
 * Standardized cross-platform single-line search bar primitive.
 * Provides consistent hairline border, search icon, focus ring, and one-click clear control.
 */
export default function SearchBar({
  value,
  onChangeText,
  onClear,
  placeholder = 'Search...',
  size = 'md',
  disabled = false,
  loading = false,
  rightSlot,
  containerStyle,
  inputStyle,
  inputRef,
  onFocus,
  onBlur,
  accessibilityLabel,
  testID,
  ...rest
}: SearchBarProps) {
  const { multiplier } = useUiDensity();
  const [isFocused, setIsFocused] = useState(false);
  const [isHovered, setIsHovered] = useState(false);

  const baseHeight = size === 'sm' ? theme.sizes.controlSm : theme.sizes.controlMd;
  const heightStyle: ViewStyle = {
    minHeight: Math.max(26, Math.round(baseHeight * multiplier)),
    paddingHorizontal: Math.max(8, Math.round(theme.spacing.md * multiplier)),
    borderRadius: Math.max(6, Math.round(theme.radii.md * multiplier)),
  };

  const hasValue = value.length > 0;

  const handleClear = () => {
    onChangeText('');
    onClear?.();
  };

  return (
    <View
      testID={testID}
      {...(Platform.OS === 'web' ? ({ dataSet: { slot: 'search-bar' } } as any) : {})}
      {...({
        onMouseEnter: () => setIsHovered(true),
        onMouseLeave: () => setIsHovered(false),
      } as any)}
      style={[
        styles.wrapper,
        heightStyle,
        isHovered && !isFocused && !disabled && styles.wrapperHovered,
        isFocused && styles.wrapperFocused,
        disabled && styles.wrapperDisabled,
        containerStyle,
      ]}
    >
      <View style={styles.leadingIcon}>
        {loading ? (
          <ActivityIndicator size="small" color={theme.colors.primary} />
        ) : (
          <Icon
            name="search"
            size={size === 'sm' ? 14 : theme.sizes.iconSm}
            color={isFocused ? theme.colors.primary : theme.colors.textMuted}
          />
        )}
      </View>

      <TextInput
        ref={inputRef}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.colors.textLight}
        editable={!disabled}
        numberOfLines={1}
        returnKeyType="search"
        accessibilityLabel={accessibilityLabel ?? placeholder}
        style={[
          styles.input,
          size === 'sm' && styles.inputSm,
          inputStyle,
        ]}
        onFocus={(e) => {
          setIsFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setIsFocused(false);
          onBlur?.(e);
        }}
        {...rest}
      />

      {hasValue && !disabled ? (
        <Pressable
          onPress={handleClear}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          hitSlop={theme.spacing.sm}
          {...buildWebTooltipProps({
            slot: 'search-clear',
            tooltipText: 'Clear search',
            nativeTitle: 'Clear search',
            triggerMode: 'always',
          })}
          style={({ hovered }: any) => [
            styles.clearBtn,
            hovered && styles.clearBtnHover,
          ]}
        >
          <Icon name="close" size={14} color={theme.colors.textMuted} />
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
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.sm,
    minWidth: 0,
    maxWidth: '100%',
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({
          transition:
            'border-color 130ms cubic-bezier(0.2, 0, 0, 1), box-shadow 130ms cubic-bezier(0.2, 0, 0, 1), background-color 130ms ease',
        } as any)
      : {}),
  },
  wrapperHovered: {
    borderColor: theme.colors.borderDark,
  },
  wrapperFocused: {
    borderColor: theme.colors.primary,
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: `0 0 0 2px ${theme.colors.primaryLight}`,
        } as any)
      : {}),
  },
  wrapperDisabled: {
    opacity: 0.6,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  leadingIcon: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.text,
    fontSize: theme.fontSizes.md,
    paddingVertical: theme.spacing.xs,
    ...(Platform.OS === 'web'
      ? ({
          outlineStyle: 'none',
          outlineWidth: 0,
        } as any)
      : {}),
  },
  inputSm: {
    fontSize: theme.fontSizes.sm,
  },
  clearBtn: {
    width: 22,
    height: 22,
    borderRadius: theme.radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  clearBtnHover: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  rightSlot: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
});
