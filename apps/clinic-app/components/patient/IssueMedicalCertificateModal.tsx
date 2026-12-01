import React, { useState, useEffect, useMemo } from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import { Modal, ThemedText, Input, Button, Chip, Icon, type IconName } from '@ui';
import MarkdownEditor from '../ui/MarkdownEditor';
import { theme } from '@constants/theme';
import { useStaff } from '../../context/StaffContext';
import {
  clinicService,
  type ClinicPatient,
  type MedicalCertificateRecord,
} from '../../services/clinicService';
import { openDocument } from '../../services/documentOpener';
import { notify } from '../../utils/feedback';
import { useSingleFlight } from '../../hooks/useSingleFlight';
import {
  getDocumentIssuanceOutcome,
  normalizeActiveQueueItemId,
} from '../../utils/visitDocumentDrafts';

export type FitnessStatus =
  | 'FitToWork'
  | 'UnfitToWork'
  | 'FitToSchool'
  | 'UnfitToSchool'
  | 'LightDuty';

export interface IssueMedicalCertificateModalProps {
  visible: boolean;
  onClose: () => void;
  patient: ClinicPatient | null;
  queueItemId?: string | null;
  allowDuplicateActive?: boolean;
  onSuccess?: (cert: MedicalCertificateRecord) => void;
}

const FITNESS_OPTIONS: Array<{ key: FitnessStatus; label: string; icon: IconName }> = [
  { key: 'FitToWork', label: 'Fit to Work', icon: 'briefcase' },
  { key: 'UnfitToWork', label: 'Unfit to Work', icon: 'alertCircle' },
  { key: 'FitToSchool', label: 'Fit to School', icon: 'graduation' },
  { key: 'UnfitToSchool', label: 'Unfit to School', icon: 'alert' },
  { key: 'LightDuty', label: 'Light Duty', icon: 'clock' },
];

export default function IssueMedicalCertificateModal({
  visible,
  onClose,
  patient,
  queueItemId,
  allowDuplicateActive = false,
  onSuccess,
}: IssueMedicalCertificateModalProps) {
  const { width } = useWindowDimensions();
  const isCompact = width < 600;
  const { current: currentStaff, currentName, staff: staffList } = useStaff();
  const submitFlight = useSingleFlight();

  const doctors = useMemo(() => {
    return (staffList || []).filter((s) => s.role === 'Doctor' && s.status === 'Active');
  }, [staffList]);

  const defaultDoctor = useMemo(() => {
    if (currentStaff?.role === 'Doctor') return currentStaff;
    return doctors.length > 0 ? doctors[0] : null;
  }, [currentStaff, doctors]);

  const [doctorId, setDoctorId] = useState<string>('');
  const [doctorName, setDoctorName] = useState<string>('');
  const [prcLicense, setPrcLicense] = useState<string>('');
  const [ptrNumber, setPtrNumber] = useState<string>('');
  const [diagnosis, setDiagnosis] = useState<string>('');
  const [clinicalFindings, setClinicalFindings] = useState<string>('');
  const [fitnessStatus, setFitnessStatus] = useState<FitnessStatus>('FitToWork');
  const [restDays, setRestDays] = useState<string>('');
  const [purpose, setPurpose] = useState<string>('General Medical Clearance');
  const [remarks, setRemarks] = useState<string>('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const clearFieldError = (key: string) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  useEffect(() => {
    if (visible && defaultDoctor) {
      setDoctorId(defaultDoctor.id);
      const name = defaultDoctor.title
        ? `${defaultDoctor.title} ${defaultDoctor.firstName} ${defaultDoctor.lastName}`.trim()
        : `Dr. ${defaultDoctor.firstName} ${defaultDoctor.lastName}`.trim();
      setDoctorName(name);
      setPrcLicense(defaultDoctor.prcLicenseNumber || '');
      setPtrNumber(defaultDoctor.ptrNumber || '');
    } else if (visible && !defaultDoctor && currentStaff) {
      setDoctorId(currentStaff.id);
      setDoctorName(currentName);
      setPrcLicense(currentStaff.prcLicenseNumber || '');
      setPtrNumber(currentStaff.ptrNumber || '');
    }
    if (visible) {
      setDiagnosis('');
      setClinicalFindings('');
      setFitnessStatus('FitToWork');
      setRestDays('');
      setPurpose('General Medical Clearance');
      setRemarks('');
      setFieldErrors({});
    }
  }, [visible, defaultDoctor, currentStaff, currentName]);

  const handleSelectDoctor = (doc: typeof defaultDoctor) => {
    if (!doc) return;
    setDoctorId(doc.id);
    const name = doc.title
      ? `${doc.title} ${doc.firstName} ${doc.lastName}`.trim()
      : `Dr. ${doc.firstName} ${doc.lastName}`.trim();
    setDoctorName(name);
    setPrcLicense(doc.prcLicenseNumber || '');
    setPtrNumber(doc.ptrNumber || '');
    clearFieldError('doctorName');
    clearFieldError('prcLicense');
  };

  const handleSubmit = async () => {
    await submitFlight.run(async () => {
      if (!patient) return;

      const errors: Record<string, string> = {};
      if (!doctorName.trim()) {
        errors.doctorName = 'Physician name is required.';
      }
      if (!prcLicense.trim()) {
        errors.prcLicense = 'PRC license number is required.';
      }
      if (!diagnosis.trim()) {
        errors.diagnosis = 'Diagnosis is required to issue a medical certificate.';
      }
      const trimmedRestDays = restDays.trim();
      let parsedRestDays: number | undefined;
      if (trimmedRestDays.length > 0) {
        if (!/^\d+$/.test(trimmedRestDays)) {
          errors.restDays = 'Enter a whole number of days (0 or greater).';
        } else {
          parsedRestDays = parseInt(trimmedRestDays, 10);
          if (parsedRestDays > 365) {
            errors.restDays = 'Recommended rest days cannot exceed 365.';
          }
        }
      }

      if (Object.keys(errors).length > 0) {
        setFieldErrors(errors);
        notify.error(Object.values(errors)[0]);
        return;
      }
      setFieldErrors({});

      try {
        let effectiveQueueItemId = normalizeActiveQueueItemId(queueItemId);

        if (!effectiveQueueItemId) {
          const [directVisit, visitErr] = await clinicService.ensureDirectVisit({
            patientId: patient.id,
            patientName: patient.fullName,
            doctorId: doctorId || undefined,
            doctorName: doctorName || undefined,
            visitType: 'RoutineCheckup',
            initialStatus: 'Completed',
            allowDuplicateActive,
          });
          if (visitErr || !directVisit) {
            throw visitErr || new Error('Could not create visit record for certificate.');
          }
          effectiveQueueItemId = directVisit.id;
        }

        const [cert, certErr] = await clinicService.issueMedicalCertificate({
          patientId: patient.id,
          patientName: patient.fullName,
          consultationId: undefined,
          queueItemId: effectiveQueueItemId || undefined,
          doctorId: doctorId || currentStaff?.id || '',
          doctorName: doctorName.trim() || currentName || 'Attending Physician',
          prcLicenseNumber: prcLicense.trim(),
          ptrNumber: ptrNumber.trim() || undefined,
          diagnosis: diagnosis.trim(),
          clinicalFindings: clinicalFindings.trim() || undefined,
          fitnessStatus,
          recommendedRestDays: parsedRestDays,
          purpose: purpose.trim() || undefined,
          remarks: remarks.trim() || undefined,
        });

        if (certErr || !cert) {
          throw certErr || new Error('Failed to issue medical certificate.');
        }

        const outcome = getDocumentIssuanceOutcome('medical-certificate', cert, cert.certificateNumber);
        if (outcome.toastKind === 'info') {
          notify.info(outcome.message);
        } else {
          notify.success(outcome.message);
        }
        onSuccess?.(cert);

        if (outcome.shouldOpenPdf) {
          const pdfUrl = clinicService.getMedicalCertificatePdfUrl(cert.id);
          openDocument(pdfUrl).catch(() => {});
        }

        onClose();
      } catch (e: any) {
        notify.error(e?.message || 'Could not issue certificate.');
      }
    });
  };

  const submitting = submitFlight.busy;
  const rowStyle = isCompact ? styles.formRowStacked : styles.formRow;

  const footer = (
    <View style={styles.footerRow}>
      <Button
        title="Cancel"
        variant="ghost"
        size="md"
        onPress={onClose}
        disabled={submitting}
        testID="med-cert-cancel-btn"
      />
      <Button
        title="Issue Certificate"
        variant="primary"
        size="md"
        icon="fileBadge"
        onPress={() => {
          void handleSubmit();
        }}
        loading={submitting}
        disabled={submitting}
        testID="med-cert-submit-btn"
      />
    </View>
  );

  return (
    <Modal
      visible={visible}
      onClose={submitting ? undefined : onClose}
      title="Issue Medical Certificate"
      subtitle={patient ? patient.fullName : undefined}
      maxWidth={620}
      backdropDismissible={!submitting}
      footer={footer}
      testID="issue-medical-certificate-modal"
    >
      <View style={styles.formContent}>
        {/* Physician section */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Icon name="stethoscope" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Attending Physician
            </ThemedText>
          </View>
          {doctors.length > 1 && (
            <View style={styles.chipsRow}>
              {doctors.map((d) => {
                const isSelected = d.id === doctorId;
                const dName = d.lastName ? `Dr. ${d.lastName}` : d.firstName;
                return (
                  <Chip
                    key={d.id}
                    label={dName}
                    icon="stethoscope"
                    selected={isSelected}
                    tone="primary"
                    size="md"
                    role="radio"
                    accessibilityRole="radio"
                    onPress={() => handleSelectDoctor(d)}
                  />
                );
              })}
            </View>
          )}

          <View style={rowStyle}>
            <View style={styles.flex1}>
              <Input
                label="Physician Name"
                required
                value={doctorName}
                onChangeText={(val) => {
                  setDoctorName(val);
                  clearFieldError('doctorName');
                }}
                placeholder="Dr. Full Name"
                error={fieldErrors.doctorName}
              />
            </View>
            <View style={styles.flex1}>
              <Input
                label="PRC License Number"
                required
                value={prcLicense}
                onChangeText={(val) => {
                  setPrcLicense(val);
                  clearFieldError('prcLicense');
                }}
                placeholder="e.g. 0123456"
                error={fieldErrors.prcLicense}
              />
            </View>
          </View>
          <Input
            label="PTR Number (Optional)"
            value={ptrNumber}
            onChangeText={setPtrNumber}
            placeholder="e.g. PTR-2026-001"
          />
        </View>

        <View style={styles.sectionDivider} />

        {/* Diagnosis & Findings */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Icon name="clipboardCheck" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Clinical Evaluation
            </ThemedText>
          </View>
          <Input
            label="Diagnosis / Medical Impression"
            required
            value={diagnosis}
            onChangeText={(val) => {
              setDiagnosis(val);
              clearFieldError('diagnosis');
            }}
            placeholder="e.g. Upper Respiratory Tract Infection"
            multiline
            numberOfLines={2}
            error={fieldErrors.diagnosis}
          />
          <MarkdownEditor
            compact
            minHeight={84}
            label="Clinical Findings"
            value={clinicalFindings}
            onChangeText={setClinicalFindings}
            placeholder="Relevant exam findings, vital signs, or observations"
          />
        </View>

        <View style={styles.sectionDivider} />

        {/* Fitness & Recommendations */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Icon name="fileBadge" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Fitness Status & Recommendations
            </ThemedText>
          </View>
          <View style={styles.chipsRow}>
            {FITNESS_OPTIONS.map((opt) => {
              const isSelected = fitnessStatus === opt.key;
              return (
                <Chip
                  key={opt.key}
                  label={opt.label}
                  icon={opt.icon}
                  selected={isSelected}
                  tone="primary"
                  size="md"
                  role="radio"
                  accessibilityRole="radio"
                  onPress={() => setFitnessStatus(opt.key)}
                />
              );
            })}
          </View>

          <View style={rowStyle}>
            <View style={styles.flex1}>
              <Input
                label="Recommended Rest Days"
                value={restDays}
                onChangeText={(val) => {
                  setRestDays(val.replace(/[^\d]/g, ''));
                  clearFieldError('restDays');
                }}
                placeholder="e.g. 3"
                keyboardType="numeric"
                error={fieldErrors.restDays}
              />
            </View>
            <View style={styles.flex1}>
              <Input
                label="Purpose of Certificate"
                value={purpose}
                onChangeText={setPurpose}
                placeholder="Employment, School, Legal, etc."
              />
            </View>
          </View>

          <MarkdownEditor
            testID="issue-medcert-remarks-editor"
            compact
            minHeight={76}
            label="Special Remarks / Restrictions"
            value={remarks}
            onChangeText={setRemarks}
            placeholder="e.g. Avoid heavy lifting for 7 days; follow up if symptoms persist"
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  formContent: {
    gap: theme.spacing.md,
  },
  section: {
    gap: theme.spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  sectionDivider: {
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.borderLight,
  },
  formRow: {
    flexDirection: 'row',
    gap: theme.spacing.md,
  },
  formRowStacked: {
    flexDirection: 'column',
    gap: theme.spacing.md,
  },
  flex1: {
    flex: 1,
    minWidth: 0,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.spacing.sm,
    width: '100%',
  },
});
