-- Member view analytics (docs/design/workspace-analytics-tabs.md § Privacy):
-- the person's "Record my document views". Defaults on; off drops their
-- editor opens at ingest.
ALTER TABLE "User" ADD COLUMN "analyticsRecordViews" BOOLEAN NOT NULL DEFAULT true;
