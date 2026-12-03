export interface BufferedRecordingSegment {
  id: string;
  sessionId: string;
  segmentIndex: number;
  durationMs: number;
  bytes: Uint8Array;
  createdAt: number;
  attempts: number;
}

export interface SegmentBufferStore {
  put(item: BufferedRecordingSegment): Promise<void>;
  delete(id: string): Promise<void>;
  listAll(): Promise<BufferedRecordingSegment[]>;
  listBySession(sessionId: string): Promise<BufferedRecordingSegment[]>;
}

export interface RecordingUploadBufferOptions {
  store?: SegmentBufferStore;
  uploadSegment: (segment: {
    sessionId: string;
    segmentIndex: number;
    durationMs: number;
    bytes: Uint8Array;
  }) => Promise<void>;
  baseRetryMs?: number;
  maxRetryMs?: number;
  maxAttempts?: number;
  onPermanentFailure?: (segment: BufferedRecordingSegment, error: unknown) => void;
  onTransientError?: (segment: BufferedRecordingSegment, error: unknown, nextRetryMs: number) => void;
}

/**
 * In-memory fallback store used in React Native, tests, or browsers with blocked IndexedDB.
 */
export class MemorySegmentBufferStore implements SegmentBufferStore {
  private readonly items = new Map<string, BufferedRecordingSegment>();

  async put(item: BufferedRecordingSegment): Promise<void> {
    this.items.set(item.id, { ...item, bytes: new Uint8Array(item.bytes) });
  }

  async delete(id: string): Promise<void> {
    this.items.delete(id);
  }

  async listAll(): Promise<BufferedRecordingSegment[]> {
    return Array.from(this.items.values()).sort((a, b) =>
      a.sessionId === b.sessionId
        ? a.segmentIndex - b.segmentIndex
        : a.createdAt - b.createdAt
    );
  }

  async listBySession(sessionId: string): Promise<BufferedRecordingSegment[]> {
    return (await this.listAll()).filter((item) => item.sessionId === sessionId);
  }
}

const IDB_NAME = 'clinicez_recording_upload_buffer_v1';
const IDB_STORE = 'segments';
const IDB_VERSION = 1;

/**
 * Browser IndexedDB store so encrypted/raw recording segments survive brief disconnects
 * and tab reloads until uploaded to clinic-api, then are deleted immediately on 200 OK.
 */
export class IndexedDbSegmentBufferStore implements SegmentBufferStore {
  private readonly fallback = new MemorySegmentBufferStore();
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  private openDb(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      this.dbPromise = Promise.resolve(null);
      return this.dbPromise;
    }

    this.dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

    return this.dbPromise;
  }

  async put(item: BufferedRecordingSegment): Promise<void> {
    const db = await this.openDb();
    if (!db) {
      await this.fallback.put(item);
      return;
    }
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put({
          ...item,
          bytes: new Uint8Array(item.bytes)
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      await this.fallback.put(item);
    }
  }

  async delete(id: string): Promise<void> {
    const db = await this.openDb();
    if (!db) {
      await this.fallback.delete(id);
      return;
    }
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      await this.fallback.delete(id);
    }
  }

  async listAll(): Promise<BufferedRecordingSegment[]> {
    const db = await this.openDb();
    if (!db) {
      return this.fallback.listAll();
    }
    try {
      const rows = await new Promise<BufferedRecordingSegment[]>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => resolve((req.result as BufferedRecordingSegment[]) || []);
        req.onerror = () => reject(req.error);
      });
      return rows
        .map((row) => ({
          ...row,
          bytes: row.bytes instanceof Uint8Array ? row.bytes : new Uint8Array(row.bytes)
        }))
        .sort((a, b) =>
          a.sessionId === b.sessionId
            ? a.segmentIndex - b.segmentIndex
            : a.createdAt - b.createdAt
        );
    } catch {
      return this.fallback.listAll();
    }
  }

  async listBySession(sessionId: string): Promise<BufferedRecordingSegment[]> {
    return (await this.listAll()).filter((item) => item.sessionId === sessionId);
  }
}

function extractHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const errObj = error as {
    status?: number;
    statusCode?: number;
    response?: { status?: number };
  };
  return errObj.status ?? errObj.statusCode ?? errObj.response?.status;
}

/**
 * Offline-resilient segment upload queue.
 * - Persists every captured recording segment locally (IndexedDB on web) before network upload.
 * - Retries transient disconnects / 5xx with exponential backoff and immediate flush on browser `online`.
 * - Treats HTTP 409 Conflict as idempotent success (segment was already committed before response dropped).
 * - Immediately halts & purges a session's local queue on HTTP 403 (patient consent revoked/declined).
 */
export class RecordingUploadBuffer {
  private readonly store: SegmentBufferStore;
  private readonly uploadSegment: RecordingUploadBufferOptions['uploadSegment'];
  private readonly baseRetryMs: number;
  private readonly maxRetryMs: number;
  private readonly maxAttempts: number;
  private readonly onPermanentFailure?: RecordingUploadBufferOptions['onPermanentFailure'];
  private readonly onTransientError?: RecordingUploadBufferOptions['onTransientError'];

  private flushing = false;
  private flushRequested = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private readonly blockedSessions = new Set<string>();
  private readonly onlineHandler: (() => void) | null = null;
  private drainResolvers: Array<() => void> = [];

  constructor(options: RecordingUploadBufferOptions) {
    this.store =
      options.store ??
      (typeof indexedDB !== 'undefined'
        ? new IndexedDbSegmentBufferStore()
        : new MemorySegmentBufferStore());
    this.uploadSegment = options.uploadSegment;
    this.baseRetryMs = Math.max(50, options.baseRetryMs ?? 1000);
    this.maxRetryMs = Math.max(this.baseRetryMs, options.maxRetryMs ?? 10000);
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 8);
    this.onPermanentFailure = options.onPermanentFailure;
    this.onTransientError = options.onTransientError;

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      this.onlineHandler = () => {
        if (!this.disposed) {
          this.clearRetryTimer();
          void this.flush();
        }
      };
      window.addEventListener('online', this.onlineHandler);
    }
  }

  async enqueue(segment: {
    sessionId: string;
    segmentIndex: number;
    durationMs: number;
    bytes: Uint8Array;
  }): Promise<void> {
    if (this.disposed || this.blockedSessions.has(segment.sessionId)) return;

    const item: BufferedRecordingSegment = {
      id: `${segment.sessionId}:${segment.segmentIndex}`,
      sessionId: segment.sessionId,
      segmentIndex: segment.segmentIndex,
      durationMs: segment.durationMs,
      bytes: new Uint8Array(segment.bytes),
      createdAt: Date.now(),
      attempts: 0
    };

    await this.store.put(item);
    await this.flush();
  }

  async getPendingCount(sessionId?: string): Promise<number> {
    const items = sessionId
      ? await this.store.listBySession(sessionId)
      : await this.store.listAll();
    return items.length;
  }

  async flush(): Promise<void> {
    if (this.disposed) return;
    if (this.flushing) {
      this.flushRequested = true;
      return;
    }

    this.flushing = true;
    this.clearRetryTimer();

    try {
      let scheduleRetryDelay: number | null = null;

      do {
        this.flushRequested = false;
        const pending = await this.store.listAll();

        for (const item of pending) {
          if (this.disposed) break;

          if (this.blockedSessions.has(item.sessionId)) {
            await this.store.delete(item.id);
            continue;
          }

          try {
            await this.uploadSegment({
              sessionId: item.sessionId,
              segmentIndex: item.segmentIndex,
              durationMs: item.durationMs,
              bytes: item.bytes
            });
            await this.store.delete(item.id);
          } catch (err) {
            const status = extractHttpStatus(err);

            // 409 Conflict = segment already persisted on server before response reached client -> idempotent success
            if (status === 409) {
              await this.store.delete(item.id);
              continue;
            }

            // 403 Forbidden / 404 Not Found = consent revoked/declined or session purged -> purge session queue immediately
            if (status === 403 || status === 404) {
              this.blockedSessions.add(item.sessionId);
              await this.purgeSession(item.sessionId);
              this.onPermanentFailure?.(item, err);
              break;
            }

            const nextAttempts = item.attempts + 1;
            if (nextAttempts >= this.maxAttempts) {
              await this.store.delete(item.id);
              this.onPermanentFailure?.({ ...item, attempts: nextAttempts }, err);
              continue;
            }

            const updated: BufferedRecordingSegment = { ...item, attempts: nextAttempts };
            await this.store.put(updated);

            const retryDelay = Math.min(
              this.maxRetryMs,
              this.baseRetryMs * Math.pow(2, nextAttempts - 1)
            );
            scheduleRetryDelay = retryDelay;
            this.onTransientError?.(updated, err, retryDelay);

            // Preserve strict monotonic order for this session: wait for retry before advancing
            break;
          }
        }
      } while (this.flushRequested && !this.disposed && scheduleRetryDelay === null);

      const remaining = await this.store.listAll();
      if (remaining.length === 0) {
        this.notifyDrained();
      } else if (scheduleRetryDelay !== null && !this.disposed) {
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          void this.flush();
        }, scheduleRetryDelay);
      }
    } finally {
      this.flushing = false;
    }
  }

  async waitUntilDrained(timeoutMs = 15000): Promise<boolean> {
    if (this.disposed) return true;
    await this.flush();
    if ((await this.store.listAll()).length === 0) return true;

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (drained: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(drained);
      };
      const timer = setTimeout(() => done(false), timeoutMs);
      this.drainResolvers.push(() => done(true));
    });
  }

  private async purgeSession(sessionId: string): Promise<void> {
    const items = await this.store.listBySession(sessionId);
    for (const item of items) {
      await this.store.delete(item.id);
    }
  }

  private notifyDrained(): void {
    const resolvers = this.drainResolvers.splice(0, this.drainResolvers.length);
    for (const resolve of resolvers) {
      resolve();
    }
  }

  private clearRetryTimer(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearRetryTimer();
    if (this.onlineHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('online', this.onlineHandler);
    }
    this.notifyDrained();
  }
}
