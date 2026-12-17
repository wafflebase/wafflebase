-- UI language (docs/design/i18n.md): "en" | "ko", or null to follow the
-- browser. Read by pushes, which render in the recipient's language.
ALTER TABLE "User" ADD COLUMN "locale" TEXT;
