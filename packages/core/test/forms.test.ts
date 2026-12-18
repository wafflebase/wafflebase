import { describe, expect, it } from 'vitest';
import {
  createFormDefinition,
  formatFormAnswer,
  formPages,
  formPath,
  resolveFormTheme,
  validateFormAnswers,
  type FormDefinition,
  type FormQuestion,
  type FormSection,
} from '../src/forms';

function question(id: string, patch: Partial<FormQuestion> = {}): FormQuestion {
  return { id, kind: 'question', type: 'short', title: id, required: false, ...patch };
}

function section(id: string, patch: Partial<FormSection> = {}): FormSection {
  return { id, kind: 'section', title: id, ...patch };
}

/** The IT request form from the design doc: page 1 branches on the device. */
function itRequestForm(): FormDefinition {
  const base = createFormDefinition('IT 장비 요청');
  return {
    ...base,
    items: [
      question('name', { required: true }),
      question('device', {
        type: 'choice',
        required: true,
        options: [
          { id: 'laptop', label: '노트북', goTo: { kind: 'section', sectionId: 's-laptop' } },
          { id: 'monitor', label: '모니터', goTo: { kind: 'section', sectionId: 's-monitor' } },
          { id: 'other', label: '기타' },
        ],
      }),
      section('s-laptop', { next: { kind: 'submit' } }),
      question('os', { type: 'dropdown', required: true, options: [{ id: 'mac', label: 'macOS' }] }),
      section('s-monitor', { next: { kind: 'submit' } }),
      question('size', { required: true }),
      section('s-other'),
      question('note', { type: 'paragraph' }),
    ],
  };
}

describe('formPages', () => {
  it('puts questions before the first section on an untitled page', () => {
    const pages = formPages(itRequestForm());
    expect(pages.map((p) => p.section?.id ?? null)).toEqual([
      null,
      's-laptop',
      's-monitor',
      's-other',
    ]);
    expect(pages[0].questions.map((q) => q.id)).toEqual(['name', 'device']);
  });

  it('drops an empty first page when the form opens with a section', () => {
    const def = { ...createFormDefinition(), items: [section('a'), question('q')] };
    expect(formPages(def)).toHaveLength(1);
  });
});

describe('formPath', () => {
  it('follows the answered option branch and the section target', () => {
    expect(formPath(itRequestForm(), { device: 'laptop' })).toEqual([0, 1]);
    expect(formPath(itRequestForm(), { device: 'monitor' })).toEqual([0, 2]);
  });

  it('ignores option targets when branching is turned off', () => {
    const def = itRequestForm();
    (def.items[1] as FormQuestion).branching = false;
    expect(formPath(def, { device: 'monitor' })).toEqual([0, 1]);
    (def.items[1] as FormQuestion).branching = true;
    expect(formPath(def, { device: 'monitor' })).toEqual([0, 2]);
  });

  it('falls through to the next page without a branch', () => {
    expect(formPath(itRequestForm(), { device: 'other' })).toEqual([0, 1]);
  });

  it('stops on a branch that loops back', () => {
    const def = itRequestForm();
    (def.items[2] as FormSection).next = { kind: 'section', sectionId: 's-laptop' };
    expect(formPath(def, { device: 'laptop' })).toEqual([0, 1]);
  });

  it('treats a branch to a deleted section as next page', () => {
    const def = itRequestForm();
    const device = def.items[1] as FormQuestion;
    device.options![0].goTo = { kind: 'section', sectionId: 'gone' };
    expect(formPath(def, { device: 'laptop' })).toEqual([0, 1]);
  });
});

describe('validateFormAnswers', () => {
  it('requires only questions on the path', () => {
    const result = validateFormAnswers(itRequestForm(), {
      name: 'Kim',
      device: 'monitor',
      size: '27"',
    });
    expect(result).toEqual({
      ok: true,
      answers: { name: 'Kim', device: 'monitor', size: '27"' },
    });
  });

  it('drops answers off the path and unknown ids', () => {
    const result = validateFormAnswers(itRequestForm(), {
      name: 'Kim',
      device: 'monitor',
      size: '27"',
      os: 'mac',
      bogus: 'x',
    });
    expect(result.ok && result.answers).toEqual({ name: 'Kim', device: 'monitor', size: '27"' });
  });

  it('reports required and invalid options', () => {
    // An unknown option takes no branch, so the next page's question counts.
    const result = validateFormAnswers(itRequestForm(), { device: 'tablet' });
    expect(result).toEqual({
      ok: false,
      errors: { name: 'required', device: 'invalid-option', os: 'required' },
    });
  });

  it('checks text validation rules', () => {
    const def = {
      ...createFormDefinition(),
      items: [
        question('email', { validation: { kind: 'email' } }),
        question('age', { validation: { kind: 'number', min: 0, max: 150 } }),
        question('code', { validation: { kind: 'regex', pattern: '^[A-Z]{3}$' } }),
      ],
    };
    expect(validateFormAnswers(def, { email: 'a@b.co', age: '30', code: 'ABC' }).ok).toBe(true);
    expect(validateFormAnswers(def, { email: 'nope', age: '-1', code: 'abc' })).toEqual({
      ok: false,
      errors: { email: 'email', age: 'number', code: 'pattern' },
    });
  });

  it('checks scale, rating, date, time and checkboxes', () => {
    const def = {
      ...createFormDefinition(),
      items: [
        question('scale', { type: 'scale', scale: { min: 1, max: 5 } }),
        question('rating', { type: 'rating', rating: { max: 3 } }),
        question('date', { type: 'date' }),
        question('time', { type: 'time' }),
        question('boxes', {
          type: 'checkboxes',
          options: [
            { id: 'a', label: 'A' },
            { id: 'b', label: 'B' },
          ],
        }),
      ],
    };
    expect(
      validateFormAnswers(def, {
        scale: '5',
        rating: '3',
        date: '2026-12-18',
        time: '09:30',
        boxes: ['a', 'b'],
      }).ok,
    ).toBe(true);
    expect(
      validateFormAnswers(def, {
        scale: '6',
        rating: '0',
        date: '18/12/2026',
        time: '25:00',
        boxes: 'a',
      }),
    ).toEqual({
      ok: false,
      errors: {
        scale: 'invalid-value',
        rating: 'invalid-value',
        date: 'invalid-value',
        time: 'invalid-value',
        boxes: 'invalid-value',
      },
    });
  });

  it('caps answer length', () => {
    const def = { ...createFormDefinition(), items: [question('q')] };
    expect(validateFormAnswers(def, { q: 'x'.repeat(1001) })).toEqual({
      ok: false,
      errors: { q: 'too-long' },
    });
  });

  it('skips author patterns when asked (server-side ReDoS guard)', () => {
    const def = {
      ...createFormDefinition(),
      items: [question('q', { validation: { kind: 'regex', pattern: '^(a+)+$' } })],
    };
    expect(validateFormAnswers(def, { q: 'b' }).ok).toBe(false);
    expect(validateFormAnswers(def, { q: 'b' }, { patterns: false }).ok).toBe(true);
  });

  it('ignores a broken author pattern', () => {
    const def = {
      ...createFormDefinition(),
      items: [question('q', { validation: { kind: 'regex', pattern: '(' } })],
    };
    expect(validateFormAnswers(def, { q: 'anything' }).ok).toBe(true);
  });
});

describe('formatFormAnswer', () => {
  it('shows option labels, joined for checkboxes', () => {
    const q = question('q', {
      type: 'checkboxes',
      options: [
        { id: 'a', label: 'Apple' },
        { id: 'b', label: 'Banana' },
      ],
    });
    expect(formatFormAnswer(q, ['a', 'b'])).toBe('Apple, Banana');
    expect(formatFormAnswer(q, undefined)).toBe('');
  });
});

describe('resolveFormTheme', () => {
  it('falls back to the preset for unknown values', () => {
    const theme = resolveFormTheme({
      preset: 'denim',
      accent: '#123456',
      fonts: 'comic' as never,
    });
    expect(theme.accent).toBe('#2F5D8A');
    expect(theme.fonts).toBe('serif-title');
  });

  it('accepts an allowed accent and the tinted background', () => {
    const theme = resolveFormTheme({ preset: 'plain', accent: '#1f6f6b', background: 'tinted' });
    expect(theme.accent).toBe('#1F6F6B');
    expect(theme.background).toBe('#FAFAFA');
  });

  it('accepts the rounded pairing and maps legacy serif to editorial', () => {
    expect(resolveFormTheme({ preset: 'maple', fonts: 'rounded' }).fonts).toBe('rounded');
    expect(resolveFormTheme({ preset: 'maple', fonts: 'serif' }).fonts).toBe('serif-title');
  });

  it('defaults to maple', () => {
    expect(resolveFormTheme(undefined).preset).toBe('maple');
  });
});
