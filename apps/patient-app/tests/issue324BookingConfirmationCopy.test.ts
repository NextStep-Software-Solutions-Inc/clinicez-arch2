import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { maskPatientEmail } from '../components/booking/emailMask';

const APP_ROOT = join(import.meta.dir, '..');
const readAppFile = (rel: string): string =>
  readFileSync(join(APP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

describe('Issue #324: Booking Confirmation Email & Channel Copy Accuracy', () => {
  test('1. maskPatientEmail masks valid addresses and returns null when absent or invalid', () => {
    expect(maskPatientEmail('justinemae.tabasan@nextstep-software.com')).toBe(
      'justi***@nextstep-software.com',
    );
    expect(maskPatientEmail('ana@clinic.ph')).toBe('ana***@clinic.ph');
    expect(maskPatientEmail('  a@b.co  ')).toBe('a***@b.co');
    expect(maskPatientEmail(null)).toBeNull();
    expect(maskPatientEmail(undefined)).toBeNull();
    expect(maskPatientEmail('   ')).toBeNull();
    expect(maskPatientEmail('not-an-email')).toBeNull();
    expect(maskPatientEmail('@domain.com')).toBeNull();
    expect(maskPatientEmail('user@')).toBeNull();
    expect(maskPatientEmail('a@b@c.com')).toBeNull();
  });

  test('2. BookingConfirmationStep does not falsely claim SMS delivery and handles missing email cleanly', () => {
    const src = readAppFile('components/booking/BookingConfirmationStep.tsx');
    expect(src.includes('via SMS')).toBe(false);
    expect(src.includes('SMS')).toBe(false);
    expect(src.includes('your registered email')).toBe(false);
    expect(src.includes('maskPatientEmail')).toBe(true);
    expect(src.includes('You can review your booking details anytime in My Appointments.')).toBe(
      true,
    );
  });

  test('3. BookingReviewStep and booking flow do not falsely claim SMS reminders', () => {
    const reviewSrc = readAppFile('components/booking/BookingReviewStep.tsx');
    expect(reviewSrc.includes('SMS')).toBe(false);
    expect(reviewSrc.includes('Appointment reminders')).toBe(true);

    const flowSrc = readAppFile('components/booking/useBookingFlow.ts');
    expect(flowSrc.includes('SMS & Calendar reminders enabled')).toBe(false);
    expect(flowSrc.includes('In-App & Push reminders enabled')).toBe(true);
  });
});
