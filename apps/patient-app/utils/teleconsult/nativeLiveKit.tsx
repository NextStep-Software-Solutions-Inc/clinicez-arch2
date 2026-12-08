import type React from 'react';

export interface NativeTeleconsultPermissionResult {
  camera: boolean;
  microphone: boolean;
  canAskAgain: boolean;
}

export interface NativeVideoTrackViewProps {
  track: unknown;
  mirror?: boolean;
  objectFit?: 'cover' | 'contain';
  zOrder?: number;
}

export interface NativeWaitingRoomCameraViewProps {
  facing?: 'front' | 'back';
  mirror?: boolean;
  fitMode?: 'cover' | 'contain';
}

export interface NativeMicMeterSample {
  level: number;
  bands: readonly [number, number, number, number];
}

export function registerNativeWebRtcGlobals(): boolean {
  return false;
}

export function startNativeMicMeter(
  _onSample: (sample: NativeMicMeterSample) => void,
): () => void {
  return () => {};
}

export async function checkNativeTeleconsultPermissions(): Promise<NativeTeleconsultPermissionResult> {
  return { camera: true, microphone: true, canAskAgain: true };
}

export async function requestNativeTeleconsultPermissions(): Promise<NativeTeleconsultPermissionResult> {
  return { camera: true, microphone: true, canAskAgain: true };
}

export async function startNativeAudioSession(): Promise<void> {
  // No-op on web/test runtime
}

export async function stopNativeAudioSession(): Promise<void> {
  // No-op on web/test runtime
}

export const NativeVideoTrackView: React.FC<NativeVideoTrackViewProps> = () => null;

export function stopNativeWaitingRoomCameraPreview(): void {
  // No-op on web/test runtime
}

export const NativeWaitingRoomCameraView: React.FC<NativeWaitingRoomCameraViewProps> = () => null;
