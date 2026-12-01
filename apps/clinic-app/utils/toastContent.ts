export interface ToastContentInput {
  message: string;
  title?: string;
  description?: string;
}

const URL_SCHEME_PREFIX_RE = /(?:^|\s)(?:https?|ftp|mailto|tel|file)$/i;
const NON_SENTENCE_TITLE_ABBREV_RE =
  /(?:^|\s)(?:Dr|Mr|Mrs|Ms|St|Jr|Sr|Prof|No|Vs|Dept|Inc|Ltd|Approx|Est|Ref|e\.g|i\.e)$/i;
const SINGLE_INITIAL_RE = /(?:^|\s)[A-Z]$/;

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
  const explicitTitle = toast.title?.trim() || undefined;
  const explicitDescription = toast.description?.trim() || undefined;
  const rawMessage = toast.message?.trim() || '';

  if (explicitTitle) {
    const fallbackDescription =
      rawMessage && rawMessage !== explicitTitle ? rawMessage : undefined;
    return {
      title: explicitTitle,
      description: explicitDescription ?? fallbackDescription,
    };
  }

  if (explicitDescription) {
    return {
      title: rawMessage || explicitDescription,
      description: rawMessage ? explicitDescription : undefined,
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
      return { title: prefix, description: tail };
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
      return { title: prefix, description: tail };
    }
  }

  // 3. Multi-sentence split: concise lead sentence + supporting guidance
  const sentenceIdx = findSentenceSplitIndex(rawMessage);
  if (sentenceIdx > 0) {
    const sentence1 = rawMessage.slice(0, sentenceIdx + 1).trim();
    const rest = rawMessage.slice(sentenceIdx + 2).trim();
    if (sentence1.length > 0 && sentence1.length <= 72 && rest.length >= 12) {
      return { title: sentence1, description: rest };
    }
  }

  // 4. Short single-clause or unsplit message stays compact on a single title line
  return { title: rawMessage };
}
