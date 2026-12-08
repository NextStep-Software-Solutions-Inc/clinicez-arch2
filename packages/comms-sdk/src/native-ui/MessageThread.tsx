import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from 'react';
import * as ReactNative from 'react-native';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import {
  createShadows,
  fontSizeScale,
  isLiveWebDom,
  lightColors,
  radiusScale,
  sizes,
  spaceScale
} from '@clinicez/design-tokens';
import {
  AttachmentPreviewData,
  MessageThreadProps,
  ThreadAttachment,
  ThreadMessage
} from './types';
import {
  buildRenamedAttachmentFileName,
  MAX_ATTACHMENT_FILENAME_LENGTH,
  splitAttachmentFileName
} from '../core/attachmentFileName';
import { MAX_ATTACHMENTS_PER_MESSAGE } from '../core/attachments/AttachmentHelper';
import {
  COMPOSER_EMOJIS,
  EMOJI_CATEGORIES,
  type EmojiCategoryId,
} from '../core/emojiPalette';
import { OverlayTooltip } from './OverlayTooltip';

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)(\?.*)?$/i;
const AUDIO_EXT_RE = /\.(webm|ogg|oga|opus|wav|m4a|mp3)(\?.*)?$/i;
const PDF_EXT_RE = /\.pdf(\?.*)?$/i;
const SHEET_EXT_RE = /\.(xlsx?|csv|ods)(\?.*)?$/i;
const DOC_EXT_RE = /\.(docx?|rtf|txt|odt)(\?.*)?$/i;
const ARCHIVE_EXT_RE = /\.(zip|rar|7z|tar|gz)(\?.*)?$/i;
const MESSAGE_URL_RE = /(?:https?:\/\/|www\.)[^\s<>]+/gi;
const SAFE_HTTP_URL_RE = /^https?:\/\/[^\s<>]+$/i;
const TRAILING_PUNCT_RE = /[.,!?;:'"\]}>]+$/;

export type MessageTextSegment =
  | { type: 'text'; text: string }
  | { type: 'link'; text: string; href: string };

/**
 * Safely parses message text into plain-text and clickable HTTP(S) URL segments.
 * Only explicit http://, https://, and www. URLs are linkified; dangerous schemes
 * (javascript:, data:, file:, vbscript:) remain inert plain text.
 */
export function parseMessageTextSegments(text: string): MessageTextSegment[] {
  if (!text) return [{ type: 'text', text: '' }];
  const segments: MessageTextSegment[] = [];
  let lastIndex = 0;
  MESSAGE_URL_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = MESSAGE_URL_RE.exec(text)) !== null) {
    const rawMatch = match[0];
    const startIdx = match.index;

    // Require non-word boundary before the URL so mid-word strings like "foohttps://..." are ignored
    if (startIdx > 0 && /[a-z0-9_@]/i.test(text[startIdx - 1])) {
      continue;
    }

    // Trim trailing sentence punctuation while preserving balanced parentheses in URLs
    let urlText = rawMatch;
    while (urlText.length > 0) {
      if (TRAILING_PUNCT_RE.test(urlText)) {
        urlText = urlText.slice(0, -1);
        continue;
      }
      if (urlText.endsWith(')')) {
        const openCount = (urlText.match(/\(/g) || []).length;
        const closeCount = (urlText.match(/\)/g) || []).length;
        if (closeCount > openCount) {
          urlText = urlText.slice(0, -1);
          continue;
        }
      }
      break;
    }

    const candidateHref = /^https?:\/\//i.test(urlText) ? urlText : `https://${urlText}`;
    // Ensure a valid host exists after scheme (domain with dot, or explicit host:port for http(s)://)
    const hostPart = candidateHref.replace(/^https?:\/\//i, '').split(/[/?#]/)[0];
    const hasExplicitScheme = /^https?:\/\//i.test(urlText);
    const hasValidDomainOrPort =
      hostPart.includes('.') || (hasExplicitScheme && /^[a-z0-9-]+:\d{1,5}$/i.test(hostPart));
    const isValidHost = Boolean(
      hostPart && hasValidDomainOrPort && SAFE_HTTP_URL_RE.test(candidateHref)
    );
    if (!isValidHost) {
      continue;
    }

    if (startIdx > lastIndex) {
      segments.push({ type: 'text', text: text.slice(lastIndex, startIdx) });
    }
    segments.push({ type: 'link', text: urlText, href: candidateHref });
    lastIndex = startIdx + urlText.length;
    MESSAGE_URL_RE.lastIndex = lastIndex;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', text: text.slice(lastIndex) });
  }
  return segments.length > 0 ? segments : [{ type: 'text', text }];
}

function openSafeMessageUrl(href: string): void {
  if (!SAFE_HTTP_URL_RE.test(href)) return;
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(href, '_blank', 'noopener,noreferrer');
    return;
  }
  void import('react-native')
    .then((rn: any) => {
      if (rn?.Linking && typeof rn.Linking.openURL === 'function') {
        return rn.Linking.openURL(href);
      }
      return undefined;
    })
    .catch(() => {
      // Ignore native link opener errors cleanly
    });
}

function isImageAttachment(att: ThreadAttachment): boolean {
  const mime = (att.contentType || '').trim().toLowerCase();
  return mime.startsWith('image/') || IMAGE_EXT_RE.test((att.fileName || '').trim());
}

function isAudioAttachment(att: ThreadAttachment): boolean {
  const mime = (att.contentType || '').trim().toLowerCase();
  return mime.startsWith('audio/') || AUDIO_EXT_RE.test((att.fileName || '').trim());
}

type DocumentMimeKind = 'pdf' | 'spreadsheet' | 'word' | 'archive' | 'file';

function getDocumentMimeKind(att: ThreadAttachment): DocumentMimeKind {
  const mime = (att.contentType || '').trim().toLowerCase();
  const name = (att.fileName || '').trim();
  if (mime === 'application/pdf' || mime.includes('pdf') || PDF_EXT_RE.test(name)) {
    return 'pdf';
  }
  if (
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv' ||
    SHEET_EXT_RE.test(name)
  ) {
    return 'spreadsheet';
  }
  if (
    mime.includes('word') ||
    mime.includes('document') ||
    mime === 'text/plain' ||
    DOC_EXT_RE.test(name)
  ) {
    return 'word';
  }
  if (mime.includes('zip') || mime.includes('compressed') || ARCHIVE_EXT_RE.test(name)) {
    return 'archive';
  }
  return 'file';
}

function getDocumentMimeBadgeLabel(kind: DocumentMimeKind): string {
  switch (kind) {
    case 'pdf':
      return 'PDF';
    case 'spreadsheet':
      return 'XLS';
    case 'word':
      return 'DOC';
    case 'archive':
      return 'ZIP';
    default:
      return 'FILE';
  }
}

function buildDeterministicWaveform(seed: string, barCount: number = 24): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < barCount; i += 1) {
    hash ^= i * 2654435761;
    hash = Math.imul(hash, 16777619);
    const norm = ((hash >>> 0) % 1000) / 1000;
    // Gentle speech envelope tapering slightly at edges
    const pos = i / Math.max(1, barCount - 1);
    const envelope = 0.55 + 0.45 * Math.sin(pos * Math.PI);
    const height = Math.max(0.22, Math.min(1, (0.28 + norm * 0.72) * envelope));
    bars.push(Number(height.toFixed(2)));
  }
  return bars;
}

function formatDurationLabel(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function extractVoiceDurationSeconds(fileName?: string | null): number | null {
  if (!fileName) return null;
  // Supports raw "Voice Message (0:04).webm" and backend-sanitized "Voice_Message__0_04_.webm"
  const rawMatch = fileName.match(/\((\d+):(\d{2})\)/);
  if (rawMatch) {
    const total = Number(rawMatch[1]) * 60 + Number(rawMatch[2]);
    return Number.isFinite(total) && total > 0 ? total : null;
  }
  const sanitizedMatch = fileName.match(/__(\d+)_(\d{2})_/);
  if (sanitizedMatch) {
    const total = Number(sanitizedMatch[1]) * 60 + Number(sanitizedMatch[2]);
    return Number.isFinite(total) && total > 0 ? total : null;
  }
  return null;
}

function extractVoiceDurationFromName(fileName?: string | null): string | null {
  const secs = extractVoiceDurationSeconds(fileName);
  return secs !== null ? formatDurationLabel(secs) : null;
}

async function decodeVoiceAudioMetadata(
  loaded: AttachmentPreviewData,
  barCount = 24
): Promise<{ durationSec: number | null; waveform: number[] | null }> {
  try {
    if (typeof window === 'undefined') return { durationSec: null, waveform: null };
    const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (typeof AudioCtx !== 'function') return { durationSec: null, waveform: null };

    let arrayBuffer: ArrayBuffer | null = null;
    if (loaded.blob && typeof loaded.blob.arrayBuffer === 'function') {
      arrayBuffer = await loaded.blob.arrayBuffer();
    } else if (loaded.uri && typeof fetch === 'function') {
      const resp = await fetch(loaded.uri);
      if (resp.ok) {
        arrayBuffer = await resp.arrayBuffer();
      }
    }
    if (!arrayBuffer || arrayBuffer.byteLength === 0) {
      return { durationSec: null, waveform: null };
    }

    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
      const durationSec =
        decoded && Number.isFinite(decoded.duration) && decoded.duration > 0
          ? decoded.duration
          : null;

      let waveform: number[] | null = null;
      if (decoded && decoded.numberOfChannels > 0 && decoded.length > 0) {
        const channel = decoded.getChannelData(0);
        const step = Math.max(1, Math.floor(channel.length / barCount));
        const rawPeaks: number[] = [];
        let maxPeak = 0;
        for (let b = 0; b < barCount; b += 1) {
          const start = b * step;
          const end = b === barCount - 1 ? channel.length : Math.min(channel.length, start + step);
          let sumSq = 0;
          let count = 0;
          // Stride through samples for fast RMS envelope extraction
          const stride = Math.max(1, Math.floor((end - start) / 128));
          for (let i = start; i < end; i += stride) {
            const sample = channel[i];
            sumSq += sample * sample;
            count += 1;
          }
          const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
          rawPeaks.push(rms);
          if (rms > maxPeak) maxPeak = rms;
        }
        const scale = maxPeak > 0.005 ? maxPeak : 1;
        waveform = rawPeaks.map((p) => {
          const norm = Math.max(0.18, Math.min(1, 0.18 + (p / scale) * 0.82));
          return Number(norm.toFixed(2));
        });
      }

      return { durationSec, waveform };
    } finally {
      try {
        await ctx.close?.();
      } catch {
        // ignore
      }
    }
  } catch {
    return { durationSec: null, waveform: null };
  }
}

function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface ParsedShiftHandoffSummary {
  generated?: string;
  conversation?: string;
  category?: string;
  careTeamMembers: string[];
  pendingOrders: string[];
  instructions?: string;
}

function parseShiftHandoffSummary(text?: string | null): ParsedShiftHandoffSummary | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!/^Shift Handoff Summary\b/i.test(trimmed)) return null;

  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) return null;

  const result: ParsedShiftHandoffSummary = {
    careTeamMembers: [],
    pendingOrders: [],
  };

  let currentSection: 'orders' | 'instructions' | null = null;
  const instructionLines: string[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^Generated:/i.test(line)) {
      result.generated = line.replace(/^Generated:\s*/i, '').trim();
      currentSection = null;
    } else if (/^Conversation:/i.test(line)) {
      result.conversation = line.replace(/^Conversation:\s*/i, '').trim();
      currentSection = null;
    } else if (/^Category:/i.test(line)) {
      result.category = line.replace(/^Category:\s*/i, '').trim();
      currentSection = null;
    } else if (/^Care Team Members:/i.test(line)) {
      const rawMembers = line.replace(/^Care Team Members:\s*/i, '').trim();
      result.careTeamMembers = rawMembers
        ? rawMembers.split(/,\s*/).map((m) => m.trim()).filter(Boolean)
        : [];
      currentSection = null;
    } else if (/^Pending Clinical Orders:/i.test(line)) {
      const rawOrders = line.replace(/^Pending Clinical Orders:\s*/i, '').trim();
      if (rawOrders && rawOrders.toLowerCase() !== 'none') {
        result.pendingOrders.push(rawOrders.replace(/^[-•]\s*/, ''));
      }
      currentSection = 'orders';
    } else if (/^Instructions:/i.test(line)) {
      const rawInst = line.replace(/^Instructions:\s*/i, '').trim();
      if (rawInst) instructionLines.push(rawInst);
      currentSection = 'instructions';
    } else if (currentSection === 'orders') {
      const cleaned = line.replace(/^[-•]\s*/, '').trim();
      if (cleaned && cleaned.toLowerCase() !== 'none') {
        result.pendingOrders.push(cleaned);
      }
    } else if (currentSection === 'instructions') {
      instructionLines.push(line);
    }
  }

  if (instructionLines.length > 0) {
    result.instructions = instructionLines.join('\n');
  }

  const hasStructuredField = Boolean(
    result.generated ||
      result.conversation ||
      result.category ||
      result.careTeamMembers.length > 0 ||
      result.pendingOrders.length > 0 ||
      result.instructions
  );
  return hasStructuredField ? result : null;
}

function isMessageFromCurrentUser(
  msg: ThreadMessage | undefined,
  viewerType: 'Staff' | 'Patient',
  currentUserId: string
): boolean {
  if (!msg) return false;
  return viewerType === 'Patient'
    ? msg.senderType === 'Patient' ||
      (msg.senderType as string) === 'Guardian' ||
      (Boolean(msg.senderId) &&
        msg.senderId === currentUserId &&
        msg.senderType !== 'Staff' &&
        msg.senderType !== 'System')
    : msg.senderType === 'Staff' && msg.senderId === currentUserId;
}

export const MessageThread: React.FC<MessageThreadProps> = ({
  conversationId,
  conversationTitle,
  conversationScope,
  messages,
  currentUserId,
  viewerType = 'Staff',
  onSendMessage,
  onResendMessage,
  onAcknowledgeMessage,
  onOpenAttachment,
  onDownloadAttachment,
  loadAttachmentPreview,
  loadAttachmentThumbnail,
  onPickAttachment,
  onPasteFiles,
  maxAttachments = MAX_ATTACHMENTS_PER_MESSAGE,
  onAttachmentLimitReached,
  enableEmojiPicker = true,
  renderEmojiIcon,
  onRemovePendingAttachment,
  isRecordingVoice = false,
  isUploadingVoice = false,
  recordingDurationSec = 0,
  recordingWaveform,
  onStartVoiceRecording,
  onStopVoiceRecording,
  onCancelVoiceRecording,
  allowAttachmentRename = false,
  renderRenameIcon,
  privacyBlurEnabled,
  onTogglePrivacyBlur,
  renderPrivacyIcon,
  onClose,
  renderCloseIcon,
  showHeader = true,
  renderEmptyState,
  renderSendIcon,
  renderInternalToggle,
  renderAttachButton,
  renderVoiceButton,
  renderRecordingControls,
  renderSendButton,
  composerVariant = 'floating',
  composerBottomInset = 0,
  composerTopSlot,
  renderSenderAvatar,
  canWriteInternalNotes = false,
  isLoading = false,
  error = null,
  hasMoreHistory = false,
  isLoadingMoreHistory = false,
  onLoadMoreHistory,
  isArchived = false,
  archivedBannerText,
  isReadOnly = false,
  readOnlyBanner,
  noticeBannerText,
  colors,
  shadows: shadowsProp,
  style
}) => {
  const colorsKey = colors
    ? `${colors.primary ?? ''}|${colors.primaryLight ?? ''}|${colors.primarySubtle ?? ''}|${colors.primaryBorder ?? ''}|${colors.primaryDark ?? ''}|${colors.primaryText ?? ''}|${colors.background ?? ''}|${colors.surface ?? ''}|${colors.surfaceSubtle ?? ''}|${colors.border ?? ''}|${colors.text ?? ''}|${colors.textSecondary ?? ''}|${colors.textMuted ?? ''}`
    : '';
  const c = useMemo<ResolvedCommsColors>(() => ({ ...lightColors, ...colors }), [colors, colorsKey]);
  const brandLabelColor = colors?.primaryText ?? c.primaryDark;
  const s = useMemo(
    () => ({ ...createShadows(c, isLiveWebDom), ...(shadowsProp ?? {}) }),
    [c, shadowsProp]
  );
  const styles = useMemo(() => createStyles(c, s, brandLabelColor), [c, s, brandLabelColor]);
  const isDockedComposer = composerVariant === 'docked';
  const RNImage = (ReactNative as { Image?: React.ComponentType<any> }).Image;

  const [inputText, setInputText] = useState('');
  const [inputHeight, setInputHeight] = useState(38);
  const inputRef = useRef<any>(null);
  const MIN_INPUT_HEIGHT = 38;
  const MAX_INPUT_HEIGHT = 160;
  const [isInternal, setIsInternal] = useState(false);

  // Dynamically grow & shrink message input height on web based on live scrollHeight
  useEffect(() => {
    if (!inputText) {
      setInputHeight(MIN_INPUT_HEIGHT);
      if (isLiveWebDom && inputRef.current && inputRef.current.style) {
        inputRef.current.style.height = `${MIN_INPUT_HEIGHT}px`;
      }
      return;
    }
    if (isLiveWebDom && inputRef.current && typeof inputRef.current.scrollHeight === 'number') {
      const el = inputRef.current;
      const prevMinHeight = el.style.minHeight;
      el.style.minHeight = '0px';
      el.style.height = '0px';
      const next = Math.max(MIN_INPUT_HEIGHT, Math.min(MAX_INPUT_HEIGHT, el.scrollHeight));
      el.style.minHeight = prevMinHeight;
      el.style.height = `${next}px`;
      setInputHeight(next);
    }
  }, [inputText]);
  const [pendingAttachments, setPendingAttachments] = useState<ThreadAttachment[]>([]);
  const pendingAttachmentsRef = useRef<ThreadAttachment[]>([]);
  pendingAttachmentsRef.current = pendingAttachments;
  const onRemovePendingAttachmentRef = useRef(onRemovePendingAttachment);
  onRemovePendingAttachmentRef.current = onRemovePendingAttachment;

  useEffect(() => {
    return () => {
      const abandoned = pendingAttachmentsRef.current;
      const removeCallback = onRemovePendingAttachmentRef.current;
      if (!removeCallback || abandoned.length === 0) return;
      for (const att of abandoned) {
        void Promise.resolve(removeCallback(att)).catch(() => {});
      }
    };
  }, []);
  const [editingAttachmentKey, setEditingAttachmentKey] = useState<string | null>(null);
  const [editingAttachmentDraft, setEditingAttachmentDraft] = useState('');
  const [isPickingAttachment, setIsPickingAttachment] = useState(false);
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);
  const [activeEmojiCategory, setActiveEmojiCategory] = useState<EmojiCategoryId>('smileys');
  const inputSelectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const inputTextRef = useRef('');
  inputTextRef.current = inputText;
  const [peekingMessageId, setPeekingMessageId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [onDemandPreviews, setOnDemandPreviews] = useState<Record<string, AttachmentPreviewData>>({});
  const [loadingPreviewKeys, setLoadingPreviewKeys] = useState<Record<string, boolean>>({});
  const [playingAudioKey, setPlayingAudioKey] = useState<string | null>(null);
  const [audioProgressByKey, setAudioProgressByKey] = useState<Record<string, number>>({});
  const [audioDurationByKey, setAudioDurationByKey] = useState<Record<string, number>>({});
  const [audioCurrentTimeByKey, setAudioCurrentTimeByKey] = useState<Record<string, number>>({});
  const [decodedWaveformsByKey, setDecodedWaveformsByKey] = useState<Record<string, number[]>>({});
  const onDemandPreviewsRef = useRef<Record<string, AttachmentPreviewData>>({});
  onDemandPreviewsRef.current = onDemandPreviews;
  const thumbnailLruOrderRef = useRef<string[]>([]);
  const inFlightPreviewKeysRef = useRef<Set<string>>(new Set());
  const MAX_CACHED_THUMBNAILS = 40;
  const RENDER_WINDOW_SIZE = 120;
  const measuredHeightsRef = useRef<Record<string, number>>({});
  const estimateMessageHeight = useCallback((msg: ThreadMessage): number => {
    const measured = measuredHeightsRef.current[msg.id];
    if (typeof measured === 'number' && measured > 20) return measured;
    if (msg.attachments && msg.attachments.length > 0) {
      if (msg.attachments.some((a) => isImageAttachment(a))) return 260;
      return 112;
    }
    if (msg.contentText && msg.contentText.length > 180) return 140;
    return 78;
  }, []);
  const audioDurationByKeyRef = useRef<Record<string, number>>({});
  audioDurationByKeyRef.current = audioDurationByKey;
  const audioElRef = useRef<any>(null);
  const audioKeyRef = useRef<string | null>(null);
  const audioRafRef = useRef<number | null>(null);

  const stopAudioProgressLoop = useCallback(() => {
    if (audioRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(audioRafRef.current);
      audioRafRef.current = null;
    }
  }, []);

  const effectiveReadOnly = Boolean(isReadOnly || isArchived);
  const hasContentToSend = Boolean(inputText.trim() || pendingAttachments.length > 0);
  const isSendDisabled = !hasContentToSend || isSubmitting;

  // Revoke any on-demand loaded object URLs and halt audio playback on unmount
  useEffect(() => {
    return () => {
      stopAudioProgressLoop();
      if (audioElRef.current) {
        try {
          audioElRef.current.pause?.();
          audioElRef.current.src = '';
        } catch {
          // ignore cleanup errors
        }
        audioElRef.current = null;
        audioKeyRef.current = null;
      }
      Object.values(onDemandPreviewsRef.current).forEach((entry) => {
        try {
          entry.revoke?.();
        } catch {
          // ignore
        }
      });
    };
  }, [stopAudioProgressLoop]);

  const storeThumbnailWithLru = useCallback(
    (key: string, data: AttachmentPreviewData) => {
      const order = thumbnailLruOrderRef.current.filter((k) => k !== key);
      order.push(key);
      const evictedKeys: string[] = [];
      while (order.length > MAX_CACHED_THUMBNAILS) {
        const oldest = order.shift();
        if (oldest && oldest !== playingAudioKey) {
          evictedKeys.push(oldest);
        }
      }
      thumbnailLruOrderRef.current = order;

      if (evictedKeys.length > 0) {
        for (const oldKey of evictedKeys) {
          const oldEntry = onDemandPreviewsRef.current[oldKey];
          try {
            oldEntry?.revoke?.();
          } catch {
            // ignore
          }
        }
      }

      setOnDemandPreviews((prev) => {
        const next: Record<string, AttachmentPreviewData> = { ...prev, [key]: data };
        for (const oldKey of evictedKeys) {
          delete next[oldKey];
        }
        return next;
      });
    },
    [playingAudioKey]
  );

  const handleLoadOnDemandPreview = useCallback(
    async (att: ThreadAttachment, preferThumbnail = false): Promise<AttachmentPreviewData | null> => {
      const key = att.attachmentId ?? att.fileKey;
      const existing = onDemandPreviewsRef.current[key];
      if (existing) {
        // Touch LRU order
        thumbnailLruOrderRef.current = [
          ...thumbnailLruOrderRef.current.filter((k) => k !== key),
          key
        ];
        return existing;
      }
      if (inFlightPreviewKeysRef.current.has(key)) return null;
      const loader = preferThumbnail
        ? (loadAttachmentThumbnail ?? loadAttachmentPreview)
        : loadAttachmentPreview;
      if (!loader) return null;
      inFlightPreviewKeysRef.current.add(key);
      setLoadingPreviewKeys((prev) => ({ ...prev, [key]: true }));
      try {
        const data = await loader(att);
        storeThumbnailWithLru(key, data);
        return data;
      } catch {
        return null;
      } finally {
        inFlightPreviewKeysRef.current.delete(key);
        setLoadingPreviewKeys((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    [loadAttachmentPreview, loadAttachmentThumbnail, storeThumbnailWithLru]
  );

  const resolveEffectiveAudioDuration = useCallback(
    (audio: any, key: string, fileName?: string | null): number => {
      const decoded = audioDurationByKeyRef.current[key];
      if (decoded && Number.isFinite(decoded) && decoded > 0) {
        return decoded;
      }
      if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
        return audio.duration;
      }
      try {
        if (audio?.seekable && audio.seekable.length > 0) {
          const seekEnd = audio.seekable.end(audio.seekable.length - 1);
          if (Number.isFinite(seekEnd) && seekEnd > 0) {
            return seekEnd;
          }
        }
      } catch {
        // ignore seekable range errors
      }
      const fromName = extractVoiceDurationSeconds(fileName);
      return fromName ?? 0;
    },
    []
  );

  const startAudioProgressLoop = useCallback(
    (audio: any, key: string, fileName?: string | null) => {
      stopAudioProgressLoop();
      const syncOnce = () => {
        if (!audio || audioElRef.current !== audio || audio.paused || audio.ended) {
          audioRafRef.current = null;
          return;
        }
        const currentTime = Number.isFinite(audio.currentTime) ? Math.max(0, audio.currentTime) : 0;
        const duration = resolveEffectiveAudioDuration(audio, key, fileName);
        if (duration > 0) {
          const ratio = Math.max(0, Math.min(1, currentTime / duration));
          setAudioProgressByKey((prev) =>
            Math.abs((prev[key] ?? -1) - ratio) >= 0.004 ? { ...prev, [key]: ratio } : prev
          );
        }
        setAudioCurrentTimeByKey((prev) =>
          Math.floor(prev[key] ?? -1) !== Math.floor(currentTime)
            ? { ...prev, [key]: currentTime }
            : prev
        );
        if (typeof requestAnimationFrame === 'function') {
          audioRafRef.current = requestAnimationFrame(syncOnce);
        }
      };
      if (typeof requestAnimationFrame === 'function') {
        audioRafRef.current = requestAnimationFrame(syncOnce);
      }
    },
    [resolveEffectiveAudioDuration, stopAudioProgressLoop]
  );

  const handleSeekVoice = useCallback(
    (att: ThreadAttachment, ratio: number) => {
      const key = att.attachmentId ?? att.fileKey;
      const audio = audioElRef.current;
      if (!audio || audioKeyRef.current !== key) return;
      const duration = resolveEffectiveAudioDuration(audio, key, att.fileName);
      if (duration <= 0) return;
      const clampedRatio = Math.max(0, Math.min(1, ratio));
      const targetTime = clampedRatio * duration;
      try {
        audio.currentTime = targetTime;
        setAudioCurrentTimeByKey((prev) => ({ ...prev, [key]: targetTime }));
        setAudioProgressByKey((prev) => ({ ...prev, [key]: clampedRatio }));
      } catch {
        // ignore unseekable stream errors
      }
    },
    [resolveEffectiveAudioDuration]
  );

  const handleTogglePlayVoice = useCallback(
    async (att: ThreadAttachment, msg: ThreadMessage) => {
      const key = att.attachmentId ?? att.fileKey;
      if (playingAudioKey === key && audioElRef.current) {
        stopAudioProgressLoop();
        try {
          audioElRef.current.pause?.();
        } catch {
          // ignore
        }
        setPlayingAudioKey(null);
        return;
      }

      // Resume seamlessly from paused position if the same voice clip is already loaded
      if (audioElRef.current && audioKeyRef.current === key && !audioElRef.current.ended) {
        try {
          setPlayingAudioKey(key);
          await audioElRef.current.play();
          startAudioProgressLoop(audioElRef.current, key, att.fileName);
          return;
        } catch {
          // Fall through to fresh playback if resume fails
        }
      }

      stopAudioProgressLoop();
      if (audioElRef.current) {
        try {
          audioElRef.current.pause?.();
        } catch {
          // ignore
        }
        audioElRef.current = null;
        audioKeyRef.current = null;
      }

      if (typeof window === 'undefined' || typeof (window as any).Audio !== 'function' || !loadAttachmentPreview) {
        onOpenAttachment?.(att, msg);
        return;
      }

      const loaded = await handleLoadOnDemandPreview(att);
      if (!loaded?.uri) {
        onOpenAttachment?.(att, msg);
        return;
      }

      // Decode exact PCM duration + real amplitude envelope via Web Audio API so
      // MediaRecorder WebM blobs (whose HTMLAudioElement.duration is Infinity) sync smoothly from 0:00 to end!
      if (!audioDurationByKeyRef.current[key]) {
        const meta = await decodeVoiceAudioMetadata(loaded, 24);
        if (meta.durationSec && meta.durationSec > 0) {
          audioDurationByKeyRef.current = { ...audioDurationByKeyRef.current, [key]: meta.durationSec };
          setAudioDurationByKey((prev) => ({ ...prev, [key]: meta.durationSec! }));
        }
        if (meta.waveform && meta.waveform.length > 0) {
          setDecodedWaveformsByKey((prev) => ({ ...prev, [key]: meta.waveform! }));
        }
      }

      try {
        const audio = new (window as any).Audio(loaded.uri);
        audioElRef.current = audio;
        audioKeyRef.current = key;
        setPlayingAudioKey(key);
        setAudioProgressByKey((prev) => ({ ...prev, [key]: 0 }));
        setAudioCurrentTimeByKey((prev) => ({ ...prev, [key]: 0 }));

        const syncProgressFromEvent = () => {
          if (audioElRef.current !== audio) return;
          const duration = resolveEffectiveAudioDuration(audio, key, att.fileName);
          if (duration > 0) {
            const currentTime = Number.isFinite(audio.currentTime) ? Math.max(0, audio.currentTime) : 0;
            const ratio = Math.max(0, Math.min(1, currentTime / duration));
            setAudioProgressByKey((prev) => ({ ...prev, [key]: ratio }));
            setAudioCurrentTimeByKey((prev) => ({ ...prev, [key]: currentTime }));
          }
        };

        audio.onloadedmetadata = () => {
          if (Number.isFinite(audio.duration) && audio.duration > 0 && !audioDurationByKeyRef.current[key]) {
            audioDurationByKeyRef.current = { ...audioDurationByKeyRef.current, [key]: audio.duration };
            setAudioDurationByKey((prev) => ({ ...prev, [key]: audio.duration }));
          }
        };
        audio.ontimeupdate = syncProgressFromEvent;
        audio.onended = () => {
          stopAudioProgressLoop();
          setPlayingAudioKey((curr) => (curr === key ? null : curr));
          setAudioProgressByKey((prev) => ({ ...prev, [key]: 0 }));
          setAudioCurrentTimeByKey((prev) => ({ ...prev, [key]: 0 }));
          try {
            audio.currentTime = 0;
          } catch {
            // ignore
          }
        };
        audio.onerror = () => {
          stopAudioProgressLoop();
          setPlayingAudioKey((curr) => (curr === key ? null : curr));
        };
        await audio.play();
        startAudioProgressLoop(audio, key, att.fileName);
      } catch {
        stopAudioProgressLoop();
        setPlayingAudioKey(null);
        onOpenAttachment?.(att, msg);
      }
    },
    [
      handleLoadOnDemandPreview,
      loadAttachmentPreview,
      onOpenAttachment,
      playingAudioKey,
      resolveEffectiveAudioDuration,
      startAudioProgressLoop,
      stopAudioProgressLoop
    ]
  );

  const handleStopAndAttachVoice = useCallback(async () => {
    if (!onStopVoiceRecording) return;
    const attached = await onStopVoiceRecording();
    if (!attached) return;
    setPendingAttachments((prev) => {
      if (prev.some((a) => a.fileKey === attached.fileKey)) return prev;
      return [...prev, attached];
    });
  }, [onStopVoiceRecording]);

  const scrollViewRef = useRef<ScrollView>(null);
  const activeConversationIdRef = useRef<string>(conversationId);
  const isNearBottomRef = useRef(true);
  const needsInitialScrollRef = useRef<boolean>(true);
  const initialScrollGuardUntilRef = useRef<number>(Date.now() + 250);
  const lastMeasuredContentHeightRef = useRef<number>(0);
  const lastMeasuredViewportHeightRef = useRef<number>(0);
  const pendingSmoothScrollRef = useRef<boolean>(false);
  const scrollOwnSendPendingRef = useRef<boolean>(false);
  const [showNewMessagesPill, setShowNewMessagesPill] = useState(false);
  const prevMessagesCountRef = useRef(messages.length);
  const prevFirstMsgIdRef = useRef<string | null>(messages[0]?.id ?? null);
  const prevLastMsgIdRef = useRef<string | null>(messages[messages.length - 1]?.id ?? null);
  const prevScrollHeightRef = useRef<number>(0);
  const pendingAnchorRef = useRef<{
    nativeId: string | null;
    topOffset: number;
    fallbackScrollHeight: number;
    fallbackScrollTop: number;
  } | null>(null);
  const isPrependingHistoryRef = useRef<boolean>(false);
  const historyTriggerLockRef = useRef<boolean>(false);
  const historyCooldownUntilRef = useRef<number>(0);
  const pendingBottomScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingScrollRafRef = useRef<number | null>(null);
  const [windowStartIdx, setWindowStartIdx] = useState<number>(() =>
    Math.max(0, messages.length - RENDER_WINDOW_SIZE)
  );

  const clearPendingBottomScroll = useCallback(() => {
    if (pendingBottomScrollTimerRef.current !== null) {
      clearTimeout(pendingBottomScrollTimerRef.current);
      pendingBottomScrollTimerRef.current = null;
    }
  }, []);

  const cancelPendingScrollRaf = useCallback(() => {
    if (pendingScrollRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(pendingScrollRafRef.current);
      pendingScrollRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPendingBottomScroll();
      cancelPendingScrollRaf();
    };
  }, [cancelPendingScrollRaf, clearPendingBottomScroll]);

  const clampedWindowStart = useMemo(() => {
    if (messages.length <= RENDER_WINDOW_SIZE) return 0;
    const maxStart = Math.max(0, messages.length - RENDER_WINDOW_SIZE);
    return Math.max(0, Math.min(windowStartIdx, maxStart));
  }, [messages.length, windowStartIdx]);

  const clampedWindowEnd = useMemo(() => {
    if (messages.length <= RENDER_WINDOW_SIZE) return messages.length;
    return Math.min(messages.length, clampedWindowStart + RENDER_WINDOW_SIZE);
  }, [clampedWindowStart, messages.length]);

  const visibleMessages = useMemo(
    () => messages.slice(clampedWindowStart, clampedWindowEnd),
    [clampedWindowEnd, clampedWindowStart, messages]
  );
  const hiddenAboveCount = clampedWindowStart;
  const hiddenBelowCount = Math.max(0, messages.length - clampedWindowEnd);
  const topSpacerHeight = useMemo(() => {
    if (hiddenAboveCount <= 0) return 0;
    let total = 0;
    for (let i = 0; i < clampedWindowStart; i += 1) {
      total += estimateMessageHeight(messages[i]);
    }
    return total;
  }, [clampedWindowStart, estimateMessageHeight, hiddenAboveCount, messages]);
  const bottomSpacerHeight = useMemo(() => {
    if (hiddenBelowCount <= 0) return 0;
    let total = 0;
    for (let i = clampedWindowEnd; i < messages.length; i += 1) {
      total += estimateMessageHeight(messages[i]);
    }
    return total;
  }, [clampedWindowEnd, estimateMessageHeight, hiddenBelowCount, messages]);

  // Auto-load lightweight low-resolution image thumbnails ONLY for images inside the active virtualized window
  useEffect(() => {
    if (!loadAttachmentThumbnail || privacyBlurEnabled) return;
    for (const msg of visibleMessages) {
      if (!msg.attachments || msg.attachments.length === 0) continue;
      for (const att of msg.attachments) {
        if (!isImageAttachment(att) || att.isClean === false) continue;
        const attKey = att.attachmentId ?? att.fileKey;
        if (!onDemandPreviewsRef.current[attKey] && !inFlightPreviewKeysRef.current.has(attKey)) {
          void handleLoadOnDemandPreview(att, true);
        }
      }
    }
  }, [handleLoadOnDemandPreview, loadAttachmentThumbnail, privacyBlurEnabled, visibleMessages]);

  const getWebScrollNode = useCallback((): HTMLElement | null => {
    if (!isLiveWebDom) return null;
    const refAny = scrollViewRef.current as any;
    if (!refAny) return null;
    if (typeof refAny.getScrollableNode === 'function') {
      return refAny.getScrollableNode() as HTMLElement | null;
    }
    return refAny as HTMLElement | null;
  }, []);

  const captureVisibleTopAnchor = useCallback(() => {
    const scrollNode = getWebScrollNode();
    if (!scrollNode) return null;
    const scrollRect = scrollNode.getBoundingClientRect();
    const candidates = scrollNode.querySelectorAll('[id^="msg-anchor-"]');
    let anchorEl: HTMLElement | null = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i] as HTMLElement;
      const rect = el.getBoundingClientRect();
      if (rect.bottom > scrollRect.top + 4) {
        anchorEl = el;
        break;
      }
    }
    return {
      nativeId: anchorEl ? anchorEl.id : null,
      topOffset: anchorEl ? anchorEl.getBoundingClientRect().top - scrollRect.top : 0,
      fallbackScrollHeight: scrollNode.scrollHeight,
      fallbackScrollTop: scrollNode.scrollTop,
    };
  }, [getWebScrollNode]);

  const triggerLoadMoreHistory = useCallback(() => {
    if (
      !hasMoreHistory ||
      !onLoadMoreHistory ||
      isLoadingMoreHistory ||
      historyTriggerLockRef.current ||
      Date.now() < historyCooldownUntilRef.current
    ) {
      return;
    }
    historyTriggerLockRef.current = true;
    isPrependingHistoryRef.current = true;
    isNearBottomRef.current = false;
    needsInitialScrollRef.current = false;
    pendingSmoothScrollRef.current = false;
    clearPendingBottomScroll();
    cancelPendingScrollRaf();

    const scrollNode = getWebScrollNode();
    if (scrollNode) {
      prevScrollHeightRef.current = scrollNode.scrollHeight;
      pendingAnchorRef.current = captureVisibleTopAnchor();
    }
    onLoadMoreHistory();
  }, [
    cancelPendingScrollRaf,
    captureVisibleTopAnchor,
    clearPendingBottomScroll,
    getWebScrollNode,
    hasMoreHistory,
    isLoadingMoreHistory,
    onLoadMoreHistory,
  ]);

  useEffect(() => {
    if (!isLoadingMoreHistory) {
      historyTriggerLockRef.current = false;
      // Clear prepend flag shortly after load completes if zero new items were prepended
      if (isPrependingHistoryRef.current) {
        const t = setTimeout(() => {
          isPrependingHistoryRef.current = false;
          pendingAnchorRef.current = null;
        }, 120);
        return () => clearTimeout(t);
      }
    }
    return undefined;
  }, [isLoadingMoreHistory]);

  const handleUserScrollIntent = useCallback(() => {
    needsInitialScrollRef.current = false;
    initialScrollGuardUntilRef.current = 0;
    pendingSmoothScrollRef.current = false;
    scrollOwnSendPendingRef.current = false;
    clearPendingBottomScroll();
    cancelPendingScrollRaf();
  }, [cancelPendingScrollRaf, clearPendingBottomScroll]);

  const handleScroll = useCallback(
    (event: any) => {
      const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
      const paddingToBottom = 80;
      const isNearBottom = layoutMeasurement.height + contentOffset.y >= contentSize.height - paddingToBottom;

      // Ignore synthetic y=0 scroll events fired while initial bottom positioning is settling
      // (e.g. initial mount or Web DOM scrollTop clamping when switching to a shorter thread).
      if (
        !isNearBottom &&
        contentOffset.y === 0 &&
        (needsInitialScrollRef.current || Date.now() < initialScrollGuardUntilRef.current)
      ) {
        return;
      }

      if (!isNearBottom && contentOffset.y > 0) {
        needsInitialScrollRef.current = false;
        initialScrollGuardUntilRef.current = 0;
        pendingSmoothScrollRef.current = false;
        cancelPendingScrollRaf();
      }

      isNearBottomRef.current = isNearBottom;
      if (isNearBottom) {
        setShowNewMessagesPill(false);
      } else {
        clearPendingBottomScroll();
      }

      // Slide virtual render window smoothly on very deep threads (> 120 loaded messages)
      if (messages.length > RENDER_WINDOW_SIZE && contentSize.height > 0) {
        const maxStart = Math.max(0, messages.length - RENDER_WINDOW_SIZE);
        let targetStart: number;
        if (isNearBottom) {
          targetStart = maxStart;
        } else {
          const viewportCenterY = contentOffset.y + layoutMeasurement.height / 2;
          const scrollRatio = Math.max(0, Math.min(1, viewportCenterY / Math.max(1, contentSize.height)));
          const approxIndex = Math.floor(scrollRatio * messages.length);
          targetStart = Math.max(
            0,
            Math.min(maxStart, approxIndex - Math.floor(RENDER_WINDOW_SIZE / 2))
          );
        }
        if (Math.abs(targetStart - clampedWindowStart) >= 2) {
          setWindowStartIdx(targetStart);
        }
      }

      // Auto-trigger backward cursor pagination when scrolled near the top (never during initial snap)
      if (
        !needsInitialScrollRef.current &&
        Date.now() >= initialScrollGuardUntilRef.current &&
        contentOffset.y <= 140 &&
        hasMoreHistory &&
        onLoadMoreHistory &&
        !isLoadingMoreHistory &&
        Date.now() >= historyCooldownUntilRef.current
      ) {
        triggerLoadMoreHistory();
      }
    },
    [
      cancelPendingScrollRaf,
      clampedWindowStart,
      clearPendingBottomScroll,
      hasMoreHistory,
      isLoadingMoreHistory,
      messages.length,
      onLoadMoreHistory,
      triggerLoadMoreHistory
    ]
  );

  const scrollToBottom = useCallback((animated: boolean = true) => {
    if (messages.length > RENDER_WINDOW_SIZE) {
      const maxStart = Math.max(0, messages.length - RENDER_WINDOW_SIZE);
      setWindowStartIdx((prev) => (prev === maxStart ? prev : maxStart));
    }
    if (!animated && isLiveWebDom) {
      const scrollNode = getWebScrollNode();
      if (scrollNode && typeof scrollNode.scrollHeight === 'number') {
        scrollNode.scrollTop = scrollNode.scrollHeight;
      } else {
        scrollViewRef.current?.scrollToEnd({ animated: false });
      }
    } else {
      scrollViewRef.current?.scrollToEnd({ animated });
    }
    setShowNewMessagesPill(false);
    isNearBottomRef.current = true;
  }, [getWebScrollNode, messages.length]);

  const attemptInitialScrollToBottom = useCallback(
    (source: 'effect' | 'contentSize' | 'layout', contentHeight?: number) => {
      if (!needsInitialScrollRef.current) return;
      if (isLoading || Boolean(error) || messages.length === 0) return;
      if (isPrependingHistoryRef.current || pendingAnchorRef.current !== null) return;

      // For deep cached threads (> RENDER_WINDOW_SIZE), align to bottom window before clearing pending flag
      const targetWindowStart =
        messages.length > RENDER_WINDOW_SIZE
          ? Math.max(0, messages.length - RENDER_WINDOW_SIZE)
          : 0;
      if (clampedWindowStart !== targetWindowStart) {
        setWindowStartIdx(targetWindowStart);
        return;
      }

      if (!scrollViewRef.current) return;

      scrollToBottom(false);

      if (source === 'contentSize') {
        if (typeof contentHeight === 'number' && contentHeight > 0) {
          lastMeasuredContentHeightRef.current = contentHeight;
          if (isLiveWebDom) {
            const scrollNode = getWebScrollNode();
            if (!scrollNode || typeof scrollNode.clientHeight !== 'number' || scrollNode.clientHeight > 0) {
              needsInitialScrollRef.current = false;
              initialScrollGuardUntilRef.current = Date.now() + 200;
            }
          } else {
            needsInitialScrollRef.current = false;
            initialScrollGuardUntilRef.current = Date.now() + 200;
          }
        }
        return;
      }

      if (source === 'layout') {
        if (lastMeasuredContentHeightRef.current > 0) {
          needsInitialScrollRef.current = false;
          initialScrollGuardUntilRef.current = Date.now() + 200;
        } else if (isLiveWebDom) {
          const scrollNode = getWebScrollNode();
          if (
            scrollNode &&
            typeof scrollNode.scrollHeight === 'number' &&
            scrollNode.scrollHeight > 0 &&
            scrollNode.clientHeight > 0
          ) {
            lastMeasuredContentHeightRef.current = scrollNode.scrollHeight;
            needsInitialScrollRef.current = false;
            initialScrollGuardUntilRef.current = Date.now() + 200;
          }
        }
        return;
      }

      // source === 'effect':
      // On Web DOM, useLayoutEffect runs synchronously before browser paint so scrollTop is set
      // without a visible jump; schedule a single rAF follow-up for late frame-1 layout shifts.
      // On Native (iOS/Android), keep needsInitialScrollRef pending until onContentSizeChange fires
      // with measured height > 0 after Yoga layout completes.
      if (isLiveWebDom) {
        const scrollNode = getWebScrollNode();
        if (
          scrollNode &&
          typeof scrollNode.scrollHeight === 'number' &&
          scrollNode.scrollHeight > 0 &&
          scrollNode.clientHeight > 0
        ) {
          lastMeasuredContentHeightRef.current = scrollNode.scrollHeight;
          lastMeasuredViewportHeightRef.current = scrollNode.clientHeight;
          needsInitialScrollRef.current = false;
          initialScrollGuardUntilRef.current = Date.now() + 200;
        }
        if (typeof requestAnimationFrame === 'function') {
          cancelPendingScrollRaf();
          const targetConversationId = conversationId;
          pendingScrollRafRef.current = requestAnimationFrame(() => {
            pendingScrollRafRef.current = null;
            if (activeConversationIdRef.current !== targetConversationId) return;
            if (
              (needsInitialScrollRef.current || isNearBottomRef.current) &&
              !isPrependingHistoryRef.current &&
              pendingAnchorRef.current === null &&
              !isLoadingMoreHistory &&
              Date.now() >= historyCooldownUntilRef.current
            ) {
              const node = getWebScrollNode();
              if (
                node &&
                typeof node.scrollHeight === 'number' &&
                node.scrollHeight > 0 &&
                node.clientHeight > 0
              ) {
                node.scrollTop = node.scrollHeight;
                lastMeasuredContentHeightRef.current = node.scrollHeight;
                lastMeasuredViewportHeightRef.current = node.clientHeight;
                needsInitialScrollRef.current = false;
              }
            }
          });
        }
      }
    },
    [
      cancelPendingScrollRaf,
      clampedWindowStart,
      conversationId,
      error,
      getWebScrollNode,
      isLoading,
      isLoadingMoreHistory,
      messages.length,
      scrollToBottom,
    ]
  );

  const handleContentSizeChange = useCallback(
    (_width: number, height: number) => {
      if (!Number.isFinite(height) || height <= 0) return;
      const prevHeight = lastMeasuredContentHeightRef.current;

      if (
        isPrependingHistoryRef.current ||
        pendingAnchorRef.current !== null ||
        isLoadingMoreHistory ||
        Date.now() < historyCooldownUntilRef.current
      ) {
        lastMeasuredContentHeightRef.current = height;
        return;
      }

      if (needsInitialScrollRef.current) {
        attemptInitialScrollToBottom('contentSize', height);
        return;
      }

      if (pendingSmoothScrollRef.current && isNearBottomRef.current) {
        pendingSmoothScrollRef.current = false;
        clearPendingBottomScroll();
        lastMeasuredContentHeightRef.current = height;
        scrollToBottom(true);
        return;
      }

      lastMeasuredContentHeightRef.current = height;
      if (isNearBottomRef.current && height > prevHeight) {
        scrollToBottom(false);
      }
    },
    [
      attemptInitialScrollToBottom,
      clearPendingBottomScroll,
      isLoadingMoreHistory,
      scrollToBottom,
    ]
  );

  const handleScrollViewLayout = useCallback(
    (event: any) => {
      const nextHeight = event?.nativeEvent?.layout?.height;
      if (typeof nextHeight !== 'number' || !Number.isFinite(nextHeight) || nextHeight <= 0) {
        return;
      }
      const prevHeight = lastMeasuredViewportHeightRef.current;
      lastMeasuredViewportHeightRef.current = nextHeight;

      if (
        isPrependingHistoryRef.current ||
        pendingAnchorRef.current !== null ||
        isLoadingMoreHistory ||
        Date.now() < historyCooldownUntilRef.current
      ) {
        return;
      }

      if (needsInitialScrollRef.current) {
        attemptInitialScrollToBottom('layout');
        return;
      }

      if (isNearBottomRef.current && (prevHeight === 0 || nextHeight < prevHeight)) {
        scrollToBottom(false);
      }
    },
    [attemptInitialScrollToBottom, isLoadingMoreHistory, scrollToBottom]
  );

  const useIsomorphicLayoutEffect = isLiveWebDom ? useLayoutEffect : useEffect;

  useIsomorphicLayoutEffect(() => {
    const nextFirstId = messages[0]?.id ?? null;
    const nextLastId = messages[messages.length - 1]?.id ?? null;
    const conversationChanged = activeConversationIdRef.current !== conversationId;

    // 1. In-place conversation switch: synchronously reset per-thread scroll state before paint
    if (conversationChanged) {
      activeConversationIdRef.current = conversationId;
      clearPendingBottomScroll();
      cancelPendingScrollRaf();
      historyTriggerLockRef.current = false;
      isPrependingHistoryRef.current = false;
      pendingAnchorRef.current = null;
      historyCooldownUntilRef.current = 0;
      pendingSmoothScrollRef.current = false;
      scrollOwnSendPendingRef.current = false;
      lastMeasuredContentHeightRef.current = 0;
      lastMeasuredViewportHeightRef.current = 0;
      isNearBottomRef.current = true;
      needsInitialScrollRef.current = true;
      initialScrollGuardUntilRef.current = Date.now() + 250;
      setShowNewMessagesPill(false);
      setWindowStartIdx(Math.max(0, messages.length - RENDER_WINDOW_SIZE));
      prevMessagesCountRef.current = messages.length;
      prevFirstMsgIdRef.current = nextFirstId;
      prevLastMsgIdRef.current = nextLastId;

      if (!isLoading && !error && messages.length > 0) {
        attemptInitialScrollToBottom('effect');
      }
      return;
    }

    // 2. ScrollView unmounted during loading / error / empty state: re-arm initial bottom snap
    if (isLoading || Boolean(error) || messages.length === 0) {
      clearPendingBottomScroll();
      cancelPendingScrollRaf();
      historyTriggerLockRef.current = false;
      isPrependingHistoryRef.current = false;
      pendingAnchorRef.current = null;
      historyCooldownUntilRef.current = 0;
      pendingSmoothScrollRef.current = false;
      lastMeasuredContentHeightRef.current = 0;
      lastMeasuredViewportHeightRef.current = 0;
      needsInitialScrollRef.current = true;
      isNearBottomRef.current = true;
      setShowNewMessagesPill(false);
      prevMessagesCountRef.current = messages.length;
      prevFirstMsgIdRef.current = nextFirstId;
      prevLastMsgIdRef.current = nextLastId;
      return;
    }

    // 3. Initial positioning still pending (cached mount, async hydration, or deep window alignment)
    if (needsInitialScrollRef.current) {
      prevMessagesCountRef.current = messages.length;
      prevFirstMsgIdRef.current = nextFirstId;
      prevLastMsgIdRef.current = nextLastId;
      attemptInitialScrollToBottom('effect');
      return;
    }

    // 4. Live updates within the active conversation after initial bottom positioning completed
    const prevCount = prevMessagesCountRef.current;

    if (messages.length > prevCount) {
      const prependedEarlier =
        prevCount > 0 &&
        (isPrependingHistoryRef.current ||
          pendingAnchorRef.current !== null ||
          (prevFirstMsgIdRef.current !== null &&
            nextFirstId !== prevFirstMsgIdRef.current &&
            nextLastId === prevLastMsgIdRef.current));

      if (prependedEarlier) {
        // Older history prepended: NEVER scroll to bottom! Lock exact visible anchor pixel before paint.
        clearPendingBottomScroll();
        cancelPendingScrollRaf();
        pendingSmoothScrollRef.current = false;
        isNearBottomRef.current = false;
        if (clampedWindowStart !== 0) {
          setWindowStartIdx(0);
        }
        const scrollNode = getWebScrollNode();
        const anchor = pendingAnchorRef.current;
        if (scrollNode) {
          let anchoredByDom = false;
          if (anchor?.nativeId && typeof document !== 'undefined') {
            const anchorEl = document.getElementById(anchor.nativeId);
            if (anchorEl && scrollNode.contains(anchorEl)) {
              const newTopOffset =
                anchorEl.getBoundingClientRect().top - scrollNode.getBoundingClientRect().top;
              const drift = newTopOffset - anchor.topOffset;
              if (Math.abs(drift) > 0.5) {
                scrollNode.scrollTop += drift;
              }
              anchoredByDom = true;
            }
          }
          if (!anchoredByDom) {
            const baseHeight = anchor?.fallbackScrollHeight ?? prevScrollHeightRef.current;
            const baseTop = anchor?.fallbackScrollTop ?? scrollNode.scrollTop;
            if (baseHeight > 0) {
              const delta = scrollNode.scrollHeight - baseHeight;
              if (delta > 0) {
                scrollNode.scrollTop = baseTop + delta;
              }
            }
          }
          prevScrollHeightRef.current = 0;
        }
        pendingAnchorRef.current = null;
        isPrependingHistoryRef.current = false;
        historyCooldownUntilRef.current = Date.now() + 300;
      } else if (nextLastId !== prevLastMsgIdRef.current) {
        const lastMsg = messages[messages.length - 1];
        const isFromCurrentUser = isMessageFromCurrentUser(lastMsg, viewerType, currentUserId);
        const isOwnSend =
          isFromCurrentUser &&
          (scrollOwnSendPendingRef.current || lastMsg?.state === 'Sending');

        if (isOwnSend) {
          scrollOwnSendPendingRef.current = false;
        }

        if ((isOwnSend || isNearBottomRef.current) && !isLoadingMoreHistory && !isPrependingHistoryRef.current) {
          // Brand-new message arrived while near bottom, or current user explicitly sent a message
          isNearBottomRef.current = true;
          setShowNewMessagesPill(false);
          if (messages.length > RENDER_WINDOW_SIZE) {
            setWindowStartIdx(Math.max(0, messages.length - RENDER_WINDOW_SIZE));
          }
          pendingSmoothScrollRef.current = true;
          clearPendingBottomScroll();
          pendingBottomScrollTimerRef.current = setTimeout(() => {
            pendingBottomScrollTimerRef.current = null;
            if (pendingSmoothScrollRef.current && isNearBottomRef.current && !isPrependingHistoryRef.current) {
              pendingSmoothScrollRef.current = false;
              scrollToBottom(true);
            }
          }, 40);
        } else {
          // User has scrolled up to read history: show subtle pill and NEVER yank scroll position!
          setShowNewMessagesPill(true);
        }
      }
    }
    prevMessagesCountRef.current = messages.length;
    prevFirstMsgIdRef.current = nextFirstId;
    prevLastMsgIdRef.current = nextLastId;
  }, [
    attemptInitialScrollToBottom,
    cancelPendingScrollRaf,
    clampedWindowStart,
    clearPendingBottomScroll,
    conversationId,
    currentUserId,
    error,
    getWebScrollNode,
    isLoading,
    isLoadingMoreHistory,
    messages,
    scrollToBottom,
    viewerType,
  ]);

  const handleKeyPress = (e: any) => {
    if (e.nativeEvent?.key === 'Escape' && isEmojiPickerOpen) {
      if (typeof e.preventDefault === 'function') {
        e.preventDefault();
      }
      setIsEmojiPickerOpen(false);
      return;
    }
    if (e.nativeEvent?.key === 'Enter' && !e.nativeEvent?.shiftKey) {
      if (typeof e.preventDefault === 'function') {
        e.preventDefault();
      }
      handleSend();
    }
  };

  const appendPendingAttachments = useCallback(
    (picked: ThreadAttachment | ThreadAttachment[] | null) => {
      if (!picked) return;
      const items = Array.isArray(picked) ? picked : [picked];
      let hitLimit = false;
      const prev = pendingAttachmentsRef.current;
      const seen = new Set(prev.map((a) => a.fileKey));
      const next = [...prev];
      for (const item of items) {
        if (!item || seen.has(item.fileKey)) continue;
        if (next.length >= maxAttachments) {
          hitLimit = true;
          break;
        }
        seen.add(item.fileKey);
        next.push(item);
      }
      pendingAttachmentsRef.current = next;
      setPendingAttachments(next);
      if (hitLimit) {
        onAttachmentLimitReached?.(maxAttachments);
      }
    },
    [maxAttachments, onAttachmentLimitReached]
  );

  const handlePickAttachment = async () => {
    if (!onPickAttachment || effectiveReadOnly || isPickingAttachment) return;
    if (pendingAttachmentsRef.current.length >= maxAttachments) {
      onAttachmentLimitReached?.(maxAttachments);
      return;
    }
    setIsPickingAttachment(true);
    try {
      const picked = await onPickAttachment();
      appendPendingAttachments(picked);
    } catch {
      // Handled by parent
    } finally {
      setIsPickingAttachment(false);
    }
  };

  const handleInsertEmoji = useCallback((emojiChar: string) => {
    const current = inputTextRef.current;
    const sel = inputSelectionRef.current;
    const start = Math.max(0, Math.min(sel.start ?? current.length, current.length));
    const end = Math.max(start, Math.min(sel.end ?? start, current.length));
    const updated = `${current.slice(0, start)}${emojiChar}${current.slice(end)}`;
    const nextCursor = start + emojiChar.length;
    inputSelectionRef.current = { start: nextCursor, end: nextCursor };
    setInputText(updated);
    if (typeof inputRef.current?.focus === 'function') {
      inputRef.current.focus();
    }
  }, []);

  useEffect(() => {
    if (effectiveReadOnly) {
      setIsEmojiPickerOpen(false);
    }
  }, [effectiveReadOnly]);

  useEffect(() => {
    if (!isLiveWebDom || !onPasteFiles || effectiveReadOnly || isRecordingVoice) return;
    const candidate = inputRef.current as any;
    const domNode =
      candidate && typeof candidate.addEventListener === 'function'
        ? candidate
        : candidate?._node && typeof candidate._node.addEventListener === 'function'
          ? candidate._node
          : null;
    if (!domNode) return;

    const onDomPaste = (event: ClipboardEvent) => {
      const clipboard = event.clipboardData;
      if (!clipboard) return;
      const files: File[] = [];
      const seenKeys = new Set<string>();
      const pushFile = (f: File | null) => {
        if (!f) return;
        const sig = `${f.name}|${f.size}|${f.type}`;
        if (seenKeys.has(sig)) return;
        seenKeys.add(sig);
        files.push(f);
      };
      if (clipboard.items && clipboard.items.length > 0) {
        for (let i = 0; i < clipboard.items.length; i += 1) {
          const item = clipboard.items[i];
          if (item.kind === 'file') {
            pushFile(item.getAsFile());
          }
        }
      }
      if (files.length === 0 && clipboard.files && clipboard.files.length > 0) {
        for (let i = 0; i < clipboard.files.length; i += 1) {
          pushFile(clipboard.files[i] ?? null);
        }
      }
      if (files.length === 0) return;

      event.preventDefault();
      const remainingSlots = maxAttachments - pendingAttachmentsRef.current.length;
      if (remainingSlots <= 0) {
        onAttachmentLimitReached?.(maxAttachments);
        return;
      }

      const filesToUpload = files.slice(0, remainingSlots);
      if (files.length > remainingSlots) {
        onAttachmentLimitReached?.(maxAttachments);
      }

      setIsPickingAttachment(true);
      void Promise.resolve(onPasteFiles(filesToUpload))
        .then((uploaded) => {
          appendPendingAttachments(uploaded);
        })
        .catch(() => {
          // Handled by parent
        })
        .finally(() => {
          setIsPickingAttachment(false);
        });
    };

    domNode.addEventListener('paste', onDomPaste);
    return () => {
      domNode.removeEventListener('paste', onDomPaste);
    };
  }, [appendPendingAttachments, effectiveReadOnly, isRecordingVoice, maxAttachments, onAttachmentLimitReached, onPasteFiles]);

  const handleRemovePendingAttachment = (fileKey: string) => {
    const removed = pendingAttachments.find((a) => a.fileKey === fileKey);
    const remaining = pendingAttachments.filter((a) => a.fileKey !== fileKey);
    pendingAttachmentsRef.current = remaining;
    setPendingAttachments(remaining);
    if (editingAttachmentKey === fileKey) {
      setEditingAttachmentKey(null);
      setEditingAttachmentDraft('');
    }
    if (removed && onRemovePendingAttachment) {
      void Promise.resolve(onRemovePendingAttachment(removed)).catch(() => {});
    }
  };

  const handleStartRenamePendingAttachment = (att: ThreadAttachment) => {
    const { baseName } = splitAttachmentFileName(att.fileName);
    setEditingAttachmentKey(att.fileKey);
    setEditingAttachmentDraft(baseName);
  };

  const handleConfirmRenamePendingAttachment = (fileKey: string) => {
    setPendingAttachments((prev) =>
      prev.map((a) =>
        a.fileKey === fileKey
          ? { ...a, fileName: buildRenamedAttachmentFileName(editingAttachmentDraft, a.fileName) }
          : a
      )
    );
    setEditingAttachmentKey(null);
    setEditingAttachmentDraft('');
  };

  const handleCancelRenamePendingAttachment = () => {
    setEditingAttachmentKey(null);
    setEditingAttachmentDraft('');
  };

  const handleRenameKeyPress = (e: any, fileKey: string) => {
    const key = e.nativeEvent?.key;
    if (key === 'Enter') {
      if (typeof e.preventDefault === 'function') {
        e.preventDefault();
      }
      handleConfirmRenamePendingAttachment(fileKey);
    } else if (key === 'Escape') {
      if (typeof e.preventDefault === 'function') {
        e.preventDefault();
      }
      handleCancelRenamePendingAttachment();
    }
  };

  const handleSend = async () => {
    const trimmed = inputText.trim();
    const hasAttachments = pendingAttachments.length > 0;
    if (effectiveReadOnly || (!trimmed && !hasAttachments) || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const attachmentsToSend = hasAttachments
        ? pendingAttachments.map((a) =>
            editingAttachmentKey && a.fileKey === editingAttachmentKey
              ? { ...a, fileName: buildRenamedAttachmentFileName(editingAttachmentDraft, a.fileName) }
              : a
          )
        : undefined;
      const fallbackText =
        attachmentsToSend && attachmentsToSend.length > 0 && attachmentsToSend.every(isAudioAttachment)
          ? 'Voice message'
          : 'Sent attachment';
      scrollOwnSendPendingRef.current = true;
      await onSendMessage(trimmed || fallbackText, isInternal, attachmentsToSend);
      pendingAttachmentsRef.current = [];
      setInputText('');
      setIsEmojiPickerOpen(false);
      setIsInternal(false);
      setPendingAttachments([]);
      setEditingAttachmentKey(null);
      setEditingAttachmentDraft('');
    } catch {
      scrollOwnSendPendingRef.current = false;
      // Handled by parent or queue
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderFormattedMessageText = useCallback(
    (text: string, isInternalNote: boolean): React.ReactNode => {
      const segments = parseMessageTextSegments(text);
      if (segments.length === 1 && segments[0].type === 'text') {
        return text;
      }
      const linkColor = isInternalNote ? c.warningText : brandLabelColor;
      return segments.map((seg, i) => {
        if (seg.type === 'text') {
          return <React.Fragment key={`txt-${i}`}>{seg.text}</React.Fragment>;
        }
        if (isLiveWebDom) {
          return React.createElement(
            'a',
            {
              key: `lnk-${i}`,
              href: seg.href,
              target: '_blank',
              rel: 'noopener noreferrer',
              onClick: (e: any) => {
                e?.stopPropagation?.();
              },
              style: {
                color: linkColor,
                textDecoration: 'underline',
                textUnderlineOffset: '2px',
                fontWeight: 500,
                wordBreak: 'break-word',
                cursor: 'pointer'
              }
            },
            seg.text
          );
        }
        return (
          <Text
            key={`lnk-${i}`}
            style={[styles.messageLink, isInternalNote && styles.messageLinkInternal]}
            accessibilityRole="link"
            onPress={() => openSafeMessageUrl(seg.href)}
          >
            {seg.text}
          </Text>
        );
      });
    },
    [brandLabelColor, c.warningText, styles.messageLink, styles.messageLinkInternal]
  );

  const renderDeliveryGlyph = (state: ThreadMessage['state']) => {
    if (isLiveWebDom) {
      const stroke =
        state === 'Received'
          ? c.primary
          : state === 'NotReceived'
            ? c.emergencyText
            : c.textMuted;
      const children =
        state === 'Sending'
          ? [
              React.createElement('circle', { key: 'c', cx: 12, cy: 12, r: 9 }),
              React.createElement('polyline', { key: 'p', points: '12 7 12 12 15.5 14' })
            ]
          : state === 'Waiting'
            ? [React.createElement('polyline', { key: 'p', points: '20 6 9 17 4 12' })]
            : state === 'Received'
              ? [
                  React.createElement('path', { key: 'p1', d: 'M18 6 7 17l-5-5' }),
                  React.createElement('path', { key: 'p2', d: 'm22 10-7.5 7.5L13 16' })
                ]
              : [
                  React.createElement('circle', { key: 'c', cx: 12, cy: 12, r: 9 }),
                  React.createElement('line', { key: 'l1', x1: 12, y1: 8, x2: 12, y2: 12 }),
                  React.createElement('line', { key: 'l2', x1: 12, y1: 16, x2: 12.01, y2: 16 })
                ];
      return React.createElement(
        'svg',
        {
          width: 14,
          height: 14,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke,
          strokeWidth: 2.2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true
        },
        children
      );
    }

    switch (state) {
      case 'Sending':
        return <Text style={styles.deliveryIconMuted}>{String.fromCodePoint(0x25f7)}</Text>;
      case 'Waiting':
        return <Text style={styles.deliveryIconMuted}>{String.fromCodePoint(0x2713)}</Text>;
      case 'Received':
        return <Text style={styles.deliveryIconTeal}>{String.fromCodePoint(0x2713, 0x2713)}</Text>;
      case 'NotReceived':
        return <Text style={styles.deliveryIconRed}>!</Text>;
    }
  };

  const renderDeliveryState = (msg: ThreadMessage) => {
    switch (msg.state) {
      case 'Sending':
        return (
          <View style={styles.deliveryRow} accessibilityRole="image" accessibilityLabel="Sending">
            {renderDeliveryGlyph('Sending')}
          </View>
        );
      case 'Waiting':
        return (
          <View style={styles.deliveryRow} accessibilityRole="image" accessibilityLabel="Sent">
            {renderDeliveryGlyph('Waiting')}
          </View>
        );
      case 'Received':
        return (
          <View style={styles.deliveryRow} accessibilityRole="image" accessibilityLabel="Delivered">
            {renderDeliveryGlyph('Received')}
          </View>
        );
      case 'NotReceived':
        return (
          <View style={styles.deliveryRow} accessibilityRole="image" accessibilityLabel="Not delivered">
            {renderDeliveryGlyph('NotReceived')}
            <TouchableOpacity
              style={styles.resendButton}
              onPress={() => onResendMessage(msg.id)}
              accessibilityLabel="Resend message"
            >
              <Text style={styles.resendButtonText}>Resend</Text>
            </TouchableOpacity>
          </View>
        );
    }
  };

  const renderInternalLockGlyph = () => {
    if (isLiveWebDom) {
      return React.createElement(
        'svg',
        {
          width: 13,
          height: 13,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: c.warningText,
          strokeWidth: 2.2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true
        },
        [
          React.createElement('rect', {
            key: 'r',
            width: 18,
            height: 11,
            x: 3,
            y: 11,
            rx: 2,
            ry: 2
          }),
          React.createElement('path', {
            key: 'p',
            d: 'M7 11V7a5 5 0 0 1 10 0v4'
          })
        ]
      );
    }
    return (
      <View style={styles.internalLockBox}>
        <View style={styles.internalLockShackle} />
        <View style={styles.internalLockBody} />
      </View>
    );
  };

  return (
    <View style={[styles.container, style]}>
      {/* Thread Header */}
      {showHeader && (
        <View style={styles.header}>
          <View style={styles.headerInfo}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {!conversationTitle || conversationTitle.toLowerCase() === 'conversation'
                ? (conversationScope === 'PatientFacility'
                    ? 'Patient Request'
                    : conversationScope === 'StaffContext' || conversationScope === 'PatientContext'
                      ? 'Care Team'
                      : conversationScope === 'Direct'
                        ? 'Direct Message'
                        : conversationScope === 'Facility'
                          ? 'Facility Channel'
                          : conversationScope || 'Facility Channel')
                : conversationTitle}
            </Text>
            <Text style={styles.headerSubtitle}>
              {conversationScope === 'PatientFacility'
                ? 'Patient Request'
                : conversationScope === 'StaffContext' || conversationScope === 'PatientContext'
                  ? 'Care Team'
                  : conversationScope === 'Direct'
                    ? 'Direct Message'
                    : conversationScope === 'Facility'
                      ? 'Facility Channel'
                      : conversationScope}
            </Text>
          </View>

          <View style={styles.headerActions}>
            <OverlayTooltip
              label={privacyBlurEnabled ? 'Disable privacy blur' : 'Enable privacy blur'}
              placement="bottom"
              colors={c}
              shadows={s}
            >
              <TouchableOpacity
                testID="btn-toggle-privacy-blur"
                style={[styles.privacyButton, privacyBlurEnabled && styles.privacyButtonActive]}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                onPress={onTogglePrivacyBlur}
                accessibilityRole="button"
                accessibilityLabel={privacyBlurEnabled ? 'Disable patient privacy blur' : 'Enable patient privacy blur'}
              >
                {renderPrivacyIcon ? (
                  renderPrivacyIcon(privacyBlurEnabled)
                ) : isLiveWebDom ? (
                  React.createElement(
                    'svg',
                    {
                      width: 16,
                      height: 16,
                      viewBox: '0 0 24 24',
                      fill: 'none',
                      stroke: privacyBlurEnabled ? c.warningText : c.textSecondary,
                      strokeWidth: 2,
                      strokeLinecap: 'round',
                      strokeLinejoin: 'round',
                      'aria-hidden': true,
                    },
                    privacyBlurEnabled
                      ? [
                          React.createElement('path', {
                            key: 'e1',
                            d: 'M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49',
                          }),
                          React.createElement('path', {
                            key: 'e2',
                            d: 'M14.084 14.158a3 3 0 0 1-4.242-4.242',
                          }),
                          React.createElement('path', {
                            key: 'e3',
                            d: 'M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143',
                          }),
                          React.createElement('path', {
                            key: 'e4',
                            d: 'm2 2 20 20',
                          }),
                        ]
                      : [
                          React.createElement('path', {
                            key: 'e1',
                            d: 'M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0',
                          }),
                          React.createElement('circle', {
                            key: 'e2',
                            cx: 12,
                            cy: 12,
                            r: 3,
                          }),
                        ],
                  )
                ) : (
                  <View style={[styles.privacyEyeOuter, privacyBlurEnabled && styles.privacyEyeOuterActive]}>
                    <View style={[styles.privacyEyePupil, privacyBlurEnabled && styles.privacyEyePupilActive]} />
                    {privacyBlurEnabled ? <View style={styles.privacyEyeSlash} /> : null}
                  </View>
                )}
              </TouchableOpacity>
            </OverlayTooltip>

            {onClose && (
              <TouchableOpacity
                testID="btn-close-chat-drawer"
                style={styles.closeButton}
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close chat"
              >
                {renderCloseIcon ? (
                  renderCloseIcon()
                ) : (
                  <View style={styles.closeGlyphBox}>
                    <View style={[styles.closeGlyphBar, { transform: [{ rotate: '45deg' }] }]} />
                    <View style={[styles.closeGlyphBar, { transform: [{ rotate: '-45deg' }] }]} />
                  </View>
                )}
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}

      {/* Inline Notice Banner */}
      {Boolean(noticeBannerText) && (
        <View
          style={styles.noticeBanner}
          testID="message-thread-notice-banner"
          accessibilityRole="text"
        >
          <Text style={styles.noticeBannerText}>{noticeBannerText}</Text>
        </View>
      )}

      {/* Content States */}
      {isLoading ? (
        <View style={styles.skeletonContainer}>
          <View style={[styles.skeletonBubble, styles.skeletonBubbleLeft, { width: '65%' }]}>
            <View style={styles.skeletonBarLong} />
            <View style={styles.skeletonBarShort} />
          </View>
          <View style={[styles.skeletonBubble, styles.skeletonBubbleRight, { width: '50%' }]}>
            <View style={styles.skeletonBarMedium} />
          </View>
          <View style={[styles.skeletonBubble, styles.skeletonBubbleLeft, { width: '75%' }]}>
            <View style={styles.skeletonBarLong} />
            <View style={styles.skeletonBarMedium} />
          </View>
          <View style={[styles.skeletonBubble, styles.skeletonBubbleRight, { width: '60%' }]}>
            <View style={styles.skeletonBarMedium} />
          </View>
        </View>
      ) : error ? (
        <View style={styles.stateContainer}>
          <Text style={styles.errorIcon}>!</Text>
          <Text style={styles.errorTitle}>Error Loading Thread</Text>
          <Text style={styles.errorSubtitle}>{error}</Text>
        </View>
      ) : messages.length === 0 ? (
        renderEmptyState ? (
          renderEmptyState()
        ) : (
          <View style={styles.stateContainer}>
            <View style={styles.emptyShieldBadge}>
              <View style={styles.emptyShieldCheckGlyph} />
            </View>
            <Text style={styles.emptyTitle}>Secure Communication</Text>
            <Text style={styles.emptySubtitle}>
              This is the start of your medical communication thread. Messages are encrypted in transit.
            </Text>
          </View>
        )
      ) : (
        <View style={styles.messageListStage}>
          {/* Zero-layout-shift floating loading pill over the top edge while cursor page fetches */}
          {isLoadingMoreHistory ? (
            <View
              style={styles.floatingHistoryLoaderWrap}
              pointerEvents="none"
              testID="loading-earlier-messages"
            >
              <View style={styles.loadMoreLoadingPill}>
                <ActivityIndicator size="small" color={c.primary} />
                <Text style={styles.loadMoreText}>Loading earlier messages...</Text>
              </View>
            </View>
          ) : null}

          <ScrollView
            ref={scrollViewRef}
            style={styles.messageList}
            contentContainerStyle={[
              styles.messageListContent,
              !effectiveReadOnly &&
                (isDockedComposer
                  ? styles.messageListContentDocked
                  : composerTopSlot
                    ? styles.messageListContentWithComposerAndTopSlot
                    : styles.messageListContentWithFloatingComposer)
            ]}
            onScroll={handleScroll}
            onContentSizeChange={handleContentSizeChange}
            onLayout={handleScrollViewLayout}
            onScrollBeginDrag={handleUserScrollIntent}
            {...(!isLiveWebDom
              ? ({ maintainVisibleContentPosition: { minIndexForVisible: 0 } } as Record<string, unknown>)
              : {})}
            {...(isLiveWebDom ? ({ onWheel: handleUserScrollIntent } as Record<string, unknown>) : {})}
            scrollEventThrottle={16}
          >
            {hasMoreHistory && onLoadMoreHistory ? (
              <View
                style={[styles.loadMoreRow, isLoadingMoreHistory && styles.loadMoreRowHidden]}
              >
                <TouchableOpacity
                  style={styles.loadMoreButton}
                  disabled={isLoadingMoreHistory}
                  onPress={triggerLoadMoreHistory}
                >
                  <Text style={styles.loadMoreText}>Load earlier messages</Text>
                </TouchableOpacity>
              </View>
            ) : null}

          {topSpacerHeight > 0 ? (
            <View
              testID="virtual-spacer-top"
              style={{ height: topSpacerHeight }}
            />
          ) : null}

          {visibleMessages.map((msg, visibleIdx) => {
            const idx = clampedWindowStart + visibleIdx;
            const isMe = isMessageFromCurrentUser(msg, viewerType, currentUserId);
            const isInternalNote = msg.visibility === 'Internal';
            const isObscured = privacyBlurEnabled && peekingMessageId !== msg.id;

            const prevMsg = idx > 0 ? messages[idx - 1] : null;
            const nextMsg = idx < messages.length - 1 ? messages[idx + 1] : null;
            const isSameSenderBurst = (a: ThreadMessage | null, b: ThreadMessage | null): boolean => {
              if (!a || !b) return false;
              if (a.visibility === 'Internal' || b.visibility === 'Internal') return false;
              if (a.senderType !== b.senderType) return false;
              if (a.senderId && b.senderId && a.senderId !== b.senderId) return false;
              if (!a.senderId && !b.senderId && a.senderDisplayName !== b.senderDisplayName) return false;
              const tA = new Date(a.clientSentAtUtc).getTime();
              const tB = new Date(b.clientSentAtUtc).getTime();
              return Number.isFinite(tA) && Number.isFinite(tB) && Math.abs(tB - tA) <= 3 * 60 * 1000;
            };
            const continuesPrevGroup = isSameSenderBurst(prevMsg, msg);
            const continuesNextGroup = isSameSenderBurst(msg, nextMsg);

            const parsedHandoff = parseShiftHandoffSummary(msg.contentText);
            if (parsedHandoff) {
              return (
                <View
                  key={msg.id}
                  nativeID={`msg-anchor-${msg.id}`}
                  testID={`shift-handoff-thread-card-${msg.id}`}
                  style={[
                    styles.handoffThreadCard,
                    isInternalNote && styles.handoffThreadCardInternal
                  ]}
                  onTouchStart={() => setPeekingMessageId(msg.id)}
                  onTouchEnd={() => setPeekingMessageId(null)}
                >
                  <View style={styles.handoffCardHeader}>
                    <View style={styles.handoffCardTitleGroup}>
                      {isLiveWebDom ? (
                        React.createElement(
                          'svg',
                          {
                            width: 15,
                            height: 15,
                            viewBox: '0 0 24 24',
                            fill: 'none',
                            stroke: isInternalNote ? c.warningText : brandLabelColor,
                            strokeWidth: 2,
                            strokeLinecap: 'round',
                            strokeLinejoin: 'round',
                            'aria-hidden': true
                          },
                          [
                            React.createElement('rect', { key: 'r1', width: 8, height: 4, x: 8, y: 2, rx: 1, ry: 1 }),
                            React.createElement('path', { key: 'p1', d: 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2' }),
                            React.createElement('path', { key: 'p2', d: 'M12 11h4' }),
                            React.createElement('path', { key: 'p3', d: 'M12 16h4' }),
                            React.createElement('path', { key: 'p4', d: 'M8 11h.01' }),
                            React.createElement('path', { key: 'p5', d: 'M8 16h.01' })
                          ]
                        )
                      ) : null}
                      <Text
                        style={[
                          styles.handoffCardTitle,
                          isInternalNote && styles.handoffCardTitleInternal
                        ]}
                      >
                        Shift Handoff Summary
                      </Text>
                    </View>

                    <View style={styles.handoffCardBadges}>
                      {isInternalNote ? (
                        <View style={styles.handoffInternalPill}>
                          <Text style={styles.handoffInternalPillText}>Staff Only</Text>
                        </View>
                      ) : null}
                      {parsedHandoff.generated ? (
                        <View style={styles.handoffTimePill}>
                          <Text style={styles.handoffTimePillText}>{parsedHandoff.generated}</Text>
                        </View>
                      ) : null}
                    </View>
                  </View>

                  {isObscured ? (
                    <Text style={[styles.handoffCardBodyText, styles.obscuredText]}>
                      ••••••••••••••••••••••••••••••••••••••••
                    </Text>
                  ) : (
                    <View style={styles.handoffCardBody}>
                      {(parsedHandoff.conversation || parsedHandoff.category) ? (
                        <View style={styles.handoffMetaGrid}>
                          {parsedHandoff.conversation ? (
                            <View style={styles.handoffMetaCell}>
                              <Text style={styles.handoffMetaLabel}>THREAD</Text>
                              <Text style={styles.handoffMetaValue} numberOfLines={1}>
                                {parsedHandoff.conversation}
                              </Text>
                            </View>
                          ) : null}
                          {parsedHandoff.category ? (
                            <View style={styles.handoffCategoryBadge}>
                              <Text style={styles.handoffCategoryText}>{parsedHandoff.category}</Text>
                            </View>
                          ) : null}
                        </View>
                      ) : null}

                      {parsedHandoff.careTeamMembers.length > 0 ? (
                        <View style={styles.handoffSection}>
                          <Text style={styles.handoffMetaLabel}>CARE TEAM</Text>
                          <View style={styles.handoffTeamChips}>
                            {parsedHandoff.careTeamMembers.map((member, mIdx) => (
                              <View key={`${member}-${mIdx}`} style={styles.handoffTeamChip}>
                                <Text style={styles.handoffTeamChipText} numberOfLines={1}>
                                  {member}
                                </Text>
                              </View>
                            ))}
                          </View>
                        </View>
                      ) : null}

                      <View style={styles.handoffSection}>
                        <Text style={styles.handoffMetaLabel}>PENDING CLINICAL ORDERS</Text>
                        {parsedHandoff.pendingOrders.length === 0 ? (
                          <View style={styles.handoffOrdersClearRow}>
                            <Text style={styles.handoffOrdersClearText}>None pending</Text>
                          </View>
                        ) : (
                          <View style={styles.handoffOrdersList}>
                            {parsedHandoff.pendingOrders.map((order, oIdx) => (
                              <View key={oIdx} style={styles.handoffOrderItem}>
                                <View style={styles.handoffOrderDot} />
                                <Text style={styles.handoffCardBodyText}>{order}</Text>
                              </View>
                            ))}
                          </View>
                        )}
                      </View>

                      {parsedHandoff.instructions ? (
                        <View style={styles.handoffInstructionsBox}>
                          <Text style={styles.handoffMetaLabel}>HANDOFF INSTRUCTIONS</Text>
                          <Text style={styles.handoffCardBodyText}>{parsedHandoff.instructions}</Text>
                        </View>
                      ) : null}
                    </View>
                  )}

                  <View style={styles.handoffCardFooter}>
                    <Text style={styles.handoffFooterMeta}>
                      {msg.senderDisplayName} •{' '}
                      {new Date(msg.clientSentAtUtc).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </Text>
                    {isMe && renderDeliveryState(msg)}
                  </View>
                </View>
              );
            }

            if (isInternalNote) {
              return (
                <View
                  key={msg.id}
                  nativeID={`msg-anchor-${msg.id}`}
                  style={styles.internalContainer}
                  onTouchStart={() => setPeekingMessageId(msg.id)}
                  onTouchEnd={() => setPeekingMessageId(null)}
                >
                  <View style={styles.internalHeader}>
                    {renderInternalLockGlyph()}
                    <Text style={styles.internalHeaderText}>
                      Private Staff Note (Care Team Only)
                    </Text>
                  </View>
                  <Text style={[styles.internalText, isObscured && styles.obscuredText]}>
                    {isObscured
                      ? '••••••••••••••••••••••••••••••••••••••••'
                      : renderFormattedMessageText(msg.contentText, true)}
                  </Text>
                  <Text style={styles.internalMeta}>
                    {msg.senderDisplayName} •{' '}
                    {new Date(msg.clientSentAtUtc).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </Text>
                </View>
              );
            }

            const showIncomingAvatarRow = !isMe && Boolean(renderSenderAvatar);
            const bubbleBody = (
              <>
                {!isMe && !continuesPrevGroup && (
                  <View style={styles.senderHeaderRow}>
                    <Text style={styles.senderName}>{msg.senderDisplayName}</Text>
                    {msg.senderRole ? (
                      <Text style={styles.senderRole}>· {msg.senderRole}</Text>
                    ) : null}
                  </View>
                )}

                <View style={[styles.bubble, isMe ? styles.bubbleMe : styles.bubbleOther]}>
                  <Text
                    style={[
                      isMe ? styles.bubbleTextMe : styles.bubbleTextOther,
                      isObscured && styles.obscuredText
                    ]}
                  >
                    {isObscured
                      ? '••••••••••••••••••••••••'
                      : renderFormattedMessageText(msg.contentText, false)}
                  </Text>

                  {/* Attachments */}
                  {msg.attachments && msg.attachments.length > 0 && (() => {
                    const imageAtts = msg.attachments.filter((a) => isImageAttachment(a));
                    const nonImageAtts = msg.attachments.filter((a) => !isImageAttachment(a));
                    const useImageGrid = imageAtts.length >= 2;
                    const renderImageAttachmentCard = (att: ThreadAttachment, compactGrid: boolean) => {
                      const attKey = att.attachmentId ?? att.fileKey;
                      const isBlocked = att.isClean === false || isObscured;
                      const loadedThumb = onDemandPreviews[attKey];
                      const isLoadingThumb = Boolean(loadingPreviewKeys[attKey]);
                      const handleImagePress = () => {
                        if (isBlocked) return;
                        if (onOpenAttachment) {
                          onOpenAttachment(att, msg);
                          return;
                        }
                        if (!loadedThumb?.uri && loadAttachmentPreview) {
                          void handleLoadOnDemandPreview(att);
                        }
                      };
                      return (
                        <View
                          key={attKey}
                          testID={`image-attachment-bubble-${attKey}`}
                          style={[
                            styles.imageBubbleCard,
                            compactGrid && styles.imageBubbleCardGrid,
                            isMe ? styles.attachmentChipMe : styles.attachmentChipOther
                          ]}
                        >
                          {loadedThumb?.uri && !isObscured ? (
                            <TouchableOpacity
                              style={styles.imageThumbFrame}
                              disabled={isBlocked || (!onOpenAttachment && !loadAttachmentPreview)}
                              onPress={handleImagePress}
                              accessibilityRole="button"
                              accessibilityLabel={`Open attachment ${att.fileName}`}
                            >
                              {isLiveWebDom || !RNImage ? (
                                React.createElement('img', {
                                  src: loadedThumb.uri,
                                  alt: att.fileName,
                                  style: {
                                    width: '100%',
                                    height: compactGrid ? 112 : undefined,
                                    maxHeight: compactGrid ? 112 : 200,
                                    objectFit: 'cover',
                                    borderRadius: radiusScale.sm,
                                    display: 'block',
                                    cursor: 'pointer'
                                  }
                                })
                              ) : (
                                <RNImage
                                  source={{ uri: loadedThumb.uri }}
                                  style={[
                                    styles.imageThumbNative,
                                    compactGrid && styles.imageThumbNativeGrid
                                  ]}
                                  resizeMode="cover"
                                  accessibilityLabel={att.fileName}
                                />
                              )}
                            </TouchableOpacity>
                          ) : (
                            <TouchableOpacity
                              style={[
                                styles.imagePlaceholderFrame,
                                compactGrid && styles.imagePlaceholderFrameGrid
                              ]}
                              disabled={isBlocked || isLoadingThumb}
                              onPress={handleImagePress}
                              accessibilityRole="button"
                              accessibilityLabel={`Open attachment ${att.fileName}`}
                            >
                              {isLoadingThumb ? (
                                <ActivityIndicator size="small" color={c.primary} />
                              ) : isLiveWebDom ? (
                                React.createElement(
                                  'svg',
                                  {
                                    width: compactGrid ? 20 : 24,
                                    height: compactGrid ? 20 : 24,
                                    viewBox: '0 0 24 24',
                                    fill: 'none',
                                    stroke: brandLabelColor,
                                    strokeWidth: 1.8,
                                    strokeLinecap: 'round',
                                    strokeLinejoin: 'round',
                                    'aria-hidden': true
                                  },
                                  [
                                    React.createElement('rect', { key: 'r', x: 3, y: 3, width: 18, height: 18, rx: 2, ry: 2 }),
                                    React.createElement('circle', { key: 'c', cx: 9, cy: 9, r: 2 }),
                                    React.createElement('path', { key: 'p', d: 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21' })
                                  ]
                                )
                              ) : (
                                <View style={styles.imageNativeBadge}>
                                  <Text style={styles.imageNativeBadgeText}>IMG</Text>
                                </View>
                              )}
                              <Text style={styles.imagePlaceholderLabel} numberOfLines={1}>
                                {isObscured
                                  ? '[Hidden photo]'
                                  : isLoadingThumb
                                    ? 'Loading...'
                                    : compactGrid
                                      ? 'Photo'
                                      : 'Photo • Tap to preview'}
                              </Text>
                            </TouchableOpacity>
                          )}

                          <View style={styles.imageBubbleFooter}>
                            <View style={styles.attachmentInfo}>
                              <Text
                                style={[styles.attachmentName, isObscured && styles.obscuredText]}
                                numberOfLines={1}
                              >
                                {isObscured ? '[Hidden image]' : att.fileName}
                              </Text>
                              <Text style={styles.attachmentMeta}>
                                {formatAttachmentSize(att.sizeBytes)}
                                {att.isClean === false ? ' • Pending scan' : ''}
                              </Text>
                            </View>
                          </View>
                        </View>
                      );
                    };

                    return (
                      <View style={styles.attachmentsList} testID="message-attachments-list">
                        {useImageGrid ? (
                          <View style={styles.imageGridContainer} testID="message-image-grid">
                            {imageAtts.map((att) => renderImageAttachmentCard(att, true))}
                          </View>
                        ) : (
                          imageAtts.map((att) => renderImageAttachmentCard(att, false))
                        )}
                        {nonImageAtts.map((att) => {
                          const attKey = att.attachmentId ?? att.fileKey;
                          const isBlocked = att.isClean === false || isObscured;

                          // 1. Voice Recording Attachment -> Waveform Bubble with Exact-Duration On-Demand Playback
                          if (isAudioAttachment(att)) {
                          const waveformBars =
                            decodedWaveformsByKey[attKey] ?? buildDeterministicWaveform(attKey, 24);
                          const isPlaying = playingAudioKey === attKey;
                          const isLoadingAudio = Boolean(loadingPreviewKeys[attKey]);
                          const progress = audioProgressByKey[attKey] ?? 0;
                          const totalDurationSec =
                            audioDurationByKey[attKey] ?? extractVoiceDurationSeconds(att.fileName);
                          const elapsedSec = audioCurrentTimeByKey[attKey] ?? 0;
                          const durationDisplay =
                            totalDurationSec !== null && totalDurationSec > 0
                              ? isPlaying || progress > 0
                                ? `${formatDurationLabel(elapsedSec)} / ${formatDurationLabel(totalDurationSec)}`
                                : `Voice • ${formatDurationLabel(totalDurationSec)}`
                              : isPlaying || elapsedSec > 0
                                ? `Voice • ${formatDurationLabel(elapsedSec)}`
                                : 'Voice message';
                          return (
                            <View
                              key={attKey}
                              testID={`voice-message-bubble-${attKey}`}
                              style={[
                                styles.voiceBubbleCard,
                                isMe ? styles.attachmentChipMe : styles.attachmentChipOther
                              ]}
                            >
                              <TouchableOpacity
                                style={[styles.voicePlayButton, isPlaying && styles.voicePlayButtonActive]}
                                disabled={isBlocked || isLoadingAudio}
                                onPress={() => {
                                  void handleTogglePlayVoice(att, msg);
                                }}
                                accessibilityRole="button"
                                accessibilityLabel={
                                  isPlaying
                                    ? `Pause voice message ${att.fileName}`
                                    : `Play voice message ${att.fileName}`
                                }
                              >
                                {isLoadingAudio ? (
                                  <ActivityIndicator size="small" color={c.onPrimary} />
                                ) : isLiveWebDom ? (
                                  React.createElement(
                                    'svg',
                                    {
                                      width: 14,
                                      height: 14,
                                      viewBox: '0 0 24 24',
                                      fill: c.onPrimary,
                                      stroke: 'none',
                                      'aria-hidden': true
                                    },
                                    isPlaying
                                      ? [
                                          React.createElement('rect', { key: 'b1', x: 6, y: 4, width: 4, height: 16, rx: 1 }),
                                          React.createElement('rect', { key: 'b2', x: 14, y: 4, width: 4, height: 16, rx: 1 })
                                        ]
                                      : [
                                          React.createElement('polygon', { key: 'p1', points: '6 4 20 12 6 20 6 4' })
                                        ]
                                  )
                                ) : (
                                  <Text style={styles.voicePlayGlyph}>{isPlaying ? '||' : 'Play'}</Text>
                                )}
                              </TouchableOpacity>

                              <View style={styles.voiceWaveColumn}>
                                <View style={styles.voiceWaveRow} testID={`voice-message-waveform-${attKey}`}>
                                  {waveformBars.map((amp, barIdx) => {
                                    const barRatio = (barIdx + 0.5) / waveformBars.length;
                                    const isPlayed = progress > 0 && barRatio <= progress;
                                    return (
                                      <TouchableOpacity
                                        key={barIdx}
                                        activeOpacity={0.75}
                                        disabled={isBlocked || audioKeyRef.current !== attKey}
                                        onPress={() => handleSeekVoice(att, barRatio)}
                                        style={styles.voiceWaveBarHit}
                                      >
                                        <View
                                          style={[
                                            styles.voiceWaveBar,
                                            { height: Math.max(4, Math.round(amp * 22)) },
                                            isPlayed ? styles.voiceWaveBarPlayed : styles.voiceWaveBarIdle
                                          ]}
                                        />
                                      </TouchableOpacity>
                                    );
                                  })}
                                </View>
                                <Text style={styles.attachmentMeta} numberOfLines={1}>
                                  {isObscured
                                    ? '[Hidden voice message]'
                                    : `${durationDisplay} • ${formatAttachmentSize(att.sizeBytes)}${att.isClean === false ? ' • Pending scan' : ''}`}
                                </Text>
                              </View>
                            </View>
                          );
                        }

                        // 3. Document / Non-Image Attachment -> Distinct MIME-Type Icon + Filename + Download Action
                        const docKind = getDocumentMimeKind(att);
                        const docBadge = getDocumentMimeBadgeLabel(docKind);
                        return (
                          <View
                            key={attKey}
                            testID={`document-attachment-bubble-${attKey}`}
                            style={[
                              styles.attachmentChip,
                              isMe ? styles.attachmentChipMe : styles.attachmentChipOther
                            ]}
                          >
                            <TouchableOpacity
                              style={[
                                styles.docMainPressable,
                                isMe ? styles.docMainSurfaceMe : styles.docMainSurfaceOther
                              ]}
                              disabled={!onOpenAttachment || isBlocked}
                              onPress={() => onOpenAttachment?.(att, msg)}
                              accessibilityRole="button"
                              accessibilityLabel={`Open attachment ${att.fileName}`}
                            >
                              <View
                                style={[
                                  styles.docMimeIconBox,
                                  docKind === 'pdf' && styles.docMimeIconPdf,
                                  docKind === 'spreadsheet' && styles.docMimeIconSheet,
                                  docKind === 'word' && styles.docMimeIconWord
                                ]}
                              >
                                {isLiveWebDom ? (
                                  React.createElement(
                                    'svg',
                                    {
                                      width: 15,
                                      height: 15,
                                      viewBox: '0 0 24 24',
                                      fill: 'none',
                                      stroke:
                                        docKind === 'pdf'
                                          ? c.emergencyText
                                          : docKind === 'spreadsheet'
                                            ? c.successText
                                            : brandLabelColor,
                                      strokeWidth: 2,
                                      strokeLinecap: 'round',
                                      strokeLinejoin: 'round',
                                      'aria-hidden': true
                                    },
                                    docKind === 'spreadsheet'
                                      ? [
                                          React.createElement('rect', { key: 'r', x: 3, y: 3, width: 18, height: 18, rx: 2 }),
                                          React.createElement('path', { key: 'p1', d: 'M3 9h18' }),
                                          React.createElement('path', { key: 'p2', d: 'M3 15h18' }),
                                          React.createElement('path', { key: 'p3', d: 'M9 3v18' })
                                        ]
                                      : [
                                          React.createElement('path', { key: 'p1', d: 'M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z' }),
                                          React.createElement('polyline', { key: 'p2', points: '14 2 14 8 20 8' }),
                                          React.createElement('line', { key: 'l1', x1: 8, y1: 13, x2: 16, y2: 13 }),
                                          React.createElement('line', { key: 'l2', x1: 8, y1: 17, x2: 13, y2: 17 })
                                        ]
                                  )
                                ) : null}
                                <Text
                                  style={[
                                    styles.docMimeBadgeText,
                                    docKind === 'pdf' && styles.docMimeBadgeTextPdf,
                                    docKind === 'spreadsheet' && styles.docMimeBadgeTextSheet
                                  ]}
                                >
                                  {docBadge}
                                </Text>
                              </View>

                              <View style={styles.attachmentInfo}>
                                <Text
                                  style={[styles.attachmentName, isObscured && styles.obscuredText]}
                                  numberOfLines={1}
                                >
                                  {isObscured ? '[Hidden attachment]' : att.fileName}
                                </Text>
                                <Text style={styles.attachmentMeta}>
                                  {formatAttachmentSize(att.sizeBytes)}
                                  {att.isClean === false ? ' • Pending scan' : ''}
                                </Text>
                              </View>
                            </TouchableOpacity>

                            {!isBlocked && (onDownloadAttachment || onOpenAttachment) && (
                              <TouchableOpacity
                                testID={`btn-download-doc-${attKey}`}
                                style={styles.docDownloadBtn}
                                onPress={() => {
                                  if (onDownloadAttachment) {
                                    void onDownloadAttachment(att, msg);
                                  } else {
                                    onOpenAttachment?.(att, msg);
                                  }
                                }}
                                accessibilityRole="button"
                                accessibilityLabel={`Download ${att.fileName}`}
                              >
                                {isLiveWebDom ? (
                                  React.createElement(
                                    'svg',
                                    {
                                      width: 14,
                                      height: 14,
                                      viewBox: '0 0 24 24',
                                      fill: 'none',
                                      stroke: brandLabelColor,
                                      strokeWidth: 2,
                                      strokeLinecap: 'round',
                                      strokeLinejoin: 'round',
                                      'aria-hidden': true
                                    },
                                    [
                                      React.createElement('path', { key: 'p1', d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }),
                                      React.createElement('polyline', { key: 'p2', points: '7 10 12 15 17 10' }),
                                      React.createElement('line', { key: 'l1', x1: 12, y1: 15, x2: 12, y2: 3 })
                                    ]
                                  )
                                ) : (
                                  <Text style={styles.docDownloadGlyph}>↓</Text>
                                )}
                              </TouchableOpacity>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  );
                })()}

                  {/* Acknowledgement Action ("Understood") */}
                  {msg.requiresAcknowledgement && (
                    <View style={styles.ackBox}>
                      {msg.isAcknowledged ? (
                        <Text style={styles.ackConfirmedText}>
                          Understood by {msg.acknowledgedByName ?? 'recipient'}
                        </Text>
                      ) : onAcknowledgeMessage && !isMe ? (
                        <TouchableOpacity
                          style={styles.ackButton}
                          onPress={() => onAcknowledgeMessage(msg.id)}
                          accessibilityLabel="Acknowledge message as understood"
                        >
                          <Text style={styles.ackButtonText}>Mark as Understood</Text>
                        </TouchableOpacity>
                      ) : (
                        <Text style={styles.ackPendingText}>Awaiting acknowledgement</Text>
                      )}
                    </View>
                  )}

                  <View style={styles.metaRow}>
                    <Text style={isMe ? styles.timeTextMe : styles.timeTextOther}>
                      {new Date(msg.clientSentAtUtc).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </Text>
                    {isMe && renderDeliveryState(msg)}
                  </View>
                </View>
              </>
            );

            return (
              <View
                key={msg.id}
                nativeID={`msg-anchor-${msg.id}`}
                onLayout={(ev: any) => {
                  const h = ev?.nativeEvent?.layout?.height;
                  if (typeof h === 'number' && h > 0) {
                    measuredHeightsRef.current[msg.id] = Math.ceil(h) + 12;
                  }
                }}
                style={[
                  styles.bubbleWrapper,
                  continuesNextGroup && styles.bubbleWrapperGrouped,
                  isMe ? styles.bubbleWrapperMe : styles.bubbleWrapperOther
                ]}
                onTouchStart={() => setPeekingMessageId(msg.id)}
                onTouchEnd={() => setPeekingMessageId(null)}
              >
                {showIncomingAvatarRow ? (
                  <View style={styles.incomingBubbleRow}>
                    <View style={styles.incomingAvatarSlot} testID={`msg-avatar-${msg.id}`}>
                      {!continuesPrevGroup ? renderSenderAvatar?.(msg) : null}
                    </View>
                    <View style={styles.incomingBubbleCol}>{bubbleBody}</View>
                  </View>
                ) : (
                  bubbleBody
                )}
              </View>
            );
          })}

          {bottomSpacerHeight > 0 ? (
            <View
              testID="virtual-spacer-bottom"
              style={{ height: bottomSpacerHeight }}
            />
          ) : null}
          </ScrollView>
        </View>
      )}

      {/* Floating Jump to New Messages Pill */}
      {showNewMessagesPill && (
        <View
          style={[
            styles.newMessagesPillContainer,
            isDockedComposer && styles.newMessagesPillContainerDocked,
            !isDockedComposer &&
              !effectiveReadOnly &&
              Boolean(composerTopSlot) &&
              styles.newMessagesPillContainerWithTopSlot
          ]}
          pointerEvents="box-none"
        >
          <TouchableOpacity
            style={styles.newMessagesPill}
            onPress={() => scrollToBottom(true)}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Scroll to new messages"
          >
            <Text style={styles.newMessagesPillText}>New messages</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Input Bar or Archived Read-Only Banner */}
      {effectiveReadOnly ? (
        readOnlyBanner !== undefined && readOnlyBanner !== null ? (
          typeof readOnlyBanner === 'string' || typeof readOnlyBanner === 'number' ? (
            <View
              style={styles.archivedBanner}
              testID="message-thread-archived-banner"
              accessibilityRole="text"
            >
              <Text style={styles.archivedBannerText}>{readOnlyBanner}</Text>
            </View>
          ) : (
            readOnlyBanner
          )
        ) : (
          <View
            style={styles.archivedBanner}
            testID="message-thread-archived-banner"
            accessibilityRole="text"
          >
            <Text style={styles.archivedBannerText}>
              {archivedBannerText ?? 'This conversation is closed and archived. Message history is read-only.'}
            </Text>
          </View>
        )
      ) : (
        <View
          style={[
            styles.inputContainer,
            isDockedComposer && styles.inputContainerDocked,
            isDockedComposer && { paddingBottom: Math.max(composerBottomInset, spaceScale.sm) }
          ]}
          pointerEvents={isDockedComposer ? undefined : 'box-none'}
        >
          {/* Quick-reply pills floating directly above the composer box (auto-hides while typing or recording) */}
          {composerTopSlot &&
          !isEmojiPickerOpen &&
          !isRecordingVoice &&
          !inputText.trim() &&
          pendingAttachments.length === 0 ? (
            <View style={styles.composerTopSlotWrap} testID="composer-top-slot">
              {composerTopSlot}
            </View>
          ) : null}

          {isEmojiPickerOpen && enableEmojiPicker !== false && !isRecordingVoice ? (
            <View style={styles.emojiPickerCard} testID="composer-emoji-picker">
              <View style={styles.emojiPickerHeader}>
                <View style={styles.emojiCategoryTabs}>
                  {EMOJI_CATEGORIES.map((cat) => {
                    const isCatActive = activeEmojiCategory === cat.id;
                    return (
                      <TouchableOpacity
                        key={cat.id}
                        testID={`emoji-category-${cat.id}`}
                        style={[
                          styles.emojiCategoryTab,
                          isCatActive && styles.emojiCategoryTabActive
                        ]}
                        onPress={() => setActiveEmojiCategory(cat.id)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isCatActive }}
                        accessibilityLabel={`${cat.label} emojis`}
                      >
                        <Text
                          style={[
                            styles.emojiCategoryTabText,
                            isCatActive && styles.emojiCategoryTabTextActive
                          ]}
                        >
                          {cat.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <TouchableOpacity
                  testID="composer-emoji-close"
                  style={styles.emojiPickerCloseBtn}
                  onPress={() => setIsEmojiPickerOpen(false)}
                  accessibilityRole="button"
                  accessibilityLabel="Close emoji picker"
                >
                  <Text style={styles.pendingAttachmentRemoveText}>×</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.emojiGrid}>
                {COMPOSER_EMOJIS.filter((item) => item.category === activeEmojiCategory).map((item) => (
                  <TouchableOpacity
                    key={item.id}
                    testID={`emoji-option-${item.id}`}
                    style={styles.emojiCellBtn}
                    onPress={() => handleInsertEmoji(item.char)}
                    accessibilityRole="button"
                    accessibilityLabel={item.label}
                  >
                    <Text style={styles.emojiCellGlyph}>{item.char}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ) : null}

          {/* Unified Floating Message Input Box Container (messages scroll cleanly behind it with breathing room) */}
          <View
            testID="message-composer-box"
            style={[
              styles.composerBox,
              isDockedComposer && styles.composerBoxDocked,
              isInputFocused && !isInternal && styles.composerBoxFocused,
              isInternal && styles.composerBoxInternal,
              isRecordingVoice && styles.composerBoxRecording
            ]}
          >
            {pendingAttachments.length > 0 && (
              <View style={styles.pendingAttachmentsRow} testID="pending-attachments-row">
                <View style={styles.pendingAttachmentCountBadge} testID="pending-attachments-count">
                  <Text style={styles.pendingAttachmentCountText}>
                    {pendingAttachments.length}/{maxAttachments}
                  </Text>
                </View>
                {pendingAttachments.map((att) => {
                  const isEditing = allowAttachmentRename && editingAttachmentKey === att.fileKey;
                  const { extension } = splitAttachmentFileName(att.fileName);

                  if (isEditing) {
                    const maxBaseLength = Math.max(1, MAX_ATTACHMENT_FILENAME_LENGTH - extension.length);
                    return (
                      <View
                        key={att.fileKey}
                        style={[styles.pendingAttachmentPill, styles.pendingAttachmentPillEditing]}
                        testID={`pending-attachment-editing-${att.fileKey}`}
                      >
                        <TextInput
                          testID="input-rename-attachment"
                          style={styles.pendingAttachmentInput}
                          value={editingAttachmentDraft}
                          onChangeText={setEditingAttachmentDraft}
                          placeholder="File name"
                          placeholderTextColor={c.textMuted}
                          maxLength={maxBaseLength}
                          autoFocus
                          onKeyPress={(e) => handleRenameKeyPress(e, att.fileKey)}
                          onSubmitEditing={() => handleConfirmRenamePendingAttachment(att.fileKey)}
                          returnKeyType="done"
                          accessibilityLabel={`Edit filename for ${att.fileName}`}
                        />
                        {extension ? (
                          <Text style={styles.pendingAttachmentExt} testID="rename-attachment-ext">
                            {extension}
                          </Text>
                        ) : null}
                        <TouchableOpacity
                          testID="btn-save-attachment-rename"
                          onPress={() => handleConfirmRenamePendingAttachment(att.fileKey)}
                          accessibilityRole="button"
                          accessibilityLabel={`Save filename for ${att.fileName}`}
                          style={styles.pendingAttachmentSaveBtn}
                        >
                          <Text style={styles.pendingAttachmentSaveText}>Save</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          testID="btn-cancel-attachment-rename"
                          onPress={handleCancelRenamePendingAttachment}
                          accessibilityRole="button"
                          accessibilityLabel={`Cancel renaming ${att.fileName}`}
                          style={styles.pendingAttachmentRemove}
                        >
                          <Text style={styles.pendingAttachmentRemoveText}>×</Text>
                        </TouchableOpacity>
                      </View>
                    );
                  }

                  return (
                    <View key={att.fileKey} style={styles.pendingAttachmentPill}>
                      {allowAttachmentRename ? (
                        <TouchableOpacity
                          style={styles.pendingAttachmentNameButton}
                          onPress={() => handleStartRenamePendingAttachment(att)}
                          accessibilityRole="button"
                          accessibilityLabel={`Rename attachment ${att.fileName}`}
                        >
                          <Text style={styles.pendingAttachmentText} numberOfLines={1}>
                            {att.fileName}
                          </Text>
                        </TouchableOpacity>
                      ) : (
                        <Text style={styles.pendingAttachmentText} numberOfLines={1}>
                          {att.fileName}
                        </Text>
                      )}
                      {allowAttachmentRename && (
                        <TouchableOpacity
                          testID={`btn-rename-attachment-${att.fileKey}`}
                          onPress={() => handleStartRenamePendingAttachment(att)}
                          accessibilityRole="button"
                          accessibilityLabel={`Rename attachment ${att.fileName}`}
                          style={styles.pendingAttachmentRenameBtn}
                        >
                          {renderRenameIcon ? (
                            renderRenameIcon()
                          ) : isLiveWebDom ? (
                            React.createElement(
                              'svg',
                              {
                                width: 12,
                                height: 12,
                                viewBox: '0 0 24 24',
                                fill: 'none',
                                stroke: brandLabelColor,
                                strokeWidth: 2,
                                strokeLinecap: 'round',
                                strokeLinejoin: 'round',
                                'aria-hidden': true
                              },
                              [
                                React.createElement('path', {
                                  key: 'p1',
                                  d: 'M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z'
                                }),
                                React.createElement('path', {
                                  key: 'p2',
                                  d: 'm15 5 4 4'
                                })
                              ]
                            )
                          ) : (
                            <Text style={styles.pendingAttachmentRenameText}>Edit</Text>
                          )}
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        onPress={() => handleRemovePendingAttachment(att.fileKey)}
                        accessibilityLabel={`Remove attachment ${att.fileName}`}
                        style={styles.pendingAttachmentRemove}
                      >
                        <Text style={styles.pendingAttachmentRemoveText}>×</Text>
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </View>
            )}

            {isRecordingVoice ? (
              renderRecordingControls ? (
                renderRecordingControls({
                  durationSec: recordingDurationSec,
                  waveform: recordingWaveform && recordingWaveform.length > 0 ? recordingWaveform : buildDeterministicWaveform('live', 20),
                  isUploading: isUploadingVoice,
                  onCancel: () => onCancelVoiceRecording?.(),
                  onStop: () => {
                    void handleStopAndAttachVoice();
                  }
                })
              ) : (
                <View style={styles.recordingBar} testID="live-recording-bar">
                  <TouchableOpacity
                    style={styles.recordingCancelBtn}
                    onPress={() => onCancelVoiceRecording?.()}
                    disabled={isUploadingVoice}
                    accessibilityRole="button"
                    accessibilityLabel="Cancel voice recording"
                  >
                    <Text style={styles.recordingCancelText}>×</Text>
                  </TouchableOpacity>

                  <View style={styles.recordingDot} />
                  <Text style={styles.recordingTimerText}>{formatDurationLabel(recordingDurationSec)}</Text>

                  <View style={styles.liveWaveformRow} testID="live-recording-waveform">
                    {(recordingWaveform && recordingWaveform.length > 0
                      ? recordingWaveform
                      : buildDeterministicWaveform('live', 18)
                    ).map((level, i) => (
                      <View
                        key={i}
                        style={[
                          styles.liveWaveformBar,
                          { height: Math.max(4, Math.round(Math.max(0.15, Math.min(1, level)) * 22)) }
                        ]}
                      />
                    ))}
                  </View>

                  <TouchableOpacity
                    style={styles.recordingStopBtn}
                    onPress={() => {
                      void handleStopAndAttachVoice();
                    }}
                    disabled={isUploadingVoice}
                    accessibilityRole="button"
                    accessibilityLabel="Stop and attach voice message"
                  >
                    {isUploadingVoice ? (
                      <ActivityIndicator size="small" color={c.onPrimary} />
                    ) : (
                      <Text style={styles.recordingStopText}>Done</Text>
                    )}
                  </TouchableOpacity>
                </View>
              )
            ) : (
              <View style={styles.composerContentStack}>
                <TextInput
                  ref={inputRef}
                  style={[
                    styles.input,
                    isInternal && styles.inputInternal,
                    { height: inputHeight },
                    isLiveWebDom
                      ? ({
                          overflowY: inputHeight >= MAX_INPUT_HEIGHT ? 'auto' : 'hidden',
                          resize: 'none',
                        } as any)
                      : undefined
                  ]}
                  value={inputText}
                  onChangeText={setInputText}
                  onSelectionChange={(e: any) => {
                    const sel = e?.nativeEvent?.selection;
                    if (sel && typeof sel.start === 'number' && typeof sel.end === 'number') {
                      inputSelectionRef.current = { start: sel.start, end: sel.end };
                    }
                  }}
                  onContentSizeChange={(e: any) => {
                    if (isLiveWebDom) return;
                    const h = e?.nativeEvent?.contentSize?.height;
                    if (typeof h === 'number' && Number.isFinite(h)) {
                      setInputHeight(Math.max(MIN_INPUT_HEIGHT, Math.min(MAX_INPUT_HEIGHT, Math.ceil(h))));
                    }
                  }}
                  onFocus={() => setIsInputFocused(true)}
                  onBlur={() => setIsInputFocused(false)}
                  placeholder={isInternal ? 'Type internal note for care team...' : 'Type message...'}
                  placeholderTextColor={c.textMuted}
                  multiline
                  numberOfLines={1}
                  onKeyPress={handleKeyPress}
                  onSubmitEditing={handleSend}
                  blurOnSubmit={false}
                  accessibilityLabel="Message input field"
                />

                <View style={styles.composerBottomBar} testID="message-composer-toolbar">
                  <View style={styles.composerBottomLeft}>
                    {onPickAttachment &&
                      (renderAttachButton ? (
                        renderAttachButton({
                          onPress: handlePickAttachment,
                          disabled: isPickingAttachment || isSubmitting || pendingAttachments.length >= maxAttachments,
                          loading: isPickingAttachment
                        })
                      ) : (
                        <TouchableOpacity
                          style={[
                            styles.attachButton,
                            (isPickingAttachment || pendingAttachments.length >= maxAttachments) &&
                              styles.sendButtonDisabled
                          ]}
                          onPress={handlePickAttachment}
                          disabled={
                            isPickingAttachment ||
                            isSubmitting ||
                            pendingAttachments.length >= maxAttachments
                          }
                          accessibilityRole="button"
                          accessibilityLabel="Attach file"
                        >
                          <Text style={styles.attachButtonText}>{isPickingAttachment ? '...' : '+'}</Text>
                        </TouchableOpacity>
                      ))}

                    {canWriteInternalNotes &&
                      (renderInternalToggle ? (
                        renderInternalToggle({
                          isInternal,
                          onToggle: () => setIsInternal((prev) => !prev)
                        })
                      ) : (
                        <TouchableOpacity
                          style={[styles.internalToggle, isInternal && styles.internalToggleActive]}
                          onPress={() => setIsInternal((prev) => !prev)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isInternal }}
                          accessibilityLabel="Toggle internal staff note"
                        >
                          <Text style={[styles.internalToggleText, isInternal && styles.internalToggleTextActive]}>
                            {isInternal ? 'Internal Note (Staff Only)' : 'Note'}
                          </Text>
                        </TouchableOpacity>
                      ))}
                  </View>

                  <View style={styles.composerBottomRight}>
                    {enableEmojiPicker !== false ? (
                      <TouchableOpacity
                        testID="composer-emoji-button"
                        style={[styles.emojiButton, isEmojiPickerOpen && styles.emojiButtonActive]}
                        onPress={() => setIsEmojiPickerOpen((prev) => !prev)}
                        disabled={isSubmitting}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: isEmojiPickerOpen }}
                        accessibilityLabel="Insert emoji"
                      >
                        {renderEmojiIcon ? (
                          renderEmojiIcon(isEmojiPickerOpen)
                        ) : isLiveWebDom ? (
                          React.createElement(
                            'svg',
                            {
                              width: 18,
                              height: 18,
                              viewBox: '0 0 24 24',
                              fill: 'none',
                              stroke: isEmojiPickerOpen ? brandLabelColor : c.textSecondary,
                              strokeWidth: 2,
                              strokeLinecap: 'round',
                              strokeLinejoin: 'round',
                              'aria-hidden': true
                            },
                            [
                              React.createElement('circle', { key: 'c1', cx: 12, cy: 12, r: 10 }),
                              React.createElement('path', { key: 'p1', d: 'M8 14s1.5 2 4 2 4-2 4-2' }),
                              React.createElement('line', { key: 'l1', x1: 9, y1: 9, x2: 9.01, y2: 9 }),
                              React.createElement('line', { key: 'l2', x1: 15, y1: 9, x2: 15.01, y2: 9 })
                            ]
                          )
                        ) : (
                          <Text style={styles.emojiFallbackGlyph}>:)</Text>
                        )}
                      </TouchableOpacity>
                    ) : null}

                    {hasContentToSend ? (
                      renderSendButton ? (
                        renderSendButton({
                          onPress: handleSend,
                          disabled: isSendDisabled
                        })
                      ) : (
                        (() => {
                          const usesTextSendFallback = !renderSendIcon && !isLiveWebDom;
                          return (
                            <TouchableOpacity
                              style={[
                                styles.sendButton,
                                usesTextSendFallback && styles.sendButtonTextFallback,
                                isSendDisabled && styles.sendButtonDisabled
                              ]}
                              onPress={handleSend}
                              disabled={isSendDisabled}
                              accessibilityRole="button"
                              accessibilityState={{ disabled: isSendDisabled }}
                              accessibilityLabel="Send message"
                            >
                              {renderSendIcon ? (
                                renderSendIcon()
                              ) : isLiveWebDom ? (
                                React.createElement(
                                  'svg',
                                  {
                                    width: 15,
                                    height: 15,
                                    viewBox: '0 0 24 24',
                                    fill: 'none',
                                    stroke: c.onPrimary,
                                    strokeWidth: 2,
                                    strokeLinecap: 'round',
                                    strokeLinejoin: 'round',
                                    'aria-hidden': true
                                  },
                                  [
                                    React.createElement('path', { key: 'p1', d: 'm22 2-7 20-4-9-9-4Z' }),
                                    React.createElement('path', { key: 'p2', d: 'M22 2 11 13' })
                                  ]
                                )
                              ) : (
                                <Text style={styles.sendButtonText}>Send</Text>
                              )}
                            </TouchableOpacity>
                          );
                        })()
                      )
                    ) : onStartVoiceRecording ? (
                      renderVoiceButton ? (
                        renderVoiceButton({
                          onPress: () => {
                            void onStartVoiceRecording();
                          },
                          disabled: isSubmitting || isUploadingVoice
                        })
                      ) : (
                        <TouchableOpacity
                          style={styles.voiceRecordButton}
                          onPress={() => {
                            void onStartVoiceRecording();
                          }}
                          disabled={isSubmitting || isUploadingVoice}
                          accessibilityRole="button"
                          accessibilityLabel="Record voice message"
                        >
                          {isLiveWebDom ? (
                            React.createElement(
                              'svg',
                              {
                                width: 16,
                                height: 16,
                                viewBox: '0 0 24 24',
                                fill: 'none',
                                stroke: c.textSecondary,
                                strokeWidth: 2,
                                strokeLinecap: 'round',
                                strokeLinejoin: 'round',
                                'aria-hidden': true
                              },
                              [
                                React.createElement('path', { key: 'p1', d: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z' }),
                                React.createElement('path', { key: 'p2', d: 'M19 10v2a7 7 0 0 1-14 0v-2' }),
                                React.createElement('line', { key: 'l1', x1: 12, y1: 19, x2: 12, y2: 22 })
                              ]
                            )
                          ) : (
                            <Text style={styles.attachButtonText}>Mic</Text>
                          )}
                        </TouchableOpacity>
                      )
                    ) : null}
                  </View>
                </View>
              </View>
            )}
          </View>
        </View>
      )}
    </View>
  );
};

type ResolvedCommsColors = Record<keyof typeof lightColors, string>;

function hexToRgba(color: string, alpha: number): string {
  const clean = (color || '').trim();
  const match = clean.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!match) return color;
  let hex = match[1];
  if (hex.length === 3) {
    hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  }
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function isDarkHexColor(color: string): boolean {
  const clean = (color || '').trim();
  const match = clean.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!match) return false;
  let hex = match[1];
  if (hex.length === 3) {
    hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  }
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.4;
}

function createStyles(
  c: ResolvedCommsColors,
  s: ReturnType<typeof createShadows>,
  brandLabelColor: string
) {
  const isDarkSurface = isDarkHexColor(c.surface);
  const bubbleMeBg = hexToRgba(c.primary, isDarkSurface ? 0.14 : 0.08);
  const bubbleMeBorder = hexToRgba(c.primaryBorder, isDarkSurface ? 0.55 : 0.65);
  const bubbleOtherBg = hexToRgba(c.surface, isDarkSurface ? 0.52 : 0.68);
  const bubbleOtherBorder = hexToRgba(c.border, isDarkSurface ? 0.6 : 0.72);
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: c.background
    },
    header: {
      paddingHorizontal: spaceScale.md,
      paddingVertical: spaceScale.sm,
      gap: spaceScale.sm,
      backgroundColor: c.surface,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center'
    },
    headerInfo: {
      flex: 1
    },
    headerTitle: {
      fontSize: fontSizeScale.sm,
      fontWeight: '600',
      color: c.text
    },
    headerSubtitle: {
      fontSize: fontSizeScale.xs,
      color: c.textMuted,
      marginTop: 1
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spaceScale.xs
    },
    privacyButton: {
      width: sizes.touchTarget,
      height: sizes.touchTarget,
      minWidth: sizes.touchTarget,
      minHeight: sizes.touchTarget,
      borderRadius: radiusScale.md,
      backgroundColor: c.transparent,
      borderColor: c.transparent,
      borderWidth: 1,
      justifyContent: 'center',
      alignItems: 'center'
    },
    closeButton: {
      width: sizes.touchTarget,
      height: sizes.touchTarget,
      minWidth: sizes.touchTarget,
      minHeight: sizes.touchTarget,
      borderRadius: radiusScale.md,
      backgroundColor: c.transparent,
      borderColor: c.transparent,
      borderWidth: 1,
      justifyContent: 'center',
      alignItems: 'center'
    },
    closeGlyphBox: {
      width: 14,
      height: 14,
      justifyContent: 'center',
      alignItems: 'center'
    },
    closeGlyphBar: {
      position: 'absolute',
      width: 14,
      height: 2,
      backgroundColor: c.textSecondary,
      borderRadius: radiusScale.xs
    },
    internalLockBox: {
      width: 12,
      height: 13,
      alignItems: 'center',
      justifyContent: 'flex-end'
    },
    internalLockShackle: {
      width: 7,
      height: 5,
      borderTopLeftRadius: radiusScale.full,
      borderTopRightRadius: radiusScale.full,
      borderWidth: 1.5,
      borderBottomWidth: 0,
      borderColor: c.warningText,
      marginBottom: -1
    },
    internalLockBody: {
      width: 10,
      height: 7,
      borderRadius: radiusScale.xs,
      borderWidth: 1.5,
      borderColor: c.warningText,
      backgroundColor: c.transparent
    },
    privacyButtonActive: {
      backgroundColor: c.warningBg,
      borderColor: c.warningBorder,
      borderWidth: 1,
      ...s.sm
    },
    privacyEyeOuter: {
      width: 16,
      height: 10,
      borderRadius: radiusScale.full,
      borderWidth: 1.5,
      borderColor: c.textSecondary,
      alignItems: 'center',
      justifyContent: 'center'
    },
    privacyEyeOuterActive: {
      borderColor: c.warningText
    },
    privacyEyePupil: {
      width: 4,
      height: 4,
      borderRadius: radiusScale.full,
      backgroundColor: c.textSecondary
    },
    privacyEyePupilActive: {
      backgroundColor: c.warningText
    },
    privacyEyeSlash: {
      position: 'absolute',
      width: 16,
      height: 1.5,
      backgroundColor: c.warningText,
      transform: [{ rotate: '-45deg' }]
    },
    messageListStage: {
      flex: 1,
      position: 'relative',
    },
    floatingHistoryLoaderWrap: {
      position: 'absolute',
      top: 10,
      left: 0,
      right: 0,
      alignItems: 'center',
      zIndex: 15,
    },
    messageList: {
      flex: 1,
      ...(isLiveWebDom ? ({ overflowAnchor: 'none' } as any) : {}),
    },
    newMessagesPillContainer: {
      position: 'absolute',
      bottom: 118,
      left: 0,
      right: 0,
      alignItems: 'center',
      zIndex: 14,
    },
    newMessagesPillContainerWithTopSlot: {
      bottom: 154,
    },
    newMessagesPillContainerDocked: {
      bottom: spaceScale.md,
    },
    newMessagesPill: {
      backgroundColor: c.primary,
      paddingHorizontal: spaceScale.md,
      paddingVertical: spaceScale.xs,
      borderRadius: radiusScale.full,
      ...s.brandSm
    },
    newMessagesPillText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '700',
      color: c.onPrimary,
    },
    messageListContent: {
      padding: spaceScale.md,
      ...(isLiveWebDom ? ({ overflowAnchor: 'none' } as any) : {}),
    },
    messageListContentWithFloatingComposer: {
      paddingBottom: 124
    },
    messageListContentWithComposerAndTopSlot: {
      paddingBottom: 158
    },
    messageListContentDocked: {
      paddingBottom: spaceScale.md,
    },
    loadMoreRow: {
      alignItems: 'center',
      justifyContent: 'center',
      height: 36,
      marginBottom: spaceScale.xs,
    },
    loadMoreRowHidden: {
      opacity: 0,
    },
    loadMoreLoadingPill: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spaceScale.xs,
      paddingHorizontal: spaceScale.md,
      paddingVertical: 6,
      borderRadius: radiusScale.full,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
      ...s.sm,
    },
    loadMoreButton: {
      minHeight: sizes.touchTarget,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spaceScale.xs,
      paddingHorizontal: spaceScale.md,
      paddingVertical: spaceScale.xs,
    },
    loadMoreText: {
      fontSize: fontSizeScale.xs,
      color: c.primary,
      fontWeight: '600'
    },
    bubbleWrapper: {
      marginBottom: spaceScale.md,
      maxWidth: '82%'
    },
    bubbleWrapperGrouped: {
      marginBottom: 4
    },
    bubbleWrapperMe: {
      alignSelf: 'flex-end'
    },
    bubbleWrapperOther: {
      alignSelf: 'flex-start'
    },
    incomingBubbleRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: spaceScale.xs,
      maxWidth: '100%'
    },
    incomingAvatarSlot: {
      width: 28,
      minHeight: 28,
      alignItems: 'center',
      justifyContent: 'flex-end',
      flexShrink: 0,
      marginBottom: 2
    },
    incomingBubbleCol: {
      flexShrink: 1,
      minWidth: 0
    },
    senderHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginBottom: 4,
      marginLeft: spaceScale.xs
    },
    senderName: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: c.textSecondary
    },
    senderRole: {
      fontSize: fontSizeScale.xs,
      color: c.textMuted
    },
    bubble: {
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: radiusScale.lg,
      ...(isLiveWebDom
        ? ({
            backdropFilter: 'blur(6px)',
            WebkitBackdropFilter: 'blur(6px)',
          } as any)
        : {}),
    },
    bubbleMe: {
      backgroundColor: bubbleMeBg,
      borderColor: bubbleMeBorder,
      borderWidth: 1,
      borderBottomRightRadius: radiusScale.xs
    },
    bubbleOther: {
      backgroundColor: bubbleOtherBg,
      borderColor: bubbleOtherBorder,
      borderWidth: 1,
      borderBottomLeftRadius: radiusScale.xs
    },
    bubbleTextMe: {
      color: c.text,
      fontSize: fontSizeScale.sm,
      lineHeight: 20
    },
    bubbleTextOther: {
      color: c.text,
      fontSize: fontSizeScale.sm,
      lineHeight: 20
    },
    messageLink: {
      color: brandLabelColor,
      textDecorationLine: 'underline',
      fontWeight: '500'
    },
    messageLinkInternal: {
      color: c.warningText,
      textDecorationLine: 'underline',
      fontWeight: '500'
    },
    obscuredText: {
      letterSpacing: 2,
      opacity: 0.6
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      marginTop: 5,
      gap: 5
    },
    timeTextMe: {
      fontSize: fontSizeScale.xs,
      color: brandLabelColor,
      opacity: 0.8
    },
    timeTextOther: {
      fontSize: fontSizeScale.xs,
      color: c.textMuted
    },
    deliveryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2
    },
    deliveryIconMuted: {
      fontSize: fontSizeScale.xs,
      color: c.textMuted,
      marginLeft: 2,
    },
    deliveryIconTeal: {
      fontSize: fontSizeScale.xs,
      color: c.primary,
      fontWeight: '700',
      marginLeft: 2,
    },
    deliveryIconRed: {
      fontSize: fontSizeScale.xs,
      color: c.emergencyText,
      fontWeight: '700',
      marginLeft: 2,
    },
    deliveryTextMuted: {
      fontSize: fontSizeScale.xs,
      color: c.textMuted,
    },
    deliveryTextTeal: {
      fontSize: fontSizeScale.xs,
      color: c.primary,
      fontWeight: '600'
    },
    deliveryTextRed: {
      fontSize: fontSizeScale.xs,
      color: c.emergencyText,
      fontWeight: '700'
    },
    resendButton: {
      minHeight: 24,
      marginLeft: 4,
      backgroundColor: c.emergencyBg,
      borderColor: c.emergencyBorder,
      borderWidth: 1,
      paddingHorizontal: spaceScale.xs,
      borderRadius: radiusScale.xs,
      justifyContent: 'center',
      ...s.dangerSm
    },
    resendButtonText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '700',
      color: c.emergencyText
    },
    internalContainer: {
      width: '100%',
      paddingHorizontal: 14,
      paddingVertical: 10,
      backgroundColor: c.warningBg,
      borderColor: c.warningBorder,
      borderWidth: 1,
      borderRadius: radiusScale.md,
      marginBottom: spaceScale.md
    },
    handoffThreadCard: {
      width: '100%',
      backgroundColor: c.surface,
      borderColor: c.primaryBorder,
      borderWidth: 1,
      borderRadius: radiusScale.lg,
      padding: spaceScale.md,
      marginBottom: spaceScale.md,
      gap: spaceScale.sm,
    },
    handoffThreadCardInternal: {
      backgroundColor: c.warningBg,
      borderColor: c.warningBorder,
    },
    handoffCardHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spaceScale.xs,
      paddingBottom: spaceScale.xs,
      borderBottomWidth: 1,
      borderBottomColor: c.borderLight,
    },
    handoffCardTitleGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 1,
    },
    handoffCardTitle: {
      fontSize: fontSizeScale.sm,
      fontWeight: '700',
      color: brandLabelColor,
    },
    handoffCardTitleInternal: {
      color: c.warningText,
    },
    handoffCardBadges: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    handoffInternalPill: {
      backgroundColor: c.surface,
      borderColor: c.warningBorder,
      borderWidth: 1,
      borderRadius: radiusScale.full,
      paddingHorizontal: 7,
      paddingVertical: 2,
    },
    handoffInternalPillText: {
      fontSize: 10,
      fontWeight: '700',
      color: c.warningText,
    },
    handoffTimePill: {
      backgroundColor: c.surfaceSubtle,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: radiusScale.full,
      paddingHorizontal: 7,
      paddingVertical: 2,
    },
    handoffTimePillText: {
      fontSize: 10,
      fontWeight: '600',
      color: c.textSecondary,
    },
    handoffCardBody: {
      gap: spaceScale.sm,
    },
    handoffMetaGrid: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spaceScale.sm,
    },
    handoffMetaCell: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    handoffMetaLabel: {
      fontSize: 10,
      fontWeight: '700',
      color: c.textMuted,
      letterSpacing: 0.5,
    },
    handoffMetaValue: {
      fontSize: fontSizeScale.sm,
      fontWeight: '600',
      color: c.text,
    },
    handoffCategoryBadge: {
      backgroundColor: c.primarySubtle,
      borderColor: c.primaryBorder,
      borderWidth: 1,
      borderRadius: radiusScale.full,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    handoffCategoryText: {
      fontSize: 11,
      fontWeight: '600',
      color: brandLabelColor,
    },
    handoffSection: {
      gap: 4,
    },
    handoffTeamChips: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 4,
    },
    handoffTeamChip: {
      backgroundColor: c.surfaceSubtle,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: radiusScale.full,
      paddingHorizontal: 8,
      paddingVertical: 3,
      maxWidth: '100%',
    },
    handoffTeamChipText: {
      fontSize: fontSizeScale.xs,
      color: c.textSecondary,
      fontWeight: '500',
    },
    handoffOrdersClearRow: {
      alignSelf: 'flex-start',
      backgroundColor: c.successBg,
      borderColor: c.successBorder,
      borderWidth: 1,
      borderRadius: radiusScale.full,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    handoffOrdersClearText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: c.successText,
    },
    handoffOrdersList: {
      gap: 4,
    },
    handoffOrderItem: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 6,
    },
    handoffOrderDot: {
      width: 6,
      height: 6,
      borderRadius: radiusScale.full,
      backgroundColor: c.warning,
      marginTop: 6,
    },
    handoffInstructionsBox: {
      backgroundColor: c.surfaceSubtle,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: radiusScale.md,
      padding: spaceScale.sm,
      gap: 4,
    },
    handoffCardBodyText: {
      fontSize: fontSizeScale.sm,
      color: c.text,
      lineHeight: 19,
      flexShrink: 1,
    },
    handoffCardFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingTop: spaceScale.xs,
      borderTopWidth: 1,
      borderTopColor: c.borderLight,
    },
    handoffFooterMeta: {
      fontSize: fontSizeScale.xs,
      color: c.textMuted,
    },
    internalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: spaceScale.xs,
      gap: spaceScale.xs
    },
    internalHeaderIcon: {
      fontSize: fontSizeScale.xs,
      color: c.warningText
    },
    internalHeaderText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '700',
      color: c.warningText
    },
    internalText: {
      fontSize: fontSizeScale.sm,
      color: c.warningText,
      lineHeight: 18
    },
    internalMeta: {
      fontSize: fontSizeScale.xs,
      color: c.warningText,
      marginTop: spaceScale.xs,
      opacity: 0.8
    },
    ackBox: {
      marginTop: spaceScale.xs,
      paddingTop: spaceScale.xs,
      borderTopWidth: 1,
      borderTopColor: c.border
    },
    ackButton: {
      minHeight: sizes.touchTarget,
      backgroundColor: c.routineBg,
      borderColor: c.routineBorder,
      borderWidth: 1,
      borderRadius: radiusScale.sm,
      justifyContent: 'center',
      alignItems: 'center',
      ...s.brandSubtle
    },
    ackButtonText: {
      color: c.routineText,
      fontSize: fontSizeScale.xs,
      fontWeight: '600'
    },
    ackConfirmedText: {
      fontSize: fontSizeScale.xs,
      color: c.routineText,
      fontWeight: '600'
    },
    ackPendingText: {
      fontSize: fontSizeScale.xs,
      color: c.textMuted
    },
    inputContainer: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      paddingHorizontal: spaceScale.sm,
      paddingTop: 6,
      paddingBottom: spaceScale.sm,
      backgroundColor: c.transparent,
      zIndex: 12,
    },
    inputContainerDocked: {
      position: 'relative',
      left: undefined,
      right: undefined,
      bottom: undefined,
      backgroundColor: c.background,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.borderLight,
      paddingHorizontal: spaceScale.md,
      paddingTop: spaceScale.sm,
    },
    composerTopSlotWrap: {
      marginBottom: 6,
    },
    noticeBanner: {
      paddingHorizontal: spaceScale.md,
      paddingVertical: spaceScale.xs,
      backgroundColor: c.surfaceSubtle,
      borderBottomWidth: 1,
      borderBottomColor: c.border
    },
    noticeBannerText: {
      fontSize: fontSizeScale.xs,
      color: c.textSecondary,
      lineHeight: 16
    },
    archivedBanner: {
      paddingHorizontal: spaceScale.md,
      paddingVertical: spaceScale.md,
      backgroundColor: c.surfaceSubtle,
      borderTopWidth: 1,
      borderTopColor: c.border,
      alignItems: 'center',
      justifyContent: 'center'
    },
    archivedBannerText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: c.textMuted,
      textAlign: 'center'
    },
    internalToggle: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 4,
      paddingHorizontal: spaceScale.sm,
      borderRadius: radiusScale.full,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
      alignSelf: 'center',
      gap: spaceScale.xs,
    },
    internalToggleActive: {
      backgroundColor: c.warningBg,
      borderColor: c.warningBorder,
    },
    internalToggleText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: c.textSecondary,
    },
    internalToggleTextActive: {
      color: c.warningText,
    },
    composerBox: {
      backgroundColor: c.surfaceSubtle,
      borderRadius: radiusScale.lg,
      borderWidth: 1,
      borderColor: c.border,
      paddingHorizontal: spaceScale.sm,
      paddingTop: spaceScale.xs,
      paddingBottom: 6,
      ...s.md,
      ...(isLiveWebDom
        ? ({
            backdropFilter: 'blur(14px)',
            WebkitBackdropFilter: 'blur(14px)',
          } as any)
        : {}),
    },
    composerBoxDocked: {
      ...s.none,
    },
    composerBoxFocused: {
      borderColor: c.primaryBorder,
      backgroundColor: c.surface,
    },
    composerBoxInternal: {
      backgroundColor: c.warningBg,
      borderColor: c.warningBorder,
    },
    composerBoxRecording: {
      borderColor: c.emergencyBorder,
      backgroundColor: c.surface,
    },
    composerContentStack: {
      gap: 4,
    },
    composerBottomBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 32,
      gap: spaceScale.xs,
      paddingTop: 2,
    },
    composerBottomLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 32,
      gap: spaceScale.xs,
      flexShrink: 1,
    },
    composerBottomRight: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 32,
      gap: spaceScale.xs,
      flexShrink: 0,
    },
    recordingBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spaceScale.sm,
      paddingHorizontal: spaceScale.xs,
      minHeight: 38,
    },
    recordingDot: {
      width: 8,
      height: 8,
      borderRadius: radiusScale.full,
      backgroundColor: c.emergency,
    },
    recordingTimerText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '700',
      color: c.emergencyText,
      minWidth: 34,
    },
    liveWaveformRow: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      height: 24,
      gap: 2,
    },
    liveWaveformBar: {
      width: 3,
      borderRadius: radiusScale.full,
      backgroundColor: c.primary,
    },
    recordingCancelBtn: {
      width: 32,
      height: 32,
      borderRadius: radiusScale.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.emergencyBg,
    },
    recordingCancelText: {
      fontSize: fontSizeScale.md,
      fontWeight: '700',
      color: c.emergencyText,
    },
    recordingStopBtn: {
      width: 32,
      height: 32,
      borderRadius: radiusScale.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primary,
    },
    recordingStopText: {
      fontSize: fontSizeScale.sm,
      fontWeight: '700',
      color: c.onPrimary,
    },
    voiceRecordButton: {
      width: 34,
      height: 34,
      borderRadius: radiusScale.full,
      alignItems: 'center',
      justifyContent: 'center',
    },
    attachmentsList: {
      marginTop: spaceScale.xs,
      gap: spaceScale.xs,
    },
    voiceBubbleCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spaceScale.sm,
      paddingHorizontal: spaceScale.sm,
      paddingVertical: spaceScale.sm,
      borderRadius: radiusScale.md,
      borderWidth: 1,
      minWidth: 210,
    },
    voicePlayButton: {
      width: 32,
      height: 32,
      borderRadius: radiusScale.full,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    voicePlayButtonActive: {
      backgroundColor: c.primaryDark,
    },
    voicePlayGlyph: {
      color: c.onPrimary,
      fontSize: fontSizeScale.xs,
      fontWeight: '700',
    },
    voiceWaveColumn: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    voiceWaveRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      height: 22,
    },
    voiceWaveBarHit: {
      flex: 1,
      minWidth: 3,
      height: 24,
      alignItems: 'center',
      justifyContent: 'center',
    },
    voiceWaveBar: {
      width: 3,
      borderRadius: radiusScale.full,
    },
    voiceWaveBarPlayed: {
      backgroundColor: c.primary,
    },
    voiceWaveBarIdle: {
      backgroundColor: c.primaryBorder,
    },
    imageGridContainer: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      width: '100%',
    },
    imageBubbleCard: {
      borderRadius: radiusScale.md,
      borderWidth: 1,
      overflow: 'hidden',
      minWidth: 200,
    },
    imageBubbleCardGrid: {
      minWidth: 112,
      width: '48.5%',
      flexGrow: 1,
    },
    imagePlaceholderFrameGrid: {
      height: 112,
    },
    imageThumbFrame: {
      padding: 4,
      paddingBottom: 0,
    },
    imageThumbNative: {
      width: '100%',
      height: 180,
      borderRadius: radiusScale.sm,
      backgroundColor: c.surfaceSubtle,
    },
    imageThumbNativeGrid: {
      height: 112,
    },
    imageNativeBadge: {
      paddingHorizontal: spaceScale.sm,
      paddingVertical: 4,
      borderRadius: radiusScale.full,
      backgroundColor: c.primarySubtle,
      borderWidth: 1,
      borderColor: c.primaryBorder,
    },
    imageNativeBadgeText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '700',
      color: brandLabelColor,
      letterSpacing: 0.4,
    },
    imagePlaceholderFrame: {
      minHeight: 160,
      paddingHorizontal: spaceScale.md,
      paddingVertical: spaceScale.md,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      backgroundColor: c.surfaceSubtle,
      borderBottomWidth: 1,
      borderBottomColor: c.borderLight,
    },
    imagePlaceholderLabel: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: brandLabelColor,
    },
    imageBubbleFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spaceScale.sm,
      paddingHorizontal: spaceScale.sm,
      paddingVertical: spaceScale.xs,
    },
    imagePreviewActionBtn: {
      paddingHorizontal: spaceScale.sm,
      paddingVertical: 5,
      borderRadius: radiusScale.full,
      backgroundColor: c.primarySubtle,
      borderWidth: 1,
      borderColor: c.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    imagePreviewActionText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: brandLabelColor,
    },
    attachmentChip: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spaceScale.sm,
      paddingVertical: spaceScale.xs,
      borderRadius: radiusScale.md,
      borderWidth: 1,
      minHeight: sizes.touchTarget,
      gap: spaceScale.xs,
    },
    docMainPressable: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spaceScale.sm,
    },
    docMainSurfaceMe: {
      backgroundColor: c.surface,
      borderColor: c.primaryBorder,
    },
    docMainSurfaceOther: {
      backgroundColor: c.surfaceSubtle,
      borderColor: c.border,
    },
    docMimeIconBox: {
      width: 34,
      height: 36,
      borderRadius: radiusScale.sm,
      backgroundColor: c.primarySubtle,
      borderWidth: 1,
      borderColor: c.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 1,
      flexShrink: 0,
    },
    docMimeIconPdf: {
      backgroundColor: c.emergencyBg,
      borderColor: c.emergencyBorder,
    },
    docMimeIconSheet: {
      backgroundColor: c.successBg,
      borderColor: c.successBorder,
    },
    docMimeIconWord: {
      backgroundColor: c.primarySubtle,
      borderColor: c.primaryBorder,
    },
    docMimeBadgeText: {
      fontSize: 8,
      fontWeight: '800',
      color: brandLabelColor,
      letterSpacing: 0.3,
    },
    docMimeBadgeTextPdf: {
      color: c.emergencyText,
    },
    docMimeBadgeTextSheet: {
      color: c.successText,
    },
    docDownloadBtn: {
      width: 32,
      height: 32,
      borderRadius: radiusScale.full,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    docDownloadGlyph: {
      fontSize: fontSizeScale.sm,
      fontWeight: '700',
      color: brandLabelColor,
    },
    attachmentChipMe: {
      backgroundColor: c.surface,
      borderColor: c.primaryBorder,
    },
    attachmentChipOther: {
      backgroundColor: c.surfaceSubtle,
      borderColor: c.border,
    },
    attachmentInfo: {
      flex: 1,
      minWidth: 0,
    },
    attachmentName: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: brandLabelColor,
    },
    attachmentMeta: {
      fontSize: fontSizeScale.xs,
      color: c.textMuted,
      marginTop: 2,
    },
    pendingAttachmentsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: spaceScale.xs,
      paddingHorizontal: spaceScale.xs,
      paddingTop: 4,
      paddingBottom: spaceScale.xs,
      marginBottom: 4,
      borderBottomWidth: 1,
      borderBottomColor: c.borderLight,
      maxHeight: 96,
      ...(isLiveWebDom ? ({ overflowY: 'auto' } as any) : {}),
    },
    pendingAttachmentCountBadge: {
      paddingHorizontal: spaceScale.xs,
      paddingVertical: 3,
      borderRadius: radiusScale.full,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
    },
    pendingAttachmentCountText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: c.textMuted,
    },
    pendingAttachmentPill: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: c.primarySubtle,
      borderColor: c.primaryBorder,
      borderWidth: 1,
      borderRadius: radiusScale.full,
      paddingLeft: spaceScale.sm,
      paddingRight: spaceScale.xs,
      paddingVertical: 4,
      maxWidth: 260,
      gap: 4,
    },
    pendingAttachmentPillEditing: {
      maxWidth: '100%',
      minWidth: 220,
      borderRadius: radiusScale.md,
      backgroundColor: c.surface,
      borderColor: c.primary,
      paddingLeft: spaceScale.xs,
      paddingRight: spaceScale.xs,
      paddingVertical: 4,
      gap: spaceScale.xs,
    },
    pendingAttachmentNameButton: {
      flexShrink: 1,
    },
    pendingAttachmentText: {
      fontSize: fontSizeScale.xs,
      color: brandLabelColor,
      fontWeight: '600',
      flexShrink: 1,
    },
    pendingAttachmentInput: {
      flex: 1,
      minWidth: 110,
      minHeight: 28,
      paddingHorizontal: spaceScale.xs,
      paddingVertical: 2,
      fontSize: fontSizeScale.xs,
      color: c.text,
      backgroundColor: c.surfaceSubtle,
      borderRadius: radiusScale.sm,
      borderWidth: 1,
      borderColor: c.border,
    },
    pendingAttachmentExt: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: c.textMuted,
    },
    pendingAttachmentRenameBtn: {
      minWidth: 22,
      height: 22,
      paddingHorizontal: 2,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pendingAttachmentRenameText: {
      fontSize: fontSizeScale.xs,
      color: brandLabelColor,
      fontWeight: '600',
    },
    pendingAttachmentSaveBtn: {
      minHeight: 26,
      paddingHorizontal: spaceScale.xs,
      borderRadius: radiusScale.sm,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pendingAttachmentSaveText: {
      fontSize: fontSizeScale.xs,
      color: c.onPrimary,
      fontWeight: '600',
    },
    pendingAttachmentRemove: {
      width: 22,
      height: 22,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pendingAttachmentRemoveText: {
      fontSize: fontSizeScale.sm,
      color: brandLabelColor,
      fontWeight: '700',
      lineHeight: 16,
    },
    attachButton: {
      width: 34,
      height: 34,
      minWidth: 34,
      minHeight: 34,
      borderRadius: radiusScale.full,
      backgroundColor: c.transparent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    attachButtonText: {
      fontSize: fontSizeScale.lg,
      fontWeight: '600',
      color: c.textSecondary,
    },
    emojiButton: {
      width: 34,
      height: 34,
      minWidth: 34,
      minHeight: 34,
      borderRadius: radiusScale.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.transparent,
    },
    emojiButtonActive: {
      backgroundColor: c.primarySubtle,
    },
    emojiFallbackGlyph: {
      fontSize: fontSizeScale.sm,
      fontWeight: '600',
      color: c.textSecondary,
    },
    emojiPickerCard: {
      backgroundColor: c.surface,
      borderRadius: radiusScale.lg,
      borderWidth: 1,
      borderColor: c.border,
      padding: spaceScale.sm,
      marginBottom: spaceScale.xs,
      gap: spaceScale.xs,
      ...s.md,
    },
    emojiPickerHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spaceScale.xs,
    },
    emojiCategoryTabs: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 4,
      flex: 1,
    },
    emojiCategoryTab: {
      paddingHorizontal: spaceScale.sm,
      paddingVertical: 4,
      borderRadius: radiusScale.full,
      backgroundColor: c.surfaceSubtle,
    },
    emojiCategoryTabActive: {
      backgroundColor: c.primarySubtle,
      borderWidth: 1,
      borderColor: c.primaryBorder,
    },
    emojiCategoryTabText: {
      fontSize: fontSizeScale.xs,
      fontWeight: '600',
      color: c.textSecondary,
    },
    emojiCategoryTabTextActive: {
      color: brandLabelColor,
    },
    emojiPickerCloseBtn: {
      width: 26,
      height: 26,
      borderRadius: radiusScale.full,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surfaceSubtle,
    },
    emojiGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 4,
    },
    emojiCellBtn: {
      width: 36,
      height: 36,
      borderRadius: radiusScale.md,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.transparent,
    },
    emojiCellGlyph: {
      fontSize: 20,
      lineHeight: 24,
    },
    input: {
      width: '100%',
      backgroundColor: c.transparent,
      borderRadius: radiusScale.sm,
      borderWidth: 0,
      paddingHorizontal: 4,
      paddingVertical: 8,
      minHeight: 38,
      maxHeight: 160,
      fontSize: fontSizeScale.sm,
      lineHeight: 20,
      color: c.text,
      ...(isLiveWebDom ? ({ outlineStyle: 'none' } as any) : {}),
    },
    inputInternal: {
      color: c.warningText,
    },
    sendButton: {
      width: 36,
      height: 36,
      minWidth: 36,
      minHeight: 36,
      backgroundColor: c.primary,
      borderRadius: radiusScale.full,
      justifyContent: 'center',
      alignItems: 'center',
      ...s.brandSm
    },
    sendButtonTextFallback: {
      width: undefined,
      minWidth: 64,
      paddingHorizontal: spaceScale.md,
    },
    sendButtonDisabled: {
      opacity: 0.42,
      ...s.none,
      ...(isLiveWebDom
        ? ({
            cursor: 'not-allowed',
            filter: 'grayscale(45%)'
          } as any)
        : {})
    },
    sendIconText: {
      color: c.onPrimary,
      fontSize: fontSizeScale.xs,
    },
    sendButtonText: {
      color: c.onPrimary,
      fontWeight: '600',
      fontSize: fontSizeScale.sm,
    },
    sendButtonTextDisabled: {
      opacity: 0.9,
    },
    stateContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: spaceScale.xl,
    },
    emptyShieldBadge: {
      width: 56,
      height: 56,
      borderRadius: radiusScale.full,
      backgroundColor: c.primarySubtle,
      borderWidth: 1,
      borderColor: c.primaryBorder,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: spaceScale.md,
    },
    emptyShieldCheckGlyph: {
      width: 12,
      height: 20,
      borderBottomWidth: 2.5,
      borderRightWidth: 2.5,
      borderColor: c.primary,
      transform: [{ rotate: '45deg' }],
      marginBottom: spaceScale.xxs,
    },
    stateText: {
      marginTop: spaceScale.sm,
      fontSize: fontSizeScale.sm,
      color: c.textMuted
    },
    emptyIcon: {
      fontSize: fontSizeScale['3xl'],
      marginBottom: spaceScale.sm
    },
    emptyTitle: {
      fontSize: fontSizeScale.lg,
      fontWeight: '600',
      color: c.text,
      marginBottom: spaceScale.xs
    },
    emptySubtitle: {
      fontSize: fontSizeScale.sm,
      color: c.textMuted,
      textAlign: 'center'
    },
    errorIcon: {
      fontSize: fontSizeScale['3xl'],
      marginBottom: spaceScale.sm,
      color: c.emergencyText
    },
    errorTitle: {
      fontSize: fontSizeScale.lg,
      fontWeight: '600',
      color: c.emergencyText,
      marginBottom: spaceScale.xs
    },
    errorSubtitle: {
      fontSize: fontSizeScale.sm,
      color: c.textMuted,
      textAlign: 'center'
    },
    skeletonContainer: {
      flex: 1,
      padding: spaceScale.md,
      gap: spaceScale.md,
    },
    skeletonBubble: {
      padding: spaceScale.md,
      borderRadius: radiusScale.lg,
      gap: spaceScale.xs,
    },
    skeletonBubbleLeft: {
      alignSelf: 'flex-start',
      backgroundColor: c.surfaceSubtle,
      borderBottomLeftRadius: radiusScale.xs,
    },
    skeletonBubbleRight: {
      alignSelf: 'flex-end',
      backgroundColor: c.primarySubtle,
      borderBottomRightRadius: radiusScale.xs,
    },
    skeletonBarLong: {
      height: 12,
      width: '90%',
      backgroundColor: c.border,
      borderRadius: radiusScale.xs,
      opacity: 0.6,
    },
    skeletonBarMedium: {
      height: 12,
      width: '65%',
      backgroundColor: c.border,
      borderRadius: radiusScale.xs,
      opacity: 0.5,
    },
    skeletonBarShort: {
      height: 12,
      width: '40%',
      backgroundColor: c.border,
      borderRadius: radiusScale.xs,
      opacity: 0.4,
    }
  });
}
