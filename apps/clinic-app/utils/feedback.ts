import { Alert as RNAlert, Platform, AlertButton, AlertOptions } from 'react-native';
export { resolveToastContent } from './toastContent';

/**
 * Cross-platform feedback layer.
 *
 * `react-native-web` implements `Alert.alert` as a no-op, so every validation error and
 * confirmation in the app was silently swallowed in the browser build. This module
 * keeps the exact `Alert.alert(title, message, buttons)` signature:
 *   - native -> the real system dialog
 *   - web    -> a dialog rendered by <FeedbackHost /> (components/ui/FeedbackHost)
 * and adds non-blocking toasts via `notify`.
 */

export interface AlertRequest {
  id: number;
  title: string;
  message?: string;
  buttons: AlertButton[];
  cancelable: boolean;
}

export type ToastKind = 'success' | 'error' | 'info' | 'warning';

export type ToastActionVariant = 'primary' | 'outline' | 'secondary' | 'ghost' | 'danger';

export interface ToastAction {
  label: string;
  onPress: () => void;
  /** Semantic icon name (resolved safely via Icon registry in `<Toast />`). */
  icon?: string;
  variant?: ToastActionVariant;
  /** Auto-dismiss the toast after invoking `onPress`. Defaults to `true`. */
  dismissOnPress?: boolean;
}

export interface ToastOptions {
  /** Explicit short heading. When set, `message` acts as supporting description unless `description` is also set. */
  title?: string;
  /** Explicit supporting body copy rendered below the title. */
  description?: string;
  /** Optional semantic icon override (falls back to the toast kind's default icon). */
  icon?: string;
  durationMs?: number;
  traceId?: string;
  action?: ToastAction;
  secondaryAction?: ToastAction;
}

export interface ToastRequest {
  id: number;
  kind: ToastKind;
  message: string;
  title?: string;
  description?: string;
  icon?: string;
  durationMs: number;
  traceId?: string;
  action?: ToastAction;
  secondaryAction?: ToastAction;
}

type FeedbackState = { alerts: AlertRequest[]; toasts: ToastRequest[] };

let nextId = 1;
let state: FeedbackState = { alerts: [], toasts: [] };
const listeners = new Set<() => void>();

function emit(next: FeedbackState) {
  state = next;
  listeners.forEach((l) => l());
}

export function subscribeFeedback(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getFeedbackState(): FeedbackState {
  return state;
}

export function dismissAlert(id: number) {
  emit({ ...state, alerts: state.alerts.filter((a) => a.id !== id) });
}

export function dismissToast(id: number) {
  emit({ ...state, toasts: state.toasts.filter((t) => t.id !== id) });
}

export function dismissAllToasts() {
  if (state.toasts.length === 0) return;
  emit({ ...state, toasts: [] });
}

export function resetFeedbackState() {
  state = { alerts: [], toasts: [] };
  emit(state);
}

function sanitizeToastMessage(raw: string): string {
  // Collapse accidental double periods like "Santos-Audit, Maria C.." while preserving ellipses "..."
  return (raw || '').replace(/(?<!\.)\.{2}(?!\.)/g, '.').trim();
}

function showToast(
  kind: ToastKind,
  rawMessage: string,
  options?: number | ToastOptions | string
) {
  const sanitizedMessage = sanitizeToastMessage(rawMessage);
  let durationMs = kind === 'error' ? 10000 : 4000;
  let traceId: string | undefined;
  let action: ToastAction | undefined;
  let secondaryAction: ToastAction | undefined;
  let title: string | undefined;
  let description: string | undefined;
  let icon: string | undefined;

  if (typeof options === 'number') {
    durationMs = options;
  } else if (typeof options === 'string') {
    traceId = options;
  } else if (options && typeof options === 'object') {
    if (typeof options.durationMs === 'number') durationMs = options.durationMs;
    if (typeof options.traceId === 'string') traceId = options.traceId;
    if (options.action) action = options.action;
    if (options.secondaryAction) secondaryAction = options.secondaryAction;
    if (typeof options.title === 'string') {
      const cleanTitle = sanitizeToastMessage(options.title);
      if (cleanTitle) title = cleanTitle;
    }
    if (typeof options.description === 'string') {
      const cleanDesc = sanitizeToastMessage(options.description);
      if (cleanDesc) description = cleanDesc;
    }
    if (typeof options.icon === 'string' && options.icon.trim()) {
      icon = options.icon.trim();
    }
  }

  // Always preserve a populated `message` field for 100% backward compatibility
  const message = sanitizedMessage || title || '';

  // Deduplicate identical active toast message+kind so sequential flows don't stack duplicate notifications
  const existing = state.toasts.find(
    (t) =>
      t.kind === kind &&
      t.message === message &&
      t.title === title &&
      t.description === description
  );
  if (existing) {
    return existing.id;
  }

  const id = nextId++;
  emit({
    ...state,
    toasts: [
      ...state.toasts.slice(-2),
      {
        id,
        kind,
        message,
        title,
        description,
        icon,
        durationMs,
        traceId,
        action,
        secondaryAction,
      },
    ],
  });
  return id;
}

export const notify = {
  success: (message: string, options?: number | ToastOptions) =>
    showToast('success', message, options),
  error: (message: string, options?: number | ToastOptions | string) =>
    showToast('error', message, options ?? 10000),
  info: (message: string, options?: number | ToastOptions) =>
    showToast('info', message, options),
  warning: (message: string, options?: number | ToastOptions) =>
    showToast('warning', message, options),
  dismiss: (id: number) => dismissToast(id),
  dismissAll: () => dismissAllToasts(),
};

export const Alert = {
  alert(title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) {
    if (Platform.OS !== 'web') {
      RNAlert.alert(title, message, buttons, options);
      return;
    }
    const resolvedButtons = buttons && buttons.length > 0 ? buttons : [{ text: 'OK' }];
    emit({
      ...state,
      alerts: [
        ...state.alerts,
        {
          id: nextId++,
          title,
          message,
          buttons: resolvedButtons,
          cancelable: options?.cancelable !== false,
        },
      ],
    });
  },
};
