import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// Document inbox — referral letters issued by facilities (read-only, upserted from sync/changes)
export const inboxReferralLetters = sqliteTable(
  'inbox_referral_letters',
  {
    id: text('id').primaryKey(),
    patientId: text('patient_id').notNull(),
    referralNumber: text('referral_number').notNull(),
    issuerName: text('issuer_name').notNull(),
    referringDoctorName: text('referring_doctor_name').notNull(),
    referringDoctorPrcLicense: text('referring_doctor_prc_license'),
    referredToDoctor: text('referred_to_doctor'),
    referredToFacility: text('referred_to_facility').notNull(),
    referredDepartment: text('referred_department').notNull(),
    urgency: text('urgency').notNull().default('Routine'),
    reasonForReferral: text('reason_for_referral').notNull(),
    provisionalDiagnosis: text('provisional_diagnosis').notNull(),
    clinicalSummary: text('clinical_summary').notNull(),
    currentMedications: text('current_medications'),
    attachedDiagnostics: text('attached_diagnostics'),
    verificationUrl: text('verification_url'),
    referralDate: integer('referral_date', { mode: 'timestamp_ms' }).notNull(),
    issuedAt: integer('issued_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => ({
    patientIssuedIdx: index('idx_inbox_referral_letters_patient_issued').on(t.patientId, t.issuedAt),
  }),
);

export type InboxReferralLetter = typeof inboxReferralLetters.$inferSelect;
export type NewInboxReferralLetter = typeof inboxReferralLetters.$inferInsert;
