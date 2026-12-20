-- TemplateListing.workspaceId is denormalized from the document's workspace
-- with ON DELETE CASCADE, and moving a document used to leave it behind. A
-- later delete of the old workspace then cascaded away listings whose
-- documents had already left it (the public gallery emptied on 2026-12-19).
-- Moves now update it in the same transaction; this realigns rows that
-- drifted before that fix. Data only, no schema change.
UPDATE "TemplateListing" l
SET "workspaceId" = d."workspaceId"
FROM "Document" d
WHERE d.id = l."documentId"
  AND l."workspaceId" <> d."workspaceId";

-- A comment's ContentReport carries the same cascading copy, with the same
-- hazard: an open report on a moved document died with the old workspace.
UPDATE "ContentReport" r
SET "workspaceId" = d."workspaceId"
FROM "Document" d
WHERE d.id = r."documentId"
  AND r."targetType" = 'comment'
  AND r."workspaceId" <> d."workspaceId";
