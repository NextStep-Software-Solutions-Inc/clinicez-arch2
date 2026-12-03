export const AVATAR_MAX_RAW_BYTES = 5 * 1024 * 1024;
export const AVATAR_TARGET_MAX_BYTES = 150 * 1024;
export const AVATAR_OUTPUT_SIZE = 512;
export const AVATAR_FALLBACK_SIZE = 384;
export const ACCEPTED_AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const ACCEPTED_AVATAR_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const QUALITY_STEPS = [0.86, 0.78, 0.7, 0.6] as const;
const FALLBACK_QUALITY = 0.72;

export interface CompressedAvatarResult {
  blob: Blob;
  dataUri: string;
  fileName: string;
  mimeType: string;
  byteLength: number;
  width: number;
  height: number;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${Number(mb.toFixed(1))} MB`;
}

export function validateAvatarFile(file: {
  name?: string;
  size?: number;
  type?: string;
}): { valid: boolean; error?: string } {
  const mime = (file.type ?? '').trim().toLowerCase();
  const ext = (file.name ?? '').trim().toLowerCase().split('.').pop() ?? '';

  const hasValidMime =
    mime.length > 0 &&
    (ACCEPTED_AVATAR_MIME_TYPES as readonly string[]).includes(mime);
  const hasValidExtension =
    mime.length === 0 && ext.length > 0 && ACCEPTED_AVATAR_EXTENSIONS.has(ext);

  if (!hasValidMime && !hasValidExtension) {
    return {
      valid: false,
      error: 'Please choose a JPEG, PNG, or WebP image.',
    };
  }

  if (typeof file.size === 'number') {
    if (file.size <= 0) {
      return {
        valid: false,
        error: 'The selected image file is empty.',
      };
    }
    if (file.size > AVATAR_MAX_RAW_BYTES) {
      return {
        valid: false,
        error: `Image is too large (${formatByteSize(file.size)}). Please choose a photo under ${formatByteSize(AVATAR_MAX_RAW_BYTES)}.`,
      };
    }
  }

  return { valid: true };
}

function dataUriToBlob(dataUri: string, fallbackMimeType: string): Blob {
  const commaIdx = dataUri.indexOf(',');
  if (commaIdx === -1) {
    return new Blob([], { type: fallbackMimeType });
  }
  const header = dataUri.slice(0, commaIdx);
  const payload = dataUri.slice(commaIdx + 1);
  const mimeMatch = /^data:([^;,]+)/i.exec(header);
  const mimeType = mimeMatch?.[1] || fallbackMimeType;
  const isBase64 = /;base64/i.test(header);

  if (isBase64) {
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(payload, 'base64');
      return new Blob([buf], { type: mimeType });
    }
    if (typeof atob === 'function') {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes], { type: mimeType });
    }
  }

  return new Blob([decodeURIComponent(payload)], { type: mimeType });
}

async function blobToDataUri(blob: Blob, fallbackMimeType: string): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    const result = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    if (result) return result;
  }

  if (typeof blob.arrayBuffer === 'function') {
    const ab = await blob.arrayBuffer();
    const bytes = new Uint8Array(ab);
    const mime = blob.type || fallbackMimeType;
    if (typeof Buffer !== 'undefined') {
      return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
    }
    if (typeof btoa === 'function') {
      let binary = '';
      for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      return `data:${mime};base64,${btoa(binary)}`;
    }
  }

  return '';
}

function loadHtmlImage(imageUri: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const ImageCtor =
      typeof window !== 'undefined' && typeof (window as any).Image === 'function'
        ? (window as any).Image
        : typeof Image === 'function'
        ? Image
        : null;

    const img: HTMLImageElement = ImageCtor
      ? new ImageCtor()
      : document.createElement('img');

    if (/^https?:\/\//i.test(imageUri)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for avatar cropping.'));
    img.src = imageUri;
  });
}

function renderCroppedCanvas(
  img: HTMLImageElement,
  cropLayout: {
    imgLeft: number;
    imgTop: number;
    displayedWidth: number;
    displayedHeight: number;
  },
  viewportSize: number,
  dimension: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = dimension;
  canvas.height = dimension;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to acquire 2D canvas context for avatar compression.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // Solid white backdrop prevents black artifacts when transparent PNGs encode as JPEG
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, dimension, dimension);

  const safeViewport = viewportSize > 0 ? viewportSize : 260;
  const canvasScale = dimension / safeViewport;
  ctx.drawImage(
    img,
    cropLayout.imgLeft * canvasScale,
    cropLayout.imgTop * canvasScale,
    cropLayout.displayedWidth * canvasScale,
    cropLayout.displayedHeight * canvasScale,
  );

  return canvas;
}

function detectWebpEncodingSupport(canvas: HTMLCanvasElement): boolean {
  try {
    return (
      typeof canvas.toDataURL === 'function' &&
      canvas.toDataURL('image/webp', 0.86).startsWith('data:image/webp')
    );
  } catch {
    return false;
  }
}

async function encodeCanvas(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<{ blob: Blob; dataUri: string }> {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((result) => resolve(result), mimeType, quality);
      } catch {
        resolve(null);
      }
    });
    if (blob && blob.size > 0) {
      const dataUri = await blobToDataUri(blob, mimeType);
      return {
        blob,
        dataUri: dataUri || (typeof canvas.toDataURL === 'function' ? canvas.toDataURL(mimeType, quality) : ''),
      };
    }
  }

  if (typeof canvas.toDataURL === 'function') {
    const dataUri = canvas.toDataURL(mimeType, quality);
    const blob = dataUriToBlob(dataUri, mimeType);
    return { blob, dataUri };
  }

  throw new Error('Canvas export is not supported in this browser environment.');
}

export async function exportCompressedCircularCrop(params: {
  imageUri: string;
  cropLayout: {
    imgLeft: number;
    imgTop: number;
    displayedWidth: number;
    displayedHeight: number;
  };
  viewportSize: number;
  targetMaxBytes?: number;
  outputSize?: number;
}): Promise<CompressedAvatarResult> {
  const {
    imageUri,
    cropLayout,
    viewportSize,
    targetMaxBytes = AVATAR_TARGET_MAX_BYTES,
    outputSize = AVATAR_OUTPUT_SIZE,
  } = params;

  if (typeof document === 'undefined') {
    if (imageUri.startsWith('data:')) {
      const blob = dataUriToBlob(imageUri, 'image/jpeg');
      const mimeType = blob.type || 'image/jpeg';
      const ext = mimeType === 'image/webp' ? 'webp' : mimeType === 'image/png' ? 'png' : 'jpg';
      return {
        blob,
        dataUri: imageUri,
        fileName: `avatar.${ext}`,
        mimeType,
        byteLength: blob.size,
        width: outputSize,
        height: outputSize,
      };
    }
    if (typeof fetch === 'function') {
      const response = await fetch(imageUri);
      const blob = await response.blob();
      const mimeType = blob.type || 'image/jpeg';
      const ext = mimeType === 'image/webp' ? 'webp' : mimeType === 'image/png' ? 'png' : 'jpg';
      const dataUri = (await blobToDataUri(blob, mimeType)) || imageUri;
      return {
        blob,
        dataUri,
        fileName: `avatar.${ext}`,
        mimeType,
        byteLength: blob.size,
        width: outputSize,
        height: outputSize,
      };
    }
    throw new Error('Image compression requires a browser DOM or fetch runtime.');
  }

  const img = await loadHtmlImage(imageUri);
  const primaryCanvas = renderCroppedCanvas(img, cropLayout, viewportSize, outputSize);

  const supportsWebp = detectWebpEncodingSupport(primaryCanvas);
  const mimeType = supportsWebp ? 'image/webp' : 'image/jpeg';
  const ext = supportsWebp ? 'webp' : 'jpg';
  const fileName = `avatar.${ext}`;

  let lastEncoded: { blob: Blob; dataUri: string } | null = null;
  for (const quality of QUALITY_STEPS) {
    const encoded = await encodeCanvas(primaryCanvas, mimeType, quality);
    lastEncoded = encoded;
    if (encoded.blob.size <= targetMaxBytes) {
      return {
        blob: encoded.blob,
        dataUri: encoded.dataUri,
        fileName,
        mimeType,
        byteLength: encoded.blob.size,
        width: outputSize,
        height: outputSize,
      };
    }
  }

  const fallbackDimension = Math.min(AVATAR_FALLBACK_SIZE, outputSize);
  const fallbackCanvas = renderCroppedCanvas(img, cropLayout, viewportSize, fallbackDimension);
  const fallbackEncoded = await encodeCanvas(fallbackCanvas, mimeType, FALLBACK_QUALITY);

  const chosen =
    lastEncoded && lastEncoded.blob.size < fallbackEncoded.blob.size
      ? { ...lastEncoded, width: outputSize, height: outputSize }
      : { ...fallbackEncoded, width: fallbackDimension, height: fallbackDimension };

  return {
    blob: chosen.blob,
    dataUri: chosen.dataUri,
    fileName,
    mimeType,
    byteLength: chosen.blob.size,
    width: chosen.width,
    height: chosen.height,
  };
}
