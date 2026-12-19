import type { Document, TimeTicket } from '@yorkie-js/sdk';
import {
  BRANCHING_QUESTION_TYPES,
  MAX_SLOT_CAPACITY,
  OPTION_QUESTION_TYPES,
  createDateTimeRange,
  createFormItemId,
  createFormQuestion,
  createFormSection,
  type FormDateTimeRange,
  type FormDefinition,
  type FormItem,
  type FormOption,
  type FormQuestion,
  type FormQuestionType,
  type FormSection,
  type FormSettings,
  type FormTheme,
  type FormValidation,
  type SectionTarget,
} from '@wafflebase/core/forms';
import type { FormPresence, YorkieFormRoot } from '@/types/form-document';

/**
 * The Yorkie array move primitives on a JSON array proxy inside
 * `doc.update`. Moving through them keeps each element's CRDT identity, so a
 * peer editing a question while another author drags it keeps their edit
 * (splice remove + re-insert would land it on a tombstone). Same reasoning as
 * `YorkieSlidesStore.moveSlide`.
 */
interface MovableArray {
  readonly length: number;
  getElementByIndex(index: number): { getID(): TimeTicket };
  moveFront(id: TimeTicket): void;
  moveAfterByIndex(prevIndex: number, targetIndex: number): void;
}

/** Plain deep clone for values written into the root. */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Plain copy of a Yorkie proxy (or plain object). A proxy's own `toJSON()`
 * returns a string, so `JSON.stringify` on it double-encodes.
 */
function toPlain<T>(value: T): T {
  const maybe = value as unknown as { toJSON?: () => unknown };
  if (maybe && typeof maybe.toJSON === 'function') {
    const json = maybe.toJSON();
    if (typeof json === 'string') return JSON.parse(json) as T;
  }
  return clone(value);
}

/** Moves `arr[from]` to final index `to`, in place. */
function moveInArray(arr: unknown[], from: number, to: number): void {
  const clamped = Math.max(0, Math.min(to, arr.length - 1));
  if (clamped === from) return;
  const movable = arr as unknown as Partial<MovableArray>;
  if (typeof movable.moveAfterByIndex === 'function') {
    const m = movable as MovableArray;
    if (clamped === 0) m.moveFront(m.getElementByIndex(from).getID());
    else if (clamped > from) m.moveAfterByIndex(clamped, from);
    else m.moveAfterByIndex(clamped - 1, from);
    return;
  }
  const [moved] = arr.splice(from, 1);
  arr.splice(clamped, 0, moved);
}

/** Sets `obj[key]`, or deletes it for `null`/`undefined` (Yorkie has no `undefined`). */
function assign<T extends object, K extends keyof T>(
  obj: T,
  key: K,
  value: T[K] | null | undefined,
): void {
  if (value === null || value === undefined) {
    // Unconditional: a Yorkie object proxy has no `has` trap, so `key in obj`
    // answers false for keys it holds. Deleting a missing key is a no-op.
    if (obj[key] !== undefined) delete obj[key];
  } else {
    obj[key] = value;
  }
}

export type QuestionPatch = {
  title?: string;
  /** `null` removes the description. */
  description?: string | null;
  required?: boolean;
};

export type SectionPatch = {
  title?: string;
  description?: string | null;
  /** `null` returns to the default (the following page). */
  next?: SectionTarget | null;
};

/** `null` deletes the override and falls back to the preset. */
export type ThemePatch = {
  [K in keyof FormTheme]?: FormTheme[K] | null;
};

const TEXT_TYPES: ReadonlySet<FormQuestionType> = new Set(['short', 'paragraph']);

/**
 * Mutations on a form's Yorkie root. Every method is one `doc.update`, so
 * each is one undo step. Reads belong to `useFormDefinition`, which hands the
 * UI a plain snapshot; this class never caches the root.
 */
export class FormStore {
  constructor(private readonly doc: Document<YorkieFormRoot, FormPresence>) {}

  private update(fn: (root: YorkieFormRoot) => void, message?: string): void {
    this.doc.update((root) => fn(root), message);
  }

  private itemIds(root: YorkieFormRoot): Set<string> {
    const ids = new Set<string>();
    for (const item of root.items ?? []) {
      ids.add(item.id);
      if (item.kind === 'question') {
        for (const option of item.options ?? []) ids.add(option.id);
      }
    }
    return ids;
  }

  private findQuestion(
    root: YorkieFormRoot,
    id: string,
  ): FormQuestion | undefined {
    const item = root.items.find((i) => i.id === id);
    return item?.kind === 'question' ? item : undefined;
  }

  private findSection(root: YorkieFormRoot, id: string): FormSection | undefined {
    const item = root.items.find((i) => i.id === id);
    return item?.kind === 'section' ? item : undefined;
  }

  private insertItem(root: YorkieFormRoot, item: FormItem, afterId?: string | null): void {
    if (!root.items) root.items = [];
    const index = afterId ? root.items.findIndex((i) => i.id === afterId) : -1;
    if (index === -1) root.items.push(item);
    else root.items.splice(index + 1, 0, item);
  }

  setTitle(title: string): void {
    this.update((root) => {
      root.title = title;
    }, 'form.title');
  }

  setDescription(description: string): void {
    this.update((root) => {
      root.description = description;
    }, 'form.description');
  }

  /** Adds a question after `afterId` (or at the end) and returns its id. */
  addQuestion(type: FormQuestionType, afterId?: string | null): string {
    let id = '';
    this.update((root) => {
      const question = createFormQuestion(type);
      const taken = this.itemIds(root);
      question.id = createFormItemId(taken);
      taken.add(question.id);
      for (const option of question.options ?? []) {
        option.id = createFormItemId(taken);
        taken.add(option.id);
      }
      id = question.id;
      this.insertItem(root, question, afterId);
    }, 'form.addQuestion');
    return id;
  }

  /** Adds a section break after `afterId` (or at the end) and returns its id. */
  addSection(afterId?: string | null): string {
    let id = '';
    this.update((root) => {
      const section = createFormSection();
      section.id = createFormItemId(this.itemIds(root));
      id = section.id;
      this.insertItem(root, section, afterId);
    }, 'form.addSection');
    return id;
  }

  /**
   * Removes an item. Branches that pointed at a removed section stay as
   * written: the outline flags them, and respondents fall through to the
   * next page (`nextPageIndex`).
   */
  removeItem(id: string): { item: FormItem; index: number } | null {
    let removed: { item: FormItem; index: number } | null = null;
    this.update((root) => {
      const index = root.items.findIndex((i) => i.id === id);
      if (index === -1) return;
      removed = { item: toPlain(root.items[index]) as FormItem, index };
      root.items.splice(index, 1);
    }, 'form.removeItem');
    return removed;
  }

  /**
   * Puts a removed item back at `index` (clamped), unless an item with its id
   * exists again. The delete toast's Undo uses this rather than `undo()`,
   * which would revert whatever this author changed last, not the delete.
   */
  restoreItem(item: FormItem, index: number): void {
    this.update((root) => {
      if (!root.items) root.items = [];
      if (root.items.some((i) => i.id === item.id)) return;
      const at = Math.max(0, Math.min(index, root.items.length));
      root.items.splice(at, 0, clone(item));
    }, 'form.restoreItem');
  }

  /** Copies an item (fresh item and option ids) right after it; returns the copy's id. */
  duplicateItem(id: string): string | null {
    let copyId: string | null = null;
    this.update((root) => {
      const index = root.items.findIndex((i) => i.id === id);
      if (index === -1) return;
      const copy = toPlain(root.items[index]) as FormItem;
      const taken = this.itemIds(root);
      copy.id = createFormItemId(taken);
      taken.add(copy.id);
      if (copy.kind === 'question') {
        for (const option of copy.options ?? []) {
          option.id = createFormItemId(taken);
          taken.add(option.id);
        }
      }
      copyId = copy.id;
      root.items.splice(index + 1, 0, copy);
    }, 'form.duplicateItem');
    return copyId;
  }

  /** Moves an item to final index `toIndex` in the item list. */
  moveItem(id: string, toIndex: number): void {
    this.update((root) => {
      const from = root.items.findIndex((i) => i.id === id);
      if (from === -1) return;
      moveInArray(root.items as unknown[], from, toIndex);
    }, 'form.moveItem');
  }

  updateQuestion(id: string, patch: QuestionPatch): void {
    this.update((root) => {
      const question = this.findQuestion(root, id);
      if (!question) return;
      if (patch.title !== undefined) question.title = patch.title;
      if (patch.required !== undefined) question.required = patch.required;
      if (patch.description !== undefined) {
        assign(question, 'description', patch.description);
      }
    }, 'form.updateQuestion');
  }

  /**
   * Changes a question's type, keeping what still applies: options survive
   * between choice types (their branches and the branching flag only on
   * branching types), a
   * validation rule only on text types, scale, rating and date-time range
   * settings only on their own types.
   */
  setQuestionType(id: string, type: FormQuestionType): void {
    this.update((root) => {
      const question = this.findQuestion(root, id);
      if (!question || question.type === type) return;
      question.type = type;
      if (OPTION_QUESTION_TYPES.has(type)) {
        if (!question.options || question.options.length === 0) {
          question.options = [
            { id: createFormItemId(this.itemIds(root)), label: '' },
          ];
        }
        if (!BRANCHING_QUESTION_TYPES.has(type)) {
          for (const option of question.options) {
            if (option.goTo) delete option.goTo;
          }
        }
      } else if (question.options) {
        delete question.options;
      }
      if (!BRANCHING_QUESTION_TYPES.has(type) && question.branching !== undefined) {
        delete question.branching;
      }
      if (!TEXT_TYPES.has(type) && question.validation) delete question.validation;
      if (type === 'scale') {
        if (!question.scale) question.scale = { min: 1, max: 5 };
      } else if (question.scale) {
        delete question.scale;
      }
      if (type === 'rating') {
        if (!question.rating) question.rating = { max: 5 };
      } else if (question.rating) {
        delete question.rating;
      }
      if (type === 'datetime') {
        if (!question.dateTime) question.dateTime = createDateTimeRange();
      } else if (question.dateTime) {
        delete question.dateTime;
      }
    }, 'form.setQuestionType');
  }

  setScale(
    id: string,
    scale: { min: number; max: number; minLabel?: string; maxLabel?: string },
  ): void {
    this.update((root) => {
      const question = this.findQuestion(root, id);
      if (!question) return;
      const next: NonNullable<FormQuestion['scale']> = {
        min: scale.min === 0 ? 0 : 1,
        max: Math.max(2, Math.min(10, Math.round(scale.max))),
      };
      if (scale.minLabel) next.minLabel = scale.minLabel;
      if (scale.maxLabel) next.maxLabel = scale.maxLabel;
      question.scale = next;
    }, 'form.setScale');
  }

  setRatingMax(id: string, max: number): void {
    this.update((root) => {
      const question = this.findQuestion(root, id);
      if (!question) return;
      question.rating = { max: Math.max(3, Math.min(10, Math.round(max))) };
    }, 'form.setRating');
  }

  /**
   * Replaces a datetime question's allowed range. Absent bounds and an
   * every-day `weekdays` are left out (Yorkie cannot hold `undefined`). A
   * capacity is rounded into 1..`MAX_SLOT_CAPACITY`; the waitlist only
   * stays with a capacity.
   */
  setDateTime(id: string, range: FormDateTimeRange): void {
    this.update((root) => {
      const question = this.findQuestion(root, id);
      if (!question || question.type !== 'datetime') return;
      const next: FormDateTimeRange = {
        from: range.from,
        to: range.to,
        step: range.step,
      };
      if (range.start !== undefined) next.start = range.start;
      if (range.end !== undefined) next.end = range.end;
      if (range.weekdays && range.weekdays.length > 0 && range.weekdays.length < 7) {
        next.weekdays = [...new Set(range.weekdays)].sort((a, b) => a - b);
      }
      if (typeof range.capacity === 'number' && Number.isFinite(range.capacity)) {
        next.capacity = Math.max(1, Math.min(MAX_SLOT_CAPACITY, Math.round(range.capacity)));
        if (range.waitlist === true) next.waitlist = true;
      }
      question.dateTime = next;
    }, 'form.setDateTime');
  }

  /** `null` removes the rule. */
  setValidation(id: string, validation: FormValidation | null): void {
    this.update((root) => {
      const question = this.findQuestion(root, id);
      if (!question || !TEXT_TYPES.has(question.type)) return;
      if (validation === null) {
        if (question.validation) delete question.validation;
        return;
      }
      // Drop `undefined` bounds: Yorkie cannot hold them.
      question.validation = clone(validation);
    }, 'form.setValidation');
  }

  /** Adds an option after `afterOptionId` (or at the end); returns its id. */
  addOption(questionId: string, label = '', afterOptionId?: string): string {
    let id = '';
    this.update((root) => {
      const question = this.findQuestion(root, questionId);
      if (!question || !OPTION_QUESTION_TYPES.has(question.type)) return;
      if (!question.options) question.options = [];
      id = createFormItemId(this.itemIds(root));
      const option: FormOption = { id, label };
      const index = afterOptionId
        ? question.options.findIndex((o) => o.id === afterOptionId)
        : -1;
      if (index === -1) question.options.push(option);
      else question.options.splice(index + 1, 0, option);
    }, 'form.addOption');
    return id;
  }

  setOptionLabel(questionId: string, optionId: string, label: string): void {
    this.update((root) => {
      const option = this.findQuestion(root, questionId)?.options?.find(
        (o) => o.id === optionId,
      );
      if (option) option.label = label;
    }, 'form.setOptionLabel');
  }

  removeOption(questionId: string, optionId: string): void {
    this.update((root) => {
      const options = this.findQuestion(root, questionId)?.options;
      if (!options) return;
      const index = options.findIndex((o) => o.id === optionId);
      if (index !== -1) options.splice(index, 1);
    }, 'form.removeOption');
  }

  moveOption(questionId: string, optionId: string, toIndex: number): void {
    this.update((root) => {
      const options = this.findQuestion(root, questionId)?.options;
      if (!options) return;
      const from = options.findIndex((o) => o.id === optionId);
      if (from !== -1) moveInArray(options as unknown[], from, toIndex);
    }, 'form.moveOption');
  }

  /**
   * Google's "Go to section based on answer". Off keeps the options' targets
   * but respondents ignore them (`questionBranches`), so turning it back on
   * restores them. Branching types only.
   */
  setQuestionBranching(id: string, on: boolean): void {
    this.update((root) => {
      const question = this.findQuestion(root, id);
      if (!question || !BRANCHING_QUESTION_TYPES.has(question.type)) return;
      question.branching = on;
    }, 'form.setQuestionBranching');
  }

  /**
   * `null` clears the branch (go to the next page). Branching types only.
   * Writes the branching flag when it was absent: otherwise clearing the
   * last target of a legacy question would switch branching off under the
   * author.
   */
  setOptionGoTo(
    questionId: string,
    optionId: string,
    target: SectionTarget | null,
  ): void {
    this.update((root) => {
      const question = this.findQuestion(root, questionId);
      if (!question || !BRANCHING_QUESTION_TYPES.has(question.type)) return;
      const option = question.options?.find((o) => o.id === optionId);
      if (!option) return;
      if (question.branching === undefined) question.branching = true;
      if (target === null || target.kind === 'next') {
        if (option.goTo) delete option.goTo;
      } else {
        option.goTo = clone(target);
      }
    }, 'form.setOptionGoTo');
  }

  updateSection(id: string, patch: SectionPatch): void {
    this.update((root) => {
      const section = this.findSection(root, id);
      if (!section) return;
      if (patch.title !== undefined) section.title = patch.title;
      if (patch.description !== undefined) {
        assign(section, 'description', patch.description);
      }
      if (patch.next !== undefined) {
        assign(
          section,
          'next',
          patch.next === null || patch.next.kind === 'next'
            ? null
            : clone(patch.next),
        );
      }
    }, 'form.updateSection');
  }

  setTheme(patch: ThemePatch): void {
    this.update((root) => {
      if (!root.theme) root.theme = { preset: 'maple' };
      const theme = root.theme;
      for (const [key, value] of Object.entries(patch) as Array<
        [keyof FormTheme, FormTheme[keyof FormTheme] | null | undefined]
      >) {
        if (value === undefined) continue;
        if (key === 'preset') {
          if (value) theme.preset = value as FormTheme['preset'];
          continue;
        }
        assign(theme, key, value as never);
      }
    }, 'form.setTheme');
  }

  /** Picking a preset resets the overrides a preset carries (accent, fonts). */
  applyPreset(preset: FormTheme['preset']): void {
    this.setTheme({ preset, accent: null, fonts: null });
  }

  setSettings(patch: Partial<FormSettings>): void {
    this.update((root) => {
      if (!root.settings) {
        root.settings = {
          audience: 'members',
          oneResponsePerMember: false,
          accepting: true,
          confirmationMessage: '',
          closedMessage: '',
        };
      }
      const settings = root.settings;
      for (const [key, value] of Object.entries(patch) as Array<
        [keyof FormSettings, FormSettings[keyof FormSettings] | undefined]
      >) {
        if (value !== undefined) (settings as Record<string, unknown>)[key] = value;
      }
    }, 'form.setSettings');
  }

  /**
   * Replaces the whole form (title, description, items, theme, settings)
   * with `definition` in one update, so it is one undo step. "Discard
   * changes" uses it to put the published definition back.
   */
  replaceDefinition(definition: FormDefinition): void {
    const next = clone(definition);
    this.update((root) => {
      root.title = next.title;
      root.description = next.description;
      root.items = next.items;
      root.theme = next.theme;
      root.settings = next.settings;
    }, 'form.replaceDefinition');
  }

  /** Publishes which item this author is editing (no undo entry). */
  setSelectedItem(id: string | null): void {
    this.doc.update((_, presence) => {
      presence.set({ selectedItemId: id });
    });
  }

  canUndo(): boolean {
    return this.doc.history.canUndo();
  }

  canRedo(): boolean {
    return this.doc.history.canRedo();
  }

  undo(): void {
    if (this.doc.history.canUndo()) this.doc.history.undo();
  }

  redo(): void {
    if (this.doc.history.canRedo()) this.doc.history.redo();
  }
}
