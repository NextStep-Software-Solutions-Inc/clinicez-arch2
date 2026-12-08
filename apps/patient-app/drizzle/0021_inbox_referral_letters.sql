CREATE TABLE IF NOT EXISTS `inbox_referral_letters` (
	`id` text PRIMARY KEY NOT NULL,
	`patient_id` text NOT NULL,
	`referral_number` text NOT NULL,
	`issuer_name` text NOT NULL,
	`referring_doctor_name` text NOT NULL,
	`referring_doctor_prc_license` text,
	`referred_to_doctor` text,
	`referred_to_facility` text NOT NULL,
	`referred_department` text NOT NULL,
	`urgency` text DEFAULT 'Routine' NOT NULL,
	`reason_for_referral` text NOT NULL,
	`provisional_diagnosis` text NOT NULL,
	`clinical_summary` text NOT NULL,
	`current_medications` text,
	`attached_diagnostics` text,
	`verification_url` text,
	`referral_date` integer NOT NULL,
	`issued_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_inbox_referral_letters_patient_issued` ON `inbox_referral_letters` (`patient_id`,`issued_at`);
