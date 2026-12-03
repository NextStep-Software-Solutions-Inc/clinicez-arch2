import React, { useState, useEffect, useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Badge from '../ui/Badge';
import Switch from '../ui/Switch';
import { Card, CardContent, CardHeader } from '../ui/Card';
import { SkeletonList } from '../ui/Skeleton';
import { theme } from '../../constants/theme';
import { notify } from '../../utils/feedback';
import { clinicService, ClinicSettingsRecord } from '../../services/clinicService';

export interface QueueCallingSettingsCardProps {
  settings: ClinicSettingsRecord | null;
  onSettingsUpdated?: (updated: ClinicSettingsRecord) => void;
  showSkeletons?: boolean;
}

export default function QueueCallingSettingsCard({
  settings,
  onSettingsUpdated,
  showSkeletons = false,
}: QueueCallingSettingsCardProps) {
  const [allowDirectCalling, setAllowDirectCalling] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (settings) {
      setAllowDirectCalling(Boolean(settings.enableChipLevelQueueCalling));
    }
  }, [settings]);

  const handleToggleDirectCalling = useCallback(
    async (val: boolean) => {
      setAllowDirectCalling(val);
      setSaving(true);
      try {
        const [updated, err] = await clinicService.updateSettings({
          enableChipLevelQueueCalling: val,
        });
        if (err || !updated) {
          setAllowDirectCalling(!val);
          notify.error(err?.message || 'Could not update queue calling preferences.');
          return;
        }
        notify.success(
          val
            ? 'Direct calling from patient queue badges enabled.'
            : 'Direct badge calling turned off. Patients will be called in order.'
        );
        onSettingsUpdated?.(updated);
      } catch {
        setAllowDirectCalling(!val);
        notify.error('Failed to save queue calling settings.');
      } finally {
        setSaving(false);
      }
    },
    [onSettingsUpdated]
  );

  return (
    <Card testID="queue-calling-settings-card">
      <CardHeader
        icon="ticket"
        title="Queue Calling Controls"
        subtitle="Choose whether clinicians can call specific waiting patients directly from patient queue badges"
        rightAction={
          allowDirectCalling ? (
            <Badge label="Direct Calling Active" variant="primary" size="sm" />
          ) : undefined
        }
      />
      <CardContent>
        {showSkeletons ? (
          <SkeletonList rows={2} />
        ) : (
          <View style={styles.container}>
            <View style={styles.toggleRow}>
              <View style={styles.textContainer}>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Allow calling directly from patient queue badges
                </ThemedText>
                <ThemedText
                  variant="caption"
                  color={theme.colors.textMuted}
                  style={styles.subtext}
                >
                  When turned on, clinicians can call a specific waiting patient directly from their queue badge in Consultations. When turned off (recommended for standard clinics), clinicians use the sequential &quot;Call next patient&quot; button.
                </ThemedText>
              </View>
              <Switch
                value={allowDirectCalling}
                onValueChange={handleToggleDirectCalling}
                disabled={saving}
                accessibilityLabel="Allow calling directly from patient queue badges"
              />
            </View>
          </View>
        )}
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.md,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.md,
  },
  textContainer: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  subtext: {
    lineHeight: 18,
  },
});
