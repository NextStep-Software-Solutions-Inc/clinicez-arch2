import type { ShareImportState, ShareImportStatusDto } from './clinicService';
import { humanizeEnum, type StatusTone } from './labResultReview';
import { getConfiguredAppSchemes } from '../utils/appSchemes';

/**
 * Pure logic for the "scan patient QR / paste share token" flow.
 * Free of React / React Native imports so it can be unit tested with `bun test`.
 */

export const DEFAULT_SHARE_PURPOSE = 'Consultation';
export const SHARE_PURPOSE_PRESETS = [
  'Consultation',
  'Follow-Up',
  'Health Screening',
  'Lab / Diagnostics',
  'Vaccination',
  'Medical Certificate',
] as const;
export const POLL_INTERVAL_MS = 2000;
export const POLL_TIMEOUT_MS = 60_000;

const MIN_TOKEN_LENGTH = 8;
const MAX_TOKEN_LENGTH = 1024;
const TOKEN_QUERY_KEYS = ['shareToken', 'sharetoken', 'token', 't'];
const BASE64URL_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64UrlUtf8(segment: string): string | null {
  if (!segment || !BASE64URL_SEGMENT_RE.test(segment)) return null;
  const standard = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (standard.length % 4)) % 4;
  const padded = standard + '='.repeat(padLen);

  try {
    if (typeof atob === 'function') {
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      if (typeof TextDecoder === 'function') {
        return new TextDecoder().decode(bytes);
      }
      return binary;
    }

    // Pure-JS fallback for environments without global atob
    const bytes: number[] = [];
    for (let i = 0; i < padded.length; i += 4) {
      const a = BASE64_ALPHABET.indexOf(padded[i]);
      const b = BASE64_ALPHABET.indexOf(padded[i + 1]);
      const c = padded[i + 2] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 2]);
      const d = padded[i + 3] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 3]);
      if (a < 0 || b < 0 || (padded[i + 2] !== '=' && c < 0) || (padded[i + 3] !== '=' && d < 0)) {
        return null;
      }
      bytes.push((a << 2) | (b >> 4));
      if (c >= 0) bytes.push(((b & 15) << 4) | (c >> 2));
      if (d >= 0) bytes.push(((c & 3) << 6) | d);
    }
    if (typeof TextDecoder === 'function') {
      return new TextDecoder().decode(new Uint8Array(bytes));
    }
    return String.fromCharCode(...bytes);
  } catch {
    return null;
  }
}

/**
 * Strictly validates Clinic EZ's signed share token wire format (`base64url(jsonPayload).base64url(hmacSha256)`),
 * matching `ShareTokenService` on `patient-api` (`{ v, jti, pid, sc, exp }`).
 */
export function isValidSignedShareToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const trimmed = token.trim();
  if (trimmed.length < 32 || trimmed.length > MAX_TOKEN_LENGTH) return false;
  const parts = trimmed.split('.');
  if (parts.length !== 2) return false;
  const [payloadSegment, sigSegment] = parts;
  if (!payloadSegment || !sigSegment) return false;
  // HMAC-SHA256 is 32 bytes => 43 base64url characters (accept >= 32 for forward compatibility)
  if (sigSegment.length < 32 || !BASE64URL_SEGMENT_RE.test(sigSegment)) return false;

  const decoded = decodeBase64UrlUtf8(payloadSegment);
  if (!decoded) return false;

  try {
    const parsed: unknown = JSON.parse(decoded);
    if (!parsed || typeof parsed !== 'object') return false;
    const record = parsed as Record<string, unknown>;
    return (
      typeof record.v === 'number' &&
      record.v >= 1 &&
      typeof record.jti === 'string' &&
      record.jti.length >= 8 &&
      typeof record.pid === 'string' &&
      record.pid.length >= 8 &&
      typeof record.sc === 'number' &&
      record.sc > 0 &&
      typeof record.exp === 'number' &&
      record.exp > 0
    );
  } catch {
    return false;
  }
}

/**
 * Returns true only when `input` is a strictly valid Clinic EZ share token, Clinic EZ share link,
 * or JSON share payload suitable for automatic verification without clicking a button.
 * Prevents arbitrary URLs (e.g. https://google.com) or random pasted text from triggering backend requests.
 */
export function isAutoVerifyShareToken(input: string | null | undefined): boolean {
  if (!input) return false;
  const trimmed = input.trim();
  if (!trimmed) return false;

  // 1. Direct signed Clinic EZ token: base64url(payload).base64url(hmac)
  if (isValidSignedShareToken(trimmed)) return true;

  // 2. Explicit JSON payload carrying a valid share token
  if (trimmed.startsWith('{')) {
    const fromJsonToken = fromJson(trimmed)?.trim() ?? null;
    if (!fromJsonToken) return false;
    return isValidSignedShareToken(fromJsonToken) || /^tok_[A-Za-z0-9_-]{8,}$/.test(fromJsonToken);
  }

  // 3. Explicit Clinic EZ share link (`clinicez://...` or `http(s)://...` with share token query or `/share/<token>` path)
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const protocol = url.protocol.toLowerCase();

      // Custom app scheme(s): <scheme>://share/<token> or <scheme>://<token>
      const allowedSchemes = new Set(['clinicez:', ...getConfiguredAppSchemes().map((s) => `${s}:`)]);
      if (allowedSchemes.has(protocol)) {
        const extracted = fromUrl(trimmed)?.trim() ?? null;
        return Boolean(
          extracted && (isValidSignedShareToken(extracted) || /^tok_[A-Za-z0-9_-]{8,}$/.test(extracted))
        );
      }

      // HTTP(S) link: must either carry a recognized share token query param or `/share/<token>` path
      if (protocol === 'http:' || protocol === 'https:') {
        for (const key of TOKEN_QUERY_KEYS) {
          const val = url.searchParams.get(key)?.trim();
          if (val && (isValidSignedShareToken(val) || /^tok_[A-Za-z0-9_-]{8,}$/.test(val))) {
            return true;
          }
        }
        const segments = url.pathname.split('/').filter(Boolean);
        if (segments.length >= 2 && segments[segments.length - 2].toLowerCase() === 'share') {
          const last = decodeURIComponent(segments[segments.length - 1]).trim();
          return isValidSignedShareToken(last) || /^tok_[A-Za-z0-9_-]{8,}$/.test(last);
        }
      }
      return false;
    } catch {
      return false;
    }
  }

  return false;
}

function isPlausibleToken(value: string): boolean {
  // Visible ASCII only: keyboard-wedge scanners can append Enter/Tab, and pastes pick up stray whitespace.
  if (value.length < MIN_TOKEN_LENGTH || value.length > MAX_TOKEN_LENGTH || !/^[\x21-\x7e]+$/.test(value)) {
    return false;
  }
  // Tokens without dots should not match short one-time codes or Clinic EZ IDs
  if (!value.includes('.')) {
    const clean = value.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    if (clean.length === 8 && /^[0-9A-Z]{8}$/.test(clean)) {
      return false;
    }
    if ((clean.length === 10 || clean.length === 8) && clean.startsWith('CE')) {
      return false;
    }
  }
  return true;
}

function fromJson(text: string): string | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      for (const key of ['shareToken', 'token', 't']) {
        const value = record[key];
        if (typeof value === 'string') return value;
      }
    }
  } catch {
    // not JSON, fall through
  }
  return null;
}

function fromUrl(text: string): string | null {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return null;
  try {
    const url = new URL(text);
    for (const key of TOKEN_QUERY_KEYS) {
      const value = url.searchParams.get(key);
      if (value) return value;
    }
    const segments = url.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    if (last) return decodeURIComponent(last);
    // Custom schemes such as clinicez://<token> keep the token in the host.
    return url.host || null;
  } catch {
    return null;
  }
}

/**
 * Extracts the share token from whatever a scanner or paste produced: the bare token, a URL carrying it
 * (query `token` / `shareToken` or last path segment) or a small JSON payload. Returns null when nothing
 * that looks like a token is found.
 */
export function normalizeShareToken(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  const candidate = trimmed.startsWith('{') ? fromJson(trimmed) : (fromUrl(trimmed) ?? trimmed);
  if (candidate === null) return null;
  const token = candidate.trim();
  return isPlausibleToken(token) ? token : null;
}

/**
 * Normalizes a patient's Clinic EZ ID (e.g. "CE-ABCD-1234", "ce-abcd-1234", "abcd-1234", "ceabcd1234")
 * to the canonical format "CE-XXXX-XXXX".
 */
export function normalizeClinicEzId(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim().toUpperCase();
  if (!trimmed) return null;

  const clean = trimmed.replace(/[^0-9A-Z]/g, '');
  const withoutPrefix = clean.startsWith('CE') ? clean.slice(2) : clean;

  if (withoutPrefix.length === 8) {
    return `CE-${withoutPrefix.slice(0, 4)}-${withoutPrefix.slice(4, 8)}`;
  }
  return null;
}

/**
 * Canonical 31-character alphabet used by `patient-api` `ShareCodeService.cs`.
 * Excludes visually ambiguous characters (`0`, `O`, `1`, `I`, `L`).
 */
export const SHARE_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * Returns the deduplicated list of ambiguous characters (`0`, `O`, `1`, `I`, `L`)
 * found in a share code input, or an empty array when every character belongs to
 * the `ShareCodeService` alphabet.
 */
export function findAmbiguousShareCodeChars(input: string | null | undefined): string[] {
  if (!input) return [];
  const clean = input.trim().toUpperCase().replace(/[^0-9A-Z]/g, '');
  const found: string[] = [];
  for (const ch of clean) {
    if (!SHARE_CODE_ALPHABET.includes(ch) && !found.includes(ch)) {
      found.push(ch);
    }
  }
  return found;
}

/**
 * Builds an actionable warning message when a typed share code includes
 * excluded ambiguous characters (`0`, `O`, `1`, `I`, `L`), or returns `null`.
 */
export function formatAmbiguousShareCodeWarning(input: string | null | undefined): string | null {
  const ambiguous = findAmbiguousShareCodeChars(input);
  if (ambiguous.length === 0) return null;
  return `One-time codes never use ${ambiguous.join(', ')} (0, O, 1, I, L are excluded to avoid typos). Check the code on the patient's screen.`;
}

/**
 * Normalizes an 8-character one-time share code (e.g. "ABCD-EFGH", "abcd-efgh", "abcdefgh", "abcd efgh")
 * to the canonical format "XXXX-XXXX".
 */
export function normalizeShareCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim().toUpperCase();
  if (!trimmed) return null;

  const clean = trimmed.replace(/[^0-9A-Z]/g, '');
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4, 8)}`;
  }
  return null;
}

/**
 * Returns true only when `input` is a complete 8-character share code AND every
 * character belongs to the `ShareCodeService` alphabet (no ambiguous 0/O/1/I/L).
 * Guards automatic verification so typos do not burn facility rate-limit slots.
 */
export function isAutoVerifyShareCode(input: string | null | undefined): boolean {
  const normalized = normalizeShareCode(input);
  if (!normalized) return false;
  return findAmbiguousShareCodeChars(normalized).length === 0;
}

export interface SmartShareInputResult {
  clinicEzId?: string;
  code?: string;
  token?: string;
}

/**
 * Smartly parses clipboard or pasted share input:
 * - Labeled pairs: "Clinic EZ ID: CE-ABCD-1234 | Code: WXYZ-5678"
 * - Delimited pairs: "CE-ABCD-1234, WXYZ-5678", "CE-ABCD-1234 / WXYZ-5678", "CE-ABCD-1234:WXYZ-5678"
 * - Bare Clinic EZ ID: "CE-ABCD-1234"
 * - Bare Share Code: "WXYZ-5678" or "CE42-7890"
 * - Full QR token, URL, or JSON: "https://... or tok_..."
 */
export function parseSmartShareInput(input: string | null | undefined): SmartShareInputResult | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  // 1. Check for labeled format e.g. "Clinic EZ ID: CE-ABCD-1234 | Code: WXYZ-5678"
  // Using \b word boundaries prevents false positives on words like "Valid:" or "Fluid:"
  const idMatch = trimmed.match(/\b(?:clinicez\s*id|clinic\s*ez\s*id|clinicez|clinic\s*ez|patient\s*id|id)\b\s*[:=]\s*([a-zA-Z0-9-]+)/i);
  const codeMatch = trimmed.match(/\b(?:one-time\s*code|share\s*code|code)\b\s*[:=]\s*([a-zA-Z0-9-]+)/i);

  if (idMatch || codeMatch) {
    const parsedId = idMatch ? normalizeClinicEzId(idMatch[1]) : null;
    const parsedCode = codeMatch ? normalizeShareCode(codeMatch[1]) : null;
    if (parsedId || parsedCode) {
      return {
        ...(parsedId ? { clinicEzId: parsedId } : {}),
        ...(parsedCode ? { code: parsedCode } : {}),
      };
    }
  }

  // 2. Check for delimiter-separated values: e.g. "CE-ABCD-1234 | WXYZ-5678", "CE-ABCD-1234, WXYZ-5678", "CE-ABCD-1234:WXYZ-5678", "CE-ABCD-1234 / WXYZ-5678"
  const parts = trimmed.split(/[\s|,\n\r;/:]+|\s+-\s+/).filter(Boolean);
  if (parts.length >= 2) {
    // Priority 1: A token explicitly starting with CE (10 chars, e.g. CE-ABCD-1234)
    const idToken = parts.find((p) => {
      const clean = p.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
      return clean.startsWith('CE') && clean.length === 10;
    });

    const codeToken = idToken
      ? parts.find((p) => p !== idToken && normalizeShareCode(p) !== null)
      : undefined;

    if (idToken && codeToken) {
      const parsedId = normalizeClinicEzId(idToken);
      const parsedCode = normalizeShareCode(codeToken);
      if (parsedId && parsedCode) {
        return { clinicEzId: parsedId, code: parsedCode };
      }
    }

    // Priority 2: If neither has explicit CE, check if the first is ID and second is code, or vice versa
    if (parts.length === 2) {
      const idFirst = normalizeClinicEzId(parts[0]);
      const codeSecond = normalizeShareCode(parts[1]);
      if (idFirst && codeSecond) {
        return { clinicEzId: idFirst, code: codeSecond };
      }

      const codeFirst = normalizeShareCode(parts[0]);
      const idSecond = normalizeClinicEzId(parts[1]);
      if (codeFirst && idSecond) {
        return { clinicEzId: idSecond, code: codeFirst };
      }
    }
  }

  // 3. Check if the entire string is a Clinic EZ ID (has CE prefix and 10 alphanumeric characters)
  const directId = normalizeClinicEzId(trimmed);
  const cleanTrimmed = trimmed.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  if (directId && !trimmed.includes('.') && cleanTrimmed.startsWith('CE') && cleanTrimmed.length === 10) {
    return { clinicEzId: directId };
  }

  // 4. Check if the entire string is an 8-character Share Code (e.g. "WXYZ-5678" or "CE42-7890")
  // Do NOT misclassify an explicit "CE-" / "CE " prefixed partial Clinic EZ ID (e.g. "CE-ABCD-12") as a share code.
  const hasExplicitCePrefix = /^CE[\s-]/i.test(trimmed);
  const directCode = hasExplicitCePrefix ? null : normalizeShareCode(trimmed);
  if (directCode && !trimmed.includes('.')) {
    return { code: directCode };
  }

  // If it's an 8-character string without CE prefix that wasn't matched as a code:
  if (directId && !trimmed.includes('.')) {
    return { clinicEzId: directId };
  }

  // 5. Check if it's a Share Token
  const token = normalizeShareToken(trimmed);
  if (token) {
    return { token };
  }

  return null;
}

export function isTerminalShareStatus(status: ShareImportState | string): boolean {
  return status === 'Imported' || status === 'Denied' || status === 'Failed';
}

export type PollDecision = 'continue' | 'stop' | 'timeout';

/** Decide what the poller does after receiving `status` once `elapsedMs` have passed since polling began. */
export function decidePoll(status: ShareImportState | string | null, elapsedMs: number): PollDecision {
  if (status !== null && isTerminalShareStatus(status)) return 'stop';
  if (elapsedMs >= POLL_TIMEOUT_MS) return 'timeout';
  return 'continue';
}

const SCOPE_LABELS: Record<string, string> = {
  Demographics: 'Demographics',
  GovernmentIds: 'Government IDs',
  Addresses: 'Addresses',
  EmergencyContacts: 'Emergency Contacts',
  Allergies: 'Allergies',
  Medications: 'Medications',
  Conditions: 'Conditions',
  SurgicalHistory: 'Surgical History',
  FamilyHistory: 'Family History',
  SocialHistory: 'Social & Lifestyle',
  Disabilities: 'Disabilities & Accessibility',
  TravelHistory: 'Travel History',
  ReproductiveHealth: 'Reproductive Health',
  MentalHealth: 'Mental Health',
  DentalVision: 'Dental & Vision',
  Immunizations: 'Immunizations',
  LabResults: 'Lab results',
  ImagingResults: 'Imaging Results',
  Prescriptions: 'Prescriptions',
  Vitals: 'Vitals',
  Consultations: 'Past Consultations',
  PhysicalExams: 'Physical Exams',
  NcdQuestionnaire: 'NCD Risk Profile',
  ClinicalAssessments: 'Clinical Assessments',
};

export function scopeLabel(scope: string): string {
  return SCOPE_LABELS[scope] ?? humanizeEnum(scope);
}

/** Labels for the granted scopes, de-duplicated; the API may serialize a flags value as "A, B". */
export function scopeLabels(scopes: ReadonlyArray<string> | null | undefined): string[] {
  const names = (scopes ?? []).flatMap((s) => s.split(',')).map((s) => s.trim()).filter(Boolean);
  return Array.from(new Set(names)).map(scopeLabel);
}

export interface ShareStatusDisplay {
  title: string;
  tone: StatusTone;
  /** Reason shown for Denied / Failed, with a fallback when the server gave none. */
  detail: string | null;
}

export function describeShareStatus(
  dto: Pick<ShareImportStatusDto, 'status' | 'denialReason'>,
): ShareStatusDisplay {
  const reason = dto.denialReason?.trim() || null;
  switch (dto.status) {
    case 'Imported':
      return { title: 'Patient imported', tone: 'success', detail: null };
    case 'Denied':
      return { title: 'Access denied', tone: 'danger', detail: reason ?? 'The patient did not grant access for this request.' };
    case 'Failed':
      return { title: 'Import failed', tone: 'danger', detail: reason ?? 'The record could not be imported. Try scanning again.' };
    case 'Pending':
    default:
      return { title: 'Waiting for the patient record', tone: 'info', detail: null };
  }
}

export type RedeemMode = 'token' | 'code';

export interface RedeemInput {
  mode?: RedeemMode;
  token?: string;
  clinicEzId?: string;
  code?: string;
  purpose: string;
  addToQueue: boolean;
  chiefComplaint: string;
}

export type RedeemRequestResult =
  | {
      ok: true;
      request: {
        shareToken?: string;
        clinicEzId?: string;
        code?: string;
        purpose: string;
        addToQueue: boolean;
        chiefComplaint?: string;
      };
    }
  | { ok: false; error: string };

/**
 * Live input mask for Clinic EZ ID while staff type: uppercases and auto-inserts hyphens
 * toward "CE-XXXX-XXXX" without fighting backspace.
 */
export function formatClinicEzIdInput(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (!clean) return '';

  if (clean.startsWith('CE')) {
    const body = clean.slice(2, 10);
    if (body.length === 0) {
      return raw.trim().endsWith('-') ? 'CE-' : 'CE';
    }
    if (body.length <= 4) {
      return `CE-${body}`;
    }
    return `CE-${body.slice(0, 4)}-${body.slice(4, 8)}`;
  }

  if (clean === 'C') return 'C';

  // User typed the 8-character body without the CE prefix
  const body = clean.slice(0, 8);
  if (body.length <= 4) return body;
  return `${body.slice(0, 4)}-${body.slice(4, 8)}`;
}

/**
 * Live input mask for 8-character one-time share code: uppercases, caps at 8 alphanumeric chars,
 * and auto-inserts a hyphen into "XXXX-XXXX".
 */
export function formatShareCodeInput(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 8);
  if (clean.length <= 4) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(4, 8)}`;
}

/**
 * Returns true only when the active mode has enough valid input to redeem without a client validation error.
 */
export function isRedeemReady(input: {
  mode: RedeemMode;
  token: string;
  clinicEzId: string;
  code: string;
}): boolean {
  if (input.mode === 'code') {
    return normalizeClinicEzId(input.clinicEzId) !== null && normalizeShareCode(input.code) !== null;
  }
  if (normalizeShareToken(input.token) !== null) {
    return true;
  }
  const parsed = parseSmartShareInput(input.token);
  return Boolean(parsed?.token || (parsed?.clinicEzId && parsed?.code));
}

/** Validates form input and builds the redeem request body. The chief complaint only applies when queuing. */
export function buildRedeemRequest(input: RedeemInput): RedeemRequestResult {
  const isCodeMode =
    input.mode === 'code' || (!input.mode && !input.token && (Boolean(input.clinicEzId) || Boolean(input.code)));
  const purpose = input.purpose.trim() || DEFAULT_SHARE_PURPOSE;
  const complaint = input.chiefComplaint.trim();

  if (isCodeMode) {
    const clinicEzId = normalizeClinicEzId(input.clinicEzId);
    const code = normalizeShareCode(input.code);

    if (!clinicEzId && !code) {
      return { ok: false, error: "Enter the patient's Clinic EZ ID and one-time code." };
    }
    if (!clinicEzId) {
      return { ok: false, error: 'Enter a valid Clinic EZ ID (e.g. CE-ABCD-1234).' };
    }
    if (!code) {
      return { ok: false, error: 'Enter a valid 8-character one-time code (e.g. ABCD-EFGH).' };
    }

    return {
      ok: true,
      request: {
        clinicEzId,
        code,
        purpose,
        addToQueue: input.addToQueue,
        ...(input.addToQueue && complaint ? { chiefComplaint: complaint } : {}),
      },
    };
  }

  const shareToken = normalizeShareToken(input.token);
  if (!shareToken) {
    if (normalizeShareCode(input.token) || normalizeClinicEzId(input.token)) {
      return { ok: false, error: 'This looks like a one-time code or Clinic EZ ID. Switch to One-Time Code mode to enter it.' };
    }
    return { ok: false, error: 'Scan the patient QR code or paste a valid share token.' };
  }

  return {
    ok: true,
    request: {
      shareToken,
      purpose,
      addToQueue: input.addToQueue,
      ...(input.addToQueue && complaint ? { chiefComplaint: complaint } : {}),
    },
  };
}
