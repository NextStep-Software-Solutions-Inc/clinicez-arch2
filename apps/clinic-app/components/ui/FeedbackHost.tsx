import React, { useSyncExternalStore } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View, type ViewStyle } from 'react-native';
import ThemedText from './ThemedText';
import Button from './Button';
import Icon from './Icon';
import Modal from './Modal';
import Toast, {
  getToastStyle,
  type ToastProps,
  type ToastVisualStyle,
} from './Toast';
import {
  dismissAlert,
  dismissToast,
  getFeedbackState,
  subscribeFeedback,
} from '../../utils/feedback';
import {
  getActiveThemeState,
  subscribeActiveTheme,
  theme,
} from '../../constants/theme';

export { Toast, getToastStyle, type ToastProps, type ToastVisualStyle };

/** Clears the ~60px mobile web bottom navigation bar with comfortable breathing room. */
export const MOBILE_WEB_TOAST_BOTTOM_OFFSET = 76;

/**
 * Computes responsive viewport positioning for the floating `<Toast />` stack:
 * - Mobile Web (`< 768px`): centered above the bottom tab bar (`bottom: 76`)
 * - Tablet / Desktop Web (`>= 768px`): bottom-right anchor (`bottom: 20, right: 20`)
 * - Native (iOS / Android): top-centered below the header bar
 */
export function getToastLayerPosition(platformOS: string, viewportWidth: number): ViewStyle {
  if (platformOS !== 'web') {
    return {
      top: theme.sizes.headerHeight + theme.spacing.md,
      left: theme.spacing.lg,
      right: theme.spacing.lg,
      alignItems: 'center',
      elevation: 999999,
    };
  }

  if (viewportWidth < theme.breakpoints.tablet) {
    return {
      bottom: MOBILE_WEB_TOAST_BOTTOM_OFFSET,
      left: theme.spacing.md,
      right: theme.spacing.md,
      alignItems: 'center',
    };
  }

  return {
    bottom: theme.spacing.xl,
    right: theme.spacing.xl,
    left: theme.spacing.lg,
    alignItems: 'flex-end',
  };
}

function getActiveThemeSnapshot(): string {
  const s = getActiveThemeState();
  return `${s.brandColorHex}|${s.clinicBrandColorHex}|${s.userBrandColorHex ?? ''}|${s.scheme}`;
}

function getPortal() {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return (require('react-dom') as typeof import('react-dom')).createPortal;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Mount once at the app root. Renders web alert dialogs (native uses system dialogs)
 * and unified brand-responsive `<Toast />` notifications for both platforms.
 */
export default function FeedbackHost() {
  const { alerts, toasts } = useSyncExternalStore(
    subscribeFeedback,
    getFeedbackState,
    getFeedbackState
  );
  // Subscribe to active theme updates so open toasts & alert dialogs re-render
  // immediately whenever Clinic Brand Color, Personal Accent Color, or Dark Mode changes.
  useSyncExternalStore(subscribeActiveTheme, getActiveThemeSnapshot, getActiveThemeSnapshot);
  const { width } = useWindowDimensions();

  const current = alerts[0];
  const portal = getPortal();
  const layerPosition = getToastLayerPosition(Platform.OS, width);

  const toastContainer = (
    <View pointerEvents="box-none" style={[styles.toastLayer, layerPosition]}>
      {toasts.map((toast) => (
        <Toast key={toast.id} toast={toast} onDismiss={dismissToast} />
      ))}
    </View>
  );

  const renderedToasts =
    portal && typeof document !== 'undefined' && document.body
      ? portal(toastContainer, document.body)
      : toastContainer;

  const isDestructiveAlert = Boolean(
    current?.buttons.some((button) => button.style === 'destructive')
  );

  return (
    <>
      {current ? (
        <Modal
          visible
          title={current.title}
          headerContent={
            <View style={styles.alertHeaderRow}>
              <View
                style={[
                  styles.alertIconTile,
                  {
                    backgroundColor: isDestructiveAlert
                      ? theme.colors.emergencyBg
                      : theme.colors.primaryLight,
                    borderColor: isDestructiveAlert
                      ? theme.colors.emergencyBorder
                      : theme.colors.primaryBorder,
                  },
                ]}
              >
                <Icon
                  name={isDestructiveAlert ? 'alert' : 'info'}
                  size={theme.sizes.iconSm}
                  color={isDestructiveAlert ? theme.colors.emergency : theme.colors.primary}
                />
              </View>
              <ThemedText variant="title" color={theme.colors.text} style={styles.alertTitle}>
                {current.title}
              </ThemedText>
            </View>
          }
          maxWidth={440}
          onClose={() => {
            if (!current.cancelable) return;
            dismissAlert(current.id);
            current.buttons.find((b) => b.style === 'cancel')?.onPress?.();
          }}
          footer={
            <View style={styles.actions}>
              {current.buttons.map((button, index) => (
                <Button
                  key={`${button.text}-${index}`}
                  title={button.text || 'OK'}
                  size="md"
                  variant={
                    button.style === 'destructive'
                      ? 'danger'
                      : button.style === 'cancel'
                        ? 'secondary'
                        : 'primary'
                  }
                  onPress={() => {
                    dismissAlert(current.id);
                    button.onPress?.();
                  }}
                />
              ))}
            </View>
          }
        >
          {current.message ? (
            <ThemedText variant="body" color={theme.colors.textSecondary} style={styles.alertMessage}>
              {current.message}
            </ThemedText>
          ) : null}
        </Modal>
      ) : null}

      {toasts.length > 0 ? renderedToasts : null}
    </>
  );
}

const styles = StyleSheet.create({
  alertHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  alertIconTile: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  alertTitle: {
    flex: 1,
    flexShrink: 1,
  },
  alertMessage: {
    lineHeight: 22,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  toastLayer: {
    position: Platform.OS === 'web' ? ('fixed' as 'absolute') : 'absolute',
    gap: theme.spacing.sm,
    // Keep clinical toast notifications above full-screen teleconsultation portals (zIndex: 2147483000)
    zIndex: 2147483640,
    pointerEvents: 'box-none',
  },
});
