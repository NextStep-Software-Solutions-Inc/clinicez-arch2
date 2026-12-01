import { Platform } from 'react-native';
import { theme } from '../../constants/theme';
import type { SettingsTabKey } from './types';

export interface SettingSearchEntry {
  id: string;
  tab: SettingsTabKey;
  /** Optional DOM testID of the section/card to smoothly scroll & pulse-highlight when jumped to. */
  anchorTestID?: string;
  title: string;
  subtitle: string;
  keywords: string[];
}

/**
 * Comprehensive setting-level search index across all 15 Settings tabs.
 * Indexes individual cards, fields, toggles, modals, and plain-language + legacy synonyms
 * so admins can jump straight to any specific setting instead of guessing which tab holds it.
 */
export const SETTINGS_SEARCH_ENTRIES: readonly SettingSearchEntry[] = [
  // 1. Setup Checklist (readiness)
  {
    id: 'readiness-opening-checklist',
    tab: 'readiness',
    anchorTestID: 'readiness-checklist-card',
    title: 'Facility Opening Checklist',
    subtitle: 'License seats, clinic address, hours, doctors, front desk, and fee catalog checks',
    keywords: ['readiness', 'preflight', 'opening checklist', 'setup', 'mandatory', 'onboarding', 'progress'],
  },
  {
    id: 'readiness-doh-lto',
    tab: 'readiness',
    anchorTestID: 'readiness-lto-input-row',
    title: 'DOH License to Operate (LTO) & Proof',
    subtitle: 'Enter DOH LTO number, expiry date, and upload official PDF or image proof',
    keywords: ['doh', 'lto', 'license to operate', 'expiry', 'proof', 'upload', 'verification'],
  },
  {
    id: 'readiness-directory-publishing',
    tab: 'readiness',
    anchorTestID: 'readiness-directory-publishing',
    title: 'Patient App Directory & Online Booking',
    subtitle: 'Submit for verification, publish clinic to Patient App, or pause online bookings',
    keywords: ['publish', 'directory', 'patient app', 'online booking', 'pause booking', 'withdraw', 'verified'],
  },

  // 2. Clinic Info & Hours (general)
  {
    id: 'general-clinic-identity',
    tab: 'general',
    anchorTestID: 'facility-identity-card',
    title: 'Clinic Name, Address & Contact Details',
    subtitle: 'Registered clinic name, physical address, and phone/email contact details',
    keywords: ['clinic name', 'facility name', 'identity', 'profile', 'address', 'contact details', 'phone', 'email', 'letterhead'],
  },
  {
    id: 'general-schedule-fee',
    tab: 'general',
    anchorTestID: 'schedule-consultation-card',
    title: 'Operating Hours, Appointment Slot & Default Fee',
    subtitle: 'Daily schedule text, default appointment length (5–240 min), and consultation fee',
    keywords: ['operating hours', 'schedule', 'slot', 'duration', 'appointment length', 'consultation fee', 'fee', 'price'],
  },
  {
    id: 'general-regional-datetime',
    tab: 'general',
    anchorTestID: 'regional-datetime-card',
    title: 'Clinic Time Zone & Date/Time Display',
    subtitle: 'Local clinic time zone for daily queue reset, EOD closing, and date/clock format',
    keywords: ['timezone', 'time zone', 'iana', 'manila', 'regional', 'date format', 'time format', '12-hour', '24-hour', 'clock'],
  },

  // 3. Logo & Colors (branding)
  {
    id: 'branding-clinic-logo',
    tab: 'branding',
    anchorTestID: 'clinic-logo-specimen-card',
    title: 'Clinic Logo Upload & Crop',
    subtitle: 'Upload, frame, fit or fill your clinic logo for navigation and printed documents',
    keywords: ['logo', 'upload logo', 'crop', 'fit whole logo', 'fill frame', 'branding', 'emblem', 'image'],
  },
  {
    id: 'branding-brand-color',
    tab: 'branding',
    anchorTestID: 'color-branding-section',
    title: 'Brand Accent Color & Custom Color Code',
    subtitle: 'Choose a preset palette or 6-digit hex color code across buttons, tabs, and headers',
    keywords: ['color', 'brand color', 'accent', 'palette', 'theme', 'hex', 'custom color code', 'teal', 'sky blue'],
  },

  // 4. Print Templates (documents)
  {
    id: 'documents-stationery-header',
    tab: 'documents',
    anchorTestID: 'document-stationery-controls',
    title: 'Document Header, Accent Color & Footer Note',
    subtitle: 'Customize clinic letterhead text, accent color code, and printed footer disclaimer',
    keywords: ['print', 'templates', 'stationery', 'prescription', 'rx', 'medical certificate', 'referral', 'lab requisition', 'footer', 'custom color code', 'hex'],
  },
  {
    id: 'documents-signature-mode',
    tab: 'documents',
    anchorTestID: 'document-canvas-preview',
    title: 'Live Document Preview & Signature Mode',
    subtitle: 'Preview Rx, MedCert, Lab Requisition, and Referral layouts with digital or wet signatures',
    keywords: ['signature mode', 'digital e-signature', 'wet signature', 'preview', 'verified clinic document', 'print layout', 'a5', 'a4'],
  },

  // 5. Specialty & Patient Charts (clinical)
  {
    id: 'clinical-specialty-mode',
    tab: 'clinical',
    anchorTestID: 'clinical-specialty-card',
    title: 'Clinic Specialty & Dental Module',
    subtitle: 'Switch between Medical, Dental, or Multi-Specialty and toggle the tooth chart (odontogram)',
    keywords: ['specialty', 'medical', 'dental', 'multi-specialty', 'odontogram', 'tooth chart', 'teeth', 'dental module'],
  },
  {
    id: 'clinical-chart-layout',
    tab: 'clinical',
    anchorTestID: 'chart-layout-default-card',
    title: 'Default Patient Chart View',
    subtitle: 'Choose Centered Modal, Slide-Over Drawer, or Split-Pane workstation chart view',
    keywords: ['chart layout', 'patient chart', 'modal', 'drawer', 'split pane', 'workstation view'],
  },
  {
    id: 'clinical-health-screening',
    tab: 'clinical',
    anchorTestID: 'health-screening-service-card',
    title: 'Default Health Screening Service',
    subtitle: 'Select the default billable catalog service for preventive checkups and FPE screenings',
    keywords: ['health screening', 'fpe', 'preventive', 'annual checkup', 'facilitator', 'screening service'],
  },
  {
    id: 'clinical-patient-search-fields',
    tab: 'clinical',
    anchorTestID: 'patient-search-config-section',
    title: 'Patient Search Result Fields',
    subtitle: 'Choose which demographic and custom registration fields show in patient search results',
    keywords: ['patient search', 'search results', 'display fields', 'philhealth pin', 'dob', 'age', 'sex', 'contact', 'custom registration fields'],
  },

  // 6. Teleconsultation (teleconsultation)
  {
    id: 'teleconsult-availability',
    tab: 'teleconsultation',
    anchorTestID: 'teleconsult-settings-card',
    title: 'Online Video Consultations & Waiting Room',
    subtitle: 'Enable online teleconsultations, patient waiting room, and guest invite links',
    keywords: ['teleconsultation', 'teleconsult', 'video', 'online video', 'waiting room', 'guest', 'livekit', 'virtual'],
  },
  {
    id: 'teleconsult-payment-fee',
    tab: 'teleconsultation',
    anchorTestID: 'teleconsult-settings-card',
    title: 'Teleconsultation Fee & Payment Policy',
    subtitle: 'Default video consultation fee and prepaid, postpaid, or exempt payment requirement',
    keywords: ['teleconsult fee', 'payment requirement', 'payment policy', 'prepaid', 'postpaid', 'exempt', 'payg'],
  },
  {
    id: 'teleconsult-recording-retention',
    tab: 'teleconsultation',
    anchorTestID: 'teleconsult-recording-section',
    title: 'Call Recordings, Retention Days & Both-Party Consent',
    subtitle: 'Configure Clinic Records Only vs shared recordings, retention period, legal hold, and consent',
    keywords: ['recording', 'call recordings', 'media vault', 'clinic records only', 'retention', 'dual consent', 'both-party', 'legal hold', 'medico-legal'],
  },

  // 7. Registration Questions (fields)
  {
    id: 'fields-custom-questions',
    tab: 'fields',
    anchorTestID: 'custom-fields-tab',
    title: 'Custom Patient Registration Questions',
    subtitle: 'Add, reorder, group, and configure conditional visibility rules for intake questions',
    keywords: ['registration questions', 'custom fields', 'intake', 'field id', 'machine key', 'dropdown', 'visibility rule', 'cascading', 'demographics'],
  },
  {
    id: 'fields-question-templates',
    tab: 'fields',
    anchorTestID: 'question-set-templates-card',
    title: 'Starter Question Templates',
    subtitle: 'Apply ready-made question bundles for HMO, pediatric, maternity, or dental intake',
    keywords: ['question templates', 'bundles', 'preset', 'hmo', 'pediatric', 'maternity', 'intake templates'],
  },

  // 8. Rooms, Queue & TV (queue-tv)
  {
    id: 'queue-tv-rooms',
    tab: 'queue-tv',
    anchorTestID: 'clinic-rooms-settings-card',
    title: 'Clinic Rooms & Stations',
    subtitle: 'Create consultation rooms, triage stations, and assign default doctors or nurses',
    keywords: ['rooms', 'stations', 'triage', 'treatment room', 'consultation room', 'assign staff'],
  },
  {
    id: 'queue-tv-direct-calling',
    tab: 'queue-tv',
    anchorTestID: 'queue-calling-settings-card',
    title: 'Direct Queue Badge Calling',
    subtitle: 'Allow staff to call patients directly from queue status badges',
    keywords: ['queue calling', 'queue badges', 'call patient', 'chip-level', 'direct calling'],
  },
  {
    id: 'queue-tv-passcode',
    tab: 'queue-tv',
    anchorTestID: 'tv-passcode-section',
    title: 'Waiting Area TV Passcode & Privacy Masking',
    subtitle: 'Set a 6-digit TV unlock PIN and mask patient names on public waiting room screens',
    keywords: ['tv passcode', 'tv pin', '6-digit', 'passcode', 'mask patient names', 'privacy', 'waiting area tv', 'kiosk'],
  },
  {
    id: 'queue-tv-audio-voice',
    tab: 'queue-tv',
    anchorTestID: 'tv-audio-voice-section',
    title: 'TV Call Chime & Spoken Voice Announcement',
    subtitle: 'Choose waiting-room alert tones and spoken ticket announcements on the TV screen',
    keywords: ['chime', 'tone', 'audio', 'voice', 'spoken voice', 'speech', 'announcement', 'tv links', 'display url'],
  },
  {
    id: 'queue-tv-qr-checkin',
    tab: 'queue-tv',
    anchorTestID: 'join-link-settings-card',
    title: 'Walk-In QR Check-In Poster & Join Code',
    subtitle: 'Customize patient self check-in code, expiration date, and printable lobby QR poster',
    keywords: ['qr', 'qr poster', 'placard', 'join code', 'join link', 'walk-in', 'self check-in', 'enlistment'],
  },

  // 9. Alerts & Reminders (notifications)
  {
    id: 'notifications-sound-vibration',
    tab: 'notifications',
    anchorTestID: 'notification-settings-card',
    title: 'Sound, Vibration & Critical Lab Alerts',
    subtitle: 'Configure urgent alert chimes, vibration alerts, critical lab notices, and history retention',
    keywords: ['alerts', 'notifications', 'sound', 'vibration', 'haptic', 'critical lab', 'panic', 'stat', 'retention'],
  },
  {
    id: 'notifications-appointment-reminders',
    tab: 'notifications',
    anchorTestID: 'appointment-reminder-settings-card',
    title: 'Automatic Appointment Reminders',
    subtitle: 'Toggle 24-hour and 2-hour patient appointment reminders before scheduled visits',
    keywords: ['appointment reminders', 'reminders', '24h', '2h', 'auto-send', 'sms', 'push'],
  },

  // 10. Services & Prices (services)
  {
    id: 'services-fee-catalog',
    tab: 'services',
    anchorTestID: 'services-catalog-tab',
    title: 'Fee Schedule & Services Catalog',
    subtitle: 'Manage consultation fees, diagnostics, procedures, medicines, and dental service items',
    keywords: ['services', 'prices', 'fee schedule', 'catalog', 'consultations', 'diagnostics', 'procedures', 'dental services', 'nursing services', 'add service'],
  },

  // 11. Billing & Daily Closing (billing-policy)
  {
    id: 'billing-cashier-station',
    tab: 'billing-policy',
    anchorTestID: 'cashier-station-settings-card',
    title: 'Clinic Desk vs Dedicated Cashier Counter',
    subtitle: 'Choose whether payments are collected at reception or routed to a cashier station',
    keywords: ['cashier', 'counter', 'clinic desk', 'station', 'billing mode', 'collections', 'payments'],
  },
  {
    id: 'billing-eod-reconciliation',
    tab: 'billing-policy',
    anchorTestID: 'eod-reconciliation-settings-card',
    title: 'Automatic End-of-Day Closing (EOD)',
    subtitle: 'Set daily EOD cutoff time and auto-close remaining waiting tickets as No-Show',
    keywords: ['eod', 'end of day', 'reconciliation', 'cutoff', 'daily closing', 'no-show', 'remittance'],
  },

  // 12. PhilHealth & YAKAP (philhealth)
  {
    id: 'philhealth-credentials',
    tab: 'philhealth',
    anchorTestID: 'philhealth-settings-tab',
    title: 'PhilHealth YAKAP Accreditation & Credentials',
    subtitle: 'Configure facility accreditation code, cipher key override, and YAKAP submission readiness',
    keywords: ['philhealth', 'yakap', 'accreditation', 'credentials', 'cipher key', 'konsulta', 'primary care'],
  },
  {
    id: 'philhealth-catalog-libraries',
    tab: 'philhealth',
    anchorTestID: 'philhealth-catalog-section',
    title: 'PhilHealth Reference Libraries (28 Catalogs)',
    subtitle: 'Search and refresh ICD-10 codes, medicines, exam findings, and YAKAP clinical catalogs',
    keywords: ['reference libraries', 'catalog', 'icd', 'medicines', 'chest x-ray', 'abdomen', 'refresh', 'seed', 'lib_'],
  },

  // 13. Staff & Schedules (staff)
  {
    id: 'staff-roster-accounts',
    tab: 'staff',
    anchorTestID: 'staff-management-tab',
    title: 'Staff Roster, Invites & Seat Allocation',
    subtitle: 'Add doctors, nurses, and receptionists, manage room assignments, and send invites',
    keywords: ['staff', 'team', 'doctors', 'nurses', 'receptionist', 'cashier', 'invite', 'seats', 'roster', 'add staff'],
  },
  {
    id: 'staff-credentials-schedules',
    tab: 'staff',
    anchorTestID: 'staff-management-tab',
    title: 'Doctor PRC License, E-Signature & Weekly Shifts',
    subtitle: 'Update PRC license proof, digital signature stamp, and doctor consultation hours',
    keywords: ['prc', 'license', 'e-signature', 'signature stamp', 'shifts', 'schedule', 'doctor', 'directory listing'],
  },

  // 14. Roles & Permissions (rbac)
  {
    id: 'rbac-session-timeout',
    tab: 'rbac',
    anchorTestID: 'workstation-session-policy-card',
    title: 'Workstation Inactivity Lock & Quick PIN Unlock',
    subtitle: 'Control automatic screen lock timeout and allow quick workstation PIN unlock',
    keywords: ['session', 'timeout', 'inactivity', 'idle', 'lock', 'pin', 'quick unlock', 'workstation security'],
  },
  {
    id: 'rbac-staff-roles',
    tab: 'rbac',
    anchorTestID: 'access-control-tab',
    title: 'Staff Roles & Custom Permissions',
    subtitle: 'Create custom staff roles and assign clinical, billing, lab, and admin permissions',
    keywords: ['roles', 'permissions', 'rbac', 'access control', 'admin', 'privileges', 'custom role', 'lab orders', 'audit'],
  },

  // 15. Plan & License (license)
  {
    id: 'license-plan-overview',
    tab: 'license',
    anchorTestID: 'license-system-tab',
    title: 'Clinic Plan, Staff Seats & System Reliability',
    subtitle: 'Inspect active subscription plan, seat usage, offline support, and encrypted backup status',
    keywords: ['plan', 'license', 'subscription', 'activation', 'seats', 'offline support', 'encrypted backup', 'reliability'],
  },
  {
    id: 'license-server-seeder',
    tab: 'license',
    anchorTestID: 'workstation-node-dev-section',
    title: 'Clinic Server Connection & Sample Data Generator',
    subtitle: 'Test or switch API server address and generate test patient records in dev environments',
    keywords: ['server', 'connection', 'edge', 'api url', 'node', 'sample data', 'seed', 'seeder', 'test data', 'developer'],
  },
];

export interface SettingSearchMatch {
  entry: SettingSearchEntry;
  score: number;
}

export function searchSettingsEntries(
  query: string | null | undefined,
  allowedTabs?: ReadonlySet<SettingsTabKey>
): SettingSearchMatch[] {
  const normalized = (query ?? '').trim().toLowerCase();
  if (!normalized) return [];

  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const matches: SettingSearchMatch[] = [];

  for (const entry of SETTINGS_SEARCH_ENTRIES) {
    if (allowedTabs && !allowedTabs.has(entry.tab)) continue;

    const titleLower = entry.title.toLowerCase();
    const subtitleLower = entry.subtitle.toLowerCase();
    const keywordsLower = entry.keywords.map((k) => k.toLowerCase());
    const haystacks = [titleLower, subtitleLower, entry.tab.toLowerCase(), ...keywordsLower];

    const allTokensMatch = tokens.every((token) =>
      haystacks.some((field) => field.includes(token))
    );
    if (!allTokensMatch) continue;

    let score = 1;
    if (titleLower.includes(normalized)) score += 6;
    if (keywordsLower.some((k) => k === normalized)) score += 5;
    if (keywordsLower.some((k) => k.startsWith(normalized))) score += 3;
    if (subtitleLower.includes(normalized)) score += 2;

    matches.push({ entry, score });
  }

  return matches.sort((a, b) => b.score - a.score);
}

export function groupSearchMatchesByTab(
  query: string | null | undefined,
  allowedTabs?: ReadonlySet<SettingsTabKey>
): Map<SettingsTabKey, SettingSearchEntry[]> {
  const grouped = new Map<SettingsTabKey, SettingSearchEntry[]>();
  const matches = searchSettingsEntries(query, allowedTabs);

  for (const { entry } of matches) {
    const existing = grouped.get(entry.tab);
    if (existing) {
      existing.push(entry);
    } else {
      grouped.set(entry.tab, [entry]);
    }
  }
  return grouped;
}

const HIGHLIGHT_STYLE_ID = 'clinicez-settings-jump-highlight-style';

function ensureJumpHighlightStyles() {
  if (
    Platform.OS !== 'web' ||
    typeof document === 'undefined' ||
    typeof document.getElementById !== 'function' ||
    typeof document.createElement !== 'function'
  ) {
    return;
  }
  if (document.getElementById(HIGHLIGHT_STYLE_ID)) return;
  const ringColor = theme.colors.primary;
  const glowColor = theme.shadows.brandMd.shadowColor;
  const styleEl = document.createElement('style');
  styleEl.id = HIGHLIGHT_STYLE_ID;
  styleEl.textContent = `
@keyframes clinicezSettingPulse {
  0% { box-shadow: 0 0 0 2px ${ringColor}, 0 0 0 6px ${glowColor}; }
  65% { box-shadow: 0 0 0 1px ${ringColor}, 0 0 0 4px ${glowColor}; }
  100% { box-shadow: 0 0 0 0 transparent; }
}
[data-settings-jump-pulse="true"] {
  animation: clinicezSettingPulse 1.2s cubic-bezier(0.2, 0, 0, 1) 1;
  border-radius: ${theme.radii.lg}px;
}
`;
  (document.head || document.getElementsByTagName('head')[0])?.appendChild(styleEl);
}

/**
 * Smoothly scrolls to a target setting card by `data-testid` on Web and pulses a subtle brand focus ring.
 */
export function scrollAndHighlightSettingAnchor(anchorTestID?: string): void {
  if (
    !anchorTestID ||
    Platform.OS !== 'web' ||
    typeof document === 'undefined' ||
    typeof document.querySelector !== 'function'
  ) {
    return;
  }

  ensureJumpHighlightStyles();

  const attemptScroll = (retriesLeft: number) => {
    const target = document.querySelector(`[data-testid="${anchorTestID}"]`) as HTMLElement | null;
    if (!target) {
      if (retriesLeft > 0) {
        setTimeout(() => attemptScroll(retriesLeft - 1), 80);
      }
      return;
    }

    try {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch {
      target.scrollIntoView();
    }

    target.removeAttribute('data-settings-jump-pulse');
    // Force reflow so repeating a jump restarts the pulse cleanly
    void target.offsetWidth;
    target.setAttribute('data-settings-jump-pulse', 'true');
    setTimeout(() => {
      target.removeAttribute('data-settings-jump-pulse');
    }, 1250);
  };

  setTimeout(() => attemptScroll(5), 60);
}
