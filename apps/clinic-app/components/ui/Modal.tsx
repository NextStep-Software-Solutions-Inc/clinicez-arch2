import React, { useRef, useEffect } from 'react';
import {
  Modal as RNModal,
  View,
  StyleSheet,
  Pressable,
  ScrollView,
  ViewStyle,
  KeyboardAvoidingView,
  Platform,
  DimensionValue,
  Animated,
} from 'react-native';
import ThemedText from './ThemedText';
import Button from './Button';
import { theme } from '../../constants/theme';
import { motionDurations, prefersReducedMotion } from '../../constants/motion';
import {
  useModalStack,
  findPortalContainer,
  attachPortalElement,
  getModalStack,
  ModalStackContext,
  BASE_MODAL_Z_INDEX,
} from './modalStack';

export interface ModalProps {
  visible: boolean;
  onClose?: () => void;
  title?: string;
  subtitle?: string;
  titleTestID?: string;
  subtitleTestID?: string;
  closeButtonTestID?: string;
  closeAccessibilityLabel?: string;
  headerContent?: React.ReactNode;
  headerExtra?: React.ReactNode;
  /** Optional inline actions rendered on the top-right beside the Close button. */
  headerActions?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: number;
  maxHeight?: DimensionValue;
  contentStyle?: ViewStyle;
  bodyStyle?: ViewStyle;
  raw?: boolean;
  animationType?: 'none' | 'slide' | 'fade';
  transparent?: boolean;
  testID?: string;
  dialogTestID?: string;
  ariaLabel?: string;
  zIndex?: number;
  backdropDismissible?: boolean;
  /** Expands dialog container to full viewport without CSS transform containing blocks (for embedded fullscreen video). */
  fullscreen?: boolean;
}

export default function Modal({
  visible,
  onClose,
  title,
  subtitle,
  titleTestID,
  subtitleTestID,
  closeButtonTestID,
  closeAccessibilityLabel = 'Close',
  headerContent,
  headerExtra,
  headerActions,
  children,
  footer,
  maxWidth = 540,
  maxHeight = '95%',
  contentStyle,
  bodyStyle,
  raw = false,
  animationType = 'fade',
  transparent = true,
  testID,
  dialogTestID,
  ariaLabel,
  zIndex: customZIndex,
  backdropDismissible = true,
  fullscreen = false,
}: ModalProps) {
  const rootRef = useRef<any>(null);
  const backdropOpacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const dialogScale = useRef(new Animated.Value(visible ? 1 : 0.97)).current;
  const dialogTranslateY = useRef(new Animated.Value(visible ? 0 : 8)).current;
  const { modalId, depth, zIndex, isTop } = useModalStack(visible, {
    onClose,
    zIndex: customZIndex,
    elementRef: rootRef,
  });

  useEffect(() => {
    if (!visible) return;
    if (prefersReducedMotion() || typeof Animated.parallel !== 'function') {
      backdropOpacity.setValue(1);
      dialogScale.setValue(1);
      dialogTranslateY.setValue(0);
      return;
    }
    backdropOpacity.setValue(0);
    dialogScale.setValue(0.975);
    dialogTranslateY.setValue(8);
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 1,
        duration: motionDurations.modalEnter,
        useNativeDriver: Platform.OS !== 'web',
      }),
      Animated.timing(dialogScale, {
        toValue: 1,
        duration: motionDurations.modalEnter,
        useNativeDriver: Platform.OS !== 'web',
      }),
      Animated.timing(dialogTranslateY, {
        toValue: 0,
        duration: motionDurations.modalEnter,
        useNativeDriver: Platform.OS !== 'web',
      }),
    ]).start();
  }, [visible, backdropOpacity, dialogScale, dialogTranslateY]);

  useEffect(() => {
    if (!visible) return;
    if (typeof document !== 'undefined' && rootRef.current) {
      const node = (rootRef.current as any)?.node || rootRef.current;
      const portal = findPortalContainer(node);
      if (portal) {
        attachPortalElement(modalId, portal);
      }
    }
  }, [visible, modalId, zIndex]);

  const handleBackdropPress = () => {
    if (backdropDismissible && onClose && isTop) {
      onClose();
    }
  };

  const handleRequestClose = () => {
    if (typeof document !== 'undefined') {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        return;
      }
    }
    onClose?.();
  };

  // Deterministic Escape key handler on web (RNW Modal's onRequestClose misses Escape when focus is inside child controls)
  useEffect(() => {
    if (Platform.OS !== 'web' || !visible || !onClose || typeof window === 'undefined') {
      return;
    }
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || ev.defaultPrevented) return;
      const managedStack = getModalStack().filter((m) => !m.id.startsWith('rnw-modal-'));
      const isTopManaged =
        isTop ||
        managedStack.length === 0 ||
        managedStack[managedStack.length - 1]?.id === modalId;
      if (!isTopManaged) return;
      if (typeof document !== 'undefined') {
        const doc = document as Document & { webkitFullscreenElement?: Element | null };
        if (doc.fullscreenElement || doc.webkitFullscreenElement) {
          return;
        }
      }
      ev.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, isTop, modalId, onClose]);

  // Suppress dormant modal portal mounting in DOM environments (R1)
  if (!visible && typeof document !== 'undefined') {
    return null;
  }

  return (
    <RNModal
      visible={visible}
      transparent={transparent}
      animationType={Platform.OS === 'web' ? 'none' : animationType}
      onRequestClose={isTop && onClose ? handleRequestClose : undefined}
      testID={testID}
    >
      <ModalStackContext.Provider
        value={{
          parentDepth: depth,
          parentModalId: modalId,
          parentZIndex: zIndex,
        }}
      >
        {raw ? (
          <View
            ref={rootRef}
            style={[styles.rawContainer, { zIndex }]}
            testID={testID}
          >
            {children}
          </View>
        ) : (
          <KeyboardAvoidingView
            ref={rootRef}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={[
              styles.overlay,
              { zIndex },
              depth > 0 && styles.nestedOverlay,
              fullscreen && styles.fullscreenOverlay,
            ]}
            testID={testID}
          >
            <Animated.View
              style={[styles.backdropScrim, { opacity: backdropOpacity }]}
              pointerEvents="none"
            />
            <Pressable
              style={styles.backdrop}
              onPress={handleBackdropPress}
              accessibilityLabel="Close dialog"
            />

            <Animated.View
              testID={dialogTestID}
              {...(dialogTestID ? ({ 'data-testid': dialogTestID, 'data-visible': 'true' } as Record<string, unknown>) : {})}
              role="dialog"
              aria-modal={true}
              aria-label={ariaLabel || title}
              style={[
                styles.dialog,
                !fullscreen && styles.dialogRounded,
                fullscreen
                  ? styles.fullscreenDialog
                  : {
                      maxWidth,
                      maxHeight,
                      opacity: backdropOpacity,
                      transform: [
                        { scale: dialogScale },
                        { translateY: dialogTranslateY },
                      ],
                    },
                { zIndex: zIndex + 1 },
                depth > 0 && !fullscreen && styles.nestedDialog,
                contentStyle,
              ]}
            >
              {/* Header */}
              {!fullscreen && (headerContent || title || onClose) ? (
                <View style={styles.header}>
                  {headerContent ? (
                    <View style={styles.headerText}>{headerContent}</View>
                  ) : (
                    <View style={styles.headerText}>
                      {title ? (
                        <ThemedText
                          variant="title"
                          style={styles.title}
                          testID={titleTestID}
                          {...(titleTestID ? ({ 'data-testid': titleTestID } as Record<string, unknown>) : {})}
                        >
                          {title}
                        </ThemedText>
                      ) : null}
                      {subtitle ? (
                        <ThemedText
                          variant="small"
                          color={theme.colors.textMuted}
                          style={styles.subtitle}
                          testID={subtitleTestID}
                          {...(subtitleTestID ? ({ 'data-testid': subtitleTestID } as Record<string, unknown>) : {})}
                        >
                          {subtitle}
                        </ThemedText>
                      ) : null}
                      {headerExtra ? (
                        <View style={styles.headerExtra}>{headerExtra}</View>
                      ) : null}
                    </View>
                  )}

                  {headerActions || onClose ? (
                    <View style={styles.headerRightCluster}>
                      {headerActions}
                      {headerActions && onClose ? <View style={styles.headerActionDivider} /> : null}
                      {onClose ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="close"
                          iconOnly
                          testID={closeButtonTestID}
                          {...(closeButtonTestID ? ({ 'data-testid': closeButtonTestID } as Record<string, unknown>) : {})}
                          accessibilityLabel={closeAccessibilityLabel}
                          onPress={onClose}
                        />
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ) : null}

              {/* Body Content */}
              <ScrollView
                style={styles.scrollArea}
                contentContainerStyle={[styles.body, fullscreen && styles.fullscreenBody, bodyStyle]}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {children}
              </ScrollView>

              {/* Optional Footer */}
              {!fullscreen && footer ? <View style={styles.footer}>{footer}</View> : null}
            </Animated.View>
          </KeyboardAvoidingView>
        )}
      </ModalStackContext.Provider>
    </RNModal>
  );
}

const styles = StyleSheet.create({
  rawContainer: {
    flex: 1,
  },
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: theme.spacing.lg,
  },
  nestedOverlay: {
    backgroundColor: theme.colors.transparent,
  },
  fullscreenOverlay: {
    padding: 0,
  },
  fullscreenDialog: {
    maxWidth: '100%',
    maxHeight: '100%',
    width: '100%',
    height: '100%',
    borderWidth: 0,
  },
  fullscreenBody: {
    padding: 0,
    flex: 1,
  },
  backdropScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: theme.colors.overlay,
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(2px)' } as any) : {}),
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  dialog: {
    width: '100%',
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    overflow: 'hidden',
    maxHeight: '95%',
    display: 'flex',
    flexDirection: 'column',
    ...theme.shadows.lg,
    ...(Platform.OS === 'web'
      ? ({
          interpolateSize: 'allow-keywords',
          transition:
            'width 240ms cubic-bezier(0.22, 1, 0.36, 1), max-width 240ms cubic-bezier(0.22, 1, 0.36, 1), height 240ms cubic-bezier(0.22, 1, 0.36, 1)',
        } as any)
      : {}),
  },
  dialogRounded: {
    borderRadius: theme.radii.lg,
  },
  nestedDialog: {
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    ...theme.shadows.lg,
    elevation: 20,
  },
  scrollArea: {
    flexShrink: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    paddingHorizontal: theme.spacing['2xl'],
    paddingTop: theme.spacing.xl,
    paddingBottom: theme.spacing.lg,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
  },
  headerRightCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 0,
  },
  headerActionDivider: {
    width: theme.sizes.borderWidth,
    height: 18,
    backgroundColor: theme.colors.border,
    marginHorizontal: 2,
  },
  title: {
    color: theme.colors.text,
  },
  subtitle: {
    marginTop: 2,
  },
  headerExtra: {
    marginTop: theme.spacing.xs,
  },
  closeBtn: {
    width: theme.sizes.controlMd - theme.spacing.xs,
    height: theme.sizes.controlMd - theme.spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radii.md,
  },
  closeBtnHover: {
    backgroundColor: theme.colors.primarySubtle,
  },
  closeBtnPressed: {
    backgroundColor: theme.colors.primaryLight,
  },
  body: {
    padding: theme.spacing['2xl'],
    gap: theme.spacing.lg,
  },
  footer: {
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    paddingHorizontal: theme.spacing['2xl'],
    paddingVertical: theme.spacing.lg,
    backgroundColor: theme.colors.surfaceMuted,
  },
});
