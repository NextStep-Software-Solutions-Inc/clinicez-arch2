import React from 'react';
import { View, StyleSheet, Pressable, type StyleProp, type ViewStyle } from 'react-native';
import { ThemedText, Badge, Button, Card, Icon, ActionMenu, type ActionMenuItem } from '@ui';
import { theme } from '@constants/theme';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { formatBloodTypeLabel } from '../../constants/bloodTypes';
import { formatLongAge } from '../../utils/age';
import {
  isPatientCloudAccountLinked,
  type ClinicPatient,
  type StaffMember,
  type VisitType,
} from '../../services/clinicService';
import { computePatientLocation } from './patientLocation';
import { PatientAvatar } from './PatientAvatar';
import { isMergedTombstone, parsePotentialDuplicateMatches } from './patientLinkReviewHelpers';

export { computePatientLocation };

/**
 * Determines whether a patient is assigned to or was seen by the current staff member (Doctor or Nurse).
 */
export function isMyPatient(
  patient: ClinicPatient,
  currentStaff: StaffMember | null | undefined
): boolean {
  if (!currentStaff || !currentStaff.id) return false;
  const staffId = currentStaff.id;
  const isDoctor = currentStaff.role === 'Doctor';
  const isNurse = currentStaff.role === 'Nurse';

  if (isDoctor) {
    return (
      patient.customFields?.assigned_doctor_id === staffId ||
      patient.customFields?.doctor_id === staffId ||
      patient.customFields?.activeQueueDoctorId === staffId ||
      (patient as any).activeQueueDoctorId === staffId ||
      (patient as any).doctorId === staffId ||
      Boolean(patient.activeQueueTickets?.some((t) => t.doctorId === staffId))
    );
  }

  if (isNurse) {
    const nurseRooms = currentStaff.assignedRoomIds ?? (currentStaff.assignedRoomId ? [currentStaff.assignedRoomId] : []);
    const patientRoomId = (patient as any).roomId || (patient as any).activeQueueRoomId || patient.customFields?.room_id || patient.customFields?.assigned_room_id;
    const roomMatch = !!patientRoomId && nurseRooms.includes(patientRoomId);
    const ticketRoomMatch = Boolean(patient.activeQueueTickets?.some((t) => !!t.roomId && nurseRooms.includes(t.roomId)));

    return (
      patient.customFields?.nurse_id === staffId ||
      patient.customFields?.assigned_nurse_id === staffId ||
      patient.customFields?.vitals_recorded_by_nurse_id === staffId ||
      patient.customFields?.recorded_by_nurse_id === staffId ||
      roomMatch ||
      ticketRoomMatch
    );
  }

  return (
    patient.customFields?.assigned_doctor_id === staffId ||
    patient.customFields?.doctor_id === staffId ||
    patient.customFields?.nurse_id === staffId ||
    patient.customFields?.assigned_nurse_id === staffId ||
    patient.customFields?.staff_id === staffId ||
    patient.customFields?.activeQueueDoctorId === staffId ||
    (patient as any).activeQueueDoctorId === staffId ||
    (patient as any).doctorId === staffId ||
    Boolean(patient.activeQueueTickets?.some((t) => t.doctorId === staffId))
  );
}


export type PatientDirectoryViewMode = 'cards' | 'table';

/**
 * Shared icon mapping for primary patient actions so inline buttons (card & table)
 * and the overflow ActionMenu always stay visually aligned.
 */
export const PATIENT_ACTION_ICONS = {
  viewChart: 'fileHeart',
  scheduleVisit: 'calendar',
  queuePatient: 'ticketPlus',
  queuedPatient: 'ticketCheck',
} as const;

/**
 * Minimum viewport width required to render the 3 inline action buttons in table mode
 * alongside the 4 data columns without cramping text; narrower widths collapse actions
 * into the right-aligned overflow ActionMenu.
 */
export const TABLE_INLINE_ACTIONS_MIN_WIDTH = 1600;

export interface PatientDirectoryCardProps {
  patient: ClinicPatient;
  mode?: 'card' | 'table';
  /** When true in table mode, hides the 3 inline action buttons and shrinks the Actions column to the overflow ActionMenu so data columns have room to breathe. */
  compactActions?: boolean;
  /** When true in card mode, constrains width to a strict 2-column layout so odd last-row cards do not stretch 100%. */
  isDesktopGrid?: boolean;
  style?: StyleProp<ViewStyle>;
  checkingIn?: boolean;
  disableCheckIn?: boolean;
  onOpenChart?: (patient: ClinicPatient) => void;
  onEditDemographics?: (patient: ClinicPatient) => void;
  onOpenPhilHealth?: (patient: ClinicPatient) => void;
  onScheduleVisit?: (patient: ClinicPatient) => void;
  onBookAppointment?: (patient: ClinicPatient) => void;
  onAddToQueue?: (patient: ClinicPatient, visitType?: VisitType) => void;
  onQueuePatient?: (patient: ClinicPatient, visitType?: VisitType) => void;
  onSelectService?: (patient: ClinicPatient, visitType: VisitType) => void;
  onStartConsultation?: (patient: ClinicPatient) => void;
  onStartHealthScreening?: (patient: ClinicPatient) => void;
  /** @deprecated Use onStartHealthScreening */
  onStartProfiling?: (patient: ClinicPatient) => void;
  onRecordVitals?: (patient: ClinicPatient) => void;
  onPerformProcedure?: (patient: ClinicPatient) => void;
  onIssueClearance?: (patient: ClinicPatient) => void;
  onArchivePatient?: (patient: ClinicPatient) => void;
  onUnarchivePatient?: (patient: ClinicPatient) => void;
  onMergePatient?: (patient: ClinicPatient) => void;
  onUnlinkCloudAccount?: (patient: ClinicPatient) => void;
  onReviewPendingVerification?: (patient: ClinicPatient) => void;
  hasPhilHealthAccreditation?: boolean;
}

/**
 * Extracts up to 2 uppercase initials from a patient record for the identity avatar.
 */
export function getPatientInitials(
  patient: Pick<ClinicPatient, 'firstName' | 'lastName' | 'fullName'>
): string {
  const first = patient.firstName?.trim()?.[0] ?? '';
  const last = patient.lastName?.trim()?.[0] ?? '';
  if (first || last) {
    return `${last}${first}`.toUpperCase() || `${first}${last}`.toUpperCase();
  }
  const tokens = (patient.fullName ?? '')
    .replace(/,/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length >= 2) {
    return `${tokens[0][0]}${tokens[1][0]}`.toUpperCase();
  }
  if (tokens.length === 1 && tokens[0].length > 0) {
    return tokens[0].slice(0, 2).toUpperCase();
  }
  return 'PT';
}

/**
 * Determines whether the patient's allergy string contains a non-empty, known allergy.
 */
export function hasKnownAllergies(allergies?: string | null): boolean {
  if (!allergies) return false;
  const normalized = allergies.trim().toLowerCase();
  if (!normalized) return false;
  return !['none known', 'none', 'nkda', 'nka', 'nil'].includes(normalized);
}

/**
 * Determines whether the patient's allergy string indicates an anaphylactic / STAT urgency.
 */
export function hasStatAllergy(allergies?: string | null): boolean {
  if (!hasKnownAllergies(allergies)) return false;
  return /\b(stat|anaphylac\w*|life[- ]?threatening)\b/i.test(allergies ?? '');
}

/**
 * Formats the full chronological age (`yrs, mos, wks, days`) and core demographic line.
 */
export function formatPatientDemographicsLine(
  patient: Pick<ClinicPatient, 'dateOfBirth' | 'age' | 'sex' | 'civilStatus' | 'bloodType'>,
  referenceDate?: Date
): string {
  const ageDisplay = patient.dateOfBirth
    ? formatLongAge(patient.dateOfBirth, referenceDate)
    : patient.age !== undefined && patient.age !== null
    ? `${patient.age} yrs`
    : null;

  const bloodTypeDisplay = formatBloodTypeLabel(patient.bloodType);

  return [
    ageDisplay,
    patient.sex,
    patient.civilStatus,
    bloodTypeDisplay ? `Blood type ${bloodTypeDisplay}` : null,
  ]
    .filter(Boolean)
    .join(' • ');
}

/**
 * Builds the overflow ActionMenu items for a patient card or table row.
 */
export function buildPatientOverflowMenuItems(
  patient: ClinicPatient,
  handlers: {
    onEditDemographics?: (p: ClinicPatient) => void;
    onOpenPhilHealth?: (p: ClinicPatient) => void;
    onOpenChart?: (p: ClinicPatient) => void;
    onScheduleVisit?: (p: ClinicPatient) => void;
    onBookAppointment?: (p: ClinicPatient) => void;
    onSelectService?: (p: ClinicPatient, visitType: VisitType) => void;
    onQueuePatient?: (p: ClinicPatient, visitType?: VisitType) => void;
    onAddToQueue?: (p: ClinicPatient, visitType?: VisitType) => void;
    onStartConsultation?: (p: ClinicPatient) => void;
    onStartHealthScreening?: (p: ClinicPatient) => void;
    onStartProfiling?: (p: ClinicPatient) => void;
    onRecordVitals?: (p: ClinicPatient) => void;
    onPerformProcedure?: (p: ClinicPatient) => void;
    onIssueClearance?: (p: ClinicPatient) => void;
    onArchivePatient?: (p: ClinicPatient) => void;
    onUnarchivePatient?: (p: ClinicPatient) => void;
    onMergePatient?: (p: ClinicPatient) => void;
    onUnlinkCloudAccount?: (p: ClinicPatient) => void;
    onReviewPendingVerification?: (p: ClinicPatient) => void;
    hasPhilHealthAccreditation?: boolean;
    disableCheckIn?: boolean;
  }
): ActionMenuItem[] {
  const items: ActionMenuItem[] = [];
  if (patient.isArchived) {
    if (handlers.onOpenChart) {
      items.push({
        id: 'view-chart',
        label: 'View archived chart',
        icon: PATIENT_ACTION_ICONS.viewChart,
        onPress: () => handlers.onOpenChart!(patient),
      });
    }
    if (!isMergedTombstone(patient) && handlers.onUnarchivePatient) {
      items.push({
        id: 'restore-chart',
        label: 'Restore chart',
        icon: 'rotateCcw',
        onPress: () => handlers.onUnarchivePatient!(patient),
      });
    }
    return items;
  }

  if (patient.verificationStatus === 'PendingVerification' && handlers.onReviewPendingVerification) {
    items.push({
      id: 'review-pending-verification',
      label: 'Verify / resolve duplicate',
      icon: 'patientVerified',
      onPress: () => handlers.onReviewPendingVerification!(patient),
    });
  }
  if (handlers.onEditDemographics) {
    items.push({
      id: 'edit-demographics',
      label: 'Edit patient',
      icon: 'edit',
      onPress: () => handlers.onEditDemographics!(patient),
    });
  }
  if (handlers.onOpenPhilHealth) {
    items.push({
      id: 'philhealth-profile',
      label: 'Manage PhilHealth',
      icon: 'shieldCheck',
      onPress: () => handlers.onOpenPhilHealth!(patient),
    });
  }
  if (handlers.onOpenChart) {
    items.push({
      id: 'view-chart',
      label: 'View chart',
      icon: PATIENT_ACTION_ICONS.viewChart,
      dividerBefore: true,
      onPress: () => handlers.onOpenChart!(patient),
    });
  }
  const scheduleHandler = handlers.onScheduleVisit || handlers.onBookAppointment;
  if (scheduleHandler) {
    items.push({
      id: 'schedule-visit',
      label: 'Schedule visit',
      icon: PATIENT_ACTION_ICONS.scheduleVisit,
      onPress: () => scheduleHandler(patient),
    });
  }

  const hasDirectClinicalActions = Boolean(
    handlers.onStartConsultation ||
    handlers.onStartHealthScreening ||
    handlers.onStartProfiling ||
    handlers.onRecordVitals ||
    handlers.onPerformProcedure ||
    handlers.onIssueClearance
  );

  const directQueueHandler = handlers.onQueuePatient || handlers.onAddToQueue;
  if (hasDirectClinicalActions && directQueueHandler) {
    const isQueued = Boolean(patient.activeQueueTicket);
    const activeTicketCount = patient.activeQueueTickets?.length ?? (isQueued ? 1 : 0);
    const queueLabel = isQueued
      ? activeTicketCount > 1
        ? `Queued (${patient.activeQueueTicket} +${activeTicketCount - 1})`
        : `Queued (${patient.activeQueueTicket})`
      : 'Queue Patient';
    items.push({
      id: 'queue-patient',
      label: queueLabel,
      icon: isQueued ? PATIENT_ACTION_ICONS.queuedPatient : PATIENT_ACTION_ICONS.queuePatient,
      disabled: handlers.disableCheckIn,
      onPress: () => directQueueHandler(patient),
    });
  }

  if (hasDirectClinicalActions) {
    if (handlers.onStartConsultation) {
      items.push({
        id: 'service-consultation',
        label: 'Start consult',
        icon: 'stethoscope',
        dividerBefore: true,
        onPress: () => handlers.onStartConsultation!(patient),
      });
    }
    const healthScreeningHandler = handlers.onStartHealthScreening || handlers.onStartProfiling;
    if (healthScreeningHandler) {
      items.push({
        id: 'start-profiling',
        label: 'Start screening',
        icon: 'heartPulse',
        onPress: () => healthScreeningHandler(patient),
      });
    }
    if (handlers.onRecordVitals) {
      items.push({
        id: 'service-vitals',
        label: 'Record vitals',
        icon: 'activity',
        onPress: () => handlers.onRecordVitals!(patient),
      });
    }
    if (handlers.onPerformProcedure) {
      items.push({
        id: 'service-procedure',
        label: 'Start procedure',
        icon: 'syringe',
        onPress: () => handlers.onPerformProcedure!(patient),
      });
    }
    if (handlers.onIssueClearance) {
      items.push({
        id: 'service-administrative',
        label: 'Issue certificate',
        icon: 'file',
        onPress: () => handlers.onIssueClearance!(patient),
      });
    }
  } else {
    const queueHandler = handlers.onSelectService || handlers.onQueuePatient || handlers.onAddToQueue;
    if (queueHandler) {
      items.push({
        id: 'visit-routine-checkup',
        label: 'Routine Checkup',
        icon: 'stethoscope',
        dividerBefore: true,
        onPress: () => queueHandler(patient, 'RoutineCheckup'),
      });
      items.push({
        id: 'visit-acute-illness',
        label: 'Acute Illness Consultation',
        icon: 'thermometer',
        onPress: () => queueHandler(patient, 'AcuteIllnessConsultation'),
      });
      items.push({
        id: 'visit-chronic-followup',
        label: 'Chronic Disease Follow-Up',
        icon: 'calendarSync',
        onPress: () => queueHandler(patient, 'ChronicDiseaseFollowUp'),
      });
      items.push({
        id: 'visit-preventive-assessment',
        label: 'Preventive Health Assessment',
        icon: 'shieldPlus',
        onPress: () => queueHandler(patient, 'PreventiveHealthAssessment'),
      });
      items.push({
        id: 'visit-urgent-care',
        label: 'Urgent Care Visit',
        icon: 'emergency',
        onPress: () => queueHandler(patient, 'UrgentCareVisit'),
      });
    }
  }
  let addedLifecycleDivider = false;
  if (handlers.onMergePatient) {
    items.push({
      id: 'merge-duplicate-charts',
      label: 'Merge duplicates into chart',
      icon: 'users',
      dividerBefore: !addedLifecycleDivider,
      onPress: () => handlers.onMergePatient!(patient),
    });
    addedLifecycleDivider = true;
  }
  if (handlers.onUnlinkCloudAccount && isPatientCloudAccountLinked(patient)) {
    items.push({
      id: 'unlink-cloud-account',
      label: 'Unlink patient account',
      icon: 'unlink',
      destructive: true,
      dividerBefore: !addedLifecycleDivider,
      onPress: () => handlers.onUnlinkCloudAccount!(patient),
    });
    addedLifecycleDivider = true;
  }
  if (handlers.onArchivePatient) {
    items.push({
      id: 'archive-chart',
      label: 'Archive chart',
      icon: 'archive',
      dividerBefore: !addedLifecycleDivider,
      onPress: () => handlers.onArchivePatient!(patient),
    });
    addedLifecycleDivider = true;
  }
  return items;
}

export function PatientDirectoryTableHeader({
  compactActions = false,
}: {
  compactActions?: boolean;
} = {}) {
  return (
    <View style={styles.tableHeaderRow} accessibilityRole="header">
      <View style={styles.tableColIdentity}>
        <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.tableHeaderLabel}>
          PATIENT & CODE
        </ThemedText>
      </View>
      <View style={styles.tableColDemographics}>
        <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.tableHeaderLabel}>
          AGE & DEMOGRAPHICS
        </ThemedText>
      </View>
      <View style={styles.tableColContact}>
        <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.tableHeaderLabel}>
          CONTACT & COVERAGE
        </ThemedText>
      </View>
      <View style={styles.tableColAlerts}>
        <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.tableHeaderLabel}>
          CLINICAL ALERTS
        </ThemedText>
      </View>
      <View style={[styles.tableColActions, compactActions && styles.tableColActionsCompact]}>
        <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.tableHeaderLabelRight}>
          ACTIONS
        </ThemedText>
      </View>
    </View>
  );
}

function PatientDirectoryCard({
  patient,
  mode = 'card',
  compactActions = false,
  isDesktopGrid = false,
  style,
  checkingIn = false,
  disableCheckIn = false,
  onOpenChart,
  onEditDemographics,
  onOpenPhilHealth,
  onScheduleVisit,
  onBookAppointment,
  onAddToQueue,
  onQueuePatient,
  onSelectService,
  onStartConsultation,
  onStartHealthScreening,
  onStartProfiling,
  onRecordVitals,
  onPerformProcedure,
  onIssueClearance,
  onArchivePatient,
  onUnarchivePatient,
  onMergePatient,
  onUnlinkCloudAccount,
  onReviewPendingVerification,
  hasPhilHealthAccreditation,
}: PatientDirectoryCardProps) {
  const { isCompact } = useBreakpoint();
  const isArchived = Boolean(patient.isArchived);
  const isTombstoned = isMergedTombstone(patient);
  const pendingDupCount =
    !isArchived && patient.verificationStatus === 'PendingVerification'
      ? parsePotentialDuplicateMatches(patient.customFields).length
      : 0;
  const initials = getPatientInitials(patient);
  const demographics = formatPatientDemographicsLine(patient);
  const location = computePatientLocation(patient);
  const hasAllergies = hasKnownAllergies(patient.allergies);
  const isStatAllergy = hasStatAllergy(patient.allergies);
  const isQueued = Boolean(patient.activeQueueTicket);
  const activeTicketCount = patient.activeQueueTickets?.length ?? (isQueued ? 1 : 0);
  const isMultiTicket = activeTicketCount > 1;
  const queuedButtonLabel = isMultiTicket
    ? `Queued (${patient.activeQueueTicket} +${activeTicketCount - 1})`
    : `Queued (${patient.activeQueueTicket})`;
  const compactQueuedLabel = isMultiTicket
    ? `${patient.activeQueueTicket} +${activeTicketCount - 1}`
    : `${patient.activeQueueTicket}`;
  const chartBtnTitle = isCompact ? 'Chart' : 'View chart';
  const scheduleBtnTitle = isCompact ? 'Schedule' : 'Schedule visit';
  const queueBtnTitle = isQueued
    ? isCompact
      ? compactQueuedLabel
      : queuedButtonLabel
    : isCompact
    ? 'Queue'
    : 'Queue Patient';

  const handleScheduleVisit = onScheduleVisit || onBookAppointment;
  const handleQueuePatient = onQueuePatient || onAddToQueue;

  const menuItems = buildPatientOverflowMenuItems(patient, {
    onEditDemographics,
    onOpenPhilHealth,
    onOpenChart,
    onScheduleVisit: handleScheduleVisit,
    onBookAppointment: handleScheduleVisit,
    onQueuePatient: handleQueuePatient,
    onAddToQueue: handleQueuePatient,
    onStartConsultation,
    onStartHealthScreening,
    onStartProfiling,
    onRecordVitals,
    onPerformProcedure,
    onIssueClearance,
    hasPhilHealthAccreditation,
    onArchivePatient,
    onUnarchivePatient,
    onMergePatient,
    onUnlinkCloudAccount,
    onReviewPendingVerification,
    disableCheckIn,
    onSelectService: onSelectService || (handleQueuePatient ? (p, s) => handleQueuePatient(p, s) : undefined),
  });

  if (mode === 'table') {
    return (
      <View style={styles.tableRow} testID={`patient-table-row-${patient.id}`}>
        {/* Column 1: Identity & Code */}
        <View style={styles.tableColIdentity}>
          <View style={styles.identityRow}>
            <PatientAvatar
              avatarUrl={patient.avatarUrl}
              initials={initials}
              size={theme.sizes.controlSm}
              containerStyle={styles.avatarCircleSm}
              textVariant="captionBold"
              textColor={theme.colors.primaryDark}
            />
            <View style={styles.identityTextCol}>
              <Pressable
                onPress={() => onOpenChart?.(patient)}
                accessibilityRole="button"
                accessibilityLabel={`Open medical chart for ${patient.fullName}`}
              >
                <ThemedText variant="bodyBold" color={theme.colors.text} numberOfLines={1}>
                  {patient.fullName}
                </ThemedText>
              </Pressable>
              <View style={styles.inlineBadgesWrap}>
                <Badge label={patient.patientCode} variant="neutral" size="sm" />
                {patient.clinicEzId ? (
                  <Badge label={patient.clinicEzId} variant="primary" size="sm" icon="link" />
                ) : isPatientCloudAccountLinked(patient) ? (
                  <Badge label="Cloud Linked" variant="primary" size="sm" icon="link" />
                ) : null}
                {compactActions && isQueued ? (
                  <Badge
                    label={compactQueuedLabel}
                    variant="primary"
                    size="sm"
                    icon={PATIENT_ACTION_ICONS.queuedPatient}
                  />
                ) : null}
                {isArchived ? (
                  <Badge
                    label={isTombstoned ? 'Merged Duplicate' : 'Archived'}
                    variant="neutral"
                    size="sm"
                    icon="archive"
                  />
                ) : null}
                {!isArchived && patient.verificationStatus === 'PendingVerification' ? (
                  <Badge label="Pending" variant="warning" size="sm" icon="hourglass" />
                ) : null}
                {pendingDupCount > 0 ? (
                  <Badge
                    label={`${pendingDupCount} match${pendingDupCount === 1 ? '' : 'es'}`}
                    variant="warning"
                    size="sm"
                    icon="alertCircle"
                  />
                ) : null}
              </View>
            </View>
          </View>
        </View>

        {/* Column 2: Full Age & Demographics */}
        <View style={styles.tableColDemographics}>
          <ThemedText variant="small" color={theme.colors.textSecondary}>
            {demographics || '—'}
          </ThemedText>
          {patient.customFields?.student_id ? (
            <Badge
              label={`Student ${patient.customFields.student_id}${patient.customFields.program ? ` • ${patient.customFields.program}` : ''}`}
              variant="info"
              size="sm"
            />
          ) : patient.customFields?.employee_id ? (
            <Badge
              label={`Employee ${patient.customFields.employee_id}${patient.customFields.department ? ` • ${patient.customFields.department}` : ''}`}
              variant="success"
              size="sm"
            />
          ) : null}
        </View>

        {/* Column 3: Contact & Statutory IDs */}
        <View style={styles.tableColContact}>
          {patient.contactNumber || location ? (
            <View style={styles.contactStack}>
              {patient.contactNumber ? (
                <View style={styles.iconMetaItem}>
                  <Icon name="phone" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                  <ThemedText variant="small" color={theme.colors.textSecondary} numberOfLines={1}>
                    {patient.contactNumber}
                  </ThemedText>
                </View>
              ) : null}
              {location ? (
                <ThemedText variant="caption" color={theme.colors.textMuted} numberOfLines={1}>
                  {location}
                </ThemedText>
              ) : null}
            </View>
          ) : null}
          <View style={styles.inlineBadgesWrap}>
            {patient.philHealthNumber ? (
              <Pressable
                onPress={() => onOpenPhilHealth?.(patient)}
                accessibilityRole="button"
                accessibilityLabel={`Open PhilHealth profile for ${patient.fullName}`}
              >
                <Badge label={`PhilHealth ${patient.philHealthNumber}`} variant="primary" size="sm" icon="shieldCheck" />
              </Pressable>
            ) : null}
            {patient.seniorCitizenId ? (
              <Badge label={`Senior ${patient.seniorCitizenId}`} variant="warning" size="sm" />
            ) : null}
            {patient.pwdId ? <Badge label={`PWD ${patient.pwdId}`} variant="purple" size="sm" /> : null}
          </View>
        </View>

        {/* Column 4: Clinical Safety & Alerts */}
        <View style={styles.tableColAlerts}>
          {hasAllergies || patient.alerts ? (
            <View style={styles.tableAlertsStack}>
              {hasAllergies ? (
                <View style={[styles.compactAlertPill, styles.allergyStrip]}>
                  {isStatAllergy ? <Badge label="STAT" variant="emergency" size="sm" /> : null}
                  <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
                  <ThemedText
                    variant="captionBold"
                    color={theme.colors.emergencyText}
                    style={styles.tableAlertText}
                    numberOfLines={2}
                  >
                    Allergies: {patient.allergies}
                  </ThemedText>
                </View>
              ) : null}
              {patient.alerts ? (
                <View style={[styles.compactAlertPill, styles.alertStrip]}>
                  <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
                  <ThemedText
                    variant="captionBold"
                    color={theme.colors.warningText}
                    style={styles.tableAlertText}
                    numberOfLines={2}
                  >
                    {patient.alerts}
                  </ThemedText>
                </View>
              ) : null}
            </View>
          ) : (
            <ThemedText variant="caption" color={theme.colors.textLight}>
              No active alerts
            </ThemedText>
          )}
        </View>

        {/* Column 5: Actions */}
        <View style={[styles.tableColActions, compactActions && styles.tableColActionsCompact]}>
          {!compactActions ? (
            <>
              {onOpenChart ? (
                <Button
                  title="View chart"
                  variant="secondary"
                  size="sm"
                  icon={PATIENT_ACTION_ICONS.viewChart}
                  numberOfLines={1}
                  style={styles.tableActionBtn}
                  textStyle={styles.actionBtnText}
                  onPress={() => onOpenChart(patient)}
                />
              ) : null}
              {!isArchived && handleScheduleVisit ? (
                <Button
                  title="Schedule visit"
                  variant="secondary"
                  size="sm"
                  icon={PATIENT_ACTION_ICONS.scheduleVisit}
                  numberOfLines={1}
                  style={styles.tableActionBtn}
                  textStyle={styles.actionBtnText}
                  onPress={() => handleScheduleVisit(patient)}
                />
              ) : null}
              {!isArchived && handleQueuePatient ? (
                <Button
                  title={isQueued ? queuedButtonLabel : 'Queue Patient'}
                  variant={isQueued ? 'primarySubtle' : 'primary'}
                  size="sm"
                  icon={isQueued ? PATIENT_ACTION_ICONS.queuedPatient : PATIENT_ACTION_ICONS.queuePatient}
                  numberOfLines={1}
                  loading={checkingIn}
                  disabled={disableCheckIn}
                  style={styles.tableActionBtn}
                  textStyle={styles.actionBtnText}
                  onPress={() => handleQueuePatient(patient)}
                />
              ) : null}
              {isArchived && !isTombstoned && onUnarchivePatient ? (
                <Button
                  title="Restore"
                  variant="secondary"
                  size="sm"
                  icon="rotateCcw"
                  numberOfLines={1}
                  style={styles.tableActionBtn}
                  textStyle={styles.actionBtnText}
                  onPress={() => onUnarchivePatient(patient)}
                />
              ) : null}
              {!isArchived && patient.verificationStatus === 'PendingVerification' && onReviewPendingVerification ? (
                <Button
                  title={pendingDupCount > 0 ? 'Resolve Match' : 'Verify'}
                  variant="primary"
                  size="sm"
                  icon="patientVerified"
                  numberOfLines={1}
                  style={styles.tableActionBtn}
                  textStyle={styles.actionBtnText}
                  onPress={() => onReviewPendingVerification(patient)}
                />
              ) : null}
            </>
          ) : null}
          <ActionMenu
            triggerAriaLabel={`More actions for ${patient.fullName}`}
            items={menuItems}
          />
        </View>
      </View>
    );
  }

  return (
    <Card
      style={[
        styles.patientCard,
        isDesktopGrid ? styles.patientCardDesktopGrid : styles.patientCardFullWidth,
        style,
      ]}
    >
      <View style={styles.cardBody}>
        {/* Header Row: Avatar + Name/Code + Overflow ActionMenu (⋮) */}
        <View style={styles.cardHeaderRow}>
          <PatientAvatar
            avatarUrl={patient.avatarUrl}
            initials={initials}
            size={theme.sizes.controlMd}
            containerStyle={styles.avatarCircle}
            textVariant="smallBold"
            textColor={theme.colors.primaryDark}
          />

          <View style={styles.cardHeaderMain}>
            <View style={styles.cardTitleRow}>
              <Pressable
                onPress={() => onOpenChart?.(patient)}
                accessibilityRole="button"
                accessibilityLabel={`Open medical chart for ${patient.fullName}`}
                style={styles.patientNamePressable}
              >
                <ThemedText variant="h3" style={styles.patientName}>
                  {patient.fullName}
                </ThemedText>
              </Pressable>
              <Badge label={patient.patientCode} variant="neutral" />
              {patient.clinicEzId ? (
                <Badge label={patient.clinicEzId} variant="primary" icon="link" />
              ) : isPatientCloudAccountLinked(patient) ? (
                <Badge label="Cloud Linked" variant="primary" icon="link" />
              ) : null}
              {isArchived ? (
                <Badge
                  label={isTombstoned ? 'Merged Duplicate (Read-Only)' : 'Archived'}
                  variant="neutral"
                  icon="archive"
                />
              ) : null}
              {!isArchived && patient.verificationStatus === 'PendingVerification' && (
                <Badge label="Pending verification" variant="warning" icon="hourglass" />
              )}
              {pendingDupCount > 0 && (
                <Badge
                  label={`${pendingDupCount} duplicate match${pendingDupCount === 1 ? '' : 'es'}`}
                  variant="warning"
                  icon="alertCircle"
                />
              )}
            </View>

            {demographics ? (
              <ThemedText variant="body" color={theme.colors.textSecondary}>
                {demographics}
              </ThemedText>
            ) : null}
          </View>

          <ActionMenu
            triggerAriaLabel={`More actions for ${patient.fullName}`}
            items={menuItems}
          />
        </View>

        {/* Institutional Classification Badges */}
        {patient.customFields?.student_id ? (
          <Badge
            label={`Student ID ${patient.customFields.student_id}${patient.customFields.program ? ` • ${patient.customFields.program}` : ''}${patient.customFields.year_level ? ` (${patient.customFields.year_level})` : ''}`}
            variant="info"
            icon="graduation"
            style={styles.selfStart}
          />
        ) : patient.customFields?.employee_id ? (
          <Badge
            label={`Employee ID ${patient.customFields.employee_id}${patient.customFields.department ? ` • ${patient.customFields.department}` : ''}`}
            variant="success"
            icon="briefcase"
            style={styles.selfStart}
          />
        ) : null}

        {/* Contact & Location Metadata with Icons */}
        {patient.contactNumber || location ? (
          <View style={styles.contactMetaRow}>
            {patient.contactNumber ? (
              <View style={styles.iconMetaItem}>
                <Icon name="phone" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                <ThemedText variant="small" color={theme.colors.textMuted}>
                  {patient.contactNumber}
                </ThemedText>
              </View>
            ) : null}
            {location ? (
              <View style={styles.iconMetaItem}>
                <Icon name="mapPin" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                <ThemedText variant="small" color={theme.colors.textMuted} style={styles.locationText}>
                  {location}
                </ThemedText>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Statutory Coverage & ID Badges (PhilHealth badge is clickable to open PhilHealth Modal) */}
        {patient.philHealthNumber || patient.seniorCitizenId || patient.pwdId ? (
          <View style={styles.badgeRow}>
            {patient.philHealthNumber ? (
              <Pressable
                onPress={() => onOpenPhilHealth?.(patient)}
                accessibilityRole="button"
                accessibilityLabel={`Open PhilHealth profile for ${patient.fullName}`}
              >
                <Badge label={`PhilHealth ${patient.philHealthNumber}`} variant="primary" icon="shieldCheck" />
              </Pressable>
            ) : null}
            {patient.seniorCitizenId ? (
              <Badge label={`Senior ID ${patient.seniorCitizenId}`} variant="warning" />
            ) : null}
            {patient.pwdId ? <Badge label={`PWD ID ${patient.pwdId}`} variant="purple" /> : null}
          </View>
        ) : null}

        {/* Clinical Urgency & Safety Notice Strips */}
        {hasAllergies ? (
          <View style={[styles.noticeStrip, styles.allergyStrip]}>
            <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
            {isStatAllergy ? <Badge label="STAT" variant="emergency" size="sm" /> : null}
            <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.noticeText}>
              Allergies: {patient.allergies}
            </ThemedText>
          </View>
        ) : null}

        {patient.alerts ? (
          <View style={[styles.noticeStrip, styles.alertStrip]}>
            <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
            <ThemedText variant="small" color={theme.colors.warningText} style={styles.noticeText}>
              {patient.alerts}
            </ThemedText>
          </View>
        ) : null}
      </View>

      {/* Archive Notice Banner */}
      {isArchived ? (
        <View style={styles.noticeStrip}>
          <Icon name="archive" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
          <ThemedText variant="small" color={theme.colors.textSecondary} style={styles.noticeText}>
            {isTombstoned
              ? 'Merged duplicate tombstone — records transferred to surviving chart.'
              : `Archived: ${patient.archiveReason || 'Inactive chart'}`}
          </ThemedText>
        </View>
      ) : null}

      {/* Streamlined Action Footer: single line for action buttons, flex grow if 1 or 2 */}
      {onOpenChart || handleScheduleVisit || handleQueuePatient || (isArchived && onUnarchivePatient) || onReviewPendingVerification ? (
        <View style={styles.actionRow}>
          {onOpenChart ? (
            <Button
              title={chartBtnTitle}
              accessibilityLabel="View chart"
              variant="secondary"
              size="sm"
              icon={PATIENT_ACTION_ICONS.viewChart}
              numberOfLines={1}
              style={styles.actionBtn}
              textStyle={styles.actionBtnText}
              onPress={() => onOpenChart(patient)}
            />
          ) : null}
          {!isArchived && patient.verificationStatus === 'PendingVerification' && onReviewPendingVerification ? (
            <Button
              title={pendingDupCount > 0 ? 'Resolve Match' : 'Verify Chart'}
              accessibilityLabel="Verify pending patient chart"
              variant="primary"
              size="sm"
              icon="patientVerified"
              numberOfLines={1}
              style={styles.actionBtn}
              textStyle={styles.actionBtnText}
              onPress={() => onReviewPendingVerification(patient)}
            />
          ) : null}
          {!isArchived && handleScheduleVisit ? (
            <Button
              title={scheduleBtnTitle}
              accessibilityLabel="Schedule visit"
              variant="secondary"
              size="sm"
              icon={PATIENT_ACTION_ICONS.scheduleVisit}
              numberOfLines={1}
              style={styles.actionBtn}
              textStyle={styles.actionBtnText}
              onPress={() => handleScheduleVisit(patient)}
            />
          ) : null}
          {!isArchived && handleQueuePatient ? (
            <Button
              title={queueBtnTitle}
              accessibilityLabel={isQueued ? queuedButtonLabel : 'Queue Patient'}
              variant={isQueued ? 'primarySubtle' : 'primary'}
              size="sm"
              icon={isQueued ? PATIENT_ACTION_ICONS.queuedPatient : PATIENT_ACTION_ICONS.queuePatient}
              numberOfLines={1}
              loading={checkingIn}
              disabled={disableCheckIn}
              style={styles.actionBtn}
              textStyle={styles.actionBtnText}
              onPress={() => handleQueuePatient(patient)}
            />
          ) : null}
          {isArchived && !isTombstoned && onUnarchivePatient ? (
            <Button
              title="Restore Chart"
              accessibilityLabel="Restore archived patient chart"
              variant="secondary"
              size="sm"
              icon="rotateCcw"
              numberOfLines={1}
              style={styles.actionBtn}
              textStyle={styles.actionBtnText}
              onPress={() => onUnarchivePatient(patient)}
            />
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  patientCard: {
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
  },
  patientCardFullWidth: {
    width: '100%',
  },
  patientCardDesktopGrid: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'space-between',
  },
  cardBody: {
    gap: theme.spacing.sm,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
  },
  avatarCircle: {
    width: theme.sizes.controlMd,
    height: theme.sizes.controlMd,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primarySubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarCircleSm: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primarySubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  cardHeaderMain: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  patientNamePressable: {
    flexShrink: 1,
  },
  patientName: {
    flexShrink: 1,
  },
  contactMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: theme.spacing.md,
    rowGap: theme.spacing.xs,
  },
  iconMetaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 1,
    minWidth: 0,
  },
  locationText: {
    flexShrink: 1,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  selfStart: {
    alignSelf: 'flex-start',
  },
  noticeStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
  },
  noticeText: {
    flex: 1,
  },
  allergyStrip: {
    backgroundColor: theme.colors.emergencySubtle,
    borderColor: theme.colors.emergencyBorder,
  },
  alertStrip: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    gap: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    paddingTop: theme.spacing.md,
  },
  actionBtn: {
    flex: 1,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    paddingHorizontal: theme.spacing.xs,
    gap: theme.spacing.xs,
  },
  actionBtnText: {
    fontSize: theme.fontSizes.xs,
  },
  // Compact Workstation Table Styles
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surfaceMuted,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  tableHeaderLabel: {
    letterSpacing: 0.4,
  },
  tableHeaderLabelRight: {
    letterSpacing: 0.4,
    textAlign: 'right',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  tableColIdentity: {
    flexGrow: 2.6,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    overflow: 'hidden',
  },
  tableColDemographics: {
    flexGrow: 2.0,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    overflow: 'hidden',
    gap: theme.spacing.xs,
  },
  tableColContact: {
    flexGrow: 1.9,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    overflow: 'hidden',
    gap: theme.spacing.xs,
  },
  tableColAlerts: {
    flexGrow: 1.4,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    overflow: 'hidden',
  },
  tableColActions: {
    width: 396,
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 396,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.xs,
  },
  tableColActionsCompact: {
    width: 72,
    flexBasis: 72,
  },
  tableActionBtn: {
    flexShrink: 0,
    paddingHorizontal: theme.spacing.xs + 2,
    gap: theme.spacing.xs,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    minWidth: 0,
  },
  identityTextCol: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  inlineBadgesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  contactStack: {
    minWidth: 0,
    gap: 2,
  },
  tableAlertsStack: {
    alignItems: 'flex-start',
    gap: theme.spacing.xs,
  },
  compactAlertPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    gap: theme.spacing.xs,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.sm,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
  },
  tableAlertText: {
    flexShrink: 1,
  },
});

export default React.memo(PatientDirectoryCard);
