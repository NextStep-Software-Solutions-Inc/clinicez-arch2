import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Badge, Button, Icon, Input, SegmentedControl, ThemedText } from '../../ui';
import { theme } from '../../../constants/theme';
import type { SignatureMode } from '../../../services/clinicService';

export interface DoctorCredentialsStampSectionProps {
  prc: string;
  onChangePrc: (value: string) => void;
  onBlurPrc: () => void;
  prcFieldError: string | null;
  duplicatePrcWarning: string | null;
  pan: string;
  onChangePan: (value: string) => void;
  ptr: string;
  onChangePtr: (value: string) => void;
  s2: string;
  onChangeS2: (value: string) => void;
  specialty: string;
  previewDoctorName: string;
  signatureSpecimen: string | null;
  defaultSignatureMode: SignatureMode;
  onChangeSignatureMode: (mode: SignatureMode) => void;
  onOpenSignatureModal: () => void;
}

export function DuplicatePrcWarningBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <View style={styles.prcWarningBox} testID="prc-duplicate-warning">
      <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
      <ThemedText variant="caption" color={theme.colors.warningText} style={styles.flex1}>
        {message}
      </ThemedText>
    </View>
  );
}

export default function DoctorCredentialsStampSection({
  prc,
  onChangePrc,
  onBlurPrc,
  prcFieldError,
  duplicatePrcWarning,
  pan,
  onChangePan,
  ptr,
  onChangePtr,
  s2,
  onChangeS2,
  specialty,
  previewDoctorName,
  signatureSpecimen,
  defaultSignatureMode,
  onChangeSignatureMode,
  onOpenSignatureModal,
}: DoctorCredentialsStampSectionProps) {
  return (
    <>
      <View style={styles.formRow}>
        <Input
          containerStyle={styles.flexWide}
          label="PRC license number"
          required
          value={prc}
          onChangeText={onChangePrc}
          onBlur={onBlurPrc}
          error={prcFieldError || undefined}
          placeholder="PRC license number"
        />
        <Input
          containerStyle={styles.flexWide}
          label="PhilHealth Accreditation Number (PAN)"
          value={pan}
          onChangeText={onChangePan}
          placeholder="PhilHealth accreditation number"
        />
      </View>

      {DuplicatePrcWarningBanner({ message: duplicatePrcWarning })}

      <View style={styles.formRow}>
        <Input
          containerStyle={styles.flexWide}
          label="Professional Tax Receipt (PTR)"
          value={ptr}
          onChangeText={onChangePtr}
          placeholder="PTR number"
        />
        <Input
          containerStyle={styles.flexWide}
          label="PDEA S2 dangerous drug license"
          value={s2}
          onChangeText={onChangeS2}
          placeholder="S2 license number (optional)"
        />
      </View>

      <View style={styles.stampPreviewCard}>
        <View style={styles.stampHeaderRow}>
          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
            Prescription Stamp & Signature Preview
          </ThemedText>
          {defaultSignatureMode === 'ESignatureSpecimen' ? (
            <Badge label="Signed" variant="success" icon="check" size="sm" />
          ) : defaultSignatureMode === 'DigitalSealOnly' ? (
            <Badge label="Digital Seal" variant="primary" icon="shield" size="sm" />
          ) : (
            <Badge label="Handwritten Signature" variant="neutral" size="sm" />
          )}
        </View>

        <View style={styles.stampControlsRow}>
          <View style={styles.segmentedWrapperSmall}>
            <SegmentedControl<SignatureMode>
              value={defaultSignatureMode}
              onChange={onChangeSignatureMode}
              options={[
                { value: 'ESignatureSpecimen', label: 'E-Sign' },
                { value: 'DigitalSealOnly', label: 'Seal' },
                { value: 'WetSignature', label: 'Pen' },
              ]}
            />
          </View>
          <Button
            title={signatureSpecimen ? 'Edit Signature' : 'Upload / Draw'}
            variant="secondary"
            size="sm"
            icon="edit"
            onPress={onOpenSignatureModal}
          />
        </View>

        <View style={styles.stampBox}>
          {defaultSignatureMode === 'ESignatureSpecimen' ? (
            signatureSpecimen ? (
              <View style={styles.stampSignatureOverlay}>
                <Image
                  source={{ uri: signatureSpecimen }}
                  style={styles.stampSignatureImage}
                  resizeMode="contain"
                />
              </View>
            ) : (
              <View style={styles.stampSignatureEmpty}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  No signature added yet
                </ThemedText>
              </View>
            )
          ) : defaultSignatureMode === 'WetSignature' ? (
            <View style={styles.stampWetSignatureBox}>
              <View style={styles.stampWetLine} />
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Handwritten Signature (Pen)
              </ThemedText>
            </View>
          ) : null}

          <ThemedText variant="smallBold" color={theme.colors.primary} style={styles.stampName}>
            {previewDoctorName ? previewDoctorName.toUpperCase() : 'Doctor name not entered'}
          </ThemedText>
          {specialty.trim() ? (
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              {specialty.trim()}
            </ThemedText>
          ) : null}
          <View style={styles.stampDivider} />
          <ThemedText variant="caption" color={theme.colors.text}>
            {prc ? `PRC No. ${prc}` : 'PRC No. [Required for Prescriptions]'}
          </ThemedText>
          {ptr ? (
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              {ptr}
            </ThemedText>
          ) : null}
          {pan ? (
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              {`PhilHealth PAN: ${pan}`}
            </ThemedText>
          ) : null}
          {s2 ? (
            <ThemedText variant="captionBold" color={theme.colors.emergency}>
              {s2}
            </ThemedText>
          ) : null}
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  formRow: {
    flexDirection: 'row',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  },
  flex1: {
    flex: 1,
  },
  flexWide: {
    flex: 2,
    minWidth: 180,
  },
  prcWarningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.warningBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    borderRadius: theme.radii.sm,
  },
  stampPreviewCard: {
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  stampHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.spacing.xs,
  },
  stampControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.xs,
  },
  segmentedWrapperSmall: {
    flex: 1,
    minWidth: 160,
  },
  stampBox: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: theme.colors.primary,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
  },
  stampSignatureOverlay: {
    width: '100%',
    height: 48,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: theme.spacing.xs,
  },
  stampSignatureImage: {
    width: 180,
    height: 46,
  },
  stampSignatureEmpty: {
    height: 28,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: theme.spacing.xs,
  },
  stampWetSignatureBox: {
    width: '100%',
    alignItems: 'center',
    marginBottom: theme.spacing.xs,
    paddingTop: theme.spacing.xs,
    gap: theme.spacing.xs,
  },
  stampWetLine: {
    width: 180,
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.textMuted,
  },
  stampName: {
    textAlign: 'center',
    letterSpacing: 0.5,
  },
  stampDivider: {
    width: '80%',
    height: 1,
    backgroundColor: theme.colors.border,
    marginVertical: theme.spacing.xs,
  },
});
