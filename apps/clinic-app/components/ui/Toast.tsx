import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Animated, Platform, StyleSheet, View } from 'react-native';
import ThemedText from './ThemedText';
import Icon, { resolveIconName, type IconName } from './Icon';
import Button from './Button';
import {
  dismissToast,
  type ToastAction,
  type ToastKind,
  type ToastRequest,
} from '../../utils/feedback';
import { resolveToastContent } from '../../utils/toastContent';
import {
  getActiveThemeState,
  subscribeActiveTheme,
  theme,
  type NativeShadowToken,
} from '../../constants/theme';
import { motionDurations, prefersReducedMotion } from '../../constants/motion';

function getActiveThemeSnapshot(): string {
  const s = getActiveThemeState();
  return `${s.brandColorHex}|${s.clinicBrandColorHex}|${s.userBrandColorHex ?? ''}|${s.scheme}`;
}

export interface ToastVisualStyle {
  icon: IconName;
  color: string;
  accent: string;
  bg: string;
  border: string;
  shadow: NativeShadowToken;
}

export interface ToastProps {
  toast: ToastRequest;
  onDismiss?: (id: number) => void;
}

/**
 * Resolves brand-cohesive and semantic visual tokens for unified `<Toast />` notifications:
 * - `success`: semantic clinical emerald (unambiguous even when clinic brand color is Rose/Red)
 * - `info`: dynamically tracks the active Clinic / Personal Brand Palette
 * - `warning`: semantic clinical amber
 * - `error`: semantic clinical crimson
 */
export function getToastStyle(kind: ToastKind): ToastVisualStyle {
  switch (kind) {
    case 'success':
      return {
        icon: 'checkCircle',
        color: theme.colors.successText,
        accent: theme.colors.success,
        bg: theme.colors.successBg,
        border: theme.colors.successBorder,
        shadow: theme.shadows.md,
      };
    case 'error':
      return {
        icon: 'alertCircle',
        color: theme.colors.emergencyText,
        accent: theme.colors.emergency,
        bg: theme.colors.emergencyBg,
        border: theme.colors.emergencyBorder,
        shadow: theme.shadows.dangerMd,
      };
    case 'warning':
      return {
        icon: 'alert',
        color: theme.colors.warningText,
        accent: theme.colors.warning,
        bg: theme.colors.warningBg,
        border: theme.colors.warningBorder,
        shadow: theme.shadows.md,
      };
    case 'info':
    default:
      return {
        icon: 'info',
        color: theme.colors.primaryDark,
        accent: theme.colors.primary,
        bg: theme.colors.primaryLight,
        border: theme.colors.primaryBorder,
        shadow: theme.shadows.brandMd,
      };
  }
}

export default function Toast({ toast, onDismiss }: ToastProps) {
  useSyncExternalStore(subscribeActiveTheme, getActiveThemeSnapshot, getActiveThemeSnapshot);
  const [copied, setCopied] = useState(false);

  const reducedMotion = prefersReducedMotion();
  const initialOffset = Platform.OS === 'web' ? 12 : -12;
  const slideAnim = useRef(new Animated.Value(reducedMotion ? 0 : initialOffset)).current;
  const opacityAnim = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;
  const progressAnim = useRef(new Animated.Value(1)).current;

  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const dismissedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remainingMsRef = useRef(toast.durationMs);
  const startedAtRef = useRef<number | null>(null);
  const hoveredRef = useRef(false);
  const focusedRef = useRef(false);
  const progressAnimHandleRef = useRef<Animated.CompositeAnimation | null>(null);

  const stopCountdown = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (
      progressAnimHandleRef.current &&
      typeof progressAnimHandleRef.current.stop === 'function'
    ) {
      progressAnimHandleRef.current.stop();
      progressAnimHandleRef.current = null;
    }
    if (startedAtRef.current !== null) {
      const elapsed = Date.now() - startedAtRef.current;
      remainingMsRef.current = Math.max(0, remainingMsRef.current - elapsed);
      startedAtRef.current = null;
    }
  }, []);

  const finalizeDismiss = useCallback(() => {
    if (onDismissRef.current) {
      onDismissRef.current(toast.id);
    } else {
      dismissToast(toast.id);
    }
  }, [toast.id]);

  const handleDismiss = useCallback(() => {
    if (dismissedRef.current) return;
    dismissedRef.current = true;
    stopCountdown();

    if (!reducedMotion && typeof Animated.parallel === 'function') {
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: initialOffset,
          duration: motionDurations.fast,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(opacityAnim, {
          toValue: 0,
          duration: motionDurations.fast,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]).start(() => {
        finalizeDismiss();
      });
    } else {
      finalizeDismiss();
    }
  }, [finalizeDismiss, initialOffset, opacityAnim, reducedMotion, slideAnim, stopCountdown]);

  const startCountdown = useCallback(
    (ms: number) => {
      if (dismissedRef.current || toast.durationMs <= 0) return;
      const safeMs = Math.max(0, ms);
      remainingMsRef.current = safeMs;
      if (safeMs === 0) {
        handleDismiss();
        return;
      }

      startedAtRef.current = Date.now();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        startedAtRef.current = null;
        remainingMsRef.current = 0;
        handleDismiss();
      }, safeMs);

      if (!reducedMotion && typeof Animated.timing === 'function') {
        const fraction =
          toast.durationMs > 0 ? Math.min(1, Math.max(0, safeMs / toast.durationMs)) : 0;
        if (typeof progressAnim.setValue === 'function') {
          progressAnim.setValue(fraction);
        }
        const anim = Animated.timing(progressAnim, {
          toValue: 0,
          duration: safeMs,
          easing: (t) => t,
          useNativeDriver: false,
        });
        progressAnimHandleRef.current = anim;
        if (anim && typeof anim.start === 'function') {
          anim.start();
        }
      }
    },
    [handleDismiss, progressAnim, reducedMotion, toast.durationMs]
  );

  useEffect(() => {
    if (reducedMotion || typeof Animated.parallel !== 'function') {
      if (typeof slideAnim.setValue === 'function') slideAnim.setValue(0);
      if (typeof opacityAnim.setValue === 'function') opacityAnim.setValue(1);
    } else {
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: 0,
          duration: motionDurations.base,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(opacityAnim, {
          toValue: 1,
          duration: motionDurations.base,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]).start();
    }

    remainingMsRef.current = toast.durationMs;
    startCountdown(toast.durationMs);

    return () => {
      stopCountdown();
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
        copyResetTimerRef.current = null;
      }
    };
  }, [opacityAnim, reducedMotion, slideAnim, startCountdown, stopCountdown, toast.durationMs]);

  const resumeIfUnheld = useCallback(() => {
    if (hoveredRef.current || focusedRef.current) return;
    if (timerRef.current !== null || dismissedRef.current) return;
    startCountdown(remainingMsRef.current);
  }, [startCountdown]);

  const handleMouseEnter = useCallback(() => {
    hoveredRef.current = true;
    stopCountdown();
  }, [stopCountdown]);

  const handleMouseLeave = useCallback(() => {
    hoveredRef.current = false;
    resumeIfUnheld();
  }, [resumeIfUnheld]);

  const handleFocus = useCallback(() => {
    focusedRef.current = true;
    stopCountdown();
  }, [stopCountdown]);

  const handleBlur = useCallback(
    (event?: { currentTarget?: { contains?: (node: unknown) => boolean }; relatedTarget?: unknown }) => {
      const currentTarget = event?.currentTarget;
      const relatedTarget = event?.relatedTarget;
      if (
        currentTarget &&
        relatedTarget &&
        typeof currentTarget.contains === 'function' &&
        currentTarget.contains(relatedTarget)
      ) {
        return;
      }
      focusedRef.current = false;
      resumeIfUnheld();
    },
    [resumeIfUnheld]
  );

  const handleCopyRef = async () => {
    if (!toast.traceId) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(toast.traceId);
      }
    } catch {
      // Ignore clipboard permission errors in restricted contexts
    }
    setCopied(true);
    if (copyResetTimerRef.current !== null) {
      clearTimeout(copyResetTimerRef.current);
    }
    copyResetTimerRef.current = setTimeout(() => {
      copyResetTimerRef.current = null;
      setCopied(false);
    }, 2000);
  };

  const renderAction = (action: ToastAction, isSecondary: boolean) => (
    <Button
      title={action.label}
      icon={action.icon}
      variant={action.variant ?? (isSecondary ? 'ghost' : 'secondary')}
      size="xs"
      accessibilityLabel={action.label}
      onPress={() => {
        action.onPress();
        if (action.dismissOnPress !== false) {
          handleDismiss();
        }
      }}
    />
  );

  const look = getToastStyle(toast.kind);
  const resolvedIcon: IconName = resolveIconName(toast.icon) ?? look.icon;
  const { title, description } = resolveToastContent(toast);
  const hasFooter = Boolean(toast.action || toast.secondaryAction || toast.traceId);
  const isCompact = !description && !hasFooter;
  const isAssertive = toast.kind === 'error' || toast.kind === 'warning';
  const cardBorderColor =
    toast.kind === 'error' || toast.kind === 'warning' ? look.border : theme.colors.border;
  const showProgressBar = !reducedMotion && toast.durationMs > 0;
  const progressWidth =
    typeof progressAnim.interpolate === 'function'
      ? progressAnim.interpolate({
          inputRange: [0, 1],
          outputRange: ['0%', '100%'],
        })
      : '100%';

  const webA11yAndHoverProps: Record<string, unknown> =
    Platform.OS === 'web'
      ? {
          role: isAssertive ? 'alert' : 'status',
          'aria-live': isAssertive ? 'assertive' : 'polite',
          'aria-atomic': true,
          onMouseEnter: handleMouseEnter,
          onMouseLeave: handleMouseLeave,
          onFocus: handleFocus,
          onBlur: handleBlur,
        }
      : {};

  return (
    <Animated.View
      accessibilityRole="alert"
      accessibilityLiveRegion={isAssertive ? 'assertive' : 'polite'}
      {...webA11yAndHoverProps}
      style={[
        styles.toast,
        theme.shadows.lg,
        {
          backgroundColor: theme.colors.surface,
          borderColor: cardBorderColor,
          opacity: opacityAnim,
          transform: [{ translateY: slideAnim }],
        },
      ]}
    >
      <View style={[styles.contentRow, isCompact && styles.contentRowCompact]}>
        <View
          style={[
            styles.iconTile,
            {
              backgroundColor: look.bg,
              borderColor: look.border,
            },
          ]}
        >
          <Icon name={resolvedIcon} size={theme.sizes.iconSm} color={look.accent} />
        </View>

        <View style={styles.toastBody}>
          <ThemedText
            variant="bodyBold"
            color={theme.colors.text}
            style={styles.titleText}
            numberOfLines={2}
            ellipsizeMode="tail"
          >
            {title}
          </ThemedText>

          {description ? (
            <ThemedText
              variant="small"
              color={theme.colors.textSecondary}
              style={styles.descriptionText}
              numberOfLines={3}
              ellipsizeMode="tail"
            >
              {description}
            </ThemedText>
          ) : null}

          {hasFooter ? (
            <View style={styles.footerRow}>
              {toast.action ? renderAction(toast.action, false) : null}
              {toast.secondaryAction ? renderAction(toast.secondaryAction, true) : null}

              {toast.traceId ? (
                <View style={styles.traceGroup}>
                  <View
                    style={[
                      styles.tracePill,
                      {
                        backgroundColor: theme.colors.surfaceMuted,
                        borderColor: theme.colors.borderLight,
                      },
                    ]}
                  >
                    <ThemedText
                      variant="code"
                      color={theme.colors.textMuted}
                      style={styles.traceText}
                      numberOfLines={1}
                    >
                      Ref {toast.traceId}
                    </ThemedText>
                  </View>
                  <Button
                    title={copied ? 'Copied' : 'Copy'}
                    icon={copied ? 'check' : 'copy'}
                    variant={copied ? 'outline' : 'ghost'}
                    size="xs"
                    accessibilityLabel="Copy Ref ID"
                    onPress={handleCopyRef}
                  />
                </View>
              ) : null}
            </View>
          ) : null}
        </View>

        <Button
          variant="ghost"
          size="xs"
          icon="close"
          iconOnly
          accessibilityLabel="Close notification"
          onPress={handleDismiss}
          style={styles.closeBtn}
        />
      </View>

      {showProgressBar ? (
        <View
          pointerEvents="none"
          style={[
            styles.progressTrack,
            {
              backgroundColor: theme.colors.borderLight,
            },
          ]}
        >
          <Animated.View
            style={[
              styles.progressFill,
              {
                backgroundColor: look.accent,
                width: progressWidth as any,
              },
            ]}
          />
        </View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'relative',
    overflow: 'hidden',
    maxWidth: 420,
    maxHeight: 200,
    width: '100%',
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    pointerEvents: 'auto',
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
    width: '100%',
  },
  contentRowCompact: {
    alignItems: 'center',
  },
  iconTile: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  toastBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  titleText: {
    flexShrink: 1,
  },
  descriptionText: {
    flexShrink: 1,
  },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  traceGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    maxWidth: '100%',
    flexShrink: 1,
    minWidth: 0,
  },
  tracePill: {
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    maxWidth: 210,
    minWidth: 0,
    flexShrink: 1,
  },
  traceText: {
    flexShrink: 1,
  },
  closeBtn: {
    flexShrink: 0,
  },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2,
  },
  progressFill: {
    height: '100%',
    opacity: 0.45,
  },
});
