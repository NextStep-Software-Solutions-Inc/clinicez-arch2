import { describe, expect, it } from 'bun:test';
import {
  buildClinicTours,
  evaluateClinicOnboardingChecklist,
} from '../components/tour/clinicTours';
import {
  isTourSampleId,
  SAMPLE_BILLING_LINE_ITEMS,
  SAMPLE_BILLING_PATIENT,
  SAMPLE_CLINIC_QUEUE_ITEMS,
} from '../components/tour/clinicTourSampleData';
import { PERMISSIONS } from '../constants/permissions';

describe('buildClinicTours', () => {
  it('returns all 5 tours including Complete Clinic Workflow Tour for Admin', () => {
    const tours = buildClinicTours({
      role: 'Admin',
      permissions: [],
      can: () => false,
      isWorkstation: true,
      facilityName: 'Sunrise Clinic',
    });

    expect(tours.map((t) => t.id)).toEqual([
      'clinic-welcome',
      'clinic-queue',
      'clinic-consultations',
      'clinic-billing',
      'clinic-full-workflow',
    ]);
    expect(tours[0]?.steps[0]?.title).toContain('Sunrise Clinic');
    expect(tours[1]?.sampleMode).toBe(true);
    expect(tours[2]?.sampleMode).toBe(true);
    expect(tours[3]?.sampleMode).toBe(true);
    expect(tours[4]?.sampleMode).toBe(true);
    expect(tours[4]?.steps.length).toBeGreaterThanOrEqual(7);
  });

  it('filters tours by role permissions for Doctor, Nurse, Receptionist, and Cashier', () => {
    const doctorTours = buildClinicTours({
      role: 'Doctor',
      permissions: [PERMISSIONS.queueRead, PERMISSIONS.consultationsRead],
      can: (p) => p === PERMISSIONS.queueRead || p === PERMISSIONS.consultationsRead,
      isWorkstation: true,
    });
    expect(doctorTours.map((t) => t.id)).toEqual([
      'clinic-welcome',
      'clinic-queue',
      'clinic-consultations',
      'clinic-full-workflow',
    ]);

    const cashierTours = buildClinicTours({
      role: 'Cashier',
      permissions: [PERMISSIONS.billingRead],
      can: (p) => p === PERMISSIONS.billingRead,
      isWorkstation: false,
    });
    expect(cashierTours.map((t) => t.id)).toEqual([
      'clinic-welcome',
      'clinic-billing',
      'clinic-full-workflow',
    ]);

    const nurseTours = buildClinicTours({
      role: 'Nurse',
      permissions: [PERMISSIONS.queueRead],
      can: (p) => p === PERMISSIONS.queueRead,
      isWorkstation: false,
    });
    expect(nurseTours.map((t) => t.id)).toEqual([
      'clinic-welcome',
      'clinic-queue',
      'clinic-full-workflow',
    ]);
  });

  it('defines onBeforeEnter and avoids skipIfMissing on all Complete Clinic Workflow Tour steps', () => {
    const navigated: string[] = [];
    const tours = buildClinicTours({
      role: 'Admin',
      permissions: [],
      can: () => false,
      isWorkstation: true,
      navigate: (route) => navigated.push(route),
    });
    const workflow = tours.find((t) => t.id === 'clinic-full-workflow');
    expect(workflow).toBeDefined();
    for (const step of workflow?.steps ?? []) {
      expect(step.skipIfMissing).not.toBe(true);
      expect(typeof step.onBeforeEnter).toBe('function');
      step.onBeforeEnter?.();
    }
    expect(navigated).toEqual([
      'Dashboard',
      'Dashboard',
      'Patients',
      'Consultations',
      'Appointments',
      'Billing',
      'Billing',
      'Dashboard',
    ]);
  });
});

describe('clinicTourSampleData', () => {
  it('tags all sample fixture IDs with tour-sample- prefix', () => {
    expect(SAMPLE_CLINIC_QUEUE_ITEMS.every((q) => isTourSampleId(q.id))).toBe(true);
    expect(isTourSampleId(SAMPLE_BILLING_PATIENT.key)).toBe(true);
    expect(SAMPLE_BILLING_LINE_ITEMS.every((l) => isTourSampleId(l.id))).toBe(true);
    expect(isTourSampleId('real-patient-uuid')).toBe(false);
  });
});

describe('evaluateClinicOnboardingChecklist', () => {
  it('computes progress and completion accurately', () => {
    const partial = evaluateClinicOnboardingChecklist({
      facilityName: 'Sunrise Clinic',
      hasAddress: true,
      roomsCount: 0,
      staffCount: 1,
      welcomeTourCompleted: false,
    });

    expect(partial.completedCount).toBe(1);
    expect(partial.totalCount).toBe(4);
    expect(partial.progressPercent).toBe(25);
    expect(partial.allComplete).toBe(false);
    expect(partial.steps.find((s) => s.id === 'readiness')?.done).toBe(true);
    expect(partial.steps.find((s) => s.id === 'rooms')?.done).toBe(false);

    const complete = evaluateClinicOnboardingChecklist({
      facilityName: 'Sunrise Clinic',
      hasAddress: true,
      roomsCount: 2,
      staffCount: 4,
      welcomeTourCompleted: true,
    });

    expect(complete.completedCount).toBe(4);
    expect(complete.progressPercent).toBe(100);
    expect(complete.allComplete).toBe(true);
  });
});
