import {
  formPages,
  formPath,
  formQuestions,
  nextPageIndex,
  questionBranches,
  type FormAnswers,
  type FormDefinition,
  type SectionTarget,
} from '@wafflebase/core/forms';
import { TEMPLATE_CATALOG } from './index';

/**
 * Every form in the catalogue, checked beyond what the publish sanitizer
 * (run for every seed in `catalog.spec.ts`) can see: the sanitizer accepts a
 * branch to a section that does not exist — the respondent page then falls
 * through to the next page — so a typo in a `sectionId` would ship a form
 * whose branching silently does nothing.
 */
const FORMS = TEMPLATE_CATALOG.flatMap((seed) =>
  seed.content.kind === 'form'
    ? [[seed.slug, seed.content.definition] as const]
    : [],
);

function targets(definition: FormDefinition): SectionTarget[] {
  const out: SectionTarget[] = [];
  for (const item of definition.items) {
    if (item.kind === 'section') {
      if (item.next) out.push(item.next);
      continue;
    }
    for (const option of item.options ?? []) {
      if (option.goTo) out.push(option.goTo);
    }
  }
  return out;
}

/** Forms are small; a template past this many walks wants a redesign. */
const MAX_WALKS = 1024;

/**
 * Every combination of answers to the form's branching questions: each one
 * answered with each of its options, or left blank when it is optional (a
 * blank answer follows the section's own `next`). Non-branching answers do
 * not steer the walk, so they are left out.
 */
function branchAnswerSets(definition: FormDefinition): FormAnswers[] {
  let sets: FormAnswers[] = [{}];
  for (const q of formQuestions(definition).filter(questionBranches)) {
    const choices: Array<string | undefined> = (q.options ?? []).map(
      (o) => o.id,
    );
    if (!q.required) choices.push(undefined);
    sets = sets.flatMap((answers) =>
      choices.map((id) => (id ? { ...answers, [q.id]: id } : answers)),
    );
    expect(sets.length).toBeLessThanOrEqual(MAX_WALKS);
  }
  return sets;
}

describe('form templates', () => {
  it('ships the form templates', () => {
    expect(FORMS.map(([slug]) => slug)).toEqual([
      'it-equipment-request',
      'event-registration',
      'employee-pulse-survey',
      'customer-feedback',
      'celebration-rsvp',
      'job-application',
      'training-feedback',
      'nps-survey',
      'workshop-sign-up',
      'bug-report',
      'time-off-request',
      'volunteer-sign-up',
    ]);
  });

  it.each(FORMS)('%s uses fixed 8-character lowercase ids', (_, definition) => {
    for (const item of definition.items) {
      expect(item.id).toMatch(/^[a-z0-9]{8}$/);
      if (item.kind !== 'question') continue;
      for (const option of item.options ?? []) {
        expect(option.id).toMatch(/^[a-z0-9]{8}$/);
      }
    }
  });

  it.each(FORMS)('%s has no blank copy', (_, definition) => {
    expect(definition.title.trim()).not.toBe('');
    expect(definition.description.trim()).not.toBe('');
    expect(definition.settings.confirmationMessage.trim()).not.toBe('');
    expect(definition.settings.closedMessage.trim()).not.toBe('');
    for (const item of definition.items) {
      expect(item.title.trim()).not.toBe('');
      if (item.kind !== 'question') continue;
      for (const option of item.options ?? []) {
        expect(option.label.trim()).not.toBe('');
      }
    }
  });

  it.each(FORMS)(
    '%s branches only to sections that exist, and only forward',
    (_, definition) => {
      const pages = formPages(definition);
      const pageOf = new Map<string, number>();
      pages.forEach((page, i) => {
        if (page.section) pageOf.set(page.section.id, i);
        for (const q of page.questions) pageOf.set(q.id, i);
      });
      for (const target of targets(definition)) {
        if (target.kind !== 'section') continue;
        expect(pageOf.get(target.sectionId)).toBeDefined();
      }
      // Forward only: a loop is legal but ends the respondent's walk early.
      for (const [i, page] of pages.entries()) {
        const next = page.section?.next;
        if (next?.kind === 'section') {
          expect(pageOf.get(next.sectionId)).toBeGreaterThan(i);
        }
        for (const q of page.questions) {
          for (const option of q.options ?? []) {
            if (option.goTo?.kind !== 'section') continue;
            expect(pageOf.get(option.goTo.sectionId)).toBeGreaterThan(i);
          }
        }
      }
    },
  );

  it.each(FORMS)(
    '%s reaches the end on every combination of branch answers, and every page is reachable',
    (_, definition) => {
      const pages = formPages(definition);
      const reached = new Set<number>();
      for (const answers of branchAnswerSets(definition)) {
        const path = formPath(definition, answers);
        path.forEach((i) => reached.add(i));
        // `formPath` also stops at a repeated page; the walk must instead run
        // off the end, which is where the form submits.
        const last = path[path.length - 1];
        expect(nextPageIndex(pages, last, answers)).toBe(pages.length);
      }
      expect([...reached].sort((a, b) => a - b)).toEqual(
        pages.map((_, i) => i),
      );
    },
  );

  it('keeps the pulse survey and leave requests to members; the rest open by link', () => {
    for (const [slug, definition] of FORMS) {
      if (slug === 'employee-pulse-survey') {
        expect(definition.settings).toMatchObject({
          audience: 'members',
          oneResponsePerMember: true,
        });
      } else if (slug === 'time-off-request') {
        // Leave reasons (sick, bereavement) are personal: members only, but
        // a person may request leave more than once.
        expect(definition.settings).toMatchObject({
          audience: 'members',
          oneResponsePerMember: false,
        });
      } else {
        expect(definition.settings).toMatchObject({
          audience: 'link',
          oneResponsePerMember: false,
        });
      }
      expect(definition.settings.accepting).toBe(true);
    }
  });
});
