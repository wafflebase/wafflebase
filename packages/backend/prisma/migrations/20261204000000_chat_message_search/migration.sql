-- Message search (docs/design/chat.md § Search): a trigram index serves
-- `body ILIKE '%q%'`. pg_trgm is a trusted extension, so the database owner
-- can create it without superuser.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateIndex
CREATE INDEX "ChatMessage_body_idx" ON "ChatMessage" USING GIN ("body" gin_trgm_ops);
