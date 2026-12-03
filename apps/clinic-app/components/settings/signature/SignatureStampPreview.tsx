import React from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Badge, Icon, ThemedText } from '../../ui';
import { theme } from '../../../constants/theme';
import type { SignatureMode } from '../../../services/clinicService';
import { SIGNATURE_MODE_OPTIONS } from './signatureSpecimenUtils';

export interface SignatureModeSelectorProps {
  selectedMode: SignatureMode;
  onSelectMode: (mode: SignatureMode) => void;
}

export function SignatureModeSelector({
  selectedMode,
  onSelectMode,
}: SignatureModeSelectorProps) {
  return (
    <View style={styles.modeSection}>
      <ThemedText variant="smallBold" color={theme.colors.text}>
        Default Document Signing Mode
      </ThemedText>
      <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.helperText}>
        Select how your name and authorization appear on prescriptions, medical certificates, and diagnostic requests.
      </ThemedText>
      <View style={styles.modeCardsRow}>
        {SIGNATURE_MODE_OPTIONS.map((option) => {
          const active = selectedMode === option.value;
          return (
            <Pressable
              key={option.value}
              style={[styles.modeCard, active && styles.modeCardActive]}
              onPress={() => onSelectMode(option.value)}
            >
              <View style={styles.modeCardHeader}>
                <Icon
                  name={option.icon}
                  size={theme.sizes.iconSm}
                  color={active ? theme.colors.primary : theme.colors.textMuted}
                />
                <ThemedText
                  variant="captionBold"
                  color={active ? theme.colors.primary : theme.colors.text}
                >
                  {option.label}
                </ThemedText>
              </View>
              <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.modeCardDesc}>
                {option.description}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export interface SignatureStampPreviewProps {
  selectedMode: SignatureMode;
  signatureDataUri: string | null;
  doctorName: string;
  credentials?: {
    specialty?: string;
    prc?: string;
    ptr?: string;
    s2?: string;
    pan?: string;
  };
}

export default function SignatureStampPreview({
  selectedMode,
  signatureDataUri,
  doctorName,
  credentials,
}: SignatureStampPreviewProps) {
  return (
    <View style={styles.previewSection}>
      <View style={styles.previewHeaderRow}>
        <ThemedText variant="smallBold" color={theme.colors.primary}>
          Physician Stamp Preview
        </ThemedText>
        {selectedMode === 'ESignatureSpecimen' ? (
          <Badge label="Digitally Certified & Locked" variant="success" icon="check" />
        ) : selectedMode === 'DigitalSealOnly' ? (
          <Badge label="Digital Verification Seal" variant="primary" icon="shield" />
        ) : (
          <Badge label="Wet Signature (Pen Signing)" variant="neutral" />
        )}
      </View>

      <View style={styles.stampCard}>
        <View style={styles.stampBox}>
          {selectedMode === 'ESignatureSpecimen' ? (
            signatureDataUri ? (
              <View style={styles.signatureOverlayWrapper}>
                <Image
                  source={{ uri: signatureDataUri }}
                  style={styles.signatureImage}
                  resizeMode="contain"
                />
              </View>
            ) : (
              <View style={styles.signatureEmptyPlaceholder}>
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  No signature added yet
                </ThemedText>
              </View>
            )
          ) : selectedMode === 'WetSignature' ? (
            <View style={styles.wetSignatureBlock}>
              <View style={styles.wetLine} />
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Physician Ink Signature
              </ThemedText>
            </View>
          ) : null}

          <ThemedText variant="bodyBold" color={theme.colors.primary} style={styles.stampName}>
            {doctorName.toUpperCase()}
          </ThemedText>
          <ThemedText variant="small" color={theme.colors.textSecondary}>
            {credentials?.specialty || 'General / Primary Care Medicine'}
          </ThemedText>
          <View style={styles.stampDivider} />
          <ThemedText variant="smallBold" color={theme.colors.text}>
            {credentials?.prc
              ? `PRC License No. ${credentials.prc}`
              : 'PRC License No. [Required for Prescriptions]'}
          </ThemedText>
          {credentials?.ptr ? (
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              {credentials.ptr}
            </ThemedText>
          ) : null}
          {credentials?.pan ? (
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              {`PhilHealth PAN: ${credentials.pan}`}
            </ThemedText>
          ) : null}
          {credentials?.s2 ? (
            <ThemedText variant="captionBold" color={theme.colors.emergency}>
              {credentials.s2}
            </ThemedText>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  modeSection: {
    gap: theme.spacing.sm,
  },
  helperText: {
    marginBottom: theme.spacing.xs,
  },
  modeCardsRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  modeCard: {
    flex: 1,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    gap: theme.spacing.xs,
  },
  modeCardActive: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primarySubtle,
  },
  modeCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  modeCardDesc: {
    lineHeight: 14,
  },
  previewSection: {
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  previewHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  stampCard: {
    backgroundColor: theme.colors.surfaceMuted,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    alignItems: 'center',
  },
  stampBox: {
    width: '100%',
    maxWidth: 380,
    borderWidth: 2,
    borderColor: theme.colors.primary,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    gap: 3,
  },
  signatureOverlayWrapper: {
    width: '100%',
    height: 56,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: theme.spacing.xs,
  },
  signatureImage: {
    width: 220,
    height: 54,
  },
  signatureEmptyPlaceholder: {
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: theme.spacing.xs,
  },
  wetSignatureBlock: {
    width: '100%',
    alignItems: 'center',
    marginBottom: theme.spacing.xs,
    paddingTop: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  wetLine: {
    width: 200,
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.textMuted,
  },
  stampName: {
    letterSpacing: 0.5,
    textAlign: 'center',
  },
  stampDivider: {
    width: 60,
    height: 2,
    backgroundColor: theme.colors.primary,
    marginVertical: theme.spacing.xs,
  },
});
