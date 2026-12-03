import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  Pressable,
  ActivityIndicator,
} from 'react-native';
import {
  Modal,
  ThemedText,
  Button,
  Chip,
  SegmentedControl,
  Input,
  Icon,
  Badge,
  EmptyState,
  SkeletonList,
  ValidatedDateInput,
  validateDateString,
  TimeInput,
} from '@ui';
import { notify, Alert } from '@utils/feedback';
import { theme } from '../../constants/theme';
import { useBreakpoint } from '../../utils/useBreakpoint';
import {
  clinicService,
  isVerificationConflictError,
  DoctorScheduleTemplateItem,
  DoctorBreakTimeItem,
  DoctorLeaveItem,
  StaffMember,
  PlatformVerificationStatus,
} from '../../services/clinicService';
import {
  PENDING_VERIFICATION_BUTTON_LABEL,
  PENDING_VERIFICATION_HELPER_NOTE,
} from '../../utils/directoryVerification';
import { DoctorChipAvatar, DOCTOR_AVATAR_CHIP_STYLE } from '../calendar/DoctorChipAvatar';

export interface DoctorRosterCalendarModalProps {
  visible: boolean;
  onClose: () => void;
  doctors: StaffMember[];
  initialDoctorId?: string;
  onAddStaff?: () => void;
  platformVerificationStatus?: PlatformVerificationStatus;
  onRefreshVerificationState?: () => Promise<void>;
}

export function resolveSelectedDoctorId(
  doctors: StaffMember[],
  currentSelectedId?: string,
  initialDoctorId?: string
): string {
  if (!doctors || doctors.length === 0) {
    return '';
  }
  if (currentSelectedId && doctors.some((d) => d.id === currentSelectedId)) {
    return currentSelectedId;
  }
  if (initialDoctorId && doctors.some((d) => d.id === initialDoctorId)) {
    return initialDoctorId;
  }
  return doctors[0].id;
}

export function resolveRosterEmptyStateProps(onAddStaff?: () => void) {
  return {
    icon: 'staff' as const,
    title: 'No physicians registered yet',
    description:
      'Add a doctor or clinical staff member to configure weekly shift templates, slot intervals, and blackout dates.',
    actionTitle: onAddStaff ? 'Add physician / staff' : undefined,
    onAction: onAddStaff,
  };
}

const DAYS_OF_WEEK = [
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
  { day: 0, label: 'Sun' },
];

const SLOT_INTERVALS = [15, 30, 60];

export interface LeaveTypeOption {
  value: string;
  label: string;
}

export const LEAVE_TYPE_OPTIONS: readonly LeaveTypeOption[] = [
  { value: 'Vacation', label: 'Vacation' },
  { value: 'SickLeave', label: 'Sick Leave' },
  { value: 'CME', label: 'CME' },
  { value: 'Emergency', label: 'Emergency' },
  { value: 'Holiday', label: 'Holiday' },
] as const;

const LEAVE_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  LEAVE_TYPE_OPTIONS.map((option) => [option.value, option.label])
);

export function formatLeaveTypeLabel(leaveType?: string | null): string {
  const trimmed = leaveType?.trim();
  if (!trimmed) {
    return 'Leave';
  }
  return LEAVE_TYPE_LABELS[trimmed] ?? trimmed;
}

const DAY_INDEX_TO_NAME: Record<number, string> = {
  0: 'Sunday',
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
};

const DAY_NAME_TO_INDEX: Record<string, number> = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

const getDayIndex = (day: string | number): number => {
  if (typeof day === 'number') return day;
  return DAY_NAME_TO_INDEX[day] ?? -1;
};

const getDayName = (day: number): string => {
  return DAY_INDEX_TO_NAME[day] ?? 'Monday';
};

export const DoctorRosterCalendarModal: React.FC<DoctorRosterCalendarModalProps> = ({
  visible,
  onClose,
  doctors,
  initialDoctorId,
  onAddStaff,
  platformVerificationStatus,
  onRefreshVerificationState,
}) => {
  const { isCompact } = useBreakpoint();
  const [activeTab, setActiveTab] = useState<'templates' | 'leaves'>('templates');
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>(() =>
    resolveSelectedDoctorId(doctors, '', initialDoctorId)
  );

  // Template Tab State
  const [selectedDay, setSelectedDay] = useState<number>(1); // Monday default
  const [templates, setTemplates] = useState<DoctorScheduleTemplateItem[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState<boolean>(false);
  const [savingTemplate, setSavingTemplate] = useState<boolean>(false);
  const [deletingTemplate, setDeletingTemplate] = useState<boolean>(false);

  const [startTime, setStartTime] = useState<string>('09:00');
  const [endTime, setEndTime] = useState<string>('17:00');
  const [isOvernight, setIsOvernight] = useState<boolean>(false);
  const [slotInterval, setSlotInterval] = useState<number>(30);
  const [isActiveDay, setIsActiveDay] = useState<boolean>(true);
  const [breaks, setBreaks] = useState<DoctorBreakTimeItem[]>([]);

  // Leaves Tab State
  const [leaves, setLeaves] = useState<DoctorLeaveItem[]>([]);
  const [loadingLeaves, setLoadingLeaves] = useState<boolean>(false);
  const [submittingLeave, setSubmittingLeave] = useState<boolean>(false);

  const [leaveStartDate, setLeaveStartDate] = useState<string>('');
  const [leaveEndDate, setLeaveEndDate] = useState<string>('');
  const [leaveType, setLeaveType] = useState<string>('Vacation');
  const [leaveReason, setLeaveReason] = useState<string>('');
  const [isPartialDay, setIsPartialDay] = useState<boolean>(false);
  const [partialStartTime, setPartialStartTime] = useState<string>('13:00');
  const [partialEndTime, setPartialEndTime] = useState<string>('17:00');

  const prevInitialDoctorIdRef = useRef(initialDoctorId);
  const prevVisibleRef = useRef(visible);
  const activeTemplateDocIdRef = useRef<string | null>(null);
  const activeLeaveDocIdRef = useRef<string | null>(null);
  const templatesCacheRef = useRef<Record<string, DoctorScheduleTemplateItem[]>>({});
  const leavesCacheRef = useRef<Record<string, DoctorLeaveItem[]>>({});

  useEffect(() => {
    if (!visible) {
      templatesCacheRef.current = {};
      leavesCacheRef.current = {};
      activeTemplateDocIdRef.current = null;
      activeLeaveDocIdRef.current = null;
      setLoadingTemplates(false);
      setLoadingLeaves(false);
    }
  }, [visible]);

  useEffect(() => {
    const visibleJustOpened = visible && !prevVisibleRef.current;
    const initialDoctorChanged = initialDoctorId !== prevInitialDoctorIdRef.current;

    prevVisibleRef.current = visible;
    prevInitialDoctorIdRef.current = initialDoctorId;

    if (visibleJustOpened || initialDoctorChanged) {
      const targetId = resolveSelectedDoctorId(doctors, '', initialDoctorId);
      if (targetId && targetId !== selectedDoctorId) {
        setSelectedDoctorId(targetId);
      }
      return;
    }

    const nextDoctorId = resolveSelectedDoctorId(doctors, selectedDoctorId, initialDoctorId);
    if (nextDoctorId !== selectedDoctorId) {
      setSelectedDoctorId(nextDoctorId);
    }
  }, [visible, initialDoctorId, doctors, selectedDoctorId]);

  const loadTemplates = useCallback(async (docId: string, options?: { force?: boolean }) => {
    if (!docId) return;
    const force = options?.force === true;
    const cached = templatesCacheRef.current[docId];
    if (!force && cached !== undefined) {
      activeTemplateDocIdRef.current = docId;
      setTemplates(cached);
      setLoadingTemplates(false);
      return;
    }

    activeTemplateDocIdRef.current = docId;
    if (!force) {
      setTemplates([]);
      setLoadingTemplates(true);
    }

    try {
      const [data, err] = await clinicService.getDoctorScheduleTemplates(docId);
      if (activeTemplateDocIdRef.current !== docId) return;
      if (err) {
        notify.error(err.message || 'Failed to load doctor templates.');
      } else {
        const nextTemplates = data || [];
        templatesCacheRef.current[docId] = nextTemplates;
        setTemplates(nextTemplates);
      }
    } catch (err: any) {
      if (activeTemplateDocIdRef.current !== docId) return;
      notify.error(err?.message || 'Failed to load doctor templates.');
    } finally {
      if (activeTemplateDocIdRef.current === docId) {
        setLoadingTemplates(false);
      }
    }
  }, []);

  const loadLeaves = useCallback(async (docId: string, options?: { force?: boolean }) => {
    if (!docId) return;
    const force = options?.force === true;
    const cached = leavesCacheRef.current[docId];
    if (!force && cached !== undefined) {
      activeLeaveDocIdRef.current = docId;
      setLeaves(cached);
      setLoadingLeaves(false);
      return;
    }

    activeLeaveDocIdRef.current = docId;
    if (!force) {
      setLeaves([]);
      setLoadingLeaves(true);
    }

    try {
      const [data, err] = await clinicService.getDoctorLeaves(docId);
      if (activeLeaveDocIdRef.current !== docId) return;
      if (err) {
        notify.error(err.message || 'Failed to load doctor leaves.');
      } else {
        const nextLeaves = data || [];
        leavesCacheRef.current[docId] = nextLeaves;
        setLeaves(nextLeaves);
      }
    } catch (err: any) {
      if (activeLeaveDocIdRef.current !== docId) return;
      notify.error(err?.message || 'Failed to load doctor leaves.');
    } finally {
      if (activeLeaveDocIdRef.current === docId) {
        setLoadingLeaves(false);
      }
    }
  }, []);

  useEffect(() => {
    if (visible && selectedDoctorId) {
      if (activeTab === 'templates') {
        loadTemplates(selectedDoctorId);
      } else {
        loadLeaves(selectedDoctorId);
      }
    }
  }, [visible, selectedDoctorId, activeTab, loadTemplates, loadLeaves]);

  // Sync form when day or templates change
  useEffect(() => {
    const existing = templates.find((t) => getDayIndex(t.dayOfWeek) === selectedDay);

    if (existing) {
      setStartTime(existing.startTime ? existing.startTime.substring(0, 5) : '09:00');
      setEndTime(existing.endTime ? existing.endTime.substring(0, 5) : '17:00');
      setIsOvernight(existing.isOvernightShift || false);
      setSlotInterval(existing.slotDurationMinutes || 30);
      setIsActiveDay(existing.isActive ?? true);
      setBreaks(
        (existing.breaks || []).map((b) => ({
          id: b.id,
          description: b.description,
          startTime: b.startTime ? b.startTime.substring(0, 5) : '12:00',
          endTime: b.endTime ? b.endTime.substring(0, 5) : '13:00',
        }))
      );
    } else {
      setStartTime('09:00');
      setEndTime('17:00');
      setIsOvernight(false);
      setSlotInterval(30);
      setIsActiveDay(true);
      setBreaks([]);
    }
  }, [selectedDay, templates]);

  const selectedDoctor = doctors.find((d) => d.id === selectedDoctorId);
  const isDoctorPending = Boolean(
    selectedDoctor?.isDirectoryOptIn &&
      (selectedDoctor.publicVerificationStatus === 'PendingVerification' ||
        selectedDoctor.publicVerificationStatus === 'AwaitingConfirmation')
  );
  const isFacilityPendingForDoctor = Boolean(
    !isDoctorPending &&
      selectedDoctor?.isDirectoryOptIn &&
      platformVerificationStatus === 'PendingReview'
  );
  const isPendingRosterSync = isDoctorPending || isFacilityPendingForDoctor;

  const handleSaveTemplate = async () => {
    if (!selectedDoctorId) {
      notify.error('Please select a doctor.');
      return;
    }

    const doctor = doctors.find((d) => d.id === selectedDoctorId);
    const doctorName = doctor ? `${doctor.firstName} ${doctor.lastName}`.trim() : undefined;

    try {
      setSavingTemplate(true);
      const [, err] = await clinicService.upsertDoctorScheduleTemplate(selectedDoctorId, {
        doctorName,
        dayOfWeek: getDayName(selectedDay),
        startTime: startTime.length === 5 ? `${startTime}:00` : startTime,
        endTime: endTime.length === 5 ? `${endTime}:00` : endTime,
        isOvernightShift: isOvernight,
        slotDurationMinutes: slotInterval,
        isActive: isActiveDay,
        breaks: breaks.map((b) => ({
          description: b.description,
          startTime: b.startTime.length === 5 ? `${b.startTime}:00` : b.startTime,
          endTime: b.endTime.length === 5 ? `${b.endTime}:00` : b.endTime,
        })),
        ...(isPendingRosterSync ? { skipPendingVerificationSync: true } : {}),
      });

      if (err) {
        notify.error(err.message || 'Failed to save schedule template.');
        return;
      }

      delete templatesCacheRef.current[selectedDoctorId];

      if (isPendingRosterSync) {
        const [, syncErr] = isDoctorPending
          ? await clinicService.updatePendingStaffVerification(selectedDoctorId)
          : await clinicService.updatePendingDirectoryVerification();

        if (syncErr) {
          if (isVerificationConflictError(syncErr)) {
            notify.error(
              syncErr.message ||
                'Verification submission is no longer pending review. Refreshing status.'
            );
            await Promise.all([
              loadTemplates(selectedDoctorId, { force: true }),
              onRefreshVerificationState?.(),
            ]);
            return;
          }
          notify.error(
            syncErr.message ||
              'Schedule saved locally, but pending verification update failed.'
          );
          await loadTemplates(selectedDoctorId, { force: true });
          return;
        }

        notify.success(
          isActiveDay
            ? `${getDayName(selectedDay)} schedule saved and pending verification submission updated.`
            : `${getDayName(selectedDay)} marked Off Duty and pending verification submission updated.`
        );
        await loadTemplates(selectedDoctorId, { force: true });
        return;
      }

      notify.success(
        isActiveDay
          ? `${getDayName(selectedDay)} schedule saved successfully.`
          : `${getDayName(selectedDay)} marked as Off Duty.`
      );
      await loadTemplates(selectedDoctorId, { force: true });
    } catch (err: any) {
      notify.error(err?.message || 'Failed to save schedule template.');
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = () => {
    const existing = templates.find((t) => getDayIndex(t.dayOfWeek) === selectedDay);
    if (!existing || !selectedDoctorId) return;

    const dayName = getDayName(selectedDay);
    const doctor = doctors.find((d) => d.id === selectedDoctorId);
    const doctorName = doctor ? `Dr. ${doctor.firstName} ${doctor.lastName}` : 'the doctor';

    Alert.alert(
      `Remove ${dayName} Schedule`,
      `Are you sure you want to remove the ${dayName} schedule for ${doctorName}? This will delete all shift hours and breaks for this day.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove Day',
          style: 'destructive',
          onPress: async () => {
            try {
              setDeletingTemplate(true);
              const [, err] = await clinicService.deleteDoctorScheduleTemplate(
                selectedDoctorId,
                existing.id,
                isPendingRosterSync ? { skipPendingVerificationSync: true } : undefined,
              );
              if (err) {
                notify.error(err.message || `Failed to remove ${dayName} schedule.`);
                return;
              }
              delete templatesCacheRef.current[selectedDoctorId];
              if (isPendingRosterSync) {
                const [, syncErr] = isDoctorPending
                  ? await clinicService.updatePendingStaffVerification(selectedDoctorId)
                  : await clinicService.updatePendingDirectoryVerification();

                if (syncErr) {
                  if (isVerificationConflictError(syncErr)) {
                    notify.error(
                      syncErr.message ||
                        'Verification submission is no longer pending review. Refreshing status.'
                    );
                    await Promise.all([
                      loadTemplates(selectedDoctorId, { force: true }),
                      onRefreshVerificationState?.(),
                    ]);
                    return;
                  }
                  notify.error(
                    syncErr.message ||
                      `${dayName} schedule removed locally, but pending verification update failed.`
                  );
                  await loadTemplates(selectedDoctorId, { force: true });
                  return;
                }
              }
              notify.success(
                isPendingRosterSync
                  ? `${dayName} schedule removed and pending verification submission updated.`
                  : `${dayName} schedule removed successfully.`
              );
              await loadTemplates(selectedDoctorId, { force: true });
              // Reset day form to clean defaults
              setStartTime('09:00');
              setEndTime('17:00');
              setIsOvernight(false);
              setSlotInterval(30);
              setIsActiveDay(true);
              setBreaks([]);
            } catch (err: any) {
              notify.error(err?.message || `Failed to remove ${dayName} schedule.`);
            } finally {
              setDeletingTemplate(false);
            }
          },
        },
      ]
    );
  };

  const handleAddBreak = () => {
    setBreaks((prev) => [
      ...prev,
      {
        description: 'Lunch Break',
        startTime: '12:00',
        endTime: '13:00',
      },
    ]);
  };

  const handleRemoveBreak = (index: number) => {
    setBreaks((prev) => prev.filter((_, i) => i !== index));
  };

  const handleUpdateBreak = (index: number, field: keyof DoctorBreakTimeItem, val: string) => {
    setBreaks((prev) =>
      prev.map((b, i) => (i === index ? { ...b, [field]: val } : b))
    );
  };

  const handleCreateLeave = async () => {
    if (!selectedDoctorId) {
      notify.error('Please select a doctor.');
      return;
    }
    if (!leaveStartDate || !leaveEndDate) {
      notify.error('Please enter both start date and end date (YYYY-MM-DD).');
      return;
    }

    const startCheck = validateDateString(leaveStartDate);
    if (!startCheck.isValid) {
      notify.error(startCheck.errorMessage || 'Invalid start date.');
      return;
    }
    const endCheck = validateDateString(leaveEndDate);
    if (!endCheck.isValid) {
      notify.error(endCheck.errorMessage || 'Invalid end date.');
      return;
    }
    if (leaveEndDate < leaveStartDate) {
      notify.error('End date cannot be earlier than start date.');
      return;
    }

    const doctor = doctors.find((d) => d.id === selectedDoctorId);
    const doctorName = doctor ? `${doctor.firstName} ${doctor.lastName}`.trim() : undefined;

    try {
      setSubmittingLeave(true);
      const [, err] = await clinicService.createDoctorLeave(selectedDoctorId, {
        doctorName,
        startDate: leaveStartDate,
        endDate: leaveEndDate,
        leaveType,
        reason: leaveReason,
        partialDayStartTime: isPartialDay ? (partialStartTime.length === 5 ? `${partialStartTime}:00` : partialStartTime) : undefined,
        partialDayEndTime: isPartialDay ? (partialEndTime.length === 5 ? `${partialEndTime}:00` : partialEndTime) : undefined,
      });

      if (err) {
        notify.error(err.message || 'Failed to record doctor leave.');
        return;
      }

      delete leavesCacheRef.current[selectedDoctorId];
      notify.success('Doctor leave recorded successfully.');
      setLeaveStartDate('');
      setLeaveEndDate('');
      setLeaveReason('');
      setIsPartialDay(false);
      await loadLeaves(selectedDoctorId, { force: true });
    } catch (err: any) {
      notify.error(err?.message || 'Failed to record doctor leave.');
    } finally {
      setSubmittingLeave(false);
    }
  };

  const handleDeleteLeave = async (leaveId: string) => {
    try {
      const [, err] = await clinicService.deleteDoctorLeave(selectedDoctorId, leaveId);
      if (err) {
        notify.error(err.message || 'Failed to delete leave.');
        return;
      }
      delete leavesCacheRef.current[selectedDoctorId];
      notify.success('Leave deleted successfully.');
      await loadLeaves(selectedDoctorId, { force: true });
    } catch (err: any) {
      notify.error(err?.message || 'Failed to delete leave.');
    }
  };

  const currentTemplate = templates.find((t) => getDayIndex(t.dayOfWeek) === selectedDay);

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title="Doctor Rostering & Schedules"
      subtitle="Configure weekly shift templates, intervals, and blackout dates"
      maxWidth={720}
    >
      <View style={styles.container}>
        {doctors.length === 0 ? (
          <EmptyState {...resolveRosterEmptyStateProps(onAddStaff)} />
        ) : (
          <>
            {/* Doctor Selector */}
            <View style={styles.doctorSelectorRow}>
              <ThemedText variant="captionBold" style={styles.sectionLabel}>
                Select Physician:
              </ThemedText>
              <View style={styles.doctorPills}>
                {doctors.map((doc) => {
                  const isSelected = doc.id === selectedDoctorId;
                  const doctorName = `Dr. ${doc.firstName} ${doc.lastName}`;
                  return (
                    <Chip
                      key={doc.id}
                      label={doctorName}
                      leftElement={
                        <DoctorChipAvatar
                          name={doctorName}
                          avatarUrl={doc.avatarUrl}
                          active={isSelected}
                        />
                      }
                      size="sm"
                      active={isSelected}
                      style={DOCTOR_AVATAR_CHIP_STYLE}
                      disabled={savingTemplate || deletingTemplate || submittingLeave}
                      accessibilityLabel={`Select ${doctorName}`}
                      onPress={() => setSelectedDoctorId(doc.id)}
                    />
                  );
                })}
              </View>
            </View>

            {/* Tab Toggle (Canonical Underline Tabs styling with direct Pressables for test compatibility) */}
            <View style={styles.tabBar} accessibilityRole="tablist">
              <Pressable
                style={({ hovered }: any) => [
                  styles.tabButton,
                  activeTab === 'templates' && styles.tabButtonActive,
                  hovered && activeTab !== 'templates' && styles.tabButtonHover,
                ]}
                onPress={() => setActiveTab('templates')}
                accessibilityRole="tab"
                accessibilityLabel="Weekly Templates"
                accessibilityState={{ selected: activeTab === 'templates' }}
                testID="roster-tab-templates"
              >
                <Icon
                  name="calendar"
                  size={theme.sizes.iconSm}
                  color={activeTab === 'templates' ? theme.colors.primary : theme.colors.textMuted}
                />
                <ThemedText
                  variant="smallBold"
                  style={[styles.tabButtonText, activeTab === 'templates' && styles.tabButtonTextActive]}
                >
                  Weekly Templates
                </ThemedText>
              </Pressable>
              <Pressable
                style={({ hovered }: any) => [
                  styles.tabButton,
                  activeTab === 'leaves' && styles.tabButtonActive,
                  hovered && activeTab !== 'leaves' && styles.tabButtonHover,
                ]}
                onPress={() => setActiveTab('leaves')}
                accessibilityRole="tab"
                accessibilityLabel="Leaves & Blackout Dates"
                accessibilityState={{ selected: activeTab === 'leaves' }}
                testID="roster-tab-leaves"
              >
                <Icon
                  name="clock"
                  size={theme.sizes.iconSm}
                  color={activeTab === 'leaves' ? theme.colors.primary : theme.colors.textMuted}
                />
                <ThemedText
                  variant="smallBold"
                  style={[styles.tabButtonText, activeTab === 'leaves' && styles.tabButtonTextActive]}
                >
                  Leaves & Blackout Dates
                </ThemedText>
              </Pressable>
            </View>

        {activeTab === 'templates' ? (
          <View style={styles.tabContent} testID="roster-templates-tab-content">
            <View
              style={loadingTemplates ? styles.tabContentDimmed : undefined}
              pointerEvents={loadingTemplates ? 'none' : 'auto'}
              testID="roster-templates-form"
            >
                {/* Day Selector */}
                <View style={styles.daySelector}>
                  {DAYS_OF_WEEK.map((d) => {
                    const isSelected = selectedDay === d.day;
                    const template = templates.find((t) => getDayIndex(t.dayOfWeek) === d.day);
                    const hasActiveTemplate = template?.isActive === true;
                    const isConfiguredOffDuty = template != null && template.isActive === false;

                    return (
                      <Pressable
                        key={d.day}
                        style={[
                          styles.dayPill,
                          isSelected && styles.dayPillSelected,
                          hasActiveTemplate && !isSelected && styles.dayPillActive,
                          isConfiguredOffDuty && !isSelected && styles.dayPillOffDuty,
                        ]}
                        onPress={() => setSelectedDay(d.day)}
                      >
                        <ThemedText
                          variant="captionBold"
                          style={[
                            styles.dayPillText,
                            isSelected && styles.dayPillTextSelected,
                            hasActiveTemplate && !isSelected && styles.dayPillTextActive,
                            isConfiguredOffDuty && !isSelected && styles.dayPillTextOffDuty,
                          ]}
                        >
                          {d.label}
                        </ThemedText>
                        {hasActiveTemplate && !isSelected ? (
                          <View style={styles.dayIndicatorWorking} />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>

                {/* Duty Status Segmented Toggle */}
                <View style={styles.statusSection}>
                  <ThemedText variant="captionBold" style={styles.fieldLabel}>
                    Duty Status for {getDayName(selectedDay)}
                  </ThemedText>
                  <SegmentedControl<'working' | 'off'>
                    fullWidth
                    size="md"
                    value={isActiveDay ? 'working' : 'off'}
                    onChange={(val) => setIsActiveDay(val === 'working')}
                    options={[
                      {
                        value: 'working',
                        label: 'Working (On Duty)',
                        icon: 'checkCircle',
                      },
                      {
                        value: 'off',
                        label: 'Off Duty (Not Working)',
                        icon: 'clock',
                      },
                    ]}
                  />
                </View>

                {!isActiveDay ? (
                  <View style={styles.offDutyNotice}>
                    <Icon name="info" size={theme.sizes.iconMd} color={theme.colors.textMuted} />
                    <View style={styles.offDutyNoticeContent}>
                      <ThemedText variant="bodyBold" color={theme.colors.text}>
                        Doctor is Off Duty on {getDayName(selectedDay)}s
                      </ThemedText>
                      <ThemedText variant="caption" color={theme.colors.textMuted}>
                        No consultation appointment slots will be scheduled on this day. You can save this day as inactive or remove the schedule completely.
                      </ThemedText>
                    </View>
                  </View>
                ) : null}

                {isActiveDay ? (
                  <>
                    {/* Shift Times */}
                    <View style={[styles.formRow, isCompact && styles.formRowCompact]}>
                      <View style={styles.flexFill}>
                        <TimeInput
                          label="Shift Start Time"
                          placeholder="09:00"
                          value={startTime}
                          onChangeText={setStartTime}
                        />
                      </View>
                      <View style={styles.flexFill}>
                        <TimeInput
                          label="Shift End Time"
                          placeholder="17:00"
                          value={endTime}
                          onChangeText={setEndTime}
                        />
                      </View>
                    </View>

                    {/* Overnight Shift & Interval Row */}
                    <View style={[styles.formRowSpaced, isCompact && styles.formRowCompact]}>
                      <View style={styles.flexFill}>
                        <ThemedText variant="captionBold" style={styles.fieldLabel}>
                          Overnight Shift (crosses midnight)
                        </ThemedText>
                        <SegmentedControl<'standard' | 'overnight'>
                          size="sm"
                          value={isOvernight ? 'overnight' : 'standard'}
                          onChange={(val) => setIsOvernight(val === 'overnight')}
                          options={[
                            { value: 'standard', label: 'No (Standard)' },
                            { value: 'overnight', label: 'Yes (Overnight)' },
                          ]}
                        />
                      </View>

                      <View style={styles.flexFill}>
                        <ThemedText variant="captionBold" style={styles.fieldLabel}>
                          Slot Interval
                        </ThemedText>
                        <SegmentedControl<string>
                          size="sm"
                          value={String(slotInterval)}
                          onChange={(val) => setSlotInterval(Number(val))}
                          options={SLOT_INTERVALS.map((mins) => ({
                            value: String(mins),
                            label: `${mins}m`,
                          }))}
                        />
                      </View>
                    </View>

                    {/* Break Times */}
                    <View style={styles.breaksSection}>
                      <View style={styles.breaksHeader}>
                        <ThemedText variant="bodyBold">Shift Breaks (Lunch, Rounds)</ThemedText>
                        <Button
                          title="Add Break"
                          variant="outline"
                          size="sm"
                          icon="plus"
                          onPress={handleAddBreak}
                        />
                      </View>

                      {breaks.map((brk, idx) => (
                        <View key={idx} style={styles.breakRow}>
                          <View style={styles.breakDescCol}>
                            <Input
                              placeholder="Description (e.g. Lunch)"
                              value={brk.description}
                              onChangeText={(v) => handleUpdateBreak(idx, 'description', v)}
                            />
                          </View>
                          <View style={styles.breakTimeCol}>
                            <TimeInput
                              placeholder="12:00"
                              value={brk.startTime}
                              onChangeText={(v) => handleUpdateBreak(idx, 'startTime', v)}
                            />
                          </View>
                          <View style={styles.breakTimeCol}>
                            <TimeInput
                              placeholder="13:00"
                              value={brk.endTime}
                              onChangeText={(v) => handleUpdateBreak(idx, 'endTime', v)}
                            />
                          </View>
                          <Button
                            size="xs"
                            variant="dangerGhost"
                            icon="trash"
                            iconOnly
                            accessibilityLabel="Remove break"
                            onPress={() => handleRemoveBreak(idx)}
                          />
                        </View>
                      ))}
                    </View>
                  </>
                ) : null}

                {isPendingRosterSync ? (
                  <View style={styles.pendingNoteRow} testID="roster-pending-helper-note">
                    <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.warningText} />
                    <ThemedText variant="caption" color={theme.colors.warningText}>
                      {PENDING_VERIFICATION_HELPER_NOTE}
                    </ThemedText>
                  </View>
                ) : null}

                <View style={[styles.submitRow, currentTemplate && styles.submitRowSpread]}>
                  {currentTemplate ? (
                    <Button
                      title={`Remove ${getDayName(selectedDay)} Schedule`}
                      variant="dangerOutline"
                      icon="trash"
                      loading={deletingTemplate}
                      disabled={loadingTemplates}
                      onPress={handleDeleteTemplate}
                    />
                  ) : null}
                  <Button
                    title={isPendingRosterSync ? PENDING_VERIFICATION_BUTTON_LABEL : 'Save Template'}
                    variant="primary"
                    loading={savingTemplate}
                    disabled={loadingTemplates}
                    onPress={handleSaveTemplate}
                  />
                </View>
            </View>

            {loadingTemplates ? (
              <View
                style={styles.loadingOverlay}
                testID="roster-templates-loading-overlay"
                accessibilityRole="progressbar"
                accessibilityLabel="Loading templates"
              >
                <View style={styles.loadingPill}>
                  <ActivityIndicator size="small" color={theme.colors.primary} />
                  <ThemedText variant="smallBold" style={styles.loadingText}>
                    Loading templates...
                  </ThemedText>
                </View>
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.tabContent} testID="roster-leaves-tab-content">
            {/* Record Leave Form */}
            <View style={styles.leaveFormCard}>
              <ThemedText variant="bodyBold" style={styles.leaveFormTitle}>
                Record Blackout Date / Leave
              </ThemedText>

              <View style={[styles.formRow, isCompact && styles.formRowCompact]}>
                <View style={styles.flexFill}>
                  <ValidatedDateInput
                    label="Start Date"
                    placeholder="YYYY-MM-DD"
                    value={leaveStartDate}
                    onChangeText={setLeaveStartDate}
                    boundaryMode="any"
                  />
                </View>
                <View style={styles.flexFill}>
                  <ValidatedDateInput
                    label="End Date"
                    placeholder="YYYY-MM-DD"
                    value={leaveEndDate}
                    onChangeText={setLeaveEndDate}
                    boundaryMode="any"
                  />
                </View>
              </View>

              <View style={styles.formRow}>
                <View style={styles.flexFill}>
                  <ThemedText variant="captionBold" style={styles.fieldLabel}>
                    Leave Type
                  </ThemedText>
                  <View style={styles.typePills}>
                    {LEAVE_TYPE_OPTIONS.map((option) => {
                      const isChosen = leaveType === option.value;
                      return (
                        <Pressable
                          key={option.value}
                          style={({ hovered, pressed }: any) => [
                            styles.typePill,
                            isChosen && styles.typePillSelected,
                            !isChosen && hovered && styles.typePillHover,
                            pressed && styles.pressed,
                          ]}
                          onPress={() => setLeaveType(option.value)}
                          accessibilityRole="button"
                          accessibilityLabel={`Leave type ${option.label}`}
                          accessibilityState={{ selected: isChosen }}
                          testID={`leave-type-chip-${option.value}`}
                        >
                          <ThemedText
                            variant="captionBold"
                            style={[styles.typePillText, isChosen && styles.typePillTextSelected]}
                          >
                            {option.label}
                          </ThemedText>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </View>

              <View style={[styles.formRow, isCompact && styles.formRowCompact]}>
                <View style={styles.flexFill}>
                  <ThemedText variant="captionBold" style={styles.fieldLabel}>
                    Duration
                  </ThemedText>
                  <SegmentedControl<'full' | 'partial'>
                    size="sm"
                    value={isPartialDay ? 'partial' : 'full'}
                    onChange={(val) => setIsPartialDay(val === 'partial')}
                    options={[
                      { value: 'full', label: 'Full Day' },
                      { value: 'partial', label: 'Partial Day' },
                    ]}
                  />
                </View>

                {isPartialDay ? (
                  <>
                    <View style={styles.flexFill}>
                      <TimeInput
                        label="From Time"
                        placeholder="13:00"
                        value={partialStartTime}
                        onChangeText={setPartialStartTime}
                      />
                    </View>
                    <View style={styles.flexFill}>
                      <TimeInput
                        label="To Time"
                        placeholder="17:00"
                        value={partialEndTime}
                        onChangeText={setPartialEndTime}
                      />
                    </View>
                  </>
                ) : null}
              </View>

              <Input
                label="Reason / Notes"
                placeholder="e.g. Attending Annual Pediatric Conference"
                value={leaveReason}
                onChangeText={setLeaveReason}
              />

              <View style={styles.leaveSubmitRow}>
                <Button
                  title="Submit Leave"
                  variant="primary"
                  loading={submittingLeave}
                  onPress={handleCreateLeave}
                />
              </View>
            </View>

            {/* Existing Leaves List */}
            <ThemedText variant="bodyBold" style={styles.existingLeavesTitle}>
              Scheduled Leaves & Closures
            </ThemedText>

            <View style={styles.leavesListContainer} testID="roster-leaves-list-container">
              {loadingLeaves ? (
                <View testID="roster-leaves-loading-skeleton">
                  <SkeletonList rows={2} rowHeight={58} />
                </View>
              ) : leaves.length === 0 ? (
                <ThemedText variant="small" style={styles.emptyLeavesText}>
                  No upcoming leaves scheduled.
                </ThemedText>
              ) : (
                leaves.map((l) => (
                  <View key={l.id} style={styles.leaveItemCard}>
                    <View style={styles.leaveItemInfo}>
                      <View style={styles.leaveItemHeader}>
                        <ThemedText variant="bodyBold">
                          {l.startDate} {l.startDate !== l.endDate ? `to ${l.endDate}` : ''}
                        </ThemedText>
                        <Badge variant="emergency" label={formatLeaveTypeLabel(l.leaveType)} size="sm" />
                      </View>
                      {l.partialDayStartTime ? (
                        <ThemedText variant="caption" style={styles.leaveTimeText}>
                          Time: {l.partialDayStartTime} - {l.partialDayEndTime}
                        </ThemedText>
                      ) : null}
                      {l.reason ? (
                        <ThemedText variant="small" style={styles.leaveReasonText}>
                          {l.reason}
                        </ThemedText>
                      ) : null}
                    </View>
                    <Pressable
                      style={({ hovered, pressed }: any) => [
                        styles.deleteLeaveBtn,
                        hovered && styles.deleteLeaveBtnHover,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="Delete leave"
                      onPress={() => handleDeleteLeave(l.id)}
                    >
                      <Icon name="trash" size={theme.sizes.iconSm} color={theme.colors.emergency} />
                    </Pressable>
                  </View>
                ))
              )}
            </View>
          </View>
        )}
          </>
        )}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    minWidth: 0,
  },
  doctorSelectorRow: {
    marginBottom: theme.spacing.md,
  },
  sectionLabel: {
    color: theme.colors.textSecondary,
    marginBottom: theme.spacing.xs,
  },
  doctorPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  tabBar: {
    flexDirection: 'row',
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    marginBottom: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  tabButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderBottomWidth: 2,
    borderBottomColor: theme.colors.transparent,
    marginBottom: -1,
  },
  tabButtonHover: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderTopLeftRadius: theme.radii.sm,
    borderTopRightRadius: theme.radii.sm,
  },
  tabButtonActive: {
    borderBottomColor: theme.colors.primary,
  },
  tabButtonText: {
    color: theme.colors.textMuted,
  },
  tabButtonTextActive: {
    color: theme.colors.primary,
  },
  tabContent: {
    paddingTop: theme.spacing.xs,
    minHeight: 400,
    position: 'relative',
  },
  tabContentDimmed: {
    opacity: 0.45,
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  loadingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.full,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    ...theme.shadows.md,
  },
  loadingText: {
    color: theme.colors.textSecondary,
  },
  leavesListContainer: {
    minHeight: 120,
  },
  daySelector: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  dayPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: theme.spacing.sm,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
  },
  dayPillActive: {
    borderColor: theme.colors.primaryBorder,
    backgroundColor: theme.colors.primarySubtle,
  },
  dayPillSelected: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primaryDark,
  },
  dayPillText: {
    color: theme.colors.text,
  },
  dayPillTextSelected: {
    color: theme.colors.onPrimary,
  },
  dayPillOffDuty: {
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceMuted,
    opacity: 0.65,
  },
  dayPillTextActive: {
    color: theme.colors.primaryDark,
  },
  dayPillTextOffDuty: {
    color: theme.colors.textMuted,
  },
  dayIndicatorWorking: {
    width: 6,
    height: 6,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.success,
    marginTop: 2,
  },
  statusSection: {
    marginBottom: theme.spacing.md,
  },
  offDutyNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surfaceMuted,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  offDutyNoticeContent: {
    flex: 1,
    gap: 2,
  },
  formRow: {
    flexDirection: 'row',
    gap: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  formRowSpaced: {
    flexDirection: 'row',
    gap: theme.spacing.xl,
    marginBottom: theme.spacing.md,
    alignItems: 'flex-start',
  },
  formRowCompact: {
    flexDirection: 'column',
    gap: theme.spacing.md,
  },
  flexFill: {
    flex: 1,
    minWidth: 0,
  },
  fieldLabel: {
    color: theme.colors.textSecondary,
    marginBottom: theme.spacing.xs,
  },
  breaksSection: {
    marginTop: theme.spacing.xs,
    marginBottom: theme.spacing.md,
  },
  breaksHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: theme.spacing.sm,
  },
  breakRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.xs,
  },
  breakDescCol: {
    flex: 2,
    minWidth: 0,
  },
  breakTimeCol: {
    flex: 1,
    minWidth: 0,
  },
  submitRow: {
    marginTop: theme.spacing.md,
    paddingTop: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  submitRowSpread: {
    justifyContent: 'space-between',
  },
  pendingNoteRow: {
    marginTop: theme.spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.xs,
  },
  leaveFormCard: {
    backgroundColor: theme.colors.surfaceMuted,
    padding: theme.spacing.md,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    marginBottom: theme.spacing.lg,
  },
  leaveFormTitle: {
    marginBottom: theme.spacing.sm,
  },
  typePills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  typePill: {
    minHeight: 28,
    paddingHorizontal: theme.spacing.sm + 2,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  typePillHover: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.primaryBorder,
  },
  typePillSelected: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.primary,
  },
  typePillText: {
    color: theme.colors.textSecondary,
    fontWeight: '500',
  },
  typePillTextSelected: {
    color: theme.colors.primaryDark,
    fontWeight: '600',
  },
  leaveSubmitRow: {
    marginTop: theme.spacing.md,
    alignItems: 'flex-end',
  },
  existingLeavesTitle: {
    marginBottom: theme.spacing.sm,
  },
  emptyLeavesText: {
    color: theme.colors.textMuted,
    fontStyle: 'italic',
  },
  leaveItemCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    marginBottom: theme.spacing.sm,
  },
  leaveItemInfo: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  leaveItemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  leaveTimeText: {
    color: theme.colors.textMuted,
  },
  leaveReasonText: {
    color: theme.colors.textSecondary,
  },
  deleteLeaveBtn: {
    padding: theme.spacing.xs,
    borderRadius: theme.radii.sm,
  },
  deleteLeaveBtnHover: {
    backgroundColor: theme.colors.emergencyBg,
  },
  pressed: {
    opacity: 0.75,
  },
});

export default DoctorRosterCalendarModal;
