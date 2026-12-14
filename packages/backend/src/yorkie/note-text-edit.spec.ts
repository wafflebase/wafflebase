import yorkie, { Document as YorkieDocument } from '@yorkie-js/sdk';
import { NoteYorkieRoot, readNoteRoot, writeNoteRoot } from './note-content';
import { appendNoteText, replaceNoteText } from './note-text-edit';
import { TooManyReplacementsError } from './docs-tree-edit';

describe('note-text-edit', () => {
  let doc: YorkieDocument<NoteYorkieRoot>;
  const seed = (content: string) =>
    doc.update((root) => writeNoteRoot(root, { content }));
  const read = () => readNoteRoot(doc.getRoot()).content;

  beforeEach(() => {
    doc = new yorkie.Document<NoteYorkieRoot>(`note-edit-${Math.random()}`);
  });

  describe('replaceNoteText', () => {
    const replace = (find: string, rep: string, all: boolean, max = 1000) => {
      let n = 0;
      doc.update((root) => {
        n = replaceNoteText(root, find, rep, { all, maxReplacements: max });
      });
      return n;
    };

    it('replaces the first occurrence by default', () => {
      seed('a cat and a cat');
      expect(replace('cat', 'dog', false)).toBe(1);
      expect(read()).toBe('a dog and a cat');
    });

    it('replaces every occurrence with all', () => {
      seed('a cat and a cat\ncat');
      expect(replace('cat', 'mouse', true)).toBe(3);
      expect(read()).toBe('a mouse and a mouse\nmouse');
    });

    it('returns 0 with no match or no text', () => {
      expect(replace('x', 'y', true)).toBe(0);
      seed('abc');
      expect(replace('x', 'y', true)).toBe(0);
      expect(read()).toBe('abc');
    });

    it('throws before changing anything when over the limit', () => {
      seed('aaaa');
      expect(() => replace('a', 'b', true, 3)).toThrow(
        TooManyReplacementsError,
      );
      expect(read()).toBe('aaaa');
    });
  });

  describe('appendNoteText', () => {
    const append = (md: string) => {
      let n = 0;
      doc.update((root) => {
        n = appendNoteText(root, md);
      });
      return n;
    };

    it('adds a separating newline when the note does not end with one', () => {
      seed('# Title');
      expect(append('- item')).toBe('# Title\n- item'.length);
      expect(read()).toBe('# Title\n- item');
    });

    it('appends directly after a trailing newline', () => {
      seed('line\n');
      append('next');
      expect(read()).toBe('line\nnext');
    });

    it('creates the text for a never-opened note', () => {
      append('hello');
      expect(read()).toBe('hello');
    });
  });
});
