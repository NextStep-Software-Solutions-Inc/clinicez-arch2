import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type PressableStateCallbackType,
  type ViewStyle,
} from 'react-native';
import { theme } from '../../constants/theme';
import { motionDurations, motionEasings, webTransition } from '../../constants/motion';
import ThemedText from '../ui/ThemedText';
import { IconSlot } from '../ui/Icon';
import Badge, { type BadgeVariant } from '../ui/Badge';
import Button from '../ui/Button';
import ErrorState from '../ui/ErrorState';
import { SkeletonList } from '../ui/Skeleton';
import {
  CollapsibleSection,
  RotatingChevron,
  ensureChartMotionStyles,
} from '../chart/chartMotion';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { notify } from '../../utils/feedback';
import {
  formatAuditAction,
  formatAuditTarget,
  formatClientIp,
  getActorInitials,
  parseAuditMetadata,
  parseAuditUserAgent,
  sanitizeAuditSummary,
  type FormattedAuditAction,
  type ParsedAuditMetadataRow,
} from '../../utils/auditFormatters';
import {
  formatClinicDateTime,
  type ClinicAuditEntryDetailDto,
  type ClinicAuditEntryDto,
} from '../../services/clinicService';
import { useClinic } from '../../context/ClinicContext';

type PressableInteractionState = PressableStateCallbackType & { hovered?: boolean };

interface DrawerInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const ZERO_INSETS: DrawerInsets = { top: 0, right: 0, bottom: 0, left: 0 };

let resolvedUseSafeAreaInsets: (() => DrawerInsets) | null = null;
try {
  // Lazy require keeps headless Bun test suites (which do not mock react-native-safe-area-context)
  // from crashing on React Native Flow internals while Expo/Metro still bundles the module normally.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const safeAreaModule = require('react-native-safe-area-context');
  if (typeof safeAreaModule?.useSafeAreaInsets === 'function') {
    resolvedUseSafeAreaInsets = safeAreaModule.useSafeAreaInsets;
  }
} catch {
  resolvedUseSafeAreaInsets = null;
}

function useSafeDrawerInsets(): DrawerInsets {
  if (!resolvedUseSafeAreaInsets) {
    return ZERO_INSETS;
  }
  try {
    return resolvedUseSafeAreaInsets() ?? ZERO_INSETS;
  } catch {
    return ZERO_INSETS;
  }
}

export type WebBodyPortalFn = (
  children: React.ReactNode,
  container: Element
) => React.ReactPortal;

/**
 * Resolves `react-dom`'s `createPortal` on browser Web so the desktop slide-over
 * drawer mounts directly on `document.body`, escaping `ResponsiveLayout`'s
 * `mainColumn` (`zIndex: 0` stacking context below `WorkstationSidebar`) and
 * `content` (`overflow: 'hidden'`, which clips `position: fixed` descendants
 * in Safari/WebKit beneath the 64px header bar).
 *
 * Returns `null` on native platforms, SSR without `document.body`, or headless
 * Bun test runs (where `renderToStaticMarkup` cannot render portals).
 */
export function resolveAuditDrawerWebPortal(options?: {
  platformOs?: string;
  doc?: { body?: unknown } | null;
  isBunRuntime?: boolean;
  loadCreatePortal?: () => WebBodyPortalFn | null;
}): WebBodyPortalFn | null {
  const platformOs = options?.platformOs ?? Platform.OS;
  const doc =
    options && 'doc' in options
      ? options.doc
      : typeof document !== 'undefined'
        ? document
        : null;
  const isBunRuntime =
    options?.isBunRuntime ??
    typeof (globalThis as Record<string, unknown>).Bun !== 'undefined';

  if (platformOs !== 'web' || !doc || !doc.body || isBunRuntime) {
    return null;
  }

  if (options?.loadCreatePortal) {
    return options.loadCreatePortal();
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const createPortal = (require('react-dom') as typeof import('react-dom')).createPortal;
    return typeof createPortal === 'function' ? createPortal : null;
  } catch {
    return null;
  }
}

export async function copyAuditText(label: string, value: string): Promise<boolean> {
  const cleanValue = (value || '').trim();
  if (!cleanValue) return false;

  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(cleanValue);
    } else if (
      typeof document !== 'undefined' &&
      typeof document.createElement === 'function' &&
      document.body
    ) {
      const textarea = document.createElement('textarea');
      textarea.value = cleanValue;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      if (typeof document.execCommand === 'function') {
        document.execCommand('copy');
      }
      document.body.removeChild(textarea);
    }
  } catch {
    // Clipboard access may be restricted in headless or sandboxed contexts
  }

  const description =
    cleanValue.length > 160 ? `${cleanValue.slice(0, 157)}...` : cleanValue;
  notify.success(`${label} copied`, {
    description,
    icon: 'copy',
  });
  return true;
}

function getActionToneVisuals(tone: FormattedAuditAction['tone']) {
  switch (tone) {
    case 'danger':
      return {
        bg: theme.colors.emergencyBg,
        border: theme.colors.emergencyBorder,
        color: theme.colors.emergencyText,
      };
    case 'warning':
      return {
        bg: theme.colors.urgentBg,
        border: theme.colors.urgentBorder,
        color: theme.colors.urgentText,
      };
    case 'success':
      return {
        bg: theme.colors.successBg,
        border: theme.colors.successBorder,
        color: theme.colors.successText,
      };
    case 'info':
      return {
        bg: theme.colors.infoBg,
        border: theme.colors.infoBorder,
        color: theme.colors.infoText,
      };
    case 'neutral':
    default:
      return {
        bg: theme.colors.surfaceSubtle,
        border: theme.colors.border,
        color: theme.colors.textSecondary,
      };
  }
}

/**
 * Keeps children mounted in DOM on Web while collapsing visually via the CSS Grid
 * `0fr -> 1fr` rule from `ensureChartMotionStyles()`, preserving smooth animation
 * and full SSR/forensic discoverability. On native, delegates to `CollapsibleSection`.
 */
function MountedCollapsible({
  expanded,
  children,
  style,
  testID,
}: {
  expanded: boolean;
  children: React.ReactNode;
  style?: ViewStyle;
  testID?: string;
}) {
  if (Platform.OS === 'web') {
    const outerProps = {
      dataSet: {
        chartCollapsible: 'true',
        expanded: expanded ? 'true' : 'false',
      },
      'aria-hidden': !expanded,
    } as Record<string, unknown>;
    const innerProps = {
      dataSet: {
        chartCollapsibleInner: 'true',
      },
    } as Record<string, unknown>;

    return (
      <View
        testID={testID}
        pointerEvents={expanded ? 'auto' : 'none'}
        style={style}
        {...outerProps}
      >
        <View style={styles.collapsibleInner} {...innerProps}>
          {children}
        </View>
      </View>
    );
  }

  return (
    <CollapsibleSection expanded={expanded} style={style} testID={testID}>
      {children}
    </CollapsibleSection>
  );
}

function StructuredMetadataRows({
  rows,
  depth = 0,
}: {
  rows: ParsedAuditMetadataRow[];
  depth?: number;
}) {
  return (
    <View style={depth > 0 ? styles.nestedRowsContainer : styles.structuredRowsContainer}>
      {rows.map((row, index) => {
        const rowKey = `${depth}-${index}-${row.key}`;

        if (row.kind === 'nested' && row.nestedRows && row.nestedRows.length > 0) {
          return (
            <View key={rowKey} style={styles.nestedCard}>
              <View style={styles.nestedCardHeader}>
                <ThemedText style={styles.nestedCardTitle}>{row.label}</ThemedText>
                <Badge variant="neutral" size="xs" label={row.value} />
              </View>
              <StructuredMetadataRows rows={row.nestedRows} depth={depth + 1} />
            </View>
          );
        }

        if (row.kind === 'diff') {
          return (
            <View key={rowKey} style={styles.structuredRowStacked}>
              <ThemedText style={styles.structuredKey}>{row.label}</ThemedText>
              <View style={styles.diffPillsRow}>
                <View style={styles.diffBeforePill}>
                  <ThemedText style={styles.diffBeforeText} selectable>
                    {row.beforeValue ?? '—'}
                  </ThemedText>
                </View>
                <IconSlot
                  value="arrowRight"
                  size={theme.sizes.iconSm}
                  color={theme.colors.textMuted}
                />
                <View style={styles.diffAfterPill}>
                  <ThemedText style={styles.diffAfterText} selectable>
                    {row.afterValue ?? '—'}
                  </ThemedText>
                </View>
              </View>
            </View>
          );
        }

        if (row.kind === 'redactedDpa') {
          return (
            <View key={rowKey} style={styles.structuredRow}>
              <ThemedText style={styles.structuredKey}>{row.label}</ThemedText>
              <Badge
                variant="routine"
                size="xs"
                icon="shieldCheck"
                label={row.value}
              />
            </View>
          );
        }

        if (row.kind === 'redactedSecret') {
          return (
            <View key={rowKey} style={styles.structuredRow}>
              <ThemedText style={styles.structuredKey}>{row.label}</ThemedText>
              <Badge
                variant="warning"
                size="xs"
                icon="lock"
                label={row.value}
              />
            </View>
          );
        }

        if (row.kind === 'chips' && row.chips && row.chips.length > 0) {
          return (
            <View key={rowKey} style={styles.structuredRowStacked}>
              <ThemedText style={styles.structuredKey}>{row.label}</ThemedText>
              <View style={styles.chipRow}>
                {row.chips.map((chip, chipIndex) => (
                  <View key={`${rowKey}-chip-${chipIndex}`} style={styles.metadataChip}>
                    <ThemedText style={styles.metadataChipText}>{chip}</ThemedText>
                  </View>
                ))}
              </View>
            </View>
          );
        }

        if (row.kind === 'boolean') {
          return (
            <View key={rowKey} style={styles.structuredRow}>
              <ThemedText style={styles.structuredKey}>{row.label}</ThemedText>
              <Badge
                variant={row.value === 'Yes' ? 'success' : 'neutral'}
                size="xs"
                label={row.value}
              />
            </View>
          );
        }

        if (row.kind === 'number') {
          return (
            <View key={rowKey} style={styles.structuredRow}>
              <ThemedText style={styles.structuredKey}>{row.label}</ThemedText>
              <ThemedText style={styles.structuredValueCode} selectable>
                {row.value}
              </ThemedText>
            </View>
          );
        }

        return (
          <View key={rowKey} style={styles.structuredRow}>
            <ThemedText style={styles.structuredKey}>{row.label}</ThemedText>
            <ThemedText style={styles.structuredValueText} selectable>
              {row.value}
            </ThemedText>
          </View>
        );
      })}
    </View>
  );
}

export interface AuditInspectionDrawerProps {
  entry: ClinicAuditEntryDto | null;
  detail: ClinicAuditEntryDetailDto | null;
  loadingDetail?: boolean;
  detailError?: string | null;
  onRetryDetail?: () => void;
  onClose: () => void;
  onSelectPrev?: () => void;
  onSelectNext?: () => void;
  hasPrev?: boolean;
  hasNext?: boolean;
  dateFormat?: string;
  timeFormat?: string;
  timeZoneId?: string;
}

export function AuditInspectionDrawer({
  entry,
  detail,
  loadingDetail = false,
  detailError = null,
  onRetryDetail,
  onClose,
  onSelectPrev,
  onSelectNext,
  hasPrev = false,
  hasNext = false,
  dateFormat,
  timeFormat,
  timeZoneId,
}: AuditInspectionDrawerProps) {
  const { isCompact, isDesktop } = useBreakpoint();
  const clinic = useClinic();
  const insets = useSafeDrawerInsets();

  const [showRawJson, setShowRawJson] = useState(false);
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);

  const effectiveDateFormat = dateFormat || clinic?.dateFormat;
  const effectiveTimeFormat = timeFormat || clinic?.timeFormat;
  const effectiveTimeZoneId = timeZoneId || clinic?.timeZoneId;

  useEffect(() => {
    ensureChartMotionStyles();
  }, []);

  // Reset collapsible sections when switching entries via prev/next stepping
  useEffect(() => {
    setShowRawJson(false);
    setShowTechnicalDetails(false);
  }, [entry?.id]);

  // Escape key dismissal for desktop/tablet overlay on Web
  useEffect(() => {
    if (
      Platform.OS !== 'web' ||
      !entry ||
      isCompact ||
      typeof window === 'undefined'
    ) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [entry, isCompact, onClose]);

  const handleCopy = useCallback((label: string, value: string) => {
    void copyAuditText(label, value);
  }, []);

  const metadataParsed = useMemo(
    () => parseAuditMetadata(entry?.metadataJson),
    [entry?.metadataJson]
  );

  const actionInfo = useMemo(
    () => formatAuditAction(entry?.action),
    [entry?.action]
  );

  const targetInfo = useMemo(
    () => formatAuditTarget(entry?.targetEntityType, entry?.targetEntityId),
    [entry?.targetEntityType, entry?.targetEntityId]
  );

  const parsedUserAgent = useMemo(
    () => parseAuditUserAgent(entry?.userAgent),
    [entry?.userAgent]
  );

  if (!entry) return null;

  const rawSummary =
    entry.description ||
    (entry as ClinicAuditEntryDto & { summary?: string }).summary ||
    '';
  const sanitizedSummary = sanitizeAuditSummary(rawSummary, entry.patientNameMasked);

  const formattedClinicTimestamp = formatClinicDateTime(entry.timestamp, {
    dateFormat: effectiveDateFormat,
    timeFormat: effectiveTimeFormat,
    timeZoneId: effectiveTimeZoneId,
    fallback: entry.timestamp,
  });

  const cleanedClientIp = entry.clientIpAddress
    ? formatClientIp(entry.clientIpAddress)
    : '';

  const actorInitials = getActorInitials(entry.actorName);
  const actionToneVisuals = getActionToneVisuals(actionInfo.tone);

  const severityVariant: BadgeVariant =
    entry.severity === 'Emergency'
      ? 'emergency'
      : entry.severity === 'Urgent'
        ? 'urgent'
        : 'routine';

  const outcomeVariant: BadgeVariant =
    entry.outcome === 'Success'
      ? 'success'
      : entry.outcome === 'Failure'
        ? 'emergency'
        : 'warning';

  const checksumEntries = detail?.proseChecksums
    ? Object.entries(detail.proseChecksums)
    : [];

  const showSteppingControls = Boolean(onSelectPrev || onSelectNext);
  const rawJsonText = metadataParsed.prettyJson || '{}';

  const content = (
    <View style={styles.drawerCard}>
      {/* Drawer Header */}
      <View style={styles.header}>
        <View style={styles.headerTopRow}>
          <ThemedText style={styles.headerSubtitle}>
            Forensic Entry Inspection
          </ThemedText>

          <View style={styles.headerActions}>
            {showSteppingControls ? (
              <View style={styles.steppingGroup}>
                <Button
                  variant="ghost"
                  size="xs"
                  icon="chevronUp"
                  iconOnly
                  disabled={!hasPrev || !onSelectPrev}
                  onPress={onSelectPrev}
                  accessibilityLabel="Previous audit entry"
                  tooltip="Previous entry"
                />
                <Button
                  variant="ghost"
                  size="xs"
                  icon="chevronDown"
                  iconOnly
                  disabled={!hasNext || !onSelectNext}
                  onPress={onSelectNext}
                  accessibilityLabel="Next audit entry"
                  tooltip="Next entry"
                />
                <View style={styles.headerActionDivider} />
              </View>
            ) : null}

            <Button
              variant="ghost"
              size="sm"
              icon="close"
              iconOnly
              onPress={onClose}
              accessibilityLabel="Close inspection drawer"
            />
          </View>
        </View>

        <View style={styles.headlineRow}>
          <View
            style={[
              styles.actionIconTile,
              {
                backgroundColor: actionToneVisuals.bg,
                borderColor: actionToneVisuals.border,
              },
            ]}
          >
            <IconSlot
              value={actionInfo.icon}
              size={theme.sizes.iconMd}
              color={actionToneVisuals.color}
            />
          </View>
          <View style={styles.headlineTextGroup}>
            <ThemedText style={styles.headerTitle} numberOfLines={2}>
              {actionInfo.title}
            </ThemedText>
            <ThemedText style={styles.headerActionCode} selectable numberOfLines={1}>
              {entry.action}
            </ThemedText>
          </View>
        </View>

        <View style={styles.badgesRow}>
          <Badge
            variant={severityVariant}
            label={entry.severity === 'Emergency' ? 'STAT' : entry.severity}
            size="sm"
          />
          <Badge variant={outcomeVariant} label={entry.outcome} size="sm" />
          <Badge variant="neutral" label={entry.category} size="sm" />
        </View>
      </View>

      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
        {/* Description Banner (DPA RA 10173 Sanitized) */}
        <View style={styles.descriptionCard}>
          <ThemedText style={styles.descriptionLabel}>Action Summary</ThemedText>
          <ThemedText style={styles.descriptionText}>
            {sanitizedSummary || 'No summary recorded for this event.'}
          </ThemedText>
        </View>

        {/* Section 1: Event Identity, Timing & Target */}
        <View style={styles.section}>
          <ThemedText style={styles.sectionHeader}>Event Identity & Timing</ThemedText>

          <View style={styles.metaRow}>
            <ThemedText style={styles.metaKey}>Clinic Timestamp</ThemedText>
            <ThemedText style={styles.metaValueBold}>
              {formattedClinicTimestamp}
            </ThemedText>
          </View>

          <View style={styles.metaRow}>
            <ThemedText style={styles.metaKey}>UTC Timestamp</ThemedText>
            <ThemedText style={styles.metaValueCode} selectable>
              {entry.timestamp}
            </ThemedText>
          </View>

          <View style={styles.metaRow}>
            <ThemedText style={styles.metaKey}>Event ID</ThemedText>
            <View style={styles.copyValueGroup}>
              <ThemedText style={styles.metaValueCode} selectable numberOfLines={1}>
                {entry.id}
              </ThemedText>
              <Button
                variant="ghost"
                size="xs"
                icon="copy"
                iconOnly
                onPress={() => handleCopy('Event ID', entry.id)}
                accessibilityLabel="Copy Event ID"
                tooltip="Copy Event ID"
              />
            </View>
          </View>

          <View style={styles.metaRow}>
            <ThemedText style={styles.metaKey}>Target Record</ThemedText>
            <View style={styles.targetValueGroup}>
              <ThemedText style={styles.metaValueBold}>{targetInfo.label}</ThemedText>
              {entry.targetEntityType &&
              entry.targetEntityType !== targetInfo.label ? (
                <ThemedText style={styles.metaValueCode}>
                  {entry.targetEntityType}
                </ThemedText>
              ) : null}
            </View>
          </View>

          {entry.targetEntityId ? (
            <View style={styles.metaRow}>
              <ThemedText style={styles.metaKey}>Target Entity ID</ThemedText>
              <View style={styles.copyValueGroup}>
                <ThemedText style={styles.metaValueCode} selectable numberOfLines={1}>
                  {entry.targetEntityId}
                </ThemedText>
                <Button
                  variant="ghost"
                  size="xs"
                  icon="copy"
                  iconOnly
                  onPress={() => handleCopy('Target Entity ID', entry.targetEntityId!)}
                  accessibilityLabel="Copy Target Entity ID"
                  tooltip="Copy Target Entity ID"
                />
              </View>
            </View>
          ) : null}
        </View>

        {/* Section 2: Actor & Forensic Network Identity */}
        <View style={styles.section}>
          <ThemedText style={styles.sectionHeader}>
            Actor & Forensic Network Identity
          </ThemedText>

          <View style={styles.actorIdentityCard}>
            <View style={styles.actorAvatar}>
              <ThemedText style={styles.actorAvatarText}>{actorInitials}</ThemedText>
            </View>
            <View style={styles.actorDetails}>
              <ThemedText style={styles.actorNameText} numberOfLines={1}>
                {entry.actorName}
              </ThemedText>
              <View style={styles.actorSubRow}>
                <Badge variant="neutral" size="xs" label={entry.actorRole} />
                {entry.actorStaffId ? (
                  <ThemedText style={styles.metaValueCode} selectable numberOfLines={1}>
                    {entry.actorStaffId}
                  </ThemedText>
                ) : null}
              </View>
            </View>
          </View>

          <View style={styles.metaRow}>
            <ThemedText style={styles.metaKey}>Client IP Address</ThemedText>
            {cleanedClientIp ? (
              <View style={styles.copyValueGroup}>
                <ThemedText style={styles.metaValueCode} selectable>
                  {cleanedClientIp}
                </ThemedText>
                <Button
                  variant="ghost"
                  size="xs"
                  icon="copy"
                  iconOnly
                  onPress={() => handleCopy('Client IP', cleanedClientIp)}
                  accessibilityLabel="Copy Client IP"
                  tooltip="Copy Client IP"
                />
              </View>
            ) : (
              <ThemedText style={styles.metaValueCode}>Internal / Service</ThemedText>
            )}
          </View>

          <View style={styles.metaRow}>
            <ThemedText style={styles.metaKey}>Device / Browser</ThemedText>
            <Badge
              variant="neutral"
              size="sm"
              icon="monitor"
              label={parsedUserAgent.summary}
            />
          </View>

          {/* Collapsible Technical IDs & Raw User Agent */}
          <View style={styles.collapsibleCard}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Toggle technical IDs and user agent"
              accessibilityState={{ expanded: showTechnicalDetails }}
              onPress={() => setShowTechnicalDetails((prev) => !prev)}
              style={(state: PressableInteractionState) => [
                styles.collapsibleHeader,
                state.hovered && styles.collapsibleHeaderHover,
                state.pressed && styles.collapsibleHeaderPressed,
              ]}
            >
              <View style={styles.collapsibleHeaderLeft}>
                <IconSlot
                  value="settings"
                  size={theme.sizes.iconSm}
                  color={theme.colors.textMuted}
                />
                <ThemedText style={styles.collapsibleHeaderText}>
                  Technical IDs & Raw User Agent
                </ThemedText>
              </View>
              <RotatingChevron
                rotated={showTechnicalDetails}
                size={theme.sizes.iconSm}
                color={theme.colors.textMuted}
              />
            </Pressable>

            <MountedCollapsible
              expanded={showTechnicalDetails}
              testID="audit-technical-details-collapsible"
            >
              <View style={styles.collapsibleBody}>
                <View style={styles.metaRow}>
                  <ThemedText style={styles.metaKey}>Clinic ID</ThemedText>
                  <ThemedText style={styles.metaValueCode} selectable>
                    {entry.clinicId}
                  </ThemedText>
                </View>
                <View style={styles.metaRow}>
                  <ThemedText style={styles.metaKey}>Tenant ID</ThemedText>
                  <ThemedText style={styles.metaValueCode} selectable>
                    {entry.tenantId}
                  </ThemedText>
                </View>
                <View style={styles.rawUaBlock}>
                  <ThemedText style={styles.metaKey}>User Agent</ThemedText>
                  <ThemedText style={styles.rawUaText} selectable>
                    {entry.userAgent || 'Clinic EZ Workstation'}
                  </ThemedText>
                </View>
              </View>
            </MountedCollapsible>
          </View>
        </View>

        {/* Section 3: Patient Privacy Protection (RA 10173 Compliance) */}
        <View style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <ThemedText style={styles.sectionHeader}>
              Patient Privacy Protection
            </ThemedText>
            <Badge
              variant="routine"
              label="DPA RA 10173 Compliant"
              size="xs"
              icon="shieldCheck"
            />
          </View>
          <View style={styles.privacyBanner}>
            <IconSlot
              value="shield"
              size={theme.sizes.iconSm}
              color={theme.colors.routine}
            />
            <ThemedText style={styles.privacyBannerText}>
              Direct PHI is cryptographically segregated. Only masked identifiers and
              structural metadata are stored.
            </ThemedText>
          </View>
          <View style={styles.metaRow}>
            <ThemedText style={styles.metaKey}>Masked Name</ThemedText>
            <ThemedText style={styles.metaValueBold}>
              {entry.patientNameMasked || '— (Non-patient event)'}
            </ThemedText>
          </View>
          <View style={styles.metaRow}>
            <ThemedText style={styles.metaKey}>PhilHealth PIN</ThemedText>
            <ThemedText style={styles.metaValueCode}>
              {entry.patientPinMasked || '—'}
            </ThemedText>
          </View>
          {entry.patientId ? (
            <View style={styles.metaRow}>
              <ThemedText style={styles.metaKey}>Patient Internal ID</ThemedText>
              <ThemedText style={styles.metaValueCode} selectable>
                {entry.patientId}
              </ThemedText>
            </View>
          ) : null}
        </View>

        {/* Section 4: Sanitized Metadata & Diff Viewer */}
        <View style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <ThemedText style={styles.sectionHeader}>
              Sanitized Metadata & Diff Viewer
            </ThemedText>
            <Button
              title="Copy JSON"
              variant="ghost"
              size="xs"
              icon="copy"
              onPress={() => handleCopy('Metadata JSON', rawJsonText)}
              accessibilityLabel="Copy raw metadata JSON"
            />
          </View>

          {metadataParsed.diffCount > 0 || metadataParsed.redactedCount > 0 ? (
            <View style={styles.metadataSummaryRow}>
              {metadataParsed.diffCount > 0 ? (
                <Badge
                  variant="info"
                  size="xs"
                  label={`${metadataParsed.diffCount} field change${metadataParsed.diffCount === 1 ? '' : 's'}`}
                />
              ) : null}
              {metadataParsed.redactedCount > 0 ? (
                <Badge
                  variant="routine"
                  size="xs"
                  icon="shieldCheck"
                  label={`${metadataParsed.redactedCount} redacted field${metadataParsed.redactedCount === 1 ? '' : 's'}`}
                />
              ) : null}
            </View>
          ) : null}

          {metadataParsed.rows.length > 0 ? (
            <StructuredMetadataRows rows={metadataParsed.rows} />
          ) : (
            <View style={styles.emptyMetaCard}>
              <ThemedText style={styles.emptyMetaText}>
                No structured metadata fields attached to this event.
              </ThemedText>
            </View>
          )}

          {/* Collapsible Raw JSON Viewer (stays mounted in DOM on Web for forensic inspection & SSR) */}
          <View style={styles.collapsibleCard}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Toggle raw metadata JSON"
              accessibilityState={{ expanded: showRawJson }}
              onPress={() => setShowRawJson((prev) => !prev)}
              style={(state: PressableInteractionState) => [
                styles.collapsibleHeader,
                state.hovered && styles.collapsibleHeaderHover,
                state.pressed && styles.collapsibleHeaderPressed,
              ]}
            >
              <View style={styles.collapsibleHeaderLeft}>
                <IconSlot
                  value="code"
                  size={theme.sizes.iconSm}
                  color={theme.colors.textSecondary}
                />
                <ThemedText style={styles.collapsibleHeaderText}>
                  {showRawJson ? 'Hide Raw JSON' : 'View Raw JSON'}
                </ThemedText>
              </View>
              <RotatingChevron
                rotated={showRawJson}
                size={theme.sizes.iconSm}
                color={theme.colors.textMuted}
              />
            </Pressable>

            <MountedCollapsible
              expanded={showRawJson}
              testID="audit-raw-json-collapsible"
            >
              <View style={styles.codeBlockWrapper}>
                <View style={styles.codeBlockContainer}>
                  <ThemedText style={styles.codeBlockText} selectable>
                    {rawJsonText}
                  </ThemedText>
                </View>
              </View>
            </MountedCollapsible>
          </View>
        </View>

        {/* Section 5: Cryptographic Forensic Checksums (SHA-256) */}
        <View style={[styles.section, styles.sectionLast]}>
          <ThemedText style={styles.sectionHeader}>
            Cryptographic Forensic Checksums (SHA-256)
          </ThemedText>
          <ThemedText style={styles.checksumsIntro}>
            SHA-256 cryptographic digests verify medical narrative integrity without
            persisting unredacted clinical prose.
          </ThemedText>

          {loadingDetail ? (
            <SkeletonList rows={2} rowHeight={48} />
          ) : detailError ? (
            <ErrorState
              compact
              title="Unable to load verification digests"
              message={detailError}
              onRetry={onRetryDetail}
            />
          ) : checksumEntries.length > 0 ? (
            <View style={styles.checksumsList}>
              {checksumEntries.map(([field, hash], index) => (
                <View key={`checksum-${index}-${field}`} style={styles.checksumItem}>
                  <View style={styles.checksumItemHeader}>
                    <ThemedText style={styles.checksumField} numberOfLines={1}>
                      {field}
                    </ThemedText>
                    <Button
                      variant="ghost"
                      size="xs"
                      icon="copy"
                      iconOnly
                      onPress={() => handleCopy(`${field} SHA-256`, hash)}
                      accessibilityLabel={`Copy ${field} SHA-256 checksum`}
                      tooltip="Copy SHA-256 digest"
                    />
                  </View>
                  <ThemedText style={styles.checksumHash} selectable numberOfLines={1}>
                    {hash}
                  </ThemedText>
                </View>
              ))}
            </View>
          ) : (
            <View style={styles.noChecksumsCard}>
              <ThemedText style={styles.noChecksumsText}>
                No free-text clinical prose hashes attached to this transaction.
              </ThemedText>
            </View>
          )}
        </View>
      </ScrollView>

      {/* Drawer Footer */}
      <View style={styles.footer}>
        <Button
          title="Close Inspection"
          variant="secondary"
          size="md"
          icon="close"
          onPress={onClose}
        />
      </View>
    </View>
  );

  if (!isCompact) {
    const overlayMotionProps =
      Platform.OS === 'web'
        ? ({ dataSet: { chartOverlayEnter: 'true' } } as Record<string, unknown>)
        : {};
    const drawerMotionProps =
      Platform.OS === 'web'
        ? ({ dataSet: { chartDrawerEnter: 'true' } } as Record<string, unknown>)
        : {};

    const desktopOverlay = (
      <View
        style={[
          styles.desktopOverlay,
          Platform.OS === 'web' && styles.desktopOverlayFixedWeb,
        ]}
        {...overlayMotionProps}
      >
        <Pressable
          style={styles.desktopBackdrop}
          onPress={onClose}
          accessibilityLabel="Dismiss inspection drawer"
        />
        <View
          style={[
            styles.desktopDrawerContainer,
            !isDesktop && styles.tabletDrawerContainer,
          ]}
          {...drawerMotionProps}
        >
          {content}
        </View>
      </View>
    );

    const webPortal = resolveAuditDrawerWebPortal();
    if (webPortal && typeof document !== 'undefined' && document.body) {
      return webPortal(desktopOverlay, document.body);
    }

    return desktopOverlay;
  }

  return (
    <Modal
      visible={Boolean(entry)}
      animationType="slide"
      transparent={false}
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.modalContainer,
          {
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        {content}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  desktopOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    zIndex: 1100,
  },
  desktopOverlayFixedWeb: {
    position: 'fixed' as unknown as 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 1100,
  },
  desktopBackdrop: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(2px)' } as ViewStyle) : {}),
  },
  desktopDrawerContainer: {
    width: 520,
    maxWidth: '100%',
    height: '100%',
    backgroundColor: theme.colors.surface,
    borderLeftWidth: theme.sizes.borderWidth,
    borderLeftColor: theme.colors.border,
    ...theme.shadows.lg,
  },
  tabletDrawerContainer: {
    width: 440,
  },
  modalContainer: {
    flex: 1,
    backgroundColor: theme.colors.surface,
  },
  drawerCard: {
    flex: 1,
    backgroundColor: theme.colors.surface,
  },
  header: {
    padding: theme.spacing.lg,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceMuted,
    gap: theme.spacing.sm,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  headerSubtitle: {
    color: theme.colors.textMuted,
    ...theme.typography.captionBold,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  steppingGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  headerActionDivider: {
    width: theme.sizes.borderWidth,
    height: theme.sizes.iconMd,
    backgroundColor: theme.colors.border,
    marginHorizontal: theme.spacing.xs,
  },
  headlineRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
  },
  actionIconTile: {
    width: theme.sizes.controlMd,
    height: theme.sizes.controlMd,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headlineTextGroup: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  headerTitle: {
    color: theme.colors.text,
    ...theme.typography.title,
  },
  headerActionCode: {
    color: theme.colors.textMuted,
    ...theme.typography.code,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  body: {
    flex: 1,
  },
  bodyContent: {
    padding: theme.spacing.lg,
    gap: theme.spacing.lg,
  },
  descriptionCard: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.xs,
  },
  descriptionLabel: {
    color: theme.colors.textMuted,
    ...theme.typography.captionBold,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  descriptionText: {
    color: theme.colors.text,
    ...theme.typography.body,
  },
  section: {
    gap: theme.spacing.sm,
    paddingBottom: theme.spacing.lg,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  sectionLast: {
    borderBottomWidth: 0,
    paddingBottom: theme.spacing.xs,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  sectionHeader: {
    color: theme.colors.text,
    ...theme.typography.h3,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
  },
  metaKey: {
    color: theme.colors.textMuted,
    ...theme.typography.small,
    flexShrink: 0,
  },
  metaValueBold: {
    color: theme.colors.text,
    ...theme.typography.smallBold,
    textAlign: 'right',
    flexShrink: 1,
  },
  metaValueCode: {
    color: theme.colors.textSecondary,
    ...theme.typography.code,
    flexShrink: 1,
    textAlign: 'right',
  },
  copyValueGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.xs,
    flex: 1,
    minWidth: 0,
  },
  targetValueGroup: {
    alignItems: 'flex-end',
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  actorIdentityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  actorAvatar: {
    width: theme.sizes.controlMd,
    height: theme.sizes.controlMd,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primaryLight,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  actorAvatarText: {
    color: theme.colors.primaryDark,
    ...theme.typography.smallBold,
  },
  actorDetails: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  actorNameText: {
    color: theme.colors.text,
    ...theme.typography.bodyBold,
  },
  actorSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  collapsibleCard: {
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceMuted,
    overflow: 'hidden',
  },
  collapsibleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    gap: theme.spacing.sm,
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          ...webTransition(['background-color'], motionDurations.fast, motionEasings.standard),
        } as ViewStyle)
      : {}),
  },
  collapsibleHeaderHover: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  collapsibleHeaderPressed: {
    backgroundColor: theme.colors.surfaceHighlight,
  },
  collapsibleHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flex: 1,
    minWidth: 0,
  },
  collapsibleHeaderText: {
    color: theme.colors.textSecondary,
    ...theme.typography.captionBold,
  },
  collapsibleInner: {
    overflow: 'hidden',
  },
  collapsibleBody: {
    paddingHorizontal: theme.spacing.md,
    paddingBottom: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    gap: theme.spacing.xs,
  },
  rawUaBlock: {
    paddingTop: theme.spacing.xs,
    gap: theme.spacing.xs,
  },
  rawUaText: {
    color: theme.colors.textSecondary,
    ...theme.typography.code,
  },
  privacyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.routineBg,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.routineBorder,
  },
  privacyBannerText: {
    flex: 1,
    color: theme.colors.routineText,
    ...theme.typography.caption,
  },
  metadataSummaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  structuredRowsContainer: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  nestedRowsContainer: {
    gap: theme.spacing.xs,
    paddingTop: theme.spacing.xs,
  },
  structuredRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
  },
  structuredRowStacked: {
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
  },
  structuredKey: {
    color: theme.colors.textMuted,
    ...theme.typography.small,
    flexShrink: 0,
  },
  structuredValueText: {
    color: theme.colors.text,
    ...theme.typography.smallBold,
    flex: 1,
    textAlign: 'right',
  },
  structuredValueCode: {
    color: theme.colors.text,
    ...theme.typography.code,
    textAlign: 'right',
  },
  diffPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  diffBeforePill: {
    backgroundColor: theme.colors.emergencySubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
    borderRadius: theme.radii.sm,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  diffBeforeText: {
    color: theme.colors.emergencyText,
    ...theme.typography.code,
  },
  diffAfterPill: {
    backgroundColor: theme.colors.successBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.successBorder,
    borderRadius: theme.radii.sm,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  diffAfterText: {
    color: theme.colors.successText,
    ...theme.typography.code,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  metadataChip: {
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderRadius: theme.radii.sm,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  metadataChipText: {
    color: theme.colors.text,
    ...theme.typography.code,
  },
  nestedCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  nestedCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    paddingBottom: theme.spacing.xs,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  nestedCardTitle: {
    color: theme.colors.text,
    ...theme.typography.captionBold,
  },
  emptyMetaCard: {
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
  },
  emptyMetaText: {
    color: theme.colors.textMuted,
    ...theme.typography.caption,
  },
  codeBlockWrapper: {
    padding: theme.spacing.sm,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  codeBlockContainer: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
  },
  codeBlockText: {
    color: theme.colors.text,
    ...theme.typography.code,
  },
  checksumsIntro: {
    color: theme.colors.textMuted,
    ...theme.typography.caption,
  },
  checksumsList: {
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  checksumItem: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    padding: theme.spacing.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.xs,
  },
  checksumItemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  checksumField: {
    flex: 1,
    minWidth: 0,
    color: theme.colors.textSecondary,
    ...theme.typography.captionBold,
  },
  checksumHash: {
    color: theme.colors.primaryDark,
    ...theme.typography.code,
  },
  noChecksumsCard: {
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
  },
  noChecksumsText: {
    color: theme.colors.textMuted,
    ...theme.typography.caption,
  },
  footer: {
    padding: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceMuted,
    alignItems: 'flex-end',
  },
});

export default AuditInspectionDrawer;
