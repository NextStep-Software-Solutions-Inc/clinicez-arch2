import React, { useState, useMemo, useEffect } from 'react';
import { View, StyleSheet, ScrollView, Pressable, Platform } from 'react-native';
import { theme } from '../../constants/theme';
import { ThemedText, Badge, Chip, SearchBar, Tabs, Icon, EmptyState, ErrorState, SkeletonList, Button, type BadgeVariant, type IconName } from '../ui';
import MarkdownText from '../ui/MarkdownText';
import { stripMarkdown, stripMarkdownSingleLine } from '../../utils/markdown';
import { CollapsibleSection, RotatingChevron } from './chartMotion';
import {
  collectTimelineDoctors,
  filterConsultationsForTimeline,
  partitionConsultationsByStatus,
  type EncounterStatusFilter,
} from './encountersTimelineModel';
import { useClinic } from '../../context/ClinicContext';
import { useIsolatedActionState } from '../../hooks/useIsolatedActionState';
import ClinicRecordingPlayerModal from '../teleconsult/ClinicRecordingPlayerModal';
import {
  clinicService,
  type ClinicPatient,
  type ConsultationRecord,
  type HealthScreeningRecord,
  type HealthScreeningType,
  type HealthScreeningDisposition,
  type TriageVitals,
  type NcdRiskAssessment,
  type RecordingSessionDto,
  formatClinicDate,
  formatClinicTime,
  formatClinicDateTime,
} from '../../services/clinicService';

export interface EncountersTimelineTabProps {
  patient?: ClinicPatient | null;
  patientId?: string;
  consultations: ConsultationRecord[];
  draftConsultations?: ConsultationRecord[];
  healthScreenings?: HealthScreeningRecord[];
  vitalsHistory?: TriageVitals[];
  latestNcdAssessment?: NcdRiskAssessment | null;
  onViewPrescriptionSlip?: (consultation: ConsultationRecord) => void | Promise<void>;
  onOpenExternalDispense?: (consultation: ConsultationRecord) => void;
  onResumeDraftConsultation?: (consultation: ConsultationRecord) => void;
  onCompareVitalsAndExams?: () => void;
  onRefreshChart?: () => void;
}

interface TimelineRailColumnProps {
  isFirst: boolean;
  isLast: boolean;
  isExpanded: boolean;
  isYakap?: boolean;
  isScreening?: boolean;
  iconName: IconName;
}

function TimelineRailColumn({
  isFirst,
  isLast,
  isExpanded,
  isYakap = false,
  isScreening = false,
  iconName,
}: TimelineRailColumnProps) {
  const iconColor =
    isYakap || isExpanded
      ? theme.colors.primaryDark
      : isScreening
        ? theme.colors.infoText
        : theme.colors.textSecondary;

  return (
    <View style={styles.railColumn}>
      {isFirst ? <View style={styles.railTopSpacer} /> : <View style={styles.railLineTop} />}
      <View
        style={[
          styles.nodeCircle,
          isScreening && !isYakap && styles.nodeCircle_screening,
          isYakap && styles.nodeCircle_yakap,
          isExpanded && styles.nodeCircle_active,
        ]}
      >
        <Icon name={iconName} size={14} color={iconColor} />
      </View>
      {!isLast ? <View style={styles.railLineBottom} /> : null}
    </View>
  );
}

type TimelineEntry =
  | { kind: 'consultation'; id: string; sortTs: number; data: ConsultationRecord }
  | { kind: 'screening'; id: string; sortTs: number; data: HealthScreeningRecord };

function getScreeningTypeBadgeLabel(type: HealthScreeningType): string {
  switch (type) {
    case 'AnnualPhysicalExam':
      return 'APE';
    case 'PreEmployment':
      return 'Pre-Employment';
    case 'SchoolPhysical':
      return 'School Physical';
    case 'YakapFpe':
      return 'PhilHealth Checkup';
    case 'RoutineWellness':
      return 'Wellness';
    case 'CommunityScreening':
      return 'Community Screening';
    default:
      return 'Health Screening';
  }
}

function getScreeningDispositionBadge(
  status: HealthScreeningRecord['status'],
  disposition?: HealthScreeningDisposition | null
): { label: string; variant: BadgeVariant } {
  if (status === 'AwaitingDoctor') {
    return { label: 'Awaiting Doctor PE', variant: 'warning' };
  }
  if (status === 'EscalatedToConsultation' || disposition === 'EscalatedToConsultation') {
    return { label: 'Escalated to MD', variant: 'urgent' };
  }
  switch (disposition) {
    case 'Cleared':
      return { label: 'Cleared', variant: 'success' };
    case 'ClearedWithAdvice':
      return { label: 'Cleared w/ Advice', variant: 'info' };
    case 'ForWorkup':
      return { label: 'For Workup', variant: 'warning' };
    default:
      return { label: status === 'Completed' ? 'Completed' : 'In Progress', variant: status === 'Completed' ? 'success' : 'neutral' };
  }
}

function formatDuration(totalSeconds?: number): string {
  if (!totalSeconds || totalSeconds < 0) return '00:00';
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatRecordingSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function EncountersTimelineTab({
  patient,
  patientId,
  consultations = [],
  draftConsultations = [],
  healthScreenings,
  vitalsHistory = [],
  latestNcdAssessment = null,
  onViewPrescriptionSlip,
  onOpenExternalDispense,
  onResumeDraftConsultation,
  onCompareVitalsAndExams,
  onRefreshChart,
}: EncountersTimelineTabProps) {
  const { dateFormat, timeFormat, timeZoneId } = useClinic();
  const { isBusy, runAction } = useIsolatedActionState();
  const [statusFilter, setStatusFilter] = useState<EncounterStatusFilter>('SIGNED');
  const [selectedDoctorFilter, setSelectedDoctorFilter] = useState<string>('ALL');
  const [encounterTypeFilter, setEncounterTypeFilter] = useState<'ALL' | 'YAKAP' | 'STANDARD'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [fetchedScreenings, setFetchedScreenings] = useState<HealthScreeningRecord[] | null>(null);
  const [loadingScreenings, setLoadingScreenings] = useState<boolean>(false);
  const [screeningsError, setScreeningsError] = useState<string | null>(null);
  const [patientRecordings, setPatientRecordings] = useState<RecordingSessionDto[]>([]);
  const [loadingRecordings, setLoadingRecordings] = useState<boolean>(false);

  const effectivePatientId = patientId || patient?.id;

  useEffect(() => {
    if (!effectivePatientId) {
      setPatientRecordings([]);
      setLoadingRecordings(false);
      return;
    }
    let active = true;
    setLoadingRecordings(true);
    clinicService
      .getPatientRecordings(effectivePatientId)
      .then(([rows]) => {
        if (!active) return;
        setPatientRecordings(rows ?? []);
      })
      .catch(() => {
        if (!active) return;
        setPatientRecordings([]);
      })
      .finally(() => {
        if (active) setLoadingRecordings(false);
      });
    return () => {
      active = false;
    };
  }, [effectivePatientId]);

  const loadFallbackScreenings = useMemo(
    () => async (targetPatientId: string) => {
      setLoadingScreenings(true);
      setScreeningsError(null);
      try {
        const [rows, err] = await clinicService.getPatientHealthScreenings(targetPatientId);
        if (err) {
          setScreeningsError(err.message || 'Unable to load health screenings.');
        } else {
          setFetchedScreenings(rows ?? []);
        }
      } catch (e: any) {
        setScreeningsError(e?.message || 'Unable to load health screenings.');
      } finally {
        setLoadingScreenings(false);
      }
    },
    []
  );

  useEffect(() => {
    if (healthScreenings !== undefined || !effectivePatientId) {
      setFetchedScreenings(null);
      setScreeningsError(null);
      setLoadingScreenings(false);
      return;
    }
    let active = true;
    setLoadingScreenings(true);
    setScreeningsError(null);
    clinicService
      .getPatientHealthScreenings(effectivePatientId)
      .then(([rows, err]) => {
        if (!active) return;
        if (err) {
          setScreeningsError(err.message || 'Unable to load health screenings.');
        } else {
          setFetchedScreenings(rows ?? []);
        }
      })
      .catch((e: any) => {
        if (!active) return;
        setScreeningsError(e?.message || 'Unable to load health screenings.');
      })
      .finally(() => {
        if (active) setLoadingScreenings(false);
      });
    return () => {
      active = false;
    };
  }, [healthScreenings, effectivePatientId]);

  const { signed: signedConsultations, drafts: draftConsultationsList } = useMemo(
    () => partitionConsultationsByStatus(consultations, draftConsultations),
    [consultations, draftConsultations],
  );

  const activeScreenings = useMemo(
    () => (healthScreenings ?? fetchedScreenings ?? []).filter((hs) => hs.status !== 'Cancelled'),
    [healthScreenings, fetchedScreenings],
  );

  const [expandedEncounterIds, setExpandedEncounterIds] = useState<Record<string, boolean>>({
    // Auto-expand the latest signed encounter by default
    ...(signedConsultations.length > 0 ? { [signedConsultations[0].id]: true } : {}),
  });
  const [selectedRecordingSession, setSelectedRecordingSession] = useState<{
    sessionId: string;
    session?: RecordingSessionDto;
    consultationId?: string;
  } | null>(null);

  const filteredRecordings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return patientRecordings.filter((rec) => {
      if (selectedDoctorFilter !== 'ALL' && rec.doctorId && rec.doctorId !== selectedDoctorFilter) {
        return false;
      }
      if (q) {
        const matchesDoctor = rec.doctorName?.toLowerCase().includes(q);
        const matchesState = rec.recordingState?.toLowerCase().includes(q);
        const matchesKeyword = 'recording teleconsultation video'.includes(q);
        if (!matchesDoctor && !matchesState && !matchesKeyword) return false;
      }
      return true;
    });
  }, [patientRecordings, selectedDoctorFilter, searchQuery]);

  const findRecordingForConsultation = (enc: ConsultationRecord): RecordingSessionDto | undefined => {
    const explicitId = (enc as any).recordingSessionId as string | undefined;
    if (explicitId) {
      const byExplicit = patientRecordings.find((r) => r.id === explicitId);
      if (byExplicit) return byExplicit;
    }
    return patientRecordings.find(
      (r) =>
        (r.consultationId && r.consultationId === enc.id) ||
        (enc.appointmentId && r.appointmentId && r.appointmentId === enc.appointmentId),
    );
  };

  // Extract unique doctors across signed consultations, drafts, and screenings
  const doctorsList = useMemo(
    () => collectTimelineDoctors(signedConsultations, draftConsultationsList, activeScreenings),
    [signedConsultations, draftConsultationsList, activeScreenings],
  );

  // Build chronologically sorted and filtered timeline entries
  const filteredEntries = useMemo<TimelineEntry[]>(() => {
    const entries: TimelineEntry[] = [];
    const q = searchQuery.trim().toLowerCase();
    const matchesMarkdownField = (value?: string | null): boolean => {
      if (!value) return false;
      if (value.toLowerCase().includes(q)) return true;
      return stripMarkdown(value).toLowerCase().includes(q);
    };

    const matchingConsultations = filterConsultationsForTimeline({
      signedConsultations,
      draftConsultations: draftConsultationsList,
      statusFilter,
      encounterTypeFilter,
      selectedDoctorFilter,
      searchQuery,
      stripText: stripMarkdown,
    });

    for (const c of matchingConsultations) {
      entries.push({
        kind: 'consultation',
        id: c.id,
        sortTs: new Date(c.encounterDate).getTime() || 0,
        data: c,
      });
    }

    if (statusFilter !== 'DRAFTS') {
      for (const hs of activeScreenings) {
        const isYakapScreening = hs.workflowMode === 'YakapAvailment' || hs.screeningType === 'YakapFpe';
        if (selectedDoctorFilter !== 'ALL' && hs.examinedByDoctorId !== selectedDoctorFilter) continue;
        if (encounterTypeFilter === 'YAKAP' && !isYakapScreening) continue;
        if (encounterTypeFilter === 'STANDARD' && isYakapScreening) continue;
        if (q) {
          const typeLabel = getScreeningTypeBadgeLabel(hs.screeningType).toLowerCase();
          const dispLabel = getScreeningDispositionBadge(hs.status, hs.disposition).label.toLowerCase();
          const matchesScreening =
            typeLabel.includes(q) ||
            dispLabel.includes(q) ||
            matchesMarkdownField(hs.clinicalImpression) ||
            matchesMarkdownField(hs.preventiveCounselingNotes) ||
            matchesMarkdownField(hs.nurseScreeningNotes) ||
            hs.screenedByNurseName?.toLowerCase().includes(q) ||
            hs.examinedByDoctorName?.toLowerCase().includes(q) ||
            hs.profilingTransNo?.toLowerCase().includes(q) ||
            hs.philHealthAtc?.toLowerCase().includes(q) ||
            hs.queueNumber?.toLowerCase().includes(q);
          if (!matchesScreening) continue;
        }
        entries.push({
          kind: 'screening',
          id: `hs-${hs.id}`,
          sortTs: new Date(hs.completedAtUtc || hs.screeningDateUtc).getTime() || 0,
          data: hs,
        });
      }
    }

    entries.sort((a, b) => b.sortTs - a.sortTs);
    return entries;
  }, [signedConsultations, draftConsultationsList, activeScreenings, statusFilter, selectedDoctorFilter, encounterTypeFilter, searchQuery]);

  const totalEpisodesCount =
    (statusFilter === 'DRAFTS'
      ? draftConsultationsList.length
      : statusFilter === 'ALL'
        ? signedConsultations.length + draftConsultationsList.length + activeScreenings.length
        : signedConsultations.length + activeScreenings.length);

  const handleOpenDraftsFilter = () => {
    setStatusFilter('DRAFTS');
    if (draftConsultationsList.length > 0) {
      setExpandedEncounterIds((prev) => ({
        ...prev,
        [draftConsultationsList[0].id]: true,
      }));
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedEncounterIds((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      {/* ========================================================================= */}
      {/* FILTER & SEARCH CONTROLS (CANONICAL SEARCHBAR, TABS & CHIPS)              */}
      {/* ========================================================================= */}
      <View style={styles.controlsBar}>
        <SearchBar
          value={searchQuery}
          onChangeText={setSearchQuery}
          onClear={() => setSearchQuery('')}
          placeholder="Search encounters by diagnosis, notes, doctor, case #..."
          accessibilityLabel="Search encounters by diagnosis, notes, doctor, or case number"
          size="sm"
        />

        <View style={styles.filtersRow}>
          {/* Encounter Status Filter Chips (Signed default | In Progress Drafts | All) */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterPillsRow}>
            <Chip
              label={`Signed (${signedConsultations.length})`}
              selected={statusFilter === 'SIGNED'}
              tone="primary"
              size="sm"
              onPress={() => setStatusFilter('SIGNED')}
            />
            <Chip
              label={`In Progress (${draftConsultationsList.length})`}
              selected={statusFilter === 'DRAFTS'}
              tone={draftConsultationsList.length > 0 ? 'warning' : 'neutral'}
              size="sm"
              onPress={handleOpenDraftsFilter}
            />
            <Chip
              label={`All (${signedConsultations.length + draftConsultationsList.length})`}
              selected={statusFilter === 'ALL'}
              tone="primary"
              size="sm"
              onPress={() => setStatusFilter('ALL')}
            />
          </ScrollView>
          {onCompareVitalsAndExams ? (
            <Button
              testID="compare-vitals-exams-button"
              variant="ghost"
              size="xs"
              icon="stethoscope"
              rightIcon="arrowRight"
              title="Compare Vitals & Exams"
              accessibilityLabel="Compare longitudinal vitals and physical exams"
              onPress={onCompareVitalsAndExams}
            />
          ) : null}
        </View>

        <View style={styles.filtersRow}>
          {/* Encounter Type Segmented Tabs */}
          <View style={styles.typeTabsWrap}>
            <Tabs<'ALL' | 'YAKAP' | 'STANDARD'>
              variant="segmented"
              size="sm"
              value={encounterTypeFilter}
              onChange={setEncounterTypeFilter}
              options={[
                { value: 'ALL', label: 'All Encounters' },
                { value: 'YAKAP', label: 'YAKAP' },
                { value: 'STANDARD', label: 'Standard' },
              ]}
            />
          </View>

          {/* Doctor Filter Chips */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterPillsRow}>
            <Chip
              label={`All Doctors (${totalEpisodesCount})`}
              selected={selectedDoctorFilter === 'ALL'}
              tone="primary"
              size="sm"
              onPress={() => setSelectedDoctorFilter('ALL')}
            />
            {doctorsList.map((doc) => (
              <Chip
                key={doc.id}
                label={doc.name}
                selected={selectedDoctorFilter === doc.id}
                tone="primary"
                size="sm"
                onPress={() => setSelectedDoctorFilter(doc.id)}
              />
            ))}
          </ScrollView>
        </View>

        {statusFilter === 'SIGNED' && draftConsultationsList.length > 0 ? (
          <View style={styles.draftNoticeStrip} testID="encounters-in-progress-notice">
            <View style={styles.draftNoticeLeft}>
              <Icon name="clock" size={theme.sizes.iconSm} color={theme.colors.warningText} />
              <ThemedText variant="captionBold" color={theme.colors.warningText} style={{ flex: 1 }}>
                {draftConsultationsList.length}{' '}
                {draftConsultationsList.length === 1
                  ? 'in-progress consultation has not been signed yet.'
                  : 'in-progress consultations have not been signed yet.'}
              </ThemedText>
            </View>
            <Button
              variant="outline"
              size="xs"
              title="View In Progress"
              onPress={handleOpenDraftsFilter}
            />
          </View>
        ) : null}
      </View>

      {/* ========================================================================= */}
      {/* ENCRYPTED TELECONSULTATION RECORDINGS VAULT SECTION                       */}
      {/* ========================================================================= */}
      {filteredRecordings.length > 0 ? (
        <View style={styles.recordingsVaultCard} testID="patient-teleconsult-recordings-section">
          <View style={styles.recordingsVaultHeader}>
            <View style={styles.recordingsVaultTitleRow}>
              <Icon name="video" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="bodyBold" color={theme.colors.text}>
                Consultation Recordings
              </ThemedText>
              <Badge label={`${filteredRecordings.length}`} variant="info" size="sm" />
            </View>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Encrypted and stored privately in this patient’s chart
            </ThemedText>
          </View>
          <View style={styles.recordingsVaultList}>
            {filteredRecordings.map((rec) => {
              const recordedAt = rec.stoppedAtUtc || rec.createdAtUtc || rec.createdAt;
              const isHeld = Boolean(rec.isLegalHold || rec.hasLegalHold);
              return (
                <View
                  key={rec.id}
                  style={styles.recordingVaultRow}
                  testID={`patient-recording-card-${rec.id}`}
                >
                  <View style={styles.recordingVaultMeta}>
                    <View style={styles.dateAndDoctorRow}>
                      <ThemedText variant="smallBold" color={theme.colors.text}>
                        {recordedAt
                          ? `${formatClinicDate(recordedAt, { dateFormat, timeZoneId })} • ${formatClinicTime(recordedAt, { timeFormat, timeZoneId })}`
                          : 'Teleconsultation Recording'}
                      </ThemedText>
                      {rec.doctorName ? (
                        <ThemedText variant="caption" color={theme.colors.textSecondary}>
                          {rec.doctorName}
                        </ThemedText>
                      ) : null}
                    </View>
                    <View style={styles.diagRow}>
                      <Badge
                        label={`Duration ${formatDuration(rec.totalDurationSeconds ?? rec.durationSeconds)}`}
                        variant="info"
                        size="sm"
                      />
                      <Badge
                        label={formatRecordingSize(rec.totalSizeBytes ?? rec.sizeBytes)}
                        variant="neutral"
                        size="sm"
                      />
                      <Badge
                        label={`${rec.segmentCount ?? 0} ${(rec.segmentCount ?? 0) === 1 ? 'segment' : 'segments'}`}
                        variant="neutral"
                        size="sm"
                      />
                      <Badge label="Encrypted" variant="success" size="sm" icon="shield" />
                      {isHeld ? (
                        <Badge label="Legal Hold" variant="urgent" size="sm" icon="lock" />
                      ) : null}
                    </View>
                  </View>
                  <Button
                    testID={`btn-play-recording-${rec.id}`}
                    variant="ghost"
                    size="sm"
                    icon="play"
                    iconOnly
                    accessibilityLabel="Play recording"
                    onPress={() =>
                      setSelectedRecordingSession({
                        sessionId: rec.id,
                        session: rec,
                        consultationId: rec.consultationId || undefined,
                      })
                    }
                  />
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* ========================================================================= */}
      {/* TIMELINE ENCOUNTER & HEALTH SCREENING CARDS                               */}
      {/* ========================================================================= */}
      {screeningsError && effectivePatientId ? (
        <ErrorState
          compact
          title="Unable to load health screenings"
          message={screeningsError}
          onRetry={() => void loadFallbackScreenings(effectivePatientId)}
        />
      ) : null}
      {(loadingScreenings || loadingRecordings) && filteredEntries.length === 0 && filteredRecordings.length === 0 ? (
        <SkeletonList rows={3} />
      ) : filteredEntries.length > 0 ? (
        <View style={styles.timelineList}>
          {filteredEntries.map((entry, idx) => {
            const isFirst = idx === 0;
            const isLast = idx === filteredEntries.length - 1;
            if (entry.kind === 'consultation') {
              const enc = entry.data;
              const isExpanded = Boolean(expandedEncounterIds[enc.id]);
              const orderedDiagnoses = [...(enc.diagnoses || [])]
                .filter((d) => Boolean(d.description?.trim()))
                .sort((a, b) => Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary)));

              return (
                <View key={enc.id} style={styles.timelineItem}>
                  <TimelineRailColumn
                    isFirst={isFirst}
                    isLast={isLast}
                    isExpanded={isExpanded}
                    isYakap={Boolean(enc.isYakapEligible)}
                    iconName={enc.isYakapEligible ? 'yakap' : 'consultations'}
                  />

                  {/* Encounter Card */}
                  <View style={[styles.cardSlot, !isLast && styles.cardSlotSpacing]}>
                    <View style={styles.encounterCard}>
                    <Pressable onPress={() => toggleExpand(enc.id)} style={styles.cardHeader}>
                      <View style={styles.cardHeaderLeft}>
                        <View style={styles.dateAndDoctorRow}>
                          <ThemedText variant="bodyBold" color={theme.colors.text}>
                            {formatClinicDate(enc.encounterDate, { dateFormat, timeZoneId })} •{' '}
                            {formatClinicTime(enc.encounterDate, { timeFormat, timeZoneId })}
                          </ThemedText>
                          <ThemedText variant="small" color={theme.colors.textSecondary}>
                            {enc.doctorName}
                          </ThemedText>
                          {enc.doctorPrcLicense ? (
                            <Badge label={`PRC: ${enc.doctorPrcLicense}`} variant="neutral" size="sm" />
                          ) : null}
                        </View>

                        {orderedDiagnoses.length > 0 ? (
                          <View style={styles.diagRow}>
                            {orderedDiagnoses.map((diag, diagIdx) => {
                              const isPrimaryPill = Boolean(diag.isPrimary) || diagIdx === 0;
                              return (
                                <View
                                  key={diag.id || `${enc.id}-hdr-diag-${diagIdx}`}
                                  style={[
                                    styles.headerDiagPill,
                                    !isPrimaryPill && styles.headerDiagPill_secondary,
                                  ]}
                                >
                                  <ThemedText
                                    variant="smallBold"
                                    color={isPrimaryPill ? theme.colors.primaryDark : theme.colors.infoText}
                                    numberOfLines={1}
                                  >
                                    {diag.description}
                                  </ThemedText>
                                </View>
                              );
                            })}
                          </View>
                        ) : null}
                      </View>

                      <View style={styles.cardHeaderRight}>
                        {(enc as any).recordingStatus || (enc as any).isLegalHold || (enc as any).hasRecording ? (
                          <Badge
                            label={
                              (enc as any).recordingStatus === 'LegalHold' || (enc as any).isLegalHold
                                ? 'Medico-Legal Hold'
                                : (enc as any).recordingStatus === 'Purged'
                                  ? 'Purged'
                                  : `Recorded • ${formatDuration((enc as any).recordingDurationSeconds ?? 930)}`
                            }
                            variant={
                              (enc as any).recordingStatus === 'LegalHold' || (enc as any).isLegalHold
                                ? 'emergency'
                                : (enc as any).recordingStatus === 'Purged'
                                  ? 'neutral'
                                  : 'purple'
                            }
                            size="sm"
                            icon="video"
                          />
                        ) : null}
                        {enc.rosCategoryLabel || enc.rosCategory ? (
                          <Badge
                            label={`ROS: ${enc.rosCategoryLabel || enc.rosCategory}`}
                            variant="info"
                            size="sm"
                          />
                        ) : null}
                        {enc.isYakapEligible ? (
                          <Badge label="YAKAP" variant="purple" size="sm" />
                        ) : (
                          <Badge label="Standard" variant="neutral" size="sm" />
                        )}
                        {enc.isSigned ? (
                          <Badge label="Signed" variant="success" size="sm" icon="checkCircle" />
                        ) : (
                          <Badge label="In Progress" variant="warning" size="sm" />
                        )}
                        <RotatingChevron
                          rotated={isExpanded}
                          size={theme.sizes.iconSm}
                          color={theme.colors.textSecondary}
                        />
                      </View>
                    </Pressable>

                    {/* PhilHealth Statutory Identification Badges */}
                    {enc.isYakapEligible && (enc.hciCaseNo || enc.hciTransNo || enc.soapTransNo) ? (
                      <View style={styles.statutoryStrip}>
                        {enc.hciCaseNo ? (
                          <ThemedText variant="caption" color={theme.colors.purpleText}>
                            Case: <ThemedText variant="captionBold" color={theme.colors.purpleText}>{enc.hciCaseNo}</ThemedText>
                          </ThemedText>
                        ) : null}
                        {enc.hciTransNo ? (
                          <ThemedText variant="caption" color={theme.colors.purpleText}>
                            Trans: <ThemedText variant="captionBold" color={theme.colors.purpleText}>{enc.hciTransNo}</ThemedText>
                          </ThemedText>
                        ) : null}
                        {enc.soapTransNo ? (
                          <ThemedText variant="caption" color={theme.colors.purpleText}>
                            SOAP Trans: <ThemedText variant="captionBold" color={theme.colors.purpleText}>{enc.soapTransNo}</ThemedText>
                          </ThemedText>
                        ) : null}
                      </View>
                    ) : null}

                    {/* Expanded SOAP Notes (smooth accordion animation) */}
                    <CollapsibleSection expanded={isExpanded}>
                      <View style={styles.cardBody}>
                        {/* S: Subjective */}
                        <View style={styles.soapSection}>
                          <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                            SUBJECTIVE (S)
                          </ThemedText>
                          <MarkdownText emptyText="No subjective narrative documented.">
                            {enc.subjective}
                          </MarkdownText>
                          {enc.philHealthPainSite ? (
                            <ThemedText variant="caption" color={theme.colors.textSecondary}>
                              Pain Site: {enc.philHealthPainSite}
                            </ThemedText>
                          ) : null}
                        </View>

                        {/* O: Objective */}
                        <View style={styles.soapSection}>
                          <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                            OBJECTIVE (O)
                          </ThemedText>
                          {(() => {
                            const narrative = (enc.objective || '').trim();
                            if (narrative) {
                              return <MarkdownText>{narrative}</MarkdownText>;
                            }
                            const peLines: string[] = [];
                            if (Array.isArray(enc.physicalExams) && enc.physicalExams.length > 0) {
                              for (const pe of enc.physicalExams) {
                                if (pe.generalSurveyRemarks) {
                                  peLines.push(`General Survey: ${pe.generalSurveyRemarks}`);
                                }
                                if (Array.isArray(pe.findings) && pe.findings.length > 0) {
                                  const grouped = new Map<string, string[]>();
                                  for (const f of pe.findings) {
                                    const sysLabel = f.system || 'Exam';
                                    const entry =
                                      f.isNormal && !f.remarks
                                        ? f.findingTitle || 'Essentially normal'
                                        : [f.findingTitle || f.optionCode, f.remarks]
                                            .filter(Boolean)
                                            .join(' — ') || 'Documented';
                                    const existing = grouped.get(sysLabel) ?? [];
                                    existing.push(entry);
                                    grouped.set(sysLabel, existing);
                                  }
                                  for (const [sysLabel, entries] of grouped.entries()) {
                                    peLines.push(`${sysLabel}: ${entries.join(', ')}`);
                                  }
                                }
                              }
                            } else if (enc.physicalExamFindingsJson) {
                              try {
                                const parsed = JSON.parse(enc.physicalExamFindingsJson);
                                if (parsed && typeof parsed === 'object') {
                                  for (const [sys, val] of Object.entries(parsed)) {
                                    if (val && typeof val === 'string' && val.trim()) {
                                      peLines.push(`${sys}: ${val.trim()}`);
                                    } else if (val && typeof val === 'object') {
                                      const v = val as Record<string, any>;
                                      const parts = [
                                        ...(Array.isArray(v.findings) ? v.findings : []),
                                        v.isNormal ? 'Essentially normal' : null,
                                        v.notes || v.remarks,
                                      ].filter(Boolean);
                                      if (parts.length > 0) peLines.push(`${sys}: ${parts.join(', ')}`);
                                    }
                                  }
                                }
                              } catch {
                                // ignore malformed JSON
                              }
                            }
                            return (
                              <MarkdownText emptyText="No objective findings documented.">
                                {peLines.length > 0 ? `Physical Exam — ${peLines.join(' · ')}` : ''}
                              </MarkdownText>
                            );
                          })()}
                        </View>

                        {/* A: Assessment */}
                        <View style={styles.soapSection}>
                          <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                            ASSESSMENT (A)
                          </ThemedText>
                          <MarkdownText emptyText="No narrative assessment documented.">
                            {enc.assessment}
                          </MarkdownText>
                          {orderedDiagnoses.length > 0 ? (
                            <View style={styles.diagPillsRow}>
                              {orderedDiagnoses.map((d, diagIdx) => {
                                const isPrimaryPill = Boolean(d.isPrimary) || diagIdx === 0;
                                return (
                                  <View
                                    key={d.id || `${enc.id}-soap-diag-${diagIdx}`}
                                    style={[styles.diagPill, isPrimaryPill && styles.diagPill_primary]}
                                  >
                                    <ThemedText
                                      variant="smallBold"
                                      color={isPrimaryPill ? theme.colors.primaryDark : theme.colors.infoText}
                                    >
                                      {d.description}
                                    </ThemedText>
                                  </View>
                                );
                              })}
                            </View>
                          ) : null}
                        </View>

                        {/* P: Plan */}
                        <View style={styles.soapSection}>
                          <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                            PLAN (P)
                          </ThemedText>
                          <MarkdownText emptyText="No management plan documented.">
                            {enc.plan}
                          </MarkdownText>
                        </View>

                        {/* Home Instructions (when documented or migrated from V1 Konsulta Advice) */}
                        {enc.homeInstructions?.trim() ? (
                          <View style={styles.soapSection}>
                            <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                              HOME INSTRUCTIONS
                            </ThemedText>
                            <MarkdownText>{enc.homeInstructions}</MarkdownText>
                          </View>
                        ) : null}

                        {/* Prescriptions & Actions */}
                        {(enc.prescriptions || []).length > 0 ? (
                          <View style={styles.prescriptionsBlock}>
                            <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
                              Prescribed Medications ({enc.prescriptions.length})
                            </ThemedText>
                            {enc.prescriptions.map((rx) => {
                              const serialBadge = rx.uniquePrescriptionSecurityCode?.trim();
                              const isLegacyDispensed = Boolean(rx.isDispensed);
                              return (
                                <View key={rx.id || rx.genericName} style={styles.rxRow}>
                                  <Icon name="pill" size={14} color={theme.colors.routineText} />
                                  <View style={{ flex: 1 }}>
                                    <ThemedText variant="bodyBold" color={theme.colors.text}>
                                      {rx.genericName} {rx.dosage || ''} ({rx.form || ''})
                                    </ThemedText>
                                    <ThemedText variant="small" color={theme.colors.textSecondary}>
                                      Qty: {rx.quantity} • Sig: {rx.sig}
                                    </ThemedText>
                                  </View>
                                  <View style={styles.rxBadgesWrap}>
                                    {serialBadge ? (
                                      <Badge label={`#${serialBadge}`} variant="info" size="xs" />
                                    ) : null}
                                    {enc.isSigned && rx.isClinicDispensed && rx.clinicDispensedQuantity ? (() => {
                                      const dispensedQty = Math.min(rx.quantity, Math.max(0, rx.clinicDispensedQuantity));
                                      const remainingQty = Math.max(0, rx.quantity - dispensedQty);
                                      return (
                                        <Badge
                                          label={
                                            remainingQty > 0
                                              ? `Clinic stock: ${dispensedQty}/${rx.quantity} (${remainingQty} ext.)`
                                              : `Clinic stock: all ${rx.quantity} pcs`
                                          }
                                          variant="routine"
                                          size="xs"
                                        />
                                      );
                                    })() : isLegacyDispensed ? (
                                      <Badge
                                        label={
                                          rx.dispensedAt
                                            ? `Dispensed ${formatClinicDate(rx.dispensedAt, { dateFormat, timeZoneId })}`
                                            : 'Dispensed'
                                        }
                                        variant="success"
                                        size="xs"
                                      />
                                    ) : null}
                                  </View>
                                </View>
                              );
                            })}
                          </View>
                        ) : null}

                        {/* Dental Findings & Procedures Summary Section */}
                        {Boolean(
                          ((enc as any).dentalFindings && (enc as any).dentalFindings.length > 0) ||
                          ((enc as any).procedures && (enc as any).procedures.some((p: any) => p.toothNumber != null))
                        ) && (
                          <View style={styles.dentalSummaryBlock} testID={`encounter-dental-summary-${enc.id}`}>
                            <View style={styles.dentalSummaryHeader}>
                              <Icon name="tooth" size={14} color={theme.colors.primaryDark} />
                              <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                                DENTAL FINDINGS & PROCEDURES
                              </ThemedText>
                            </View>
                            <View style={styles.dentalSummaryContent}>
                              {(enc as any).dentalFindings?.map((tooth: any, tIdx: number) => {
                                const toothLabel = `Tooth #${tooth.toothNumber}${tooth.surface ? ` (${tooth.surface})` : ''} - ${tooth.status}`;
                                return (
                                  <View key={`dental-finding-${enc.id}-${tIdx}`} style={styles.dentalFindingRow}>
                                    <Badge
                                      label={toothLabel}
                                      variant={tooth.status === 'Healthy' ? 'success' : 'warning'}
                                      size="sm"
                                    />
                                    {tooth.notes ? (
                                      <ThemedText variant="small" color={theme.colors.textSecondary} numberOfLines={1}>
                                        {stripMarkdownSingleLine(tooth.notes)}
                                      </ThemedText>
                                    ) : null}
                                    {tooth.recordedBy ? (
                                      <ThemedText variant="caption" color={theme.colors.textMuted}>
                                        • Dr. {String(tooth.recordedBy).replace(/^Dr\.\s*/, '')}
                                      </ThemedText>
                                    ) : null}
                                  </View>
                                );
                              })}
                              {(enc as any).procedures
                                ?.filter((p: any) => p.toothNumber != null)
                                .map((proc: any, pIdx: number) => (
                                  <View key={`dental-proc-${enc.id}-${pIdx}`} style={styles.dentalProcRow}>
                                    <Badge
                                      label={`Tooth #${proc.toothNumber}${proc.toothSurface ? ` (${proc.toothSurface})` : ''}`}
                                      variant="purple"
                                      size="sm"
                                    />
                                    <ThemedText variant="smallBold" color={theme.colors.text}>
                                      {proc.procedureName || proc.name}
                                    </ThemedText>
                                    {proc.status ? <Badge label={proc.status} variant="neutral" size="sm" /> : null}
                                  </View>
                                ))}
                            </View>
                          </View>
                        )}

                        {/* Action Bar */}
                        {(() => {
                          const hasPrescriptions = (enc.prescriptions || []).length > 0;
                          const hasDispensedPrescriptions = (enc.prescriptions || []).some((rx) => Boolean(rx.isDispensed));
                          const showSignedActions =
                            enc.isSigned &&
                            hasPrescriptions &&
                            Boolean(onViewPrescriptionSlip || onOpenExternalDispense);
                          const showDraftActions = !enc.isSigned && (Boolean(onResumeDraftConsultation) || hasPrescriptions);
                          if (!showSignedActions && !showDraftActions) {
                            return null;
                          }
                          return (
                            <View style={styles.actionBar}>
                              {showSignedActions ? (
                                <>
                                  {onViewPrescriptionSlip ? (
                                    <Button
                                      variant="secondary"
                                      size="xs"
                                      icon="file"
                                      title="View E-Rx Slip"
                                      loading={isBusy(`rx-slip-${enc.id}`)}
                                      onPress={() =>
                                        void runAction(`rx-slip-${enc.id}`, () =>
                                          Promise.resolve(onViewPrescriptionSlip(enc))
                                        )
                                      }
                                    />
                                  ) : null}
                                  {onOpenExternalDispense ? (
                                    <Button
                                      variant="secondary"
                                      size="xs"
                                      icon="pill"
                                      title="Log External Dispense"
                                      onPress={() => onOpenExternalDispense(enc)}
                                    />
                                  ) : null}
                                </>
                              ) : (
                                <>
                                  {onResumeDraftConsultation ? (
                                    <Button
                                      variant="primary"
                                      size="xs"
                                      icon="consultations"
                                      title="Resume & Finalize"
                                      testID={`btn-resume-draft-${enc.id}`}
                                      onPress={() => onResumeDraftConsultation(enc)}
                                    />
                                  ) : null}
                                  <Badge
                                    label={
                                      hasDispensedPrescriptions
                                        ? 'In Progress — Sign encounter to finalize & issue v2 E-Rx slip'
                                        : hasPrescriptions
                                          ? 'Draft — Sign encounter to validate Rx'
                                          : 'In Progress — Sign encounter to finalize'
                                    }
                                    variant="warning"
                                    size="sm"
                                  />
                                </>
                              )}
                            </View>
                          );
                        })()}

                        {/* Doctor Credential Snapshot Footer */}
                        <View style={styles.signingFooter}>
                          <ThemedText variant="caption" color={theme.colors.textMuted}>
                            Attending Physician: {enc.doctorName}
                            {enc.doctorPhilHealthPan ? ` • PAN: ${enc.doctorPhilHealthPan}` : ''}
                            {enc.doctorPtr ? ` • PTR: ${enc.doctorPtr}` : ''}
                            {enc.doctorS2License ? ` • S2: ${enc.doctorS2License}` : ''}
                          </ThemedText>
                          {enc.signedAt ? (
                            <ThemedText variant="caption" color={theme.colors.textMuted}>
                              Signed at: {formatClinicDateTime(enc.signedAt, { dateFormat, timeFormat, timeZoneId })}
                            </ThemedText>
                          ) : null}
                        </View>

                        {/* Teleconsultation Recording Action */}
                        {(() => {
                          const matchedRec = findRecordingForConsultation(enc);
                          const fallbackSessionId = (enc as any).recordingSessionId as string | undefined;
                          const effectiveRecSessionId = matchedRec?.id || fallbackSessionId;
                          if (
                            !effectiveRecSessionId &&
                            !(enc as any).recordingStatus &&
                            !(enc as any).hasRecording &&
                            !(enc as any).isTeleconsult
                          ) {
                            return null;
                          }
                          return (
                            <View style={styles.recordingActionRow}>
                              <Button
                                variant="secondary"
                                size="sm"
                                icon="play"
                                title="Play Recording"
                                onPress={() =>
                                  setSelectedRecordingSession({
                                    sessionId: effectiveRecSessionId || enc.id,
                                    session: matchedRec,
                                    consultationId: enc.id,
                                  })
                                }
                                style={styles.touchableMinSize}
                              />
                            </View>
                          );
                        })()}
                      </View>
                    </CollapsibleSection>
                    </View>
                  </View>
                </View>
              );
            }

            const hs = entry.data;
            const isExpanded = Boolean(expandedEncounterIds[entry.id]);
            const isYakapScreening = hs.workflowMode === 'YakapAvailment' || hs.screeningType === 'YakapFpe';
            const typeLabel = getScreeningTypeBadgeLabel(hs.screeningType);
            const dispBadge = getScreeningDispositionBadge(hs.status, hs.disposition);
            const matchedVitals =
              (hs.patientVitalsId ? vitalsHistory.find((v) => v.id === hs.patientVitalsId) : undefined) ??
              (hs.queueItemId ? vitalsHistory.find((v) => v.queueItemId === hs.queueItemId) : undefined);
            const vitalsSummaryParts: string[] = [];
            if (matchedVitals?.systolicBp != null && matchedVitals?.diastolicBp != null) {
              vitalsSummaryParts.push(`BP ${matchedVitals.systolicBp}/${matchedVitals.diastolicBp}`);
            }
            if (matchedVitals?.heartRateBpm != null) vitalsSummaryParts.push(`HR ${matchedVitals.heartRateBpm}`);
            if (matchedVitals?.temperatureCelsius != null) vitalsSummaryParts.push(`Temp ${matchedVitals.temperatureCelsius}°C`);
            if (matchedVitals?.oxygenSaturationPercent != null) vitalsSummaryParts.push(`SpO2 ${matchedVitals.oxygenSaturationPercent}%`);
            if (matchedVitals?.bmi != null) vitalsSummaryParts.push(`BMI ${matchedVitals.bmi}`);
            const matchedNcd =
              hs.ncdRiskAssessmentId && latestNcdAssessment?.id === hs.ncdRiskAssessmentId
                ? latestNcdAssessment
                : null;

            return (
              <View key={entry.id} style={styles.timelineItem} testID={`timeline-screening-card-${hs.id}`}>
                <TimelineRailColumn
                  isFirst={isFirst}
                  isLast={isLast}
                  isExpanded={isExpanded}
                  isYakap={isYakapScreening}
                  isScreening
                  iconName="heartPulse"
                />

                <View style={[styles.cardSlot, !isLast && styles.cardSlotSpacing]}>
                  <View style={styles.encounterCard}>
                  <Pressable onPress={() => toggleExpand(entry.id)} style={styles.cardHeader}>
                    <View style={styles.cardHeaderLeft}>
                      <View style={styles.dateAndDoctorRow}>
                        <ThemedText variant="bodyBold" color={theme.colors.text}>
                          {formatClinicDate(hs.completedAtUtc || hs.screeningDateUtc, { dateFormat, timeZoneId })} •{' '}
                          {formatClinicTime(hs.completedAtUtc || hs.screeningDateUtc, { timeFormat, timeZoneId })}
                        </ThemedText>
                        <ThemedText variant="small" color={theme.colors.textSecondary}>
                          {hs.examinedByDoctorName || hs.screenedByNurseName || 'Screening Team'}
                        </ThemedText>
                        {hs.queueNumber ? (
                          <Badge label={hs.queueNumber} variant="neutral" size="sm" />
                        ) : null}
                      </View>
                      {vitalsSummaryParts.length > 0 || matchedNcd ? (
                        <View style={styles.diagRow}>
                          {vitalsSummaryParts.length > 0 ? (
                            <Badge label={vitalsSummaryParts.join(' · ')} variant="info" size="sm" />
                          ) : null}
                          {matchedNcd ? (
                            <Badge
                              label={`WHO/ISH Risk: ${matchedNcd.riskBand}${matchedNcd.calculatedRiskScorePercent != null ? ` (${matchedNcd.calculatedRiskScorePercent}%)` : ''}`}
                              variant="warning"
                              size="sm"
                            />
                          ) : null}
                        </View>
                      ) : null}
                    </View>

                    <View style={styles.cardHeaderRight}>
                      <Badge
                        label={typeLabel}
                        variant={isYakapScreening ? 'purple' : 'info'}
                        size="sm"
                        icon={isYakapScreening ? 'yakap' : 'heartPulse'}
                      />
                      <Badge label={dispBadge.label} variant={dispBadge.variant} size="sm" />
                      <RotatingChevron
                        rotated={isExpanded}
                        size={theme.sizes.iconSm}
                        color={theme.colors.textSecondary}
                      />
                    </View>
                  </Pressable>

                  {isYakapScreening && (hs.profilingTransNo || hs.philHealthAtc || hs.isWalkedIn) ? (
                    <View style={styles.statutoryStrip}>
                      {hs.profilingTransNo ? (
                        <ThemedText variant="caption" color={theme.colors.purpleText}>
                          PhilHealth Ref No:{' '}
                          <ThemedText variant="captionBold" color={theme.colors.purpleText}>
                            {hs.profilingTransNo}
                          </ThemedText>
                        </ThemedText>
                      ) : null}
                      <ThemedText variant="caption" color={theme.colors.purpleText}>
                        Visit:{' '}
                        <ThemedText variant="captionBold" color={theme.colors.purpleText}>
                          {hs.philHealthAtc
                            ? hs.philHealthAtc.trim().toUpperCase() === 'WALKEDIN'
                              ? 'Walk-In'
                              : hs.philHealthAtc
                            : hs.isWalkedIn
                            ? 'Walk-In'
                            : '—'}
                        </ThemedText>
                      </ThemedText>
                    </View>
                  ) : null}

                  <CollapsibleSection expanded={isExpanded}>
                    <View style={styles.cardBody}>
                      {hs.clinicalImpression ? (
                        <View style={styles.soapSection}>
                          <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                            CLINICAL IMPRESSION
                          </ThemedText>
                          <MarkdownText>{hs.clinicalImpression}</MarkdownText>
                        </View>
                      ) : null}
                      {hs.preventiveCounselingNotes ? (
                        <View style={styles.soapSection}>
                          <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                            PREVENTIVE COUNSELING
                          </ThemedText>
                          <MarkdownText>{hs.preventiveCounselingNotes}</MarkdownText>
                        </View>
                      ) : null}
                      {hs.nurseScreeningNotes ? (
                        <View style={styles.soapSection}>
                          <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                            NURSE SCREENING NOTES
                          </ThemedText>
                          <MarkdownText>{hs.nurseScreeningNotes}</MarkdownText>
                        </View>
                      ) : null}
                      <View style={styles.signingFooter}>
                        <ThemedText variant="caption" color={theme.colors.textMuted}>
                          {hs.screenedByNurseName ? `Intake Nurse: ${hs.screenedByNurseName}` : 'Health Screening Episode'}
                          {hs.examinedByDoctorName ? ` • Examining Clinician: ${hs.examinedByDoctorName}` : ''}
                        </ThemedText>
                        {hs.recommendedFollowUpDate ? (
                          <ThemedText variant="caption" color={theme.colors.textMuted}>
                            Recommended Follow-up: {formatClinicDate(hs.recommendedFollowUpDate, { dateFormat, timeZoneId })}
                          </ThemedText>
                        ) : null}
                      </View>
                    </View>
                  </CollapsibleSection>
                  </View>
                </View>
              </View>
            );
          })}
        </View>
      ) : filteredRecordings.length === 0 ? (
        <EmptyState
          icon="consultations"
          title={statusFilter === 'DRAFTS' ? 'No in-progress drafts' : 'No encounters found'}
          description={
            searchQuery
              ? `No encounter or health screening records matched the filter "${searchQuery}".`
              : statusFilter === 'DRAFTS'
                ? 'All clinical consultations for this patient have been finalized and signed.'
                : draftConsultationsList.length > 0
                  ? `No signed consultations yet, but ${draftConsultationsList.length} in-progress draft(s) are available under the In Progress filter.`
                  : 'Zero longitudinal SOAP encounter records documented for this patient.'
          }
        />
      ) : null}
      <ClinicRecordingPlayerModal
        visible={!!selectedRecordingSession}
        sessionId={selectedRecordingSession?.sessionId}
        session={selectedRecordingSession?.session}
        onHoldChanged={(updated) => {
          setPatientRecordings((prev) =>
            prev.map((item) => (item.id === updated.id ? updated : item)),
          );
          setSelectedRecordingSession((prev) =>
            prev && prev.sessionId === updated.id ? { ...prev, session: updated } : prev,
          );
        }}
        onClose={() => setSelectedRecordingSession(null)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentContainer: {
    paddingBottom: theme.spacing.lg,
  },
  controlsBar: {
    marginBottom: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  filtersRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  typeTabsWrap: {
    flexShrink: 0,
  },
  filterPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingVertical: 2,
  },
  timelineList: {},
  timelineItem: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: theme.spacing.sm,
  },
  cardSlot: {
    flex: 1,
    minWidth: 0,
  },
  cardSlotSpacing: {
    paddingBottom: theme.spacing.md,
  },
  railColumn: {
    alignItems: 'center',
    width: 28,
  },
  railTopSpacer: {
    height: 7,
  },
  railLineTop: {
    width: 3,
    height: 7,
    backgroundColor: theme.colors.textLight,
  },
  railLineBottom: {
    width: 3,
    flex: 1,
    backgroundColor: theme.colors.textLight,
  },
  nodeCircle: {
    width: 28,
    height: 28,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.surface,
    borderWidth: 1.5,
    borderColor: theme.colors.textLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nodeCircle_screening: {
    backgroundColor: theme.colors.infoBg,
    borderColor: theme.colors.infoBorder,
  },
  nodeCircle_yakap: {
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.primary,
  },
  nodeCircle_active: {
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.primary,
  },
  encounterCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.md,
    overflow: 'hidden',
    shadowColor: theme.colors.shadow,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 2,
    elevation: 1,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : null),
  },
  cardHeaderLeft: {
    flex: 1,
    minWidth: 180,
    maxWidth: '100%',
    gap: 4,
  },
  cardHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    maxWidth: '100%',
    gap: theme.spacing.xs,
  },
  dateAndDoctorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  diagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  headerDiagPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.primarySubtle,
    borderWidth: 1,
    borderColor: theme.colors.primaryBorder,
  },
  headerDiagPill_secondary: {
    backgroundColor: theme.colors.infoBg,
    borderColor: theme.colors.infoBorder,
  },
  statutoryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 4,
    backgroundColor: theme.colors.purpleBg,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.purpleBorder,
  },
  cardBody: {
    padding: theme.spacing.md,
    gap: theme.spacing.md,
  },
  soapSection: {
    gap: 4,
  },
  diagPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  diagPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: theme.colors.infoBg,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: theme.colors.infoBorder,
  },
  diagPill_primary: {
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.primaryBorder,
  },
  prescriptionsBlock: {
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.routineBg,
    borderColor: theme.colors.routineBorder,
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    gap: 6,
  },
  rxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  actionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.xs,
    borderTopWidth: 1,
    borderTopColor: theme.colors.borderLight,
  },
  signingFooter: {
    paddingTop: theme.spacing.xs,
    borderTopWidth: 1,
    borderTopColor: theme.colors.borderLight,
    gap: 2,
  },
  dentalSummaryBlock: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  dentalSummaryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  dentalSummaryContent: {
    gap: theme.spacing.xs,
  },
  dentalFindingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  dentalProcRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexWrap: 'wrap',
  },
  recordingActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: theme.spacing.sm,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  recordingsVaultCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
    gap: theme.spacing.sm,
    ...theme.shadows.sm,
  },
  recordingsVaultHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    paddingBottom: theme.spacing.xs,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  recordingsVaultTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  recordingsVaultList: {
    gap: theme.spacing.sm,
  },
  recordingVaultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  recordingVaultMeta: {
    flex: 1,
    minWidth: 220,
    gap: theme.spacing.xs,
  },
  touchableMinSize: {
    minHeight: theme.sizes.touchTarget,
    minWidth: theme.sizes.touchTarget,
  },
  draftNoticeStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.warningBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
  },
  draftNoticeLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flex: 1,
    minWidth: 200,
  },
  rxBadgesWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
});
