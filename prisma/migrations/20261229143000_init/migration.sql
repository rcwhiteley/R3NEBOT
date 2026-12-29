CREATE TABLE "giveaways" (
  "id" SERIAL NOT NULL,
  "guild_id" TEXT NOT NULL,
  "channel_id" TEXT NOT NULL,
  "channel_number" INTEGER NOT NULL DEFAULT 0,
  "message_id" TEXT,
  "creator_id" TEXT NOT NULL,
  "distributor_id" TEXT,
  "name" TEXT NOT NULL,
  "prize" TEXT NOT NULL,
  "winner_count" INTEGER NOT NULL,
  "weighted" BOOLEAN NOT NULL,
  "ends_at" BIGINT NOT NULL,
  "status" TEXT NOT NULL,
  "created_at" BIGINT NOT NULL,
  "closed_at" BIGINT,
  "published_at" BIGINT,
  "announced_at" BIGINT,
  CONSTRAINT "giveaways_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "entries" (
  "giveaway_id" INTEGER NOT NULL,
  "user_id" TEXT NOT NULL,
  "display_name" TEXT NOT NULL,
  "joined_at" BIGINT NOT NULL,
  CONSTRAINT "entries_pkey" PRIMARY KEY ("giveaway_id", "user_id")
);

CREATE TABLE "winners" (
  "giveaway_id" INTEGER NOT NULL,
  "user_id" TEXT NOT NULL,
  "paid_at" BIGINT,
  CONSTRAINT "winners_pkey" PRIMARY KEY ("giveaway_id", "user_id")
);

CREATE TABLE "channel_stats" (
  "guild_id" TEXT NOT NULL,
  "channel_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "display_name" TEXT NOT NULL,
  "participations" INTEGER NOT NULL DEFAULT 0,
  "wins" INTEGER NOT NULL DEFAULT 0,
  "weight" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "channel_stats_pkey" PRIMARY KEY ("guild_id", "channel_id", "user_id")
);

CREATE UNIQUE INDEX "giveaways_message_id_unique" ON "giveaways"("message_id");
CREATE UNIQUE INDEX "giveaways_channel_number_unique" ON "giveaways"("guild_id", "channel_id", "channel_number");
CREATE INDEX "giveaways_due_idx" ON "giveaways"("status", "ends_at");
CREATE INDEX "entries_giveaway_joined_idx" ON "entries"("giveaway_id", "joined_at");
CREATE INDEX "channel_stats_ranking_idx" ON "channel_stats"("guild_id", "channel_id", "wins");

ALTER TABLE "entries" ADD CONSTRAINT "entries_giveaway_id_fkey"
  FOREIGN KEY ("giveaway_id") REFERENCES "giveaways"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "winners" ADD CONSTRAINT "winners_giveaway_id_fkey"
  FOREIGN KEY ("giveaway_id") REFERENCES "giveaways"("id") ON DELETE CASCADE ON UPDATE CASCADE;
