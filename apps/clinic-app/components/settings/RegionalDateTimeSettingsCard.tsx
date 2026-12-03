import React, { useState, useEffect, useMemo } from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Chip from '../ui/Chip';
import Icon from '../ui/Icon';
import Input from '../ui/Input';
import { Card, CardContent, CardHeader } from '../ui/Card';
import { SkeletonList } from '../ui/Skeleton';
import { theme } from '../../constants/theme';
import { webTransition } from '../../constants/motion';
import { useClinic } from '../../context/ClinicContext';
import {
  CLINIC_COMMON_TIMEZONES,
  CLINIC_DATE_FORMAT_OPTIONS,
  CLINIC_TIME_FORMAT_OPTIONS,
  ClinicTimeFormat,
  formatClinicDate,
  formatClinicTime,
  formatClinicDateTime,
  getClinicTodayStr,
} from '../../services/clinicService';
import { Alert, notify } from '../../utils/feedback';

interface RegionalDateTimeSettingsCardProps {
  showSkeletons?: boolean;
  onSaved?: () => void;
}

const HUMAN_DATE_FORMAT_DESCRIPTIONS: Record<string, string> = {
  'MMM d, yyyy': 'Month first · e.g. Oct 22, 2026',
  'd MMM yyyy': 'Day first · e.g. 22 Oct 2026',
  'dd/MM/yyyy': 'Day / Month / Year · e.g. 22/10/2026',
  'MM/dd/yyyy': 'Month / Day / Year · e.g. 10/22/2026',
  'yyyy-MM-dd': 'Year-Month-Day · e.g. 2026-10-22',
};

const HUMAN_TIME_FORMAT_LABELS: Record<ClinicTimeFormat, { label: string; description: string }> = {
  '12h': {
    label: '12-Hour Clock (AM / PM)',
    description: 'Standard clock showing AM and PM',
  },
  '24h': {
    label: '24-Hour Clock',
    description: 'Clinical 24-hour clock (00:00 – 23:59)',
  },
};

export default function RegionalDateTimeSettingsCard({
  showSkeletons = false,
  onSaved,
}: RegionalDateTimeSettingsCardProps) {
  const {
    timeZoneId,
    dateFormat,
    timeFormat,
    workspaceTimeZoneId,
    workspaceDateFormat,
    workspaceProfile,
    isRegionalOverridden,
    setRegionalSettings,
  } = useClinic();

  const [selectedTimeZone, setSelectedTimeZone] = useState<string>(timeZoneId || 'Asia/Manila');
  const [customTimeZoneInput, setCustomTimeZoneInput] = useState<string>(timeZoneId || 'Asia/Manila');
  const [selectedDateFormat, setSelectedDateFormat] = useState<string>(dateFormat || 'MMM d, yyyy');
  const [selectedTimeFormat, setSelectedTimeFormat] = useState<ClinicTimeFormat>(timeFormat || '12h');
  const [saving, setSaving] = useState<boolean>(false);
  const [tzError, setTzError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedTimeZone(timeZoneId || 'Asia/Manila');
    setCustomTimeZoneInput(timeZoneId || 'Asia/Manila');
    setSelectedDateFormat(dateFormat || 'MMM d, yyyy');
    setSelectedTimeFormat(timeFormat || '12h');
    setTzError(null);
  }, [timeZoneId, dateFormat, timeFormat]);

  const validateTimeZone = (tz: string): boolean => {
    const clean = tz.trim();
    if (!clean) return false;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: clean }).format(new Date());
      return true;
    } catch {
      return false;
    }
  };

  const handleSelectTimeZoneChip = (tz: string) => {
    setSelectedTimeZone(tz);
    setCustomTimeZoneInput(tz);
    setTzError(null);
  };

  const handleCustomTimeZoneChange = (text: string) => {
    setCustomTimeZoneInput(text);
    const trimmed = text.trim();
    if (!trimmed) {
      setTzError('Time zone cannot be empty (e.g. Asia/Manila).');
      return;
    }
    if (validateTimeZone(trimmed)) {
      setSelectedTimeZone(trimmed);
      setTzError(null);
    } else {
      setTzError('Enter a valid time zone (e.g. Asia/Manila, Asia/Singapore, UTC).');
    }
  };

  const handleSaveRegional = async () => {
    const candidateTz = customTimeZoneInput.trim() || selectedTimeZone;
    if (!validateTimeZone(candidateTz)) {
      setTzError('Enter a valid time zone (e.g. Asia/Manila, Asia/Singapore, UTC).');
      Alert.alert(
        'Invalid Time Zone',
        'Please select or enter a valid time zone (such as Asia/Manila, Asia/Singapore, America/New_York, or UTC).'
      );
      return;
    }

    setSaving(true);
    try {
      const success = await setRegionalSettings({
        timeZoneId: candidateTz,
        dateFormat: selectedDateFormat,
        timeFormat: selectedTimeFormat,
      });
      if (success) {
        notify.success('Clinic time zone, date, and time formats saved.');
        onSaved?.();
      } else {
        Alert.alert(
          'Saved locally',
          'Regional date and time settings updated on this workstation, but could not sync to server.'
        );
      }
    } catch (err: any) {
      Alert.alert('Save error', err?.message || 'Failed to save regional settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleRevertToWorkspace = async () => {
    setSaving(true);
    try {
      const success = await setRegionalSettings({
        timeZoneId: null,
        dateFormat: null,
        timeFormat: null,
      });
      if (success) {
        const revertedTz = workspaceTimeZoneId || 'Asia/Manila';
        const revertedDf = workspaceDateFormat || 'MMM d, yyyy';
        setSelectedTimeZone(revertedTz);
        setCustomTimeZoneInput(revertedTz);
        setSelectedDateFormat(revertedDf);
        setSelectedTimeFormat('12h');
        setTzError(null);
        notify.success('Reset to workspace regional defaults.');
        onSaved?.();
      } else {
        Alert.alert('Notice', 'Unable to sync reset to server.');
      }
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to reset regional settings.');
    } finally {
      setSaving(false);
    }
  };

  const sampleNow = useMemo(() => new Date(), [selectedTimeZone, selectedDateFormat, selectedTimeFormat]);
  const previewDateTime = formatClinicDateTime(sampleNow, {
    dateFormat: selectedDateFormat,
    timeFormat: selectedTimeFormat,
    timeZoneId: selectedTimeZone,
  });
  const previewQueueDate = getClinicTodayStr(sampleNow, selectedTimeZone);

  const workspaceDisplayName = workspaceProfile?.displayName || 'Workspace';
  const baseTimeZone = timeZoneId || 'Asia/Manila';
  const baseDateFormat = dateFormat || 'MMM d, yyyy';
  const baseTimeFormat = timeFormat || '12h';
  const hasPendingChanges =
    selectedTimeZone !== baseTimeZone ||
    customTimeZoneInput.trim() !== baseTimeZone ||
    selectedDateFormat !== baseDateFormat ||
    selectedTimeFormat !== baseTimeFormat;

  return (
    <Card style={styles.card} testID="regional-datetime-card">
      <CardHeader
        icon="globe"
        title="Regional Time Zone, Date & Time Format"
        subtitle="Used for queues, end-of-day closing times, consultations, billing, and printed documents"
        rightAction={
          !showSkeletons && isRegionalOverridden ? (
            <Badge
              label="Custom Clinic Setting"
              variant="warning"
              size="sm"
            />
          ) : undefined
        }
      />
      <CardContent>
        {showSkeletons ? (
          <SkeletonList rows={3} />
        ) : (
          <View style={styles.container}>
            {/* Live Preview & Optional Workspace Reset */}
            <View style={styles.previewCard}>
              <View style={styles.previewCol}>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.previewKicker}>
                  LIVE CLINIC CLOCK PREVIEW
                </ThemedText>
                <ThemedText variant="h3" color={theme.colors.primaryDark}>
                  {previewDateTime}
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {`${selectedTimeZone.replace(/_/g, ' ')} · Queue date: ${previewQueueDate}`}
                </ThemedText>
              </View>
              {isRegionalOverridden ? (
                <Button
                  title="Use Workspace Default"
                  variant="secondary"
                  icon="undo"
                  size="sm"
                  onPress={handleRevertToWorkspace}
                  disabled={saving}
                />
              ) : (
                <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.inheritedNote}>
                  {`Matching ${workspaceDisplayName} defaults`}
                </ThemedText>
              )}
            </View>

            {/* Group 1: Clinic Time Zone */}
            <View style={styles.sectionBlock}>
              <View style={styles.sectionHeadingRow}>
                <Icon name="globe" size={theme.sizes.iconSm} color={theme.colors.primary} />
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Clinic Time Zone
                </ThemedText>
              </View>
              <View style={styles.chipGrid}>
                {CLINIC_COMMON_TIMEZONES.map((tz) => {
                  const isSelected = selectedTimeZone === tz;
                  return (
                    <Chip
                      key={tz}
                      label={tz.replace(/_/g, ' ')}
                      active={isSelected}
                      size="sm"
                      onPress={() => handleSelectTimeZoneChip(tz)}
                      accessibilityLabel={`Select timezone ${tz}`}
                    />
                  );
                })}
              </View>
              <Input
                label="Other Time Zone"
                value={customTimeZoneInput}
                onChangeText={handleCustomTimeZoneChange}
                placeholder="e.g. Asia/Manila, Asia/Singapore, UTC"
                error={tzError ?? undefined}
                helperText="Used for daily queue reset and end-of-day closing times."
              />
            </View>

            <View style={styles.sectionDivider} />

            {/* Group 2: Date & Time Display */}
            <View style={styles.sectionBlock}>
              <View style={styles.sectionHeadingRow}>
                <Icon name="calendar" size={theme.sizes.iconSm} color={theme.colors.primary} />
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Date &amp; Time Display
                </ThemedText>
              </View>

              <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.subGroupLabel}>
                Date Format
              </ThemedText>
              <View style={styles.optionsGrid}>
                {CLINIC_DATE_FORMAT_OPTIONS.map((fmt) => {
                  const isSelected = selectedDateFormat === fmt.value;
                  const liveExample = formatClinicDate(sampleNow, {
                    dateFormat: fmt.value,
                    timeZoneId: selectedTimeZone,
                  });
                  const humanDescription = HUMAN_DATE_FORMAT_DESCRIPTIONS[fmt.value] ?? fmt.example;
                  return (
                    <Pressable
                      key={fmt.value}
                      onPress={() => setSelectedDateFormat(fmt.value)}
                      accessibilityRole="radio"
                      accessibilityLabel={`Date format ${liveExample}`}
                      accessibilityState={{ selected: isSelected }}
                      style={(state: any) => [
                        styles.formatCard,
                        isSelected && styles.formatCardSelected,
                        state.hovered && !isSelected && styles.formatCardHover,
                      ]}
                    >
                      <View style={styles.formatCardTop}>
                        <ThemedText
                          variant="bodyBold"
                          color={isSelected ? theme.colors.primaryDark : theme.colors.text}
                        >
                          {liveExample}
                        </ThemedText>
                        <View style={[styles.radioOuter, isSelected && styles.radioOuterSelected]}>
                          {isSelected ? <View style={styles.radioInner} /> : null}
                        </View>
                      </View>
                      <ThemedText variant="caption" color={theme.colors.textMuted}>
                        {humanDescription}
                      </ThemedText>
                    </Pressable>
                  );
                })}
              </View>

              <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.subGroupLabel}>
                Clock Format
              </ThemedText>
              <View style={styles.timeFormatRow}>
                {CLINIC_TIME_FORMAT_OPTIONS.map((tf) => {
                  const isSelected = selectedTimeFormat === tf.value;
                  const liveExample = formatClinicTime(sampleNow, {
                    timeFormat: tf.value,
                    timeZoneId: selectedTimeZone,
                  });
                  const copy = HUMAN_TIME_FORMAT_LABELS[tf.value] ?? {
                    label: tf.label,
                    description: tf.description,
                  };
                  return (
                    <Pressable
                      key={tf.value}
                      onPress={() => setSelectedTimeFormat(tf.value)}
                      accessibilityRole="radio"
                      accessibilityLabel={`Time format ${copy.label}`}
                      accessibilityState={{ selected: isSelected }}
                      style={(state: any) => [
                        styles.timeFormatCard,
                        isSelected && styles.formatCardSelected,
                        state.hovered && !isSelected && styles.formatCardHover,
                      ]}
                    >
                      <View style={styles.formatCardTop}>
                        <View style={styles.timeTitleGroup}>
                          <ThemedText
                            variant="bodyBold"
                            color={isSelected ? theme.colors.primaryDark : theme.colors.text}
                          >
                            {copy.label}
                          </ThemedText>
                          <ThemedText
                            variant="smallBold"
                            color={isSelected ? theme.colors.primary : theme.colors.textMuted}
                          >
                            {liveExample}
                          </ThemedText>
                        </View>
                        <View style={[styles.radioOuter, isSelected && styles.radioOuterSelected]}>
                          {isSelected ? <View style={styles.radioInner} /> : null}
                        </View>
                      </View>
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>
                        {copy.description}
                      </ThemedText>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Save Actions */}
            {hasPendingChanges || saving ? (
              <View style={styles.actionsEnd}>
                <Button
                  title="Save Regional Settings"
                  icon="check"
                  size="sm"
                  onPress={handleSaveRegional}
                  loading={saving}
                  disabled={saving || Boolean(tzError)}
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
    gap: theme.spacing.lg,
  },
  previewCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceMuted,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  previewCol: {
    flex: 1,
    minWidth: 200,
    gap: 2,
  },
  previewKicker: {
    letterSpacing: 0.4,
  },
  inheritedNote: {
    flexShrink: 1,
  },
  sectionBlock: {
    width: '100%',
    minWidth: 0,
    gap: theme.spacing.sm,
  },
  sectionHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  sectionDivider: {
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.borderLight,
    width: '100%',
  },
  subGroupLabel: {
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: theme.spacing.xs,
  },
  chipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  optionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  formatCard: {
    flexGrow: 1,
    flexBasis: 190,
    minWidth: 0,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    gap: 4,
    ...(webTransition(['background-color', 'border-color', 'box-shadow']) as any),
  },
  formatCardHover: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.borderDark,
  },
  formatCardSelected: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primarySubtle,
  },
  formatCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  timeFormatRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  timeFormatCard: {
    flex: 1,
    flexBasis: 240,
    minWidth: 0,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    gap: 6,
    ...(webTransition(['background-color', 'border-color', 'box-shadow']) as any),
  },
  timeTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
    flex: 1,
  },
  radioOuter: {
    width: 18,
    height: 18,
    borderRadius: theme.radii.full,
    borderWidth: 2,
    borderColor: theme.colors.borderDark,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  radioOuterSelected: {
    borderColor: theme.colors.primary,
  },
  radioInner: {
    width: 8,
    height: 8,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
  },
  actionsEnd: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingTop: theme.spacing.xs,
  },
});
