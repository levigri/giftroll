CREATE TABLE "nickname_task_progress" (
    "userId" BIGINT NOT NULL,
    "streakDays" INTEGER NOT NULL DEFAULT 0,
    "lastProfileCheckAt" TIMESTAMP(3),
    "nextRewardAt" TIMESTAMP(3),
    "rewardExpiresAt" TIMESTAMP(3),
    "pendingReward" INTEGER,
    "telegramLevel" INTEGER,
    "lastClaimedAt" TIMESTAMP(3),
    CONSTRAINT "nickname_task_progress_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "nickname_task_progress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);