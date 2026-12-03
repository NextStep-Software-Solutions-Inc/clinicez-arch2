import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { ThemedText } from '../../ui';
import { theme } from '../../../constants/theme';
import type { ClinicRoom, StaffRole } from '../../../services/clinicService';
import { Chip, FieldGroup } from '../common';

export interface StaffRoomAssignmentSelectorProps {
  role: StaffRole;
  rooms: ClinicRoom[];
  activeRoomsForRole: ClinicRoom[];
  assignedRoomIds: string[];
  onChangeAssignedRoomIds: React.Dispatch<React.SetStateAction<string[]>>;
}

export default function StaffRoomAssignmentSelector({
  role,
  rooms,
  activeRoomsForRole,
  assignedRoomIds,
  onChangeAssignedRoomIds,
}: StaffRoomAssignmentSelectorProps) {
  if ((role !== 'Doctor' && role !== 'Nurse') || activeRoomsForRole.length === 0) {
    return null;
  }

  const resolveRoomName = (roomId: string) =>
    (rooms || []).find((r) => r.id === roomId)?.name ||
    activeRoomsForRole.find((r) => r.id === roomId)?.name ||
    'Assigned Room';

  return (
    <FieldGroup label="Assigned Room / Station (Optional)">
      <ThemedText variant="caption" color={theme.colors.textMuted}>
        {role === 'Doctor'
          ? 'Optional. Patients checked in to this doctor will automatically be routed to their assigned room.'
          : 'Optional. Nurses assigned to a Treatment Room or Triage Station default to that station on login.'}
      </ThemedText>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        nestedScrollEnabled
        contentContainerStyle={styles.chipScrollRow}
      >
        <Chip
          label="Unassigned / Floating"
          active={assignedRoomIds.length === 0}
          onPress={() => onChangeAssignedRoomIds([])}
        />
        {activeRoomsForRole.map((room) => {
          const isSelected = assignedRoomIds.includes(room.id);
          return (
            <Chip
              key={room.id}
              label={`${room.name} (${room.type})`}
              active={isSelected}
              onPress={() => {
                onChangeAssignedRoomIds((prev) =>
                  prev.includes(room.id)
                    ? prev.filter((id) => id !== room.id)
                    : [...prev, room.id],
                );
              }}
            />
          );
        })}
      </ScrollView>

      {assignedRoomIds.length > 1 ? (
        <View style={styles.primaryRoomBlock}>
          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
            Primary / Default Room (tap to change):
          </ThemedText>
          <View style={styles.primaryRoomRow}>
            {assignedRoomIds.map((roomId, idx) => {
              const roomName = resolveRoomName(roomId);
              const isPrimary = idx === 0;
              return (
                <Chip
                  key={roomId}
                  label={isPrimary ? `${roomName} (Primary)` : roomName}
                  active={isPrimary}
                  onPress={() => {
                    if (!isPrimary) {
                      onChangeAssignedRoomIds((prev) => [
                        roomId,
                        ...prev.filter((id) => id !== roomId),
                      ]);
                    }
                  }}
                />
              );
            })}
          </View>
        </View>
      ) : null}

      {assignedRoomIds.length === 1 ? (
        <View style={styles.singlePrimaryRow}>
          <ThemedText variant="caption" color={theme.colors.textSecondary}>
            Primary / Default Room:{' '}
            <ThemedText variant="captionBold" color={theme.colors.primary}>
              {resolveRoomName(assignedRoomIds[0])}
            </ThemedText>
          </ThemedText>
        </View>
      ) : null}
    </FieldGroup>
  );
}

const styles = StyleSheet.create({
  chipScrollRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
  },
  primaryRoomBlock: {
    marginTop: theme.spacing.xs,
    gap: theme.spacing.xs,
  },
  primaryRoomRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  singlePrimaryRow: {
    marginTop: theme.spacing.xs,
  },
});
