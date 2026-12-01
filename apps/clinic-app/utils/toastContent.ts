export interface ToastContentInput {
  message: string;
  title?: string;
  description?: string;
}

const URL_SCHEME_PREFIX_RE = /(?:^|\s)(?:https?|ftp|mailto|tel|file)$/i;
const NON_SENTENCE_TITLE_ABBREV_RE =
  /(?:^|\s)(?:Dr|Mr|Mrs|Ms|St|Jr|Sr|Prof|No|Vs|Dept|Inc|Ltd|Approx|Est|Ref|e\.g|i\.e)$/i;
const SINGLE_INITIAL_RE = /(?:^|\s)[A-Z]$/;

const UNSAFE_DIAGNOSTIC_RE =
  /(?:^|\n)\s*(?:HEADERS\s*\n\s*=+|COOKIES\s*\n\s*=+|QUERY\s*\n\s*=+|Authorization:\s*Bearer\s+\S+|at\s+[A-Za-z0-9_.]+\.[A-Za-z0-9_<>`]+\(|Microsoft\.AspNetCore\.Diagnostics|<!DOCTYPE\s+html|<html[\s>])/i;
const MAX_TOAST_TITLE_LEN = 160;
const MAX_TOAST_DESC_LEN = 240;

function truncateToastText(text: string, maxLen: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Strips raw server stack traces, ASP.NET Core developer exception pages, HTTP
 * header dumps (including Bearer tokens), and HTML error documents before text
 * can ever render inside a `<Toast />`.
 */
export function sanitizeToastText(raw: string | undefined): string {
  const trimmed = raw?.trim() || '';
  if (!trimmed) return '';

  // If the string looks like a raw HTML page or HTTP header/stack dump, never
  // expose raw traces or auth headers in a toast.
  if (UNSAFE_DIAGNOSTIC_RE.test(trimmed)) {
    const firstLine = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    // Extract clean message from patterns like "ClinicEz.Shared.Exceptions.ForbiddenException: Some readable message"
    if (firstLine && !/^(?:<!DOCTYPE|<html|HEADERS|Authorization:|at\s+)/i.test(firstLine)) {
      const exMatch = firstLine.match(/^[A-Za-z0-9_.]+Exception:\s*(.+)$/);
      if (exMatch?.[1] && !/Bearer\s+[A-Za-z0-9._-]+/i.test(exMatch[1])) {
        return truncateToastText(exMatch[1], MAX_TOAST_DESC_LEN);
      }
    }
    return 'Request failed due to a server error. Please try again.';
  }

  // Strip any accidental inline Bearer token
  if (/Bearer\s+[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+/i.test(trimmed)) {
    return 'Request failed due to an authentication or server error. Please try again.';
  }

  return trimmed;
}

function findSentenceSplitIndex(text: string): number {
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const idx = text.indexOf('. ', searchFrom);
    if (idx === -1) return -1;
    const beforePeriod = text.slice(0, idx);
    if (
      NON_SENTENCE_TITLE_ABBREV_RE.test(beforePeriod) ||
      SINGLE_INITIAL_RE.test(beforePeriod)
    ) {
      searchFrom = idx + 2;
      continue;
    }
    return idx;
  }
  return -1;
}

/**
 * Resolves a toast's visual title and optional supporting description.
 *
 * - Explicit `title` / `description` take full precedence.
 * - Legacy single-string `message` values are kept compact on a single line when short
 *   and single-clause, or split gracefully on `" — "`, `": "`, or multi-sentence `". "`
 *   boundaries so dense clinical feedback gains instant visual hierarchy.
 */
export function resolveToastContent(
  toast: ToastContentInput
): { title: string; description?: string } {
  const explicitTitle = sanitizeToastText(toast.title) || undefined;
  const explicitDescription = sanitizeToastText(toast.description) || undefined;
  const rawMessage = sanitizeToastText(toast.message);

  if (explicitTitle) {
    const fallbackDescription =
      rawMessage && rawMessage !== explicitTitle ? rawMessage : undefined;
    const desc = explicitDescription ?? fallbackDescription;
    return {
      title: truncateToastText(explicitTitle, MAX_TOAST_TITLE_LEN),
      description: desc ? truncateToastText(desc, MAX_TOAST_DESC_LEN) : undefined,
    };
  }

  if (explicitDescription) {
    return {
      title: truncateToastText(rawMessage || explicitDescription, MAX_TOAST_TITLE_LEN),
      description: rawMessage ? truncateToastText(explicitDescription, MAX_TOAST_DESC_LEN) : undefined,
    };
  }

  if (!rawMessage) {
    return { title: '' };
  }

  // 1. Explicit em-dash separator: "Heading — supporting detail"
  const emDashIdx = rawMessage.indexOf(' — ');
  if (emDashIdx > 0) {
    const prefix = rawMessage.slice(0, emDashIdx).trim();
    const tail = rawMessage.slice(emDashIdx + 3).trim();
    if (prefix.length > 0 && prefix.length <= 56 && tail.length > 0) {
      return {
        title: truncateToastText(prefix, MAX_TOAST_TITLE_LEN),
        description: truncateToastText(tail, MAX_TOAST_DESC_LEN),
      };
    }
  }

  // 2. Colon label/detail split: "Validation error: Contact number is already registered"
  const colonIdx = rawMessage.indexOf(': ');
  if (colonIdx > 0) {
    const prefix = rawMessage.slice(0, colonIdx).trim();
    const tail = rawMessage.slice(colonIdx + 2).trim();
    if (
      prefix.length > 0 &&
      prefix.length <= 42 &&
      tail.length >= 12 &&
      !URL_SCHEME_PREFIX_RE.test(prefix) &&
      !/https?:\/\//i.test(prefix)
    ) {
      return {
        title: truncateToastText(prefix, MAX_TOAST_TITLE_LEN),
        description: truncateToastText(tail, MAX_TOAST_DESC_LEN),
      };
    }
  }

  // 3. Multi-sentence split: concise lead sentence + supporting guidance
  const sentenceIdx = findSentenceSplitIndex(rawMessage);
  if (sentenceIdx > 0) {
    const sentence1 = rawMessage.slice(0, sentenceIdx + 1).trim();
    const rest = rawMessage.slice(sentenceIdx + 2).trim();
    if (sentence1.length > 0 && sentence1.length <= 72 && rest.length >= 12) {
      return {
        title: truncateToastText(sentence1, MAX_TOAST_TITLE_LEN),
        description: truncateToastText(rest, MAX_TOAST_DESC_LEN),
      };
    }
  }

  // 4. Short single-clause or unsplit message stays compact on a single title line
  return { title: truncateToastText(rawMessage, MAX_TOAST_TITLE_LEN) };
}
