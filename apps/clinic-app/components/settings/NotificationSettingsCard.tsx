import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Button from '../ui/Button';
import Chip from '../ui/Chip';
import Switch from '../ui/Switch';
import Icon from '../ui/Icon';
import { Card, CardContent, CardHeader } from '../ui/Card';
import { SkeletonList } from '../ui/Skeleton';
import { theme } from '../../constants/theme';
import { notify } from '../../utils/feedback';
import { clinicService, ClinicSettingsRecord } from '../../services/clinicService';

export interface NotificationSettingsCardProps {
  settings: ClinicSettingsRecord | null;
  onSettingsUpdated?: (updated: ClinicSettingsRecord) => void;
  showSkeletons?: boolean;
}

const THRESHOLD_OPTIONS = [1, 2, 3, 4, 5] as const;
const RETENTION_OPTIONS = [
  { label: '7 days', value: 7 },
  { label: '14 days', value: 14 },
  { label: '30 days', value: 30 },
  { label: '60 days', value: 60 },
  { label: '90 days', value: 90 },
  { label: 'Keep all', value: 0 },
] as const;

export default function NotificationSettingsCard({
  settings,
  onSettingsUpdated,
  showSkeletons = false,
}: NotificationSettingsCardProps) {
  const [enablePush, setEnablePush] = useState<boolean>(
    settings?.enableQueuePushNotifications ?? true
  );
  const [threshold, setThreshold] = useState<number>(() =>
    Math.max(1, Math.min(5, settings?.queuePushNotificationThreshold ?? 2))
  );
  const [retentionDays, setRetentionDays] = useState<number>(
    settings?.staffNotificationRetentionDays ?? 30
  );
  const [enableAudio, setEnableAudio] = useState<boolean>(
    settings?.enableStatAudioAlert ?? true
  );
  const [enableVibration, setEnableVibration] = useState<boolean>(
    settings?.enableStatVibrationAlert ?? true
  );
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (!settings) return;
    setEnablePush(settings.enableQueuePushNotifications ?? true);
    const initialThreshold = settings.queuePushNotificationThreshold ?? 2;
    setThreshold(Math.max(1, Math.min(5, initialThreshold)));
    setRetentionDays(settings.staffNotificationRetentionDays ?? 30);
    setEnableAudio(settings.enableStatAudioAlert ?? true);
    setEnableVibration(settings.enableStatVibrationAlert ?? true);
  }, [settings]);

  const isDirty = useMemo(() => {
    if (!settings) return false;
    const origEnablePush = settings.enableQueuePushNotifications ?? true;
    const origThreshold = Math.max(1, Math.min(5, settings.queuePushNotificationThreshold ?? 2));
    const origRetention = settings.staffNotificationRetentionDays ?? 30;
    const origAudio = settings.enableStatAudioAlert ?? true;
    const origVibration = settings.enableStatVibrationAlert ?? true;

    return (
      enablePush !== origEnablePush ||
      threshold !== origThreshold ||
      retentionDays !== origRetention ||
      enableAudio !== origAudio ||
      enableVibration !== origVibration
    );
  }, [settings, enablePush, threshold, retentionDays, enableAudio, enableVibration]);

  const handleSaveSettings = useCallback(async () => {
    setSaving(true);
    try {
      const [updated, err] = await clinicService.updateSettings({
        enableQueuePushNotifications: enablePush,
        queuePushNotificationThreshold: threshold,
        staffNotificationRetentionDays: retentionDays,
        enableStatAudioAlert: enableAudio,
        enableStatVibrationAlert: enableVibration,
      });

      if (err || !updated) {
        notify.error(err?.message || 'Could not save notification settings.');
        return;
      }

      notify.success('Notification preferences updated successfully.');
      onSettingsUpdated?.(updated);
    } catch {
      notify.error('Failed to save notification preferences.');
    } finally {
      setSaving(false);
    }
  }, [enablePush, threshold, retentionDays, enableAudio, enableVibration, onSettingsUpdated]);

  const queueHelperText = `Patients will receive a push notification when they are ${threshold} patient${
    threshold > 1 ? 's' : ''
  } away in line.`;

  const retentionHelperText =
    retentionDays === 0
      ? 'Read notifications are kept indefinitely in clinic history.'
      : `Read staff notifications older than ${retentionDays} days are cleared automatically. Unread notifications are always kept.`;

  return (
    <Card testID="notification-settings-card">
      <CardHeader
        icon="bell"
        title="Notification System & Alert Preferences"
        subtitle="Manage patient queue alerts, staff notification retention, and urgent critical lab alerts"
      />
      <CardContent>
        {showSkeletons ? (
          <SkeletonList rows={4} />
        ) : (
          <View style={styles.container}>
            {/* Section 1: Patient Mobile Queue Notifications */}
            <View style={styles.sectionBlock}>
              <View style={styles.sectionHeader}>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Patient Mobile Queue Notifications
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Send queue position updates to the Clinic EZ Patient App.
                </ThemedText>
              </View>

              <View style={styles.toggleRow}>
                <View style={styles.toggleInfo}>
                  <View style={styles.titleWithIcon}>
                    <Icon name="bell" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      Enable Patient App Queue Alerts
                    </ThemedText>
                  </View>
                  <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
                    Notify patients on their phone when they are called to a room or approaching their turn.
                  </ThemedText>
                </View>
                <Switch
                  value={enablePush}
                  onValueChange={setEnablePush}
                  disabled={saving}
                  accessibilityLabel="Toggle Patient App Push Notifications"
                />
              </View>

              <View
                style={[styles.subCard, !enablePush && styles.subCardDisabled]}
                pointerEvents={enablePush ? 'auto' : 'none'}
              >
                <View style={styles.subCardHeader}>
                  <View style={styles.iconWrap}>
                    <Icon name="ticket" size={theme.sizes.iconSm} color={theme.colors.primary} />
                  </View>
                  <View style={styles.subCardInfo}>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      Approaching Turn Alert Threshold
                    </ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      Notify patients when this many people remain ahead of them (1 to 5 patients).
                    </ThemedText>
                  </View>
                </View>

                <View style={styles.chipRow}>
                  {THRESHOLD_OPTIONS.map((val) => (
                    <Chip
                      key={val}
                      size="sm"
                      label={`${val} ${val === 1 ? 'patient' : 'patients'}`}
                      active={threshold === val}
                      disabled={!enablePush || saving}
                      onPress={() => setThreshold(val)}
                    />
                  ))}
                </View>

                <View style={styles.helperBox}>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {queueHelperText}
                  </ThemedText>
                </View>
              </View>
            </View>

            {/* Section 2: Staff Notification Retention */}
            <View style={styles.sectionBlock}>
              <View style={styles.sectionHeader}>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Staff Notification Retention
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Choose how long read notifications remain in the clinic notification history.
                </ThemedText>
              </View>

              <View style={styles.subCard}>
                <View style={styles.subCardHeader}>
                  <View style={styles.iconWrap}>
                    <Icon name="calendar" size={theme.sizes.iconSm} color={theme.colors.primary} />
                  </View>
                  <View style={styles.subCardInfo}>
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      Read Notification Retention Period
                    </ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      Unread notifications are always preserved until staff review them.
                    </ThemedText>
                  </View>
                </View>

                <View style={styles.chipRow}>
                  {RETENTION_OPTIONS.map((opt) => (
                    <Chip
                      key={opt.value}
                      size="sm"
                      label={opt.label}
                      active={retentionDays === opt.value}
                      disabled={saving}
                      onPress={() => setRetentionDays(opt.value)}
                    />
                  ))}
                </View>

                <View style={styles.helperBox}>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {retentionHelperText}
                  </ThemedText>
                </View>
              </View>
            </View>

            {/* Section 3: Urgent Critical Lab Alerts */}
            <View style={styles.sectionBlockLast}>
              <View style={styles.sectionHeader}>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Urgent Critical Lab Alerts
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Audio chime and vibration alerts when critical lab results arrive.
                </ThemedText>
              </View>

              <View style={styles.toggleRow}>
                <View style={styles.toggleInfo}>
                  <View style={styles.titleWithIcon}>
                    <Icon name="volume2" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      Workstation Audio Chime for Critical Lab Results
                    </ThemedText>
                  </View>
                  <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
                    Play an alert chime on clinic workstations when critical lab results are reported.
                  </ThemedText>
                </View>
                <Switch
                  value={enableAudio}
                  onValueChange={setEnableAudio}
                  disabled={saving}
                  accessibilityLabel="Toggle Urgent Critical Lab Audio Alert"
                />
              </View>

              <View style={styles.toggleRow}>
                <View style={styles.toggleInfo}>
                  <View style={styles.titleWithIcon}>
                    <Icon name="smartphone" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                    <ThemedText variant="smallBold" color={theme.colors.text}>
                      Device Vibration for Critical Lab Results
                    </ThemedText>
                  </View>
                  <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
                    Vibrate mobile and tablet devices when critical lab results arrive.
                  </ThemedText>
                </View>
                <Switch
                  value={enableVibration}
                  onValueChange={setEnableVibration}
                  disabled={saving}
                  accessibilityLabel="Toggle Urgent Critical Lab Vibration Alert"
                />
              </View>
            </View>

            {isDirty || saving ? (
              <View style={styles.actionRow}>
                <Button
                  title="Save Notification Settings"
                  variant="primary"
                  icon="check"
                  onPress={handleSaveSettings}
                  loading={saving}
                  disabled={saving}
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
  container: {
    gap: theme.spacing.xl,
  },
  sectionBlock: {
    gap: theme.spacing.md,
    paddingBottom: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  sectionBlockLast: {
    gap: theme.spacing.md,
  },
  sectionHeader: {
    gap: theme.spacing.xs,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
  },
  toggleInfo: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  titleWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  toggleSubtitle: {
    lineHeight: theme.spacing.lg,
  },
  subCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.md,
  },
  subCardDisabled: {
    opacity: 0.45,
  },
  subCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  iconWrap: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  subCardInfo: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  helperBox: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: theme.spacing.xs,
  },
});
