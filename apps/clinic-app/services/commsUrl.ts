import { joinApiUrl } from '@shared/safe';
import { getSetting } from './runtimeConfig';

export function getCommsApiBaseUrl(): string {
  const commsUrl = getSetting('EXPO_PUBLIC_COMMS_API_URL') || process.env.EXPO_PUBLIC_COMMS_API_URL;
  if (commsUrl && commsUrl.trim()) {
    return commsUrl.trim().replace(/\/+$/, '');
  }
  throw new Error('EXPO_PUBLIC_COMMS_API_URL is required and must be configured in environment variables or runtime settings.');
}

/**
 * Resolves a versioned comms API endpoint URL without manual trailing-slash stripping or prefix duplication.
 */
export function commsApiUrl(path: string): string {
  return joinApiUrl(getCommsApiBaseUrl(), path);
}
