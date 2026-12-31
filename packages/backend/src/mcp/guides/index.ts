import { BOARDS_GUIDE } from './boards';
import { DIAGRAMS_GUIDE } from './diagrams';
import { DOCS_GUIDE } from './docs';
import { EDITORIAL_GUIDE } from './editorial';
import { FIELDS_GUIDE } from './fields';
import { MARKDOWN_GUIDE } from './markdown';
import { OVERVIEW_GUIDE } from './overview';
import { SHEETS_GUIDE } from './sheets';
import { SLIDES_GUIDE } from './slides';

/** Topics of the `guide` tool, `overview` first (the default). */
export const GUIDE_TOPICS = [
  'overview',
  'docs',
  'slides',
  'boards',
  'sheets',
  'diagrams',
  'editorial',
  'markdown',
  'fields',
] as const;

export type GuideTopic = (typeof GUIDE_TOPICS)[number];

export const GUIDES: Record<GuideTopic, string> = {
  overview: OVERVIEW_GUIDE,
  docs: DOCS_GUIDE,
  slides: SLIDES_GUIDE,
  boards: BOARDS_GUIDE,
  sheets: SHEETS_GUIDE,
  diagrams: DIAGRAMS_GUIDE,
  editorial: EDITORIAL_GUIDE,
  markdown: MARKDOWN_GUIDE,
  fields: FIELDS_GUIDE,
};
