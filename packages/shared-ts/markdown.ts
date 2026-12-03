/**
 * Pure TypeScript Markdown parser, sanitizer, plain-text utility, and selection-aware
 * formatting engine for ClinicEZ clinical notes and migrated V1 encounters.
 *
 * Designed specifically for clinical documentation:
 *  - Zero DOM / React Native dependencies (cross-platform Web, iOS, Android + fast unit tests)
 *  - Zero raw HTML execution (only safe `http:`, `https:`, and `mailto:` link schemes)
 *  - Preserves single line breaks within clinical paragraphs
 *  - Medical-shorthand safe (`WBC_count`, `2*3 cm`, `5mg * 2` stay literal)
 *  - Supports headings, bold, italic, bold-italic, strikethrough, inline code, links,
 *    bullet/numbered/nested/task lists, blockquotes, fenced code blocks, dividers, and GFM tables.
 */

export type MarkdownInlineNode =
  | { type: 'text'; text: string }
  | { type: 'bold'; children: MarkdownInlineNode[] }
  | { type: 'italic'; children: MarkdownInlineNode[] }
  | { type: 'boldItalic'; children: MarkdownInlineNode[] }
  | { type: 'strikethrough'; children: MarkdownInlineNode[] }
  | { type: 'code'; text: string }
  | { type: 'link'; label: string; href: string };

export interface MarkdownListItem {
  indent: number;
  checked?: boolean;
  children: MarkdownInlineNode[];
}

export type MarkdownTableAlign = 'left' | 'center' | 'right';

export type MarkdownBlockNode =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; children: MarkdownInlineNode[] }
  | { type: 'paragraph'; lines: MarkdownInlineNode[][] }
  | { type: 'list'; ordered: boolean; start: number; items: MarkdownListItem[] }
  | { type: 'blockquote'; blocks: MarkdownBlockNode[] }
  | { type: 'codeBlock'; language?: string; code: string }
  | { type: 'hr' }
  | {
      type: 'table';
      headers: MarkdownInlineNode[][];
      alignments: MarkdownTableAlign[];
      rows: MarkdownInlineNode[][][];
    };

export type MarkdownFormatAction =
  | 'heading'
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'bulletList'
  | 'orderedList'
  | 'checklist'
  | 'quote'
  | 'code'
  | 'divider';

export interface TextSelectionRange {
  start: number;
  end: number;
}

export interface MarkdownFormatResult {
  value: string;
  selection: TextSelectionRange;
}

const HEADING_RE = /^ {0,3}(#{1,4})\s+(.+?)\s*#*$/;
const HR_RE = /^ {0,3}(?:---+|\*\*\*+|___+)\s*$/;
const FENCE_RE = /^ {0,3}(```|~~~)\s*([a-zA-Z0-9_-]*)\s*$/;
const BLOCKQUOTE_RE = /^ {0,3}>\s?(.*)$/;
const UNORDERED_LIST_RE = /^(\s*)([-*+])\s+(.*)$/;
const ORDERED_LIST_RE = /^(\s*)(\d+)[.)]\s+(.*)$/;
const TASK_PREFIX_RE = /^\[( |x|X)\]\s+(.*)$/;
const TABLE_SEPARATOR_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;

const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/** Validates that a Markdown link destination uses an explicitly safe URL scheme. */
export function isSafeMarkdownUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  // Reject control characters or whitespace-smuggled protocols
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return false;
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (!schemeMatch) return false;
  return SAFE_URL_PROTOCOLS.has(`${schemeMatch[1].toLowerCase()}:`);
}

/** Normalizes line endings and legacy V1 `<br>` line-break tags without allowing raw HTML. */
function normalizeMarkdownSource(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n');
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (trimmed[i] === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += trimmed[i];
  }
  cells.push(current.trim());
  return cells;
}

function parseTableAlignments(separatorLine: string): MarkdownTableAlign[] {
  return splitTableRow(separatorLine).map((cell) => {
    const startsColon = cell.startsWith(':');
    const endsColon = cell.endsWith(':');
    if (startsColon && endsColon) return 'center';
    if (endsColon) return 'right';
    return 'left';
  });
}

function isTableStart(lines: string[], index: number): boolean {
  if (index + 1 >= lines.length) return false;
  const headerLine = lines[index];
  const sepLine = lines[index + 1];
  if (!headerLine.includes('|') || !sepLine.includes('-')) return false;
  if (!TABLE_SEPARATOR_RE.test(sepLine)) return false;
  const headerCells = splitTableRow(headerLine);
  const sepCells = splitTableRow(sepLine);
  return headerCells.length >= 2 && sepCells.length === headerCells.length;
}

function isBlockStarter(lines: string[], index: number): boolean {
  const line = lines[index];
  if (!line.trim()) return true;
  if (HEADING_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (FENCE_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (UNORDERED_LIST_RE.test(line)) return true;
  if (ORDERED_LIST_RE.test(line)) return true;
  if (isTableStart(lines, index)) return true;
  return false;
}

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[A-Za-z0-9]/.test(ch));
}

function findClosingDelimiter(
  text: string,
  fromIndex: number,
  delimiter: string,
  requireWordBoundaryAfter: boolean
): number {
  let cursor = fromIndex;
  while (cursor < text.length) {
    const idx = text.indexOf(delimiter, cursor);
    if (idx === -1) return -1;
    // Skip escaped delimiters
    let backslashes = 0;
    for (let k = idx - 1; k >= 0 && text[k] === '\\'; k -= 1) {
      backslashes += 1;
    }
    if (backslashes % 2 === 1) {
      cursor = idx + delimiter.length;
      continue;
    }
    // Closing delimiter cannot follow whitespace
    const before = text[idx - 1];
    const after = text[idx + delimiter.length];
    if (before && !/\s/.test(before)) {
      if (!requireWordBoundaryAfter || !isWordChar(after)) {
        return idx;
      }
    }
    cursor = idx + delimiter.length;
  }
  return -1;
}

function pushTextNode(nodes: MarkdownInlineNode[], chunk: string) {
  if (!chunk) return;
  const prev = nodes[nodes.length - 1];
  if (prev && prev.type === 'text') {
    prev.text += chunk;
  } else {
    nodes.push({ type: 'text', text: chunk });
  }
}

/** Parses inline Markdown formatting safely without mangling clinical shorthand. */
export function parseInlineMarkdown(input: string, depth = 0): MarkdownInlineNode[] {
  if (!input) return [];
  if (depth > 4) return [{ type: 'text', text: input }];

  const nodes: MarkdownInlineNode[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    // Backslash escape (\*, \_, \`, \~, \[, \], \\)
    if (ch === '\\' && i + 1 < input.length && /[\\`*_{}[\]()#+\-.!~|]/.test(input[i + 1])) {
      pushTextNode(nodes, input[i + 1]);
      i += 2;
      continue;
    }

    // Inline code: `code`
    if (ch === '`') {
      const end = input.indexOf('`', i + 1);
      if (end > i + 1) {
        nodes.push({ type: 'code', text: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Link: [label](href) — tracks balanced parentheses inside href (e.g. Wikipedia or nested calls)
    if (ch === '[') {
      const closeBracket = input.indexOf(']', i + 1);
      if (closeBracket > i + 1 && input[closeBracket + 1] === '(') {
        let parenDepth = 1;
        let closeParen = -1;
        for (let p = closeBracket + 2; p < input.length; p += 1) {
          if (input[p] === '\\' && p + 1 < input.length) {
            p += 1;
            continue;
          }
          if (input[p] === '(') {
            parenDepth += 1;
          } else if (input[p] === ')') {
            parenDepth -= 1;
            if (parenDepth === 0) {
              closeParen = p;
              break;
            }
          }
        }
        if (closeParen > closeBracket + 2) {
          const label = input.slice(i + 1, closeBracket);
          const href = input.slice(closeBracket + 2, closeParen).trim();
          if (isSafeMarkdownUrl(href)) {
            nodes.push({ type: 'link', label, href });
          } else {
            // Strip unsafe protocol links cleanly to plain label text
            pushTextNode(nodes, label);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Bold + Italic: ***text*** or ___text___
    if (
      (input.startsWith('***', i) || (input.startsWith('___', i) && !isWordChar(input[i - 1]))) &&
      i + 3 < input.length &&
      !/\s/.test(input[i + 3])
    ) {
      const delim = input.slice(i, i + 3);
      const isUnderscore = delim === '___';
      const end = findClosingDelimiter(input, i + 3, delim, isUnderscore);
      if (end > i + 3) {
        nodes.push({
          type: 'boldItalic',
          children: parseInlineMarkdown(input.slice(i + 3, end), depth + 1),
        });
        i = end + 3;
        continue;
      }
    }

    // Bold: **text** or __text__
    if (
      (input.startsWith('**', i) || (input.startsWith('__', i) && !isWordChar(input[i - 1]))) &&
      i + 2 < input.length &&
      !/\s/.test(input[i + 2])
    ) {
      const delim = input.slice(i, i + 2);
      const isUnderscore = delim === '__';
      const end = findClosingDelimiter(input, i + 2, delim, isUnderscore);
      if (end > i + 2) {
        nodes.push({
          type: 'bold',
          children: parseInlineMarkdown(input.slice(i + 2, end), depth + 1),
        });
        i = end + 2;
        continue;
      }
    }

    // Strikethrough: ~~text~~
    if (input.startsWith('~~', i) && i + 2 < input.length && !/\s/.test(input[i + 2])) {
      const end = findClosingDelimiter(input, i + 2, '~~', false);
      if (end > i + 2) {
        nodes.push({
          type: 'strikethrough',
          children: parseInlineMarkdown(input.slice(i + 2, end), depth + 1),
        });
        i = end + 2;
        continue;
      }
    }

    // Italic: *text* or _text_
    if ((ch === '*' || ch === '_') && i + 1 < input.length && !/\s/.test(input[i + 1])) {
      const isUnderscore = ch === '_';
      const prev = input[i - 1];
      const next = input[i + 1];
      // Guard snake_case (`WBC_count`) and math/dosage multiplication (`2*3 cm`, `5*10`)
      const blockedByBoundary = isUnderscore
        ? isWordChar(prev)
        : Boolean(prev && /\d/.test(prev) && /\d/.test(next));
      if (!blockedByBoundary && next !== ch) {
        const end = findClosingDelimiter(input, i + 1, ch, isUnderscore);
        if (end > i + 1) {
          nodes.push({
            type: 'italic',
            children: parseInlineMarkdown(input.slice(i + 1, end), depth + 1),
          });
          i = end + 1;
          continue;
        }
      }
    }

    pushTextNode(nodes, ch);
    i += 1;
  }

  return nodes;
}

/** Parses a Markdown string into structured blocks suitable for cross-platform rendering. */
export function parseMarkdown(rawInput?: string | null): MarkdownBlockNode[] {
  if (!rawInput) return [];
  const normalized = normalizeMarkdownSource(rawInput);
  if (!normalized.trim()) return [];

  const lines = normalized.split('\n');
  const blocks: MarkdownBlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const fenceToken = fenceMatch[1];
      const language = fenceMatch[2] || undefined;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith(fenceToken)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // consume closing fence
      blocks.push({
        type: 'codeBlock',
        language,
        code: codeLines.join('\n'),
      });
      continue;
    }

    // Heading (# .. ####)
    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = Math.min(4, Math.max(1, headingMatch[1].length)) as 1 | 2 | 3 | 4;
      blocks.push({
        type: 'heading',
        level,
        children: parseInlineMarkdown(headingMatch[2].trim()),
      });
      i += 1;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // GFM Table
    if (isTableStart(lines, i)) {
      const headerCells = splitTableRow(lines[i]);
      const alignments = parseTableAlignments(lines[i + 1]);
      i += 2;
      const rows: MarkdownInlineNode[][][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const rawCells = splitTableRow(lines[i]);
        const padded = headerCells.map((_, colIdx) => parseInlineMarkdown(rawCells[colIdx] ?? ''));
        rows.push(padded);
        i += 1;
      }
      blocks.push({
        type: 'table',
        headers: headerCells.map((c) => parseInlineMarkdown(c)),
        alignments,
        rows,
      });
      continue;
    }

    // Blockquote
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = BLOCKQUOTE_RE.exec(lines[i]);
        if (!qm) break;
        quoteLines.push(qm[1]);
        i += 1;
      }
      const innerBlocks = parseMarkdown(quoteLines.join('\n'));
      blocks.push({
        type: 'blockquote',
        blocks: innerBlocks.length > 0 ? innerBlocks : [{ type: 'paragraph', lines: [[{ type: 'text', text: '' }]] }],
      });
      continue;
    }

    // Unordered or Ordered List
    const ulStart = UNORDERED_LIST_RE.exec(line);
    const olStart = !ulStart ? ORDERED_LIST_RE.exec(line) : null;
    if (ulStart || olStart) {
      const ordered = Boolean(olStart);
      const startNum = olStart ? Math.max(1, parseInt(olStart[2], 10) || 1) : 1;
      const items: MarkdownListItem[] = [];

      while (i < lines.length) {
        const currentLine = lines[i];
        if (!currentLine.trim()) break;
        const match = ordered ? ORDERED_LIST_RE.exec(currentLine) : UNORDERED_LIST_RE.exec(currentLine);
        if (!match) break;

        const leadingSpaces = match[1].replace(/\t/g, '  ').length;
        const indent = Math.min(3, Math.floor(leadingSpaces / 2));
        let itemText = match[3].trim();
        let checked: boolean | undefined;

        if (!ordered) {
          const taskMatch = TASK_PREFIX_RE.exec(itemText);
          if (taskMatch) {
            checked = taskMatch[1].toLowerCase() === 'x';
            itemText = taskMatch[2];
          }
        }

        items.push({
          indent,
          checked,
          children: parseInlineMarkdown(itemText),
        });
        i += 1;
      }

      blocks.push({
        type: 'list',
        ordered,
        start: startNum,
        items,
      });
      continue;
    }

    // Paragraph (preserve single newlines cleanly across consecutive lines)
    const paraLines: MarkdownInlineNode[][] = [];
    while (i < lines.length && lines[i].trim() && (paraLines.length === 0 || !isBlockStarter(lines, i))) {
      paraLines.push(parseInlineMarkdown(lines[i]));
      i += 1;
    }
    blocks.push({
      type: 'paragraph',
      lines: paraLines,
    });
  }

  return blocks;
}

/** Quick heuristic indicating whether a clinical string contains Markdown syntax. */
export function hasMarkdownSyntax(input?: string | null): boolean {
  if (!input) return false;
  return (
    /(^|\n) {0,3}(?:#{1,4}\s+|[-*+]\s+|\d+[.)]\s+|>\s+|```|---+|\*\*\*+)/.test(input) ||
    /(\*\*[^*\s][\s\S]*?\*\*|__[^_\s][\s\S]*?__|~~[^~\s][\s\S]*?~~|`[^`\n]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/.test(
      input
    ) ||
    /(^|[\s(])\*[^*\s][^*\n]*?\*(?=$|[\s.,;:!?)])/.test(input)
  );
}

function inlineNodesToPlainText(nodes: MarkdownInlineNode[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
        case 'code':
          return node.text;
        case 'link':
          return node.label;
        case 'bold':
        case 'italic':
        case 'boldItalic':
        case 'strikethrough':
          return inlineNodesToPlainText(node.children);
      }
    })
    .join('');
}

function blocksToPlainText(blocks: MarkdownBlockNode[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case 'heading':
          return inlineNodesToPlainText(block.children);
        case 'paragraph':
          return block.lines.map(inlineNodesToPlainText).join('\n');
        case 'list':
          return block.items
            .map((item, idx) => {
              const prefix = block.ordered
                ? `${block.start + idx}. `
                : item.checked !== undefined
                  ? item.checked
                    ? '[x] '
                    : '[ ] '
                  : '• ';
              return `${prefix}${inlineNodesToPlainText(item.children)}`;
            })
            .join('\n');
        case 'blockquote':
          return blocksToPlainText(block.blocks);
        case 'codeBlock':
          return block.code;
        case 'hr':
          return '---';
        case 'table':
          return [
            block.headers.map(inlineNodesToPlainText).join(' | '),
            ...block.rows.map((row) => row.map(inlineNodesToPlainText).join(' | ')),
          ].join('\n');
      }
    })
    .filter(Boolean)
    .join('\n\n');
}

/** Strips Markdown syntax into clean readable plain text (preserving paragraph/list breaks). */
export function stripMarkdown(input?: string | null): string {
  if (!input) return '';
  const blocks = parseMarkdown(input);
  return blocksToPlainText(blocks).trim();
}

/**
 * Strips Markdown syntax and collapses line breaks into clean single-line plain text
 * (ideal for single-line inputs, diagnosis metadata headers, table cells, and subtitles).
 */
export function stripMarkdownSingleLine(input?: string | null): string {
  const plain = stripMarkdown(input);
  if (!plain) return '';
  return plain
    .replace(/\n---\n/g, ' · ')
    .replace(/(^|\s)---($|\s)/g, ' ')
    .replace(/\s*\n+\s*/g, ' · ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function clampSelection(value: string, selection: TextSelectionRange): TextSelectionRange {
  const len = value.length;
  const start = Math.max(0, Math.min(len, selection.start));
  const end = Math.max(start, Math.min(len, selection.end));
  return { start, end };
}

function toggleInlineWrapper(
  value: string,
  selection: TextSelectionRange,
  wrapper: string,
  placeholder: string
): MarkdownFormatResult {
  const { start, end } = clampSelection(value, selection);
  const wLen = wrapper.length;
  const selected = value.slice(start, end);

  // Case 1: Wrapping delimiters immediately surround the selection -> unwrap
  if (
    start >= wLen &&
    value.slice(start - wLen, start) === wrapper &&
    value.slice(end, end + wLen) === wrapper
  ) {
    const nextValue = value.slice(0, start - wLen) + selected + value.slice(end + wLen);
    return {
      value: nextValue,
      selection: { start: start - wLen, end: end - wLen },
    };
  }

  // Case 2: Selection itself starts & ends with delimiters -> unwrap
  if (
    selected.length >= wLen * 2 &&
    selected.startsWith(wrapper) &&
    selected.endsWith(wrapper)
  ) {
    const inner = selected.slice(wLen, selected.length - wLen);
    const nextValue = value.slice(0, start) + inner + value.slice(end);
    return {
      value: nextValue,
      selection: { start, end: start + inner.length },
    };
  }

  // Case 3: Selection exists -> wrap selection
  if (selected.length > 0) {
    const nextValue = value.slice(0, start) + wrapper + selected + wrapper + value.slice(end);
    return {
      value: nextValue,
      selection: { start: start + wLen, end: end + wLen },
    };
  }

  // Case 4: Collapsed cursor -> insert placeholder and highlight it for immediate typing
  const nextValue = value.slice(0, start) + wrapper + placeholder + wrapper + value.slice(end);
  return {
    value: nextValue,
    selection: { start: start + wLen, end: start + wLen + placeholder.length },
  };
}

const ANY_LINE_PREFIX_RE = /^(#{1,4}\s+|[-*+]\s+\[(?: |x|X)\]\s+|[-*+]\s+|\d+[.)]\s+|>\s+)/;

function toggleLinePrefix(
  value: string,
  selection: TextSelectionRange,
  mode: 'heading' | 'bulletList' | 'orderedList' | 'checklist' | 'quote'
): MarkdownFormatResult {
  const { start, end } = clampSelection(value, selection);

  const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const rawLineEnd = value.indexOf('\n', end);
  const lineEnd = rawLineEnd === -1 ? value.length : rawLineEnd;

  const blockText = value.slice(lineStart, lineEnd);
  const rawLines = blockText.split('\n');

  const isTargetLine = (line: string): boolean => {
    switch (mode) {
      case 'heading':
        return /^#{1,4}\s+/.test(line);
      case 'bulletList':
        return /^[-*+]\s+(?!\[(?: |x|X)\]\s+)/.test(line);
      case 'orderedList':
        return /^\d+[.)]\s+/.test(line);
      case 'checklist':
        return /^[-*+]\s+\[(?: |x|X)\]\s+/.test(line);
      case 'quote':
        return /^>\s+/.test(line);
    }
  };

  const nonEmptyLines = rawLines.filter((l) => l.trim().length > 0);
  const allAlreadyFormatted =
    (nonEmptyLines.length > 0 ? nonEmptyLines : rawLines).every(isTargetLine);

  let orderCounter = 1;
  const transformedLines = rawLines.map((line) => {
    const leadingWhitespaceMatch = /^(\s*)(.*)$/.exec(line);
    const indent = leadingWhitespaceMatch ? leadingWhitespaceMatch[1] : '';
    const content = leadingWhitespaceMatch ? leadingWhitespaceMatch[2] : line;

    if (allAlreadyFormatted) {
      return indent + content.replace(ANY_LINE_PREFIX_RE, '');
    }

    // Keep genuinely empty middle lines untouched when multi-line selecting
    if (rawLines.length > 1 && content.trim().length === 0) {
      return line;
    }

    // Replace existing list/heading/quote prefix cleanly instead of stacking prefixes
    const stripped = content.replace(ANY_LINE_PREFIX_RE, '');
    switch (mode) {
      case 'heading':
        return `${indent}### ${stripped}`;
      case 'bulletList':
        return `${indent}- ${stripped}`;
      case 'orderedList': {
        const prefix = `${orderCounter}. `;
        orderCounter += 1;
        return `${indent}${prefix}${stripped}`;
      }
      case 'checklist':
        return `${indent}- [ ] ${stripped}`;
      case 'quote':
        return `${indent}> ${stripped}`;
    }
  });

  const nextBlock = transformedLines.join('\n');
  const nextValue = value.slice(0, lineStart) + nextBlock + value.slice(lineEnd);

  // Place cursor cleanly at end of single line or preserve full transformed block selection
  if (rawLines.length === 1 && start === end) {
    const cursorPos = lineStart + nextBlock.length;
    return {
      value: nextValue,
      selection: { start: cursorPos, end: cursorPos },
    };
  }

  return {
    value: nextValue,
    selection: { start: lineStart, end: lineStart + nextBlock.length },
  };
}

function insertDivider(value: string, selection: TextSelectionRange): MarkdownFormatResult {
  const { start, end } = clampSelection(value, selection);
  const before = value.slice(0, start);
  const after = value.slice(end);

  const prefix =
    before.length === 0
      ? ''
      : before.endsWith('\n\n')
        ? ''
        : before.endsWith('\n')
          ? '\n'
          : '\n\n';
  const suffix = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const insertion = `${prefix}---${suffix}`;
  const nextValue = before + insertion + after;
  const cursor = before.length + insertion.length;
  return {
    value: nextValue,
    selection: { start: cursor, end: cursor },
  };
}

/** Applies a clickable toolbar formatting action cleanly to text + selection state. */
export function applyMarkdownFormat(
  value: string,
  selection: TextSelectionRange,
  action: MarkdownFormatAction
): MarkdownFormatResult {
  switch (action) {
    case 'bold':
      return toggleInlineWrapper(value, selection, '**', 'bold text');
    case 'italic':
      return toggleInlineWrapper(value, selection, '*', 'italic text');
    case 'strikethrough':
      return toggleInlineWrapper(value, selection, '~~', 'strikethrough');
    case 'code':
      return toggleInlineWrapper(value, selection, '`', 'code');
    case 'heading':
    case 'bulletList':
    case 'orderedList':
    case 'checklist':
    case 'quote':
      return toggleLinePrefix(value, selection, action);
    case 'divider':
      return insertDivider(value, selection);
  }
}
