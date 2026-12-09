import React, { useState, useEffect, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { theme } from '@constants/theme';
import { Modal, Button, Badge, Icon, ThemedText, SegmentedControl, type SegmentedOption } from '@ui';
import MarkdownText from './ui/MarkdownText';
import { stripMarkdownSingleLine } from '../utils/markdown';
import { Alert, notify } from '@utils/feedback';
import { useClinic } from '../context/ClinicContext';
import { useStaff } from '../context/StaffContext';
import { useOptionalClinicNotificationsContext } from '../context/ClinicNotificationsContext';
import { useIsolatedActionState } from '../hooks/useIsolatedActionState';
import {
  announceEmailQueued,
  hasPatientEmailOnFile,
  NO_PATIENT_EMAIL_NOTICE,
  NO_PATIENT_EMAIL_TOOLTIP,
} from '../utils/documentEmailFeedback';
import {
  PrescriptionSlipData,
  clinicService,
  StaffMember,
  formatClinicDate,
  formatClinicDateTime,
} from '../services/clinicService';
import { openPrintableUrl } from '../utils/printHelper';
import { RxStageChip } from './interop/InteropBadges';

interface PrescriptionSlipModalProps {
  visible: boolean;
  onClose: () => void;
  slip: PrescriptionSlipData | null;
  onOpenExternalDispense?: () => void;
  attendingDoctor?: StaffMember | null;
  patientEmail?: string | null;
}

const PRINT_OPTIONS: SegmentedOption<'esign' | 'wet'>[] = [
  { value: 'esign', label: 'E-Signed PDF' },
  { value: 'wet', label: 'Wet Signature (Pen)' },
];

export default function PrescriptionSlipModal({
  visible,
  onClose,
  slip,
  onOpenExternalDispense,
  attendingDoctor,
  patientEmail,
}: PrescriptionSlipModalProps) {
  const { letterhead, facilityName, accreditationNumber } = useClinic();
  const { current, currentName, staff } = useStaff();
  const notifications = useOptionalClinicNotificationsContext();
  const { isBusy, runAction } = useIsolatedActionState();

  const resolvedDoctor = useMemo(() => {
    if (attendingDoctor) return attendingDoctor;
    if (!slip) return current;
    if (slip.doctorPrcLicense) {
      const match = staff.find((s) => s.prcLicenseNumber && s.prcLicenseNumber === slip.doctorPrcLicense);
      if (match) return match;
    }
    if (slip.doctorName) {
      const match = staff.find(
        (s) =>
          `${s.firstName} ${s.lastName}`.toLowerCase().trim() === slip.doctorName.toLowerCase().trim() ||
          `${s.title ? `${s.title} ` : ''}${s.firstName} ${s.lastName}`.toLowerCase().trim() ===
            slip.doctorName.toLowerCase().trim(),
      );
      if (match) return match;
    }
    return current;
  }, [attendingDoctor, slip, staff, current]);

  const hasDangerousDrug = Boolean(slip?.items?.some((i) => i.isDangerousDrug));

  const resolveInitialMode = (defaultMode?: string, dangerous?: boolean): 'esign' | 'wet' => {
    if (dangerous) return 'wet';
    return defaultMode === 'WetSignature' ? 'wet' : 'esign';
  };

  const [printMode, setPrintMode] = useState<'esign' | 'wet'>('esign');

  useEffect(() => {
    if (visible && slip) {
      setPrintMode(resolveInitialMode(resolvedDoctor?.defaultSignatureMode, hasDangerousDrug));
    }
  }, [visible, slip, resolvedDoctor?.defaultSignatureMode, hasDangerousDrug]);

  const handleModeChange = (mode: 'esign' | 'wet') => {
    if (hasDangerousDrug && mode === 'esign') {
      Alert.alert(
        'PDEA S2 Statutory Warning',
        'Prescriptions containing Dangerous Drugs (PDEA S2 regulated substances) cannot be issued with electronic signature alone. A wet signature on a physical prescription pad is required under Philippine DOH-PDEA regulations (RA 9165).',
      );
      return;
    }
    setPrintMode(mode);
  };

  if (!slip) return null;

  const isDispensed = slip.dispenseStatus === 'Dispensed';
  const isDispensedExternally = slip.dispenseStatus === 'DispensedExternally';
  const isPending = !isDispensed && !isDispensedExternally;

  // The slip carries the facility and prescriber it was issued under; the clinic
  // settings and the "Working as" staff member only fill in what the slip left blank.
  const clinicName = slip.clinicName || letterhead.header || facilityName;
  const clinicAddress = slip.clinicAddress || letterhead.address;
  const clinicContact = slip.clinicContact || letterhead.contact;
  const prescriberName = slip.doctorName || currentName;

  const isDraftSlip = slip.dispenseStatus === 'Draft' || (!slip.consultationId && slip.prescriptionNumber === 'Draft');
  const resolvedPatientEmail = patientEmail ?? slip.patientEmail ?? null;
  const hasEmail = hasPatientEmailOnFile(resolvedPatientEmail);
  const emailActionKey = `email-rx-${slip.consultationId || slip.prescriptionNumber}`;

  const handleSendEmail = () => {
    if (isDraftSlip || !slip.consultationId || !hasEmail) return;
    void runAction(emailActionKey, async () => {
      const [res, err] = await clinicService.emailPrescriptionSlip(slip.consultationId, {
        wet: hasDangerousDrug || printMode === 'wet',
      });
      if (err || !res) {
        notify.error(err?.message || 'Failed to queue prescription email.');
        return;
      }
      announceEmailQueued(res, notifications?.scheduleFastCheck);
    });
  };

  const handlePrint = async () => {
    if (isDraftSlip) {
      Alert.alert(
        'Encounter not yet signed',
        'Sign the consultation encounter first to generate and download the official prescription PDF.',
      );
      return;
    }
    try {
      const isWetMode = printMode === 'wet';
      const url = slip.consultationId
        ? clinicService.getPrescriptionSlipPdfUrl(slip.consultationId, { wet: isWetMode })
        : clinicService.getPrescriptionSlipPdfByNumberUrl(slip.prescriptionNumber, { wet: isWetMode });
      const opened = await openPrintableUrl(url);
      if (!opened) {
        Alert.alert('Notice', 'Unable to automatically open the PDF. Please check your browser popup blocker.');
      }
    } catch {
      Alert.alert('Download Error', 'Could not open official prescription PDF. Please check connection and try again.');
    }
  };

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title={isDraftSlip ? 'Prescription slip (Draft)' : 'Prescription slip'}
      maxWidth={640}
      maxHeight="95%"
      footer={
        <View style={styles.footerBar}>
          {isDraftSlip ? (
            <Badge label="Sign consultation encounter to unlock official PDF" variant="warning" />
          ) : (
            <>
              <Button
                title="Send Copy via Email"
                icon="mail"
                variant="ghost"
                testID="email-rx-slip-btn"
                loading={isBusy(emailActionKey)}
                disabled={!hasEmail || isBusy(emailActionKey) || !slip.consultationId}
                tooltip={!hasEmail ? NO_PATIENT_EMAIL_TOOLTIP : undefined}
                onPress={handleSendEmail}
              />
              <Button
                title={printMode === 'wet' ? 'Download / print PDF (Wet)' : 'Download / print PDF'}
                icon="print"
                variant="outline"
                onPress={handlePrint}
              />
            </>
          )}
          <Button title="Close" onPress={onClose} />
        </View>
      }
    >
      {isDraftSlip ? (
        <View style={styles.pdeaWarningBox} testID="prescription-slip-draft-banner">
          <View style={styles.pdeaWarningHeader}>
            <Badge label="Draft" variant="warning" size="sm" icon="clock" />
            <ThemedText variant="captionBold" color={theme.colors.warningText}>
              Pending consultation encounter sign-off
            </ThemedText>
          </View>
          <ThemedText variant="caption" color={theme.colors.warningText}>
            This electronic prescription is still a draft and is not valid for dispensing until the physician signs the consultation encounter.
          </ThemedText>
        </View>
      ) : !hasEmail ? (
        <View style={styles.noEmailBanner} testID="rx-slip-no-email-notice">
          <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
          <ThemedText variant="caption" color={theme.colors.warningText} style={styles.flex}>
            {NO_PATIENT_EMAIL_NOTICE}
          </ThemedText>
        </View>
      ) : null}

      {/* Print & Signing Mode Selector */}
      <View style={styles.printModeCard}>
        <View style={styles.printModeHeader}>
          <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
            Signature & Print Mode
          </ThemedText>
          {isDraftSlip ? (
            <Badge label="Draft — Unsigned" variant="warning" icon="clock" />
          ) : printMode === 'wet' ? (
            <Badge label="Wet Signature (Pen)" variant="neutral" icon="signature" />
          ) : (
            <Badge label="E-Signed PDF" variant="success" icon="check" />
          )}
        </View>

        <SegmentedControl
          options={PRINT_OPTIONS}
          value={printMode}
          onChange={handleModeChange}
        />

        {hasDangerousDrug ? (
          <View style={styles.pdeaWarningBox} testID="pdea-warning-badge">
            <View style={styles.pdeaWarningHeader}>
              <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
              <Badge label="PDEA S2 Regulated Substance" variant="warning" />
            </View>
            <ThemedText variant="captionBold" color={theme.colors.warningText}>
              PDEA S2 Regulated Substance: Wet signature on physical prescription pad recommended/required under Philippine DOH-PDEA regulations.
            </ThemedText>
          </View>
        ) : null}
      </View>

      {/* Clinic Letterhead */}
      <View style={styles.letterhead}>
        <ThemedText variant="display" color={theme.colors.primary}>
          ℞
        </ThemedText>
        {clinicName ? (
          <ThemedText variant="title" style={styles.centered}>
            {clinicName}
          </ThemedText>
        ) : null}
        {letterhead.subHeader ? (
          <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.centered}>
            {letterhead.subHeader}
          </ThemedText>
        ) : null}
        {clinicAddress ? (
          <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.centered}>
            {clinicAddress}
          </ThemedText>
        ) : null}
        {clinicContact ? (
          <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.centered}>
            {clinicContact}
          </ThemedText>
        ) : null}
        {accreditationNumber ? (
          <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.centered}>
            Accreditation No. {accreditationNumber}
          </ThemedText>
        ) : null}
        <View style={styles.metaRow}>
          <ThemedText variant="small" color={theme.colors.textSecondary}>
            Rx No.{' '}
            <ThemedText variant="smallBold" color={theme.colors.primary}>
              {slip.prescriptionNumber}
            </ThemedText>
          </ThemedText>
          <ThemedText variant="smallBold" color={theme.colors.textMuted}>
            Date: {formatClinicDate(slip.issuedAt)}
          </ThemedText>
        </View>
      </View>

      {/* Prescribing Doctor Information */}
      <View style={styles.sectionBox}>
        <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
          Attending physician
        </ThemedText>
        {prescriberName ? (
          <ThemedText variant="bodyBold">{prescriberName}</ThemedText>
        ) : (
          <ThemedText variant="small" color={theme.colors.textMuted}>
            No prescriber recorded. Choose who you are working as in the sidebar before issuing slips.
          </ThemedText>
        )}
        {slip.doctorSpecialization ? (
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            {slip.doctorSpecialization}
          </ThemedText>
        ) : null}
        <View style={styles.credentialsRow}>
          {slip.doctorPrcLicense ? <Badge label={`PRC: ${slip.doctorPrcLicense}`} variant="primary" /> : null}
          {slip.doctorPtr ? <Badge label={`PTR: ${slip.doctorPtr}`} variant="primary" /> : null}
          {slip.doctorS2License ? <Badge label={`PDEA S2: ${slip.doctorS2License}`} variant="emergency" /> : null}
        </View>
      </View>

      {/* Patient Demographics */}
      <View style={styles.sectionBox}>
        <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
          Patient information
        </ThemedText>
        <View style={styles.patientGrid}>
          <View style={styles.patientCol}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Name
            </ThemedText>
            <ThemedText variant="bodyBold">{slip.patientName}</ThemedText>
          </View>
          <View style={styles.patientCol}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Age / sex
            </ThemedText>
            <ThemedText variant="small">
              {slip.patientAge} yrs · {slip.patientGender}
            </ThemedText>
          </View>
          <View style={styles.patientCol}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              PhilHealth PIN
            </ThemedText>
            <ThemedText variant="small">{slip.philHealthNumber || 'N/A'}</ThemedText>
          </View>
        </View>

        {slip.clinicalDiagnosis ? (
          <View style={styles.diagnosisRow}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Clinical diagnosis:
            </ThemedText>
            <ThemedText variant="smallBold" color={theme.colors.primaryDark}>
              {stripMarkdownSingleLine(slip.clinicalDiagnosis)}
            </ThemedText>
          </View>
        ) : null}

        {slip.patientAllergies ? (
          <View style={styles.allergyBox}>
            <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
            <ThemedText variant="captionBold" color={theme.colors.emergencyText} style={styles.flex}>
              Allergies: {slip.patientAllergies}
            </ThemedText>
          </View>
        ) : null}

        {slip.philHealthNumber && slip.isPhilHealthGamot ? (
          <View style={styles.gamotBox}>
            <ThemedText variant="captionBold" color={theme.colors.successText}>
              PhilHealth Yakap and GAMOT benefit
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.successText}>
              Beneficiary PIN: {slip.philHealthNumber}
              {slip.gamotCoverageAmount != null
                ? ` · Covered GAMOT allocation: ₱${slip.gamotCoverageAmount.toLocaleString('en-PH', { minimumFractionDigits: 2 })}`
                : ''}
            </ThemedText>
          </View>
        ) : null}
      </View>

      {/* Prescribed Medications (Generics Act RA 6675 Compliant) */}
      <View style={styles.sectionBox}>
        <View style={styles.sectionHeaderRow}>
          <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
            Medications prescribed
          </ThemedText>
          <Badge label="Generics Act (RA 6675)" variant="success" />
        </View>

        {slip.items && slip.items.length > 0 ? (
          slip.items.map((item, idx) => {
            const rawClinicQty = item.clinicDispensedQuantity ?? 0;
            const dispensedInClinic =
              rawClinicQty > 0 && item.isClinicDispensed !== false
                ? Math.min(item.quantity, rawClinicQty)
                : 0;
            const remainingForPurchase = Math.max(0, item.quantity - dispensedInClinic);

            return (
              <View key={item.itemId || idx} style={styles.rxItemCard}>
                <View style={styles.rxItemHeader}>
                  <View style={styles.flex}>
                    <ThemedText variant="bodyBold">{item.genericName}</ThemedText>
                    {item.brandName ? (
                      <ThemedText variant="caption" color={theme.colors.textSecondary}>
                        ({item.brandName})
                      </ThemedText>
                    ) : null}
                  </View>
                  <Badge label={`Qty: ${item.quantity}`} variant="neutral" />
                </View>

                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  {item.dosage} · {item.form}
                </ThemedText>

                {dispensedInClinic > 0 ? (
                  <View style={styles.clinicDispenseBox} testID={`rx-clinic-dispense-${item.itemId || idx}`}>
                    <View style={styles.clinicDispenseBadgesRow}>
                      <Badge label={`Dispensed in clinic: ${dispensedInClinic}`} variant="success" />
                      <Badge
                        label={
                          remainingForPurchase > 0
                            ? `Remaining for external purchase: ${remainingForPurchase}`
                            : 'Remaining for external purchase: 0'
                        }
                        variant={remainingForPurchase > 0 ? 'warning' : 'neutral'}
                      />
                    </View>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      {isDraftSlip
                        ? `Starter stock on sign-off: ${dispensedInClinic} of ${item.quantity} dispensed in clinic · ${remainingForPurchase} remaining for external pharmacy purchase.`
                        : `${dispensedInClinic} of ${item.quantity} dispensed from clinic stock · ${remainingForPurchase} remaining for external pharmacy purchase.`}
                    </ThemedText>
                  </View>
                ) : null}

                <View style={styles.sigBox}>
                  <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                    Directions (Sig)
                  </ThemedText>
                  <ThemedText variant="smallBold">{item.sig}</ThemedText>
                </View>

                <View style={styles.rxFooterRow}>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Refills allowed: {item.refills}
                    {item.durationDays ? ` · Duration: ${item.durationDays} days` : ''}
                  </ThemedText>
                  {item.isDangerousDrug ? <Badge label="Dangerous drug (PDEA)" variant="emergency" /> : null}
                </View>

                {item.remarks ? (
                  <View style={styles.rxNoteBlock}>
                    <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                      Note:
                    </ThemedText>
                    <MarkdownText size="small" compact color={theme.colors.textMuted}>
                      {item.remarks}
                    </MarkdownText>
                  </View>
                ) : null}

                {item.uniquePrescriptionSecurityCode ? (
                  <View style={styles.upscBox}>
                    <ThemedText variant="captionBold" color={theme.colors.infoText}>
                      PhilHealth GAMOT security code (UPSC)
                    </ThemedText>
                    <ThemedText variant="code" color={theme.colors.infoText}>
                      {item.uniquePrescriptionSecurityCode}
                    </ThemedText>
                  </View>
                ) : null}
              </View>
            );
          })
        ) : (
          <ThemedText variant="small" color={theme.colors.textMuted}>
            No medications entered for this prescription.
          </ThemedText>
        )}
      </View>

      {/* Dispense and verification */}
      <View style={[styles.sectionBox, styles.interopSection]}>
        <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
          Dispensing and verification
        </ThemedText>

        <RxStageChip status={slip.pharmacyStatus} />

        {isDispensed && (
          <View style={styles.dispensedBanner}>
            <ThemedText variant="bodyBold" color={theme.colors.successText}>
              Dispensed by partner pharmacy
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Dispensed by {slip.dispensedPharmacyName || 'a partner pharmacy'} on{' '}
              {slip.dispensedAt ? formatClinicDateTime(slip.dispensedAt) : 'N/A'}.
            </ThemedText>
            {slip.dispensedReceiptNumber ? (
              <ThemedText variant="captionBold" color={theme.colors.successText}>
                OR #: {slip.dispensedReceiptNumber}
              </ThemedText>
            ) : null}
          </View>
        )}

        {isDispensedExternally && (
          <View style={[styles.dispensedBanner, styles.externalDispensedBanner]}>
            <ThemedText variant="bodyBold" color={theme.colors.warningText}>
              Dispensed by an external pharmacy
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Purchased at {slip.dispensedPharmacyName || 'N/A'} · OR #{slip.dispensedReceiptNumber || 'N/A'}
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Pharmacist: {slip.dispensedPharmacistName || 'Not recorded'} (PRC: {slip.dispensedPharmacistPrc || 'N/A'})
            </ThemedText>
            {slip.dispensedAt ? (
              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                Date: {formatClinicDate(slip.dispensedAt)}
              </ThemedText>
            ) : null}
            {slip.dispenseNotes ? (
              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                Notes: {slip.dispenseNotes}
              </ThemedText>
            ) : null}
          </View>
        )}

        {isPending && (
          <View style={styles.pathStack}>
            {/* Path A */}
            <View style={styles.pathCard}>
              <ThemedText variant="smallBold" color={theme.colors.primary}>
                Option A: Clinic EZ partner pharmacy
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                The electronic order is sent to the Clinic EZ partner pharmacy automatically, which can fill it from its own
                stock.
              </ThemedText>
            </View>

            {/* Path B */}
            <View style={styles.pathCard}>
              <ThemedText variant="smallBold" color={theme.colors.primary}>
                Option B: External pharmacy
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                Present this slip to any accredited drugstore. The pharmacist can scan the QR code to verify it on the public
                portal.
              </ThemedText>

              {/* QR Code Payload Box */}
              <View style={styles.qrPayloadContainer}>
                <View style={styles.qrBox}>
                  <Icon name="scan" size={theme.sizes.iconLg} color={theme.colors.textInverted} />
                  <ThemedText variant="caption" color={theme.colors.textInverted} style={styles.centered}>
                    QR code
                  </ThemedText>
                </View>
                <View style={styles.qrPayloadTextCol}>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Encrypted payload
                  </ThemedText>
                  <ThemedText variant="code" color={theme.colors.text}>
                    {slip.qrPayload}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.portalLabel}>
                    Verification portal
                  </ThemedText>
                  <ThemedText variant="captionBold" color={theme.colors.primary}>
                    {slip.publicVerificationUrl}
                  </ThemedText>
                </View>
              </View>
            </View>

            {onOpenExternalDispense && (
              <Button title="Log external dispense" icon="receipt" onPress={onOpenExternalDispense} />
            )}
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    minWidth: 0,
  },
  centered: {
    textAlign: 'center',
  },
  footerBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  letterhead: {
    alignItems: 'center',
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    paddingBottom: theme.spacing.lg,
    gap: theme.spacing.xs,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
    width: '100%',
    paddingTop: theme.spacing.md,
  },
  sectionBox: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  credentialsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  patientGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.lg,
  },
  patientCol: {
    minWidth: 120,
    gap: 2,
  },
  diagnosisRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    alignItems: 'center',
  },
  allergyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.emergencySubtle,
    borderColor: theme.colors.emergencyBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
  },
  gamotBox: {
    backgroundColor: theme.colors.successBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.successBorder,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: 2,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  rxItemCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  rxItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
  },
  sigBox: {
    backgroundColor: theme.colors.surface,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderLeftWidth: 3,
    borderLeftColor: theme.colors.primary,
  },
  clinicDispenseBox: {
    backgroundColor: theme.colors.successBg,
    borderColor: theme.colors.successBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  clinicDispenseBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  rxFooterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  rxNoteBlock: {
    gap: theme.spacing.xs,
  },
  upscBox: {
    backgroundColor: theme.colors.infoBg,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.infoBorder,
  },
  interopSection: {
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.primaryBorder,
  },
  dispensedBanner: {
    backgroundColor: theme.colors.successBg,
    borderColor: theme.colors.successBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  externalDispensedBanner: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
  },
  pathStack: {
    gap: theme.spacing.md,
  },
  pathCard: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  qrPayloadContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.md,
    gap: theme.spacing.md,
    marginTop: theme.spacing.xs,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  qrBox: {
    width: 72,
    height: 72,
    backgroundColor: theme.colors.surfaceInverse,
    borderRadius: theme.radii.sm,
    justifyContent: 'center',
    alignItems: 'center',
    padding: theme.spacing.xs,
    gap: 2,
  },
  qrPayloadTextCol: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
  },
  portalLabel: {
    marginTop: theme.spacing.xs,
  },
  printModeCard: {
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },
  printModeHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  pdeaWarningBox: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  pdeaWarningHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  noEmailBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.sm,
    marginBottom: theme.spacing.sm,
  },
});
