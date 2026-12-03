import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Badge, Icon, ThemedText } from '../../ui';
import { theme } from '../../../constants/theme';
import type { StaffRole } from '../../../services/clinicService';
import type { RoleOption } from '../../../services/roleUtils';
import { Chip, FieldGroup } from '../common';

export interface StaffRoleAccessSelectorProps {
  mode: 'add' | 'edit';
  role: StaffRole;
  selectedRoleOption: RoleOption;
  systemRoleOptions: RoleOption[];
  customRoleOptions: RoleOption[];
  isEditingSelf: boolean;
  isSoleActiveAdmin: boolean;
  onSelectArchetype: (role: StaffRole) => void;
  onSelectRole: (option: RoleOption) => void;
}

const ARCHETYPE_ROLES: ReadonlyArray<StaffRole> = [
  'Doctor',
  'Nurse',
  'Receptionist',
  'Cashier',
  'Admin',
];

export default function StaffRoleAccessSelector({
  mode,
  role,
  selectedRoleOption,
  systemRoleOptions,
  customRoleOptions,
  isEditingSelf,
  isSoleActiveAdmin,
  onSelectArchetype,
  onSelectRole,
}: StaffRoleAccessSelectorProps) {
  const lockSelf = mode === 'edit' && isEditingSelf;
  const lockSoleAdmin = mode === 'edit' && isSoleActiveAdmin;

  return (
    <>
      <View style={styles.roleSelectionGroup}>
        <FieldGroup label="Staff Role *">
          {lockSelf ? (
            <View style={styles.selfRoleNoticeBox}>
              <Icon name="shield" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.flex1}>
                You cannot change your own clinic role. Ask another clinic administrator to update your role.
              </ThemedText>
            </View>
          ) : (
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Choose their clinic role (doctors require a PRC license number; doctors and nurses can be assigned to rooms).
            </ThemedText>
          )}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            nestedScrollEnabled
            contentContainerStyle={styles.chipScrollRow}
          >
            {ARCHETYPE_ROLES.map((cat) => (
              <Chip
                key={cat}
                label={cat}
                active={role === cat}
                disabled={lockSelf}
                onPress={() => onSelectArchetype(cat)}
              />
            ))}
          </ScrollView>
        </FieldGroup>
      </View>

      <View style={styles.roleSelectionGroup}>
        <FieldGroup label="Access Level *">
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            Choose what this staff member can view and manage in the clinic.
          </ThemedText>

          {lockSoleAdmin ? (
            <View style={styles.systemNotice}>
              <Icon name="shield" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.flex1}>
                Primary Clinic Administrator: Each clinic must keep at least one active Clinic Administrator.
              </ThemedText>
            </View>
          ) : null}

          <View style={styles.roleSubgroup}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Standard Roles
            </ThemedText>
            <View style={styles.chipWrapRow}>
              {systemRoleOptions.map((r) => (
                <Chip
                  key={r.id}
                  label={r.displayName}
                  active={selectedRoleOption.id === r.id}
                  disabled={lockSelf || (lockSoleAdmin && r.name !== 'Clinic Administrator')}
                  onPress={() => onSelectRole(r)}
                />
              ))}
            </View>
          </View>

          {customRoleOptions.length > 0 ? (
            <View style={styles.roleSubgroup}>
              <View style={styles.customRoleHeader}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                  Custom Roles
                </ThemedText>
                <Badge label={`${customRoleOptions.length} Custom`} variant="purple" size="sm" />
              </View>
              <View style={styles.chipWrapRow}>
                {customRoleOptions.map((r) => (
                  <Chip
                    key={r.id}
                    label={r.displayName}
                    active={selectedRoleOption.id === r.id}
                    disabled={lockSelf || lockSoleAdmin}
                    onPress={() => onSelectRole(r)}
                  />
                ))}
              </View>
            </View>
          ) : null}

          {selectedRoleOption.description ? (
            <View style={styles.roleDescriptionBox}>
              <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
              <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.flex1}>
                {selectedRoleOption.description}
              </ThemedText>
            </View>
          ) : null}
        </FieldGroup>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  roleSelectionGroup: {
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.sm,
  },
  roleSubgroup: {
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  customRoleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  roleDescriptionBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.surfaceMuted,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    marginTop: theme.spacing.xs,
  },
  selfRoleNoticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.primaryLight,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primary,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    marginTop: theme.spacing.xs,
  },
  systemNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    marginTop: theme.spacing.xs,
  },
  chipScrollRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
  },
  chipWrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
  },
  flex1: {
    flex: 1,
  },
});
