-- Locale and locale-family metadata on template listings.
-- See docs/design/template-catalog-scaling.md §1 "Locale policy" and §4.
-- Additive: every existing listing is English, and has no family until
-- `sync:templates` writes one.
ALTER TABLE "TemplateListing" ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'en';
ALTER TABLE "TemplateListing" ADD COLUMN "familyKey" TEXT;

-- CreateIndex
CREATE INDEX "TemplateListing_visibility_status_locale_useCount_idx" ON "TemplateListing"("visibility", "status", "locale", "useCount");
