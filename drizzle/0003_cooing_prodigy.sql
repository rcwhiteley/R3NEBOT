ALTER TABLE `giveaways` ADD `distributor_id` text;--> statement-breakpoint
ALTER TABLE `winners` ADD `paid_at` integer;--> statement-breakpoint
UPDATE `giveaways` SET `published_at` = NULL WHERE `status` = 'closed';
