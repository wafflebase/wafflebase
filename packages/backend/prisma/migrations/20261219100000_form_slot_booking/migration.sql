-- Forms slot booking (docs/design/forms/forms.md § Slot booking): one row per
-- seat taken on a capacity-limited datetime slot, confirmed or waitlisted.
-- CreateTable
CREATE TABLE "FormSlotBooking" (
    "id" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "submissionSeq" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FormSlotBooking_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FormSlotBooking_formId_questionId_slot_idx" ON "FormSlotBooking"("formId", "questionId", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "FormSlotBooking_formId_questionId_submissionSeq_key" ON "FormSlotBooking"("formId", "questionId", "submissionSeq");

-- AddForeignKey
ALTER TABLE "FormSlotBooking" ADD CONSTRAINT "FormSlotBooking_formId_fkey" FOREIGN KEY ("formId") REFERENCES "FormPublication"("formId") ON DELETE CASCADE ON UPDATE CASCADE;
