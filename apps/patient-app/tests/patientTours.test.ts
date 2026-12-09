import { describe, expect, it } from 'bun:test';
import {
  buildPatientTours,
  shouldAutoStartPatientHomeTour,
} from '../components/tour/patientTours';
import {
  isPatientTourSampleId,
  SAMPLE_APPOINTMENTS_LIST,
  SAMPLE_FILES_LIST,
  SAMPLE_HOME_APPOINTMENTS,
  SAMPLE_HOME_SCHEDULE,
} from '../components/tour/patientTourSampleData';

describe('buildPatientTours', () => {
  it('targets WebSidebar and includes cross-screen steps on web workstation', () => {
    const tours = buildPatientTours({ isWebWorkstation: true });
    const homeTour = tours.find((t) => t.id === 'patient-home-tour');

    expect(homeTour).toBeDefined();
    expect(homeTour?.sampleMode).toBe(true);
    expect(homeTour?.steps).toHaveLength(9);
    expect(homeTour?.steps.some((s) => s.targetId === 'patient.records.list')).toBe(true);
    expect(homeTour?.steps.some((s) => s.targetId === 'patient.appointments.list')).toBe(true);
    expect(homeTour?.steps.some((s) => s.targetId === 'patient.messages.inbox')).toBe(true);

    const navStep = homeTour?.steps.find((s) => s.id === 'navigation');
    expect(navStep?.targetId).toBe('patient.nav.webSidebar');
    expect(navStep?.placement).toBe('right');
  });

  it('defines deterministic screen navigation on every Quick Tour step without skipIfMissing cascades', () => {
    const visited: string[] = [];
    const tours = buildPatientTours({
      isWebWorkstation: true,
      navigateToHome: () => visited.push('home'),
      navigateToRecords: () => visited.push('records'),
      navigateToAppointments: () => visited.push('appointments'),
      navigateToMessages: () => visited.push('messages'),
    });
    const homeTour = tours.find((t) => t.id === 'patient-home-tour');
    expect(homeTour?.steps).toHaveLength(9);

    for (const step of homeTour?.steps ?? []) {
      expect(step.skipIfMissing).not.toBe(true);
      expect(typeof step.onBeforeEnter).toBe('function');
      step.onBeforeEnter?.();
    }

    expect(visited).toEqual([
      'home',
      'home',
      'home',
      'home',
      'home',
      'records',
      'appointments',
      'messages',
      'home',
    ]);
  });

  it('falls back to centered navigation summary on native mobile', () => {
    const tours = buildPatientTours({ isWebWorkstation: false });
    const homeTour = tours.find((t) => t.id === 'patient-home-tour');
    const navStep = homeTour?.steps.find((s) => s.id === 'navigation');

    expect(navStep?.targetId).toBeUndefined();
    expect(navStep?.placement).toBe('center');
    expect(tours.map((t) => t.id)).toEqual([
      'patient-home-tour',
      'patient-records-tour',
      'patient-appointments-tour',
    ]);
  });
});

describe('patientTourSampleData', () => {
  it('tags all sample fixture IDs with tour-sample- prefix', () => {
    expect(SAMPLE_HOME_APPOINTMENTS.upcomingItems.every((a) => isPatientTourSampleId(a.id))).toBe(true);
    expect(SAMPLE_HOME_SCHEDULE.items.every((m) => isPatientTourSampleId(m.medicationId))).toBe(true);
    expect(SAMPLE_APPOINTMENTS_LIST.every((a) => isPatientTourSampleId(a.id))).toBe(true);
    expect(SAMPLE_FILES_LIST.every((f) => isPatientTourSampleId(f.id))).toBe(true);
    expect(isPatientTourSampleId('real-appt-id')).toBe(false);
  });
});

describe('shouldAutoStartPatientHomeTour', () => {
  const base = {
    isHydrated: true,
    isMainReady: true,
    isLocked: false,
    isHomeReady: true,
    isPending: true,
  };

  it('returns true only when hydrated, main ready, unlocked, home loaded, and tour pending', () => {
    expect(shouldAutoStartPatientHomeTour(base)).toBe(true);
    expect(shouldAutoStartPatientHomeTour({ ...base, isHydrated: false })).toBe(false);
    expect(shouldAutoStartPatientHomeTour({ ...base, isMainReady: false })).toBe(false);
    expect(shouldAutoStartPatientHomeTour({ ...base, isLocked: true })).toBe(false);
    expect(shouldAutoStartPatientHomeTour({ ...base, isHomeReady: false })).toBe(false);
    expect(shouldAutoStartPatientHomeTour({ ...base, isPending: false })).toBe(false);
  });
});
