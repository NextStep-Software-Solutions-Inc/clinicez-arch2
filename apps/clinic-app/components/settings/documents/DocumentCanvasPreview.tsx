import React from 'react';
import { View, StyleSheet, Image, ScrollView } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Badge from '../../ui/Badge';
import Chip from '../../ui/Chip';
import Icon from '../../ui/Icon';
import { Card } from '../../ui/Card';
import { theme } from '../../../constants/theme';
import DocumentCanvasBodies from './DocumentCanvasBodies';
import {
  CATEGORY_OPTIONS,
  SIGNATURE_MODE_OPTIONS,
  DEFAULT_STATUTORY_FOOTER,
  getDocOptionsForCategory,
  getPaperDimensionStyle,
  getPaperSizeLabel,
  type StationeryFormValues,
  type StudioCategory,
  type StudioDocumentType,
  type StudioSignatureMode,
} from './documentStudioConfig';

export interface DocumentCanvasPreviewProps {
  isDesktop: boolean;
  form: StationeryFormValues;
  docCategory: StudioCategory;
  onChangeCategory: (category: StudioCategory) => void;
  selectedDocType: StudioDocumentType;
  onChangeDocType: (docType: StudioDocumentType) => void;
  signatureMode: StudioSignatureMode;
  onChangeSignatureMode: (mode: StudioSignatureMode) => void;
  printingSample: boolean;
  onPrintSamplePdf: () => void;
}

export default function DocumentCanvasPreview({
  isDesktop,
  form,
  docCategory,
  onChangeCategory,
  selectedDocType,
  onChangeDocType,
  signatureMode,
  onChangeSignatureMode,
  printingSample,
  onPrintSamplePdf,
}: DocumentCanvasPreviewProps) {
  const {
    paperSize,
    primaryLogoUrl,
    letterheadAccentColorHex,
    letterheadHeader,
    letterheadSubHeader,
    letterheadAddress,
    letterheadContact,
    dohLicenseToOperate,
    accreditationNumber,
    letterheadFooter,
    defaultApproverName,
    defaultApproverTitle,
  } = form;
  const docTypeOptions = getDocOptionsForCategory(docCategory);

  return (
    <View style={[styles.rightColumn, isDesktop && styles.desktopColumn]}>
      <Card variant="elevated" style={styles.canvasContainerCard} testID="document-canvas-preview">
        {/* Responsive Wrapping Control Bar (no right-edge clipping at 1440px, 768px, or 430px) */}
        <View style={styles.canvasControlBar}>
          <View style={styles.controlBarGroup}>
            <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.controlLabel}>
              Document Category
            </ThemedText>
            <View style={styles.chipWrapRow}>
              {CATEGORY_OPTIONS.map((opt) => (
                <Chip
                  key={opt.value}
                  label={opt.label}
                  active={docCategory === opt.value}
                  size="sm"
                  onPress={() => onChangeCategory(opt.value)}
                />
              ))}
            </View>
          </View>

          <View style={styles.controlBarGroup}>
            <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.controlLabel}>
              Document Type
            </ThemedText>
            <View style={styles.chipWrapRow}>
              {docTypeOptions.map((opt) => (
                <Chip
                  key={opt.value}
                  label={opt.label}
                  active={selectedDocType === opt.value}
                  size="sm"
                  onPress={() => onChangeDocType(opt.value)}
                />
              ))}
            </View>
          </View>

          {docCategory === 'Clinical' ? (
            <View style={styles.controlBarGroup}>
              <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.controlLabel}>
                Signature Mode
              </ThemedText>
              <View style={styles.chipWrapRow}>
                {SIGNATURE_MODE_OPTIONS.map((opt) => (
                  <Chip
                    key={opt.value}
                    label={opt.label}
                    active={signatureMode === opt.value}
                    size="sm"
                    onPress={() => onChangeSignatureMode(opt.value)}
                  />
                ))}
              </View>
            </View>
          ) : null}

          <View style={styles.controlBarActions}>
            <Badge label={getPaperSizeLabel(paperSize)} variant="routine" size="sm" />
            <Button
              title="Print Sample Test PDF"
              icon="print"
              variant="secondary"
              size="sm"
              loading={printingSample}
              onPress={onPrintSamplePdf}
              testID="btn-print-sample-pdf"
            />
          </View>
        </View>

        {/* Live Document Paper Canvas */}
        <ScrollView
          style={styles.canvasScroll}
          contentContainerStyle={[styles.canvasPaper, getPaperDimensionStyle(paperSize)]}
        >
          {/* Letterhead Header */}
          <View style={styles.canvasHeader}>
            <View style={styles.canvasHeaderTop}>
              {primaryLogoUrl ? (
                <Image source={{ uri: primaryLogoUrl }} style={styles.canvasLogo} resizeMode="contain" />
              ) : (
                <View style={[styles.canvasLogoPlaceholder, { borderColor: letterheadAccentColorHex }]}>
                  <Icon name="clinic" size={theme.sizes.iconLg} color={letterheadAccentColorHex} />
                </View>
              )}
              <View style={styles.canvasHeaderTitleBlock}>
                <ThemedText
                  variant="h2"
                  style={[styles.canvasFacilityTitle, { color: letterheadAccentColorHex }]}
                >
                  {letterheadHeader.trim() || 'ST. JUDE FAMILY MEDICAL CLINIC'}
                </ThemedText>
                {letterheadSubHeader.trim() ? (
                  <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
                    {letterheadSubHeader.trim()}
                  </ThemedText>
                ) : null}
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {letterheadAddress.trim() || '124 Rizal Avenue, San Pedro, Laguna'}
                </ThemedText>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {letterheadContact.trim() || 'Tel: (02) 8876-5432 • Mobile: +63 917 123 4567'}
                </ThemedText>
                <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                  {`DOH LTO: ${dohLicenseToOperate.trim() || 'DOH-LTO-04A-2026-0089'} • PhilHealth: ${accreditationNumber.trim() || 'PHIC-ACC-2026-9912'}`}
                </ThemedText>
              </View>
            </View>
            <View style={[styles.canvasDividerBar, { backgroundColor: letterheadAccentColorHex }]} />
          </View>

          {/* Body */}
          <View style={styles.canvasBody}>
            <DocumentCanvasBodies
              selectedDocType={selectedDocType}
              accentColorHex={letterheadAccentColorHex}
            />
          </View>

          {/* Signature Block */}
          {selectedDocType !== 'Reception QR Placard' ? (
            <View style={[styles.signatureBlock, docCategory === 'Reports' && styles.signatureBlockReports]}>
              {docCategory === 'Reports' ? (
                <View style={styles.reportSignatoriesRow}>
                  <View style={styles.reportSignatoryCol}>
                    <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                      PREPARED BY:
                    </ThemedText>
                    <View style={styles.reportSignatorySpacer} />
                    <View style={styles.signatureRule} />
                    <ThemedText variant="bodyBold">Clinic Staff</ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      Authorized Clinic Personnel
                    </ThemedText>
                  </View>
                  <View style={[styles.reportSignatoryCol, styles.reportSignatoryColRight]}>
                    <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                      APPROVED BY:
                    </ThemedText>
                    <View style={styles.reportSignatorySpacer} />
                    <View style={styles.signatureRule} />
                    <ThemedText variant="bodyBold">
                      {defaultApproverName.trim() || 'Authorized Signatory'}
                    </ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      {defaultApproverTitle.trim() || 'Medical Director / Clinic Administrator'}
                    </ThemedText>
                    <View style={styles.verifiedBadge}>
                      <Icon name="checkCircle" size={theme.sizes.iconSm} color={theme.colors.routine} />
                      <ThemedText variant="captionBold" color={theme.colors.routine}>
                        Verified Clinic Document
                      </ThemedText>
                    </View>
                  </View>
                </View>
              ) : signatureMode === 'ESignatureSpecimen' ? (
                <View style={styles.eSignatureWrapper}>
                  <View style={styles.signatureSpecimenBox}>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      [Digital Signature Preview]
                    </ThemedText>
                  </View>
                  <View style={styles.signatureRule} />
                  <ThemedText variant="bodyBold">DR. ROBERTO V. SANTOS, MD, FPCP</ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    PRC Lic. No. 0098451 • PTR No. 8472910 • S2 No. S2-2026-9912
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    PhilHealth Accredited Physician No. PAN-04-192837
                  </ThemedText>
                  <View style={styles.verifiedBadge}>
                    <Icon name="checkCircle" size={theme.sizes.iconSm} color={theme.colors.routine} />
                    <ThemedText variant="captionBold" color={theme.colors.routine}>
                      Verified Clinic Document
                    </ThemedText>
                  </View>
                </View>
              ) : signatureMode === 'DigitalSealOnly' ? (
                <View style={styles.eSignatureWrapper}>
                  <View style={styles.signatureRule} />
                  <ThemedText variant="bodyBold">DR. ROBERTO V. SANTOS, MD, FPCP</ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    PRC Lic. No. 0098451 • PTR No. 8472910 • S2 No. S2-2026-9912
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    PhilHealth Accredited Physician No. PAN-04-192837
                  </ThemedText>
                  <View style={styles.verifiedBadge}>
                    <Icon name="checkCircle" size={theme.sizes.iconSm} color={theme.colors.routine} />
                    <ThemedText variant="captionBold" color={theme.colors.routine}>
                      Verified Clinic Document
                    </ThemedText>
                  </View>
                </View>
              ) : (
                <View style={styles.wetSignatureWrapper}>
                  <View style={styles.signatureRule} />
                  <ThemedText variant="bodyBold">DR. ROBERTO V. SANTOS, MD, FPCP</ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    PRC Lic. No. 0098451 • PTR No. 8472910 • S2 No. S2-2026-9912
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    Sign above line after printing
                  </ThemedText>
                </View>
              )}

              <View style={styles.verificationFooterRow}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Verified Clinic Document • Scan QR code to confirm authenticity
                </ThemedText>
              </View>
            </View>
          ) : null}

          {/* Canvas Footer */}
          <View style={styles.canvasFooter}>
            <View style={styles.canvasFooterDivider} />
            <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.footerDisclaimerText}>
              {letterheadFooter.trim() || DEFAULT_STATUTORY_FOOTER}
            </ThemedText>
          </View>
        </ScrollView>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  rightColumn: {
    width: '100%',
    minWidth: 0,
    gap: theme.spacing.lg,
  },
  desktopColumn: {
    flex: 1,
  },
  canvasContainerCard: {
    padding: theme.spacing.md,
    gap: theme.spacing.md,
    backgroundColor: theme.colors.surfaceMuted,
    width: '100%',
    minWidth: 0,
  },
  canvasControlBar: {
    gap: theme.spacing.md,
    backgroundColor: theme.colors.surface,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    width: '100%',
    minWidth: 0,
  },
  controlBarGroup: {
    gap: theme.spacing.xs,
    width: '100%',
    minWidth: 0,
  },
  controlLabel: {
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  chipWrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    width: '100%',
    minWidth: 0,
  },
  controlBarActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  canvasScroll: {
    maxHeight: 700,
    width: '100%',
  },
  canvasPaper: {
    backgroundColor: theme.colors.surface,
    padding: theme.spacing.xl,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    minHeight: 720,
    width: '100%',
    alignSelf: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.lg,
    ...theme.shadows.md,
  },
  canvasHeader: {
    gap: theme.spacing.sm,
  },
  canvasHeaderTop: {
    flexDirection: 'row',
    gap: theme.spacing.md,
    alignItems: 'center',
  },
  canvasLogo: {
    width: 64,
    height: 64,
    flexShrink: 0,
  },
  canvasLogoPlaceholder: {
    width: 64,
    height: 64,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceSubtle,
    flexShrink: 0,
  },
  canvasHeaderTitleBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  canvasFacilityTitle: {
    letterSpacing: 0.5,
  },
  canvasDividerBar: {
    height: 3,
    width: '100%',
    borderRadius: theme.radii.full,
    marginTop: theme.spacing.xs,
  },
  canvasBody: {
    gap: theme.spacing.md,
    minHeight: 180,
  },
  signatureBlock: {
    marginTop: 'auto',
    paddingTop: theme.spacing.lg,
    paddingBottom: theme.spacing.md,
    alignItems: 'flex-end',
    gap: theme.spacing.xs,
  },
  signatureBlockReports: {
    width: '100%',
    alignItems: 'stretch',
  },
  reportSignatoriesRow: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: theme.spacing.lg,
    paddingTop: theme.spacing.md,
  },
  reportSignatoryCol: {
    flex: 1,
    minWidth: 180,
    alignItems: 'flex-start',
    gap: 2,
  },
  reportSignatoryColRight: {
    alignItems: 'flex-end',
  },
  reportSignatorySpacer: {
    height: 36,
  },
  eSignatureWrapper: {
    alignItems: 'flex-end',
    gap: 2,
  },
  wetSignatureWrapper: {
    alignItems: 'flex-end',
    gap: 2,
  },
  signatureSpecimenBox: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    marginBottom: 4,
  },
  signatureRule: {
    width: 220,
    maxWidth: '100%',
    height: 1,
    backgroundColor: theme.colors.text,
    marginBottom: theme.spacing.xs,
  },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: theme.colors.routineBg,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2,
    borderRadius: theme.radii.full,
    marginTop: 4,
  },
  verificationFooterRow: {
    marginTop: theme.spacing.sm,
    alignItems: 'flex-end',
  },
  canvasFooter: {
    marginTop: theme.spacing.md,
    gap: theme.spacing.xs,
    alignItems: 'center',
  },
  canvasFooterDivider: {
    height: 1,
    width: '100%',
    backgroundColor: theme.colors.border,
    marginBottom: theme.spacing.xs,
  },
  footerDisclaimerText: {
    textAlign: 'center',
    maxWidth: 520,
  },
});
