-- Presence location (docs/design/chat-presence.md): the document each tab
-- is showing, when its document or state last changed, and the person's
-- "Show which document I'm in". ChatPresence stays UNLOGGED; adding a
-- column does not change that.
ALTER TABLE "User" ADD COLUMN "presenceShowDocument" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ChatPresence" ADD COLUMN "documentId" TEXT;
ALTER TABLE "ChatPresence" ADD COLUMN "movedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
