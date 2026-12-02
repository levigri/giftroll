CREATE TABLE "winter_event_progress" (
  "userId" BIGINT NOT NULL,
  "snowballs" INTEGER NOT NULL DEFAULT 0,
  "streakDay" INTEGER NOT NULL DEFAULT 0,
  "lastStreakDate" TEXT,
  "caseSpendStars" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "caseMilestoneTier" INTEGER NOT NULL DEFAULT 0,
  "pvpRemainderStars" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "winter_event_progress_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "winter_event_progress_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "winter_event_progress_snowballs_idx" ON "winter_event_progress"("snowballs");

CREATE TABLE "winter_event_ledger" (
  "id" TEXT NOT NULL,
  "userId" BIGINT NOT NULL,
  "sourceType" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "snowballs" INTEGER NOT NULL DEFAULT 0,
  "starsAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "winter_event_ledger_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "winter_event_ledger_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "winter_event_ledger_userId_sourceType_sourceId_key"
  ON "winter_event_ledger"("userId", "sourceType", "sourceId");
CREATE INDEX "winter_event_ledger_userId_createdAt_idx"
  ON "winter_event_ledger"("userId", "createdAt");

CREATE TABLE "winter_event_settlements" (
  "eventId" TEXT NOT NULL,
  "results" TEXT NOT NULL DEFAULT '[]',
  "settledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "winter_event_settlements_pkey" PRIMARY KEY ("eventId")
);
