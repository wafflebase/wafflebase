import type { PlaceholderType } from './element';
import { slidesModelMessages } from './messages';

/**
 * User-facing ghost-text shown inside an empty layout placeholder.
 * Mirrors the "Click to add title" affordance found in Google Slides,
 * PowerPoint, and Keynote — without it, a fresh slide from a non-blank
 * layout looks indistinguishable from a blank slide.
 *
 * The hints live in `messages.ts` as a `Record<PlaceholderType, string>`,
 * so adding a new `PlaceholderType` member fails to compile until a hint
 * is supplied in every language. Looked up at paint time, never stored.
 */
export function placeholderHintFor(type: PlaceholderType): string {
  return slidesModelMessages().placeholderHints[type];
}
