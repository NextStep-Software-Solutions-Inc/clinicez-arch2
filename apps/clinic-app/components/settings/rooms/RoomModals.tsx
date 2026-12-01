import React from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Input from '../../ui/Input';
import Modal from '../../ui/Modal';
import Chip from '../../ui/Chip';
import { theme } from '../../../constants/theme';
import { FieldGroup, FormError } from '../common';
import type {
  ClinicRoom,
  ClinicRoomType,
  StaffMember,
} from '../../../services/clinicService';
import { ROOM_TYPES, getRoomTypeMeta } from './RoomCardItem';
import RoomStaffPicker from './RoomStaffPicker';

export function validateRoomName(
  rawName: string,
  existingRooms: ClinicRoom[],
  editingRoomId?: string
): string | undefined {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return 'Room or station name is required.';
  }
  const normalized = trimmed.toLowerCase();
  const isDuplicate = existingRooms.some(
    (room) =>
      room.id !== editingRoomId &&
      room.name.trim().toLowerCase() === normalized
  );
  if (isDuplicate) {
    return 'A room or station with this name already exists.';
  }
  return undefined;
}

export interface RoomFormModalProps {
  visible: boolean;
  editingRoom: ClinicRoom | null;
  name: string;
  onChangeName: (val: string) => void;
  nameTouched: boolean;
  onBlurName: () => void;
  code: string;
  onChangeCode: (val: string) => void;
  roomType: ClinicRoomType;
  onChangeRoomType: (type: ClinicRoomType) => void;
  description: string;
  onChangeDescription: (val: string) => void;
  isActive: boolean;
  onChangeIsActive: (active: boolean) => void;
  selectedStaffIds: string[];
  onToggleStaffId: (staffId: string) => void;
  eligibleStaff: StaffMember[];
  allRooms: ClinicRoom[];
  saving: boolean;
  formError: string | null;
  onClose: () => void;
  onSave: () => void;
}

export function RoomFormModal({
  visible,
  editingRoom,
  name,
  onChangeName,
  nameTouched,
  onBlurName,
  code,
  onChangeCode,
  roomType,
  onChangeRoomType,
  description,
  onChangeDescription,
  isActive,
  onChangeIsActive,
  selectedStaffIds,
  onToggleStaffId,
  eligibleStaff,
  allRooms,
  saving,
  formError,
  onClose,
  onSave,
}: RoomFormModalProps) {
  const selectedTypeMeta = getRoomTypeMeta(roomType);
  const nameValidationError = validateRoomName(name, allRooms, editingRoom?.id);
  const visibleNameError =
    nameTouched || name.trim().length > 0 ? nameValidationError : undefined;
  const isSubmitDisabled = saving || Boolean(nameValidationError);

  return (
    <Modal
      visible={visible}
      onClose={() => !saving && onClose()}
      title={editingRoom ? `Edit ${editingRoom.name}` : 'Add Clinic Room / Station'}
      subtitle="Rooms appear as filter tabs in Consultations and can be assigned to Doctors and Nurses"
      maxWidth={540}
      footer={
        <>
          <Button
            title="Cancel"
            variant="ghost"
            onPress={onClose}
            disabled={saving}
          />
          <Button
            title={editingRoom ? 'Save Changes' : 'Create Room'}
            icon={editingRoom ? 'save' : 'plus'}
            onPress={onSave}
            loading={saving}
            disabled={isSubmitDisabled}
          />
        </>
      }
    >
      <View style={styles.modalBody}>
        {formError ? <FormError message={formError} /> : null}

        <View style={styles.formRow}>
          <View style={styles.flexWide}>
            <Input
              label="Room / Station Name"
              required
              value={name}
              onChangeText={onChangeName}
              onBlur={onBlurName}
              error={visibleNameError}
              placeholder="e.g. Room 3, Dental Suite, Pedia Room"
            />
          </View>
          <View style={styles.flexNarrow}>
            <Input
              label="Short Code"
              value={code}
              onChangeText={onChangeCode}
              placeholder="e.g. RM-3"
            />
          </View>
        </View>

        <FieldGroup label="Station Purpose / Type">
          <View style={styles.chipRow}>
            {ROOM_TYPES.map((rt) => (
              <Chip
                key={rt.type}
                label={rt.label}
                size="sm"
                active={roomType === rt.type}
                onPress={() => onChangeRoomType(rt.type)}
              />
            ))}
          </View>
          <ThemedText variant="caption" color={theme.colors.textSecondary}>
            {selectedTypeMeta.helper}
          </ThemedText>
        </FieldGroup>

        <Input
          label="Description (Optional)"
          value={description}
          onChangeText={onChangeDescription}
          placeholder="e.g. Ground floor consultation room with ultrasound"
        />

        <FieldGroup label="Assigned Staff (Doctors & Nurses — Optional)">
          <ThemedText variant="caption" color={theme.colors.textSecondary}>
            Select which Doctors or Nurses are stationed in this room. You can also manage assignments from the Staff Directory.
          </ThemedText>
          <RoomStaffPicker
            eligibleStaff={eligibleStaff}
            allRooms={allRooms}
            selectedStaffIds={selectedStaffIds}
            onToggleStaffId={onToggleStaffId}
            targetRoomId={editingRoom?.id}
          />
        </FieldGroup>

        {editingRoom ? (
          <FieldGroup label="Status">
            <View style={styles.chipRow}>
              <Chip
                label="Active"
                size="sm"
                active={isActive}
                onPress={() => onChangeIsActive(true)}
              />
              <Chip
                label="Inactive"
                size="sm"
                active={!isActive}
                onPress={() => onChangeIsActive(false)}
              />
            </View>
          </FieldGroup>
        ) : null}
      </View>
    </Modal>
  );
}

export interface RoomAssignStaffModalProps {
  room: ClinicRoom | null;
  selectedStaffIds: string[];
  onToggleStaffId: (staffId: string) => void;
  eligibleStaff: StaffMember[];
  allRooms: ClinicRoom[];
  saving: boolean;
  onClose: () => void;
  onSave: () => void;
}

export function RoomAssignStaffModal({
  room,
  selectedStaffIds,
  onToggleStaffId,
  eligibleStaff,
  allRooms,
  saving,
  onClose,
  onSave,
}: RoomAssignStaffModalProps) {
  return (
    <Modal
      visible={Boolean(room)}
      onClose={() => !saving && onClose()}
      title={room ? `Assign Staff — ${room.name}` : 'Assign Staff'}
      subtitle="Select the Doctors or Nurses stationed in this room. Changes sync automatically with the Staff Directory."
      maxWidth={500}
      footer={
        <>
          <Button
            title="Cancel"
            variant="ghost"
            onPress={onClose}
            disabled={saving}
          />
          <Button
            title="Save Staff Assignment"
            icon="save"
            onPress={onSave}
            loading={saving}
            disabled={saving}
          />
        </>
      }
    >
      <View style={styles.modalBody}>
        <RoomStaffPicker
          eligibleStaff={eligibleStaff}
          allRooms={allRooms}
          selectedStaffIds={selectedStaffIds}
          onToggleStaffId={onToggleStaffId}
          targetRoomId={room?.id}
        />
      </View>
    </Modal>
  );
}

export interface RoomDeleteModalProps {
  room: ClinicRoom | null;
  deleting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function RoomDeleteModal({
  room,
  deleting,
  onClose,
  onConfirm,
}: RoomDeleteModalProps) {
  return (
    <Modal
      visible={Boolean(room)}
      onClose={() => !deleting && onClose()}
      title="Remove Room / Station?"
      subtitle={
        room
          ? `Are you sure you want to remove "${room.name}"? Any staff assigned to this room will be set to Unassigned / Floating.`
          : ''
      }
      maxWidth={440}
      footer={
        <>
          <Button
            title="Cancel"
            variant="ghost"
            onPress={onClose}
            disabled={deleting}
          />
          <Button
            title="Remove Room"
            variant="danger"
            icon="trash"
            onPress={onConfirm}
            loading={deleting}
            disabled={deleting}
          />
        </>
      }
    >
      <View style={styles.modalBody}>
        <ThemedText variant="small" color={theme.colors.textSecondary}>
          Historical consultations and queue records will remain intact.
        </ThemedText>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalBody: {
    gap: theme.spacing.md,
  },
  formRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  flexWide: {
    flex: 2,
    minWidth: 200,
  },
  flexNarrow: {
    flex: 1,
    minWidth: 120,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
});
