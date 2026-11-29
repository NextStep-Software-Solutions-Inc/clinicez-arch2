import React from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Chip from '../ui/Chip';
import { theme } from '../../constants/theme';
import { StaffMember, ClinicRoom } from '../../services/clinicService';

export interface QueueRoutingSelectorProps {
  selectedDoctorId: string;
  onSelectDoctor: (doctorId: string) => void;
  selectedRoomId: string;
  onSelectRoom: (roomId: string) => void;
  activeDoctors: StaffMember[];
  activeRooms: ClinicRoom[];
  formatStaffName: (staff: StaffMember) => string;
  doctorLabel?: string;
  roomLabel?: string;
  anyDoctorLabel?: string;
  autoRoomLabel?: string;
  disabled?: boolean;
}

export const QueueRoutingSelector: React.FC<QueueRoutingSelectorProps> = ({
  selectedDoctorId,
  onSelectDoctor,
  selectedRoomId,
  onSelectRoom,
  activeDoctors,
  activeRooms,
  formatStaffName,
  doctorLabel = 'Attending Doctor (Optional)',
  roomLabel = 'Room / Station (Optional)',
  anyDoctorLabel = 'Any Available Doctor',
  autoRoomLabel = 'Auto-assign',
  disabled = false,
}) => {
  const handleDoctorClick = (docId: string) => {
    if (disabled) return;
    onSelectDoctor(docId);
    if (!docId) {
      onSelectRoom('');
      return;
    }

    const doc = activeDoctors.find((d) => d.id === docId);
    const docRooms = doc?.assignedRoomIds ?? (doc?.assignedRoomId ? [doc.assignedRoomId] : []);
    if (docRooms.length > 0) {
      onSelectRoom(docRooms[0]);
    }
  };

  return (
    <View style={styles.container}>
      {/* Attending Doctor Section */}
      <View style={styles.section}>
        <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
          {doctorLabel}
        </ThemedText>
        <View style={styles.chipGrid}>
          <Chip
            label={anyDoctorLabel}
            selected={!selectedDoctorId}
            tone="primary"
            size="md"
            role="radio"
            accessibilityRole="radio"
            accessibilityLabel={anyDoctorLabel}
            disabled={disabled}
            onPress={() => handleDoctorClick('')}
          />

          {activeDoctors.map((doc) => {
            const isSelected = selectedDoctorId === doc.id;
            const docRooms =
              doc.assignedRoomNames && doc.assignedRoomNames.length > 0
                ? doc.assignedRoomNames.join(', ')
                : doc.assignedRoomName || '';
            const docLabel = `${formatStaffName(doc)}${docRooms ? ` · ${docRooms}` : ''}`;

            return (
              <Chip
                key={doc.id}
                label={docLabel}
                selected={isSelected}
                tone="primary"
                size="md"
                role="radio"
                accessibilityRole="radio"
                accessibilityLabel={docLabel}
                disabled={disabled}
                onPress={() => handleDoctorClick(doc.id)}
              />
            );
          })}
        </View>
      </View>

      {/* Room / Station Section */}
      {activeRooms.length > 0 && (
        <View style={styles.section}>
          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
            {roomLabel}
          </ThemedText>
          <View style={styles.chipGrid}>
            <Chip
              label={autoRoomLabel}
              selected={!selectedRoomId}
              tone="primary"
              size="md"
              role="radio"
              accessibilityRole="radio"
              accessibilityLabel={autoRoomLabel}
              disabled={disabled}
              onPress={() => !disabled && onSelectRoom('')}
            />

            {activeRooms.map((room) => {
              const isSelected = selectedRoomId === room.id;
              const selectedDoctor = activeDoctors.find((d) => d.id === selectedDoctorId);
              const selectedDocRooms =
                selectedDoctor?.assignedRoomIds ??
                (selectedDoctor?.assignedRoomId ? [selectedDoctor.assignedRoomId] : []);
              const isDocPrimaryRoom =
                selectedDocRooms.length > 0 && selectedDocRooms[0] === room.id;
              const isDocRoom = selectedDocRooms.includes(room.id);
              const roomDisplay = isDocPrimaryRoom
                ? `${room.name} (Primary)`
                : isDocRoom
                ? `${room.name} (Doctor's Room)`
                : room.name;

              return (
                <Chip
                  key={room.id}
                  label={roomDisplay}
                  selected={isSelected}
                  tone="primary"
                  size="md"
                  role="radio"
                  accessibilityRole="radio"
                  accessibilityLabel={roomDisplay}
                  disabled={disabled}
                  onPress={() => !disabled && onSelectRoom(room.id)}
                />
              );
            })}
          </View>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.md,
  },
  section: {
    gap: theme.spacing.xs,
  },
  chipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
});

export default QueueRoutingSelector;
