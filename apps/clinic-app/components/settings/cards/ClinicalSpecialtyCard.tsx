import React, { useState, useEffect } from 'react';
import { View, StyleSheet, Pressable, useWindowDimensions } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Badge from '../../ui/Badge';
import Icon from '../../ui/Icon';
import { Card, CardContent, CardHeader } from '../../ui/Card';
import { SkeletonList } from '../../ui/Skeleton';
import { ToggleSwitch } from '../FacilityReadinessTab';
import { theme } from '../../../constants/theme';
import { webTransition } from '../../../constants/motion';
import {
  clinicService,
  isVerificationConflictError,
  type ClinicSettingsRecord,
  type PlatformVerificationStatus,
} from '../../../services/clinicService';
import { PENDING_VERIFICATION_BUTTON_LABEL } from '../../../utils/directoryVerification';
import { PendingVerificationNote } from '../common';
import { useClinic } from '../../../context/ClinicContext';
import { notify } from '../../../utils/feedback';

export type ClinicSpecialtyMode = 'Medical' | 'Dental' | 'Multi-Specialty';

export interface SpecialtyOption {
  id: ClinicSpecialtyMode;
  label: string;
  badge: string;
  icon: 'medical' | 'tooth' | 'clinic';
  description: string;
}

export const CLINIC_SPECIALTY_OPTIONS: SpecialtyOption[] = [
  {
    id: 'Medical',
    label: 'Medical Practice',
    badge: 'General & Family Medicine',
    icon: 'medical',
    description:
      'General medical consultations, vital signs, physical exams, and prescriptions. Dental tooth chart is turned off.',
  },
  {
    id: 'Dental',
    label: 'Dental Practice',
    badge: 'Exclusive Dentistry',
    icon: 'tooth',
    description:
      'Full dental care with adult (11–48) and child (51–85) dental tooth charts, surface notes, and dental procedures. Dental tooth chart is always on.',
  },
  {
    id: 'Multi-Specialty',
    label: 'Multi-Specialty Clinic',
    badge: 'Medical & Dental Care',
    icon: 'clinic',
    description:
      'Combined medical consultations and dental care. Turn the dental tooth chart on or off based on your facility’s services.',
  },
];

export function normalizeSpecialtyMode(
  raw?: string | null
): ClinicSpecialtyMode {
  if (raw === 'MultiSpecialty' || raw === 'Multi-Specialty') {
    return 'Multi-Specialty';
  }
  if (raw === 'Dental') {
    return 'Dental';
  }
  return 'Medical';
}

export function resolveSpecialtyDentalState(
  specialty: ClinicSpecialtyMode,
  dentalToggle?: boolean
): boolean {
  if (specialty === 'Dental') return true;
  if (specialty === 'Medical') return false;
  return Boolean(dentalToggle);
}

export interface ClinicalSpecialtyCardProps {
  settings: ClinicSettingsRecord | null;
  specialtyMode?: ClinicSpecialtyMode;
  setSpecialtyMode?: (v: ClinicSpecialtyMode) => void;
  enableDentalModule?: boolean;
  setEnableDentalModule?: (v: boolean) => void;
  savingSettings?: boolean;
  showSkeletons: boolean;
  onSettingsUpdated?: (updated: ClinicSettingsRecord) => void;
  platformVerificationStatus?: PlatformVerificationStatus;
  onRefreshVerificationState?: () => Promise<void>;
}

export default function ClinicalSpecialtyCard({
  settings,
  specialtyMode,
  setSpecialtyMode,
  enableDentalModule,
  setEnableDentalModule,
  savingSettings = false,
  showSkeletons,
  onSettingsUpdated,
  platformVerificationStatus,
  onRefreshVerificationState,
}: ClinicalSpecialtyCardProps) {
  const { width } = useWindowDimensions();
  const isCompactStack = width < 768;
  const effectiveStatus = platformVerificationStatus ?? settings?.platformVerificationStatus;
  const isPendingFacility = effectiveStatus === 'PendingReview';
  const { refresh: refreshClinic } = useClinic();
  const [internalSpecialty, setInternalSpecialty] = useState<ClinicSpecialtyMode>(() => {
    if (specialtyMode) return specialtyMode;
    return normalizeSpecialtyMode(settings?.specialtyMode);
  });

  const [internalDentalEnabled, setInternalDentalEnabled] = useState<boolean>(() => {
    if (enableDentalModule !== undefined) return enableDentalModule;
    if (settings?.specialtyMode === 'Dental') return true;
    return Boolean(settings?.enableDentalModule);
  });

  const [savingSpecialty, setSavingSpecialty] = useState(false);

  useEffect(() => {
    if (settings?.specialtyMode) {
      const mode = normalizeSpecialtyMode(settings.specialtyMode);
      setInternalSpecialty(mode);
      if (mode === 'Dental') {
        setInternalDentalEnabled(true);
      } else if (settings.enableDentalModule !== undefined) {
        setInternalDentalEnabled(Boolean(settings.enableDentalModule));
      }
    }
  }, [settings?.specialtyMode, settings?.enableDentalModule]);

  const effectiveSpecialty = specialtyMode ?? internalSpecialty;
  const effectiveDentalEnabled = resolveSpecialtyDentalState(
    effectiveSpecialty,
    enableDentalModule ?? internalDentalEnabled
  );
  const savedSpecialty = normalizeSpecialtyMode(settings?.specialtyMode);
  const savedDentalEnabled = resolveSpecialtyDentalState(
    savedSpecialty,
    settings?.enableDentalModule
  );
  const isDirty = settings
    ? effectiveSpecialty !== savedSpecialty || effectiveDentalEnabled !== savedDentalEnabled
    : !showSkeletons && (effectiveSpecialty !== 'Medical' || effectiveDentalEnabled !== false);
  const isSaving = savingSpecialty || savingSettings;

  const handleSelectSpecialty = (mode: ClinicSpecialtyMode) => {
    setInternalSpecialty(mode);
    setSpecialtyMode?.(mode);
    if (mode === 'Dental') {
      setInternalDentalEnabled(true);
      setEnableDentalModule?.(true);
    } else if (mode === 'Medical') {
      setInternalDentalEnabled(false);
      setEnableDentalModule?.(false);
    }
  };

  const handleToggleDental = (nextVal: boolean) => {
    if (effectiveSpecialty === 'Dental' || effectiveSpecialty === 'Medical') return;
    setInternalDentalEnabled(nextVal);
    setEnableDentalModule?.(nextVal);
  };

  const handleSaveSpecialty = async () => {
    setSavingSpecialty(true);
    const [updated, err] = await clinicService.updateSettings({
      specialtyMode: effectiveSpecialty,
      enableDentalModule: effectiveDentalEnabled,
      ...(isPendingFacility ? { skipPendingVerificationSync: true } : {}),
    });
    if (err || !updated) {
      setSavingSpecialty(false);
      notify.error(err?.message || 'Failed to update clinic specialty settings.');
      return;
    }

    if (isPendingFacility) {
      const [, syncErr] = await clinicService.updatePendingDirectoryVerification();
      setSavingSpecialty(false);
      if (syncErr) {
        onSettingsUpdated?.(updated);
        if (isVerificationConflictError(syncErr)) {
          notify.error(
            syncErr.message ||
              'Verification submission is no longer pending review. Refreshing status.'
          );
          await onRefreshVerificationState?.();
          await refreshClinic();
          return;
        }
        notify.error(
          syncErr.message ||
            'Specialty saved locally, but pending verification update failed.'
        );
        await refreshClinic();
        return;
      }
      notify.success('Clinic specialty saved and pending verification submission updated.');
      onSettingsUpdated?.(updated);
      await refreshClinic();
      return;
    }

    setSavingSpecialty(false);
    notify.success('Clinic specialty settings saved.');
    onSettingsUpdated?.(updated);
    await refreshClinic();
  };

  return (
    <Card style={styles.card} testID="clinical-specialty-card">
      <CardHeader
        icon="stethoscope"
        title="Clinic Specialty"
        subtitle="Choose whether your clinic sees medical patients, dental patients, or both"
      />
      <CardContent>
        {showSkeletons ? (
          <SkeletonList rows={3} />
        ) : (
          <View style={styles.container}>
            {/* 3-Up Visual Radio Tile Grid */}
            <View style={[styles.tilesRow, isCompactStack && styles.tilesRowStacked]}>
              {CLINIC_SPECIALTY_OPTIONS.map((opt) => {
                const isSelected = effectiveSpecialty === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => handleSelectSpecialty(opt.id)}
                    style={(state: any) => [
                      styles.tile,
                      isCompactStack && styles.tileStacked,
                      isSelected && styles.tileSelected,
                      state.hovered && !isSelected && styles.tileHover,
                      state.pressed && styles.tilePressed,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: isSelected }}
                    accessibilityLabel={`${opt.label} (${opt.badge})`}
                  >
                    <View style={styles.tileTopRow}>
                      <View style={[styles.tileIconWrap, isSelected && styles.tileIconWrapSelected]}>
                        <Icon
                          name={opt.icon}
                          size={theme.sizes.iconSm}
                          color={isSelected ? theme.colors.primary : theme.colors.textMuted}
                        />
                      </View>
                      <View style={[styles.radioOuter, isSelected && styles.radioOuterSelected]}>
                        {isSelected ? <View style={styles.radioInner} /> : null}
                      </View>
                    </View>

                    <View style={styles.tileTitleBlock}>
                      <ThemedText
                        variant="bodyBold"
                        color={isSelected ? theme.colors.primaryDark : theme.colors.text}
                      >
                        {opt.label}
                      </ThemedText>
                      <ThemedText
                        variant="captionBold"
                        color={isSelected ? theme.colors.primary : theme.colors.textMuted}
                      >
                        {opt.badge}
                      </ThemedText>
                    </View>

                    <ThemedText
                      variant="caption"
                      color={theme.colors.textSecondary}
                      style={styles.tileDescription}
                    >
                      {opt.description}
                    </ThemedText>
                  </Pressable>
                );
              })}
            </View>

            {/* Dental Tooth Chart Control Row */}
            <View style={styles.dentalModuleBox}>
              <View style={styles.dentalModuleHeader}>
                <View style={styles.dentalModuleTitleGroup}>
                  <View style={styles.dentalModuleIconBadgeRow}>
                    <Icon
                      name="tooth"
                      size={theme.sizes.iconSm}
                      color={effectiveDentalEnabled ? theme.colors.primary : theme.colors.textMuted}
                    />
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      Dental Tooth Chart
                    </ThemedText>
                    {effectiveSpecialty === 'Dental' ? (
                      <Badge label="Permanently Active (Dental Practice)" variant="info" size="sm" />
                    ) : null}
                    {effectiveSpecialty === 'Medical' ? (
                      <Badge label="Inactive in Medical Mode" variant="neutral" size="sm" />
                    ) : null}
                  </View>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {effectiveSpecialty === 'Dental'
                      ? 'The FDI odontogram, tooth surface tracking, and dental procedure catalog are permanently active for dental clinics.'
                      : effectiveSpecialty === 'Medical'
                      ? 'Dental charting is turned off for medical-only clinics. Select Dental or Multi-Specialty to activate dental charting.'
                      : 'Enables adult (11–48) and child (51–85) FDI odontograms, tooth surface notes, and dental procedures in patient charts.'}
                  </ThemedText>
                </View>

                <ToggleSwitch
                  value={effectiveDentalEnabled}
                  onValueChange={handleToggleDental}
                  disabled={effectiveSpecialty === 'Dental' || effectiveSpecialty === 'Medical'}
                  accessibilityLabel="Toggle Dental Tooth Chart"
                />
              </View>
            </View>

            {isDirty || isSaving ? (
              <View style={styles.actionsEnd}>
                {isPendingFacility ? <PendingVerificationNote /> : null}
                <Button
                  title={isPendingFacility ? PENDING_VERIFICATION_BUTTON_LABEL : 'Save specialty'}
                  icon="save"
                  size="sm"
                  onPress={handleSaveSpecialty}
                  loading={isSaving}
                />
              </View>
            ) : null}
          </View>
        )}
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
  container: {
    width: '100%',
    minWidth: 0,
    gap: theme.spacing.md,
  },
  tilesRow: {
    width: '100%',
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  tilesRowStacked: {
    flexDirection: 'column',
  },
  tile: {
    flex: 1,
    flexBasis: 220,
    minWidth: 0,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
    ...(webTransition(['background-color', 'border-color', 'box-shadow']) as any),
  },
  tileStacked: {
    flex: undefined,
    flexBasis: undefined,
    width: '100%',
  },
  tileHover: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.borderDark,
  },
  tileSelected: {
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.primaryBorder,
    ...theme.shadows.brandSubtle,
  },
  tilePressed: {
    opacity: 0.9,
  },
  tileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tileIconWrap: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    ...(webTransition(['background-color']) as any),
  },
  tileIconWrapSelected: {
    backgroundColor: theme.colors.primaryLight,
  },
  tileTitleBlock: {
    alignItems: 'flex-start',
    gap: 2,
  },
  tileDescription: {
    lineHeight: 18,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: theme.radii.full,
    borderWidth: 2,
    borderColor: theme.colors.borderDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterSelected: {
    borderColor: theme.colors.primary,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
  },
  dentalModuleBox: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
  },
  dentalModuleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  dentalModuleTitleGroup: {
    flex: 1,
    minWidth: 200,
    gap: theme.spacing.xs,
  },
  dentalModuleIconBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  actionsEnd: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.xs,
  },
});
