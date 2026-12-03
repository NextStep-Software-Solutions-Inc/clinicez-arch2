import { Platform } from 'react-native';
import { theme } from '../../../constants/theme';
import type { SignatureMode } from '../../../services/clinicService';
import type { IconName } from '../../ui';

export const PAD_WIDTH = 380;
export const PAD_HEIGHT = 140;

export interface ValidateSignatureAssetResult {
  valid: boolean;
  error: string | null;
}

export interface Point {
  x: number;
  y: number;
}

export interface SignatureModeOption {
  value: SignatureMode;
  label: string;
  description: string;
  icon: IconName;
}

export const SIGNATURE_MODE_OPTIONS: ReadonlyArray<SignatureModeOption> = [
  {
    value: 'ESignatureSpecimen',
    label: 'E-Signature',
    description: 'Signature image over your printed credentials with digital lock badge',
    icon: 'edit',
  },
  {
    value: 'DigitalSealOnly',
    label: 'Digital Seal',
    description: 'Printed medical credentials with digital verification seal',
    icon: 'shield',
  },
  {
    value: 'WetSignature',
    label: 'Wet Signature',
    description: 'Blank signature line for signing printed documents by hand',
    icon: 'file',
  },
];

export function validateSignatureAsset(asset: {
  name?: string;
  mimeType?: string;
  size?: number;
}): ValidateSignatureAssetResult {
  const isPng =
    asset.mimeType === 'image/png' ||
    Boolean(asset.name && asset.name.toLowerCase().endsWith('.png'));

  if (!isPng) {
    return {
      valid: false,
      error: 'Only transparent PNG signature specimens are supported.',
    };
  }

  // Max 500KB (500,000 bytes)
  if (asset.size && asset.size > 500000) {
    return {
      valid: false,
      error: 'Signature specimen image must not exceed 500KB.',
    };
  }

  return { valid: true, error: null };
}

export async function pickSignatureSpecimen(): Promise<{ dataUri?: string; error?: string } | null> {
  try {
    const DocumentPicker = await import('expo-document-picker');
    const result = await DocumentPicker.getDocumentAsync({
      type: ['image/png'],
      copyToCacheDirectory: true,
      multiple: false,
    });

    if (result.canceled || !result.assets || result.assets.length === 0) {
      return null;
    }

    const asset = result.assets[0];
    const validation = validateSignatureAsset({
      name: asset.name,
      mimeType: asset.mimeType,
      size: asset.size,
    });

    if (!validation.valid) {
      return { error: validation.error || 'Invalid signature file.' };
    }

    if ((asset as any).file && typeof FileReader !== 'undefined') {
      const dataUri = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error('Could not read the selected signature image.'));
        reader.readAsDataURL((asset as any).file);
      });
      return { dataUri };
    }

    if (Platform.OS === 'web' && asset.uri) {
      if (asset.uri.startsWith('data:')) {
        return { dataUri: asset.uri };
      }
      try {
        const response = await fetch(asset.uri);
        const blob = await response.blob();
        const dataUri = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () => reject(new Error('Could not prepare the selected signature image.'));
          reader.readAsDataURL(blob);
        });
        return { dataUri };
      } catch {
        return { dataUri: asset.uri };
      }
    }

    try {
      const FileSystem = await import('expo-file-system');
      if (FileSystem && FileSystem.readAsStringAsync) {
        const base64 = await FileSystem.readAsStringAsync(asset.uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        return { dataUri: `data:image/png;base64,${base64}` };
      }
    } catch {
      // Fallback
    }

    return { dataUri: asset.uri };
  } catch (err: any) {
    return { error: err?.message || 'Could not select signature file.' };
  }
}

export function strokesToPngDataUri(
  strokes: Point[][],
  width = PAD_WIDTH,
  height = PAD_HEIGHT,
  strokeColor = theme.colors.text,
): string {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const stroke of strokes) {
        if (stroke.length === 0) continue;
        ctx.beginPath();
        ctx.moveTo(stroke[0].x, stroke[0].y);
        for (let i = 1; i < stroke.length; i++) {
          ctx.lineTo(stroke[i].x, stroke[i].y);
        }
        ctx.stroke();
      }

      return canvas.toDataURL('image/png');
    }
  }

  return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErmCC';
}

export function strokeToSvgPath(points: Point[]): string {
  if (!points || points.length === 0) return '';
  return points
    .map((p, index) => `${index === 0 ? 'M' : 'L'} ${Math.round(p.x)} ${Math.round(p.y)}`)
    .join(' ');
}
