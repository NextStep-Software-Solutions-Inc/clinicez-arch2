/**
 * Re-exports the shared clinical Markdown parser, sanitizer, plain-text strippers,
 * and selection-aware toolbar formatter from `@shared/safe` so all ClinicEZ apps
 * share one consistent implementation.
 */
export {
  applyMarkdownFormat,
  hasMarkdownSyntax,
  isSafeMarkdownUrl,
  parseInlineMarkdown,
  parseMarkdown,
  stripMarkdown,
  stripMarkdownSingleLine,
  type MarkdownBlockNode,
  type MarkdownFormatAction,
  type MarkdownFormatResult,
  type MarkdownInlineNode,
  type MarkdownListItem,
  type MarkdownTableAlign,
  type TextSelectionRange,
} from '@shared/safe';
