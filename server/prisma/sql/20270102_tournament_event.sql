-- Новый турнир: прогресс снежков теперь отдельный для каждого события.
ALTER TABLE "winter_event_progress" ADD COLUMN IF NOT EXISTS "eventId" TEXT NOT NULL DEFAULT 'winter-2026';

ALTER TABLE "winter_event_progress" DROP CONSTRAINT IF EXISTS "winter_event_progress_pkey";
ALTER TABLE "winter_event_progress" ADD CONSTRAINT "winter_event_progress_pkey" PRIMARY KEY ("eventId", "userId");

DROP INDEX IF EXISTS "winter_event_progress_snowballs_idx";
CREATE INDEX IF NOT EXISTS "winter_event_progress_eventId_snowballs_idx" ON "winter_event_progress" ("eventId", "snowballs");
