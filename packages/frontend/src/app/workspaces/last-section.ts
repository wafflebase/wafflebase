/**
 * The section a person last worked in, per workspace, kept in
 * `localStorage`: the workspace home (`/w/:workspaceId`) sends them back
 * there. Someone new starts in Chat; a team that does not use chat goes to
 * Documents once and stays there.
 *
 * Keyed by the workspace's id, not its slug, so renaming a workspace keeps
 * the memory. Written only when the Chat page or the documents list mounts:
 * opening a document, Templates, Trash or Settings leaves it as it was.
 *
 * A convenience only: storage can be missing or throw, and every access is
 * guarded.
 */
export type WorkspaceSection = "chat" | "documents";

const LAST_SECTION_KEY = (workspaceId: string) =>
  `wafflebase:workspace-section:${workspaceId}`;

/** The last section, or `"chat"` when nothing (valid) is stored. */
export function readLastSection(workspaceId: string): WorkspaceSection {
  try {
    const value = window.localStorage.getItem(LAST_SECTION_KEY(workspaceId));
    return value === "documents" ? "documents" : "chat";
  } catch {
    return "chat";
  }
}

export function writeLastSection(
  workspaceId: string,
  section: WorkspaceSection,
): void {
  try {
    window.localStorage.setItem(LAST_SECTION_KEY(workspaceId), section);
  } catch {
    // A convenience only.
  }
}
