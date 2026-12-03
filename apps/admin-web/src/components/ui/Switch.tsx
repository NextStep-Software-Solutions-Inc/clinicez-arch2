import React from 'react';
import { cn, resolveTooltip } from './textUtils';

export type SwitchSize = 'sm' | 'md';

export interface SwitchProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'role'> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  size?: SwitchSize;
  /** Hover tooltip override; defaults to aria-label. Pass false to disable. */
  tooltip?: string | false;
}

const TRACK_SIZE_CLASSES: Record<SwitchSize, string> = {
  sm: 'h-5 w-9',
  md: 'h-6 w-11',
};

const THUMB_SIZE_CLASSES: Record<SwitchSize, string> = {
  sm: 'h-4 w-4',
  md: 'h-5 w-5',
};

const THUMB_TRANSLATE_CLASSES: Record<SwitchSize, { on: string; off: string }> = {
  sm: { on: 'translate-x-4', off: 'translate-x-0' },
  md: { on: 'translate-x-5', off: 'translate-x-0' },
};

/**
 * Standardized Admin Web toggle switch primitive.
 * Renders a crisp accessible pill track (`role="switch"`) with a sliding circular thumb
 * using `@clinicez/design-tokens` semantic colors and consistent focus/disabled states.
 */
export function Switch({
  checked,
  onCheckedChange,
  size = 'md',
  disabled = false,
  tooltip,
  title,
  className,
  'aria-label': ariaLabel,
  onClick,
  ...rest
}: SwitchProps) {
  const resolvedTitle = resolveTooltip(title, tooltip, null, ariaLabel);
  const translate = THUMB_TRANSLATE_CLASSES[size];

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-slot="switch"
      data-state={checked ? 'checked' : 'unchecked'}
      data-ui-tooltip={resolvedTitle}
      data-tooltip-trigger={title !== undefined || typeof tooltip === 'string' ? 'always' : 'auto'}
      title={resolvedTitle}
      disabled={disabled}
      onClick={(event) => {
        onClick?.(event);
        if (!event?.defaultPrevented && !disabled) {
          onCheckedChange(!checked);
        }
      }}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-start rounded-full border-2 border-transparent p-0 transition-colors duration-200 ease-in-out cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-50',
        TRACK_SIZE_CLASSES[size],
        checked ? 'bg-primary' : 'bg-border hover:bg-text-muted/40',
        className
      )}
      {...rest}
    >
      <span
        aria-hidden="true"
        data-slot="switch-thumb"
        className={cn(
          'pointer-events-none block rounded-full bg-white shadow-sm ring-0 transition-transform duration-200 ease-in-out',
          THUMB_SIZE_CLASSES[size],
          checked ? translate.on : translate.off
        )}
      />
    </button>
  );
}
