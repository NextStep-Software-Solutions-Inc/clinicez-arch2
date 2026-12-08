import { HubConnection, HubConnectionBuilder, HubConnectionState, LogLevel } from '@microsoft/signalr';

export interface SyncCompletedEvent {
  applied?: number;
  conflicts?: number;
  Applied?: number;
  Conflicts?: number;
}

export interface SessionRevokedEvent {
  reason?: string;
  Reason?: string;
}

export interface CreateSyncHubOptions {
  hubUrl: string;
  getToken: () => Promise<string | null>;
  onSyncCompleted: (payload: SyncCompletedEvent) => void;
  onReconnected?: () => void;
  onSessionRevoked?: (payload: SessionRevokedEvent) => void;
}

export interface SyncHubHandle {
  connection: HubConnection;
  start: () => Promise<void>;
  stop: () => Promise<void>;
}

/**
 * Resolves the SignalR `/hubs/sync` endpoint from `EXPO_PUBLIC_API_URL`,
 * stripping any `/api/v1` suffix because `SyncHub` is mapped at root `/hubs/sync`.
 */
export function resolveSyncHubUrl(apiBaseUrl: string, deviceId?: string | null): string | null {
  const trimmed = (apiBaseUrl ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;

  const rootOrigin = trimmed.replace(/\/api\/v1$/i, '').replace(/\/+$/, '');
  if (!rootOrigin) return null;

  const hubPath = `${rootOrigin}/hubs/sync`;
  if (deviceId && deviceId.trim().length > 0) {
    return `${hubPath}?deviceId=${encodeURIComponent(deviceId.trim())}`;
  }
  return hubPath;
}

export function createSyncHubConnection({
  hubUrl,
  getToken,
  onSyncCompleted,
  onReconnected,
  onSessionRevoked,
}: CreateSyncHubOptions): SyncHubHandle {
  const connection = new HubConnectionBuilder()
    .withUrl(hubUrl, {
      accessTokenFactory: async () => (await getToken()) ?? '',
    })
    .withAutomaticReconnect()
    .configureLogging(LogLevel.Warning)
    .build();

  connection.on('SyncCompleted', (payload: SyncCompletedEvent) => {
    onSyncCompleted(payload ?? {});
  });

  if (onSessionRevoked) {
    connection.on('SessionRevoked', (payload: SessionRevokedEvent) => {
      onSessionRevoked(payload ?? {});
    });
  }

  connection.onreconnected(() => {
    onReconnected?.();
  });

  const start = async () => {
    if (
      connection.state === HubConnectionState.Connected ||
      connection.state === HubConnectionState.Connecting
    ) {
      return;
    }
    try {
      await connection.start();
    } catch (err) {
      console.warn('[SyncHub] Connection start failed (will rely on fallback sync):', err);
    }
  };

  const stop = async () => {
    try {
      if (connection.state !== HubConnectionState.Disconnected) {
        await connection.stop();
      }
    } catch (err) {
      console.warn('[SyncHub] Connection stop failed:', err);
    }
  };

  return { connection, start, stop };
}
