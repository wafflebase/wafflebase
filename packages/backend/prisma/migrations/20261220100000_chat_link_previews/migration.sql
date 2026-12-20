-- CreateTable
CREATE TABLE "LinkPreview" (
    "urlHash" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "kind" TEXT,
    "title" TEXT,
    "description" TEXT,
    "siteName" TEXT,
    "imageId" TEXT,
    "imageWidth" INTEGER,
    "imageHeight" INTEGER,
    "fetchedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LinkPreview_pkey" PRIMARY KEY ("urlHash")
);

-- CreateTable
CREATE TABLE "ChatMessageUnfurl" (
    "messageId" TEXT NOT NULL,
    "urlHash" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "channelId" TEXT NOT NULL,
    "dismissed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessageUnfurl_pkey" PRIMARY KEY ("messageId","urlHash")
);

-- CreateIndex
CREATE INDEX "ChatMessageUnfurl_channelId_createdAt_idx" ON "ChatMessageUnfurl"("channelId", "createdAt");

-- CreateIndex
CREATE INDEX "ChatMessageUnfurl_urlHash_idx" ON "ChatMessageUnfurl"("urlHash");

-- AddForeignKey
ALTER TABLE "ChatMessageUnfurl" ADD CONSTRAINT "ChatMessageUnfurl_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessageUnfurl" ADD CONSTRAINT "ChatMessageUnfurl_urlHash_fkey" FOREIGN KEY ("urlHash") REFERENCES "LinkPreview"("urlHash") ON DELETE CASCADE ON UPDATE CASCADE;

