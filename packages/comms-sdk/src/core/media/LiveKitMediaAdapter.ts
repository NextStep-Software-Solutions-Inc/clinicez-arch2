import { Room, RoomEvent, type RoomOptions } from 'livekit-client';
import {
  IMediaRoomAdapter,
  MediaAdapterEventType,
  MediaConnectOptions,
  MediaConnectionState,
  MediaEventListener,
  RemoteMediaParticipant
} from './IMediaRoomAdapter';
import {
  CompositeRecordingMixer,
  type RecordingParticipantSource
} from './CompositeRecordingMixer';

const ZERO_PHI_ROOM_REGEX = /^call-[0-9a-fA-F\-]{32,36}$/;
const ZERO_PHI_IDENTITY_REGEX = /^(staff|patient|guest|participant)(:|-)[0-9a-zA-Z\-_]{1,64}$/;

export function isWebRtcSupported(): boolean {
  const g = (typeof globalThis !== 'undefined' ? globalThis : undefined) as
    | { navigator?: { mediaDevices?: unknown }; RTCPeerConnection?: unknown }
    | undefined;
  const win = (typeof window !== 'undefined' ? window : undefined) as
    | { navigator?: { mediaDevices?: unknown }; RTCPeerConnection?: unknown }
    | undefined;
  const nav = g?.navigator ?? win?.navigator;
  const rtc = g?.RTCPeerConnection ?? win?.RTCPeerConnection;
  return typeof nav?.mediaDevices !== 'undefined' && typeof rtc !== 'undefined';
}

export interface LiveKitMediaAdapterOptions {
  room?: Room;
  roomOptions?: RoomOptions;
  skipEnvironmentCheck?: boolean;
}

export class LiveKitMediaAdapter implements IMediaRoomAdapter {
  private room: Room | null = null;
  private state: MediaConnectionState = 'disconnected';
  private networkQuality: 'excellent' | 'good' | 'poor' | 'reconnecting' = 'good';
  private participantQualities: Map<string, 'excellent' | 'good' | 'poor'> = new Map();
  private activeSpeakerIdentities: Set<string> = new Set();
  private listeners: Map<MediaAdapterEventType, Set<MediaEventListener>> = new Map();
  private endedListenersAttached: WeakSet<object> = new WeakSet();
  private activeVideoDeviceId?: string;
  private recordingMixer: CompositeRecordingMixer | null = null;
  private isSupported: boolean;

  constructor(options?: LiveKitMediaAdapterOptions) {
    this.isSupported = options?.skipEnvironmentCheck || isWebRtcSupported();
    if (options?.room) {
      this.room = options.room;
    } else if (this.isSupported) {
      this.room = new Room({
        adaptiveStream: true,
        dynacast: true,
        ...options?.roomOptions
      });
    }
  }

  get connectionState(): MediaConnectionState {
    return this.state;
  }

  getNetworkQuality(): 'excellent' | 'good' | 'poor' | 'reconnecting' {
    return this.networkQuality;
  }

  async sendDataMessage(payload: string): Promise<void> {
    if (!this.room?.localParticipant) return;
    const encoded = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(payload) : null;
    if (!encoded) return;
    await (this.room.localParticipant as { publishData?: (data: Uint8Array, opts?: unknown) => Promise<void> })
      .publishData?.(encoded, { reliable: true });
  }

  isConnected(): boolean {
    return this.state === 'connected';
  }

  async connect(options: MediaConnectOptions): Promise<void> {
    if (options.roomName && !ZERO_PHI_ROOM_REGEX.test(options.roomName)) {
      throw new Error(
        `Invalid LiveKit room name: "${options.roomName}". Must match zero-PHI pattern ^call-[0-9a-fA-F\\-]{32,36}$.`
      );
    }
    if (options.participantIdentity && !ZERO_PHI_IDENTITY_REGEX.test(options.participantIdentity)) {
      throw new Error(
        `Invalid LiveKit identity: "${options.participantIdentity}". Must match zero-PHI pattern.`
      );
    }

    if (!this.room) {
      throw new Error(
        'WebRTC runtime environment is not supported in this runtime. Use LocalPreviewMediaAdapter for testing.'
      );
    }

    this.state = 'connecting';
    this.wireRoomEvents(this.room);

    try {
      await this.room.connect(options.url, options.token);
      this.state = 'connected';

      if (options.audioEnabled ?? true) {
        try {
          await this.room.localParticipant.setMicrophoneEnabled(true);
        } catch (micErr) {
          this.emit('localTrackChanged', 'audio', false);
          this.emit('error', micErr);
        }
      } else {
        this.emit('localTrackChanged', 'audio', false);
      }

      if (options.videoEnabled ?? true) {
        try {
          await this.room.localParticipant.setCameraEnabled(true);
        } catch (camErr) {
          this.emit('localTrackChanged', 'video', false);
          this.emit('error', camErr);
        }
      } else {
        this.emit('localTrackChanged', 'video', false);
      }

      this.emit('connected', options.roomName || this.room.name);
    } catch (err) {
      this.state = 'failed';
      this.emit('error', err);
      throw err;
    }
  }

  async disconnect(): Promise<void> {
    this.releaseRecordingStream();
    if (this.room) {
      await this.room.disconnect();
    }
    this.state = 'disconnected';
    this.emit('disconnected');
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<void> {
    if (this.room?.localParticipant) {
      await this.room.localParticipant.setMicrophoneEnabled(enabled);
      this.emit('localTrackChanged', 'audio', enabled);
    }
  }

  async setCameraEnabled(enabled: boolean): Promise<void> {
    if (this.room?.localParticipant) {
      await this.room.localParticipant.setCameraEnabled(enabled);
      this.emit('localTrackChanged', 'video', enabled);
    }
  }

  async setScreenShareEnabled(enabled: boolean): Promise<void> {
    if (!this.room?.localParticipant) return;
    if (enabled) {
      const pub = await this.room.localParticipant.setScreenShareEnabled(true);
      const pubs = Array.from(this.room.localParticipant.videoTrackPublications.values());
      const screenPub =
        pub ||
        pubs.find(
          (p) => (p as { source?: string }).source === 'screen_share' && p.track && !p.isMuted
        );

      if (!screenPub || !screenPub.track) {
        // Browser picker was cancelled or track was not published
        return;
      }

      this.attachTrackEndedListener(screenPub.track);
      this.emit('localTrackChanged', 'screen', true);
      return;
    }

    await this.room.localParticipant.setScreenShareEnabled(false);
    this.emit('localTrackChanged', 'screen', false);
  }

  private attachTrackEndedListener(track: unknown): void {
    const msTrack = ((track as { mediaStreamTrack?: object })?.mediaStreamTrack || track) as {
      addEventListener?: (type: string, listener: () => void, options?: { once?: boolean }) => void;
      onended?: (() => void) | null;
    };
    if (!msTrack || typeof msTrack !== 'object') return;
    if (this.endedListenersAttached.has(msTrack)) return;
    this.endedListenersAttached.add(msTrack);

    const handleEnded = () => {
      const stopPromise = this.room?.localParticipant?.setScreenShareEnabled?.(false);
      if (stopPromise && typeof (stopPromise as Promise<unknown>).catch === 'function') {
        void (stopPromise as Promise<unknown>).catch(() => {});
      }
      this.emit('localTrackChanged', 'screen', false);
    };

    if (typeof msTrack.addEventListener === 'function') {
      msTrack.addEventListener('ended', handleEnded, { once: true });
    } else if ('onended' in msTrack) {
      msTrack.onended = handleEnded;
    }
  }

  async switchCamera(deviceId?: string): Promise<void> {
    if (!this.room) return;
    let targetDeviceId = deviceId;
    if (!targetDeviceId && typeof Room.getLocalDevices === 'function') {
      try {
        const devices = await Room.getLocalDevices('videoinput');
        if (devices.length > 1) {
          const currentIdx = this.activeVideoDeviceId
            ? devices.findIndex((d) => d.deviceId === this.activeVideoDeviceId)
            : 0;
          const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % devices.length : 1;
          targetDeviceId = devices[nextIdx]?.deviceId;
        }
      } catch {
        // Video input enumeration unavailable or denied
      }
    }
    if (targetDeviceId) {
      await this.room.switchActiveDevice('videoinput', targetDeviceId);
      this.activeVideoDeviceId = targetDeviceId;
      return;
    }
    const camTrack = this.getLocalCameraTrack() as
      | { mediaStreamTrack?: { _switchCamera?: () => void } }
      | null;
    if (typeof camTrack?.mediaStreamTrack?._switchCamera === 'function') {
      camTrack.mediaStreamTrack._switchCamera();
      this.emit('localTrackChanged', 'video', true);
    }
  }

  private isPublicationRenderableVideo(pub: {
    track?: unknown;
    isMuted?: boolean;
    isSubscribed?: boolean;
  }): boolean {
    if (!pub?.track) return false;
    if (pub.isSubscribed === false) return false;
    if (pub.isMuted === true) return false;
    const trackObj = pub.track as {
      isMuted?: boolean;
      mediaStreamTrack?: { readyState?: string };
    };
    if (trackObj.isMuted === true) return false;
    if (trackObj.mediaStreamTrack?.readyState === 'ended') return false;
    return true;
  }

  getLocalCameraTrack(): unknown | null {
    if (!this.room?.localParticipant) return null;
    const pubs = Array.from(this.room.localParticipant.videoTrackPublications.values());
    const camPub = pubs.find(
      (pub) => (pub as { source?: string }).source !== 'screen_share' && this.isPublicationRenderableVideo(pub)
    );
    return camPub?.track || null;
  }

  getLocalScreenShareTrack(): unknown | null {
    if (!this.room?.localParticipant) return null;
    const videoPubs = this.room.localParticipant.videoTrackPublications
      ? Array.from(this.room.localParticipant.videoTrackPublications.values())
      : [];
    const fallbackPubs = (
      this.room.localParticipant as unknown as {
        trackPublications?: Map<string, { source?: string; track?: unknown; isMuted?: boolean; isEnabled?: boolean }>;
      }
    ).trackPublications
      ? Array.from(
          (
            this.room.localParticipant as unknown as {
              trackPublications: Map<
                string,
                { source?: string; track?: unknown; isMuted?: boolean; isEnabled?: boolean }
              >;
            }
          ).trackPublications.values()
        )
      : [];
    const pubs = [...videoPubs, ...fallbackPubs];
    const screenPub = pubs.find(
      (pub) => (pub as { source?: string }).source === 'screen_share' && this.isPublicationRenderableVideo(pub)
    );
    return screenPub?.track || null;
  }

  getLocalVideoTrack(): unknown | null {
    return this.getLocalScreenShareTrack() || this.getLocalCameraTrack();
  }

  getLocalAudioTrack(): unknown | null {
    if (!this.room?.localParticipant) return null;
    const pub = Array.from(this.room.localParticipant.audioTrackPublications.values())[0];
    return pub?.track || null;
  }

  getRemoteVideoTrack(participantIdentity?: string): unknown | null {
    if (!this.room) return null;
    const participants = Array.from(this.room.remoteParticipants.values());
    if (participants.length === 0) return null;

    if (participantIdentity) {
      const participant = participants.find((p) => p.identity === participantIdentity);
      if (!participant) return null;
      const pubs = Array.from(participant.videoTrackPublications.values());
      const screenPub = pubs.find(
        (pub) => (pub as { source?: string }).source === 'screen_share' && this.isPublicationRenderableVideo(pub)
      );
      if (screenPub?.track) return screenPub.track;
      if ((participant as { isCameraEnabled?: boolean }).isCameraEnabled === false) {
        return null;
      }
      const camPub = pubs.find(
        (pub) => (pub as { source?: string }).source !== 'screen_share' && this.isPublicationRenderableVideo(pub)
      );
      return camPub?.track || null;
    }

    // Prioritize active screen share across all remote participants
    for (const p of participants) {
      const pubs = Array.from(p.videoTrackPublications.values());
      const screenPub = pubs.find(
        (pub) => (pub as { source?: string }).source === 'screen_share' && this.isPublicationRenderableVideo(pub)
      );
      if (screenPub?.track) {
        return screenPub.track;
      }
    }

    // Fall back to first available unmuted camera track
    for (const p of participants) {
      if ((p as { isCameraEnabled?: boolean }).isCameraEnabled === false) {
        continue;
      }
      const pubs = Array.from(p.videoTrackPublications.values());
      const camPub = pubs.find(
        (pub) => (pub as { source?: string }).source !== 'screen_share' && this.isPublicationRenderableVideo(pub)
      );
      if (camPub?.track) {
        return camPub.track;
      }
    }

    return null;
  }

  getRemoteAudioTrack(participantIdentity?: string): unknown | null {
    if (!this.room) return null;
    const participants = Array.from(this.room.remoteParticipants.values());
    const participant = participantIdentity
      ? participants.find((p) => p.identity === participantIdentity)
      : participants[0];
    if (!participant) return null;
    const pub = Array.from(participant.audioTrackPublications.values())[0];
    return pub?.track || null;
  }

  private buildRemoteParticipantSnapshot(p: {
    identity: string;
    name?: string;
    isMicrophoneEnabled?: boolean;
    isCameraEnabled?: boolean;
    isScreenShareEnabled?: boolean;
    isSpeaking?: boolean;
    audioLevel?: number;
    joinedAt?: Date;
    videoTrackPublications?: Map<string, { source?: string; track?: unknown; isMuted?: boolean; isEnabled?: boolean }>;
    audioTrackPublications?: Map<
      string,
      { track?: unknown; trackSid?: string; isMuted?: boolean; isEnabled?: boolean; isSubscribed?: boolean }
    >;
  }): RemoteMediaParticipant {
    const videoPubs = p.videoTrackPublications ? Array.from(p.videoTrackPublications.values()) : [];
    const screenPub = videoPubs.find(
      (pub) => (pub as { source?: string }).source === 'screen_share' && this.isPublicationRenderableVideo(pub)
    );
    const camPub =
      p.isCameraEnabled === false
        ? undefined
        : videoPubs.find(
            (pub) => (pub as { source?: string }).source !== 'screen_share' && this.isPublicationRenderableVideo(pub)
          );
    const audioPubs = p.audioTrackPublications ? Array.from(p.audioTrackPublications.values()) : [];
    const activeAudioPub = audioPubs.find((pub) => Boolean(pub?.track));
    const hasUnmutedAudioPub = audioPubs.some(
      (pub) => pub && pub.isSubscribed !== false && pub.isMuted !== true && Boolean(pub.track || pub.trackSid)
    );

    const videoTrack = camPub?.track || null;
    const screenShareTrack = screenPub?.track || null;
    const audioTrack = activeAudioPub?.track || null;

    const isAudioEnabled =
      typeof p.isMicrophoneEnabled === 'boolean'
        ? p.isMicrophoneEnabled || hasUnmutedAudioPub
        : hasUnmutedAudioPub;
    const isVideoEnabled =
      p.isCameraEnabled === false ? false : Boolean(p.isCameraEnabled || videoTrack);
    const isScreenSharing = Boolean(p.isScreenShareEnabled || screenShareTrack);
    const isSpeaking = Boolean(p.isSpeaking || this.activeSpeakerIdentities.has(p.identity));
    const audioLevel = typeof p.audioLevel === 'number' ? p.audioLevel : undefined;

    return {
      identity: p.identity,
      name: p.name,
      isAudioEnabled,
      isVideoEnabled,
      isScreenSharing,
      isSpeaking,
      audioLevel,
      joinedAt: p.joinedAt,
      videoTrack,
      audioTrack,
      screenShareTrack
    };
  }

  getRemoteParticipants(): RemoteMediaParticipant[] {
    if (!this.room) return [];
    return Array.from(this.room.remoteParticipants.values()).map((p) =>
      this.buildRemoteParticipantSnapshot(
        p as unknown as Parameters<LiveKitMediaAdapter['buildRemoteParticipantSnapshot']>[0]
      )
    );
  }

  getActiveSpeakerIdentities(): string[] {
    return Array.from(this.activeSpeakerIdentities);
  }

  isLocalSpeaking(): boolean {
    const local = this.room?.localParticipant as { identity?: string; isSpeaking?: boolean } | undefined;
    if (!local) return false;
    return Boolean(local.isSpeaking || (local.identity && this.activeSpeakerIdentities.has(local.identity)));
  }

  private extractMediaStreamTrack(track: unknown): MediaStreamTrack | null {
    if (!track || typeof track !== 'object') return null;
    const raw = (track as { mediaStreamTrack?: MediaStreamTrack }).mediaStreamTrack;
    return raw ?? null;
  }

  private collectRecordingSources(): RecordingParticipantSource[] {
    const sources: RecordingParticipantSource[] = [];
    const local = this.room?.localParticipant as
      | { identity?: string; name?: string }
      | undefined;

    if (local) {
      sources.push({
        identity: local.identity || 'local',
        label: local.name?.trim() || 'Clinician',
        isLocal: true,
        videoTrack: this.extractMediaStreamTrack(this.getLocalCameraTrack()),
        screenShareTrack: this.extractMediaStreamTrack(this.getLocalScreenShareTrack()),
        audioTrack: this.extractMediaStreamTrack(this.getLocalAudioTrack())
      });
    }

    for (const rp of this.getRemoteParticipants()) {
      sources.push({
        identity: rp.identity,
        label: rp.name?.trim() || rp.identity || 'Participant',
        isLocal: false,
        videoTrack: this.extractMediaStreamTrack(rp.videoTrack),
        screenShareTrack: this.extractMediaStreamTrack(rp.screenShareTrack),
        audioTrack: this.extractMediaStreamTrack(rp.audioTrack)
      });
    }

    return sources;
  }

  private syncRecordingMixer(): void {
    if (!this.recordingMixer || this.recordingMixer.isDisposed()) return;
    this.recordingMixer.updateSources(this.collectRecordingSources());
  }

  getRecordingStream(): MediaStream | null {
    if (typeof MediaStream === 'undefined' || !this.room?.localParticipant) {
      return null;
    }
    if (!this.recordingMixer || this.recordingMixer.isDisposed()) {
      this.recordingMixer = new CompositeRecordingMixer();
    }
    this.syncRecordingMixer();
    return this.recordingMixer.getStream();
  }

  releaseRecordingStream(): void {
    if (this.recordingMixer) {
      this.recordingMixer.dispose();
      this.recordingMixer = null;
    }
  }

  on(event: MediaAdapterEventType, listener: MediaEventListener): () => void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(listener);
    return () => this.off(event, listener);
  }

  off(event: MediaAdapterEventType, listener: MediaEventListener): void {
    this.listeners.get(event)?.delete(listener);
  }

  private emit(event: MediaAdapterEventType, ...args: unknown[]): void {
    const handlers = this.listeners.get(event);
    if (handlers) {
      for (const handler of handlers) {
        handler(...args);
      }
    }
  }

  private updateOverallNetworkQuality(): void {
    if (this.state === 'reconnecting') {
      this.networkQuality = 'reconnecting';
      this.emit('networkQualityChanged', 'reconnecting');
      return;
    }
    const qualities = Array.from(this.participantQualities.values());
    let next: 'excellent' | 'good' | 'poor' = 'good';
    if (qualities.includes('poor')) {
      next = 'poor';
    } else if (qualities.length > 0 && qualities.every((q) => q === 'excellent')) {
      next = 'excellent';
    }
    if (next !== this.networkQuality) {
      this.networkQuality = next;
      this.emit('networkQualityChanged', next);
    }
  }

  private wireRoomEvents(room: Room): void {
    room.on(RoomEvent.Connected, () => {
      this.state = 'connected';
      this.networkQuality = 'good';
      this.emit('networkQualityChanged', 'good');
      this.emit('connected', room.name);
    });
    room.on(RoomEvent.Disconnected, () => {
      this.state = 'disconnected';
      this.participantQualities.clear();
      this.activeSpeakerIdentities.clear();
      this.emit('disconnected');
    });
    room.on(RoomEvent.Reconnecting, () => {
      this.state = 'reconnecting';
      this.networkQuality = 'reconnecting';
      this.emit('networkQualityChanged', 'reconnecting');
      this.emit('reconnecting');
    });
    room.on(RoomEvent.Reconnected, () => {
      this.state = 'connected';
      this.updateOverallNetworkQuality();
      this.syncRecordingMixer();
      this.emit('reconnected');
    });
    room.on(RoomEvent.ParticipantConnected, (p) => {
      this.syncRecordingMixer();
      this.emit(
        'participantJoined',
        this.buildRemoteParticipantSnapshot(
          p as unknown as Parameters<LiveKitMediaAdapter['buildRemoteParticipantSnapshot']>[0]
        )
      );
    });
    room.on(RoomEvent.ParticipantDisconnected, (p) => {
      this.participantQualities.delete(p.identity);
      if (this.activeSpeakerIdentities.delete(p.identity)) {
        this.emit('activeSpeakersChanged', Array.from(this.activeSpeakerIdentities));
      }
      this.updateOverallNetworkQuality();
      this.syncRecordingMixer();
      this.emit('participantLeft', p.identity);
    });
    if (RoomEvent.ActiveSpeakersChanged) {
      room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        const ids = Array.isArray(speakers)
          ? speakers
              .map((s) => (s as { identity?: string })?.identity)
              .filter((id): id is string => Boolean(id))
          : [];
        this.activeSpeakerIdentities = new Set(ids);
        this.emit('activeSpeakersChanged', ids);
      });
    }
    if (RoomEvent.TrackPublished) {
      room.on(RoomEvent.TrackPublished, (pub, p) => {
        this.emit(
          'trackSubscribed',
          (pub as { track?: unknown })?.track,
          pub,
          this.buildRemoteParticipantSnapshot(
            p as unknown as Parameters<LiveKitMediaAdapter['buildRemoteParticipantSnapshot']>[0]
          )
        );
      });
    }
    room.on(RoomEvent.TrackSubscribed, (track, pub, p) => {
      this.syncRecordingMixer();
      this.emit('trackSubscribed', track, pub, {
        identity: p.identity,
        name: p.name,
        isAudioEnabled: p.isMicrophoneEnabled,
        isVideoEnabled: p.isCameraEnabled,
        isScreenSharing: p.isScreenShareEnabled
      });
    });
    room.on(RoomEvent.TrackUnsubscribed, (track, pub, p) => {
      this.syncRecordingMixer();
      this.emit('trackUnsubscribed', track, pub, {
        identity: p.identity,
        name: p.name,
        isAudioEnabled: p.isMicrophoneEnabled,
        isVideoEnabled: p.isCameraEnabled,
        isScreenSharing: p.isScreenShareEnabled
      });
    });
    if (RoomEvent.TrackUnpublished) {
      room.on(RoomEvent.TrackUnpublished, (pub, p) => {
        this.syncRecordingMixer();
        this.emit('trackUnsubscribed', (pub as { track?: unknown })?.track, pub, {
          identity: (p as { identity?: string })?.identity || '',
          name: (p as { name?: string })?.name,
          isAudioEnabled: (p as { isMicrophoneEnabled?: boolean })?.isMicrophoneEnabled,
          isVideoEnabled: (p as { isCameraEnabled?: boolean })?.isCameraEnabled,
          isScreenSharing: (p as { isScreenShareEnabled?: boolean })?.isScreenShareEnabled
        });
      });
    }
    if (RoomEvent.TrackMuted) {
      room.on(RoomEvent.TrackMuted, (pub, p) => {
        this.syncRecordingMixer();
        this.emit('trackUnsubscribed', (pub as { track?: unknown })?.track, pub, {
          identity: (p as { identity?: string })?.identity || '',
          name: (p as { name?: string })?.name,
          isAudioEnabled: (p as { isMicrophoneEnabled?: boolean })?.isMicrophoneEnabled,
          isVideoEnabled: (p as { isCameraEnabled?: boolean })?.isCameraEnabled,
          isScreenSharing: (p as { isScreenShareEnabled?: boolean })?.isScreenShareEnabled
        });
      });
    }
    if (RoomEvent.TrackUnmuted) {
      room.on(RoomEvent.TrackUnmuted, (pub, p) => {
        this.syncRecordingMixer();
        this.emit('trackSubscribed', (pub as { track?: unknown })?.track, pub, {
          identity: (p as { identity?: string })?.identity || '',
          name: (p as { name?: string })?.name,
          isAudioEnabled: (p as { isMicrophoneEnabled?: boolean })?.isMicrophoneEnabled,
          isVideoEnabled: (p as { isCameraEnabled?: boolean })?.isCameraEnabled,
          isScreenSharing: (p as { isScreenShareEnabled?: boolean })?.isScreenShareEnabled
        });
      });
    }
    if (RoomEvent.TrackStreamStateChanged) {
      room.on(RoomEvent.TrackStreamStateChanged, (pub, streamState, p) => {
        const paused = String(streamState ?? '').toLowerCase() === 'paused';
        this.emit(paused ? 'trackUnsubscribed' : 'trackSubscribed', (pub as { track?: unknown })?.track, pub, {
          identity: (p as { identity?: string })?.identity || '',
          name: (p as { name?: string })?.name,
          isAudioEnabled: (p as { isMicrophoneEnabled?: boolean })?.isMicrophoneEnabled,
          isVideoEnabled: (p as { isCameraEnabled?: boolean })?.isCameraEnabled,
          isScreenSharing: (p as { isScreenShareEnabled?: boolean })?.isScreenShareEnabled
        });
      });
    }
    if (RoomEvent.ConnectionQualityChanged) {
      room.on(RoomEvent.ConnectionQualityChanged, (quality, p) => {
        const raw = String(quality ?? '').toLowerCase();
        const mapped: 'excellent' | 'good' | 'poor' =
          raw === 'poor' || raw === 'lost' || raw === '0' || raw === '1'
            ? 'poor'
            : raw === 'excellent' || raw === '3'
              ? 'excellent'
              : 'good';
        const key = (p as { identity?: string })?.identity || '__local__';
        this.participantQualities.set(key, mapped);
        this.updateOverallNetworkQuality();
      });
    }
    if (RoomEvent.LocalTrackPublished) {
      room.on(RoomEvent.LocalTrackPublished, (pub) => {
        this.syncRecordingMixer();
        if ((pub as { source?: string })?.source === 'screen_share') {
          const track = (pub as { track?: unknown })?.track;
          if (track) {
            this.attachTrackEndedListener(track);
          }
          this.emit('localTrackChanged', 'screen', true);
        }
      });
    }
    if (RoomEvent.LocalTrackUnpublished) {
      room.on(RoomEvent.LocalTrackUnpublished, (pub) => {
        this.syncRecordingMixer();
        if ((pub as { source?: string })?.source === 'screen_share') {
          this.emit('localTrackChanged', 'screen', false);
        }
      });
    }
    if (RoomEvent.DataReceived) {
      room.on(RoomEvent.DataReceived, (payload, p) => {
        try {
          const text = typeof TextDecoder !== 'undefined' ? new TextDecoder().decode(payload) : String(payload);
          this.emit('dataMessageReceived', text, (p as { identity?: string })?.identity);
        } catch {
          // Ignore malformed non-UTF8 data packets
        }
      });
    }
  }
}
