import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import { Card, CardHeader, CardContent } from '../ui/Card';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import { SkeletonList } from '../ui/Skeleton';
import { notify } from '../../utils/feedback';
import {
  clinicService,
  type ClinicRoom,
  type ClinicRoomType,
  type StaffMember,
} from '../../services/clinicService';
import { useClinic } from '../../context/ClinicContext';
import { useStaff } from '../../context/StaffContext';
import { theme } from '../../constants/theme';
import RoomCardItem, { formatStaffDisplayName } from './rooms/RoomCardItem';
import {
  RoomFormModal,
  RoomAssignStaffModal,
  RoomDeleteModal,
  validateRoomName,
} from './rooms/RoomModals';

export function ClinicRoomsSettingsCard() {
  const { width } = useWindowDimensions();
  const { rooms: contextRooms = [], refreshRooms } = useClinic();
  const { staff: contextStaff = [], reload: reloadStaff } = useStaff();

  const [allRooms, setAllRooms] = useState<ClinicRoom[]>(() =>
    Array.isArray(contextRooms) ? contextRooms : []
  );
  const [staffList, setStaffList] = useState<StaffMember[]>(() =>
    Array.isArray(contextStaff) ? contextStaff : []
  );
  const [loading, setLoading] = useState(false);
  const [isReordering, setIsReordering] = useState(false);

  // Add / Edit Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<ClinicRoom | null>(null);
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [code, setCode] = useState('');
  const [roomType, setRoomType] = useState<ClinicRoomType>('Consultation');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [selectedStaffIds, setSelectedStaffIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Quick Assign Staff Modal state
  const [assigningRoom, setAssigningRoom] = useState<ClinicRoom | null>(null);
  const [assignStaffIds, setAssignStaffIds] = useState<string[]>([]);
  const [savingAssign, setSavingAssign] = useState(false);

  // Delete confirmation state
  const [deletingRoom, setDeletingRoom] = useState<ClinicRoom | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadAllRooms = useCallback(async () => {
    setLoading(true);
    try {
      const [[list], [staffRes]] = await Promise.all([
        clinicService.getRooms(false),
        clinicService.getStaff(undefined, true),
      ]);
      if (Array.isArray(list)) {
        setAllRooms(list);
      } else {
        setAllRooms(Array.isArray(contextRooms) ? contextRooms : []);
      }
      if (Array.isArray(staffRes)) {
        setStaffList(staffRes);
      } else if (Array.isArray(contextStaff) && contextStaff.length > 0) {
        setStaffList(contextStaff);
      }
    } catch {
      setAllRooms(Array.isArray(contextRooms) ? contextRooms : []);
    } finally {
      setLoading(false);
    }
  }, [contextRooms, contextStaff]);

  useEffect(() => {
    void loadAllRooms();
  }, [loadAllRooms]);

  const eligibleClinicalStaff = useMemo(
    () =>
      (Array.isArray(staffList) ? staffList : []).filter(
        (s) => s.isActive && (s.role === 'Doctor' || s.role === 'Nurse')
      ),
    [staffList]
  );

  const sortedRooms = useMemo(
    () => [...allRooms].sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0)),
    [allRooms]
  );

  const columnCount =
    width >= theme.breakpoints.wide ? 3 : width >= theme.breakpoints.tablet ? 2 : 1;
  const slotWidth =
    columnCount === 3 ? '33.3333%' : columnCount === 2 ? '50%' : '100%';

  const getInitialAssignedIdsForRoom = useCallback(
    (room: ClinicRoom): string[] => {
      if (Array.isArray(room.assignedStaffIds) && room.assignedStaffIds.length > 0) {
        return [...room.assignedStaffIds];
      }
      return eligibleClinicalStaff
        .filter((s) => s.assignedRoomIds?.includes(room.id) || s.assignedRoomId === room.id)
        .map((s) => s.id);
    },
    [eligibleClinicalStaff]
  );

  const getRoomStaffSummary = useCallback(
    (room: ClinicRoom): string => {
      if (Array.isArray(room.assignedStaffNames) && room.assignedStaffNames.length > 0) {
        return room.assignedStaffNames.join(', ');
      }
      const matched = eligibleClinicalStaff
        .filter((s) => s.assignedRoomIds?.includes(room.id) || s.assignedRoomId === room.id)
        .map(formatStaffDisplayName);
      if (matched.length > 0) return matched.join(', ');
      if ((room.assignedStaffCount ?? 0) > 0) return `${room.assignedStaffCount} staff assigned`;
      return 'No fixed staff';
    },
    [eligibleClinicalStaff]
  );

  const toggleStaffId = (
    staffId: string,
    setter: React.Dispatch<React.SetStateAction<string[]>>
  ) => {
    setter((prev) =>
      prev.includes(staffId) ? prev.filter((id) => id !== staffId) : [...prev, staffId]
    );
  };

  const handleReorderRooms = async (newOrderedIds: string[]) => {
    if (isReordering) return;
    const previousRooms = [...allRooms];
    const byId = new Map(allRooms.map((r) => [r.id, r]));
    const optimisticRooms: ClinicRoom[] = [];
    newOrderedIds.forEach((id, idx) => {
      const found = byId.get(id);
      if (found) optimisticRooms.push({ ...found, displayOrder: idx + 1 });
    });
    setAllRooms(optimisticRooms);
    setIsReordering(true);

    try {
      const [, err] = await clinicService.reorderRooms(newOrderedIds);
      if (err) {
        setAllRooms(previousRooms);
        notify.error(err.message || 'Unable to save room order.');
        return;
      }
      await Promise.all([loadAllRooms(), refreshRooms?.()]);
      notify.success('Room order updated.');
    } catch (e) {
      setAllRooms(previousRooms);
      notify.error(e instanceof Error ? e.message : 'Unable to save room order.');
    } finally {
      setIsReordering(false);
    }
  };

  const handleMoveEarlier = (roomId: string) => {
    const idx = sortedRooms.findIndex((r) => r.id === roomId);
    if (idx <= 0 || isReordering) return;
    const ids = sortedRooms.map((r) => r.id);
    const [moved] = ids.splice(idx, 1);
    ids.splice(idx - 1, 0, moved);
    void handleReorderRooms(ids);
  };

  const handleMoveLater = (roomId: string) => {
    const idx = sortedRooms.findIndex((r) => r.id === roomId);
    if (idx < 0 || idx >= sortedRooms.length - 1 || isReordering) return;
    const ids = sortedRooms.map((r) => r.id);
    const [moved] = ids.splice(idx, 1);
    ids.splice(idx + 1, 0, moved);
    void handleReorderRooms(ids);
  };

  const openAddModal = () => {
    setEditingRoom(null);
    setName('');
    setNameTouched(false);
    setCode('');
    setRoomType('Consultation');
    setDescription('');
    setIsActive(true);
    setSelectedStaffIds([]);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (room: ClinicRoom) => {
    setEditingRoom(room);
    setName(room.name);
    setNameTouched(false);
    setCode(room.code ?? '');
    setRoomType(room.type);
    setDescription(room.description ?? '');
    setIsActive(room.isActive);
    setSelectedStaffIds(getInitialAssignedIdsForRoom(room));
    setFormError(null);
    setModalOpen(true);
  };

  const openAssignStaffModal = (room: ClinicRoom) => {
    setAssigningRoom(room);
    setAssignStaffIds(getInitialAssignedIdsForRoom(room));
  };

  const handleSaveRoom = async () => {
    setNameTouched(true);
    const nameError = validateRoomName(name, allRooms, editingRoom?.id);
    if (nameError) {
      setFormError(nameError);
      return;
    }

    const trimmedName = name.trim();
    setSaving(true);
    setFormError(null);
    try {
      if (editingRoom) {
        const [, err] = await clinicService.updateRoom(editingRoom.id, {
          name: trimmedName,
          code: code.trim() || undefined,
          type: roomType,
          description: description.trim() || undefined,
          displayOrder: editingRoom.displayOrder,
          isActive,
          assignedStaffIds: selectedStaffIds,
        });
        if (err) {
          setFormError(err.message || 'Unable to update room.');
          return;
        }
        notify.success(`Updated "${trimmedName}".`);
      } else {
        const nextOrder =
          sortedRooms.length > 0
            ? Math.max(...sortedRooms.map((r) => r.displayOrder ?? 0)) + 1
            : 1;
        const [, err] = await clinicService.createRoom({
          name: trimmedName,
          code: code.trim() || undefined,
          type: roomType,
          description: description.trim() || undefined,
          displayOrder: nextOrder,
          assignedStaffIds: selectedStaffIds,
        });
        if (err) {
          setFormError(err.message || 'Unable to create room.');
          return;
        }
        notify.success(`Created "${trimmedName}".`);
      }

      setModalOpen(false);
      await Promise.all([loadAllRooms(), refreshRooms?.(), reloadStaff?.()]);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to save room.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAssignStaff = async () => {
    if (!assigningRoom) return;
    setSavingAssign(true);
    try {
      const [, err] = await clinicService.updateRoom(assigningRoom.id, {
        name: assigningRoom.name,
        code: assigningRoom.code,
        type: assigningRoom.type,
        description: assigningRoom.description,
        displayOrder: assigningRoom.displayOrder,
        isActive: assigningRoom.isActive,
        assignedStaffIds: assignStaffIds,
      });
      if (err) {
        notify.error(err.message || 'Unable to update staff assignment.');
        return;
      }
      notify.success(`Updated staff assigned to "${assigningRoom.name}".`);
      setAssigningRoom(null);
      await Promise.all([loadAllRooms(), refreshRooms?.(), reloadStaff?.()]);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : 'Unable to update staff assignment.');
    } finally {
      setSavingAssign(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingRoom) return;
    setDeleting(true);
    try {
      const [, err] = await clinicService.deleteRoom(deletingRoom.id);
      if (err) {
        notify.error(err.message || 'Unable to delete room.');
        return;
      }
      notify.success(`Removed "${deletingRoom.name}".`);
      setDeletingRoom(null);
      await Promise.all([loadAllRooms(), refreshRooms?.(), reloadStaff?.()]);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : 'Unable to delete room.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Card testID="clinic-rooms-settings-card">
        <CardHeader
          icon="grid"
          title="Clinic Rooms & Stations"
          subtitle="Configure consultation rooms, triage stations, and procedure rooms. Use the order arrows to arrange how stations appear across Consultations, Check-In, and TV Display."
          rightAction={
            <Button
              title="Add Room / Station"
              icon="plus"
              size="sm"
              onPress={openAddModal}
            />
          }
        />
        <CardContent>
          {loading && sortedRooms.length === 0 ? (
            <SkeletonList rows={3} />
          ) : sortedRooms.length === 0 ? (
            <EmptyState
              icon="clinic"
              title="No rooms or stations configured"
              description="Add consultation rooms, a triage station, or a treatment room to organize patient flow."
              actionTitle="Add Room / Station"
              onAction={openAddModal}
            />
          ) : (
            <View style={styles.responsiveGrid} testID="clinic-rooms-grid">
              {sortedRooms.map((room, index) => (
                <View
                  key={room.id}
                  style={[styles.gridSlot, { width: slotWidth }]}
                >
                  <RoomCardItem
                    room={room}
                    index={index}
                    totalCount={sortedRooms.length}
                    staffSummary={getRoomStaffSummary(room)}
                    isReordering={isReordering}
                    onMoveEarlier={handleMoveEarlier}
                    onMoveLater={handleMoveLater}
                    onAssignStaff={openAssignStaffModal}
                    onEdit={openEditModal}
                    onDelete={setDeletingRoom}
                  />
                </View>
              ))}
            </View>
          )}
        </CardContent>
      </Card>

      <RoomFormModal
        visible={modalOpen}
        editingRoom={editingRoom}
        name={name}
        onChangeName={(val) => {
          setName(val);
          if (formError) setFormError(null);
        }}
        nameTouched={nameTouched}
        onBlurName={() => setNameTouched(true)}
        code={code}
        onChangeCode={setCode}
        roomType={roomType}
        onChangeRoomType={setRoomType}
        description={description}
        onChangeDescription={setDescription}
        isActive={isActive}
        onChangeIsActive={setIsActive}
        selectedStaffIds={selectedStaffIds}
        onToggleStaffId={(id) => toggleStaffId(id, setSelectedStaffIds)}
        eligibleStaff={eligibleClinicalStaff}
        allRooms={sortedRooms}
        saving={saving}
        formError={formError}
        onClose={() => setModalOpen(false)}
        onSave={handleSaveRoom}
      />

      <RoomAssignStaffModal
        room={assigningRoom}
        selectedStaffIds={assignStaffIds}
        onToggleStaffId={(id) => toggleStaffId(id, setAssignStaffIds)}
        eligibleStaff={eligibleClinicalStaff}
        allRooms={sortedRooms}
        saving={savingAssign}
        onClose={() => setAssigningRoom(null)}
        onSave={handleSaveAssignStaff}
      />

      <RoomDeleteModal
        room={deletingRoom}
        deleting={deleting}
        onClose={() => setDeletingRoom(null)}
        onConfirm={handleConfirmDelete}
      />
    </>
  );
}

export default ClinicRoomsSettingsCard;

const styles = StyleSheet.create({
  responsiveGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'stretch',
    marginHorizontal: -theme.spacing.sm,
    marginVertical: -theme.spacing.sm,
  },
  gridSlot: {
    padding: theme.spacing.sm,
    minWidth: 0,
  },
});
