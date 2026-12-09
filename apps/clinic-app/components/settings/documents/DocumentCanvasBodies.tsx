import React from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Icon from '../../ui/Icon';
import { theme } from '../../../constants/theme';
import { type StudioDocumentType } from './documentStudioConfig';

export interface DocumentCanvasBodiesProps {
  selectedDocType: StudioDocumentType;
  accentColorHex: string;
}

export default function DocumentCanvasBodies({
  selectedDocType,
  accentColorHex,
}: DocumentCanvasBodiesProps) {
  switch (selectedDocType) {
    case 'Medical Certificate':
      return (
        <View style={styles.docTypeContent}>
          <ThemedText variant="h3" style={styles.docTypeTitle}>
            MEDICAL CERTIFICATE
          </ThemedText>
          <View style={styles.docMetadataRow}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Date: October 20, 2026
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Doc No: MC-2026-0042
            </ThemedText>
          </View>
          <ThemedText variant="bodyBold" style={styles.docSalutation}>
            TO WHOM IT MAY CONCERN:
          </ThemedText>
          <ThemedText variant="body" style={styles.docParagraph}>
            This is to certify that <ThemedText variant="bodyBold">Juan Dela Cruz</ThemedText>, 34 yrs, 5 mos, 2 wks, 3 days of
            age, Male, Filipino, residing at City of San Pedro, Laguna, was examined and treated at this
            facility on October 20, 2026.
          </ThemedText>
          <View style={styles.calloutBox}>
            <ThemedText variant="smallBold" color={theme.colors.text}>
              Clinical Diagnosis:
            </ThemedText>
            <ThemedText variant="body" color={theme.colors.textSecondary}>
              Acute Upper Respiratory Tract Infection (ICD-10 J06.9)
            </ThemedText>
          </View>
          <ThemedText variant="body" style={styles.docParagraph}>
            Remarks / Recommendation: Patient was advised home rest and conservative management for three
            (3) consecutive days from October 20 to October 22, 2026. Fit to resume employment activities
            thereafter.
          </ThemedText>
        </View>
      );

    case 'Electronic Prescription':
      return (
        <View style={styles.docTypeContent}>
          <ThemedText variant="h3" style={styles.docTypeTitle}>
            ELECTRONIC PRESCRIPTION (e-Rx)
          </ThemedText>
          <View style={styles.docMetadataRow}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Patient: Maria Santos (28 yrs, 6 mos, 1 wk, 2 days • Female)
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Rx No: RX-2026-00891
            </ThemedText>
          </View>
          <View style={styles.rxSymbolBox}>
            <ThemedText variant="display" color={accentColorHex}>
              Rx
            </ThemedText>
          </View>
          <View style={styles.rxItemsList}>
            <View style={styles.rxItemRow}>
              <ThemedText variant="bodyBold">1. Amoxicillin + Clavulanic Acid 625mg tablet</ThemedText>
              <ThemedText variant="small" color={theme.colors.textSecondary}>
                Sig: Take 1 tablet twice daily with meals for 7 days.
              </ThemedText>
              <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                Quantity: #14 (Fourteen tablets)
              </ThemedText>
            </View>
            <View style={styles.rxItemRow}>
              <ThemedText variant="bodyBold">2. Paracetamol 500mg tablet</ThemedText>
              <ThemedText variant="small" color={theme.colors.textSecondary}>
                Sig: Take 1 tablet every 4 hours PRN for fever &gt;= 38.0°C or severe pain.
              </ThemedText>
              <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                Quantity: #20 (Twenty tablets)
              </ThemedText>
            </View>
          </View>
          <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.refillsText}>
            Refills Authorized: 0 (Zero) • Non-transferable prescription
          </ThemedText>
        </View>
      );

    case 'Lab Requisition Slip':
      return (
        <View style={styles.docTypeContent}>
          <ThemedText variant="h3" style={styles.docTypeTitle}>
            DIAGNOSTIC &amp; LABORATORY REQUISITION SLIP
          </ThemedText>
          <View style={styles.docMetadataRow}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Patient: Pedro Penduko (45 yrs, 2 mos, 3 days • Male)
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Req No: LAB-2026-00318
            </ThemedText>
          </View>
          <ThemedText variant="body" style={styles.docParagraph}>
            Clinical Indication: Annual Executive Health Wellness &amp; Primary Hypertension Evaluation.
          </ThemedText>
          <View style={styles.labChecklist}>
            {[
              'Complete Blood Count (CBC) with Platelet Count',
              'Fasting Blood Sugar (FBS) - 10 to 12 hours fast',
              'Lipid Profile (Total Cholesterol, HDL, LDL, Triglycerides)',
              '12-Lead Electrocardiogram (ECG)',
            ].map((item) => (
              <View key={item} style={styles.checkItem}>
                <Icon name="checkCircle" size={theme.sizes.iconSm} color={accentColorHex} />
                <ThemedText variant="body" style={styles.flexText}>
                  {item}
                </ThemedText>
              </View>
            ))}
          </View>
        </View>
      );

    case 'Clinical Referral Letter':
      return (
        <View style={styles.docTypeContent}>
          <ThemedText variant="h3" style={styles.docTypeTitle}>
            CLINICAL REFERRAL LETTER
          </ThemedText>
          <View style={styles.docMetadataRow}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Date: October 20, 2026
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Ref No: REF-2026-00105
            </ThemedText>
          </View>
          <View style={styles.referralRecipientBox}>
            <ThemedText variant="smallBold">To: Attending Cardiologist / Specialist</ThemedText>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Philippine Heart Center, East Avenue, Diliman, Quezon City
            </ThemedText>
          </View>
          <ThemedText variant="body" style={styles.docParagraph}>
            Dear Colleague,
          </ThemedText>
          <ThemedText variant="body" style={styles.docParagraph}>
            Respectfully referring Juan Dela Cruz, 58 yrs, 8 mos, 2 wks, 1 day of age, Male, with persistent
            Grade 2 Essential Hypertension and exertional dyspnea, for 2D-Echocardiogram and comprehensive
            cardiac risk stratification.
          </ThemedText>
        </View>
      );

    case 'Reception QR Placard':
      return (
        <View style={styles.docTypeContent}>
          <ThemedText variant="h2" style={[styles.docTypeTitle, { color: accentColorHex }]}>
            CLINIC RECEPTION &amp; PATIENT CHECK-IN
          </ThemedText>
          <ThemedText variant="body" color={theme.colors.textSecondary} style={styles.centeredText}>
            Scan this QR code with your smartphone camera to check-in or join the waiting queue
          </ThemedText>
          <View style={styles.placardQrBox}>
            <View style={[styles.placardQrPlaceholder, { borderColor: accentColorHex }]}>
              <Icon name="scan" size={theme.sizes.iconLg} color={accentColorHex} />
              <ThemedText variant="captionBold" color={accentColorHex}>
                SCAN TO QUEUE
              </ThemedText>
            </View>
            <View style={styles.placardCodeBadge}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Permanent clinic QR link (no reprint when rotating passcode)
              </ThemedText>
              <ThemedText variant="smallBold" color={theme.colors.primary}>
                Passcode Required · Ask reception for today&apos;s code
              </ThemedText>
            </View>
          </View>
          <View style={styles.placardInstructions}>
            <ThemedText variant="smallBold" color={theme.colors.text}>
              Patient Mobile Instructions:
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              1. Point your mobile device camera at the QR code above.
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              2. Tap the link to open the ClinicEZ Patient Portal.
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              3. Review your queue position and receive alerts when called.
            </ThemedText>
          </View>
        </View>
      );

    case 'Daily End-of-Day Report':
      return (
        <View style={styles.docTypeContent}>
          <ThemedText variant="h3" style={styles.docTypeTitle}>
            DAILY END-OF-DAY RECONCILIATION SUMMARY
          </ThemedText>
          <View style={styles.docMetadataRow}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Report Date: October 20, 2026
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Status: Reconciled &amp; Balanced
            </ThemedText>
          </View>
          <View style={styles.reportSummaryGrid}>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>TOTAL CHECKED IN</ThemedText>
              <ThemedText variant="bodyBold">28 Patients</ThemedText>
            </View>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>GROSS REVENUE</ThemedText>
              <ThemedText variant="bodyBold">₱24,500.00</ThemedText>
            </View>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>DISCOUNTS GIVEN</ThemedText>
              <ThemedText variant="bodyBold">₱2,940.00</ThemedText>
            </View>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>NET COLLECTIONS</ThemedText>
              <ThemedText variant="bodyBold" color={theme.colors.primary}>₱21,560.00</ThemedText>
            </View>
          </View>
          <View style={styles.tableBlock}>
            <ThemedText variant="smallBold">Collections by Payment Method</ThemedText>
            <View style={styles.tableRow}><ThemedText variant="body">Cash in Drawer</ThemedText><ThemedText variant="bodyBold">₱14,200.00 (18 trans)</ThemedText></View>
            <View style={styles.tableRow}><ThemedText variant="body">GCash / QRPh</ThemedText><ThemedText variant="bodyBold">₱5,360.00 (7 trans)</ThemedText></View>
            <View style={styles.tableRow}><ThemedText variant="body">Credit / Debit Card</ThemedText><ThemedText variant="bodyBold">₱2,000.00 (1 trans)</ThemedText></View>
          </View>
        </View>
      );

    case 'DOH Outpatient Morbidity Report':
      return (
        <View style={styles.docTypeContent}>
          <ThemedText variant="h3" style={styles.docTypeTitle}>
            DOH OUTPATIENT MORBIDITY REPORT (FHSIS)
          </ThemedText>
          <View style={styles.docMetadataRow}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Period: September 20 – October 20, 2026
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Encounters Reviewed: 184
            </ThemedText>
          </View>
          <View style={styles.tableBlock}>
            <ThemedText variant="smallBold">Leading Causes of Morbidity (ICD-10)</ThemedText>
            <View style={styles.tableRow}><ThemedText variant="bodyBold" style={styles.flexText}>1. J06.9 Acute Upper Respiratory Infection</ThemedText><ThemedText variant="body">64 cases (33.3%)</ThemedText></View>
            <View style={styles.tableRow}><ThemedText variant="bodyBold" style={styles.flexText}>2. I10 Essential (Primary) Hypertension</ThemedText><ThemedText variant="body">48 cases (25.0%)</ThemedText></View>
            <View style={styles.tableRow}><ThemedText variant="bodyBold" style={styles.flexText}>3. E11.9 Type 2 Diabetes Mellitus</ThemedText><ThemedText variant="body">32 cases (16.7%)</ThemedText></View>
            <View style={styles.tableRow}><ThemedText variant="bodyBold" style={styles.flexText}>4. K21.9 Gastro-Esophageal Reflux Disease</ThemedText><ThemedText variant="body">24 cases (12.5%)</ThemedText></View>
            <View style={styles.tableRow}><ThemedText variant="bodyBold" style={styles.flexText}>5. M54.5 Low Back Pain</ThemedText><ThemedText variant="body">16 cases (8.3%)</ThemedText></View>
          </View>
        </View>
      );

    case 'BIR Tax & Discount Audit Report':
      return (
        <View style={styles.docTypeContent}>
          <ThemedText variant="h3" style={styles.docTypeTitle}>
            BIR STATUTORY TAX &amp; DISCOUNT AUDIT REPORT
          </ThemedText>
          <View style={styles.docMetadataRow}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Compliance: RA 9994 (Senior) &amp; RA 10754 (PWD)
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Invoices Reviewed: 45
            </ThemedText>
          </View>
          <View style={styles.reportSummaryGrid}>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>GROSS SALES</ThemedText>
              <ThemedText variant="bodyBold">₱54,000.00</ThemedText>
            </View>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>SENIOR DISCOUNTS</ThemedText>
              <ThemedText variant="bodyBold">₱6,800.00</ThemedText>
            </View>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>PWD DISCOUNTS</ThemedText>
              <ThemedText variant="bodyBold">₱4,000.00</ThemedText>
            </View>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>VAT EXEMPT BASE</ThemedText>
              <ThemedText variant="bodyBold" color={theme.colors.primary}>₱6,480.00</ThemedText>
            </View>
          </View>
        </View>
      );

    case 'Doctor Shares Settlement':
      return (
        <View style={styles.docTypeContent}>
          <ThemedText variant="h3" style={styles.docTypeTitle}>
            PHYSICIAN SHARE &amp; COMMISSION SETTLEMENT
          </ThemedText>
          <View style={styles.docMetadataRow}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Physician: Dr. Roberto V. Santos, MD (PRC 0098451)
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Default Split: 30% Clinic / 70% Doctor
            </ThemedText>
          </View>
          <View style={styles.reportSummaryGrid}>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>CONSULTATIONS GROSS</ThemedText>
              <ThemedText variant="bodyBold">₱84,000.00</ThemedText>
            </View>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>PROCEDURES GROSS</ThemedText>
              <ThemedText variant="bodyBold">₱14,000.00</ThemedText>
            </View>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>CLINIC SHARE (30%)</ThemedText>
              <ThemedText variant="bodyBold">₱29,400.00</ThemedText>
            </View>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>NET PAYABLE (70%)</ThemedText>
              <ThemedText variant="bodyBold" color={theme.colors.primary}>₱68,600.00</ThemedText>
            </View>
          </View>
        </View>
      );

    case 'Executive Analytics Summary':
      return (
        <View style={styles.docTypeContent}>
          <ThemedText variant="h3" style={styles.docTypeTitle}>
            EXECUTIVE CLINICAL &amp; OPERATIONAL ANALYTICS
          </ThemedText>
          <View style={styles.docMetadataRow}>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Period: Last 30 Days
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Collection Rate: 96.3%
            </ThemedText>
          </View>
          <View style={styles.reportSummaryGrid}>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>TOTAL ENCOUNTERS</ThemedText>
              <ThemedText variant="bodyBold">184 Visits</ThemedText>
            </View>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>AVERAGE WAIT</ThemedText>
              <ThemedText variant="bodyBold">12.5 min</ThemedText>
            </View>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>GROSS REVENUE</ThemedText>
              <ThemedText variant="bodyBold">₱185,000.00</ThemedText>
            </View>
            <View style={styles.reportMetricCell}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>COLLECTIONS</ThemedText>
              <ThemedText variant="bodyBold" color={theme.colors.primary}>₱158,000.00</ThemedText>
            </View>
          </View>
        </View>
      );
  }
}

const styles = StyleSheet.create({
  docTypeContent: {
    gap: theme.spacing.sm,
  },
  docTypeTitle: {
    textAlign: 'center',
    letterSpacing: 0.8,
    color: theme.colors.text,
  },
  centeredText: {
    textAlign: 'center',
  },
  flexText: {
    flex: 1,
    minWidth: 0,
  },
  docMetadataRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    paddingBottom: theme.spacing.xs,
  },
  docSalutation: {
    marginTop: theme.spacing.xs,
  },
  docParagraph: {
    lineHeight: 22,
  },
  calloutBox: {
    backgroundColor: theme.colors.surfaceSubtle,
    padding: theme.spacing.md,
    borderRadius: theme.radii.sm,
    borderLeftWidth: 3,
    borderLeftColor: theme.colors.primary,
    gap: 4,
  },
  rxSymbolBox: {
    marginVertical: theme.spacing.xs,
  },
  rxItemsList: {
    gap: theme.spacing.md,
  },
  rxItemRow: {
    paddingBottom: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    gap: 2,
  },
  refillsText: {
    marginTop: theme.spacing.xs,
  },
  labChecklist: {
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  checkItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  referralRecipientBox: {
    backgroundColor: theme.colors.surfaceSubtle,
    padding: theme.spacing.md,
    borderRadius: theme.radii.sm,
    gap: 2,
  },
  placardQrBox: {
    alignItems: 'center',
    marginVertical: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  placardQrPlaceholder: {
    width: 140,
    height: 140,
    borderRadius: theme.radii.md,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  placardCodeBadge: {
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 4,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  placardInstructions: {
    backgroundColor: theme.colors.surfaceSubtle,
    padding: theme.spacing.md,
    borderRadius: theme.radii.sm,
    gap: 4,
  },
  reportSummaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    marginVertical: theme.spacing.xs,
  },
  reportMetricCell: {
    flex: 1,
    minWidth: 120,
    backgroundColor: theme.colors.surfaceSubtle,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    gap: 2,
  },
  tableBlock: {
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  tableRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    paddingVertical: 4,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
});
