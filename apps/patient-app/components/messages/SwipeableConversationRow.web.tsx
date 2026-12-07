import React from 'react';
import { View } from 'react-native';
import { WebSwipeableRow } from '../files/WebSwipeableRow.web';
import { getSwipeStripWidth, SwipeActionStrip } from '../ui/SwipeActionStrip';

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
  if (!enabled) {
    return <>{children}</>;
  }

  return (
    <WebSwipeableRow
      rowId={rowId}
      enabled={enabled}
      borderRadius={0}
      actionWidth={getSwipeStripWidth(2)}
      renderRightActions={(close) => (
        <SwipeActionStrip
          actions={[
            {
              key: 'reply',
              label: 'Reply',
              icon: 'chat',
              tone: 'primary',
              accessibilityLabel: 'Reply to conversation',
              onPress: onReply,
            },
            {
              key: 'hide',
              label: 'Hide',
              icon: 'archive',
              tone: 'warning',
              accessibilityLabel: 'Hide My Copy',
              onPress: onHide,
            },
          ]}
          onActionStart={close}
        />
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
