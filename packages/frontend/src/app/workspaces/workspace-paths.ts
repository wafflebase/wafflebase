/**
 * The two places a link into a workspace can mean, as named helpers so no
 * call site has to guess what a bare `/w/<slug>` lands on.
 *
 * - `workspaceHomePath` — **entering** a workspace: the `/` redirect, the
 *   workspace switcher, accepting an invite. The home (`WorkspaceHome`)
 *   forwards to Chat or Documents, wherever the person last worked.
 * - `workspaceDocumentsPath` — **returning to the list**: an editor's
 *   fallback when its document is gone, a viewer's back button, the
 *   sidebar's Documents item. Someone who left the list to open a document
 *   expects to come back to it, not to the home.
 *
 * `workspaceRef` is a slug or an id; both resolve.
 * See docs/design/chat-first-workspace.md.
 */
export function workspaceHomePath(workspaceRef: string): string {
  return `/w/${workspaceRef}`;
}

export function workspaceDocumentsPath(
  workspaceRef: string,
  folderId?: string | null,
): string {
  const path = `/w/${workspaceRef}/documents`;
  return folderId ? `${path}?folder=${encodeURIComponent(folderId)}` : path;
}
