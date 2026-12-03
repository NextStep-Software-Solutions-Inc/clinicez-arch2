import { describe, expect, it } from 'bun:test';
import {
  CompositeRecordingMixer,
  MemorySegmentBufferStore,
  RecordingUploadBuffer,
  LiveKitMediaAdapter
} from '../../src/core/media';

function createMockTrack(id: string, kind: 'video' | 'audio', readyState: 'live' | 'ended' = 'live'): MediaStreamTrack {
  return {
    id,
    kind,
    readyState,
    enabled: true,
    muted: false,
    label: id,
    stop() {
      (this as unknown as { readyState: string }).readyState = 'ended';
    }
  } as unknown as MediaStreamTrack;
}

class MockMediaStream {
  private tracks: MediaStreamTrack[];
  constructor(initial?: MediaStreamTrack[]) {
    this.tracks = initial ? [...initial] : [];
  }
  getTracks(): MediaStreamTrack[] {
    return [...this.tracks];
  }
  getVideoTracks(): MediaStreamTrack[] {
    return this.tracks.filter((t) => t.kind === 'video');
  }
  getAudioTracks(): MediaStreamTrack[] {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
  addTrack(t: MediaStreamTrack): void {
    if (!this.tracks.some((x) => x.id === t.id)) this.tracks.push(t);
  }
  removeTrack(t: MediaStreamTrack): void {
    this.tracks = this.tracks.filter((x) => x.id !== t.id);
  }
}

describe('Phase 1 Recording Resilience: CompositeRecordingMixer & RecordingUploadBuffer', () => {
  describe('CompositeRecordingMixer (multi-participant continuity)', () => {
    it('T1: combines local clinician + remote patient + guest tracks and survives participant dropout/rejoin without killing the stream', () => {
      const origMediaStream = globalThis.MediaStream;
      (globalThis as unknown as { MediaStream: typeof MockMediaStream }).MediaStream = MockMediaStream;

      try {
        const mixer = new CompositeRecordingMixer();
        const docVideo = createMockTrack('doc-v1', 'video');
        const docAudio = createMockTrack('doc-a1', 'audio');
        const patVideo = createMockTrack('pat-v1', 'video');
        const patAudio = createMockTrack('pat-a1', 'audio');
        const guestAudio = createMockTrack('guest-a1', 'audio');

        mixer.updateSources([
          { identity: 'staff:doc1', label: 'Dr. Demo', isLocal: true, videoTrack: docVideo, audioTrack: docAudio },
          { identity: 'patient:p1', label: 'Wave Ambray', videoTrack: patVideo, audioTrack: patAudio },
          { identity: 'guest:g1', label: 'Wave Ambray (Guest)', audioTrack: guestAudio }
        ]);

        const stream = mixer.getStream();
        expect(stream).not.toBeNull();
        expect(stream!.getTracks().map((t) => t.id).sort()).toEqual([
          'doc-a1',
          'doc-v1',
          'guest-a1',
          'pat-a1',
          'pat-v1'
        ]);

        // Remote patient disconnects mid-recording -> stream stays alive with remaining tracks
        mixer.updateSources([
          { identity: 'staff:doc1', label: 'Dr. Demo', isLocal: true, videoTrack: docVideo, audioTrack: docAudio },
          { identity: 'guest:g1', label: 'Wave Ambray (Guest)', audioTrack: guestAudio }
        ]);
        expect(mixer.getStream()).toBe(stream);
        expect(stream!.getTracks().map((t) => t.id).sort()).toEqual(['doc-a1', 'doc-v1', 'guest-a1']);

        // Remote patient reconnects with fresh tracks -> automatically reattached to same stream
        const patVideo2 = createMockTrack('pat-v2', 'video');
        const patAudio2 = createMockTrack('pat-a2', 'audio');
        mixer.updateSources([
          { identity: 'staff:doc1', label: 'Dr. Demo', isLocal: true, videoTrack: docVideo, audioTrack: docAudio },
          { identity: 'patient:p1', label: 'Wave Ambray', videoTrack: patVideo2, audioTrack: patAudio2 }
        ]);
        expect(stream!.getTracks().map((t) => t.id).sort()).toEqual(['doc-a1', 'doc-v1', 'pat-a2', 'pat-v2']);

        mixer.dispose();
        expect(mixer.isDisposed()).toBe(true);
        expect(mixer.getStream()).toBeNull();
      } finally {
        (globalThis as unknown as { MediaStream: typeof MediaStream }).MediaStream = origMediaStream;
      }
    });

    it('T2: LiveKitMediaAdapter.getRecordingStream includes both local clinician and subscribed remote patient tracks', () => {
      const origMediaStream = globalThis.MediaStream;
      (globalThis as unknown as { MediaStream: typeof MockMediaStream }).MediaStream = MockMediaStream;

      try {
        const localCam = createMockTrack('lk-local-cam', 'video');
        const localMic = createMockTrack('lk-local-mic', 'audio');
        const remoteCam = createMockTrack('lk-remote-cam', 'video');
        const remoteMic = createMockTrack('lk-remote-mic', 'audio');

        const fakeRoom = {
          name: 'call-11111111-2222-3333-4444-555555555555',
          localParticipant: {
            identity: 'staff:doc1',
            name: 'Dr. Demo',
            videoTrackPublications: new Map([
              ['cam', { source: 'camera', isMuted: false, isEnabled: true, track: { mediaStreamTrack: localCam } }]
            ]),
            audioTrackPublications: new Map([
              ['mic', { isMuted: false, isEnabled: true, track: { mediaStreamTrack: localMic } }]
            ])
          },
          remoteParticipants: new Map([
            [
              'patient:p1',
              {
                identity: 'patient:p1',
                name: 'Wave Ambray',
                isCameraEnabled: true,
                isMicrophoneEnabled: true,
                videoTrackPublications: new Map([
                  ['rcam', { source: 'camera', isMuted: false, isEnabled: true, track: { mediaStreamTrack: remoteCam } }]
                ]),
                audioTrackPublications: new Map([
                  ['rmic', { isMuted: false, isEnabled: true, isSubscribed: true, track: { mediaStreamTrack: remoteMic } }]
                ])
              }
            ]
          ]),
          on() {},
          disconnect: async () => {}
        };

        const adapter = new LiveKitMediaAdapter({ room: fakeRoom as never, skipEnvironmentCheck: true });
        const stream = adapter.getRecordingStream();
        expect(stream).not.toBeNull();
        expect(stream!.getTracks().map((t) => t.id).sort()).toEqual([
          'lk-local-cam',
          'lk-local-mic',
          'lk-remote-cam',
          'lk-remote-mic'
        ]);

        adapter.releaseRecordingStream();
      } finally {
        (globalThis as unknown as { MediaStream: typeof MediaStream }).MediaStream = origMediaStream;
      }
    });
  });

  describe('RecordingUploadBuffer (disconnect retry, ordering, idempotency & crash recovery)', () => {
    it('T3: retries buffered segments across transient Wi-Fi disconnects in strict monotonic order', async () => {
      const store = new MemorySegmentBufferStore();
      let failuresRemaining = 2;
      const uploadedOrder: number[] = [];

      const buffer = new RecordingUploadBuffer({
        store,
        baseRetryMs: 50,
        maxRetryMs: 100,
        uploadSegment: async (seg) => {
          if (failuresRemaining > 0) {
            failuresRemaining--;
            throw new Error('Network disconnected');
          }
          uploadedOrder.push(seg.segmentIndex);
        }
      });

      await buffer.enqueue({ sessionId: 'sess-wifi', segmentIndex: 0, durationMs: 10000, bytes: new Uint8Array([1, 2]) });
      await buffer.enqueue({ sessionId: 'sess-wifi', segmentIndex: 1, durationMs: 10000, bytes: new Uint8Array([3, 4]) });

      const drained = await buffer.waitUntilDrained(3000);
      expect(drained).toBe(true);
      expect(uploadedOrder).toEqual([0, 1]);
      expect(await buffer.getPendingCount('sess-wifi')).toBe(0);
      buffer.dispose();
    });

    it('T4: treats HTTP 409 Conflict as idempotent success and continues uploading subsequent segments', async () => {
      const store = new MemorySegmentBufferStore();
      const attempted: number[] = [];
      const succeeded: number[] = [];

      const buffer = new RecordingUploadBuffer({
        store,
        baseRetryMs: 50,
        uploadSegment: async (seg) => {
          attempted.push(seg.segmentIndex);
          if (seg.segmentIndex === 0) {
            const err = Object.assign(new Error('Duplicate segment'), { status: 409 });
            throw err;
          }
          succeeded.push(seg.segmentIndex);
        }
      });

      await buffer.enqueue({ sessionId: 'sess-409', segmentIndex: 0, durationMs: 10000, bytes: new Uint8Array([1]) });
      await buffer.enqueue({ sessionId: 'sess-409', segmentIndex: 1, durationMs: 10000, bytes: new Uint8Array([2]) });

      expect(attempted).toEqual([0, 1]);
      expect(succeeded).toEqual([1]);
      expect(await buffer.getPendingCount('sess-409')).toBe(0);
      buffer.dispose();
    });

    it('T5: immediately purges session queue on HTTP 403 Forbidden (patient consent revoked/declined)', async () => {
      const store = new MemorySegmentBufferStore();
      await store.put({
        id: 'sess-403:0',
        sessionId: 'sess-403',
        segmentIndex: 0,
        durationMs: 10000,
        bytes: new Uint8Array([1]),
        createdAt: Date.now(),
        attempts: 0
      });
      await store.put({
        id: 'sess-403:1',
        sessionId: 'sess-403',
        segmentIndex: 1,
        durationMs: 10000,
        bytes: new Uint8Array([2]),
        createdAt: Date.now(),
        attempts: 0
      });

      let permanentFailures = 0;
      const buffer = new RecordingUploadBuffer({
        store,
        baseRetryMs: 50,
        uploadSegment: async () => {
          throw Object.assign(new Error('CONSENT_REJECTED_RECORDING_BLOCKED'), { status: 403 });
        },
        onPermanentFailure: () => {
          permanentFailures++;
        }
      });

      await buffer.flush();
      expect(permanentFailures).toBe(1);
      expect(await buffer.getPendingCount('sess-403')).toBe(0);
      buffer.dispose();
    });

    it('T6: recovers and drains persisted segments left behind after an abrupt tab crash', async () => {
      const persistentStore = new MemorySegmentBufferStore();

      // Simulate first tab crashing while offline: segments 4 and 5 stay persisted in store
      const tab1Buffer = new RecordingUploadBuffer({
        store: persistentStore,
        baseRetryMs: 5000,
        uploadSegment: async () => {
          throw new Error('Offline before tab crash');
        }
      });
      await tab1Buffer.enqueue({ sessionId: 'sess-crash', segmentIndex: 4, durationMs: 10000, bytes: new Uint8Array([9]) });
      await tab1Buffer.enqueue({ sessionId: 'sess-crash', segmentIndex: 5, durationMs: 4200, bytes: new Uint8Array([8]) });
      expect(await tab1Buffer.getPendingCount('sess-crash')).toBe(2);
      tab1Buffer.dispose();

      // New tab opens after crash on same persistent store -> flushes both segments cleanly!
      const recoveredIndices: number[] = [];
      const tab2Buffer = new RecordingUploadBuffer({
        store: persistentStore,
        baseRetryMs: 50,
        uploadSegment: async (seg) => {
          recoveredIndices.push(seg.segmentIndex);
        }
      });
      const drained = await tab2Buffer.waitUntilDrained(2000);
      expect(drained).toBe(true);
      expect(recoveredIndices).toEqual([4, 5]);
      expect(await tab2Buffer.getPendingCount('sess-crash')).toBe(0);
      tab2Buffer.dispose();
    });
  });
});
