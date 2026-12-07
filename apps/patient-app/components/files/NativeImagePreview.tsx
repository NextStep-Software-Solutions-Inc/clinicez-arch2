import type React from 'react';

export interface NativeImagePreviewProps {
  uri: string;
}

/**
 * Web / default stub for native zoomable image rendering inside modals.
 * On iOS and Android, Metro resolves `NativeImagePreview.native.tsx`.
 */
export function renderNativeImagePreview(_props: NativeImagePreviewProps): React.ReactNode {
  return null;
}

export const supportsNativeZoomableImage = false;
