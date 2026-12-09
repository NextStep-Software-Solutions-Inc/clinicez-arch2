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
  renderAvatar?: (item: ChatDrawerItem) => React.ReactNode;
  renderScopeIcon?: (scope: ChatDrawerItem['scope']) => React.ReactNode;
  renderEmptyState?: () => React.ReactNode;
  renderErrorState?: (params: { error: string }) => React.ReactNode;
  renderSearchIcon?: () => React.ReactNode;
  renderSearchBar?: (params: {
    value: string;
    onChangeText: (query: string) => void;
    placeholder: string;
  }) => React.ReactNode;
  renderNewButton?: (params: { onPress: () => void }) => React.ReactNode;
  renderScopeFilters?: (params: {
    scopes: readonly ConversationScopeFilter[];
    selectedScope: ConversationScopeFilter;
    onSelectScope: (scope: ConversationScopeFilter) => void;
    unreadCount: number;
  }) => React.ReactNode;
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

export type AttachmentPreviewKind = 'image' | 'pdf' | 'audio' | 'other';

export interface AttachmentPreviewData {
  uri: string;
  mimeType: string;
  fileName: string;
  sizeBytes?: number;
  blob?: Blob;
  /** Optional short-lived signed HTTP(S) inline view URL for reliable Open-in-New-Tab across webviews. */
  externalViewUrl?: string;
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
  /** Optional native zoomable image renderer (e.g. GestureHandler + Reanimated ZoomableImage). */
  renderNativeImage?: (uri: string, fileName: string) => React.ReactNode;
  /** Optional custom icon renderer for header Download action. */
  renderDownloadIcon?: () => React.ReactNode;
  /** Optional custom icon renderer for header Open in New Tab action. */
  renderOpenInNewTabIcon?: () => React.ReactNode;
  /** Optional host-provided canonical modal container wrapper. */
  renderContainer?: (params: {
    visible: boolean;
    onClose: () => void;
    title: string;
    subtitle: string;
    canDownload: boolean;
    canOpenInNewTab: boolean;
    openInNewTabHref?: string;
    onDownload: () => void;
    onOpenInNewTab: () => void;
    onPrepareOpenInNewTab?: () => void;
    children: React.ReactNode;
  }) => React.ReactNode;
  /** Optional presentation mode override (`auto` adapts via viewport width). */
  presentation?: 'auto' | 'sheet' | 'dialog';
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
  senderAvatarUrl?: string | null;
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
  onDownloadAttachment?: (attachment: ThreadAttachment, message: ThreadMessage) => void | Promise<void>;
  loadAttachmentPreview?: (attachment: ThreadAttachment) => Promise<AttachmentPreviewData>;
  loadAttachmentThumbnail?: (attachment: ThreadAttachment) => Promise<AttachmentPreviewData>;
  onPickAttachment?: () => Promise<ThreadAttachment | ThreadAttachment[] | null>;
  onPasteFiles?: (files: File[]) => Promise<ThreadAttachment | ThreadAttachment[] | null>;
  maxAttachments?: number;
  onAttachmentLimitReached?: (maxAttachments: number) => void;
  enableEmojiPicker?: boolean;
  renderEmojiIcon?: (isOpen: boolean) => React.ReactNode;
  onRemovePendingAttachment?: (attachment: ThreadAttachment) => Promise<void> | void;
  isRecordingVoice?: boolean;
  isUploadingVoice?: boolean;
  recordingDurationSec?: number;
  recordingWaveform?: number[];
  onStartVoiceRecording?: () => void | Promise<void>;
  onStopVoiceRecording?: () => Promise<ThreadAttachment | null>;
  onCancelVoiceRecording?: () => void;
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
  renderInternalToggle?: (params: {
    isInternal: boolean;
    onToggle: () => void;
  }) => React.ReactNode;
  renderAttachButton?: (params: {
    onPress: () => void;
    disabled: boolean;
    loading: boolean;
  }) => React.ReactNode;
  renderVoiceButton?: (params: {
    onPress: () => void;
    disabled: boolean;
  }) => React.ReactNode;
  renderRecordingControls?: (params: {
    durationSec: number;
    waveform: number[];
    isUploading: boolean;
    onCancel: () => void;
    onStop: () => void;
  }) => React.ReactNode;
  renderSendButton?: (params: {
    onPress: () => void;
    disabled: boolean;
  }) => React.ReactNode;
  /** Layout mode for the message composer bar (`floating` overlays scroll content; `docked` fixes flush at bottom). */
  composerVariant?: 'floating' | 'docked';
  /** Bottom safe-area padding applied when `composerVariant` is `docked`. */
  composerBottomInset?: number;
  /** Optional quick-action strip rendered directly above the floating composer box. */
  composerTopSlot?: React.ReactNode;
  /** Optional avatar renderer shown beside incoming messages in the thread. */
  renderSenderAvatar?: (message: ThreadMessage) => React.ReactNode;
  canWriteInternalNotes?: boolean;
  isLoading?: boolean;
  error?: string | null;
  hasMoreHistory?: boolean;
  isLoadingMoreHistory?: boolean;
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
  renderFilterBar?: (params: {
    filters: readonly ('All' | 'Emergency' | 'Urgent' | 'Routine')[];
    activeFilter: 'All' | 'Emergency' | 'Urgent' | 'Routine';
    onFilterChange: (filter: 'All' | 'Emergency' | 'Urgent' | 'Routine') => void;
    counts: Record<'All' | 'Emergency' | 'Urgent' | 'Routine', number>;
  }) => React.ReactNode;
  renderEmptyState?: (params: {
    facilityName: string;
    onRefresh: () => void;
  }) => React.ReactNode;
  renderErrorState?: (params: {
    error: string;
    onRefresh: () => void;
  }) => React.ReactNode;
  renderCardActions?: (params: {
    item: TriageQueueItem;
    onAnswer: () => void;
    onNeedsVisit: () => void;
    onRoute: () => void;
    onDecline: () => void;
  }) => React.ReactNode;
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
  paymentPolicy: 'Prepaid' | 'Postpaid';
  paymentStatus: 'Unpaid' | 'Paid' | 'Overridden';
  onChangePaymentPolicy?: (policy: 'Prepaid' | 'Postpaid') => Promise<void>;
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
    value: 'Prepaid' | 'Postpaid';
    disabled: boolean;
    onChange: (policy: 'Prepaid' | 'Postpaid') => void;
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
  renderVideoPreview?: () => React.ReactNode;
  renderIcon?: (name: CommsCallIconName, props?: { color?: string; size?: number }) => React.ReactNode;
  renderOrientationIcon?: (props?: {
    color?: string;
    size?: number;
    orientation?: 'portrait' | 'landscape';
  }) => React.ReactNode;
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
  renderOrientationIcon?: (props?: {
    color?: string;
    size?: number;
    orientation?: 'portrait' | 'landscape';
  }) => React.ReactNode;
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
  /** Optional safe-area insets (e.g. from useSafeAreaInsets) to keep overlays and controls clear of native system bars. */
  safeAreaInsets?: {
    top?: number;
    bottom?: number;
    left?: number;
    right?: number;
  };
  colors?: CommsThemeColors;
  shadows?: CommsThemeShadows;
}
