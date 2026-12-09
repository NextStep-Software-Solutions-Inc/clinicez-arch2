import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import {
  Badge,
  Button,
  Chip,
  Icon,
  Input,
  Modal,
  ThemedText,
} from '../ui';
import { theme } from '../../constants/theme';
import { ClinicRole } from '../../services/clinicService';

export const PERMISSION_LABELS: Record<string, string> = {
  'appointments:read': 'View Appointments',
  'appointments:manage': 'Manage Appointments',
  'schedules:read': 'View Doctor Schedules',
  'schedules:manage': 'Manage Doctor Schedules',
  'queue:read': 'View Patient Queue',
  'queue:check-in': 'Check In Patients',
  'queue:call': 'Call Next Patient',
  'queue:complete': 'Complete Queue Visit',
  'queue:complete-non-doctor': 'Complete Non-Doctor Visit',
  'triage:read': 'View Triage & Vitals',
  'triage:write': 'Record Triage & Vitals',
  'consultations:read': 'View Clinical Notes',
  'consultations:write': 'Write Clinical Notes',
  'consultations:sign': 'Sign Off Consultations',
  'patients:read': 'View Patient Directory',
  'patients:write': 'Add & Edit Patients',
  'patients:unlink-cloud-account': 'Unlink Patient Accounts',
  'documents:read': 'View Medical Certificates',
  'documents:issue': 'Issue Medical Certificates',
  'records:read': 'View Patient Attachments',
  'records:upload': 'Upload Patient Attachments',
  'procedures:read': 'View Nursing Procedures',
  'procedures:write': 'Record Nursing Procedures',
  'laborders:read': 'View Lab Orders',
  'laborders:write': 'Create Lab Orders',
  'labresults:review': 'Review Lab Results',
  'teleconsult:call': 'Join Video Consultations',
  'teleconsult:record': 'Record Video Consultations',
  'billing:read': 'View Invoices & Billing',
  'billing:write': 'Create Invoices & Accept Payments',
  'billing:void': 'Void Invoices & Refunds',
  'services:read': 'View Services & Prices',
  'services:manage': 'Edit Services & Prices',
  'reports:read': 'View Financial & Clinic Reports',
  'yakap:read': 'View PhilHealth YAKAP Records',
  'yakap:write': 'Record PhilHealth Checkups',
  'yakap:submit': 'Submit PhilHealth Claims',
  'philhealth.catalog.import': 'Update PhilHealth Reference Catalog',
  'staff:read': 'View Staff Directory',
  'staff:manage': 'Manage Staff Accounts',
  'roles:read': 'View Staff Roles',
  'roles:manage': 'Manage Staff Roles',
  'settings:read': 'View Clinic Settings',
  'settings:manage': 'Change Clinic Settings',
  'audit:read': 'View Activity History',
  'audit:export': 'Export Activity History',
};

const RESOURCE_FALLBACK_LABELS: Record<string, string> = {
  laborders: 'Lab Orders',
  labresults: 'Lab Results',
  yakap: 'PhilHealth YAKAP',
  philhealth: 'PhilHealth',
  teleconsult: 'Video Consultations',
  audit: 'Activity History',
  roles: 'Staff Roles',
};

const ACTION_FALLBACK_LABELS: Record<string, string> = {
  read: 'View',
  write: 'Record',
  manage: 'Manage',
  create: 'Create',
  delete: 'Delete',
  export: 'Export',
  import: 'Update',
  upload: 'Upload',
  issue: 'Issue',
  review: 'Review',
  submit: 'Submit',
  sign: 'Sign Off',
  void: 'Void',
  call: 'Call',
  complete: 'Complete',
  record: 'Record',
};

function toTitleWords(raw: string): string {
  return raw
    .split(/[-_\s.]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

export function formatPermissionLabel(permission: string): string {
  const normalized = permission.trim().toLowerCase();
  if (normalized in PERMISSION_LABELS) {
    return PERMISSION_LABELS[normalized];
  }
  const parts = normalized.split(/[:.]+/).filter(Boolean);
  if (parts.length >= 2) {
    const resourceKey = parts[0];
    const actionKey = parts[parts.length - 1];
    const middleParts = parts.slice(1, -1).map(toTitleWords);
    const resourceLabel = RESOURCE_FALLBACK_LABELS[resourceKey] || toTitleWords(resourceKey);
    const actionLabel = ACTION_FALLBACK_LABELS[actionKey] || toTitleWords(actionKey);
    return [actionLabel, resourceLabel, ...middleParts].filter(Boolean).join(' ');
  }
  return toTitleWords(permission);
}

export function formatRoleDescription(description?: string | null, fallback = 'Standard clinic role'): string {
  const text = (description || '').trim();
  if (!text) return fallback;
  return text
    .replace(/audit log forensics/gi, 'activity history reviews')
    .replace(/laboratory results ingestion/gi, 'recording lab results')
    .replace(/Role-Based Access Control \(RBAC\)/gi, 'Staff Roles & Permissions')
    .replace(/\bLaborders\b/g, 'Lab Orders');
}

export interface PermissionDomainDefinition {
  id: string;
  name: string;
  description: string;
  prefixes: string[];
}

export const PERMISSION_DOMAINS: PermissionDomainDefinition[] = [
  {
    id: 'front-desk',
    name: 'Front Desk & Queue',
    description: 'Appointments, doctor schedules, patient check-in, and waiting queue',
    prefixes: ['appointments:', 'schedules:', 'queue:'],
  },
  {
    id: 'clinical-care',
    name: 'Clinical Care & Consultations',
    description: 'Vitals, medical notes, nursing procedures, and video visits',
    prefixes: ['triage:', 'consultations:', 'procedures:', 'teleconsult:'],
  },
  {
    id: 'patient-records',
    name: 'Patients & Medical Records',
    description: 'Patient profiles, uploaded scans, and medical certificates',
    prefixes: ['patients:', 'documents:', 'records:'],
  },
  {
    id: 'lab-orders',
    name: 'Lab Orders & Results',
    description: 'Diagnostic orders, recording lab results, and physician review',
    prefixes: ['laborders:', 'labresults:'],
  },
  {
    id: 'billing-reports',
    name: 'Billing, Services & Reports',
    description: 'Invoices, payments, service pricing, and daily financial summaries',
    prefixes: ['billing:', 'services:', 'reports:'],
  },
  {
    id: 'philhealth',
    name: 'PhilHealth & YAKAP',
    description: 'Annual checkup records, claim submissions, and reference catalog updates',
    prefixes: ['yakap:', 'philhealth.'],
  },
  {
    id: 'administration',
    name: 'Team, Roles & Clinic Setup',
    description: 'Staff accounts, roles, clinic settings, and activity history reviews',
    prefixes: ['staff:', 'roles:', 'settings:', 'audit:'],
  },
];

export interface GroupedPermissionDomain {
  id: string;
  name: string;
  description: string;
  permissions: string[];
}

export function groupPermissionsByDomain(permissions: string[]): GroupedPermissionDomain[] {
  const uniquePerms = Array.from(new Set(permissions));
  const groups: GroupedPermissionDomain[] = [];
  const matched = new Set<string>();

  for (const domain of PERMISSION_DOMAINS) {
    const domainPerms = uniquePerms.filter((perm) => {
      const lower = perm.toLowerCase();
      return domain.prefixes.some((prefix) => lower.startsWith(prefix));
    });
    if (domainPerms.length > 0) {
      domainPerms.forEach((p) => matched.add(p));
      groups.push({
        id: domain.id,
        name: domain.name,
        description: domain.description,
        permissions: domainPerms,
      });
    }
  }

  const remaining = uniquePerms.filter((p) => !matched.has(p));
  if (remaining.length > 0) {
    groups.push({
      id: 'other',
      name: 'Other Clinic Actions',
      description: 'Additional clinic features and permissions',
      permissions: remaining,
    });
  }

  return groups;
}

export function validateRoleForm(params: {
  name: string;
  selectedCount: number;
  existingRoles?: Array<Pick<ClinicRole, 'id' | 'name'>>;
  editingRoleId?: string | null;
}) {
  const trimmed = params.name.trim();
  let nameError: string | null = null;
  if (!trimmed) {
    nameError = 'Role name is required.';
  } else if (params.existingRoles) {
    const normalized = trimmed.toLowerCase();
    const isDuplicate = params.existingRoles.some(
      (role) => role.id !== params.editingRoleId && role.name.trim().toLowerCase() === normalized
    );
    if (isDuplicate) {
      nameError = 'A role with this name already exists.';
    }
  }

  const permissionsError =
    params.selectedCount === 0 ? 'Select at least one permission for this role.' : null;

  return {
    nameError,
    permissionsError,
    isValid: !nameError && !permissionsError,
  };
}

export interface RoleFormModalProps {
  visible: boolean;
  mode: 'create' | 'edit';
  initialRole?: ClinicRole | null;
  existingRoles?: Array<Pick<ClinicRole, 'id' | 'name'>>;
  availablePermissions: string[];
  onClose: () => void;
  onSave: (payload: { name: string; description?: string; permissions: string[] }) => Promise<void>;
}

export default function RoleFormModal({
  visible,
  mode,
  initialRole,
  existingRoles = [],
  availablePermissions,
  onClose,
  onSave,
}: RoleFormModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedPermissions, setSelectedPermissions] = useState<Set<string>>(new Set());
  const [nameTouched, setNameTouched] = useState(false);
  const [permissionsTouched, setPermissionsTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setName(initialRole?.name ?? '');
      setDescription(initialRole?.description ?? '');
      setSelectedPermissions(new Set(initialRole?.permissions ?? []));
      setNameTouched(false);
      setPermissionsTouched(false);
      setSubmitAttempted(false);
      setSaveError(null);
      setSaving(false);
    }
  }, [visible, initialRole]);

  const validation = useMemo(
    () =>
      validateRoleForm({
        name,
        selectedCount: selectedPermissions.size,
        existingRoles,
        editingRoleId: mode === 'edit' ? initialRole?.id : null,
      }),
    [name, selectedPermissions.size, existingRoles, mode, initialRole?.id]
  );

  const groupedDomains = useMemo(
    () => groupPermissionsByDomain(availablePermissions),
    [availablePermissions]
  );

  const togglePermission = (perm: string) => {
    setPermissionsTouched(true);
    setSelectedPermissions((prev) => {
      const next = new Set(prev);
      if (next.has(perm)) {
        next.delete(perm);
      } else {
        next.add(perm);
      }
      return next;
    });
  };

  const selectAll = () => {
    setPermissionsTouched(true);
    setSelectedPermissions(new Set(availablePermissions));
  };

  const clearAll = () => {
    setPermissionsTouched(true);
    setSelectedPermissions(new Set());
  };

  const toggleDomain = (domainPerms: string[]) => {
    setPermissionsTouched(true);
    const allSelected = domainPerms.every((p) => selectedPermissions.has(p));
    setSelectedPermissions((prev) => {
      const next = new Set(prev);
      for (const p of domainPerms) {
        if (allSelected) {
          next.delete(p);
        } else {
          next.add(p);
        }
      }
      return next;
    });
  };

  const handleSubmit = async () => {
    setSubmitAttempted(true);
    if (!validation.isValid) return;

    setSaving(true);
    setSaveError(null);

    try {
      await onSave({
        name: name.trim(),
        description: description.trim() || undefined,
        permissions: Array.from(selectedPermissions),
      });
      onClose();
    } catch (err: any) {
      setSaveError(err?.message || 'Could not save this role.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title={mode === 'create' ? 'Create Custom Role' : 'Edit Custom Role'}
      subtitle="Choose a role name and select which parts of the clinic this role can use"
      maxWidth={680}
      footer={
        <View style={styles.footer}>
          <Button title="Cancel" variant="ghost" onPress={onClose} disabled={saving} />
          <Button
            title={mode === 'create' ? 'Create Role' : 'Save Changes'}
            icon="check"
            onPress={handleSubmit}
            loading={saving}
            disabled={saving || !validation.isValid}
          />
        </View>
      }
    >
      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        showsVerticalScrollIndicator={false}
      >
        {saveError ? (
          <View style={styles.errorBox}>
            <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
            <ThemedText variant="smallBold" color={theme.colors.emergency} style={styles.errorText}>
              {saveError}
            </ThemedText>
          </View>
        ) : null}

        <Input
          label="Role Name"
          required
          value={name}
          onChangeText={(val) => {
            setName(val);
            if (saveError) setSaveError(null);
          }}
          onBlur={() => setNameTouched(true)}
          error={submitAttempted || nameTouched ? validation.nameError || undefined : undefined}
          placeholder="e.g. Laboratory Technician or Clinic Auditor"
          autoFocus
        />

        <Input
          label="Description (Optional)"
          value={description}
          onChangeText={setDescription}
          placeholder="e.g. Handles lab specimens and reviews clinic reports"
        />

        <View style={styles.toolbar}>
          <View style={styles.counterRow}>
            <ThemedText variant="smallBold">Permissions</ThemedText>
            <Badge
              label={`${selectedPermissions.size} of ${availablePermissions.length} selected`}
              variant={selectedPermissions.size > 0 ? 'primary' : 'neutral'}
              size="sm"
            />
          </View>

          <View style={styles.quickActions}>
            <Button title="Select All" variant="ghost" size="xs" onPress={selectAll} />
            <Button title="Clear" variant="ghost" size="xs" onPress={clearAll} />
          </View>
        </View>

        {(submitAttempted || permissionsTouched) && validation.permissionsError ? (
          <View style={styles.inlinePermError}>
            <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
            <ThemedText variant="caption" color={theme.colors.emergency}>
              {validation.permissionsError}
            </ThemedText>
          </View>
        ) : null}

        <View style={styles.categoriesContainer}>
          {groupedDomains.map((domain) => {
            const selectedCount = domain.permissions.filter((p) => selectedPermissions.has(p)).length;
            const allSelected =
              domain.permissions.length > 0 && selectedCount === domain.permissions.length;
            return (
              <View key={domain.id} style={styles.categoryCard}>
                <View style={styles.categoryHeader}>
                  <View style={styles.categoryHeaderText}>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      {domain.name} ({selectedCount}/{domain.permissions.length})
                    </ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      {domain.description}
                    </ThemedText>
                  </View>

                  <Button
                    title={allSelected ? 'Clear' : 'Select All'}
                    variant="ghost"
                    size="xs"
                    onPress={() => toggleDomain(domain.permissions)}
                  />
                </View>

                <View style={styles.chipsGrid}>
                  {domain.permissions.map((perm) => {
                    const isChecked = selectedPermissions.has(perm);
                    return (
                      <Chip
                        key={perm}
                        label={formatPermissionLabel(perm)}
                        active={isChecked}
                        icon={isChecked ? 'check' : undefined}
                        size="sm"
                        onPress={() => togglePermission(perm)}
                      />
                    );
                  })}
                </View>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  body: {
    maxHeight: 520,
  },
  bodyContent: {
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.emergencySubtle,
    borderColor: theme.colors.emergency,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
  },
  errorText: {
    flex: 1,
  },
  inlinePermError: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  toolbar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: theme.spacing.xs,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  counterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  quickActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  categoriesContainer: {
    gap: theme.spacing.sm,
  },
  categoryCard: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.sm,
  },
  categoryHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  categoryHeaderText: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  chipsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
  },
});
