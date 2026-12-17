-- Share cards (docs/design/share-link-previews.md): the branded og:image blob,
-- the client's key for what it shows and when it was last written. Null for
-- every existing row; cards are drawn by clients.
-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "shareCardAt" TIMESTAMP(3),
ADD COLUMN     "shareCardId" TEXT,
ADD COLUMN     "shareCardKey" TEXT;
