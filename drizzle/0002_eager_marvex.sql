ALTER TABLE `giveaways` ADD `channel_number` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `giveaways` ADD `announced_at` integer;--> statement-breakpoint
UPDATE `giveaways` AS `current`
SET `channel_number` = (
	SELECT COUNT(*) FROM `giveaways` AS `previous`
	WHERE `previous`.`guild_id` = `current`.`guild_id`
	  AND `previous`.`channel_id` = `current`.`channel_id`
	  AND `previous`.`id` <= `current`.`id`
);--> statement-breakpoint
UPDATE `giveaways` SET `announced_at` = COALESCE(`closed_at`, `created_at`) WHERE `status` = 'closed';--> statement-breakpoint
UPDATE `giveaways` SET `rendered_at` = NULL WHERE `status` = 'open';--> statement-breakpoint
UPDATE `giveaways` SET `published_at` = NULL WHERE `status` = 'closed';--> statement-breakpoint
CREATE UNIQUE INDEX `giveaways_channel_number_unique` ON `giveaways` (`guild_id`,`channel_id`,`channel_number`);
