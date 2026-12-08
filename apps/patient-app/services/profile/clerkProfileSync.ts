export interface ClerkUserLike {
  firstName?: string | null;
  lastName?: string | null;
  update?: (params: { firstName?: string; lastName?: string }) => Promise<unknown>;
}

export interface AuthoritativePatientProfile {
  firstName?: string | null;
  lastName?: string | null;
}

/**
 * Returns true when the stored patient first name is real demographic data
 * rather than an empty string, JIT fallback `'Patient'`, or raw email address.
 */
export function isMeaningfulProfileFirstName(firstName: string | null | undefined): boolean {
  const clean = firstName?.trim() ?? '';
  if (!clean) return false;
  if (clean.toLowerCase() === 'patient') return false;
  if (clean.includes('@')) return false;
  return true;
}

/**
 * Overwrites the Clerk user profile (`firstName`, `lastName`) with the patient's
 * authoritative Clinic EZ profile details when they differ. Never writes Clerk values
 * back into the patient profile.
 */
export async function syncPatientProfileToClerk(
  user: ClerkUserLike | null | undefined,
  profile: AuthoritativePatientProfile | null | undefined,
): Promise<boolean> {
  if (!user?.update || !profile) return false;
  const firstName = profile.firstName?.trim() ?? '';
  const lastName = profile.lastName?.trim() ?? '';
  if (!isMeaningfulProfileFirstName(firstName)) return false;

  const clerkFirst = (user.firstName ?? '').trim();
  const clerkLast = (user.lastName ?? '').trim();
  if (clerkFirst === firstName && clerkLast === lastName) return false;

  try {
    await user.update({ firstName, lastName });
    return true;
  } catch (err) {
    console.warn('[clerkProfileSync] Failed to overwrite Clerk user profile from patient record:', err);
    return false;
  }
}

export function resolveProfileDisplayName(
  profile: { firstName?: string | null; lastName?: string | null } | null | undefined,
  clerkFallback?: {
    fullName?: string | null;
    firstName?: string | null;
    lastName?: string | null;
  } | null,
  emailFallback?: string | null,
): string {
  const localName = [profile?.firstName?.trim(), profile?.lastName?.trim()]
    .filter(Boolean)
    .join(' ')
    .trim();
  if (localName) return localName;

  const clerkName =
    clerkFallback?.fullName?.trim() ||
    [clerkFallback?.firstName?.trim(), clerkFallback?.lastName?.trim()]
      .filter(Boolean)
      .join(' ')
      .trim();
  if (clerkName) return clerkName;

  return emailFallback?.trim() || 'Patient';
}

export function resolveProfileEmail(
  profileEmail: string | null | undefined,
  clerkEmail: string | null | undefined,
): string {
  return profileEmail?.trim() || clerkEmail?.trim() || '';
}

export function resolveProfileAvatar(
  profileAvatar: string | null | undefined,
  localCachedAvatar: string | null | undefined,
  clerkAvatar: string | null | undefined,
): string | null {
  return profileAvatar?.trim() || localCachedAvatar?.trim() || clerkAvatar?.trim() || null;
}
