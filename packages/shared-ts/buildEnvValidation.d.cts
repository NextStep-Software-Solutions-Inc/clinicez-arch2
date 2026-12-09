export function isPlaceholderHost(hostname: string): boolean;
export function validateApexDomainValue(raw: string | undefined | null, varName: string): string;
export function validateHttpUrlValue(
  raw: string | undefined | null,
  varName: string,
  options?: { allowSameOriginRoot?: boolean }
): string;
export function validateSubdomainLabelValue(raw: string | undefined | null, varName: string): string;
export function validateSubdomainListValue(
  raw: string | undefined | null,
  varName: string,
  requiredMember?: string
): string[];
export function validateClinicAppBuildEnv(env: Record<string, string | undefined>): void;
export function validatePatientAppBuildEnv(env: Record<string, string | undefined>): void;
