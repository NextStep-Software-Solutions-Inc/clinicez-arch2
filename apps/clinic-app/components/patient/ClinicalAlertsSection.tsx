import React from 'react';
import {
  View,
  StyleSheet,
} from 'react-native';
import ThemedText from '../ui/ThemedText';
import Icon, { IconName } from '../ui/Icon';
import Button from '../ui/Button';
import Chip from '../ui/Chip';
import Input from '../ui/Input';
import { theme } from '../../constants/theme';

export interface AlertPreset {
  id: string;
  label: string;
  tag: string;
  icon?: IconName;
  variant: 'emergency' | 'urgent' | 'warning' | 'info';
}

export const CLINICAL_ALERT_PRESETS: AlertPreset[] = [
  {
    id: 'fall-risk',
    label: 'High Fall Risk',
    tag: 'High Fall Risk',
    icon: 'alert',
    variant: 'emergency',
  },
  {
    id: 'hearing',
    label: 'Hearing Impaired',
    tag: 'Hearing Impaired',
    icon: 'info',
    variant: 'warning',
  },
  {
    id: 'vision',
    label: 'Visually Impaired',
    tag: 'Visually Impaired',
    icon: 'eye',
    variant: 'warning',
  },
  {
    id: 'mobility',
    label: 'Wheelchair / Mobility Assist',
    tag: 'Wheelchair / Mobility Assist',
    icon: 'accessibility',
    variant: 'info',
  },
  {
    id: 'seizure',
    label: 'Seizure Precautions',
    tag: 'Seizure Precautions',
    icon: 'zap',
    variant: 'emergency',
  },
  {
    id: 'left-arm',
    label: 'Left Arm Alert (No BP/IV)',
    tag: 'Left Arm Alert (No BP/IV)',
    icon: 'alertCircle',
    variant: 'urgent',
  },
  {
    id: 'right-arm',
    label: 'Right Arm Alert (No BP/IV)',
    tag: 'Right Arm Alert (No BP/IV)',
    icon: 'alertCircle',
    variant: 'urgent',
  },
  {
    id: 'combative',
    label: 'Combative / Aggressive Risk',
    tag: 'Combative Risk',
    icon: 'alert',
    variant: 'emergency',
  },
];

export interface ClinicalAlertsSectionProps {
  alerts: string;
  onChangeAlerts: (alerts: string) => void;
  disabled?: boolean;
}

/**
 * Checks if a preset tag exists inside the current alerts string.
 */
export function isPresetActive(alerts: string, tag: string): boolean {
  if (!alerts || !alerts.trim()) return false;
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(^|,\\s*)${escaped}(\\s*,|$)`, 'i');
  return regex.test(alerts);
}

/**
 * Toggles a preset tag in or out of the alerts string cleanly without orphaned commas.
 */
export function toggleAlertPreset(currentAlerts: string, tag: string): string {
  const current = currentAlerts.trim();
  if (isPresetActive(current, tag)) {
    // Remove the tag
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|,\\s*)${escaped}(\\s*,|$)`, 'i');
    const replaced = current.replace(regex, (match, prefix, suffix) => {
      if (prefix && suffix) return ', ';
      return '';
    });
    return replaced.replace(/^[,\s]+|[,\s]+$/g, '').trim();
  } else {
    // Add the tag
    if (!current) return tag;
    return `${current}, ${tag}`;
  }
}

export default function ClinicalAlertsSection({
  alerts,
  onChangeAlerts,
  disabled = false,
}: ClinicalAlertsSectionProps) {
  const handleToggle = (preset: AlertPreset) => {
    if (disabled) return;
    const nextAlerts = toggleAlertPreset(alerts, preset.tag);
    onChangeAlerts(nextAlerts);
  };

  const handleClear = () => {
    if (disabled) return;
    onChangeAlerts('');
  };

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Icon name="shield" size={16} color={theme.colors.emergencyText} />
          <ThemedText variant="captionBold" color={theme.colors.text}>
            Clinical & Safety Alerts
          </ThemedText>
        </View>
        {alerts.trim() ? (
          <Button
            title="Clear Alerts"
            variant="secondary"
            size="sm"
            onPress={handleClear}
            disabled={disabled}
          />
        ) : null}
      </View>

      <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.subtitle}>
        Flag important safety precautions shown on the patient&apos;s card and chart.
      </ThemedText>

      {/* Preset Chips */}
      <View style={styles.presetsGrid}>
        {CLINICAL_ALERT_PRESETS.map((preset) => {
          const active = isPresetActive(alerts, preset.tag);
          return (
            <Chip
              key={preset.id}
              label={preset.label}
              selected={active}
              tone={preset.variant === 'emergency' ? 'danger' : 'primary'}
              size="md"
              icon={preset.icon}
              rightIcon={active ? 'check' : undefined}
              onPress={() => handleToggle(preset)}
              disabled={disabled}
            />
          );
        })}
      </View>

      {/* Custom Alert Notes Input */}
      <View style={styles.inputBox}>
        <Input
          label="Safety Notes"
          placeholder="e.g. High Fall Risk, needs wheelchair assistance"
          value={alerts}
          onChangeText={onChangeAlerts}
          editable={!disabled}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.border,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  subtitle: {
    marginBottom: theme.spacing.xs,
  },
  presetsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  inputBox: {
    marginTop: theme.spacing.xs,
  },
});
