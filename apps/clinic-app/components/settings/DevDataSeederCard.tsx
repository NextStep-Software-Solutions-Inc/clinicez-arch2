import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Chip,
  Icon,
  Input,
  Switch,
  ThemedText,
} from '../ui';
import { theme } from '../../constants/theme';
import { notify, Alert } from '../../utils/feedback';
import { useClinic } from '../../context/ClinicContext';
import { isDevelopmentEnv } from '../../services/runtimeConfig';
import {
  clinicService,
  PatientSeedResult,
  SeedStatusResult,
} from '../../services/clinicService';

export const SAMPLE_COUNT_MIN = 1;
export const SAMPLE_COUNT_MAX = 5000;
const PRESET_COUNTS = [500, 1000, 2500, 5000] as const;

export function validateSamplePatientCount(raw: string): {
  count: number | null;
  error: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      count: null,
      error: `Enter a whole number between ${SAMPLE_COUNT_MIN} and ${SAMPLE_COUNT_MAX.toLocaleString()}.`,
    };
  }
  if (!/^\d+$/.test(trimmed)) {
    return {
      count: null,
      error: 'Enter digits only.',
    };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < SAMPLE_COUNT_MIN) {
    return {
      count: null,
      error: `Enter at least ${SAMPLE_COUNT_MIN} sample patient.`,
    };
  }
  if (parsed > SAMPLE_COUNT_MAX) {
    return {
      count: null,
      error: `Enter ${SAMPLE_COUNT_MAX.toLocaleString()} or fewer sample patients per batch.`,
    };
  }
  return { count: parsed, error: null };
}

export interface DevDataSeederCardProps {
  onNavigatePatients?: () => void;
}

export default function DevDataSeederCard({ onNavigatePatients }: DevDataSeederCardProps = {}) {
  const { facilityName, settings } = useClinic();
  const isDevEnv = isDevelopmentEnv();

  const activeClinicId = settings?.clinicId;
  const activeTenantId = settings?.tenantId;
  const activeClinicName = facilityName || settings?.clinicName || 'Active Clinic';

  const [countInput, setCountInput] = useState<string>('1000');
  const [countTouched, setCountTouched] = useState<boolean>(false);
  const [clearExisting, setClearExisting] = useState<boolean>(false);
  const [loadingStatus, setLoadingStatus] = useState<boolean>(false);
  const [status, setStatus] = useState<SeedStatusResult | null>(null);
  const [serverRestricted, setServerRestricted] = useState<boolean>(false);
  const [seeding, setSeeding] = useState<boolean>(false);
  const [clearing, setClearing] = useState<boolean>(false);
  const [lastResult, setLastResult] = useState<PatientSeedResult | null>(null);

  const countValidation = useMemo(() => validateSamplePatientCount(countInput), [countInput]);
  const validCount = countValidation.count;

  const fetchStatus = useCallback(async () => {
    if (!isDevEnv || !activeClinicId) return;
    setLoadingStatus(true);
    const [data, err] = await clinicService.getClinicSeedStatus(activeClinicId);
    setLoadingStatus(false);
    if (err?.status === 403) {
      setServerRestricted(true);
      return;
    }
    if (!err && data) {
      setServerRestricted(false);
      setStatus(data);
    }
  }, [isDevEnv, activeClinicId]);

  useEffect(() => {
    if (!isDevEnv) return;
    void fetchStatus();
  }, [isDevEnv, fetchStatus]);

  const handleSelectPreset = (cnt: number) => {
    setCountInput(String(cnt));
    setCountTouched(true);
  };

  const handleGenerate = async () => {
    setCountTouched(true);
    if (!validCount) return;
    if (!activeClinicId) {
      notify.error('No active clinic detected for sample data.');
      return;
    }

    setSeeding(true);
    setLastResult(null);

    const [result, err] = await clinicService.seedClinicData({
      count: validCount,
      clearExisting,
      clinicId: activeClinicId,
      tenantId: activeTenantId,
    });

    setSeeding(false);

    if (err) {
      notify.error(err.message || 'Could not generate sample patient records.');
      return;
    }

    if (result) {
      setLastResult(result);
      notify.success(
        `Added ${result.patientsCreated.toLocaleString()} sample patients for ${activeClinicName}.`
      );
      void fetchStatus();
    }
  };

  const handleClear = () => {
    if (!activeClinicId) return;

    const hasSeeded = (status?.seededPatients ?? 0) > 0;
    const hasAnyPatients = (status?.totalPatients ?? 0) > 0;

    if (!hasSeeded && !hasAnyPatients) {
      notify.info('No sample records found to remove.');
      return;
    }

    const title = hasSeeded ? 'Remove Sample Data' : 'Clear Clinic Patient Records';
    const message = hasSeeded
      ? `Delete all sample test patients generated for "${activeClinicName}"? Real patients and clinic settings will stay intact.`
      : `No tagged sample records were found, but "${activeClinicName}" has ${status?.totalPatients} patient records. Remove all patient records for this clinic?`;

    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: hasSeeded ? 'Remove Sample Data' : 'Remove All Records',
        style: 'destructive',
        onPress: async () => {
          setClearing(true);
          const [res, err] = await clinicService.clearClinicSeedData({
            clinicId: activeClinicId,
            purgeAll: !hasSeeded,
          });
          setClearing(false);
          if (err) {
            notify.error(err.message || 'Could not remove sample records.');
            return;
          }
          notify.success(`Removed ${res?.clearedCount ?? 0} sample records for this clinic.`);
          setLastResult(null);
          void fetchStatus();
        },
      },
    ]);
  };

  const totalHistories = status
    ? (status.medicalHistories?.pastMedicalHistories ?? 0) +
      (status.medicalHistories?.familyHistories ?? 0) +
      (status.medicalHistories?.socialHistories ?? 0) +
      (status.medicalHistories?.surgicalHistories ?? 0) +
      (status.medicalHistories?.reproductiveHistories ?? 0) +
      (status.medicalHistories?.allergies ?? 0) +
      (status.medicalHistories?.problems ?? 0) +
      (status.medicalHistories?.immunizations ?? 0)
    : 0;

  if (!isDevEnv || serverRestricted) {
    return null;
  }

  return (
    <Card>
      <CardHeader
        title="Sample Data Generator (Testing Only)"
        subtitle="Create sample patients, visits, prescriptions, and medical certificates isolated to this clinic."
        rightAction={<Badge label="Testing Only" variant="warning" size="sm" />}
      />
      <CardContent>
        <View style={styles.container}>
          {/* Target Clinic Scope Banner */}
          <View style={styles.scopeBanner}>
            <View style={styles.scopeInfo}>
              <View style={styles.scopeHeaderRow}>
                <Icon name="check" size={theme.sizes.iconSm} color={theme.colors.primary} />
                <ThemedText variant="bodyBold" color={theme.colors.primary}>
                  {activeClinicName}
                </ThemedText>
                <Badge label="This Clinic Only" variant="neutral" size="xs" />
              </View>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Clinic ID: {activeClinicId ?? 'Loading...'} · Workspace: {activeTenantId ?? 'default'}
              </ThemedText>
              <ThemedText variant="small" color={theme.colors.textSecondary}>
                Sample records are tagged to this clinic only. Other clinics will not see or share this test data.
              </ThemedText>
            </View>
          </View>

          {/* Current Clinic Record Metrics */}
          <View style={styles.metricsSection}>
            <View style={styles.metricsHeader}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                Current Records in This Clinic
              </ThemedText>
              <Button
                title={loadingStatus ? 'Refreshing...' : 'Refresh'}
                variant="ghost"
                size="sm"
                icon="refresh"
                disabled={loadingStatus || seeding || clearing}
                onPress={() => void fetchStatus()}
              />
            </View>

            <View style={styles.statsGrid}>
              <View style={styles.statBox}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Total Patients
                </ThemedText>
                <ThemedText variant="h3" color={theme.colors.text}>
                  {status?.totalPatients != null ? status.totalPatients.toLocaleString() : '—'}
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.primary}>
                  {status?.seededPatients != null ? `${status.seededPatients.toLocaleString()} sample` : ''}
                </ThemedText>
              </View>

              <View style={styles.statBox}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Consultations
                </ThemedText>
                <ThemedText variant="h3" color={theme.colors.text}>
                  {status?.totalEncounters != null ? status.totalEncounters.toLocaleString() : '—'}
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  Notes &amp; diagnoses
                </ThemedText>
              </View>

              <View style={styles.statBox}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Prescriptions
                </ThemedText>
                <ThemedText variant="h3" color={theme.colors.text}>
                  {status?.totalPrescriptions != null
                    ? status.totalPrescriptions.toLocaleString()
                    : '—'}
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  Linked medicines
                </ThemedText>
              </View>

              <View style={styles.statBox}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Medical Certificates
                </ThemedText>
                <ThemedText variant="h3" color={theme.colors.text}>
                  {status?.totalMedCerts != null ? status.totalMedCerts.toLocaleString() : '—'}
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  Signed certificates
                </ThemedText>
              </View>

              <View style={styles.statBox}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Medical Histories
                </ThemedText>
                <ThemedText variant="h3" color={theme.colors.text}>
                  {status != null ? totalHistories.toLocaleString() : '—'}
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  Allergies &amp; vaccines
                </ThemedText>
              </View>
            </View>
          </View>

          {/* Sample Count Presets & Numeric Input */}
          <View style={styles.configSection}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Quick Presets
            </ThemedText>
            <View style={styles.presetRow}>
              {PRESET_COUNTS.map((cnt) => (
                <Chip
                  key={cnt}
                  label={`${cnt.toLocaleString()} Patients`}
                  active={validCount === cnt}
                  disabled={seeding || clearing}
                  size="sm"
                  onPress={() => handleSelectPreset(cnt)}
                />
              ))}
            </View>

            <Input
              label="Number of sample patients"
              required
              value={countInput}
              onChangeText={(val) => {
                setCountInput(val);
                if (!countTouched) setCountTouched(true);
              }}
              onBlur={() => setCountTouched(true)}
              error={countTouched ? countValidation.error || undefined : undefined}
              keyboardType="number-pad"
              placeholder="Enter 1 to 5000"
              helperText={`Choose between ${SAMPLE_COUNT_MIN} and ${SAMPLE_COUNT_MAX.toLocaleString()} sample patients.`}
            />
          </View>

          {/* Replace existing toggle */}
          <View style={styles.optionRow}>
            <View style={styles.optionTextWrap}>
              <ThemedText variant="bodyBold" color={theme.colors.text}>
                Remove previous sample records first
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Clears earlier test patients for this clinic before creating a new batch.
              </ThemedText>
            </View>
            <Switch
              value={clearExisting}
              onValueChange={setClearExisting}
              disabled={seeding || clearing}
              accessibilityLabel="Remove previous sample records first"
            />
          </View>

          {/* Action Buttons */}
          <View style={styles.actionsRow}>
            <Button
              title={
                seeding
                  ? `Adding ${(validCount ?? 0).toLocaleString()} Sample Patients...`
                  : `Generate ${(validCount ?? 0).toLocaleString()} Sample Patients`
              }
              variant="primary"
              size="sm"
              icon="plus"
              loading={seeding}
              disabled={seeding || clearing || !activeClinicId || !validCount}
              onPress={() => void handleGenerate()}
            />

            <Button
              title={clearing ? 'Removing...' : 'Remove Sample Data'}
              variant="dangerGhost"
              size="sm"
              icon="trash"
              loading={clearing}
              disabled={
                seeding ||
                clearing ||
                !activeClinicId ||
                (!status?.seededPatients && !status?.totalPatients)
              }
              onPress={handleClear}
            />

            <Button
              title="Open Patient Directory"
              variant="secondary"
              size="sm"
              icon="patients"
              disabled={seeding || clearing}
              onPress={() => onNavigatePatients?.()}
            />
          </View>

          {seeding ? (
            <View style={styles.progressBox}>
              <ActivityIndicator size="small" color={theme.colors.primary} />
              <View style={styles.progressTextWrap}>
                <ThemedText variant="bodyBold" color={theme.colors.primary}>
                  Creating sample records for {activeClinicName}...
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  Adding sample patients, visits, prescriptions, and medical histories in batches.
                </ThemedText>
              </View>
            </View>
          ) : null}

          {lastResult && !seeding ? (
            <View style={styles.resultCard}>
              <View style={styles.resultHeader}>
                <Icon name="check" size={theme.sizes.iconMd} color={theme.colors.success} />
                <ThemedText variant="bodyBold" color={theme.colors.successText}>
                  Sample Data Added in {lastResult.elapsed}
                </ThemedText>
              </View>

              <View style={styles.resultDetailsGrid}>
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  • Patients: <ThemedText variant="smallBold">{lastResult.patientsCreated.toLocaleString()}</ThemedText>
                </ThemedText>
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  • Consultations: <ThemedText variant="smallBold">{lastResult.encountersCreated.toLocaleString()}</ThemedText>
                </ThemedText>
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  • Prescriptions: <ThemedText variant="smallBold">{lastResult.prescriptionsCreated.toLocaleString()}</ThemedText>
                </ThemedText>
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  • Certificates: <ThemedText variant="smallBold">{lastResult.medicalCertificatesCreated.toLocaleString()}</ThemedText>
                </ThemedText>
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  • Medical Histories: <ThemedText variant="smallBold">{lastResult.pastMedicalHistoriesCreated.toLocaleString()}</ThemedText>
                </ThemedText>
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  • Allergies: <ThemedText variant="smallBold">{lastResult.allergiesCreated.toLocaleString()}</ThemedText>
                </ThemedText>
              </View>

              <View style={styles.resultFooter}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Attending Clinician: {lastResult.doctorName}
                </ThemedText>
                {lastResult.samplePatientCodes?.length > 0 ? (
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Sample Codes: {lastResult.samplePatientCodes.slice(0, 5).join(', ')}
                  </ThemedText>
                ) : null}
                <View style={styles.resultActions}>
                  <Button
                    title="View Patients in Directory"
                    variant="secondary"
                    size="sm"
                    icon="patients"
                    onPress={() => onNavigatePatients?.()}
                  />
                </View>
              </View>
            </View>
          ) : null}
        </View>
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.lg,
  },
  scopeBanner: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
  },
  scopeInfo: {
    gap: theme.spacing.xs,
  },
  scopeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  metricsSection: {
    gap: theme.spacing.sm,
  },
  metricsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  statBox: {
    flex: 1,
    minWidth: 140,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.xs,
  },
  configSection: {
    gap: theme.spacing.sm,
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
  },
  optionTextWrap: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  progressBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primaryLight,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
  },
  progressTextWrap: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  resultCard: {
    backgroundColor: theme.colors.successBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.successBorder,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  resultHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  resultDetailsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  resultFooter: {
    marginTop: theme.spacing.xs,
    paddingTop: theme.spacing.sm,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.successBorder,
    gap: theme.spacing.xs,
  },
  resultActions: {
    marginTop: theme.spacing.xs,
    flexDirection: 'row',
  },
});
