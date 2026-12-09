import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  DeviceEventEmitter,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useAuth as useClerkAuth } from '@clerk/expo';
import { desc, eq } from 'drizzle-orm';
import { format } from 'date-fns';
import * as Sharing from 'expo-sharing';
import Badge from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import EmptyState from '../../../components/ui/EmptyState';
import FilterChipBar, { type FilterChipItem } from '../../../components/ui/FilterChipBar';
import { AppIcon } from '../../../components/ui/Icon';
import { MotionCardEnter, MotionTransitionStage } from '../../../components/ui/Motion';
import RenameModal from '../../../components/ui/RenameModal';
import SearchBar from '../../../components/ui/SearchBar';
import { ActiveSearchBanner, SearchModal } from '../../../components/ui/SearchModal';
import ThemedText from '../../../components/ui/ThemedText';
import { DetailHeroTitle } from '../../../components/discovery/DetailUiParts';
import SegmentedControl from '../../../components/appointments/SegmentedControl';
import { LiveHomeOfflinePillBanner } from '../../../components/home/HomeOfflinePillBanner';
import TabHomeHeader from '../../../components/home/TabHomeHeader';
import AfterVisitSummaryCard from '../../../components/records/AfterVisitSummaryCard';
import { CategoryPillBar } from '../../../components/records/CategoryPillBar';
import { RecordSkeletonList } from '../../../components/records/RecordSkeletonList';
import { RecordsSyncBanner } from '../../../components/records/RecordsSyncBanner';
import { FileRow } from '../../../components/files/FileRow';
import { editorialType } from '../../../constants/editorialTypography';
import { useAuth as useAppAuth } from '../../../contexts/AuthContext';
import { useRegisterHeaderSearch } from '../../../contexts/HeaderSearchContext';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { db } from '../../../db/index';
import { consultations, type Consultation } from '../../../db/schema/consultations';
import { inboxLabRequests, type InboxLabRequest } from '../../../db/schema/inboxLabRequests';
import { inboxLabResults, type InboxLabResult } from '../../../db/schema/inboxLabResults';
import {
  inboxMedicalCertificates,
  type InboxMedicalCertificate,
} from '../../../db/schema/inboxMedicalCertificates';
import { inboxPrescriptions, type InboxPrescription } from '../../../db/schema/inboxPrescriptions';
import { inboxReferralLetters, type InboxReferralLetter } from '../../../db/schema/inboxReferralLetters';
import { vitalSigns, type VitalSign } from '../../../db/schema/vitalSigns';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../../hooks/useScreenLayout';
import { useContentInsets } from '../../../hooks/useContentInsets';
import { useFilesBrowser } from '../../../hooks/useFilesBrowser';
import { usePatientId } from '../../../hooks/usePatientId';
import { usePersistedTab } from '../../../hooks/usePersistedTab';
import {
  labStageChip,
  prescriptionStageChip,
  provenanceBadge,
  verificationBadge,
  type Chip as PresentationChip,
} from '../../../services/documents/presentation';
import { deleteItem, listFolderContents, preparePreviewFile, renameFile } from '../../../services/files';
import {
  filterAndSearchRecords,
  matchesCategoryFilter,
  type CategoryFilterId,
} from '../../../services/records/categories';
import { RECORDS_SEGMENT_CONFIG } from '../../../services/records/recordsTabStore';
import { parseLabRequestItems, parsePrescriptionItems } from '../../../services/sync/documentMappers';
import {
  DOCUMENTS_SYNCED_EVENT,
  pullDocumentChanges,
} from '../../../services/sync/documentsSyncService';
import { dialog } from '../../../utils/dialog';
import { TourTarget, useOptionalTour } from '@clinicez/guided-tour';
import { isPatientTourSampleId, SAMPLE_FILES_LIST } from '../../../components/tour';

type ClinicFilterId =
  | 'all'
  | 'visits'
  | 'prescriptions'
  | 'results'
  | 'labRequests'
  | 'certificates'
  | 'referrals';

function summarise(names: string[], emptyLabel: string): string {
  if (names.length === 0) return emptyLabel;
  const [first, ...rest] = names;
  return rest.length > 0 ? `${first} +${rest.length} more` : first;
}

function includesKeyword(query: string, ...fields: Array<string | null | undefined>): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => Boolean(f && f.toLowerCase().includes(q)));
}

interface DocumentRowProps {
  title: string;
  subtitle: string;
  caption: string;
  chips: PresentationChip[];
  showDivider?: boolean;
  onPress: () => void;
}

function DocumentRow({
  title,
  subtitle,
  caption,
  chips,
  showDivider = false,
  onPress,
}: DocumentRowProps) {
  const { colors, spacing, radii, sizes } = useAppTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={(state) => {
        const s = state as { pressed: boolean; hovered?: boolean; focused?: boolean };
        return [
          styles.docRow,
          {
            backgroundColor: s.hovered ? colors.surfaceSubtle : colors.transparent,
            borderRadius: s.hovered ? radii.md : 0,
            paddingVertical: spacing.md + spacing.xxs,
            paddingHorizontal: spacing.xs,
            gap: spacing.xs,
            borderBottomWidth: showDivider ? StyleSheet.hairlineWidth : 0,
            borderBottomColor: colors.borderLight,
            opacity: s.pressed ? 0.78 : 1,
          },
          Platform.OS === 'web'
            ? ({
                cursor: 'pointer',
                transition: 'background-color 140ms ease',
              } as unknown as ViewStyle)
            : null,
          Platform.OS === 'web' && s.focused
            ? ({
                outlineColor: colors.focusRing,
                outlineWidth: 2,
                outlineOffset: 2,
                outlineStyle: 'solid',
              } as unknown as ViewStyle)
            : null,
        ];
      }}
    >
      <View style={[styles.rowTop, { gap: spacing.md }]}>
        <View style={styles.flexText}>
          <ThemedText variant="bodyMedium" numberOfLines={2} style={editorialType.rowTitle}>
            {title}
          </ThemedText>
          <ThemedText variant="small" color="textSecondary" numberOfLines={1} style={editorialType.subtitle}>
            {subtitle}
          </ThemedText>
        </View>
        {chips.length > 0 ? (
          <View style={[styles.chips, { gap: spacing.xs }]}>
            {chips.map((chip) => (
              <Badge key={chip.label} label={chip.label} tone={chip.tone} size="sm" />
            ))}
          </View>
        ) : null}
        <AppIcon name="forward" size={sizes.iconSm} color="textMuted" />
      </View>

      <ThemedText variant="caption" color="textMuted">
        {caption}
      </ThemedText>
    </Pressable>
  );
}

export default function RecordsScreen() {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const layout = useScreenLayout();
  const { isCompact, isWorkstation, isDesktop } = layout;
  const contentInsets = useContentInsets();
  const navigation = useNavigation<any>();
  const patientId = usePatientId();
  const { getToken: clerkGetToken } = useClerkAuth();
  const getTokenRef = useRef(clerkGetToken);
  getTokenRef.current = clerkGetToken;
  // Stabilize identity: `@clerk/expo` `getToken` creates a new closure each render.
  const getToken = useCallback(() => getTokenRef.current(), []);
  const { runWithAutoLockPaused } = useAppAuth();

  const scrollY = useRef(new Animated.Value(0)).current;

  // Top-level segment: 0 = Clinic Documents, 1 = My Uploads
  const [segmentIndex, setSegmentIndex] = usePersistedTab(RECORDS_SEGMENT_CONFIG);
  const prevSegmentRef = useRef<0 | 1>(segmentIndex);
  const segmentDirection: -1 | 0 | 1 =
    segmentIndex > prevSegmentRef.current ? 1 : segmentIndex < prevSegmentRef.current ? -1 : 0;

  useEffect(() => {
    prevSegmentRef.current = segmentIndex;
  }, [segmentIndex]);

  // Search state shared cleanly across segments
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
  const hasActiveSearch = searchQuery.trim().length > 0;
  const openSearchDialog = useCallback(() => {
    setIsSearchModalOpen(true);
  }, []);

  useRegisterHeaderSearch('RecordsScreen', openSearchDialog, hasActiveSearch);
  useRegisterHeaderSearch('FilesScreen', openSearchDialog, hasActiveSearch);

  // Clinic Documents state
  const [clinicFilter, setClinicFilter] = usePersistedTab<ClinicFilterId>({
    key: 'records.clinic_filter',
    defaultValue: 'all',
    queryParam: 'clinic_filter',
  });
  const [consultationList, setConsultationList] = useState<Consultation[]>([]);
  const [latestVitals, setLatestVitals] = useState<VitalSign | null>(null);
  const [prescriptionList, setPrescriptionList] = useState<InboxPrescription[]>([]);
  const [labResultList, setLabResultList] = useState<InboxLabResult[]>([]);
  const [labRequestList, setLabRequestList] = useState<InboxLabRequest[]>([]);
  const [certificateList, setCertificateList] = useState<InboxMedicalCertificate[]>([]);
  const [referralList, setReferralList] = useState<InboxReferralLetter[]>([]);
  const [isLoadingClinic, setIsLoadingClinic] = useState(true);
  const [isRefreshingClinic, setIsRefreshingClinic] = useState(false);

  // My Uploads state
  const [activeUploadCategory, setActiveUploadCategory] = usePersistedTab<CategoryFilterId>({
    key: 'records.upload_category',
    defaultValue: 'all',
    queryParam: 'category',
  });
  const [renameTarget, setRenameTarget] = useState<{ id: string; initialName: string } | null>(null);
  const {
    contents,
    isLoading: isLoadingUploads,
    isRefreshing: isRefreshingUploads,
    refresh: refreshUploads,
    mutate,
  } = useFilesBrowser(patientId, null, '');
  const tour = useOptionalTour();
  const isTourSample = Boolean(tour?.isActive && tour?.isSampleModeActive);
  const effectiveUploads = useMemo(
    () =>
      isTourSample && (!contents?.files || contents.files.length === 0)
        ? SAMPLE_FILES_LIST
        : (contents?.files ?? []),
    [isTourSample, contents?.files],
  );

  const refreshUploadsRef = useRef(refreshUploads);
  refreshUploadsRef.current = refreshUploads;

  const navigateToMessagesTab = useCallback(() => {
    const parent = navigation.getParent?.();
    if (parent) {
      parent.navigate('MessagesScreen');
      return;
    }
    navigation.navigate('Main', {
      screen: 'BottomTabs',
      params: { screen: 'MessagesScreen' },
    });
  }, [navigation]);

  const handleShareFile = useCallback(
    async (fileId: string, fileName?: string) => {
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
          const preview = await preparePreviewFile(patientId, fileId, getToken);
          const resolvedName = fileName || preview.name;
          try {
            if (
              typeof fetch === 'function' &&
              typeof File !== 'undefined' &&
              typeof navigator.canShare === 'function'
            ) {
              try {
                const res = await fetch(preview.uri);
                const blob = await res.blob();
                const file = new File([blob], resolvedName, {
                  type: preview.mimeType || blob.type || 'application/octet-stream',
                });
                if (navigator.canShare({ files: [file] })) {
                  await navigator.share({
                    files: [file],
                    title: resolvedName,
                  });
                  return;
                }
              } catch {
                // fall through to url or download
              }
            }
            await navigator.share({
              title: resolvedName,
              url: preview.uri,
            });
          } catch (err: any) {
            if (err?.name !== 'AbortError') {
              if (typeof document !== 'undefined') {
                const link = document.createElement('a');
                link.href = preview.uri;
                link.download = resolvedName;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
              }
            }
          }
          return;
        }

        const available = await Sharing.isAvailableAsync().catch(() => false);
        if (!available) {
          dialog.alert('No app available', 'This device cannot share files with other apps.');
          return;
        }
        const preview = await preparePreviewFile(patientId, fileId, getToken);
        await runWithAutoLockPaused(() =>
          Sharing.shareAsync(preview.uri, {
            mimeType: preview.mimeType,
            dialogTitle: fileName || preview.name,
          }),
        );
      } catch (err) {
        dialog.alert(
          'Could not share file',
          err instanceof Error ? err.message : 'Unable to share this file.',
        );
      }
    },
    [patientId, getToken, runWithAutoLockPaused],
  );

  const handleSegmentChange = useCallback(
    (idx: 0 | 1) => {
      setSegmentIndex(idx);
      if (idx === 1) {
        void refreshUploadsRef.current();
      }
    },
    [setSegmentIndex],
  );

  useFocusEffect(
    useCallback(() => {
      if (segmentIndex === 1) {
        void refreshUploadsRef.current();
      } else if (patientId) {
        void pullDocumentChanges(patientId, getToken).catch(() => false);
      }
    }, [getToken, patientId, segmentIndex]),
  );

  const loadClinicDocuments = useCallback(async () => {
    if (!patientId) return;
    try {
      const [consults, vitalsRows, rxs, labs, requests, certs, referrals] = await Promise.all([
        db
          .select()
          .from(consultations)
          .where(eq(consultations.patientId, patientId))
          .orderBy(desc(consultations.visitDate)),
        db
          .select()
          .from(vitalSigns)
          .where(eq(vitalSigns.patientId, patientId))
          .orderBy(desc(vitalSigns.measuredAt))
          .limit(1),
        db
          .select()
          .from(inboxPrescriptions)
          .where(eq(inboxPrescriptions.patientId, patientId))
          .orderBy(desc(inboxPrescriptions.issuedAt)),
        db
          .select()
          .from(inboxLabResults)
          .where(eq(inboxLabResults.patientId, patientId))
          .orderBy(desc(inboxLabResults.resultedAt)),
        db
          .select()
          .from(inboxLabRequests)
          .where(eq(inboxLabRequests.patientId, patientId))
          .orderBy(desc(inboxLabRequests.issuedAt)),
        db
          .select()
          .from(inboxMedicalCertificates)
          .where(eq(inboxMedicalCertificates.patientId, patientId))
          .orderBy(desc(inboxMedicalCertificates.issuedAt)),
        db
          .select()
          .from(inboxReferralLetters)
          .where(eq(inboxReferralLetters.patientId, patientId))
          .orderBy(desc(inboxReferralLetters.issuedAt)),
      ]);

      setConsultationList(consults);
      setLatestVitals(vitalsRows[0] ?? null);
      setPrescriptionList(rxs);
      setLabResultList(labs);
      setLabRequestList(requests);
      setCertificateList(certs);
      setReferralList(referrals);
    } catch (e) {
      console.error('Failed to load clinic documents:', e);
    }
  }, [patientId]);

  useEffect(() => {
    let mounted = true;
    setIsLoadingClinic(true);
    loadClinicDocuments().finally(() => {
      if (mounted) setIsLoadingClinic(false);
    });
    if (patientId) {
      void pullDocumentChanges(patientId, getToken)
        .then((changed) => {
          if (mounted && changed) {
            void loadClinicDocuments();
          }
        })
        .catch(() => false);
    }

    const subDocs =
      typeof DeviceEventEmitter?.addListener === 'function'
        ? DeviceEventEmitter.addListener(DOCUMENTS_SYNCED_EVENT, () => {
            void loadClinicDocuments();
          })
        : null;
    const subProfile =
      typeof DeviceEventEmitter?.addListener === 'function'
        ? DeviceEventEmitter.addListener('profile-synced', () => {
            void loadClinicDocuments();
          })
        : null;

    return () => {
      mounted = false;
      subDocs?.remove();
      subProfile?.remove();
    };
  }, [getToken, loadClinicDocuments, patientId]);

  const onRefreshActiveSegment = useCallback(async () => {
    if (segmentIndex === 0) {
      setIsRefreshingClinic(true);
      try {
        if (patientId) {
          await pullDocumentChanges(patientId, getToken).catch(() => false);
        }
        await loadClinicDocuments();
      } finally {
        setIsRefreshingClinic(false);
      }
    } else {
      await refreshUploadsRef.current();
    }
  }, [getToken, loadClinicDocuments, patientId, segmentIndex]);

  const handleRenameSave = async (newName: string) => {
    if (!renameTarget) return;
    try {
      await renameFile(patientId, renameTarget.id, newName);
      setRenameTarget(null);
      const newContents = await listFolderContents(patientId, null, '', getToken);
      await mutate(newContents, { revalidate: false });
    } catch (e) {
      dialog.alert('Error', e instanceof Error ? e.message : 'Unable to rename item.');
    }
  };

  // Filtered clinic lists by keyword search
  const filteredConsultations = useMemo(
    () =>
      consultationList.filter((c) =>
        includesKeyword(
          searchQuery,
          c.clinicName,
          c.doctorName,
          c.primaryDiagnosis,
          c.chiefComplaint,
          c.treatmentPlan,
        ),
      ),
    [consultationList, searchQuery],
  );

  const filteredPrescriptions = useMemo(
    () =>
      prescriptionList.filter((rx) => {
        const meds = parsePrescriptionItems(rx.itemsJson)
          .map((item) => `${item.genericName} ${item.brandName ?? ''}`)
          .join(' ');
        return includesKeyword(searchQuery, rx.prescriptionNumber, rx.prescriberName, meds);
      }),
    [prescriptionList, searchQuery],
  );

  const filteredLabResults = useMemo(
    () =>
      labResultList.filter((res) =>
        includesKeyword(searchQuery, res.title, res.laboratoryName, res.remarks),
      ),
    [labResultList, searchQuery],
  );

  const filteredLabRequests = useMemo(
    () =>
      labRequestList.filter((req) => {
        const tests = parseLabRequestItems(req.itemsJson)
          .map((item) => item.name)
          .join(' ');
        return includesKeyword(searchQuery, req.title, req.orderingFacilityName, tests);
      }),
    [labRequestList, searchQuery],
  );

  const filteredCertificates = useMemo(
    () =>
      certificateList.filter((cert) =>
        includesKeyword(searchQuery, cert.purpose, cert.certificateNumber, cert.doctorName),
      ),
    [certificateList, searchQuery],
  );

  const filteredReferrals = useMemo(
    () =>
      referralList.filter((ref) =>
        includesKeyword(
          searchQuery,
          ref.referralNumber,
          ref.referredToFacility,
          ref.referredDepartment,
          ref.referredToDoctor,
          ref.referringDoctorName,
          ref.reasonForReferral,
          ref.provisionalDiagnosis,
        ),
      ),
    [referralList, searchQuery],
  );

  const clinicFilterItems = useMemo<ReadonlyArray<FilterChipItem<ClinicFilterId>>>(
    () => [
      {
        key: 'all',
        label: 'All Documents',
        count:
          consultationList.length +
          prescriptionList.length +
          labResultList.length +
          labRequestList.length +
          certificateList.length +
          referralList.length,
      },
      { key: 'visits', label: 'Visits & Care Summaries', count: consultationList.length },
      { key: 'prescriptions', label: 'Prescriptions', count: prescriptionList.length },
      { key: 'results', label: 'Lab & Imaging', count: labResultList.length },
      { key: 'labRequests', label: 'Lab Requests', count: labRequestList.length },
      { key: 'certificates', label: 'Certificates', count: certificateList.length },
      { key: 'referrals', label: 'Referrals', count: referralList.length },
    ],
    [
      certificateList.length,
      consultationList.length,
      labRequestList.length,
      labResultList.length,
      prescriptionList.length,
      referralList.length,
    ],
  );

  const visibleConsultations =
    clinicFilter === 'all' || clinicFilter === 'visits' ? filteredConsultations : [];
  const visiblePrescriptions =
    clinicFilter === 'all' || clinicFilter === 'prescriptions' ? filteredPrescriptions : [];
  const visibleLabResults =
    clinicFilter === 'all' || clinicFilter === 'results' ? filteredLabResults : [];
  const visibleLabRequests =
    clinicFilter === 'all' || clinicFilter === 'labRequests' ? filteredLabRequests : [];
  const visibleCertificates =
    clinicFilter === 'all' || clinicFilter === 'certificates' ? filteredCertificates : [];
  const visibleReferrals =
    clinicFilter === 'all' || clinicFilter === 'referrals' ? filteredReferrals : [];

  const visibleClinicCount =
    visibleConsultations.length +
    visiblePrescriptions.length +
    visibleLabResults.length +
    visibleLabRequests.length +
    visibleCertificates.length +
    visibleReferrals.length;

  // Uploaded files filtered by category + keyword search
  const filteredUploads = useMemo(() => {
    return filterAndSearchRecords(effectiveUploads, activeUploadCategory, searchQuery);
  }, [effectiveUploads, activeUploadCategory, searchQuery]);

  const categoryCounts = useMemo(() => {
    const counts: Partial<Record<CategoryFilterId, number>> = { all: effectiveUploads.length };
    for (const file of effectiveUploads) {
      if (matchesCategoryFilter(file, 'lab_results'))
        counts.lab_results = (counts.lab_results ?? 0) + 1;
      if (matchesCategoryFilter(file, 'prescriptions'))
        counts.prescriptions = (counts.prescriptions ?? 0) + 1;
      if (matchesCategoryFilter(file, 'lab_requests'))
        counts.lab_requests = (counts.lab_requests ?? 0) + 1;
      if (matchesCategoryFilter(file, 'certificates'))
        counts.certificates = (counts.certificates ?? 0) + 1;
      if (matchesCategoryFilter(file, 'outside_uploads'))
        counts.outside_uploads = (counts.outside_uploads ?? 0) + 1;
    }
    return counts;
  }, [effectiveUploads]);

  const { pendingUploadCount, failedUploadCount } = useMemo(() => {
    let pending = 0;
    let failed = 0;
    for (const file of effectiveUploads) {
      if (file.syncStatus === 'queued' || file.syncStatus === 'syncing') pending += 1;
      else if (file.syncStatus === 'failed') failed += 1;
    }
    return { pendingUploadCount: pending, failedUploadCount: failed };
  }, [effectiveUploads]);

  const showTrendsStrip =
    segmentIndex === 0 &&
    !hasActiveSearch &&
    (clinicFilter === 'all' || clinicFilter === 'visits' || clinicFilter === 'results');

  const isWeb = Platform.OS === 'web';
  const RootWrapper = isWeb ? View : SafeAreaView;
  const rootProps = isWeb ? {} : { edges: ['top'] as const };
  const activeFilterEmptyCopy = useMemo(() => {
    if (hasActiveSearch) {
      return {
        title: 'No Matching Records',
        message: 'Try another keyword or clear your search filter.',
        actionLabel: 'Clear Search',
        onAction: () => setSearchQuery(''),
      };
    }
    if (clinicFilter !== 'all') {
      const label = clinicFilterItems.find((i) => i.key === clinicFilter)?.label ?? 'this category';
      return {
        title: `No ${label}`,
        message: `You don't have any clinic documents under ${label.toLowerCase()} yet.`,
        actionLabel: 'Show All Documents',
        onAction: () => setClinicFilter('all'),
      };
    }
    return {
      title: 'No Clinic Documents Yet',
      message:
        'Prescriptions, lab requests, lab results, and care summaries from your healthcare provider will appear here.',
      actionLabel: undefined,
      onAction: undefined,
    };
  }, [clinicFilter, clinicFilterItems, hasActiveSearch, setClinicFilter]);

  let clinicRenderIndex = 0;

  const overviewMetrics = [
    {
      key: 'visits',
      label: 'Visits',
      count: consultationList.length,
      onPress: () => {
        if (segmentIndex !== 0) handleSegmentChange(0);
        setClinicFilter('visits');
      },
    },
    {
      key: 'prescriptions',
      label: 'Prescriptions',
      count: prescriptionList.length,
      onPress: () => {
        if (segmentIndex !== 0) handleSegmentChange(0);
        setClinicFilter('prescriptions');
      },
    },
    {
      key: 'labs',
      label: 'Labs & Certs',
      count: labResultList.length + labRequestList.length + certificateList.length,
      onPress: () => {
        if (segmentIndex !== 0) handleSegmentChange(0);
        setClinicFilter('results');
      },
    },
    {
      key: 'uploads',
      label: 'My Uploads',
      count: (contents?.files ?? []).length,
      onPress: () => {
        handleSegmentChange(1);
      },
    },
  ] as const;

  const insightsItems = [
    {
      key: 'vitals',
      title: 'Vitals Trends',
      subtitle: 'Blood pressure, heart rate & glucose tracking',
      onPress: () =>
        navigation.navigate('Main', {
          screen: 'VitalSignsScreen',
          params: { initialView: 'trends' },
        }),
    },
    {
      key: 'labTrends',
      title: 'Lab Trends',
      subtitle: 'Hematology, lipids & longitudinal results',
      onPress: () =>
        navigation.navigate('Main', {
          screen: 'LabResultsScreen',
        }),
    },
    {
      key: 'exams',
      title: 'Physical Exams',
      subtitle: 'Provider findings from clinic visits',
      onPress: () =>
        navigation.navigate('Main', {
          screen: 'PhysicalExamScreen',
        }),
    },
  ] as const;

  const insightsPanel = showTrendsStrip ? (
    <View
      style={{
        backgroundColor: colors.surfaceSubtle,
        borderRadius: radii.xl,
        padding: spacing.lg,
        gap: spacing.xs,
      }}
    >
      <ThemedText variant="caption" color="textMuted" style={[editorialType.eyebrow, { marginBottom: spacing.xs }]}>
        CLINICAL INSIGHTS
      </ThemedText>
      {insightsItems.map((insight, idx) => (
        <Pressable
          key={insight.key}
          accessibilityRole="button"
          accessibilityLabel={insight.title}
          onPress={insight.onPress}
          style={(state) => {
            const s = state as { pressed: boolean; hovered?: boolean };
            return [
              styles.insightRow,
              {
                paddingVertical: spacing.sm + spacing.xxs,
                paddingHorizontal: spacing.xs,
                borderRadius: radii.md,
                backgroundColor: s.hovered ? colors.card : colors.transparent,
                borderBottomWidth: idx < insightsItems.length - 1 ? StyleSheet.hairlineWidth : 0,
                borderBottomColor: colors.borderLight,
                opacity: s.pressed ? 0.78 : 1,
              },
              Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
            ];
          }}
        >
          <View style={styles.flexText}>
            <ThemedText variant="bodyMedium" style={editorialType.rowTitle}>
              {insight.title}
            </ThemedText>
            <ThemedText variant="caption" color="textSecondary" numberOfLines={1}>
              {insight.subtitle}
            </ThemedText>
          </View>
          <AppIcon name="forward" size={sizes.iconSm} color="textMuted" />
        </Pressable>
      ))}
    </View>
  ) : null;

  const documentFeedSections = (
    <>
      {visiblePrescriptions.length > 0 ? (
        <View style={{ gap: spacing.sm }}>
          <View style={styles.sectionHeaderRow}>
            <ThemedText variant="h3" accessibilityRole="header" style={editorialType.sectionTitle}>
              Prescriptions
            </ThemedText>
            <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
              {visiblePrescriptions.length}{' '}
              {visiblePrescriptions.length === 1 ? 'Record' : 'Records'}
            </ThemedText>
          </View>
          <View>
            {visiblePrescriptions.map((rx, idx) => (
              <MotionCardEnter key={rx.id} index={clinicRenderIndex++}>
                <DocumentRow
                  title={`Prescription ${rx.prescriptionNumber}`}
                  subtitle={summarise(
                    parsePrescriptionItems(rx.itemsJson).map((item) => item.genericName),
                    'No medicines listed',
                  )}
                  caption={`${rx.prescriberName} · ${format(rx.issuedAt, 'MMM d, yyyy')}`}
                  chips={[prescriptionStageChip(rx.stage)]}
                  showDivider={idx < visiblePrescriptions.length - 1}
                  onPress={() =>
                    navigation.navigate('Main', {
                      screen: 'PrescriptionDetailScreen',
                      params: { id: rx.id },
                    })
                  }
                />
              </MotionCardEnter>
            ))}
          </View>
        </View>
      ) : null}

      {visibleLabResults.length > 0 ? (
        <View style={{ gap: spacing.sm }}>
          <View style={styles.sectionHeaderRow}>
            <ThemedText variant="h3" accessibilityRole="header" style={editorialType.sectionTitle}>
              Lab & Imaging Results
            </ThemedText>
            <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
              {visibleLabResults.length}{' '}
              {visibleLabResults.length === 1 ? 'Result' : 'Results'}
            </ThemedText>
          </View>
          <View>
            {visibleLabResults.map((result, idx) => (
              <MotionCardEnter key={result.id} index={clinicRenderIndex++}>
                <DocumentRow
                  title={result.title}
                  subtitle={result.laboratoryName || 'Diagnostic Laboratory'}
                  caption={format(result.resultedAt, 'MMM d, yyyy')}
                  chips={[
                    provenanceBadge(result.source),
                    verificationBadge(result.verification, result.remarks),
                  ]}
                  showDivider={idx < visibleLabResults.length - 1}
                  onPress={() =>
                    navigation.navigate('Main', {
                      screen: 'LabResultDetailScreen',
                      params: { id: result.id },
                    })
                  }
                />
              </MotionCardEnter>
            ))}
          </View>
        </View>
      ) : null}

      {visibleLabRequests.length > 0 ? (
        <View style={{ gap: spacing.sm }}>
          <View style={styles.sectionHeaderRow}>
            <ThemedText variant="h3" accessibilityRole="header" style={editorialType.sectionTitle}>
              Lab Requests
            </ThemedText>
            <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
              {visibleLabRequests.length}{' '}
              {visibleLabRequests.length === 1 ? 'Request' : 'Requests'}
            </ThemedText>
          </View>
          <View>
            {visibleLabRequests.map((request, idx) => (
              <MotionCardEnter key={request.id} index={clinicRenderIndex++}>
                <DocumentRow
                  title={request.title}
                  subtitle={summarise(
                    parseLabRequestItems(request.itemsJson).map((item) => item.name),
                    'No tests listed',
                  )}
                  caption={`${request.orderingFacilityName ?? 'Accredited Facility'} · ${format(
                    request.issuedAt,
                    'MMM d, yyyy',
                  )}`}
                  chips={[labStageChip(request.stage)]}
                  showDivider={idx < visibleLabRequests.length - 1}
                  onPress={() =>
                    navigation.navigate('Main', {
                      screen: 'LabRequestDetailScreen',
                      params: { id: request.id },
                    })
                  }
                />
              </MotionCardEnter>
            ))}
          </View>
        </View>
      ) : null}

      {visibleCertificates.length > 0 ? (
        <View style={{ gap: spacing.sm }}>
          <View style={styles.sectionHeaderRow}>
            <ThemedText variant="h3" accessibilityRole="header" style={editorialType.sectionTitle}>
              Certificates & Referrals
            </ThemedText>
            <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
              {visibleCertificates.length}{' '}
              {visibleCertificates.length === 1 ? 'Document' : 'Documents'}
            </ThemedText>
          </View>
          <View>
            {visibleCertificates.map((cert, idx) => (
              <MotionCardEnter key={cert.id} index={clinicRenderIndex++}>
                <DocumentRow
                  title={cert.purpose}
                  subtitle={`Certificate ${cert.certificateNumber}`}
                  caption={`${cert.doctorName} · ${format(cert.issuedAt, 'MMM d, yyyy')}`}
                  chips={
                    cert.restDays
                      ? [
                          {
                            label: `${cert.restDays} rest ${
                              cert.restDays === 1 ? 'day' : 'days'
                            }`,
                            tone: 'info',
                          },
                        ]
                      : []
                  }
                  showDivider={idx < visibleCertificates.length - 1}
                  onPress={() =>
                    navigation.navigate('Main', {
                      screen: 'MedicalCertificateDetailScreen',
                      params: { id: cert.id },
                    })
                  }
                />
              </MotionCardEnter>
            ))}
          </View>
        </View>
      ) : null}

      {visibleReferrals.length > 0 ? (
        <View style={{ gap: spacing.sm }}>
          <View style={styles.sectionHeaderRow}>
            <ThemedText variant="h3" accessibilityRole="header" style={editorialType.sectionTitle}>
              Referral Letters
            </ThemedText>
            <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
              {visibleReferrals.length}{' '}
              {visibleReferrals.length === 1 ? 'Referral' : 'Referrals'}
            </ThemedText>
          </View>
          <View>
            {visibleReferrals.map((ref, idx) => (
              <MotionCardEnter key={ref.id} index={clinicRenderIndex++}>
                <DocumentRow
                  title={ref.referredToFacility}
                  subtitle={`${ref.referredDepartment} · ${ref.referralNumber}`}
                  caption={`${ref.referringDoctorName} · ${format(ref.issuedAt, 'MMM d, yyyy')}`}
                  chips={[
                    {
                      label: ref.urgency,
                      tone:
                        ref.urgency.toLowerCase() === 'emergent'
                          ? 'danger'
                          : ref.urgency.toLowerCase() === 'urgent'
                            ? 'warning'
                            : 'info',
                    },
                  ]}
                  showDivider={idx < visibleReferrals.length - 1}
                  onPress={() =>
                    navigation.navigate('Main', {
                      screen: 'ReferralLetterDetailScreen',
                      params: { id: ref.id },
                    })
                  }
                />
              </MotionCardEnter>
            ))}
          </View>
        </View>
      ) : null}
    </>
  );

  const consultationsSection =
    visibleConsultations.length > 0 ? (
      <View style={{ gap: spacing.md }}>
        <View style={styles.sectionHeaderRow}>
          <ThemedText variant="h3" accessibilityRole="header" style={editorialType.sectionTitle}>
            After-Visit Summaries
          </ThemedText>
          <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
            {visibleConsultations.length}{' '}
            {visibleConsultations.length === 1 ? 'Summary' : 'Summaries'}
          </ThemedText>
        </View>
        <View style={{ gap: spacing.lg }}>
          {visibleConsultations.map((consult) => (
            <MotionCardEnter key={consult.id} index={clinicRenderIndex++}>
              <AfterVisitSummaryCard
                consultation={consult}
                vitals={latestVitals}
                onBookFollowUp={() =>
                  navigation.navigate('Main', { screen: 'BookingDraftScreen' })
                }
                onMessageClinic={navigateToMessagesTab}
              />
            </MotionCardEnter>
          ))}
        </View>
      </View>
    ) : null;

  return (
    <RootWrapper {...rootProps} style={[styles.root, { backgroundColor: colors.background }]}>
      <TabHomeHeader
        scrollY={scrollY}
        title="Health Records"
        subtitle="Documents, care summaries & uploads"
      />

      <Animated.ScrollView
        style={[
          styles.flex,
          isWeb ? ({ overscrollBehavior: 'none' } as unknown as ViewStyle) : null,
        ]}
        overScrollMode="never"
        bounces={false}
        showsVerticalScrollIndicator={false}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: !isWeb },
        )}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={segmentIndex === 0 ? isRefreshingClinic : isRefreshingUploads}
            onRefresh={() => void onRefreshActiveSegment()}
            tintColor={colors.primary}
          />
        }
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: layout.horizontalPadding,
            paddingTop: isWorkstation && isWeb ? layout.pageTopPadding : layout.headerBelowTopPadding,
            paddingBottom: layout.getTabBottomPadding(contentInsets.bottom),
          },
        ]}
      >
        <View style={styles.maxContainer}>
          {/* Hero Header & Primary CTA Row */}
          <View style={[styles.compactTitleRow, { marginBottom: spacing.lg }]}>
            <View style={styles.titleCol}>
              <DetailHeroTitle style={editorialType.hero}>Health Records</DetailHeroTitle>
              <ThemedText
                variant="small"
                color="textSecondary"
                numberOfLines={2}
                style={[editorialType.subtitle, { marginTop: spacing.xxs }]}
              >
                Clinic documents, care summaries & outside uploads
              </ThemedText>
            </View>

            <Button
              label="Add Record"
              variant="primary"
              size="md"
              shape="pill"
              accessibilityLabel="Upload medical file or document"
              onPress={() => {
                if (segmentIndex !== 1) handleSegmentChange(1);
                navigation.navigate('FilesUploadScreen');
              }}
            />
          </View>

          {/* Calm Tonal Health Overview Ribbon */}
          <View
            style={[
              styles.overviewRibbon,
              {
                backgroundColor: colors.surfaceSubtle,
                borderRadius: radii.xl,
                paddingVertical: spacing.md,
                paddingHorizontal: spacing.md,
                marginBottom: spacing.lg,
                gap: isCompact ? spacing.md : 0,
              },
            ]}
          >
            {overviewMetrics.map((metric, idx) => (
              <Pressable
                key={metric.key}
                accessibilityRole="button"
                accessibilityLabel={`${metric.label}: ${metric.count}`}
                onPress={metric.onPress}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                  styles.overviewCell,
                  isCompact ? styles.overviewCellCompact : styles.overviewCellWide,
                  !isCompact && idx < overviewMetrics.length - 1
                    ? { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.borderLight }
                    : null,
                  {
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.xs,
                    borderRadius: radii.md,
                    backgroundColor: hovered ? colors.card : colors.transparent,
                    opacity: pressed ? 0.78 : 1,
                  },
                  Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
                ]}
              >
                <ThemedText variant="h2" color="text" style={editorialType.metricValue}>
                  {metric.count}
                </ThemedText>
                <ThemedText variant="caption" color="textSecondary" style={editorialType.metricLabel}>
                  {metric.label}
                </ThemedText>
              </Pressable>
            ))}
          </View>

          {/* Search Bar & Two-Segment Switcher */}
          <TourTarget id="patient.records.list">
            <View style={{ gap: spacing.md }}>
              <SearchBar
                variant="pill"
                size="lg"
                value={searchQuery}
                onChangeText={setSearchQuery}
                onClear={() => setSearchQuery('')}
                placeholder="Search records, labs, prescriptions..."
                accessibilityLabel="Search health records"
              />

              <SegmentedControl
                options={['Clinic Documents', 'My Uploads']}
                selectedIndex={segmentIndex}
                onChange={handleSegmentChange}
              />

              {segmentIndex === 0 ? (
                <FilterChipBar<ClinicFilterId>
                  showZeroCount
                  items={clinicFilterItems}
                  selectedKey={clinicFilter}
                  onSelect={setClinicFilter}
                  style={isCompact ? { marginHorizontal: -layout.horizontalPadding } : undefined}
                  contentContainerStyle={
                    isCompact ? { gap: spacing.sm, paddingHorizontal: layout.horizontalPadding } : undefined
                  }
                />
              ) : (
                <View style={isCompact ? { marginHorizontal: -layout.horizontalPadding } : undefined}>
                  <CategoryPillBar
                    selectedCategory={activeUploadCategory}
                    onSelectCategory={setActiveUploadCategory}
                    counts={categoryCounts}
                    contentContainerStyle={
                      isCompact ? { gap: spacing.sm, paddingHorizontal: layout.horizontalPadding } : undefined
                    }
                  />
                </View>
              )}
            </View>
          </TourTarget>

          {hasActiveSearch ? (
            <View style={{ marginTop: spacing.sm }}>
              <ActiveSearchBanner
                query={searchQuery}
                onEdit={openSearchDialog}
                onClear={() => setSearchQuery('')}
              />
            </View>
          ) : null}

          <MotionTransitionStage
            stageKey={`${segmentIndex}:${segmentIndex === 0 ? clinicFilter : activeUploadCategory}:${hasActiveSearch ? 'q' : 'all'}`}
            direction={segmentDirection}
            style={{ marginTop: spacing['2xl'] }}
          >
            {segmentIndex === 0 ? (
              <View style={{ gap: spacing['2xl'] }}>
                {/* SEGMENT 0: CLINIC DOCUMENTS (Provider Issued) */}
                {isLoadingClinic ? (
                  <RecordSkeletonList count={4} />
                ) : visibleClinicCount === 0 ? (
                  <View
                    style={
                      isDesktop && insightsPanel
                        ? [styles.desktopColumns, { gap: spacing['2xl'] }]
                        : { gap: spacing.xl }
                    }
                  >
                    <View style={isDesktop && insightsPanel ? styles.desktopPrimaryCol : undefined}>
                      <EmptyState
                        centered
                        icon="document"
                        title={activeFilterEmptyCopy.title}
                        message={activeFilterEmptyCopy.message}
                        actionLabel={activeFilterEmptyCopy.actionLabel}
                        onActionPress={activeFilterEmptyCopy.onAction}
                      />
                    </View>
                    {insightsPanel ? (
                      <View style={isDesktop ? styles.desktopSideCol : undefined}>
                        {insightsPanel}
                      </View>
                    ) : null}
                  </View>
                ) : isDesktop ? (
                  <View style={[styles.desktopColumns, { gap: spacing['2xl'] }]}>
                    <View style={[styles.desktopPrimaryCol, { gap: spacing['2xl'] }]}>
                      {clinicFilter === 'visits' ? consultationsSection : documentFeedSections}
                    </View>
                    {(consultationsSection && clinicFilter !== 'visits') || insightsPanel ? (
                      <View style={[styles.desktopSideCol, { gap: spacing['2xl'] }]}>
                        {clinicFilter !== 'visits' ? consultationsSection : null}
                        {insightsPanel}
                      </View>
                    ) : null}
                  </View>
                ) : (
                  <View style={{ gap: spacing['2xl'] }}>
                    {consultationsSection}
                    {documentFeedSections}
                    {insightsPanel}
                  </View>
                )}
              </View>
            ) : (
              <View style={isDesktop ? [styles.desktopColumns, { gap: spacing['2xl'] }] : { gap: spacing.lg }}>
                {/* SEGMENT 1: MY UPLOADS */}
                <View style={isDesktop ? [styles.desktopPrimaryCol, { gap: spacing.lg }] : { gap: spacing.lg }}>
                  {!isDesktop ? (
                    <RecordsSyncBanner
                      patientId={patientId}
                      pendingCount={pendingUploadCount}
                      failedCount={failedUploadCount}
                      isSyncing={isRefreshingUploads}
                      onSync={() => void refreshUploads()}
                      onRetryFailed={() => void refreshUploads()}
                    />
                  ) : null}

                  {isLoadingUploads ? (
                    <RecordSkeletonList count={4} />
                  ) : filteredUploads.length === 0 ? (
                    <EmptyState
                      centered
                      icon="upload"
                      title={hasActiveSearch ? 'No Matching Uploads' : 'No Uploaded Records Yet'}
                      message={
                        hasActiveSearch
                          ? 'No uploaded files match your search keyword.'
                          : 'Upload lab results, prescriptions, vaccination cards, or IDs to keep all your records organized.'
                      }
                      actionLabel={hasActiveSearch ? 'Clear Search' : 'Add Health Record'}
                      onActionPress={() => {
                        if (hasActiveSearch) {
                          setSearchQuery('');
                        } else {
                          navigation.navigate('FilesUploadScreen');
                        }
                      }}
                    />
                  ) : (
                    <View style={{ gap: spacing.sm }}>
                      <View style={styles.sectionHeaderRow}>
                        <ThemedText variant="h3" accessibilityRole="header" style={editorialType.sectionTitle}>
                          Your Uploaded Files
                        </ThemedText>
                        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
                          {filteredUploads.length} {filteredUploads.length === 1 ? 'File' : 'Files'}
                        </ThemedText>
                      </View>
                      <View style={Platform.OS !== 'web' || isCompact ? { marginHorizontal: -layout.horizontalPadding } : undefined}>
                        {filteredUploads.map((file, index) => (
                          <MotionCardEnter key={file.id} index={index}>
                            <FileRow
                              item={file}
                              fullBleed={Platform.OS !== 'web' || isCompact}
                              showDivider={index < filteredUploads.length - 1}
                              onPress={() => {
                                if (isPatientTourSampleId(file.id)) return;
                                navigation.navigate('FileViewerScreen', {
                                  fileId: file.id,
                                  fileName: file.name,
                                  mimeType: file.mimeType,
                                });
                              }}
                              onRename={() => {
                                if (isPatientTourSampleId(file.id)) return;
                                setRenameTarget({ id: file.id, initialName: file.name });
                              }}
                              onShare={() => {
                                if (isPatientTourSampleId(file.id)) return;
                                handleShareFile(file.id, file.name);
                              }}
                              onDelete={async () => {
                                if (isPatientTourSampleId(file.id)) return;
                                const confirmed = await dialog.confirm({
                                  title: 'Delete Record',
                                  message: `Are you sure you want to delete ${file.name}?`,
                                  confirmLabel: 'Delete',
                                  destructive: true,
                                });
                                if (confirmed) {
                                  await deleteItem(patientId, file.id, getToken);
                                  await refreshUploads();
                                }
                              }}
                            />
                          </MotionCardEnter>
                        ))}
                      </View>
                    </View>
                  )}
                </View>

                {isDesktop ? (
                  <View style={[styles.desktopSideCol, { gap: spacing.lg }]}>
                    <RecordsSyncBanner
                      patientId={patientId}
                      pendingCount={pendingUploadCount}
                      failedCount={failedUploadCount}
                      isSyncing={isRefreshingUploads}
                      onSync={() => void refreshUploads()}
                      onRetryFailed={() => void refreshUploads()}
                    />
                    <View
                      style={{
                        backgroundColor: colors.surfaceSubtle,
                        borderRadius: radii.xl,
                        padding: spacing.lg,
                        gap: spacing.md,
                      }}
                    >
                      <ThemedText variant="caption" color="textMuted" style={editorialType.eyebrow}>
                        PERSONAL ARCHIVE
                      </ThemedText>
                      <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
                        Store outside PDFs, imaging scans, prescriptions, and certificates encrypted on this device and synced across sessions.
                      </ThemedText>
                      <Button
                        label="Add Record"
                        variant="outline"
                        size="sm"
                        shape="pill"
                        onPress={() => navigation.navigate('FilesUploadScreen')}
                      />
                    </View>
                  </View>
                ) : null}
              </View>
            )}
          </MotionTransitionStage>
        </View>
      </Animated.ScrollView>

      <LiveHomeOfflinePillBanner bottomOffset={!isWorkstation && isWeb ? 72 : 16} />

      <SearchModal
        visible={isSearchModalOpen}
        title="Search Health Records"
        placeholder="Search records, labs, prescriptions..."
        value={searchQuery}
        onClose={() => setIsSearchModalOpen(false)}
        onApply={(keyword) => {
          setSearchQuery(keyword);
          setIsSearchModalOpen(false);
        }}
      />

      {renameTarget ? (
        <RenameModal
          visible={Boolean(renameTarget)}
          initialName={renameTarget.initialName}
          onClose={() => setRenameTarget(null)}
          onSave={handleRenameSave}
        />
      ) : null}
    </RootWrapper>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    position: 'relative',
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    width: '100%',
    alignItems: 'center',
  },
  maxContainer: {
    width: '100%',
    maxWidth: SCREEN_MAX_WIDTH.content,
  },
  compactTitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  titleCol: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 180,
    minWidth: 0,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  docRow: {
    width: '100%',
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flexText: {
    flex: 1,
    minWidth: 0,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    flexShrink: 0,
  },
  overviewRibbon: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    width: '100%',
  },
  overviewCell: {
    gap: 2,
  },
  overviewCellWide: {
    flex: 1,
    minWidth: 110,
  },
  overviewCellCompact: {
    flexBasis: '46%',
    flexGrow: 1,
  },
  desktopColumns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    width: '100%',
  },
  desktopPrimaryCol: {
    flex: 7,
    minWidth: 0,
  },
  desktopSideCol: {
    flex: 4,
    minWidth: 280,
  },
  insightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
});
