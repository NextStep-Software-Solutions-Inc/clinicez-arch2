ALTER TABLE `inbox_lab_results` ADD `local_path` text;--> statement-breakpoint
ALTER TABLE `inbox_lab_results` ADD `is_cached` integer DEFAULT false NOT NULL;
