CREATE TABLE "astra_start_callbacks" (
    "id" TEXT NOT NULL,
    "telegramUpdateId" INTEGER NOT NULL,
    "payload" TEXT,
    "telegramUserId" BIGINT,
    "startedAt" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastHttpStatus" INTEGER,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deliveredAt" TIMESTAMP(3),

    CONSTRAINT "astra_start_callbacks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "astra_start_callbacks_telegramUpdateId_key"
ON "astra_start_callbacks"("telegramUpdateId");

CREATE INDEX "astra_start_callbacks_status_nextAttemptAt_idx"
ON "astra_start_callbacks"("status", "nextAttemptAt");
