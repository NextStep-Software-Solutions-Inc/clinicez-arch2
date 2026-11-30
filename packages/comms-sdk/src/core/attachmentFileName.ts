export const MAX_ATTACHMENT_FILENAME_LENGTH = 120;

const VALID_EXTENSION_PATTERN = /^\.[A-Za-z0-9]{1,10}$/;
const DANGEROUS_EXTENSION_SEGMENT_PATTERN =
  /\.(?:exe|bat|cmd|vbs|ps1|sh|msi|scr|jar|js|com|pif|wsf|hta)(?=$|\.)/gi;
const ILLEGAL_FILENAME_CHARS_PATTERN = /[\\/:*?"<>|\x00-\x1f\x7f]+/g;

export interface SplitAttachmentFileName {
  baseName: string;
  extension: string;
}

/**
 * Splits an attachment filename into its editable stem (`baseName`) and preserved
 * file extension (e.g. `.pdf`, `.jpg`). Leading dotfiles or trailing dots are kept
 * as part of `baseName` with an empty extension.
 */
export function splitAttachmentFileName(fileName: string): SplitAttachmentFileName {
  const trimmed = (fileName ?? '').trim();
  if (!trimmed) {
    return { baseName: '', extension: '' };
  }

  const lastDot = trimmed.lastIndexOf('.');
  if (lastDot > 0 && lastDot < trimmed.length - 1) {
    const ext = trimmed.slice(lastDot);
    if (VALID_EXTENSION_PATTERN.test(ext)) {
      return {
        baseName: trimmed.slice(0, lastDot),
        extension: ext,
      };
    }
  }

  return { baseName: trimmed, extension: '' };
}

function sanitizeBaseName(raw: string): string {
  return raw
    .replace(/\.{2,}/g, ' ')
    .replace(ILLEGAL_FILENAME_CHARS_PATTERN, ' ')
    .replace(DANGEROUS_EXTENSION_SEGMENT_PATTERN, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '');
}

/**
 * Builds a sanitized attachment filename from a user-edited base name while
 * strictly preserving the original validated file extension and staying within
 * the backend's 120-character `SafeFileName` limit.
 */
export function buildRenamedAttachmentFileName(
  newBaseName: string,
  originalFileName: string,
  maxLength: number = MAX_ATTACHMENT_FILENAME_LENGTH,
): string {
  const { baseName: originalBase, extension } = splitAttachmentFileName(originalFileName);
  const safeMaxLength = Math.max(extension.length + 1, maxLength);
  const maxBaseLength = Math.max(1, safeMaxLength - extension.length);

  let candidate = (newBaseName ?? '').trim();
  if (extension && candidate.toLowerCase().endsWith(extension.toLowerCase())) {
    candidate = candidate.slice(0, -extension.length);
  }

  let cleanedBase = sanitizeBaseName(candidate);
  if (extension && cleanedBase.toLowerCase().endsWith(extension.toLowerCase())) {
    cleanedBase = sanitizeBaseName(cleanedBase.slice(0, -extension.length));
  }

  if (!cleanedBase) {
    cleanedBase = sanitizeBaseName(originalBase) || 'attachment';
  }

  if (cleanedBase.length > maxBaseLength) {
    cleanedBase = cleanedBase.slice(0, maxBaseLength).replace(/[\s.]+$/, '').trim() || 'attachment';
  }

  return `${cleanedBase}${extension}`;
}
