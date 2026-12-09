import type { IconName } from '../components/ui';

export interface FormattedAuditAction {
  /** Plain-English human title (e.g. "Updated Consultation Draft"). */
  title: string;
  /** Original dotted action code (e.g. "clinical.consultation.updated"). */
  code: string;
  /** Semantic tone for subtle action indicator / icon. */
  tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
  /** Semantic Lucide icon name from ICONS registry. */
  icon: IconName;
}

export interface FormattedAuditTarget {
  /** Humanized entity noun (e.g. "Consultation"). */
  label: string;
  /** Original raw C# entity type for forensic/test traceability. */
  rawType: string;
  /** Concise ID suitable for scannable cells/cards (shortens 36-char UUIDs). */
  shortId?: string;
  /** Full unmodified ID for tooltips/drawer copy. */
  fullId?: string;
}

export interface ParsedAuditMetadataRow {
  key: string;
  label: string;
  value: string;
  beforeValue?: string;
  afterValue?: string;
  kind: 'text' | 'boolean' | 'number' | 'redactedDpa' | 'redactedSecret' | 'chips' | 'diff' | 'nested';
  chips?: string[];
  nestedRows?: ParsedAuditMetadataRow[];
}

export interface ParsedAuditMetadata {
  rows: ParsedAuditMetadataRow[];
  prettyJson: string;
  isJson: boolean;
  redactedCount: number;
  diffCount: number;
}

export interface ParsedUserAgent {
  summary: string;
  raw: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KNOWN_ACTION_TITLES: Record<string, string> = {
  'audit.log.viewed': 'Viewed Audit Log',
  'audit.log.exported': 'Exported Audit Log',
  'audit.entry.inspected': 'Inspected Audit Entry',
  'auth.login.succeeded': 'Signed In',
  'auth.login.success': 'Signed In',
  'auth.login.failed': 'Failed Sign-In Attempt',
  'auth.logout': 'Signed Out',
  'auth.pin.verified': 'Verified Staff PIN',
  'auth.pin.failed': 'Failed Staff PIN Check',
  'auth.role.changed': 'Updated Staff Role',
  'clinical.consultation.created': 'Started Consultation',
  'clinical.consultation.updated': 'Updated Consultation Draft',
  'clinical.consultation.signed': 'Signed Consultation Note',
  'clinical.consultation.amended': 'Amended Signed Consultation',
  'clinical.consultation.viewed': 'Viewed Clinical Chart',
  'clinical.vitals.recorded': 'Recorded Patient Vitals',
  'clinical.prescription.created': 'Issued Prescription',
  'clinical.prescription.dispensed': 'Dispensed Medication',
  'clinical.lab.ordered': 'Ordered Laboratory Test',
  'clinical.lab.result_recorded': 'Recorded Lab Result',
  'clinical.procedure.recorded': 'Recorded Clinical Procedure',
  'clinical.certificate.issued': 'Issued Medical Certificate',
  'clinical.referral.issued': 'Issued Referral Letter',
  'billing.invoice.created': 'Created Invoice / SOA',
  'billing.invoice.updated': 'Updated Invoice / SOA',
  'billing.invoice.voided': 'Voided Invoice',
  'billing.invoice.refunded': 'Refunded Invoice',
  'billing.payment.recorded': 'Collected Payment',
  'billing.eod.closed': 'Closed Clinic Day (EOD)',
  'billing.eod.forced': 'Force-Closed Clinic Day',
  'patient.created': 'Registered Patient',
  'patient.updated': 'Updated Patient Profile',
  'patient.viewed': 'Viewed Patient Profile',
  'patient.merged': 'Merged Patient Records',
  'patient.chart.archived': 'Archived Patient Chart',
  'patient.chart.unarchived': 'Restored Patient Chart',
  'patient.chart.merged': 'Merged Patient Charts',
  'patient.cloud_account.unlinked': 'Unlinked Patient Account',
  'queue.checked_in': 'Checked In Patient',
  'queue.completed': 'Completed Queue Visit',
  'queue.cancelled': 'Cancelled Queue Visit',
  'appointment.created': 'Booked Appointment',
  'appointment.updated': 'Updated Appointment',
  'appointment.cancelled': 'Cancelled Appointment',
  'teleconsult.recording.playback.ticket_issued': 'Issued Recording Playback Ticket',
  'teleconsult.session.started': 'Started Teleconsult Session',
  'teleconsult.session.ended': 'Ended Teleconsult Session',
  'yakap.transmittal.submitted': 'Submitted PhilHealth YAKAP Claim',
  'yakap.transmittal.rejected': 'PhilHealth YAKAP Claim Rejected',
  'yakap.enlistment.created': 'Enlisted PhilHealth YAKAP Member',
  'settings.updated': 'Updated Clinic Settings',
  'staff.created': 'Added Staff Member',
  'staff.updated': 'Updated Staff Account',
  'staff.deactivated': 'Deactivated Staff Account',
};

const KNOWN_ENTITY_LABELS: Record<string, string> = {
  ClinicAuditEntry: 'Audit Entry',
  AuditEntry: 'Audit Entry',
  ConsultationEncounter: 'Consultation',
  ClinicConsultation: 'Consultation',
  TeleconsultRecordingSession: 'Teleconsult Recording',
  TeleconsultSession: 'Teleconsult Session',
  Invoice: 'Invoice / SOA',
  PaymentRecord: 'Payment Receipt',
  Patient: 'Patient Record',
  PatientQueueItem: 'Queue Ticket',
  QueueItem: 'Queue Ticket',
  Appointment: 'Appointment',
  Prescription: 'Prescription',
  LabOrder: 'Laboratory Order',
  HealthScreening: 'Health Screening',
  ClinicRoom: 'Clinic Room',
  ClinicStaff: 'Staff Account',
  StaffMember: 'Staff Account',
  DoctorScheduleTemplate: 'Doctor Schedule',
  FacilitySettings: 'Clinic Settings',
  CustomFieldDefinition: 'Custom Field',
  ServiceItem: 'Fee Schedule Service',
};

function capitalizeWord(word: string): string {
  const lower = word.toLowerCase();
  if (lower === 'id') return 'ID';
  if (lower === 'pin') return 'PIN';
  if (lower === 'soa') return 'SOA';
  if (lower === 'or') return 'OR';
  if (lower === 'eod') return 'EOD';
  if (lower === 'icd' || lower === 'icd10') return 'ICD-10';
  if (lower === 'yakap') return 'YAKAP';
  if (lower === 'philhealth') return 'PhilHealth';
  if (lower === 'json') return 'JSON';
  if (lower === 'ip') return 'IP';
  if (lower === 'utc') return 'UTC';
  if (lower === 'pwd') return 'PWD';
  if (lower === 'atc') return 'ATC';
  if (lower === 'pan') return 'PAN';
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

export function humanizeIdentifier(raw: string): string {
  if (!raw) return '';
  const spaced = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .trim();
  if (!spaced) return raw;
  return spaced
    .split(/\s+/)
    .map(capitalizeWord)
    .join(' ')
    .replace(/\bPhil Health\b/g, 'PhilHealth');
}

export function formatAuditAction(action: string | undefined | null): FormattedAuditAction {
  const code = (action || '').trim();
  if (!code) {
    return { title: 'System Event', code: '', tone: 'neutral', icon: 'clipboard' };
  }

  const lower = code.toLowerCase();
  const known = KNOWN_ACTION_TITLES[lower];
  let title = known;
  if (!title) {
    const segments = code.split('.').filter(Boolean);
    if (segments.length >= 2) {
      const verb = segments[segments.length - 1];
      const subject = segments.slice(segments.length > 2 ? 1 : 0, -1).join(' ');
      title = `${humanizeIdentifier(verb)} ${humanizeIdentifier(subject)}`.trim();
    } else {
      title = humanizeIdentifier(code);
    }
  }

  let tone: FormattedAuditAction['tone'] = 'neutral';
  let icon: IconName = 'clipboard';

  if (/(failed|denied|rejected|deleted|locked|deactivated|revoked|error|blocked)/.test(lower)) {
    tone = 'danger';
    icon = 'alertCircle';
  } else if (/(voided|refunded|cancelled|forced|override|warning|deferred)/.test(lower)) {
    tone = 'warning';
    icon = 'alert';
  } else if (/(signed|created|succeeded|success|completed|recorded|paid|collected|dispensed|issued|submitted|approved|verified)/.test(lower)) {
    tone = 'success';
    icon = 'checkCircle';
  } else if (/(viewed|exported|inspected|updated|amended|changed|searched|downloaded)/.test(lower)) {
    tone = 'info';
    icon = lower.includes('export') || lower.includes('download') ? 'download' : 'eye';
  }

  return { title, code, tone, icon };
}

export function formatAuditTarget(
  targetEntityType?: string | null,
  targetEntityId?: string | null
): FormattedAuditTarget {
  const rawType = (targetEntityType || '').trim();
  const fullId = (targetEntityId || '').trim() || undefined;
  const label = rawType
    ? KNOWN_ENTITY_LABELS[rawType] || humanizeIdentifier(rawType)
    : 'Clinic Record';

  let shortId: string | undefined;
  if (fullId) {
    shortId = UUID_REGEX.test(fullId)
      ? `${fullId.slice(0, 8)}…`
      : fullId.length > 18
      ? `${fullId.slice(0, 16)}…`
      : fullId;
  }

  return { label, rawType, shortId, fullId };
}

/**
 * Enforces DPA RA 10173 privacy consistency in `summary` text so an unmasked patient name
 * never leaks inside the Inspection Drawer when a masked patient identity exists.
 */
export function sanitizeAuditSummary(
  summary?: string | null,
  patientNameMasked?: string | null
): string {
  const raw = (summary || '').trim();
  if (!raw) return '';

  let cleaned = raw;

  if (patientNameMasked && patientNameMasked.trim()) {
    const masked = patientNameMasked.trim();
    // Replace patterns like "Patient: Dela Cruz, Sofia A.)" or "Patient: Dela Cruz, Sofia A.,"
    cleaned = cleaned.replace(
      /(Patient:\s*)([^;)\n]+?)(\s*[;)]|$)/gi,
      (_match, prefix: string, _name: string, suffix: string) => `${prefix}${masked}${suffix}`
    );
  }

  // Shorten verbose inline "(Target ID: <uuid>, ...)" UUIDs to concise 8-char references
  cleaned = cleaned.replace(
    /\b([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    '$1…'
  );

  return cleaned;
}

export function formatClientIp(ip?: string | null): string {
  const raw = (ip || '').trim();
  if (!raw) return '—';
  return raw.replace(/^::ffff:/i, '');
}

export function parseAuditUserAgent(ua?: string | null): ParsedUserAgent {
  const raw = (ua || '').trim();
  if (!raw) return { summary: 'System / Internal', raw: '' };

  let browser = 'Browser';
  if (/Edg\/([\d]+)/i.test(raw)) {
    browser = `Edge ${raw.match(/Edg\/([\d]+)/i)?.[1] ?? ''}`.trim();
  } else if (/Chrome\/([\d]+)/i.test(raw) && !/OPR\//i.test(raw)) {
    browser = `Chrome ${raw.match(/Chrome\/([\d]+)/i)?.[1] ?? ''}`.trim();
  } else if (/Firefox\/([\d]+)/i.test(raw)) {
    browser = `Firefox ${raw.match(/Firefox\/([\d]+)/i)?.[1] ?? ''}`.trim();
  } else if (/Version\/([\d]+).*Safari/i.test(raw)) {
    browser = `Safari ${raw.match(/Version\/([\d]+)/i)?.[1] ?? ''}`.trim();
  } else if (/Expo|ReactNative|okhttp|CFNetwork/i.test(raw)) {
    browser = 'Clinic Mobile App';
  }

  let os = '';
  if (/iPhone|iPad|iPod|iOS/i.test(raw)) os = 'iOS';
  else if (/Android/i.test(raw)) os = 'Android';
  else if (/Macintosh|Mac OS X/i.test(raw)) os = 'macOS';
  else if (/Windows NT/i.test(raw)) os = 'Windows';
  else if (/Linux/i.test(raw)) os = 'Linux';

  return {
    summary: os ? `${browser} · ${os}` : browser,
    raw,
  };
}

function tryParseNestedJson(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Keep as plain string
  }
  return null;
}

function extractStructuredRows(
  obj: Record<string, unknown>,
  depth = 0
): { rows: ParsedAuditMetadataRow[]; redactedCount: number; diffCount: number } {
  const rows: ParsedAuditMetadataRow[] = [];
  let redactedCount = 0;
  let diffCount = 0;

  if (depth > 3) return { rows, redactedCount, diffCount };

  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined || val === null || val === '') continue;

    const label = humanizeIdentifier(key.replace(/Json$/i, ''));

    // Detect before/after diff objects: { old, new } | { before, after } | { from, to } | { previous, current }
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const rec = val as Record<string, unknown>;
      const beforeKey = ['before', 'old', 'oldValue', 'from', 'previous'].find((k) => k in rec);
      const afterKey = ['after', 'new', 'newValue', 'to', 'current'].find((k) => k in rec);
      if (beforeKey && afterKey) {
        diffCount += 1;
        rows.push({
          key,
          label,
          value: `${String(rec[beforeKey] ?? '—')} → ${String(rec[afterKey] ?? '—')}`,
          beforeValue: String(rec[beforeKey] ?? '—'),
          afterValue: String(rec[afterKey] ?? '—'),
          kind: 'diff',
        });
        continue;
      }

      const nested = extractStructuredRows(rec, depth + 1);
      redactedCount += nested.redactedCount;
      diffCount += nested.diffCount;
      if (nested.rows.length > 0) {
        rows.push({
          key,
          label,
          value: `${nested.rows.length} fields`,
          kind: 'nested',
          nestedRows: nested.rows,
        });
      }
      continue;
    }

    if (Array.isArray(val)) {
      if (val.length === 0) continue;
      if (val.every((item) => typeof item === 'string' || typeof item === 'number')) {
        rows.push({
          key,
          label,
          value: val.map(String).join(', '),
          kind: 'chips',
          chips: val.map(String),
        });
      } else {
        rows.push({
          key,
          label,
          value: `${val.length} item${val.length === 1 ? '' : 's'}`,
          kind: 'text',
        });
      }
      continue;
    }

    if (typeof val === 'boolean') {
      rows.push({
        key,
        label,
        value: val ? 'Yes' : 'No',
        kind: 'boolean',
      });
      continue;
    }

    if (typeof val === 'number') {
      rows.push({
        key,
        label,
        value: String(val),
        kind: 'number',
      });
      continue;
    }

    const strVal = String(val).trim();
    if (!strVal) continue;

    if (/REDACTED_SECRET/i.test(strVal)) {
      redactedCount += 1;
      rows.push({
        key,
        label,
        value: 'Secret Redacted',
        kind: 'redactedSecret',
      });
      continue;
    }

    if (/Clinical Text Redacted|DPA RA 10173/i.test(strVal)) {
      redactedCount += 1;
      rows.push({
        key,
        label,
        value: 'Redacted (DPA RA 10173)',
        kind: 'redactedDpa',
      });
      continue;
    }

    // Unwrap double-encoded JSON strings (e.g. PhysicalExamFindingsJson)
    const nestedObj = tryParseNestedJson(strVal);
    if (nestedObj) {
      const nested = extractStructuredRows(nestedObj, depth + 1);
      redactedCount += nested.redactedCount;
      diffCount += nested.diffCount;
      if (nested.rows.length > 0) {
        rows.push({
          key,
          label,
          value: `${nested.rows.length} fields`,
          kind: 'nested',
          nestedRows: nested.rows,
        });
        continue;
      }
    }

    rows.push({
      key,
      label,
      value: strVal,
      kind: 'text',
    });
  }

  return { rows, redactedCount, diffCount };
}

export function parseAuditMetadata(metadataJson?: string | null): ParsedAuditMetadata {
  const raw = (metadataJson || '').trim();
  if (!raw) {
    return { rows: [], prettyJson: '', isJson: false, redactedCount: 0, diffCount: 0 };
  }

  try {
    const parsed = JSON.parse(raw);
    const prettyJson = JSON.stringify(parsed, null, 2);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const { rows, redactedCount, diffCount } = extractStructuredRows(parsed as Record<string, unknown>);
      return { rows, prettyJson, isJson: true, redactedCount, diffCount };
    }
    return {
      rows: [{ key: 'value', label: 'Value', value: String(parsed), kind: 'text' }],
      prettyJson,
      isJson: true,
      redactedCount: 0,
      diffCount: 0,
    };
  } catch {
    return {
      rows: [{ key: 'raw', label: 'Details', value: raw, kind: 'text' }],
      prettyJson: raw,
      isJson: false,
      redactedCount: 0,
      diffCount: 0,
    };
  }
}

export function getActorInitials(name?: string | null): string {
  const cleaned = (name || '').trim();
  if (!cleaned) return 'SY';
  const parts = cleaned.replace(/^dr\.?\s+/i, '').split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}
