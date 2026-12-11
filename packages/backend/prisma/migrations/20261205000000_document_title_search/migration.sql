-- Document title search (docs/design/document-search.md): a trigram index
-- serves `title ILIKE '%q%'`. The extension already exists since the chat
-- message search migration; IF NOT EXISTS keeps this one standalone.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateIndex
CREATE INDEX "Document_title_idx" ON "Document" USING GIN ("title" gin_trgm_ops);
