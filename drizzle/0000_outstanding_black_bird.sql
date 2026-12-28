CREATE TABLE `channel_stats` (
	`guild_id` text NOT NULL,
	`channel_id` text NOT NULL,
	`user_id` text NOT NULL,
	`display_name` text NOT NULL,
	`participations` integer DEFAULT 0 NOT NULL,
	`wins` integer DEFAULT 0 NOT NULL,
	`weight` integer DEFAULT 1 NOT NULL,
	PRIMARY KEY(`guild_id`, `channel_id`, `user_id`)
);
--> statement-breakpoint
CREATE INDEX `channel_stats_ranking_idx` ON `channel_stats` (`guild_id`,`channel_id`,`wins`);--> statement-breakpoint
CREATE TABLE `entries` (
	`giveaway_id` integer NOT NULL,
	`user_id` text NOT NULL,
	`display_name` text NOT NULL,
	`joined_at` integer NOT NULL,
	PRIMARY KEY(`giveaway_id`, `user_id`),
	FOREIGN KEY (`giveaway_id`) REFERENCES `giveaways`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `entries_giveaway_joined_idx` ON `entries` (`giveaway_id`,`joined_at`);--> statement-breakpoint
CREATE TABLE `giveaways` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`guild_id` text NOT NULL,
	`channel_id` text NOT NULL,
	`message_id` text,
	`creator_id` text NOT NULL,
	`name` text NOT NULL,
	`prize` text NOT NULL,
	`winner_count` integer NOT NULL,
	`weighted` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`closed_at` integer,
	`published_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `giveaways_message_id_unique` ON `giveaways` (`message_id`);--> statement-breakpoint
CREATE INDEX `giveaways_due_idx` ON `giveaways` (`status`,`ends_at`);--> statement-breakpoint
CREATE TABLE `winners` (
	`giveaway_id` integer NOT NULL,
	`user_id` text NOT NULL,
	PRIMARY KEY(`giveaway_id`, `user_id`),
	FOREIGN KEY (`giveaway_id`) REFERENCES `giveaways`(`id`) ON UPDATE no action ON DELETE cascade
);
