import { docsToolbarMessages } from "./toolbar.messages";

/** What the DOCX importer stores as the name of a size it does not know. */
const IMPORTED_CUSTOM_NAME = "Custom";

type PageSetupMessages = ReturnType<
  typeof docsToolbarMessages
>["pageSetupDialog"];

type TranslatedPaperName = keyof PageSetupMessages["paperNames"];

/**
 * The label for a stored paper name. `PaperSize.name` is an identifier kept
 * in the document ("Letter"), so it is never rewritten; the UI looks the
 * label up when it renders. Names without a translation (A4, or anything an
 * import or the CLI wrote) are shown as stored.
 */
export function paperSizeLabel(
  name: string,
  m: PageSetupMessages = docsToolbarMessages().pageSetupDialog,
): string {
  return Object.prototype.hasOwnProperty.call(m.paperNames, name)
    ? m.paperNames[name as TranslatedPaperName]
    : name;
}

/** The label for a paper size that matches no preset. */
export function customPaperLabel(
  name: string,
  m: PageSetupMessages = docsToolbarMessages().pageSetupDialog,
): string {
  return !name || name === IMPORTED_CUSTOM_NAME
    ? m.customUnnamed
    : m.custom(paperSizeLabel(name, m));
}
