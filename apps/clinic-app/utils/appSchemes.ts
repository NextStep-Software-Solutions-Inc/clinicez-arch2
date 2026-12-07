/**
 * Resolves configured custom deep-link schemes from Expo app config (`Constants.expoConfig?.scheme`)
 * and optional `EXPO_PUBLIC_APP_SCHEME`, with zero hardcoded fallback scheme literals.
 */
export function getConfiguredAppSchemes(): string[] {
  const schemes = new Set<string>();

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Constants = require('expo-constants')?.default ?? require('expo-constants');
    const raw = Constants?.expoConfig?.scheme;
    if (typeof raw === 'string' && raw.trim()) {
      schemes.add(raw.trim().toLowerCase());
    } else if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item === 'string' && item.trim()) {
          schemes.add(item.trim().toLowerCase());
        }
      }
    }
  } catch {
    // Ignored in pure Node/Bun test environments where expo-constants is unavailable
  }

  const envScheme =
    typeof process !== 'undefined' ? process.env?.EXPO_PUBLIC_APP_SCHEME?.trim() : undefined;
  if (envScheme) {
    schemes.add(envScheme.toLowerCase());
  }

  return Array.from(schemes);
}

export function getLinkingPrefixes(): string[] {
  return getConfiguredAppSchemes().map((scheme) => `${scheme}://`);
}
