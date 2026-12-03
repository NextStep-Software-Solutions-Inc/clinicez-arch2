import React, { useCallback, useMemo, useState, useEffect, useRef, useSyncExternalStore } from 'react';
import {
  View,
  StyleSheet,
  Pressable,
  ScrollView,
  Platform,
  Animated,
  KeyboardAvoidingView,
  useWindowDimensions,
  type ViewStyle,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import {
  useComms,
  useConversations,
  useTriageQueue,
} from '@clinicez/comms-sdk/react';
import {
  formatMessageCategory,
  isConversationClosed,
  resolveConversationDisplayTitle,
  resolvePatientFacilityDisplayTitle,
} from '@clinicez/comms-sdk/core';
import {
  ChatDrawer,
  TriageQueueView,
} from '@clinicez/comms-sdk/native-ui';
import type {
  ChatDrawerItem,
  ConversationScopeFilter,
  TriageDispositionExtendedPayload,
  TriageQueueItem,
  TriageStaffOption,
} from '@clinicez/comms-sdk/native-ui';
import ClinicActiveThread from './ClinicActiveThread';
import NewConversationModal from './NewConversationModal';
import { useClinicComms } from '../../context/ClinicCommsContext';
import { getCommsApiBaseUrl } from '../../services/commsUrl';
import { useAuth } from '../../context/AuthContext';
import { useStaff, formatStaffName } from '../../context/StaffContext';
import { useClinic } from '../../context/ClinicContext';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { getActiveThemeState, subscribeActiveTheme, theme } from '../../constants/theme';
import { prefersReducedMotion } from '../../constants/motion';
import { PERMISSIONS } from '../../constants/permissions';
import { notify } from '../../utils/feedback';
import { playMessageChime } from '../../utils/alertSounds';
import ThemedText from '../ui/ThemedText';
import Icon from '../ui/Icon';
import Button from '../ui/Button';
import Badge, { type BadgeVariant } from '../ui/Badge';
import Chip, { type ChipTone } from '../ui/Chip';
import Tabs, { type TabOption } from '../ui/Tabs';
import SearchBar from '../ui/SearchBar';
import Input from '../ui/Input';
import Modal from '../ui/Modal';
import EmptyState from '../ui/EmptyState';
import ErrorState from '../ui/ErrorState';
import {
  ModalStackContext,
  getActiveModalCount,
  getTopModal,
  useModalStack,
} from '../ui/modalStack';
import StaffAvatar, { findStaffAvatarUrl } from '../profile/StaffAvatar';

function getActiveThemeSnapshot(): string {
  const s = getActiveThemeState();
  return `${s.brandColorHex}|${s.clinicBrandColorHex}|${s.userBrandColorHex ?? ''}|${s.scheme}`;
}

const ZERO_SAFE_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };
let useSafeInsetsHook: () => { top: number; bottom: number; left: number; right: number } = () => ZERO_SAFE_INSETS;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const safeInsetsMod = require('../../utils/useSafeInsets') as {
    useSafeInsets?: () => { top: number; bottom: number; left: number; right: number };
  };
  if (typeof safeInsetsMod?.useSafeInsets === 'function') {
    useSafeInsetsHook = safeInsetsMod.useSafeInsets;
  }
} catch {
  // Fallback in headless unit tests where react-native-safe-area-context is not mocked
}

function LiveStatusRippleDot({
  wrapStyle,
  ringStyle,
  dotStyle,
}: {
  wrapStyle: ViewStyle;
  ringStyle: ViewStyle;
  dotStyle: ViewStyle;
}) {
  const rippleAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (
      prefersReducedMotion() ||
      typeof Animated.loop !== 'function' ||
      typeof Animated.sequence !== 'function' ||
      typeof Animated.timing !== 'function'
    ) {
      return;
    }

    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(rippleAnim, {
          toValue: 1,
          duration: 1800,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(rippleAnim, {
          toValue: 0,
          duration: 0,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.delay(500),
      ]),
    );
    animation.start();
    return () => {
      animation.stop();
    };
  }, [rippleAnim]);

  const canInterpolate = typeof rippleAnim.interpolate === 'function';
  const ringScale = canInterpolate
    ? rippleAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0.9, 2.2],
      })
    : 1;
  const ringOpacity = canInterpolate
    ? rippleAnim.interpolate({
        inputRange: [0, 0.2, 1],
        outputRange: [0.55, 0.4, 0],
      })
    : 0;

  return (
    <View
      style={wrapStyle}
      accessible
      accessibilityRole="text"
      accessibilityLabel="Connected — live messaging active"
      testID="comms-connected-dot"
      {...(Platform.OS === 'web'
        ? ({
            title: 'Live messaging connected',
            dataSet: {
              slot: 'status-dot',
              uiTooltip: 'Live messaging connected',
              tooltipTrigger: 'always',
              tooltipPlacement: 'bottom',
            },
          } as Record<string, unknown>)
        : {})}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          ringStyle,
          {
            opacity: ringOpacity as any,
            transform: [{ scale: ringScale as any }],
          },
        ]}
      />
      <View style={dotStyle} />
    </View>
  );
}

export default function ClinicChatDrawerHost() {
  const themeSnapshot = useSyncExternalStore(
    subscribeActiveTheme,
    getActiveThemeSnapshot,
    getActiveThemeSnapshot,
  );
  const resolvedCommsColors = useMemo(() => getActiveThemeState().resolvedColors, [themeSnapshot]);
  const styles = useMemo(() => createStyles(), [themeSnapshot]);

  const { isChatDrawerOpen, closeChatDrawer, activeConversationId, setActiveConversationId } = useClinicComms();
  const { user, can } = useAuth();
  const { staff } = useStaff();
  const { facilityName, license } = useClinic();
  const { isWorkstation } = useBreakpoint();
  const insets = useSafeInsetsHook();
  const comms = useComms();
  const status = comms?.status || 'connected';
  const reconnect = comms?.reconnect;
  const isReconnecting = comms?.isReconnecting || false;
  const navigation = useNavigation() as unknown as {
    navigate: (screen: string, params?: Record<string, unknown>) => void;
  };

  const facilityId = license?.clinicId || user?.clinicId || '';
  const canViewTriage = can(PERMISSIONS.triageRead) || can('messaging:triage') || user?.role === 'Admin';

  const [drawerTab, setDrawerTab] = useState<'conversations' | 'triage'>('conversations');
  const [triageFilter, setTriageFilter] = useState<'All' | 'Emergency' | 'Urgent' | 'Routine'>('All');
  const [isManualReconnecting, setIsManualReconnecting] = useState(false);
  const [isNewConvModalOpen, setIsNewConvModalOpen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [removedConversationIds, setRemovedConversationIds] = useState<Set<string>>(new Set());
  const [locallyArchivedIds, setLocallyArchivedIds] = useState<Set<string>>(new Set());

  // Reset tab to conversations whenever drawer is opened/closed
  useEffect(() => {
    if (!isChatDrawerOpen) {
      setDrawerTab('conversations');
      setIsMaximized(false);
    }
  }, [isChatDrawerOpen]);

  // If user cannot view triage, ensure drawerTab stays on conversations
  useEffect(() => {
    if (!canViewTriage && drawerTab === 'triage') {
      setDrawerTab('conversations');
    }
  }, [canViewTriage, drawerTab]);

  const {
    conversations,
    unreadCount = 0,
    isLoading,
    error,
    refresh: refreshConversations,
    createConversation,
    markConversationRead,
    setConversationMuted,
  } = useConversations();

  const activeUnreadCount = useMemo(() => {
    if (!Array.isArray(conversations) || conversations.length === 0) {
      return unreadCount ?? 0;
    }
    return conversations.reduce((sum, c) => {
      if (removedConversationIds.has(c.id)) return sum;
      if (locallyArchivedIds.has(c.id) || isConversationClosed(c)) return sum;
      if (c.scope === 'StaffContext' && c.contextType === 'TeleconsultCall') return sum;
      return sum + (c.unreadCount ?? 0);
    }, 0);
  }, [conversations, unreadCount, removedConversationIds, locallyArchivedIds]);

  const unreadConversationCount = useMemo(() => {
    if (!Array.isArray(conversations) || conversations.length === 0) {
      return 0;
    }
    return conversations.reduce((count, c) => {
      if (removedConversationIds.has(c.id)) return count;
      if (locallyArchivedIds.has(c.id) || isConversationClosed(c)) return count;
      if (c.scope === 'StaffContext' && c.contextType === 'TeleconsultCall') return count;
      return (c.unreadCount ?? 0) > 0 ? count + 1 : count;
    }, 0);
  }, [conversations, removedConversationIds, locallyArchivedIds]);

  const mutedConversationIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of conversations) {
      const selfParticipant = c.participants?.find(
        (p) => p.participantId === user?.id || p.userId === user?.id || p.id === user?.id,
      );
      if (Boolean(selfParticipant?.isMuted ?? c.isMuted)) {
        ids.add(c.id);
      }
    }
    return ids;
  }, [conversations, user?.id]);

  const mutedConversationIdsRef = useRef<Set<string>>(mutedConversationIds);
  mutedConversationIdsRef.current = mutedConversationIds;

  // Play audio chime when an incoming message arrives for an unmuted conversation from another sender
  useEffect(() => {
    if (!comms?.client?.events) return;
    const unsub = comms.client.events.on('messageReceived', (msg) => {
      if (msg?.senderId && user?.id && msg.senderId === user.id) {
        return;
      }
      if (msg?.conversationId && mutedConversationIdsRef.current.has(msg.conversationId)) {
        return;
      }
      playMessageChime();
    });
    return () => {
      unsub();
    };
  }, [comms?.client, user?.id]);

  // Mark active conversation read once per (conversationId, lastMessageSeq) when selected in an open drawer
  const lastMarkedReadRef = useRef<{ conversationId: string; lastMessageSeq: number } | null>(null);
  const activeConversationLastSeq = useMemo(() => {
    if (!activeConversationId) return 0;
    const active = conversations.find((c) => c.id === activeConversationId);
    return active?.lastSeq ?? 0;
  }, [conversations, activeConversationId]);

  useEffect(() => {
    if (!isChatDrawerOpen || !activeConversationId) {
      lastMarkedReadRef.current = null;
      return;
    }
    const prev = lastMarkedReadRef.current;
    if (
      prev &&
      prev.conversationId === activeConversationId &&
      prev.lastMessageSeq === activeConversationLastSeq
    ) {
      return;
    }
    lastMarkedReadRef.current = {
      conversationId: activeConversationId,
      lastMessageSeq: activeConversationLastSeq,
    };
    if (typeof markConversationRead === 'function') {
      void Promise.resolve(markConversationRead(activeConversationId)).catch(() => {});
    }
  }, [isChatDrawerOpen, activeConversationId, activeConversationLastSeq, markConversationRead]);

  const {
    items: triageItems,
    pendingCount: pendingTriageCount,
    urgentCount: urgentTriageCount,
    isLoading: isTriageLoading,
    error: triageError,
    refresh: refreshTriage,
    answerRequest,
    requestVisit,
    declineRequest,
    routeToStaff,
  } = useTriageQueue(facilityId);

  const [selectedScope, setSelectedScope] = useState<ConversationScopeFilter>('All');
  const [searchQuery, setSearchQuery] = useState('');

  const handleDeleteConversation = useCallback(
    async (id: string) => {
      setRemovedConversationIds((prev) => new Set(prev).add(id));
      setActiveConversationId(undefined);
      try {
        const cleanBase = getCommsApiBaseUrl().trim().replace(/\/+$/, '');
        if (cleanBase) {
          let ticket = comms?.activeTicket?.ticket;
          if (!ticket && comms?.refreshTicket) {
            try {
              const refreshed = await comms.refreshTicket();
              ticket = refreshed?.ticket;
            } catch {
              // ignore
            }
          }
          const headers = {
            'Content-Type': 'application/json',
            ...(ticket ? { Authorization: `Bearer ${ticket}` } : {}),
          };
          const deleteRes = await fetch(`${cleanBase}/api/v1/comms/conversations/${id}`, {
            method: 'DELETE',
            headers,
          });
          if (!deleteRes.ok) {
            // Fallback to close if DELETE is rejected
            const closeRes = await fetch(`${cleanBase}/api/v1/comms/conversations/${id}/close`, {
              method: 'POST',
              headers,
              body: JSON.stringify({ notes: 'Deleted by clinician', tenantId: facilityId }),
            });
            if (!closeRes.ok) {
              throw new Error(`Server returned HTTP ${closeRes.status}`);
            }
          }
        }
        await refreshConversations();
        notify.success('Conversation deleted.');
      } catch (err) {
        setRemovedConversationIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        console.warn('Failed to delete/close conversation on server:', err);
        notify.error('Failed to delete conversation on server.');
      }
    },
    [comms, facilityId, refreshConversations, setActiveConversationId],
  );

  const handleCloseAndArchive = useCallback(
    async (id: string) => {
      setLocallyArchivedIds((prev) => new Set(prev).add(id));
      setActiveConversationId(undefined);
      try {
        const cleanBase = getCommsApiBaseUrl().trim().replace(/\/+$/, '');
        if (cleanBase) {
          let ticket = comms?.activeTicket?.ticket;
          if (!ticket && comms?.refreshTicket) {
            try {
              const refreshed = await comms.refreshTicket();
              ticket = refreshed?.ticket;
            } catch {
              // ignore
            }
          }
          const res = await fetch(`${cleanBase}/api/v1/comms/conversations/${id}/close`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(ticket ? { Authorization: `Bearer ${ticket}` } : {}),
            },
            body: JSON.stringify({ notes: 'Closed and archived', tenantId: facilityId }),
          });
          if (!res.ok) {
            throw new Error(`Server returned HTTP ${res.status}`);
          }
        }
        const existingConversation = conversations.find((c) => c.id === id);
        if (existingConversation) {
          comms?.client?.events?.emit?.('conversationUpdated', {
            ...existingConversation,
            status: 'Closed' as const,
          });
        }
        await refreshConversations();
        notify.success('Conversation closed and archived.');
      } catch (err) {
        setLocallyArchivedIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        console.warn('Failed to archive conversation on server:', err);
        notify.error('Failed to archive conversation on server.');
      }
    },
    [comms, conversations, facilityId, refreshConversations, setActiveConversationId],
  );

  const chatItems: ChatDrawerItem[] = useMemo(() => {
    return conversations
      .filter((c) => {
        if (removedConversationIds.has(c.id)) return false;
        if (c.scope === 'StaffContext' && c.contextType === 'TeleconsultCall') return false;
        const isArchived = isConversationClosed(c) || locallyArchivedIds.has(c.id);
        if (selectedScope === 'Archived') {
          if (!isArchived) return false;
        } else if (selectedScope === 'Unread') {
          if (isArchived) return false;
          if ((c.unreadCount ?? 0) <= 0) return false;
        } else {
          if (isArchived) return false;
          if (selectedScope !== 'All' && c.scope !== selectedScope) return false;
        }
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const displayTitle = resolveConversationDisplayTitle(
            c,
            user?.id,
            user?.name,
            (p) => {
              const pid = p.participantId || p.userId || p.id;
              const match = staff.find((s) => s.id === pid);
              return match ? formatStaffName(match) : null;
            },
          ).toLowerCase();
          const categoryLabel =
            c.scope === 'PatientFacility' && c.category
              ? formatMessageCategory(c.category, 'clinical').toLowerCase()
              : '';
          return (
            displayTitle.includes(q) ||
            Boolean(categoryLabel && categoryLabel.includes(q)) ||
            Boolean(c.title && c.title.toLowerCase().includes(q)) ||
            Boolean(c.lastMessageSnippet && c.lastMessageSnippet.toLowerCase().includes(q))
          );
        }
        return true;
      })
      .map((c) => {
        const isArchived = isConversationClosed(c) || locallyArchivedIds.has(c.id);
        return {
          id: c.id,
          scope: c.scope as ChatDrawerItem['scope'],
          title: resolveConversationDisplayTitle(
            c,
            user?.id,
            user?.name,
            (p) => {
              const pid = p.participantId || p.userId || p.id;
              const match = staff.find((s) => s.id === pid);
              return match ? formatStaffName(match) : null;
            },
          ),
          subtitle:
            c.scope === 'PatientFacility' && c.category
              ? formatMessageCategory(c.category, 'clinical')
              : undefined,
          lastMessageSnippet: c.lastMessageSnippet ?? undefined,
          lastMessageAtUtc: c.lastMessageAtUtc ?? undefined,
          unreadCount: c.unreadCount ?? 0,
          urgentCount: c.priority === 'Urgent' ? 1 : 0,
          isEmergency: c.priority === 'Critical',
          isActive: c.id === activeConversationId,
          isArchived,
          isMuted: mutedConversationIds.has(c.id),
        };
      });
  }, [
    conversations,
    removedConversationIds,
    locallyArchivedIds,
    selectedScope,
    searchQuery,
    activeConversationId,
    user,
    staff,
    mutedConversationIds,
  ]);

  const directPeerLookup = useMemo(() => {
    const map = new Map<string, { staffId?: string | null; displayName?: string | null }>();
    for (const c of conversations) {
      if (c.scope !== 'Direct') continue;
      const peer = c.participants?.find((p) => {
        const pid = p.participantId || p.userId || p.id;
        return Boolean(pid && pid !== user?.id);
      });
      map.set(c.id, {
        staffId: peer?.participantId || peer?.userId || peer?.id || null,
        displayName: peer?.displayName || c.title || null,
      });
    }
    return map;
  }, [conversations, user?.id]);

  const triageStaffOptions: TriageStaffOption[] = useMemo(() => {
    return staff
      .filter((s) => s.isActive !== false)
      .map((s) => ({
        id: s.id,
        name: formatStaffName(s),
        role: s.roleName || s.role || null,
        avatarUrl: s.avatarUrl ?? null,
      }));
  }, [staff]);

  const mappedTriageItems: TriageQueueItem[] = useMemo(() => {
    return triageItems.map((i) => ({
      conversationId: i.id,
      requestId: i.id,
      patientId: i.contextId || i.id,
      patientNameMasked:
        i.patientFullName || resolvePatientFacilityDisplayTitle(i, 'Patient Inquiry'),
      patientDobMasked: '',
      patientAgeGender: `${i.patientAge || 'Adult'} • ${i.patientSex || 'Patient'}`,
      category: formatMessageCategory(i.category || 'General', 'clinical'),
      contentText: i.lastMessageSnippet || 'Patient inquiry pending triage review.',
      priority: (i.priority as 'Emergency' | 'Urgent' | 'Routine') || 'Routine',
      status: (i.status as 'Submitted' | 'WithTriage' | 'Routed') || 'Submitted',
      submittedAtUtc: i.createdAtUtc,
      triageDueAtUtc: i.triageDueAtUtc || i.createdAtUtc,
      isOffHours: false,
      slaBreached: i.isSlaBreached,
      slaTimeRemainingSeconds: i.slaTimeRemainingSeconds,
      isEmergencyConfirmed: i.isEmergencyConfirmed ?? false,
      assignedStaffId: i.assignedStaffId ?? undefined,
      assignedStaffName: i.assignedStaffName ?? undefined,
    }));
  }, [triageItems]);

  const handleExecuteDisposition = useCallback(
    async (payload: TriageDispositionExtendedPayload) => {
      try {
        if (payload.disposition === 'Answered') {
          await answerRequest(
            payload.conversationId,
            payload.replyText || 'Inquiry answered by clinic staff.',
          );
          notify.success('Inquiry disposition recorded: Answered.');
        } else if (payload.disposition === 'NeedsVisit') {
          await requestVisit(
            payload.conversationId,
            payload.replyText || 'In-clinic consultation recommended for patient evaluation.',
          );
          notify.success('Inquiry disposition recorded: In-Clinic Visit Requested.');
        } else if (payload.disposition === 'Declined') {
          await declineRequest(
            payload.conversationId,
            payload.declineReasonCode || 'OTHER',
            payload.declineNotes || 'Request could not be processed.',
          );
          notify.success('Inquiry disposition recorded: Declined.');
        } else if (payload.disposition === 'Routed') {
          const routedStaffId = payload.routedStaffId || user?.id || 'staff';
          const matchedStaff = staff.find((s) => s.id === routedStaffId);
          const routedStaffName =
            payload.routedStaffName ||
            (matchedStaff ? formatStaffName(matchedStaff) : undefined) ||
            (routedStaffId === user?.id ? user?.name : undefined) ||
            'Attending Clinician';
          await routeToStaff(
            payload.conversationId,
            routedStaffId,
            routedStaffName,
            payload.routedPriority || 'Routine',
            payload.replyText,
          );
          if (payload.routedStaffName || matchedStaff) {
            notify.success(`Inquiry routed to ${routedStaffName}.`);
          } else {
            notify.success('Inquiry routed to attending clinician.');
          }
        }
      } catch (err) {
        notify.error(err instanceof Error ? err.message : 'Failed to record triage disposition.');
      }
    },
    [answerRequest, requestVisit, declineRequest, routeToStaff, staff, user?.id, user?.name],
  );

  const { width: windowWidth, height: rawWindowHeight } = useWindowDimensions();
  const windowHeight = Math.max(600, rawWindowHeight || 844);
  const [isMounted, setIsMounted] = useState(isChatDrawerOpen);
  const [scopeScrollMetrics, setScopeScrollMetrics] = useState({
    scrollX: 0,
    viewportWidth: 0,
    contentWidth: 0,
  });

  const drawerTabOptions = useMemo<ReadonlyArray<TabOption<'conversations' | 'triage'>>>(
    () => [
      {
        value: 'conversations',
        label: 'Conversations',
        icon: 'message',
        count:
          activeUnreadCount > 0
            ? activeUnreadCount > 99
              ? '99+'
              : activeUnreadCount
            : undefined,
        badgeVariant: 'primary',
      },
      {
        value: 'triage',
        label: 'Triage Requests',
        icon: 'heartPulse',
        count:
          pendingTriageCount > 0
            ? pendingTriageCount > 99
              ? '99+'
              : pendingTriageCount
            : undefined,
        badgeVariant: urgentTriageCount > 0 ? 'emergency' : 'primary',
      },
    ],
    [activeUnreadCount, pendingTriageCount, urgentTriageCount],
  );

  const slideAnim = useRef(new Animated.Value(isChatDrawerOpen ? 0 : 1)).current;
  const opacityAnim = useRef(new Animated.Value(isChatDrawerOpen ? 1 : 0)).current;
  const widthAnim = useRef(new Animated.Value(isMaximized ? 1 : 0)).current;

  useEffect(() => {
    if (isChatDrawerOpen) {
      setIsMounted(true);
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: 0,
          duration: 250,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(opacityAnim, {
          toValue: 1,
          duration: 250,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]).start();
    } else {
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: 1,
          duration: 200,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(opacityAnim, {
          toValue: 0,
          duration: 200,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]).start(() => {
        setIsMounted(false);
      });
    }
  }, [isChatDrawerOpen, opacityAnim, slideAnim]);

  useEffect(() => {
    Animated.timing(widthAnim, {
      toValue: isMaximized ? 1 : 0,
      duration: 280,
      useNativeDriver: false,
    }).start();
  }, [isMaximized, widthAnim]);

  const handleClose = useCallback(() => {
    Animated.parallel([
      Animated.timing(slideAnim, {
        toValue: 1,
        duration: 200,
        useNativeDriver: Platform.OS !== 'web',
      }),
      Animated.timing(opacityAnim, {
        toValue: 0,
        duration: 200,
        useNativeDriver: Platform.OS !== 'web',
      }),
    ]).start(() => {
      setIsMounted(false);
      closeChatDrawer();
    });
  }, [closeChatDrawer, opacityAnim, slideAnim]);

  const handleCloseRef = useRef(handleClose);
  handleCloseRef.current = handleClose;

  // Coordinate desktop drawer z-index and Escape priority with child modals via modalStack
  const {
    modalId: drawerModalId,
    depth: drawerDepth,
    zIndex: drawerZIndex,
  } = useModalStack(Boolean(isWorkstation && isChatDrawerOpen), {
    id: 'clinic-comms-drawer',
    onClose: () => handleCloseRef.current(),
  });

  // Clean web Escape dismissal that respects open child modals (NewConversationModal, Rename, Action Menu, etc.)
  useEffect(() => {
    if (Platform.OS !== 'web' || !isChatDrawerOpen || typeof window === 'undefined') {
      return;
    }
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || ev.defaultPrevented) return;
      if (isWorkstation) {
        const top = getTopModal();
        if (top && top.id !== drawerModalId) return;
      } else if (getActiveModalCount() > 0) {
        return;
      }
      if (typeof document !== 'undefined') {
        const doc = document as Document & { webkitFullscreenElement?: Element | null };
        if (doc.fullscreenElement || doc.webkitFullscreenElement) {
          return;
        }
      }
      ev.preventDefault();
      handleCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isChatDrawerOpen, isWorkstation, drawerModalId]);

  const handleOpenPatientChart = useCallback(
    (patientId: string) => {
      handleClose();
      navigation.navigate('Patients', {
        patientId,
        tab: 'chart',
      });
    },
    [handleClose, navigation],
  );

  const connectionStateDisplay =
    status === 'connected'
      ? 'Connected'
      : status === 'reconnecting'
      ? 'Reconnecting'
      : status === 'connecting' || status === 'acquiring_ticket'
      ? 'Connecting'
      : 'Disconnected';

  const isSpinning = isReconnecting || isManualReconnecting || status === 'connecting' || status === 'acquiring_ticket';

  const handleManualReconnect = useCallback(async () => {
    if (isManualReconnecting) return;
    setIsManualReconnecting(true);
    try {
      if (typeof reconnect === 'function') {
        // Enforce 8s timeout so manual reconnect never hangs indefinitely
        await Promise.race([
          reconnect(),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Connection timed out. Please verify network connectivity.')), 8000)
          ),
        ]);
      }
      await Promise.allSettled([
        refreshConversations?.(),
        refreshTriage?.(),
      ]);
      notify.success('Reconnected to clinic communications.');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Reconnect attempt failed.');
    } finally {
      setIsManualReconnecting(false);
    }
  }, [reconnect, refreshConversations, refreshTriage, isManualReconnecting]);

  const handleNewConversation = useCallback(() => {
    setIsNewConvModalOpen(true);
  }, []);

  const handleToggleMaximize = useCallback((event?: any) => {
    if (Platform.OS === 'web') {
      const dismissFocusAndTooltip = () => {
        try {
          const target = event?.currentTarget as HTMLElement | undefined;
          if (target && typeof target.blur === 'function') {
            target.blur();
          }
          if (target && typeof target.dispatchEvent === 'function' && typeof Event === 'function') {
            target.dispatchEvent(new Event('pointerout', { bubbles: true }));
          }
          if (typeof document !== 'undefined') {
            const active = document.activeElement as HTMLElement | null;
            if (active && typeof active.blur === 'function') {
              active.blur();
            }
          }
        } catch {
          // Ignore web focus/tooltip cleanup edge cases
        }
      };
      dismissFocusAndTooltip();
      if (typeof setTimeout === 'function') {
        setTimeout(dismissFocusAndTooltip, 0);
      }
    }
    setIsMaximized((prev) => !prev);
  }, []);

  if (!isMounted && !isChatDrawerOpen) {
    return null;
  }

  const connectionBadgeLabel =
    status === 'connected'
      ? 'Connected'
      : status === 'connecting' || status === 'acquiring_ticket'
      ? 'Connecting...'
      : status === 'reconnecting' || isReconnecting || isManualReconnecting
      ? 'Reconnecting...'
      : 'Offline';

  const connectionBadgeVariant: BadgeVariant =
    status === 'connected'
      ? 'success'
      : isSpinning || status === 'reconnecting'
      ? 'warning'
      : 'emergency';

  const connectionBadgeIcon =
    status === 'connected'
      ? 'checkCircle'
      : isSpinning || status === 'reconnecting'
      ? 'clock'
      : 'alertCircle';

  const canScrollScopesLeft = scopeScrollMetrics.scrollX > 4;
  const canScrollScopesRight =
    scopeScrollMetrics.contentWidth > scopeScrollMetrics.viewportWidth + 4
      ? scopeScrollMetrics.contentWidth -
          scopeScrollMetrics.viewportWidth -
          scopeScrollMetrics.scrollX >
        4
      : scopeScrollMetrics.viewportWidth === 0;
  const scopesFadeMask =
    Platform.OS === 'web'
      ? canScrollScopesLeft && canScrollScopesRight
        ? 'linear-gradient(to right, transparent 0, black 20px, black calc(100% - 28px), transparent 100%)'
        : canScrollScopesRight
          ? 'linear-gradient(to right, black 0, black calc(100% - 28px), transparent 100%)'
          : canScrollScopesLeft
            ? 'linear-gradient(to right, transparent 0, black 20px, black 100%)'
            : undefined
      : undefined;
  const scopesFadeStyle = scopesFadeMask
    ? ({ maskImage: scopesFadeMask, WebkitMaskImage: scopesFadeMask } as unknown as ViewStyle)
    : null;

  const drawerContent = (
    <View style={styles.drawerPane}>
      {/* Top Header Control Row */}
      <View style={styles.topControlRow}>
        <View style={styles.headerLeftGroup}>
          <ThemedText variant="title" color={theme.colors.text}>
            Messages
          </ThemedText>

          {/* Quiet live green dot with ripple pulse when healthy; full semantic Badge when degraded */}
          {status === 'connected' && !isSpinning ? (
            <LiveStatusRippleDot
              wrapStyle={styles.connectedStatusDotWrap}
              ringStyle={styles.connectedStatusRipple}
              dotStyle={styles.connectedStatusDot}
            />
          ) : (
            <Badge
              label={connectionBadgeLabel}
              variant={connectionBadgeVariant}
              size="sm"
              icon={connectionBadgeIcon}
              tooltip={false}
            />
          )}
        </View>

        <View style={styles.headerActionsGroup}>
          <Button
            variant="ghost"
            size="sm"
            icon="refresh"
            iconOnly
            spinIcon={isSpinning}
            loading={isManualReconnecting}
            disabled={isManualReconnecting}
            onPress={handleManualReconnect}
            tooltip="Reconnect & refresh messages"
            tooltipPlacement="bottom"
            accessibilityLabel="Manual reconnect to clinic communications"
          />
          <View style={styles.headerActionSeparator} accessible={false} />
          <Button
            variant="ghost"
            size="sm"
            icon={isMaximized ? 'minimize' : 'maximize'}
            iconOnly
            tooltipPlacement="bottom"
            onPress={handleToggleMaximize}
            accessibilityLabel={isMaximized ? 'Collapse side panel' : 'Expand side panel'}
          />
          <Button
            variant="ghost"
            size="sm"
            icon="close"
            iconOnly
            tooltipPlacement="bottom"
            onPress={handleClose}
            accessibilityLabel="Close communications panel"
          />
        </View>
      </View>

      {/* Canonical Segmented Dual-Tab Bar with Smooth Sliding Indicator */}
      {!activeConversationId && canViewTriage && (
        <View style={styles.drawerTabsContainer}>
          <Tabs
            variant="segmented"
            size="md"
            fullWidth
            options={drawerTabOptions}
            value={drawerTab}
            onChange={setDrawerTab}
            accessibilityLabel="Messaging sections"
            testID="comms-drawer-section-tabs"
          />
        </View>
      )}

      {/* Main Drawer Body */}
      <View style={styles.drawerBody}>
        {activeConversationId ? (
          <ClinicActiveThread
            conversationId={activeConversationId}
            initialConversation={(() => {
              const found = conversations.find((c) => c.id === activeConversationId);
              if (found && locallyArchivedIds.has(found.id) && !isConversationClosed(found)) {
                return {
                  ...found,
                  status: 'Closed' as const,
                  closedAtUtc: found.closedAtUtc ?? new Date().toISOString(),
                };
              }
              return found;
            })()}
            onReopenConversation={async (reopened) => {
              setLocallyArchivedIds((prev) => {
                if (!prev.has(reopened.id)) return prev;
                const next = new Set(prev);
                next.delete(reopened.id);
                return next;
              });
              await Promise.allSettled([refreshConversations?.(), refreshTriage?.()]);
            }}
            isMuted={mutedConversationIds.has(activeConversationId)}
            onToggleMute={async (nextMuted) => {
              if (nextMuted) {
                mutedConversationIdsRef.current = new Set(mutedConversationIdsRef.current).add(
                  activeConversationId,
                );
              } else {
                const next = new Set(mutedConversationIdsRef.current);
                next.delete(activeConversationId);
                mutedConversationIdsRef.current = next;
              }
              await setConversationMuted?.(activeConversationId, nextMuted);
            }}
            onBack={() => setActiveConversationId(undefined)}
            onOpenPatientChart={handleOpenPatientChart}
            currentUserId={user?.id || ''}
            onDeleteConversation={handleDeleteConversation}
            onCloseAndArchive={handleCloseAndArchive}
            onConversationRenamed={() => {
              void refreshConversations?.();
            }}
            skipAutoMarkRead
          />
        ) : drawerTab === 'triage' && canViewTriage ? (
          <TriageQueueView
            items={mappedTriageItems}
            facilityName={facilityName}
            staffOptions={triageStaffOptions}
            renderStaffAvatar={(member) => (
              <StaffAvatar
                name={member.name}
                avatarUrl={member.avatarUrl}
                size={theme.sizes.controlSm}
                tone="subtle"
              />
            )}
            renderFilterBar={({ filters, activeFilter: currentFilter, onFilterChange: onSelectFilter, counts }) => (
              <View style={styles.triageFilterBar}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.triageFilterScroll}
                >
                  {filters.map((filter) => {
                    const chipTone: ChipTone =
                      filter === 'Emergency'
                        ? 'danger'
                        : filter === 'Urgent'
                          ? 'warning'
                          : 'primary';
                    const filterCount = counts[filter];
                    return (
                      <Chip
                        key={filter}
                        label={filter}
                        size="sm"
                        tone={chipTone}
                        selected={currentFilter === filter}
                        count={filter !== 'All' && filterCount > 0 ? filterCount : undefined}
                        onPress={() => onSelectFilter(filter)}
                        testID={`triage-filter-chip-${filter}`}
                      />
                    );
                  })}
                </ScrollView>
              </View>
            )}
            renderEmptyState={({ facilityName: resolvedClinic, onRefresh: onTriageRefresh }) => (
              <View style={styles.triageEmptyWrap}>
                <EmptyState
                  icon="checkCircle"
                  title="Queue Clear - All caught up!"
                  description={`Inbound patient inquiries for ${resolvedClinic} will appear here with live SLA countdowns.`}
                  actionTitle="Refresh Queue"
                  onAction={onTriageRefresh}
                  style={styles.emptyStateCard}
                />
              </View>
            )}
            renderErrorState={({ error: errMessage, onRefresh: onTriageRefresh }) => (
              <View style={styles.triageEmptyWrap}>
                <ErrorState
                  compact
                  title="Triage Connection Error"
                  message={errMessage}
                  onRetry={onTriageRefresh}
                  style={styles.emptyStateCard}
                />
              </View>
            )}
            renderCardActions={({ onAnswer, onNeedsVisit, onRoute, onDecline }) => (
              <View style={styles.triageCardActions}>
                <Button
                  title="Answer"
                  variant="primary"
                  size="xs"
                  onPress={onAnswer}
                  accessibilityLabel="Answer inquiry"
                  style={styles.triageActionBtn}
                />
                <Button
                  title="Needs Visit"
                  variant="outline"
                  size="xs"
                  onPress={onNeedsVisit}
                  accessibilityLabel="Flag as needs visit"
                  style={styles.triageActionBtn}
                />
                <Button
                  title="Route"
                  variant="secondary"
                  size="xs"
                  onPress={onRoute}
                  accessibilityLabel="Route to provider"
                  style={styles.triageActionBtn}
                />
                <Button
                  title="Decline"
                  variant="dangerGhost"
                  size="xs"
                  onPress={onDecline}
                  accessibilityLabel="Decline inquiry"
                  style={styles.triageActionBtn}
                />
              </View>
            )}
            renderDispositionModal={(m) => (
              <Modal
                visible={m.visible}
                onClose={m.onClose}
                title={
                  m.mode === 'Answer'
                    ? 'Answer Patient Inquiry'
                    : m.mode === 'Decline'
                      ? 'Decline Inquiry'
                      : 'Route Inquiry to Care Team'
                }
                subtitle={
                  m.mode === 'Answer'
                    ? 'Send a direct clinical reply to the patient.'
                    : m.mode === 'Decline'
                      ? 'Select a mandatory reason code before declining this request.'
                      : 'Assign this triage inquiry to a colleague on your care team.'
                }
                maxWidth={520}
                footer={
                  <View style={styles.modalFooterRow}>
                    <Button
                      title="Cancel"
                      variant="outline"
                      onPress={m.onClose}
                      disabled={m.isSubmitting}
                    />
                    <Button
                      title={m.isSubmitting ? 'Submitting...' : 'Confirm Decision'}
                      variant={m.mode === 'Decline' ? 'danger' : 'primary'}
                      loading={m.isSubmitting}
                      disabled={m.isSubmitting}
                      onPress={() => {
                        void m.onSubmit();
                      }}
                    />
                  </View>
                }
              >
                <View style={styles.dispositionModalBody}>
                  {m.mode === 'Answer' ? (
                    <Input
                      label="Clinical Response"
                      value={m.replyText}
                      onChangeText={m.onChangeReplyText}
                      placeholder="Type public clinical response..."
                      multiline
                      numberOfLines={4}
                    />
                  ) : null}

                  {m.mode === 'Decline' ? (
                    <View style={styles.dispositionSection}>
                      <ThemedText variant="smallBold" color={theme.colors.text}>
                        Reason Code
                      </ThemedText>
                      <View style={styles.declineChipsWrap}>
                        {m.declineReasons.map((reason) => (
                          <Chip
                            key={reason.code}
                            label={reason.label}
                            size="sm"
                            tone="danger"
                            selected={m.declineReason === reason.code}
                            onPress={() => m.onChangeDeclineReason(reason.code)}
                          />
                        ))}
                      </View>
                      <Input
                        label="Internal Notes (Optional)"
                        value={m.declineNotes}
                        onChangeText={m.onChangeDeclineNotes}
                        placeholder="Optional internal decline notes..."
                        multiline
                        numberOfLines={2}
                      />
                    </View>
                  ) : null}

                  {m.mode === 'Route' ? (
                    m.staffOptions.length > 0 ? (
                      <View style={styles.dispositionSection}>
                        <ThemedText variant="smallBold" color={theme.colors.text}>
                          Select Colleague
                        </ThemedText>
                        {m.staffOptions.length > 5 ? (
                          <SearchBar
                            size="sm"
                            value={m.routeStaffSearch}
                            onChangeText={m.onChangeRouteStaffSearch}
                            placeholder="Filter colleagues by name or role..."
                            accessibilityLabel="Filter colleagues"
                          />
                        ) : null}
                        <ScrollView style={styles.routeColleagueList} nestedScrollEnabled>
                          {m.filteredStaffOptions.length === 0 ? (
                            <View style={styles.routeEmptyColleague}>
                              <ThemedText variant="small" color={theme.colors.textMuted}>
                                No matching colleagues found.
                              </ThemedText>
                            </View>
                          ) : (
                            m.filteredStaffOptions.map((member) => {
                              const isSelected = m.selectedRouteStaffId === member.id;
                              return (
                                <Pressable
                                  key={member.id}
                                  testID={`route-staff-option-${member.id}`}
                                  onPress={() => m.onSelectRouteStaffId(member.id)}
                                  style={[
                                    styles.routeColleagueRow,
                                    isSelected && styles.routeColleagueRowSelected,
                                  ]}
                                  accessibilityRole="button"
                                  accessibilityState={{ selected: isSelected }}
                                  accessibilityLabel={`Route to ${member.name}${member.role ? `, ${member.role}` : ''}`}
                                >
                                  <StaffAvatar
                                    name={member.name}
                                    avatarUrl={member.avatarUrl}
                                    size={theme.sizes.controlSm}
                                    tone="subtle"
                                  />
                                  <View style={styles.routeColleagueInfo}>
                                    <ThemedText variant="bodyBold" color={theme.colors.text} numberOfLines={1}>
                                      {member.name}
                                    </ThemedText>
                                    {member.role ? (
                                      <Badge label={member.role} size="xs" variant="neutral" />
                                    ) : null}
                                  </View>
                                  {isSelected ? (
                                    <Icon name="check" size={theme.sizes.iconSm} color={theme.colors.primary} />
                                  ) : null}
                                </Pressable>
                              );
                            })
                          )}
                        </ScrollView>
                      </View>
                    ) : (
                      <ThemedText variant="body" color={theme.colors.textSecondary}>
                        This inquiry will be assigned to the facility care team queue with priority.
                      </ThemedText>
                    )
                  ) : null}
                </View>
              </Modal>
            )}
            onExecuteDisposition={handleExecuteDisposition}
            onRefresh={refreshTriage}
            onSelectCard={(conversationId) => setActiveConversationId(conversationId)}
            isLoading={isTriageLoading}
            error={triageError ? triageError.message : null}
            activeFilter={triageFilter}
            onFilterChange={setTriageFilter}
            colors={resolvedCommsColors}
          />
        ) : (
          <ChatDrawer
            items={chatItems}
            activeConversationId={activeConversationId}
            onSelectConversation={(id) => setActiveConversationId(id)}
            selectedScope={selectedScope}
            onSelectScope={(scope) => setSelectedScope(scope)}
            unreadFilterCount={unreadConversationCount}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            connectionState={connectionStateDisplay}
            loading={isLoading}
            error={error ? error.message : null}
            onNewConversation={handleNewConversation}
            colors={resolvedCommsColors}
            style={styles.embeddedDrawer}
            renderSearchBar={({ value, onChangeText, placeholder }) => (
              <SearchBar
                size="sm"
                value={value}
                onChangeText={onChangeText}
                placeholder={placeholder}
                accessibilityLabel="Search conversations"
                containerStyle={styles.drawerSearchBar}
              />
            )}
            renderNewButton={({ onPress }) => (
              <Button
                title="New"
                icon="plus"
                variant="primary"
                size="sm"
                onPress={onPress}
                accessibilityLabel="New conversation"
              />
            )}
            renderScopeFilters={({ scopes, selectedScope: activeScope, onSelectScope: selectScope, unreadCount: unreadTotal }) => (
              <View
                style={[styles.scopesFadeWrap, scopesFadeStyle]}
                onLayout={(event) => {
                  const w = event?.nativeEvent?.layout?.width ?? 0;
                  if (w > 0) {
                    setScopeScrollMetrics((prev) =>
                      Math.abs(prev.viewportWidth - w) < 1 ? prev : { ...prev, viewportWidth: w },
                    );
                  }
                }}
              >
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.scopeChipsScroll}
                  scrollEventThrottle={16}
                  onScroll={(event) => {
                    const nextX = Math.max(0, event?.nativeEvent?.contentOffset?.x ?? 0);
                    setScopeScrollMetrics((prev) =>
                      Math.abs(prev.scrollX - nextX) < 1 ? prev : { ...prev, scrollX: nextX },
                    );
                  }}
                  onContentSizeChange={(w) => {
                    if (w > 0) {
                      setScopeScrollMetrics((prev) =>
                        Math.abs(prev.contentWidth - w) < 1 ? prev : { ...prev, contentWidth: w },
                      );
                    }
                  }}
                >
                  {scopes.map((scope) => {
                    const isSelected = activeScope === scope;
                    const displayUnread = unreadTotal > 99 ? '99+' : unreadTotal;
                    const label =
                      scope === 'PatientFacility'
                        ? 'Triage'
                        : scope === 'StaffContext'
                          ? 'Care Team'
                          : scope;
                    const a11yLabel =
                      scope === 'Unread' && unreadTotal > 0
                        ? `Unread (${displayUnread})`
                        : label;
                    return (
                      <Chip
                        key={scope}
                        label={label}
                        size="sm"
                        selected={isSelected}
                        count={scope === 'Unread' && unreadTotal > 0 ? displayUnread : undefined}
                        onPress={() => selectScope(scope)}
                        testID={`scope-chip-${scope}`}
                        accessibilityLabel={a11yLabel}
                      />
                    );
                  })}
                </ScrollView>
              </View>
            )}
            renderErrorState={({ error: errMessage }) => (
              <View style={styles.triageEmptyWrap}>
                <ErrorState
                  compact
                  title="Unable to Load Conversations"
                  message={errMessage}
                  onRetry={() => {
                    void refreshConversations?.();
                  }}
                  style={styles.emptyStateCard}
                />
              </View>
            )}
            renderSearchIcon={() => (
              <Icon name="search" size={16} color={theme.colors.textMuted} />
            )}
            renderAvatar={(item) => {
              if (item.scope !== 'Direct') return null;
              const peer = directPeerLookup.get(item.id);
              const avatarUrl = findStaffAvatarUrl(
                staff,
                peer?.staffId,
                peer?.displayName || item.title,
              );
              return (
                <StaffAvatar
                  name={item.title}
                  avatarUrl={avatarUrl}
                  size={36}
                  tone="subtle"
                />
              );
            }}
            renderScopeIcon={(scope) => {
              switch (scope) {
                case 'Direct':
                  return null; // Handled by renderAvatar with StaffAvatar
                case 'StaffContext':
                  return <Icon name="users" size={16} color={theme.colors.primary} />;
                case 'Facility':
                  return <Icon name="clinic" size={16} color={theme.colors.primary} />;
                case 'PatientFacility':
                  return <Icon name="heartPulse" size={16} color={theme.colors.primary} />;
                default:
                  return <Icon name="message" size={16} color={theme.colors.primary} />;
              }
            }}
            renderEmptyState={() =>
              selectedScope === 'Archived' ? (
                <EmptyState
                  icon="archive"
                  title="No Archived Conversations"
                  description={
                    searchQuery.trim()
                      ? 'No archived conversations match your search.'
                      : 'Closed and archived conversations will appear here.'
                  }
                  style={styles.emptyStateCard}
                />
              ) : selectedScope === 'Unread' ? (
                <EmptyState
                  icon="checkCircle"
                  title="No Unread Conversations"
                  description={
                    searchQuery.trim()
                      ? 'No unread conversations match your search.'
                      : 'You are all caught up. No unread conversations.'
                  }
                  style={styles.emptyStateCard}
                />
              ) : (
                <EmptyState
                  icon="message"
                  title="No Conversations"
                  description="No messages match your selected filter."
                  actionTitle="Start Conversation"
                  onAction={handleNewConversation}
                  style={styles.emptyStateCard}
                />
              )
            }
          />
        )}
      </View>

      {/* New Conversation Modal */}
      <NewConversationModal
        visible={isNewConvModalOpen}
        onClose={() => setIsNewConvModalOpen(false)}
        onCreateConversation={async (params) => {
          const created = await createConversation({
            scope: params.scope,
            title: params.title,
            contextType:
              params.scope === 'Facility'
                ? params.department
                  ? 'Department'
                  : undefined
                : params.scope === 'StaffContext'
                ? params.patientId
                  ? 'Patient'
                  : undefined
                : undefined,
            contextId:
              params.scope === 'Facility'
                ? params.department
                : params.scope === 'StaffContext'
                ? params.patientId
                : undefined,
            department: params.department,
            participantStaffIds: params.participantStaffIds,
            participants: params.participants,
          });
          setActiveConversationId(created.id);
          setIsNewConvModalOpen(false);
        }}
      />
    </View>
  );

  const normalWidth = Math.min(460, windowWidth);
  const targetWidth = windowWidth;
  const animatedWidth = widthAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [normalWidth, targetWidth],
  });
  const slideX = slideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, isMaximized ? windowWidth : Math.min(windowWidth, 500)],
  });

  // If workstation, render as an overlay docked to the right edge with slide and width expansion
  if (isWorkstation) {
    return (
      <ModalStackContext.Provider
        value={{
          parentDepth: drawerDepth,
          parentModalId: drawerModalId,
          parentZIndex: drawerZIndex,
        }}
      >
        <View style={[styles.desktopOverlay, { zIndex: drawerZIndex }]}>
          <Animated.View style={[styles.backdrop, { opacity: opacityAnim }]}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={handleClose}
              accessibilityRole="button"
              accessibilityLabel="Dismiss messages backdrop"
            />
          </Animated.View>
          <Animated.View
            accessibilityRole={'dialog' as any}
            accessibilityLabel="Clinic Messages"
            {...(Platform.OS === 'web'
              ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': 'Clinic Messages' } as Record<string, unknown>)
              : {})}
            style={[
              styles.dockedPanel,
              {
                width: animatedWidth,
                transform: [{ translateX: slideX }],
              },
            ]}
          >
            {drawerContent}
          </Animated.View>
        </View>
      </ModalStackContext.Provider>
    );
  }

  // Mobile / compact: canonical raw Modal bottom sheet with 85% <-> 100% expand and safe-area / keyboard ergonomics
  const slideY = slideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, windowHeight],
  });

  return (
    <Modal
      raw
      visible={isMounted || isChatDrawerOpen}
      onClose={handleClose}
      animationType="none"
      transparent
      zIndex={10000}
    >
      <KeyboardAvoidingView
        style={styles.mobileModalContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Animated.View style={[styles.backdrop, { opacity: opacityAnim }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={handleClose}
            accessibilityRole="button"
            accessibilityLabel="Dismiss messages backdrop"
          />
        </Animated.View>
        <Animated.View
          accessibilityRole={'dialog' as any}
          accessibilityLabel="Clinic Messages"
          {...(Platform.OS === 'web'
            ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': 'Clinic Messages' } as Record<string, unknown>)
            : {})}
          style={[
            styles.mobilePanel,
            isMaximized && styles.mobilePanelMaximized,
            isMaximized && insets.top > 0 && { paddingTop: insets.top },
            insets.bottom > 0 && { paddingBottom: insets.bottom },
            { transform: [{ translateY: slideY }] },
          ]}
        >
          {drawerContent}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function createStyles() {
  return StyleSheet.create({
    desktopOverlay: {
      position: Platform.OS === 'web' ? ('fixed' as 'absolute') : 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      zIndex: 9999,
      flexDirection: 'row',
      justifyContent: 'flex-end',
    },
    backdrop: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: theme.colors.overlay,
    },
    dockedPanel: {
      width: 460,
      height: '100%',
      backgroundColor: theme.colors.surface,
      borderLeftWidth: theme.sizes.borderWidth,
      borderLeftColor: theme.colors.border,
      ...theme.shadows.lg,
    },
    dockedPanelMaximized: {
      width: '100%',
    },
    mobileModalContainer: {
      flex: 1,
      justifyContent: 'flex-end',
    },
    mobilePanel: {
      width: '100%',
      height: '85%',
      backgroundColor: theme.colors.surface,
      borderTopLeftRadius: theme.radii.lg,
      borderTopRightRadius: theme.radii.lg,
      overflow: 'hidden',
      ...(Platform.OS === 'web'
        ? ({
            transition: 'height 240ms cubic-bezier(0.22, 1, 0.36, 1), border-radius 240ms ease',
          } as unknown as ViewStyle)
        : {}),
    },
    mobilePanelMaximized: {
      height: '100%',
      borderTopLeftRadius: 0,
      borderTopRightRadius: 0,
    },
    drawerPane: {
      flex: 1,
      flexDirection: 'column',
      backgroundColor: theme.colors.surface,
    },
    topControlRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: theme.spacing.lg,
      paddingTop: theme.spacing.md,
      paddingBottom: theme.spacing.md,
      minHeight: 56,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      gap: theme.spacing.xs,
    },
    headerLeftGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.sm,
      flex: 1,
      flexWrap: 'wrap',
    },
    connectedStatusDotWrap: {
      width: 20,
      height: 20,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
    },
    connectedStatusRipple: {
      position: 'absolute',
      width: 10,
      height: 10,
      borderRadius: theme.radii.full,
      backgroundColor: theme.colors.success,
    },
    connectedStatusDot: {
      width: 8,
      height: 8,
      borderRadius: theme.radii.full,
      backgroundColor: theme.colors.success,
    },
    headerActionsGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
    },
    headerActionSeparator: {
      width: theme.sizes.borderWidth,
      height: 18,
      backgroundColor: theme.colors.border,
      marginHorizontal: 2,
    },
    drawerTabsContainer: {
      paddingHorizontal: theme.spacing.md,
      paddingTop: theme.spacing.sm,
      paddingBottom: theme.spacing.xs,
      backgroundColor: theme.colors.surface,
    },
    embeddedDrawer: {
      borderRightWidth: 0,
    },
    drawerSearchBar: {
      flex: 1,
    },
    scopesFadeWrap: {
      width: '100%',
      overflow: 'hidden',
    },
    scopeChipsScroll: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
      paddingRight: theme.spacing.lg,
      paddingVertical: 2,
    },
    triageFilterBar: {
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.sm,
      backgroundColor: theme.colors.surface,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.border,
    },
    triageFilterScroll: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
      paddingRight: theme.spacing.md,
    },
    triageEmptyWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: theme.spacing.lg,
      gap: theme.spacing.sm,
    },
    triageCardActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: theme.spacing.xs,
      marginTop: theme.spacing.sm,
    },
    triageActionBtn: {
      flexGrow: 1,
    },
    modalFooterRow: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      alignItems: 'center',
      gap: theme.spacing.sm,
    },
    dispositionModalBody: {
      gap: theme.spacing.md,
    },
    dispositionSection: {
      gap: theme.spacing.sm,
    },
    declineChipsWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: theme.spacing.xs,
    },
    routeColleagueList: {
      maxHeight: 220,
      borderWidth: theme.sizes.borderWidth,
      borderColor: theme.colors.border,
      borderRadius: theme.radii.md,
      backgroundColor: theme.colors.surface,
    },
    routeEmptyColleague: {
      padding: theme.spacing.md,
      alignItems: 'center',
    },
    routeColleagueRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.sm,
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.sm,
      borderBottomWidth: theme.sizes.borderWidth,
      borderBottomColor: theme.colors.borderLight,
      ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as ViewStyle) : {}),
    },
    routeColleagueRowSelected: {
      backgroundColor: theme.colors.primarySubtle,
    },
    routeColleagueInfo: {
      flex: 1,
      minWidth: 0,
      gap: 2,
      alignItems: 'flex-start',
    },
    drawerBody: {
      flex: 1,
    },
    emptyStateCard: {
      width: '100%',
      borderStyle: 'solid',
      borderColor: theme.colors.borderLight,
    },
  });
}
