import React from 'react';
import { Platform, type TextStyle } from 'react-native';

/**
 * Recursively extracts readable plain text from a ReactNode tree for hover tooltips
 * and accessible labels.
 */
export function extractNodeText(node: React.ReactNode): string {
  const parts: string[] = [];

  const visit = (current: React.ReactNode): void => {
    if (current === null || current === undefined || typeof current === 'boolean') {
      return;
    }
    if (typeof current === 'string' || typeof current === 'number') {
      const text = String(current).trim();
      if (text) parts.push(text);
      return;
    }
    if (Array.isArray(current)) {
      for (const item of current) visit(item);
      return;
    }
    if (React.isValidElement(current)) {
      const props = current.props as Record<string, unknown> | null;
      if (!props) return;
      if (props['aria-hidden'] === true || props['aria-hidden'] === 'true') {
        return;
      }
      if ('children' in props) {
        visit(props.children as React.ReactNode);
      }
    }
  };

  visit(node);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export interface ResolvedTooltipMeta {
  /** Text stored in `data-ui-tooltip` for the global hover tooltip overlay. */
  tooltipText?: string;
  /** Native HTML `title` attribute (only set for explicit tooltips or icon-only controls). */
  nativeTitle?: string;
  /** 'always' displays on hover regardless of truncation; 'auto' displays only when truncated or adding context. */
  triggerMode: 'always' | 'auto';
}

export function resolveUiTooltip(options: {
  title?: string;
  tooltip?: string | false;
  label?: string;
  accessibilityLabel?: string;
  iconOnly?: boolean;
}): ResolvedTooltipMeta {
  const { title, tooltip, label, accessibilityLabel, iconOnly = false } = options;

  if (tooltip === false) {
    return { tooltipText: undefined, nativeTitle: undefined, triggerMode: 'auto' };
  }

  const explicitTooltip =
    typeof tooltip === 'string' && tooltip.trim().length > 0
      ? tooltip.trim()
      : typeof title === 'string' && title.trim().length > 0
        ? title.trim()
        : undefined;

  if (explicitTooltip) {
    return {
      tooltipText: explicitTooltip,
      nativeTitle: explicitTooltip,
      triggerMode: 'always',
    };
  }

  const fallback =
    (label && label.trim().length > 0 ? label.trim() : undefined) ??
    (accessibilityLabel && accessibilityLabel.trim().length > 0
      ? accessibilityLabel.trim()
      : undefined);

  if (!fallback) {
    return { tooltipText: undefined, nativeTitle: undefined, triggerMode: 'auto' };
  }

  if (iconOnly) {
    return {
      tooltipText: fallback,
      nativeTitle: fallback,
      triggerMode: 'always',
    };
  }

  return {
    tooltipText: fallback,
    nativeTitle: undefined,
    triggerMode: 'auto',
  };
}

/**
 * Builds React Native Web `dataSet` + optional `title` attributes consumed by `<GlobalUiTooltip />`.
 * Returns an empty object on native platforms (iOS / Android) so cross-platform components stay clean.
 */
export function buildWebTooltipProps(options: {
  slot: string;
  tooltipText?: string;
  nativeTitle?: string;
  triggerMode: 'always' | 'auto';
  truncate?: boolean;
  placement?: 'top' | 'bottom';
}): Record<string, unknown> {
  if (Platform.OS !== 'web') {
    return {};
  }

  const dataSet: Record<string, string> = {
    slot: options.slot,
  };

  if (options.truncate) {
    dataSet.truncate = 'true';
  }
  if (options.tooltipText) {
    dataSet.uiTooltip = options.tooltipText;
    dataSet.tooltipTrigger = options.triggerMode;
    if (options.placement) {
      dataSet.tooltipPlacement = options.placement;
    }
  }

  return {
    dataSet,
    ...(options.nativeTitle ? { title: options.nativeTitle } : {}),
  };
}

/**
 * Cross-platform single-line truncation style applied to labels inside Buttons, Chips, Badges,
 * Tabs, and single-line ThemedText primitives.
 */
export const SINGLE_LINE_TEXT_STYLE: TextStyle = {
  flexShrink: 1,
  minWidth: 0,
  ...(Platform.OS === 'web'
    ? ({
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        maxWidth: '100%',
      } as unknown as TextStyle)
    : {}),
};
