import { Platform } from 'react-native';

/**
 * Cross-platform clipboard write helper.
 * Supports Web Clipboard API, falls back to `document.execCommand('copy')` for
 * non-HTTPS on-premise LAN clinic deployments where `navigator.clipboard` is undefined,
 * and lazy-loads `expo-clipboard` on native iOS/Android so Web bundles and Bun test runners
 * never pull in native `expo-modules-core` eagerly.
 */
export async function copyTextToClipboard(value: string): Promise<boolean> {
  const normalized = value ?? '';
  if (!normalized) return false;

  try {
    if (Platform.OS === 'web') {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(normalized);
          return true;
        } catch {
          // Fall through to execCommand fallback (e.g., insecure HTTP LAN origin or focus restriction)
        }
      }

      if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const textarea = document.createElement('textarea');
        textarea.value = normalized;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.top = '-9999px';
        textarea.style.left = '-9999px';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        try {
          textarea.focus();
          textarea.select();
          const copied = typeof document.execCommand === 'function' && document.execCommand('copy');
          if (copied) return true;
        } finally {
          document.body.removeChild(textarea);
        }
      }
      return false;
    }

    const Clipboard = await import('expo-clipboard');
    if (typeof Clipboard?.setStringAsync === 'function') {
      await Clipboard.setStringAsync(normalized);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
