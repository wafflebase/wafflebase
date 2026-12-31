export interface PinnedFont {
  url: string;
  sha256: string;
}
export const FONTS: PinnedFont[];
export function bundle(
  directory: string,
  options?: { fonts?: PinnedFont[]; fetch?: typeof globalThis.fetch },
): Promise<void>;
