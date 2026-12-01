import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Card, CardContent, CardHeader, EmptyState, ErrorState, SkeletonList } from '../ui';
import { theme } from '../../constants/theme';
import SignatureSpecimenModal from './SignatureSpecimenModal';
import { DoctorRosterCalendarModal } from '../roster/DoctorRosterCalendarModal';
import {
  buildStaffOverflowMenuItems,
  DUPLICATE_STAFF_EMAIL_ERROR,
  findDuplicateStaffByEmail,
  STRICT_EMAIL_REGEX,
  validateAddStaffDuplicateEmail,
  validateResetPasswordPolicy,
  validateStaffEmailField,
  validateStaffNameField,
  validateStaffPrcField,
  type BuildStaffOverflowMenuParams,
} from './staff/staffManagementHelpers';
import {
  useStaffManagementState,
  type StaffManagementTabProps,
} from './staff/useStaffManagementState';
import StaffRosterToolbar from './staff/StaffRosterToolbar';
import StaffRosterList from './staff/StaffRosterList';
import StaffFormModal from './staff/StaffFormModal';
import StaffPasswordAndInviteModals from './staff/StaffPasswordAndInviteModals';

export {
  buildStaffOverflowMenuItems,
  DUPLICATE_STAFF_EMAIL_ERROR,
  findDuplicateStaffByEmail,
  STRICT_EMAIL_REGEX,
  validateAddStaffDuplicateEmail,
  validateResetPasswordPolicy,
  validateStaffEmailField,
  validateStaffNameField,
  validateStaffPrcField,
  type BuildStaffOverflowMenuParams,
  type StaffManagementTabProps,
};

export default function StaffManagementTab(props: StaffManagementTabProps) {
  const {
    staff,
    staffLoadError,
    showSkeletons,
    activeStaffCount,
    maxStaffSeats,
    onRefreshStaff,
    platformVerificationStatus,
    onRefreshVerificationState,
  } = props;

  const state = useStaffManagementState(props);

  return (
    <View style={styles.container}>
      <Card testID="staff-management-tab">
        <CardHeader
          icon="staff"
          title="Team Roster"
          subtitle={
            showSkeletons
              ? undefined
              : maxStaffSeats != null
              ? `Staff seats used: ${activeStaffCount} of ${maxStaffSeats}`
              : `Active staff members: ${activeStaffCount}`
          }
          rightAction={
            <View style={[styles.headerActionsRow, state.isCompact && styles.headerActionsRowMobile]}>
              <Button
                title="Weekly Schedules"
                icon="calendar"
                variant="secondary"
                size="sm"
                style={state.isCompact ? styles.flexBtn : undefined}
                onPress={() => {
                  state.setRosterDoctorId(state.doctors[0]?.id);
                  state.setRosterModalVisible(true);
                }}
              />
              <Button
                title="Add staff member"
                icon="plus"
                size="sm"
                style={state.isCompact ? styles.flexBtn : undefined}
                onPress={state.handleOpenAddModal}
                disabled={maxStaffSeats != null && activeStaffCount >= maxStaffSeats}
              />
            </View>
          }
        />

        <CardContent>
          {showSkeletons ? (
            <SkeletonList rows={3} />
          ) : staffLoadError ? (
            <ErrorState
              compact
              title="Could not load clinic staff"
              message={staffLoadError}
              onRetry={onRefreshStaff}
            />
          ) : staff.length === 0 ? (
            <EmptyState
              icon="staff"
              title="No staff members added yet"
              description="Add doctors, nurses, receptionists, and cashiers so they can sign in and care for patients."
              actionTitle="Add first staff member"
              onAction={state.handleOpenAddModal}
            />
          ) : (
            <View style={styles.rosterContentStack}>
              {StaffRosterToolbar(state.toolbarProps)}
              {StaffRosterList(state.rosterListProps)}
            </View>
          )}
        </CardContent>
      </Card>

      {state.formModalProps ? StaffFormModal(state.formModalProps) : null}
      {StaffPasswordAndInviteModals(state.auxiliaryModalsProps)}

      {state.signatureModalVisible ? (
        <SignatureSpecimenModal
          visible={state.signatureModalVisible}
          onClose={() => state.setSignatureModalVisible(false)}
          initialSignature={state.signatureSpecimen}
          initialMode={state.defaultSignatureMode}
          doctorName={state.previewDoctorName}
          credentials={{
            specialty: state.specialty,
            prc: state.prc,
            ptr: state.ptr,
            s2: state.s2,
            pan: state.pan,
          }}
          onSave={(newSig, newMode) => {
            state.setSignatureSpecimen(newSig);
            state.setDefaultSignatureMode(newMode);
          }}
        />
      ) : null}

      {state.rosterModalVisible ? (
        <DoctorRosterCalendarModal
          visible={state.rosterModalVisible}
          onClose={() => state.setRosterModalVisible(false)}
          doctors={state.doctors}
          initialDoctorId={state.rosterDoctorId}
          platformVerificationStatus={platformVerificationStatus}
          onRefreshVerificationState={onRefreshVerificationState}
          onAddStaff={() => {
            state.setRosterModalVisible(false);
            state.handleOpenAddModal();
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.lg,
  },
  headerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  headerActionsRowMobile: {
    width: '100%',
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  rosterContentStack: {
    gap: theme.spacing.md,
  },
  flexBtn: {
    flex: 1,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
});
