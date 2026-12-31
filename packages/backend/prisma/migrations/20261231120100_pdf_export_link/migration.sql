-- CreateTable
CREATE TABLE "PdfExportLink" (
    "tokenHash" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usesLeft" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PdfExportLink_pkey" PRIMARY KEY ("tokenHash")
);

-- CreateIndex
CREATE INDEX "PdfExportLink_documentId_idx" ON "PdfExportLink"("documentId");

-- CreateIndex
CREATE INDEX "PdfExportLink_userId_idx" ON "PdfExportLink"("userId");

-- CreateIndex
CREATE INDEX "PdfExportLink_expiresAt_idx" ON "PdfExportLink"("expiresAt");

-- AddForeignKey
ALTER TABLE "PdfExportLink" ADD CONSTRAINT "PdfExportLink_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdfExportLink" ADD CONSTRAINT "PdfExportLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
