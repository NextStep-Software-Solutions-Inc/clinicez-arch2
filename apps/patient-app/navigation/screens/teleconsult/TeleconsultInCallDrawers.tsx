import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Path, Rect, Svg } from 'react-native-svg';
import type { CallStageParticipant, ThreadMessage } from '@clinicez/comms-sdk/native-ui';
import {
  Check,
  CheckCheck,
  Lock,
  Mic,
  MicOff,
  MonitorUp,
  Video as VideoIcon,
  VideoOff,
} from 'lucide-react-native';
import { useAppTheme } from '../../../contexts/ThemeContext';
import ThemedText from '../../../components/ui/ThemedText';
import Button from '../../../components/ui/Button';
import IconButton from '../../../components/ui/IconButton';
import Badge from '../../../components/ui/Badge';

function extractInitials(name?: string | null): string {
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

function formatMessageTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export interface PatientInCallChatDrawerProps {
  clinicianName: string;
  messages: ThreadMessage[];
  currentUserId: string;
  privacyBlurEnabled: boolean;
  onTogglePrivacyBlur: () => void;
  onSendMessage: (text: string) => Promise<void>;
  onClose: () => void;
}

export const PatientInCallChatDrawer: React.FC<PatientInCallChatDrawerProps> = ({
  clinicianName,
  messages,
  currentUserId,
  privacyBlurEnabled,
  onTogglePrivacyBlur,
  onSendMessage,
  onClose,
}) => {
  const { colors, spacing, radii, fontSizes } = useAppTheme();
  const [inputText, setInputText] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [peekingMessageId, setPeekingMessageId] = useState<string | null>(null);
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 40);
    return () => clearTimeout(timer);
  }, [messages.length]);

  const handleSend = useCallback(async () => {
    const trimmed = inputText.trim();
    if (!trimmed || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onSendMessage(trimmed);
      setInputText('');
    } finally {
      setIsSubmitting(false);
    }
  }, [inputText, isSubmitting, onSendMessage]);

  const handleKeyPress = useCallback(
    (e: any) => {
      if (e?.nativeEvent?.key === 'Enter' && !e?.nativeEvent?.shiftKey) {
        if (typeof e.preventDefault === 'function') {
          e.preventDefault();
        }
        void handleSend();
      }
    },
    [handleSend],
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.surface }]}>
      {/* Header */}
      <View
        style={[
          styles.header,
          {
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.sm,
            borderBottomColor: colors.border,
            backgroundColor: colors.surface,
          },
        ]}
      >
        <View style={styles.headerTitleCol}>
          <View style={[styles.headerTitleRow, { gap: spacing.xs }]}>
            <ThemedText variant="bodyBold" numberOfLines={1}>
              Messages
            </ThemedText>
            <Badge label="In-Call" tone="primary" size="sm" />
          </View>
          <ThemedText variant="caption" color={colors.textMuted} numberOfLines={1}>
            {clinicianName}
          </ThemedText>
        </View>

        <View style={[styles.headerActions, { gap: spacing.xs }]}>
          <IconButton
            testID="btn-toggle-privacy-blur"
            icon={privacyBlurEnabled ? 'eyeOff' : 'eye'}
            color={privacyBlurEnabled ? 'primary' : 'textSecondary'}
            tone={privacyBlurEnabled ? 'filled' : 'plain'}
            size={18}
            accessibilityLabel={privacyBlurEnabled ? 'Disable privacy blur' : 'Enable privacy blur'}
            onPress={onTogglePrivacyBlur}
          />
          <IconButton
            testID="btn-close-chat-drawer"
            icon="close"
            color="textSecondary"
            tone="plain"
            size={18}
            accessibilityLabel="Close messages"
            onPress={onClose}
          />
        </View>
      </View>

      {/* Messages */}
      {messages.length === 0 ? (
        <View style={[styles.emptyState, { padding: spacing.xl, gap: spacing.sm, backgroundColor: colors.background }]}>
          <View
            style={[
              styles.emptyCircle,
              {
                backgroundColor: colors.primarySubtle,
                borderColor: colors.primaryBorder,
                borderRadius: radii.full,
              },
            ]}
          >
            <Lock size={18} color={colors.primary} />
          </View>
          <ThemedText variant="smallBold">Private In-Call Chat</ThemedText>
          <ThemedText variant="caption" color={colors.textMuted} style={styles.centeredText}>
            Send notes or questions directly to {clinicianName} during your consultation.
          </ThemedText>
        </View>
      ) : (
        <ScrollView
          ref={scrollRef}
          style={[styles.scrollFlex, { backgroundColor: colors.background }]}
          contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}
          showsVerticalScrollIndicator={false}
        >
          {messages.map((msg) => {
            const isMe = Boolean(msg.senderId)
              ? msg.senderId === currentUserId
              : msg.senderType === 'Patient';
            const isObscured = privacyBlurEnabled && peekingMessageId !== msg.id;

            return (
              <Pressable
                key={msg.id}
                onPressIn={() => setPeekingMessageId(msg.id)}
                onPressOut={() => setPeekingMessageId(null)}
                style={[styles.bubbleRow, isMe ? styles.rowEnd : styles.rowStart, { gap: spacing.xs }]}
              >
                {!isMe ? (
                  <View
                    style={[
                      styles.avatarSm,
                      {
                        backgroundColor: colors.primaryLight,
                        borderColor: colors.primaryBorder,
                        borderRadius: radii.full,
                      },
                    ]}
                  >
                    <ThemedText variant="captionBold" color={colors.primaryText}>
                      {extractInitials(msg.senderDisplayName)}
                    </ThemedText>
                  </View>
                ) : null}

                <View style={[styles.bubbleCol, isMe ? styles.alignEnd : styles.alignStart]}>
                  {!isMe ? (
                    <ThemedText variant="caption" color={colors.textMuted}>
                      {msg.senderDisplayName}
                    </ThemedText>
                  ) : null}

                  <View
                    style={[
                      styles.bubble,
                      {
                        paddingHorizontal: spacing.md,
                        paddingVertical: spacing.sm,
                        borderRadius: radii.lg,
                        backgroundColor: isMe ? colors.primary : colors.surface,
                        borderColor: isMe ? colors.transparent : colors.border,
                        borderWidth: isMe ? 0 : 1,
                        borderBottomRightRadius: isMe ? radii.xs : radii.lg,
                        borderBottomLeftRadius: isMe ? radii.lg : radii.xs,
                      },
                    ]}
                  >
                    <ThemedText
                      variant="small"
                      color={isMe ? colors.onPrimary : colors.text}
                    >
                      {isObscured ? '••••••••••••••••••••••' : msg.contentText}
                    </ThemedText>
                  </View>

                  <View style={[styles.metaRow, { gap: spacing.xs }]}>
                    <ThemedText variant="caption" color={colors.textMuted}>
                      {formatMessageTime(msg.clientSentAtUtc)}
                    </ThemedText>
                    {isMe && msg.state === 'Received' ? (
                      <View style={styles.deliveryRow}>
                        <CheckCheck size={12} color={colors.primary} />
                        <ThemedText variant="caption" color={colors.primary}>
                          Delivered
                        </ThemedText>
                      </View>
                    ) : isMe && msg.state === 'Waiting' ? (
                      <View style={styles.deliveryRow}>
                        <Check size={12} color={colors.textMuted} />
                        <ThemedText variant="caption" color={colors.textMuted}>
                          Sent
                        </ThemedText>
                      </View>
                    ) : null}
                  </View>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Composer */}
      <View
        style={[
          styles.composer,
          {
            padding: spacing.md,
            gap: spacing.sm,
            borderTopColor: colors.border,
            backgroundColor: colors.surface,
          },
        ]}
      >
        <TextInput
          value={inputText}
          onChangeText={setInputText}
          placeholder="Type a message..."
          placeholderTextColor={colors.textMuted}
          multiline
          onKeyPress={handleKeyPress}
          onSubmitEditing={() => void handleSend()}
          blurOnSubmit={false}
          accessibilityLabel="Message input field"
          style={[
            styles.input,
            {
              paddingHorizontal: spacing.md,
              paddingVertical: spacing.sm,
              borderRadius: radii.md,
              borderColor: colors.border,
              backgroundColor: colors.surfaceSubtle,
              color: colors.text,
              fontSize: fontSizes.sm,
            },
            Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
          ]}
        />
        <Button
          label="Send"
          variant="primary"
          size="sm"
          disabled={!inputText.trim() || isSubmitting}
          loading={isSubmitting}
          onPress={() => void handleSend()}
        />
      </View>
    </View>
  );
};

const AnimatedSidebarMic: React.FC<{ active: boolean; speaking?: boolean }> = ({
  active,
  speaking = false,
}) => {
  const { colors, radii } = useAppTheme();
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!active || !speaking) {
      pulse.stopAnimation();
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 450,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 450,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
      pulse.setValue(0);
    };
  }, [active, pulse, speaking]);

  const iconScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.95, 1.08],
  });
  const iconOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.75, 1],
  });

  return (
    <View
      style={styles.micIndicatorSlot}
      accessibilityLabel={!active ? 'Microphone muted' : speaking ? 'Speaking' : 'Microphone active'}
    >
      {!active ? (
        <MicOff size={16} color={colors.textMuted} />
      ) : speaking ? (
        <Animated.View
          style={{
            opacity: iconOpacity,
            transform: [{ scale: iconScale }],
          }}
        >
          <Svg width={16} height={16} viewBox="0 0 24 24">
            <Rect
              x="9"
              y="2"
              width="6"
              height="13"
              rx="3"
              fill={colors.primary}
              stroke={colors.primary}
              strokeWidth={2}
            />
            <Path
              d="M19 10v2a7 7 0 0 1-14 0v-2"
              fill="none"
              stroke={colors.primary}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Path
              d="M12 19v3"
              fill="none"
              stroke={colors.primary}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </Animated.View>
      ) : (
        <Mic size={16} color={colors.primary} />
      )}
    </View>
  );
};

export interface PatientParticipantsSidebarProps {
  selfName: string;
  clinicianName: string;
  participants: CallStageParticipant[];
  hasRemoteParticipant: boolean;
  isMicEnabled: boolean;
  isCameraEnabled: boolean;
  isScreenSharing: boolean;
  isLocalSpeaking?: boolean;
  onClose: () => void;
}

export const PatientParticipantsSidebar: React.FC<PatientParticipantsSidebarProps> = ({
  selfName,
  clinicianName,
  participants,
  hasRemoteParticipant,
  isMicEnabled,
  isCameraEnabled,
  isScreenSharing,
  isLocalSpeaking = false,
  onClose,
}) => {
  const { colors, spacing, radii } = useAppTheme();

  const deduplicatedRemotes = useMemo(() => {
    const seen = new Set<string>();
    const list: CallStageParticipant[] = [];
    for (const p of participants) {
      if (p.isLocal) continue;
      if (seen.has(p.identity)) continue;
      seen.add(p.identity);
      list.push(p);
    }
    return list;
  }, [participants]);

  const localRole = useMemo(
    () => participants.find((p) => p.isLocal)?.role,
    [participants],
  );

  const totalCount =
    participants.length > 0 ? 1 + deduplicatedRemotes.length : hasRemoteParticipant ? 2 : 1;

  return (
    <View style={[styles.root, { backgroundColor: colors.surface }]}>
      <View
        style={[
          styles.header,
          {
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.sm,
            borderBottomColor: colors.border,
            backgroundColor: colors.surface,
          },
        ]}
      >
        <View style={[styles.headerTitleRow, { gap: spacing.xs }]}>
          <ThemedText variant="bodyBold">Participants</ThemedText>
          <Badge label={String(totalCount)} tone="primary" size="sm" />
        </View>
        <IconButton
          testID="btn-close-participants"
          icon="close"
          color="textSecondary"
          tone="plain"
          size={18}
          accessibilityLabel="Close participants roster"
          onPress={onClose}
        />
      </View>

      <ScrollView
        style={[styles.scrollFlex, { backgroundColor: colors.background }]}
        contentContainerStyle={{ padding: spacing.md, gap: spacing.sm }}
        showsVerticalScrollIndicator={false}
      >
        <ThemedText variant="captionBold" color={colors.textMuted}>
          IN ROOM
        </ThemedText>

        {/* Self */}
        <View
          style={[
            styles.participantCard,
            {
              padding: spacing.sm,
              gap: spacing.md,
              borderRadius: radii.md,
              borderColor: colors.border,
              borderWidth: 1,
              backgroundColor: colors.surface,
            },
          ]}
        >
          <View
            style={[
              styles.avatarMd,
              {
                backgroundColor: colors.primary,
                borderRadius: radii.full,
              },
            ]}
          >
            <ThemedText variant="captionBold" color={colors.onPrimary}>
              {extractInitials(selfName)}
            </ThemedText>
          </View>
          <View style={[styles.participantInfo, { gap: spacing.xs }]}>
            <ThemedText variant="smallBold" numberOfLines={1}>
              {selfName} (You)
            </ThemedText>
            <View style={[styles.badgeRow, { gap: spacing.xs }]}>
              <Badge label="In call" tone="success" size="sm" />
              {localRole ? <Badge label={localRole} tone="neutral" size="sm" /> : null}
            </View>
          </View>
          <View style={[styles.statusIcons, { gap: spacing.sm }]}>
            <AnimatedSidebarMic active={isMicEnabled} speaking={isLocalSpeaking} />
            {isCameraEnabled ? (
              <VideoIcon size={16} color={colors.primary} />
            ) : (
              <VideoOff size={16} color={colors.textMuted} />
            )}
            {isScreenSharing ? <MonitorUp size={16} color={colors.primary} /> : null}
          </View>
        </View>

        {/* Remotes */}
        {deduplicatedRemotes.length > 0 ? (
          deduplicatedRemotes.map((p) => {
            const isWaiting = p.status === 'Waiting to join';
            const micActive = Boolean(
              p.isMicActive ?? (p as { isMicEnabled?: boolean }).isMicEnabled,
            );
            const camActive = Boolean(
              p.isCameraActive ?? (p as { isCameraEnabled?: boolean }).isCameraEnabled,
            );
            return (
              <View
                key={p.identity}
                style={[
                  styles.participantCard,
                  {
                    padding: spacing.sm,
                    gap: spacing.md,
                    borderRadius: radii.md,
                    borderColor: colors.border,
                    borderWidth: 1,
                    backgroundColor: colors.surface,
                  },
                ]}
              >
                <View
                  style={[
                    styles.avatarMd,
                    {
                      backgroundColor: colors.primaryLight,
                      borderColor: colors.primaryBorder,
                      borderWidth: 1,
                      borderRadius: radii.full,
                    },
                  ]}
                >
                  <ThemedText variant="captionBold" color={colors.primaryText}>
                    {extractInitials(p.name)}
                  </ThemedText>
                </View>
                <View style={[styles.participantInfo, { gap: spacing.xs }]}>
                  <ThemedText variant="smallBold" numberOfLines={1}>
                    {p.name}
                  </ThemedText>
                  <View style={[styles.badgeRow, { gap: spacing.xs }]}>
                    <Badge
                      label={p.status || 'In call'}
                      tone={isWaiting ? 'warning' : 'success'}
                      size="sm"
                    />
                    {p.role ? <Badge label={p.role} tone="neutral" size="sm" /> : null}
                  </View>
                </View>
                <View style={[styles.statusIcons, { gap: spacing.sm }]}>
                  <AnimatedSidebarMic active={micActive} speaking={Boolean(p.isSpeaking)} />
                  {camActive ? (
                    <VideoIcon size={16} color={colors.primary} />
                  ) : (
                    <VideoOff size={16} color={colors.textMuted} />
                  )}
                  {p.isScreenSharing ? <MonitorUp size={16} color={colors.primary} /> : null}
                </View>
              </View>
            );
          })
        ) : (
          <View
            style={[
              styles.participantCard,
              {
                padding: spacing.sm,
                gap: spacing.md,
                borderRadius: radii.md,
                borderColor: colors.border,
                backgroundColor: colors.surface,
              },
            ]}
          >
            <View
              style={[
                styles.avatarMd,
                {
                  backgroundColor: colors.primaryLight,
                  borderColor: colors.primaryBorder,
                  borderWidth: 1,
                  borderRadius: radii.full,
                },
              ]}
            >
              <ThemedText variant="captionBold" color={colors.primaryText}>
                {extractInitials(clinicianName)}
              </ThemedText>
            </View>
            <View style={[styles.participantInfo, { gap: spacing.xs }]}>
              <ThemedText variant="smallBold" numberOfLines={1}>
                {clinicianName}
              </ThemedText>
              <Badge
                label={hasRemoteParticipant ? 'In call' : 'Waiting to join'}
                tone={hasRemoteParticipant ? 'success' : 'warning'}
                size="sm"
              />
            </View>
            <View style={[styles.statusIcons, { gap: spacing.sm }]}>
              {hasRemoteParticipant ? (
                <Mic size={16} color={colors.primary} />
              ) : (
                <MicOff size={16} color={colors.textMuted} />
              )}
              {hasRemoteParticipant ? (
                <VideoIcon size={16} color={colors.primary} />
              ) : (
                <VideoOff size={16} color={colors.textMuted} />
              )}
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
  },
  headerTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCircle: {
    width: 44,
    height: 44,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centeredText: {
    textAlign: 'center',
  },
  scrollFlex: {
    flex: 1,
  },
  bubbleRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  rowEnd: {
    justifyContent: 'flex-end',
  },
  rowStart: {
    justifyContent: 'flex-start',
  },
  avatarSm: {
    width: 28,
    height: 28,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarMd: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  bubbleCol: {
    maxWidth: '82%',
    gap: 4,
  },
  alignEnd: {
    alignItems: 'flex-end',
  },
  alignStart: {
    alignItems: 'flex-start',
  },
  bubble: {},
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  deliveryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderTopWidth: 1,
  },
  input: {
    flex: 1,
    minHeight: 38,
    maxHeight: 96,
    borderWidth: 1,
  },
  participantCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  participantInfo: {
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-start',
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  statusIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  micIndicatorSlot: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
});
