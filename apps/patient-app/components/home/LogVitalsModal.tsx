import React, { memo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { AppIcon } from '../ui/Icon';
import { useClinicalEmpathyTheme } from '../../constants/clinicalEmpathy';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import type { LogPatientVitalsRequestDto } from '../../services/api/homeApi';

export interface LogVitalsModalProps {
  visible: boolean;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (payload: LogPatientVitalsRequestDto) => Promise<void>;
}

function LogVitalsModalComponent({
  visible,
  isSubmitting,
  onClose,
  onSubmit,
}: LogVitalsModalProps) {
  const { colors, typography, radii, spacing, elevation } = useClinicalEmpathyTheme();
  const { isWorkstation } = useBreakpoint();

  const [heartRate, setHeartRate] = useState('');
  const [systolic, setSystolic] = useState('');
  const [diastolic, setDiastolic] = useState('');
  const [glucose, setGlucose] = useState('');
  const [sleepHours, setSleepHours] = useState('');
  const [sleepMinutes, setSleepMinutes] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSave = async () => {
    setValidationError(null);
    const hr = heartRate.trim() ? Number.parseInt(heartRate.trim(), 10) : null;
    const sys = systolic.trim() ? Number.parseInt(systolic.trim(), 10) : null;
    const dia = diastolic.trim() ? Number.parseInt(diastolic.trim(), 10) : null;
    const glu = glucose.trim() ? Number.parseFloat(glucose.trim()) : null;
    const sh = sleepHours.trim() ? Number.parseInt(sleepHours.trim(), 10) : 0;
    const sm = sleepMinutes.trim() ? Number.parseInt(sleepMinutes.trim(), 10) : 0;
    const hasSleepInput = Boolean(sleepHours.trim() || sleepMinutes.trim());
    const totalSleep = hasSleepInput ? sh * 60 + sm : null;

    if (hr == null && sys == null && dia == null && glu == null && totalSleep == null) {
      setValidationError('Enter at least one health reading to save.');
      return;
    }

    if (hr != null && (Number.isNaN(hr) || hr < 30 || hr > 250)) {
      setValidationError('Heart rate should be between 30 and 250 bpm.');
      return;
    }

    if ((sys != null && dia == null) || (sys == null && dia != null)) {
      setValidationError('Enter both Systolic and Diastolic values for Blood Pressure.');
      return;
    }

    if (sys != null && dia != null) {
      if (Number.isNaN(sys) || Number.isNaN(dia) || sys < 60 || sys > 260 || dia < 30 || dia > 160) {
        setValidationError('Enter a valid blood pressure reading (60–260 / 30–160 mmHg).');
        return;
      }
      if (dia >= sys) {
        setValidationError('Systolic pressure should be higher than Diastolic pressure.');
        return;
      }
    }

    if (glu != null && (Number.isNaN(glu) || glu < 20 || glu > 600)) {
      setValidationError('Fasting blood glucose should be between 20 and 600 mg/dL.');
      return;
    }

    if (totalSleep != null && (Number.isNaN(totalSleep) || totalSleep < 1 || totalSleep > 1440)) {
      setValidationError('Sleep duration should be between 1 minute and 24 hours.');
      return;
    }

    try {
      await onSubmit({
        heartRateBpm: hr,
        systolicBp: sys,
        diastolicBp: dia,
        fastingBloodGlucoseMgDl: glu,
        sleepDurationMinutes: totalSleep,
        deepSleepMinutes: null,
        source: 'Manual Log',
      });

      setHeartRate('');
      setSystolic('');
      setDiastolic('');
      setGlucose('');
      setSleepHours('');
      setSleepMinutes('');
    } catch {
      setValidationError('Could not save readings right now. Please try again.');
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType={isWorkstation ? 'fade' : 'slide'}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[
          styles.backdrop,
          {
            backgroundColor: colors.backdropScrim,
            justifyContent: isWorkstation ? 'center' : 'flex-end',
            paddingHorizontal: isWorkstation ? spacing.lg : 0,
            paddingVertical: isWorkstation ? spacing.lg : 0,
          },
        ]}
      >
        {!isWorkstation ? <Pressable style={styles.dismissArea} onPress={onClose} /> : null}

        <View
          style={[
            styles.sheet,
            elevation.floatingBanner,
            {
              backgroundColor: colors.surface,
              borderRadius: isWorkstation ? radii.xl : undefined,
              borderTopLeftRadius: radii.xxl,
              borderTopRightRadius: radii.xxl,
              padding: spacing.lg,
              gap: spacing.base,
            },
          ]}
        >
          <View style={styles.sheetHeader}>
            <View style={styles.headerCopy}>
              <Text style={[typography.headlineSm, { color: colors.navyText }]}>
                Log Vital Signs
              </Text>
              <Text style={[typography.bodySm, { color: colors.mutedText }]}>
                Add today&apos;s numbers to your health record
              </Text>
            </View>

            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close readings modal"
              hitSlop={8}
              style={[
                styles.closeBtn,
                {
                  backgroundColor: colors.surfaceTint,
                  borderRadius: radii.full,
                },
              ]}
            >
              <AppIcon name="close" size={18} color={colors.navyText} />
            </Pressable>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ gap: spacing.md }}
          >
            <View style={{ gap: spacing.xs }}>
              <Text style={[typography.labelMd, { color: colors.navyText }]}>
                Heart Rate (bpm)
              </Text>
              <TextInput
                value={heartRate}
                onChangeText={setHeartRate}
                placeholder="e.g. 72"
                placeholderTextColor={colors.subtleText}
                keyboardType="number-pad"
                style={[
                  typography.bodyMd,
                  styles.input,
                  {
                    color: colors.navyText,
                    backgroundColor: colors.surfaceTint,
                    borderColor: colors.border,
                    borderRadius: radii.sm,
                    paddingHorizontal: spacing.md,
                  },
                ]}
              />
            </View>

            <View style={{ gap: spacing.xs }}>
              <Text style={[typography.labelMd, { color: colors.navyText }]}>
                Blood Pressure (Systolic / Diastolic, mmHg)
              </Text>
              <View style={[styles.twoCol, { gap: spacing.sm }]}>
                <TextInput
                  value={systolic}
                  onChangeText={setSystolic}
                  placeholder="Systolic (118)"
                  placeholderTextColor={colors.subtleText}
                  keyboardType="number-pad"
                  style={[
                    typography.bodyMd,
                    styles.input,
                    styles.flexInput,
                    {
                      color: colors.navyText,
                      backgroundColor: colors.surfaceTint,
                      borderColor: colors.border,
                      borderRadius: radii.sm,
                      paddingHorizontal: spacing.md,
                    },
                  ]}
                />
                <TextInput
                  value={diastolic}
                  onChangeText={setDiastolic}
                  placeholder="Diastolic (76)"
                  placeholderTextColor={colors.subtleText}
                  keyboardType="number-pad"
                  style={[
                    typography.bodyMd,
                    styles.input,
                    styles.flexInput,
                    {
                      color: colors.navyText,
                      backgroundColor: colors.surfaceTint,
                      borderColor: colors.border,
                      borderRadius: radii.sm,
                      paddingHorizontal: spacing.md,
                    },
                  ]}
                />
              </View>
            </View>

            <View style={{ gap: spacing.xs }}>
              <Text style={[typography.labelMd, { color: colors.navyText }]}>
                Fasting Blood Glucose (mg/dL)
              </Text>
              <TextInput
                value={glucose}
                onChangeText={setGlucose}
                placeholder="e.g. 94"
                placeholderTextColor={colors.subtleText}
                keyboardType="decimal-pad"
                style={[
                  typography.bodyMd,
                  styles.input,
                  {
                    color: colors.navyText,
                    backgroundColor: colors.surfaceTint,
                    borderColor: colors.border,
                    borderRadius: radii.sm,
                    paddingHorizontal: spacing.md,
                  },
                ]}
              />
            </View>

            <View style={{ gap: spacing.xs }}>
              <Text style={[typography.labelMd, { color: colors.navyText }]}>
                Sleep (Hours & Minutes)
              </Text>
              <View style={[styles.twoCol, { gap: spacing.sm }]}>
                <TextInput
                  value={sleepHours}
                  onChangeText={setSleepHours}
                  placeholder="Hours (7)"
                  placeholderTextColor={colors.subtleText}
                  keyboardType="number-pad"
                  style={[
                    typography.bodyMd,
                    styles.input,
                    styles.flexInput,
                    {
                      color: colors.navyText,
                      backgroundColor: colors.surfaceTint,
                      borderColor: colors.border,
                      borderRadius: radii.sm,
                      paddingHorizontal: spacing.md,
                    },
                  ]}
                />
                <TextInput
                  value={sleepMinutes}
                  onChangeText={setSleepMinutes}
                  placeholder="Minutes (45)"
                  placeholderTextColor={colors.subtleText}
                  keyboardType="number-pad"
                  style={[
                    typography.bodyMd,
                    styles.input,
                    styles.flexInput,
                    {
                      color: colors.navyText,
                      backgroundColor: colors.surfaceTint,
                      borderColor: colors.border,
                      borderRadius: radii.sm,
                      paddingHorizontal: spacing.md,
                    },
                  ]}
                />
              </View>
            </View>

            {validationError ? (
              <Text style={[typography.bodySm, { color: colors.roseAccent }]}>
                {validationError}
              </Text>
            ) : null}

            <Pressable
              onPress={handleSave}
              disabled={isSubmitting}
              accessibilityRole="button"
              accessibilityLabel="Save Readings"
              style={({ pressed }) => [
                styles.saveBtn,
                {
                  backgroundColor: colors.primary,
                  borderRadius: radii.full,
                  marginTop: spacing.xs,
                  opacity: isSubmitting ? 0.65 : pressed ? 0.88 : 1,
                },
              ]}
            >
              <Text style={[typography.labelLg, { color: colors.onPrimary }]}>
                {isSubmitting ? 'Saving...' : 'Save Readings'}
              </Text>
            </Pressable>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
  },
  dismissArea: {
    flex: 1,
  },
  sheet: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    maxHeight: '88%',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  twoCol: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  input: {
    minHeight: 46,
    borderWidth: 1,
  },
  flexInput: {
    flex: 1,
  },
  saveBtn: {
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export const LogVitalsModal = memo(LogVitalsModalComponent);
export default LogVitalsModal;
