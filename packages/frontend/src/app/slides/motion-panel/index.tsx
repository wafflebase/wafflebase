import { useEffect, useState } from 'react';
import { IconX } from '@tabler/icons-react';
import type { SlidesEditor, SlidesStore } from '@wafflebase/slides';
import { AnimationSection } from './animation-section';
import { TransitionSection } from './transition-section';
import { motionPanelMessages } from './messages';

export interface MotionPanelProps {
  store: SlidesStore;
  editor: SlidesEditor;
  onClose: () => void;
  /**
   * `drawer` (default) docks as a fixed-width column on desktop;
   * `sheet` returns content-only for a mobile bottom `Sheet` that owns
   * the chrome (title + built-in close).
   */
  variant?: 'drawer' | 'sheet';
}

export function MotionPanel({
  store,
  editor,
  onClose,
  variant = 'drawer',
}: MotionPanelProps) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const u1 = store.onChange?.(() => setTick((t) => t + 1));
    const u2 = editor.onSelectionChange(() => setTick((t) => t + 1));
    const u3 = editor.onCurrentSlideChange(() => setTick((t) => t + 1));
    return () => {
      u1?.();
      u2();
      u3();
    };
  }, [store, editor]);

  // tick gates re-derivation; the store/editor reads are the source of truth.
  void tick;

  const msg = motionPanelMessages();
  const slideId = editor.getCurrentSlideId();
  const selectedElementIds = editor.getSelection();

  const content = (
    <>
      <section data-testid="motion-transition-section">
        {slideId !== undefined && (
          <TransitionSection store={store} slideId={slideId} />
        )}
      </section>
      <section data-testid="motion-animation-section">
        {slideId !== undefined && (
          <AnimationSection
            store={store}
            slideId={slideId}
            selectedElementIds={selectedElementIds}
            editor={editor}
          />
        )}
      </section>
    </>
  );

  if (variant === 'sheet') {
    return <div className="min-h-0 flex-1 overflow-y-auto">{content}</div>;
  }

  return (
    <aside
      aria-label={msg.title}
      className="flex w-72 shrink-0 flex-col border-l bg-background"
    >
      <header className="flex items-center justify-between border-b p-2">
        <h2 className="text-sm font-semibold">{msg.title}</h2>
        <button
          type="button"
          aria-label={msg.close}
          onClick={onClose}
          className="focus-ring rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <IconX size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="flex-1 overflow-y-auto">{content}</div>
    </aside>
  );
}
