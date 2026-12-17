import { useEffect, useState } from 'react';
import type { Element } from '@wafflebase/slides';
import { Textarea } from '@/components/ui/textarea';
import { getCommonValue } from './units';
import { formatPanelMessages } from './messages';

export interface AltTextSectionProps {
  /** Shape / image / text / table elements (each stores `data.alt`). */
  elements: readonly Element[];
  onCommit: (ids: readonly string[], alt: string) => void;
}

/** Read `data.alt` defensively — connectors (no `data`) never route here. */
function readAlt(el: Element): string {
  const data = (el as { data?: { alt?: string } }).data;
  return data?.alt ?? '';
}

export function AltTextSection({ elements, onCommit }: AltTextSectionProps) {
  const t = formatPanelMessages().altText;
  const common = getCommonValue(elements, readAlt);
  const [draft, setDraft] = useState<string>(common ?? '');
  // Re-sync when the parent swaps elements or a remote change updates alt.
  useEffect(() => {
    setDraft(common ?? '');
  }, [common]);

  return (
    <section aria-labelledby="format-alt-text-label">
      <h3 id="format-alt-text-label" className="mb-3 text-xs font-semibold">
        {t.title}
      </h3>
      <Textarea
        aria-labelledby="format-alt-text-label"
        rows={3}
        value={draft}
        placeholder={
          common === undefined ? t.mixed : t.placeholder
        }
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          // Blank draft on an "is-mixed" entry means the user didn't type
          // anything — leave each element alone.
          if (common === undefined && draft === '') return;
          // Single-value case: also no-op if unchanged.
          if (common !== undefined && draft === common) return;
          onCommit(
            elements.map((el) => el.id),
            draft,
          );
        }}
        className="min-h-0 md:pointer-fine:text-xs"
      />
    </section>
  );
}
