import React from 'react';
import { Check } from 'lucide-react';
import {
  isSafeMarkdownUrl,
  parseMarkdown,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
  type MarkdownTableAlign,
} from '@shared/safe';
import { cn } from '@/lib/utils';

export interface MarkdownTextProps {
  children?: string | null;
  /** Base typography size scale: `sm` (14px) or `xs` (12px). */
  size?: 'sm' | 'xs';
  /** Tighter vertical spacing for cards, verification boxes, and printable sections. */
  compact?: boolean;
  /** Optional fallback copy rendered in muted italic when content is empty. */
  emptyText?: string;
  className?: string;
}

const INDENT_CLASSES = ['', 'ml-4', 'ml-8', 'ml-12'] as const;

function alignClass(align?: MarkdownTableAlign): string {
  if (align === 'center') return 'text-center';
  if (align === 'right') return 'text-right';
  return 'text-left';
}

function renderInlineNodes(nodes: MarkdownInlineNode[], keyPrefix: string): React.ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'text':
        return <React.Fragment key={key}>{node.text}</React.Fragment>;

      case 'bold':
        return (
          <strong key={key} className="font-semibold text-foreground">
            {renderInlineNodes(node.children, key)}
          </strong>
        );

      case 'italic':
        return (
          <em key={key} className="italic">
            {renderInlineNodes(node.children, key)}
          </em>
        );

      case 'boldItalic':
        return (
          <strong key={key} className="font-semibold italic text-foreground">
            {renderInlineNodes(node.children, key)}
          </strong>
        );

      case 'strikethrough':
        return (
          <del key={key} className="line-through text-muted-foreground">
            {renderInlineNodes(node.children, key)}
          </del>
        );

      case 'code':
        return (
          <code
            key={key}
            className="font-mono text-[0.9em] bg-background/80 text-primary px-1 py-0.5 rounded border border-border"
          >
            {node.text}
          </code>
        );

      case 'link':
        if (!isSafeMarkdownUrl(node.href)) {
          return <span key={key}>{node.label}</span>;
        }
        return (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-2 font-medium hover:opacity-80 break-words"
          >
            {node.label}
          </a>
        );
    }
  });
}

function renderBlock(
  block: MarkdownBlockNode,
  key: string,
  size: 'sm' | 'xs',
  compact: boolean,
): React.ReactNode {
  switch (block.type) {
    case 'heading': {
      const content = renderInlineNodes(block.children, key);
      if (block.level === 1) {
        return (
          <h1
            key={key}
            className={cn(
              'font-bold text-foreground border-b border-border pb-1 pt-0.5',
              size === 'xs' ? 'text-sm' : 'text-base',
            )}
          >
            {content}
          </h1>
        );
      }
      if (block.level === 2) {
        return (
          <h2
            key={key}
            className={cn(
              'font-bold text-foreground border-b border-border/70 pb-0.5 pt-0.5',
              size === 'xs' ? 'text-[13px]' : 'text-sm',
            )}
          >
            {content}
          </h2>
        );
      }
      if (block.level === 3) {
        return (
          <h3
            key={key}
            className={cn(
              'font-semibold text-primary pt-0.5',
              size === 'xs' ? 'text-xs' : 'text-sm',
            )}
          >
            {content}
          </h3>
        );
      }
      return (
        <h4
          key={key}
          className="text-xs font-semibold text-muted-foreground pt-0.5"
        >
          {content}
        </h4>
      );
    }

    case 'paragraph':
      return (
        <p key={key} className="leading-relaxed break-words">
          {block.lines.map((lineNodes, lineIdx) => (
            <React.Fragment key={`${key}-l-${lineIdx}`}>
              {lineIdx > 0 ? <br /> : null}
              {renderInlineNodes(lineNodes, `${key}-l-${lineIdx}`)}
            </React.Fragment>
          ))}
        </p>
      );

    case 'list': {
      const ListTag = block.ordered ? 'ol' : 'ul';
      let orderedCounter = block.start;
      return (
        <ListTag
          key={key}
          start={block.ordered ? block.start : undefined}
          className={cn('list-none pl-0', compact ? 'space-y-1' : 'space-y-1.5')}
        >
          {block.items.map((item, itemIdx) => {
            const itemKey = `${key}-i-${itemIdx}`;
            const indentClass = INDENT_CLASSES[Math.min(item.indent, INDENT_CLASSES.length - 1)];
            const markerNumber = block.ordered ? orderedCounter++ : null;
            const isTask = item.checked !== undefined;
            const isChecked = item.checked === true;

            return (
              <li
                key={itemKey}
                className={cn('flex items-start gap-2 leading-relaxed', indentClass)}
              >
                <span
                  aria-hidden="true"
                  className="shrink-0 flex items-center justify-center min-w-[1rem] mt-[0.2rem]"
                >
                  {isTask ? (
                    <span
                      className={cn(
                        'inline-flex h-3.5 w-3.5 items-center justify-center rounded border',
                        isChecked
                          ? 'bg-primary border-primary text-primary-foreground'
                          : 'bg-background border-border',
                      )}
                    >
                      {isChecked ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : null}
                    </span>
                  ) : block.ordered ? (
                    <span className="font-semibold text-primary text-[0.95em] tabular-nums">
                      {markerNumber}.
                    </span>
                  ) : (
                    <span
                      className={cn(
                        'inline-block h-1.5 w-1.5 rounded-full mt-1',
                        item.indent > 0
                          ? 'border border-primary bg-transparent'
                          : 'bg-primary',
                      )}
                    />
                  )}
                </span>
                <span
                  className={cn(
                    'flex-1 min-w-0 break-words',
                    isChecked && 'line-through text-muted-foreground',
                  )}
                >
                  {renderInlineNodes(item.children, itemKey)}
                </span>
              </li>
            );
          })}
        </ListTag>
      );
    }

    case 'blockquote':
      return (
        <blockquote
          key={key}
          className="border-l-2 border-primary/50 bg-background/70 pl-3 pr-2.5 py-1.5 rounded-r-md italic text-muted-foreground space-y-1"
        >
          {block.blocks.map((inner, innerIdx) =>
            renderBlock(inner, `${key}-bq-${innerIdx}`, size, true),
          )}
        </blockquote>
      );

    case 'codeBlock':
      return (
        <pre
          key={key}
          className="bg-background border border-border rounded-lg px-3 py-2 overflow-x-auto"
        >
          <code className="font-mono text-[11px] leading-relaxed text-foreground whitespace-pre">
            {block.code}
          </code>
        </pre>
      );

    case 'hr':
      return <hr key={key} className="border-border my-1.5" />;

    case 'table':
      return (
        <div key={key} className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-muted border-b border-border">
                {block.headers.map((headerCell, colIdx) => (
                  <th
                    key={`${key}-th-${colIdx}`}
                    className={cn(
                      'px-2.5 py-1.5 font-semibold text-muted-foreground border-r last:border-r-0 border-border/60',
                      alignClass(block.alignments[colIdx]),
                    )}
                  >
                    {renderInlineNodes(headerCell, `${key}-th-${colIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIdx) => (
                <tr
                  key={`${key}-tr-${rowIdx}`}
                  className="border-b last:border-b-0 border-border/60 even:bg-muted/40"
                >
                  {row.map((cell, colIdx) => (
                    <td
                      key={`${key}-td-${rowIdx}-${colIdx}`}
                      className={cn(
                        'px-2.5 py-1.5 text-foreground border-r last:border-r-0 border-border/60',
                        alignClass(block.alignments[colIdx]),
                      )}
                    >
                      {renderInlineNodes(cell, `${key}-td-${rowIdx}-${colIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

/**
 * Zero-XSS React DOM clinical Markdown renderer powered by `@shared/safe`.
 * Renders sanitized structured React elements with zero raw HTML injection,
 * explicit `isSafeMarkdownUrl` link validation, and `rel="noopener noreferrer"` links.
 */
export function MarkdownText({
  children,
  size = 'sm',
  compact = false,
  emptyText,
  className,
}: MarkdownTextProps) {
  const source = typeof children === 'string' ? children : '';
  const blocks = parseMarkdown(source);

  if (blocks.length === 0) {
    if (!emptyText) return null;
    return (
      <p
        className={cn(
          'italic text-muted-foreground',
          size === 'xs' ? 'text-xs' : 'text-sm',
          className,
        )}
      >
        {emptyText}
      </p>
    );
  }

  return (
    <div
      className={cn(
        'text-foreground min-w-0',
        size === 'xs' ? 'text-xs' : 'text-sm',
        compact ? 'space-y-1.5' : 'space-y-2.5',
        className,
      )}
    >
      {blocks.map((block, idx) => renderBlock(block, `md-b-${idx}`, size, compact))}
    </div>
  );
}

export default MarkdownText;
