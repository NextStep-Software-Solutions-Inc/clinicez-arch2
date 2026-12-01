import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildVisitPrepGuide,
  isConcreteProviderName,
  isTelehealthAppointment,
  resolveDisplayProviderName,
} from '../components/appointments/prepGuideModel';
import type { AppointmentItem } from '../services/appointments/types';

const APP_ROOT = join(import.meta.dir, '..');
const readAppFile = (rel: string): string =>
  readFileSync(join(APP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

function makeAppointment(overrides: Partial<AppointmentItem> = {}): AppointmentItem {
  return {
    id: 'apt-333-1',
    patientId: 'pat-1',
    clinic: {
      id: 'clinic-1',
      name: 'Nextstep OPD',
      address: '123 Clinic Way',
      logoUrl: null,
      coverImageUrl: null,
      phoneNumber: null,
    },
    provider: {
      id: 'prov-1',
      name: 'Dr. Justine Mae Tabasan',
      specialty: 'Internal Medicine',
      avatarUrl: null,
      bio: '',
      credentials: [],
      affiliatedClinics: [],
      rating: 0,
    },
    serviceType: 'Consultation',
    scheduledAt: '2026-12-02T09:30:00.000Z',
    durationMinutes: 30,
    status: 'confirmed',
    subject: 'Follow-up',
    chiefComplaint: 'Annual check-up',
    notes: null,
    attachedDocuments: [],
    cachedAt: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

describe('Issue #333: Patient Portal Prep Guide & Confirmed Appointment Physician Display', () => {
  test('resolveDisplayProviderName preserves assigned doctor name and falls back cleanly only when blank', () => {
    expect(resolveDisplayProviderName('Dr. Justine Mae Tabasan', 'confirmed')).toBe(
      'Dr. Justine Mae Tabasan',
    );
    expect(resolveDisplayProviderName('  Dr. Justine Mae Tabasan  ', 'confirmed')).toBe(
      'Dr. Justine Mae Tabasan',
    );
    expect(resolveDisplayProviderName('', 'pending')).toBe('To be assigned');
    expect(resolveDisplayProviderName('   ', 'pending')).toBe('To be assigned');
    expect(resolveDisplayProviderName('', 'confirmed')).toBe('Attending Physician');
    expect(resolveDisplayProviderName(null, 'confirmed')).toBe('Attending Physician');
  });

  test('isConcreteProviderName distinguishes assigned doctors from generic fallbacks', () => {
    expect(isConcreteProviderName('Dr. Justine Mae Tabasan')).toBe(true);
    expect(isConcreteProviderName('Attending Physician')).toBe(false);
    expect(isConcreteProviderName('To be assigned')).toBe(false);
    expect(isConcreteProviderName('Unknown Provider')).toBe(false);
    expect(isConcreteProviderName('')).toBe(false);
  });

  test('isTelehealthAppointment detects virtual appointments across flags, types, serviceType, and notes', () => {
    expect(isTelehealthAppointment(makeAppointment({ isTeleconsult: true }))).toBe(true);
    expect(isTelehealthAppointment(makeAppointment({ appointmentType: 'Teleconsult' }))).toBe(true);
    expect(isTelehealthAppointment(makeAppointment({ serviceType: 'Teleconsultation' }))).toBe(true);
    expect(isTelehealthAppointment(makeAppointment({ serviceType: 'virtual' }))).toBe(true);
    expect(
      isTelehealthAppointment(
        makeAppointment({ notes: 'Provider: Dr. Tabasan\nMode: Telehealth Video' }),
      ),
    ).toBe(true);
    expect(isTelehealthAppointment(makeAppointment())).toBe(false);
  });

  test('buildVisitPrepGuide produces personalized Before Your Visit checklist for in-person appointments', () => {
    const guide = buildVisitPrepGuide(makeAppointment());
    expect(guide.isTelehealth).toBe(false);
    expect(guide.title).toBe('Before Your Visit');
    expect(guide.providerName).toBe('Dr. Justine Mae Tabasan');
    expect(guide.items.length).toBe(4);
    expect(guide.items.some((i) => i.subtitle.includes('Dr. Justine Mae Tabasan'))).toBe(true);

    const unassignedGuide = buildVisitPrepGuide(
      makeAppointment({
        provider: {
          id: '00000000-0000-0000-0000-000000000000',
          name: 'Attending Physician',
          specialty: '',
          avatarUrl: null,
          bio: '',
          credentials: [],
          affiliatedClinics: [],
          rating: 0,
        },
      }),
    );
    expect(unassignedGuide.items.some((i) => i.subtitle.includes('your physician'))).toBe(true);
  });

  test('buildVisitPrepGuide produces Before Your Virtual Visit checklist for telehealth appointments', () => {
    const guide = buildVisitPrepGuide(makeAppointment({ isTeleconsult: true, serviceType: 'Teleconsult' }));
    expect(guide.isTelehealth).toBe(true);
    expect(guide.title).toBe('Before Your Virtual Visit');
    expect(guide.items.length).toBe(3);
    expect(guide.items.some((i) => i.title.includes('Camera & Microphone'))).toBe(true);
    expect(guide.items.some((i) => i.subtitle.includes('Dr. Justine Mae Tabasan'))).toBe(true);
  });

  test('Prep Guide button is wired to VisitPrepGuideModal on both web and native Appointments screens', () => {
    for (const screenPath of [
      'navigation/screens/Appointments.screen.tsx',
      'navigation/screens/Appointments.screen.web.tsx',
    ]) {
      const src = readAppFile(screenPath);
      expect(src.includes("import VisitPrepGuideModal from '../../components/appointments/VisitPrepGuideModal'")).toBe(true);
      expect(src.includes('const [prepGuideAppointment, setPrepGuideAppointment] = useState<AppointmentItem | null>(null);')).toBe(true);
      expect(src.includes('onPrepGuidePress={() => setPrepGuideAppointment(item)}')).toBe(true);
      expect(src.includes('<VisitPrepGuideModal')).toBe(true);
      expect(src.includes('handleCardPress(appt.id)')).toBe(true);
    }

    const modalSrc = readAppFile('components/appointments/VisitPrepGuideModal.tsx');
    expect(modalSrc.includes('useClinicalEmpathyTheme')).toBe(true);
    expect(modalSrc.includes("e.key === 'Escape'")).toBe(true);
    expect(modalSrc.includes('accessibilityRole="checkbox"')).toBe(true);
    expect(modalSrc.includes('View Details')).toBe(true);
    expect(modalSrc.includes('Got It')).toBe(true);
    // Token hygiene: no raw hex literals in modal component
    expect(/#[0-9a-fA-F]{3,8}\b/.test(modalSrc)).toBe(false);
  });

  test('UpcomingAppointmentCard, PastAppointmentCard, and AppointmentDetail use resolveDisplayProviderName', () => {
    for (const path of [
      'components/appointments/UpcomingAppointmentCard.tsx',
      'components/appointments/PastAppointmentCard.tsx',
      'navigation/screens/appointments/AppointmentDetail.screen.tsx',
    ]) {
      const src = readAppFile(path);
      expect(src.includes('resolveDisplayProviderName(')).toBe(true);
    }
  });
});
