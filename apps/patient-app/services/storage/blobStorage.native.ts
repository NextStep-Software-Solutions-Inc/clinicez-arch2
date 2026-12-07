import { Directory, File, Paths } from 'expo-file-system';
import * as FileSystemLegacy from 'expo-file-system/legacy';
import { BlobFetchError, type IBlobStorage } from './blobStorageShared';

const BASE_BLOB_DIR = 'ClinicEZ-blobs';

function parseBlobKey(blobKey: string): { patientId: string; subfolder: string; fileName: string } {
  const parts = blobKey.split('/');
  if (parts.length >= 3) {
    return {
      patientId: parts[0],
      subfolder: parts[1],
      fileName: parts.slice(2).join('/'),
    };
  }
  if (parts.length === 2) {
    return {
      patientId: parts[0],
      subfolder: 'records',
      fileName: parts[1],
    };
  }
  return {
    patientId: 'default',
    subfolder: 'records',
    fileName: blobKey,
  };
}

function getPatientDir(patientId: string, subfolder = 'records'): Directory {
  const dir = new Directory(Paths.document, BASE_BLOB_DIR, patientId, subfolder);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

export const nativeBlobStorage: IBlobStorage = {
  async saveBlob(blobKey: string, data: ArrayBuffer | Uint8Array | Blob, _mimeType: string): Promise<string> {
    const { patientId, subfolder, fileName } = parseBlobKey(blobKey);
    const dir = getPatientDir(patientId, subfolder);
    const file = new File(dir, fileName);
    let bytes: Uint8Array;
    if (data instanceof Uint8Array) {
      bytes = data;
    } else if (data instanceof ArrayBuffer) {
      bytes = new Uint8Array(data);
    } else if (typeof (data as any).arrayBuffer === 'function') {
      bytes = new Uint8Array(await (data as Blob).arrayBuffer());
    } else {
      bytes = new Uint8Array();
    }
    file.write(bytes);
    return file.uri;
  },

  async saveBlobFromUri(blobKey: string, sourceUri: string): Promise<string> {
    const { patientId, subfolder, fileName } = parseBlobKey(blobKey);
    const dir = getPatientDir(patientId, subfolder);
    const destFile = new File(dir, fileName);

    // If already at permanent destination, return existing URI
    if (sourceUri === destFile.uri) {
      return destFile.uri;
    }

    // 1. Attempt modern File.copy if source exists as File
    try {
      const sourceFile = new File(sourceUri);
      if (sourceFile.exists && typeof (sourceFile as any).copy === 'function') {
        await (sourceFile as any).copy(destFile);
        return destFile.uri;
      }
    } catch {
      // Fall back to FileSystemLegacy
    }

    // 2. Reliable cross-platform copy via expo-file-system/legacy
    await FileSystemLegacy.copyAsync({
      from: sourceUri,
      to: destFile.uri,
    });

    return destFile.uri;
  },

  async downloadAndSaveBlob(blobKey: string, remoteUrl: string, token: string | null): Promise<string> {
    const { patientId, subfolder, fileName } = parseBlobKey(blobKey);
    const dir = getPatientDir(patientId, subfolder);
    const file = new File(dir, fileName);

    const result = await FileSystemLegacy.downloadAsync(remoteUrl, file.uri, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });

    if (result.status < 200 || result.status >= 300) {
      try {
        if (file.exists) {
          file.delete();
        }
      } catch {
        // Ignore cleanup errors for failed partial/error downloads
      }
      throw new BlobFetchError(`Failed to download blob: HTTP ${result.status}`, result.status);
    }
    return file.uri;
  },

  async getBlobUri(blobKey: string): Promise<string | null> {
    const { patientId, subfolder, fileName } = parseBlobKey(blobKey);
    const dir = getPatientDir(patientId, subfolder);
    const file = new File(dir, fileName);
    return file.exists ? file.uri : null;
  },

  revokeBlobUri(_uri: string): void {
    // Native file:// URIs do not require revocation
  },

  async getBlobBytes(blobKey: string): Promise<Uint8Array | null> {
    const { patientId, subfolder, fileName } = parseBlobKey(blobKey);
    const dir = getPatientDir(patientId, subfolder);
    const file = new File(dir, fileName);
    return file.exists ? await file.bytes() : null;
  },

  async hasBlob(blobKey: string): Promise<boolean> {
    const { patientId, subfolder, fileName } = parseBlobKey(blobKey);
    const dir = getPatientDir(patientId, subfolder);
    const file = new File(dir, fileName);
    return file.exists;
  },

  async deleteBlob(blobKey: string): Promise<void> {
    const { patientId, subfolder, fileName } = parseBlobKey(blobKey);
    const dir = getPatientDir(patientId, subfolder);
    const file = new File(dir, fileName);
    if (file.exists) {
      file.delete();
    }
  },

  async clearCache(patientId?: string): Promise<void> {
    if (patientId) {
      const patientRoot = new Directory(Paths.document, BASE_BLOB_DIR, patientId);
      if (patientRoot.exists) {
        patientRoot.delete();
      }
    } else {
      const root = new Directory(Paths.document, BASE_BLOB_DIR);
      if (root.exists) {
        root.delete();
      }
    }
  },
};
