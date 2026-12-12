-- Workspace custom emoji. See docs/design/chat-custom-emoji.md.

-- CreateTable
CREATE TABLE "WorkspaceEmoji" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "imageId" TEXT NOT NULL,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceEmoji_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceEmoji_workspaceId_name_key" ON "WorkspaceEmoji"("workspaceId", "name");

-- AddForeignKey
ALTER TABLE "WorkspaceEmoji" ADD CONSTRAINT "WorkspaceEmoji_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceEmoji" ADD CONSTRAINT "WorkspaceEmoji_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
