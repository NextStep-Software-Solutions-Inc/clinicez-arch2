import { CommsAttachmentDto } from '../types';
import { AttachmentValidationError } from '../errors';

export interface AttachmentValidationResult {
  isValid: boolean;
  mimeType: string | null;
  errorMessage?: string;
}

export type AttachmentUploadCategory = 'image' | 'document' | 'audio';

export const SUPPORTED_IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const SUPPORTED_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'] as const;
export const SUPPORTED_IMAGE_ACCEPT = '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp';

export const SUPPORTED_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
  'text/plain'
] as const;
export const SUPPORTED_DOCUMENT_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.doc',
  '.xlsx',
  '.xls',
  '.csv',
  '.txt'
] as const;
export const SUPPORTED_DOCUMENT_ACCEPT =
  '.pdf,.docx,.doc,.xlsx,.xls,.csv,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,text/plain';

export const SUPPORTED_AUDIO_MIME_TYPES = [
  'audio/webm',
  'audio/ogg',
  'audio/wav',
  'audio/mp4',
  'audio/mpeg'
] as const;

export const MAX_ATTACHMENTS_PER_MESSAGE = 5;

export class AttachmentHelper {
  public static readonly MAX_ATTACHMENTS_PER_MESSAGE = MAX_ATTACHMENTS_PER_MESSAGE;
  public static readonly MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB absolute hard cap
  public static readonly MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB max for clinical images
  public static readonly MAX_AUDIO_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB max for voice messages
  public static readonly MAX_DOCUMENT_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB max for PDF documents

  public static getMaxSizeBytesForCategory(
    category?: AttachmentUploadCategory,
    mimeType?: string | null
  ): number {
    if (category === 'image') return this.MAX_IMAGE_SIZE_BYTES;
    if (category === 'audio') return this.MAX_AUDIO_SIZE_BYTES;
    if (category === 'document') return this.MAX_DOCUMENT_SIZE_BYTES;
    const lower = (mimeType || '').toLowerCase();
    if (lower.startsWith('image/')) return this.MAX_IMAGE_SIZE_BYTES;
    if (lower.startsWith('audio/')) return this.MAX_AUDIO_SIZE_BYTES;
    return this.MAX_DOCUMENT_SIZE_BYTES;
  }
  private static readonly DANGEROUS_EXTENSIONS = new Set([
    '.exe', '.bat', '.cmd', '.vbs', '.ps1', '.sh', '.msi', '.scr',
    '.jar', '.js', '.com', '.hta', '.vbe', '.wsf'
  ]);

  /**
   * Pre-flight magic bytes inspection of the first 32 bytes of a file.
   */
  public static readonly verifyFile = AttachmentHelper.validateHeaderBytes;

  public static async validateHeaderBytes(
    file: Blob | ArrayBuffer | Uint8Array,
    fileName: string
  ): Promise<AttachmentValidationResult> {
    const ext = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.')).toLowerCase() : '';
    if (AttachmentHelper.DANGEROUS_EXTENSIONS.has(ext)) {
      return {
        isValid: false,
        mimeType: null,
        errorMessage: `Dangerous executable extension '${ext}' blocked.`
      };
    }

    let bytes: Uint8Array;
    if (file instanceof Uint8Array) {
      bytes = file.subarray(0, 32);
    } else if (file instanceof ArrayBuffer) {
      bytes = new Uint8Array(file.slice(0, 32));
    } else {
      // Blob
      const slice = file.slice(0, 32);
      const buffer = await slice.arrayBuffer();
      bytes = new Uint8Array(buffer);
    }

    if (bytes.length < 4) {
      return {
        isValid: false,
        mimeType: null,
        errorMessage: 'File is too small to inspect header magic bytes.'
      };
    }

    // PDF check: %PDF- (0x25 0x50 0x44 0x46 0x2D)
    if (
      bytes.length >= 5 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2D
    ) {
      return { isValid: true, mimeType: 'application/pdf' };
    }

    // OOXML ZIP container check: PK\x03\x04 or PK\x05\x06 (.docx, .xlsx)
    if (
      (ext === '.docx' || ext === '.xlsx') &&
      bytes.length >= 4 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4B &&
      ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
    ) {
      return {
        isValid: true,
        mimeType:
          ext === '.docx'
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      };
    }

    // Legacy Office OLE2 Compound Document check: D0 CF 11 E0 A1 B1 1A E1 (.doc, .xls)
    if (
      (ext === '.doc' || ext === '.xls') &&
      bytes.length >= 8 &&
      bytes[0] === 0xD0 &&
      bytes[1] === 0xCF &&
      bytes[2] === 0x11 &&
      bytes[3] === 0xE0 &&
      bytes[4] === 0xA1 &&
      bytes[5] === 0xB1 &&
      bytes[6] === 0x1A &&
      bytes[7] === 0xE1
    ) {
      return {
        isValid: true,
        mimeType: ext === '.doc' ? 'application/msword' : 'application/vnd.ms-excel'
      };
    }

    // Plain text / CSV safe text check (blocks binary MZ/ELF/ZIP executables & null bytes)
    if (ext === '.txt' || ext === '.csv') {
      const isBinaryExec =
        (bytes.length >= 2 && bytes[0] === 0x4D && bytes[1] === 0x5A) ||
        (bytes.length >= 4 && bytes[0] === 0x7F && bytes[1] === 0x45 && bytes[2] === 0x4C && bytes[3] === 0x46) ||
        (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4B && bytes[2] === 0x03 && bytes[3] === 0x04);
      let hasNullByte = false;
      for (let i = 0; i < bytes.length; i += 1) {
        if (bytes[i] === 0x00) {
          hasNullByte = true;
          break;
        }
      }
      if (!isBinaryExec && !hasNullByte) {
        return { isValid: true, mimeType: ext === '.csv' ? 'text/csv' : 'text/plain' };
      }
    }

    // JPEG check: 0xFF 0xD8 0xFF
    if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
      return { isValid: true, mimeType: 'image/jpeg' };
    }

    // PNG check: 0x89 0x50 0x4E 0x47 0x0D 0x0A 0x1A 0x0A
    if (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4E &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0D &&
      bytes[5] === 0x0A &&
      bytes[6] === 0x1A &&
      bytes[7] === 0x0A
    ) {
      return { isValid: true, mimeType: 'image/png' };
    }

    // WebP check: RIFF....WEBP (0x52 0x49 0x46 0x46 and offset 8..11 is 0x57 0x45 0x42 0x50)
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return { isValid: true, mimeType: 'image/webp' };
    }

    // WAV audio check: RIFF....WAVE (0x52 0x49 0x46 0x46 and offset 8..11 is 0x57 0x41 0x56 0x45)
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x41 &&
      bytes[10] === 0x56 &&
      bytes[11] === 0x45
    ) {
      return { isValid: true, mimeType: 'audio/wav' };
    }

    // WebM / EBML audio check: 0x1A 0x45 0xDF 0xA3
    if (
      bytes.length >= 4 &&
      bytes[0] === 0x1A &&
      bytes[1] === 0x45 &&
      bytes[2] === 0xDF &&
      bytes[3] === 0xA3
    ) {
      return { isValid: true, mimeType: 'audio/webm' };
    }

    // Ogg / Opus audio check: OggS (0x4F 0x67 0x67 0x53)
    if (
      bytes.length >= 4 &&
      bytes[0] === 0x4F &&
      bytes[1] === 0x67 &&
      bytes[2] === 0x67 &&
      bytes[3] === 0x53
    ) {
      return { isValid: true, mimeType: 'audio/ogg' };
    }

    // MP3 audio check: ID3 (0x49 0x44 0x33) or MPEG frame sync (0xFF 0xFB / 0xF3 / 0xF2)
    if (
      (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
      (bytes.length >= 2 &&
        bytes[0] === 0xFF &&
        (bytes[1] === 0xFB || bytes[1] === 0xF3 || bytes[1] === 0xF2))
    ) {
      return { isValid: true, mimeType: 'audio/mpeg' };
    }

    // ISO BMFF ftyp check (offset 4..7 is 'ftyp'): M4A audio vs HEIC image
    if (
      bytes.length >= 12 &&
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    ) {
      if (ext === '.m4a' || ext === '.mp4') {
        return { isValid: true, mimeType: 'audio/mp4' };
      }
      return { isValid: true, mimeType: 'image/heic' };
    }

    return {
      isValid: false,
      mimeType: null,
      errorMessage: 'Unrecognized magic bytes. Allowed formats: PDF, JPEG, PNG, WebP, HEIC, WebM, OGG, WAV, M4A, MP3.'
    };
  }

  public static validateCategoryMatch(
    mimeType: string,
    category?: AttachmentUploadCategory
  ): AttachmentValidationResult {
    if (!category) return { isValid: true, mimeType };
    const normalized = mimeType.toLowerCase();
    if (category === 'image') {
      if ((SUPPORTED_IMAGE_MIME_TYPES as readonly string[]).includes(normalized)) {
        return { isValid: true, mimeType: normalized };
      }
      return {
        isValid: false,
        mimeType: null,
        errorMessage: 'Please select a supported image (PNG, JPG, JPEG, or WebP).'
      };
    }
    if (category === 'document') {
      if ((SUPPORTED_DOCUMENT_MIME_TYPES as readonly string[]).includes(normalized)) {
        return { isValid: true, mimeType: normalized };
      }
      return {
        isValid: false,
        mimeType: null,
        errorMessage: 'Please select a supported document (PDF, DOCX, DOC, XLSX, XLS, CSV, or TXT).'
      };
    }
    if (category === 'audio') {
      if ((SUPPORTED_AUDIO_MIME_TYPES as readonly string[]).includes(normalized)) {
        return { isValid: true, mimeType: normalized };
      }
      return {
        isValid: false,
        mimeType: null,
        errorMessage: 'Please select a supported audio recording (WebM, OGG, WAV, M4A, or MP3).'
      };
    }
    return { isValid: true, mimeType: normalized };
  }

  private static parseUploadErrorResponse(rawText: string, status: number, statusText: string): string {
    if (rawText) {
      try {
        const parsed = JSON.parse(rawText) as {
          detail?: string;
          message?: string;
          title?: string;
          errors?: Array<{ message?: string }>;
        };
        const msg = parsed.detail || parsed.message || parsed.errors?.[0]?.message || parsed.title;
        if (msg) return msg;
      } catch {
        // Ignore raw HTML/text diagnostics
      }
    }
    return `Upload failed with HTTP ${status}${statusText ? `: ${statusText}` : ''}`;
  }

  /**
   * Multipart upload with real-time progress reporting and optional strict category enforcement.
   */
  public static async uploadAttachment(
    uploadUrl: string,
    file: Blob | File | { uri: string; name: string; type: string; size: number },
    fileName: string,
    token: string,
    onProgress?: (percent: number) => void,
    category?: AttachmentUploadCategory
  ): Promise<CommsAttachmentDto> {
    const fileSize = 'size' in file ? file.size : 0;
    if (fileSize <= 0) {
      throw new AttachmentValidationError('Attachment file cannot be empty.');
    }
    if (fileSize > this.MAX_FILE_SIZE_BYTES) {
      throw new AttachmentValidationError(
        `Attachment exceeds maximum allowed size of 10 MB (${fileSize} bytes).`
      );
    }

    const declaredMime = 'type' in file ? file.type : undefined;
    const categoryCap = this.getMaxSizeBytesForCategory(category, declaredMime);
    if (fileSize > categoryCap) {
      const capMb = Math.round(categoryCap / (1024 * 1024));
      const label =
        category === 'audio'
          ? 'Voice recording'
          : category === 'image'
            ? 'Image attachment'
            : 'Attachment';
      throw new AttachmentValidationError(
        `${label} exceeds maximum allowed size of ${capMb} MB.`
      );
    }

    if (file instanceof Blob) {
      const validation = await this.validateHeaderBytes(file, fileName);
      if (!validation.isValid || !validation.mimeType) {
        throw new AttachmentValidationError(validation.errorMessage ?? 'File validation failed.');
      }
      const catCheck = this.validateCategoryMatch(validation.mimeType, category);
      if (!catCheck.isValid) {
        throw new AttachmentValidationError(catCheck.errorMessage ?? 'Unsupported file type for this attachment category.');
      }
      const verifiedCap = this.getMaxSizeBytesForCategory(category, validation.mimeType);
      if (file.size > verifiedCap) {
        const capMb = Math.round(verifiedCap / (1024 * 1024));
        const label = validation.mimeType.startsWith('audio/')
          ? 'Voice recording'
          : validation.mimeType.startsWith('image/')
            ? 'Image attachment'
            : 'Attachment';
        throw new AttachmentValidationError(
          `${label} exceeds maximum allowed size of ${capMb} MB.`
        );
      }
    } else if (category && 'type' in file && file.type) {
      const catCheck = this.validateCategoryMatch(file.type, category);
      if (!catCheck.isValid) {
        throw new AttachmentValidationError(catCheck.errorMessage ?? 'Unsupported file type for this attachment category.');
      }
    }

    if (typeof XMLHttpRequest !== 'undefined') {
      return new Promise<CommsAttachmentDto>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', uploadUrl);
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);

        if (xhr.upload && onProgress) {
          xhr.upload.onprogress = (event) => {
            if (event.lengthComputable) {
              onProgress(Math.round((event.loaded / event.total) * 100));
            }
          };
        }

        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const response = JSON.parse(xhr.responseText);
              resolve(response.data ?? response);
            } catch {
              reject(new AttachmentValidationError('Invalid JSON response from upload endpoint.'));
            }
          } else {
            reject(
              new AttachmentValidationError(
                this.parseUploadErrorResponse(xhr.responseText, xhr.status, xhr.statusText)
              )
            );
          }
        };

        xhr.onerror = () => reject(new AttachmentValidationError('Network error during attachment upload.'));

        const formData = new FormData();
        formData.append('file', file as any, fileName);
        if (category) {
          formData.append('category', category);
        }
        xhr.send(formData);
      });
    }

    // Fallback for Node/Bun fetch
    const formData = new FormData();
    formData.append('file', file as any, fileName);
    if (category) {
      formData.append('category', category);
    }

    const res = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`
      },
      body: formData
    });

    if (!res.ok) {
      const rawText = await res.text().catch(() => '');
      throw new AttachmentValidationError(
        this.parseUploadErrorResponse(rawText, res.status, res.statusText)
      );
    }

    const json = await res.json();
    return json.data ?? json;
  }

  /**
   * Client-side download decryption using AES-256-GCM.
   * Expects payload: IV (12 bytes) + Ciphertext + Tag (16 bytes).
   */
  public static async decryptAttachment(
    ciphertextWithIvAndTag: ArrayBuffer,
    dekBytes: Uint8Array
  ): Promise<ArrayBuffer> {
    const subtle = typeof crypto !== 'undefined' ? crypto.subtle : undefined;
    if (!subtle) {
      throw new Error('Web Crypto API (crypto.subtle) is required for attachment decryption.');
    }

    if (ciphertextWithIvAndTag.byteLength < 28) {
      throw new AttachmentValidationError('Ciphertext buffer too small to contain IV and GCM tag.');
    }

    const iv = ciphertextWithIvAndTag.slice(0, 12);
    const dataAndTag = ciphertextWithIvAndTag.slice(12);

    const cryptoKey = await subtle.importKey(
      'raw',
      dekBytes as any,
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );

    return await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: new Uint8Array(iv),
        tagLength: 128
      },
      cryptoKey,
      dataAndTag
    );
  }
}

export const verifyFile = AttachmentHelper.validateHeaderBytes;
