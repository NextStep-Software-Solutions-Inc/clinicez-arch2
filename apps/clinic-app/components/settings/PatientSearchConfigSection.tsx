import React, { useState, useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Button from '../ui/Button';
import Chip from '../ui/Chip';
import Icon from '../ui/Icon';
import { Card, CardContent, CardHeader } from '../ui/Card';
import { SkeletonList } from '../ui/Skeleton';
import { theme } from '../../constants/theme';
import { notify } from '../../utils/feedback';
import {
  clinicService,
  ClinicSettingsRecord,
  ClinicCustomFieldDefinition,
  ClinicPatient,
} from '../../services/clinicService';
import PatientSearchResultRow, {
  STANDARD_SEARCH_FIELDS,
  parseConfiguredSearchFields,
} from '../patient/PatientSearchResultRow';

interface PatientSearchConfigSectionProps {
  settings: ClinicSettingsRecord | null;
  onSettingsUpdated?: (settings: ClinicSettingsRecord) => void;
}

export function formatSearchFieldType(dataType: string): string {
  switch (dataType.trim().toLowerCase()) {
    case 'boolean':
      return 'Yes / No';
    case 'dropdown':
    case 'select':
      return 'Choice';
    case 'text':
      return 'Text';
    case 'number':
      return 'Number';
    case 'date':
      return 'Date';
    default:
      return dataType;
  }
}

export default function PatientSearchConfigSection({
  settings,
  onSettingsUpdated,
}: PatientSearchConfigSectionProps) {
  const [selectedKeys, setSelectedKeys] = useState<string[]>(() =>
    parseConfiguredSearchFields(settings?.patientSearchDisplayFieldsJson)
  );
  const [customFields, setCustomFields] = useState<ClinicCustomFieldDefinition[]>([]);
  const [loadingFields, setLoadingFields] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let mounted = true;
    setLoadingFields(true);
    clinicService
      .getCustomFields('ClinicPatient')
      .then(([fields]) => {
        if (mounted && fields) {
          setCustomFields(fields.filter((f) => f.isActive));
        }
      })
      .finally(() => {
        if (mounted) setLoadingFields(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (settings?.patientSearchDisplayFieldsJson !== undefined) {
      setSelectedKeys(parseConfiguredSearchFields(settings.patientSearchDisplayFieldsJson));
    }
  }, [settings?.patientSearchDisplayFieldsJson]);

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => {
      if (prev.includes(key)) {
        if (prev.length <= 1) {
          notify.error('At least one field must be displayed in search results.');
          return prev;
        }
        return prev.filter((k) => k !== key);
      }
      return [...prev, key];
    });
  };

  const handleSaveConfig = async () => {
    setSaving(true);
    const json = JSON.stringify(selectedKeys);
    const [updated, err] = await clinicService.updateSettings({
      patientSearchDisplayFieldsJson: json,
    });
    setSaving(false);

    if (err || !updated) {
      notify.error(err?.message || 'Failed to save patient search display settings.');
      return;
    }

    notify.success('Patient search display settings saved.');
    onSettingsUpdated?.(updated);
  };

  const samplePatient: ClinicPatient = {
    id: 'mock-sample-1',
    tenantId: 'tenant-1',
    clinicId: 'clinic-1',
    patientCode: 'PAT-2026-00001',
    firstName: 'Marco',
    lastName: 'Penida',
    fullName: 'Penida, Marco',
    dateOfBirth: '1998-05-14',
    age: 28,
    sex: 'Male',
    civilStatus: 'Single',
    contactNumber: '+63 917 123 4567',
    philHealthNumber: '12-345678901-2',
    bloodType: 'O+',
    barangay: 'Brgy. San Antonio',
    city: 'Pasig City',
    verificationStatus: 'Verified',
    createdAt: new Date().toISOString(),
    customFields: {
      primary_barangay: 'Brgy. San Antonio',
      primary_city: 'Pasig City',
      insurance_provider: 'PhilHealth Plus',
      department: 'Corporate Account',
      vip_status: 'Gold Tier',
      ...Object.fromEntries(customFields.map((f) => [f.fieldKey, `Sample ${f.label}`])),
    },
  };

  const savedKeys = parseConfiguredSearchFields(settings?.patientSearchDisplayFieldsJson);
  const isDirty =
    Boolean(settings) && JSON.stringify(selectedKeys) !== JSON.stringify(savedKeys);

  return (
    <Card style={styles.card} testID="patient-search-config-section">
      <CardHeader
        icon="search"
        title="Patient Search Result Fields"
        subtitle="Choose which patient details appear when searching patients across the clinic"
        rightAction={
          isDirty || saving ? (
            <Button
              title="Save Search Fields"
              variant="primary"
              size="sm"
              loading={saving}
              onPress={handleSaveConfig}
            />
          ) : undefined
        }
      />
      <CardContent>
        <View style={styles.content}>
          {/* Group 1: Standard Patient Details */}
          <View style={styles.section}>
            <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.sectionTitle}>
              Standard Patient Details
            </ThemedText>
            <View style={styles.chipsRow}>
              {STANDARD_SEARCH_FIELDS.map((field) => {
                const isSelected = selectedKeys.includes(field.key);
                return (
                  <Chip
                    key={field.key}
                    label={field.label}
                    active={isSelected}
                    size="sm"
                    icon={isSelected ? 'check' : 'plus'}
                    onPress={() => toggleKey(field.key)}
                  />
                );
              })}
            </View>
          </View>

          <View style={styles.sectionDivider} />

          {/* Group 2: Custom Registration Fields */}
          <View style={styles.section}>
            <View style={styles.sectionTitleRow}>
              <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.sectionTitle}>
                Custom Registration Fields
              </ThemedText>
              {!loadingFields && customFields.length > 0 ? (
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {`${customFields.length} available`}
                </ThemedText>
              ) : null}
            </View>

            {loadingFields ? (
              <SkeletonList rows={3} />
            ) : customFields.length === 0 ? (
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                No custom registration fields added yet. Add them in the Registration Questions tab.
              </ThemedText>
            ) : (
              <View style={styles.chipsRow}>
                {customFields.map((field) => {
                  const metaKey = `meta:${field.fieldKey}`;
                  const isSelected =
                    selectedKeys.includes(metaKey) || selectedKeys.includes(field.fieldKey);
                  return (
                    <Chip
                      key={field.id}
                      label={`${field.label} (${formatSearchFieldType(field.dataType)})`}
                      active={isSelected}
                      size="sm"
                      icon={isSelected ? 'check' : 'plus'}
                      onPress={() => toggleKey(metaKey)}
                    />
                  );
                })}
              </View>
            )}
          </View>

          {/* Live Preview Section */}
          <View style={styles.previewSection}>
            <View style={styles.previewHeader}>
              <Icon name="eye" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="captionBold" color={theme.colors.primary}>
                Live Search Result Preview
              </ThemedText>
            </View>
            <View style={styles.previewContainer}>
              <PatientSearchResultRow
                patient={samplePatient}
                configuredFieldKeys={selectedKeys}
                customFieldDefs={customFields}
              />
            </View>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Preview of how matching patients appear in appointment booking and lookup dialogs.
            </ThemedText>
          </View>
        </View>
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
    minWidth: 0,
    alignSelf: 'stretch',
  },
  content: {
    gap: theme.spacing.md,
  },
  section: {
    gap: theme.spacing.xs,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  sectionTitle: {
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  sectionDivider: {
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.borderLight,
    width: '100%',
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  previewSection: {
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    gap: theme.spacing.sm,
  },
  previewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  previewContainer: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    padding: theme.spacing.xs,
  },
});
