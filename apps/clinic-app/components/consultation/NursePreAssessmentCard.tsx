import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Card, CardHeader, CardContent } from '../ui/Card';
import ThemedText from '../ui/ThemedText';
import MarkdownText from '../ui/MarkdownText';
import Badge from '../ui/Badge';
import { theme } from '../../constants/theme';
import type { TriageVitals } from '../../services/clinicService';

export interface NursePreAssessmentCardProps {
  vitals: TriageVitals | null | undefined;
  fallbackNurseName?: string | null;
}

function formatRecordedTime(iso?: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function NursePreAssessmentCard({
  vitals,
  fallbackNurseName,
}: NursePreAssessmentCardProps) {
  const observationChips = vitals?.preAssessmentRemarks
    ? vitals.preAssessmentRemarks
        .split('•')
        .map((item) => item.trim())
        .filter(Boolean)
    : [];
  const notesText = vitals?.preAssessmentNotes?.trim() || '';
  const acuity = vitals?.triageAcuityReason?.trim() || '';

  if (!vitals || (observationChips.length === 0 && !notesText && !acuity)) {
    return null;
  }

  const nurseSnapshotName =
    vitals.recordedByNurseName?.trim() ||
    fallbackNurseName?.trim() ||
    null;
  const recordedTime = formatRecordedTime(vitals.recordedAt);

  const acuityVariant =
    acuity === 'Emergency'
      ? 'emergency'
      : acuity === 'Urgent'
      ? 'urgent'
      : 'routine';

  const subtitleText = nurseSnapshotName
    ? `Recorded by ${nurseSnapshotName}${recordedTime ? ` • ${recordedTime}` : ''}`
    : recordedTime
      ? `Recorded at ${recordedTime}`
      : 'Triage handoff summary';

  const hasBodyContent = observationChips.length > 0 || Boolean(notesText);

  return (
    <Card style={styles.card} testID="nurse-pre-assessment-card">
      <CardHeader
        title="Nurse Pre-assessment"
        icon="clipboardCheck"
        subtitle={subtitleText}
        rightAction={
          acuity ? (
            <Badge
              label={`Triage: ${acuity}`}
              variant={acuityVariant}
              size="sm"
            />
          ) : undefined
        }
      />

      {hasBodyContent ? (
        <CardContent style={styles.bodySection}>
          {observationChips.length > 0 ? (
            <View style={styles.observationsRow}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                Observations
              </ThemedText>
              <View style={styles.chipsWrap}>
                {observationChips.map((chip) => (
                  <Badge
                    key={chip}
                    label={chip}
                    variant="primary"
                    size="sm"
                    icon="check"
                  />
                ))}
              </View>
            </View>
          ) : null}

          {notesText ? (
            <View style={styles.notesBox}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                Notes
              </ThemedText>
              <MarkdownText size="small" compact>
                {notesText}
              </MarkdownText>
            </View>
          ) : null}
        </CardContent>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
    ...theme.shadows.sm,
  },
  bodySection: {
    gap: theme.spacing.sm,
  },
  observationsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  chipsWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    flex: 1,
  },
  notesBox: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.borderLight,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    gap: 2,
  },
});
