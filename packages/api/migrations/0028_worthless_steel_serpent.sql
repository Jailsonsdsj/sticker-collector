CREATE TABLE `weekly_offer` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`week_start` text NOT NULL,
	`slot` integer NOT NULL,
	`album_id` text,
	`puzzle_id` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`album_id`) REFERENCES `album`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`puzzle_id`) REFERENCES `puzzle`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "weekly_offer_one_item" CHECK(("weekly_offer"."album_id" IS NULL) <> ("weekly_offer"."puzzle_id" IS NULL)),
	CONSTRAINT "weekly_offer_slot_range" CHECK("weekly_offer"."slot" >= 0 AND "weekly_offer"."slot" < 8)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `weekly_offer_slot_uq` ON `weekly_offer` (`user_id`,`week_start`,`slot`);--> statement-breakpoint
CREATE UNIQUE INDEX `weekly_offer_album_uq` ON `weekly_offer` (`user_id`,`week_start`,`album_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `weekly_offer_puzzle_uq` ON `weekly_offer` (`user_id`,`week_start`,`puzzle_id`);