import React, { useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppIcon } from '../ui/Icon';
import ThemedText from '../ui/ThemedText';
import { useAppTheme } from '../../contexts/ThemeContext';

let NativeSwipeable: any = null;
try {
  // Loaded guardedly so SSR Bun tests can import MessagesInbox without gesture-handler runtime bindings.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  NativeSwipeable = require('react-native-gesture-handler/ReanimatedSwipeable')?.default ?? null;
} catch {
  NativeSwipeable = null;
}

export interface SwipeableConversationRowProps {
  rowId: string;
  enabled: boolean;
  onReply: () => void;
  onHide: () => void;
  children: React.ReactNode;
}

/**
 * Native right-swipe reveal wrapper for conversation inbox rows (`Reply`, `Hide`).
 */
export function SwipeableConversationRow({
  enabled,
  onReply,
  onHide,
  children,
}: SwipeableConversationRowProps) {
  const { colors, sizes } = useAppTheme();
  const swipeableRef = useRef<any>(null);

  if (!enabled || !NativeSwipeable) {
    return <>{children}</>;
  }

  const actionWidth = sizes.avatarLg + 8;

  const renderRightActions = () => (
    <View style={styles.swipeRightGroup}>
      <Pressable
        onPress={() => {
          swipeableRef.current?.close();
          onReply();
        }}
        accessibilityRole="button"
        accessibilityLabel="Reply to conversation"
        style={[styles.swipeBtn, { backgroundColor: colors.primaryLight, width: actionWidth }]}
      >
        <AppIcon name="chat" size={sizes.iconMd} color="primaryText" />
        <ThemedText variant="captionMedium" color="primaryText">
          Reply
        </ThemedText>
      </Pressable>
      <Pressable
        onPress={() => {
          swipeableRef.current?.close();
          onHide();
        }}
        accessibilityRole="button"
        accessibilityLabel="Hide My Copy"
        style={[styles.swipeBtn, { backgroundColor: colors.warningBg, width: actionWidth }]}
      >
        <AppIcon name="archive" size={sizes.iconMd} color="warningText" />
        <ThemedText variant="captionMedium" color="warningText">
          Hide
        </ThemedText>
      </Pressable>
    </View>
  );

  return (
    <NativeSwipeable
      ref={swipeableRef}
      overshootRight={false}
      renderRightActions={renderRightActions}
    >
      {children}
    </NativeSwipeable>
  );
}

export default SwipeableConversationRow;

const styles = StyleSheet.create({
  swipeRightGroup: {
    flexDirection: 'row',
  },
  swipeBtn: {
    justifyContent: 'center',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
  },
});
