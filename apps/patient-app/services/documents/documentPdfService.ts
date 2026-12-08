import { Platform } from 'react-native';
import { ensureApiPrefix } from '@shared/safe';
import { getApiBaseUrl } from '../config/appConfig';
import type { AuthTokenProvider } from '../storage/blobStorageShared';

export type ClinicDocumentPdfKind =
  | 'prescriptions'
  | 'lab-requests'
  | 'medical-certificates'
  | 'lab-results';

const FILENAME_PREFIXES: Record<ClinicDocumentPdfKind, string> = {
  prescriptions: 'Prescription',
  'lab-requests': 'LabRequest',
  'medical-certificates': 'MedicalCertificate',
  'lab-results': 'LabResult',
};

export interface PreparedDocumentPreview {
  uri: string;
  mimeType: string;
  fileName: string;
  revoke?: () => void;
}

export function buildClinicDocumentPdfUrl(
  patientId: string,
  kind: ClinicDocumentPdfKind,
  documentId: string,
): string {
  const base = ensureApiPrefix(getApiBaseUrl());
  return `${base}/patients/${encodeURIComponent(patientId)}/documents/${kind}/${encodeURIComponent(documentId)}/pdf`;
}

export function resolveAuthenticatedDocumentUrl(urlOrPath: string): string {
  const trimmed = urlOrPath.trim();
  if (!trimmed) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;

  const base = ensureApiPrefix(getApiBaseUrl());
  if (!base) return trimmed;

  if (trimmed.startsWith('/api/v1/')) {
    return `${base}${trimmed.slice('/api/v1'.length)}`;
  }
  if (trimmed.startsWith('/')) {
    return `${base}${trimmed}`;
  }
  return `${base}/${trimmed}`;
}

export function buildClinicDocumentFilename(
  kind: ClinicDocumentPdfKind,
  identifier?: string | null,
  extension = 'pdf',
): string {
  const prefix = FILENAME_PREFIXES[kind];
  const safeToken = (identifier ?? 'Document')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'Document';
  const ext = extension.replace(/^\./, '').trim() || 'pdf';
  return `${prefix}-${safeToken}.${ext}`;
}

export async function fetchAuthenticatedDocumentBlob(
  url: string,
  getToken?: AuthTokenProvider,
): Promise<{ blob: Blob; contentType: string }> {
  if (!getToken) {
    throw new Error('Please sign in to access this document.');
  }

  let usedSkipCache = false;
  let token = await getToken();
  if (!token || !token.trim()) {
    usedSkipCache = true;
    token = await getToken({ skipCache: true });
    if (!token || !token.trim()) {
      throw new Error('Your session has expired. Please sign in again to open this document.');
    }
  }

  const doFetch = async (bearer: string) =>
    fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${bearer}`,
        Accept: 'application/pdf, image/*, application/octet-stream',
      },
    });

  let response = await doFetch(token);
  if (response.status === 401 && !usedSkipCache) {
    const freshToken = await getToken({ skipCache: true });
    if (!freshToken || !freshToken.trim()) {
      throw new Error('Your session has expired. Please sign in again to open this document.');
    }
    response = await doFetch(freshToken);
  }

  if (response.status === 401) {
    throw new Error('Unable to authorize document request (HTTP 401). Please sign in again.');
  }
  if (!response.ok) {
    throw new Error(`Unable to load document (HTTP ${response.status}).`);
  }

  const blob = await response.blob();
  const contentType = response.headers.get('content-type') || blob.type || 'application/pdf';
  return { blob, contentType };
}

async function writeBlobToNativeCache(
  blob: Blob,
  fileName: string,
): Promise<string> {
  const { File, Paths } = await import('expo-file-system');
  const safeName = fileName.replace(/[^\w.\-_]/g, '_');
  const targetFile = new File(Paths.cache, `doc_${Date.now()}_${safeName}`);
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (typeof targetFile.create === 'function') {
    targetFile.create({ overwrite: true });
  }
  targetFile.write(bytes);
  return targetFile.uri;
}

export async function prepareAuthenticatedDocumentPreview(params: {
  url: string;
  fileName: string;
  getToken?: AuthTokenProvider;
}): Promise<PreparedDocumentPreview> {
  const { blob, contentType } = await fetchAuthenticatedDocumentBlob(params.url, params.getToken);

  if (
    Platform.OS === 'web' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    const objectUrl = URL.createObjectURL(blob);
    return {
      uri: objectUrl,
      mimeType: contentType,
      fileName: params.fileName,
      revoke: () => {
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(objectUrl);
        }
      },
    };
  }

  const localUri = await writeBlobToNativeCache(blob, params.fileName);
  return {
    uri: localUri,
    mimeType: contentType,
    fileName: params.fileName,
  };
}

export async function downloadAuthenticatedDocument(params: {
  url: string;
  fileName: string;
  getToken?: AuthTokenProvider;
}): Promise<void> {
  const separator = params.url.includes('?') ? '&' : '?';
  const downloadUrl = params.url.includes('download=')
    ? params.url
    : `${params.url}${separator}download=true`;
  const { blob, contentType } = await fetchAuthenticatedDocumentBlob(downloadUrl, params.getToken);

  if (
    Platform.OS === 'web' &&
    typeof document !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = params.fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      document.body.removeChild(link);
      if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(objectUrl);
      }
    }, 1000);
    return;
  }

  const localUri = await writeBlobToNativeCache(blob, params.fileName);
  const Sharing = await import('expo-sharing');
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(localUri, {
      mimeType: contentType,
      dialogTitle: params.fileName,
    });
  }
}
