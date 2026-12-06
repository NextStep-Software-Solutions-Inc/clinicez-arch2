import React, { useEffect, useRef, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { AppIcon } from './Icon';
import IconButton from './IconButton';
import ThemedText from './ThemedText';

export interface ResponsiveModalProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: number;
  disableDismiss?: boolean;
  testID?: string;
}

/**
 * Adaptive modal container driven purely by viewport dimensions:
 * - Compact viewports (< 768px): bottom-docked modal sheet with drag handle,
 *   safe-area bottom spacing, and constrained scrollable content.
 * - Larger viewports (>= 768px): centered dialog card with crisp elevation.
 */
export function ResponsiveModal({
  visible,
  onClose,
  title,
  subtitle,
  leading,
  children,
  footer,
  maxWidth = 520,
  disableDismiss = false,
  testID,
}: ResponsiveModalProps) {
  const { colors, spacing, radii, sizes, shadows } = useAppTheme();
  const { isCompact, width, height } = useBreakpoint();
  const insets = useSafeAreaInsets();
  const overlayRef = useRef<View>(null);

  const safeHeight = Math.max(height, 360);
  const compactPaddingH = width < 380 ? spacing.md : spacing.lg;

  // Elevate container z-index on Web so dialogs always layer above sticky headers/sidebar.
  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const el = overlayRef.current as unknown as HTMLElement | null;
    if (!el) return;

    const elementsToRestore: Array<{ el: HTMLElement; prevZIndex: string }> = [];
    let curr: HTMLElement | null = el.parentElement;
    while (curr && curr !== document.body) {
      elementsToRestore.push({ el: curr, prevZIndex: curr.style.zIndex });
      curr.style.zIndex = '100000';
      curr = curr.parentElement;
    }

    return () => {
      for (const item of elementsToRestore) {
        item.el.style.zIndex = item.prevZIndex;
      }
    };
  }, [visible]);

  // Capture-phase Escape dismissal on Web when allowed.
  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (!disableDismiss) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [visible, disableDismiss, onClose]);

  const sheetOrCardStyle: ViewStyle = isCompact
    ? {
        width: '100%',
        maxHeight: Math.round(safeHeight * 0.88),
        overflow: 'hidden',
        borderTopLeftRadius: radii.xl,
        borderTopRightRadius: radii.xl,
        borderBottomLeftRadius: 0,
        borderBottomRightRadius: 0,
        borderTopWidth: sizes.borderWidth,
        borderLeftWidth: sizes.borderWidth,
        borderRightWidth: sizes.borderWidth,
        borderColor: colors.border,
        backgroundColor: colors.card,
        paddingHorizontal: compactPaddingH,
        paddingTop: spacing.sm,
        paddingBottom: Math.max(insets.bottom, spacing.lg),
      }
    : {
        width: '100%',
        maxWidth,
        maxHeight: Math.round(safeHeight * 0.85),
        overflow: 'hidden',
        borderRadius: radii.xl,
        borderWidth: sizes.borderWidth,
        borderColor: colors.border,
        backgroundColor: colors.card,
        padding: spacing.xl,
      };

  const webDialogAriaProps =
    Platform.OS === 'web'
      ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': title } as Record<string, unknown>)
      : {};

  return (
    <Modal
      visible={visible}
      transparent
      animationType={isCompact ? 'slide' : 'fade'}
      presentationStyle="overFullScreen"
      onRequestClose={() => {
        if (!disableDismiss) onClose();
      }}
    >
      <View
        ref={overlayRef}
        style={[
          styles.overlay,
          isCompact
            ? styles.overlayCompact
            : [styles.overlayDesktop, { padding: spacing.xl }],
          { backgroundColor: colors.overlay },
        ]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Dismiss dialog"
          disabled={disableDismiss}
          onPress={disableDismiss ? undefined : onClose}
        />

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[
            styles.avoidWrap,
            isCompact ? styles.avoidCompact : styles.avoidDesktop,
          ]}
          pointerEvents="box-none"
        >
          <View
            testID={testID}
            accessibilityViewIsModal
            {...webDialogAriaProps}
            style={[
              styles.cardBase,
              sheetOrCardStyle,
              !isCompact ? shadows.lg : null,
            ]}
          >
            {isCompact ? (
              <View
                style={[
                  styles.grabHandle,
                  {
                    backgroundColor: colors.borderDark,
                    borderRadius: radii.full,
                    marginBottom: spacing.sm,
                  },
                ]}
              />
            ) : null}

            {/* Pinned Header */}
            <View style={[styles.headerRow, { gap: spacing.sm, marginBottom: spacing.sm }]}>
              <View style={[styles.headerTitleCluster, { gap: spacing.sm }]}>
                {leading ? <View style={styles.leadingWrap}>{leading}</View> : null}
                <View style={styles.headerTextCol}>
                  <ThemedText variant={isCompact ? 'h3' : 'h2'} color="text">
                    {title}
                  </ThemedText>
                  {subtitle ? (
                    <ThemedText
                      variant="small"
                      color="textSecondary"
                      style={{ marginTop: spacing.xxs }}
                    >
                      {subtitle}
                    </ThemedText>
                  ) : null}
                </View>
              </View>

              <IconButton
                icon="close"
                tone="outline"
                size={sizes.iconMd - 2}
                hitSize={sizes.controlSm}
                accessibilityLabel="Close dialog"
                disabled={disableDismiss}
                onPress={onClose}
              />
            </View>

            {/* Scrollable Content */}
            <ScrollView
              style={styles.bodyScroll}
              contentContainerStyle={{
                gap: spacing.md,
                paddingVertical: spacing.xs,
              }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {children}
            </ScrollView>

            {/* Pinned Footer */}
            {footer ? (
              <View
                style={[
                  styles.footerWrap,
                  {
                    borderTopColor: colors.border,
                    borderTopWidth: sizes.borderWidth,
                    marginTop: spacing.md,
                    paddingTop: spacing.md,
                  },
                ]}
              >
                {footer}
              </View>
            ) : null}
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

export interface ResponsiveModalActionsProps {
  secondary?: ReactNode;
  primary: ReactNode;
}

/**
 * Adaptive modal action footer:
 * - < 420px: stacked column-reverse (Primary action on top, full-width)
 * - 420px–767px: equal-width 2-column row
 * - >= 768px: crisp right-aligned action pair
 */
export function ResponsiveModalActions({ secondary, primary }: ResponsiveModalActionsProps) {
  const { spacing } = useAppTheme();
  const { isCompact, width } = useBreakpoint();

  if (width < 420) {
    return (
      <View style={[styles.actionsStacked, { gap: spacing.sm }]}>
        {secondary}
        {primary}
      </View>
    );
  }

  if (isCompact) {
    return (
      <View style={[styles.actionsEqualRow, { gap: spacing.sm }]}>
        {secondary ? <View style={styles.equalSlot}>{secondary}</View> : null}
        <View style={styles.equalSlot}>{primary}</View>
      </View>
    );
  }

  return (
    <View style={[styles.actionsDesktopRow, { gap: spacing.sm }]}>
      {secondary}
      {primary}
    </View>
  );
}

export interface ConsentToggleRowProps {
  label: string;
  value: boolean;
  onPress: () => void;
  policyUrl?: string | null;
  policyLinkLabel?: string;
}

/**
 * Accessible consent checkbox card with first-line aligned checkbox indicator
 * and optional inline policy viewer link.
 */
export function ConsentToggleRow({
  label,
  value,
  onPress,
  policyUrl,
  policyLinkLabel = 'View document',
}: ConsentToggleRowProps) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const trimmedUrl = policyUrl?.trim();

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: value }}
      {...(Platform.OS === 'web'
        ? ({ 'aria-checked': value } as Record<string, unknown>)
        : {})}
      style={(s) => {
        const state = s as { pressed: boolean; hovered?: boolean; focused?: boolean };
        const pressed = state.pressed;
        const hovered = Boolean(state.hovered);
        return [
          styles.consentRow,
          {
            borderColor: value
              ? colors.primary
              : pressed
                ? colors.primary
                : hovered
                  ? colors.borderDark
                  : colors.border,
            backgroundColor: value
              ? hovered || pressed
                ? colors.primaryLight
                : colors.primarySubtle
              : pressed
                ? colors.surfaceHighlight
                : hovered
                  ? colors.surfaceSubtle
                  : colors.surface,
            borderRadius: radii.md,
            borderWidth: value ? 1.5 : sizes.borderWidth,
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.sm + spacing.xxs,
            gap: spacing.sm,
            transform: pressed ? [{ scale: 0.992 }] : undefined,
          },
          Platform.OS === 'web'
            ? ({
                cursor: 'pointer',
                outlineStyle: 'none',
                transition: 'background-color 120ms ease, border-color 120ms ease, box-shadow 120ms ease, transform 100ms ease',
              } as unknown as ViewStyle)
            : null,
          Platform.OS === 'web' && state.focused && !pressed
            ? ({
                boxShadow: `0 0 0 3px ${colors.primaryLight}`,
              } as unknown as ViewStyle)
            : null,
        ];
      }}
    >
      <View
        style={[
          styles.checkbox,
          {
            borderColor: value ? colors.primary : colors.borderDark,
            backgroundColor: value ? colors.primary : colors.card,
            borderRadius: radii.xs,
            borderWidth: sizes.borderWidth,
          },
        ]}
      >
        {value ? <AppIcon name="check" size={sizes.iconSm - 2} color="onPrimary" /> : null}
      </View>

      <View style={styles.consentTextCol}>
        <ThemedText variant="small" color="text">
          {label}
        </ThemedText>
        {trimmedUrl ? (
          <Pressable
            onPress={(e) => {
              e?.stopPropagation?.();
              void Linking.openURL(trimmedUrl).catch(() => {});
            }}
            accessibilityRole="link"
            accessibilityLabel={policyLinkLabel}
            hitSlop={4}
            style={({ pressed }) => [
              styles.policyLinkBtn,
              { opacity: pressed ? 0.72 : 1 },
              Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
            ]}
          >
            <ThemedText variant="captionBold" color="primaryText">
              {policyLinkLabel}
            </ThemedText>
          </Pressable>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
  },
  overlayCompact: {
    justifyContent: 'flex-end',
    alignItems: 'stretch',
  },
  overlayDesktop: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  avoidWrap: {
    width: '100%',
  },
  avoidCompact: {
    justifyContent: 'flex-end',
  },
  avoidDesktop: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBase: {
    flexDirection: 'column',
  },
  grabHandle: {
    width: 36,
    height: 4,
    alignSelf: 'center',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  headerTitleCluster: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    minWidth: 0,
  },
  leadingWrap: {
    flexShrink: 0,
  },
  headerTextCol: {
    flex: 1,
    minWidth: 0,
  },
  bodyScroll: {
    flexShrink: 1,
  },
  footerWrap: {
    width: '100%',
  },
  actionsStacked: {
    flexDirection: 'column-reverse',
    width: '100%',
  },
  actionsEqualRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
  },
  equalSlot: {
    flex: 1,
    minWidth: 0,
  },
  actionsDesktopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  consentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  checkbox: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    flexShrink: 0,
  },
  consentTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  policyLinkBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 2,
  },
});

export default ResponsiveModal;
