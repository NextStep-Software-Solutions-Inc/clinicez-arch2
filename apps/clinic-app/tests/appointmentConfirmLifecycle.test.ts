import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isAppointmentOverdue } from '../components/calendar/calendarUtils';

const APP_ROOT = join(import.meta.dir, '..');
const readAppFile = (rel: string): string =>
  readFileSync(join(APP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

describe('Clinic Appointment Confirm Flow & Chief Complaint Visibility', () => {
  test('1. clinicService exposes confirmAppointment, assignAndConfirmAppointment, and isTimeSlotUnassigned metadata', () => {
    const serviceSrc = readAppFile('services/clinicService.ts');
    expect(serviceSrc.includes('chiefComplaint?: string | null;')).toBe(true);
    expect(serviceSrc.includes('termsAccepted?: boolean;')).toBe(true);
    expect(serviceSrc.includes('isTimeSlotUnassigned?: boolean;')).toBe(true);
    expect(serviceSrc.includes('async confirmAppointment(id: string)')).toBe(true);
    expect(serviceSrc.includes('async assignAndConfirmAppointment(id: string, payload: ConfirmAppointmentRequest)')).toBe(true);
    expect(serviceSrc.includes('clinicApiClient.put<AppointmentItem>(`/appointments/${id}/confirm`, {})')).toBe(true);
  });

  test('2. AppointmentInspectionModal displays Confirm CTA, Chief Complaint, and clinic-assignment guidance banner', () => {
    const modalSrc = readAppFile('components/calendar/AppointmentInspectionModal.tsx');
    expect(modalSrc.includes('onConfirm?: (appointment: ExtendedAppointmentItem)')).toBe(true);
    expect(modalSrc.includes("currentAppointment.status === 'Pending'")).toBe(true);
    expect(modalSrc.includes('testID="btn-drawer-confirm"')).toBe(true);
    expect(modalSrc.includes('testID="unassigned-schedule-banner"')).toBe(true);
    expect(modalSrc.includes("'Assign & Confirm'")).toBe(true);
    expect(modalSrc.includes('Time TBD (Clinic to assign)')).toBe(true);
    expect(modalSrc.includes('Chief Complaint / Symptoms')).toBe(true);
    expect(modalSrc.includes('testID="drawer-chief-complaint"')).toBe(true);
  });

  test('3. Appointments screen opens AppointmentAssignConfirmModal for unassigned requests while keeping direct confirm intact', () => {
    const screenSrc = readAppFile('navigation/screens/Appointments.screen.tsx');
    expect(screenSrc.includes('const executeConfirmAppointment = async')).toBe(true);
    expect(screenSrc.includes('if (!item.doctorId || item.isTimeSlotUnassigned)')).toBe(true);
    expect(screenSrc.includes('setAssignConfirmAppointment(item)')).toBe(true);
    expect(screenSrc.includes('await clinicService.confirmAppointment(item.id)')).toBe(true);
    expect(screenSrc.includes('onConfirm={executeConfirmAppointment}')).toBe(true);
    expect(screenSrc.includes('<AppointmentAssignConfirmModal')).toBe(true);
  });

  test('4. AppointmentAssignConfirmModal supports doctor assignment, closest available date lookup, and slot confirmation', () => {
    const assignModalSrc = readAppFile('components/calendar/AppointmentAssignConfirmModal.tsx');
    expect(assignModalSrc.includes('testID="btn-find-closest-date"')).toBe(true);
    expect(assignModalSrc.includes('clinicService.getDoctorAvailableSlots')).toBe(true);
    expect(assignModalSrc.includes('clinicService.assignAndConfirmAppointment')).toBe(true);
    expect(assignModalSrc.includes('testID="btn-submit-assign-confirm"')).toBe(true);

    const cardSrc = readAppFile('components/calendar/AppointmentCard.tsx');
    expect(cardSrc.includes("isTimeUnassigned ? 'Time TBD' : formattedTime")).toBe(true);
  });

  test('5. isAppointmentOverdue avoids false same-day overdue flags when time slot is unassigned', () => {
    const sameDayUnassigned = {
      status: 'Pending' as const,
      scheduledAt: '2026-12-05T01:00:00Z', // 09:00 AM PHT placeholder
      isTimeSlotUnassigned: true,
    };
    const sameDayAfternoon = new Date('2026-12-05T05:00:00Z'); // 13:00 PHT same day
    const nextDayMorning = new Date('2026-12-06T00:00:00Z'); // 08:00 PHT next day

    expect(isAppointmentOverdue(sameDayUnassigned, sameDayAfternoon)).toBe(false);
    expect(isAppointmentOverdue(sameDayUnassigned, nextDayMorning)).toBe(true);
  });
});
