ALTER TABLE "pvp_rounds" ADD COLUMN IF NOT EXISTS "game" TEXT NOT NULL DEFAULT 'pvp';
CREATE INDEX IF NOT EXISTS "pvp_rounds_game_status_idx" ON "pvp_rounds"("game", "status");

CREATE TABLE IF NOT EXISTS "raid_rounds" (
  "id" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'STARS',
  "prizeId" TEXT NOT NULL,
  "prizeName" TEXT NOT NULL,
  "prizeEmoji" TEXT NOT NULL,
  "prizePrice" DOUBLE PRECISION NOT NULL,
  "totalStars" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "greenChance" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "greenHit" BOOLEAN,
  "winnerId" BIGINT,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "raid_rounds_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "raid_rounds_status_idx" ON "raid_rounds"("status");

CREATE TABLE IF NOT EXISTS "raid_participants" (
  "id" TEXT NOT NULL,
  "roundId" TEXT NOT NULL,
  "userId" BIGINT NOT NULL,
  "username" TEXT,
  "stars" DOUBLE PRECISION NOT NULL,
  "isBot" BOOLEAN NOT NULL DEFAULT false,
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "raid_participants_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "raid_participants_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "raid_rounds"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "raid_participants_roundId_userId_key" ON "raid_participants"("roundId", "userId");
CREATE INDEX IF NOT EXISTS "raid_participants_userId_idx" ON "raid_participants"("userId");

CREATE TABLE IF NOT EXISTS "slot_states" (
  "userId" BIGINT NOT NULL,
  "freeSpinsLeft" INTEGER NOT NULL DEFAULT 0,
  "freeSpinMultiplier" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "freeSpinBet" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "freeSpinBetStars" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "freeSpinCurrency" TEXT NOT NULL DEFAULT 'STARS',
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "slot_states_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE IF NOT EXISTS "slot_spins" (
  "id" TEXT NOT NULL,
  "userId" BIGINT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'STARS',
  "bet" DOUBLE PRECISION NOT NULL,
  "betStars" DOUBLE PRECISION NOT NULL,
  "isFreeSpin" BOOLEAN NOT NULL DEFAULT false,
  "winMultiplier" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "payout" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "freeSpinsAwarded" INTEGER NOT NULL DEFAULT 0,
  "isBetaMode" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "slot_spins_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "slot_spins_userId_createdAt_idx" ON "slot_spins"("userId", "createdAt");
