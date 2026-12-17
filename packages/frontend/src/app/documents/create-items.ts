import type { DocumentType } from "@/types/documents";
import { documentTypeMessages } from "./document-type.messages";

type CreateType = "doc" | "sheet" | "slides" | "note" | "board" | "form";

function item(type: CreateType) {
  return {
    type,
    /** The new document's title, in the creator's language (persisted). */
    get title() {
      return documentTypeMessages().defaultTitles[type];
    },
    get label() {
      return documentTypeMessages().create[type];
    },
  };
}

/**
 * The blank-document entries, in the order the menus present them. Shared by
 * the documents list's "New" dropdowns and the empty state's "Start a new…"
 * row (docs/design/onboarding.md section 3), so a new type is one edit.
 */
export const CREATE_ITEMS: ReadonlyArray<{
  readonly type: DocumentType;
  readonly title: string;
  readonly label: string;
}> = [
  item("doc"),
  item("sheet"),
  item("slides"),
  item("note"),
  item("board"),
  item("form"),
];
