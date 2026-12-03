import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { format, isToday, parseISO } from 'date-fns';
import { AppIcon } from '../ui/Icon';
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
  const overlayRef = useRef<View>(null);
  const [completedIds, setCompletedIds] = useState<Record<string, boolean>>({});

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

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View
        ref={overlayRef}
        style={[
          styles.overlay,
          {
            backgroundColor: colors.backdropScrim,
            padding: spacing.base,
          },
        ]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="Dismiss prep guide"
          onPress={onClose}
        />

        <View
          accessibilityRole="none"
          testID="visit-prep-guide-modal"
          style={[
            styles.dialog,
            elevation.card,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderSubtle,
              borderRadius: radii.xxl,
              padding: spacing.lg,
            },
          ]}
        >
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={styles.headerTitleWrap}>
              <View
                style={[
                  styles.headerIconBadge,
                  {
                    backgroundColor: colors.mintSoftBg,
                    borderRadius: radii.md,
                  },
                ]}
              >
                <AppIcon name="clipboardCheck" size={20} color={colors.primary} />
              </View>
              <View style={styles.headerTextCol}>
                <Text
                  numberOfLines={1}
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
              <AppIcon name="location" size={13} color={colors.primary} />
              <Text
                numberOfLines={1}
                style={[typography.bodySm, { color: colors.mutedText, marginLeft: spacing.xs, flex: 1 }]}
              >
                {appointment.clinic.name || 'Clinic'}
              </Text>
            </View>

            <View style={[styles.summaryMetaRow, { marginTop: spacing.xxs }]}>
              <AppIcon name="clock" size={13} color={colors.primary} />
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
                      <AppIcon name={item.icon} size={14} color={colors.primary} />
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
          <View style={[styles.footerRow, { marginTop: spacing.lg, gap: spacing.sm }]}>
            {onViewDetails ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="View Appointment Details"
                onPress={() => onViewDetails(appointment)}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  {
                    backgroundColor: colors.surfaceLow,
                    borderColor: colors.border,
                    borderRadius: radii.full,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[typography.labelBold, { color: colors.navyText }]}
                >
                  View Details
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Got It"
              onPress={onClose}
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  backgroundColor: colors.primary,
                  borderRadius: radii.full,
                  opacity: pressed ? 0.9 : 1,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                style={[typography.labelBold, { color: colors.onPrimary }]}
              >
                Got It
              </Text>
            </Pressable>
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
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialog: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '88%',
    borderWidth: 1,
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
  headerIconBadge: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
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
    alignItems: 'center',
  },
  checklistSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  listScroll: {
    flexGrow: 0,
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
    alignItems: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
  },
  primaryBtn: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
});
