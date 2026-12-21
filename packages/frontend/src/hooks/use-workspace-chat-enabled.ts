import { useQuery } from "@tanstack/react-query";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";

/**
 * Whether workspace chat is on for the workspace a route or document names,
 * by id or slug. Chat is opt-in per workspace: an owner turns it on in
 * Workspace Settings (docs/design/chat-first-workspace.md § Chat is
 * opt-in).
 *
 * False until the workspace list resolves and for an unknown workspace, so
 * chat appears once it is known to be on rather than flashing and
 * disappearing.
 */
export function useWorkspaceChatEnabled(
  idOrSlug: string | undefined,
): boolean {
  const { data: workspaces } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
    enabled: !!idOrSlug,
  });
  if (!idOrSlug) return false;
  return isChatEnabled(workspaces, idOrSlug);
}

/** Whether any workspace the user belongs to has chat on. */
export function useAnyWorkspaceChatEnabled(): boolean {
  const { data: workspaces } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
  });
  return !!workspaces?.some((w) => w.chatEnabled);
}

export function isChatEnabled(
  workspaces: readonly Workspace[] | undefined,
  idOrSlug: string,
): boolean {
  return !!workspaces?.find((w) => w.id === idOrSlug || w.slug === idOrSlug)
    ?.chatEnabled;
}
