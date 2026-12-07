CREATE TABLE "monthly_story_case_progress" (
    "userId" BIGINT NOT NULL,
    "lastOpenedAt" TIMESTAMP(3),
    "sharePreparedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "monthly_story_case_progress_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "monthly_story_case_progress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
