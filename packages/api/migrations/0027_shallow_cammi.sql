ALTER TABLE `puzzle` ADD `vocab_language` text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE `puzzle` ADD `vocab_word` text;--> statement-breakpoint
ALTER TABLE `puzzle` ADD `vocab_meaning` text;--> statement-breakpoint
ALTER TABLE `puzzle` ADD `vocab_example` text;--> statement-breakpoint
ALTER TABLE `puzzle` ADD `vocab_synonym` text;--> statement-breakpoint
ALTER TABLE `puzzle` ADD `vocab_translation` text;