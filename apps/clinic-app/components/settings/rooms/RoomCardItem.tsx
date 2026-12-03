import React, { useState } from 'react';
import { Platform, View, StyleSheet } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Badge from '../../ui/Badge';
import Icon, { type IconName } from '../../ui/Icon';
import { theme } from '../../../constants/theme';
import { webTransition } from '../../../constants/motion';
import type {
  ClinicRoom,
  ClinicRoomType,
  StaffMember,
} from '../../../services/clinicService';

export interface RoomTypeMeta {
  type: ClinicRoomType;
  label: string;
  badgeVariant: 'primary' | 'info' | 'warning';
  icon: IconName;
  helper: string;
}

export const ROOM_TYPES: readonly RoomTypeMeta[] = [
  {
    type: 'Consultation',
    label: 'Consultation Room',
    badgeVariant: 'primary',
    icon: 'consultations',
    helper: 'Doctor examination & consultation room (e.g., Room 1, Room 2, Dental Suite).',
  },
  {
    type: 'Triage',
    label: 'Triage Station',
    badgeVariant: 'info',
    icon: 'heartPulse',
    helper: 'Nurse intake & vital signs assessment station before doctor consultation.',
  },
  {
    type: 'Treatment',
    label: 'Treatment / Procedure Room',
    badgeVariant: 'warning',
    icon: 'syringe',
    helper:
      'Destination for nurse-executed procedures (nebulization, ECG, wound care, injections).',
  },
] as const;

export function getRoomTypeMeta(roomType: ClinicRoomType): RoomTypeMeta {
  return ROOM_TYPES.find((r) => r.type === roomType) ?? ROOM_TYPES[0];
}

export function formatStaffDisplayName(member: StaffMember): string {
  const full = `${member.firstName} ${member.lastName}`.trim();
  return member.title ? `${member.title} ${full}` : full;
}

export interface RoomCardItemProps {
  room: ClinicRoom;
  index: number;
  totalCount: number;
  staffSummary: string;
  isReordering: boolean;
  onMoveEarlier: (roomId: string) => void;
  onMoveLater: (roomId: string) => void;
  onAssignStaff: (room: ClinicRoom) => void;
  onEdit: (room: ClinicRoom) => void;
  onDelete: (room: ClinicRoom) => void;
}

export default function RoomCardItem({
  room,
  index,
  totalCount,
  staffSummary,
  isReordering,
  onMoveEarlier,
  onMoveLater,
  onAssignStaff,
  onEdit,
  onDelete,
}: RoomCardItemProps) {
  const [hovered, setHovered] = useState(false);
  const meta = getRoomTypeMeta(room.type);
  const hasAssignedStaff = staffSummary !== 'No fixed staff';
  const isFirst = index === 0;
  const isLast = index === totalCount - 1;
  const webHoverProps =
    Platform.OS === 'web'
      ? ({
          onMouseEnter: () => setHovered(true),
          onMouseLeave: () => setHovered(false),
        } as Record<string, unknown>)
      : {};

  return (
    <View
      testID={`room-card-${room.id}`}
      {...webHoverProps}
      style={[
        styles.roomCard,
        hovered && room.isActive && styles.roomCardHovered,
        !room.isActive && styles.roomCardInactive,
      ]}
    >
      <View style={styles.roomTopBlock}>
        <View style={styles.roomHeader}>
          <View style={styles.roomIconBadge}>
            <Icon
              name={meta.icon}
              size={theme.sizes.iconSm}
              color={theme.colors.primary}
            />
          </View>
          <View style={styles.roomTitleCol}>
            <ThemedText variant="bodyBold" truncate>
              {room.name}
            </ThemedText>
            <ThemedText
              variant="caption"
              color={
                hasAssignedStaff
                  ? theme.colors.primaryDark
                  : theme.colors.textSecondary
              }
              truncate
            >
              {room.code ? `${room.code} · ${staffSummary}` : staffSummary}
            </ThemedText>
          </View>

          <View style={styles.reorderPill}>
            <ThemedText variant="captionBold" color={theme.colors.textMuted}>
              #{index + 1}
            </ThemedText>
            <Button
              variant="ghost"
              size="xs"
              icon="arrowLeft"
              iconOnly
              onPress={() => onMoveEarlier(room.id)}
              disabled={isFirst || isReordering}
              accessibilityLabel={`Move ${room.name} earlier`}
              tooltip={`Move ${room.name} earlier`}
              style={styles.arrowBtn}
            />
            <Button
              variant="ghost"
              size="xs"
              icon="arrowRight"
              iconOnly
              onPress={() => onMoveLater(room.id)}
              disabled={isLast || isReordering}
              accessibilityLabel={`Move ${room.name} later`}
              tooltip={`Move ${room.name} later`}
              style={styles.arrowBtn}
            />
          </View>
        </View>

        <View style={styles.roomMetaRow}>
          <Badge label={meta.label} variant={meta.badgeVariant} size="sm" />
          {!room.isActive ? (
            <Badge label="Inactive" variant="neutral" size="sm" />
          ) : null}
        </View>

        {room.description ? (
          <ThemedText
            variant="caption"
            color={theme.colors.textSecondary}
            numberOfLines={2}
            style={styles.descriptionText}
          >
            {room.description}
          </ThemedText>
        ) : null}
      </View>

      <View style={styles.roomActions}>
        <Button
          title="Staff"
          icon="staff"
          size="sm"
          variant="secondary"
          onPress={() => onAssignStaff(room)}
        />
        <Button
          title="Edit"
          icon="edit"
          size="sm"
          variant="secondary"
          onPress={() => onEdit(room)}
        />
        <Button
          variant="dangerGhost"
          size="sm"
          icon="trash"
          iconOnly
          onPress={() => onDelete(room)}
          accessibilityLabel={`Delete ${room.name}`}
          tooltip={`Delete ${room.name}`}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  roomCard: {
    flex: 1,
    width: '100%',
    minWidth: 0,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    ...(webTransition(['border-color', 'box-shadow']) as any),
  },
  roomCardHovered: {
    borderColor: theme.colors.primaryBorder,
    ...theme.shadows.sm,
  },
  roomCardInactive: {
    opacity: 0.65,
  },
  roomTopBlock: {
    gap: theme.spacing.sm,
  },
  roomHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  roomIconBadge: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  roomTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  reorderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: theme.spacing.xs,
    paddingVertical: 2,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    flexShrink: 0,
  },
  arrowBtn: {
    width: 24,
    minHeight: 24,
    height: 24,
    borderRadius: theme.radii.xs,
  },
  roomMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  descriptionText: {
    lineHeight: 18,
  },
  roomActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.xs,
    paddingTop: theme.spacing.sm,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
});
