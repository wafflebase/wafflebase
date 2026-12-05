import {
  SAMPLE_WELCOME_KEY,
  WELCOME_NOTE_TITLE,
  welcomeNoteMarkdown,
} from './welcome-note';

describe('welcomeNoteMarkdown', () => {
  it('matches the snapshot', () => {
    expect(
      welcomeNoteMarkdown({ workspaceSlug: 'ada-s-workspace' }),
    ).toMatchSnapshot();
  });

  it('starts with the note title', () => {
    const markdown = welcomeNoteMarkdown({ workspaceSlug: 'w' });
    expect(markdown.split('\n')[0]).toBe(`# ${WELCOME_NOTE_TITLE}`);
  });

  it('links to the workspace templates and documents', () => {
    const markdown = welcomeNoteMarkdown({ workspaceSlug: 'team-x' });
    expect(markdown).toContain('(/w/team-x/templates)');
    expect(markdown).toContain('(/w/team-x/documents)');
  });

  it('is a checklist the reader ticks in place', () => {
    const tasks = welcomeNoteMarkdown({ workspaceSlug: 'w' })
      .split('\n')
      .filter((line) => line.startsWith('- [ ] '));
    expect(tasks).toHaveLength(5);
  });

  it('exports the seed key the unique index relies on', () => {
    expect(SAMPLE_WELCOME_KEY).toBe('welcome');
  });
});
