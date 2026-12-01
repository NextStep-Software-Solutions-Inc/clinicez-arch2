import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Badge, Button, Icon, Modal, Tabs, ThemedText, type TabOption } from '../ui';
import { theme } from '../../constants/theme';
import type { SignatureMode } from '../../services/clinicService';
import {
  pickSignatureSpecimen,
  strokesToPngDataUri,
  strokeToSvgPath,
  validateSignatureAsset,
  type Point,
  type ValidateSignatureAssetResult,
} from './signature/signatureSpecimenUtils';
import SignatureDrawPad from './signature/SignatureDrawPad';
import SignatureStampPreview, { SignatureModeSelector } from './signature/SignatureStampPreview';

export {
  pickSignatureSpecimen,
  strokesToPngDataUri,
  strokeToSvgPath,
  validateSignatureAsset,
  type Point,
  type ValidateSignatureAssetResult,
};

export interface SignatureSpecimenModalProps {
  visible: boolean;
  onClose: () => void;
  initialSignature?: string | null;
  initialMode?: SignatureMode;
  doctorName?: string;
  credentials?: {
    specialty?: string;
    prc?: string;
    ptr?: string;
    s2?: string;
    pan?: string;
  };
  onSave: (signatureSpecimen: string | null, mode: SignatureMode) => Promise<void> | void;
}

type CaptureTab = 'upload' | 'draw';

const CAPTURE_TAB_OPTIONS: ReadonlyArray<TabOption<CaptureTab>> = [
  { value: 'upload', label: 'Upload Signature Image', icon: 'upload' },
  { value: 'draw', label: 'Draw Signature', icon: 'edit' },
];

export default function SignatureSpecimenModal({
  visible,
  onClose,
  initialSignature,
  initialMode = 'ESignatureSpecimen',
  doctorName = 'Dr. Attending Physician, MD',
  credentials,
  onSave,
}: SignatureSpecimenModalProps) {
  const [activeTab, setActiveTab] = useState<CaptureTab>('upload');
  const [signatureDataUri, setSignatureDataUri] = useState<string | null>(initialSignature || null);
  const [selectedMode, setSelectedMode] = useState<SignatureMode>(initialMode);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [saveWarning, setSaveWarning] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const [currentStroke, setCurrentStroke] = useState<Point[]>([]);

  useEffect(() => {
    if (visible) {
      setSignatureDataUri(initialSignature || null);
      setSelectedMode(initialMode || 'ESignatureSpecimen');
      setUploadError(null);
      setSaveWarning(null);
      setStrokes([]);
      setCurrentStroke([]);
    }
  }, [visible, initialSignature, initialMode]);

  const isMissingRequiredSpecimen = selectedMode === 'ESignatureSpecimen' && !signatureDataUri;

  const handlePickFile = async () => {
    setUploadError(null);
    setSaveWarning(null);
    setUploading(true);
    try {
      const res = await pickSignatureSpecimen();
      if (!res) return;
      if (res.error) {
        setUploadError(res.error);
        return;
      }
      if (res.dataUri) setSignatureDataUri(res.dataUri);
    } catch (err: any) {
      setUploadError(err?.message || 'Could not select signature image.');
    } finally {
      setUploading(false);
    }
  };

  const handleClearStrokes = () => {
    setStrokes([]);
    setCurrentStroke([]);
    setSignatureDataUri(null);
  };

  const handleSaveModal = async () => {
    if (selectedMode === 'ESignatureSpecimen' && !signatureDataUri) {
      setSaveWarning('Upload or draw your signature before saving in E-Signature mode, or choose Digital Seal or Wet Signature.');
      return;
    }
    setSaveWarning(null);
    setSaving(true);
    try {
      await onSave(selectedMode === 'WetSignature' ? null : signatureDataUri, selectedMode);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title="Clinician E-Signature Specimen"
      subtitle="Configure your official signature and default signing mode for clinical documents"
      maxWidth={580}
      footer={
        <View style={styles.modalFooter}>
          {signatureDataUri ? (
            <Button
              title="Remove Signature"
              variant="danger"
              size="sm"
              onPress={() => {
                handleClearStrokes();
                setSaveWarning(null);
              }}
              disabled={saving}
            />
          ) : (
            <View style={styles.flex1} />
          )}
          <View style={styles.actionButtonsRow}>
            <Button title="Cancel" variant="ghost" onPress={onClose} disabled={saving} />
            <Button
              title="Apply & Save"
              variant="primary"
              onPress={handleSaveModal}
              loading={saving}
              disabled={saving || isMissingRequiredSpecimen}
              testID="btn-save-signature-specimen"
            />
          </View>
        </View>
      }
    >
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.container}>
        <SignatureModeSelector
          selectedMode={selectedMode}
          onSelectMode={(mode) => {
            setSelectedMode(mode);
            setSaveWarning(null);
          }}
        />

        {isMissingRequiredSpecimen || saveWarning ? (
          <View style={styles.warningBox} testID="signature-missing-specimen-warning">
            <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
            <ThemedText variant="caption" color={theme.colors.warningText} style={styles.flex1}>
              {saveWarning ||
                'Add a signature image or draw your signature below before saving in E-Signature mode.'}
            </ThemedText>
          </View>
        ) : null}

        {selectedMode !== 'WetSignature' ? (
          <View style={styles.section}>
            <Tabs<CaptureTab>
              variant="underline"
              size="md"
              value={activeTab}
              onChange={setActiveTab}
              options={CAPTURE_TAB_OPTIONS}
              accessibilityLabel="Signature capture method"
            />

            {activeTab === 'upload' ? (
              <View style={styles.uploadArea}>
                {uploadError ? (
                  <View style={styles.errorBox}>
                    <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
                    <ThemedText variant="caption" color={theme.colors.emergencyText} style={styles.flex1}>
                      {uploadError}
                    </ThemedText>
                  </View>
                ) : null}

                <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.tabDescription}>
                  Upload a clear PNG image of your signature on a transparent background (up to 500 KB).
                </ThemedText>

                <View style={styles.uploadButtonRow}>
                  <Button
                    title="Choose Signature Image"
                    variant="secondary"
                    icon="upload"
                    onPress={handlePickFile}
                    loading={uploading}
                  />
                  {signatureDataUri ? (
                    <Badge label="Signature Ready" variant="success" icon="check" />
                  ) : null}
                </View>
              </View>
            ) : (
              <SignatureDrawPad
                strokes={strokes}
                currentStroke={currentStroke}
                onStrokesChange={setStrokes}
                onCurrentStrokeChange={setCurrentStroke}
                onSignatureGenerated={(uri) => {
                  setSignatureDataUri(uri);
                  if (uri) setSaveWarning(null);
                }}
                onClear={handleClearStrokes}
              />
            )}
          </View>
        ) : null}

        <SignatureStampPreview
          selectedMode={selectedMode}
          signatureDataUri={signatureDataUri}
          doctorName={doctorName}
          credentials={credentials}
        />
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { paddingVertical: theme.spacing.sm, gap: theme.spacing.lg },
  section: { gap: theme.spacing.sm },
  uploadArea: { paddingVertical: theme.spacing.sm, gap: theme.spacing.sm },
  tabDescription: { lineHeight: 16 },
  uploadButtonRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md, marginTop: theme.spacing.xs },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
    borderWidth: theme.sizes.borderWidth,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
    borderWidth: theme.sizes.borderWidth,
  },
  modalFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: '100%' },
  actionButtonsRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
  flex1: { flex: 1 },
});
