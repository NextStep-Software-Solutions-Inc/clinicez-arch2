export interface ParsedClaimTokenPayload {
  version?: number;
  joinRequestId?: string;
  tenantSlug?: string;
  facilitySlug?: string;
  facilityId?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  dateOfBirth?: string;
  memberType?: "MM" | "DD";
  issuedAtUnix?: number;
  expiresAtUnix?: number;
}

/**
 * Decodes the payload segment of a Clinic EZ claim token (`<base64url>.<sig>`).
 * Supports both compact wire-format keys emitted by `ClaimTokenService.WirePayload`
 * (`v`, `jti`, `tslug`, `fslug`, `fid`, `email`, `fn`, `ln`, `dob`, `mt`, `iat`, `exp`)
 * and PascalCase keys for backward compatibility.
 */
export function parseClaimTokenPayload(token: string): ParsedClaimTokenPayload | null {
  try {
    const parts = token.split(".");
    if (parts.length < 2 || !parts[0]) return null;
    const base64 = parts[0].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const jsonStr = Buffer.from(padded, "base64").toString("utf-8");
    const raw = JSON.parse(jsonStr) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

    const str = (compact: string, pascal: string): string | undefined => {
      const val = raw[compact] ?? raw[pascal];
      return typeof val === "string" && val.trim().length > 0 ? val : undefined;
    };

    const num = (compact: string, pascal: string): number | undefined => {
      const val = raw[compact] ?? raw[pascal];
      return typeof val === "number" && Number.isFinite(val) ? val : undefined;
    };

    const rawMemberType = str("mt", "MemberType");
    const memberType =
      rawMemberType === "MM" || rawMemberType === "DD" ? rawMemberType : undefined;

    return {
      version: num("v", "Version"),
      joinRequestId: str("jti", "JoinRequestId"),
      tenantSlug: str("tslug", "TenantSlug"),
      facilitySlug: str("fslug", "FacilitySlug"),
      facilityId: str("fid", "FacilityId"),
      email: str("email", "Email"),
      firstName: str("fn", "FirstName"),
      lastName: str("ln", "LastName"),
      dateOfBirth: str("dob", "DateOfBirth"),
      memberType,
      issuedAtUnix: num("iat", "IssuedAtUnix"),
      expiresAtUnix: num("exp", "ExpiresAtUnix"),
    };
  } catch {
    return null;
  }
}
