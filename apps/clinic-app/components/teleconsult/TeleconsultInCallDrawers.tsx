import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import ThemedText from '../ui/ThemedText';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Chip from '../ui/Chip';
import Icon from '../ui/Icon';
import { theme } from '../../constants/theme';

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

export interface ClinicInCallChatPanelProps {
  conversationId?: string;
  conversationScope?: string;
  conversationTitle: string;
  scopeLabel: string;
  messages: ThreadMessage[];
  currentUserId: string;
  onSendMessage: (text: string, isInternal: boolean) => Promise<void>;
  onResendMessage?: (messageId: string) => Promise<void>;
  onAcknowledgeMessage?: (messageId: string) => Promise<void>;
  noticeBannerText?: string;
  privacyBlurEnabled: boolean;
  onTogglePrivacyBlur: () => void;
  onClose?: () => void;
  canWriteInternalNotes?: boolean;
  isLoading?: boolean;
  error?: string | null;
}

export const ClinicInCallChatPanel: React.FC<ClinicInCallChatPanelProps> = ({
  conversationTitle,
  scopeLabel,
  messages,
  currentUserId,
  onSendMessage,
  onResendMessage,
  onAcknowledgeMessage,
  noticeBannerText,
  privacyBlurEnabled,
  onTogglePrivacyBlur,
  onClose,
  canWriteInternalNotes = true,
  isLoading = false,
  error = null,
}) => {
  const [inputText, setInputText] = useState('');
  const [isInternal, setIsInternal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [peekingMessageId, setPeekingMessageId] = useState<string | null>(null);
  const scrollViewRef = useRef<ScrollView>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated: true });
    }, 40);
    return () => clearTimeout(timer);
  }, [messages.length]);

  const handleSend = useCallback(async () => {
    const trimmed = inputText.trim();
    if (!trimmed || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onSendMessage(trimmed, isInternal);
      setInputText('');
      setIsInternal(false);
    } catch {
      // Handled by caller
    } finally {
      setIsSubmitting(false);
    }
  }, [inputText, isInternal, isSubmitting, onSendMessage]);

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
    <View style={styles.drawerRoot}>
      {/* Header */}
      <View style={styles.drawerHeader}>
        <View style={styles.headerTitleCol}>
          <View style={styles.headerTitleRow}>
            <ThemedText variant="bodyBold" numberOfLines={1}>
              Messages
            </ThemedText>
            <Badge label={scopeLabel} variant="neutral" size="xs" />
          </View>
          <ThemedText variant="caption" color={theme.colors.textMuted} numberOfLines={1}>
            {conversationTitle}
          </ThemedText>
        </View>

        <View style={styles.headerActions}>
          <Button
            testID="btn-toggle-privacy-blur"
            variant={privacyBlurEnabled ? 'primarySubtle' : 'ghost'}
            size="xs"
            icon={privacyBlurEnabled ? 'eyeOff' : 'eye'}
            iconOnly
            tooltip={privacyBlurEnabled ? 'Disable privacy blur' : 'Enable privacy blur'}
            accessibilityLabel={privacyBlurEnabled ? 'Disable patient privacy blur' : 'Enable patient privacy blur'}
            onPress={onTogglePrivacyBlur}
          />
          {onClose ? (
            <Button
              testID="btn-close-chat-drawer"
              variant="ghost"
              size="xs"
              icon="close"
              iconOnly
              tooltip="Close chat"
              accessibilityLabel="Close chat"
              onPress={onClose}
            />
          ) : null}
        </View>
      </View>

      {/* Pre-Join Notice */}
      {noticeBannerText ? (
        <View testID="message-thread-notice-banner" style={styles.noticeStrip}>
          <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.infoText} />
          <ThemedText variant="caption" color={theme.colors.infoText} style={styles.noticeText}>
            {noticeBannerText}
          </ThemedText>
        </View>
      ) : null}

      {/* Thread Content */}
      {isLoading ? (
        <View style={styles.centerState}>
          <ActivityIndicator size="small" color={theme.colors.primary} />
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            Loading conversation...
          </ThemedText>
        </View>
      ) : error ? (
        <View style={styles.centerState}>
          <Badge label="Connection Error" variant="emergency" icon="alertCircle" size="sm" />
          <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.centeredText}>
            {error}
          </ThemedText>
        </View>
      ) : messages.length === 0 ? (
        <View style={styles.centerState}>
          <View style={styles.emptyIconCircle}>
            <Icon name="lock" size={theme.sizes.iconMd} color={theme.colors.primary} />
          </View>
          <ThemedText variant="smallBold">Encrypted In-Call Chat</ThemedText>
          <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.centeredText}>
            Messages sent here are delivered live to participants in this consultation.
          </ThemedText>
        </View>
      ) : (
        <ScrollView
          ref={scrollViewRef}
          style={styles.scrollBody}
          contentContainerStyle={styles.messagesList}
          showsVerticalScrollIndicator={false}
        >
          {messages.map((msg) => {
            const isMe = msg.senderType === 'Staff' && msg.senderId === currentUserId;
            const isInternalNote = msg.visibility === 'Internal';
            const isObscured = privacyBlurEnabled && peekingMessageId !== msg.id;

            if (isInternalNote) {
              return (
                <Pressable
                  key={msg.id}
                  onPressIn={() => setPeekingMessageId(msg.id)}
                  onPressOut={() => setPeekingMessageId(null)}
                  style={styles.internalCard}
                >
                  <View style={styles.internalTopRow}>
                    <Badge label="Internal Note" variant="warning" icon="lock" size="xs" />
                    <ThemedText variant="caption" color={theme.colors.warningText}>
                      {formatMessageTime(msg.clientSentAtUtc)}
                    </ThemedText>
                  </View>
                  <ThemedText variant="small" color={theme.colors.warningText}>
                    {isObscured ? '••••••••••••••••••••••••' : msg.contentText}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {msg.senderDisplayName}
                  </ThemedText>
                </Pressable>
              );
            }

            return (
              <Pressable
                key={msg.id}
                onPressIn={() => setPeekingMessageId(msg.id)}
                onPressOut={() => setPeekingMessageId(null)}
                style={[styles.bubbleRow, isMe ? styles.bubbleRowMe : styles.bubbleRowOther]}
              >
                {!isMe ? (
                  <View style={styles.msgAvatar}>
                    <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                      {extractInitials(msg.senderDisplayName)}
                    </ThemedText>
                  </View>
                ) : null}

                <View style={[styles.bubbleCol, isMe ? styles.bubbleColMe : styles.bubbleColOther]}>
                  {!isMe ? (
                    <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.senderLabel}>
                      {msg.senderDisplayName}
                    </ThemedText>
                  ) : null}

                  <View style={[styles.bubble, isMe ? styles.bubbleMe : styles.bubbleOther]}>
                    <ThemedText
                      variant="small"
                      color={isMe ? theme.colors.onPrimary : theme.colors.text}
                    >
                      {isObscured ? '••••••••••••••••••••••' : msg.contentText}
                    </ThemedText>

                    {msg.requiresAcknowledgement ? (
                      <View style={styles.ackRow}>
                        {msg.isAcknowledged ? (
                          <Badge
                            label={`Understood by ${msg.acknowledgedByName ?? 'recipient'}`}
                            variant="success"
                            icon="check"
                            size="xs"
                          />
                        ) : onAcknowledgeMessage && !isMe ? (
                          <Button
                            title="Mark as Understood"
                            variant="primarySubtle"
                            size="xs"
                            icon="check"
                            onPress={() => void onAcknowledgeMessage(msg.id)}
                          />
                        ) : (
                          <Badge label="Awaiting acknowledgement" variant="neutral" size="xs" />
                        )}
                      </View>
                    ) : null}
                  </View>

                  <View style={[styles.metaRow, isMe ? styles.metaRowMe : styles.metaRowOther]}>
                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      {formatMessageTime(msg.clientSentAtUtc)}
                    </ThemedText>
                    {isMe && msg.state === 'Received' ? (
                      <View style={styles.deliveryChip}>
                        <Icon name="checkCircle" size={12} color={theme.colors.primary} />
                        <ThemedText variant="caption" color={theme.colors.primary}>
                          Delivered
                        </ThemedText>
                      </View>
                    ) : isMe && msg.state === 'Waiting' ? (
                      <View style={styles.deliveryChip}>
                        <Icon name="check" size={12} color={theme.colors.textMuted} />
                        <ThemedText variant="caption" color={theme.colors.textMuted}>
                          Sent
                        </ThemedText>
                      </View>
                    ) : isMe && msg.state === 'NotReceived' && onResendMessage ? (
                      <Button
                        title="Resend"
                        variant="dangerGhost"
                        size="xs"
                        onPress={() => void onResendMessage(msg.id)}
                      />
                    ) : null}
                  </View>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Composer */}
      <View style={styles.composer}>
        {canWriteInternalNotes ? (
          <View style={styles.composerTopChips}>
            <Chip
              label={isInternal ? 'Internal Note: On' : 'Internal Note'}
              icon="lock"
              size="xs"
              tone="warning"
              active={isInternal}
              onPress={() => setIsInternal((prev) => !prev)}
              accessibilityLabel="Toggle internal staff note"
            />
          </View>
        ) : null}

        <View style={styles.composerRow}>
          <TextInput
            value={inputText}
            onChangeText={setInputText}
            placeholder={isInternal ? 'Write care-team note...' : 'Write a message...'}
            placeholderTextColor={theme.colors.textMuted}
            multiline
            onKeyPress={handleKeyPress}
            onSubmitEditing={() => void handleSend()}
            blurOnSubmit={false}
            accessibilityLabel="Message input field"
            style={[
              styles.composerInput,
              isInternal && styles.composerInputInternal,
            ]}
          />
          <Button
            title="Send"
            variant="primary"
            size="sm"
            icon="send"
            iconOnly
            disabled={!inputText.trim() || isSubmitting}
            loading={isSubmitting}
            tooltip="Send message"
            accessibilityLabel="Send message"
            onPress={() => void handleSend()}
          />
        </View>
      </View>
    </View>
  );
};

const AnimatedSidebarMic: React.FC<{ active: boolean; speaking?: boolean }> = ({
  active,
  speaking = false,
}) => {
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

  const iconSize = theme.sizes.iconSm;

  return (
    <View
      style={styles.micIndicatorSlot}
      accessibilityLabel={!active ? 'Microphone muted' : speaking ? 'Speaking' : 'Microphone active'}
    >
      {!active ? (
        <Icon name="micOff" size={iconSize} color={theme.colors.textMuted} />
      ) : speaking ? (
        <Animated.View
          style={{
            opacity: iconOpacity,
            transform: [{ scale: iconScale }],
          }}
        >
          <Svg width={iconSize} height={iconSize} viewBox="0 0 24 24">
            <Rect
              x="9"
              y="2"
              width="6"
              height="13"
              rx="3"
              fill={theme.colors.primary}
              stroke={theme.colors.primary}
              strokeWidth={2}
            />
            <Path
              d="M19 10v2a7 7 0 0 1-14 0v-2"
              fill="none"
              stroke={theme.colors.primary}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Path
              d="M12 19v3"
              fill="none"
              stroke={theme.colors.primary}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </Animated.View>
      ) : (
        <Icon name="mic" size={iconSize} color={theme.colors.primary} />
      )}
    </View>
  );
};

export interface ClinicParticipantsSidebarProps {
  selfName: string;
  participantName: string;
  participants: CallStageParticipant[];
  hasRemoteParticipant: boolean;
  isMicEnabled: boolean;
  isCameraEnabled: boolean;
  isScreenSharing: boolean;
  isLocalSpeaking?: boolean;
  patientLink?: string;
  patientPin?: string;
  onSharePatientLink?: () => void | Promise<void>;
  onCopyPatientPin?: () => void | Promise<void>;
  onClose: () => void;
}

export const ClinicParticipantsSidebar: React.FC<ClinicParticipantsSidebarProps> = ({
  selfName,
  participantName,
  participants,
  hasRemoteParticipant,
  isMicEnabled,
  isCameraEnabled,
  isScreenSharing,
  isLocalSpeaking = false,
  patientLink,
  patientPin,
  onSharePatientLink,
  onCopyPatientPin,
  onClose,
}) => {
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [copiedPin, setCopiedPin] = useState(false);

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

  const handleCopyInvite = useCallback(async () => {
    if (!onSharePatientLink) return;
    await onSharePatientLink();
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2000);
  }, [onSharePatientLink]);

  const handleCopyPin = useCallback(async () => {
    if (!onCopyPatientPin) return;
    await onCopyPatientPin();
    setCopiedPin(true);
    setTimeout(() => setCopiedPin(false), 2000);
  }, [onCopyPatientPin]);

  return (
    <View style={styles.drawerRoot}>
      {/* Header */}
      <View style={styles.drawerHeader}>
        <View style={styles.headerTitleRow}>
          <ThemedText variant="bodyBold">Participants</ThemedText>
          <Badge label={String(totalCount)} variant="primary" size="xs" />
        </View>
        <Button
          testID="btn-close-participants"
          variant="ghost"
          size="xs"
          icon="close"
          iconOnly
          tooltip="Close participants"
          accessibilityLabel="Close participants roster"
          onPress={onClose}
        />
      </View>

      {/* Invite Link & PIN */}
      {patientLink || onSharePatientLink || patientPin || onCopyPatientPin ? (
        <View style={styles.inviteSection}>
          <View style={styles.inviteGroup}>
            <ThemedText variant="captionBold" color={theme.colors.textMuted}>
              GUEST INVITE LINK
            </ThemedText>
            <View style={styles.inviteBox}>
              <ThemedText
                variant="caption"
                color={theme.colors.textSecondary}
                numberOfLines={1}
                ellipsizeMode="middle"
                style={styles.inviteMonoText}
              >
                {patientLink || 'Consultation Invite Link'}
              </ThemedText>
              {onSharePatientLink ? (
                <Button
                  testID="btn-roster-copy-invite"
                  variant="ghost"
                  size="xs"
                  icon={copiedInvite ? 'check' : 'copy'}
                  iconOnly
                  tooltip={copiedInvite ? 'Copied!' : 'Copy invite link'}
                  accessibilityLabel={copiedInvite ? 'Copied!' : 'Copy consultation invite link'}
                  onPress={() => void handleCopyInvite()}
                />
              ) : null}
            </View>
          </View>

          {patientPin ? (
            <View style={styles.inviteGroup}>
              <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                ACCESS PIN
              </ThemedText>
              <View style={styles.inviteBox}>
                <ThemedText
                  testID="text-roster-invite-pin"
                  variant="bodyBold"
                  style={styles.pinValueText}
                >
                  {patientPin}
                </ThemedText>
                {onCopyPatientPin ? (
                  <Button
                    testID="btn-roster-copy-pin"
                    variant="ghost"
                    size="xs"
                    icon={copiedPin ? 'check' : 'copy'}
                    iconOnly
                    tooltip={copiedPin ? 'Copied!' : 'Copy access PIN'}
                    accessibilityLabel={copiedPin ? 'Copied!' : 'Copy access PIN'}
                    onPress={() => void handleCopyPin()}
                  />
                ) : null}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Attendees List */}
      <ScrollView
        style={styles.scrollBody}
        contentContainerStyle={styles.rosterContent}
        showsVerticalScrollIndicator={false}
      >
        <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.sectionLabel}>
          IN ROOM
        </ThemedText>

        {/* Local Self */}
        <View style={styles.participantRow}>
          <View style={[styles.participantAvatar, styles.participantAvatarSelf]}>
            <ThemedText variant="captionBold" color={theme.colors.onPrimary}>
              {extractInitials(selfName)}
            </ThemedText>
          </View>
          <View style={styles.participantInfo}>
            <ThemedText variant="smallBold" numberOfLines={1}>
              {selfName} (You)
            </ThemedText>
            <View style={styles.participantBadgesRow}>
              <Badge label="In call" variant="success" size="xs" />
              {localRole ? <Badge label={localRole} variant="neutral" size="xs" /> : null}
            </View>
          </View>
          <View style={styles.participantIcons}>
            <AnimatedSidebarMic active={isMicEnabled} speaking={isLocalSpeaking} />
            <Icon
              name={isCameraEnabled ? 'video' : 'videoOff'}
              size={theme.sizes.iconSm}
              color={isCameraEnabled ? theme.colors.primary : theme.colors.textMuted}
            />
            {isScreenSharing ? (
              <Icon name="screenShare" size={theme.sizes.iconSm} color={theme.colors.primary} />
            ) : null}
          </View>
        </View>

        {/* Remote Participants */}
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
                style={styles.participantRow}
              >
                <View style={styles.participantAvatar}>
                  <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                    {extractInitials(p.name)}
                  </ThemedText>
                </View>
                <View style={styles.participantInfo}>
                  <ThemedText variant="smallBold" numberOfLines={1}>
                    {p.name}
                  </ThemedText>
                  <View style={styles.participantBadgesRow}>
                    <Badge
                      label={p.status || 'In call'}
                      variant={isWaiting ? 'warning' : 'success'}
                      size="xs"
                    />
                    {p.role ? <Badge label={p.role} variant="neutral" size="xs" /> : null}
                  </View>
                </View>
                <View style={styles.participantIcons}>
                  <AnimatedSidebarMic active={micActive} speaking={Boolean(p.isSpeaking)} />
                  <Icon
                    name={camActive ? 'video' : 'videoOff'}
                    size={theme.sizes.iconSm}
                    color={camActive ? theme.colors.primary : theme.colors.textMuted}
                  />
                  {p.isScreenSharing ? (
                    <Icon name="screenShare" size={theme.sizes.iconSm} color={theme.colors.primary} />
                  ) : null}
                </View>
              </View>
            );
          })
        ) : (
          <View style={styles.participantRow}>
            <View style={styles.participantAvatar}>
              <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                {extractInitials(participantName)}
              </ThemedText>
            </View>
            <View style={styles.participantInfo}>
              <ThemedText variant="smallBold" numberOfLines={1}>
                {participantName}
              </ThemedText>
              <Badge
                label={hasRemoteParticipant ? 'In call' : 'Waiting to join'}
                variant={hasRemoteParticipant ? 'success' : 'warning'}
                size="xs"
              />
            </View>
            <View style={styles.participantIcons}>
              <Icon
                name={hasRemoteParticipant ? 'mic' : 'micOff'}
                size={theme.sizes.iconSm}
                color={hasRemoteParticipant ? theme.colors.primary : theme.colors.textMuted}
              />
              <Icon
                name={hasRemoteParticipant ? 'video' : 'videoOff'}
                size={theme.sizes.iconSm}
                color={hasRemoteParticipant ? theme.colors.primary : theme.colors.textMuted}
              />
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  drawerRoot: {
    flex: 1,
    backgroundColor: theme.colors.surface,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  headerTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs / 2,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flexShrink: 0,
  },
  noticeStrip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    backgroundColor: theme.colors.infoBg,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.infoBorder,
  },
  noticeText: {
    flex: 1,
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing.xl,
    gap: theme.spacing.sm,
  },
  emptyIconCircle: {
    width: 44,
    height: 44,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primarySubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centeredText: {
    textAlign: 'center',
  },
  scrollBody: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  messagesList: {
    padding: theme.spacing.md,
    gap: theme.spacing.md,
  },
  internalCard: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  internalTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  bubbleRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: theme.spacing.sm,
  },
  bubbleRowMe: {
    justifyContent: 'flex-end',
  },
  bubbleRowOther: {
    justifyContent: 'flex-start',
  },
  msgAvatar: {
    width: 28,
    height: 28,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primaryLight,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  bubbleCol: {
    maxWidth: '82%',
    gap: theme.spacing.xs / 2,
  },
  bubbleColMe: {
    alignItems: 'flex-end',
  },
  bubbleColOther: {
    alignItems: 'flex-start',
  },
  senderLabel: {
    paddingHorizontal: theme.spacing.xs / 2,
  },
  bubble: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.lg,
    gap: theme.spacing.xs,
  },
  bubbleMe: {
    backgroundColor: theme.colors.primary,
    borderBottomRightRadius: theme.radii.xs,
  },
  bubbleOther: {
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    borderBottomLeftRadius: theme.radii.xs,
  },
  ackRow: {
    marginTop: theme.spacing.xs,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.xs / 2,
  },
  metaRowMe: {
    justifyContent: 'flex-end',
  },
  metaRowOther: {
    justifyContent: 'flex-start',
  },
  deliveryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  composer: {
    padding: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    gap: theme.spacing.sm,
  },
  composerTopChips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: theme.spacing.sm,
  },
  composerInput: {
    flex: 1,
    minHeight: 38,
    maxHeight: 96,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceSubtle,
    color: theme.colors.text,
    fontSize: theme.fontSizes.sm,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
  },
  composerInputInternal: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
  },
  inviteSection: {
    padding: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    gap: theme.spacing.md,
  },
  inviteGroup: {
    gap: theme.spacing.xs,
  },
  inviteBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.xs,
    paddingLeft: theme.spacing.md,
    paddingRight: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  inviteMonoText: {
    flex: 1,
    fontFamily: theme.fonts.mono['400'],
  },
  pinValueText: {
    fontFamily: theme.fonts.mono['700'],
    letterSpacing: 2,
  },
  rosterContent: {
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  sectionLabel: {
    marginBottom: theme.spacing.xs / 2,
  },
  participantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  participantBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  participantAvatar: {
    width: 34,
    height: 34,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primaryLight,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  participantAvatarSelf: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  participantInfo: {
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-start',
    gap: theme.spacing.xs,
  },
  participantIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexShrink: 0,
  },
  micIndicatorSlot: {
    width: 24,
    height: 24,
    borderRadius: theme.radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
});
