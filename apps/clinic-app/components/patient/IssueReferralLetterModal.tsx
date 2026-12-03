import React, { useState, useEffect, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import Modal from '../ui/Modal';
import ThemedText from '../ui/ThemedText';
import Input from '../ui/Input';
import Button from '../ui/Button';
import Chip, { type ChipTone } from '../ui/Chip';
import Icon, { type IconName } from '../ui/Icon';
import MarkdownEditor from '../ui/MarkdownEditor';
import { theme } from '@constants/theme';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { useStaff } from '../../context/StaffContext';
import {
  clinicService,
  type ClinicPatient,
  type ReferralLetterRecord,
} from '../../services/clinicService';
import { openDocument } from '../../services/documentOpener';
import { notify } from '../../utils/feedback';
import {
  getDocumentIssuanceOutcome,
  normalizeActiveQueueItemId,
} from '../../utils/visitDocumentDrafts';

export type ReferralUrgency = 'Routine' | 'Urgent' | 'Emergency';

export interface IssueReferralLetterModalProps {
  visible: boolean;
  onClose: () => void;
  patient: ClinicPatient | null;
  queueItemId?: string | null;
  consultationId?: string;
  allowDuplicateActive?: boolean;
  onSuccess?: (letter: ReferralLetterRecord) => void;
}

const URGENCY_OPTIONS: Array<{
  key: ReferralUrgency;
  label: string;
  tone: ChipTone;
  icon: IconName;
}> = [
  { key: 'Routine', label: 'Routine', tone: 'primary', icon: 'clock' },
  { key: 'Urgent', label: 'Urgent', tone: 'warning', icon: 'alert' },
  { key: 'Emergency', label: 'Emergency (STAT)', tone: 'danger', icon: 'emergency' },
];

export default function IssueReferralLetterModal({
  visible,
  onClose,
  patient,
  queueItemId,
  consultationId,
  allowDuplicateActive = false,
  onSuccess,
}: IssueReferralLetterModalProps) {
  const { isCompact } = useBreakpoint();
  const { current: currentStaff, currentName, staff: staffList } = useStaff();

  const doctors = useMemo(() => {
    return (staffList || []).filter((s) => s.role === 'Doctor' && s.status === 'Active');
  }, [staffList]);

  const defaultDoctor = useMemo(() => {
    if (currentStaff?.role === 'Doctor') return currentStaff;
    return doctors.length > 0 ? doctors[0] : null;
  }, [currentStaff, doctors]);

  const [doctorId, setDoctorId] = useState<string>('');
  const [doctorName, setDoctorName] = useState<string>('');
  const [receivingFacility, setReceivingFacility] = useState<string>('');
  const [referredDepartment, setReferredDepartment] = useState<string>('');
  const [referredToDoctor, setReferredToDoctor] = useState<string>('');
  const [urgency, setUrgency] = useState<ReferralUrgency>('Routine');
  const [provisionalDiagnosis, setProvisionalDiagnosis] = useState<string>('');
  const [reasonForReferral, setReasonForReferral] = useState<string>('');
  const [clinicalSummary, setClinicalSummary] = useState<string>('');
  const [currentMedications, setCurrentMedications] = useState<string>('');
  const [attachedDiagnostics, setAttachedDiagnostics] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (visible && defaultDoctor) {
      setDoctorId(defaultDoctor.id);
      const name = defaultDoctor.title
        ? `${defaultDoctor.title} ${defaultDoctor.firstName} ${defaultDoctor.lastName}`.trim()
        : `Dr. ${defaultDoctor.firstName} ${defaultDoctor.lastName}`.trim();
      setDoctorName(name);
    } else if (visible && !defaultDoctor && currentStaff) {
      setDoctorId(currentStaff.id);
      setDoctorName(currentName);
    }
    if (visible) {
      setReceivingFacility('');
      setReferredDepartment('');
      setReferredToDoctor('');
      setUrgency('Routine');
      setProvisionalDiagnosis('');
      setReasonForReferral('');
      setClinicalSummary('');
      setCurrentMedications('');
      setAttachedDiagnostics('');
    }
  }, [visible, defaultDoctor, currentStaff, currentName]);

  const handleSelectDoctor = (doc: typeof defaultDoctor) => {
    if (!doc) return;
    setDoctorId(doc.id);
    const name = doc.title
      ? `${doc.title} ${doc.firstName} ${doc.lastName}`.trim()
      : `Dr. ${doc.firstName} ${doc.lastName}`.trim();
    setDoctorName(name);
  };

  const handleSubmit = async () => {
    if (!patient) return;
    if (!receivingFacility.trim()) {
      notify.error('Receiving facility is required.');
      return;
    }
    if (!referredDepartment.trim()) {
      notify.error('Department or specialty is required.');
      return;
    }
    if (!reasonForReferral.trim()) {
      notify.error('Reason for referral is required.');
      return;
    }
    if (!provisionalDiagnosis.trim()) {
      notify.error('Provisional diagnosis is required.');
      return;
    }
    if (!clinicalSummary.trim()) {
      notify.error('Clinical summary is required.');
      return;
    }

    setSubmitting(true);
    try {
      let effectiveQueueItemId = normalizeActiveQueueItemId(queueItemId);

      if (!effectiveQueueItemId && !consultationId) {
        const [directVisit, visitErr] = await clinicService.ensureDirectVisit({
          patientId: patient.id,
          patientName: patient.fullName,
          doctorId: doctorId || undefined,
          doctorName: doctorName || undefined,
          visitType: 'AdministrativeDocument',
          initialStatus: 'Completed',
          allowDuplicateActive,
        });
        if (visitErr || !directVisit) {
          throw visitErr || new Error('Failed to materialize direct visit record.');
        }
        effectiveQueueItemId = directVisit.id;
      }

      const [letter, letterErr] = await clinicService.issueReferralLetter({
        patientId: patient.id,
        patientName: patient.fullName,
        consultationId: consultationId || undefined,
        queueItemId: effectiveQueueItemId || undefined,
        referringDoctorId: doctorId || currentStaff?.id || '',
        referringDoctorName: doctorName || currentName || 'Referring Physician',
        referredToDoctor: referredToDoctor.trim() || undefined,
        referredToFacility: receivingFacility.trim(),
        referredDepartment: referredDepartment.trim(),
        urgency,
        reasonForReferral: reasonForReferral.trim(),
        provisionalDiagnosis: provisionalDiagnosis.trim(),
        clinicalSummary: clinicalSummary.trim(),
        currentMedications: currentMedications.trim() || undefined,
        attachedDiagnostics: attachedDiagnostics.trim() || undefined,
      });

      if (letterErr || !letter) {
        throw letterErr || new Error('Failed to issue referral letter.');
      }

      const outcome = getDocumentIssuanceOutcome('referral-letter', letter, letter.referralNumber);
      if (outcome.toastKind === 'info') {
        notify.info(outcome.message);
      } else {
        notify.success(outcome.message);
      }
      onSuccess?.(letter);

      if (outcome.shouldOpenPdf) {
        const pdfUrl = clinicService.getReferralLetterPdfUrl(letter.id);
        openDocument(pdfUrl).catch(() => {});
      }

      onClose();
    } catch (e: any) {
      notify.error(e?.message || 'Could not issue referral letter.');
    } finally {
      setSubmitting(false);
    }
  };

  const rowStyle = isCompact ? styles.formRowStacked : styles.formRow;
  const fieldColStyle = isCompact ? styles.fieldFullWidth : styles.flex1;
  const urgencyIconColor =
    urgency === 'Emergency'
      ? theme.colors.emergency
      : urgency === 'Urgent'
        ? theme.colors.warning
        : theme.colors.primary;

  const footer = (
    <View style={styles.footerRow}>
      <Button
        title="Cancel"
        variant="ghost"
        onPress={onClose}
        disabled={submitting}
        testID="referral-cancel-btn"
      />
      <Button
        title="Issue Referral Letter"
        variant="primary"
        icon="send"
        onPress={handleSubmit}
        loading={submitting}
        testID="referral-submit-btn"
      />
    </View>
  );

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title="Issue Referral Letter"
      subtitle={patient ? patient.fullName : undefined}
      maxWidth={640}
      footer={footer}
      testID="issue-referral-letter-modal"
    >
      <View style={styles.formContent}>
        {/* Referring Physician section */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Icon name="stethoscope" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Referring Physician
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
          <Input
            label="Physician Name"
            required
            value={doctorName}
            onChangeText={setDoctorName}
            placeholder="Dr. Full Name"
          />
        </View>

        <View style={styles.sectionDivider} />

        {/* Destination Facility & Department */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Icon name="clinic" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Receiving Facility & Department
            </ThemedText>
          </View>
          <View style={rowStyle}>
            <View style={fieldColStyle}>
              <Input
                label="Receiving Facility"
                required
                value={receivingFacility}
                onChangeText={setReceivingFacility}
                placeholder="e.g. Philippine General Hospital"
                testID="referral-receiving-facility-input"
              />
            </View>
            <View style={fieldColStyle}>
              <Input
                label="Department / Specialty"
                required
                value={referredDepartment}
                onChangeText={setReferredDepartment}
                placeholder="e.g. Cardiology, Pulmonology"
                testID="referral-department-input"
              />
            </View>
          </View>
          <Input
            label="Attending Doctor / Specialist (Optional)"
            value={referredToDoctor}
            onChangeText={setReferredToDoctor}
            placeholder="e.g. Dr. Juan dela Cruz (Attending)"
          />
        </View>

        <View style={styles.sectionDivider} />

        {/* Urgency */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Icon name="alert" size={theme.sizes.iconSm} color={urgencyIconColor} />
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Clinical Urgency
            </ThemedText>
          </View>
          <View style={styles.chipsRow}>
            {URGENCY_OPTIONS.map((opt) => {
              const isSelected = urgency === opt.key;
              return (
                <Chip
                  key={opt.key}
                  label={opt.label}
                  icon={opt.icon}
                  selected={isSelected}
                  tone={opt.tone}
                  size="md"
                  role="radio"
                  accessibilityRole="radio"
                  onPress={() => setUrgency(opt.key)}
                  testID={`referral-urgency-${opt.key.toLowerCase()}`}
                />
              );
            })}
          </View>
        </View>

        <View style={styles.sectionDivider} />

        {/* Clinical Assessment & Reason */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Icon name="clipboardPen" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Clinical Evaluation & Reason
            </ThemedText>
          </View>
          <Input
            label="Provisional Diagnosis / Assessment"
            required
            value={provisionalDiagnosis}
            onChangeText={setProvisionalDiagnosis}
            placeholder="e.g. Acute Coronary Syndrome, Unstable Angina"
            multiline
            numberOfLines={2}
            testID="referral-diagnosis-input"
          />
          <Input
            label="Reason for Referral"
            required
            value={reasonForReferral}
            onChangeText={setReasonForReferral}
            placeholder="e.g. Higher-level cardiac care and urgent coronary angiogram"
            multiline
            numberOfLines={2}
            testID="referral-reason-input"
          />
          <MarkdownEditor
            compact
            minHeight={96}
            label="Clinical Summary / Findings"
            required
            value={clinicalSummary}
            onChangeText={setClinicalSummary}
            placeholder="Summary of presentation, physical exam, and initial interventions"
            testID="referral-summary-input"
          />
        </View>

        <View style={styles.sectionDivider} />

        {/* Additional Clinical Context */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Icon name="file" size={theme.sizes.iconSm} color={theme.colors.primary} />
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Additional Medical Context (Optional)
            </ThemedText>
          </View>
          <Input
            label="Current Medications & Dosages"
            value={currentMedications}
            onChangeText={setCurrentMedications}
            placeholder="e.g. Aspirin 80mg OD, Clopidogrel 75mg OD, Atorvastatin 40mg HS"
            multiline
            numberOfLines={2}
          />
          <Input
            label="Attached Diagnostics / Pertinent Lab Results"
            value={attachedDiagnostics}
            onChangeText={setAttachedDiagnostics}
            placeholder="e.g. 12-lead ECG: ST elevation in V1-V4; Trop-I: Positive (0.85 ng/mL)"
            multiline
            numberOfLines={2}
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
  fieldFullWidth: {
    width: '100%',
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
