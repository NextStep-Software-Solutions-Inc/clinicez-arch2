import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  StyleSheet,
  TextInputProps,
  StyleProp,
  ViewStyle,
  TextStyle,
  Pressable,
  Platform,
} from 'react-native';
import ThemedText from './ThemedText';
import { TextInput } from './Text';
import { IconSlot, resolveIconName } from './Icon';
import { subscribeActiveTheme, theme } from '../../constants/theme';
import { useUiDensity } from '../../context/UiDensityContext';

export type InputValidationTone = 'default' | 'success' | 'warning' | 'error';

export interface InputProps extends TextInputProps {
  label?: string;
  labelTooltip?: string;
  labelTooltipAlign?: 'left' | 'right';
  error?: string;
  helperText?: string;
  /** Optional custom status feedback node rendered below the input wrapper (overrides default error/helperText row). */
  feedbackElement?: React.ReactNode;
  /** Semantic border & background tint tone for validated domain inputs (e.g. PhilHealth PIN, date fields). */
  validationTone?: InputValidationTone;
  disabled?: boolean;
  /** Web-native tooltip displayed on hover */
  title?: string;
  /** IconName (e.g. "search"). Legacy emoji glyphs are still resolved for old call sites. */
  leftIcon?: string;
  /** Optional custom leading element rendered inside the input wrapper on its left edge (takes precedence over `leftIcon`). */
  leftElement?: React.ReactNode;
  rightIcon?: string;
  onRightIconPress?: () => void;
  /** Optional interactive element rendered inside the input wrapper on its right edge. */
  rightElement?: React.ReactNode;
  /** Optional sibling action element (e.g. a primary Button) aligned inline beside the input wrapper box. */
  rightAccessory?: React.ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  /** Optional testID applied to the outer field container while keeping `testID` on the underlying TextInput. */
  containerTestID?: string;
  required?: boolean;
  inputRef?: React.Ref<any>;
}

export default function Input({
  label,
  labelTooltip,
  labelTooltipAlign = 'left',
  error,
  helperText,
  feedbackElement,
  validationTone = 'default',
  disabled,
  leftIcon,
  leftElement,
  rightIcon,
  onRightIconPress,
  rightElement,
  rightAccessory,
  containerStyle,
  inputStyle,
  containerTestID,
  required,
  inputRef,
  onFocus,
  onBlur,
  editable,
  title,
  ...rest
}: InputProps) {
  const { multiplier } = useUiDensity();
  const [themeVersion, setThemeVersion] = useState(0);
  const [isFocused, setIsFocused] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [showTooltip, setShowTooltip] = useState(false);

  useEffect(() => {
    return subscribeActiveTheme(() => {
      setThemeVersion((v) => v + 1);
    });
  }, []);

  const styles = useMemo(() => createStyles(), [themeVersion]);
  const isEditable = disabled !== undefined ? !disabled : (editable ?? true);
  const effectiveTone: InputValidationTone = error ? 'error' : validationTone;

  const densityWrapperStyle =
    multiplier !== 1
      ? {
          minHeight: rest.multiline
            ? Math.max(50, Math.round((theme.sizes.controlLg + theme.sizes.controlMd) * multiplier))
            : Math.max(28, Math.round(theme.sizes.controlMd * multiplier)),
          paddingHorizontal: Math.max(8, Math.round(theme.spacing.md * multiplier)),
          borderRadius: Math.max(4, Math.round(theme.radii.md * multiplier)),
        }
      : null;

  const densityInputStyle =
    multiplier !== 1
      ? {
          paddingVertical: Math.max(2, Math.round(theme.spacing.sm * multiplier)),
        }
      : null;

  const inputBox = (
    <View
      {...({
        onMouseEnter: () => setIsHovered(true),
        onMouseLeave: () => setIsHovered(false),
        ...(title ? { title } : {}),
      } as any)}
      style={[
        styles.inputWrapper,
        rightAccessory ? styles.inputWrapperFlex : null,
        densityWrapperStyle,
        isHovered && !isFocused && isEditable && effectiveTone === 'default' ? styles.inputHovered : null,
        effectiveTone === 'success' ? styles.inputSuccess : null,
        effectiveTone === 'warning' ? styles.inputWarning : null,
        isFocused && effectiveTone !== 'error' ? styles.inputFocused : null,
        !isEditable ? styles.inputDisabled : null,
        effectiveTone === 'error' ? styles.inputError : null,
        rest.multiline ? styles.inputMultiline : null,
      ]}
    >
      {leftElement ? (
        <View style={styles.leftIcon}>{leftElement}</View>
      ) : resolveIconName(leftIcon) ? (
        <View style={styles.leftIcon}>
          <IconSlot
            value={leftIcon}
            size={theme.sizes.iconSm}
            color={isFocused && effectiveTone !== 'error' ? theme.colors.primary : theme.colors.textMuted}
          />
        </View>
      ) : null}

      <TextInput
        ref={inputRef}
        editable={isEditable}
        style={[styles.input, densityInputStyle, inputStyle]}
        placeholderTextColor={theme.colors.textLight}
        onFocus={(e) => {
          setIsFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setIsFocused(false);
          onBlur?.(e);
        }}
        {...(title ? { title } : {})}
        {...rest}
      />

      {rightElement ? (
        <View style={styles.rightElement}>{rightElement}</View>
      ) : resolveIconName(rightIcon) ? (
        <Pressable onPress={onRightIconPress} style={styles.rightIconBtn} hitSlop={theme.spacing.sm}>
          <IconSlot value={rightIcon} size={theme.sizes.iconSm} color={theme.colors.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );

  return (
    <View
      testID={containerTestID}
      style={[styles.container, showTooltip ? styles.containerTooltipActive : null, containerStyle]}
    >
      {label ? (
        labelTooltip ? (
          <View style={styles.labelRow}>
            <ThemedText variant="caption" color={theme.colors.textSecondary} style={[styles.labelInline, styles.labelMedium]}>
              {label}
              {required ? <ThemedText variant="caption" color={theme.colors.emergency}> *</ThemedText> : null}
            </ThemedText>
            <View style={styles.tooltipAnchor}>
              <Pressable
                testID="input-label-tooltip-trigger"
                accessibilityRole="button"
                accessibilityLabel={labelTooltip}
                hitSlop={theme.spacing.xs}
                onPress={() => setShowTooltip((prev) => !prev)}
                onFocus={() => setShowTooltip(true)}
                onBlur={() => setShowTooltip(false)}
                {...({
                  onHoverIn: () => setShowTooltip(true),
                  onHoverOut: () => setShowTooltip(false),
                  onMouseEnter: () => setShowTooltip(true),
                  onMouseLeave: () => setShowTooltip(false),
                } as Record<string, unknown>)}
                style={styles.tooltipTrigger}
              >
                <IconSlot
                  value="helpCircle"
                  size={theme.fontSizes.sm}
                  color={showTooltip ? theme.colors.primary : theme.colors.textMuted}
                />
              </Pressable>
              {showTooltip ? (
                <View
                  testID="input-label-tooltip-popover"
                  pointerEvents="none"
                  style={[
                    styles.tooltipPopover,
                    labelTooltipAlign === 'right' ? styles.tooltipPopoverRight : styles.tooltipPopoverLeft,
                  ]}
                >
                  <ThemedText variant="caption" color={theme.colors.tooltipText}>
                    {labelTooltip}
                  </ThemedText>
                </View>
              ) : null}
            </View>
          </View>
        ) : (
          <ThemedText variant="caption" color={theme.colors.textSecondary} style={[styles.label, styles.labelMedium]}>
            {label}
            {required ? <ThemedText variant="caption" color={theme.colors.emergency}> *</ThemedText> : null}
          </ThemedText>
        )
      ) : null}

      {rightAccessory ? (
        <View style={styles.inputAccessoryRow}>
          {inputBox}
          {rightAccessory}
        </View>
      ) : (
        inputBox
      )}

      {feedbackElement !== undefined ? (
        feedbackElement
      ) : error ? (
        <View style={styles.feedbackRow}>
          <IconSlot value="alertCircle" size={theme.fontSizes.xs} color={theme.colors.emergency} />
          <ThemedText variant="caption" color={theme.colors.emergency}>
            {error}
          </ThemedText>
        </View>
      ) : helperText ? (
        <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.feedback}>
          {helperText}
        </ThemedText>
      ) : null}
    </View>
  );
}

function createStyles() {
  return StyleSheet.create({
  container: {
    gap: theme.spacing.xs,
  },
  containerTooltipActive: {
    zIndex: 60,
  },
  label: {
    marginBottom: 2,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginBottom: 2,
    zIndex: 60,
  },
  labelInline: {
    flexShrink: 1,
  },
  labelMedium: {
    fontWeight: '500',
  },
  tooltipAnchor: {
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  tooltipTrigger: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 1,
  },
  tooltipPopover: {
    position: 'absolute',
    bottom: '100%',
    marginBottom: theme.spacing.xs,
    width: 248,
    backgroundColor: theme.colors.tooltipBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.tooltipBorder,
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    zIndex: 100,
    ...theme.shadows.md,
  },
  tooltipPopoverLeft: {
    left: 0,
  },
  tooltipPopoverRight: {
    right: 0,
  },
  inputAccessoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  inputWrapperFlex: {
    flex: 1,
    minWidth: 200,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderDark,
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.md,
    minHeight: theme.sizes.controlMd,
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({
          transition: 'border-color 130ms cubic-bezier(0.2, 0, 0, 1), box-shadow 130ms cubic-bezier(0.2, 0, 0, 1), background-color 130ms ease',
        } as any)
      : {}),
  },
  inputMultiline: {
    minHeight: theme.sizes.controlLg + theme.sizes.controlMd,
    alignItems: 'flex-start',
    paddingVertical: theme.spacing.sm,
  },
  inputHovered: {
    borderColor: theme.colors.primaryBorder,
  },
  inputSuccess: {
    borderColor: theme.colors.successBorder,
  },
  inputWarning: {
    borderColor: theme.colors.warning,
    backgroundColor: theme.colors.warningBg,
  },
  inputFocused: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.surface,
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: `0 0 0 2px ${theme.colors.primaryLight}`,
        } as any)
      : {}),
  },
  inputDisabled: {
    opacity: 0.6,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  inputError: {
    borderColor: theme.colors.emergency,
    backgroundColor: theme.colors.emergencySubtle,
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: `0 0 0 2px ${theme.colors.emergencyBg}`,
        } as any)
      : {}),
  },
  leftIcon: {
    marginRight: theme.spacing.sm,
    flexShrink: 0,
  },
  rightIconBtn: {
    padding: theme.spacing.xs,
    marginLeft: theme.spacing.sm,
    flexShrink: 0,
  },
  rightElement: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginLeft: theme.spacing.sm,
    flexShrink: 0,
  },
  input: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.text,
    fontSize: theme.fontSizes.md,
    paddingVertical: theme.spacing.sm,
    ...(Platform.OS === 'web'
      ? ({
          outlineStyle: 'none',
          outlineWidth: 0,
        } as any)
      : {}),
  },
  feedbackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginLeft: 2,
  },
  feedback: {
    marginLeft: 2,
  },
  });
}
