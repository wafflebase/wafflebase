-- Workspace chat is opt-in (docs/design/chat-first-workspace.md § Chat is
-- opt-in). Every workspace, existing ones included, starts with it off; an
-- owner turns it on in Workspace Settings. Channels and messages are kept,
-- so turning it back on shows them again.
ALTER TABLE "Workspace" ADD COLUMN "chatEnabled" BOOLEAN NOT NULL DEFAULT false;
