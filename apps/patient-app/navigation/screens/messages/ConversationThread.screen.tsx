import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { StaticScreenProps } from '@react-navigation/native';
import { AttachmentPreviewModal, MessageThread } from '@clinicez/comms-sdk/native-ui';
import type {
  AttachmentPreviewData,
  ThreadAttachment,
  ThreadMessage,
} from '@clinicez/comms-sdk/native-ui';
import {
  formatMessageCategory,
  formatRequestStatus,
  isConversationClosed,
  isRedundantCategorySubject,
} from '@clinicez/comms-sdk/core';
import Screen from '../../../components/layout/Screen';
import Badge from '../../../components/ui/Badge';
import { AppIcon } from '../../../components/ui/Icon';
import BackButton from '../../../components/ui/BackButton';
import IconButton from '../../../components/ui/IconButton';
import ThemedText from '../../../components/ui/ThemedText';
import {
  renderNativePdfPreview,
  supportsNativeInlinePdf,
} from '../../../components/files/NativePdfPreview';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { useAuth } from '../../../contexts/AuthContext';
import { usePrivacy } from '../../../contexts/PrivacyContext';
import {
  communicationsService,
  type PatientConversationDetailDto,
} from '../../../services/comms/communicationsService';
import {
  extractSendErrorMessage,
  formatDeclineReasonCode,
  getPatientClosedBannerText,
  getPatientStatusBadgeTone,
  isTerminalSendError,
  mapPatientMessageToThreadMessage,
  resolvePatientThreadSenderName,
  sortThreadMessages,
} from '../../../services/comms/threadHelpers';
import { dialog } from '../../../utils/dialog';

export {
  formatDeclineReasonCode,
  getPatientClosedBannerText,
  isTerminalSendError,
  mapPatientMessageToThreadMessage,
  resolvePatientThreadSenderName,
  sortThreadMessages,
};

interface PendingOptimisticPayload {
  clientMessageId: string;
  contentText: string;
  attachments?: ThreadAttachment[];
}

type Props = StaticScreenProps<{
  conversationId: string;
  title?: string;
  scope?: string;
}>;

export default function ConversationThreadScreen({ route }: Props) {
  const { colors, spacing, sizes } = useAppTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const { getToken, internalPatientId, userId } = useAuth();
  const {
    privacyBlurEnabled,
    togglePrivacyBlur,
    hideConversation,
  } = usePrivacy();

  const { conversationId, title: initialTitle, scope: initialScope } = route.params;

  const [conversation, setConversation] = useState<PatientConversationDetailDto | null>(null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewAttachment, setPreviewAttachment] = useState<ThreadAttachment | null>(null);
  const mountedRef = useRef(true);
  const pendingPayloadsRef = useRef<Map<string, PendingOptimisticPayload>>(new Map());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const title = conversation?.facilityName ?? initialTitle ?? 'Conversation';
  const scope = conversation?.homeFacilityType ?? initialScope ?? 'Facility';
  const isClosed = isConversationClosed(conversation);
  const isDeclined =
    conversation?.status === 'Declined' || conversation?.triageDisposition === 'Declined';
  const closedBannerText = isClosed ? getPatientClosedBannerText(conversation) : null;

  const knownPatientNames = useMemo(() => {
    const names: string[] = [];
    for (const m of messages) {
      if ((m.senderType === 'Patient' || (m.senderType as string) === 'Guardian') && m.senderDisplayName) {
        names.push(m.senderDisplayName);
      }
    }
    return names;
  }, [messages]);

  const loadThread = useCallback(async () => {
    try {
      const detail = await communicationsService.getConversationDetail(getToken, conversationId);
      if (!mountedRef.current) return;
      setConversation(detail);
      const patientSideNames = (detail.messages ?? [])
        .filter((m) => m.senderType === 'Patient' || (m.senderType as string) === 'Guardian')
        .map((m) => m.senderName);
      const mapped = (detail.messages ?? []).map((m) =>
        mapPatientMessageToThreadMessage(m, detail.facilityName, patientSideNames),
      );

      if (isConversationClosed(detail)) {
        pendingPayloadsRef.current.clear();
        setMessages(sortThreadMessages(mapped));
      } else {
        const persistedClientIds = new Set(
          (detail.messages ?? []).map((m) => m.clientMessageId).filter(Boolean),
        );
        for (const pendingId of Array.from(pendingPayloadsRef.current.keys())) {
          if (persistedClientIds.has(pendingId)) {
            pendingPayloadsRef.current.delete(pendingId);
          }
        }
        setMessages((prev) => {
          const retainedOptimistic = prev.filter(
            (m) => pendingPayloadsRef.current.has(m.id) && !persistedClientIds.has(m.id),
          );
          return sortThreadMessages([...mapped, ...retainedOptimistic]);
        });
      }
      setError(null);
    } catch (err: any) {
      console.warn('[ConversationThread] Failed to load messages:', err);
      if (!mountedRef.current) return;
      setError(err?.message ?? 'Failed to load conversation thread.');
    } finally {
      if (mountedRef.current) {
        setIsLoading(false);
      }
    }
  }, [conversationId, getToken]);

  useEffect(() => {
    loadThread();
  }, [loadThread]);

  useFocusEffect(
    useCallback(() => {
      loadThread();
      const timer = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        loadThread();
      }, 10_000);
      return () => clearInterval(timer);
    }, [loadThread]),
  );

  const handlePickAttachment = useCallback(async (): Promise<ThreadAttachment | null> => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['image/*', 'application/pdf'],
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets || result.assets.length === 0) {
        return null;
      }

      const file = result.assets[0];
      const fileSize = file.size ?? file.file?.size;
      if (fileSize && fileSize > 15 * 1024 * 1024) {
        dialog.alert('File Too Large', 'Maximum file size is 15 MB.');
        return null;
      }

      const uploaded = await communicationsService.uploadAttachment(getToken, {
        uri: file.uri,
        name: file.name,
        type: file.mimeType || file.file?.type || 'application/octet-stream',
        size: fileSize,
        file: file.file,
      });

      return {
        attachmentId: uploaded.attachmentId,
        fileKey: uploaded.fileKey,
        fileName: uploaded.fileName,
        contentType: uploaded.contentType,
        sizeBytes: uploaded.sizeBytes,
        isClean: true,
      };
    } catch (err: any) {
      dialog.alert('Upload Failed', err?.message ?? 'Could not upload attachment.');
      return null;
    }
  }, [getToken]);

  const handleOpenAttachment = useCallback((att: ThreadAttachment) => {
    if (!att.attachmentId) {
      dialog.alert('Attachment Pending', 'This attachment is still syncing. Please try again shortly.');
      return;
    }
    setPreviewAttachment(att);
  }, []);

  const handleLoadAttachmentPreview = useCallback(
    async (att: ThreadAttachment): Promise<AttachmentPreviewData> => {
      if (!att.attachmentId) {
        throw new Error('This attachment is still syncing. Please try again shortly.');
      }

      const { blob, mimeType } = await communicationsService.fetchAttachmentBlob(
        getToken,
        att.attachmentId,
        att.contentType,
      );

      if (
        Platform.OS === 'web' &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        const objectUrl = URL.createObjectURL(blob);
        return {
          uri: objectUrl,
          mimeType,
          fileName: att.fileName,
          sizeBytes: att.sizeBytes,
          blob,
          revoke: () => {
            if (typeof URL.revokeObjectURL === 'function') {
              URL.revokeObjectURL(objectUrl);
            }
          },
        };
      }

      const fileUri = await communicationsService.writeAttachmentBlobToCache(blob, att.fileName);
      return {
        uri: fileUri,
        mimeType,
        fileName: att.fileName,
        sizeBytes: att.sizeBytes,
        blob,
      };
    },
    [getToken],
  );

  const handleDownloadNativeAttachment = useCallback(
    async (att: ThreadAttachment, preview: AttachmentPreviewData) => {
      try {
        await communicationsService.shareAttachmentFile(
          preview.uri,
          preview.mimeType,
          preview.fileName || att.fileName,
        );
      } catch (err: any) {
        dialog.alert('Download Failed', err?.message ?? 'Could not save or open attachment.');
      }
    },
    [],
  );

  const handleSendMessage = useCallback(
    async (text: string, isInternal: boolean, attachments?: ThreadAttachment[]) => {
      // Patients are strictly forbidden from writing internal notes
      if (isInternal) {
        throw new Error('Patients cannot author internal clinical notes.');
      }

      if (isClosed) {
        const notice = closedBannerText ?? 'Cannot send a message to a closed conversation.';
        dialog.alert('Conversation Closed', notice);
        throw new Error(notice);
      }

      const clientMessageId = randomUUID();
      const optimisticMsg: ThreadMessage = {
        id: clientMessageId,
        clientMessageId,
        seq: Date.now(),
        conversationId,
        senderType: 'Patient',
        senderId: internalPatientId ?? userId ?? undefined,
        senderDisplayName: 'Me',
        contentText: text,
        visibility: 'Public',
        state: 'Sending',
        clientSentAtUtc: new Date().toISOString(),
        attachments: attachments ?? [],
      };

      pendingPayloadsRef.current.set(clientMessageId, {
        clientMessageId,
        contentText: text,
        attachments,
      });
      setMessages((prev) => sortThreadMessages([...prev, optimisticMsg]));

      try {
        const sent = await communicationsService.sendMessage(
          getToken,
          conversationId,
          text,
          clientMessageId,
          attachments?.map((a) => ({
            attachmentId: a.attachmentId,
            fileKey: a.fileKey,
            fileName: a.fileName,
            contentType: a.contentType,
            sizeBytes: a.sizeBytes,
          })),
        );

        pendingPayloadsRef.current.delete(clientMessageId);
        setMessages((prev) =>
          sortThreadMessages(
            prev.map((m) =>
              m.id === clientMessageId
                ? mapPatientMessageToThreadMessage(sent, conversation?.facilityName ?? initialTitle, knownPatientNames)
                : m,
            ),
          ),
        );
      } catch (err: any) {
        if (isTerminalSendError(err)) {
          pendingPayloadsRef.current.delete(clientMessageId);
          setMessages((prev) => prev.filter((m) => m.id !== clientMessageId));
          dialog.alert(
            'Cannot Send Message',
            extractSendErrorMessage(err, 'This message could not be sent.'),
          );
          void loadThread();
          throw err;
        }

        setMessages((prev) =>
          prev.map((m) =>
            m.id === clientMessageId ? { ...m, state: 'NotReceived' } : m,
          ),
        );
        throw err;
      }
    },
    [
      closedBannerText,
      conversation?.facilityName,
      conversationId,
      getToken,
      initialTitle,
      internalPatientId,
      isClosed,
      knownPatientNames,
      loadThread,
      userId,
    ],
  );

  const handleResendMessage = useCallback(
    async (messageId: string) => {
      if (isClosed) {
        pendingPayloadsRef.current.delete(messageId);
        setMessages((prev) => prev.filter((m) => m.id !== messageId || m.state !== 'NotReceived'));
        dialog.alert(
          'Conversation Closed',
          closedBannerText ?? 'Cannot send a message to a closed conversation.',
        );
        return;
      }

      const pendingPayload = pendingPayloadsRef.current.get(messageId);

      try {
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, state: 'Sending', isResending: true } : m)),
        );

        const delivered = pendingPayload
          ? await communicationsService.sendMessage(
              getToken,
              conversationId,
              pendingPayload.contentText,
              pendingPayload.clientMessageId,
              pendingPayload.attachments?.map((a) => ({
                attachmentId: a.attachmentId,
                fileKey: a.fileKey,
                fileName: a.fileName,
                contentType: a.contentType,
                sizeBytes: a.sizeBytes,
              })),
            )
          : await communicationsService.resendMessage(
              getToken,
              conversationId,
              messageId,
            );

        if (pendingPayload) {
          pendingPayloadsRef.current.delete(messageId);
        }

        setMessages((prev) =>
          sortThreadMessages(
            prev.map((m) =>
              m.id === messageId
                ? mapPatientMessageToThreadMessage(delivered, conversation?.facilityName ?? initialTitle, knownPatientNames)
                : m,
            ),
          ),
        );
      } catch (err) {
        if (isTerminalSendError(err)) {
          if (pendingPayload) {
            pendingPayloadsRef.current.delete(messageId);
            setMessages((prev) => prev.filter((m) => m.id !== messageId));
          } else {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === messageId ? { ...m, state: 'NotReceived', isResending: false } : m,
              ),
            );
          }
          dialog.alert(
            'Cannot Send Message',
            extractSendErrorMessage(err, 'This message cannot be resent.'),
          );
          void loadThread();
          return;
        }

        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, state: 'NotReceived', isResending: false } : m)),
        );
        dialog.alert('Resend Failed', 'Could not deliver message to facility. Please tap to try again.');
      }
    },
    [
      closedBannerText,
      conversation?.facilityName,
      conversationId,
      getToken,
      initialTitle,
      isClosed,
      knownPatientNames,
      loadThread,
    ],
  );

  const handleAcknowledge = useCallback(
    async (messageId: string) => {
      try {
        await communicationsService.acknowledgeMessage(getToken, conversationId, messageId);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  isAcknowledged: true,
                  acknowledgedAtUtc: new Date().toISOString(),
                  acknowledgedByName: 'Me',
                }
              : m,
          ),
        );
      } catch (err) {
        dialog.alert('Error', 'Failed to submit acknowledgement. Please try again.');
      }
    },
    [conversationId, getToken],
  );

  const handleHideCopy = useCallback(async () => {
    const ok = await dialog.confirm({
      title: 'Hide My Copy',
      message:
        'Are you sure you want to hide your copy of this conversation? The facility master record will remain intact, but it will be hidden from your inbox.',
      confirmLabel: 'Hide',
      destructive: true,
    });
    if (ok) {
      try {
        await hideConversation(conversationId, getToken);
        dialog.alert('Copy Hidden', 'This conversation copy was hidden.', [
          { text: 'OK', onPress: () => navigation.goBack() },
        ]);
      } catch {
        navigation.goBack();
      }
    }
  }, [conversationId, getToken, hideConversation, navigation]);

  const formattedCategory = conversation?.category
    ? formatMessageCategory(conversation.category, 'patient')
    : null;
  const distinctSubject =
    conversation?.subject &&
    !isRedundantCategorySubject(conversation.subject, conversation.category)
      ? conversation.subject.trim()
      : null;
  const headerSubtitle = formattedCategory
    ? distinctSubject
      ? `${formattedCategory} • ${distinctSubject}`
      : formattedCategory
    : distinctSubject || scope;
  const showScopeBadge = Boolean(
    scope &&
    scope.trim().length > 0 &&
    scope.trim().toLowerCase() !== headerSubtitle.trim().toLowerCase(),
  );

  const handleGoBack = useCallback(() => {
    if (typeof navigation.canGoBack === 'function' && navigation.canGoBack()) {
      navigation.goBack();
    } else if (typeof navigation.navigate === 'function') {
      navigation.navigate('BottomTabs', { screen: 'MessagesInboxScreen' });
    } else {
      navigation.goBack();
    }
  }, [navigation]);

  return (
    <Screen width="full" contentContainerStyle={styles.screenContainer}>
      {/* Thread Header Bar */}
      <View
        style={[
          styles.headerBar,
          {
            minHeight: sizes.headerHeight,
            backgroundColor: colors.background,
            borderBottomColor: colors.borderLight,
            paddingHorizontal: spacing.lg,
            paddingTop: Math.max(insets.top, spacing.sm),
            paddingBottom: spacing.sm,
          },
        ]}
      >
        <BackButton
          accessibilityLabel="Back to Inbox"
          onPress={handleGoBack}
        />

        <View style={[styles.headerInfo, { marginHorizontal: spacing.md }]}>
          <View style={styles.headerTitleRow}>
            <ThemedText variant="bodyBold" numberOfLines={1} style={styles.headerTitleText}>
              {title}
            </ThemedText>
            {showScopeBadge ? (
              <Badge label={scope} tone="neutral" size="sm" />
            ) : null}
            {isClosed && conversation?.status ? (
              <Badge
                label={formatRequestStatus(conversation.status)}
                tone={getPatientStatusBadgeTone(conversation.status)}
                size="sm"
              />
            ) : null}
          </View>
          <ThemedText variant="caption" color="textMuted" numberOfLines={1}>
            {headerSubtitle}
          </ThemedText>
        </View>

        <View style={[styles.headerActions, { gap: spacing.sm }]}>
          <IconButton
            icon={privacyBlurEnabled ? 'eyeOff' : 'eye'}
            accessibilityLabel={
              privacyBlurEnabled ? 'Disable Privacy Blur' : 'Enable Privacy Blur'
            }
            tone={privacyBlurEnabled ? 'tinted' : 'outline'}
            tooltipPlacement="bottom"
            onPress={togglePrivacyBlur}
          />

          <IconButton
            icon="trash"
            accessibilityLabel="Hide My Copy"
            tone="outline"
            tooltipPlacement="bottom"
            onPress={handleHideCopy}
          />
        </View>
      </View>

      {/* Embedded SDK MessageThread component */}
      <View style={styles.threadWrapper}>
        <MessageThread
          conversationId={conversationId}
          conversationTitle={title}
          conversationScope={scope}
          messages={messages}
          currentUserId={internalPatientId ?? userId ?? 'me'}
          viewerType="Patient"
          onSendMessage={handleSendMessage}
          onResendMessage={handleResendMessage}
          onAcknowledgeMessage={handleAcknowledge}
          onPickAttachment={isClosed ? undefined : handlePickAttachment}
          onOpenAttachment={handleOpenAttachment}
          isArchived={isClosed}
          isReadOnly={isClosed}
          readOnlyBanner={
            isClosed ? (
              <View
                style={[
                  styles.readOnlyBanner,
                  {
                    backgroundColor: isDeclined ? colors.emergencyBg : colors.surfaceSubtle,
                    borderTopColor: isDeclined ? colors.emergencyBorder : colors.border,
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.sm + 2,
                    paddingBottom: Math.max(insets.bottom, spacing.sm + 2),
                  },
                ]}
                testID="patient-thread-closed-banner"
                accessibilityRole="text"
              >
                <AppIcon
                  name={isDeclined ? 'alert' : 'lock'}
                  size={16}
                  color={isDeclined ? colors.emergencyText : colors.textMuted}
                />
                <ThemedText
                  variant="captionBold"
                  color={isDeclined ? colors.emergencyText : colors.textMuted}
                  style={styles.readOnlyBannerText}
                >
                  {closedBannerText}
                </ThemedText>
              </View>
            ) : undefined
          }
          allowAttachmentRename
          renderRenameIcon={() => <AppIcon name="edit" size={14} color="primaryText" />}
          privacyBlurEnabled={privacyBlurEnabled}
          onTogglePrivacyBlur={togglePrivacyBlur}
          showHeader={false}
          canWriteInternalNotes={false}
          isLoading={isLoading}
          error={error}
          colors={colors}
          style={styles.threadContent}
        />
      </View>

      {previewAttachment ? (
        <AttachmentPreviewModal
          visible={Boolean(previewAttachment)}
          attachment={previewAttachment}
          onClose={() => setPreviewAttachment(null)}
          loadPreview={handleLoadAttachmentPreview}
          onDownload={Platform.OS === 'web' ? undefined : handleDownloadNativeAttachment}
          renderNativePdf={
            supportsNativeInlinePdf
              ? (uri) => renderNativePdfPreview({ uri, backgroundColor: colors.background })
              : undefined
          }
          colors={colors}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screenContainer: {
    flex: 1,
    padding: 0,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerInfo: {
    flex: 1,
    minWidth: 0,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerTitleText: {
    flexShrink: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  threadWrapper: {
    flex: 1,
  },
  threadContent: {
    flex: 1,
  },
  readOnlyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  readOnlyBannerText: {
    flexShrink: 1,
  },
});
