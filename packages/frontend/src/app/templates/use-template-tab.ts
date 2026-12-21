import { useQuery } from "@tanstack/react-query";
import { browseTemplates } from "@/api/templates";

export type TemplateTab = "workspace" | "public";

/**
 * Which tab a template picker opens on: the workspace's own templates when
 * it has any, otherwise the public gallery. A new workspace has none, and
 * opening on an empty tab with a "publish one first" hint read as if
 * templates were missing altogether.
 *
 * Asks for a single workspace listing. Undefined until it answers, so the
 * picker mounts its tabs once, on the right one, instead of switching under
 * the person. A failed probe falls back to the workspace tab, which shows
 * its own error.
 */
export function useTemplateTab(
  workspaceId: string | undefined,
): TemplateTab | undefined {
  const { data, isError } = useQuery({
    queryKey: ["templates", "workspace-has-any", workspaceId],
    queryFn: () =>
      browseTemplates({ scope: "workspace", workspaceId, limit: 1 }),
    enabled: !!workspaceId,
    retry: false,
  });
  if (isError) return "workspace";
  if (!data) return undefined;
  return data.items.length > 0 ? "workspace" : "public";
}
