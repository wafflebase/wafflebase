-- Gallery funnel: landing-page/preview opens, the denominator of useCount.
-- See docs/design/template-gallery.md.
ALTER TABLE "TemplateListing" ADD COLUMN "viewCount" INTEGER NOT NULL DEFAULT 0;
