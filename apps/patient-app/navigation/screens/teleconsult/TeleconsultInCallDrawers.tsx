import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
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
  Eye,
  EyeOff,
  Lock,
  Mic,
  MicOff,
  MonitorUp,
  Send,
  ShieldCheck,
  Video as VideoIcon,
  VideoOff,
  X,
} from 'lucide-react-native';
import { useAppTheme } from '../../../contexts/ThemeContext';
import ThemedText from '../../../components/ui/ThemedText';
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

interface DrawerHeaderActionButtonProps {
  testID: string;
  accessibilityLabel: string;
  active?: boolean;
  onPress: () => void;
  children: React.ReactNode;
}

const DrawerHeaderActionButton: React.FC<DrawerHeaderActionButtonProps> = ({
  testID,
  accessibilityLabel,
  active = false,
  onPress,
  children,
}) => {
  const { colors, radii } = useAppTheme();
  const buttonSize = Platform.OS === 'web' ? 36 : 40;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: active }}
      hitSlop={Platform.OS === 'web' ? 0 : 6}
      onPress={onPress}
      style={(state: { pressed: boolean; hovered?: boolean }) => [
        styles.headerActionBtn,
        {
          width: buttonSize,
          height: buttonSize,
          borderRadius: radii.full,
          borderColor: active ? colors.primaryBorder : colors.border,
          backgroundColor: active
            ? colors.primarySubtle
            : state.hovered || state.pressed
              ? colors.surfaceHighlight
              : colors.surfaceSubtle,
          opacity: state.pressed ? 0.84 : 1,
        },
        Platform.OS === 'web'
          ? ({
              cursor: 'pointer',
              outlineStyle: 'none',
              transition: 'background-color 140ms ease, border-color 140ms ease',
            } as any)
          : null,
      ]}
    >
      {children}
    </Pressable>
  );
};

export interface PatientInCallChatDrawerProps {
  clinicianName: string;
  messages: ThreadMessage[];
  currentUserId: string;
  privacyBlurEnabled: boolean;
  onTogglePrivacyBlur: () => void;
  onSendMessage: (text: string) => Promise<void>;
  onClose: () => void;
  topInset?: number;
  bottomInset?: number;
}

export const PatientInCallChatDrawer: React.FC<PatientInCallChatDrawerProps> = ({
  clinicianName,
  messages,
  currentUserId,
  privacyBlurEnabled,
  onTogglePrivacyBlur,
  onSendMessage,
  onClose,
  topInset = 0,
  bottomInset = 0,
}) => {
  const { colors, spacing, radii, fontSizes, shadows } = useAppTheme();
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

  const canSend = Boolean(inputText.trim()) && !isSubmitting;
  const safeTop = Math.max(0, topInset);
  const safeBottom = Math.max(0, bottomInset);

  return (
    <KeyboardAvoidingView
      behavior={
        Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined
      }
      style={[styles.root, { backgroundColor: colors.surface }]}
    >
      {/* Header */}
      <View
        style={[
          styles.header,
          {
            paddingTop: safeTop + spacing.md,
            paddingBottom: spacing.sm + spacing.xs,
            paddingHorizontal: spacing.md,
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
          <DrawerHeaderActionButton
            testID="btn-toggle-privacy-blur"
            accessibilityLabel={privacyBlurEnabled ? 'Disable privacy blur' : 'Enable privacy blur'}
            active={privacyBlurEnabled}
            onPress={onTogglePrivacyBlur}
          >
            {privacyBlurEnabled ? (
              <EyeOff size={17} color={colors.primaryText} />
            ) : (
              <Eye size={17} color={colors.textSecondary} />
            )}
          </DrawerHeaderActionButton>
          <DrawerHeaderActionButton
            testID="btn-close-chat-drawer"
            accessibilityLabel="Close messages"
            onPress={onClose}
          >
            <X size={17} color={colors.textSecondary} />
          </DrawerHeaderActionButton>
        </View>
      </View>

      {privacyBlurEnabled && messages.length > 0 ? (
        <View
          style={[
            styles.privacyHintBar,
            {
              paddingHorizontal: spacing.md,
              paddingVertical: spacing.xs,
              backgroundColor: colors.primarySubtle,
              borderBottomColor: colors.primaryBorder,
              gap: spacing.xs,
            },
          ]}
        >
          <EyeOff size={13} color={colors.primaryText} />
          <ThemedText variant="caption" color={colors.primaryText}>
            Privacy blur active — press and hold a message to reveal
          </ThemedText>
        </View>
      ) : null}

      {/* Messages */}
      {messages.length === 0 ? (
        <View
          style={[
            styles.emptyState,
            {
              padding: spacing.xl,
              gap: spacing.sm,
              backgroundColor: colors.background,
            },
          ]}
        >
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
            <Lock size={22} color={colors.primary} />
          </View>
          <ThemedText variant="bodyBold">Private In-Call Chat</ThemedText>
          <ThemedText variant="small" color={colors.textMuted} style={styles.centeredText}>
            Send notes or questions directly to {clinicianName} during your consultation.
          </ThemedText>
          <View
            style={[
              styles.emptySecurityPill,
              {
                paddingHorizontal: spacing.sm + spacing.xs,
                paddingVertical: spacing.xs,
                borderRadius: radii.full,
                backgroundColor: colors.surface,
                borderColor: colors.border,
                gap: spacing.xs,
                marginTop: spacing.xs,
              },
            ]}
          >
            <ShieldCheck size={13} color={colors.primary} />
            <ThemedText variant="caption" color={colors.textSecondary}>
              Encrypted during this visit
            </ThemedText>
          </View>
        </View>
      ) : (
        <ScrollView
          ref={scrollRef}
          style={[styles.scrollFlex, { backgroundColor: colors.background }]}
          contentContainerStyle={{
            paddingHorizontal: spacing.md,
            paddingTop: spacing.md,
            paddingBottom: spacing.lg,
            gap: spacing.md,
          }}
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
                      shadows.sm,
                      {
                        paddingHorizontal: spacing.md,
                        paddingVertical: spacing.sm + 2,
                        borderRadius: radii.xl,
                        backgroundColor: isMe ? colors.primary : colors.surface,
                        borderColor: isMe ? colors.transparent : colors.border,
                        borderWidth: isMe ? 0 : 1,
                        borderBottomRightRadius: isMe ? radii.xs : radii.xl,
                        borderBottomLeftRadius: isMe ? radii.xl : radii.xs,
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
          styles.composerHost,
          {
            paddingTop: spacing.sm + 2,
            paddingHorizontal: spacing.md,
            paddingBottom: Math.max(safeBottom, spacing.md),
            borderTopColor: colors.border,
            backgroundColor: colors.surface,
          },
        ]}
      >
        <View
          style={[
            styles.composerPill,
            {
              gap: spacing.xs,
              paddingLeft: spacing.md,
              paddingRight: spacing.xs,
              paddingVertical: spacing.xs,
              borderRadius: radii.xl,
              borderColor: colors.border,
              backgroundColor: colors.surfaceSubtle,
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
                paddingVertical: spacing.xs,
                color: colors.text,
                fontSize: fontSizes.sm,
              },
              Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
            ]}
          />
          <Pressable
            testID="btn-send-chat-message"
            accessibilityRole="button"
            accessibilityLabel="Send message"
            disabled={!canSend}
            onPress={() => void handleSend()}
            style={({ pressed }) => [
              styles.sendCircleBtn,
              {
                borderRadius: radii.full,
                backgroundColor: canSend ? colors.primary : colors.surfaceMuted,
                opacity: pressed && canSend ? 0.85 : 1,
              },
              Platform.OS === 'web'
                ? ({
                    cursor: canSend ? 'pointer' : 'not-allowed',
                    outlineStyle: 'none',
                    transition: 'background-color 140ms ease',
                  } as any)
                : null,
            ]}
          >
            {isSubmitting ? (
              <ActivityIndicator size="small" color={colors.onPrimary} />
            ) : (
              <Send
                size={16}
                color={canSend ? colors.onPrimary : colors.textMuted}
              />
            )}
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
};

const AnimatedSidebarMic: React.FC<{ active: boolean; speaking?: boolean }> = ({
  active,
  speaking = false,
}) => {
  const { colors } = useAppTheme();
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
        <MicOff size={15} color={colors.textMuted} />
      ) : speaking ? (
        <Animated.View
          style={{
            opacity: iconOpacity,
            transform: [{ scale: iconScale }],
          }}
        >
          <Svg width={15} height={15} viewBox="0 0 24 24">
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
        <Mic size={15} color={colors.primary} />
      )}
    </View>
  );
};

interface ParticipantStatusIconChipProps {
  active: boolean;
  children: React.ReactNode;
}

const ParticipantStatusIconChip: React.FC<ParticipantStatusIconChipProps> = ({
  active,
  children,
}) => {
  const { colors, radii } = useAppTheme();
  return (
    <View
      style={[
        styles.statusIconChip,
        {
          borderRadius: radii.full,
          backgroundColor: active ? colors.primarySubtle : colors.surfaceSubtle,
          borderColor: active ? colors.primaryBorder : colors.border,
        },
      ]}
    >
      {children}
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
  topInset?: number;
  bottomInset?: number;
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
  topInset = 0,
  bottomInset = 0,
}) => {
  const { colors, spacing, radii, shadows } = useAppTheme();
  const safeTop = Math.max(0, topInset);
  const safeBottom = Math.max(0, bottomInset);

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
            paddingTop: safeTop + spacing.md,
            paddingBottom: spacing.sm + spacing.xs,
            paddingHorizontal: spacing.md,
            borderBottomColor: colors.border,
            backgroundColor: colors.surface,
          },
        ]}
      >
        <View style={[styles.headerTitleRow, { gap: spacing.xs }]}>
          <ThemedText variant="bodyBold">Participants</ThemedText>
          <Badge label={String(totalCount)} tone="primary" size="sm" />
        </View>
        <DrawerHeaderActionButton
          testID="btn-close-participants"
          accessibilityLabel="Close participants roster"
          onPress={onClose}
        >
          <X size={17} color={colors.textSecondary} />
        </DrawerHeaderActionButton>
      </View>

      <ScrollView
        style={[styles.scrollFlex, { backgroundColor: colors.background }]}
        contentContainerStyle={{
          paddingHorizontal: spacing.md,
          paddingTop: spacing.md,
          paddingBottom: safeBottom + spacing.lg,
          gap: spacing.sm + 2,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.sectionHeaderRow}>
          <ThemedText variant="captionBold" color={colors.textMuted}>
            IN ROOM
          </ThemedText>
          <ThemedText variant="caption" color={colors.textMuted}>
            {totalCount} {totalCount === 1 ? 'person' : 'people'}
          </ThemedText>
        </View>

        {/* Self */}
        <View
          style={[
            styles.participantCard,
            shadows.sm,
            {
              paddingHorizontal: spacing.md,
              paddingVertical: spacing.sm + spacing.xs,
              gap: spacing.md,
              borderRadius: radii.lg,
              borderColor: isLocalSpeaking ? colors.primaryBorder : colors.border,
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
          <View style={[styles.statusIcons, { gap: spacing.xs }]}>
            <ParticipantStatusIconChip active={isMicEnabled}>
              <AnimatedSidebarMic active={isMicEnabled} speaking={isLocalSpeaking} />
            </ParticipantStatusIconChip>
            <ParticipantStatusIconChip active={isCameraEnabled}>
              {isCameraEnabled ? (
                <VideoIcon size={15} color={colors.primary} />
              ) : (
                <VideoOff size={15} color={colors.textMuted} />
              )}
            </ParticipantStatusIconChip>
            {isScreenSharing ? (
              <ParticipantStatusIconChip active={true}>
                <MonitorUp size={15} color={colors.primary} />
              </ParticipantStatusIconChip>
            ) : null}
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
            const isSpeaking = Boolean(p.isSpeaking);
            return (
              <View
                key={p.identity}
                style={[
                  styles.participantCard,
                  shadows.sm,
                  {
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.sm + spacing.xs,
                    gap: spacing.md,
                    borderRadius: radii.lg,
                    borderColor: isSpeaking ? colors.primaryBorder : colors.border,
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
                <View style={[styles.statusIcons, { gap: spacing.xs }]}>
                  <ParticipantStatusIconChip active={micActive}>
                    <AnimatedSidebarMic active={micActive} speaking={isSpeaking} />
                  </ParticipantStatusIconChip>
                  <ParticipantStatusIconChip active={camActive}>
                    {camActive ? (
                      <VideoIcon size={15} color={colors.primary} />
                    ) : (
                      <VideoOff size={15} color={colors.textMuted} />
                    )}
                  </ParticipantStatusIconChip>
                  {p.isScreenSharing ? (
                    <ParticipantStatusIconChip active={true}>
                      <MonitorUp size={15} color={colors.primary} />
                    </ParticipantStatusIconChip>
                  ) : null}
                </View>
              </View>
            );
          })
        ) : (
          <View
            style={[
              styles.participantCard,
              shadows.sm,
              {
                paddingHorizontal: spacing.md,
                paddingVertical: spacing.sm + spacing.xs,
                gap: spacing.md,
                borderRadius: radii.lg,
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
            <View style={[styles.statusIcons, { gap: spacing.xs }]}>
              <ParticipantStatusIconChip active={hasRemoteParticipant}>
                {hasRemoteParticipant ? (
                  <Mic size={15} color={colors.primary} />
                ) : (
                  <MicOff size={15} color={colors.textMuted} />
                )}
              </ParticipantStatusIconChip>
              <ParticipantStatusIconChip active={hasRemoteParticipant}>
                {hasRemoteParticipant ? (
                  <VideoIcon size={15} color={colors.primary} />
                ) : (
                  <VideoOff size={15} color={colors.textMuted} />
                )}
              </ParticipantStatusIconChip>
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
  headerActionBtn: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  privacyHintBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCircle: {
    width: 56,
    height: 56,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptySecurityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  centeredText: {
    textAlign: 'center',
  },
  scrollFlex: {
    flex: 1,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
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
    width: 30,
    height: 30,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarMd: {
    width: 40,
    height: 40,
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
  composerHost: {
    borderTopWidth: 1,
  },
  composerPill: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderWidth: 1,
  },
  input: {
    flex: 1,
    minHeight: 34,
    maxHeight: 96,
  },
  sendCircleBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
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
  statusIconChip: {
    width: 30,
    height: 30,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micIndicatorSlot: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
});
