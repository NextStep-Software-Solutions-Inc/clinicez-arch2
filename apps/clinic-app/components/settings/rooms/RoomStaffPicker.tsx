import React from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Badge from '../../ui/Badge';
import Icon from '../../ui/Icon';
import { theme } from '../../../constants/theme';
import {
  getOtherRoomCoverageText,
  type ClinicRoom,
  type StaffMember,
} from '../../../services/clinicService';
import { formatStaffDisplayName } from './RoomCardItem';

export interface RoomStaffPickerProps {
  eligibleStaff: StaffMember[];
  allRooms: ClinicRoom[];
  selectedStaffIds: string[];
  onToggleStaffId: (staffId: string) => void;
  targetRoomId?: string;
}

export default function RoomStaffPicker({
  eligibleStaff,
  allRooms,
  selectedStaffIds,
  onToggleStaffId,
  targetRoomId,
}: RoomStaffPickerProps) {
  if (eligibleStaff.length === 0) {
    return (
      <ThemedText variant="small" color={theme.colors.textMuted}>
        No active Doctors or Nurses found in Staff Directory yet.
      </ThemedText>
    );
  }

  return (
    <View style={styles.staffPickerList}>
      {eligibleStaff.map((member) => {
        const isSelected = selectedStaffIds.includes(member.id);
        const coverageText = getOtherRoomCoverageText(
          member,
          targetRoomId,
          allRooms,
          isSelected
        );

        return (
          <Pressable
            key={member.id}
            onPress={() => onToggleStaffId(member.id)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: isSelected }}
            style={({ pressed }) => [
              styles.staffOptionRow,
              isSelected && styles.staffOptionRowActive,
              pressed && styles.pressed,
            ]}
          >
            <View
              style={[
                styles.staffCheckbox,
                isSelected && styles.staffCheckboxChecked,
              ]}
            >
              {isSelected ? (
                <Icon name="check" size={12} color={theme.colors.textInverted} />
              ) : null}
            </View>
            <View style={styles.staffOptionInfo}>
              <ThemedText variant="smallBold">
                {formatStaffDisplayName(member)}
              </ThemedText>
              <View style={styles.staffOptionMeta}>
                <Badge
                  label={member.role === 'Doctor' ? 'Doctor' : 'Nurse'}
                  variant={member.role === 'Doctor' ? 'primary' : 'info'}
                  size="sm"
                />
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {coverageText}
                </ThemedText>
              </View>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  staffPickerList: {
    gap: theme.spacing.xs,
  },
  staffOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surface,
  },
  staffOptionRowActive: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primaryLight,
  },
  pressed: {
    opacity: 0.75,
  },
  staffCheckbox: {
    width: 20,
    height: 20,
    borderRadius: theme.radii.xs,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderDark,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  staffCheckboxChecked: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primary,
  },
  staffOptionInfo: {
    flex: 1,
    gap: 2,
  },
  staffOptionMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
});
