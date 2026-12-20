import type { UniqueIdentifier } from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import type { Workspace } from "@/api/workspaces";

/**
 * The list after dragging `activeId` onto `overId`, or null when the drop
 * changes nothing (dropped in place, outside the list, or on an unknown id).
 */
export function moveWorkspace(
  workspaces: Workspace[],
  activeId: UniqueIdentifier,
  overId: UniqueIdentifier | null | undefined,
): Workspace[] | null {
  if (overId == null || activeId === overId) return null;
  const from = workspaces.findIndex((ws) => ws.id === activeId);
  const to = workspaces.findIndex((ws) => ws.id === overId);
  if (from === -1 || to === -1) return null;
  return arrayMove(workspaces, from, to);
}
