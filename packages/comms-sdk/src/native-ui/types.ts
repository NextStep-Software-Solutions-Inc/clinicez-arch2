import { ViewStyle } from 'react-native';
import type { lightColors, ShadowScale } from '@clinicez/design-tokens';

export type CommsThemeColors = Partial<Record<keyof typeof lightColors, string>>;
export type CommsThemeShadows = Partial<ShadowScale>;

export type ConversationScopeFilter =
  | 'All'
  | 'Unread'
  | 'PatientFacility'
  | 'StaffContext'
  | 'Facility'
  | 'Direct'
  | 'Archived';

export interface ChatDrawerItem {
  id: string;
  scope: 'Workspace' | 'Facility' | 'Branch' | 'Direct' | 'StaffContext' | 'PatientFacility';
  title: string;
  subtitle?: string;
  lastMessageSnippet?: string;
  lastMessageAtUtc?: string;
  unreadCount: number;
  urgentCount?: number;
  isEmergency?: boolean;
  isActive?: boolean;
  isArchived?: boolean;
  isMuted?: boolean;
  patientId?: string;
  patientNameMasked?: string;
  isOffHours?: boolean;
}

export interface ChatDrawerProps {
  items: ChatDrawerItem[];
  activeConversationId?: string;
  onSelectConversation: (id: string) => void;
  selectedScope: ConversationScopeFilter;
  onSelectScope: (scope: ConversationScopeFilter) => void;
  unreadFilterCount?: number;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  connectionState?: 'Connected' | 'Reconnecting' | 'Connecting' | 'Disconnected';
  loading?: boolean;
  error?: string | null;
  onNewConversation?: () => void;
  renderScopeIcon?: (scope: ChatDrawerItem['scope']) => React.ReactNode;
  renderEmptyState?: () => React.ReactNode;
  renderSearchIcon?: () => React.ReactNode;
  colors?: CommsThemeColors;
  shadows?: CommsThemeShadows;
  style?: ViewStyle;
}

export interface ThreadAttachment {
  attachmentId?: string;
  fileKey: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  previewUrl?: string;
  isClean: boolean;
}

export type AttachmentPreviewKind = 'image' | 'pdf' | 'other';

export interface AttachmentPreviewData {
  uri: string;
  mimeType: string;
  fileName: string;
  sizeBytes?: number;
  blob?: Blob;
  /** Optional cleanup function invoked when the preview closes or switches files. */
  revoke?: () => void;
}

export interface AttachmentPreviewModalProps {
  visible: boolean;
  attachment: ThreadAttachment | null;
  onClose: () => void;
  /** Async loader that fetches/decrypts the attachment and resolves to a previewable URI. */
  loadPreview?: (attachment: ThreadAttachment) => Promise<AttachmentPreviewData>;
  /** Optional controlled preview data (useful when caller manages preview state or in SSR/tests). */
  preview?: AttachmentPreviewData | null;
  /** Optional controlled loading state. */
  isLoading?: boolean;
  /** Optional controlled error message. */
  error?: string | null;
  /** Optional custom download/share handler (e.g. native expo-sharing or custom save). */
  onDownload?: (attachment: ThreadAttachment, preview: AttachmentPreviewData) => void | Promise<void>;
  /** Optional custom handler for opening in a new tab / external viewer. */
  onOpenInNewTab?: (attachment: ThreadAttachment, preview: AttachmentPreviewData) => void | Promise<void>;
  /** Optional native PDF renderer (e.g. react-native-pdf on iOS/Android). */
  renderNativePdf?: (uri: string, fileName: string) => React.ReactNode;
  colors?: CommsThemeColors;
  shadows?: CommsThemeShadows;
  testID?: string;
}

export interface ThreadMessage {
  id: string;
  clientMessageId?: string;
  seq: number;
  conversationId: string;
  senderType: 'Staff' | 'Patient' | 'System' | 'Guest';
  senderId?: string;
  senderDisplayName: string;
  senderRole?: string;
  contentText: string;
  visibility: 'Public' | 'Internal';
  state: 'Sending' | 'Waiting' | 'Received' | 'NotReceived';
  clientSentAtUtc: string;
  serverReceivedAtUtc?: string;
  requiresAcknowledgement?: boolean;
  isAcknowledged?: boolean;
  acknowledgedByName?: string;
  acknowledgedAtUtc?: string;
  attachments?: ThreadAttachment[];
  isResending?: boolean;
}

export interface MessageThreadProps {
  conversationId: string;
  conversationTitle: string;
  conversationScope: string;
  messages: ThreadMessage[];
  currentUserId: string;
  viewerType?: 'Staff' | 'Patient';
  onSendMessage: (text: string, isInternal: boolean, attachments?: ThreadAttachment[]) => Promise<void>;
  onResendMessage: (messageId: string) => Promise<void>;
  onAcknowledgeMessage?: (messageId: string) => Promise<void>;
  onOpenAttachment?: (attachment: ThreadAttachment, message: ThreadMessage) => void | Promise<void>;
  onPickAttachment?: () => Promise<ThreadAttachment | ThreadAttachment[] | null>;
  allowAttachmentRename?: boolean;
  renderRenameIcon?: () => React.ReactNode;
  privacyBlurEnabled: boolean;
  onTogglePrivacyBlur: () => void;
  renderPrivacyIcon?: (privacyBlurEnabled: boolean) => React.ReactNode;
  onClose?: () => void;
  renderCloseIcon?: () => React.ReactNode;
  showHeader?: boolean;
  renderEmptyState?: () => React.ReactNode;
  renderSendIcon?: () => React.ReactNode;
  canWriteInternalNotes?: boolean;
  isLoading?: boolean;
  error?: string | null;
  hasMoreHistory?: boolean;
  onLoadMoreHistory?: () => void;
  isArchived?: boolean;
  archivedBannerText?: string;
  isReadOnly?: boolean;
  readOnlyBanner?: React.ReactNode;
  noticeBannerText?: string;
  colors?: CommsThemeColors;
  shadows?: CommsThemeShadows;
  style?: ViewStyle;
}

export interface TriageQueueItem {
  conversationId: string;
  requestId: string;
  patientId: string;
  patientNameMasked: string;
  patientDobMasked?: string;
  patientAgeGender?: string;
  category: string;
  contentText: string;
  priority: 'Emergency' | 'Urgent' | 'Routine';
  status: 'Submitted' | 'WithTriage' | 'Routed';
  submittedAtUtc: string;
  triageDueAtUtc: string;
  isOffHours: boolean;
  slaBreached: boolean;
  isSlaBreached?: boolean;
  slaTimeRemainingSeconds?: number;
  isEmergencyConfirmed: boolean;
  assignedStaffId?: string;
  assignedStaffName?: string;
}

export interface TriageDispositionPayload {
  conversationId: string;
  disposition: 'Answered' | 'NeedsVisit' | 'Declined' | 'Routed';
  replyText?: string;
  declineReasonCode?: 'DUPLICATE' | 'OUT_OF_SCOPE' | 'EMERGENCY_REFERRED' | 'UNREACHABLE' | 'PATIENT_CANCELLED' | 'OTHER';
  declineNotes?: string;
  routedStaffId?: string;
  routedPriority?: 'Routine' | 'Urgent';
}

export interface TriageQueueViewProps {
  items: TriageQueueItem[];
  facilityName: string;
  onExecuteDisposition: (payload: TriageDispositionPayload) => Promise<void>;
  onRefresh: () => void;
  onSelectCard?: (conversationId: string) => void;
  isLoading?: boolean;
  error?: string | null;
  activeFilter?: 'All' | 'Emergency' | 'Urgent' | 'Routine';
  onFilterChange?: (filter: 'All' | 'Emergency' | 'Urgent' | 'Routine') => void;
  colors?: CommsThemeColors;
  shadows?: CommsThemeShadows;
  style?: ViewStyle;
}

export type CommsCallIconName =
  | 'mic'
  | 'micOff'
  | 'video'
  | 'videoOff'
  | 'cameraOff'
  | 'screenShare'
  | 'screenShareOff'
  | 'switchCamera'
  | 'chat'
  | 'recordDot'
  | 'phoneOff'
  | 'shieldCheck'
  | 'lock'
  | 'dock'
  | 'pip'
  | 'rotate'
  | 'share';

export interface CallWaitingRoomProps {
  callId: string;
  appointmentId?: string;
  userRole: 'Clinician' | 'Patient' | 'Staff';
  patientName: string;
  clinicianName: string;
  scheduledTime: string;
  paymentPolicy: 'Prepaid' | 'Postpaid' | 'Exempt';
  paymentStatus: 'Unpaid' | 'Paid' | 'Exempt' | 'Overridden';
  hasActiveYakapEnlistment?: boolean;
  isYakapExempt?: boolean;
  onChangePaymentPolicy?: (policy: 'Prepaid' | 'Postpaid' | 'Exempt') => Promise<void>;
  onStaffPaymentOverride?: (reasonNote: string) => Promise<void>;
  onEmergencyPaymentOverride?: (reason: string) => Promise<void>;
  isReadyToAdmit: boolean;
  recordingConsentStatus: 'Pending' | 'Approved' | 'Rejected' | 'Disabled';
  onAdmitPatient?: () => Promise<void>;
  onSubmitConsent?: (approved: boolean, reason?: string) => Promise<void>;
  onEnterCall: () => void;
  onCancelCall: () => void;
  isCameraEnabled?: boolean;
  isMicEnabled?: boolean;
  onToggleCamera?: () => void | Promise<void>;
  onToggleMic?: () => void | Promise<void>;
  micLevel?: number;
  /** Optional 4-band real-time vocal energy levels (0–100) for responsive equalizer bars. */
  micBands?: readonly number[];
  /** Optional host-provided canonical segmented slider for Facility Payment Policy. */
  renderPaymentPolicyControl?: (params: {
    value: 'Prepaid' | 'Postpaid' | 'Exempt';
    disabled: boolean;
    onChange: (policy: 'Prepaid' | 'Postpaid' | 'Exempt') => void;
  }) => React.ReactNode;
  /** Optional host-provided canonical footer actions (Cancel / Leave + Admit / Retry). */
  renderFooterActions?: (params: {
    isCompact: boolean;
    isDoctor: boolean;
    isAdmitBlocked: boolean;
    isAdmitting: boolean;
    isReadyToAdmit: boolean;
    videoServerUnavailable: boolean;
    videoServerBannerMessage?: string;
    isRetryingVideoServer: boolean;
    onCancel: () => void;
    onAdmit: () => void;
    onEnterCall: () => void;
    onRetryVideoServer: () => void;
  }) => React.ReactNode;
  /** Optional host-provided canonical button for Staff Admission Override. */
  renderOverrideAction?: (params: { onPress: () => void }) => React.ReactNode;
  renderVideoPreview?: () => React.ReactNode;
  renderIcon?: (name: CommsCallIconName, props?: { color?: string; size?: number }) => React.ReactNode;
  renderMirrorIcon?: (props?: { color?: string; size?: number }) => React.ReactNode;
  hideHeader?: boolean;
  mediaModeLabel?: string;
  isLoading?: boolean;
  error?: string | null;
  style?: ViewStyle;
  videoOrientation?: 'portrait' | 'landscape';
  onToggleOrientation?: () => void;
  isVideoMirrored?: boolean;
  onToggleMirror?: () => void;
  patientLink?: string;
  onSharePatientLink?: () => void | Promise<void>;
  videoServerUnavailable?: boolean;
  videoServerBannerMessage?: string;
  onRetryVideoServer?: () => void | Promise<void>;
  recordingToggleHint?: string;
  patientPin?: string;
  onCopyPatientPin?: () => void | Promise<void>;
  colors?: CommsThemeColors;
  shadows?: CommsThemeShadows;
}

export interface CallStageParticipant {
  identity: string;
  name: string;
  role?: 'Clinician' | 'Patient' | 'Staff' | 'Guest';
  isCameraActive?: boolean;
  isMicActive?: boolean;
  isSpeaking?: boolean;
  isScreenSharing?: boolean;
  isVideoMirrored?: boolean;
  isRecording?: boolean;
  recordingStartedAtUtc?: string | null;
  isLocal?: boolean;
  status?: 'In call' | 'Waiting to join';
}

export interface CallStageProps {
  callId: string;
  roomName: string;
  userRole?: 'Clinician' | 'Patient' | 'Staff' | 'Guest';
  participantName: string;
  selfName?: string;
  isMicEnabled: boolean;
  isCameraEnabled: boolean;
  isScreenSharing?: boolean;
  isLocalSpeaking?: boolean;
  onToggleMic: () => void | Promise<void>;
  onToggleCamera: () => void | Promise<void>;
  onToggleScreenShare?: () => void | Promise<void>;
  isScreenShareSupported?: boolean;
  onSwitchCamera?: () => void | Promise<void>;
  isSwitchCameraSupported?: boolean;
  isRecording?: boolean;
  recordingDurationSeconds?: number;
  onStartRecording?: () => void | Promise<void>;
  canStartRecording?: boolean;
  recordingConsentStatus?: 'none' | 'requested' | 'approved' | 'declined' | 'revoked';
  onApproveConsentPreview?: () => void | Promise<void>;
  onCancelRecordingRequest?: () => void | Promise<void>;
  onStopRecording?: () => void | Promise<void>;
  canStopRecording?: boolean;
  isChatOpen?: boolean;
  unreadChatCount?: number;
  onToggleChat?: () => void;
  renderChatDrawer?: () => React.ReactNode;
  renderParticipantsDrawer?: () => React.ReactNode;
  renderWorkstationAction?: () => React.ReactNode;
  renderCustomVideoSurface?: (trackType: 'remote' | 'local') => React.ReactNode;
  renderIcon?: (name: CommsCallIconName, props?: { color?: string; size?: number }) => React.ReactNode;
  renderParticipantsIcon?: (props?: { color?: string; size?: number }) => React.ReactNode;
  renderMirrorIcon?: (props?: { color?: string; size?: number }) => React.ReactNode;
  isParticipantsOpen?: boolean;
  onToggleParticipants?: () => void;
  patientPin?: string;
  onCopyPatientPin?: () => void | Promise<void>;
  soloWarningThresholdMs?: number;
  soloAutoLeaveGraceMs?: number;
  onSoloLeave?: () => void | Promise<void>;
  participants?: CallStageParticipant[];
  hasRemoteParticipant?: boolean;
  hideHeader?: boolean;
  /** Controlled elapsed call duration in seconds; when omitted, CallStage runs an internal 1s call timer. */
  callDurationSeconds?: number;
  /** Show the live call duration timer pill on the stage (defaults to true). */
  showCallDuration?: boolean;
  remoteStatusLabel?: string;
  onEndCall: () => void | Promise<void>;
  isE2eeActive?: boolean;
  networkQuality?: 'excellent' | 'good' | 'poor' | 'reconnecting';
  isLoading?: boolean;
  error?: string | null;
  style?: ViewStyle;
  videoOrientation?: 'portrait' | 'landscape';
  onToggleOrientation?: () => void;
  isVideoMirrored?: boolean;
  onToggleMirror?: () => void;
  patientLink?: string;
  onSharePatientLink?: () => void | Promise<void>;
  onDockCall?: () => void | Promise<void>;
  onTogglePip?: () => void | Promise<void>;
  isPipSupported?: boolean;
  isPipActive?: boolean;
  onMessagePatient?: () => void | Promise<void>;
  isRecordDisabled?: boolean;
  recordButtonTooltip?: string;
  /** When true, groups secondary layout/video controls (Orientation, Mirror, PiP, Dock, Switch Camera) inside the More menu on all screen sizes to keep the main toolbar uncluttered. */
  groupSecondaryControls?: boolean;
  colors?: CommsThemeColors;
  shadows?: CommsThemeShadows;
}
