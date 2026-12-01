import React from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Badge, { type BadgeVariant } from '../ui/Badge';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import Input from '../ui/Input';
import { Card, CardContent, CardHeader } from '../ui/Card';
import { Skeleton, SkeletonList } from '../ui/Skeleton';
import { theme } from '../../constants/theme';
import type { SignatureMode } from '../../services/clinicService';
import PhysicianStampSpecimenCard from './PhysicianStampSpecimenCard';
import type { ProfileCredentialVisibility } from './types';

const PRC_EXPIRY_WARNING_DAYS = 30;
const PRC_FORMAT_REGEX = /^(?:PRC[-\s]?)?[A-Za-z0-9]{4,10}$/i;

export interface ProfileDirectoryVerificationInfo {
  statusLabel: string;
  statusVariant: BadgeVariant;
  statusIcon?: string;
  prcExpiryDate?: string | null;
  listedClinicsCount?: number;
  verificationReason?: string | null;
}

export interface ProfileCredentialsTabProps {
  visibility: ProfileCredentialVisibility;
  title: string;
  firstName: string;
  lastName: string;
  specialty: string;
  prc: string;
  ptr: string;
  pan: string;
  s2: string;
  prcExpiryDate?: string | null;
  directoryVerification?: ProfileDirectoryVerificationInfo | null;
  signatureSpecimen: string | null;
  defaultSignatureMode: SignatureMode;
  isDirty: boolean;
  saving: boolean;
  offline: boolean;
  showSkeletons?: boolean;
  error?: string | null;
  panInputSlot?: React.ReactNode;
  onChangePrc: (value: string) => void;
  onChangePtr: (value: string) => void;
  onChangePan: (value: string) => void;
  onChangeS2: (value: string) => void;
  onChangeSignature: (specimen: string | null, mode: SignatureMode) => void;
  onChangeSignatureMode: (mode: SignatureMode) => void;
  onSave: () => void | Promise<void>;
  onReset: () => void;
}

export interface PrcExpiryEvaluation {
  formattedDate: string;
  isExpired: boolean;
  isExpiringSoon: boolean;
  daysRemaining: number | null;
  badgeLabel: string;
  badgeVariant: BadgeVariant;
  helperMessage: string | null;
}

export function getPrcFormatHint(rawPrc: string): string | null {
  const trimmed = rawPrc.trim();
  if (!trimmed) return null;
  if (PRC_FORMAT_REGEX.test(trimmed)) return null;
  return 'Standard PRC license numbers are 4–10 alphanumeric characters (letters or digits).';
}

export function evaluatePrcExpiry(
  rawDate?: string | null,
  now: Date = new Date(),
): PrcExpiryEvaluation | null {
  const trimmed = (rawDate ?? '').trim();
  if (!trimmed) return null;

  let parsedDate: Date | null = null;
  const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoDateMatch) {
    const year = Number(isoDateMatch[1]);
    const month = Number(isoDateMatch[2]);
    const day = Number(isoDateMatch[3]);
    const candidate = new Date(year, month - 1, day, 12, 0, 0, 0);
    if (
      !Number.isNaN(candidate.getTime()) &&
      candidate.getFullYear() === year &&
      candidate.getMonth() === month - 1 &&
      candidate.getDate() === day
    ) {
      parsedDate = candidate;
    }
  } else {
    const candidate = new Date(trimmed);
    if (!Number.isNaN(candidate.getTime())) {
      parsedDate = new Date(
        candidate.getFullYear(),
        candidate.getMonth(),
        candidate.getDate(),
        12,
        0,
        0,
        0,
      );
    }
  }

  if (!parsedDate) {
    return {
      formattedDate: trimmed,
      isExpired: false,
      isExpiringSoon: false,
      daysRemaining: null,
      badgeLabel: `PRC Expires ${trimmed}`,
      badgeVariant: 'neutral',
      helperMessage: null,
    };
  }

  let formattedDate = trimmed;
  try {
    formattedDate = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(parsedDate);
  } catch {
    formattedDate = trimmed;
  }

  const todayNoon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  const daysRemaining = Math.round(
    (parsedDate.getTime() - todayNoon.getTime()) / 86_400_000,
  );
  const isExpired = daysRemaining < 0;
  const isExpiringSoon = !isExpired && daysRemaining <= PRC_EXPIRY_WARNING_DAYS;

  if (isExpired) {
    return {
      formattedDate,
      isExpired: true,
      isExpiringSoon: false,
      daysRemaining,
      badgeLabel: `PRC Expired (${formattedDate})`,
      badgeVariant: 'warning',
      helperMessage: 'Your PRC license has expired. Renew and update your license details promptly.',
    };
  }

  if (isExpiringSoon) {
    return {
      formattedDate,
      isExpired: false,
      isExpiringSoon: true,
      daysRemaining,
      badgeLabel:
        daysRemaining === 0
          ? `PRC Expires Today (${formattedDate})`
          : `PRC Expires in ${daysRemaining}d (${formattedDate})`,
      badgeVariant: 'warning',
      helperMessage: 'Your PRC license expires within 30 days.',
    };
  }

  return {
    formattedDate,
    isExpired: false,
    isExpiringSoon: false,
    daysRemaining,
    badgeLabel: `PRC Valid until ${formattedDate}`,
    badgeVariant: 'neutral',
    helperMessage: null,
  };
}

export default function ProfileCredentialsTab({
  visibility,
  title,
  firstName,
  lastName,
  specialty,
  prc,
  ptr,
  pan,
  s2,
  prcExpiryDate,
  directoryVerification,
  signatureSpecimen,
  defaultSignatureMode,
  isDirty,
  saving,
  offline,
  showSkeletons = false,
  error,
  panInputSlot,
  onChangePrc,
  onChangePtr,
  onChangePan,
  onChangeS2,
  onChangeSignature,
  onChangeSignatureMode,
  onSave,
  onReset,
}: ProfileCredentialsTabProps) {
  const { width } = useWindowDimensions();

  if (!visibility.showCredentialsTab) {
    return null;
  }

  const isDesktopSplit = width >= theme.breakpoints.desktop;
  const isCompact = width < 640;

  const prcFormatHint = getPrcFormatHint(prc);
  const prcExpiry = evaluatePrcExpiry(prcExpiryDate ?? directoryVerification?.prcExpiryDate);

  const colStyle = isCompact ? styles.colFull : styles.colHalf;

  return (
    <View style={styles.tabContainer}>
      {error ? (
        <View style={styles.errorBox}>
          <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
          <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flex1}>
            {error}
          </ThemedText>
        </View>
      ) : null}

      <Card>
        <CardContent style={styles.cardBody}>
          <View style={isDesktopSplit ? styles.splitRowDesktop : styles.splitRowStacked}>
            <View style={isDesktopSplit ? styles.contextColumnDesktop : styles.contextColumnFull}>
              <View style={styles.contextHeader}>
                <View style={styles.iconTile}>
                  <Icon name="shieldCheck" size={theme.sizes.iconMd} color={theme.colors.primary} />
                </View>
                {showSkeletons ? (
                  <Skeleton width={88} height={20} radius={theme.radii.full} />
                ) : (
                  <Badge
                    label={
                      visibility.requirePrc && !prc.trim()
                        ? 'PRC Required'
                        : prc.trim()
                        ? 'PRC Recorded'
                        : 'Optional'
                    }
                    variant={
                      visibility.requirePrc && !prc.trim()
                        ? 'warning'
                        : prc.trim()
                        ? 'success'
                        : 'neutral'
                    }
                    size="xs"
                    icon={prc.trim() ? 'check' : 'shield'}
                  />
                )}
              </View>
              <ThemedText variant="h3" color={theme.colors.text}>
                {visibility.isPhysician
                  ? 'Professional Licenses'
                  : 'Professional License'}
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                {visibility.isPhysician
                  ? 'License numbers printed on your prescriptions, lab requests, and PhilHealth claims.'
                  : 'Your professional license number for clinical notes and patient records.'}
              </ThemedText>
            </View>

            <View style={isDesktopSplit ? styles.formColumnDesktop : styles.formColumnFull}>
              {showSkeletons ? (
                <SkeletonList rows={3} />
              ) : (
                <>
                  <View style={isCompact ? styles.gridRowStacked : styles.gridRow}>
                    <View style={[colStyle, styles.fieldStack]}>
                      <Input
                        label={
                          visibility.requirePrc
                            ? 'PRC License Number'
                            : 'PRC / Professional License Number'
                        }
                        required={visibility.requirePrc}
                        value={prc}
                        onChangeText={onChangePrc}
                        placeholder="PRC license number"
                        helperText={
                          visibility.requirePrc
                            ? 'Required for doctors on all prescriptions.'
                            : 'Optional license number for clinical staff.'
                        }
                      />

                      {prcFormatHint ? (
                        <View style={styles.inlineHintRow} testID="prc-format-hint">
                          <Icon
                            name="info"
                            size={theme.sizes.iconSm - 2}
                            color={theme.colors.warning}
                          />
                          <ThemedText
                            variant="caption"
                            color={theme.colors.warningText}
                            style={styles.flex1}
                          >
                            {prcFormatHint}
                          </ThemedText>
                        </View>
                      ) : null}

                      {prcExpiry ? (
                        <View style={styles.expiryBlock} testID="prc-expiry-meta">
                          <Badge
                            label={prcExpiry.badgeLabel}
                            variant={prcExpiry.badgeVariant}
                            size="xs"
                            icon={
                              prcExpiry.isExpired || prcExpiry.isExpiringSoon
                                ? 'alert'
                                : 'calendar'
                            }
                          />
                          {prcExpiry.helperMessage ? (
                            <ThemedText variant="caption" color={theme.colors.warningText}>
                              {prcExpiry.helperMessage}
                            </ThemedText>
                          ) : null}
                        </View>
                      ) : null}
                    </View>

                    {visibility.showPtrAndPan ? (
                      <Input
                        containerStyle={colStyle}
                        label="Professional Tax Receipt (PTR)"
                        value={ptr}
                        onChangeText={onChangePtr}
                        placeholder="PTR number"
                        helperText="Your annual PTR number and issuing city or municipality."
                      />
                    ) : null}
                  </View>

                  {visibility.showPtrAndPan || visibility.showS2 ? (
                    <View style={isCompact ? styles.gridRowStacked : styles.gridRow}>
                      {visibility.showPtrAndPan ? (
                        panInputSlot ? (
                          <View style={colStyle}>{panInputSlot}</View>
                        ) : (
                          <Input
                            containerStyle={colStyle}
                            label="PhilHealth Accreditation Number (PAN)"
                            value={pan}
                            onChangeText={onChangePan}
                            placeholder="PhilHealth accreditation number"
                            helperText="Filled in automatically on PhilHealth consultations."
                          />
                        )
                      ) : null}

                      {visibility.showS2 ? (
                        <Input
                          containerStyle={colStyle}
                          label="PDEA S2 License Number"
                          value={s2}
                          onChangeText={onChangeS2}
                          placeholder="S2 license number (optional)"
                          helperText="Required only when prescribing regulated yellow-pad medicines."
                        />
                      ) : null}
                    </View>
                  ) : null}
                </>
              )}
            </View>
          </View>

          {!visibility.showPhysicianStamp && !showSkeletons && (isDirty || saving) ? (
            <View
              style={[
                styles.dirtyBar,
                styles.dirtyBarActive,
                isCompact && styles.dirtyBarStacked,
              ]}
            >
              <View style={styles.dirtyInfo}>
                <Icon
                  name="alertCircle"
                  size={theme.sizes.iconSm}
                  color={theme.colors.warning}
                />
                <ThemedText
                  variant="captionBold"
                  color={theme.colors.warningText}
                  style={styles.flex1}
                >
                  You have unsaved license changes.
                </ThemedText>
              </View>
              <View style={styles.dirtyActions}>
                <Button
                  title="Discard"
                  variant="ghost"
                  size="sm"
                  icon="undo"
                  onPress={onReset}
                  disabled={saving}
                />
                <Button
                  title="Save Licenses"
                  variant="primary"
                  size="sm"
                  icon="save"
                  onPress={onSave}
                  loading={saving}
                  disabled={offline}
                />
              </View>
            </View>
          ) : null}
        </CardContent>
      </Card>

      {visibility.showPhysicianStamp ? (
        <PhysicianStampSpecimenCard
          title={title}
          firstName={firstName}
          lastName={lastName}
          specialty={specialty}
          prc={prc}
          ptr={ptr}
          pan={pan}
          s2={s2}
          signatureSpecimen={signatureSpecimen}
          defaultSignatureMode={defaultSignatureMode}
          isDirty={isDirty}
          saving={saving}
          offline={offline}
          showSkeletons={showSkeletons}
          onChangeSignature={onChangeSignature}
          onChangeSignatureMode={onChangeSignatureMode}
          onSave={onSave}
          onReset={onReset}
        />
      ) : null}

      {directoryVerification ? (
        <Card testID="profile-directory-verification-card">
          <CardHeader
            icon="shieldCheck"
            title="Public Directory Verification"
            subtitle="Automatically synced with your verified clinician profile"
            rightAction={
              <Badge
                label={directoryVerification.statusLabel}
                variant={directoryVerification.statusVariant}
                size="sm"
                icon={directoryVerification.statusIcon}
              />
            }
          />
          <CardContent style={styles.directoryBody}>
            {directoryVerification.verificationReason?.trim() ? (
              <View style={styles.errorBox}>
                <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
                <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flex1}>
                  {directoryVerification.verificationReason.trim()}
                </ThemedText>
              </View>
            ) : null}

            <View style={isCompact ? styles.gridRowStacked : styles.gridRow}>
              <View style={styles.directoryTile}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  PRC Expiry Date
                </ThemedText>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  {prcExpiry?.formattedDate || 'Not set'}
                </ThemedText>
              </View>

              <View style={styles.directoryTile}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Listed Clinics
                </ThemedText>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  {String(directoryVerification.listedClinicsCount ?? 0)}
                </ThemedText>
              </View>
            </View>

            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Verification status and clinic directory listings stay updated automatically. Editing a PRC license triggers re-verification.
            </ThemedText>
          </CardContent>
        </Card>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tabContainer: {
    width: '100%',
    alignSelf: 'stretch',
    gap: theme.spacing.lg,
  },
  cardBody: {
    gap: theme.spacing.lg,
  },
  splitRowDesktop: {
    flexDirection: 'row',
    gap: theme.spacing.xl,
    alignItems: 'flex-start',
  },
  splitRowStacked: {
    flexDirection: 'column',
    gap: theme.spacing.lg,
    alignItems: 'stretch',
  },
  contextColumnDesktop: {
    width: 260,
    maxWidth: 280,
    flexShrink: 0,
    gap: theme.spacing.sm,
  },
  contextColumnFull: {
    width: '100%',
    gap: theme.spacing.sm,
  },
  contextHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  iconTile: {
    width: theme.sizes.controlMd,
    height: theme.sizes.controlMd,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  formColumnDesktop: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.md,
  },
  formColumnFull: {
    width: '100%',
    minWidth: 0,
    gap: theme.spacing.md,
  },
  gridRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
  },
  gridRowStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: theme.spacing.md,
  },
  colHalf: {
    flex: 1,
    minWidth: 0,
  },
  colFull: {
    width: '100%',
    minWidth: 0,
  },
  fieldStack: {
    gap: theme.spacing.xs,
  },
  inlineHintRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.warningBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
  },
  expiryBlock: {
    gap: theme.spacing.xs,
    paddingTop: theme.spacing.xs,
  },
  dirtyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    paddingTop: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  dirtyBarStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  dirtyBarActive: {
    backgroundColor: theme.colors.warningBg,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
  },
  dirtyInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flex: 1,
    minWidth: 0,
  },
  dirtyActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  directoryBody: {
    gap: theme.spacing.md,
  },
  directoryTile: {
    flex: 1,
    minWidth: 0,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.xs,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    backgroundColor: theme.colors.emergencySubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
  },
  flex1: {
    flex: 1,
  },
});
