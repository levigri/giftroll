CREATE TABLE "winter_snowflake_gifts" (
  "id" TEXT NOT NULL,
  "userId" BIGINT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "recipientType" TEXT NOT NULL,
  "snowballs" INTEGER NOT NULL,
  "sentAt" TIMESTAMP(3),
  "claimedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "winter_snowflake_gifts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "winter_snowflake_gifts_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "winter_snowflake_gifts_campaignId_userId_key"
  ON "winter_snowflake_gifts"("campaignId", "userId");
CREATE INDEX "winter_snowflake_gifts_campaignId_sentAt_idx"
  ON "winter_snowflake_gifts"("campaignId", "sentAt");
CREATE INDEX "winter_snowflake_gifts_userId_createdAt_idx"
  ON "winter_snowflake_gifts"("userId", "createdAt");
