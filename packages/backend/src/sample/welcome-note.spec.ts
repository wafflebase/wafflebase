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

  it("is the sidebar checklist's items for a chat-off workspace", () => {
    // Mirrors the frontend `checklistItems` labels: both lists can be on
    // screen at once and must not disagree. A new workspace starts with
    // chat off, so "Send a message" is not one of them.
    const labels = welcomeNoteMarkdown({ workspaceSlug: 'w' })
      .split('\n')
      .filter((line) => line.startsWith('- [ ] '))
      .map((line) => /\[([^\]]+)\]\(/.exec(line)?.[1]);
    expect(labels).toEqual([
      'Create a document',
      'Invite a teammate',
      'Try a template',
    ]);
  });

  it('does not point at chat, which starts off', () => {
    const markdown = welcomeNoteMarkdown({ workspaceSlug: 'w' });
    expect(markdown).not.toContain('/chat');
    expect(markdown).not.toMatch(/\bchat\b/i);
  });

  it('does not promise members owner-only actions', () => {
    const markdown = welcomeNoteMarkdown({ workspaceSlug: 'w' });
    expect(markdown).toContain(
      'Invite a teammate](/w/w/settings#members) (workspace owners)',
    );
    expect(markdown).toContain('The workspace owner can delete it');
    expect(markdown).not.toContain('Delete it whenever you like');
  });

  it('exports the seed key the unique index relies on', () => {
    expect(SAMPLE_WELCOME_KEY).toBe('welcome');
  });
});
