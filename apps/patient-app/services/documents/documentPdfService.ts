import { Platform } from 'react-native';
import { ensureApiPrefix } from '@shared/safe';
import { getApiBaseUrl } from '../config/appConfig';
import type { AuthTokenProvider } from '../storage/blobStorageShared';

export type ClinicDocumentPdfKind =
  | 'prescriptions'
  | 'lab-requests'
  | 'medical-certificates'
  | 'lab-results'
  | 'referral-letters';

const FILENAME_PREFIXES: Record<ClinicDocumentPdfKind, string> = {
  prescriptions: 'Prescription',
  'lab-requests': 'LabRequest',
  'medical-certificates': 'MedicalCertificate',
  'lab-results': 'LabResult',
  'referral-letters': 'ReferralLetter',
};

export interface PreparedDocumentPreview {
  uri: string;
  mimeType: string;
  fileName: string;
  revoke?: () => void;
}

export interface NativeDownloadResult {
  uri: string;
  status: number;
  headers?: Record<string, string>;
}

export type NativeDocumentDownloader = (
  remoteUrl: string,
  localUri: string,
  options?: { headers?: Record<string, string> },
) => Promise<NativeDownloadResult>;

export type NativeDocumentDeleter = (uri: string) => Promise<void>;

export interface NativeDocumentDownloadOptions {
  nativeDownloader?: NativeDocumentDownloader;
  nativeDeleter?: NativeDocumentDeleter;
  cacheDirectory?: string | null;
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

async function resolveBearerToken(
  getToken?: AuthTokenProvider,
): Promise<{ token: string; usedSkipCache: boolean }> {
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
  return { token, usedSkipCache };
}

function readHeaderCaseInsensitive(
  headers: Record<string, string> | undefined,
  headerName: string,
): string | undefined {
  if (!headers) return undefined;
  const target = headerName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && typeof v === 'string' && v.trim()) {
      return v.trim();
    }
  }
  return undefined;
}

export async function fetchAuthenticatedDocumentBlob(
  url: string,
  getToken?: AuthTokenProvider,
): Promise<{ blob: Blob; contentType: string }> {
  const { token, usedSkipCache } = await resolveBearerToken(getToken);

  const doFetch = async (bearer: string) =>
    fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${bearer}`,
        Accept: 'application/pdf, image/*, application/octet-stream',
      },
    });

  let response = await doFetch(token);
  if (response.status === 401 && !usedSkipCache && getToken) {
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

async function deleteNativeCacheFile(
  uri: string,
  nativeDeleter?: NativeDocumentDeleter,
): Promise<void> {
  if (!uri) return;
  try {
    if (nativeDeleter) {
      await nativeDeleter(uri);
      return;
    }
    const FileSystemLegacy = await import('expo-file-system/legacy');
    await FileSystemLegacy.deleteAsync(uri, { idempotent: true });
  } catch {
    // Ignore cleanup errors for temp/partial files
  }
}

/**
 * Downloads an authenticated PDF/document directly to the native cache directory
 * using `expo-file-system/legacy.downloadAsync`, avoiding `Blob` / `ArrayBuffer`
 * conversions that throw on React Native Hermes ("Creating blobs from 'ArrayBuffer'...").
 */
export async function downloadAuthenticatedDocumentToNativeCache(
  url: string,
  fileName: string,
  getToken?: AuthTokenProvider,
  options?: NativeDocumentDownloadOptions,
): Promise<{ uri: string; contentType: string }> {
  const { token, usedSkipCache } = await resolveBearerToken(getToken);

  let downloader = options?.nativeDownloader;
  let baseDir = options?.cacheDirectory;

  if (!downloader || !baseDir) {
    const FileSystemLegacy = await import('expo-file-system/legacy');
    downloader ??= (remoteUrl, localUri, dlOpts) =>
      FileSystemLegacy.downloadAsync(remoteUrl, localUri, {
        headers: dlOpts?.headers,
      });
    baseDir ??= FileSystemLegacy.cacheDirectory ?? FileSystemLegacy.documentDirectory ?? '';
  }

  const safeName = fileName.replace(/[^\w.\-_]/g, '_') || 'document.pdf';
  const normalizedDir = baseDir.endsWith('/') ? baseDir : `${baseDir}/`;
  const targetUri = `${normalizedDir}doc_${Date.now()}_${safeName}`;

  const doNativeDownload = async (bearer: string) =>
    downloader!(url, targetUri, {
      headers: {
        Authorization: `Bearer ${bearer}`,
        Accept: 'application/pdf, image/*, application/octet-stream',
      },
    });

  let result = await doNativeDownload(token);
  if (result.status === 401 && !usedSkipCache && getToken) {
    await deleteNativeCacheFile(result.uri || targetUri, options?.nativeDeleter);
    const freshToken = await getToken({ skipCache: true });
    if (!freshToken || !freshToken.trim()) {
      throw new Error('Your session has expired. Please sign in again to open this document.');
    }
    result = await doNativeDownload(freshToken);
  }

  const finalUri = result.uri || targetUri;
  if (result.status === 401) {
    await deleteNativeCacheFile(finalUri, options?.nativeDeleter);
    throw new Error('Unable to authorize document request (HTTP 401). Please sign in again.');
  }
  if (result.status < 200 || result.status >= 300) {
    await deleteNativeCacheFile(finalUri, options?.nativeDeleter);
    throw new Error(`Unable to load document (HTTP ${result.status}).`);
  }

  const contentType =
    readHeaderCaseInsensitive(result.headers, 'content-type') || 'application/pdf';
  return { uri: finalUri, contentType };
}

export async function prepareAuthenticatedDocumentPreview(params: {
  url: string;
  fileName: string;
  getToken?: AuthTokenProvider;
}): Promise<PreparedDocumentPreview> {
  if (
    Platform.OS === 'web' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    const { blob, contentType } = await fetchAuthenticatedDocumentBlob(params.url, params.getToken);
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

  const { uri, contentType } = await downloadAuthenticatedDocumentToNativeCache(
    params.url,
    params.fileName,
    params.getToken,
  );
  return {
    uri,
    mimeType: contentType,
    fileName: params.fileName,
    revoke: () => {
      void deleteNativeCacheFile(uri);
    },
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

  if (
    Platform.OS === 'web' &&
    typeof document !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    const { blob } = await fetchAuthenticatedDocumentBlob(downloadUrl, params.getToken);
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

  const { uri, contentType } = await downloadAuthenticatedDocumentToNativeCache(
    downloadUrl,
    params.fileName,
    params.getToken,
  );
  const Sharing = await import('expo-sharing');
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, {
      mimeType: contentType,
      dialogTitle: params.fileName,
      UTI: contentType.toLowerCase().includes('pdf') ? 'com.adobe.pdf' : undefined,
    });
  }
}
