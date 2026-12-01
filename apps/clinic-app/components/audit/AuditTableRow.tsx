import React, { useState } from 'react';
import { View, StyleSheet, Pressable, Platform } from 'react-native';
import { theme } from '../../constants/theme';
import { ThemedText, Badge, Button, IconSlot, type BadgeVariant } from '../ui';
import { formatClinicDateTime, type ClinicAuditEntryDto } from '../../services/clinicService';
import { useClinic } from '../../context/ClinicContext';
import {
  formatAuditAction,
  formatAuditTarget,
  getActorInitials,
  type FormattedAuditAction,
} from '../../utils/auditFormatters';

export const AUDIT_TABLE_COLUMNS = {
  timestamp: 180,
  category: 104,
  severity: 86,
  action: 220,
  actor: 162,
  target: 170,
  patient: 148,
  outcome: 94,
  inspect: 110,
} as const;

export const AUDIT_TABLE_MIN_WIDTH =
  AUDIT_TABLE_COLUMNS.timestamp +
  AUDIT_TABLE_COLUMNS.category +
  AUDIT_TABLE_COLUMNS.severity +
  AUDIT_TABLE_COLUMNS.action +
  AUDIT_TABLE_COLUMNS.actor +
  AUDIT_TABLE_COLUMNS.target +
  AUDIT_TABLE_COLUMNS.patient +
  AUDIT_TABLE_COLUMNS.outcome +
  AUDIT_TABLE_COLUMNS.inspect +
  theme.spacing.md * 2;

export interface AuditTableRowProps {
  entry: ClinicAuditEntryDto;
  onInspect: (entry: ClinicAuditEntryDto) => void;
  isEven?: boolean;
  isSelected?: boolean;
  mode?: 'table' | 'card';
  dateFormat?: string;
  timeFormat?: string;
  timeZoneId?: string;
}

function getActionToneColor(tone: FormattedAuditAction['tone']): string {
  switch (tone) {
    case 'danger':
      return theme.colors.emergency;
    case 'warning':
      return theme.colors.warning;
    case 'success':
      return theme.colors.success;
    case 'info':
      return theme.colors.info;
    default:
      return theme.colors.textMuted;
  }
}

function getActorAvatarTone(role?: string | null) {
  const lower = (role || '').toLowerCase();
  if (lower.includes('doctor') || lower.includes('physician') || lower.includes('md')) {
    return {
      bg: theme.colors.primaryLight,
      border: theme.colors.primaryBorder,
      text: theme.colors.primaryDark,
    };
  }
  if (lower.includes('admin')) {
    return {
      bg: theme.colors.purpleBg,
      border: theme.colors.purpleBorder,
      text: theme.colors.purpleText,
    };
  }
  if (lower.includes('cashier') || lower.includes('billing')) {
    return {
      bg: theme.colors.warningBg,
      border: theme.colors.warningBorder,
      text: theme.colors.warningText,
    };
  }
  if (lower.includes('nurse') || lower.includes('staff') || lower.includes('reception')) {
    return {
      bg: theme.colors.infoBg,
      border: theme.colors.infoBorder,
      text: theme.colors.infoText,
    };
  }
  if (lower.includes('anonymous') || lower.includes('attacker') || lower.includes('security')) {
    return {
      bg: theme.colors.emergencyBg,
      border: theme.colors.emergencyBorder,
      text: theme.colors.emergencyText,
    };
  }
  return {
    bg: theme.colors.surfaceSubtle,
    border: theme.colors.border,
    text: theme.colors.textSecondary,
  };
}

export const AuditTableRow = React.memo(function AuditTableRow({
  entry,
  onInspect,
  isEven = false,
  isSelected = false,
  mode = 'table',
  dateFormat: propDateFormat,
  timeFormat: propTimeFormat,
  timeZoneId: propTimeZoneId,
}: AuditTableRowProps) {
  const clinic = useClinic();
  const [isHovered, setIsHovered] = useState(false);

  const activeDateFormat = propDateFormat || clinic?.dateFormat;
  const activeTimeFormat = propTimeFormat || clinic?.timeFormat;
  const activeTimeZoneId = propTimeZoneId || clinic?.timeZoneId;

  const formattedTimestamp = formatClinicDateTime(entry.timestamp, {
    dateFormat: activeDateFormat,
    timeFormat: activeTimeFormat,
    timeZoneId: activeTimeZoneId,
    fallback: entry.timestamp,
  });

  const formattedAction = formatAuditAction(entry.action);
  const formattedTarget = formatAuditTarget(entry.targetEntityType, entry.targetEntityId);
  const actorInitials = getActorInitials(entry.actorName);
  const avatarTone = getActorAvatarTone(entry.actorRole);
  const actionToneColor = getActionToneColor(formattedAction.tone);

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

  const leftAccentStyle =
    entry.severity === 'Emergency'
      ? styles.accentEmergency
      : entry.severity === 'Urgent'
        ? styles.accentUrgent
        : isSelected
          ? styles.accentSelected
          : styles.accentNone;

  const targetA11yLabel = [
    formattedTarget.label,
    formattedTarget.rawType && formattedTarget.rawType !== formattedTarget.label
      ? `(${formattedTarget.rawType})`
      : '',
    formattedTarget.fullId || '',
  ]
    .filter(Boolean)
    .join(' ');

  const targetTooltip = formattedTarget.fullId
    ? `${formattedTarget.rawType || formattedTarget.label} · ${formattedTarget.fullId}`
    : formattedTarget.rawType || formattedTarget.label;

  const webHoverHandlers =
    Platform.OS === 'web'
      ? ({
          onMouseEnter: () => setIsHovered(true),
          onMouseLeave: () => setIsHovered(false),
        } as any)
      : {};

  if (mode === 'card') {
    return (
      <View
        {...webHoverHandlers}
        style={[
          styles.card,
          leftAccentStyle,
          isEven ? styles.cardEven : styles.cardOdd,
          isHovered && !isSelected && styles.cardHovered,
          isSelected && styles.cardSelected,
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
              <View style={styles.categoryTag}>
                <ThemedText style={styles.cardCategory} numberOfLines={1}>
                  {entry.category}
                </ThemedText>
              </View>
            </View>
            <Badge variant={outcomeVariant} label={entry.outcome} size="sm" />
          </View>

          {/* Card Action: Plain-English Headline + Forensic Code */}
          <View style={styles.cardActionBlock}>
            <View style={styles.actionHeadlineRow}>
              <View style={[styles.actionToneDot, { backgroundColor: actionToneColor }]} />
              <ThemedText style={styles.cardActionTitle} numberOfLines={2}>
                {formattedAction.title}
              </ThemedText>
            </View>
            <ThemedText style={styles.actionCodeText} numberOfLines={1} tooltip={entry.action}>
              {entry.action}
            </ThemedText>
          </View>

          {/* Card Metadata Details */}
          <View style={styles.cardMetaGrid}>
            <View style={styles.cardActorRow}>
              <View
                style={[
                  styles.avatarCircle,
                  { backgroundColor: avatarTone.bg, borderColor: avatarTone.border },
                ]}
              >
                <ThemedText style={[styles.avatarInitials, { color: avatarTone.text }]}>
                  {actorInitials}
                </ThemedText>
              </View>
              <View style={styles.cardActorText}>
                <ThemedText style={styles.actorNameText} numberOfLines={1}>
                  {entry.actorName}
                </ThemedText>
                <ThemedText style={styles.actorRoleText} numberOfLines={1}>
                  {entry.actorRole}
                </ThemedText>
              </View>
            </View>

            <View style={styles.cardMetaRow} accessibilityLabel={targetA11yLabel}>
              <ThemedText style={styles.cardMetaKey}>Target:</ThemedText>
              <ThemedText style={styles.cardMetaVal} numberOfLines={1} tooltip={targetTooltip}>
                {formattedTarget.label}
                {formattedTarget.shortId ? ` · ${formattedTarget.shortId}` : ''}
              </ThemedText>
            </View>

            {entry.patientNameMasked ? (
              <View style={styles.cardMetaRow}>
                <ThemedText style={styles.cardMetaKey}>Patient:</ThemedText>
                <ThemedText style={styles.cardMetaVal} numberOfLines={1}>
                  {entry.patientNameMasked}
                  {entry.patientPinMasked ? ` [${entry.patientPinMasked}]` : ''}
                </ThemedText>
              </View>
            ) : null}
          </View>
        </Pressable>

        {/* Card Footer: Timestamp + Inspect CTA (sibling to avoid nested <button>) */}
        <View style={styles.cardFooter}>
          <View style={styles.cardTimestampGroup}>
            <IconSlot value="clock" size={theme.fontSizes.xs} color={theme.colors.textMuted} />
            <ThemedText style={styles.cardTimestamp} numberOfLines={1}>
              {formattedTimestamp}
            </ThemedText>
          </View>
          <Button
            size="sm"
            variant={isSelected ? 'primarySubtle' : 'secondary'}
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
      {...webHoverHandlers}
      style={[
        styles.row,
        leftAccentStyle,
        isEven ? styles.rowEven : styles.rowOdd,
        isHovered && !isSelected && styles.rowHovered,
        isSelected && styles.rowSelected,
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
          <ThemedText
            style={styles.timestampText}
            numberOfLines={1}
            tooltip={entry.timestamp}
          >
            {formattedTimestamp}
          </ThemedText>
        </View>

        {/* 2. Category */}
        <View style={[styles.cell, styles.colCategory]}>
          <View style={styles.categoryTag}>
            <ThemedText style={styles.categoryText} numberOfLines={1}>
              {entry.category}
            </ThemedText>
          </View>
        </View>

        {/* 3. Severity Badge (Dual visual + textual encoding) */}
        <View style={[styles.cell, styles.colSeverity, styles.cellCenter]}>
          <Badge variant={severityVariant} label={severityLabel} size="sm" />
        </View>

        {/* 4. Action: Plain-English Headline + Subtle Forensic Code */}
        <View style={[styles.cell, styles.colAction]}>
          <View style={styles.actionHeadlineRow}>
            <View style={[styles.actionToneDot, { backgroundColor: actionToneColor }]} />
            <ThemedText
              style={styles.actionTitleText}
              numberOfLines={1}
              tooltip={formattedAction.title}
            >
              {formattedAction.title}
            </ThemedText>
          </View>
          <ThemedText
            style={styles.actionCodeText}
            numberOfLines={1}
            tooltip={entry.action}
          >
            {entry.action}
          </ThemedText>
        </View>

        {/* 5. Actor: 28x28 Role-Tinted Initials Avatar + Name & Role */}
        <View style={[styles.cell, styles.colActor]}>
          <View style={styles.actorCellRow}>
            <View
              style={[
                styles.avatarCircle,
                { backgroundColor: avatarTone.bg, borderColor: avatarTone.border },
              ]}
            >
              <ThemedText style={[styles.avatarInitials, { color: avatarTone.text }]}>
                {actorInitials}
              </ThemedText>
            </View>
            <View style={styles.actorTextCol}>
              <ThemedText style={styles.actorNameText} numberOfLines={1}>
                {entry.actorName}
              </ThemedText>
              <ThemedText style={styles.actorRoleText} numberOfLines={1}>
                {entry.actorRole}
              </ThemedText>
            </View>
          </View>
        </View>

        {/* 6. Target: Humanized Entity Label + Short ID (raw entity preserved in a11y + tooltip) */}
        <View
          style={[styles.cell, styles.colTarget]}
          accessibilityLabel={targetA11yLabel}
        >
          <ThemedText
            style={styles.targetTypeText}
            numberOfLines={1}
            tooltip={targetTooltip}
          >
            {formattedTarget.label}
          </ThemedText>
          {formattedTarget.shortId ? (
            <ThemedText
              style={styles.targetIdText}
              numberOfLines={1}
              tooltip={formattedTarget.fullId}
            >
              {formattedTarget.shortId}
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
          variant={isSelected ? 'primarySubtle' : 'secondary'}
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
    minHeight: 64,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    borderLeftWidth: 3,
    ...(Platform.OS === 'web'
      ? ({
          transition: 'background-color 120ms ease, border-color 120ms ease',
        } as any)
      : {}),
  },
  rowClickableCells: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  accentNone: {
    borderLeftColor: theme.colors.transparent,
  },
  accentEmergency: {
    borderLeftColor: theme.colors.emergency,
  },
  accentUrgent: {
    borderLeftColor: theme.colors.urgent,
  },
  accentSelected: {
    borderLeftColor: theme.colors.primary,
  },
  rowEven: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  rowOdd: {
    backgroundColor: theme.colors.surface,
  },
  rowHovered: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  rowSelected: {
    backgroundColor: theme.colors.primarySubtle,
  },
  cell: {
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.xs,
  },
  cellCenter: {
    alignItems: 'center',
  },
  colTimestamp: {
    width: AUDIT_TABLE_COLUMNS.timestamp,
    flexShrink: 0,
  },
  colCategory: {
    width: AUDIT_TABLE_COLUMNS.category,
    flexShrink: 0,
  },
  colSeverity: {
    width: AUDIT_TABLE_COLUMNS.severity,
    flexShrink: 0,
  },
  colAction: {
    flex: 2.0,
    minWidth: AUDIT_TABLE_COLUMNS.action,
    overflow: 'hidden',
    gap: 2,
  },
  colActor: {
    flex: 1.4,
    minWidth: AUDIT_TABLE_COLUMNS.actor,
    overflow: 'hidden',
  },
  colTarget: {
    flex: 1.4,
    minWidth: AUDIT_TABLE_COLUMNS.target,
    overflow: 'hidden',
    gap: 2,
  },
  colPatient: {
    flex: 1.1,
    minWidth: AUDIT_TABLE_COLUMNS.patient,
    overflow: 'hidden',
    gap: 2,
  },
  colOutcome: {
    width: AUDIT_TABLE_COLUMNS.outcome,
    flexShrink: 0,
  },
  colInspect: {
    width: AUDIT_TABLE_COLUMNS.inspect,
    flexShrink: 0,
  },
  timestampText: {
    color: theme.colors.textSecondary,
    ...theme.typography.code,
    fontVariant: ['tabular-nums'],
  },
  categoryTag: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    paddingVertical: 2,
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  categoryText: {
    color: theme.colors.textSecondary,
    ...theme.typography.captionBold,
  },
  actionHeadlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    minWidth: 0,
  },
  actionToneDot: {
    width: 6,
    height: 6,
    borderRadius: theme.radii.full,
    flexShrink: 0,
  },
  actionTitleText: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.text,
    ...theme.typography.smallBold,
  },
  actionCodeText: {
    color: theme.colors.textMuted,
    ...theme.typography.code,
  },
  actorCellRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    minWidth: 0,
  },
  avatarCircle: {
    width: 28,
    height: 28,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarInitials: {
    ...theme.typography.captionBold,
  },
  actorTextCol: {
    flex: 1,
    minWidth: 0,
  },
  actorNameText: {
    color: theme.colors.text,
    ...theme.typography.smallBold,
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
    ...theme.typography.code,
  },
  patientNameText: {
    color: theme.colors.text,
    ...theme.typography.smallBold,
  },
  patientPinText: {
    color: theme.colors.textMuted,
    ...theme.typography.code,
  },
  patientFallbackText: {
    color: theme.colors.textLight,
    ...theme.typography.body,
  },
  // Responsive Card Mode (Mobile & Tablet < 1024px)
  card: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderLeftWidth: 3,
    padding: theme.spacing.md,
    marginHorizontal: theme.spacing.sm,
    marginVertical: theme.spacing.xs,
    gap: theme.spacing.sm,
    ...(Platform.OS === 'web'
      ? ({
          transition: 'background-color 120ms ease, border-color 120ms ease',
        } as any)
      : {}),
  },
  cardBodyPressable: {
    gap: theme.spacing.sm,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  cardEven: {
    backgroundColor: theme.colors.surfaceMuted,
  },
  cardOdd: {
    backgroundColor: theme.colors.surface,
  },
  cardHovered: {
    borderColor: theme.colors.borderDark,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  cardSelected: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primarySubtle,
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
    flexShrink: 1,
    minWidth: 0,
  },
  cardCategory: {
    color: theme.colors.textSecondary,
    ...theme.typography.captionBold,
  },
  cardActionBlock: {
    gap: 2,
  },
  cardActionTitle: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.text,
    ...theme.typography.bodyBold,
  },
  cardMetaGrid: {
    gap: theme.spacing.xs,
  },
  cardActorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: 2,
  },
  cardActorText: {
    flex: 1,
    minWidth: 0,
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
    minWidth: 0,
    color: theme.colors.textSecondary,
    ...theme.typography.small,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: theme.spacing.sm,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    gap: theme.spacing.sm,
  },
  cardTimestampGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 1,
    minWidth: 0,
  },
  cardTimestamp: {
    color: theme.colors.textMuted,
    ...theme.typography.code,
    fontVariant: ['tabular-nums'],
  },
});

export default AuditTableRow;
