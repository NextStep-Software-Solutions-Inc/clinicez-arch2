import React, { forwardRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type NativeSyntheticEvent,
  type PressableStateCallbackType,
  type StyleProp,
  type TextInput as RNTextInput,
  type TextInputFocusEventData,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { TextInput } from './Text';
import ThemedText from './ThemedText';
import { AppIcon, type IconName } from './Icon';
import { useInBottomSheet } from './BottomSheetContext';
import { BottomSheetTextInput } from '@gorhom/bottom-sheet';

export type InputVariant = 'outline' | 'filled' | 'pill';
export type InputSize = 'sm' | 'md' | 'lg';

export interface InputProps extends Omit<TextInputProps, 'style'> {
  label?: string;
  required?: boolean;
  /** Helper text shown under the field. */
  hint?: string;
  /** Error message; also switches the border to the emergency colour. */
  error?: string | null;
  leftIcon?: IconName;
  /** Trailing element (e.g. a show/hide button). */
  right?: React.ReactNode;
  variant?: InputVariant;
  size?: InputSize;
  clearable?: boolean;
  onClear?: () => void;
  disabled?: boolean;
  containerStyle?: StyleProp<ViewStyle>;
  /** Explicitly opt-in or opt-out of BottomSheetTextInput when in bottom sheet */
  useBottomSheetInput?: boolean;
}

type InteractionState = PressableStateCallbackType & { hovered?: boolean; focused?: boolean };

/**
 * Token-driven text field (`@ui`): label above, variant border/fill (`outline | filled | pill`),
 * consistent hover/focus/error/disabled states across Web and Native, optional clear button,
 * and hint/error text below.
 */
const Input = forwardRef<RNTextInput, InputProps>(function Input(
  {
    label,
    required,
    hint,
    error,
    leftIcon,
    right,
    variant = 'outline',
    size = 'lg',
    clearable = false,
    onClear,
    disabled,
    multiline,
    containerStyle,
    onFocus,
    onBlur,
    useBottomSheetInput,
    ...rest
  },
  ref,
) {
  const { colors, spacing, radii, sizes, typography } = useAppTheme();
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const inBottomSheet = useInBottomSheet();

  const controlHeight =
    size === 'sm' ? sizes.controlSm : size === 'md' ? sizes.controlMd : sizes.controlLg;
  const inputTypography =
    size === 'sm' ? typography.small : size === 'md' ? typography.body : typography.bodyLarge;
  const multilineMinHeight =
    size === 'sm'
      ? sizes.controlLg * 1.5
      : size === 'md'
        ? sizes.controlMd * 2
        : sizes.controlLg * 2;
  const verticalPadding =
    size === 'sm' ? (multiline ? spacing.sm : spacing.xs) : size === 'md' ? spacing.sm : spacing.md;
  const fieldRadius = variant === 'pill' ? radii.full : radii.md;
  const shouldUseBottomSheet = (useBottomSheetInput ?? inBottomSheet) && Platform.OS !== 'web';
  const InputComponent: any = shouldUseBottomSheet ? BottomSheetTextInput : TextInput;

  const borderColor = error
    ? colors.emergency
    : focused
      ? colors.focusRing
      : hovered && !disabled
        ? colors.borderDark
        : variant === 'filled'
          ? colors.transparent
          : colors.border;

  const backgroundColor = disabled
    ? colors.surfaceSubtle
    : variant === 'filled' && !focused
      ? colors.surfaceSubtle
      : colors.inputBackground;

  const showClear = Boolean(
    clearable && !disabled && !multiline && typeof rest.value === 'string' && rest.value.length > 0,
  );

  const webFieldStyle: ViewStyle =
    Platform.OS === 'web'
      ? ({
          transition: 'border-color 140ms ease, box-shadow 140ms ease, background-color 140ms ease',
          cursor: disabled ? 'not-allowed' : 'text',
          ...(error && focused
            ? { boxShadow: `0 0 0 3px ${colors.emergencyBg}` }
            : focused && !disabled
              ? { boxShadow: `0 0 0 3px ${colors.primaryLight}` }
              : {}),
        } as unknown as ViewStyle)
      : {};

  return (
    <View style={[{ marginBottom: spacing.lg }, containerStyle]}>
      {label ? (
        <ThemedText variant="smallBold" color="textSecondary" style={{ marginBottom: spacing.xs }}>
          {label}
          {required ? <ThemedText variant="smallBold" color="emergency"> *</ThemedText> : null}
        </ThemedText>
      ) : null}
      <View
        {...(Platform.OS === 'web'
          ? ({
              onMouseEnter: () => setHovered(true),
              onMouseLeave: () => setHovered(false),
            } as object)
          : {})}
        style={[
          styles.field,
          {
            borderColor,
            borderRadius: fieldRadius,
            borderWidth: focused || error ? 2 : sizes.borderWidth,
            backgroundColor,
            minHeight: multiline ? multilineMinHeight : controlHeight,
            paddingHorizontal: variant === 'pill' ? spacing.lg : spacing.md,
          },
          webFieldStyle,
        ]}
      >
        {leftIcon ? (
          <View style={{ marginRight: spacing.sm }}>
            <AppIcon
              name={leftIcon}
              size={size === 'sm' ? sizes.iconSm : sizes.iconMd}
              color={focused ? 'primary' : 'textMuted'}
            />
          </View>
        ) : null}
        <InputComponent
          ref={ref}
          editable={!disabled}
          multiline={multiline}
          placeholderTextColor={colors.textLight}
          accessibilityLabel={label ?? rest.placeholder}
          accessibilityState={{ disabled: !!disabled }}
          onFocus={(e: NativeSyntheticEvent<TextInputFocusEventData>) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e: NativeSyntheticEvent<TextInputFocusEventData>) => {
            setFocused(false);
            onBlur?.(e);
          }}
          {...rest}
          style={[
            styles.input,
            inputTypography,
            {
              color: disabled ? colors.textMuted : colors.text,
              paddingVertical: verticalPadding,
            },
            multiline && styles.multiline,
            Platform.OS === 'web'
              ? ({ outlineStyle: 'none', outlineWidth: 0 } as unknown as TextStyle)
              : null,
          ]}
        />
        {showClear ? (
          <Pressable
            onPress={() => {
              rest.onChangeText?.('');
              onClear?.();
            }}
            accessibilityRole="button"
            accessibilityLabel="Clear input"
            hitSlop={spacing.xs}
            style={(s: InteractionState) => [
              styles.clearBtn,
              {
                width: sizes.iconLg,
                height: sizes.iconLg,
                borderRadius: radii.full,
                backgroundColor: s.hovered ? colors.surfaceSubtle : colors.transparent,
                marginLeft: spacing.xs,
              },
              Platform.OS === 'web' ? ({ cursor: 'pointer' } as ViewStyle) : null,
            ]}
          >
            <AppIcon name="close" size={sizes.iconSm - 2} color="textMuted" />
          </Pressable>
        ) : null}
        {right}
      </View>
      {error ? (
        <ThemedText variant="small" color="emergencyText" style={{ marginTop: spacing.xs }} accessibilityRole="alert">
          {error}
        </ThemedText>
      ) : hint ? (
        <ThemedText variant="small" color="textMuted" style={{ marginTop: spacing.xs }}>
          {hint}
        </ThemedText>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  field: { flexDirection: 'row', alignItems: 'center' },
  input: { flex: 1, minWidth: 0 },
  multiline: { textAlignVertical: 'top' },
  clearBtn: { alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
});

export default Input;
