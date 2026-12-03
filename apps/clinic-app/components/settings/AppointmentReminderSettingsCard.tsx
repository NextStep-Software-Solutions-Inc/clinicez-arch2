import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import Switch from '../ui/Switch';
import { Card, CardContent, CardHeader } from '../ui/Card';
import { SkeletonList } from '../ui/Skeleton';
import { theme } from '../../constants/theme';
import { notify } from '../../utils/feedback';
import { clinicService, ClinicSettingsRecord } from '../../services/clinicService';

export interface AppointmentReminderSettingsCardProps {
  settings: ClinicSettingsRecord | null;
  onSettingsUpdated?: (updated: ClinicSettingsRecord) => void;
  showSkeletons?: boolean;
}

export default function AppointmentReminderSettingsCard({
  settings,
  onSettingsUpdated,
  showSkeletons = false,
}: AppointmentReminderSettingsCardProps) {
  const [enableAppointmentReminders, setEnableAppointmentReminders] = useState<boolean>(
    settings?.enableAppointmentReminders ?? true
  );
  const [appointmentReminder24hEnabled, setAppointmentReminder24hEnabled] = useState<boolean>(
    settings?.appointmentReminder24hEnabled ?? true
  );
  const [appointmentReminder2hEnabled, setAppointmentReminder2hEnabled] = useState<boolean>(
    settings?.appointmentReminder2hEnabled ?? true
  );
  const [enableStaffAppointmentNotifications, setEnableStaffAppointmentNotifications] =
    useState<boolean>(settings?.enableStaffAppointmentNotifications ?? true);
  const [enableStaffMorningDigest, setEnableStaffMorningDigest] = useState<boolean>(
    settings?.enableStaffMorningDigest ?? true
  );
  const [enableStaffPreSlotReminders, setEnableStaffPreSlotReminders] = useState<boolean>(
    settings?.enableStaffPreSlotReminders ?? true
  );
  const [enableStaffOverdueAlerts, setEnableStaffOverdueAlerts] = useState<boolean>(
    settings?.enableStaffOverdueAlerts ?? true
  );
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (!settings) return;
    setEnableAppointmentReminders(settings.enableAppointmentReminders ?? true);
    setAppointmentReminder24hEnabled(settings.appointmentReminder24hEnabled ?? true);
    setAppointmentReminder2hEnabled(settings.appointmentReminder2hEnabled ?? true);
    setEnableStaffAppointmentNotifications(settings.enableStaffAppointmentNotifications ?? true);
    setEnableStaffMorningDigest(settings.enableStaffMorningDigest ?? true);
    setEnableStaffPreSlotReminders(settings.enableStaffPreSlotReminders ?? true);
    setEnableStaffOverdueAlerts(settings.enableStaffOverdueAlerts ?? true);
  }, [settings]);

  const isDirty = useMemo(() => {
    if (!settings) return false;
    const origMaster = settings.enableAppointmentReminders ?? true;
    const orig24h = settings.appointmentReminder24hEnabled ?? true;
    const orig2h = settings.appointmentReminder2hEnabled ?? true;
    const origStaff = settings.enableStaffAppointmentNotifications ?? true;
    const origMorning = settings.enableStaffMorningDigest ?? true;
    const origPreSlot = settings.enableStaffPreSlotReminders ?? true;
    const origOverdue = settings.enableStaffOverdueAlerts ?? true;

    return (
      enableAppointmentReminders !== origMaster ||
      appointmentReminder24hEnabled !== orig24h ||
      appointmentReminder2hEnabled !== orig2h ||
      enableStaffAppointmentNotifications !== origStaff ||
      enableStaffMorningDigest !== origMorning ||
      enableStaffPreSlotReminders !== origPreSlot ||
      enableStaffOverdueAlerts !== origOverdue
    );
  }, [
    settings,
    enableAppointmentReminders,
    appointmentReminder24hEnabled,
    appointmentReminder2hEnabled,
    enableStaffAppointmentNotifications,
    enableStaffMorningDigest,
    enableStaffPreSlotReminders,
    enableStaffOverdueAlerts,
  ]);

  const handleSaveSettings = useCallback(async () => {
    setSaving(true);
    try {
      const [updated, err] = await clinicService.updateSettings({
        enableAppointmentReminders,
        appointmentReminder24hEnabled,
        appointmentReminder2hEnabled,
        enableStaffAppointmentNotifications,
        enableStaffMorningDigest,
        enableStaffPreSlotReminders,
        enableStaffOverdueAlerts,
      });

      if (err || !updated) {
        notify.error(err?.message || 'Could not save appointment reminder settings.');
        return;
      }

      notify.success('Appointment reminder preferences updated successfully.');
      onSettingsUpdated?.(updated);
    } catch {
      notify.error('Failed to save appointment reminder preferences.');
    } finally {
      setSaving(false);
    }
  }, [
    enableAppointmentReminders,
    appointmentReminder24hEnabled,
    appointmentReminder2hEnabled,
    enableStaffAppointmentNotifications,
    enableStaffMorningDigest,
    enableStaffPreSlotReminders,
    enableStaffOverdueAlerts,
    onSettingsUpdated,
  ]);

  return (
    <Card
      data-testid="appointment-reminder-settings-card"
      testID="appointment-reminder-settings-card"
    >
      <CardHeader
        icon="calendarCheck"
        title="Appointment Push Reminders & Alerts"
        subtitle="Manage automatic 24-hour and 2-hour patient reminders and staff schedule alerts"
      />
      <CardContent>
        {showSkeletons ? (
          <SkeletonList rows={4} />
        ) : (
          <View style={styles.container}>
            {/* Group 1: Patient Reminders */}
            <View style={styles.toggleRow}>
              <View style={styles.toggleInfo}>
                <View style={styles.titleWithIcon}>
                  <Icon name="bell" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    Automatic Patient Appointment Reminders
                  </ThemedText>
                </View>
                <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
                  Send automatic appointment reminders and mobile notifications before scheduled visits.
                </ThemedText>
              </View>
              <View data-testid="switch-master-reminders" testID="switch-master-reminders">
                <Switch
                  value={enableAppointmentReminders}
                  onValueChange={setEnableAppointmentReminders}
                  accessibilityLabel="Toggle Automatic Appointment Reminders"
                />
              </View>
            </View>

            <View
              style={[
                styles.subGroup,
                !enableAppointmentReminders && styles.subGroupDisabled,
              ]}
              pointerEvents={enableAppointmentReminders ? 'auto' : 'none'}
            >
              <View style={styles.subGroupHeader}>
                <View style={styles.iconWrap}>
                  <Icon name="calendar" size={theme.sizes.iconSm} color={theme.colors.primary} />
                </View>
                <View style={styles.subGroupInfo}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    Patient Advance Reminders
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Choose when patients receive automatic reminders before their clinic visit.
                  </ThemedText>
                </View>
              </View>

              <View style={styles.subToggleRow}>
                <View style={styles.toggleInfo}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    24-Hour Advance Reminder
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
                    Remind patients 24 hours before their scheduled appointment with visit details.
                  </ThemedText>
                </View>
                <View data-testid="switch-reminder-24h" testID="switch-reminder-24h">
                  <Switch
                    value={appointmentReminder24hEnabled}
                    onValueChange={setAppointmentReminder24hEnabled}
                    disabled={!enableAppointmentReminders}
                    accessibilityLabel="Toggle 24-Hour Advance Push Reminder"
                  />
                </View>
              </View>

              <View style={styles.subToggleRow}>
                <View style={styles.toggleInfo}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    2-Hour Advance Reminder
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
                    Send a same-day reminder 2 hours before the appointment time.
                  </ThemedText>
                </View>
                <View data-testid="switch-reminder-2h" testID="switch-reminder-2h">
                  <Switch
                    value={appointmentReminder2hEnabled}
                    onValueChange={setAppointmentReminder2hEnabled}
                    disabled={!enableAppointmentReminders}
                    accessibilityLabel="Toggle 2-Hour Advance Push Reminder"
                  />
                </View>
              </View>
            </View>

            {/* Group 2: Clinician & Staff Schedule Alerts */}
            <View style={styles.toggleRow}>
              <View style={styles.toggleInfo}>
                <View style={styles.titleWithIcon}>
                  <Icon name="calendar" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    Doctor &amp; Staff Schedule Alerts
                  </ThemedText>
                </View>
                <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
                  Notify clinicians in the workstation for booking updates, upcoming visits, and overdue appointments.
                </ThemedText>
              </View>
              <View data-testid="switch-staff-notifications" testID="switch-staff-notifications">
                <Switch
                  value={enableStaffAppointmentNotifications}
                  onValueChange={setEnableStaffAppointmentNotifications}
                  accessibilityLabel="Toggle Doctor / Staff Calendar Notifications"
                />
              </View>
            </View>

            <View
              style={[
                styles.subGroup,
                !enableStaffAppointmentNotifications && styles.subGroupDisabled,
              ]}
              pointerEvents={enableStaffAppointmentNotifications ? 'auto' : 'none'}
            >
              <View style={styles.subGroupHeader}>
                <View style={styles.iconWrap}>
                  <Icon name="clock" size={theme.sizes.iconSm} color={theme.colors.primary} />
                </View>
                <View style={styles.subGroupInfo}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    Clinician Schedule Alert Timing
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Choose which daily summaries, pre-visit prompts, and overdue alerts clinicians receive.
                  </ThemedText>
                </View>
              </View>

              <View style={styles.subToggleRow}>
                <View style={styles.toggleInfo}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    Day-of Morning Summary (8:00 AM)
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
                    Send each clinician a morning summary of today&apos;s scheduled visits and online consultations.
                  </ThemedText>
                </View>
                <View data-testid="switch-staff-morning-digest" testID="switch-staff-morning-digest">
                  <Switch
                    value={enableStaffMorningDigest}
                    onValueChange={setEnableStaffMorningDigest}
                    disabled={!enableStaffAppointmentNotifications}
                    accessibilityLabel="Toggle Day-of Morning Summary"
                  />
                </View>
              </View>

              <View style={styles.subToggleRow}>
                <View style={styles.toggleInfo}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    Pre-Appointment Reminder (15 min before)
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
                    Remind the attending clinician 10–15 minutes before an appointment starts.
                  </ThemedText>
                </View>
                <View data-testid="switch-staff-pre-slot" testID="switch-staff-pre-slot">
                  <Switch
                    value={enableStaffPreSlotReminders}
                    onValueChange={setEnableStaffPreSlotReminders}
                    disabled={!enableStaffAppointmentNotifications}
                    accessibilityLabel="Toggle Pre-Appointment Reminder"
                  />
                </View>
              </View>

              <View style={styles.subToggleRow}>
                <View style={styles.toggleInfo}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    Overdue Alert (15 min overdue)
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.toggleSubtitle}>
                    Alert staff when a pending or confirmed appointment is more than 15 minutes past start time.
                  </ThemedText>
                </View>
                <View data-testid="switch-staff-overdue" testID="switch-staff-overdue">
                  <Switch
                    value={enableStaffOverdueAlerts}
                    onValueChange={setEnableStaffOverdueAlerts}
                    disabled={!enableStaffAppointmentNotifications}
                    accessibilityLabel="Toggle Overdue Escalation Alert"
                  />
                </View>
              </View>
            </View>

            {isDirty || saving ? (
              <View style={styles.saveRow}>
                <Button
                  data-testid="btn-save-reminder-settings"
                  testID="btn-save-reminder-settings"
                  title={saving ? 'Saving Preferences...' : 'Save Reminder Preferences'}
                  variant="primary"
                  onPress={handleSaveSettings}
                  disabled={saving}
                  loading={saving}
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
    gap: theme.spacing.lg,
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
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
    lineHeight: 18,
  },
  subGroup: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.md,
    marginLeft: theme.spacing.sm,
  },
  subGroupDisabled: {
    opacity: 0.4,
  },
  subGroupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingBottom: theme.spacing.xs,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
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
  subGroupInfo: {
    flex: 1,
    gap: 2,
  },
  subToggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
  },
  saveRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: theme.spacing.xs,
  },
});
