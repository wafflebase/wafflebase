import { useSyncExternalStore } from "react";
import { getSnapshot, subscribe, type DownloadItem } from "./download-queue";

/**
 * Subscribe a component to the module-level download queue. Same contract as
 * `useUploadQueue`: the snapshot is a stable array that changes only on a
 * real mutation.
 */
export function useDownloadQueue(): readonly DownloadItem[] {
  return useSyncExternalStore(subscribe, getSnapshot);
}
