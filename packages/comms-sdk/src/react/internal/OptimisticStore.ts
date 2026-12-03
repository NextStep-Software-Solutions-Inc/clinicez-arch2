import { DeliveryState, MessageDto } from '../../core/types';
import { PendingMessageRecord } from '../types';

export type StoreListener = () => void;

export class OptimisticStore {
  private readonly conversationMessages: Map<string, MessageDto[]> = new Map();
  private readonly pendingMessages: Map<string, PendingMessageRecord> = new Map();
  private readonly listeners: Set<StoreListener> = new Set();

  public subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  public getMessages(conversationId: string): MessageDto[] {
    return this.conversationMessages.get(conversationId) ?? [];
  }

  public findMessageById(messageIdOrClientId: string): MessageDto | null {
    const rawId = messageIdOrClientId.startsWith('opt-')
      ? messageIdOrClientId.slice(4)
      : messageIdOrClientId;

    for (const list of this.conversationMessages.values()) {
      const found = list.find(
        (m) =>
          m.messageId === messageIdOrClientId ||
          m.messageId === rawId ||
          m.clientMessageId === messageIdOrClientId ||
          m.clientMessageId === rawId
      );
      if (found) return found;
    }
    return null;
  }

  public setMessages(conversationId: string, messages: MessageDto[]): void {
    this.conversationMessages.set(conversationId, [...messages]);
    this.notify();
  }

  public mergeMessages(conversationId: string, batch: MessageDto[]): void {
    if (!Array.isArray(batch) || batch.length === 0) return;
    const list = [...(this.conversationMessages.get(conversationId) ?? [])];
    for (const message of batch) {
      const existingIndex = list.findIndex(
        (m) =>
          m.messageId === message.messageId ||
          (message.clientMessageId && m.clientMessageId === message.clientMessageId)
      );
      if (existingIndex >= 0) {
        list[existingIndex] = message;
      } else {
        list.push(message);
      }
      if (message.clientMessageId && message.deliveryState !== 'Sending') {
        this.pendingMessages.delete(message.clientMessageId);
      }
    }

    list.sort((a, b) => {
      const timeA = Date.parse(a.sentAtUtc);
      const timeB = Date.parse(b.sentAtUtc);
      if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB) {
        return timeA - timeB;
      }
      if (a.seq !== b.seq) {
        return a.seq - b.seq;
      }
      return a.messageId.localeCompare(b.messageId);
    });
    this.conversationMessages.set(conversationId, list);
    this.notify();
  }

  public appendMessage(message: MessageDto): void {
    const list = this.conversationMessages.get(message.conversationId) ?? [];
    // Deduplicate by messageId or clientMessageId
    const existingIndex = list.findIndex(
      (m) =>
        m.messageId === message.messageId ||
        (message.clientMessageId && m.clientMessageId === message.clientMessageId)
    );

    if (existingIndex >= 0) {
      list[existingIndex] = message;
    } else {
      list.push(message);
    }

    // Sort chronologically by sentAtUtc first (with seq/messageId tie-breakers)
    // so optimistic Date.now() seq values and replicated messages never scramble order.
    list.sort((a, b) => {
      const timeA = Date.parse(a.sentAtUtc);
      const timeB = Date.parse(b.sentAtUtc);
      if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB) {
        return timeA - timeB;
      }
      if (a.seq !== b.seq) {
        return a.seq - b.seq;
      }
      return a.messageId.localeCompare(b.messageId);
    });
    this.conversationMessages.set(message.conversationId, list);

    // If matching a pending message that has been accepted or resolved, remove from pending
    if (message.clientMessageId && message.deliveryState !== 'Sending') {
      this.pendingMessages.delete(message.clientMessageId);
    }

    this.notify();
  }

  public updateMessageState(messageId: string, conversationId: string, state: DeliveryState): void {
    const list = this.conversationMessages.get(conversationId);
    let matchedClientMessageId: string | null | undefined;
    if (list) {
      const msg = list.find((m) => m.messageId === messageId);
      if (msg) {
        msg.deliveryState = state;
        matchedClientMessageId = msg.clientMessageId;
      }
    }

    if (matchedClientMessageId) {
      const pending = this.pendingMessages.get(matchedClientMessageId);
      if (pending) {
        pending.state = state;
      }
    } else {
      const pending = this.pendingMessages.get(messageId);
      if (pending && pending.conversationId === conversationId) {
        pending.state = state;
      }
    }

    this.notify();
  }

  public addPending(record: PendingMessageRecord): void {
    this.pendingMessages.set(record.clientMessageId, record);
    this.notify();
  }

  public updatePendingState(clientMessageId: string, state: DeliveryState, error?: string): void {
    const record = this.pendingMessages.get(clientMessageId);
    if (record) {
      record.state = state;
      if (error !== undefined) record.error = error;
      this.notify();
    }
  }

  public removePending(clientMessageId: string): void {
    this.pendingMessages.delete(clientMessageId);
    this.notify();
  }

  public getPending(conversationId?: string): PendingMessageRecord[] {
    const all = Array.from(this.pendingMessages.values());
    if (conversationId) {
      return all.filter((m) => m.conversationId === conversationId);
    }
    return all;
  }

  public clear(): void {
    this.conversationMessages.clear();
    this.pendingMessages.clear();
    this.notify();
  }
}
