import React, { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  Platform,
  Animated,
  type GestureResponderEvent,
  type PanResponderGestureState,
} from 'react-native';
import * as ReactNative from 'react-native';

const PanResponder =
  (ReactNative as any).PanResponder || {
    create: (c: any) => ({ panHandlers: {}, ...c }),
  };
import {
  CallWaitingRoom,
  CallStage,
  type CommsCallIconName,
  type ThreadMessage,
} from '@clinicez/comms-sdk/native-ui';
import {
  ClinicInCallChatPanel,
  ClinicParticipantsSidebar,
} from './TeleconsultInCallDrawers';
import {
  CommsContext,
  useAutoVideoOrientation,
  useCallSession,
  useConversations,
  useConversation,
  useSendMessage,
} from '@clinicez/comms-sdk/react';
import {
  LiveKitMediaAdapter,
  LocalPreviewMediaAdapter,
  isScreenShareSupported,
  isWebRtcSupported,
  type IMediaRoomAdapter,
  type MediaAdapterEventType,
  type MediaConnectOptions,
  type MediaConnectionState,
  type MediaEventListener,
  type RemoteMediaParticipant,
} from '@clinicez/comms-sdk/core';
import { useClinicComms, type TeleconsultSessionParams } from '../../context/ClinicCommsContext';
import { useAuth } from '../../context/AuthContext';
import { clinicService, type TeleconsultStatusDto, type TeleconsultGuestInviteDto } from '../../services/clinicService';
import { notify } from '../../utils/feedback';
import { createShadows, darkColors } from '@clinicez/design-tokens';
import { getActiveThemeSnapshot, getActiveThemeState, subscribeActiveTheme, theme } from '../../constants/theme';
import CustomModal from '../ui/Modal';
import Button from '../ui/Button';
import SegmentedControl from '../ui/SegmentedControl';
import ThemedText from '../ui/ThemedText';
import Icon, { type IconName } from '../ui/Icon';

interface WorkstationMediaAdapterOptions {
  shouldPreferLiveKit: () => boolean;
  onModeChanged: (isLocalPreview: boolean) => void;
  onTracksChanged: () => void;
}

class WorkstationMediaAdapter implements IMediaRoomAdapter {
  private activeAdapter: IMediaRoomAdapter;
  private listeners: Map<MediaAdapterEventType, Set<MediaEventListener>> = new Map();
  private unsubscribers: Array<() => void> = [];
  private readonly opts: WorkstationMediaAdapterOptions;

  constructor(opts: WorkstationMediaAdapterOptions) {
    this.opts = opts;
    this.activeAdapter = new LocalPreviewMediaAdapter();
    this.bindAdapterEvents(this.activeAdapter);
  }

  get connectionState(): MediaConnectionState {
    return this.activeAdapter.connectionState;
  }

  isConnected(): boolean {
    return this.activeAdapter.isConnected();
  }

  async connect(connectOpts: MediaConnectOptions): Promise<void> {
    if (this.activeAdapter.isConnected()) {
      return;
    }

    const useLiveKit =
      this.opts.shouldPreferLiveKit() &&
      Boolean(connectOpts.url) &&
      Boolean(connectOpts.token) &&
      isWebRtcSupported();

    if (!useLiveKit) {
      throw new Error('Video server unavailable. Could not connect to consultation call.');
    }

    const liveKit = new LiveKitMediaAdapter();
    this.swapActiveAdapter(liveKit);
    try {
      await liveKit.connect(connectOpts);
      this.opts.onModeChanged(false);
      this.opts.onTracksChanged();
    } catch (err) {
      try {
        await liveKit.disconnect();
      } catch {
        // Ignore disconnect error on failed connection
      }
      throw err instanceof Error
        ? err
        : new Error('Video server unavailable. Could not connect to consultation call.');
    }
  }

  async disconnect(): Promise<void> {
    await this.activeAdapter.disconnect();
    this.opts.onTracksChanged();
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<void> {
    await this.activeAdapter.setMicrophoneEnabled(enabled);
  }

  async setCameraEnabled(enabled: boolean): Promise<void> {
    await this.activeAdapter.setCameraEnabled(enabled);
    this.opts.onTracksChanged();
  }

  async setScreenShareEnabled(enabled: boolean): Promise<void> {
    await this.activeAdapter.setScreenShareEnabled(enabled);
    this.opts.onTracksChanged();
  }

  async switchCamera(deviceId?: string): Promise<void> {
    await this.activeAdapter.switchCamera(deviceId);
  }

  getLocalVideoTrack(): unknown | null {
    return this.activeAdapter.getLocalVideoTrack();
  }

  getLocalCameraTrack(): unknown | null {
    return this.activeAdapter.getLocalCameraTrack ? this.activeAdapter.getLocalCameraTrack() : null;
  }

  getLocalScreenShareTrack(): unknown | null {
    return this.activeAdapter.getLocalScreenShareTrack ? this.activeAdapter.getLocalScreenShareTrack() : null;
  }

  getLocalAudioTrack(): unknown | null {
    return this.activeAdapter.getLocalAudioTrack();
  }

  getRemoteVideoTrack(participantIdentity?: string): unknown | null {
    return this.activeAdapter.getRemoteVideoTrack(participantIdentity);
  }

  getRemoteAudioTrack(participantIdentity?: string): unknown | null {
    return this.activeAdapter.getRemoteAudioTrack(participantIdentity);
  }

  getRemoteParticipants(): RemoteMediaParticipant[] {
    return this.activeAdapter.getRemoteParticipants();
  }

  getActiveSpeakerIdentities(): string[] {
    return this.activeAdapter.getActiveSpeakerIdentities
      ? this.activeAdapter.getActiveSpeakerIdentities()
      : [];
  }

  isLocalSpeaking(): boolean {
    return this.activeAdapter.isLocalSpeaking ? this.activeAdapter.isLocalSpeaking() : false;
  }

  getRecordingStream(): MediaStream | null {
    return this.activeAdapter.getRecordingStream();
  }

  getNetworkQuality(): 'excellent' | 'good' | 'poor' | 'reconnecting' {
    return this.activeAdapter.getNetworkQuality ? this.activeAdapter.getNetworkQuality() : 'good';
  }

  async sendDataMessage(payload: string): Promise<void> {
    if (this.activeAdapter.sendDataMessage) {
      await this.activeAdapter.sendDataMessage(payload);
    }
  }

  on(event: MediaAdapterEventType, listener: MediaEventListener): () => void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(listener);
    return () => this.off(event, listener);
  }

  off(event: MediaAdapterEventType, listener: MediaEventListener): void {
    this.listeners.get(event)?.delete(listener);
  }

  private swapActiveAdapter(next: IMediaRoomAdapter): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
    this.activeAdapter = next;
    this.bindAdapterEvents(next);
  }

  private bindAdapterEvents(adapter: IMediaRoomAdapter): void {
    const events: MediaAdapterEventType[] = [
      'connected',
      'disconnected',
      'reconnecting',
      'reconnected',
      'participantJoined',
      'participantLeft',
      'trackSubscribed',
      'trackUnsubscribed',
      'localTrackChanged',
      'activeSpeakersChanged',
      'networkQualityChanged',
      'dataMessageReceived',
      'error',
    ];
    for (const evt of events) {
      this.unsubscribers.push(
        adapter.on(evt, (...args: unknown[]) => {
          if (
            evt === 'trackSubscribed' ||
            evt === 'trackUnsubscribed' ||
            evt === 'localTrackChanged' ||
            evt === 'activeSpeakersChanged' ||
            evt === 'networkQualityChanged' ||
            evt === 'reconnecting' ||
            evt === 'reconnected' ||
            evt === 'participantJoined' ||
            evt === 'participantLeft'
          ) {
            this.opts.onTracksChanged();
          }
          const handlers = this.listeners.get(evt);
          if (handlers) {
            for (const handler of handlers) {
              handler(...args);
            }
          }
        }),
      );
    }
  }
}

const appointmentInviteCache = new Map<string, TeleconsultGuestInviteDto>();
const getInviteStorageKey = (appointmentId: string) => `clinicez.teleconsult.invite.${appointmentId}`;

export function isGuestInviteReusable(invite?: TeleconsultGuestInviteDto | null): invite is TeleconsultGuestInviteDto {
  if (!invite?.inviteUrl || !invite?.otp) return false;
  if (!invite.expiresAtUtc) return true;
  const expMs = new Date(invite.expiresAtUtc).getTime();
  return Number.isFinite(expMs) && expMs > Date.now() + 60_000;
}

export function getCachedAppointmentInvite(appointmentId?: string | null): TeleconsultGuestInviteDto | null {
  if (!appointmentId) return null;
  let cached = appointmentInviteCache.get(appointmentId) ?? null;
  if (!cached && typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const raw = window.sessionStorage.getItem(getInviteStorageKey(appointmentId));
      if (raw) {
        cached = JSON.parse(raw) as TeleconsultGuestInviteDto;
      }
    } catch {
      cached = null;
    }
  }
  if (!isGuestInviteReusable(cached)) {
    if (cached) {
      appointmentInviteCache.delete(appointmentId);
      if (typeof window !== 'undefined' && window.sessionStorage) {
        try {
          window.sessionStorage.removeItem(getInviteStorageKey(appointmentId));
        } catch {
          // Ignore storage error
        }
      }
    }
    return null;
  }
  appointmentInviteCache.set(appointmentId, cached);
  return cached;
}

export function setCachedAppointmentInvite(appointmentId: string, invite: TeleconsultGuestInviteDto): void {
  if (!appointmentId || !invite?.inviteUrl) return;
  appointmentInviteCache.set(appointmentId, invite);
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.setItem(getInviteStorageKey(appointmentId), JSON.stringify(invite));
    } catch {
      // Ignore storage error
    }
  }
}

export function clearCachedAppointmentInvite(appointmentId?: string | null): void {
  if (!appointmentId) return;
  appointmentInviteCache.delete(appointmentId);
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.removeItem(getInviteStorageKey(appointmentId));
    } catch {
      // Ignore storage error
    }
  }
}

/** Test-only helper to clear the in-memory invite map while leaving sessionStorage intact. */
export function resetInMemoryAppointmentInviteCacheForTests(): void {
  appointmentInviteCache.clear();
}

/**
 * Maps statutory backend/DTO payment status ('Pending', 'Paid', 'Exempt', 'Overridden')
 * to @clinicez/comms-sdk TeleconsultPaymentStatus ('Unpaid', 'Paid', 'Exempt', 'Overridden').
 *
 * In the clinic API backend, unpaid appointments are represented by statutory status 'Pending'.
 * In comms-sdk CallWaitingRoom, prepayment admission gating explicitly checks paymentStatus === 'Unpaid'.
 */
export function mapToCommsPaymentStatus(
  status?: string | null,
  policy?: string | null,
): 'Unpaid' | 'Paid' | 'Exempt' | 'Overridden' {
  if (status === 'Paid') return 'Paid';
  if (status === 'Overridden') return 'Overridden';
  if (status === 'Exempt' || policy === 'Exempt') return 'Exempt';
  return status === 'Pending' ? 'Unpaid' : 'Unpaid';
}

const COMMS_ICON_MAP: Record<CommsCallIconName, IconName> = {
  mic: 'mic',
  micOff: 'micOff',
  video: 'video',
  videoOff: 'videoOff',
  cameraOff: 'cameraOff',
  screenShare: 'screenShare',
  screenShareOff: 'screenShareOff',
  switchCamera: 'switchCamera',
  chat: 'messageSquare',
  recordDot: 'recordDot',
  phoneOff: 'phoneOff',
  shieldCheck: 'shieldCheck',
  lock: 'lock',
  dock: 'clipboard',
  pip: 'layoutModal',
  rotate: 'refresh',
  share: 'copy',
};

const renderCommsIcon = (
  name: CommsCallIconName,
  props?: { color?: string; size?: number },
): React.ReactNode => (
  <Icon
    name={COMMS_ICON_MAP[name]}
    size={props?.size ?? theme.sizes.iconMd}
    color={props?.color ?? theme.colors.text}
  />
);

let activeTeleconsultHostId: symbol | null = null;

function useSingletonTeleconsultHost(): boolean {
  const hostIdRef = useRef<symbol>(Symbol('teleconsult-host'));
  const [isOwner, setIsOwner] = useState<boolean>(() => {
    if (!activeTeleconsultHostId) {
      activeTeleconsultHostId = hostIdRef.current;
      return true;
    }
    return false;
  });

  useEffect(() => {
    if (!activeTeleconsultHostId || activeTeleconsultHostId === hostIdRef.current) {
      activeTeleconsultHostId = hostIdRef.current;
      setIsOwner(true);
    }
    return () => {
      if (activeTeleconsultHostId === hostIdRef.current) {
        activeTeleconsultHostId = null;
      }
    };
  }, []);

  return isOwner;
}

interface WebVideoTrackViewProps {
  track: unknown;
  muted?: boolean;
  mirror?: boolean;
  objectFit?: 'cover' | 'contain';
  onIntrinsicDimensions?: (width: number, height: number) => void;
}

const WebVideoTrackView: React.FC<WebVideoTrackViewProps> = React.memo(
  ({ track, muted = false, mirror = false, objectFit = 'cover', onIntrinsicDimensions }) => {
    const videoElRef = useRef<HTMLVideoElement | null>(null);
    const onDimsRef = useRef(onIntrinsicDimensions);
    onDimsRef.current = onIntrinsicDimensions;

    useEffect(() => {
      const el = videoElRef.current;
      if (!el || !track) return;
      const attachable = track as {
        attach?: (element: HTMLMediaElement) => void;
        detach?: (element?: HTMLMediaElement) => void;
      };
      const reportIntrinsicDims = () => {
        if (el.videoWidth > 0 && el.videoHeight > 0) {
          onDimsRef.current?.(el.videoWidth, el.videoHeight);
        }
      };
      const detachListeners = () => {
        el.removeEventListener('loadedmetadata', reportIntrinsicDims);
        el.removeEventListener('loadeddata', reportIntrinsicDims);
        el.removeEventListener('resize', reportIntrinsicDims);
      };
      el.addEventListener('loadedmetadata', reportIntrinsicDims);
      el.addEventListener('loadeddata', reportIntrinsicDims);
      el.addEventListener('resize', reportIntrinsicDims);

      if (typeof attachable.attach === 'function') {
        attachable.attach(el);
        reportIntrinsicDims();
        return () => {
          detachListeners();
          attachable.detach?.(el);
        };
      }
      if (typeof MediaStream !== 'undefined' && track instanceof MediaStreamTrack) {
        el.srcObject = new MediaStream([track]);
        reportIntrinsicDims();
        return () => {
          detachListeners();
          if (el.srcObject) {
            el.srcObject = null;
          }
        };
      }
      return detachListeners;
    }, [track]);

    if (Platform.OS !== 'web' || !track) return null;

    return React.createElement('video', {
      ref: videoElRef,
      autoPlay: true,
      playsInline: true,
      muted,
      draggable: false,
      style: {
        width: '100%',
        height: '100%',
        objectFit,
        userSelect: 'none',
        pointerEvents: 'none',
        transform: mirror ? 'scaleX(-1)' : undefined,
      },
    });
  },
);

const WebAudioTrackView: React.FC<{ track: unknown }> = React.memo(({ track }) => {
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = audioElRef.current;
    if (!el || !track) return;
    const attachable = track as {
      attach?: (element: HTMLMediaElement) => void;
      detach?: (element?: HTMLMediaElement) => void;
    };
    if (typeof attachable.attach === 'function') {
      attachable.attach(el);
      return () => {
        attachable.detach?.(el);
      };
    }
    if (typeof MediaStream !== 'undefined' && track instanceof MediaStreamTrack) {
      el.srcObject = new MediaStream([track]);
      return () => {
        if (el.srcObject) {
          el.srcObject = null;
        }
      };
    }
    return undefined;
  }, [track]);

  if (Platform.OS !== 'web' || !track) return null;
  return React.createElement('audio', {
    ref: audioElRef,
    autoPlay: true,
    playsInline: true,
  });
});

function extractStageInitials(name?: string | null): string {
  if (!name) return '??';
  const cleaned = name
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/^(dr|dra|prof|mr|mrs|ms|mx)\.\s+/i, '')
    .trim();
  const parts = cleaned.split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function generateClientMessageUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function mapDtoToThreadMessage(m: {
  messageId: string;
  clientMessageId?: string | null;
  seq: number;
  conversationId: string;
  senderType: string;
  senderId: string | null;
  senderDisplayName: string;
  contentText: string;
  visibility: 'Public' | 'Internal';
  deliveryState: ThreadMessage['state'];
  sentAtUtc: string;
  requiresAcknowledgement: boolean;
  isAcknowledged: boolean;
  acknowledgedByName: string | null;
  acknowledgedAtUtc: string | null;
}): ThreadMessage {
  return {
    id: m.messageId,
    clientMessageId: m.clientMessageId ?? undefined,
    seq: m.seq,
    conversationId: m.conversationId,
    senderType: (m.senderType as ThreadMessage['senderType']) || 'Staff',
    senderId: m.senderId ?? undefined,
    senderDisplayName: m.senderDisplayName,
    contentText: m.contentText,
    visibility: m.visibility,
    state: m.deliveryState,
    clientSentAtUtc: m.sentAtUtc,
    requiresAcknowledgement: m.requiresAcknowledgement,
    isAcknowledged: m.isAcknowledged,
    acknowledgedByName: m.acknowledgedByName ?? undefined,
    acknowledgedAtUtc: m.acknowledgedAtUtc ?? undefined,
  };
}

interface TeleconsultInCallChatDrawerProps {
  callId: string;
  patientId?: string;
  patientName: string;
  currentUserId: string;
  hasRemoteParticipant?: boolean;
  dataChannelMessages: ThreadMessage[];
  onSendDataChannelMessage: (
    text: string,
    isInternal: boolean,
    clientMessageId?: string,
  ) => Promise<void>;
  onClose?: () => void;
}

/** Subscribes to the active tenant/brand theme for in-call chat styling. */
function useActiveCommsTheme() {
  const activeThemeSnapshot = useSyncExternalStore(
    subscribeActiveTheme,
    getActiveThemeSnapshot,
    getActiveThemeSnapshot,
  );
  const activeTheme = useMemo(() => getActiveThemeState(), [activeThemeSnapshot]);
  const activeCommsShadows = useMemo(
    () => createShadows(activeTheme.resolvedColors),
    [activeTheme],
  );
  return { activeTheme, activeCommsShadows };
}

/** Renders the eye / eyeOff toggle icon for in-call chat privacy blur. */
function renderPrivacyEyeIcon(
  enabled: boolean,
  resolvedColors: ReturnType<typeof getActiveThemeState>['resolvedColors'],
) {
  return (
    <Icon
      name={enabled ? 'eyeOff' : 'eye'}
      size={theme.sizes.iconSm}
      color={enabled ? resolvedColors.warningText : resolvedColors.textSecondary}
    />
  );
}

/** Persists a chat message over REST when SignalR send fails and updates local store cache. */
async function sendMessageViaRestFallback(
  commsCtx: any,
  targetConvId: string,
  text: string,
  isInternal: boolean,
  clientMessageId: string,
): Promise<void> {
  const baseUrl = typeof commsCtx?.baseUrl === 'string' ? commsCtx.baseUrl.trim() : '';
  if (!baseUrl) {
    throw new Error('Comms service unavailable');
  }
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const ticket =
    commsCtx?.activeTicket ??
    (typeof commsCtx?.refreshTicket === 'function' ? await commsCtx.refreshTicket() : null);
  const token = ticket?.ticket ?? ticket?.token ?? '';
  const res = await fetch(
    `${cleanBase}/api/v1/comms/conversations/${encodeURIComponent(targetConvId)}/messages`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        clientMessageId,
        contentText: text,
        visibility: isInternal ? 'Internal' : 'Public',
        requiresAcknowledgement: false,
      }),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to persist message (${res.status})`);
  }
  const dto = await res.json().catch(() => null);
  if (dto && typeof dto === 'object') {
    const messageDto = {
      messageId: dto.messageId ?? dto.id ?? `msg-${Date.now()}`,
      seq: typeof dto.seq === 'number' ? dto.seq : Date.now(),
      conversationId: dto.conversationId ?? targetConvId,
      clientMessageId: dto.clientMessageId ?? clientMessageId ?? null,
      senderType: dto.senderType ?? 'Staff',
      senderId: dto.senderId ?? commsCtx?.staffId ?? null,
      senderDisplayName: dto.senderDisplayName ?? commsCtx?.staffDisplayName ?? 'Clinician',
      contentText: dto.contentText ?? text,
      visibility: dto.visibility ?? (isInternal ? 'Internal' : 'Public'),
      requiresAcknowledgement: Boolean(dto.requiresAcknowledgement),
      isAcknowledged: Boolean(dto.isAcknowledged),
      acknowledgedByAccountId: dto.acknowledgedByAccountId ?? null,
      acknowledgedByName: dto.acknowledgedByName ?? null,
      acknowledgedAtUtc: dto.acknowledgedAtUtc ?? null,
      attachments: Array.isArray(dto.attachments) ? dto.attachments : [],
      deliveryState: dto.deliveryState ?? 'Waiting',
      sentAtUtc: dto.sentAtUtc ?? new Date().toISOString(),
    };
    commsCtx?.store?.appendMessage?.(messageDto);
  }
}

const SyncedPatientThreadChat: React.FC<TeleconsultInCallChatDrawerProps> = ({
  callId,
  patientId,
  patientName,
  currentUserId,
  hasRemoteParticipant = false,
  dataChannelMessages,
  onSendDataChannelMessage,
  onClose,
}) => {
  const [privacyBlur, setPrivacyBlur] = useState(false);
  const commsCtx = useContext(CommsContext) as any;
  const { activeTheme, activeCommsShadows } = useActiveCommsTheme();
  const { conversations, createConversation } = useConversations();
  const [ensuredConvId, setEnsuredConvId] = useState<string | null>(null);
  const creatingConvPromiseRef = useRef<Promise<string | null> | null>(null);

  useEffect(() => {
    setEnsuredConvId(null);
    creatingConvPromiseRef.current = null;
  }, [patientId, callId]);

  const matchedConv = useMemo(() => {
    const openConvs = conversations.filter((c) => c.status !== 'Closed');
    const matchesPatient = (c: (typeof openConvs)[number]) =>
      Boolean(patientId) &&
      (c.patientId === patientId ||
        c.contextId === patientId ||
        c.participants?.some((p) => p.participantId === patientId || p.userId === patientId));

    // Prefer an existing PatientFacility inquiry thread so messages stay unified with triage history.
    const patientFacilityMatch = openConvs.find(
      (c) => c.scope === 'PatientFacility' && matchesPatient(c),
    );
    if (patientFacilityMatch) return patientFacilityMatch;

    if (!callId) return undefined;
    return openConvs.find(
      (c) =>
        c.scope === 'StaffContext' &&
        c.contextType === 'TeleconsultCall' &&
        c.contextId === callId,
    );
  }, [conversations, patientId, callId]);

  const activeConvId = matchedConv?.id ?? ensuredConvId;
  const { messages: persistedMessages, isLoading, error, acknowledgeMessage } =
    useConversation(activeConvId);
  const { sendMessage, resendMessage } = useSendMessage();

  const ensurePatientConversationId = useCallback(async (): Promise<string | null> => {
    if (matchedConv?.id) return matchedConv.id;
    if (ensuredConvId) return ensuredConvId;
    if (creatingConvPromiseRef.current) {
      return creatingConvPromiseRef.current;
    }

    const createPromise = (async () => {
      try {
        // Scope teleconsult in-call threads to the call ID so general Care Team threads stay isolated.
        const created = await createConversation({
          scope: 'StaffContext',
          title: `Teleconsult Chat: ${patientName}`,
          contextType: 'TeleconsultCall',
          contextId: callId || patientId || undefined,
          participants: patientId
            ? [
                {
                  participantType: 'Patient',
                  participantId: patientId,
                  displayName: patientName,
                  role: 'Participant',
                },
              ]
            : undefined,
        });
        const newId = created?.id ?? null;
        if (newId) {
          setEnsuredConvId(newId);
        }
        return newId;
      } catch {
        return null;
      } finally {
        creatingConvPromiseRef.current = null;
      }
    })();

    creatingConvPromiseRef.current = createPromise;
    return createPromise;
  }, [matchedConv?.id, ensuredConvId, createConversation, patientName, patientId, callId]);

  const mergedMessages = useMemo(() => {
    const base = persistedMessages.map(mapDtoToThreadMessage);
    const merged = [...base];
    for (const liveMsg of dataChannelMessages) {
      const duplicate = base.some(
        (m) =>
          m.id === liveMsg.id ||
          (Boolean(m.clientMessageId) && m.clientMessageId === liveMsg.id) ||
          (Boolean(liveMsg.clientMessageId) && m.id === liveMsg.clientMessageId) ||
          (Boolean(m.clientMessageId) &&
            Boolean(liveMsg.clientMessageId) &&
            m.clientMessageId === liveMsg.clientMessageId) ||
          m.id === `opt-${liveMsg.id}`,
      );
      if (!duplicate) {
        merged.push(liveMsg);
      }
    }
    return merged.sort(
      (a, b) =>
        new Date(a.clientSentAtUtc).getTime() - new Date(b.clientSentAtUtc).getTime() ||
        a.seq - b.seq,
    );
  }, [persistedMessages, dataChannelMessages]);

  const handleSend = useCallback(
    async (text: string, isInternal: boolean) => {
      const clientMessageId = generateClientMessageUuid();
      await onSendDataChannelMessage(text, isInternal, clientMessageId);
      const targetConvId = await ensurePatientConversationId();
      if (!targetConvId) return;

      try {
        await sendMessage({
          conversationId: targetConvId,
          contentText: text,
          visibility: isInternal ? 'Internal' : 'Public',
          clientMessageId,
        });
      } catch {
        await sendMessageViaRestFallback(commsCtx, targetConvId, text, isInternal, clientMessageId);
      }

      commsCtx?.client?.events?.emit?.('conversationUpdated', {
        conversationId: targetConvId,
        id: targetConvId,
        lastMessagePreview: text,
        lastMessageAtUtc: new Date().toISOString(),
      });
    },
    [onSendDataChannelMessage, ensurePatientConversationId, sendMessage, commsCtx],
  );

  const handleResend = useCallback(
    async (messageId: string) => {
      if (activeConvId) {
        await resendMessage(messageId);
      }
    },
    [activeConvId, resendMessage],
  );

  const preJoinNoticeText = !hasRemoteParticipant
    ? 'Patient has not joined the video room yet — public messages will be delivered automatically when they join.'
    : undefined;

  return (
    <ClinicInCallChatPanel
      conversationId={activeConvId || callId}
      conversationScope={matchedConv?.scope}
      conversationTitle={patientName}
      scopeLabel={matchedConv?.scope === 'PatientFacility' ? 'Patient Request' : 'In-Call'}
      messages={mergedMessages}
      currentUserId={currentUserId}
      onSendMessage={handleSend}
      onResendMessage={handleResend}
      onAcknowledgeMessage={
        activeConvId
          ? async (messageId: string) => {
              await acknowledgeMessage(messageId);
            }
          : undefined
      }
      noticeBannerText={preJoinNoticeText}
      privacyBlurEnabled={privacyBlur}
      onTogglePrivacyBlur={() => setPrivacyBlur((prev) => !prev)}
      onClose={onClose}
      canWriteInternalNotes={true}
      isLoading={Boolean(activeConvId && isLoading)}
      error={error?.message ?? null}
    />
  );
};

export const TeleconsultInCallChatDrawer: React.FC<TeleconsultInCallChatDrawerProps> = (props) => {
  const commsCtx = useContext(CommsContext);
  const [privacyBlur, setPrivacyBlur] = useState(false);

  if (commsCtx) {
    return <SyncedPatientThreadChat {...props} />;
  }

  return (
    <ClinicInCallChatPanel
      conversationId={props.callId}
      conversationTitle={props.patientName}
      scopeLabel="In-Call"
      messages={props.dataChannelMessages}
      currentUserId={props.currentUserId}
      onSendMessage={(text, isInternal) => props.onSendDataChannelMessage(text, isInternal)}
      noticeBannerText={
        !props.hasRemoteParticipant
          ? 'Patient has not joined the video room yet — public messages will be delivered automatically when they join.'
          : undefined
      }
      privacyBlurEnabled={privacyBlur}
      onTogglePrivacyBlur={() => setPrivacyBlur((prev) => !prev)}
      onClose={props.onClose}
      canWriteInternalNotes={true}
    />
  );
};

const staticChatStyles = StyleSheet.create({
  chatThreadFill: {
    flex: 1,
  },
});

export interface TeleconsultWaitingRoomModalProps {
  onNavigateToChart?: (patientId?: string, patientName?: string) => void;
}

function getWebBodyPortal(): ((children: React.ReactNode, container: Element) => React.ReactPortal) | null {
  if (
    Platform.OS === 'web' &&
    typeof document !== 'undefined' &&
    Boolean(document.body) &&
    typeof (globalThis as any).Bun === 'undefined'
  ) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return (require('react-dom') as typeof import('react-dom')).createPortal;
    } catch {
      return null;
    }
  }
  return null;
}

export default function TeleconsultWaitingRoomModal({
  onNavigateToChart,
}: TeleconsultWaitingRoomModalProps = {}) {
  const isHostOwner = useSingletonTeleconsultHost();
  const styles = React.useMemo(() => createStyles(), []);
  const {
    teleconsultSession,
    closeTeleconsultWaitingRoom,
    notifyTeleconsultEnded,
    isCallStageDocked,
    dockCallStage,
    maximizeCallStage,
    onOpenConsultationChart,
  } = useClinicComms();

  if (!isHostOwner || !teleconsultSession) {
    return null;
  }

  const content = (
    <ActiveTeleconsultModal
      key={teleconsultSession.callId || teleconsultSession.appointmentId}
      teleconsultSession={teleconsultSession}
      closeTeleconsultWaitingRoom={closeTeleconsultWaitingRoom}
      notifyTeleconsultEnded={notifyTeleconsultEnded}
      isCallStageDocked={isCallStageDocked}
      dockCallStage={dockCallStage}
      maximizeCallStage={maximizeCallStage}
      onOpenConsultationChart={onOpenConsultationChart}
      onNavigateToChart={onNavigateToChart}
    />
  );

  const webPortal = getWebBodyPortal();
  if (webPortal && typeof document !== 'undefined' && document.body) {
    return webPortal(
      <View
        pointerEvents="box-none"
        testID="teleconsult-top-portal-host"
        style={styles.teleconsultTopPortalHost}
        {...({
          dataSet: { clinicezTopLayer: 'true' },
          'data-clinicez-top-layer': 'true',
        } as any)}
      >
        {content}
      </View>,
      document.body,
    );
  }

  return content;
}

interface ActiveTeleconsultModalProps {
  teleconsultSession: TeleconsultSessionParams;
  closeTeleconsultWaitingRoom: () => void;
  notifyTeleconsultEnded?: () => void;
  isCallStageDocked: boolean;
  dockCallStage: () => void;
  maximizeCallStage: () => void;
  onOpenConsultationChart?: ((appointmentId?: string, patientId?: string) => void) | null;
  onNavigateToChart?: (patientId?: string, patientName?: string) => void;
}

export function ActiveTeleconsultModal({
  teleconsultSession,
  closeTeleconsultWaitingRoom,
  notifyTeleconsultEnded,
  isCallStageDocked,
  dockCallStage,
  maximizeCallStage,
  onOpenConsultationChart,
  onNavigateToChart,
}: ActiveTeleconsultModalProps) {
  const { user } = useAuth();
  const commsCtx = useContext(CommsContext);
  const activeThemeSnapshot = useSyncExternalStore(
    subscribeActiveTheme,
    getActiveThemeSnapshot,
    getActiveThemeSnapshot,
  );
  const activeTheme = React.useMemo(() => getActiveThemeState(), [activeThemeSnapshot]);
  const activeCommsShadows = React.useMemo(
    () => createShadows(activeTheme.resolvedColors),
    [activeTheme],
  );
  const styles = React.useMemo(() => createStyles(), [activeThemeSnapshot]);
  const isDarkTheme = activeTheme.scheme === 'dark';
  const pipStageBg = isDarkTheme ? theme.colors.background : theme.colors.surfaceInverse;
  const pipStageText = isDarkTheme ? theme.colors.text : theme.colors.textInverted;
  const [isInCall, setIsInCall] = useState(false);
  const [isLocalPreviewMode, setIsLocalPreviewMode] = useState(false);
  const [mediaRevision, setMediaRevision] = useState(0);
  const [stagingVideoTrack, setStagingVideoTrack] = useState<MediaStreamTrack | null>(null);
  const [stagingHardwareNote, setStagingHardwareNote] = useState<string>('Initializing camera & mic...');
  const [micLevel, setMicLevel] = useState<number>(0);
  const [micBands, setMicBands] = useState<readonly number[]>([0, 0, 0, 0]);
  const [waitingShellHeight, setWaitingShellHeight] = useState<number | null>(null);
  const [isWaitingShellClamped, setIsWaitingShellClamped] = useState<boolean>(false);
  const [waitingShellTransitionReady, setWaitingShellTransitionReady] = useState<boolean>(false);
  const waitingShellContentRef = useRef<any>(null);

  const isDoctor = user?.role === 'Doctor' || user?.role === 'Admin';
  const callId = teleconsultSession.callId || '';
  const appointmentId = teleconsultSession.appointmentId;
  const preferLiveKitRef = useRef<boolean>(false);
  const hasAdmittedOnServerRef = useRef<boolean>(false);
  const stagingStreamRef = useRef<MediaStream | null>(null);
  const recordingSessionIdRef = useRef<string | null>(
    teleconsultSession.activeRecordingSessionId ?? null,
  );
  const dockWrapperRef = useRef<any>(null);
  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  const pendingPreJoinDataMessagesRef = useRef<string[]>([]);
  const hasRemoteParticipantRef = useRef<boolean>(false);

  const seededInvite = useMemo(() => {
    if (isGuestInviteReusable(teleconsultSession.initialInvite)) {
      return teleconsultSession.initialInvite;
    }
    return getCachedAppointmentInvite(appointmentId);
  }, [teleconsultSession.initialInvite, appointmentId]);

  const [hydratedStatus, setHydratedStatus] = useState<TeleconsultStatusDto | null>(null);
  const [activeInvite, setActiveInvite] = useState<TeleconsultGuestInviteDto | null>(seededInvite);
  const [patientInviteUrl, setPatientInviteUrl] = useState<string | undefined>(seededInvite?.inviteUrl);
  const [videoServerError, setVideoServerError] = useState<string | null>(null);
  const [stageRecordIntent, setStageRecordIntent] = useState<boolean>(false);
  const [isChatOpen, setIsChatOpen] = useState<boolean>(false);
  const [isParticipantsOpen, setIsParticipantsOpen] = useState<boolean>(false);
  const [unreadChatCount, setUnreadChatCount] = useState<number>(0);
  const [dataChannelMessages, setDataChannelMessages] = useState<ThreadMessage[]>([]);
  const [dockedTooltip, setDockedTooltip] = useState<string | null>(null);
  const [isPipActive, setIsPipActive] = useState<boolean>(false);
  const [isVideoMirrored, setIsVideoMirrored] = useState<boolean>(false);
  const handleToggleMirror = useCallback(() => {
    setIsVideoMirrored((prev) => !prev);
  }, []);
  const {
    videoOrientation,
    toggleOrientation: handleToggleOrientation,
    reportVideoDimensions,
  } = useAutoVideoOrientation({
    defaultOrientation: 'landscape',
    localVideoTrack: stagingVideoTrack,
  });
  const [webStageViewportHeight, setWebStageViewportHeight] = useState<number | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.innerWidth === 'number') {
      return window.innerWidth;
    }
    return (ReactNative as any).Dimensions?.get?.('window')?.width ?? 1024;
  });
  const isCompactScreen = viewportWidth > 0 && viewportWidth < 640;
  const [canShareScreen, setCanShareScreen] = useState<boolean>(
    () => Platform.OS === 'web' && isScreenShareSupported(),
  );
  const [isDraggingDock, setIsDraggingDock] = useState<boolean>(false);
  const [isConfirmEndCallOpen, setIsConfirmEndCallOpen] = useState<boolean>(false);
  const isPipActiveRef = useRef<boolean>(isPipActive);

  useEffect(() => {
    setCanShareScreen(Platform.OS === 'web' && isScreenShareSupported());
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const syncViewportWidth = () => {
      if (typeof window.innerWidth === 'number' && window.innerWidth > 0) {
        setViewportWidth(window.innerWidth);
      }
    };
    syncViewportWidth();
    window.addEventListener('resize', syncViewportWidth);
    window.addEventListener('orientationchange', syncViewportWidth);
    return () => {
      window.removeEventListener('resize', syncViewportWidth);
      window.removeEventListener('orientationchange', syncViewportWidth);
    };
  }, []);
  const videoOrientationRef = useRef<'portrait' | 'landscape'>(videoOrientation);
  const isChatOpenRef = useRef<boolean>(isChatOpen);
  isPipActiveRef.current = isPipActive;
  videoOrientationRef.current = videoOrientation;
  isChatOpenRef.current = isChatOpen;

  const effectiveRecordingPolicy =
    hydratedStatus?.recordingPolicy ?? teleconsultSession.recordingPolicy ?? 'Disabled';

  useEffect(() => {
    let isMounted = true;
    if (!appointmentId) return;

    void (async () => {
      try {
        const [status, err] = await clinicService.getTeleconsultStatus(appointmentId);
        if (!isMounted || err || !status) return;
        setHydratedStatus(status);
        if (status.admittedAtUtc) {
          hasAdmittedOnServerRef.current = true;
        }
        if (status.activeRecordingSessionId) {
          recordingSessionIdRef.current = status.activeRecordingSessionId;
        }
      } catch {
        // Fallback to initial teleconsultSession
      }
    })();

    const reusableInvite = isGuestInviteReusable(teleconsultSession.initialInvite)
      ? teleconsultSession.initialInvite
      : getCachedAppointmentInvite(appointmentId);

    if (reusableInvite) {
      setCachedAppointmentInvite(appointmentId, reusableInvite);
      setActiveInvite(reusableInvite);
      setPatientInviteUrl(reusableInvite.inviteUrl);
    }

    if (teleconsultSession.patientHasDateOfBirth !== false) {
      void clinicService
        .createTeleconsultGuestInvite(appointmentId)
        .then(([invite, inviteErr]) => {
          if (isMounted && !inviteErr && invite?.inviteUrl) {
            setCachedAppointmentInvite(appointmentId, invite);
            setActiveInvite(invite);
            setPatientInviteUrl(invite.inviteUrl);
          }
        })
        .catch(() => {});
    }

    return () => {
      isMounted = false;
    };
  }, [appointmentId, teleconsultSession.initialInvite, teleconsultSession.patientHasDateOfBirth]);

  const resolvedClinicianName = useMemo(() => {
    const isGenericLabel = (val?: string | null) =>
      !val ||
      !val.trim() ||
      val.trim() === 'Clinic Attending' ||
      val.trim() === 'Attending Physician' ||
      val.trim() === 'Attending Clinician';

    if (!isGenericLabel(teleconsultSession.clinicianName)) {
      return teleconsultSession.clinicianName.trim();
    }
    if (!isGenericLabel(hydratedStatus?.clinicianName)) {
      return hydratedStatus!.clinicianName!.trim();
    }
    if (isDoctor && user?.name) {
      return user.name;
    }
    return 'Attending Clinician';
  }, [isDoctor, user?.name, teleconsultSession.clinicianName, hydratedStatus?.clinicianName]);

  const resolvedPatientId =
    teleconsultSession.patientId || hydratedStatus?.patientId;
  const resolvedPatientName =
    teleconsultSession.patientName || hydratedStatus?.patientName || 'Patient';
  const authenticatedStaffName = useMemo(
    () => user?.name?.trim() || resolvedClinicianName,
    [user?.name, resolvedClinicianName],
  );
  const authenticatedStaffRole: 'Clinician' | 'Staff' =
    user?.role === 'Doctor' ? 'Clinician' : 'Staff';

  // Legacy compatibility: handleSharePatientLink = useCallback(async () => {
  //   if (!appointmentId) return;
  //   const [invite, err] = await clinicService.createTeleconsultGuestInvite(appointmentId);
  //   if (err || !invite?.inviteUrl) {
  //     notify.error(err?.message || 'Could not generate patient consultation link.');
  //     return;
  //   }
  //   setPatientInviteUrl(invite.inviteUrl);
  // }, [appointmentId]);

  const handleSharePatientLink = useCallback(async () => {
    if (!appointmentId) return;
    try {
      let invite = activeInvite;
      const isExpired = !invite || (invite.expiresAtUtc && new Date(invite.expiresAtUtc).getTime() <= Date.now());
      if (isExpired) {
        const [freshInvite, err] = await clinicService.createTeleconsultGuestInvite(appointmentId);
        if (err || !freshInvite?.inviteUrl) {
          notify.error(err?.message || 'Could not generate patient consultation link.');
          return;
        }
        invite = freshInvite;
        setCachedAppointmentInvite(appointmentId, freshInvite);
        setActiveInvite(freshInvite);
        setPatientInviteUrl(freshInvite.inviteUrl);
      }
      if (invite?.inviteUrl) {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(invite.inviteUrl);
          notify.success('Patient consultation link copied to clipboard.');
        } else {
          notify.success('Patient link generated: ' + invite.inviteUrl);
        }
      }
    } catch {
      notify.error('Could not generate patient consultation link.');
    }
  }, [appointmentId, activeInvite]);

  const handleCopyPatientPin = useCallback(async () => {
    if (!appointmentId) return;
    try {
      let invite = activeInvite;
      const isExpired = !invite || (invite.expiresAtUtc && new Date(invite.expiresAtUtc).getTime() <= Date.now());
      if (isExpired) {
        const [freshInvite, err] = await clinicService.createTeleconsultGuestInvite(appointmentId);
        if (err || !freshInvite?.inviteUrl) {
          notify.error(err?.message || 'Could not generate patient consultation link.');
          return;
        }
        invite = freshInvite;
        setCachedAppointmentInvite(appointmentId, freshInvite);
        setActiveInvite(freshInvite);
        setPatientInviteUrl(freshInvite.inviteUrl);
      }
      if (invite?.otp) {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(invite.otp);
          notify.success('Patient PIN copied to clipboard.');
        } else {
          notify.success('Patient PIN: ' + invite.otp);
        }
      }
    } catch {
      notify.error('Could not copy patient PIN.');
    }
  }, [appointmentId, activeInvite]);

  const handleToggleParticipants = useCallback(() => {
    setIsParticipantsOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsChatOpen(false);
      }
      return next;
    });
  }, []);

  const handleToggleChat = useCallback(() => {
    setIsChatOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsParticipantsOpen(false);
      }
      return next;
    });
  }, []);

  const renderParticipantsIcon = useCallback(
    (props?: { color?: string; size?: number }) => (
      <Icon
        name="patients"
        size={props?.size ?? theme.sizes.iconMd}
        color={props?.color ?? theme.colors.text}
      />
    ),
    [],
  );

  const renderMirrorIcon = useCallback(
    (props?: { color?: string; size?: number }) => (
      <Icon
        name="flipHorizontal"
        size={props?.size ?? theme.sizes.iconMd}
        color={props?.color ?? theme.colors.text}
      />
    ),
    [],
  );

  const stopStagingStream = useCallback(() => {
    const stream = stagingStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      stagingStreamRef.current = null;
    }
    setStagingVideoTrack(null);
  }, []);

  const mediaAdapter = useMemo(
    () =>
      new WorkstationMediaAdapter({
        shouldPreferLiveKit: () => preferLiveKitRef.current,
        onModeChanged: (local) => setIsLocalPreviewMode(local),
        onTracksChanged: () => setMediaRevision((rev) => rev + 1),
      }),
    [callId],
  );

  useEffect(() => {
    recordingSessionIdRef.current = teleconsultSession.activeRecordingSessionId ?? null;
    preferLiveKitRef.current = false;
    hasAdmittedOnServerRef.current = false;
    pendingPreJoinDataMessagesRef.current = [];
    setVideoServerError(null);
    setIsLocalPreviewMode(false);
    return () => {
      stopStagingStream();
      mediaAdapter.disconnect().catch(() => {});
    };
  }, [callId, mediaAdapter, stopStagingStream, teleconsultSession.activeRecordingSessionId]);

  const session = useCallSession(callId, {
    appointmentId,
    participantIdentity: user?.id ? `staff:${user.id}` : undefined,
    participantName: authenticatedStaffName,
    participantRole: authenticatedStaffRole,
    announcePresence: true,
    isVideoMirrored,
    remoteParticipantDisplayName: resolvedPatientName,
    clinicianDisplayName: resolvedClinicianName,
    patientDisplayName: resolvedPatientName,
    isDoctor,
    mediaAdapter,
    initialPaymentState: {
      policy: (teleconsultSession.paymentPolicy as any) || 'Prepaid',
      status: mapToCommsPaymentStatus(
        teleconsultSession.paymentStatus,
        teleconsultSession.paymentPolicy,
      ),
      canAdmit:
        teleconsultSession.paymentStatus === 'Paid' ||
        teleconsultSession.paymentPolicy === 'Postpaid' ||
        teleconsultSession.paymentPolicy === 'Exempt' ||
        teleconsultSession.paymentStatus === 'Overridden',
      isYakapExempt: false,
      hasActiveYakapEnlistment: false,
    },
    onUpdatePaymentPolicy: async (policy) => {
      if (appointmentId) {
        const [, err] = await clinicService.updateTeleconsultPaymentPolicy(appointmentId, policy);
        if (err) {
          notify.error(err.message || 'Failed to update payment policy.');
          throw err;
        }
      }
    },
    onAdmitPatient: async (override) => {
      // Release waiting-room preview stream so active media adapter can claim hardware cleanly
      stopStagingStream();
      if (appointmentId) {
        const [, err] = await clinicService.admitTeleconsultPatient(
          appointmentId,
          override
            ? { reasonCode: override.reasonCode || 'EMERG-99', reasonNote: override.reasonNote }
            : undefined,
        );
        if (err) {
          notify.error(err.message || 'Failed to admit patient to teleconsultation.');
          throw err;
        }
        hasAdmittedOnServerRef.current = true;
      }
    },
    onJoinCall: async () => {
      stopStagingStream();
      if (appointmentId) {
        const [res, err] = await clinicService.joinTeleconsultCall(appointmentId);
        if (err) {
          preferLiveKitRef.current = false;
          const msg =
            err.message ||
            'Live video server is currently unavailable. Could not connect to consultation call.';
          setVideoServerError(msg);
          notify.error(msg);
          throw new Error(msg);
        }
        const token = res?.clinicianToken || res?.token || res?.accessToken || undefined;
        const wsUrl = res?.relayUrl || res?.liveKitServerUrl || undefined;
        const hasRealLiveKit = Boolean(
          res?.mediaAvailable && !res?.isFallbackToken && wsUrl && token && isWebRtcSupported(),
        );
        if (!hasRealLiveKit) {
          preferLiveKitRef.current = false;
          const msg =
            res?.mediaStatusMessage ||
            'Live video server is currently unavailable. Could not connect to consultation call.';
          setVideoServerError(msg);
          notify.error(msg);
          throw new Error(msg);
        }
        setVideoServerError(null);
        preferLiveKitRef.current = true;
        return {
          liveKitToken: token,
          roomName: res?.roomName,
          wsUrl,
          mediaAvailable: res?.mediaAvailable,
          isFallbackToken: res?.isFallbackToken,
          participantIdentity: res?.participantIdentity || (user?.id ? `staff:${user.id}` : undefined),
        };
      }
    },
    onEndCall: async () => {
      stopStagingStream();
      if (appointmentId) {
        clearCachedAppointmentInvite(appointmentId);
        const [, err] = await clinicService.endTeleconsultCall(appointmentId);
        if (err && err.status !== 404) {
          throw err;
        }
        notifyTeleconsultEnded?.();
      }
    },
    onRequestRecordingConsent: async () => {
      if (!appointmentId) return;
      const [res, err] = await clinicService.requestRecordingConsent({
        callId: callId || undefined,
        patientId: teleconsultSession?.patientId,
        doctorId: user?.id,
        appointmentId,
        policy: (effectiveRecordingPolicy as any) || 'Both',
      });
      if (err) {
        throw err;
      }
      if (res?.id) {
        recordingSessionIdRef.current = res.id;
      }
      const nextStatus =
        res?.consentStatus === 'Consented' || res?.consentStatus === 'approved'
          ? 'approved'
          : 'requested';
      void mediaAdapter.sendDataMessage(
        JSON.stringify(
          nextStatus === 'approved'
            ? {
                type: 'recording_started',
                recordingSessionId: res?.id,
                recordingStartedAtUtc: new Date().toISOString(),
              }
            : {
                type: 'recording_consent_requested',
                recordingSessionId: res?.id,
              },
        ),
      );
      return {
        recordingSessionId: res?.id,
        status: nextStatus,
        initialSegmentIndex: typeof res?.segmentCount === 'number' ? res.segmentCount : 0,
      };
    },
    onRespondRecordingConsent: async (approved, reason) => {
      const sid = recordingSessionIdRef.current || session.recordingState.recordingSessionId;
      if (sid && !sid.startsWith('local-preview-')) {
        await clinicService.submitPatientRecordingConsent(sid, {
          approved,
          rejectionReason: reason,
        });
      }
      if (!approved) {
        recordingSessionIdRef.current = null;
      }
      void mediaAdapter
        .sendDataMessage(
          JSON.stringify(
            approved
              ? {
                  type: 'recording_started',
                  recordingSessionId: sid,
                  recordingStartedAtUtc: new Date().toISOString(),
                }
              : {
                  type: 'recording_consent_cancelled',
                  recordingSessionId: sid,
                  reason: reason || 'Patient declined recording consent',
                },
          ),
        )
        .catch(() => {});
    },
    onCancelRecordingConsent: async (reason) => {
      const sid = recordingSessionIdRef.current || session.recordingState.recordingSessionId;
      recordingSessionIdRef.current = null;
      if (sid && !sid.startsWith('local-preview-')) {
        try {
          await clinicService.revokeRecordingConsent(
            sid,
            reason || 'Clinician cancelled recording request',
          );
        } catch {
          // Best-effort cleanup of pending recording session
        }
      }
      void mediaAdapter
        .sendDataMessage(
          JSON.stringify({
            type: 'recording_consent_cancelled',
            recordingSessionId: sid,
            reason: reason || 'Clinician cancelled recording request',
          }),
        )
        .catch(() => {});
    },
    onRevokeRecordingConsent: async (reason) => {
      const sid = recordingSessionIdRef.current || session.recordingState.recordingSessionId;
      if (sid && !sid.startsWith('local-preview-')) {
        await clinicService.revokeRecordingConsent(sid, reason);
      }
      void mediaAdapter
        .sendDataMessage(
          JSON.stringify({
            type: 'recording_stopped',
            recordingSessionId: sid,
          }),
        )
        .catch(() => {});
    },
    onSegmentUploaded: async (segment) => {
      const sid = recordingSessionIdRef.current || session.recordingState.recordingSessionId;
      if (sid && !sid.startsWith('local-preview-')) {
        const [, err] = await clinicService.uploadRecordingSegment(sid, segment.bytes, {
          segmentIndex: segment.segmentIndex,
          durationMs: segment.durationMs,
        });
        if (err) {
          throw err;
        }
      }
    },
    onFinalizeRecording: async (sid) => {
      if (!sid.startsWith('local-preview-')) {
        await clinicService.finalizeRecordingSession(sid);
      }
    },
  });

  const handleToggleScreenShare = useCallback(async () => {
    try {
      await session.mediaTracks.toggleScreenShare();
    } catch (err: any) {
      const name = err?.name;
      const message = String(err?.message || '');
      const isCancelled =
        name === 'AbortError' ||
        message.toLowerCase().includes('cancel') ||
        (name === 'NotAllowedError' && !message.toLowerCase().includes('permission denied by system'));
      if (!isCancelled) {
        notify.error(message || 'Failed to toggle screen sharing.');
      }
    }
  }, [session.mediaTracks]);

  const handleCancelCall = useCallback(async () => {
    setIsInCall(false);
    stopStagingStream();
    try {
      await mediaAdapter.disconnect();
    } catch {
      // Ignore disconnect error on cancel
    }
    closeTeleconsultWaitingRoom();
  }, [closeTeleconsultWaitingRoom, mediaAdapter, stopStagingStream]);

  const handleEndCall = useCallback(async () => {
    const wasRecording = session.recordingState.isRecording;
    try {
      try {
        await Promise.race([
          mediaAdapter.sendDataMessage(
            JSON.stringify({
              type: 'call_ended_by_clinician',
              endedAtUtc: new Date().toISOString(),
            }),
          ),
          new Promise<void>((resolve) => setTimeout(resolve, 500)),
        ]);
      } catch {
        // Non-blocking fallback
      }
      if (session.endCall) {
        await Promise.race([
          session.endCall(),
          new Promise<void>((resolve) => setTimeout(resolve, wasRecording ? 12000 : 2500)),
        ]);
      }
      if (wasRecording) {
        notify.success(
          'Consultation ended. Recording saved encrypted to Patient Chart → Encounters.',
          { durationMs: 7000 },
        );
      } else {
        notify.success('Consultation ended.');
      }
    } catch {
      notify.error('Failed to end teleconsultation call.');
    } finally {
      setIsInCall(false);
      closeTeleconsultWaitingRoom();
    }
  }, [closeTeleconsultWaitingRoom, mediaAdapter, session]);

  const handleEnterCall = useCallback(async () => {
    try {
      if (session.joinCall) {
        await session.joinCall();
      }
      setVideoServerError(null);
      setIsInCall(true);
      notify.success('Connected to teleconsultation.');
    } catch (err: any) {
      const msg =
        err?.message ||
        'Live video server could not be reached. Could not connect to consultation call.';
      setVideoServerError(msg);
      setIsInCall(false);
      notify.error('Could not connect to consultation call.');
    }
  }, [session]);

  const handleAdmitFromWaitingRoom = useCallback(
    async (override?: { reasonCode: string; reasonNote: string }) => {
      if (!override && (hasAdmittedOnServerRef.current || Boolean(hydratedStatus?.admittedAtUtc))) {
        await handleEnterCall();
        return;
      }
      try {
        await session.admitPatient(override);
        setVideoServerError(null);
      } catch (err: any) {
        const msg =
          err?.message ||
          'Live video server could not be reached. Could not connect to consultation call.';
        if (/prepaid|unpaid|override reason/i.test(msg)) {
          notify.error(msg);
          setIsInCall(false);
          return;
        }
        setVideoServerError(msg);
        setIsInCall(false);
      }
    },
    [handleEnterCall, hydratedStatus?.admittedAtUtc, session],
  );

  const handleRetryVideoServer = useCallback(async () => {
    if (
      hasAdmittedOnServerRef.current ||
      hydratedStatus?.admittedAtUtc ||
      session.status === 'admitted' ||
      !isDoctor
    ) {
      await handleEnterCall();
      return;
    }
    await handleAdmitFromWaitingRoom();
  }, [
    handleAdmitFromWaitingRoom,
    handleEnterCall,
    hydratedStatus?.admittedAtUtc,
    isDoctor,
    session.status,
  ]);

  const isActuallyInCall = isInCall || session.status === 'connected' || session.status === 'connecting';

  void mediaRevision;
  const remoteParticipants = mediaAdapter.getRemoteParticipants();
  const hasRemoteParticipant =
    remoteParticipants.length > 0 ||
    Boolean(mediaAdapter.getRemoteVideoTrack()) ||
    Boolean(mediaAdapter.getRemoteAudioTrack());
  hasRemoteParticipantRef.current = hasRemoteParticipant;
  const networkQuality = mediaAdapter.getNetworkQuality();

  useEffect(() => {
    const unsub = mediaAdapter.on('participantJoined', () => {
      const queued = pendingPreJoinDataMessagesRef.current.splice(0);
      if (queued.length === 0) return;
      void (async () => {
        for (const payload of queued) {
          try {
            await mediaAdapter.sendDataMessage(payload);
          } catch {
            // Best-effort DataChannel replay; persisted CommsHub history remains fallback
          }
        }
      })();
    });
    return unsub;
  }, [mediaAdapter]);

  useEffect(() => {
    if (isChatOpen) {
      setUnreadChatCount(0);
    }
  }, [isChatOpen]);

  useEffect(() => {
    const unsub = mediaAdapter.on('dataMessageReceived', (rawPayload) => {
      if (typeof rawPayload !== 'string') return;
      try {
        const parsed = JSON.parse(rawPayload) as {
          type?: string;
          id?: string;
          senderName?: string;
          senderRole?: string;
          text?: string;
          sentAtUtc?: string;
          approved?: boolean;
          reason?: string;
        };
        if (parsed.type === 'chat' && parsed.text) {
          const incoming: ThreadMessage = {
            id: parsed.id || `dc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            clientMessageId: parsed.id || undefined,
            seq: Date.now(),
            conversationId: callId || 'teleconsult-chat',
            senderType: parsed.senderRole === 'Clinician' ? 'Staff' : 'Patient',
            senderDisplayName: parsed.senderName || resolvedPatientName,
            contentText: parsed.text,
            visibility: 'Public',
            state: 'Received',
            clientSentAtUtc: parsed.sentAtUtc || new Date().toISOString(),
          };
          setDataChannelMessages((prev) =>
            prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming],
          );
          if (!isChatOpenRef.current) {
            setUnreadChatCount((c) => c + 1);
          }
        } else if (parsed.type === 'recording_consent_response') {
          if (typeof parsed.approved === 'boolean') {
            const approved = parsed.approved;
            void session.recordingState
              .respondToRecordingConsent(approved, parsed.reason)
              .then(() => {
                if (approved) {
                  notify.success('Patient approved recording. Encrypted recording has started.', {
                    durationMs: 4500,
                  });
                } else {
                  notify.info(
                    'Patient declined the recording request. Consultation continues without recording.',
                    { durationMs: 6000 },
                  );
                }
              })
              .catch(() => {});
          }
        }
      } catch {
        // Ignore non-JSON data messages
      }
    });
    return unsub;
  }, [callId, mediaAdapter, resolvedPatientName, session.recordingState]);

  useEffect(() => {
    if (
      isActuallyInCall &&
      hasRemoteParticipant &&
      stageRecordIntent &&
      effectiveRecordingPolicy !== 'Disabled' &&
      !session.recordingState.isRecording &&
      session.recordingState.consentStatus === 'none'
    ) {
      setStageRecordIntent(false);
      void session.recordingState.requestRecordingConsent().catch(() => {});
    }
  }, [
    effectiveRecordingPolicy,
    hasRemoteParticipant,
    isActuallyInCall,
    session.recordingState,
    stageRecordIntent,
  ]);

  const handleStartRecordingInStage = useCallback(async () => {
    if (!hasRemoteParticipant) {
      notify.error('Wait for the patient to join before requesting call recording consent.');
      return;
    }
    try {
      await session.recordingState.requestRecordingConsent();
      notify.info('Recording consent request sent to patient.');
    } catch (err: any) {
      notify.error(err?.message || 'Could not request patient recording consent.');
    }
  }, [hasRemoteParticipant, session.recordingState]);

  const handleCancelRecordingRequest = useCallback(async () => {
    try {
      if (session.recordingState.cancelRecordingConsent) {
        await session.recordingState.cancelRecordingConsent('Clinician cancelled recording request');
      }
      notify.info('Recording consent request cancelled.');
    } catch (err: any) {
      notify.error(err?.message || 'Could not cancel the recording consent request.');
    }
  }, [session.recordingState]);

  const handleSendDataChannelMessage = useCallback(
    async (text: string, isInternal: boolean, clientMessageId?: string) => {
      const id = clientMessageId || `dc-staff-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const sentAtUtc = new Date().toISOString();
      if (!(isInternal && commsCtx)) {
        const outgoing: ThreadMessage = {
          id,
          clientMessageId: clientMessageId ?? undefined,
          seq: Date.now(),
          conversationId: callId || 'teleconsult-chat',
          senderType: 'Staff',
          senderId: user?.id,
          senderDisplayName: authenticatedStaffName,
          contentText: text,
          visibility: isInternal ? 'Internal' : 'Public',
          state: 'Received',
          clientSentAtUtc: sentAtUtc,
        };
        setDataChannelMessages((prev) => [...prev, outgoing]);
      }
      if (!isInternal) {
        const payload = JSON.stringify({
          type: 'chat',
          id,
          senderId: user?.id || 'staff-clinician',
          senderName: authenticatedStaffName,
          senderRole: authenticatedStaffRole,
          text,
          sentAtUtc,
        });
        if (!hasRemoteParticipantRef.current) {
          pendingPreJoinDataMessagesRef.current.push(payload);
        } else {
          try {
            await mediaAdapter.sendDataMessage(payload);
          } catch {
            // Persisted CommsHub message remains primary fallback if DataChannel is inactive
          }
        }
      }
    },
    [authenticatedStaffName, authenticatedStaffRole, callId, commsCtx, mediaAdapter, user?.id],
  );

  const handleMessagePatient = useCallback(async () => {
    setIsParticipantsOpen(false);
    setIsChatOpen(true);
    setUnreadChatCount(0);
    if (!appointmentId) return;
    try {
      const [, err] = await clinicService.sendAppointmentReminder(appointmentId);
      if (err) {
        notify.info('In-call chat opened. Could not send external reminder notification.');
      } else {
        notify.success('Notification sent to patient app and in-call chat opened.');
      }
    } catch {
      notify.info('In-call chat opened.');
    }
  }, [appointmentId]);

  const bindDockTip = useCallback(
    (label: string) =>
      Platform.OS === 'web'
        ? ({
            title: label,
            onMouseEnter: () => setDockedTooltip(label),
            onMouseLeave: () => setDockedTooltip((prev) => (prev === label ? null : prev)),
            onFocus: () => setDockedTooltip(label),
            onBlur: () => setDockedTooltip(null),
          } as any)
        : {},
    [],
  );

  // Acquire eager local camera/mic preview on Web while staging in waiting room
  useEffect(() => {
    if (Platform.OS !== 'web' || isActuallyInCall) {
      return;
    }
    let cancelled = false;
    let audioContext: AudioContext | null = null;
    let meterTimer: ReturnType<typeof setInterval> | null = null;

    const startStagingPreview = async () => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setStagingHardwareNote('Browser preview unavailable');
        return;
      }

      // Responsive ~30fps time-domain RMS + 4 vocal-band audio sampler (shared by video+audio & audio-only)
      let rafId: number | null = null;
      let unlockAudioCleanup: (() => void) | null = null;
      const attachAudioMeter = (targetStream: MediaStream) => {
        const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx || targetStream.getAudioTracks().length === 0) return;
        const ctx = new AudioCtx() as AudioContext;
        audioContext = ctx;
        const tryResume = () => {
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }
        };
        tryResume();
        if (typeof window !== 'undefined') {
          window.addEventListener('pointerdown', tryResume, { passive: true });
          window.addEventListener('keydown', tryResume, { passive: true });
          unlockAudioCleanup = () => {
            window.removeEventListener('pointerdown', tryResume);
            window.removeEventListener('keydown', tryResume);
          };
        }
        const source = ctx.createMediaStreamSource(targetStream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.35;
        source.connect(analyser);

        const timeData = new Uint8Array(analyser.fftSize);
        const freqData = new Uint8Array(analyser.frequencyBinCount);
        let smoothLevel = 0;
        const smoothBands = [0, 0, 0, 0];
        let lastEmit = 0;

        const sample = (now: number) => {
          if (cancelled) return;
          rafId = requestAnimationFrame(sample);
          if (now - lastEmit < 33) return;
          lastEmit = now;

          const audioTrack = targetStream.getAudioTracks()[0];
          if (!audioTrack || !audioTrack.enabled) {
            if (smoothLevel > 0) {
              smoothLevel = 0;
              smoothBands.fill(0);
              setMicLevel(0);
              setMicBands([0, 0, 0, 0]);
            }
            return;
          }

          analyser.getByteTimeDomainData(timeData);
          let sqSum = 0;
          for (let i = 0; i < timeData.length; i += 1) {
            const centered = (timeData[i] - 128) / 128;
            sqSum += centered * centered;
          }
          const rms = Math.sqrt(sqSum / timeData.length);
          const rawLevel = rms < 0.003 ? 0 : Math.min(100, Math.round(Math.pow(rms * 8.5, 0.58) * 100));
          smoothLevel = rawLevel > smoothLevel ? rawLevel : Math.round(smoothLevel * 0.72 + rawLevel * 0.28);

          analyser.getByteFrequencyData(freqData);
          // 4 vocal frequency bands across ~180 Hz – 4.5 kHz
          const bandRanges: Array<[number, number]> = [
            [1, 3],
            [3, 7],
            [7, 14],
            [14, 24],
          ];
          const nextBands = bandRanges.map(([start, end], idx) => {
            let peak = 0;
            for (let b = start; b < Math.min(end, freqData.length); b += 1) {
              if (freqData[b] > peak) peak = freqData[b];
            }
            const freqBoost = Math.min(100, Math.round(Math.pow((peak / 255) * 1.45, 0.7) * 100));
            const combined =
              rawLevel === 0
                ? 0
                : Math.max(Math.round(rawLevel * (idx === 1 || idx === 2 ? 1.05 : 0.82)), freqBoost);
            const prev = smoothBands[idx];
            const next = combined > prev ? combined : Math.round(prev * 0.7 + combined * 0.3);
            smoothBands[idx] = next;
            return next;
          });

          setMicLevel(smoothLevel);
          setMicBands(nextBands);
        };

        rafId = requestAnimationFrame(sample);
        meterTimer = {
          stop: () => {
            if (rafId !== null) cancelAnimationFrame(rafId);
            unlockAudioCleanup?.();
          },
        } as any;
      };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        stagingStreamRef.current = stream;
        const vTrack = stream.getVideoTracks()[0] ?? null;
        if (vTrack) {
          vTrack.enabled = session.mediaTracks.isCameraEnabled;
        }
        stream.getAudioTracks().forEach((t) => {
          t.enabled = session.mediaTracks.isMicEnabled;
        });
        setStagingVideoTrack(vTrack);
        setStagingHardwareNote(vTrack ? 'Camera & Mic Ready' : 'Mic Ready • No Camera');

        attachAudioMeter(stream);
      } catch {
        // Fallback to audio-only when camera hardware is missing or blocked
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ video: false, audio: true });
          if (cancelled) {
            audioOnly.getTracks().forEach((t) => t.stop());
            return;
          }
          stagingStreamRef.current = audioOnly;
          audioOnly.getAudioTracks().forEach((t) => {
            t.enabled = session.mediaTracks.isMicEnabled;
          });
          setStagingVideoTrack(null);
          setStagingHardwareNote('Audio Only • No Camera Detected');
          attachAudioMeter(audioOnly);
        } catch {
          if (!cancelled) {
            setStagingVideoTrack(null);
            setStagingHardwareNote('Preview Only (Microphone & Camera Off)');
          }
        }
      }
    };

    void startStagingPreview();

    return () => {
      cancelled = true;
      if (meterTimer) {
        if (typeof (meterTimer as any).stop === 'function') {
          (meterTimer as any).stop();
        } else {
          clearInterval(meterTimer);
        }
      }
      if (audioContext) audioContext.close().catch(() => {});
    };
    // Only re-acquire when transitioning into/out of call or callId changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callId, isActuallyInCall]);

  // Reflect waiting-room Camera/Mic toggle changes immediately onto active staging tracks
  useEffect(() => {
    const stream = stagingStreamRef.current;
    if (!stream || isActuallyInCall) return;
    stream.getVideoTracks().forEach((track) => {
      track.enabled = session.mediaTracks.isCameraEnabled;
    });
  }, [isActuallyInCall, session.mediaTracks.isCameraEnabled]);

  useEffect(() => {
    const stream = stagingStreamRef.current;
    if (!stream || isActuallyInCall) return;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = session.mediaTracks.isMicEnabled;
    });
    if (!session.mediaTracks.isMicEnabled) {
      setMicLevel(0);
      setMicBands([0, 0, 0, 0]);
    }
  }, [isActuallyInCall, session.mediaTracks.isMicEnabled]);

  const participantInitials = useMemo(() => {
    const trimmed = resolvedPatientName.trim();
    if (!trimmed) return '??';
    const parts = trimmed.split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }, [resolvedPatientName]);

  const revealPatientChart = useCallback(() => {
    if (onOpenConsultationChart) {
      onOpenConsultationChart(appointmentId, teleconsultSession.patientId);
    } else if (onNavigateToChart) {
      onNavigateToChart(teleconsultSession.patientId, teleconsultSession.patientName);
    }
  }, [
    appointmentId,
    onNavigateToChart,
    onOpenConsultationChart,
    teleconsultSession.patientId,
    teleconsultSession.patientName,
  ]);

  const handleDockAndOpenChart = useCallback(() => {
    setIsPipActive(false);
    dockCallStage();
    revealPatientChart();
  }, [dockCallStage, revealPatientChart]);

  const handleStopRecordingInStage = useCallback(async () => {
    try {
      await session.recordingState.revokeRecordingConsent('Clinician stopped recording');
      notify.success('Recording stopped and saved encrypted to Patient Chart → Encounters.', {
        durationMs: 7000,
        action:
          onOpenConsultationChart || onNavigateToChart
            ? {
                label: 'Open Chart',
                onPress: handleDockAndOpenChart,
              }
            : undefined,
      });
    } catch (err: any) {
      notify.error(err?.message || 'Could not stop the active recording.');
    }
  }, [handleDockAndOpenChart, onNavigateToChart, onOpenConsultationChart, session.recordingState]);

  const mappedPaymentStatus = mapToCommsPaymentStatus(
    session.paymentState.status || teleconsultSession.paymentStatus,
    session.paymentState.policy || teleconsultSession.paymentPolicy,
  );

  const recordingConsentStatus: 'Pending' | 'Approved' | 'Rejected' | 'Disabled' =
    effectiveRecordingPolicy === 'Disabled'
      ? 'Disabled'
      : session.recordingState.consentStatus === 'approved' ||
          (isDoctor && stageRecordIntent && !isActuallyInCall)
        ? 'Approved'
        : session.recordingState.consentStatus === 'declined' ||
            session.recordingState.consentStatus === 'revoked'
          ? 'Rejected'
          : 'Pending';

  // Unified In-App Coupled Picture-in-Picture + Dock support
  const isPipSupported = true;

  const handleTogglePip = useCallback(async () => {
    if (Platform.OS === 'web' && typeof document !== 'undefined' && document.pictureInPictureElement) {
      try {
        await document.exitPictureInPicture();
      } catch {
        // Ignore browser PiP exit error
      }
    }
    if (!isCallStageDocked) {
      setIsPipActive(true);
      dockCallStage();
      revealPatientChart();
      return;
    }
    setIsPipActive((prev) => !prev);
  }, [dockCallStage, isCallStageDocked, revealPatientChart]);

  const handleMaximizeStage = useCallback(() => {
    setIsPipActive(false);
    maximizeCallStage();
  }, [maximizeCallStage]);

  const stopDragPropagation = useCallback((e: any) => {
    e?.stopPropagation?.();
  }, []);

  const [callDurationSeconds, setCallDurationSeconds] = useState(0);

  // Live Call Duration Timer (persists across dock/maximize transitions for the active call)
  useEffect(() => {
    if (!isActuallyInCall) {
      setCallDurationSeconds(0);
      return;
    }
    const interval = setInterval(() => {
      setCallDurationSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [isActuallyInCall]);

  // MediaSession API Integration on Web
  useEffect(() => {
    if (Platform.OS !== 'web' || !isActuallyInCall) return;
    if (
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator) ||
      !navigator.mediaSession
    ) {
      return;
    }

    try {
      const MediaMetadataClass = (window as any).MediaMetadata;
      if (MediaMetadataClass) {
        navigator.mediaSession.metadata = new MediaMetadataClass({
          title: `Teleconsultation: ${resolvedPatientName}`,
          artist: `ClinicEZ • ${resolvedClinicianName}`,
          album: 'Active Consultation',
        });
      }

      navigator.mediaSession.setActionHandler('hangup' as any, () => {
        setIsConfirmEndCallOpen(true);
      });

      navigator.mediaSession.setActionHandler('togglemicrophone' as any, () => {
        session.mediaTracks.toggleMic();
      });

      navigator.mediaSession.setActionHandler('togglecamera' as any, () => {
        session.mediaTracks.toggleCamera();
      });
    } catch {
      // Ignore unsupported mediaSession actions in browser
    }

    return () => {
      try {
        navigator.mediaSession.setActionHandler('hangup' as any, null);
        navigator.mediaSession.setActionHandler('togglemicrophone' as any, null);
        navigator.mediaSession.setActionHandler('togglecamera' as any, null);
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [isActuallyInCall, resolvedPatientName, resolvedClinicianName, session.mediaTracks]);

  // Unified Draggable State with Pointer Capture (Web) + PanResponder (Native) + Viewport Clamping
  const pan = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const panOffsetRef = useRef({ x: 0, y: 0 });

  const clampDockCoordinates = useCallback((rawX: number, rawY: number) => {
    const windowWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const windowHeight = typeof window !== 'undefined' ? window.innerHeight : 768;

    const measuredRect =
      typeof (dockWrapperRef.current as HTMLElement | null)?.getBoundingClientRect === 'function'
        ? (dockWrapperRef.current as HTMLElement).getBoundingClientRect()
        : null;

    const isCompactViewport = windowWidth > 0 && windowWidth < 640;
    const maxCompactDockWidth = Math.max(240, windowWidth - 24);
    const fallbackWidth = isCompactViewport
      ? Math.min(isPipActiveRef.current ? 280 : 300, maxCompactDockWidth)
      : isPipActiveRef.current
        ? 348
        : 340;
    const fallbackHeight = isPipActiveRef.current
      ? videoOrientationRef.current === 'portrait'
        ? isCompactViewport
          ? 238
          : 286
        : isCompactViewport
          ? 198
          : 234
      : 38;

    const width =
      measuredRect && measuredRect.width > 0
        ? measuredRect.width
        : fallbackWidth;
    const height =
      measuredRect && measuredRect.height > 0
        ? measuredRect.height
        : fallbackHeight;

    const edgeMargin = isCompactViewport ? 12 : 16;
    const maxX = edgeMargin;
    const maxY = edgeMargin;
    const minX = Math.min(maxX, -(windowWidth - width - edgeMargin * 2));
    const minY = Math.min(maxY, -(windowHeight - height - edgeMargin * 2));

    return {
      clampedX: Math.min(maxX, Math.max(minX, rawX)),
      clampedY: Math.min(maxY, Math.max(minY, rawY)),
      minX,
      maxX,
      minY,
      maxY,
    };
  }, []);

  // Re-clamp dock wrapper whenever PiP opens/rotates so the top edge stays inside the viewport
  useEffect(() => {
    if (!isActuallyInCall || !isCallStageDocked) return;
    const rafId =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => {
            const { clampedX, clampedY } = clampDockCoordinates(
              panOffsetRef.current.x,
              panOffsetRef.current.y,
            );
            panOffsetRef.current = { x: clampedX, y: clampedY };
            pan.setValue({ x: clampedX, y: clampedY });
          })
        : null;

    return () => {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [clampDockCoordinates, isActuallyInCall, isCallStageDocked, isPipActive, pan, videoOrientation]);

  const handleWebDragPointerDown = useCallback(
    (e: any) => {
      if (Platform.OS !== 'web' || typeof window === 'undefined') return;
      if (typeof e?.button === 'number' && e.button !== 0) return;

      activeDragCleanupRef.current?.();
      e?.preventDefault?.();

      const captureTarget = e?.currentTarget as HTMLElement | null;
      const pointerId = e?.pointerId;
      if (typeof pointerId === 'number') {
        try {
          captureTarget?.setPointerCapture?.(pointerId);
        } catch {
          // Ignore pointer capture rejection if synthetic event
        }
      }

      const startClientX = Number(e?.clientX ?? 0);
      const startClientY = Number(e?.clientY ?? 0);
      const originX = panOffsetRef.current.x;
      const originY = panOffsetRef.current.y;

      const prevUserSelect = typeof document !== 'undefined' ? document.body?.style?.userSelect : '';
      const prevCursor = typeof document !== 'undefined' ? document.body?.style?.cursor : '';
      if (typeof document !== 'undefined' && document.body?.style) {
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'grabbing';
      }
      setIsDraggingDock(true);

      const onPointerMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startClientX;
        const dy = moveEvent.clientY - startClientY;
        const { clampedX, clampedY } = clampDockCoordinates(originX + dx, originY + dy);
        panOffsetRef.current = { x: clampedX, y: clampedY };
        pan.setValue({ x: clampedX, y: clampedY });
      };

      const finishDrag = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', finishDrag);
        window.removeEventListener('blur', finishDrag);
        if (typeof pointerId === 'number') {
          try {
            if (captureTarget?.hasPointerCapture?.(pointerId)) {
              captureTarget.releasePointerCapture?.(pointerId);
            }
          } catch {
            // Ignore release error
          }
        }
        if (typeof document !== 'undefined' && document.body?.style) {
          document.body.style.userSelect = prevUserSelect || '';
          document.body.style.cursor = prevCursor || '';
        }
        setIsDraggingDock(false);
        activeDragCleanupRef.current = null;
      };

      activeDragCleanupRef.current = finishDrag;
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', finishDrag);
      window.addEventListener('pointercancel', finishDrag);
      window.addEventListener('blur', finishDrag);
    },
    [clampDockCoordinates, pan],
  );

  useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
    };
  }, []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => Platform.OS !== 'web',
        onMoveShouldSetPanResponder: (_: GestureResponderEvent, gestureState: PanResponderGestureState) => {
          if (Platform.OS === 'web') return false;
          return Math.abs(gestureState.dx) > 1 || Math.abs(gestureState.dy) > 1;
        },
        onPanResponderGrant: () => {
          pan.setOffset({
            x: panOffsetRef.current.x,
            y: panOffsetRef.current.y,
          });
          pan.setValue({ x: 0, y: 0 });
        },
        onPanResponderMove: (_: GestureResponderEvent, gestureState: PanResponderGestureState) => {
          const { clampedX, clampedY } = clampDockCoordinates(
            panOffsetRef.current.x + gestureState.dx,
            panOffsetRef.current.y + gestureState.dy,
          );
          pan.setValue({
            x: clampedX - panOffsetRef.current.x,
            y: clampedY - panOffsetRef.current.y,
          });
        },
        onPanResponderRelease: (_: GestureResponderEvent, gestureState: PanResponderGestureState) => {
          pan.flattenOffset();
          const { clampedX, clampedY } = clampDockCoordinates(
            panOffsetRef.current.x + gestureState.dx,
            panOffsetRef.current.y + gestureState.dy,
          );
          panOffsetRef.current = { x: clampedX, y: clampedY };
          pan.setValue({ x: clampedX, y: clampedY });
        },
        onPanResponderTerminate: (_: GestureResponderEvent, gestureState: PanResponderGestureState) => {
          pan.flattenOffset();
          const { clampedX, clampedY } = clampDockCoordinates(
            panOffsetRef.current.x + gestureState.dx,
            panOffsetRef.current.y + gestureState.dy,
          );
          panOffsetRef.current = { x: clampedX, y: clampedY };
          pan.setValue({ x: clampedX, y: clampedY });
        },
      }),
    [clampDockCoordinates, pan],
  );

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    if (!isActuallyInCall || isCallStageDocked) {
      setWebStageViewportHeight(null);
      return;
    }

    const syncViewportHeight = () => {
      const vv = window.visualViewport;
      const layoutHeight = Math.round(window.innerHeight || document.documentElement?.clientHeight || 0);
      if (vv && (!vv.scale || vv.scale <= 1.01)) {
        const visualHeight = Math.round(vv.height);
        const clamped = layoutHeight > 0 ? Math.min(layoutHeight, visualHeight) : visualHeight;
        if (clamped > 0) {
          setWebStageViewportHeight(clamped);
          return;
        }
      }
      if (layoutHeight > 0) {
        setWebStageViewportHeight(layoutHeight);
      }
    };

    syncViewportHeight();
    window.addEventListener('resize', syncViewportHeight);
    window.addEventListener('orientationchange', syncViewportHeight);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncViewportHeight);

    return () => {
      window.removeEventListener('resize', syncViewportHeight);
      window.removeEventListener('orientationchange', syncViewportHeight);
      vv?.removeEventListener('resize', syncViewportHeight);
    };
  }, [isActuallyInCall, isCallStageDocked]);

  const callStageColors = useMemo(
    () =>
      isDarkTheme
        ? {
            ...activeTheme.resolvedColors,
            surfaceInverse: activeTheme.resolvedColors.background,
            textInverted: activeTheme.resolvedColors.text,
            onPrimary: activeTheme.resolvedColors.text,
          }
        : activeTheme.resolvedColors,
    [activeTheme.resolvedColors, isDarkTheme],
  );

  const sessionParticipants = session.participants ?? [];
  const isLocalSpeaking = Boolean(
    sessionParticipants.find((p) => p.isLocal)?.isSpeaking || mediaAdapter.isLocalSpeaking(),
  );

  // Merge live LiveKit remote snapshots with session participant labels so every remote tile has accurate name/role/tracks/speaking state
  const resolvedRemoteEntries = (() => {
    void mediaRevision;
    const sessionRemotesById = new Map(
      sessionParticipants.filter((p) => !p.isLocal).map((p) => [p.identity, p]),
    );
    return remoteParticipants.map((rp) => {
      const sp = sessionRemotesById.get(rp.identity);
      const name = sp?.name || rp.name || resolvedPatientName;
      const role = sp?.role;
      const videoTrack = rp.videoTrack ?? mediaAdapter.getRemoteVideoTrack(rp.identity);
      const screenShareTrack = rp.screenShareTrack ?? null;
      const audioTrack = rp.audioTrack ?? mediaAdapter.getRemoteAudioTrack(rp.identity);
      return {
        identity: rp.identity,
        name,
        role,
        isSpeaking: Boolean(rp.isSpeaking || sp?.isSpeaking),
        isMicActive: Boolean(rp.isAudioEnabled),
        isCameraActive: Boolean(rp.isVideoEnabled),
        isScreenSharing: Boolean(rp.isScreenSharing || screenShareTrack),
        isVideoMirrored: Boolean(sp?.isVideoMirrored),
        videoTrack,
        screenShareTrack,
        audioTrack,
      };
    });
  })();

  const remoteAudioTracks = (() => {
    const tracks = resolvedRemoteEntries
      .filter((entry) => Boolean(entry.audioTrack))
      .map((entry) => ({ identity: entry.identity, track: entry.audioTrack }));
    if (tracks.length === 0) {
      const fallbackAudio = mediaAdapter.getRemoteAudioTrack();
      if (fallbackAudio) {
        tracks.push({ identity: 'remote-audio-fallback', track: fallbackAudio });
      }
    }
    return tracks;
  })();

  const remoteAudioElement =
    Platform.OS === 'web' && isActuallyInCall ? (
      <View
        testID="persistent-remote-audio-container"
        data-testid="persistent-remote-audio-container"
        style={styles.persistentVideoHidden}
        pointerEvents="none"
        aria-hidden={true}
      >
        {remoteAudioTracks.map((entry) => (
          <WebAudioTrackView key={entry.identity} track={entry.track} />
        ))}
      </View>
    ) : null;

  const confirmEndCallDialog = isConfirmEndCallOpen ? (
    <View
      style={styles.confirmModalOverlay}
      testID="confirm-end-call-dialog"
      data-testid="confirm-end-call-dialog"
      role="alertdialog"
      aria-modal={true}
    >
      <View style={styles.confirmModalCard}>
        <View style={styles.confirmModalHeader}>
          <Icon name="phoneOff" size={theme.sizes.iconMd} color={theme.colors.emergencyText} />
          <ThemedText variant="title" color={theme.colors.text}>
            End Teleconsultation?
          </ThemedText>
        </View>
        <ThemedText variant="body" color={theme.colors.textMuted} style={styles.confirmModalBody}>
          Are you sure you want to end this consultation with {resolvedPatientName}?
        </ThemedText>
        <View style={styles.confirmModalActions}>
          <Button
            testID="btn-cancel-end-call"
            data-testid="btn-cancel-end-call"
            variant="secondary"
            size="sm"
            title="Keep In Call"
            onPress={() => setIsConfirmEndCallOpen(false)}
            style={styles.touchableMinSize}
          />
          <Button
            testID="btn-confirm-end-call"
            data-testid="btn-confirm-end-call"
            variant="danger"
            size="sm"
            title="End Consultation"
            onPress={async () => {
              setIsConfirmEndCallOpen(false);
              await handleEndCall();
            }}
            style={styles.touchableMinSize}
          />
        </View>
      </View>
    </View>
  ) : null;

  useEffect(() => {
    if (Platform.OS !== 'web' || isActuallyInCall || isCallStageDocked) {
      setWaitingShellHeight(null);
      setIsWaitingShellClamped(false);
      setWaitingShellTransitionReady(false);
      return;
    }
    const rawNode = waitingShellContentRef.current;
    const el: HTMLElement | null =
      rawNode instanceof HTMLElement ? rawNode : (rawNode?.node as HTMLElement | null) ?? null;
    if (!el || typeof ResizeObserver === 'undefined') return;

    let rafUnlock: number | null = null;
    const syncHeight = () => {
      const naturalHeight = Math.ceil(el.getBoundingClientRect().height);
      if (naturalHeight <= 0) return;
      const maxViewportHeight = Math.floor(window.innerHeight * 0.92);
      const clamped = naturalHeight > maxViewportHeight;
      const nextHeight = clamped ? maxViewportHeight : naturalHeight;
      setIsWaitingShellClamped(clamped);
      setWaitingShellHeight((prev) => (prev !== null && Math.abs(prev - nextHeight) < 2 ? prev : nextHeight));
      if (rafUnlock === null) {
        rafUnlock = requestAnimationFrame(() => {
          setWaitingShellTransitionReady(true);
        });
      }
    };

    syncHeight();
    const ro = new ResizeObserver(syncHeight);
    ro.observe(el);
    window.addEventListener('resize', syncHeight, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncHeight);
      if (rafUnlock !== null) cancelAnimationFrame(rafUnlock);
    };
  }, [isActuallyInCall, isCallStageDocked]);

  // Unified Floating Draggable Frame: Coupled PiP Video (Top) + Ultra-Thin ~38px Dock Bar (Bottom)
  if (isActuallyInCall && isCallStageDocked) {
    void mediaRevision;
    const activeScreenRemote = resolvedRemoteEntries.find((entry) => entry.isScreenSharing && entry.screenShareTrack);
    const activeSpeakerRemote = resolvedRemoteEntries.find((entry) => entry.isSpeaking && entry.videoTrack);
    const primaryPipEntry = activeScreenRemote ?? activeSpeakerRemote ?? resolvedRemoteEntries[0];
    const remoteVideoTrack =
      Platform.OS === 'web'
        ? (activeScreenRemote?.screenShareTrack ??
          activeSpeakerRemote?.videoTrack ??
          mediaAdapter.getRemoteVideoTrack())
        : null;
    const localVideoTrack =
      Platform.OS === 'web' && (session.mediaTracks.isCameraEnabled || session.mediaTracks.isScreenSharing)
        ? mediaAdapter.getLocalVideoTrack()
        : null;
    const primaryPipTrack = remoteVideoTrack;
    const isPrimaryPipMirrored = Boolean(primaryPipEntry?.isVideoMirrored) && !activeScreenRemote;

    return (
      <>
        {remoteAudioElement}
        <Animated.View
          ref={dockWrapperRef}
          style={[
            styles.dockedBarContainer, { transform: pan.getTranslateTransform() },
            isCompactScreen && styles.dockedBarContainerCompact,
          ]}
          pointerEvents="box-none"
          testID="docked-call-mini-bar-wrapper"
        >
          {dockedTooltip && (
            <View
              testID="docked-floating-tooltip"
              style={[styles.dockedFloatingTooltip, { backgroundColor: pipStageBg }]}
              pointerEvents="none"
            >
              <ThemedText variant="caption" color={pipStageText} numberOfLines={1}>
                {dockedTooltip}
              </ThemedText>
            </View>
          )}
          <View
            testID="docked-unified-card"
            data-testid="docked-unified-card"
            style={[
              styles.dockedUnifiedCard,
              Platform.OS === 'web' && ({ isolation: 'isolate' } as any),
            ]}
          >
            {isPipActive && (
              <View
                testID="docked-pip-frame"
                data-testid="docked-pip-frame"
                style={[
                  styles.dockedPipFrame,
                  { backgroundColor: pipStageBg },
                  videoOrientation === 'portrait'
                    ? [styles.dockedPipFramePortrait, isCompactScreen && styles.dockedPipFramePortraitCompact]
                    : [styles.dockedPipFrameLandscape, isCompactScreen && styles.dockedPipFrameLandscapeCompact],
                  isDraggingDock && styles.dockedGrabbing,
                  Platform.OS === 'web' && ({ touchAction: 'none', WebkitUserSelect: 'none' } as any),
                ]}
                {...panResponder.panHandlers}
                {...(Platform.OS === 'web' ? { onPointerDown: handleWebDragPointerDown } : {})}
                accessibilityLabel="Picture-in-picture patient video view"
              >
                {primaryPipTrack ? (
                  <View style={styles.dockedPipVideoLayer} pointerEvents="none">
                    <WebVideoTrackView
                      track={primaryPipTrack}
                      muted={true}
                      mirror={isPrimaryPipMirrored}
                    />
                  </View>
                ) : (
                  <View
                    style={[styles.dockedPipFallback, { backgroundColor: pipStageBg }]}
                    testID="docked-pip-fallback"
                    data-testid="docked-pip-fallback"
                    pointerEvents="none"
                  >
                    <View style={styles.dockedPipAvatarCircle}>
                      <ThemedText variant="bodyBold" color={theme.colors.onPrimary}>
                        {participantInitials}
                      </ThemedText>
                    </View>
                    <ThemedText variant="captionBold" color={pipStageText} numberOfLines={1}>
                      {resolvedPatientName}
                    </ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textLight}>
                      {networkQuality === 'reconnecting'
                        ? 'Reconnecting Patient Video...'
                        : networkQuality === 'poor'
                          ? 'Weak Network • Audio Active'
                          : hasRemoteParticipant
                            ? 'Camera is turned off'
                            : session.mediaTracks.isCameraEnabled ? 'Waiting for Patient Video' : 'Camera Off'}
                    </ThemedText>
                  </View>
                )}

                {localVideoTrack && (
                  <View
                    style={[
                      styles.dockedPipSelfInset,
                      !session.mediaTracks.isScreenSharing &&
                        videoOrientation === 'portrait' &&
                        styles.dockedPipSelfInsetPortrait,
                      { backgroundColor: pipStageBg },
                    ]}
                    pointerEvents="none"
                  >
                    <WebVideoTrackView
                      track={localVideoTrack}
                      muted={true}
                      mirror={isVideoMirrored && !session.mediaTracks.isScreenSharing}
                      objectFit={session.mediaTracks.isScreenSharing ? 'contain' : 'cover'}
                      onIntrinsicDimensions={
                        !session.mediaTracks.isScreenSharing ? reportVideoDimensions : undefined
                      }
                    />
                  </View>
                )}

                <View
                  style={styles.dockedPipOverlayBar}
                  {...(Platform.OS === 'web' ? { onPointerDown: stopDragPropagation } : {})}
                >
                  <TouchableOpacity
                    testID="btn-rotate-docked-pip"
                    data-testid="btn-rotate-docked-pip"
                    style={styles.dockedCompactButton}
                    hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                    onPress={handleToggleOrientation}
                    accessibilityLabel="Toggle picture-in-picture orientation"
                    accessibilityRole="button"
                    {...bindDockTip('Rotate picture-in-picture view')}
                  >
                    <Icon name="refresh" size={theme.sizes.iconSm} color={theme.colors.text} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    testID="btn-close-docked-pip"
                    data-testid="btn-close-docked-pip"
                    style={styles.dockedCompactButton}
                    hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                    onPress={() => setIsPipActive(false)}
                    accessibilityLabel="Close picture-in-picture"
                    accessibilityRole="button"
                    {...bindDockTip('Hide picture-in-picture video')}
                  >
                    <Icon name="close" size={theme.sizes.iconSm} color={theme.colors.text} />
                  </TouchableOpacity>
                </View>
              </View>
            )}

            <View
              style={[
                styles.dockedBar,
                isPipActive && [styles.dockedBarWithPip, isCompactScreen && styles.dockedBarWithPipCompact],
              ]}
              testID="docked-call-mini-bar"
              role="toolbar"
              accessibilityLabel="Docked Consultation Call Bar"
            >
              <View
                testID="docked-drag-handle"
                data-testid="docked-drag-handle"
                style={[
                  styles.dockedDragHandle,
                  isDraggingDock && styles.dockedGrabbing,
                  Platform.OS === 'web' && ({ touchAction: 'none', WebkitUserSelect: 'none' } as any),
                ]}
                {...panResponder.panHandlers}
                {...(Platform.OS === 'web' ? { onPointerDown: handleWebDragPointerDown } : {})}
                accessibilityLabel="Drag docked consultation bar"
                accessibilityRole="adjustable"
              >
                <Icon name="gripVertical" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
              </View>

              <View style={styles.dockedInfoSection}>
                <ThemedText
                  variant="captionBold"
                  color={theme.colors.text}
                  numberOfLines={1}
                  style={[styles.dockedPatientName, isCompactScreen && styles.dockedPatientNameCompact]}
                  testID="docked-patient-label"
                  data-testid="docked-patient-label"
                >
                  {resolvedPatientName}
                </ThemedText>
                {session.recordingState.isRecording && (
                  <View style={styles.dockedRecordingPill}>
                    <Icon name="recordDot" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
                    <ThemedText variant="caption" color={theme.colors.emergencyText}>
                      REC
                    </ThemedText>
                  </View>
                )}
              </View>

              <View style={styles.dockedControlsSection}>
                <TouchableOpacity
                  style={styles.dockedCompactButton}
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                  onPress={session.mediaTracks.toggleMic}
                  accessibilityLabel={session.mediaTracks.isMicEnabled ? 'Mute microphone' : 'Unmute microphone'}
                  accessibilityRole="button"
                  {...bindDockTip(session.mediaTracks.isMicEnabled ? 'Mute microphone' : 'Unmute microphone')}
                >
                  <Icon
                    name={session.mediaTracks.isMicEnabled ? 'mic' : 'micOff'}
                    size={theme.sizes.iconSm}
                    color={session.mediaTracks.isMicEnabled ? theme.colors.text : theme.colors.emergencyText}
                  />
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.dockedCompactButton}
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                  onPress={session.mediaTracks.toggleCamera}
                  accessibilityLabel={session.mediaTracks.isCameraEnabled ? 'Turn off camera' : 'Turn on camera'}
                  accessibilityRole="button"
                  {...bindDockTip(session.mediaTracks.isCameraEnabled ? 'Turn off camera' : 'Turn on camera')}
                >
                  <Icon
                    name={session.mediaTracks.isCameraEnabled ? 'video' : 'videoOff'}
                    size={theme.sizes.iconSm}
                    color={session.mediaTracks.isCameraEnabled ? theme.colors.text : theme.colors.emergencyText}
                  />
                </TouchableOpacity>

                {isPipSupported && (
                  <TouchableOpacity
                    testID="btn-toggle-pip"
                    data-testid="btn-toggle-pip"
                    style={[styles.dockedCompactButton, isPipActive && styles.dockedActiveButton]}
                    hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                    onPress={handleTogglePip}
                    accessibilityLabel={isPipActive ? 'Exit picture-in-picture' : 'Enter picture-in-picture'}
                    accessibilityRole="button"
                    {...bindDockTip(isPipActive ? 'Hide picture-in-picture' : 'Show picture-in-picture')}
                  >
                    <Icon
                      name="layoutModal"
                      size={theme.sizes.iconSm}
                      color={isPipActive ? theme.colors.primaryDark : theme.colors.text}
                    />
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  testID="btn-maximize-call"
                  data-testid="btn-maximize-call"
                  style={styles.dockedCompactButton}
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                  onPress={handleMaximizeStage}
                  accessibilityLabel="Maximize call stage"
                  accessibilityRole="button"
                  {...bindDockTip('Expand to full video view')}
                >
                  <Icon name="maximize" size={theme.sizes.iconSm} color={theme.colors.primary} />
                </TouchableOpacity>

                <TouchableOpacity
                  testID="btn-docked-end-call"
                  data-testid="btn-docked-end-call"
                  style={[styles.dockedCompactButton, styles.dockedEndButton]}
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                  onPress={() => setIsConfirmEndCallOpen(true)}
                  accessibilityLabel="End consultation call"
                  accessibilityRole="button"
                  {...bindDockTip('End consultation call')}
                >
                  <Icon name="phoneOff" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Animated.View>
        {confirmEndCallDialog}
      </>
    );
  }

  // 100% Full Screen Edge-to-Edge Call Stage without header bar or close button
  if (isActuallyInCall && !isCallStageDocked) {
    return (
      <View
        style={[
          styles.fullScreenStage,
          Platform.OS === 'web' && webStageViewportHeight ? { height: webStageViewportHeight } : null,
        ]}
        testID="teleconsult-active-stage-container"
      >
        {remoteAudioElement}
        <CallStage
          callId={callId}
          roomName={session.roomName || callId}
          colors={callStageColors}
          shadows={activeCommsShadows}
          userRole={isDoctor ? 'Clinician' : 'Staff'}
          participantName={resolvedPatientName}
          selfName={authenticatedStaffName}
          hideHeader
          callDurationSeconds={callDurationSeconds}
          videoOrientation={videoOrientation}
          onToggleOrientation={handleToggleOrientation}
          isVideoMirrored={isVideoMirrored}
          onToggleMirror={handleToggleMirror}
          isLocalSpeaking={isLocalSpeaking}
          networkQuality={networkQuality}
          remoteStatusLabel={
            networkQuality === 'reconnecting'
              ? 'Connection Interrupted • Reconnecting Patient...'
              : hasRemoteParticipant
                ? 'Camera is turned off'
                : 'Waiting for Patient to Connect'
          }
          renderIcon={renderCommsIcon}
          renderParticipantsIcon={renderParticipantsIcon}
          renderMirrorIcon={renderMirrorIcon}
          isMicEnabled={session.mediaTracks.isMicEnabled}
          isCameraEnabled={session.mediaTracks.isCameraEnabled}
          isScreenSharing={session.mediaTracks.isScreenSharing}
          isScreenShareSupported={canShareScreen}
          onToggleMic={session.mediaTracks.toggleMic}
          onToggleCamera={session.mediaTracks.toggleCamera}
          onToggleScreenShare={canShareScreen ? handleToggleScreenShare : undefined}
          isRecording={
            session.recordingState.isRecording || Boolean(session.recordingState.isRemoteRecording)
          }
          recordingDurationSeconds={
            session.recordingState.isRecording
              ? session.recordingState.recordingDurationSeconds
              : session.recordingState.remoteRecordingStartedAtUtc
                ? Math.max(
                    0,
                    Math.floor(
                      (Date.now() - Date.parse(session.recordingState.remoteRecordingStartedAtUtc)) /
                        1000,
                    ),
                  )
                : 0
          }
          onStartRecording={handleStartRecordingInStage}
          canStartRecording={
            effectiveRecordingPolicy !== 'Disabled' && !session.recordingState.isRemoteRecording
          }
          isRecordDisabled={!hasRemoteParticipant}
          recordButtonTooltip={
            !hasRemoteParticipant
              ? 'Waiting for patient to join before recording'
              : 'Request patient consent to record'
          }
          recordingConsentStatus={session.recordingState.consentStatus}
          onCancelRecordingRequest={handleCancelRecordingRequest}
          onStopRecording={handleStopRecordingInStage}
          canStopRecording={session.recordingState.isRecording}
          groupSecondaryControls={true}
          isChatOpen={isChatOpen}
          unreadChatCount={unreadChatCount}
          onToggleChat={handleToggleChat}
          isParticipantsOpen={isParticipantsOpen}
          onToggleParticipants={handleToggleParticipants}
          patientLink={patientInviteUrl}
          onSharePatientLink={handleSharePatientLink}
          patientPin={activeInvite?.otp}
          onCopyPatientPin={handleCopyPatientPin}
          participants={sessionParticipants}
          hasRemoteParticipant={hasRemoteParticipant}
          onMessagePatient={handleMessagePatient}
          onTogglePip={handleTogglePip}
          isPipSupported={isPipSupported}
          isPipActive={isPipActive}
          onEndCall={() => setIsConfirmEndCallOpen(true)}
          onSoloLeave={handleEndCall}
          renderCustomVideoSurface={(trackType) => {
            if (Platform.OS !== 'web') return undefined;
            void mediaRevision;

            if (trackType === 'local') {
              if (!session.mediaTracks.isCameraEnabled && !session.mediaTracks.isScreenSharing) {
                return undefined;
              }
              const localTrack = mediaAdapter.getLocalVideoTrack();
              if (!localTrack) return undefined;
              const isLocalScreen = session.mediaTracks.isScreenSharing;
              return (
                <WebVideoTrackView
                  track={localTrack}
                  muted={true}
                  mirror={isVideoMirrored && !isLocalScreen}
                  objectFit={isLocalScreen ? 'contain' : 'cover'}
                  onIntrinsicDimensions={!isLocalScreen ? reportVideoDimensions : undefined}
                />
              );
            }

            // Multi-participant grid (2+ remote participants)
            if (resolvedRemoteEntries.length >= 2) {
              const screenSharer = resolvedRemoteEntries.find(
                (entry) => entry.isScreenSharing && entry.screenShareTrack,
              );
              const renderTile = (
                entry: (typeof resolvedRemoteEntries)[number],
                tileStyle: any,
                forceCameraOnly = false,
              ) => {
                const trackToRender = forceCameraOnly
                  ? entry.videoTrack
                  : entry.screenShareTrack || entry.videoTrack;
                const isScreen = !forceCameraOnly && Boolean(entry.screenShareTrack);
                return (
                  <View
                    key={`${entry.identity}${forceCameraOnly ? '-cam' : ''}`}
                    testID={`remote-participant-tile-${entry.identity}`}
                    data-testid={`remote-participant-tile-${entry.identity}`}
                    {...(Platform.OS === 'web'
                      ? ({ 'data-speaking': entry.isSpeaking ? 'true' : 'false' } as any)
                      : {})}
                    style={[
                      styles.remoteGridTile,
                      tileStyle,
                      entry.isSpeaking && styles.remoteGridTileSpeaking,
                    ]}
                  >
                    {trackToRender ? (
                      <WebVideoTrackView
                        track={trackToRender}
                        muted={true}
                        mirror={entry.isVideoMirrored && !isScreen}
                        objectFit={isScreen ? 'contain' : 'cover'}
                      />
                    ) : (
                      <View style={styles.remoteTileAvatarFallback}>
                        <View style={styles.remoteTileAvatarCircle}>
                          <ThemedText variant="title" color={theme.colors.onPrimary}>
                            {extractStageInitials(entry.name)}
                          </ThemedText>
                        </View>
                        <ThemedText variant="caption" color={darkColors.textLight}>
                          Camera is turned off
                        </ThemedText>
                      </View>
                    )}

                    {/* Bottom-left frosted nameplate — steady dimensions & typography; speaking is indicated by the tile border glow */}
                    <View
                      style={styles.remoteTileNameplate}
                      pointerEvents="none"
                    >
                      {!entry.isMicActive ? (
                        <Icon name="micOff" size={12} color={darkColors.emergency} />
                      ) : null}
                      <ThemedText
                        variant="captionBold"
                        color={darkColors.text}
                        numberOfLines={1}
                        style={styles.remoteTileNameText}
                      >
                        {entry.name}
                      </ThemedText>
                    </View>
                  </View>
                );
              };

              if (screenSharer) {
                return (
                  <View
                    testID="multi-participant-video-grid"
                    data-testid="multi-participant-video-grid"
                    style={[
                      styles.remoteGridStage,
                      isCompactScreen && styles.remoteGridStageCompact,
                    ]}
                  >
                    <View style={styles.remoteSpotlightMain}>
                      {renderTile(screenSharer, styles.remoteTileFlexFull, false)}
                    </View>
                    <View
                      style={[
                        styles.remoteSpotlightStrip,
                        isCompactScreen && styles.remoteSpotlightStripCompact,
                      ]}
                    >
                      {resolvedRemoteEntries.map((entry) =>
                        renderTile(entry, styles.remoteTileFlexFull, true),
                      )}
                    </View>
                  </View>
                );
              }

              const isTwoRemotes = resolvedRemoteEntries.length === 2;
              const isGridFour = resolvedRemoteEntries.length <= 4;
              return (
                <View
                  testID="multi-participant-video-grid"
                  data-testid="multi-participant-video-grid"
                  style={[
                    styles.remoteGridStage,
                    isTwoRemotes
                      ? isCompactScreen
                        ? styles.remoteGridTwoCompact
                        : styles.remoteGridTwoRow
                      : styles.remoteGridMultiWrap,
                  ]}
                >
                  {resolvedRemoteEntries.map((entry) =>
                    renderTile(
                      entry,
                      isTwoRemotes
                        ? styles.remoteTileFlexFull
                        : isGridFour
                          ? styles.remoteTileQuarter
                          : styles.remoteTileSixth,
                    ),
                  )}
                </View>
              );
            }

            // Single remote participant (full-bleed with subtle nameplate & active speaker indicator)
            const singleEntry = resolvedRemoteEntries[0];
            const track =
              singleEntry?.screenShareTrack ||
              singleEntry?.videoTrack ||
              mediaAdapter.getRemoteVideoTrack();
            if (!track) return undefined;
            const isScreenShareActive = Boolean(
              singleEntry?.screenShareTrack ||
                (mediaAdapter.getRemoteParticipants?.()?.some((p) => p.isScreenSharing) ?? false),
            );
            return (
              <View style={styles.remoteGridStage}>
                <View
                  {...(Platform.OS === 'web'
                    ? ({ 'data-speaking': singleEntry?.isSpeaking ? 'true' : 'false' } as any)
                    : {})}
                  style={[
                    styles.remoteGridTile,
                    styles.remoteTileFlexFull,
                    singleEntry?.isSpeaking && styles.remoteGridTileSpeaking,
                  ]}
                >
                  <WebVideoTrackView
                    track={track}
                    muted={true}
                    mirror={Boolean(singleEntry?.isVideoMirrored) && !isScreenShareActive}
                    objectFit={isScreenShareActive ? 'contain' : 'cover'}
                  />
                  {singleEntry ? (
                    <View
                      style={styles.remoteTileNameplate}
                      pointerEvents="none"
                    >
                      {!singleEntry.isMicActive ? (
                        <Icon name="micOff" size={12} color={darkColors.emergency} />
                      ) : null}
                      <ThemedText
                        variant="captionBold"
                        color={darkColors.text}
                        numberOfLines={1}
                        style={styles.remoteTileNameText}
                      >
                        {singleEntry.name}
                      </ThemedText>
                    </View>
                  ) : null}
                </View>
              </View>
            );
          }}
          renderChatDrawer={() => (
            <TeleconsultInCallChatDrawer
              callId={callId}
              patientId={resolvedPatientId}
              patientName={resolvedPatientName}
              currentUserId={user?.id || 'staff-clinician'}
              hasRemoteParticipant={hasRemoteParticipant}
              dataChannelMessages={dataChannelMessages}
              onSendDataChannelMessage={handleSendDataChannelMessage}
              onClose={handleToggleChat}
            />
          )}
          renderParticipantsDrawer={() => (
            <ClinicParticipantsSidebar
              selfName={authenticatedStaffName}
              participantName={resolvedPatientName}
              participants={sessionParticipants}
              hasRemoteParticipant={hasRemoteParticipant}
              isMicEnabled={session.mediaTracks.isMicEnabled}
              isCameraEnabled={session.mediaTracks.isCameraEnabled}
              isScreenSharing={session.mediaTracks.isScreenSharing}
              isLocalSpeaking={isLocalSpeaking}
              patientLink={patientInviteUrl}
              patientPin={activeInvite?.otp}
              onSharePatientLink={handleSharePatientLink}
              onCopyPatientPin={handleCopyPatientPin}
              onClose={handleToggleParticipants}
            />
          )}
        />
        {confirmEndCallDialog}
      </View>
    );
  }

  // Virtual Waiting Room Staging
  return (
    <CustomModal
      visible={true}
      raw
      animationType="fade"
      transparent
      backdropDismissible={false}
      onClose={handleCancelCall}
      testID="teleconsult-waiting-room-portal"
    >
      <View style={[styles.overlay, isCompactScreen && styles.overlayCompact]}>
        <View
          style={[
            styles.modalCard,
            isCompactScreen && styles.modalCardCompact,
            Platform.OS === 'web' && waitingShellHeight !== null
              ? ({
                  height: waitingShellHeight,
                  transition: waitingShellTransitionReady
                    ? 'height 240ms cubic-bezier(0.22, 1, 0.36, 1), max-width 240ms cubic-bezier(0.22, 1, 0.36, 1)'
                    : 'none',
                } as any)
              : null,
          ]}
          testID="teleconsult-waiting-room-modal"
          role="dialog"
        >
          <View
            ref={waitingShellContentRef}
            style={[styles.modalCardContentFlow, isWaitingShellClamped && styles.modalCardContentClamped]}
          >
          <View style={[styles.headerBar, isCompactScreen && styles.headerBarCompact]}>
            <View style={styles.headerTitleGroup}>
              <View style={styles.headerIconBadge}>
                <Icon name="video" size={theme.sizes.iconSm} color={theme.colors.textSecondary} />
              </View>
              <View style={styles.headerTitleCopy}>
                <ThemedText variant="title" color={theme.colors.text} style={styles.headerTitleText}>
                  Virtual Waiting Room
                </ThemedText>
              </View>
            </View>
            <View style={styles.headerRightActions}>
              {!isCompactScreen ? (
                <View style={styles.headerStatusPill}>
                  <View
                    style={[
                      styles.headerStatusDot,
                      !session.paymentState.canAdmit && styles.headerStatusDotPending,
                    ]}
                  />
                  <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                    {session.paymentState.canAdmit ? 'Ready to Admit' : 'Payment Pending'}
                  </ThemedText>
                </View>
              ) : null}
              <Button
                variant="ghost"
                size="sm"
                icon="close"
                iconOnly
                testID="btn-close-waiting-room"
                accessibilityLabel="Close teleconsult waiting room"
                onPress={handleCancelCall}
              />
            </View>
          </View>

          <View
            style={[
              styles.body,
              isWaitingShellClamped && styles.bodyClamped,
              isCompactScreen && styles.bodyCompact,
            ]}
          >
            <CallWaitingRoom
              callId={callId}
              appointmentId={appointmentId}
              colors={activeTheme.resolvedColors}
              shadows={activeCommsShadows}
              userRole={isDoctor ? 'Clinician' : 'Staff'}
              patientName={resolvedPatientName}
              clinicianName={resolvedClinicianName}
              scheduledTime={teleconsultSession.scheduledTime}
              hideHeader
              videoOrientation={videoOrientation}
              onToggleOrientation={handleToggleOrientation}
              isVideoMirrored={isVideoMirrored}
              onToggleMirror={handleToggleMirror}
              mediaModeLabel={
                session.mediaTracks.isCameraEnabled && stagingVideoTrack
                  ? undefined
                  : stagingHardwareNote
              }
              isCameraEnabled={session.mediaTracks.isCameraEnabled}
              isMicEnabled={session.mediaTracks.isMicEnabled}
              onToggleCamera={session.mediaTracks.toggleCamera}
              onToggleMic={session.mediaTracks.toggleMic}
              micLevel={micLevel}
              micBands={micBands}
              renderPaymentPolicyControl={({ value, disabled, onChange }) => (
                <SegmentedControl<'Prepaid' | 'Postpaid' | 'Exempt'>
                  fullWidth
                  size="sm"
                  disabled={disabled}
                  accessibilityLabel="Facility Payment Policy"
                  value={value}
                  onChange={onChange}
                  options={[
                    { value: 'Prepaid', label: 'Prepaid' },
                    { value: 'Postpaid', label: 'Postpaid' },
                    { value: 'Exempt', label: 'Exempt' },
                  ]}
                />
              )}
              renderOverrideAction={({ onPress }) => (
                <Button
                  title="Staff Admission Override"
                  variant="outline"
                  size="xs"
                  accessibilityLabel="Staff Plain-Note Override"
                  onPress={onPress}
                />
              )}
              renderFooterActions={({
                isCompact,
                isDoctor: isClinicianRole,
                isAdmitBlocked,
                isAdmitting,
                isReadyToAdmit,
                videoServerUnavailable,
                videoServerBannerMessage,
                isRetryingVideoServer,
                onCancel,
                onAdmit,
                onEnterCall: onEnter,
                onRetryVideoServer,
              }) => (
                <>
                  <Button
                    title="Cancel / Leave"
                    variant="secondary"
                    size="md"
                    onPress={onCancel}
                    style={isCompact ? styles.waitingFooterBtnCompact : undefined}
                  />
                  {videoServerUnavailable ? (
                    <Button
                      testID="btn-retry-video-server"
                      title={
                        isRetryingVideoServer
                          ? 'Retrying Video Server...'
                          : 'Video Server Unavailable • Retry'
                      }
                      variant="danger"
                      size="md"
                      loading={isRetryingVideoServer}
                      disabled={isRetryingVideoServer}
                      tooltip={
                        videoServerBannerMessage ||
                        'Live video server could not be reached. Click to retry.'
                      }
                      accessibilityLabel="Video Server Unavailable — Retry"
                      onPress={onRetryVideoServer}
                      style={isCompact ? styles.waitingFooterPrimaryCompact : undefined}
                    />
                  ) : isClinicianRole ? (
                    <Button
                      title={isAdmitting ? 'Admitting Patient...' : 'Admit Patient to Call'}
                      variant="primary"
                      size="md"
                      icon="video"
                      loading={isAdmitting}
                      disabled={isAdmitBlocked || isAdmitting}
                      onPress={onAdmit}
                      style={isCompact ? styles.waitingFooterPrimaryCompact : undefined}
                    />
                  ) : (
                    <Button
                      title={isReadyToAdmit ? 'Enter Consultation Room' : 'Waiting for Clinician...'}
                      variant="primary"
                      size="md"
                      icon="video"
                      disabled={!isReadyToAdmit}
                      onPress={onEnter}
                      style={isCompact ? styles.waitingFooterPrimaryCompact : undefined}
                    />
                  )}
                </>
              )}
              renderIcon={renderCommsIcon}
              renderMirrorIcon={renderMirrorIcon}
              patientLink={patientInviteUrl}
              onSharePatientLink={handleSharePatientLink}
              patientPin={activeInvite?.otp}
              onCopyPatientPin={handleCopyPatientPin}
              renderVideoPreview={() => {
                if (Platform.OS === 'web' && session.mediaTracks.isCameraEnabled && stagingVideoTrack) {
                  return (
                    <WebVideoTrackView
                      track={stagingVideoTrack}
                      muted
                      mirror={isVideoMirrored}
                      onIntrinsicDimensions={reportVideoDimensions}
                    />
                  );
                }
                return (
                  <View style={styles.stagingPlaceholder}>
                    <Icon
                      name={session.mediaTracks.isCameraEnabled ? 'video' : 'videoOff'}
                      size={theme.sizes.iconLg}
                      color={theme.colors.textLight}
                    />
                    <ThemedText variant="small" color={theme.colors.textLight}>
                      {session.mediaTracks.isCameraEnabled
                        ? stagingHardwareNote
                        : 'Camera Paused'}
                    </ThemedText>
                  </View>
                );
              }}
              paymentPolicy={(session.paymentState.policy as any) || (teleconsultSession.paymentPolicy as any) || 'Prepaid'}
              paymentStatus={mappedPaymentStatus}
              hasActiveYakapEnlistment={false}
              isYakapExempt={false}
              isReadyToAdmit={session.paymentState.canAdmit}
              recordingConsentStatus={recordingConsentStatus}
              recordingToggleHint={
                isDoctor
                  ? stageRecordIntent
                    ? 'Recording will be requested once the patient joins and consents.'
                    : 'Turn on to request patient recording consent once connected.'
                  : undefined
              }
              videoServerUnavailable={Boolean(videoServerError)}
              videoServerBannerMessage={videoServerError || undefined}
              onRetryVideoServer={handleRetryVideoServer}
              onChangePaymentPolicy={session.updatePaymentPolicy}
              onStaffPaymentOverride={async (reasonNote) => {
                await handleAdmitFromWaitingRoom({ reasonCode: 'STAFF_OVERRIDE', reasonNote });
              }}
              onEmergencyPaymentOverride={async (reason) => {
                await handleAdmitFromWaitingRoom({ reasonCode: 'CLINICAL_EMERGENCY', reasonNote: reason });
              }}
              onAdmitPatient={() => handleAdmitFromWaitingRoom()}
              onSubmitConsent={async (approved, reason) => {
                if (isDoctor) {
                  setStageRecordIntent(approved);
                  notify.info(
                    approved
                      ? 'Recording will be requested once the patient joins and consents.'
                      : 'Call recording staged off.',
                  );
                  return;
                }
                await session.recordingState.respondToRecordingConsent(approved, reason);
              }}
              onEnterCall={handleEnterCall}
              onCancelCall={handleCancelCall}
            />
          </View>
          </View>
        </View>
      </View>
    </CustomModal>
  );
}

const createStyles = () => StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: theme.colors.overlay,
    justifyContent: 'center',
    alignItems: 'center',
    padding: theme.spacing.lg,
  },
  modalCard: {
    width: '100%',
    maxWidth: 960,
    maxHeight: '92%',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.xl,
    overflow: 'hidden',
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    ...theme.shadows.lg,
  },
  modalCardContentFlow: {
    width: '100%',
  },
  modalCardContentClamped: {
    flex: 1,
    minHeight: 0,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surface,
  },
  headerTitleGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: theme.spacing.sm,
  },
  headerIconBadge: {
    width: 34,
    height: 34,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerTitleCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  headerTitleText: {
    lineHeight: 22,
    includeFontPadding: false,
  },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
    flexShrink: 0,
  },
  headerStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm + 2,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  headerStatusDot: {
    width: 7,
    height: 7,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.routine,
  },
  headerStatusDotPending: {
    backgroundColor: theme.colors.warning,
  },
  body: {
    width: '100%',
  },
  bodyClamped: {
    flex: 1,
    minHeight: 0,
  },
  waitingFooterBtnCompact: {
    flex: 1,
  },
  waitingFooterPrimaryCompact: {
    flex: 2,
  },
  stagingPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.md,
  },
  teleconsultTopPortalHost: {
    position: Platform.OS === 'web' ? ('fixed' as any) : 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 2147483000,
  },
  dockedBarContainer: {
    position: Platform.OS === 'web' ? ('fixed' as any) : 'absolute',
    bottom: theme.spacing.xl,
    right: theme.spacing.xl,
    zIndex: 2000000,
    alignItems: 'stretch',
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.transparent,
    ...theme.shadows.lg,
  },
  dockedFloatingTooltip: {
    alignSelf: 'flex-end',
    marginBottom: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 4,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    zIndex: 2000001,
    ...theme.shadows.lg,
  },
  chatThreadFill: {
    flex: 1,
  },
  dockedUnifiedCard: {
    borderRadius: theme.radii.md,
    overflow: 'hidden',
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    backgroundColor: theme.colors.transparent,
    alignItems: 'stretch',
  },
  dockedPipFrame: {
    backgroundColor: theme.colors.surfaceInverse,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.primaryBorder,
    overflow: 'hidden',
    position: 'relative',
    cursor: 'grab' as any,
    userSelect: 'none' as any,
  },
  dockedPipFrameLandscape: {
    minWidth: 348,
    height: 196,
  },
  dockedPipFramePortrait: {
    minWidth: 320,
    height: 248,
  },
  dockedPipVideoLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  dockedPipFallback: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surfaceInverse,
  },
  dockedPipAvatarCircle: {
    width: theme.sizes.touchTarget,
    height: theme.sizes.touchTarget,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dockedPipSelfInset: {
    position: 'absolute',
    right: theme.spacing.sm,
    bottom: theme.spacing.sm,
    width: 84,
    height: 54,
    borderRadius: theme.radii.sm,
    overflow: 'hidden',
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    backgroundColor: theme.colors.surfaceInverse,
    ...theme.shadows.md,
  },
  dockedPipSelfInsetPortrait: {
    width: 54,
    height: 72,
  },
  dockedPipBadgeBottomLeft: {
    position: 'absolute',
    left: theme.spacing.sm,
    bottom: theme.spacing.sm,
    backgroundColor: theme.colors.overlay,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2,
    borderRadius: theme.radii.full,
  },
  dockedPipOverlayBar: {
    position: 'absolute',
    top: theme.spacing.xs,
    right: theme.spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  dockedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: theme.colors.surface,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2,
    height: 38,
    maxHeight: 38,
    gap: theme.spacing.xs,
    overflow: 'hidden',
  },
  dockedBarWithPip: {
    minWidth: 320,
  },
  dockedDragHandle: {
    cursor: 'grab' as any,
    userSelect: 'none' as any,
    paddingHorizontal: 2,
    paddingVertical: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dockedGrabbing: {
    cursor: 'grabbing' as any,
  },
  dockedInfoSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  dockedPatientName: {
    maxWidth: 200,
  },
  dockedLivePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.primaryLight,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.full,
    ...theme.shadows.brandSubtle,
  },
  dockedRecordingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    backgroundColor: theme.colors.emergencyBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.full,
    ...theme.shadows.dangerSm,
  },
  dockedControlsSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  dockedIconButton: {
    minWidth: theme.sizes.touchTarget,
    minHeight: theme.sizes.touchTarget,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing.xs,
    ...theme.shadows.brandSubtle,
  },
  dockedCompactButton: {
    width: 28,
    height: 28,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadows.brandSubtle,
  },
  dockedActiveButton: {
    backgroundColor: theme.colors.primaryLight,
    borderColor: theme.colors.primary,
    ...theme.shadows.brandSm,
  },
  dockedEndButton: {
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
    ...theme.shadows.dangerSm,
  },
  touchableMinSize: {
    minHeight: theme.sizes.touchTarget,
    minWidth: theme.sizes.touchTarget,
  },
  fullScreenStage: {
    position: 'fixed' as any,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100vw' as any,
    maxWidth: '100dvw' as any,
    height: '100vh' as any,
    maxHeight: '100dvh' as any,
    overflow: 'hidden',
    zIndex: 2000000,
    backgroundColor: theme.colors.surface,
  },
  persistentVideoHidden: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
    overflow: 'hidden',
    zIndex: -1,
  },
  confirmModalOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: theme.colors.overlay,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 2000001,
    padding: theme.spacing.lg,
  },
  confirmModalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.lg,
    padding: theme.spacing.xl,
    gap: theme.spacing.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    ...theme.shadows.lg,
  },
  confirmModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  confirmModalBody: {
    lineHeight: 20,
  },
  confirmModalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.sm,
  },
  overlayCompact: {
    padding: theme.spacing.xs,
  },
  modalCardCompact: {
    maxWidth: '100%',
    height: '98%',
    maxHeight: '98%',
    borderRadius: theme.radii.md,
  },
  headerBarCompact: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
  },
  bodyCompact: {
    minHeight: 0,
  },
  dockedBarContainerCompact: {
    bottom: theme.spacing.sm,
    right: theme.spacing.sm,
    maxWidth: '94%',
  },
  dockedPipFrameLandscapeCompact: {
    minWidth: 260,
    height: 156,
  },
  dockedPipFramePortraitCompact: {
    minWidth: 240,
    height: 196,
  },
  dockedBarWithPipCompact: {
    minWidth: 240,
    maxWidth: '100%',
  },
  dockedPatientNameCompact: {
    maxWidth: 120,
  },
  singleRemoteStageWrapper: {
    width: '100%',
    height: '100%',
    position: 'relative',
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: darkColors.transparent,
    ...(Platform.OS === 'web'
      ? ({ transition: 'border-color 220ms ease, box-shadow 220ms ease' } as any)
      : {}),
  },
  singleRemoteStageSpeaking: {
    borderColor: darkColors.primary,
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: `inset 0 0 0 1px ${darkColors.primary}, inset 0 0 24px ${darkColors.primaryBorder}`,
        } as any)
      : {}),
  },
  singleRemoteNameplate: {
    position: 'absolute',
    left: theme.spacing.md,
    bottom: theme.spacing.md,
    maxWidth: '72%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.full,
    backgroundColor: darkColors.overlay,
    borderWidth: theme.sizes.borderWidth,
    borderColor: darkColors.borderDark,
  },
  singleRemoteNameplateCompact: {
    bottom: 76,
  },
  remoteGridStage: {
    width: '100%',
    height: '100%',
    paddingTop: 56,
    paddingBottom: 88,
    paddingHorizontal: theme.spacing.lg,
    gap: theme.spacing.md,
    backgroundColor: darkColors.background,
  },
  remoteGridStageCompact: {
    flexDirection: 'column',
  },
  remoteGridTwoRow: {
    flexDirection: 'row',
  },
  remoteGridTwoCompact: {
    flexDirection: 'column',
  },
  remoteGridMultiWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignContent: 'stretch',
    justifyContent: 'center',
  },
  remoteSpotlightMain: {
    flex: 3,
    minHeight: 0,
  },
  remoteSpotlightStrip: {
    flex: 1,
    flexDirection: 'row',
    gap: theme.spacing.sm,
    minHeight: 0,
  },
  remoteSpotlightStripCompact: {
    maxHeight: 140,
  },
  remoteGridTile: {
    position: 'relative',
    borderRadius: theme.radii.lg,
    overflow: 'hidden',
    backgroundColor: darkColors.surface,
    borderWidth: 2,
    borderColor: darkColors.borderDark,
    ...(Platform.OS === 'web'
      ? ({ transition: 'border-color 220ms ease, box-shadow 220ms ease' } as any)
      : {}),
  },
  remoteGridTileSpeaking: {
    borderColor: darkColors.primary,
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: `0 0 0 1px ${darkColors.primary}, 0 0 18px ${darkColors.primaryBorder}`,
        } as any)
      : {}),
  },
  remoteTileFlexFull: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  remoteTileQuarter: {
    width: '48.8%',
    height: '48.5%',
  },
  remoteTileSixth: {
    width: '32%',
    height: '48.5%',
  },
  remoteTileAvatarFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.sm,
    backgroundColor: darkColors.surface,
    padding: theme.spacing.md,
  },
  remoteTileAvatarCircle: {
    width: 64,
    height: 64,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  remoteTileNameplate: {
    position: 'absolute',
    left: theme.spacing.sm,
    bottom: theme.spacing.sm,
    maxWidth: '88%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.full,
    backgroundColor: darkColors.overlay,
    borderWidth: theme.sizes.borderWidth,
    borderColor: darkColors.borderDark,
  },
  remoteTileNameText: {
    flexShrink: 1,
  },
});
