CREATE TABLE "mines_rounds" (
  "id" TEXT NOT NULL,
  "userId" BIGINT NOT NULL,
  "status" TEXT NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'STARS',
  "bet" DOUBLE PRECISION NOT NULL,
  "betStars" DOUBLE PRECISION NOT NULL,
  "boardDimension" INTEGER NOT NULL,
  "mineCount" INTEGER NOT NULL,
  "mines" INTEGER[],
  "revealed" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
  "multiplier" DOUBLE PRECISION NOT NULL DEFAULT 1,
  "payout" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "isBetaMode" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3),
  CONSTRAINT "mines_rounds_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mines_rounds_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "mines_rounds_userId_status_idx" ON "mines_rounds"("userId", "status");
