import React from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import { theme } from '../../constants/theme';
import ThemedText from '../ui/ThemedText';
import Badge, { type BadgeVariant } from '../ui/Badge';
import Button from '../ui/Button';
import { formatClinicDateTime, type ClinicAuditEntryDto } from '../../services/clinicService';
import { useClinic } from '../../context/ClinicContext';

export interface AuditTableRowProps {
  entry: ClinicAuditEntryDto;
  onInspect: (entry: ClinicAuditEntryDto) => void;
  isEven?: boolean;
  mode?: 'table' | 'card';
  dateFormat?: string;
  timeFormat?: string;
  timeZoneId?: string;
}

export const AuditTableRow = React.memo(function AuditTableRow({
  entry,
  onInspect,
  isEven = false,
  mode = 'table',
  dateFormat: propDateFormat,
  timeFormat: propTimeFormat,
  timeZoneId: propTimeZoneId,
}: AuditTableRowProps) {
  const clinic = useClinic();
  const activeDateFormat = propDateFormat || clinic?.dateFormat;
  const activeTimeFormat = propTimeFormat || clinic?.timeFormat;
  const activeTimeZoneId = propTimeZoneId || clinic?.timeZoneId;

  const formattedTimestamp = formatClinicDateTime(entry.timestamp, {
    dateFormat: activeDateFormat,
    timeFormat: activeTimeFormat,
    timeZoneId: activeTimeZoneId,
    fallback: entry.timestamp,
  });

  const severityVariant: BadgeVariant =
    entry.severity === 'Emergency'
      ? 'emergency'
      : entry.severity === 'Urgent'
        ? 'urgent'
        : 'routine';

  const severityLabel = entry.severity === 'Emergency' ? 'STAT' : entry.severity;

  const outcomeVariant: BadgeVariant =
    entry.outcome === 'Success'
      ? 'success'
      : entry.outcome === 'Failure'
        ? 'emergency'
        : 'warning';

  if (mode === 'card') {
    return (
      <View
        style={[
          styles.card,
          isEven ? styles.cardEven : styles.cardOdd,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Inspect audit entry ${entry.action} by ${entry.actorName}`}
          onPress={() => onInspect(entry)}
          style={styles.cardBodyPressable}
        >
          {/* Card Header: Severity + Category + Outcome */}
          <View style={styles.cardHeader}>
            <View style={styles.cardHeaderLeft}>
              <Badge variant={severityVariant} label={severityLabel} size="sm" />
              <ThemedText style={styles.cardCategory} numberOfLines={1}>
                {entry.category}
              </ThemedText>
            </View>
            <Badge variant={outcomeVariant} label={entry.outcome} size="sm" />
          </View>

          {/* Card Action */}
          <ThemedText style={styles.cardAction} numberOfLines={2}>
            {entry.action}
          </ThemedText>

          {/* Card Metadata Details */}
          <View style={styles.cardMetaGrid}>
            <View style={styles.cardMetaRow}>
              <ThemedText style={styles.cardMetaKey}>Actor:</ThemedText>
              <ThemedText style={styles.cardMetaVal} numberOfLines={1}>
                {entry.actorName} ({entry.actorRole})
              </ThemedText>
            </View>

            <View style={styles.cardMetaRow}>
              <ThemedText style={styles.cardMetaKey}>Target:</ThemedText>
              <ThemedText style={styles.cardMetaVal} numberOfLines={1}>
                {entry.targetEntityType}{entry.targetEntityId ? ` (${entry.targetEntityId})` : ''}
              </ThemedText>
            </View>

            {entry.patientNameMasked ? (
              <View style={styles.cardMetaRow}>
                <ThemedText style={styles.cardMetaKey}>Patient:</ThemedText>
                <ThemedText style={styles.cardMetaVal} numberOfLines={1}>
                  {entry.patientNameMasked}{entry.patientPinMasked ? ` [${entry.patientPinMasked}]` : ''}
                </ThemedText>
              </View>
            ) : null}
          </View>
        </Pressable>

        {/* Card Footer: Timestamp + Inspect CTA (sibling to avoid nested <button>) */}
        <View style={styles.cardFooter}>
          <ThemedText style={styles.cardTimestamp}>
            {formattedTimestamp}
          </ThemedText>
          <Button
            size="sm"
            variant="secondary"
            icon="eye"
            title="Inspect"
            onPress={() => onInspect(entry)}
          />
        </View>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.row,
        isEven ? styles.rowEven : styles.rowOdd,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Inspect audit entry ${entry.action} by ${entry.actorName}`}
        onPress={() => onInspect(entry)}
        style={styles.rowClickableCells}
      >
        {/* 1. Timestamp */}
        <View style={[styles.cell, styles.colTimestamp]}>
          <ThemedText style={styles.timestampText}>{formattedTimestamp}</ThemedText>
        </View>

        {/* 2. Category */}
        <View style={[styles.cell, styles.colCategory]}>
          <ThemedText style={styles.categoryText} numberOfLines={1}>
            {entry.category}
          </ThemedText>
        </View>

        {/* 3. Severity Badge (Dual visual + textual encoding) */}
        <View style={[styles.cell, styles.colSeverity, styles.cellCenter]}>
          <Badge variant={severityVariant} label={severityLabel} size="sm" />
        </View>

        {/* 4. Action */}
        <View style={[styles.cell, styles.colAction]}>
          <ThemedText style={styles.actionText} numberOfLines={1}>
            {entry.action}
          </ThemedText>
        </View>

        {/* 5. Actor */}
        <View style={[styles.cell, styles.colActor]}>
          <ThemedText style={styles.actorNameText} numberOfLines={1}>
            {entry.actorName}
          </ThemedText>
          <ThemedText style={styles.actorRoleText} numberOfLines={1}>
            {entry.actorRole}
          </ThemedText>
        </View>

        {/* 6. Target */}
        <View style={[styles.cell, styles.colTarget]}>
          <ThemedText style={styles.targetTypeText} numberOfLines={1}>
            {entry.targetEntityType}
          </ThemedText>
          {entry.targetEntityId ? (
            <ThemedText style={styles.targetIdText} numberOfLines={1}>
              {entry.targetEntityId}
            </ThemedText>
          ) : null}
        </View>

        {/* 7. Patient (Masked) */}
        <View style={[styles.cell, styles.colPatient]}>
          {entry.patientNameMasked ? (
            <>
              <ThemedText style={styles.patientNameText} numberOfLines={1}>
                {entry.patientNameMasked}
              </ThemedText>
              {entry.patientPinMasked ? (
                <ThemedText style={styles.patientPinText} numberOfLines={1}>
                  {entry.patientPinMasked}
                </ThemedText>
              ) : null}
            </>
          ) : (
            <ThemedText style={styles.patientFallbackText}>—</ThemedText>
          )}
        </View>

        {/* 8. Outcome */}
        <View style={[styles.cell, styles.colOutcome, styles.cellCenter]}>
          <Badge variant={outcomeVariant} label={entry.outcome} size="sm" />
        </View>
      </Pressable>

      {/* 9. Inspect CTA (sibling outside row Pressable to avoid nested <button>) */}
      <View style={[styles.cell, styles.colInspect, styles.cellCenter]}>
        <Button
          size="sm"
          variant="secondary"
          icon="eye"
          title="Inspect"
          onPress={() => onInspect(entry)}
        />
      </View>
    </View>
  );
});

export const AuditCard = React.memo(function AuditCard(props: Omit<AuditTableRowProps, 'mode'>) {
  return <AuditTableRow {...props} mode="card" />;
});

export function formatTimestamp(
  isoString: string,
  options?: { dateFormat?: string; timeFormat?: string; timeZoneId?: string }
): string {
  try {
    return formatClinicDateTime(isoString, {
      dateFormat: options?.dateFormat,
      timeFormat: options?.timeFormat,
      timeZoneId: options?.timeZoneId,
      fallback: isoString,
    });
  } catch {
    return isoString;
  }
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    minHeight: theme.sizes.controlLg,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  rowClickableCells: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
  cardBodyPressable: {
    gap: theme.spacing.xs,
  },
  rowEven: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  rowOdd: {
    backgroundColor: theme.colors.surface,
  },
  cell: {
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.xs,
  },
  cellCenter: {
    alignItems: 'center',
  },
  colTimestamp: {
    width: 112,
    flexShrink: 0,
  },
  colCategory: {
    width: 82,
    flexShrink: 0,
  },
  colSeverity: {
    width: 72,
    flexShrink: 0,
  },
  colAction: {
    flex: 2.0,
    minWidth: 0,
    overflow: 'hidden',
  },
  colActor: {
    flex: 1.4,
    minWidth: 0,
    overflow: 'hidden',
  },
  colTarget: {
    flex: 1.4,
    minWidth: 0,
    overflow: 'hidden',
  },
  colPatient: {
    flex: 1.2,
    minWidth: 0,
    overflow: 'hidden',
  },
  colOutcome: {
    width: 74,
    flexShrink: 0,
  },
  colInspect: {
    width: 100,
    flexShrink: 0,
  },
  timestampText: {
    color: theme.colors.textSecondary,
    ...theme.typography.code,
  },
  categoryText: {
    color: theme.colors.text,
    ...theme.typography.smallBold,
  },
  actionText: {
    color: theme.colors.text,
    ...theme.typography.code,
  },
  actorNameText: {
    color: theme.colors.text,
    ...theme.typography.bodyBold,
  },
  actorRoleText: {
    color: theme.colors.textMuted,
    ...theme.typography.caption,
  },
  targetTypeText: {
    color: theme.colors.text,
    ...theme.typography.smallBold,
  },
  targetIdText: {
    color: theme.colors.textMuted,
    ...theme.typography.caption,
  },
  patientNameText: {
    color: theme.colors.text,
    ...theme.typography.smallBold,
  },
  patientPinText: {
    color: theme.colors.textMuted,
    ...theme.typography.caption,
  },
  patientFallbackText: {
    color: theme.colors.textLight,
    ...theme.typography.body,
  },
  card: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.md,
    marginHorizontal: theme.spacing.sm,
    marginVertical: theme.spacing.xs,
    gap: theme.spacing.xs,
  },
  cardEven: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  cardOdd: {
    backgroundColor: theme.colors.surface,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  cardCategory: {
    color: theme.colors.textSecondary,
    ...theme.typography.captionBold,
    textTransform: 'uppercase',
  },
  cardAction: {
    color: theme.colors.text,
    ...theme.typography.bodyBold,
    marginVertical: theme.spacing.xs,
  },
  cardMetaGrid: {
    gap: theme.spacing.xs,
  },
  cardMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  cardMetaKey: {
    color: theme.colors.textMuted,
    ...theme.typography.caption,
    width: 52,
  },
  cardMetaVal: {
    flex: 1,
    color: theme.colors.textSecondary,
    ...theme.typography.small,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: theme.spacing.xs,
    paddingTop: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  cardTimestamp: {
    color: theme.colors.textMuted,
    ...theme.typography.caption,
  },
});
export default AuditTableRow;
