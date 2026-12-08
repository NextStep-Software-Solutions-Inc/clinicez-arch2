export const MAX_MESSAGE_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_SIZE_BYTES = 15 * 1024 * 1024;

export const SUPPORTED_ATTACHMENT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

export const SUPPORTED_ATTACHMENT_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.pdf',
]);

const MIME_TO_EXTENSION: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

export function isSupportedAttachmentFile(
  mimeType?: string | null,
  fileName?: string | null,
): boolean {
  const normalizedMime = mimeType?.trim().toLowerCase() ?? '';
  if (normalizedMime && SUPPORTED_ATTACHMENT_MIME_TYPES.has(normalizedMime)) {
    return true;
  }
  const trimmedName = fileName?.trim().toLowerCase() ?? '';
  const dotIdx = trimmedName.lastIndexOf('.');
  if (dotIdx >= 0) {
    const ext = trimmedName.slice(dotIdx);
    if (SUPPORTED_ATTACHMENT_EXTENSIONS.has(ext)) {
      return true;
    }
  }
  return false;
}

export function validatePatientAttachment(file: {
  name?: string | null;
  type?: string | null;
  size?: number | null;
}): { ok: true } | { ok: false; title: string; message: string } {
  if (!isSupportedAttachmentFile(file.type, file.name)) {
    return {
      ok: false,
      title: 'Unsupported File Type',
      message: 'Only JPG, PNG, WEBP, and PDF files are supported.',
    };
  }
  if (typeof file.size === 'number' && file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    return {
      ok: false,
      title: 'File Too Large',
      message: 'Maximum file size is 15 MB per attachment.',
    };
  }
  return { ok: true };
}

export function normalizePastedFileName(
  file: { name?: string | null; type?: string | null },
  index: number,
): string {
  const rawName = file.name?.trim() ?? '';
  const lowerMime = file.type?.trim().toLowerCase() ?? '';
  const ext = MIME_TO_EXTENSION[lowerMime] ?? '.png';
  if (!rawName || /^image\.[a-z0-9]+$/i.test(rawName) || rawName.toLowerCase() === 'blob') {
    const stamp = Date.now();
    const base = lowerMime === 'application/pdf' ? 'pasted-document' : 'pasted-image';
    return `${base}-${stamp}-${index + 1}${ext}`;
  }
  if (!rawName.includes('.')) {
    return `${rawName}${ext}`;
  }
  return rawName;
}

export function extractClipboardFiles(
  clipboardData: DataTransfer | null | undefined,
): File[] {
  if (!clipboardData) return [];
  const files: File[] = [];
  const seen = new Set<string>();
  const push = (f: File | null | undefined) => {
    if (!f) return;
    const key = `${f.name}|${f.size}|${f.type}`;
    if (seen.has(key)) return;
    seen.add(key);
    files.push(f);
  };

  if (clipboardData.items && clipboardData.items.length > 0) {
    for (let i = 0; i < clipboardData.items.length; i += 1) {
      const item = clipboardData.items[i];
      if (item.kind === 'file') {
        push(item.getAsFile());
      }
    }
  }

  if (files.length === 0 && clipboardData.files && clipboardData.files.length > 0) {
    for (let i = 0; i < clipboardData.files.length; i += 1) {
      push(clipboardData.files[i]);
    }
  }

  return files;
}
