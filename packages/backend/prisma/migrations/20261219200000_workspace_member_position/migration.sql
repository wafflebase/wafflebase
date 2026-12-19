-- Workspace reorder: each member orders their own workspace list. Existing
-- rows keep today's order (join time, ties by id) as 0, 1, 2, … per user.
-- AlterTable
ALTER TABLE "WorkspaceMember" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;

-- Backfill
UPDATE "WorkspaceMember" AS m
SET "position" = ranked."position"
FROM (
    SELECT "id",
           ROW_NUMBER() OVER (PARTITION BY "userId" ORDER BY "joinedAt", "id") - 1 AS "position"
    FROM "WorkspaceMember"
) AS ranked
WHERE m."id" = ranked."id";

-- CreateIndex
CREATE INDEX "WorkspaceMember_userId_position_idx" ON "WorkspaceMember"("userId", "position");
