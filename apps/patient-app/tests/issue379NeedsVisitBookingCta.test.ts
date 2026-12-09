import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildNeedsVisitBookingParams,
  isNeedsVisitConversation,
} from '../services/comms/threadHelpers';

describe('Issue #379: Book an Appointment CTA on Closed NeedsVisit Triage Threads', () => {
  test('isNeedsVisitConversation matches NeedsVisit status or triageDisposition only', () => {
    expect(isNeedsVisitConversation({ status: 'NeedsVisit', triageDisposition: null })).toBe(true);
    expect(isNeedsVisitConversation({ status: 'Closed', triageDisposition: 'NeedsVisit' })).toBe(true);

    for (const status of ['Answered', 'Declined', 'Resolved', 'Closed', 'Routed', 'WithTriage'] as const) {
      expect(isNeedsVisitConversation({ status, triageDisposition: null })).toBe(false);
    }
    expect(isNeedsVisitConversation(null)).toBe(false);
    expect(isNeedsVisitConversation(undefined)).toBe(false);
  });

  test('buildNeedsVisitBookingParams carries clinicId and non-redundant reason into booking flow', () => {
    expect(
      buildNeedsVisitBookingParams({
        homeFacilityId: '11111111-1111-4111-8111-111111111111',
        homeFacilityType: 'Clinic',
        subject: 'Persistent migraine follow-up',
        category: 'ClinicalQuestion',
      }),
    ).toEqual({
      clinicId: '11111111-1111-4111-8111-111111111111',
      reason: 'Persistent migraine follow-up',
    });

    // Redundant category subject is omitted while clinicId is preserved
    expect(
      buildNeedsVisitBookingParams({
        homeFacilityId: '11111111-1111-4111-8111-111111111111',
        homeFacilityType: 'Clinic',
        subject: 'Clinical Question',
        category: 'ClinicalQuestion',
      }),
    ).toEqual({
      clinicId: '11111111-1111-4111-8111-111111111111',
    });

    // Non-clinic facility (e.g. Pharmacy) omits clinicId
    expect(
      buildNeedsVisitBookingParams({
        homeFacilityId: '22222222-2222-4222-8222-222222222222',
        homeFacilityType: 'Pharmacy',
        subject: 'Medication refill inquiry',
        category: 'Refill',
      }),
    ).toEqual({
      reason: 'Medication refill inquiry',
    });

    expect(buildNeedsVisitBookingParams(null)).toBeUndefined();
  });

  test('ConversationThread.screen wires Book an Appointment CTA strictly for NeedsVisit while keeping thread read-only', () => {
    const screenSrc = fs.readFileSync(
      path.resolve(import.meta.dir, '../navigation/screens/messages/ConversationThread.screen.tsx'),
      'utf8',
    );

    expect(screenSrc).toContain('isNeedsVisitConversation(conversation)');
    expect(screenSrc).toContain("navigation.navigate('BookingDraftScreen', buildNeedsVisitBookingParams(conversation))");
    expect(screenSrc).toContain('label="Book an Appointment"');
    expect(screenSrc).toContain('testID="needs-visit-book-appointment-btn"');
    expect(screenSrc).toContain('isArchived={isClosed}');
    expect(screenSrc).toContain('isReadOnly={isClosed}');
    expect(screenSrc).toContain('onPickAttachment={isClosed ? undefined : handlePickAttachment}');
  });
});
