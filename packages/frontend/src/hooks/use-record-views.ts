import { useQuery } from "@tanstack/react-query";

import { fetchRecordViews } from "@/api/analytics";

export const RECORD_VIEWS_KEY = ["analytics", "record-views"] as const;

/**
 * "Record my document views": true or false once loaded, undefined while
 * loading, null against a backend without the setting. Only `true` means
 * the member tracker may send. With `enabled` false nothing is fetched (a
 * value already cached is still returned), so the tracker asks only on
 * document routes.
 */
export function useRecordViews(enabled = true): boolean | null | undefined {
  const { data } = useQuery({
    queryKey: RECORD_VIEWS_KEY,
    queryFn: fetchRecordViews,
    staleTime: Infinity,
    enabled,
  });
  return data;
}
