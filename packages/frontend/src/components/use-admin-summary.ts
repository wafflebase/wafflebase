import { useQuery } from "@tanstack/react-query";
import {
  ADMIN_SUMMARY_KEY,
  fetchAdminSummary,
  type AdminSummary,
} from "@/api/admin";

/**
 * The admin queues' counts, fetched only for an admin: anyone else would get
 * a 403 for nothing. A minute stale is fine for a count that only says
 * "something waits"; the admin pages invalidate it after each decision.
 */
export function useAdminSummary(isAdmin: boolean) {
  return useQuery({
    queryKey: ADMIN_SUMMARY_KEY,
    queryFn: fetchAdminSummary,
    enabled: isAdmin,
    staleTime: 60_000,
    retry: false,
  });
}

/** How much waits in total; drives the dot on the sidebar avatar. */
export function adminWaitingTotal(summary: AdminSummary | undefined): number {
  if (!summary) return 0;
  return (
    summary.templateReviews + summary.templateReports + summary.contentReports
  );
}
