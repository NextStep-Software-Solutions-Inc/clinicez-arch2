import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Animated, View, StyleSheet, Pressable, ScrollView, Platform, type ViewStyle } from 'react-native';
import { useConversation, useSendMessage, useComms } from '@clinicez/comms-sdk/react';
import {
  AttachmentHelper,
  SUPPORTED_DOCUMENT_ACCEPT,
  SUPPORTED_DOCUMENT_MIME_TYPES,
  SUPPORTED_IMAGE_ACCEPT,
  SUPPORTED_IMAGE_MIME_TYPES,
  formatMessageCategory,
  getClosedConversationLabel,
  isConversationClosed,
  isLegacyRawCategoryInquiryTitle,
  resolveConversationDisplayTitle,
  resolvePatientParticipantName,
} from '@clinicez/comms-sdk/core';
import { AttachmentPreviewModal, MessageThread } from '@clinicez/comms-sdk/native-ui';
import type {
  AttachmentPreviewData,
  ThreadAttachment,
  ThreadMessage,
} from '@clinicez/comms-sdk/native-ui';
import ThemedText from '../ui/ThemedText';
import Icon from '../ui/Icon';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Chip from '../ui/Chip';
import Input from '../ui/Input';
import SearchBar from '../ui/SearchBar';
import Skeleton from '../ui/Skeleton';
import StaffAvatar, { findStaffAvatarUrl } from '../profile/StaffAvatar';
import { useStaff, formatStaffName } from '../../context/StaffContext';
import { useAuth } from '../../context/AuthContext';
import { getActiveThemeState, subscribeActiveTheme, theme } from '../../constants/theme';
import { motionDurations, prefersReducedMotion } from '../../constants/motion';
import { notify } from '../../utils/feedback';
import { sanitizeToastText } from '../../utils/toastContent';
import { getCommsApiBaseUrl } from '../../services/commsUrl';
import type { ConversationDto } from '@clinicez/comms-sdk/core';

interface ThreadParticipantLike {
  id?: string | null;
  userId?: string | null;
  participantId?: string | null;
  displayName?: string | null;
  name?: string | null;
  role?: string | null;
  leftAtUtc?: string | null;
  leftAt?: string | null;
  isMuted?: boolean;
}

export interface PinnedAlertItem {
  id: string;
  label: string;
  details?: string;
  severity?: 'Emergency' | 'Urgent' | 'Routine';
}

export interface ClinicActiveThreadProps {
  conversationId: string;
  initialConversation?: ConversationDto;
  onBack: () => void;
  currentUserId?: string;
  onOpenPatientChart?: (patientId: string) => void;
  initialActionMenuOpen?: boolean;
  pinnedAlerts?: PinnedAlertItem[] | null;
  onDeleteConversation?: (conversationId: string) => void;
  onCloseAndArchive?: (conversationId: string) => void;
  onReopenConversation?: (conversation: ConversationDto) => Promise<void> | void;
  onConversationRenamed?: (nextTitle: string) => void;
  isMuted?: boolean;
  onToggleMute?: (nextMuted: boolean) => Promise<void> | void;
  /** When true, parent host already triggers mark-read on thread open so mount avoids a duplicate POST .../read. */
  skipAutoMarkRead?: boolean;
}

const SPEED_RESPONSE_PILLS = [
  '+ Vitals Charted',
  '+ Bedside Now',
  '+ Lab Requested',
  '+ On My Way',
];

const LIVE_WAVEFORM_BAR_COUNT = 64;

function getCategoryLabel(scope?: string, category?: string | null): string {
  if (category && category.trim()) {
    return formatMessageCategory(category, 'clinical');
  }
  switch (scope) {
    case 'PatientFacility':
      return 'Patient Request';
    case 'StaffContext':
    case 'PatientContext':
      return 'Care Team';
    case 'Direct':
      return 'Direct';
    case 'Facility':
      return 'Facility Channel';
    default:
      return scope || 'Facility Channel';
  }
}

function getDefaultChannelTitle(scope?: string): string {
  switch (scope) {
    case 'PatientFacility':
      return 'Patient Request';
    case 'StaffContext':
    case 'PatientContext':
      return 'Care Team';
    case 'Direct':
      return 'Direct Message';
    case 'Facility':
      return 'Facility Channel';
    default:
      return scope ? `${scope} Channel` : 'Facility Channel';
  }
}

function getActiveThemeSnapshot(): string {
  const s = getActiveThemeState();
  return `${s.brandColorHex}|${s.clinicBrandColorHex}|${s.userBrandColorHex ?? ''}|${s.scheme}`;
}

async function extractCommsErrorMessage(res: Response, fallback: string): Promise<string> {
  const raw = await res.text().catch(() => '');
  if (!raw.trim()) return fallback;
  try {
    const parsed = JSON.parse(raw) as {
      detail?: string;
      message?: string;
      title?: string;
      errors?: Array<{ message?: string }>;
    };
    const candidate =
      parsed.detail ||
      parsed.message ||
      parsed.errors?.[0]?.message ||
      parsed.title ||
      '';
    const cleaned = sanitizeToastText(candidate);
    if (cleaned) return cleaned;
  } catch {
    // Non-JSON response (e.g. reverse proxy HTML or plain-text diagnostics)
    const cleaned = sanitizeToastText(raw);
    if (cleaned && cleaned.length <= 220 && !/^Request failed due to a server error/i.test(cleaned)) {
      return cleaned;
    }
  }
  return fallback;
}

interface AnimatedInternalNoteToggleProps {
  isInternal: boolean;
  onToggle: () => void;
}

function AnimatedInternalNoteToggle({ isInternal, onToggle }: AnimatedInternalNoteToggleProps) {
  const expandAnim = useRef(new Animated.Value(isInternal ? 1 : 0)).current;

  useEffect(() => {
    const target = isInternal ? 1 : 0;
    if (prefersReducedMotion() || typeof Animated.timing !== 'function') {
      if (typeof expandAnim.setValue === 'function') expandAnim.setValue(target);
      return;
    }
    Animated.timing(expandAnim, {
      toValue: target,
      duration: motionDurations.base,
      easing: (t: number) => 1 - Math.pow(1 - t, 3),
      useNativeDriver: false,
    }).start();
  }, [expandAnim, isInternal]);

  const canInterpolate = typeof expandAnim.interpolate === 'function';
  const suffixMaxWidth = canInterpolate
    ? expandAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0, 88],
      })
    : isInternal
      ? 88
      : 0;
  const suffixMarginLeft = canInterpolate
    ? expandAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0, 4],
      })
    : isInternal
      ? 4
      : 0;
  const suffixOpacity = canInterpolate
    ? expandAnim.interpolate({
        inputRange: [0, 0.35, 1],
        outputRange: [0, 0, 1],
      })
    : isInternal
      ? 1
      : 0;

  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="button"
      accessibilityState={{ selected: isInternal }}
      accessibilityLabel="Toggle internal staff note"
      testID="btn-toggle-internal-note"
      style={(state: any) => [
        {
          flexDirection: 'row',
          alignItems: 'center',
          height: theme.sizes.controlSm,
          paddingHorizontal: theme.spacing.sm,
          borderRadius: theme.radii.full,
          borderWidth: theme.sizes.borderWidth,
          borderColor: isInternal ? theme.colors.warningBorder : theme.colors.border,
          backgroundColor: isInternal
            ? theme.colors.warningBg
            : state.hovered
              ? theme.colors.surfaceMuted
              : theme.colors.surface,
          ...(Platform.OS === 'web'
            ? ({
                outlineStyle: 'none',
                cursor: 'pointer',
                transition: 'background-color 180ms ease, border-color 180ms ease',
              } as unknown as ViewStyle)
            : {}),
        },
        state.pressed && { opacity: 0.84 },
      ]}
    >
      <View style={{ marginRight: 5 }}>
        <Icon
          name="lock"
          size={13}
          color={isInternal ? theme.colors.warningText : theme.colors.textSecondary}
        />
      </View>
      <ThemedText
        variant="captionBold"
        color={isInternal ? theme.colors.warningText : theme.colors.textSecondary}
        numberOfLines={1}
      >
        Note
      </ThemedText>
      <Animated.View
        style={{
          maxWidth: suffixMaxWidth as any,
          marginLeft: suffixMarginLeft as any,
          opacity: suffixOpacity as any,
          overflow: 'hidden',
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        <ThemedText
          variant="captionBold"
          color={theme.colors.warningText}
          numberOfLines={1}
          style={Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : undefined}
        >
          (Staff Only)
        </ThemedText>
      </Animated.View>
    </Pressable>
  );
}

export default function ClinicActiveThread({
  conversationId,
  initialConversation,
  onBack,
  currentUserId,
  onOpenPatientChart,
  initialActionMenuOpen,
  pinnedAlerts,
  onDeleteConversation,
  onCloseAndArchive,
  onReopenConversation,
  onConversationRenamed,
  isMuted: isMutedProp,
  onToggleMute,
  skipAutoMarkRead = false,
}: ClinicActiveThreadProps) {
  const themeSnapshot = useSyncExternalStore(
    subscribeActiveTheme,
    getActiveThemeSnapshot,
    getActiveThemeSnapshot,
  );
  const resolvedCommsColors = useMemo(() => getActiveThemeState().resolvedColors, [themeSnapshot]);
  const styles = useMemo(() => createStyles(), [themeSnapshot]);

  const {
    conversation: hookConv,
    messages,
    isLoading,
    isLoadingEarlier,
    hasEarlierMessages,
    error,
    loadEarlierMessages,
    acknowledgeMessage,
    markAsRead,
  } = useConversation(conversationId, { markAsReadOnMount: false });
  const [reopenedConversation, setReopenedConversation] = useState<ConversationDto | null>(null);
  const [isReopening, setIsReopening] = useState(false);

  const effectiveHookConv =
    reopenedConversation && reopenedConversation.id === conversationId
      ? reopenedConversation
      : hookConv;
  const conversation = effectiveHookConv || initialConversation || null;
  const { sendMessage, resendMessage } = useSendMessage();
  const comms = useComms();
  const { staff } = useStaff();
  const auth = useAuth();
  const effectiveUserId = currentUserId || auth?.user?.id || '';

  // Active Member List State
  const [members, setMembers] = useState<Array<{ id: string; name: string; role: string }>>([
    { id: effectiveUserId, name: auth?.user?.name || '', role: auth?.user?.role || 'Clinician' },
  ]);

  // Synchronize members from conversation participants whenever loaded or updated
  useEffect(() => {
    const nextMembers =
      conversation?.participants && conversation.participants.length > 0
        ? conversation.participants
            .filter((p: ThreadParticipantLike) => !p.leftAtUtc && !p.leftAt)
            .map((p: ThreadParticipantLike) => {
              const participantId = p.participantId || p.userId || p.id || '';
              const staffMatch = staff.find((s) => s.id === participantId);
              const resolvedName =
                p.displayName && p.displayName !== 'Staff'
                  ? p.displayName
                  : staffMatch
                    ? formatStaffName(staffMatch)
                    : p.displayName || participantId;
              return {
                id: participantId,
                name: resolvedName,
                role: p.role || (staffMatch?.role ?? 'Clinician'),
              };
            })
        : [
            {
              id: effectiveUserId,
              name: auth?.user?.name || '',
              role: auth?.user?.role || 'Clinician',
            },
          ];

    setMembers((prev) => {
      if (
        prev.length === nextMembers.length &&
        prev.every(
          (m, idx) =>
            m.id === nextMembers[idx].id &&
            m.name === nextMembers[idx].name &&
            m.role === nextMembers[idx].role,
        )
      ) {
        return prev;
      }
      return nextMembers;
    });
  }, [conversationId, conversation?.participants, staff, effectiveUserId, auth?.user?.name, auth?.user?.role]);

  // Header and View State (scoped by conversationId to prevent stale title leakage across thread switches)
  const [customTitleEntry, setCustomTitleEntry] = useState<{ conversationId: string; title: string } | null>(null);
  const customTitle = customTitleEntry?.conversationId === conversationId ? customTitleEntry.title : null;
  const rawTitle = customTitle ?? conversation?.title ?? initialConversation?.title ?? '';
  const isGenericPlaceholder =
    !rawTitle.trim() ||
    rawTitle.trim().toLowerCase() === 'conversation' ||
    isLegacyRawCategoryInquiryTitle(rawTitle);
  const resolvedTitle = useMemo(() => {
    const raw = conversation || initialConversation;
    if (!raw) return '';
    const mergedParticipants = [
      ...(raw.participants || []),
      ...members.map((m) => ({
        id: m.id,
        participantId: m.id,
        userId: m.id,
        displayName: m.name,
        name: m.name,
        role: m.role,
      })),
    ];
    const uniqueParticipants = Array.from(
      new Map(mergedParticipants.map((p) => [p.participantId || p.userId || p.id, p])).values()
    );
    const enriched = {
      ...raw,
      participants: uniqueParticipants,
    };
    return resolveConversationDisplayTitle(
      enriched,
      effectiveUserId,
      auth?.user?.name,
      (p) => {
        const participantId = p.participantId || p.userId || p.id;
        const staffMatch = staff.find((s) => s.id === participantId);
        return staffMatch ? formatStaffName(staffMatch) : null;
      },
    );
  }, [conversation, initialConversation, members, effectiveUserId, auth?.user?.name, staff]);
  const activeTitle = customTitle ?? (
    isGenericPlaceholder
      ? (resolvedTitle || getDefaultChannelTitle(conversation?.scope || initialConversation?.scope))
      : rawTitle.trim()
  );
  const [privacyBlur, setPrivacyBlur] = useState(false);
  const hasNewerReopenState = Boolean(
    effectiveHookConv &&
      ((reopenedConversation && reopenedConversation.id === conversationId) ||
        (initialConversation &&
          (effectiveHookConv.reopenCount ?? 0) > (initialConversation.reopenCount ?? 0))),
  );
  const isClosed = hasNewerReopenState
    ? isConversationClosed(effectiveHookConv)
    : isConversationClosed(effectiveHookConv) || isConversationClosed(initialConversation);
  const closedSource = isConversationClosed(effectiveHookConv)
    ? effectiveHookConv
    : initialConversation;
  const isExplicitlyArchived =
    closedSource?.status === 'Closed' && !closedSource?.triageDisposition;
  const closedStatusLabel = getClosedConversationLabel(closedSource);
  const closedBadgeText = isExplicitlyArchived
    ? 'Closed / Archived'
    : `Closed (${closedStatusLabel})`;
  const closedBannerText = isExplicitlyArchived
    ? 'This conversation is closed and archived. Message history is read-only.'
    : `Conversation closed (${closedStatusLabel}). Message history is read-only.`;
  const resolvedPatientId =
    closedSource?.patientId ||
    (closedSource?.scope === 'PatientFacility' && closedSource?.contextType === 'Patient'
      ? closedSource.contextId
      : null);
  const isGrantExpired = Boolean(
    closedSource?.grantWindowEndUtc &&
      !Number.isNaN(new Date(closedSource.grantWindowEndUtc).getTime()) &&
      new Date(closedSource.grantWindowEndUtc).getTime() < Date.now(),
  );
  const canReopen = Boolean(
    isClosed &&
      closedSource?.scope === 'PatientFacility' &&
      resolvedPatientId &&
      (closedSource?.reopenCount ?? 0) < 1 &&
      !isGrantExpired,
  );
  const canRecoverArchive = Boolean(
    isClosed && closedSource?.scope !== 'PatientFacility',
  );
  const resolvedParticipantMuted = useMemo(() => {
    const participants = conversation?.participants as ThreadParticipantLike[] | undefined;
    const self = participants?.find(
      (p) => (p.participantId || p.userId || p.id) === effectiveUserId,
    );
    if (typeof self?.isMuted === 'boolean') return self.isMuted;
    const convMuted = (conversation as { isMuted?: boolean } | null)?.isMuted;
    return typeof convMuted === 'boolean' ? convMuted : undefined;
  }, [conversation, effectiveUserId]);
  const [isMuted, setIsMuted] = useState<boolean>(
    () => isMutedProp ?? resolvedParticipantMuted ?? false,
  );

  useEffect(() => {
    if (typeof isMutedProp === 'boolean') {
      setIsMuted(isMutedProp);
    } else if (typeof resolvedParticipantMuted === 'boolean') {
      setIsMuted(resolvedParticipantMuted);
    }
  }, [isMutedProp, resolvedParticipantMuted]);

  // Search State
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Modals State
  const [isRenameModalOpen, setIsRenameModalOpen] = useState(false);
  const [renameInput, setRenameInput] = useState('');
  const [isActionMenuOpen, setIsActionMenuOpen] = useState(initialActionMenuOpen ?? false);
  const [isMembersModalOpen, setIsMembersModalOpen] = useState(false);
  const [memberSearchQuery, setMemberSearchQuery] = useState('');
  const [isHandoffModalOpen, setIsHandoffModalOpen] = useState(false);
  const [handoffInstructions, setHandoffInstructions] = useState('');
  const [isArchiveConfirmOpen, setIsArchiveConfirmOpen] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [isAttachMenuOpen, setIsAttachMenuOpen] = useState(false);
  const attachPickResolverRef = useRef<
    ((att: ThreadAttachment | ThreadAttachment[] | null) => void) | null
  >(null);
  const [previewAttachment, setPreviewAttachment] = useState<ThreadAttachment | null>(null);

  // Voice Recording State (Real-Time Web Audio AnalyserNode Waveform)
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [isUploadingVoice, setIsUploadingVoice] = useState(false);
  const [recordingDurationSec, setRecordingDurationSec] = useState(0);
  const [recordingWaveform, setRecordingWaveform] = useState<number[]>(() =>
    Array(LIVE_WAVEFORM_BAR_COUNT).fill(0.14),
  );
  const mediaRecorderRef = useRef<any>(null);
  const mediaStreamRef = useRef<any>(null);
  const audioCtxRef = useRef<any>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const waveformTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingMimeRef = useRef<string>('audio/webm');
  const recordingDurationRef = useRef<number>(0);

  const cleanupVoiceRecorder = useCallback(() => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (waveformTimerRef.current) {
      clearInterval(waveformTimerRef.current);
      waveformTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close?.();
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      try {
        const tracks = mediaStreamRef.current.getTracks?.() ?? [];
        for (const t of tracks) t.stop?.();
      } catch {
        // ignore
      }
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    recordingChunksRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      cleanupVoiceRecorder();
    };
  }, [cleanupVoiceRecorder]);

  // Reset thread-scoped transient UI state whenever conversationId changes
  const prevConversationIdRef = useRef<string>(conversationId);
  useEffect(() => {
    if (prevConversationIdRef.current !== conversationId) {
      prevConversationIdRef.current = conversationId;
      cleanupVoiceRecorder();
      setIsRecordingVoice(false);
      setIsUploadingVoice(false);
      setRecordingDurationSec(0);
      setRecordingWaveform(Array(LIVE_WAVEFORM_BAR_COUNT).fill(0.14));
      setCustomTitleEntry(null);
      setIsSearchOpen(false);
      setSearchQuery('');
      setMemberSearchQuery('');
      setHandoffInstructions('');
      setPreviewAttachment(null);
      setIsActionMenuOpen(false);
      setIsRenameModalOpen(false);
      setRenameInput('');
      setIsMembersModalOpen(false);
      setIsHandoffModalOpen(false);
      setReopenedConversation(null);
    }
  }, [conversationId, cleanupVoiceRecorder]);

  // Deduplicate POST .../read calls by tracking last marked (conversationId, lastMessageSeq)
  const lastMarkedReadRef = useRef<{ conversationId: string; lastMessageSeq: number } | null>(null);
  const latestMessageSeq = useMemo(
    () => messages.reduce((max, m) => Math.max(max, m.seq ?? 0), conversation?.lastSeq ?? 0),
    [messages, conversation?.lastSeq],
  );

  useEffect(() => {
    if (!conversationId) return;
    const prev = lastMarkedReadRef.current;
    if (skipAutoMarkRead) {
      if (!prev || prev.conversationId !== conversationId) {
        lastMarkedReadRef.current = { conversationId, lastMessageSeq: latestMessageSeq };
      } else if (latestMessageSeq > prev.lastMessageSeq) {
        lastMarkedReadRef.current = { conversationId, lastMessageSeq: latestMessageSeq };
      }
      return;
    }

    if (prev && prev.conversationId === conversationId && prev.lastMessageSeq === latestMessageSeq) {
      return;
    }
    lastMarkedReadRef.current = { conversationId, lastMessageSeq: latestMessageSeq };
    if (typeof markAsRead === 'function') {
      void Promise.resolve(markAsRead()).catch(() => {});
    }
  }, [conversationId, latestMessageSeq, skipAutoMarkRead, markAsRead]);

  // When host handles initial mark-read, mark newly arriving incoming messages read once per seq
  useEffect(() => {
    if (!skipAutoMarkRead || !conversationId || !comms?.client?.events) return;
    const unsub = comms.client.events.on('messageReceived', (msg) => {
      if (msg?.conversationId !== conversationId) return;
      const isOwn = Boolean(msg?.senderId && effectiveUserId && msg.senderId === effectiveUserId);
      if (isOwn) return;
      const incomingSeq = msg?.seq ?? 0;
      const prev = lastMarkedReadRef.current;
      if (prev && prev.conversationId === conversationId && incomingSeq > 0 && incomingSeq <= prev.lastMessageSeq) {
        return;
      }
      lastMarkedReadRef.current = {
        conversationId,
        lastMessageSeq: Math.max(prev?.conversationId === conversationId ? prev.lastMessageSeq : 0, incomingSeq),
      };
      if (typeof markAsRead === 'function') {
        void Promise.resolve(markAsRead()).catch(() => {});
      }
    });
    return () => {
      unsub();
    };
  }, [skipAutoMarkRead, conversationId, comms?.client, effectiveUserId, markAsRead]);

  const getCommsAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    let ticket = comms?.activeTicket?.ticket;
    if (!ticket && comms?.refreshTicket) {
      try {
        const refreshed = await comms.refreshTicket();
        ticket = refreshed?.ticket;
      } catch {
        // ignore
      }
    }
    return {
      'Content-Type': 'application/json',
      ...(ticket ? { Authorization: `Bearer ${ticket}` } : {}),
    };
  }, [comms]);

  // Pinned Alerts & Clinical Orders Resolution (No fake hardcoded alerts)
  const activeAlerts = useMemo<PinnedAlertItem[]>(() => {
    if (pinnedAlerts === null) return [];
    if (Array.isArray(pinnedAlerts)) return pinnedAlerts;
    if (isLoading && !conversation) return [];
    if (!conversation && !pinnedAlerts) return [];
    if (conversation?.isEmergencyConfirmed || conversation?.priority === 'Emergency') {
      return [
        {
          id: 'alert-emergency',
          label: 'Emergency Alert',
          details: 'Immediate clinical attention required',
          severity: 'Emergency',
        },
      ];
    }
    return [];
  }, [pinnedAlerts, conversation, isLoading]);

  const handleSendMessage = useCallback(
    async (text: string, isInternal: boolean, attachments?: ThreadAttachment[]) => {
      if (isClosed) {
        notify.info('This conversation is closed. Reopen it to send new messages.');
        return;
      }
      await sendMessage({
        conversationId,
        contentText: text,
        visibility: isInternal ? 'Internal' : 'Public',
        attachments: attachments?.map((a) => ({
          attachmentId: a.attachmentId,
          fileKey: a.fileKey,
          fileName: a.fileName,
          contentType: a.contentType,
          sizeBytes: a.sizeBytes,
        })),
      });
    },
    [conversationId, isClosed, sendMessage],
  );

  const pickAndUploadFilteredAttachments = useCallback(
    async (category: 'image' | 'document'): Promise<ThreadAttachment[] | null> => {
      const MAX_ATTACHMENTS_PER_PICK = 10;
      try {
        type UploadCandidate = {
          input: Blob | File | { uri: string; name: string; type: string; size: number };
          fileName: string;
          size: number;
        };
        const candidates: UploadCandidate[] = [];

        if (Platform.OS === 'web' && typeof document !== 'undefined') {
          const pickedFiles = await new Promise<File[]>((resolve) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = category === 'image' ? SUPPORTED_IMAGE_ACCEPT : SUPPORTED_DOCUMENT_ACCEPT;
            input.multiple = true;
            input.style.display = 'none';

            let settled = false;
            const finish = (files: File[]) => {
              if (settled) return;
              settled = true;
              window.removeEventListener('focus', onWindowFocus);
              input.remove();
              resolve(files);
            };
            const onWindowFocus = () => {
              setTimeout(() => {
                if (!settled) {
                  finish(Array.from(input.files ?? []));
                }
              }, 350);
            };

            input.onchange = () => finish(Array.from(input.files ?? []));
            input.oncancel = () => finish([]);
            window.addEventListener('focus', onWindowFocus, { once: true });
            document.body.appendChild(input);
            input.click();
          });

          if (pickedFiles.length === 0) {
            return null;
          }
          for (const f of pickedFiles) {
            candidates.push({ input: f, fileName: f.name, size: f.size });
          }
        } else {
          const DocumentPicker = await import('expo-document-picker');
          const result = await DocumentPicker.getDocumentAsync({
            type:
              category === 'image'
                ? [...SUPPORTED_IMAGE_MIME_TYPES]
                : [...SUPPORTED_DOCUMENT_MIME_TYPES],
            copyToCacheDirectory: true,
            multiple: true,
          });

          if (result.canceled || !result.assets || result.assets.length === 0) {
            return null;
          }

          for (const file of result.assets) {
            const fileSize = file.size ?? file.file?.size ?? 0;
            const contentType = file.mimeType || file.file?.type || 'application/octet-stream';
            if (typeof Blob !== 'undefined' && file.file instanceof Blob) {
              candidates.push({ input: file.file, fileName: file.name, size: fileSize });
            } else {
              candidates.push({
                input: {
                  uri: file.uri,
                  name: file.name,
                  type: contentType,
                  size: fileSize,
                },
                fileName: file.name,
                size: fileSize,
              });
            }
          }
        }

        const limitedCandidates =
          candidates.length > MAX_ATTACHMENTS_PER_PICK
            ? candidates.slice(0, MAX_ATTACHMENTS_PER_PICK)
            : candidates;
        if (candidates.length > MAX_ATTACHMENTS_PER_PICK) {
          notify.info(
            `You can attach up to ${MAX_ATTACHMENTS_PER_PICK} files at a time. Uploading the first ${MAX_ATTACHMENTS_PER_PICK}.`,
          );
        }

        const maxAllowedBytes = AttachmentHelper.getMaxSizeBytesForCategory(category);
        const maxMb = Math.round(maxAllowedBytes / (1024 * 1024));
        const validCandidates: UploadCandidate[] = [];
        const rejectedReasons: string[] = [];

        for (const item of limitedCandidates) {
          if (item.size > maxAllowedBytes) {
            rejectedReasons.push(`${item.fileName} exceeds the ${maxMb} MB ${category} limit`);
          } else {
            validCandidates.push(item);
          }
        }

        if (validCandidates.length === 0) {
          notify.error(
            rejectedReasons[0] ||
              (category === 'image'
                ? `Selected image exceeds the ${maxMb} MB limit.`
                : `Selected document exceeds the ${maxMb} MB limit.`),
          );
          return null;
        }

        const base = getCommsApiBaseUrl().trim().replace(/\/+$/, '');
        const headers = await getCommsAuthHeaders();
        const ticket = headers.Authorization?.replace(/^Bearer\s+/i, '') ?? '';

        const uploadResults = await Promise.allSettled(
          validCandidates.map(async (item): Promise<ThreadAttachment> => {
            const uploaded = await AttachmentHelper.uploadAttachment(
              `${base}/api/v1/comms/attachments/upload`,
              item.input,
              item.fileName,
              ticket,
              undefined,
              category,
            );
            return {
              attachmentId: uploaded.attachmentId,
              fileKey: uploaded.fileKey,
              fileName: uploaded.fileName,
              contentType: uploaded.contentType,
              sizeBytes: uploaded.fileSizeBytes,
              isClean: uploaded.status === 'Clean',
            };
          }),
        );

        const attached: ThreadAttachment[] = [];
        for (let i = 0; i < uploadResults.length; i += 1) {
          const res = uploadResults[i];
          if (res.status === 'fulfilled') {
            attached.push(res.value);
          } else {
            const reason =
              res.reason instanceof Error ? res.reason.message : 'Upload failed';
            rejectedReasons.push(`${validCandidates[i].fileName}: ${reason}`);
          }
        }

        if (rejectedReasons.length > 0) {
          const summary =
            rejectedReasons.length === 1
              ? rejectedReasons[0]
              : `${rejectedReasons.length} files skipped (${rejectedReasons[0]})`;
          notify.error(summary);
        }

        return attached.length > 0 ? attached : null;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Could not upload attachments.';
        notify.error(msg);
        return null;
      }
    },
    [getCommsAuthHeaders],
  );

  const handleCloseAttachMenu = useCallback(() => {
    setIsAttachMenuOpen(false);
    if (attachPickResolverRef.current) {
      const resolve = attachPickResolverRef.current;
      attachPickResolverRef.current = null;
      resolve(null);
    }
  }, []);

  const handleSelectAttachmentCategory = useCallback(
    async (category: 'image' | 'document') => {
      setIsAttachMenuOpen(false);
      const resolve = attachPickResolverRef.current;
      attachPickResolverRef.current = null;
      const result = await pickAndUploadFilteredAttachments(category);
      resolve?.(result);
    },
    [pickAndUploadFilteredAttachments],
  );

  const handlePickAttachment = useCallback((): Promise<ThreadAttachment | ThreadAttachment[] | null> => {
    return new Promise<ThreadAttachment | ThreadAttachment[] | null>((resolve) => {
      if (attachPickResolverRef.current) {
        attachPickResolverRef.current(null);
      }
      attachPickResolverRef.current = resolve;
      setIsAttachMenuOpen(true);
    });
  }, []);

  const handleOpenAttachment = useCallback((att: ThreadAttachment) => {
    if (!att.attachmentId) {
      notify.info('Attachment is still syncing. Please try again in a moment.');
      return;
    }
    setPreviewAttachment(att);
  }, []);

  const fetchAttachmentVariant = useCallback(
    async (
      att: ThreadAttachment,
      variant?: 'thumbnail',
    ): Promise<AttachmentPreviewData> => {
      if (!att.attachmentId) {
        throw new Error('Attachment is still syncing. Please try again in a moment.');
      }

      const base = getCommsApiBaseUrl().trim().replace(/\/+$/, '');
      const headers = await getCommsAuthHeaders();
      const query = variant === 'thumbnail' ? '?variant=thumbnail&maxWidth=360' : '';
      const res = await fetch(
        `${base}/api/v1/comms/attachments/${att.attachmentId}/download${query}`,
        {
          method: 'GET',
          headers,
        },
      );
      if (!res.ok) {
        throw new Error(`Failed to download attachment (HTTP ${res.status})`);
      }
      const rawBlob = await res.blob();
      const responseMime = res.headers.get('content-type')?.split(';')[0]?.trim();
      const mimeType =
        variant === 'thumbnail'
          ? responseMime || rawBlob.type || 'image/webp'
          : att.contentType || responseMime || rawBlob.type || 'application/octet-stream';
      const typedBlob =
        rawBlob.type === mimeType ? rawBlob : new Blob([rawBlob], { type: mimeType });

      if (
        Platform.OS === 'web' &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        const objectUrl = URL.createObjectURL(typedBlob);
        return {
          uri: objectUrl,
          mimeType,
          fileName: att.fileName,
          sizeBytes: att.sizeBytes,
          blob: typedBlob,
          revoke: () => {
            if (typeof URL.revokeObjectURL === 'function') {
              URL.revokeObjectURL(objectUrl);
            }
          },
        };
      }

      const { File, Paths } = await import('expo-file-system');
      const safeName = (att.fileName || 'attachment').replace(/[^\w.\-_]/g, '_');
      const cacheName =
        variant === 'thumbnail'
          ? `thumb_${att.attachmentId}_${safeName}`
          : `full_${att.attachmentId}_${safeName}`;
      const targetFile = new File(Paths.cache, cacheName);
      let arrayBuffer: ArrayBuffer;
      if (typeof (typedBlob as { arrayBuffer?: () => Promise<ArrayBuffer> }).arrayBuffer === 'function') {
        arrayBuffer = await typedBlob.arrayBuffer();
      } else if (typeof FileReader !== 'undefined') {
        arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => {
            if (reader.result instanceof ArrayBuffer) {
              resolve(reader.result);
            } else {
              reject(new Error('Failed to read attachment bytes.'));
            }
          };
          reader.onerror = () => reject(reader.error ?? new Error('Failed to read attachment bytes.'));
          reader.readAsArrayBuffer(typedBlob);
        });
      } else {
        throw new Error('Binary attachment decoding is unavailable on this device.');
      }
      const bytes = new Uint8Array(arrayBuffer);
      if (typeof targetFile.create === 'function') {
        targetFile.create({ overwrite: true });
      }
      targetFile.write(bytes);
      return {
        uri: targetFile.uri,
        mimeType,
        fileName: att.fileName,
        sizeBytes: att.sizeBytes,
        blob: typedBlob,
      };
    },
    [getCommsAuthHeaders],
  );

  const handleLoadAttachmentPreview = useCallback(
    async (att: ThreadAttachment): Promise<AttachmentPreviewData> => {
      const base = getCommsApiBaseUrl().trim().replace(/\/+$/, '');
      const [preview, externalViewUrl] = await Promise.all([
        fetchAttachmentVariant(att),
        (async (): Promise<string | undefined> => {
          if (Platform.OS !== 'web' || !att.attachmentId) return undefined;
          try {
            const headers = await getCommsAuthHeaders();
            const res = await fetch(
              `${base}/api/v1/comms/attachments/${att.attachmentId}/view-link`,
              {
                method: 'POST',
                headers,
                credentials: 'include',
              },
            );
            if (!res.ok) return undefined;
            const data = (await res.json()) as { viewUrl?: string };
            if (!data?.viewUrl) return undefined;
            return data.viewUrl.startsWith('http://') || data.viewUrl.startsWith('https://')
              ? data.viewUrl
              : `${base}${data.viewUrl.startsWith('/') ? '' : '/'}${data.viewUrl}`;
          } catch {
            return undefined;
          }
        })(),
      ]);
      return externalViewUrl ? { ...preview, externalViewUrl } : preview;
    },
    [fetchAttachmentVariant, getCommsAuthHeaders],
  );

  const handleLoadAttachmentThumbnail = useCallback(
    (att: ThreadAttachment): Promise<AttachmentPreviewData> =>
      fetchAttachmentVariant(att, 'thumbnail'),
    [fetchAttachmentVariant],
  );

  const handleDownloadNativeAttachment = useCallback(
    async (att: ThreadAttachment, preview: AttachmentPreviewData) => {
      try {
        const Sharing = await import('expo-sharing');
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(preview.uri, {
            mimeType: preview.mimeType,
            dialogTitle: preview.fileName || att.fileName,
          });
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to open attachment.';
        notify.error(msg);
      }
    },
    [],
  );

  const handleDownloadAttachment = useCallback(
    async (att: ThreadAttachment) => {
      try {
        const preview = await handleLoadAttachmentPreview(att);
        if (Platform.OS === 'web' && typeof document !== 'undefined' && preview.uri) {
          const anchor = document.createElement('a');
          anchor.href = preview.uri;
          anchor.download = preview.fileName || att.fileName || 'attachment';
          anchor.style.display = 'none';
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
          setTimeout(() => {
            preview.revoke?.();
          }, 5000);
          return;
        }
        await handleDownloadNativeAttachment(att, preview);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to download attachment.';
        notify.error(msg);
      }
    },
    [handleLoadAttachmentPreview, handleDownloadNativeAttachment],
  );

  const handleStartVoiceRecording = useCallback(async () => {
    if (isClosed || isRecordingVoice || isUploadingVoice) return;
    if (
      Platform.OS !== 'web' ||
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof (globalThis as any).MediaRecorder !== 'function'
    ) {
      notify.info('Voice message recording requires a browser with microphone support.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const MediaRecorderCtor = (globalThis as any).MediaRecorder;
      const candidateMimes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ];
      const chosenMime =
        typeof MediaRecorderCtor.isTypeSupported === 'function'
          ? candidateMimes.find((m) => MediaRecorderCtor.isTypeSupported(m)) ?? 'audio/webm'
          : 'audio/webm';
      recordingMimeRef.current = chosenMime;
      recordingChunksRef.current = [];
      recordingDurationRef.current = 0;

      const recorder = new MediaRecorderCtor(stream, { mimeType: chosenMime });
      recorder.ondataavailable = (ev: any) => {
        if (ev?.data && ev.data.size > 0) {
          recordingChunksRef.current.push(ev.data);
        }
      };
      recorder.start(200);
      mediaRecorderRef.current = recorder;

      // Wire Web Audio AnalyserNode for high-precision, tightly-spaced real-time voice waveform
      const AudioCtxCtor =
        (globalThis as any).AudioContext || (globalThis as any).webkitAudioContext;
      if (typeof AudioCtxCtor === 'function') {
        try {
          const ctx = new AudioCtxCtor();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.32;
          source.connect(analyser);
          const dataArr = new Uint8Array(analyser.fftSize);

          waveformTimerRef.current = setInterval(() => {
            analyser.getByteTimeDomainData(dataArr);
            let sumSq = 0;
            let peak = 0;
            for (let i = 0; i < dataArr.length; i += 1) {
              const centered = (dataArr[i] - 128) / 128;
              const abs = Math.abs(centered);
              if (abs > peak) peak = abs;
              sumSq += centered * centered;
            }
            const rms = Math.sqrt(sumSq / Math.max(1, dataArr.length));
            // Blend RMS energy with peak transient so whispers and sharp speech both register accurately
            const energy = rms * 2.8 + peak * 0.55;
            const normalizedLevel = Math.max(0.12, Math.min(1, energy + 0.08));
            setRecordingWaveform((prev) => [...prev.slice(1), normalizedLevel]);
          }, 45);
        } catch {
          // Fallback gentle pulse if AudioContext cannot start
          waveformTimerRef.current = setInterval(() => {
            setRecordingWaveform((prev) => [...prev.slice(1), 0.2 + Math.random() * 0.45]);
          }, 80);
        }
      }

      recordingTimerRef.current = setInterval(() => {
        recordingDurationRef.current += 1;
        setRecordingDurationSec(recordingDurationRef.current);
      }, 1000);

      setRecordingDurationSec(0);
      setRecordingWaveform(Array(LIVE_WAVEFORM_BAR_COUNT).fill(0.14));
      setIsRecordingVoice(true);
    } catch (err: unknown) {
      cleanupVoiceRecorder();
      const msg =
        err instanceof Error && /denied|permission|notallowed/i.test(err.message)
          ? 'Microphone permission denied. Allow microphone access to record voice messages.'
          : 'Unable to access microphone for voice recording.';
      notify.error(msg);
    }
  }, [cleanupVoiceRecorder, isClosed, isRecordingVoice, isUploadingVoice]);

  const handleCancelVoiceRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.stop();
      } catch {
        // ignore
      }
    }
    cleanupVoiceRecorder();
    setIsRecordingVoice(false);
    setRecordingDurationSec(0);
    setRecordingWaveform(Array(LIVE_WAVEFORM_BAR_COUNT).fill(0.14));
  }, [cleanupVoiceRecorder]);

  const handleStopVoiceRecording = useCallback(async (): Promise<ThreadAttachment | null> => {
    const recorder = mediaRecorderRef.current;
    if (!recorder) {
      cleanupVoiceRecorder();
      setIsRecordingVoice(false);
      return null;
    }

    const durationSec = Math.max(1, recordingDurationRef.current);
    const mimeRaw = recordingMimeRef.current || 'audio/webm';
    const baseMime = mimeRaw.split(';')[0].trim().toLowerCase();
    const ext = baseMime.includes('ogg') ? '.ogg' : baseMime.includes('mp4') ? '.m4a' : '.webm';
    const mins = Math.floor(durationSec / 60);
    const secs = durationSec % 60;
    const durationTag = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
    const fileName = `Voice Message (${durationTag})${ext}`;

    setIsUploadingVoice(true);
    try {
      const recordedBlob = await new Promise<Blob>((resolve, reject) => {
        const finalize = () => {
          const chunks = recordingChunksRef.current;
          if (!chunks || chunks.length === 0) {
            reject(new Error('No audio data captured. Please try speaking again.'));
            return;
          }
          resolve(new Blob(chunks, { type: baseMime }));
        };
        if (recorder.state === 'inactive') {
          finalize();
          return;
        }
        recorder.onstop = finalize;
        recorder.onerror = () => reject(new Error('Voice recording failed.'));
        try {
          recorder.stop();
        } catch (err) {
          reject(err);
        }
      });

      const base = getCommsApiBaseUrl().trim().replace(/\/+$/, '');
      const headers = await getCommsAuthHeaders();
      const ticket = headers.Authorization?.replace(/^Bearer\s+/i, '') ?? '';

      const uploaded = await AttachmentHelper.uploadAttachment(
        `${base}/api/v1/comms/attachments/upload`,
        recordedBlob,
        fileName,
        ticket,
        undefined,
        'audio',
      );

      return {
        attachmentId: uploaded.attachmentId,
        fileKey: uploaded.fileKey,
        fileName: uploaded.fileName,
        contentType: uploaded.contentType,
        sizeBytes: uploaded.fileSizeBytes,
        isClean: uploaded.status === 'Clean',
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to upload voice message.';
      notify.error(msg);
      return null;
    } finally {
      cleanupVoiceRecorder();
      setIsUploadingVoice(false);
      setIsRecordingVoice(false);
      setRecordingDurationSec(0);
      setRecordingWaveform(Array(LIVE_WAVEFORM_BAR_COUNT).fill(0.14));
    }
  }, [cleanupVoiceRecorder, getCommsAuthHeaders]);

  const handleResend = useCallback(
    async (messageId: string) => {
      if (isClosed) {
        notify.info('This conversation is closed. Reopen it to resend messages.');
        return;
      }
      try {
        await resendMessage(messageId);
      } catch (err: unknown) {
        console.warn('Failed to resend message:', err);
      }
    },
    [isClosed, resendMessage],
  );

  const handleReopenConversation = useCallback(async () => {
    if ((!canReopen && !canRecoverArchive) || isReopening) return;
    if (canReopen && !resolvedPatientId) return;
    setIsReopening(true);
    try {
      const base = getCommsApiBaseUrl().trim().replace(/\/+$/, '');
      if (!base) {
        throw new Error('Communications service URL is not configured.');
      }
      const headers = await getCommsAuthHeaders();
      const payload = canReopen
        ? {
            patientId: resolvedPatientId,
            isEmergencyConfirmed: false,
            reason: 'Reopened by clinic staff for follow-up',
            isStaffReopen: true,
          }
        : {
            isEmergencyConfirmed: false,
            reason: 'Recovered from archive by clinic staff',
            isStaffReopen: true,
          };
      const res = await fetch(`${base}/api/v1/comms/conversations/${conversationId}/reopen`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errMessage = await extractCommsErrorMessage(
          res,
          canRecoverArchive
            ? `Failed to recover conversation from archive (HTTP ${res.status}).`
            : `Failed to reopen conversation (HTTP ${res.status}).`,
        );
        throw new Error(errMessage);
      }
      const reopenedDto = (await res.json()) as ConversationDto;
      setReopenedConversation(reopenedDto);
      setIsActionMenuOpen(false);
      comms?.client?.events?.emit?.('conversationUpdated', reopenedDto);
      comms?.client?.events?.emit?.('threadStateChanged', {
        conversationId,
        newStatus: reopenedDto.status,
        disposition: reopenedDto.triageDisposition ?? null,
        assignedStaffId: reopenedDto.assignedStaffId ?? null,
        assignedStaffName: reopenedDto.assignedStaffName ?? null,
      });
      await onReopenConversation?.(reopenedDto);
      notify.success(canRecoverArchive ? 'Conversation recovered from archive.' : 'Conversation reopened.');
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Failed to reopen conversation.';
      notify.error(errMsg);
    } finally {
      setIsReopening(false);
    }
  }, [
    canReopen,
    canRecoverArchive,
    isReopening,
    resolvedPatientId,
    getCommsAuthHeaders,
    conversationId,
    comms,
    onReopenConversation,
  ]);

  const resolvedPatientSenderName = useMemo(() => {
    const raw = conversation || initialConversation;
    if (raw?.scope !== 'PatientFacility') return null;
    const fromParticipant = resolvePatientParticipantName(raw.participants);
    if (fromParticipant) return fromParticipant;
    if (
      activeTitle &&
      activeTitle !== 'Patient Request' &&
      activeTitle !== 'Patient Inquiry' &&
      !activeTitle.endsWith(' Inquiry')
    ) {
      return activeTitle;
    }
    return null;
  }, [conversation, initialConversation, activeTitle]);

  const threadMessages: ThreadMessage[] = useMemo(() => {
    return messages.map((m) => {
      const isGenericPatientSender =
        m.senderType === 'Patient' &&
        (!m.senderDisplayName?.trim() || m.senderDisplayName.trim().toLowerCase() === 'patient');
      return {
        id: m.messageId,
        seq: m.seq,
        conversationId: m.conversationId,
        senderType: (m.senderType as ThreadMessage['senderType']) || 'Staff',
        senderId: m.senderId ?? undefined,
        senderDisplayName:
          isGenericPatientSender && resolvedPatientSenderName
            ? resolvedPatientSenderName
            : m.senderDisplayName,
        senderRole: undefined,
        contentText: m.contentText,
        visibility: m.visibility as ThreadMessage['visibility'],
        state: m.deliveryState as ThreadMessage['state'],
        clientSentAtUtc: m.sentAtUtc,
        serverReceivedAtUtc: undefined,
        requiresAcknowledgement: m.requiresAcknowledgement,
        isAcknowledged: m.isAcknowledged,
        acknowledgedByName: m.acknowledgedByName ?? undefined,
        acknowledgedAtUtc: m.acknowledgedAtUtc ?? undefined,
        attachments: (m.attachments ?? []).map((att) => ({
          attachmentId: att.attachmentId,
          fileKey: att.fileKey,
          fileName: att.fileName,
          contentType: att.contentType,
          sizeBytes: att.sizeBytes,
          isClean: true,
        })),
      };
    });
  }, [messages, resolvedPatientSenderName]);

  // Filter messages when search is active
  const filteredMessages = useMemo(() => {
    if (!searchQuery.trim()) return threadMessages;
    const q = searchQuery.toLowerCase();
    return threadMessages.filter((m) => m.contentText.toLowerCase().includes(q));
  }, [threadMessages, searchQuery]);

  // Speed response 1-tap reply
  const handleSendSpeedReply = async (pillText: string) => {
    if (isClosed) return;
    try {
      await handleSendMessage(pillText, false);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Failed to send speed response';
      notify.error(errMsg);
    }
  };

  // Open Rename Modal
  const handleOpenRename = () => {
    setRenameInput(activeTitle);
    setIsRenameModalOpen(true);
    setIsActionMenuOpen(false);
  };

  // Submit Rename
  const handleSaveRename = async () => {
    const trimmed = renameInput.trim();
    if (!trimmed) {
      notify.error('Conversation title cannot be empty.');
      return;
    }
    try {
      const base = getCommsApiBaseUrl().trim().replace(/\/+$/, '');
      const headers = await getCommsAuthHeaders();
      const res = await fetch(`${base}/api/v1/comms/conversations/${conversationId}/title`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ title: trimmed }),
      });
      if (!res.ok) {
        throw new Error(
          await extractCommsErrorMessage(res, `Failed to update title (HTTP ${res.status}).`),
        );
      }
      setCustomTitleEntry({ conversationId, title: trimmed });
      setIsRenameModalOpen(false);
      comms?.client?.events?.emit?.('conversationUpdated', {
        ...(conversation ?? initialConversation ?? { id: conversationId }),
        id: conversationId,
        title: trimmed,
      } as ConversationDto);
      onConversationRenamed?.(trimmed);
      notify.success('Conversation title updated.');
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Failed to update title';
      notify.error(errMsg);
    }
  };

  // Member management
  const handleAddMember = async (staffId: string) => {
    const found = staff.find((s) => s.id === staffId);
    if (!found) return;
    if (members.some((m) => m.id === staffId)) {
      notify.info('Staff member is already in this conversation.');
      return;
    }
    const formattedName = formatStaffName(found);
    const scopeLabel = conversation?.scope === 'StaffContext' ? 'care team' : 'conversation';

    try {
      const base = getCommsApiBaseUrl().trim().replace(/\/+$/, '');
      const headers = await getCommsAuthHeaders();
      const res = await fetch(`${base}/api/v1/comms/conversations/${conversationId}/participants`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          participantId: found.id,
          participantType: 'Staff',
          displayName: formattedName,
          role: found.role || 'Member',
        }),
      });

      if (!res.ok) {
        throw new Error(
          await extractCommsErrorMessage(res, `Failed to add participant (HTTP ${res.status}).`),
        );
      }

      setMembers((prev) => [
        ...prev,
        { id: found.id, name: formattedName, role: found.role },
      ]);
      notify.success(`Added ${formattedName} to ${scopeLabel}.`);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Failed to add colleague';
      notify.error(errMsg);
    }
  };

  const handleRemoveMember = async (memberId: string) => {
    if (memberId === effectiveUserId) {
      notify.info('You cannot remove yourself from the active conversation.');
      return;
    }
    const member = members.find((m) => m.id === memberId);
    const memberName = member?.name || 'member';
    const scopeLabel = conversation?.scope === 'StaffContext' ? 'care team' : 'conversation';

    try {
      const base = getCommsApiBaseUrl().trim().replace(/\/+$/, '');
      const headers = await getCommsAuthHeaders();
      const res = await fetch(`${base}/api/v1/comms/conversations/${conversationId}/participants/${encodeURIComponent(memberId)}`, {
        method: 'DELETE',
        headers,
      });

      if (!res.ok) {
        throw new Error(
          await extractCommsErrorMessage(res, `Failed to remove participant (HTTP ${res.status}).`),
        );
      }

      setMembers((prev) => prev.filter((m) => m.id !== memberId));
      notify.info(`Removed ${memberName} from ${scopeLabel}.`);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Failed to remove colleague';
      notify.error(errMsg);
    }
  };

  // Resolved linked patient record (empty for Direct staff chats and Department channels)
  const linkedPatientId = useMemo(() => {
    const isPatientScoped =
      conversation?.scope === 'PatientFacility' ||
      (conversation?.scope === 'StaffContext' && conversation?.contextType !== 'Department');
    if (!isPatientScoped) return undefined;
    return (
      conversation?.patientId ||
      (conversation?.contextType !== 'TeleconsultCall' ? conversation?.contextId : undefined) ||
      (conversation?.scope === 'PatientFacility' ? conversation.id : undefined) ||
      undefined
    );
  }, [conversation]);

  // Action Menu: View Patient Chart
  const handleViewPatientChart = () => {
    setIsActionMenuOpen(false);
    if (linkedPatientId) {
      if (onOpenPatientChart) {
        onOpenPatientChart(linkedPatientId);
      } else {
        notify.info(`Viewing patient chart: ${linkedPatientId}`);
      }
    } else {
      notify.info('This conversation is not linked to an individual patient record.');
    }
  };

  // Action Menu: Close & Archive (opens canonical confirmation modal)
  const handleCloseAndArchive = () => {
    setIsActionMenuOpen(false);
    setIsArchiveConfirmOpen(true);
  };

  const handleConfirmCloseAndArchive = () => {
    setIsArchiveConfirmOpen(false);
    onBack();
    onCloseAndArchive?.(conversationId);
  };

  // Action Menu: Delete Conversation (retention-guarded + canonical confirmation modal)
  const handleDeleteConversation = () => {
    setIsActionMenuOpen(false);
    if (messages.length > 0 || (conversation?.messageCount ?? 0) > 0) {
      notify.error('Cannot delete active clinical conversation with recorded notes. Use Close & Archive instead.');
      return;
    }
    setIsDeleteConfirmOpen(true);
  };

  const handleConfirmDeleteConversation = () => {
    setIsDeleteConfirmOpen(false);
    onBack();
    onDeleteConversation?.(conversationId);
  };

  // Action Menu: Generate Shift Handoff Summary
  const handleGenerateHandoff = () => {
    setIsActionMenuOpen(false);
    setIsHandoffModalOpen(true);
    notify.success('Shift handoff summary generated.');
  };

  const handoffSummaryContent = useMemo(() => {
    const alertLines = activeAlerts.map((a) => `${a.label}${a.details ? ` (${a.details})` : ''}`).join(', ');
    const instructionsText = handoffInstructions.trim()
      ? handoffInstructions.trim()
      : 'None specified.';

    return [
      `Shift Handoff Summary`,
      `Generated: ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      `Conversation: ${activeTitle}`,
      `Category: ${getCategoryLabel(conversation?.scope, conversation?.category)}`,
      `Care Team Members: ${members.map((m) => `${m.name} (${m.role})`).join(', ')}`,
      `Pending Clinical Orders: ${alertLines || 'None'}`,
      `Instructions: ${instructionsText}`,
    ].join('\n\n');
  }, [activeAlerts, activeTitle, conversation?.category, conversation?.scope, handoffInstructions, members]);

  const handleCopyHandoff = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(handoffSummaryContent);
        notify.success('Shift handoff summary copied to clipboard.');
        return;
      } catch {
        notify.error('Could not copy shift handoff summary to clipboard.');
        return;
      }
    }
    notify.error('Clipboard is unavailable in this environment.');
  };

  const handlePostHandoffNote = async () => {
    if (isClosed) return;
    try {
      await handleSendMessage(handoffSummaryContent, true);
      setIsHandoffModalOpen(false);
      notify.success('Shift handoff summary posted to conversation.');
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Failed to post shift handoff note';
      notify.error(errMsg);
    }
  };

  const headerAvatarInfo = useMemo(() => {
    const counterpart = members.find((m) => m.id !== effectiveUserId);
    const displayName = counterpart?.name || activeTitle;
    const avatarUrl = counterpart
      ? findStaffAvatarUrl(staff, counterpart.id, counterpart.name)
      : findStaffAvatarUrl(staff, undefined, activeTitle);
    return { name: displayName, avatarUrl };
  }, [activeTitle, effectiveUserId, members, staff]);

  return (
    <View style={styles.threadContainer}>
      {/* Active Thread Header */}
      <View style={styles.threadHeader}>
        {/* Left: Ghost icon-only back button */}
        <Button
          variant="ghost"
          size="sm"
          icon="arrowLeft"
          iconOnly
          tooltipPlacement="bottom"
          onPress={onBack}
          accessibilityLabel="Back to conversations"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.backButton}
        />

        {/* Thread Avatar */}
        {!isLoading || Boolean(activeTitle) ? (
          <View testID="clinic-active-thread-avatar">
            <StaffAvatar
              name={headerAvatarInfo.name}
              avatarUrl={headerAvatarInfo.avatarUrl}
              size={34}
              tone="subtle"
            />
          </View>
        ) : (
          <Skeleton width={34} height={34} radius={theme.radii.full} />
        )}

        {/* Center: Title + Edit Pencil + Category Badge */}
        <View style={styles.headerCenter}>
          {isLoading && !activeTitle ? (
            <Skeleton width={140} height={18} radius={theme.radii.sm} style={styles.skeletonTitle} />
          ) : (
            <Pressable
              onPress={handleOpenRename}
              style={styles.titleRow}
              accessibilityRole="button"
              accessibilityLabel="Rename conversation"
              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            >
              <ThemedText variant="bodyBold" numberOfLines={1} style={styles.threadTitle}>
                {activeTitle}
              </ThemedText>
              <View style={styles.pencilBtn}>
                <Icon name="edit" size={14} color={theme.colors.textMuted} />
              </View>
            </Pressable>
          )}

          {isLoading && !conversation?.scope ? (
            <Skeleton width={80} height={14} radius={theme.radii.xs} />
          ) : (
            <View style={styles.headerBadgesRow}>
              <Badge
                label={getCategoryLabel(conversation?.scope, conversation?.category)}
                variant="primary"
                size="xs"
              />
              {isMuted && (
                <View testID="clinic-active-thread-muted-badge">
                  <Badge
                    label="Muted"
                    variant="neutral"
                    size="xs"
                    icon="volumeX"
                  />
                </View>
              )}
              {isClosed && (
                <View testID="clinic-active-thread-archived-badge">
                  <Badge
                    label={closedBadgeText}
                    variant="neutral"
                    size="xs"
                  />
                </View>
              )}
            </View>
          )}
        </View>

        {/* Right Controls in exact order: 1. Members 2. Privacy Blur 3. Action Menu */}
        <View style={styles.headerRightControls}>
          {/* 1. Care Team / Members Counter Ghost Button */}
          <Button
            title={String(members.length)}
            variant="ghost"
            size="sm"
            icon="users"
            tooltipPlacement="bottom"
            onPress={() => setIsMembersModalOpen(true)}
            accessibilityLabel={`Care team members: ${members.length}`}
          />

          {/* 2. Medical Privacy Blur Ghost Icon-Only Button */}
          <Button
            variant={privacyBlur ? 'primarySubtle' : 'ghost'}
            size="sm"
            icon={privacyBlur ? 'eyeOff' : 'eye'}
            iconOnly
            tooltipPlacement="bottom"
            onPress={() => setPrivacyBlur((prev) => !prev)}
            accessibilityLabel="Toggle medical privacy blur"
          />

          {/* 3. Action Menu Ghost Icon-Only Button (••• at rightmost edge) */}
          <Button
            variant="ghost"
            size="sm"
            icon="moreVertical"
            iconOnly
            tooltipPlacement="bottom"
            onPress={() => setIsActionMenuOpen(true)}
            accessibilityLabel="Conversation action menu"
          />
        </View>
      </View>

      {/* Pinned Clinical Orders & Alerts Banner (Guarded against loading flicker) */}
      {!isLoading && activeAlerts.length > 0 && (
        <View style={styles.pinnedBanner}>
          <View style={styles.pinnedAlertRow}>
            <Icon
              name="alertCircle"
              size={theme.sizes.iconSm}
              color={activeAlerts[0].severity === 'Emergency' ? theme.colors.emergency : theme.colors.warningText}
            />
            <View style={styles.pinnedTextGroup}>
              <ThemedText
                variant="smallBold"
                color={activeAlerts[0].severity === 'Emergency' ? theme.colors.emergency : theme.colors.warningText}
              >
                {activeAlerts[0].label}
              </ThemedText>
              {activeAlerts[0].details ? (
                <ThemedText variant="caption" color={theme.colors.textSecondary}>
                  {activeAlerts[0].details}
                </ThemedText>
              ) : null}
            </View>
          </View>
        </View>
      )}

      {/* In-Thread Search Bar */}
      {isSearchOpen && (
        <View style={styles.searchBarRow}>
          <SearchBar
            size="sm"
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search in conversation..."
            autoFocus
            containerStyle={styles.searchBarInput}
            rightSlot={
              searchQuery.trim() ? (
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  {filteredMessages.length} match{filteredMessages.length === 1 ? '' : 'es'}
                </ThemedText>
              ) : undefined
            }
          />
          <Button
            variant="ghost"
            size="sm"
            icon="close"
            iconOnly
            onPress={() => {
              setSearchQuery('');
              setIsSearchOpen(false);
            }}
            accessibilityLabel="Close search in conversation"
          />
        </View>
      )}

      {/* Core Message Thread */}
      <View style={styles.threadBody}>
        <MessageThread
          conversationId={conversationId}
          conversationTitle={activeTitle}
          conversationScope={conversation?.scope || 'Facility'}
          messages={filteredMessages}
          currentUserId={effectiveUserId}
          composerTopSlot={
            !isClosed ? (
              <View style={styles.speedPillsContainer} testID="quick-replies-composer-strip">
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.speedPillsScroll}
                >
                  {SPEED_RESPONSE_PILLS.map((pill) => (
                    <Chip
                      key={pill}
                      label={pill}
                      size="xs"
                      tone="primary"
                      style={styles.speedPillChip}
                      textStyle={styles.speedPillChipText}
                      onPress={() => handleSendSpeedReply(pill)}
                      accessibilityLabel={`Quick clinical response ${pill}`}
                    />
                  ))}
                </ScrollView>
              </View>
            ) : undefined
          }
          onSendMessage={handleSendMessage}
          onResendMessage={handleResend}
          onAcknowledgeMessage={async (msgId: string) => {
            await acknowledgeMessage(msgId);
          }}
          onPickAttachment={isClosed ? undefined : handlePickAttachment}
          onOpenAttachment={handleOpenAttachment}
          onDownloadAttachment={handleDownloadAttachment}
          loadAttachmentPreview={handleLoadAttachmentPreview}
          loadAttachmentThumbnail={handleLoadAttachmentThumbnail}
          hasMoreHistory={hasEarlierMessages}
          isLoadingMoreHistory={isLoadingEarlier}
          onLoadMoreHistory={loadEarlierMessages}
          isRecordingVoice={isRecordingVoice}
          isUploadingVoice={isUploadingVoice}
          recordingDurationSec={recordingDurationSec}
          recordingWaveform={recordingWaveform}
          onStartVoiceRecording={isClosed ? undefined : handleStartVoiceRecording}
          onStopVoiceRecording={isClosed ? undefined : handleStopVoiceRecording}
          onCancelVoiceRecording={isClosed ? undefined : handleCancelVoiceRecording}
          isArchived={isClosed}
          isReadOnly={isClosed}
          readOnlyBanner={
            isClosed ? (
              <View
                style={[
                  styles.readOnlyBanner,
                  !canReopen && canRecoverArchive && styles.readOnlyBannerInline,
                ]}
                testID="message-thread-archived-banner"
                accessibilityRole="text"
              >
                <View style={styles.readOnlyBannerHeader}>
                  <Icon
                    name={isExplicitlyArchived ? 'archive' : 'lock'}
                    size={theme.sizes.iconSm}
                    color={theme.colors.textMuted}
                  />
                  <ThemedText
                    variant="captionBold"
                    color={theme.colors.textMuted}
                    style={[
                      styles.readOnlyBannerText,
                      !canReopen && canRecoverArchive && styles.readOnlyBannerTextInline,
                    ]}
                  >
                    {closedBannerText}
                  </ThemedText>
                </View>
                {canReopen ? (
                  <Button
                    title="Reopen Conversation"
                    variant="outline"
                    size="sm"
                    icon="refresh"
                    loading={isReopening}
                    disabled={isReopening}
                    onPress={handleReopenConversation}
                    accessibilityLabel="Reopen conversation"
                    testID="btn-reopen-conversation"
                  />
                ) : canRecoverArchive ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="refresh"
                    iconOnly
                    tooltip="Recover from Archive"
                    tooltipPlacement="top"
                    loading={isReopening}
                    disabled={isReopening}
                    onPress={handleReopenConversation}
                    accessibilityLabel="Recover archived conversation"
                    testID="btn-recover-archived-conversation"
                  />
                ) : null}
              </View>
            ) : undefined
          }
          privacyBlurEnabled={privacyBlur}
          onTogglePrivacyBlur={() => setPrivacyBlur((prev) => !prev)}
          showHeader={false}
          canWriteInternalNotes={true}
          isLoading={isLoading}
          error={error ? error.message : null}
          colors={resolvedCommsColors}
          renderSendIcon={() => <Icon name="send" size={14} color={theme.colors.onPrimary} />}
          renderInternalToggle={({ isInternal, onToggle }) => (
            <AnimatedInternalNoteToggle isInternal={isInternal} onToggle={onToggle} />
          )}
          renderAttachButton={({ onPress, disabled, loading }) => (
            <Button
              variant="ghost"
              size="sm"
              icon="plus"
              iconOnly
              loading={loading}
              disabled={disabled}
              onPress={onPress}
              tooltip="Attach file"
              accessibilityLabel="Attach file"
            />
          )}
          renderVoiceButton={({ onPress, disabled }) => (
            <Button
              variant="ghost"
              size="sm"
              icon="mic"
              iconOnly
              disabled={disabled}
              onPress={onPress}
              tooltip="Record voice message"
              accessibilityLabel="Record voice message"
            />
          )}
          renderRecordingControls={({ durationSec, waveform, isUploading, onCancel, onStop }) => {
            const mins = Math.floor(durationSec / 60);
            const secs = durationSec % 60;
            const timeStr = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
            return (
              <View style={styles.recordingControlsRow} testID="live-recording-bar">
                <Button
                  variant="dangerGhost"
                  size="sm"
                  icon="trash"
                  iconOnly
                  disabled={isUploading}
                  onPress={onCancel}
                  tooltip="Cancel recording"
                  accessibilityLabel="Cancel voice recording"
                />
                <View style={styles.recordingPulseDot} />
                <ThemedText variant="captionBold" color={theme.colors.emergencyText} style={styles.recordingTimer}>
                  {timeStr}
                </ThemedText>
                <View style={styles.recordingWaveTrack} testID="live-recording-waveform">
                  {waveform.map((amp, idx) => (
                    <View
                      key={idx}
                      style={[
                        styles.recordingWaveBar,
                        { height: Math.max(4, Math.round(Math.max(0.14, Math.min(1, amp)) * 22)) },
                      ]}
                    />
                  ))}
                </View>
                <Button
                  variant="primary"
                  size="sm"
                  icon="check"
                  iconOnly
                  loading={isUploading}
                  disabled={isUploading}
                  onPress={onStop}
                  tooltip="Attach voice recording"
                  accessibilityLabel="Stop and attach voice message"
                  style={styles.composerSendIconBtn}
                />
              </View>
            );
          }}
          renderSendButton={({ onPress, disabled }) => (
            <Button
              variant="primary"
              size="sm"
              icon="send"
              iconOnly
              disabled={disabled}
              onPress={onPress}
              tooltip="Send message"
              accessibilityLabel="Send message"
              style={styles.composerSendIconBtn}
            />
          )}
          renderSenderAvatar={(msg) => (
            <StaffAvatar
              name={msg.senderDisplayName || 'Staff'}
              avatarUrl={findStaffAvatarUrl(staff, msg.senderId, msg.senderDisplayName)}
              size={28}
              tone="subtle"
            />
          )}
          renderEmptyState={() => (
            <View style={styles.emptyStateContainer}>
              <View style={styles.emptyShieldBadge}>
                <Icon name="shieldCheck" size={24} color={theme.colors.primary} />
              </View>
              <ThemedText variant="bodyBold" style={styles.emptyTitle}>
                Secure Communication
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.emptySubtitle}>
                This is the start of your medical communication thread. Messages are encrypted in transit.
              </ThemedText>
            </View>
          )}
        />
      </View>

      {/* 1. Rename Modal */}
      <Modal
        visible={isRenameModalOpen}
        onClose={() => setIsRenameModalOpen(false)}
        title="Rename Conversation"
        subtitle="Update the conversation title for clarity across the care team."
        footer={
          <View style={styles.modalFooterRow}>
            <Button
              title="Cancel"
              variant="outline"
              onPress={() => setIsRenameModalOpen(false)}
              style={styles.modalFooterBtn}
            />
            <Button
              title="Save"
              variant="primary"
              onPress={handleSaveRename}
              style={styles.modalFooterBtn}
            />
          </View>
        }
      >
        <View style={styles.modalContent}>
          <Input
            label="Title"
            value={renameInput}
            onChangeText={setRenameInput}
            placeholder="Enter new conversation title..."
            autoFocus
            onSubmitEditing={handleSaveRename}
          />
        </View>
      </Modal>

      {/* 2. Action Menu Modal */}
      <Modal
        visible={isActionMenuOpen}
        onClose={() => setIsActionMenuOpen(false)}
        title="Conversation Actions"
        subtitle="Manage lifecycle, charts, alerts, and shift summaries."
      >
        <View style={styles.actionMenuList}>
          {/* Action 1: Rename */}
          <Pressable
            onPress={handleOpenRename}
            style={(state: any) => [
              styles.actionMenuItem,
              state.hovered && styles.actionMenuItemHover,
              state.pressed && styles.actionMenuItemPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Rename conversation"
          >
            <Icon name="edit" size={theme.sizes.iconSm} color={theme.colors.text} />
            <ThemedText variant="body" color={theme.colors.text}>
              Rename
            </ThemedText>
          </Pressable>

          {/* Action 2: View Patient Chart (hidden when conversation has no linked patient) */}
          {linkedPatientId ? (
            <Pressable
              onPress={handleViewPatientChart}
              style={(state: any) => [
                styles.actionMenuItem,
                state.hovered && styles.actionMenuItemHover,
                state.pressed && styles.actionMenuItemPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="View patient chart"
            >
              <Icon name="file" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="body" color={theme.colors.text}>
                View Patient Chart
              </ThemedText>
            </Pressable>
          ) : null}

          {/* Action 3: Search in Conversation */}
          <Pressable
            onPress={() => {
              setIsActionMenuOpen(false);
              setIsSearchOpen(true);
            }}
            style={(state: any) => [
              styles.actionMenuItem,
              state.hovered && styles.actionMenuItemHover,
              state.pressed && styles.actionMenuItemPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Search in conversation"
          >
            <Icon name="search" size={theme.sizes.iconSm} color={theme.colors.text} />
            <ThemedText variant="body" color={theme.colors.text}>
              Search in Conversation
            </ThemedText>
          </Pressable>

          {/* Action 4: Shift Handoff Summary */}
          <Pressable
            onPress={handleGenerateHandoff}
            style={(state: any) => [
              styles.actionMenuItem,
              state.hovered && styles.actionMenuItemHover,
              state.pressed && styles.actionMenuItemPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Shift handoff summary"
          >
            <Icon name="clipboard" size={theme.sizes.iconSm} color={theme.colors.text} />
            <ThemedText variant="body" color={theme.colors.text}>
              Shift Handoff Summary
            </ThemedText>
          </Pressable>

          {/* Action 5: Mute Channel */}
          <Pressable
            onPress={async () => {
              const nextMuted = !isMuted;
              setIsMuted(nextMuted);
              setIsActionMenuOpen(false);
              try {
                await onToggleMute?.(nextMuted);
                notify.info(nextMuted ? 'Channel muted.' : 'Channel alerts unmuted.');
              } catch (err) {
                setIsMuted(!nextMuted);
                notify.error(err instanceof Error ? err.message : 'Failed to update mute setting.');
              }
            }}
            style={(state: any) => [
              styles.actionMenuItem,
              state.hovered && styles.actionMenuItemHover,
              state.pressed && styles.actionMenuItemPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={isMuted ? 'Unmute channel' : 'Mute channel'}
          >
            <Icon name={isMuted ? 'volume2' : 'volumeX'} size={theme.sizes.iconSm} color={theme.colors.text} />
            <ThemedText variant="body" color={theme.colors.text}>
              {isMuted ? 'Unmute Channel' : 'Mute Channel'}
            </ThemedText>
          </Pressable>

          {/* Action 6: Close & Archive OR Recover from Archive */}
          {!isClosed ? (
            <Pressable
              onPress={handleCloseAndArchive}
              style={(state: any) => [
                styles.actionMenuItem,
                state.hovered && styles.actionMenuItemHover,
                state.pressed && styles.actionMenuItemPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Close and archive conversation"
            >
              <Icon name="archive" size={theme.sizes.iconSm} color={theme.colors.warningText} />
              <ThemedText variant="body" color={theme.colors.warningText}>
                Close & Archive
              </ThemedText>
            </Pressable>
          ) : canRecoverArchive ? (
            <Pressable
              onPress={handleReopenConversation}
              style={(state: any) => [
                styles.actionMenuItem,
                state.hovered && styles.actionMenuItemHover,
                state.pressed && styles.actionMenuItemPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Recover archived conversation"
            >
              <Icon name="refresh" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="body" color={theme.colors.primaryDark}>
                Recover from Archive
              </ThemedText>
            </Pressable>
          ) : null}

          {/* Action 7: Delete Conversation */}
          <Pressable
            onPress={handleDeleteConversation}
            style={(state: any) => [
              styles.actionMenuItem,
              state.hovered && styles.actionMenuItemDangerHover,
              state.pressed && styles.actionMenuItemPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Delete conversation"
          >
            <Icon name="trash" size={theme.sizes.iconSm} color={theme.colors.emergency} />
            <ThemedText variant="body" color={theme.colors.emergency}>
              Delete Conversation
            </ThemedText>
          </Pressable>
        </View>
      </Modal>

      {/* 3. Redesigned Canonical Participants / Care Team Modal */}
      <Modal
        visible={isMembersModalOpen}
        onClose={() => {
          setIsMembersModalOpen(false);
          setMemberSearchQuery('');
        }}
        title={conversation?.scope === 'StaffContext' ? 'Care Team Members' : 'Participants'}
        subtitle={
          conversation?.scope === 'StaffContext'
            ? 'Manage clinicians, doctors, and nurses in this care team.'
            : 'Manage colleagues participating in this conversation.'
        }
        maxWidth={540}
      >
        {(() => {
          const nonMembers = staff.filter((s) => !members.some((m) => m.id === s.id));
          const query = memberSearchQuery.trim().toLowerCase();
          const filteredColleagues = query
            ? nonMembers.filter(
                (s) =>
                  formatStaffName(s).toLowerCase().includes(query) ||
                  (s.role || '').toLowerCase().includes(query),
              )
            : nonMembers;
          return (
            <View style={styles.modalContent}>
              {/* Active Participants Section */}
              <View style={styles.modalSectionHeaderRow}>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Active Participants
                </ThemedText>
                <Badge label={`${members.length} active`} variant="primary" size="xs" />
              </View>

              <ScrollView style={styles.membersListScroll} nestedScrollEnabled>
                {members.map((m, idx) => {
                  const isSelf = m.id === effectiveUserId;
                  const isLast = idx === members.length - 1;
                  return (
                    <View
                      key={m.id}
                      style={[styles.memberRow, isLast && styles.memberRowLast]}
                    >
                      <StaffAvatar
                        name={m.name}
                        avatarUrl={findStaffAvatarUrl(staff, m.id, m.name)}
                        size={36}
                        tone="subtle"
                      />
                      <View style={styles.memberInfo}>
                        <View style={styles.memberNameRow}>
                          <ThemedText variant="bodyBold" color={theme.colors.text} numberOfLines={1}>
                            {m.name}
                          </ThemedText>
                          {isSelf ? <Badge label="You" variant="primary" size="xs" /> : null}
                        </View>
                        {m.role ? <Badge label={m.role} variant="neutral" size="xs" /> : null}
                      </View>
                      {!isSelf ? (
                        <Button
                          variant="dangerGhost"
                          size="sm"
                          icon="trash"
                          iconOnly
                          onPress={() => handleRemoveMember(m.id)}
                          tooltip={`Remove ${m.name}`}
                          accessibilityLabel={`Remove ${m.name}`}
                        />
                      ) : null}
                    </View>
                  );
                })}
              </ScrollView>

              {/* Add Colleague Section */}
              <View style={[styles.modalSectionHeaderRow, styles.sectionHeader]}>
                <ThemedText variant="smallBold" color={theme.colors.text}>
                  Add Colleague
                </ThemedText>
                <Badge label={`${nonMembers.length} available`} variant="neutral" size="xs" />
              </View>

              {nonMembers.length > 0 ? (
                <SearchBar
                  size="sm"
                  value={memberSearchQuery}
                  onChangeText={setMemberSearchQuery}
                  placeholder="Search colleagues by name or role..."
                  accessibilityLabel="Search colleagues to add"
                />
              ) : null}

              <ScrollView style={styles.addColleagueList} nestedScrollEnabled>
                {filteredColleagues.length === 0 ? (
                  <View style={styles.emptyColleaguesRow}>
                    <ThemedText variant="small" color={theme.colors.textMuted}>
                      {nonMembers.length === 0
                        ? 'All clinic staff members are already participating.'
                        : 'No matching colleagues found.'}
                    </ThemedText>
                  </View>
                ) : (
                  filteredColleagues.map((s, idx) => {
                    const isLast = idx === filteredColleagues.length - 1;
                    const colleagueName = formatStaffName(s);
                    return (
                      <Pressable
                        key={s.id}
                        onPress={() => handleAddMember(s.id)}
                        style={(state: any) => [
                          styles.addColleagueRow,
                          isLast && styles.memberRowLast,
                          state.hovered && styles.actionMenuItemHover,
                          state.pressed && styles.actionMenuItemPressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel={`Add ${colleagueName}`}
                      >
                        <StaffAvatar
                          name={colleagueName}
                          avatarUrl={s.avatarUrl}
                          size={36}
                          tone="subtle"
                        />
                        <View style={styles.memberInfo}>
                          <ThemedText variant="bodyBold" color={theme.colors.text} numberOfLines={1}>
                            {colleagueName}
                          </ThemedText>
                          {s.role ? <Badge label={s.role} variant="neutral" size="xs" /> : null}
                        </View>
                        <View style={styles.addColleagueIconWrap}>
                          <Icon name="plus" size={theme.sizes.iconSm} color={theme.colors.primary} />
                        </View>
                      </Pressable>
                    );
                  })
                )}
              </ScrollView>
            </View>
          );
        })()}
      </Modal>

      {/* 4. Redesigned Canonical Shift Handoff Summary Modal */}
      <Modal
        visible={isHandoffModalOpen}
        onClose={() => setIsHandoffModalOpen(false)}
        title="Shift Handoff Summary"
        subtitle="Review structured clinical context and post directly into the care team thread."
        maxWidth={580}
        footer={
          <View style={styles.modalFooterRow}>
            <Button
              title="Close"
              variant="ghost"
              size="sm"
              onPress={() => setIsHandoffModalOpen(false)}
            />
            <Button
              title="Copy Summary"
              variant="outline"
              size="sm"
              icon="clipboard"
              onPress={handleCopyHandoff}
            />
            {!isClosed ? (
              <Button
                title="Post to Thread"
                variant="primary"
                size="sm"
                icon="send"
                onPress={handlePostHandoffNote}
              />
            ) : null}
          </View>
        }
      >
        <ScrollView style={styles.handoffContainer} nestedScrollEnabled>
          {/* Structured Clinical Handoff Card Preview */}
          <View style={styles.handoffStructuredCard}>
            <View style={styles.handoffStructuredHeader}>
              <View style={styles.handoffStructuredTitleCol}>
                <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                  CONVERSATION
                </ThemedText>
                <ThemedText variant="bodyBold" color={theme.colors.text} numberOfLines={1}>
                  {activeTitle}
                </ThemedText>
              </View>
              <View style={styles.handoffStructuredBadges}>
                <Badge
                  label={getCategoryLabel(conversation?.scope, conversation?.category)}
                  variant="primary"
                  size="xs"
                />
                <Badge
                  label={new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  variant="neutral"
                  size="xs"
                  icon="clock"
                />
              </View>
            </View>

            {/* Care Team Members Strip */}
            <View style={styles.handoffStructuredSection}>
              <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                CARE TEAM ({members.length})
              </ThemedText>
              <View style={styles.handoffMemberChipsRow}>
                {members.map((m) => (
                  <Chip
                    key={m.id}
                    label={m.name}
                    size="xs"
                    tone="neutral"
                    leftElement={
                      <StaffAvatar
                        name={m.name}
                        avatarUrl={findStaffAvatarUrl(staff, m.id, m.name)}
                        size={18}
                        tone="subtle"
                      />
                    }
                  />
                ))}
              </View>
            </View>

            {/* Pending Clinical Orders & Alerts */}
            <View style={styles.handoffStructuredSection}>
              <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                PENDING CLINICAL ORDERS
              </ThemedText>
              {activeAlerts.length === 0 ? (
                <View style={styles.handoffOrdersRow}>
                  <Badge
                    label="No pending STAT or urgent alerts"
                    variant="success"
                    size="xs"
                    icon="checkCircle"
                  />
                </View>
              ) : (
                <View style={styles.handoffAlertList}>
                  {activeAlerts.map((alert) => (
                    <View key={alert.id} style={styles.handoffAlertItem}>
                      <Badge
                        label={alert.severity || 'Urgent'}
                        variant={alert.severity === 'Emergency' ? 'emergency' : 'warning'}
                        size="xs"
                      />
                      <ThemedText variant="small" color={theme.colors.text} style={styles.handoffAlertText}>
                        {alert.label}
                        {alert.details ? ` — ${alert.details}` : ''}
                      </ThemedText>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </View>

          {/* Quick-Insert Clinical Handoff Templates */}
          <View style={styles.handoffQuickTemplates}>
            <ThemedText variant="captionBold" color={theme.colors.textMuted}>
              QUICK TEMPLATES
            </ThemedText>
            <View style={styles.handoffMemberChipsRow}>
              {[
                'Monitor vitals q4h',
                'Follow up pending labs',
                'Pending discharge clearance',
                'Review medications',
              ].map((tpl) => (
                <Chip
                  key={tpl}
                  label={tpl}
                  icon="plus"
                  size="xs"
                  tone="primary"
                  onPress={() =>
                    setHandoffInstructions((prev) =>
                      prev.trim() ? `${prev.trim()}\n• ${tpl}` : `• ${tpl}`,
                    )
                  }
                />
              ))}
            </View>
          </View>

          <Input
            label="Next-Shift Instructions"
            value={handoffInstructions}
            onChangeText={setHandoffInstructions}
            placeholder="Add clinical instructions, pending labs, or follow-ups for incoming staff..."
            multiline
            numberOfLines={3}
            containerStyle={styles.handoffInputContainer}
          />
        </ScrollView>
      </Modal>

      {/* 4b. Close & Archive Confirmation Modal */}
      <Modal
        visible={isArchiveConfirmOpen}
        onClose={() => setIsArchiveConfirmOpen(false)}
        title="Close & Archive Conversation?"
        subtitle={`Archive "${activeTitle}" and switch its message history to read-only.`}
        maxWidth={460}
        footer={
          <View style={styles.modalFooterRow}>
            <Button
              title="Cancel"
              variant="outline"
              size="sm"
              onPress={() => setIsArchiveConfirmOpen(false)}
              style={styles.modalFooterBtn}
            />
            <Button
              title="Close & Archive"
              variant="primary"
              size="sm"
              icon="archive"
              onPress={handleConfirmCloseAndArchive}
              style={styles.modalFooterBtn}
              testID="btn-confirm-archive-conversation"
            />
          </View>
        }
      >
        <View style={styles.modalContent} testID="archive-conversation-confirm-modal">
          <ThemedText variant="small" color={theme.colors.textSecondary}>
            All recorded clinical notes and attachments stay preserved for compliance. You can recover this conversation from the archive at any time.
          </ThemedText>
        </View>
      </Modal>

      {/* 4c. Delete Conversation Confirmation Modal */}
      <Modal
        visible={isDeleteConfirmOpen}
        onClose={() => setIsDeleteConfirmOpen(false)}
        title="Delete Conversation?"
        subtitle={`Permanently remove "${activeTitle}" from clinic messages.`}
        maxWidth={460}
        footer={
          <View style={styles.modalFooterRow}>
            <Button
              title="Cancel"
              variant="outline"
              size="sm"
              onPress={() => setIsDeleteConfirmOpen(false)}
              style={styles.modalFooterBtn}
            />
            <Button
              title="Delete Conversation"
              variant="danger"
              size="sm"
              icon="trash"
              onPress={handleConfirmDeleteConversation}
              style={styles.modalFooterBtn}
              testID="btn-confirm-delete-conversation"
            />
          </View>
        }
      >
        <View style={styles.modalContent} testID="delete-conversation-confirm-modal">
          <ThemedText variant="small" color={theme.colors.textSecondary}>
            This empty conversation will be permanently deleted and cannot be recovered.
          </ThemedText>
        </View>
      </Modal>

      {/* 4d. Filtered Attachment Action Menu Modal (Add Image vs Attach Supported Document) */}
      <Modal
        visible={isAttachMenuOpen}
        onClose={handleCloseAttachMenu}
        title="Attach to Message"
        subtitle="Choose a supported file type. All uploads are verified on both client and server."
        maxWidth={420}
      >
        <View style={styles.actionMenuList} testID="attach-action-menu-modal">
          <Pressable
            testID="btn-attach-image"
            onPress={() => {
              void handleSelectAttachmentCategory('image');
            }}
            style={(state: any) => [
              styles.attachOptionCard,
              state.hovered && styles.actionMenuItemHover,
              state.pressed && styles.actionMenuItemPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Add image attachment (PNG, JPG, JPEG, WebP, max 5 MB)"
          >
            <View style={styles.attachOptionIconTile}>
              <Icon name="camera" size={theme.sizes.iconSm} color={theme.colors.primary} />
            </View>
            <View style={styles.attachOptionTextCol}>
              <View style={styles.memberNameRow}>
                <ThemedText variant="bodyBold" color={theme.colors.text}>
                  Add Images
                </ThemedText>
                <Badge label="PNG · JPG · WebP" variant="primary" size="xs" />
              </View>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Select one or more clinical photos or scans (max 5 MB each, up to 10)
              </ThemedText>
            </View>
          </Pressable>

          <Pressable
            testID="btn-attach-document"
            onPress={() => {
              void handleSelectAttachmentCategory('document');
            }}
            style={(state: any) => [
              styles.attachOptionCard,
              state.hovered && styles.actionMenuItemHover,
              state.pressed && styles.actionMenuItemPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Attach supported documents (PDF, DOCX, DOC, XLSX, XLS, CSV, TXT, max 10 MB each, multi-select)"
          >
            <View style={styles.attachOptionIconTile}>
              <Icon name="file" size={theme.sizes.iconSm} color={theme.colors.primary} />
            </View>
            <View style={styles.attachOptionTextCol}>
              <View style={styles.memberNameRow}>
                <ThemedText variant="bodyBold" color={theme.colors.text}>
                  Attach Documents
                </ThemedText>
                <Badge label="PDF · DOCX · XLSX · CSV · TXT" variant="neutral" size="xs" />
              </View>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Select one or more reports, lab sheets, or referrals (max 10 MB each, up to 10)
              </ThemedText>
            </View>
          </Pressable>
        </View>
      </Modal>

      {/* 5. In-App Attachment Preview Modal (Canonical Modal Primitive Wrapper) */}
      {previewAttachment ? (
        <AttachmentPreviewModal
          visible={Boolean(previewAttachment)}
          attachment={previewAttachment}
          onClose={() => setPreviewAttachment(null)}
          loadPreview={handleLoadAttachmentPreview}
          onDownload={Platform.OS === 'web' ? undefined : handleDownloadNativeAttachment}
          colors={resolvedCommsColors}
          renderContainer={({
            visible: previewVisible,
            onClose: closePreview,
            title: previewTitle,
            subtitle: previewSubtitle,
            canDownload,
            canOpenInNewTab,
            openInNewTabHref,
            onDownload: triggerDownload,
            onOpenInNewTab: triggerOpenNewTab,
            onPrepareOpenInNewTab: prepareOpenInNewTab,
            children: previewChildren,
          }) => (
            <Modal
              visible={previewVisible}
              onClose={closePreview}
              ariaLabel={previewTitle}
              maxWidth={920}
              bodyStyle={styles.attachmentModalBody}
              headerContent={
                <View style={styles.attachmentModalHeaderContent}>
                  <View style={styles.attachmentModalIconTile}>
                    <Icon
                      name={previewSubtitle.startsWith('Image') ? 'camera' : 'file'}
                      size={theme.sizes.iconSm}
                      color={theme.colors.primary}
                    />
                  </View>
                  <View style={styles.attachmentModalTitleCol}>
                    <ThemedText
                      variant="bodyBold"
                      color={theme.colors.text}
                      numberOfLines={1}
                    >
                      {previewTitle}
                    </ThemedText>
                    <ThemedText
                      variant="caption"
                      color={theme.colors.textMuted}
                      numberOfLines={1}
                    >
                      {previewSubtitle}
                    </ThemedText>
                  </View>
                </View>
              }
              headerActions={
                canDownload || canOpenInNewTab ? (
                  <View style={styles.attachmentHeaderActions}>
                    {canDownload ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon="download"
                        iconOnly
                        tooltip="Download"
                        tooltipPlacement="bottom"
                        onPress={triggerDownload}
                        accessibilityLabel={`Download ${previewTitle}`}
                      />
                    ) : null}
                    {canOpenInNewTab ? (
                      Platform.OS === 'web' && openInNewTabHref ? (
                        React.createElement(
                          'a',
                          {
                            href: openInNewTabHref,
                            target: '_blank',
                            rel: openInNewTabHref.startsWith('blob:') ? undefined : 'noopener noreferrer',
                            'aria-label': `Open ${previewTitle} in new tab`,
                            'data-slot': 'button',
                            'data-ui-tooltip': 'Open in new tab',
                            'data-tooltip-trigger': 'always',
                            'data-tooltip-placement': 'bottom',
                            onClick: () => {
                              prepareOpenInNewTab?.();
                            },
                            style: {
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              width: theme.sizes.controlSm,
                              height: theme.sizes.controlSm,
                              borderRadius: theme.radii.sm,
                              textDecoration: 'none',
                              cursor: 'pointer',
                            },
                          },
                          <Icon
                            name="externalLink"
                            size={theme.sizes.iconSm}
                            color={theme.colors.primary}
                          />,
                        )
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="externalLink"
                          iconOnly
                          tooltip="Open in new tab"
                          tooltipPlacement="bottom"
                          onPress={triggerOpenNewTab}
                          accessibilityLabel={`Open ${previewTitle} in new tab`}
                        />
                      )
                    ) : null}
                  </View>
                ) : undefined
              }
            >
              {previewChildren}
            </Modal>
          )}
        />
      ) : null}
    </View>
  );
}

function createStyles() {
  return StyleSheet.create({
    threadContainer: {
      flex: 1,
      backgroundColor: theme.colors.surface,
    },
    threadHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.sm,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      gap: theme.spacing.sm,
    },
    backButton: {
      borderRadius: theme.radii.full,
    },
    headerCenter: {
      flex: 1,
      justifyContent: 'center',
      gap: 0,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as ViewStyle) : {}),
    },
    pencilBtn: {
      paddingHorizontal: 4,
      paddingVertical: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    threadTitle: {
      flexShrink: 1,
    },
    headerBadgesRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: theme.spacing.xs,
      marginTop: 2,
    },
    readOnlyBanner: {
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: theme.spacing.sm,
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.md,
      backgroundColor: theme.colors.surfaceSubtle,
      borderTopWidth: theme.sizes.borderWidth,
      borderTopColor: theme.colors.border,
    },
    readOnlyBannerInline: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: theme.spacing.sm,
      gap: theme.spacing.xs,
    },
    readOnlyBannerHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: theme.spacing.xs,
      flexShrink: 1,
    },
    readOnlyBannerText: {
      textAlign: 'center',
      flexShrink: 1,
    },
    readOnlyBannerTextInline: {
      textAlign: 'left',
    },
    headerRightControls: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    pinnedBanner: {
      backgroundColor: theme.colors.emergencySubtle,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.emergencyBorder,
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.xs,
    },
    pinnedAlertRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.sm,
    },
    pinnedTextGroup: {
      flex: 1,
    },
    searchBarRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.xs,
      backgroundColor: theme.colors.surfaceMuted,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.border,
      gap: theme.spacing.xs,
    },
    searchBarInput: {
      flex: 1,
    },
    skeletonTitle: {
      marginBottom: 4,
    },
    speedPillsContainer: {
      backgroundColor: theme.colors.transparent,
      paddingVertical: 0,
    },
    speedPillsScroll: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 2,
      paddingRight: theme.spacing.md,
      gap: theme.spacing.xs,
    },
    speedPillChip: {
      backgroundColor: theme.colors.primarySubtle,
      borderColor: theme.colors.primaryBorder,
      ...theme.shadows.sm,
      ...(Platform.OS === 'web'
        ? ({
            backdropFilter: 'blur(8px)',
            WebkitBackdropFilter: 'blur(8px)',
          } as unknown as ViewStyle)
        : {}),
    },
    speedPillChipText: {
      color: theme.colors.primaryDark,
    },
    attachmentHeaderActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
    },
    attachmentModalBody: {
      paddingHorizontal: 0,
      paddingVertical: 0,
    },
    attachmentModalHeaderContent: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.sm,
      minWidth: 0,
    },
    attachmentModalIconTile: {
      width: 34,
      height: 34,
      borderRadius: theme.radii.md,
      backgroundColor: theme.colors.primarySubtle,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    attachmentModalTitleCol: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    threadBody: {
      flex: 1,
    },
    emptyStateContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: theme.spacing.xl,
      gap: theme.spacing.xs,
    },
    emptyShieldBadge: {
      width: 44,
      height: 44,
      borderRadius: theme.radii.full,
      backgroundColor: theme.colors.primarySubtle,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: theme.spacing.xs,
    },
    emptyTitle: {
      ...theme.typography.bodyBold,
      color: theme.colors.text,
      textAlign: 'center',
    },
    emptySubtitle: {
      maxWidth: 280,
      textAlign: 'center',
      lineHeight: 18,
    },
    modalContent: {
      gap: theme.spacing.sm,
    },
    modalFooterRow: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: theme.spacing.sm,
    },
    modalFooterBtn: {
      minWidth: 100,
      minHeight: 44,
    },
    actionMenuList: {
      gap: theme.spacing.xs,
    },
    actionMenuItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.md,
      minHeight: 44,
      paddingVertical: theme.spacing.sm,
      paddingHorizontal: theme.spacing.md,
      borderRadius: theme.radii.md,
      ...(Platform.OS === 'web'
        ? ({ outlineStyle: 'none', cursor: 'pointer', transition: 'background-color 140ms ease' } as unknown as ViewStyle)
        : {}),
    },
    actionMenuItemHover: {
      backgroundColor: theme.colors.surfaceSubtle,
    },
    actionMenuItemDangerHover: {
      backgroundColor: theme.colors.emergencySubtle,
    },
    actionMenuItemPressed: {
      backgroundColor: theme.colors.surfaceMuted,
    },
    attachOptionCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.md,
      padding: theme.spacing.md,
      borderRadius: theme.radii.md,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      ...(Platform.OS === 'web'
        ? ({ outlineStyle: 'none', cursor: 'pointer', transition: 'background-color 140ms ease' } as unknown as ViewStyle)
        : {}),
    },
    attachOptionIconTile: {
      width: 38,
      height: 38,
      borderRadius: theme.radii.md,
      backgroundColor: theme.colors.primarySubtle,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    attachOptionTextCol: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    composerSendIconBtn: {
      borderRadius: theme.radii.full,
    },
    recordingControlsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
      width: '100%',
      paddingVertical: 2,
    },
    recordingPulseDot: {
      width: 8,
      height: 8,
      borderRadius: theme.radii.full,
      backgroundColor: theme.colors.emergency,
      flexShrink: 0,
    },
    recordingTimer: {
      minWidth: 34,
      textAlign: 'center',
      fontVariant: ['tabular-nums'],
    },
    recordingWaveTrack: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      height: 28,
      gap: 1,
      paddingHorizontal: 2,
      overflow: 'hidden',
    },
    recordingWaveBar: {
      width: 2,
      flexShrink: 0,
      borderRadius: theme.radii.full,
      backgroundColor: theme.colors.primary,
    },
    modalSectionHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: theme.spacing.xs,
    },
    membersListScroll: {
      maxHeight: 200,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      borderRadius: theme.radii.md,
      backgroundColor: theme.colors.surface,
    },
    memberRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 52,
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.sm,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.borderLight,
      gap: theme.spacing.sm,
    },
    memberRowLast: {
      borderBottomWidth: 0,
    },
    memberInfo: {
      flex: 1,
      minWidth: 0,
      gap: 2,
      alignItems: 'flex-start',
    },
    memberNameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
      maxWidth: '100%',
    },
    sectionHeader: {
      marginTop: theme.spacing.sm,
    },
    addColleagueList: {
      maxHeight: 168,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      borderRadius: theme.radii.md,
      backgroundColor: theme.colors.surface,
    },
    emptyColleaguesRow: {
      paddingVertical: theme.spacing.md,
      paddingHorizontal: theme.spacing.md,
      alignItems: 'center',
      justifyContent: 'center',
    },
    addColleagueRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 52,
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.sm,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.borderLight,
      gap: theme.spacing.sm,
      ...(Platform.OS === 'web'
        ? ({ outlineStyle: 'none', cursor: 'pointer', transition: 'background-color 140ms ease' } as unknown as ViewStyle)
        : {}),
    },
    addColleagueIconWrap: {
      width: 28,
      height: 28,
      borderRadius: theme.radii.full,
      backgroundColor: theme.colors.primarySubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    handoffContainer: {
      maxHeight: 420,
    },
    handoffStructuredCard: {
      backgroundColor: theme.colors.surfaceSubtle,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      borderRadius: theme.radii.lg,
      padding: theme.spacing.md,
      gap: theme.spacing.sm,
      marginBottom: theme.spacing.md,
    },
    handoffStructuredHeader: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: theme.spacing.sm,
      paddingBottom: theme.spacing.sm,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.borderLight,
    },
    handoffStructuredTitleCol: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    handoffStructuredBadges: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
      flexShrink: 0,
    },
    handoffStructuredSection: {
      gap: theme.spacing.xs,
    },
    handoffMemberChipsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: theme.spacing.xs,
    },
    handoffOrdersRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    handoffAlertList: {
      gap: theme.spacing.xs,
    },
    handoffAlertItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
    },
    handoffAlertText: {
      flex: 1,
      minWidth: 0,
    },
    handoffQuickTemplates: {
      gap: theme.spacing.xs,
      marginBottom: theme.spacing.sm,
    },
    handoffInputContainer: {
      marginTop: theme.spacing.xs,
    },
  });
}
