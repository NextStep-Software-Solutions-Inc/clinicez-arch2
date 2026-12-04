import { getPortalApiUrl, MissingEnvironmentVariableError } from "@/utils/domain";
import { preflightInvite, type PreflightInviteResult } from "./preflightInvite";

/** Runs invite preflight on the server using the explicitly configured portal-api URL. */
export async function preflightInviteOnServer(
  inviteToken: string
): Promise<PreflightInviteResult> {
  try {
    const portalApiUrl = getPortalApiUrl();
    return await preflightInvite(inviteToken, portalApiUrl);
  } catch (err: unknown) {
    if (err instanceof MissingEnvironmentVariableError) {
      console.error("[preflightInviteOnServer] Configuration error:", err.message);
    }
    return { outcome: "unknown" };
  }
}
