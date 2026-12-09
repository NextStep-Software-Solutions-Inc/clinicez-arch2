import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import * as DocumentPicker from 'expo-document-picker';
import { typography as tokenTypography } from '@clinicez/design-tokens';
import {
  buildRenamedAttachmentFileName,
  MAX_ATTACHMENT_FILENAME_LENGTH,
  splitAttachmentFileName,
} from '@clinicez/comms-sdk/core';
import DetailScreenScaffold from '../../../components/layout/DetailScreenScaffold';
import Badge from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import Input from '../../../components/ui/Input';
import { AppIcon, type IconName } from '../../../components/ui/Icon';
import IconButton from '../../../components/ui/IconButton';
import { ResponsiveModal } from '../../../components/ui/ResponsiveModal';
import SearchBar from '../../../components/ui/SearchBar';
import { SkeletonCard } from '../../../components/ui/Skeleton';
import ThemedText from '../../../components/ui/ThemedText';
import FilterChipBar from '../../../components/ui/FilterChipBar';
import { editorialType } from '../../../constants/editorialTypography';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { useAuth } from '../../../contexts/AuthContext';
import { useBreakpoint } from '../../../hooks/useBreakpoint';
import {
  communicationsService,
  deduplicateEligibilityGrants,
  type CommsAttachmentReference,
  type MessageCategory,
  type PatientEligibilityGrantDto,
} from '../../../services/comms/communicationsService';
import {
  extractClipboardFiles,
  MAX_MESSAGE_ATTACHMENTS,
  normalizePastedFileName,
  validatePatientAttachment,
} from '../../../services/comms/attachmentUploadHelper';
import { dialog } from '../../../utils/dialog';

export { deduplicateEligibilityGrants };
export const MAX_SUBJECT_LENGTH = 100;
export const MAX_MESSAGE_LENGTH = 850;
export const MAX_COMBINED_CONTENT_LENGTH = 1000;

export const INQUIRY_CATEGORIES: { id: MessageCategory; label: string; icon: IconName }[] = [
  { id: 'PostVisitFollowUp', label: 'Medical / Follow-Up', icon: 'stethoscope' },
  { id: 'PrescriptionRefill', label: 'Prescriptions', icon: 'pill' },
  { id: 'LabResultQuestion', label: 'Lab Inquiry', icon: 'lab' },
  { id: 'Billing', label: 'Billing / HMO', icon: 'document' },
  { id: 'Scheduling', label: 'Scheduling', icon: 'calendar' },
  { id: 'Other', label: 'General', icon: 'chat' },
];

export default function NewMessageInquiryScreen() {
  const { colors, spacing, radii, typography } = useAppTheme();
  const resolvedTypography = typography ?? tokenTypography;
  const navigation = useNavigation<any>();
  const { getToken, internalPatientId } = useAuth();
  const mountedRef = useRef(true);

  // Emergency Gate State
  const [emergencyAcknowledged, setEmergencyAcknowledged] = useState<boolean | null>(null);
  const [emergencyBlocked, setEmergencyBlocked] = useState(false);

  // Form Fields
  const [grants, setGrants] = useState<PatientEligibilityGrantDto[]>([]);
  const [selectedGrantId, setSelectedGrantId] = useState<string | null>(null);
  const [selectedDependentId, setSelectedDependentId] = useState<string | null>(null);
  const [category, setCategory] = useState<MessageCategory>('PostVisitFollowUp');
  const [subject, setSubject] = useState('');
  const [messageText, setMessageText] = useState('');
  const [attachments, setAttachments] = useState<CommsAttachmentReference[]>([]);
  const [editingAttachmentKey, setEditingAttachmentKey] = useState<string | null>(null);
  const [editingAttachmentDraft, setEditingAttachmentDraft] = useState('');

  // Loading & Submission State (preserve hook order 0..14)
  const [isLoadingGrants, setIsLoadingGrants] = useState(true);
  const [grantsError, setGrantsError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploadingFile, setIsUploadingFile] = useState(false);
  const [isFacilityPickerOpen, setIsFacilityPickerOpen] = useState(false);
  const [facilitySearchQuery, setFacilitySearchQuery] = useState('');
  const attachmentsRef = useRef<CommsAttachmentReference[]>([]);
  attachmentsRef.current = attachments;
  const submittedRef = useRef(false);
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const { width, isCompact, isDesktop } = useBreakpoint();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (!submittedRef.current && attachmentsRef.current.length > 0) {
        for (const att of attachmentsRef.current) {
          if (att.attachmentId) {
            void Promise.resolve(
              communicationsService.deleteStagedAttachment?.(getTokenRef.current, att.attachmentId),
            ).catch(() => {});
          }
        }
      }
    };
  }, []);

  // Load Eligibility Grants
  const loadGrants = useCallback(async () => {
    setIsLoadingGrants(true);
    setGrantsError(null);
    try {
      const res = await communicationsService.getEligibilityGrants(getToken);
      if (!mountedRef.current) return;
      setGrants(res);
      setSelectedGrantId((prev) =>
        prev && res.some((g) => g.grantId === prev) ? prev : (res[0]?.grantId ?? null),
      );
    } catch (err: any) {
      console.warn('Failed to load eligibility grants:', err);
      if (!mountedRef.current) return;
      setGrants([]);
      setSelectedGrantId(null);
      setGrantsError(
        err?.message ?? 'Could not load your connected healthcare facilities. Please try again.',
      );
    } finally {
      if (mountedRef.current) {
        setIsLoadingGrants(false);
      }
    }
  }, [getToken]);

  useEffect(() => {
    loadGrants();
  }, [loadGrants]);

  // Dependent Options derived from grants
  const dependentOptions: { id: string | null; label: string }[] = useMemo(() => {
    const list: { id: string | null; label: string }[] = [
      { id: null, label: 'Me (Self)' },
    ];
    const seen = new Set<string>();
    for (const g of grants) {
      if (g.patientId && g.patientId !== internalPatientId && !seen.has(g.patientId)) {
        seen.add(g.patientId);
        list.push({ id: g.patientId, label: 'Linked Dependent' });
      }
    }
    return list;
  }, [grants, internalPatientId]);

  const targetPatientId = selectedDependentId ?? internalPatientId ?? null;

  const eligibleGrants = useMemo(() => {
    const scoped = targetPatientId
      ? grants.filter((g) => g.patientId === targetPatientId)
      : grants;
    return deduplicateEligibilityGrants(scoped);
  }, [grants, targetPatientId]);

  useEffect(() => {
    if (eligibleGrants.length === 0) {
      setSelectedGrantId(null);
      return;
    }
    if (!selectedGrantId || !eligibleGrants.some((g) => g.grantId === selectedGrantId)) {
      setSelectedGrantId(eligibleGrants[0].grantId);
    }
  }, [eligibleGrants, selectedGrantId]);

  // Selected active grant
  const activeGrant = useMemo(() => {
    return eligibleGrants.find((g) => g.grantId === selectedGrantId) ?? eligibleGrants[0] ?? null;
  }, [eligibleGrants, selectedGrantId]);

  const filteredFacilityGrants = useMemo(() => {
    const q = facilitySearchQuery.trim().toLowerCase();
    if (!q) return eligibleGrants;
    return eligibleGrants.filter(
      (g) =>
        g.facilityName.toLowerCase().includes(q) ||
        g.facilityType.toLowerCase().includes(q),
    );
  }, [eligibleGrants, facilitySearchQuery]);

  // Emergency Screening Handler
  const handleEmergencyAnswer = (isEmergency: boolean) => {
    if (isEmergency) {
      setEmergencyBlocked(true);
      setEmergencyAcknowledged(true);
    } else {
      setEmergencyBlocked(false);
      setEmergencyAcknowledged(false);
    }
  };

  const handleCallEmergency = () => {
    Linking.openURL('tel:911').catch(() => {
      dialog.alert('Emergency Contact', 'Please dial 911 or visit the nearest emergency room immediately.');
    });
  };

  const uploadQueueRef = useRef<Promise<void>>(Promise.resolve());

  // Pick & Upload Attachments (max 5 per message, max 15 MB each)
  const handlePickDocument = async () => {
    const remainingSlots = MAX_MESSAGE_ATTACHMENTS - attachmentsRef.current.length;
    if (remainingSlots <= 0) {
      dialog.alert(
        'Attachment Limit Reached',
        `You can attach up to ${MAX_MESSAGE_ATTACHMENTS} files per message.`,
      );
      return;
    }

    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['image/*', 'application/pdf'],
        copyToCacheDirectory: true,
        multiple: true,
      });

      if (result.canceled || !result.assets || result.assets.length === 0) return;

      const available = result.assets.slice(0, remainingSlots);
      if (result.assets.length > remainingSlots) {
        dialog.alert(
          'Attachment Limit Reached',
          `You can attach up to ${MAX_MESSAGE_ATTACHMENTS} files per message.`,
        );
      }

      setIsUploadingFile(true);
      for (const file of available) {
        const fileSize = file.size ?? file.file?.size;
        const mime = file.mimeType || file.file?.type || 'application/octet-stream';
        const validation = validatePatientAttachment({
          name: file.name,
          type: mime,
          size: fileSize,
        });
        if (!validation.ok) {
          dialog.alert(validation.title, validation.message);
          continue;
        }

        const uploaded = await communicationsService.uploadAttachment(getToken, {
          uri: file.uri,
          name: file.name,
          type: mime,
          size: fileSize,
          file: file.file,
        });

        setAttachments((prev) => {
          if (prev.length >= MAX_MESSAGE_ATTACHMENTS) return prev;
          const next = [...prev, uploaded];
          attachmentsRef.current = next;
          return next;
        });
      }
    } catch (err: any) {
      dialog.alert('Upload Failed', err?.message ?? 'Could not upload attachment.');
    } finally {
      setIsUploadingFile(false);
    }
  };

  const handlePastedMediaFiles = useCallback(
    (files: File[]) => {
      if (!files || files.length === 0) return;
      const run = async () => {
        const remainingSlots = MAX_MESSAGE_ATTACHMENTS - attachmentsRef.current.length;
        if (remainingSlots <= 0) {
          dialog.alert(
            'Attachment Limit Reached',
            `You can attach up to ${MAX_MESSAGE_ATTACHMENTS} files per message.`,
          );
          return;
        }

        const available = files.slice(0, remainingSlots);
        if (files.length > remainingSlots) {
          dialog.alert(
            'Attachment Limit Reached',
            `You can attach up to ${MAX_MESSAGE_ATTACHMENTS} files per message.`,
          );
        }

        if (mountedRef.current) setIsUploadingFile(true);
        try {
          for (let idx = 0; idx < available.length; idx += 1) {
            const browserFile = available[idx];
            const normalizedName = normalizePastedFileName(browserFile, idx);
            const mime = browserFile.type || 'application/octet-stream';
            const validation = validatePatientAttachment({
              name: normalizedName,
              type: mime,
              size: browserFile.size,
            });
            if (!validation.ok) {
              dialog.alert(validation.title, validation.message);
              continue;
            }

            const uploaded = await communicationsService.uploadAttachment(getTokenRef.current, {
              uri: '',
              name: normalizedName,
              type: mime,
              size: browserFile.size,
              file: browserFile,
            });

            if (!mountedRef.current) return;
            setAttachments((prev) => {
              if (prev.length >= MAX_MESSAGE_ATTACHMENTS) return prev;
              const next = [...prev, uploaded];
              attachmentsRef.current = next;
              return next;
            });
          }
        } catch (err: any) {
          dialog.alert('Upload Failed', err?.message ?? 'Could not upload pasted media.');
        } finally {
          if (mountedRef.current) setIsUploadingFile(false);
        }
      };

      uploadQueueRef.current = uploadQueueRef.current.then(run, run);
    },
    [],
  );

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || emergencyBlocked) {
      return;
    }
    const onPaste = (event: ClipboardEvent) => {
      const files = extractClipboardFiles(event.clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      handlePastedMediaFiles(files);
    };
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('paste', onPaste);
    };
  }, [emergencyBlocked, handlePastedMediaFiles]);

  const handleRemoveAttachment = (fileKey: string) => {
    const removed = attachments.find((a) => a.fileKey === fileKey);
    const remaining = attachments.filter((a) => a.fileKey !== fileKey);
    attachmentsRef.current = remaining;
    setAttachments(remaining);
    if (editingAttachmentKey === fileKey) {
      setEditingAttachmentKey(null);
      setEditingAttachmentDraft('');
    }
    if (removed?.attachmentId) {
      void Promise.resolve(
        communicationsService.deleteStagedAttachment?.(getToken, removed.attachmentId),
      ).catch(() => {});
    }
  };

  const handleStartRenameAttachment = (att: CommsAttachmentReference) => {
    const { baseName } = splitAttachmentFileName(att.fileName);
    setEditingAttachmentKey(att.fileKey);
    setEditingAttachmentDraft(baseName);
  };

  const handleConfirmRenameAttachment = (fileKey: string) => {
    setAttachments((prev) =>
      prev.map((a) =>
        a.fileKey === fileKey
          ? { ...a, fileName: buildRenamedAttachmentFileName(editingAttachmentDraft, a.fileName) }
          : a,
      ),
    );
    setEditingAttachmentKey(null);
    setEditingAttachmentDraft('');
  };

  const handleCancelRenameAttachment = () => {
    setEditingAttachmentKey(null);
    setEditingAttachmentDraft('');
  };

  const handleRenameKeyPress = (e: any, fileKey: string) => {
    const key = e.nativeEvent?.key;
    if (key === 'Enter') {
      if (typeof e.preventDefault === 'function') {
        e.preventDefault();
      }
      handleConfirmRenameAttachment(fileKey);
    } else if (key === 'Escape') {
      if (typeof e.preventDefault === 'function') {
        e.preventDefault();
      }
      handleCancelRenameAttachment();
    }
  };

  // Submit Inquiry
  const handleSubmit = async () => {
    if (emergencyBlocked || emergencyAcknowledged === true) {
      dialog.alert(
        'Emergency Protocol Active',
        'Inquiries cannot be submitted for emergency conditions. Please contact 911 or proceed to an emergency department.',
      );
      return;
    }

    if (emergencyAcknowledged === null) {
      dialog.alert('Screening Required', 'Please complete the emergency screening question first.');
      return;
    }

    if (!activeGrant) {
      dialog.alert(
        'No Connected Facility',
        'You must have an active connected healthcare facility before submitting an inquiry.',
      );
      return;
    }

    const trimmedMessage = messageText.trim();
    if (!trimmedMessage) {
      dialog.alert('Missing Message', 'Please describe your concern or question.');
      return;
    }

    const trimmedSubject = subject.trim();
    const formattedContent = trimmedSubject
      ? `[${trimmedSubject}]\n\n${trimmedMessage}`
      : trimmedMessage;

    if (formattedContent.length > MAX_COMBINED_CONTENT_LENGTH) {
      dialog.alert(
        'Message Too Long',
        `Your inquiry cannot exceed ${MAX_COMBINED_CONTENT_LENGTH} characters including the subject.`,
      );
      return;
    }

    const { tenantId, facilityId, facilityType, facilityName } = activeGrant;

    const resolvedAttachments = attachments.map((a) =>
      editingAttachmentKey && a.fileKey === editingAttachmentKey
        ? { ...a, fileName: buildRenamedAttachmentFileName(editingAttachmentDraft, a.fileName) }
        : a,
    );
    if (editingAttachmentKey) {
      setAttachments(resolvedAttachments);
      setEditingAttachmentKey(null);
      setEditingAttachmentDraft('');
    }

    const submitWithAttachments = async (attachments: CommsAttachmentReference[]) =>
      communicationsService.submitInquiry(getToken, {
        patientId: selectedDependentId ?? activeGrant.patientId ?? internalPatientId ?? undefined,
        tenantId,
        facilityId,
        facilityType,
        facilityName,
        category,
        contentText: formattedContent,
        isEmergencyConfirmed: false,
        attachments: attachments.length > 0 ? attachments : undefined,
        subject: trimmedSubject || undefined,
      });

    setIsSubmitting(true);
    try {
      const response = await submitWithAttachments(resolvedAttachments);

      if (response.isEmergencyRedirect) {
        dialog.alert(
          'Emergency Redirect',
          response.redirectMessage ??
            'This inquiry indicates an urgent condition. Please proceed to the nearest emergency room.',
        );
        return;
      }

      submittedRef.current = true;
      attachmentsRef.current = [];

      if (response.conversationId) {
        navigation.replace('Main', {
          screen: 'ConversationThreadScreen',
          params: {
            conversationId: response.conversationId,
            title: facilityName,
            scope: facilityType,
          },
        });
      } else {
        dialog.alert(
          'Inquiry Submitted',
          'Your inquiry has been submitted and is currently with the triage team.',
          [{ text: 'OK', onPress: () => navigation.goBack() }],
        );
      }
    } catch (err: any) {
      dialog.alert(
        'Submission Error',
        err?.firstMessage ?? err?.message ?? 'Failed to submit inquiry. Please try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const fluidHeroStyle: TextStyle =
    Platform.OS === 'web'
      ? ({
          fontSize: 'clamp(22px, 1.1rem + 1.5vw, 28px)',
          lineHeight: 'clamp(28px, 1.45rem + 1.8vw, 36px)',
        } as unknown as TextStyle)
      : (() => {
          const progress = Math.min(1, Math.max(0, (width - 320) / (768 - 320)));
          return {
            fontSize: Math.round(
              resolvedTypography.h2.fontSize +
                (resolvedTypography.h1.fontSize - resolvedTypography.h2.fontSize) * progress,
            ),
            lineHeight: Math.round(
              resolvedTypography.h2.lineHeight +
                (resolvedTypography.h1.lineHeight - resolvedTypography.h2.lineHeight) * progress,
            ),
          };
        })();

  const canSubmit =
    !isSubmitting &&
    !isLoadingGrants &&
    emergencyAcknowledged === false &&
    Boolean(activeGrant) &&
    Boolean(messageText.trim());

  const isNonEmergencyConfirmed = emergencyAcknowledged === false;

  const footerNode = emergencyBlocked ? (
    <View style={[styles.footerActions, { gap: spacing.sm }]}>
      <Button
        label="Change Answer"
        accessibilityLabel="Retract Emergency Answer"
        variant="outline"
        size="md"
        shape="pill"
        onPress={() => {
          setEmergencyBlocked(false);
          setEmergencyAcknowledged(null);
        }}
        style={isCompact ? styles.flex : styles.footerSecondaryBtn}
      />
      <Button
        label="Call 911"
        accessibilityLabel="Call 911 Emergency Now"
        variant="danger"
        size="md"
        shape="pill"
        icon="phone"
        onPress={handleCallEmergency}
        style={isCompact ? styles.flex : styles.footerPrimaryBtn}
      />
    </View>
  ) : (
    <View
      style={[
        isCompact ? styles.footerStack : styles.footerRow,
        { gap: isCompact ? spacing.sm : spacing.xl },
      ]}
    >
      <View style={[styles.footerScreeningWrap, !isCompact && styles.flex]}>
        <View style={[styles.footerScreeningHeader, { gap: spacing.sm }]}>
          <ThemedText variant="captionMedium" color="textMuted" style={editorialType.eyebrow}>
            MANDATORY EMERGENCY SCREENING
          </ThemedText>
          <Pressable
            testID="btn-report-emergency"
            onPress={() => handleEmergencyAnswer(true)}
            accessibilityRole="button"
            accessibilityLabel="Yes, I need emergency care"
            hitSlop={6}
            style={Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : undefined}
          >
            <ThemedText
              variant="captionMedium"
              color="emergencyText"
              style={editorialType.actionLabel}
            >
              Medical emergency?
            </ThemedText>
          </Pressable>
        </View>
        <Pressable
          testID="toggle-non-emergency-confirmation"
          onPress={() =>
            isNonEmergencyConfirmed
              ? setEmergencyAcknowledged(null)
              : handleEmergencyAnswer(false)
          }
          accessibilityRole="checkbox"
          accessibilityState={{ checked: isNonEmergencyConfirmed }}
          accessibilityLabel="Confirm this is not a medical emergency"
          {...(Platform.OS === 'web'
            ? ({ 'aria-checked': isNonEmergencyConfirmed } as Record<string, unknown>)
            : {})}
          style={({ pressed }) => [
            styles.footerTickRow,
            { opacity: pressed ? 0.8 : 1 },
            Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : undefined,
          ]}
        >
          <View
            style={[
              styles.tickBox,
              {
                borderColor: isNonEmergencyConfirmed ? colors.primary : colors.borderDark,
                backgroundColor: isNonEmergencyConfirmed ? colors.primary : colors.surface,
                borderRadius: radii.xs,
              },
            ]}
          >
            {isNonEmergencyConfirmed ? <AppIcon name="check" size={12} color="onPrimary" /> : null}
          </View>
          <ThemedText
            variant="caption"
            color={isNonEmergencyConfirmed ? 'text' : 'textSecondary'}
            style={[styles.flex, styles.footerScreeningDesc]}
          >
            I confirm this is not a medical emergency (no severe chest pain, shortness of breath, sudden numbness, or life-threatening symptoms).
          </ThemedText>
        </Pressable>
      </View>
      <Button
        label={isSubmitting ? 'Sending...' : 'Send Message'}
        variant="primary"
        size="lg"
        shape="pill"
        fullWidth={isCompact}
        disabled={!canSubmit}
        onPress={handleSubmit}
        style={!isCompact ? styles.footerPrimaryBtn : undefined}
      />
    </View>
  );

  const emergencyBlockedNode = (
    <View
      style={{
        borderRadius: radii.xl,
        backgroundColor: colors.emergencyBg,
        padding: spacing.lg,
        gap: spacing.xs,
      }}
    >
      <ThemedText variant="bodyMedium" color="emergencyText" style={editorialType.rowTitle}>
        Emergency Care Required
      </ThemedText>
      <ThemedText variant="small" color="emergencyText" style={editorialType.subtitle}>
        If you or the patient are experiencing severe chest pain, shortness of breath, sudden numbness, or life-threatening symptoms, do not submit this message. Call 911 or go to the nearest emergency department immediately.
      </ThemedText>
    </View>
  );

  const renderOptionGroup = (
    items: ReadonlyArray<{ key: string; label: string }>,
    selectedKey: string,
    onSelect: (key: string) => void,
  ) => {
    if (!isDesktop) {
      return (
        <FilterChipBar
          items={items}
          selectedKey={selectedKey}
          onSelect={onSelect}
          contentContainerStyle={{ paddingRight: spacing.sm }}
        />
      );
    }

    return (
      <View accessibilityRole="tablist" style={[styles.desktopOptionGrid, { gap: spacing.xs }]}>
        {items.map((item) => {
          const isActive = item.key === selectedKey;
          return (
            <Pressable
              key={item.key}
              onPress={() => onSelect(item.key)}
              accessibilityRole="tab"
              accessibilityLabel={item.label}
              accessibilityState={{ selected: isActive }}
              {...(Platform.OS === 'web'
                ? ({ 'aria-selected': isActive } as Record<string, unknown>)
                : {})}
              style={(s) => {
                const state = s as { pressed: boolean; hovered?: boolean };
                return [
                  styles.desktopOptionPill,
                  {
                    backgroundColor: isActive
                      ? colors.primary
                      : state.pressed
                        ? colors.surfaceHighlight
                        : state.hovered
                          ? colors.surfaceSubtle
                          : colors.card,
                    borderColor: isActive
                      ? colors.primary
                      : state.hovered
                        ? colors.borderDark
                        : colors.border,
                    borderRadius: radii.full,
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.xs + spacing.xxs,
                  },
                  Platform.OS === 'web'
                    ? ({
                        cursor: 'pointer',
                        transition: 'background-color 140ms ease, border-color 140ms ease',
                      } as unknown as ViewStyle)
                    : null,
                ];
              }}
            >
              <ThemedText
                variant="smallMedium"
                color={isActive ? 'onPrimary' : 'textSecondary'}
                style={isActive ? editorialType.actionLabel : editorialType.subtitle}
              >
                {item.label}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>
    );
  };

  const routingColumnNode = (
    <View style={{ gap: spacing.xl }}>

      {dependentOptions.length > 1 && (
        <View style={{ gap: spacing.xs }}>
          <ThemedText variant="captionMedium" color="textMuted" style={editorialType.eyebrow}>
            SENDING AS / ACTING FOR
          </ThemedText>
          {renderOptionGroup(
            dependentOptions.map((opt) => ({
              key: opt.id ?? 'self',
              label: opt.label,
            })),
            selectedDependentId ?? 'self',
            (id) => setSelectedDependentId(id === 'self' ? null : id),
          )}
        </View>
      )}

      <View style={{ gap: spacing.xs }}>
        <ThemedText variant="captionMedium" color="textMuted" style={editorialType.eyebrow}>
          DESTINATION FACILITY
        </ThemedText>

        {isLoadingGrants ? (
          <SkeletonCard />
        ) : grantsError ? (
          <View
            style={{
              backgroundColor: colors.warningBg,
              borderRadius: radii.lg,
              padding: spacing.lg,
              gap: spacing.xs,
            }}
          >
            <ThemedText variant="bodyMedium" color="warningText" style={editorialType.rowTitle}>
              Unable to Load Connected Facilities
            </ThemedText>
            <ThemedText variant="small" color="warningText" style={editorialType.subtitle}>
              {grantsError}
            </ThemedText>
            <View style={{ alignSelf: 'flex-start', marginTop: spacing.xs }}>
              <Button
                label="Retry"
                variant="outline"
                size="sm"
                shape="pill"
                onPress={loadGrants}
              />
            </View>
          </View>
        ) : eligibleGrants.length === 0 ? (
          <View
            style={{
              backgroundColor: colors.surfaceSubtle,
              borderRadius: radii.lg,
              padding: spacing.lg,
              gap: spacing.xs,
            }}
          >
            <ThemedText variant="bodyMedium" color="text" style={editorialType.rowTitle}>
              No Connected Facility Found
            </ThemedText>
            <ThemedText variant="small" color="textMuted" style={editorialType.subtitle}>
              You do not currently have an active communication eligibility grant with any clinic, pharmacy, or laboratory. Once a connected facility enables messaging for your care, it will appear here.
            </ThemedText>
          </View>
        ) : (
          <Pressable
            testID="select-destination-facility"
            accessibilityRole="button"
            accessibilityLabel="Select destination facility"
            onPress={() => {
              setFacilitySearchQuery('');
              setIsFacilityPickerOpen(true);
            }}
            style={(state) => {
              const interactive = state as typeof state & { hovered?: boolean };
              return [
                styles.facilitySelectTrigger,
                {
                  backgroundColor: interactive.pressed
                    ? colors.surfaceHighlight
                    : interactive.hovered
                      ? colors.surfaceSubtle
                      : colors.card,
                  borderColor: interactive.hovered ? colors.borderDark : colors.border,
                  borderRadius: radii.lg,
                  paddingHorizontal: spacing.md,
                  paddingVertical: spacing.sm + 2,
                },
                Platform.OS === 'web'
                  ? ({
                      cursor: 'pointer',
                      transition: 'background-color 140ms ease, border-color 140ms ease',
                    } as unknown as ViewStyle)
                  : null,
              ];
            }}
          >
            <View style={[styles.facilityIconTile, { backgroundColor: colors.primarySubtle, borderRadius: radii.md }]}>
              <AppIcon name="building" size={16} color="primaryText" />
            </View>
            <View style={styles.facilityTriggerTextCol}>
              <ThemedText variant="bodyMedium" color="text" numberOfLines={1} style={editorialType.rowTitle}>
                {activeGrant?.facilityName ?? 'Select facility'}
              </ThemedText>
              <View style={styles.facilityTriggerMetaRow}>
                {activeGrant?.facilityType ? (
                  <Badge
                    label={activeGrant.facilityType}
                    tone={
                      activeGrant.facilityType === 'Pharmacy'
                        ? 'purple'
                        : activeGrant.facilityType === 'Laboratory'
                          ? 'info'
                          : 'primary'
                    }
                    size="sm"
                  />
                ) : null}
                {eligibleGrants.length > 1 ? (
                  <ThemedText variant="caption" color="textMuted">
                    {eligibleGrants.length} connected
                  </ThemedText>
                ) : null}
              </View>
            </View>
            <AppIcon name="chevronDown" size={18} color="textMuted" />
          </Pressable>
        )}
      </View>

      <View style={{ gap: spacing.xs }}>
        <ThemedText variant="captionMedium" color="textMuted" style={editorialType.eyebrow}>
          INQUIRY CATEGORY
        </ThemedText>
        {renderOptionGroup(
          INQUIRY_CATEGORIES.map((c) => ({
            key: c.id,
            label: c.label,
          })),
          category,
          (id) => setCategory(id as MessageCategory),
        )}
      </View>
    </View>
  );

  const composeColumnNode = (
    <View style={{ gap: spacing.lg }}>
      <Input
        label="Subject / Topic (Optional)"
        placeholder="e.g. Follow-up regarding blood test results"
        value={subject}
        onChangeText={setSubject}
        maxLength={MAX_SUBJECT_LENGTH}
        containerStyle={{ marginBottom: 0 }}
      />

      <View style={{ gap: spacing.xs }}>
        <Input
          label="Message Details *"
          placeholder="Describe your symptoms, question, or inquiry clearly..."
          value={messageText}
          onChangeText={setMessageText}
          multiline
          numberOfLines={6}
          maxLength={MAX_MESSAGE_LENGTH}
          containerStyle={{ marginBottom: 0 }}
        />
        <View style={styles.charCountRow}>
          <ThemedText variant="caption" color="textMuted">
            {messageText.length} / {MAX_MESSAGE_LENGTH} characters
          </ThemedText>
        </View>
      </View>

      {/* Attached Files & Compact Square Upload Trigger */}
      <View style={{ gap: spacing.xs }}>
        <ThemedText variant="captionMedium" color="textMuted" style={editorialType.eyebrow}>
          ATTACHMENTS ({attachments.length}/{MAX_MESSAGE_ATTACHMENTS})
        </ThemedText>

        {attachments.length > 0 && (
          <View style={{ gap: spacing.xs }}>
            {attachments.map((att) => {
              const isEditing = editingAttachmentKey === att.fileKey;
              const { extension } = splitAttachmentFileName(att.fileName);
              const maxBaseLength = Math.max(
                1,
                MAX_ATTACHMENT_FILENAME_LENGTH - extension.length,
              );

              return (
                <View
                  key={att.fileKey}
                  style={[
                    styles.attachmentRow,
                    {
                      backgroundColor: isEditing ? colors.surface : colors.surfaceSubtle,
                      borderColor: isEditing ? colors.primary : colors.transparent,
                      borderWidth: isEditing ? 1 : 0,
                      borderRadius: radii.md,
                      padding: spacing.sm,
                    },
                  ]}
                >
                  <AppIcon name="document" size={16} color="primary" />
                  {isEditing ? (
                    <>
                      <TextInput
                        testID="input-rename-inquiry-attachment"
                        value={editingAttachmentDraft}
                        onChangeText={setEditingAttachmentDraft}
                        placeholder="File name"
                        placeholderTextColor={colors.textMuted}
                        maxLength={maxBaseLength}
                        autoFocus
                        onKeyPress={(e) => handleRenameKeyPress(e, att.fileKey)}
                        onSubmitEditing={() => handleConfirmRenameAttachment(att.fileKey)}
                        returnKeyType="done"
                        accessibilityLabel={`Edit filename for ${att.fileName}`}
                        style={[
                          styles.attachmentRenameInput,
                          resolvedTypography.small,
                          {
                            color: colors.text,
                            backgroundColor: colors.surfaceSubtle,
                            borderColor: colors.border,
                            borderRadius: radii.sm,
                            paddingHorizontal: spacing.sm,
                            paddingVertical: spacing.xs,
                          },
                        ]}
                      />
                      {extension ? (
                        <ThemedText
                          variant="captionMedium"
                          color="textMuted"
                          testID="inquiry-rename-attachment-ext"
                        >
                          {extension}
                        </ThemedText>
                      ) : null}
                      <IconButton
                        testID="btn-save-inquiry-attachment-rename"
                        icon="check"
                        color="primary"
                        accessibilityLabel={`Save filename for ${att.fileName}`}
                        hitSize={32}
                        onPress={() => handleConfirmRenameAttachment(att.fileKey)}
                      />
                      <IconButton
                        testID="btn-cancel-inquiry-attachment-rename"
                        icon="close"
                        color="textMuted"
                        accessibilityLabel={`Cancel renaming ${att.fileName}`}
                        hitSize={32}
                        onPress={handleCancelRenameAttachment}
                      />
                    </>
                  ) : (
                    <>
                      <Pressable
                        style={styles.flex}
                        onPress={() => handleStartRenameAttachment(att)}
                        accessibilityRole="button"
                        accessibilityLabel={`Rename ${att.fileName}`}
                      >
                        <ThemedText variant="smallMedium" numberOfLines={1}>
                          {att.fileName}
                        </ThemedText>
                      </Pressable>
                      <IconButton
                        testID={`btn-rename-inquiry-attachment-${att.fileKey}`}
                        icon="edit"
                        color="primary"
                        accessibilityLabel={`Rename ${att.fileName}`}
                        hitSize={32}
                        onPress={() => handleStartRenameAttachment(att)}
                      />
                      <IconButton
                        icon="trash"
                        accessibilityLabel="Remove file"
                        hitSize={32}
                        onPress={() => handleRemoveAttachment(att.fileKey)}
                      />
                    </>
                  )}
                </View>
              );
            })}
          </View>
        )}

        <View style={[styles.uploadTileRow, { gap: spacing.sm }]}>
          {isUploadingFile ? (
            <View
              testID="inquiry-uploading-tile"
              style={[
                styles.uploadSquareTile,
                styles.uploadSquareTileUploading,
                {
                  backgroundColor: colors.primarySubtle,
                  borderColor: colors.primaryBorder,
                  borderRadius: radii.lg,
                },
              ]}
              accessibilityLabel="Uploading attachment"
            >
              <View style={styles.uploadSquareIconStack}>
                <ActivityIndicator size="small" color={colors.primary} />
                <AppIcon name="upload" size={14} color="primaryText" />
              </View>
              <ThemedText variant="captionMedium" color="primaryText">
                Uploading
              </ThemedText>
            </View>
          ) : null}

          {attachments.length < MAX_MESSAGE_ATTACHMENTS ? (
            <Pressable
              testID="btn-add-inquiry-attachment"
              accessibilityRole="button"
              accessibilityLabel="Attach file"
              disabled={isUploadingFile}
              onPress={handlePickDocument}
              style={(state) => {
                const interactive = state as typeof state & { hovered?: boolean };
                return [
                  styles.uploadSquareTile,
                  styles.uploadSquareTileDashed,
                  {
                    backgroundColor: interactive.pressed
                      ? colors.surfaceHighlight
                      : interactive.hovered
                        ? colors.surfaceMuted
                        : colors.surfaceSubtle,
                    borderColor: interactive.hovered ? colors.primaryBorder : colors.borderDark,
                    borderRadius: radii.lg,
                    opacity: isUploadingFile ? 0.5 : 1,
                  },
                  Platform.OS === 'web'
                    ? ({ cursor: isUploadingFile ? 'not-allowed' : 'pointer' } as unknown as ViewStyle)
                    : null,
                ];
              }}
            >
              <AppIcon name="upload" size={20} color="primaryText" />
              <ThemedText variant="captionMedium" color="textSecondary">
                Add file
              </ThemedText>
            </Pressable>
          ) : null}
        </View>

        <ThemedText variant="caption" color="textMuted">
          {`Supported: JPG, PNG, PDF • Up to ${MAX_MESSAGE_ATTACHMENTS} files (15 MB max each)`}
        </ThemedText>
      </View>
    </View>
  );

  return (
    <DetailScreenScaffold
      headerTitle="New Message"
      headerSubtitle="Connected care team"
      maxWidth={isDesktop ? 1080 : 760}
      footer={footerNode}
    >
      <View style={styles.heroBlock}>
        <ThemedText variant="h1" style={[fluidHeroStyle, editorialType.hero]}>
          New Message
        </ThemedText>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          Send a non-emergency question or document directly to a connected healthcare facility.
        </ThemedText>
      </View>

      {emergencyBlocked ? emergencyBlockedNode : null}

      {!emergencyBlocked && (
        isDesktop ? (
          <View style={[styles.desktopColumns, { gap: spacing['2xl'] }]}>
            <View style={styles.desktopLeftCol}>{routingColumnNode}</View>
            <View style={styles.desktopRightCol}>{composeColumnNode}</View>
          </View>
        ) : (
          <View style={{ gap: spacing['2xl'] }}>
            {routingColumnNode}
            <View style={[styles.sectionDivider, { backgroundColor: colors.borderLight }]} />
            {composeColumnNode}
          </View>
        )
      )}

      <ResponsiveModal
        visible={isFacilityPickerOpen}
        onClose={() => setIsFacilityPickerOpen(false)}
        title="Destination Facility"
        subtitle="Choose the connected facility to receive your inquiry"
        testID="modal-destination-facility-picker"
      >
        <View style={{ gap: spacing.md }}>
          {eligibleGrants.length > 3 ? (
            <SearchBar
              value={facilitySearchQuery}
              onChangeText={setFacilitySearchQuery}
              placeholder="Search clinics, pharmacies, or labs..."
              size="sm"
              inputTestID="input-search-destination-facility"
            />
          ) : null}

          <View style={{ gap: spacing.xs }}>
            {filteredFacilityGrants.length === 0 ? (
              <ThemedText variant="small" color="textMuted" style={{ textAlign: 'center', paddingVertical: spacing.lg }}>
                No matching connected facilities found.
              </ThemedText>
            ) : (
              filteredFacilityGrants.map((grant) => {
                const isSelected = grant.grantId === activeGrant?.grantId;
                return (
                  <Pressable
                    key={grant.grantId}
                    testID={`facility-option-${grant.grantId}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    accessibilityLabel={`${grant.facilityName} (${grant.facilityType})`}
                    onPress={() => {
                      setSelectedGrantId(grant.grantId);
                      setIsFacilityPickerOpen(false);
                    }}
                    style={(state) => {
                      const interactive = state as typeof state & { hovered?: boolean };
                      return [
                        styles.facilityModalOption,
                        {
                          backgroundColor: isSelected
                            ? colors.primarySubtle
                            : interactive.hovered
                              ? colors.surfaceSubtle
                              : colors.card,
                          borderColor: isSelected ? colors.primaryBorder : colors.border,
                          borderRadius: radii.lg,
                          padding: spacing.md,
                        },
                      ];
                    }}
                  >
                    <View style={[styles.facilityIconTile, { backgroundColor: isSelected ? colors.primaryLight : colors.surfaceSubtle, borderRadius: radii.md }]}>
                      <AppIcon
                        name="building"
                        size={16}
                        color={isSelected ? 'primaryText' : 'textSecondary'}
                      />
                    </View>
                    <View style={styles.facilityTriggerTextCol}>
                      <ThemedText variant="bodyMedium" color="text" numberOfLines={2}>
                        {grant.facilityName}
                      </ThemedText>
                      <Badge
                        label={grant.facilityType}
                        tone={
                          grant.facilityType === 'Pharmacy'
                            ? 'purple'
                            : grant.facilityType === 'Laboratory'
                              ? 'info'
                              : 'neutral'
                        }
                        size="sm"
                      />
                    </View>
                    {isSelected ? (
                      <AppIcon name="check" size={18} color="primaryText" />
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </View>
        </View>
      </ResponsiveModal>
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  heroBlock: {
    gap: 4,
  },
  flex: {
    flex: 1,
  },
  sectionDivider: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  desktopColumns: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    width: '100%',
  },
  desktopLeftCol: {
    flex: 5,
    minWidth: 0,
  },
  desktopRightCol: {
    flex: 7,
    minWidth: 0,
  },
  desktopOptionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  desktopOptionPill: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  footerStack: {
    width: '100%',
  },
  footerScreeningWrap: {
    gap: 6,
    minWidth: 0,
  },
  footerScreeningHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footerTickRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  tickBox: {
    width: 20,
    height: 20,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
    flexShrink: 0,
  },
  footerScreeningDesc: {
    lineHeight: 17,
  },
  footerActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    width: '100%',
  },
  footerPrimaryBtn: {
    minWidth: 180,
    flexShrink: 0,
  },
  footerSecondaryBtn: {
    minWidth: 150,
  },
  charCountRow: {
    alignItems: 'flex-end',
  },
  attachmentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  attachmentRenameInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 34,
    borderWidth: 1,
  },
  facilitySelectTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    gap: 12,
    width: '100%',
  },
  facilityIconTile: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  facilityTriggerTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  facilityTriggerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  facilityModalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    gap: 12,
    width: '100%',
  },
  uploadTileRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  uploadSquareTile: {
    width: 78,
    height: 78,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  uploadSquareTileDashed: {
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  uploadSquareTileUploading: {
    borderWidth: 1,
  },
  uploadSquareIconStack: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
});
