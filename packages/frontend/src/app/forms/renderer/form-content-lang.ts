import type { FormDefinition } from "@wafflebase/core/forms";

/** Hangul syllables and jamo (conjoining, compatibility, extended A/B). */
const HANGUL = /[ᄀ-ᇿ㄰-㆏ꥠ-꥿가-힯ힰ-퟿]/;

export function hasHangul(text: string): boolean {
  return HANGUL.test(text);
}

/**
 * Whether a form is written in Korean, read from its own content (title,
 * description and item titles), never from the respondent's UI locale: a
 * Korean form opened in an English browser still breaks lines as Korean.
 */
export function formHasHangul(definition: FormDefinition): boolean {
  return (
    hasHangul(definition.title) ||
    hasHangul(definition.description) ||
    definition.items.some((item) => hasHangul(item.title))
  );
}
