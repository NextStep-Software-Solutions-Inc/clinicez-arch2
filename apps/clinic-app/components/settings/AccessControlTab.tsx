import React, { useEffect, useMemo, useState } from 'react';
import { Platform, View, StyleSheet, Pressable } from 'react-native';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  ErrorState,
  Icon,
  Modal,
  SkeletonList,
  ThemedText,
} from '../ui';
import { theme } from '../../constants/theme';
import { webTransition } from '../../constants/motion';
import { notify } from '../../utils/feedback';
import { clinicService, ClinicRole } from '../../services/clinicService';
import { useAuth } from '../../context/AuthContext';
import { useStaff } from '../../context/StaffContext';
import { useBreakpoint } from '../../utils/useBreakpoint';
import RoleFormModal, {
  PERMISSION_LABELS,
  formatPermissionLabel,
  formatRoleDescription,
  groupPermissionsByDomain,
} from './RoleFormModal';

export { PERMISSION_LABELS, formatPermissionLabel, formatRoleDescription, groupPermissionsByDomain };

interface AccessControlTabProps {
  roles: ClinicRole[];
  onRefreshRoles: () => Promise<void>;
  loading: boolean;
}

export default function AccessControlTab({
  roles,
  onRefreshRoles,
  loading,
}: AccessControlTabProps) {
  const { isCompact } = useBreakpoint();
  const { user } = useAuth();
  const { current: currentStaff } = useStaff();
  const [availablePermissions, setAvailablePermissions] = useState<string[]>([]);
  const [loadingPermissions, setLoadingPermissions] = useState(true);
  const [selectedRole, setSelectedRole] = useState<ClinicRole | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingRole, setEditingRole] = useState<ClinicRole | null>(null);
  const [templateRole, setTemplateRole] = useState<ClinicRole | null>(null);
  const [deleteModalRole, setDeleteModalRole] = useState<ClinicRole | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingPermissions(true);
    clinicService.getPermissions().then(([perms, err]) => {
      if (!active) return;
      if (!err && perms) {
        setAvailablePermissions(perms);
      }
      setLoadingPermissions(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const activeRole = selectedRole || roles[0] || null;
  const isOwnCustomRole = Boolean(
    activeRole &&
      !activeRole.isSystem &&
      ((currentStaff?.clinicRoleId && currentStaff.clinicRoleId === activeRole.id) ||
        (user?.roleName && user.roleName === activeRole.name))
  );

  const rolePermDomains = useMemo(
    () => (activeRole ? groupPermissionsByDomain(activeRole.permissions) : []),
    [activeRole]
  );

  const handleCreateRole = async (payload: {
    name: string;
    description?: string;
    permissions: string[];
  }) => {
    const [created, err] = await clinicService.createRole(payload);
    if (err || !created) {
      throw new Error(err?.message || 'Could not create role.');
    }
    notify.success(`Custom role "${created.name}" created.`);
    await onRefreshRoles();
    setSelectedRole(created);
  };

  const handleUpdateRole = async (payload: {
    name: string;
    description?: string;
    permissions: string[];
  }) => {
    if (!editingRole) return;
    const [updated, err] = await clinicService.updateRole(editingRole.id, payload);
    if (err || !updated) {
      throw new Error(err?.message || 'Could not update role.');
    }
    notify.success(`Role "${updated.name}" updated.`);
    await onRefreshRoles();
    setSelectedRole(updated);
  };

  const handleDeleteRole = async () => {
    if (!deleteModalRole) return;
    setDeleting(true);
    const [, err] = await clinicService.deleteRole(deleteModalRole.id);
    setDeleting(false);

    if (err) {
      notify.error(err.message || 'Could not delete role.');
      return;
    }

    notify.success(`Custom role "${deleteModalRole.name}" deleted.`);
    setDeleteModalRole(null);
    if (activeRole?.id === deleteModalRole.id) {
      setSelectedRole(null);
    }
    await onRefreshRoles();
  };

  const isInitialLoading = loading || (roles.length === 0 && loadingPermissions);
  const totalPermissionsCount = availablePermissions.length || activeRole?.permissions.length || 0;

  return (
    <View style={styles.container}>
      <Card testID="access-control-tab">
        <CardHeader
          icon="shield"
          title="Clinic Roles"
          subtitle="Manage clinic roles and choose what each team member can view or update"
          rightAction={
            <View style={[styles.headerActions, isCompact && styles.headerActionsMobile]}>
              <Button
                title="Create Custom Role"
                icon="plus"
                size="sm"
                style={isCompact ? styles.flexBtn : undefined}
                disabled={isInitialLoading}
                onPress={() => {
                  setTemplateRole(null);
                  setShowCreateModal(true);
                }}
              />
              <Button
                title="Refresh"
                icon="refresh"
                variant="ghost"
                size="sm"
                style={isCompact ? styles.flexBtn : undefined}
                onPress={onRefreshRoles}
              />
            </View>
          }
        />
        <CardContent>
          {isInitialLoading ? (
            <SkeletonList rows={4} />
          ) : roles.length === 0 ? (
            <ErrorState
              title="No roles found"
              message="Default clinic roles are not available yet. Try refreshing."
              onRetry={onRefreshRoles}
            />
          ) : (
            <View style={styles.layout}>
              {/* Left Column: Roles List */}
              <View style={styles.rolesColumn}>
                <View style={styles.colHeaderRow}>
                  <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                    Roles ({roles.length})
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {roles.filter((r) => !r.isSystem).length} custom
                  </ThemedText>
                </View>

                <View style={styles.roleList}>
                  {roles.map((r) => {
                    const isSelected = activeRole?.id === r.id;
                    return (
                      <Pressable
                        key={r.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        onPress={() => setSelectedRole(r)}
                        style={({ hovered }: any) => [
                          styles.roleCard,
                          isSelected && styles.roleCardActive,
                          hovered && !isSelected && styles.roleCardHover,
                        ]}
                      >
                        <View style={styles.roleCardTop}>
                          <ThemedText variant={isSelected ? 'bodyBold' : 'body'} truncate>
                            {r.name}
                          </ThemedText>
                          <Badge
                            label={r.isSystem ? 'Default' : 'Custom'}
                            variant={r.isSystem ? 'primary' : 'success'}
                            size="xs"
                          />
                        </View>
                        <ThemedText variant="caption" color={theme.colors.textMuted} numberOfLines={2}>
                          {formatRoleDescription(r.description, 'Standard clinic role')}
                        </ThemedText>
                        <View style={styles.roleCardMeta}>
                          <ThemedText variant="caption" color={theme.colors.textSecondary}>
                            {r.permissions.length} permissions
                          </ThemedText>
                          {r.staffCount !== undefined ? (
                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                              {r.staffCount} assigned
                            </ThemedText>
                          ) : null}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* Right Column: Active Role Permissions */}
              <View style={styles.permsColumn}>
                {activeRole ? (
                  <View style={styles.activeRoleHeader}>
                    <View style={styles.activeRoleTitleRow}>
                      <View style={styles.activeRoleTitleText}>
                        <View style={styles.titleWithBadge}>
                          <ThemedText variant="title">{activeRole.name}</ThemedText>
                          <Badge
                            label={activeRole.isSystem ? 'Protected Default Role' : 'Custom Role'}
                            variant={activeRole.isSystem ? 'primary' : 'success'}
                            size="sm"
                          />
                        </View>
                        <ThemedText variant="body" color={theme.colors.textSecondary}>
                          {formatRoleDescription(activeRole.description, 'Custom clinic role')}
                        </ThemedText>
                      </View>

                      <View style={styles.roleActionBar}>
                        {activeRole.isSystem ? (
                          <Button
                            title="Clone as Custom Role"
                            icon="plus"
                            variant="secondary"
                            size="sm"
                            onPress={() => {
                              setTemplateRole(activeRole);
                              setShowCreateModal(true);
                            }}
                          />
                        ) : (
                          <>
                            <Button
                              title="Edit Role"
                              icon="edit"
                              variant="secondary"
                              size="sm"
                              disabled={isOwnCustomRole}
                              onPress={() => {
                                if (isOwnCustomRole) return;
                                setEditingRole(activeRole);
                              }}
                            />
                            <Button
                              title="Delete"
                              icon="trash"
                              variant="dangerGhost"
                              size="sm"
                              disabled={isOwnCustomRole}
                              onPress={() => {
                                if (isOwnCustomRole) return;
                                setDeleteModalRole(activeRole);
                              }}
                            />
                          </>
                        )}
                      </View>
                    </View>

                    {activeRole.isSystem ? (
                      <View style={styles.systemNotice}>
                        <Icon name="shield" size={theme.sizes.iconSm} color={theme.colors.primary} />
                        <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.flex1}>
                          Default clinic roles cannot be edited directly. Use "Clone as Custom Role" to create a tailored version.
                        </ThemedText>
                      </View>
                    ) : isOwnCustomRole ? (
                      <View style={styles.systemNotice}>
                        <Icon name="shield" size={theme.sizes.iconSm} color={theme.colors.primary} />
                        <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.flex1}>
                          You are currently assigned to this custom role and cannot modify or remove your own access.
                        </ThemedText>
                      </View>
                    ) : null}

                    <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
                      Granted Permissions ({activeRole.permissions.length} of {totalPermissionsCount})
                    </ThemedText>

                    <View style={styles.groupsContainer}>
                      {rolePermDomains.map((domain) => (
                        <View key={domain.id} style={styles.permGroup}>
                          <ThemedText variant="smallBold" color={theme.colors.text}>
                            {domain.name} ({domain.permissions.length})
                          </ThemedText>
                          <View style={styles.permChipRow}>
                            {domain.permissions.map((perm) => (
                              <Badge
                                key={perm}
                                label={formatPermissionLabel(perm)}
                                variant="neutral"
                                size="sm"
                                icon="check"
                              />
                            ))}
                          </View>
                        </View>
                      ))}
                    </View>
                  </View>
                ) : null}
              </View>
            </View>
          )}
        </CardContent>
      </Card>

      {showCreateModal ? (
        <RoleFormModal
          visible
          mode="create"
          initialRole={
            templateRole
              ? {
                  ...templateRole,
                  name: `${templateRole.name} (Copy)`,
                }
              : null
          }
          existingRoles={roles}
          availablePermissions={availablePermissions}
          onClose={() => {
            setShowCreateModal(false);
            setTemplateRole(null);
          }}
          onSave={handleCreateRole}
        />
      ) : null}

      {editingRole ? (
        <RoleFormModal
          visible
          mode="edit"
          initialRole={editingRole}
          existingRoles={roles}
          availablePermissions={availablePermissions}
          onClose={() => setEditingRole(null)}
          onSave={handleUpdateRole}
        />
      ) : null}

      {deleteModalRole ? (
        <Modal
          visible
          onClose={() => setDeleteModalRole(null)}
          title="Delete Custom Role"
          subtitle={`Are you sure you want to delete "${deleteModalRole.name}"?`}
          maxWidth={480}
          footer={
            <View style={styles.modalFooter}>
              <Button
                title="Cancel"
                variant="ghost"
                onPress={() => setDeleteModalRole(null)}
                disabled={deleting}
              />
              <Button
                title="Delete Role"
                icon="trash"
                variant="danger"
                onPress={handleDeleteRole}
                loading={deleting}
                disabled={deleteModalRole.staffCount > 0}
              />
            </View>
          }
        >
          <View style={styles.deleteModalContent}>
            {deleteModalRole.staffCount > 0 ? (
              <View style={styles.warningBox}>
                <Icon name="alertCircle" size={theme.sizes.iconMd} color={theme.colors.emergency} />
                <View style={styles.warningTextCol}>
                  <ThemedText variant="smallBold" color={theme.colors.emergency}>
                    Cannot delete this role
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {deleteModalRole.staffCount} staff member(s) are currently assigned to this role. Reassign them to another role before deleting.
                  </ThemedText>
                </View>
              </View>
            ) : (
              <ThemedText variant="body" color={theme.colors.textSecondary}>
                This permanently removes the custom role and its permission setup from the clinic.
              </ThemedText>
            )}
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.lg,
  },
  flex1: {
    flex: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  headerActionsMobile: {
    width: '100%',
    flexDirection: 'row',
    gap: theme.spacing.xs,
  },
  flexBtn: {
    flex: 1,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  layout: {
    flexDirection: 'row',
    gap: theme.spacing.lg,
    flexWrap: 'wrap',
  },
  rolesColumn: {
    flex: 1,
    minWidth: 280,
    gap: theme.spacing.sm,
  },
  permsColumn: {
    flex: 2,
    minWidth: 320,
    paddingLeft: theme.spacing.md,
    borderLeftWidth: theme.sizes.borderWidth,
    borderLeftColor: theme.colors.border,
  },
  colHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: theme.spacing.xs,
  },
  roleList: {
    gap: theme.spacing.sm,
  },
  roleCard: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    gap: theme.spacing.xs,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
    ...(webTransition(['background-color', 'border-color']) as any),
  },
  roleCardActive: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primaryLight,
  },
  roleCardHover: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderColor: theme.colors.borderDark,
  },
  roleCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
  roleCardMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: theme.spacing.xs,
  },
  activeRoleHeader: {
    gap: theme.spacing.md,
  },
  activeRoleTitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  activeRoleTitleText: {
    flex: 1,
    gap: theme.spacing.xs,
    minWidth: 240,
  },
  titleWithBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  roleActionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  systemNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.primaryLight,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
  },
  groupsContainer: {
    gap: theme.spacing.md,
  },
  permGroup: {
    gap: theme.spacing.xs,
  },
  permChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  deleteModalContent: {
    paddingVertical: theme.spacing.sm,
  },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    backgroundColor: theme.colors.emergencySubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergency,
    borderRadius: theme.radii.md,
  },
  warningTextCol: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
  },
});
