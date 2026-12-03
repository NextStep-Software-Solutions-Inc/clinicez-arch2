import React, {
  useState,
  useMemo,
  useCallback,
  useEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import { View, StyleSheet, Pressable, ScrollView, Platform } from 'react-native';
import Modal from '../ui/Modal';
import ThemedText from '../ui/ThemedText';
import Icon from '../ui/Icon';
import Button from '../ui/Button';
import Tabs, { type TabOption } from '../ui/Tabs';
import Input from '../ui/Input';
import SearchBar from '../ui/SearchBar';
import Chip from '../ui/Chip';
import Badge from '../ui/Badge';
import StaffAvatar from '../profile/StaffAvatar';
import { useStaff, formatStaffName } from '../../context/StaffContext';
import { useClinic } from '../../context/ClinicContext';
import { clinicService, type ClinicPatient } from '../../services/clinicService';
import {
  getActiveThemeState,
  subscribeActiveTheme,
  theme,
} from '../../constants/theme';
import { notify } from '../../utils/feedback';

export interface NewConversationModalProps {
  visible: boolean;
  onClose: () => void;
  onCreateConversation: (params: {
    scope: 'Direct' | 'StaffContext' | 'Facility';
    title?: string | null;
    participantStaffIds?: string[];
    participants?: Array<{
      participantType: string;
      participantId: string;
      displayName: string;
      role?: string;
    }>;
    patientId?: string;
    department?: string;
  }) => Promise<void>;
}

type ConversationTab = 'Direct' | 'StaffContext' | 'Facility';

const CONVERSATION_TYPE_TABS: ReadonlyArray<TabOption<ConversationTab>> = [
  { value: 'Direct', label: 'Direct Message', icon: 'message' },
  { value: 'StaffContext', label: 'Care Team', icon: 'users' },
  { value: 'Facility', label: 'Facility Channel', icon: 'clinic' },
];

function getActiveThemeSnapshot(): string {
  const s = getActiveThemeState();
  return `${s.brandColorHex}|${s.clinicBrandColorHex}|${s.userBrandColorHex ?? ''}|${s.scheme}`;
}

export default function NewConversationModal({
  visible,
  onClose,
  onCreateConversation,
}: NewConversationModalProps) {
  const themeSnapshot = useSyncExternalStore(
    subscribeActiveTheme,
    getActiveThemeSnapshot,
    getActiveThemeSnapshot,
  );
  const styles = useMemo(() => createStyles(), [themeSnapshot]);

  const { staff, current } = useStaff();
  const clinic = useClinic();
  const rooms = clinic?.rooms || [];
  const [activeTab, setActiveTab] = useState<ConversationTab>('Direct');

  // Dynamic Departments from Clinic Settings
  const availableDepartments = useMemo(() => {
    const configured = (rooms || [])
      .filter((r) => r.isActive && r.name && r.name.trim().length > 0)
      .map((r) => r.name.trim());
    if (configured.length > 0) {
      return Array.from(new Set(configured));
    }
    return [
      'Emergency & Triage',
      'Nursing Station',
      'Consultation',
      'Pediatrics',
      'Internal Medicine',
      'Laboratory',
      'Pharmacy',
      'General Clinic',
    ];
  }, [rooms]);

  // Form State
  const [title, setTitle] = useState('');
  const [selectedStaffId, setSelectedStaffId] = useState<string | null>(null);
  const [staffSearchQuery, setStaffSearchQuery] = useState('');
  const [selectedDepartment, setSelectedDepartment] = useState('');

  // Patient Autocomplete State
  const [patientSearch, setPatientSearch] = useState('');
  const [patientResults, setPatientResults] = useState<ClinicPatient[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<ClinicPatient | null>(null);
  const [isSearchingPatients, setIsSearchingPatients] = useState(false);
  const patientSearchReqIdRef = useRef(0);

  const [validationError, setValidationError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Initialize department
  useEffect(() => {
    if (availableDepartments.length > 0 && !selectedDepartment) {
      setSelectedDepartment(availableDepartments[0]);
    }
  }, [availableDepartments, selectedDepartment]);

  // Invalidate any in-flight patient search on unmount
  useEffect(() => {
    return () => {
      patientSearchReqIdRef.current += 1;
    };
  }, []);

  // Debounced Patient Autocomplete Search (race-safe via monotonic request ID)
  useEffect(() => {
    if (activeTab !== 'StaffContext') {
      patientSearchReqIdRef.current += 1;
      setIsSearchingPatients(false);
      return;
    }
    const term = patientSearch.trim();
    if (term.length < 2) {
      patientSearchReqIdRef.current += 1;
      setPatientResults([]);
      setIsSearchingPatients(false);
      return;
    }
    const reqId = ++patientSearchReqIdRef.current;
    const timer = setTimeout(async () => {
      if (reqId !== patientSearchReqIdRef.current) return;
      setIsSearchingPatients(true);
      try {
        const [data, err] = await clinicService.getPatients(term);
        if (reqId !== patientSearchReqIdRef.current) return;
        if (err) {
          setPatientResults([]);
        } else {
          setPatientResults((data || []).slice(0, 6));
        }
      } catch {
        if (reqId !== patientSearchReqIdRef.current) return;
        setPatientResults([]);
      } finally {
        if (reqId === patientSearchReqIdRef.current) {
          setIsSearchingPatients(false);
        }
      }
    }, 250);

    return () => {
      clearTimeout(timer);
    };
  }, [patientSearch, activeTab]);

  // Filter staff: exclude current user, apply search
  const availableStaff = useMemo(() => {
    return staff.filter((s) => {
      if (current?.id && s.id === current.id) return false;
      if (!staffSearchQuery.trim()) return true;
      const q = staffSearchQuery.toLowerCase();
      const name = formatStaffName(s).toLowerCase();
      const role = (s.role || '').toLowerCase();
      return name.includes(q) || role.includes(q);
    });
  }, [staff, current?.id, staffSearchQuery]);

  const handleReset = useCallback(() => {
    patientSearchReqIdRef.current += 1;
    setActiveTab('Direct');
    setTitle('');
    setSelectedStaffId(null);
    setStaffSearchQuery('');
    setPatientSearch('');
    setPatientResults([]);
    setSelectedPatient(null);
    setIsSearchingPatients(false);
    setSelectedDepartment(availableDepartments[0] || 'General Clinic');
    setValidationError(null);
    setIsSubmitting(false);
  }, [availableDepartments]);

  // Ensure modal resets cleanly back to Direct tab whenever closed externally
  useEffect(() => {
    if (!visible) {
      handleReset();
    }
  }, [visible, handleReset]);

  const handleClose = useCallback(() => {
    handleReset();
    onClose();
  }, [handleReset, onClose]);

  const handleTabChange = (tab: ConversationTab) => {
    setActiveTab(tab);
    setValidationError(null);
    if (tab === 'Facility') {
      const dept = selectedDepartment || availableDepartments[0] || 'General Clinic';
      setTitle(`${dept} Channel`);
    } else if (tab === 'Direct') {
      setTitle('');
    } else if (tab === 'StaffContext') {
      if (selectedPatient) {
        setTitle(`Care Team: ${selectedPatient.fullName}`);
      } else {
        setTitle('');
      }
    }
  };

  const handleSelectStaff = (staffMemberId: string) => {
    setSelectedStaffId(staffMemberId);
    setValidationError(null);
  };

  const handleSelectDepartment = (dept: string) => {
    setSelectedDepartment(dept);
    setTitle(`${dept} Channel`);
  };

  const handleSelectPatient = (patient: ClinicPatient) => {
    patientSearchReqIdRef.current += 1;
    setSelectedPatient(patient);
    setPatientSearch('');
    setPatientResults([]);
    setIsSearchingPatients(false);
    setValidationError(null);
    setTitle(`Care Team: ${patient.fullName}`);
  };

  const handleClearPatient = () => {
    patientSearchReqIdRef.current += 1;
    setSelectedPatient(null);
    setPatientSearch('');
    setPatientResults([]);
    setIsSearchingPatients(false);
    if (activeTab === 'StaffContext') {
      setTitle('');
    }
  };

  const handleSubmit = async () => {
    // 1. Title validation (optional for Direct messages)
    if (activeTab !== 'Direct' && (!title || !title.trim())) {
      setValidationError('Conversation title cannot be empty.');
      return;
    }

    // 2. Direct message validation
    if (activeTab === 'Direct') {
      if (!selectedStaffId) {
        setValidationError('Please select at least one staff member.');
        return;
      }
    }

    // 3. Care team validation
    if (activeTab === 'StaffContext') {
      if (!selectedPatient) {
        setValidationError('Please select a patient from the autocomplete list.');
        return;
      }
    }

    setValidationError(null);
    setIsSubmitting(true);
    try {
      const found = selectedStaffId ? staff.find((s) => s.id === selectedStaffId) : null;
      const recipientName = found ? formatStaffName(found) : '';
      const creatorName = current ? formatStaffName(current) : '';

      const directParticipants =
        activeTab === 'Direct' && selectedStaffId
          ? [
              ...(current?.id
                ? [
                    {
                      participantType: 'Staff',
                      participantId: current.id,
                      displayName: creatorName,
                      role: 'Owner',
                    },
                  ]
                : []),
              {
                participantType: 'Staff',
                participantId: selectedStaffId,
                displayName: recipientName,
                role: 'Member',
              },
            ]
          : undefined;

      await onCreateConversation({
        scope: activeTab,
        title: title.trim() ? title.trim() : null,
        participantStaffIds: selectedStaffId ? [selectedStaffId] : undefined,
        participants: directParticipants,
        patientId: selectedPatient?.id,
        department: activeTab === 'Facility' ? selectedDepartment : undefined,
      });
      handleClose();
    } catch (err: any) {
      const errMsg = err?.message || 'Failed to create conversation.';
      setValidationError(errMsg);
      notify.error(errMsg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const titleInputSection = (
    <View style={styles.formGroup}>
      <Input
        label={`Conversation Title${activeTab === 'Direct' ? ' (Optional)' : ''}`}
        value={title}
        onChangeText={(text) => {
          setTitle(text);
          setValidationError(null);
        }}
        placeholder={
          activeTab === 'Direct'
            ? 'Conversation title (optional for direct chats)'
            : activeTab === 'StaffContext'
              ? 'Select patient below to auto-populate'
              : 'Enter channel title or select department below'
        }
      />
    </View>
  );

  return (
    <Modal
      visible={visible}
      onClose={handleClose}
      title="Start New Conversation"
      subtitle="Connect with clinic colleagues, care teams, or facility channels."
      maxWidth={580}
      footer={
        <View style={styles.footerRow}>
          <Button
            title="Cancel"
            variant="outline"
            onPress={handleClose}
            disabled={isSubmitting}
            style={styles.footerBtn}
          />
          <Button
            title={isSubmitting ? 'Creating...' : 'Start Conversation'}
            variant="primary"
            onPress={handleSubmit}
            loading={isSubmitting}
            disabled={isSubmitting}
            style={styles.footerBtn}
          />
        </View>
      }
    >
      <View style={styles.modalBody}>
        {/* Canonical Segmented Conversation Type Tabs */}
        <Tabs
          options={CONVERSATION_TYPE_TABS}
          value={activeTab}
          onChange={handleTabChange}
          variant="segmented"
          fullWidth
          accessibilityLabel="Conversation type"
        />

        {/* Validation Error Banner */}
        {validationError ? (
          <View style={styles.errorBanner}>
            <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
            <ThemedText variant="smallBold" color={theme.colors.emergency}>
              {validationError}
            </ThemedText>
          </View>
        ) : null}

        {/* Tab 1: Direct Message — Select Colleague FIRST, then optional Conversation Title */}
        {activeTab === 'Direct' && (
          <>
            <View style={styles.formGroup}>
              <View style={styles.sectionLabelRow}>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Select Colleague
                </ThemedText>
                <Badge
                  label={`${availableStaff.length} available`}
                  variant="primary"
                  size="xs"
                />
              </View>

              <SearchBar
                size="sm"
                value={staffSearchQuery}
                onChangeText={setStaffSearchQuery}
                placeholder="Search staff by name or role..."
                accessibilityLabel="Search staff by name or role"
              />

              <ScrollView style={styles.staffList} nestedScrollEnabled>
                {availableStaff.length === 0 ? (
                  <View style={styles.emptyStaff}>
                    <ThemedText variant="small" color={theme.colors.textMuted}>
                      No staff colleagues found.
                    </ThemedText>
                  </View>
                ) : (
                  availableStaff.map((s) => {
                    const isSelected = selectedStaffId === s.id;
                    const staffFullName = formatStaffName(s);
                    const avatarDisplayName =
                      [s.firstName, s.lastName].filter(Boolean).join(' ') || staffFullName;
                    return (
                      <Pressable
                        key={s.id}
                        onPress={() => handleSelectStaff(s.id)}
                        style={[
                          styles.staffCard,
                          isSelected && styles.staffCardSelected,
                        ]}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        accessibilityLabel={`Select ${staffFullName}, ${s.role}`}
                      >
                        <StaffAvatar
                          name={avatarDisplayName}
                          avatarUrl={s.avatarUrl}
                          size={32}
                          tone="subtle"
                        />
                        <View style={styles.staffInfo}>
                          <ThemedText variant="bodyBold" color={theme.colors.text} numberOfLines={1}>
                            {staffFullName}
                          </ThemedText>
                          {s.role ? (
                            <Badge label={s.role} size="xs" variant="neutral" />
                          ) : null}
                        </View>
                        {isSelected ? (
                          <View style={styles.selectedCheck}>
                            <Icon name="check" size={theme.sizes.iconSm} color={theme.colors.primary} />
                          </View>
                        ) : null}
                      </Pressable>
                    );
                  })
                )}
              </ScrollView>
            </View>

            {titleInputSection}
          </>
        )}

        {/* Tab 2: Care Team with Patient Autocomplete */}
        {activeTab === 'StaffContext' && (
          <>
            {titleInputSection}

            <View style={styles.formGroup}>
              <ThemedText variant="smallBold" color={theme.colors.text}>
                Patient Context &amp; Encounter
              </ThemedText>

              {selectedPatient ? (
                <View style={styles.selectedPatientCard}>
                  <View style={styles.patientAvatar}>
                    <Icon name="patient" size={theme.sizes.iconSm} color={theme.colors.primary} />
                  </View>
                  <View style={styles.selectedPatientInfo}>
                    <ThemedText variant="bodyBold" color={theme.colors.text}>
                      {selectedPatient.fullName}
                    </ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      {selectedPatient.patientCode || selectedPatient.id} • {selectedPatient.age} yo {selectedPatient.sex}
                    </ThemedText>
                  </View>
                  <Button
                    variant="ghost"
                    size="xs"
                    icon="close"
                    iconOnly
                    onPress={handleClearPatient}
                    accessibilityLabel="Clear selected patient"
                    style={styles.clearPatientBtn}
                  />
                </View>
              ) : (
                <View>
                  <SearchBar
                    size="sm"
                    value={patientSearch}
                    onChangeText={setPatientSearch}
                    loading={isSearchingPatients}
                    placeholder="Search patient by name or code (min. 2 characters)..."
                    accessibilityLabel="Search patient by name or code"
                  />

                  {/* Autocomplete Results Dropdown */}
                  {patientSearch.trim().length >= 2 && (
                    <View style={styles.autocompleteDropdown}>
                      {patientResults.length === 0 && !isSearchingPatients ? (
                        <View style={styles.emptyResultsRow}>
                          <ThemedText variant="caption" color={theme.colors.textMuted}>
                            No matching patients found.
                          </ThemedText>
                        </View>
                      ) : (
                        patientResults.map((p) => (
                          <Pressable
                            key={p.id}
                            onPress={() => handleSelectPatient(p)}
                            style={styles.autocompleteRow}
                            accessibilityRole="button"
                            accessibilityLabel={`Select patient ${p.fullName}`}
                          >
                            <View style={styles.smallPatientIcon}>
                              <Icon name="patient" size={theme.fontSizes.sm} color={theme.colors.primary} />
                            </View>
                            <View style={styles.autocompleteTextGroup}>
                              <ThemedText variant="smallBold" color={theme.colors.text}>
                                {p.fullName}
                              </ThemedText>
                              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                                {p.patientCode || p.id} • {p.age} yo {p.sex}
                              </ThemedText>
                            </View>
                            <Icon name="arrowRight" size={theme.fontSizes.sm} color={theme.colors.textMuted} />
                          </Pressable>
                        ))
                      )}
                    </View>
                  )}
                </View>
              )}

              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Attaches longitudinal patient records and allows quick linking to patient charts.
              </ThemedText>
            </View>
          </>
        )}

        {/* Tab 3: Facility Channel with Dynamic Clinic Departments */}
        {activeTab === 'Facility' && (
          <>
            {titleInputSection}

            <View style={styles.formGroup}>
              <ThemedText variant="smallBold" color={theme.colors.text}>
                Clinic Department
              </ThemedText>
              <View style={styles.deptChipsWrap}>
                {availableDepartments.map((dept) => {
                  const isSelected = selectedDepartment === dept;
                  return (
                    <Chip
                      key={dept}
                      label={dept}
                      size="sm"
                      selected={isSelected}
                      onPress={() => handleSelectDepartment(dept)}
                    />
                  );
                })}
              </View>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Channels dynamically synced from clinic stations &amp; rooms in Settings.
              </ThemedText>
            </View>
          </>
        )}
      </View>
    </Modal>
  );
}

function createStyles() {
  return StyleSheet.create({
    modalBody: {
      gap: theme.spacing.md,
    },
    sectionLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: theme.spacing.xs,
    },
    errorBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
      backgroundColor: theme.colors.emergencySubtle,
      paddingHorizontal: theme.spacing.sm,
      paddingVertical: theme.spacing.xs,
      borderRadius: theme.radii.sm,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.emergencyBorder,
    },
    formGroup: {
      gap: theme.spacing.xs,
    },
    staffList: {
      maxHeight: 200,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      borderRadius: theme.radii.md,
      backgroundColor: theme.colors.surface,
    },
    emptyStaff: {
      padding: theme.spacing.md,
      alignItems: 'center',
      justifyContent: 'center',
    },
    staffCard: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: theme.sizes.touchTarget,
      paddingHorizontal: theme.spacing.sm,
      paddingVertical: theme.spacing.xs,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.borderLight,
      gap: theme.spacing.sm,
      ...(Platform.OS === 'web'
        ? ({ outlineStyle: 'none', cursor: 'pointer' } as any)
        : {}),
    },
    staffCardSelected: {
      backgroundColor: theme.colors.primarySubtle,
      borderLeftWidth: 3,
      borderLeftColor: theme.colors.primary,
    },
    staffInfo: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    selectedCheck: {
      paddingHorizontal: theme.spacing.xs,
      flexShrink: 0,
    },
    selectedPatientCard: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: theme.colors.primarySubtle,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.primaryBorder,
      borderRadius: theme.radii.md,
      padding: theme.spacing.sm,
      gap: theme.spacing.sm,
    },
    patientAvatar: {
      width: theme.sizes.controlSm,
      height: theme.sizes.controlSm,
      borderRadius: theme.radii.full,
      backgroundColor: theme.colors.surface,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    selectedPatientInfo: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    clearPatientBtn: {
      borderRadius: theme.radii.full,
    },
    autocompleteDropdown: {
      marginTop: theme.spacing.xs,
      maxHeight: 180,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      borderRadius: theme.radii.md,
      backgroundColor: theme.colors.surface,
      ...theme.shadows.sm,
    },
    autocompleteRow: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: theme.spacing.sm,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.borderLight,
      gap: theme.spacing.xs,
      ...(Platform.OS === 'web'
        ? ({ outlineStyle: 'none', cursor: 'pointer' } as any)
        : {}),
    },
    smallPatientIcon: {
      width: theme.sizes.iconLg,
      height: theme.sizes.iconLg,
      borderRadius: theme.radii.full,
      backgroundColor: theme.colors.primarySubtle,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    autocompleteTextGroup: {
      flex: 1,
      minWidth: 0,
    },
    emptyResultsRow: {
      padding: theme.spacing.sm,
      alignItems: 'center',
      justifyContent: 'center',
    },
    deptChipsWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: theme.spacing.xs,
      marginTop: 2,
    },
    footerRow: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: theme.spacing.xs,
    },
    footerBtn: {
      minWidth: 100,
    },
  });
}
