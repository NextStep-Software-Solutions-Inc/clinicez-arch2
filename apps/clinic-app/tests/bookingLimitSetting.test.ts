import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  validateMaxActiveBookings,
  validateMaxAdvanceBookingDays,
} from '../utils/bookingLimitValidation';

const APP_ROOT = join(import.meta.dir, '..');
const readClinicFile = (rel: string): string =>
  readFileSync(join(APP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

describe('Clinic Booking Limit Setting Validation & Wiring', () => {
  test('1. validateMaxActiveBookings accepts whole integers between 1 and 20 and rejects invalid values', () => {
    expect(validateMaxActiveBookings('2')).toBeUndefined();
    expect(validateMaxActiveBookings('1')).toBeUndefined();
    expect(validateMaxActiveBookings('20')).toBeUndefined();

    expect(validateMaxActiveBookings('')).toBeDefined();
    expect(validateMaxActiveBookings('0')).toBeDefined();
    expect(validateMaxActiveBookings('21')).toBeDefined();
    expect(validateMaxActiveBookings('2.5')).toBeDefined();
    expect(validateMaxActiveBookings('-1')).toBeDefined();
  });

  test('2. Settings screen, canvas, tab, card, and service wire maxActiveBookingsPerPatient and maxAdvanceBookingDays cleanly', () => {
    const svc = readClinicFile('services/clinicService.ts');
    expect(svc.includes('maxActiveBookingsPerPatient?: number')).toBe(true);
    expect(svc.includes('maxAdvanceBookingDays?: number')).toBe(true);

    const card = readClinicFile('components/settings/cards/ScheduleConsultationCard.tsx');
    expect(card.includes('Max active bookings per patient')).toBe(true);
    expect(card.includes('validateMaxActiveBookings')).toBe(true);
    expect(card.includes('Advance booking window (days)')).toBe(true);
    expect(card.includes('validateMaxAdvanceBookingDays')).toBe(true);

    const screen = readClinicFile('navigation/screens/Settings.screen.tsx');
    expect(screen.includes('maxActiveBookingsPerPatient: maxBookings')).toBe(true);
    expect(screen.includes('maxAdvanceBookingDays: advanceDays')).toBe(true);
  });

  test('3. validateMaxAdvanceBookingDays accepts whole integers between 1 and 365 and rejects invalid values', () => {
    expect(validateMaxAdvanceBookingDays('1')).toBeUndefined();
    expect(validateMaxAdvanceBookingDays('30')).toBeUndefined();
    expect(validateMaxAdvanceBookingDays('365')).toBeUndefined();

    expect(validateMaxAdvanceBookingDays('')).toBeDefined();
    expect(validateMaxAdvanceBookingDays('0')).toBeDefined();
    expect(validateMaxAdvanceBookingDays('366')).toBeDefined();
    expect(validateMaxAdvanceBookingDays('14.5')).toBeDefined();
    expect(validateMaxAdvanceBookingDays('-5')).toBeDefined();
  });
});
