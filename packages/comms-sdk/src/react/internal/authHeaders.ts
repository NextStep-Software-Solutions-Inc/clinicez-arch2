import { CommsTicketResponse } from '../types';

const inFlightGetsByClient = new WeakMap<object, Map<string, Promise<unknown>>>();

/**
 * Coalesces identical concurrent in-flight GET requests scoped to a Comms client instance.
 * Entries are removed as soon as the promise settles so sequential refreshes always hit the network.
 */
export function coalesceCommsGet<T>(
  scopeObj: object | null | undefined,
  key: string,
  fetcher: () => Promise<T>
): Promise<T> {
  if (!scopeObj || typeof scopeObj !== 'object') {
    return fetcher();
  }
  let clientMap = inFlightGetsByClient.get(scopeObj);
  if (!clientMap) {
    clientMap = new Map<string, Promise<unknown>>();
    inFlightGetsByClient.set(scopeObj, clientMap);
  }
  const existing = clientMap.get(key);
  if (existing) {
    return existing as Promise<T>;
  }
  const promise = Promise.resolve()
    .then(() => fetcher())
    .finally(() => {
      const current = clientMap?.get(key);
      if (current === promise) {
        clientMap?.delete(key);
      }
    });
  clientMap.set(key, promise);
  return promise;
}

/**
 * Resolves Bearer authentication headers from the active ticket, refreshing once if absent.
 */
export async function resolveCommsAuthHeaders(
  activeTicket: CommsTicketResponse | null,
  refreshTicket?: () => Promise<CommsTicketResponse>
): Promise<Record<string, string>> {
  let ticket = activeTicket?.ticket;
  if (!ticket && refreshTicket) {
    try {
      const refreshed = await refreshTicket();
      ticket = refreshed?.ticket;
    } catch {
      // Non-blocking: caller handles unauthenticated HTTP responses
    }
  }
  return {
    'Content-Type': 'application/json',
    ...(ticket ? { Authorization: `Bearer ${ticket}` } : {})
  };
}
