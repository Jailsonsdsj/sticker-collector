CREATE TABLE `vocabulary_word` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`language` text NOT NULL,
	`word` text NOT NULL,
	`meaning` text,
	`example` text,
	`synonym` text,
	`translation` text,
	`puzzle_id` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`puzzle_id`) REFERENCES `puzzle`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `vocabulary_word_free_idx` ON `vocabulary_word` (`user_id`,`puzzle_id`,`created_at`);