-- AlterTable
ALTER TABLE "User" ADD COLUMN     "presenceAway" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ChatPresence" (
    "connectionId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "state" TEXT NOT NULL,
    "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatPresence_pkey" PRIMARY KEY ("connectionId")
);

-- CreateIndex
CREATE INDEX "ChatPresence_userId_idx" ON "ChatPresence"("userId");

-- CreateIndex
CREATE INDEX "ChatPresence_seenAt_idx" ON "ChatPresence"("seenAt");

-- AddForeignKey
ALTER TABLE "ChatPresence" ADD CONSTRAINT "ChatPresence_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Presence is rewritten every couple of minutes and fully rebuilt by the
-- next heartbeats, so it skips the WAL. Prisma does not model UNLOGGED, and
-- `prisma migrate diff` stays clean with it (docs/design/chat-presence.md).
ALTER TABLE "ChatPresence" SET UNLOGGED;
