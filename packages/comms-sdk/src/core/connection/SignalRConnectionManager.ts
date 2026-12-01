import {
  HubConnection,
  HubConnectionBuilder,
  HubConnectionState,
  LogLevel
} from '@microsoft/signalr';
import { ExponentialBackoffRetryPolicy } from './ExponentialBackoffRetryPolicy';
import { TicketRenewalTimer, TicketProvider } from './TicketRenewalTimer';
import {
  CommsEventEmitter,
  CallPaymentClearedPayload,
  CallStateChangedPayload,
  RecordingConsentLoggedPayload
} from '../events/CommsEventEmitter';
import { ConnectionError } from '../errors';
import {
  ConnectionState,
  ConversationDto,
  DeliveryState,
  ICommsClient,
  MessageDto,
  RequestStatus,
  SendMessageRequest,
  TriageDisposition
} from '../types';

export interface CommsClientOptions {
  hubUrl: string;                             // e.g. "https://comms.clinicez.com/hubs/comms"
  ticketProvider: TicketProvider;            // Function requesting POST /api/v1/comms/ticket
  initialTicket?: string;
  logLevel?: LogLevel;
  retryPolicy?: ExponentialBackoffRetryPolicy;
}

export class SignalRConnectionManager implements ICommsClient {
  private connection: HubConnection;
  private readonly renewalTimer: TicketRenewalTimer;
  public readonly events: CommsEventEmitter = new CommsEventEmitter();
  private readonly activeConversations: Set<string> = new Set();
  private readonly lastSeenSeqByConversation: Map<string, number> = new Map();
  private isConnecting: boolean = false;
  private inFlightConnect: Promise<void> | null = null;

  constructor(private readonly options: CommsClientOptions) {
    this.renewalTimer = new TicketRenewalTimer(options.ticketProvider, {
      onTicketRenewed: (ticket, claims) => {
        this.events.emit('ticketRenewed', ticket, claims);
      },
      onRenewalError: (err) => {
        this.events.emit('error', err);
      }
    });

    const retryPolicy = options.retryPolicy ?? new ExponentialBackoffRetryPolicy();

    this.connection = new HubConnectionBuilder()
      .withUrl(options.hubUrl, {
        accessTokenFactory: async () => {
          return await this.renewalTimer.getValidTicket();
        },
        timeout: 10000,
      })
      .withAutomaticReconnect(retryPolicy)
      .configureLogging(options.logLevel ?? LogLevel.Warning)
      .build();

    this.connection.serverTimeoutInMilliseconds = 60000;
    this.connection.keepAliveIntervalInMilliseconds = 15000;

    this.registerConnectionHooks();
    this.registerHubEventHandlers();
  }

  public async connect(): Promise<void> {
    if (this.connection.state === HubConnectionState.Connected) return;
    if (this.inFlightConnect) return this.inFlightConnect;

    this.inFlightConnect = (async () => {
      this.isConnecting = true;
      try {
        // If the connection is in a transient disconnecting/reconnecting state, ensure it is cleanly stopped first
        if (
          this.connection.state === HubConnectionState.Reconnecting ||
          this.connection.state === HubConnectionState.Disconnecting ||
          this.connection.state === HubConnectionState.Connecting
        ) {
          try {
            await this.connection.stop();
          } catch {
            // Ignore stop errors during pre-connect reset
          }
        }

        // Start proactive ticket renewal before handshake
        await this.renewalTimer.start(this.options.initialTicket);

        this.events.emit('connectionStateChanged', 'Connecting');
        await Promise.race([
          this.connection.start(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('SignalR connection start timeout')), 10000)),
        ]);
        this.events.emit('connectionStateChanged', 'Connected');

        // Rejoin any previously active conversations and catch up missed messages
        await this.rejoinAndCatchUpConversations();
      } catch (err: any) {
        const error = err instanceof Error ? err : new Error(String(err));
        this.events.emit('connectionStateChanged', 'Disconnected', error);
        throw new ConnectionError(error.message, error);
      } finally {
        this.isConnecting = false;
        this.inFlightConnect = null;
      }
    })();

    return this.inFlightConnect;
  }

  public async disconnect(clearConversations: boolean = true): Promise<void> {
    this.renewalTimer.stop();
    if (this.connection.state !== HubConnectionState.Disconnected) {
      try {
        await this.connection.stop();
      } catch {
        // Ignore stop error
      }
    }
    if (clearConversations) {
      this.activeConversations.clear();
      this.lastSeenSeqByConversation.clear();
    }
    this.events.emit('connectionStateChanged', 'Disconnected');
  }

  public async reconnect(): Promise<void> {
    // Gracefully stop connection and renewal timer without clearing activeConversations
    await this.disconnect(false);
    // Re-establish connection and rejoin activeConversations
    await this.connect();
  }

  public getConnectionState(): ConnectionState {
    switch (this.connection.state) {
      case HubConnectionState.Connected: return 'Connected';
      case HubConnectionState.Connecting: return 'Connecting';
      case HubConnectionState.Reconnecting: return 'Reconnecting';
      case HubConnectionState.Disconnected:
      default: return 'Disconnected';
    }
  }

  public async joinConversation(conversationId: string): Promise<void> {
    this.ensureConnected();
    await this.connection.invoke('JoinConversation', conversationId);
    this.activeConversations.add(conversationId);
  }

  public async leaveConversation(conversationId: string): Promise<void> {
    this.ensureConnected();
    await this.connection.invoke('LeaveConversation', conversationId);
    this.activeConversations.delete(conversationId);
  }

  public async sendMessage(request: SendMessageRequest): Promise<MessageDto> {
    this.ensureConnected();
    const sent = await this.connection.invoke<MessageDto>('SendMessage', request);
    if (sent) {
      this.recordSeenSeq(sent.conversationId || request.conversationId, sent.seq);
    }
    return sent;
  }

  public async sendReaction(messageId: string, reaction: string): Promise<void> {
    this.ensureConnected();
    await this.connection.invoke('SendReaction', messageId, reaction);
  }

  public async acknowledgeMessage(messageId: string): Promise<void> {
    this.ensureConnected();
    await this.connection.invoke('AcknowledgeMessage', messageId);
  }

  public async confirmDelivery(messageId: string): Promise<void> {
    this.ensureConnected();
    await this.connection.invoke('ConfirmDelivery', messageId);
  }

  public async getMessagesAfterSeq(conversationId: string, afterSeq: number): Promise<MessageDto[]> {
    this.ensureConnected();
    this.recordSeenSeq(conversationId, afterSeq);
    const messages = await this.connection.invoke<MessageDto[]>('GetMessagesAfterSeq', conversationId, afterSeq);
    if (Array.isArray(messages)) {
      for (const msg of messages) {
        this.recordSeenSeq(msg.conversationId || conversationId, msg.seq);
      }
    }
    return messages;
  }

  public getLastSeenSeq(conversationId: string): number {
    return this.lastSeenSeqByConversation.get(conversationId) ?? 0;
  }

  public getRenewalTimer(): TicketRenewalTimer {
    return this.renewalTimer;
  }

  public getRawConnection(): HubConnection {
    return this.connection;
  }

  private registerConnectionHooks(): void {
    this.connection.onreconnecting((err) => {
      this.events.emit('connectionStateChanged', 'Reconnecting', err);
    });

    this.connection.onreconnected(async () => {
      this.events.emit('connectionStateChanged', 'Connected');
      // Resubscribe active conversation channels and catch up missed messages
      await this.rejoinAndCatchUpConversations();
    });

    this.connection.onclose((err) => {
      this.events.emit('connectionStateChanged', 'Disconnected', err);
    });
  }

  private recordSeenSeq(conversationId: string, seq: number): void {
    if (!conversationId || typeof seq !== 'number' || Number.isNaN(seq)) return;
    const prev = this.lastSeenSeqByConversation.get(conversationId) ?? 0;
    if (seq > prev) {
      this.lastSeenSeqByConversation.set(conversationId, seq);
    }
  }

  private async rejoinAndCatchUpConversations(): Promise<void> {
    for (const convId of this.activeConversations) {
      try {
        await this.connection.invoke('JoinConversation', convId);
        const afterSeq = this.lastSeenSeqByConversation.get(convId) ?? 0;
        const missed = await this.connection.invoke<MessageDto[]>(
          'GetMessagesAfterSeq',
          convId,
          afterSeq
        );
        if (Array.isArray(missed)) {
          for (const msg of missed) {
            this.recordSeenSeq(msg.conversationId || convId, msg.seq);
            this.events.emit('messageReceived', msg);
          }
        }
      } catch (e) {
        this.events.emit('error', e instanceof Error ? e : new Error(String(e)));
      }
    }
  }

  private registerHubEventHandlers(): void {
    this.connection.on('OnMessageReceived', (message: MessageDto) => {
      if (message) {
        this.recordSeenSeq(message.conversationId, message.seq);
      }
      this.events.emit('messageReceived', message);
    });

    this.connection.on('OnMessageStateChanged', (messageId: string, conversationId: string, state: DeliveryState, timestampUtc: string) => {
      this.events.emit('messageStateChanged', { messageId, conversationId, state, timestampUtc });
    });

    this.connection.on('OnReactionUpdated', (messageId: string, conversationId: string, reaction: string, staffId: string, staffName: string | null, isAdded: boolean, totalCount: number) => {
      this.events.emit('reactionUpdated', { messageId, conversationId, reaction, staffId, staffName, isAdded, totalCount });
    });

    this.connection.on('OnMessageAcknowledged', (messageId: string, conversationId: string, accountId: string, accountName: string, acknowledgedAtUtc: string) => {
      this.events.emit('messageAcknowledged', { messageId, conversationId, accountId, accountName, acknowledgedAtUtc });
    });

    this.connection.on('OnParticipantJoined', (conversationId: string, participantId: string, displayName: string, role: string) => {
      this.events.emit('participantJoined', { conversationId, participantId, displayName, role });
    });

    this.connection.on('OnParticipantLeft', (conversationId: string, participantId: string, displayName: string) => {
      this.events.emit('participantLeft', { conversationId, participantId, displayName });
    });

    this.connection.on('OnThreadStateChanged', (conversationId: string, newStatus: RequestStatus, disposition?: TriageDisposition, assignedStaffId?: string, assignedStaffName?: string) => {
      this.events.emit('threadStateChanged', { conversationId, newStatus, disposition, assignedStaffId, assignedStaffName });
    });

    this.connection.on('OnConversationCreated', (conversation: ConversationDto) => {
      this.events.emit('conversationCreated', conversation);
    });

    this.connection.on('OnConversationUpdated', (conversation: ConversationDto) => {
      if (conversation && typeof conversation === 'object') {
        const { unreadCount: _sharedUnreadPlaceholder, ...broadcastConv } = conversation;
        this.events.emit('conversationUpdated', broadcastConv as ConversationDto);
        return;
      }
      this.events.emit('conversationUpdated', conversation);
    });

    this.connection.on('OnCallStateChanged', (payload: CallStateChangedPayload) => {
      this.events.emit('callStateChanged', payload);
    });
    this.connection.on('CallStateChanged', (payload: CallStateChangedPayload) => {
      this.events.emit('callStateChanged', payload);
    });

    this.connection.on('OnCallPaymentCleared', (payload: CallPaymentClearedPayload) => {
      this.events.emit('callPaymentCleared', payload);
    });
    this.connection.on('CallPaymentCleared', (payload: CallPaymentClearedPayload) => {
      this.events.emit('callPaymentCleared', payload);
    });

    this.connection.on('OnRecordingConsentLogged', (payload: RecordingConsentLoggedPayload) => {
      this.events.emit('recordingConsentLogged', payload);
    });
    this.connection.on('RecordingConsentLogged', (payload: RecordingConsentLoggedPayload) => {
      this.events.emit('recordingConsentLogged', payload);
    });
  }

  private ensureConnected(): void {
    if (this.connection.state !== HubConnectionState.Connected) {
      throw new ConnectionError(`Cannot execute hub operation: connection state is '${this.getConnectionState()}'.`);
    }
  }
}
