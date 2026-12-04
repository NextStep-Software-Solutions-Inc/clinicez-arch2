import { joinApiUrl } from "@shared/safe";
import { getPortalApiUrl, MissingEnvironmentVariableError } from "@/utils/domain";
import { PublicQueueDisplayData } from "@/components/queue-display/types";

export interface QueueDisplayQueryParams {
  tenantSlug?: string;
  facilitySlug?: string;
  clinicId?: string;
  pin?: string;
}

export const queueDisplayService = {
  /**
   * Fetches the public queue display board data from portal-api.
   * Strips all PHI, returning only active serving tickets and upcoming tickets.
   */
  getDisplayData: async (
    params: QueueDisplayQueryParams
  ): Promise<{ success: boolean; data?: PublicQueueDisplayData; message?: string }> => {
    let endpoint = "/public/queue/display";
    const searchParams = new URLSearchParams();

    if (params.pin) {
      searchParams.set("pin", params.pin);
    }

    if (params.tenantSlug && params.facilitySlug) {
      endpoint = `/public/queue/display/${encodeURIComponent(params.tenantSlug)}/${encodeURIComponent(params.facilitySlug)}`;
    } else {
      if (params.tenantSlug) searchParams.set("tenantSlug", params.tenantSlug);
      if (params.facilitySlug) searchParams.set("facilitySlug", params.facilitySlug);
      if (params.clinicId) searchParams.set("clinicId", params.clinicId);
    }

    searchParams.set("_t", Date.now().toString());
    const queryStr = searchParams.toString();
    if (queryStr) {
      endpoint = `${endpoint}?${queryStr}`;
    }

    try {
      const portalApiUrl = getPortalApiUrl();
      const targetUrl = joinApiUrl(portalApiUrl, endpoint);
      const headers: Record<string, string> = {
        Accept: "application/json",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        Pragma: "no-cache",
      };
      if (params.pin) {
        headers["X-Queue-Pin"] = params.pin;
      }

      const res = await fetch(targetUrl, {
        cache: "no-store",
        headers,
      });

      const json = await res.json().catch(() => ({}));
      if (res.ok && (json.succeeded || json.success || json.data)) {
        return { success: true, data: json.data || json };
      }
      return {
        success: false,
        message: json.message || "Failed to load queue display data.",
      };
    } catch (err: unknown) {
      if (err instanceof MissingEnvironmentVariableError) {
        console.error("[queueDisplayService] Configuration error:", err.message);
      }
      return {
        success: false,
        message:
          err instanceof Error && err.message
            ? err.message
            : "Network error loading queue display.",
      };
    }
  },
};
