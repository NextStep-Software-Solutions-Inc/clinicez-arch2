import {
  useClinicNotificationsStore,
  useOptionalClinicNotificationsContext,
  type ClinicNotificationsContextValue,
} from '../context/ClinicNotificationsContext';

export interface UseClinicNotificationsOptions {
  pollingIntervalMs?: number;
  autoPoll?: boolean;
}

export type UseClinicNotificationsReturn = ClinicNotificationsContextValue;

/**
 * Consumes the app-wide singleton ClinicNotificationsProvider when mounted inside it
 * (eliminating multi-tab polling storms and duplicate STAT chimes).
 * Falls back to an isolated local notification store with the same hardened semantics
 * when invoked outside the provider (e.g. in standalone unit tests).
 */
export function useClinicNotifications(
  options: UseClinicNotificationsOptions = {}
): UseClinicNotificationsReturn {
  const shared = useOptionalClinicNotificationsContext();
  const local = useClinicNotificationsStore({
    pollingIntervalMs: options.pollingIntervalMs,
    autoPoll: options.autoPoll,
    enabled: shared === null,
    hostedDrawer: false,
  });

  return shared ?? local;
}
