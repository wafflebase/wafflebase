-- Forms (docs/design/forms/forms.md): the published snapshot, the link to a
-- response tab, the submission inbox the materializer drains into the sheet,
-- and the members who responded (one response per member).
-- CreateTable
CREATE TABLE "FormPublication" (
    "formId" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "audience" TEXT NOT NULL,
    "accepting" BOOLEAN NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "FormPublication_pkey" PRIMARY KEY ("formId")
);

-- CreateTable
CREATE TABLE "FormLink" (
    "formId" TEXT NOT NULL,
    "sheetId" TEXT NOT NULL,
    "tabId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sheetBytes" INTEGER,
    "sheetBytesAt" TIMESTAMP(3),

    CONSTRAINT "FormLink_pkey" PRIMARY KEY ("formId")
);

-- CreateTable
CREATE TABLE "FormSubmission" (
    "id" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "answers" JSONB NOT NULL,
    "display" JSONB NOT NULL,
    "respondentUserId" INTEGER,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3),

    CONSTRAINT "FormSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FormRespondent" (
    "formId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FormRespondent_pkey" PRIMARY KEY ("formId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "FormPublication_publicId_key" ON "FormPublication"("publicId");

-- CreateIndex
CREATE INDEX "FormLink_sheetId_idx" ON "FormLink"("sheetId");

-- CreateIndex
CREATE INDEX "FormSubmission_formId_appliedAt_idx" ON "FormSubmission"("formId", "appliedAt");

-- CreateIndex
CREATE UNIQUE INDEX "FormSubmission_formId_seq_key" ON "FormSubmission"("formId", "seq");

-- AddForeignKey
ALTER TABLE "FormPublication" ADD CONSTRAINT "FormPublication_formId_fkey" FOREIGN KEY ("formId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FormLink" ADD CONSTRAINT "FormLink_formId_fkey" FOREIGN KEY ("formId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FormLink" ADD CONSTRAINT "FormLink_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FormSubmission" ADD CONSTRAINT "FormSubmission_formId_fkey" FOREIGN KEY ("formId") REFERENCES "FormPublication"("formId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FormRespondent" ADD CONSTRAINT "FormRespondent_formId_fkey" FOREIGN KEY ("formId") REFERENCES "FormPublication"("formId") ON DELETE CASCADE ON UPDATE CASCADE;

