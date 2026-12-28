/**
 * A markdown file becomes one Yorkie document, which the server caps at
 * 10 MiB. Text costs two bytes per UTF-16 unit there, and a UTF-8 file never
 * holds more units than bytes, so 4 MB of file is at most 8 MiB of document:
 * it always fits, with room left to edit the note.
 */
export const MAX_NOTE_BYTES = 4 * 1024 * 1024;

/**
 * Read an uploaded `.md` / `.markdown` file as a note's text, or null when it
 * can't be one and has to stay a stored file: over `MAX_NOTE_BYTES`, or not
 * UTF-8 (guessing another encoding would save mojibake as the note).
 *
 * A BOM is dropped (`TextDecoder`'s default). Line endings become LF because
 * CodeMirror splits on CRLF and counts it as one character, so a CR left in
 * the shared text would put every later edit at the wrong offset.
 */
export async function readNoteFile(file: File): Promise<string | null> {
  if (file.size > MAX_NOTE_BYTES) return null;
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true })
      .decode(bytes)
      .replace(/\r\n?/g, "\n");
  } catch {
    return null;
  }
}
