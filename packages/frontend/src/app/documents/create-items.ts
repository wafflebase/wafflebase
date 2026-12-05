import type { DocumentType } from "@/types/documents";

/**
 * The blank-document entries, in the order the menus present them. Shared by
 * the documents list's "New" dropdowns and the empty state's "Start a new…"
 * row (docs/design/onboarding.md section 3), so a new type is one edit.
 */
export const CREATE_ITEMS: ReadonlyArray<{
  type: DocumentType;
  title: string;
  label: string;
}> = [
  { type: "doc", title: "New Document", label: "New document" },
  { type: "sheet", title: "New Sheet", label: "New sheet" },
  { type: "slides", title: "New Presentation", label: "New presentation" },
  { type: "note", title: "New Note", label: "New note" },
  { type: "board", title: "Untitled board", label: "New board" },
];
