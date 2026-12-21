/**
 * The sample "Welcome to Wafflebase" note seeded into every new workspace
 * (docs/design/onboarding.md § 2). Pure so its content can be snapshot-tested
 * without Prisma or Yorkie.
 */

/** `Document.sampleKey` of the welcome note: its per-workspace seed key. */
export const SAMPLE_WELCOME_KEY = 'welcome';

/** `Document.title` of the welcome note. */
export const WELCOME_NOTE_TITLE = 'Welcome to Wafflebase';

/**
 * The welcome note's markdown: one screen that teaches by doing. The task
 * items tick in place in the notes preview, which is the first lesson.
 *
 * They are the sidebar "Get started" checklist's items, word for word and
 * in its order (frontend `checklistItems`), because both can be on screen
 * at once: two different to-do lists would read as two sets of homework.
 * The checklist's "Send a message" is not here: chat starts off in a new
 * workspace (docs/design/chat-first-workspace.md), and the checklist shows
 * it only once an owner turns chat on. Invites and removing samples are
 * owner-only actions, so the note says so instead of promising every
 * member something they lack.
 *
 * Links are root-relative: the notes preview renders them as plain anchors on
 * the app's own origin, so they open in the same tab without the backend
 * needing to know where the frontend is served.
 */
export function welcomeNoteMarkdown({
  workspaceSlug,
}: {
  workspaceSlug: string;
}): string {
  // Slugs are `[a-z0-9-]` (`SLUG_PATTERN`), so they need no escaping here.
  const base = `/w/${workspaceSlug}`;
  return [
    `# ${WELCOME_NOTE_TITLE}`,
    '',
    'A workspace for your team: documents and templates in one place.',
    'Tick these off as you go:',
    '',
    `- [ ] [Create a document](${base}/documents)`,
    `- [ ] [Invite a teammate](${base}/settings#members) (workspace owners)`,
    `- [ ] [Try a template](${base}/templates)`,
    '',
    '## What each editor is for',
    '',
    '- **Docs**: write and format pages together, like reports and specs.',
    '- **Sheets**: crunch numbers with formulas, charts, and pivot tables.',
    '- **Slides**: build a presentation and present it from the browser.',
    '- **Notes**: quick markdown notes, like this one.',
    '- **Board**: sketch ideas on an infinite canvas with shapes and stickies.',
    '',
    '## Next steps',
    '',
    `- [Browse templates](${base}/templates) to start from something ready-made.`,
    `- [Open your documents](${base}/documents) to see everything in this workspace.`,
    '',
    '---',
    '',
    'This note is a sample. The workspace owner can delete it, or use',
    '"Remove samples" in the documents list.',
    '',
  ].join('\n');
}
