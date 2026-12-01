import React, { useState, useEffect, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import Switch from '../ui/Switch';
import { Card, CardContent, CardHeader } from '../ui/Card';
import TimeInput, { validateTimeString } from '../ui/TimeInput';
import { SkeletonList } from '../ui/Skeleton';
import { theme } from '../../constants/theme';
import { notify } from '../../utils/feedback';
import { clinicService, ClinicSettingsRecord } from '../../services/clinicService';
import ForceEodConfirmationModal from '../queue/ForceEodConfirmationModal';

export interface EodReconciliationSettingsCardProps {
  settings: ClinicSettingsRecord | null;
  onSettingsUpdated?: (updated: ClinicSettingsRecord) => void;
  showSkeletons?: boolean;
  onForceEodSuccess?: () => void;
  draftEodTime?: string;
}

export default function EodReconciliationSettingsCard({
  settings,
  onSettingsUpdated,
  showSkeletons = false,
  onForceEodSuccess,
  draftEodTime,
}: EodReconciliationSettingsCardProps) {
  const [autoEodEnabled, setAutoEodEnabled] = useState<boolean>(
    settings?.autoEodEnabled ?? true
  );
  const [eodTime, setEodTime] = useState<string>(
    draftEodTime !== undefined ? draftEodTime : settings?.eodReconciliationTime || '21:00'
  );
  const eodTimeRef = useRef(eodTime);
  eodTimeRef.current = eodTime;
  const [timeError, setTimeError] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [showForceModal, setShowForceModal] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setAutoEodEnabled(settings.autoEodEnabled ?? true);
    const initialTime = settings.eodReconciliationTime || '21:00';
    setEodTime(initialTime);
    eodTimeRef.current = initialTime;
  }, [settings]);

  const handleTimeChange = (newTime: string) => {
    eodTimeRef.current = newTime;
    setEodTime(newTime);
    if (!newTime?.trim()) {
      setTimeError('Reconciliation cutoff time is required (e.g. 21:00).');
      return;
    }
    const validation = validateTimeString(newTime);
    setTimeError(validation.isValid ? undefined : validation.errorMessage);
  };

  const handleSaveEodSchedule = async () => {
    const timeToValidate = eodTimeRef.current;
    if (!timeToValidate?.trim()) {
      const errorMsg = 'Reconciliation cutoff time is required (e.g. 21:00).';
      setTimeError(errorMsg);
      notify.error(errorMsg);
      return;
    }

    const validation = validateTimeString(timeToValidate);
    if (!validation.isValid) {
      setTimeError(validation.errorMessage);
      notify.error(validation.errorMessage || 'Invalid time format. Use HH:MM in 24h format.');
      return;
    }

    setSaving(true);
    try {
      const [saved, err] = await clinicService.updateSettings({
        autoEodEnabled,
        eodReconciliationTime: timeToValidate.trim(),
      });

      if (err) {
        notify.error(err.message || 'Could not save EOD schedule preferences.');
        return;
      }

      if (saved) {
        onSettingsUpdated?.(saved);
      }
      notify.success('End-of-day reconciliation preferences saved.');
    } catch (ex: any) {
      notify.error(ex?.message || 'Could not save EOD schedule preferences.');
    } finally {
      setSaving(false);
    }
  };

  const origAutoEod = settings?.autoEodEnabled ?? true;
  const origEodTime = settings?.eodReconciliationTime || '21:00';
  const isDirty =
    Boolean(settings) && (autoEodEnabled !== origAutoEod || eodTime !== origEodTime);

  return (
    <Card testID="eod-reconciliation-settings-card">
      <CardHeader
        icon="calendarClock"
        title="End-of-Day (EOD) Reconciliation & Day Closure"
        subtitle="Automate daily queue closing or close today's queue now"
      />
      <CardContent>
        {showSkeletons ? (
          <SkeletonList rows={3} />
        ) : (
          <View style={styles.container}>
            {/* Automatic Closing Schedule */}
            <View style={styles.toggleRow}>
              <View style={styles.toggleInfo}>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Automated End-of-Day Reconciliation
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
                  When enabled, automatically closes remaining waiting tickets as No-Show at closing time using local clinic time.
                </ThemedText>
              </View>
              <Switch
                value={autoEodEnabled}
                onValueChange={setAutoEodEnabled}
                disabled={saving}
                accessibilityLabel="Toggle Automated EOD Reconciliation"
              />
            </View>

            <View style={styles.scheduleRow}>
              <View style={styles.timeInputCol}>
                <TimeInput
                  label="Daily EOD Cutoff Time (24h HH:MM)"
                  value={eodTime}
                  onChangeText={handleTimeChange}
                  error={timeError}
                  helperText="Local clinic time when daily queue closing runs automatically."
                  disabled={!autoEodEnabled || saving}
                  required
                />
              </View>

              {isDirty || saving ? (
                <View style={styles.saveActionCol}>
                  <Button
                    title="Save EOD Schedule"
                    variant="primary"
                    icon="check"
                    onPress={handleSaveEodSchedule}
                    loading={saving}
                    disabled={Boolean(timeError) || !eodTime?.trim() || saving}
                  />
                </View>
              ) : null}
            </View>

            {/* Immediate Manual Day Closure */}
            <View style={styles.manualClosureCard}>
              <View style={styles.manualClosureHeader}>
                <View style={styles.manualIconWrap}>
                  <Icon name="overdue" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
                </View>
                <View style={styles.manualInfo}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    Close Clinic Day Now
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.manualSubtitle}>
                    Closes today&apos;s remaining Waiting, Triaged, and On Hold tickets as No-Show immediately. Consultations in progress and completed visits are never changed.
                  </ThemedText>
                </View>
              </View>

              <View style={styles.manualActionRow}>
                <Button
                  title="Close Clinic Day Now"
                  variant="danger"
                  icon="alert"
                  onPress={() => setShowForceModal(true)}
                />
              </View>
            </View>
          </View>
        )}
      </CardContent>

      <ForceEodConfirmationModal
        visible={showForceModal}
        onClose={() => setShowForceModal(false)}
        onSuccess={() => {
          onForceEodSuccess?.();
        }}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.lg,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.border,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    gap: theme.spacing.md,
  },
  toggleInfo: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  toggleSubtitle: {
    lineHeight: 18,
  },
  scheduleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
  },
  timeInputCol: {
    flex: 1,
    minWidth: 260,
  },
  saveActionCol: {
    paddingTop: theme.spacing.lg,
    justifyContent: 'flex-end',
  },
  manualClosureCard: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderColor: theme.colors.border,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.md,
  },
  manualClosureHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
  },
  manualIconWrap: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.emergencyBg,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  manualInfo: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  manualSubtitle: {
    lineHeight: 18,
  },
  manualActionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
});
