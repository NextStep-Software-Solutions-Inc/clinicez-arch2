import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { WebSwipeableRow } from '../files/WebSwipeableRow.web';
import { AppIcon } from '../ui/Icon';
import ThemedText from '../ui/ThemedText';
import { useAppTheme } from '../../contexts/ThemeContext';

export interface SwipeableConversationRowProps {
  rowId: string;
  enabled: boolean;
  onReply: () => void;
  onHide: () => void;
  children: React.ReactNode;
}

/**
 * Web right-swipe reveal wrapper for conversation inbox rows (`Reply`, `Hide`).
 */
export function SwipeableConversationRow({
  rowId,
  enabled,
  onReply,
  onHide,
  children,
}: SwipeableConversationRowProps) {
  const { colors, sizes } = useAppTheme();
  const actionSlotWidth = sizes.avatarLg + 8;

  if (!enabled) {
    return <>{children}</>;
  }

  return (
    <WebSwipeableRow
      rowId={rowId}
      enabled={enabled}
      borderRadius={0}
      actionWidth={actionSlotWidth * 2}
      renderRightActions={(close) => (
        <View style={styles.swipeRightGroup}>
          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              close();
              onReply();
            }}
            accessibilityRole="button"
            accessibilityLabel="Reply to conversation"
            style={[styles.swipeBtn, { backgroundColor: colors.primaryLight, width: actionSlotWidth }]}
          >
            <AppIcon name="chat" size={sizes.iconMd} color="primaryText" />
            <ThemedText variant="captionMedium" color="primaryText">
              Reply
            </ThemedText>
          </Pressable>
          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              close();
              onHide();
            }}
            accessibilityRole="button"
            accessibilityLabel="Hide My Copy"
            style={[styles.swipeBtn, { backgroundColor: colors.warningBg, width: actionSlotWidth }]}
          >
            <AppIcon name="archive" size={sizes.iconMd} color="warningText" />
            <ThemedText variant="captionMedium" color="warningText">
              Hide
            </ThemedText>
          </Pressable>
        </View>
      )}
    >
      {({ consumeDragGuard }) => (
        <View
          onStartShouldSetResponderCapture={() => {
            if (consumeDragGuard()) return true;
            return false;
          }}
        >
          {children}
        </View>
      )}
    </WebSwipeableRow>
  );
}

export default SwipeableConversationRow;

const styles = StyleSheet.create({
  swipeRightGroup: {
    flexDirection: 'row',
    height: '100%',
  },
  swipeBtn: {
    justifyContent: 'center',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
  },
});
