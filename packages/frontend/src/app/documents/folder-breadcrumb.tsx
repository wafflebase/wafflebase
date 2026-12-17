import type { Folder } from "@/types/documents";
import { folderPath } from "./folder-path";
import { documentListMessages } from "./document-list.messages";

/**
 * Breadcrumb trail from the workspace root down to the current folder.
 * Each ancestor (including the "Home" root) navigates via `onNavigate` and
 * takes dropped documents; the current folder is where you already are, so
 * it is plain text marked `aria-current`.
 */
export function FolderBreadcrumb({
  folders,
  folderId,
  onNavigate,
  onDropDocs,
}: {
  folders: Folder[];
  folderId: string | null;
  onNavigate: (id: string | null) => void;
  onDropDocs?: (targetFolderId: string | null, dataTransfer: DataTransfer) => void;
}) {
  const t = documentListMessages();
  const full: Array<{ id: string | null; name: string }> = [
    { id: null, name: t.home },
    ...folderPath(folders, folderId).map((f) => ({ id: f.id, name: f.name })),
  ];
  // Past Home / parent / current, the ancestors between collapse into one
  // "…": each one kept a readable minimum, and a deep trail of them
  // overflowed a phone however short the names. The parent stays, so the
  // way up is still one step.
  const hidden = full.length > 3 ? full.slice(1, -2) : [];
  const trail =
    hidden.length > 0 ? [full[0], ...full.slice(-2)] : full;
  // Text-sized on a mouse; on a fingertip each ancestor is 44px tall, the
  // floor the app's buttons take (a 20px-tall "Home" is a near miss). The
  // negative margin hands the extra height back to the padding around the
  // trail, so the target grows without pushing the list down. No segment
  // wraps: each truncates instead, so two long folder names cannot stack
  // the trail into a three-line block on a phone.
  const segment =
    "focus-ring block min-w-0 truncate rounded-xs hover:text-foreground pointer-coarse:-my-3 pointer-coarse:leading-11";
  return (
    <nav aria-label={t.breadcrumb}>
      <ol className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground">
        {trail.map((f, i) => {
          // By id, not position: while the current folder can't be resolved
          // (folders still loading, or deleted under the URL) the trail is
          // Home alone, and Home must stay a way back rather than read as
          // where you are.
          const current = f.id === folderId;
          return (
            <li
              key={f.id ?? "root"}
              // The current folder keeps the most room (it is the one being
              // read); Home never shrinks; middle ancestors share the rest
              // but keep enough to show a few letters and the ellipsis.
              className={`flex items-center gap-1 ${
                current
                  ? "min-w-0 max-w-[60%] shrink-0"
                  : i === 0
                    ? "shrink-0"
                    : "min-w-16"
              }`}
            >
              {i > 0 && <span aria-hidden>/</span>}
              {i === 1 && hidden.length > 0 && (
                <>
                  <span title={hidden.map((h) => h.name).join(" / ")}>
                    <span aria-hidden>…</span>
                    <span className="sr-only">
                      {hidden.map((h) => h.name).join(" / ")}
                    </span>
                  </span>
                  <span aria-hidden>/</span>
                </>
              )}
              {current ? (
                // Still a drop target: search results at the root can live
                // in subfolders, and dropping one on "Home" moves it here.
                <span
                  aria-current="page"
                  className="block min-w-0 truncate font-medium text-foreground"
                  title={f.name}
                  onDragOver={(e) => onDropDocs && e.preventDefault()}
                  onDrop={(e) => onDropDocs?.(f.id, e.dataTransfer)}
                >
                  {f.name}
                </span>
              ) : (
                <button
                  type="button"
                  className={segment}
                  title={f.name}
                  onClick={() => onNavigate(f.id)}
                  onDragOver={(e) => onDropDocs && e.preventDefault()}
                  onDrop={(e) => onDropDocs?.(f.id, e.dataTransfer)}
                >
                  {f.name}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
