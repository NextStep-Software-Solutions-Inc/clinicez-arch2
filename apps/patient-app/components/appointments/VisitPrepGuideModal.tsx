import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { format, isToday, parseISO } from 'date-fns';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon } from '../ui/Icon';
import Button from '../ui/Button';
import { SquircleThumb } from '../discovery/DetailUiParts';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { useClinicalEmpathyTheme } from '../../constants/clinicalEmpathy';
import type { AppointmentItem } from '../../services/appointments/types';
import { buildVisitPrepGuide } from './prepGuideModel';

export interface VisitPrepGuideModalProps {
  visible: boolean;
  appointment: AppointmentItem | null;
  onClose: () => void;
  onViewDetails?: (appointment: AppointmentItem) => void;
}

export function VisitPrepGuideModal({
  visible,
  appointment,
  onClose,
  onViewDetails,
}: VisitPrepGuideModalProps) {
  const { colors, typography, radii, spacing, elevation } = useClinicalEmpathyTheme();
  const { isCompact, width, height } = useBreakpoint();
  const insets = useSafeAreaInsets();
  const overlayRef = useRef<View>(null);
  const [completedIds, setCompletedIds] = useState<Record<string, boolean>>({});
  const safeHeight = Math.max(height, 360);

  useEffect(() => {
    setCompletedIds({});
  }, [appointment?.id, visible]);

  // Elevate container z-index on web above navigation chrome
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
      for (const entry of elementsToRestore) {
        entry.el.style.zIndex = entry.prevZIndex;
      }
    };
  }, [visible]);

  // Escape key dismissal on web
  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [visible, onClose]);

  const guide = useMemo(
    () => (appointment ? buildVisitPrepGuide(appointment) : null),
    [appointment],
  );

  const formattedSchedule = useMemo(() => {
    if (!appointment) return '';
    try {
      const parsed = parseISO(appointment.scheduledAt);
      if (isToday(parsed)) {
        return `Today, ${format(parsed, 'h:mm a')}`;
      }
      return format(parsed, 'EEEE, MMM d • h:mm a');
    } catch {
      return appointment.scheduledAt;
    }
  }, [appointment]);

  if (!visible || !appointment || !guide) return null;

  const toggleItem = (id: string) => {
    setCompletedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const completedCount = guide.items.filter((item) => Boolean(completedIds[item.id])).length;
  const stackFooter = width < 420;

  return (
    <Modal
      visible={visible}
      transparent
      animationType={isCompact ? 'slide' : 'fade'}
      presentationStyle="overFullScreen"
      onRequestClose={onClose}
    >
      <View
        ref={overlayRef}
        style={[
          styles.overlay,
          isCompact
            ? styles.overlayCompact
            : [styles.overlayDesktop, { padding: spacing.base }],
          { backgroundColor: colors.backdropScrim },
        ]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="Dismiss prep guide"
          onPress={onClose}
        />

        <View
          accessibilityViewIsModal
          {...(Platform.OS === 'web'
            ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': guide.title } as Record<string, unknown>)
            : {})}
          testID="visit-prep-guide-modal"
          style={[
            styles.dialog,
            !isCompact ? elevation.card : null,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderSubtle,
              borderTopLeftRadius: radii.xxl,
              borderTopRightRadius: radii.xxl,
              borderBottomLeftRadius: isCompact ? 0 : radii.xxl,
              borderBottomRightRadius: isCompact ? 0 : radii.xxl,
              maxWidth: isCompact ? undefined : 520,
              maxHeight: isCompact
                ? Math.round(safeHeight * 0.88)
                : Math.round(safeHeight * 0.85),
              paddingHorizontal: isCompact && width < 380 ? spacing.base : spacing.lg,
              paddingTop: isCompact ? spacing.sm : spacing.lg,
              paddingBottom: isCompact ? Math.max(insets.bottom, spacing.lg) : spacing.lg,
            },
          ]}
        >
          {isCompact ? (
            <View
              style={[
                styles.grabHandle,
                {
                  backgroundColor: colors.border,
                  borderRadius: radii.full,
                  marginBottom: spacing.sm,
                },
              ]}
            />
          ) : null}

          {/* Header */}
          <View style={styles.headerRow}>
            <View style={styles.headerTitleWrap}>
              <SquircleThumb
                name={guide.title}
                fallbackIcon="clipboardCheck"
                tone="subtle"
                size={40}
              />
              <View style={styles.headerTextCol}>
                <Text
                  numberOfLines={2}
                  style={[typography.headlineSm, { color: colors.navyText }]}
                >
                  {guide.title}
                </Text>
                <Text
                  numberOfLines={2}
                  style={[typography.bodySm, { color: colors.mutedText, marginTop: spacing.xxs }]}
                >
                  {guide.subtitle}
                </Text>
              </View>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close Prep Guide"
              onPress={onClose}
              hitSlop={8}
              style={({ pressed }) => [
                styles.closeBtn,
                {
                  backgroundColor: colors.surfaceLow,
                  borderRadius: radii.full,
                  opacity: pressed ? 0.75 : 1,
                },
                Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
              ]}
            >
              <AppIcon name="close" size={18} color={colors.navyText} />
            </Pressable>
          </View>

          {/* Appointment Context Summary */}
          <View
            style={[
              styles.summaryCard,
              {
                backgroundColor: colors.surfaceLow,
                borderColor: colors.borderSubtle,
                borderRadius: radii.lg,
                padding: spacing.md,
                marginTop: spacing.base,
              },
            ]}
          >
            <View style={styles.summaryTopRow}>
              <Text
                numberOfLines={1}
                style={[typography.labelLg, { color: colors.navyText, flex: 1 }]}
              >
                {guide.providerName}
              </Text>
              <View
                style={[
                  styles.modePill,
                  {
                    backgroundColor: guide.isTelehealth ? colors.skySoftBg : colors.mintBadgeBg,
                    borderRadius: radii.full,
                  },
                ]}
              >
                <AppIcon
                  name={guide.isTelehealth ? 'video' : 'building'}
                  size={12}
                  color={colors.primaryDeep}
                />
                <Text
                  style={[
                    typography.labelSm,
                    { color: colors.primaryDeep, marginLeft: spacing.xs },
                  ]}
                >
                  {guide.isTelehealth ? 'Virtual Visit' : 'In-Person'}
                </Text>
              </View>
            </View>

            <View style={[styles.summaryMetaRow, { marginTop: spacing.xs }]}>
              <View style={styles.iconLineWrap}>
                <AppIcon name="building" size={13} color={colors.primary} />
              </View>
              <Text
                numberOfLines={2}
                style={[typography.bodySm, { color: colors.mutedText, marginLeft: spacing.xs, flex: 1 }]}
              >
                {appointment.clinic.name || 'Clinic'}
              </Text>
            </View>

            <View style={[styles.summaryMetaRow, { marginTop: spacing.xxs }]}>
              <View style={styles.iconLineWrap}>
                <AppIcon name="clock" size={13} color={colors.primary} />
              </View>
              <Text
                numberOfLines={1}
                style={[typography.bodySmMedium, { color: colors.navyText, marginLeft: spacing.xs, flex: 1 }]}
              >
                {formattedSchedule}
              </Text>
            </View>
          </View>

          {/* Checklist Header */}
          <View style={[styles.checklistSectionHeader, { marginTop: spacing.base }]}>
            <Text style={[typography.overline, { color: colors.navyText }]}>
              PREPARATION CHECKLIST
            </Text>
            <Text style={[typography.labelSm, { color: colors.mutedText }]}>
              {completedCount}/{guide.items.length} Ready
            </Text>
          </View>

          {/* Interactive Checklist Items */}
          <ScrollView
            style={[styles.listScroll, { marginTop: spacing.sm }]}
            contentContainerStyle={{ gap: spacing.sm }}
            showsVerticalScrollIndicator={false}
          >
            {guide.items.map((item) => {
              const checked = Boolean(completedIds[item.id]);
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  accessibilityLabel={item.title}
                  {...(Platform.OS === 'web'
                    ? ({ 'aria-checked': checked } as Record<string, unknown>)
                    : {})}
                  onPress={() => toggleItem(item.id)}
                  style={({ pressed }) => [
                    styles.checklistRow,
                    {
                      backgroundColor: checked ? colors.mintSoftBg : colors.surfaceLow,
                      borderColor: checked ? colors.mintBadgeBorder : colors.borderSubtle,
                      borderRadius: radii.lg,
                      padding: spacing.md,
                      opacity: pressed ? 0.9 : 1,
                    },
                    Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
                  ]}
                >
                  <View
                    style={[
                      styles.checkboxBox,
                      {
                        backgroundColor: checked ? colors.primary : colors.surface,
                        borderColor: checked ? colors.primary : colors.border,
                        borderRadius: radii.xs,
                      },
                    ]}
                  >
                    {checked ? (
                      <AppIcon name="check" size={13} color={colors.onPrimary} strokeWidth={3} />
                    ) : null}
                  </View>

                  <View style={[styles.checklistTextCol, { marginLeft: spacing.sm }]}>
                    <View style={styles.checklistTitleRow}>
                      <View style={styles.iconLineWrap}>
                        <AppIcon name={item.icon} size={14} color={colors.primary} />
                      </View>
                      <Text
                        style={[
                          typography.labelMd,
                          {
                            color: colors.navyText,
                            marginLeft: spacing.xs,
                            flex: 1,
                            textDecorationLine: checked ? 'line-through' : 'none',
                          },
                        ]}
                      >
                        {item.title}
                      </Text>
                    </View>
                    <Text
                      style={[
                        typography.bodySm,
                        { color: colors.bodyText, marginTop: spacing.xxs },
                      ]}
                    >
                      {item.subtitle}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>

          {/* Footer Actions */}
          <View
            style={[
              stackFooter ? styles.footerStacked : styles.footerRow,
              { marginTop: spacing.lg, gap: spacing.sm },
            ]}
          >
            {onViewDetails ? (
              <View style={stackFooter ? styles.fullSlot : styles.equalSlot}>
                <Button
                  label="View Details"
                  variant="outline"
                  size="md"
                  shape="pill"
                  fullWidth
                  accessibilityLabel="View Appointment Details"
                  onPress={() => onViewDetails(appointment)}
                />
              </View>
            ) : null}

            <View style={stackFooter ? styles.fullSlot : styles.equalSlot}>
              <Button
                label="Got It"
                variant="primary"
                size="md"
                shape="pill"
                fullWidth
                accessibilityLabel="Got It"
                onPress={onClose}
              />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

export default VisitPrepGuideModal;

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
  },
  overlayCompact: {
    justifyContent: 'flex-end',
    alignItems: 'stretch',
  },
  overlayDesktop: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialog: {
    width: '100%',
    borderWidth: 1,
    overflow: 'hidden',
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
    gap: 12,
  },
  headerTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    minWidth: 0,
  },
  headerTextCol: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
  },
  closeBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  summaryCard: {
    borderWidth: 1,
  },
  summaryTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    flexShrink: 0,
  },
  summaryMetaRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  iconLineWrap: {
    height: 18,
    justifyContent: 'center',
    flexShrink: 0,
  },
  checklistSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  listScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  checklistRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderWidth: 1,
  },
  checkboxBox: {
    width: 20,
    height: 20,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    flexShrink: 0,
  },
  checklistTextCol: {
    flex: 1,
    minWidth: 0,
  },
  checklistTitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  footerStacked: {
    flexDirection: 'column-reverse',
  },
  equalSlot: {
    flex: 1,
    minWidth: 0,
  },
  fullSlot: {
    width: '100%',
  },
});
