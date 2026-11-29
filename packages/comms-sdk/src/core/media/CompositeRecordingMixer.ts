export interface RecordingParticipantSource {
  identity: string;
  label: string;
  isLocal?: boolean;
  videoTrack?: MediaStreamTrack | null;
  screenShareTrack?: MediaStreamTrack | null;
  audioTrack?: MediaStreamTrack | null;
}

export interface CompositeRecordingMixerOptions {
  width?: number;
  height?: number;
  fps?: number;
  backgroundColor?: string;
}

interface TrackVideoTile {
  key: string;
  identity: string;
  label: string;
  trackId: string;
  isScreenShare: boolean;
  video: HTMLVideoElement;
}

interface AttachedAudioNode {
  trackId: string;
  source: MediaStreamAudioSourceNode;
}

function isLiveTrack(track: MediaStreamTrack | null | undefined): track is MediaStreamTrack {
  return Boolean(track && track.readyState === 'live');
}

function getInitials(label: string): string {
  const cleaned = label.replace(/\(.*?\)/g, '').trim();
  if (!cleaned) return 'P';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

/**
 * Mixes local and remote teleconsultation participants' video (including screen share)
 * and audio tracks into a single continuous MediaStream for SegmentRecorder.
 *
 * Uses an offscreen <canvas> driven by setInterval (not requestAnimationFrame, so frames
 * keep compositing even when the tab is backgrounded or docked in Picture-in-Picture)
 * plus a Web Audio MediaStreamAudioDestinationNode so participants can join, leave, mute,
 * or reconnect mid-call without interrupting MediaRecorder.
 */
export class CompositeRecordingMixer {
  private readonly width: number;
  private readonly height: number;
  private readonly fps: number;
  private readonly backgroundColor: string;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private drawTimer: ReturnType<typeof setInterval> | null = null;
  private audioContext: AudioContext | null = null;
  private audioDestination: MediaStreamAudioDestinationNode | null = null;

  private outputStream: MediaStream | null = null;
  private sources: RecordingParticipantSource[] = [];
  private videoTiles = new Map<string, TrackVideoTile>();
  private audioNodes = new Map<string, AttachedAudioNode>();
  private disposed = false;
  private fallbackMode = false;

  constructor(options?: CompositeRecordingMixerOptions) {
    this.width = options?.width ?? 1280;
    this.height = options?.height ?? 720;
    this.fps = Math.max(5, Math.min(30, options?.fps ?? 20));
    this.backgroundColor = options?.backgroundColor ?? '#0F172A';
  }

  static supportsCanvasComposite(): boolean {
    return (
      typeof document !== 'undefined' &&
      typeof HTMLCanvasElement !== 'undefined' &&
      typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
      typeof MediaStream !== 'undefined'
    );
  }

  getSourceCount(): number {
    return this.sources.length;
  }

  getActiveVideoTileCount(): number {
    return this.videoTiles.size;
  }

  getActiveAudioSourceCount(): number {
    return this.audioNodes.size;
  }

  isUsingFallback(): boolean {
    return this.fallbackMode;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  private ensureInitialized(): void {
    if (this.disposed || this.outputStream) return;

    if (typeof MediaStream === 'undefined') {
      this.fallbackMode = true;
      return;
    }

    if (!CompositeRecordingMixer.supportsCanvasComposite()) {
      this.fallbackMode = true;
      this.outputStream = new MediaStream();
      return;
    }

    try {
      const canvas = document.createElement('canvas');
      canvas.width = this.width;
      canvas.height = this.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        this.fallbackMode = true;
        this.outputStream = new MediaStream();
        return;
      }

      this.canvas = canvas;
      this.ctx = ctx;

      // Paint initial dark clinical frame immediately so MediaRecorder has valid video frames on tick 0
      this.renderFrame();

      const canvasStream = canvas.captureStream(this.fps);
      const combined = new MediaStream();
      for (const vTrack of canvasStream.getVideoTracks()) {
        combined.addTrack(vTrack);
      }

      // Initialize Web Audio mixer so local + all remote participants' voices merge cleanly
      const AudioCtxCtor =
        typeof window !== 'undefined'
          ? (window.AudioContext ||
              (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
          : undefined;
      if (AudioCtxCtor) {
        try {
          const audioCtx = new AudioCtxCtor();
          const dest = audioCtx.createMediaStreamDestination();
          this.audioContext = audioCtx;
          this.audioDestination = dest;
          for (const aTrack of dest.stream.getAudioTracks()) {
            combined.addTrack(aTrack);
          }
          if (audioCtx.state === 'suspended') {
            void audioCtx.resume().catch(() => {});
          }
        } catch {
          // AudioContext blocked or unsupported; continue with video-only or raw audio fallback
        }
      }

      this.outputStream = combined;
      const frameIntervalMs = Math.round(1000 / this.fps);
      this.drawTimer = setInterval(() => {
        if (!this.disposed) {
          this.renderFrame();
        }
      }, frameIntervalMs);
    } catch {
      this.fallbackMode = true;
      this.outputStream = new MediaStream();
    }
  }

  updateSources(nextSources: RecordingParticipantSource[]): void {
    if (this.disposed) return;
    this.sources = nextSources.map((s) => ({ ...s }));
    this.ensureInitialized();

    if (this.fallbackMode) {
      this.syncFallbackStream();
      return;
    }

    this.syncVideoTiles();
    this.syncAudioNodes();
    this.renderFrame();
  }

  getStream(): MediaStream | null {
    if (this.disposed) return null;
    this.ensureInitialized();
    if (this.fallbackMode) {
      this.syncFallbackStream();
      return this.outputStream && this.outputStream.getTracks().length > 0
        ? this.outputStream
        : null;
    }
    return this.outputStream;
  }

  private syncFallbackStream(): void {
    if (!this.outputStream) return;
    const desiredTracks: MediaStreamTrack[] = [];
    const seenIds = new Set<string>();

    for (const src of this.sources) {
      for (const track of [src.screenShareTrack, src.videoTrack, src.audioTrack]) {
        if (isLiveTrack(track) && !seenIds.has(track.id)) {
          seenIds.add(track.id);
          desiredTracks.push(track);
        }
      }
    }

    for (const existing of this.outputStream.getTracks()) {
      if (!seenIds.has(existing.id)) {
        this.outputStream.removeTrack(existing);
      }
    }
    const existingIds = new Set(this.outputStream.getTracks().map((t) => t.id));
    for (const track of desiredTracks) {
      if (!existingIds.has(track.id)) {
        this.outputStream.addTrack(track);
      }
    }
  }

  private syncVideoTiles(): void {
    if (typeof document === 'undefined') return;

    const desiredKeys = new Set<string>();

    for (const src of this.sources) {
      const entries: Array<{ key: string; track: MediaStreamTrack | null | undefined; isScreenShare: boolean; label: string }> = [
        {
          key: `${src.identity}:screen`,
          track: src.screenShareTrack,
          isScreenShare: true,
          label: `${src.label} (Screen)`
        },
        {
          key: `${src.identity}:cam`,
          track: src.videoTrack,
          isScreenShare: false,
          label: src.label
        }
      ];

      for (const entry of entries) {
        if (!isLiveTrack(entry.track)) continue;
        desiredKeys.add(entry.key);
        const existing = this.videoTiles.get(entry.key);
        if (existing && existing.trackId === entry.track.id) {
          existing.label = entry.label;
          continue;
        }
        if (existing) {
          this.cleanupVideoElement(existing.video);
          this.videoTiles.delete(entry.key);
        }

        const video = document.createElement('video');
        video.muted = true;
        video.autoplay = true;
        video.playsInline = true;
        video.srcObject = new MediaStream([entry.track]);
        void video.play().catch(() => {});

        this.videoTiles.set(entry.key, {
          key: entry.key,
          identity: src.identity,
          label: entry.label,
          trackId: entry.track.id,
          isScreenShare: entry.isScreenShare,
          video
        });
      }
    }

    for (const [key, tile] of Array.from(this.videoTiles.entries())) {
      if (!desiredKeys.has(key)) {
        this.cleanupVideoElement(tile.video);
        this.videoTiles.delete(key);
      }
    }
  }

  private syncAudioNodes(): void {
    if (!this.audioContext || !this.audioDestination) return;

    if (this.audioContext.state === 'suspended') {
      void this.audioContext.resume().catch(() => {});
    }

    const desiredIdentities = new Set<string>();

    for (const src of this.sources) {
      if (!isLiveTrack(src.audioTrack)) continue;
      desiredIdentities.add(src.identity);

      const existing = this.audioNodes.get(src.identity);
      if (existing && existing.trackId === src.audioTrack.id) {
        continue;
      }
      if (existing) {
        try {
          existing.source.disconnect();
        } catch {}
        this.audioNodes.delete(src.identity);
      }

      try {
        const audioStream = new MediaStream([src.audioTrack]);
        const node = this.audioContext.createMediaStreamSource(audioStream);
        node.connect(this.audioDestination);
        this.audioNodes.set(src.identity, {
          trackId: src.audioTrack.id,
          source: node
        });
      } catch {
        // Ignore transient MediaStreamAudioSourceNode errors for ending tracks
      }
    }

    for (const [identity, attached] of Array.from(this.audioNodes.entries())) {
      if (!desiredIdentities.has(identity)) {
        try {
          attached.source.disconnect();
        } catch {}
        this.audioNodes.delete(identity);
      }
    }
  }

  private renderFrame(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const w = this.width;
    const h = this.height;
    ctx.fillStyle = this.backgroundColor;
    ctx.fillRect(0, 0, w, h);

    const tiles = Array.from(this.videoTiles.values());
    const screenTiles = tiles.filter((t) => t.isScreenShare);
    const camTiles = tiles.filter((t) => !t.isScreenShare);

    if (screenTiles.length > 0) {
      const primary = screenTiles[0];
      const hasStrip = camTiles.length > 0;
      const mainWidth = hasStrip ? Math.floor(w * 0.76) : w;
      this.drawVideoTile(ctx, primary, 0, 0, mainWidth, h, 'contain');

      if (hasStrip) {
        const stripX = mainWidth + 4;
        const stripW = w - stripX;
        const slotH = Math.floor(h / camTiles.length);
        camTiles.forEach((tile, idx) => {
          this.drawVideoTile(ctx, tile, stripX, idx * slotH, stripW, slotH - 4, 'cover');
        });
      }
      return;
    }

    if (camTiles.length === 0) {
      // Draw clean participant placeholder cards so recording continues uninterrupted while cameras are off/reconnecting
      const placeholders =
        this.sources.length > 0
          ? this.sources
          : [{ identity: 'call', label: 'Teleconsultation in progress' }];
      this.drawGrid(placeholders.length, (idx, x, y, tileW, tileH) => {
        this.drawPlaceholderTile(ctx, placeholders[idx].label, x, y, tileW, tileH);
      });
      return;
    }

    this.drawGrid(camTiles.length, (idx, x, y, tileW, tileH) => {
      this.drawVideoTile(ctx, camTiles[idx], x, y, tileW, tileH, 'cover');
    });
  }

  private drawGrid(
    count: number,
    drawCell: (index: number, x: number, y: number, w: number, h: number) => void
  ): void {
    const gap = count > 1 ? 6 : 0;
    const cols = count === 1 ? 1 : count <= 4 ? 2 : Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    const cellW = Math.floor((this.width - gap * (cols - 1)) / cols);
    const cellH = Math.floor((this.height - gap * (rows - 1)) / rows);

    for (let i = 0; i < count; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = col * (cellW + gap);
      const y = row * (cellH + gap);
      drawCell(i, x, y, cellW, cellH);
    }
  }

  private drawVideoTile(
    ctx: CanvasRenderingContext2D,
    tile: TrackVideoTile,
    x: number,
    y: number,
    w: number,
    h: number,
    fit: 'cover' | 'contain'
  ): void {
    const video = tile.video;
    if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const scale = fit === 'cover' ? Math.max(w / vw, h / vh) : Math.min(w / vw, h / vh);
      const drawW = vw * scale;
      const drawH = vh * scale;
      const dx = x + (w - drawW) / 2;
      const dy = y + (h - drawH) / 2;

      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.fillStyle = '#0B1220';
      ctx.fillRect(x, y, w, h);
      ctx.drawImage(video, dx, dy, drawW, drawH);
      ctx.restore();
    } else {
      this.drawPlaceholderTile(ctx, tile.label, x, y, w, h);
    }

    this.drawLabelPill(ctx, tile.label, x + 14, y + h - 38);
  }

  private drawPlaceholderTile(
    ctx: CanvasRenderingContext2D,
    label: string,
    x: number,
    y: number,
    w: number,
    h: number
  ): void {
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(x, y, w, h);

    const cx = x + w / 2;
    const cy = y + h / 2 - 10;
    const radius = Math.min(w, h) * 0.14;

    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#F8FAFC';
    ctx.font = `600 ${Math.max(18, Math.round(radius * 0.72))}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(getInitials(label), cx, cy);

    this.drawLabelPill(ctx, label, x + 14, y + h - 38);
  }

  private drawLabelPill(
    ctx: CanvasRenderingContext2D,
    label: string,
    x: number,
    y: number
  ): void {
    if (!label) return;
    ctx.save();
    ctx.font = '600 15px system-ui, -apple-system, sans-serif';
    const textWidth = ctx.measureText(label).width;
    const padX = 12;
    const pillW = Math.min(340, textWidth + padX * 2);
    const pillH = 26;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fillRect(x, y, pillW, pillH);

    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + padX, y + pillH / 2, pillW - padX * 2);
    ctx.restore();
  }

  private cleanupVideoElement(video: HTMLVideoElement): void {
    try {
      video.pause();
      video.srcObject = null;
    } catch {}
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.drawTimer) {
      clearInterval(this.drawTimer);
      this.drawTimer = null;
    }

    for (const tile of this.videoTiles.values()) {
      this.cleanupVideoElement(tile.video);
    }
    this.videoTiles.clear();

    for (const attached of this.audioNodes.values()) {
      try {
        attached.source.disconnect();
      } catch {}
    }
    this.audioNodes.clear();

    if (this.audioContext) {
      try {
        void this.audioContext.close().catch(() => {});
      } catch {}
      this.audioContext = null;
      this.audioDestination = null;
    }

    if (this.outputStream) {
      // Stop synthetic canvas/audio-destination tracks without stopping underlying LiveKit camera/mic tracks
      if (!this.fallbackMode) {
        for (const track of this.outputStream.getTracks()) {
          try {
            track.stop();
          } catch {}
        }
      }
      this.outputStream = null;
    }

    this.canvas = null;
    this.ctx = null;
    this.sources = [];
  }
}
