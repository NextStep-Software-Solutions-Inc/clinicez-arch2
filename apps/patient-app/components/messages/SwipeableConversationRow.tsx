import React, { useRef } from 'react';
import { SwipeActionStrip } from '../ui/SwipeActionStrip';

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
  const swipeableRef = useRef<any>(null);

  if (!enabled || !NativeSwipeable) {
    return <>{children}</>;
  }

  return (
    <NativeSwipeable
      ref={swipeableRef}
      overshootRight={false}
      renderRightActions={() => (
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
          onActionStart={() => swipeableRef.current?.close()}
        />
      )}
    >
      {children}
    </NativeSwipeable>
  );
}

export default SwipeableConversationRow;
