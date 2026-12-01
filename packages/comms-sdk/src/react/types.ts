import React from 'react';
import {
  ConversationDto,
  ConversationScope,
  DeliveryState,
  ICommsClient,
  MessageCategory,
  MessageDto,
  MessageVisibility,
  ParticipantDto,
  RequestStatus,
  TriageDisposition,
  CommsAttachmentReference
} from '../core/types';

export type { TriageDisposition };

export type ConnectionStatus =
  | 'disconnected'
  | 'acquiring_ticket'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'failed';

export interface ReactConnectionState {
  status: ConnectionStatus;
  reconnectAttempt: number;
  lastConnectedAt: Date | null;
  lastDisconnectedAt: Date | null;
  error: Error | null;
}

export interface CommsTicketResponse {
  ticket: string;        // Base64url signed ticket token
  expiresAtUtc: string;  // ISO 8601 string, e.g. "2026-10-26T16:15:00Z"
}

export interface ReconnectPolicyOptions {
  initialDelayMs?: number;    // default 1000ms
  maxDelayMs?: number;        // default 30000ms
  backoffMultiplier?: number; // default 1.5
  maxAttempts?: number;       // default 10
  jitterRangeMs?: number;     // default 500ms
}

export interface CommsClientOptions {
  autoConnect?: boolean; // default true
  reconnectPolicy?: ReconnectPolicyOptions;
  ticketRenewalMarginMs?: number; // default 45000ms (renew 45s before 5-min expiry)
  enableTypingIndicators?: boolean; // default true
  logLevel?: 'none' | 'error' | 'warn' | 'info' | 'debug';
}

export interface CommsProviderProps {
  baseUrl: string;
  getCommsTicket: () => Promise<CommsTicketResponse>;
  tenantId: string;
  facilityId: string;
  branchId?: string;
  staffId: string;
  staffDisplayName: string;
  options?: CommsClientOptions;
  client?: ICommsClient;
  children: React.ReactNode;
}

export interface CommsContextValue {
  client: ICommsClient;
  connectionState: ReactConnectionState;
  activeTicket: CommsTicketResponse | null;
  tenantId: string;
  facilityId: string;
  branchId?: string;
  staffId: string;
  staffDisplayName: string;
  baseUrl: string;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  reconnect: () => Promise<void>;
  refreshTicket: () => Promise<CommsTicketResponse>;
}

// 1. useComms
export interface UseCommsResult {
  isConnected: boolean;
  isConnecting: boolean;
  isReconnecting: boolean;
  status: ConnectionStatus;
  reconnectAttempt: number;
  lastConnectedAt: Date | null;
  activeTicket: CommsTicketResponse | null;
  error: Error | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  reconnect: () => Promise<void>;
  refreshTicket: () => Promise<CommsTicketResponse>;
  client: ICommsClient;
}

// 2. useConversations
export type ConversationScopeFilter =
  | 'All'
  | 'Unread'
  | 'Workspace'
  | 'Facility'
  | 'Branch'
  | 'Direct'
  | 'StaffContext'
  | 'PatientFacility'
  | 'Archived';

export interface ConversationsFilterOptions {
  category?: MessageCategory;
  status?: RequestStatus | RequestStatus[];
  assignedStaffId?: string | 'unassigned' | 'me';
  priority?: 'Routine' | 'Urgent' | 'Critical';
  searchTerm?: string;
  pageSize?: number;
  autoSubscribe?: boolean;
}

export interface ParticipantInputDto {
  participantType?: string;
  participantId: string;
  displayName?: string;
  role?: string;
}

export interface CreateConversationRequest {
  scope: ConversationScope;
  title?: string | null;
  contextType?: string;
  contextId?: string;
  category?: MessageCategory;
  department?: string;
  isLocalOnly?: boolean;
  participantIds?: string[];
  participantStaffIds?: string[];
  participants?: ParticipantInputDto[];
}

export interface UseConversationsResult {
  conversations: ConversationDto[];
  totalCount: number;
  unreadCount: number;
  unreadCountsByScope: Record<ConversationScope, number>;
  isLoading: boolean;
  isRefreshing: boolean;
  error: Error | null;
  page: number;
  hasMore: boolean;
  loadMore: () => Promise<void>;
  refresh: () => Promise<void>;
  setFilter: (newFilter: Partial<ConversationsFilterOptions>) => void;
  createConversation: (request: CreateConversationRequest) => Promise<ConversationDto>;
  markConversationRead: (conversationId: string, lastReadMessageId?: string) => Promise<void>;
  setConversationMuted: (conversationId: string, isMuted: boolean) => Promise<void>;
}

// 3. useConversation
export interface UseConversationOptions {
  fetchBatchSize?: number;
  markAsReadOnMount?: boolean;
  enableTypingIndicators?: boolean;
  typingDebounceMs?: number;
}

export interface TypingParticipant {
  participantId: string;
  displayName: string;
  startedAt: Date;
}

export interface UseConversationResult {
  conversation: ConversationDto | null;
  messages: MessageDto[];
  participants: ParticipantDto[];
  typingParticipants: TypingParticipant[];
  isLoading: boolean;
  isLoadingEarlier: boolean;
  hasEarlierMessages: boolean;
  error: Error | null;
  loadEarlierMessages: () => Promise<void>;
  sendTypingIndicator: (isTyping: boolean) => void;
  markAsRead: () => Promise<void>;
  acknowledgeMessage: (messageId: string) => Promise<boolean>;
  sendReaction: (messageId: string, reaction: string) => Promise<void>;
  confirmDelivery: (messageId: string) => Promise<void>;
  refresh: () => Promise<void>;
  addParticipant?: (participantId: string, displayName?: string, role?: string) => Promise<ParticipantDto>;
  removeParticipant?: (participantId: string) => Promise<void>;
  reloadConversation?: () => Promise<void>;
}

// 4. useSendMessage
export interface SendMessageInput {
  conversationId: string;
  contentText: string;
  visibility?: MessageVisibility;
  requiresAcknowledgement?: boolean;
  attachments?: CommsAttachmentReference[];
  clientMessageId?: string;
}

export interface PendingMessageRecord {
  clientMessageId: string;
  conversationId: string;
  contentText: string;
  visibility: MessageVisibility;
  requiresAcknowledgement: boolean;
  attachments: CommsAttachmentReference[];
  sentAt: Date;
  state: DeliveryState;
  error?: string;
}

export interface UseSendMessageResult {
  sendMessage: (input: SendMessageInput) => Promise<MessageDto>;
  resendMessage: (clientMessageIdOrMessageId: string) => Promise<MessageDto>;
  cancelPendingMessage: (clientMessageId: string) => void;
  isSending: boolean;
  pendingMessages: PendingMessageRecord[];
  lastSentMessage: MessageDto | null;
  error: Error | null;
}

// 5. useTriageQueue
export interface TriageQueueItem extends ConversationDto {
  slaTimeRemainingSeconds: number;
  isSlaBreached: boolean;
  patientFullName: string;
  patientAge: string;
  patientSex: string;
  patientContact: string;
}

export interface TriageDispositionInput {
  disposition: TriageDisposition;
  declineReasonCode?: string;
  assignedStaffId?: string;
  assignedStaffName?: string;
  priority?: 'Routine' | 'Urgent' | 'Emergency';
  internalNote?: string;
  publicResponseText?: string;
}

export interface UseTriageQueueOptions {
  pollIntervalMs?: number;
  urgencySort?: 'urgentFirst' | 'oldestFirst' | 'slaBreachFirst';
  filterCategory?: MessageCategory;
}

export interface UseTriageQueueResult {
  items: TriageQueueItem[];
  pendingCount: number;
  urgentCount: number;
  slaBreachedCount: number;
  isLoading: boolean;
  isSubmittingDisposition: boolean;
  error: Error | null;
  refresh: () => Promise<void>;
  claimRequest: (conversationId: string) => Promise<void>;
  recordDisposition: (
    conversationId: string,
    inputOrDisposition: TriageDispositionInput | TriageDisposition,
    notes?: string,
    details?: {
      declineReasonCode?: string;
      priority?: 'Routine' | 'Urgent' | 'Emergency';
      internalNote?: string;
      publicResponseText?: string;
      assignedStaffId?: string;
      assignedStaffName?: string;
    }
  ) => Promise<ConversationDto>;
  routeToStaff: (
    conversationId: string,
    staffId: string,
    staffName: string,
    priority: 'Routine' | 'Urgent',
    internalNote?: string
  ) => Promise<ConversationDto>;
  answerRequest: (
    conversationId: string,
    publicResponseText: string,
    internalNote?: string
  ) => Promise<ConversationDto>;
  requestVisit: (
    conversationId: string,
    appointmentReason: string,
    internalNote?: string
  ) => Promise<ConversationDto>;
  declineRequest: (
    conversationId: string,
    reasonCode: string,
    publicExplanation?: string,
    internalNote?: string
  ) => Promise<ConversationDto>;
}

// 6. useCallSession
export type CallSessionStatus =
  | 'idle'
  | 'in_waiting_room'
  | 'admitted'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'ended'
  | 'denied';

export type TeleconsultPaymentPolicy = 'Prepaid' | 'Postpaid' | 'Exempt';
export type TeleconsultPaymentStatus = 'Unpaid' | 'Paid' | 'Exempt' | 'Overridden';

export interface TeleconsultPaymentState {
  policy: TeleconsultPaymentPolicy;
  status: TeleconsultPaymentStatus;
  canAdmit: boolean;
  isYakapExempt: boolean;
  hasActiveYakapEnlistment?: boolean;
  isEmergencyOverride: boolean;
  overrideReason?: string;
}

export interface UseCallSessionCallbacks {
  /** Called when clinic staff updates the payment policy (Prepaid, Postpaid, Exempt) */
  onUpdatePaymentPolicy?: (policy: TeleconsultPaymentPolicy) => Promise<void>;
  /** Called when admitting the patient (optionally with plain-note clinical override) */
  onAdmitPatient?: (emergencyOverride?: EmergencyOverrideInput) => Promise<void>;
  /** Called when joining the teleconsultation media call room */
  onJoinCall?: () => Promise<{
    liveKitToken?: string;
    roomName?: string;
    wsUrl?: string;
    mediaAvailable?: boolean;
    isFallbackToken?: boolean;
    participantIdentity?: string;
  } | void>;
  /** Called when leaving or ending the teleconsultation call */
  onEndCall?: () => Promise<void>;
  /** Called when requesting recording consent from patient */
  onRequestRecordingConsent?: () => Promise<{
    recordingSessionId?: string;
    status?: CallConsentState['status'];
    initialSegmentIndex?: number;
  } | string | void>;
  /** Called when patient responds to recording consent request */
  onRespondRecordingConsent?: (approved: boolean, reason?: string) => Promise<void>;
  /** Called when clinician cancels/retracts a pending recording consent request before patient responds */
  onCancelRecordingConsent?: (reason?: string) => Promise<void>;
  /** Called when either clinician or patient revokes consent / stops recording */
  onRevokeRecordingConsent?: (reason?: string) => Promise<void>;
  /** Called when a 10s recording segment is sliced and ready for CMK AES-256-GCM upload */
  onSegmentUploaded?: (segment: { segmentIndex: number; durationMs: number; bytes: Uint8Array }) => Promise<void>;
  /** Called to finalize an active recording session after stopping or ending call */
  onFinalizeRecording?: (sessionId: string) => Promise<void>;
}

export interface CallConsentState {
  recordingSessionId: string | null;
  consentRequired: boolean;
  status: 'none' | 'requested' | 'approved' | 'declined' | 'revoked';
  requestedAt: Date | null;
  decidedAt: Date | null;
  rejectionReason?: string;
}

export interface CallParticipant {
  identity: string;
  name: string;
  role?: 'Clinician' | 'Patient' | 'Staff' | 'Guest';
  isDoctor: boolean;
  isCameraEnabled: boolean;
  isMicEnabled: boolean;
  isCameraActive?: boolean;
  isMicActive?: boolean;
  isSpeaking?: boolean;
  audioLevel?: number;
  isScreenSharing: boolean;
  isVideoMirrored?: boolean;
  isRecording?: boolean;
  recordingStartedAtUtc?: string | null;
  videoTrack?: unknown;
  audioTrack?: unknown;
  screenShareTrack?: unknown;
  status?: 'In call' | 'Waiting to join';
  joinedAt: Date;
  isLocal?: boolean;
}

export interface EmergencyOverrideInput {
  reasonCode: string;
  reasonNote: string;
}

export interface UseCallSessionOptions extends UseCallSessionCallbacks {
  participantIdentity?: string;
  participantName?: string;
  participantRole?: 'Clinician' | 'Patient' | 'Staff' | 'Guest';
  announcePresence?: boolean;
  isVideoMirrored?: boolean;
  remoteParticipantDisplayName?: string;
  clinicianDisplayName?: string;
  patientDisplayName?: string;
  isDoctor?: boolean;
  e2eeKey?: string;
  autoJoinWaitingRoom?: boolean;
  initialMicEnabled?: boolean;
  initialCameraEnabled?: boolean;
  initialPaymentState?: Partial<TeleconsultPaymentState>;
  mediaAdapter?: import('../core/media/IMediaRoomAdapter').IMediaRoomAdapter;
  appointmentId?: string;
  facilityId?: string;
  roomName?: string;
}

export interface UseCallSessionResult {
  callId: string | null;
  roomName: string | null;
  status: CallSessionStatus;
  isWaitingRoom: boolean;
  isAdmitted: boolean;
  isDoctor: boolean;
  paymentState: TeleconsultPaymentState;
  consentState: CallConsentState;
  isE2eeEnabled: boolean;
  mediaTracks: {
    isCameraEnabled: boolean;
    isMicEnabled: boolean;
    isScreenSharing: boolean;
    toggleCamera: () => Promise<void>;
    toggleMic: () => Promise<void>;
    toggleScreenShare: () => Promise<void>;
    switchCamera: () => Promise<void>;
    selectedCameraId: string | null;
    selectedMicId: string | null;
  };
  participants: CallParticipant[];
  recordingState: {
    isRecording: boolean;
    isRemoteRecording?: boolean;
    remoteRecordingStartedAtUtc?: string | null;
    recordingSessionId: string | null;
    consentStatus: 'none' | 'requested' | 'approved' | 'declined' | 'revoked';
    requestRecordingConsent: () => Promise<void>;
    respondToRecordingConsent: (approved: boolean, reason?: string) => Promise<void>;
    cancelRecordingConsent?: (reason?: string) => Promise<void>;
    revokeRecordingConsent: (reason?: string) => Promise<void>;
    recordingDurationSeconds?: number;
  };
  updatePaymentPolicy: (policy: TeleconsultPaymentPolicy) => Promise<void>;
  admitPatient: (emergencyOverride?: EmergencyOverrideInput) => Promise<void>;
  joinCall?: () => Promise<void>;
  leaveCall: () => Promise<void>;
  endCall: () => Promise<void>;
  mediaAdapter?: import('../core/media/IMediaRoomAdapter').IMediaRoomAdapter;
  error: Error | null;
}
