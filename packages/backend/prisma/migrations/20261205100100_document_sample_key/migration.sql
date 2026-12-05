-- Sample documents (docs/design/onboarding.md § 2): the key a seeded sample
-- carries. Null for every existing row; no backfill.
-- AlterTable
ALTER TABLE "Document" ADD COLUMN "sampleKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Document_workspaceId_sampleKey_key" ON "Document"("workspaceId", "sampleKey");
