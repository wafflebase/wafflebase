export type SafetyLevel = 'read-only' | 'write' | 'destructive';

/**
 * Per-command safety variant — used by `docs.import` to spell out that
 * the same command is `write` by default but `destructive` with
 * `--replace`. Skill agents read this to decide when extra confirmation
 * is needed.
 */
export interface SafetyVariant {
  when: string;
  safety: SafetyLevel;
  creates?: string;
  modifies?: string;
  removes?: string;
}

export interface CommandSchema {
  name: string;
  description: string;
  safety: SafetyLevel;
  parameters: Record<
    string,
    {
      type: string;
      required: boolean;
      description: string;
      default?: string;
    }
  >;
  response: Record<string, unknown>;
  /**
   * Singular / legacy / namespace-stripped names that should resolve to
   * this canonical entry. `getCommandSchema('cell.get')` returns the
   * `sheets.cells.get` schema because `'cell.get'` appears here.
   */
  aliases?: string[];
  /** Optional per-flag safety overrides (currently only `docs.import`). */
  variants?: SafetyVariant[];
}

/**
 * The options of a chart, all optional; absent means automatic. Checked by the
 * server against `CHART_OPTION_RULES` of `@wafflebase/sheets`.
 */
const CHART_OPTIONS = {
  subtitle: 'string (optional)',
  altText: 'string (optional)',
  headerRow: 'boolean (optional; the first row names the series; absent: detected)',
  seriesInRows: 'boolean (optional; rows are the series and columns the categories)',
  excludeHidden: 'boolean (optional; leave out hidden and filtered rows and columns)',
  blanks: "'gap' | 'zero' | 'span' (optional)",
  background: "'#rrggbb' (optional)",
  text: 'TEXT (optional) — { size (6-72 pt), bold, italic, color, font }',
  titleText: 'TEXT (optional)',
  legendText: 'TEXT (optional)',
  categoryAxis: "AXIS (optional) — { title, min, max, majorUnit, log, reversed, gridlines, minorGridlines, hideLabels, labelRotation (-90 to 90), numberFormat ('plain' | 'number' | 'compact' | 'currency' | 'percent' | 'scientific'), decimals (0-10), currency (ISO 4217), text: TEXT }",
  valueAxis: 'AXIS (optional)',
  rightAxis: 'AXIS (optional)',
  dataLabels: "object (optional) — { position ('center' | 'insideEnd' | 'insideBase' | 'outsideEnd' | 'above' | 'below' | 'left' | 'right'), content: ('value' | 'percent' | 'category' | 'series')[], numberFormat, decimals, currency, text: TEXT }",
  seriesStyles: "object (optional) — by column letter, or by row number with seriesInRows: { color, colorIndex, lineWidth (0.5-20 px), dash ('solid' | 'dot' | 'dash' | 'lgDash' | 'dashDot'), marker ('none' | 'circle' | 'square' | 'diamond' | 'triangle' | 'x' | 'plus' | 'star'), markerSize (2-72 pt), smooth, showDataLabels, trendline ('linear' | 'exp' | 'log' | 'power' | 'poly' | 'movingAvg'), trendlineOrder (2-6), trendlinePeriod (2-255), trendlineEquation, trendlineRSquared, errorBars ('fixed' | 'percent' | 'stdDev' | 'stdErr'), errorValue, points: { [c: before the URI-encoded category, dots as %2E]: { color, explode (0-100) } } }",
  gapWidth: 'number (optional, bar; 0-500 percent of a bar)',
  holeSize: 'number (optional, donut; 10-90 percent of the radius)',
  firstAngle: 'number (optional, pie; 0-360 degrees)',
};

const registry: CommandSchema[] = [
  {
    name: 'login',
    description: 'Authenticate via GitHub OAuth in the browser',
    safety: 'write',
    parameters: {
      '--server': { type: 'string', required: false, description: 'Server URL', default: 'https://api.wafflebase.io' },
      '--allow-unbound-callback': { type: 'boolean', required: false, description: 'Accept a login callback that carries no state (server predates nonce-bound CLI login); downgrades the binding that stops a local page from completing this login' },
    },
    response: { user: 'string', workspace: 'string' },
  },
  {
    name: 'logout',
    description: 'Clear session and log out',
    safety: 'write',
    parameters: {},
    response: {},
  },
  {
    name: 'schema',
    description: 'Describe command parameters and response shape',
    safety: 'read-only',
    parameters: {
      command: { type: 'string', required: false, description: 'Command name (e.g. docs.list); omit to list every command' },
    },
    response: { commands: 'Array<{ name, description, safety }> (no command) | CommandSchema (one command)' },
  },
  {
    name: 'status',
    description: 'Show current auth state',
    safety: 'read-only',
    parameters: {},
    response: {
      loggedIn: 'boolean',
      message: 'string (logged out only)',
      user: 'string',
      email: 'string',
      server: 'string',
      workspaceId: 'string',
      workspaceName: 'string | null',
      session: "'valid' | 'expired'",
      expiresAt: 'string',
    },
  },
  {
    name: 'ctx.list',
    description: 'List workspaces',
    safety: 'read-only',
    parameters: {},
    response: { type: 'array', items: { id: 'string', name: 'string', active: 'boolean' } },
  },
  {
    name: 'ctx.switch',
    description: 'Switch active workspace',
    safety: 'write',
    parameters: {
      'name-or-id': { type: 'string', required: true, description: 'Workspace name or ID' },
    },
    response: { workspace: 'string' },
  },

  // Docs (word-processor) namespace
  {
    name: 'docs.list',
    description: 'List documents in workspace',
    safety: 'read-only',
    parameters: {
      '--type': { type: 'string', required: false, description: 'Filter by document type (doc|sheet)' },
    },
    response: { type: 'array', items: { id: 'string', title: 'string', type: 'string', createdAt: 'string' } },
    aliases: ['doc.list', 'document.list', 'documents.list'],
  },
  {
    name: 'docs.create',
    description: 'Create a new document',
    safety: 'write',
    parameters: {
      title: { type: 'string', required: true, description: 'Document title' },
      '--type': { type: 'string', required: false, description: 'Document type (doc|sheet)', default: 'sheet' },
    },
    response: { id: 'string', title: 'string', type: 'string' },
    aliases: ['doc.create', 'document.create', 'documents.create'],
  },
  {
    name: 'docs.get',
    description: 'Show document metadata',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
    },
    response: { id: 'string', title: 'string', type: 'string', createdAt: 'string' },
    aliases: ['doc.get', 'document.get', 'documents.get'],
  },
  {
    name: 'docs.rename',
    description: 'Rename a document',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      title: { type: 'string', required: true, description: 'New title' },
    },
    response: { id: 'string', title: 'string' },
    aliases: ['doc.rename', 'document.rename', 'documents.rename'],
  },
  {
    name: 'docs.copy',
    description:
      'Duplicate a document as "<title> (copy)" in the same workspace and folder',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID (any type: sheet, doc, slides, note, board, pdf, image, file)' },
    },
    response: { id: 'string', title: 'string', type: 'string' },
    aliases: ['doc.copy', 'document.copy', 'documents.copy'],
  },
  {
    name: 'docs.move',
    description:
      'File a document under a workspace folder; omit the folder to return it to the root',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'folder-id': { type: 'string', required: false, description: 'Target folder ID (omit for the workspace root)' },
    },
    response: { id: 'string', title: 'string', folderId: 'string | null' },
    aliases: ['doc.move', 'document.move', 'documents.move'],
  },
  {
    name: 'docs.delete',
    description: 'Move a document to the trash',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
    },
    response: { id: 'string' },
    aliases: ['doc.delete', 'document.delete', 'documents.delete'],
  },
  {
    name: 'docs.content',
    description: 'Read document content as JSON, Markdown, or plain text',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--format': { type: 'string', required: false, description: 'Output format (json|md|text)', default: 'json' },
      '--pages': { type: 'string', required: false, description: 'Page range (e.g. 1-3,5)' },
      '--include-header-footer': { type: 'boolean', required: false, description: 'Include header/footer (md/text)', default: 'false' },
      '--inline-images': { type: 'boolean', required: false, description: 'Inline data: image URLs (md only)', default: 'false' },
      '--out': { type: 'string', required: false, description: 'Output file (- for stdout)' },
      '--force': { type: 'boolean', required: false, description: 'Overwrite existing output file', default: 'false' },
    },
    response: { type: 'object', description: 'Document JSON, Markdown text, or plaintext per --format' },
    aliases: ['doc.content', 'document.content', 'documents.content'],
  },
  {
    name: 'docs.export',
    description: 'Export a document to PDF, DOCX or HWPX (Hangul)',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      file: { type: 'string', required: true, description: 'Output path or - for stdout' },
      '--format': { type: 'string', required: false, description: 'Output format (pdf|docx|hwpx); default from extension' },
      '--pages': { type: 'string', required: false, description: 'Page range (PDF only)' },
      '--include-header-footer': { type: 'boolean', required: false, description: 'Include header/footer regions', default: 'true' },
      '--force': { type: 'boolean', required: false, description: 'Overwrite existing output file', default: 'false' },
    },
    response: { type: 'binary', description: 'PDF, DOCX or HWPX bytes' },
    aliases: ['doc.export', 'document.export', 'documents.export'],
  },
  {
    name: 'docs.import',
    description: 'Import a .docx, .hwp or .hwpx file as a new (or replacement) document',
    // Default safety is `write` (create new doc); `--replace` flips it
    // to destructive. Variants spell this out for skill agents.
    safety: 'write',
    parameters: {
      file: { type: 'string', required: true, description: 'Source .docx/.hwp/.hwpx path or - for stdin (format sniffed from bytes)' },
      '--title': { type: 'string', required: false, description: 'Document title (default: file basename)' },
      '--replace': { type: 'string', required: false, description: 'Existing document ID to replace' },
      '--yes': { type: 'boolean', required: false, description: 'Skip --replace confirmation', default: 'false' },
    },
    response: {
      id: 'string',
      title: 'string',
      replaced: 'boolean',
      format: 'hwpx | hwp5 | hwp3 | docx (Hangul imports; docx only when it left something out)',
      notices: 'Array<{ kind, count }> lossy-conversion counters (with format)',
    },
    variants: [
      { when: 'default', safety: 'write', creates: 'new document' },
      { when: '--replace given', safety: 'destructive', modifies: 'existing document content' },
    ],
    aliases: ['doc.import', 'document.import', 'documents.import'],
  },
  {
    name: 'docs.set-content',
    description: 'Replace document content from JSON (stdin or --data)',
    // A whole-content replace, not a merge — the same classification
    // `docs.import --replace` carries.
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--data': { type: 'string', required: false, description: 'Content as a JSON string (default: read stdin)' },
    },
    response: { type: 'object', description: 'The stored document JSON, echoed back by the server' },
    aliases: ['doc.set-content', 'document.set-content', 'documents.set-content'],
  },

  // Slides (presentation) namespace
  {
    name: 'slides.list',
    description: 'List slide decks in workspace',
    safety: 'read-only',
    parameters: {},
    response: { type: 'array', items: { id: 'string', title: 'string', type: 'string', createdAt: 'string' } },
    aliases: ['slide.list', 'deck.list', 'decks.list'],
  },
  {
    name: 'slides.create',
    description: 'Create a new slide deck',
    safety: 'write',
    parameters: {
      title: { type: 'string', required: true, description: 'Deck title' },
    },
    response: { id: 'string', title: 'string', type: 'string' },
    aliases: ['slide.create', 'deck.create', 'decks.create'],
  },
  {
    name: 'slides.get',
    description: 'Show slide deck metadata',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
    },
    response: { id: 'string', title: 'string', type: 'string', createdAt: 'string' },
    aliases: ['slide.get', 'deck.get', 'decks.get'],
  },
  {
    name: 'slides.rename',
    description: 'Rename a slide deck',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      title: { type: 'string', required: true, description: 'New title' },
    },
    response: { id: 'string', title: 'string' },
    aliases: ['slide.rename', 'deck.rename', 'decks.rename'],
  },
  {
    name: 'slides.delete',
    description: 'Delete a slide deck',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
    },
    response: { id: 'string' },
    aliases: ['slide.delete', 'deck.delete', 'decks.delete'],
  },
  {
    name: 'slides.content',
    description: 'Read deck content as JSON, Markdown, or plain text',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--format': { type: 'string', required: false, description: 'Output format (json|md|text)', default: 'json' },
      '--notes': { type: 'boolean', required: false, description: 'Include speaker notes (md/text)', default: 'false' },
      '--out': { type: 'string', required: false, description: 'Output file (- for stdout)' },
      '--force': { type: 'boolean', required: false, description: 'Overwrite existing output file', default: 'false' },
    },
    response: { type: 'object', description: 'Deck JSON, Markdown text, or plaintext per --format' },
    aliases: ['slide.content', 'deck.content', 'decks.content'],
  },
  {
    name: 'slides.import',
    description: 'Import a .pptx file as a new (or replacement) slide deck',
    // Default safety is `write` (create new deck); `--replace` flips it
    // to destructive, mirroring `docs.import`.
    safety: 'write',
    parameters: {
      file: { type: 'string', required: true, description: 'Source .pptx path or - for stdin' },
      '--title': { type: 'string', required: false, description: 'Deck title (default: file basename)' },
      '--replace': { type: 'string', required: false, description: 'Existing deck ID to replace' },
      '--yes': { type: 'boolean', required: false, description: 'Skip --replace confirmation', default: 'false' },
    },
    response: { id: 'string', title: 'string', replaced: 'boolean' },
    variants: [
      { when: 'default', safety: 'write', creates: 'new slide deck' },
      { when: '--replace given', safety: 'destructive', modifies: 'existing deck content' },
    ],
    aliases: ['slide.import', 'deck.import', 'decks.import'],
  },
  {
    name: 'slides.export',
    description: 'Export a slide deck to PPTX',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      file: { type: 'string', required: true, description: 'Output path or - for stdout' },
      '--format': { type: 'string', required: false, description: 'Output format (pptx); default from extension' },
      '--force': { type: 'boolean', required: false, description: 'Overwrite existing output file', default: 'false' },
    },
    response: { type: 'binary', description: 'PPTX bytes' },
    aliases: ['slide.export', 'deck.export', 'decks.export'],
  },
  {
    name: 'slides.render',
    description:
      'Render slides to full-resolution PNGs via a headless browser running the real editor renderer (needs Playwright + login session)',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--out': { type: 'string', required: true, description: 'Output directory; writes slide-<N>.png per slide' },
      '--slide': { type: 'number', required: false, description: 'Render only slide N (1-based)' },
      '--frontend': { type: 'string', required: false, description: 'Web app URL (default: inferred from --server or WAFFLEBASE_FRONTEND_URL)' },
      '--force': { type: 'boolean', required: false, description: 'Overwrite existing PNGs', default: 'false' },
    },
    response: { type: 'files', description: 'One PNG per slide written to --out; paths printed to stderr' },
    aliases: ['slide.render', 'deck.render', 'decks.render'],
  },
  {
    name: 'slides.layout-report',
    description:
      'Report each element as laid out (line count, text height, overflow, on-slide fraction) in Node, without rendering',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: false, description: 'Document ID (or pass --file)' },
      '--file': { type: 'string', required: false, description: 'Local .pptx or .json deck instead of a document' },
      '--slide': { type: 'number', required: false, description: 'Only slide N (1-based)' },
    },
    response: { type: 'array', description: 'One row per element: slide, element, type, box, visible, autofit, lines, textHeight, boxHeight, shrink, overflows' },
    aliases: ['slide.layout-report', 'deck.layout-report', 'decks.layout-report'],
  },
  {
    name: 'slides.lint',
    description:
      'Flag slides that look broken (overflow, out-of-bounds, overlap, contrast, min-font, edge-margin, token-wrap, empty-region, inset-inconsistent, vertical-budget, fake-table); advisory by default',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: false, description: 'Document ID (or pass --file)' },
      '--file': { type: 'string', required: false, description: 'Local .pptx or .json deck instead of a document' },
      '--slide': { type: 'number', required: false, description: 'Only slide N (1-based)' },
      '--rules': { type: 'string', required: false, description: 'Comma-separated rules to run (default: all)' },
      '--allowlist': { type: 'string', required: false, description: 'JSON file of intentional findings, each with a reason' },
      '--fail-on': { type: 'string', required: false, description: 'Exit 1 at this severity or above: error|warning|info|never', default: 'never' },
    },
    response: { type: 'array', description: 'Open findings: slide, rule, severity, element, text, message' },
    aliases: ['slide.lint', 'deck.lint', 'decks.lint'],
  },
  {
    name: 'slides.critique-check',
    description:
      'Validate a design-critic findings file, count it by severity and category, and apply the deck-author stop rule; no network, no model',
    safety: 'read-only',
    parameters: {
      '--file': { type: 'string', required: true, description: "This round's findings JSON: { round?, findings: [{ slideId, severity, category, problem, fix }] }" },
      '--previous': { type: 'string', required: false, description: "The previous round's findings JSON" },
      '--round': { type: 'number', required: false, description: 'This round number (default: the file\'s round, else previous + 1, else 1)' },
      '--max-rounds': { type: 'number', required: false, description: 'Stop at this round whatever the findings', default: '3' },
    },
    response: { type: 'object', description: 'verdict (continue|stop), reason, escalate, round, maxRounds, major, minor, previousMajor, previousMinor, byCategory' },
    aliases: ['slide.critique-check', 'deck.critique-check', 'decks.critique-check'],
  },
  {
    name: 'slides.set-content',
    description: 'Replace deck content from JSON (stdin or --data)',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--data': { type: 'string', required: false, description: 'Content as a JSON string (default: read stdin)' },
    },
    response: { type: 'object', description: 'The stored deck JSON, echoed back by the server' },
    aliases: ['slide.set-content', 'deck.set-content', 'decks.set-content'],
  },

  {
    name: 'slides.layouts',
    description: "List the layout ids this deck's slides can be built from",
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
    },
    response: { layouts: 'array of { id, name, masterId, placeholders: string[] }' },
    aliases: ['slides.layout', 'slide.layouts', 'deck.layouts'],
  },
  {
    name: 'slides.slide.add',
    description: 'Append a slide built from a layout, or insert it at --index',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--layout': { type: 'string', required: false, description: 'Layout id (see slides layouts)', default: 'blank' },
      '--index': { type: 'number', required: false, description: '1-based position to insert at (default: append)' },
    },
    response: { id: 'string (new slide id)', index: 'number (1-based)', slideCount: 'number' },
    aliases: ['slide.add', 'slides.add-slide', 'deck.slide.add'],
  },
  {
    name: 'slides.slide.duplicate',
    description: 'Copy a slide and insert the copy right after it',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'slide-id': { type: 'string', required: true, description: 'Slide ID' },
    },
    response: { id: 'string (new slide id)', index: 'number (1-based)', slideCount: 'number' },
    aliases: ['slide.duplicate', 'deck.slide.duplicate'],
  },
  {
    name: 'slides.slide.move',
    description: 'Move a slide to a 1-based position in the deck',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'slide-id': { type: 'string', required: true, description: 'Slide ID' },
      index: { type: 'number', required: true, description: '1-based target position (1 = first slide); clamped to the deck length' },
    },
    response: { id: 'string', index: 'number (1-based)', slideCount: 'number' },
    aliases: ['slide.move', 'deck.slide.move'],
  },
  {
    name: 'slides.slide.delete',
    description: 'Delete a slide (refuses the last remaining one)',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'slide-id': { type: 'string', required: true, description: 'Slide ID' },
    },
    response: { slideCount: 'number' },
    // Deliberately NOT `slide.delete`: `slides.delete` (delete the whole
    // deck) already claims it, and `getCommandSchema` resolves first-match,
    // so re-using it here would leave `slide.delete` pointing at the
    // destructive document delete while looking like it named this one.
    aliases: ['deck.slide.delete'],
  },

  // Board (infinite canvas) namespace
  {
    name: 'board.content',
    description: 'Read board content as JSON',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
    },
    response: { meta: '{ title, unit?, recentColors?, fonts? }', elements: 'array of canvas elements in world coordinates' },
    aliases: ['boards.content'],
  },
  {
    name: 'board.set-content',
    description: 'Replace board content from JSON (stdin or --data)',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--data': { type: 'string', required: false, description: 'Content as a JSON string (default: read stdin)' },
    },
    response: { type: 'object', description: 'The stored board JSON, echoed back by the server' },
    aliases: ['boards.set-content'],
  },
  {
    name: 'board.elements',
    description: "List a board's elements: kind, plain text, colour, frame, section membership, stamps, votes",
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--kind': { type: 'string', required: false, description: 'Only this kind: sticky | section | shape | freeform | text | connector | image | group' },
    },
    response: {
      elements:
        'array of { id, kind, text?, color?, frame: { x, y, w, h, rotation }, section? (innermost containing section id), title?/hidden?/locked? (sections), from?/to? (connectors), stamps?: { kind: count }, votes? (ended votes only), author? }',
    },
    aliases: ['boards.elements'],
  },
  {
    name: 'board.add-stickies',
    description: 'Add stickies, laid out as a grid in free space (one per --text, or per line of --file)',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--text': { type: 'string', required: false, description: 'Sticky text; repeat for several' },
      '--file': { type: 'string', required: false, description: 'Local file with one sticky per line (- for stdin)' },
      '--color': { type: 'string', required: false, description: 'yellow | green | blue | pink | orange | purple | #RRGGBB', default: 'yellow' },
      '--near': { type: 'string', required: false, description: 'Element id to place the grid beside (default: beside the existing content)' },
      '--columns': { type: 'number', required: false, description: 'Grid columns (default: near-square)' },
    },
    response: { ids: 'string[] (new sticky ids, in input order)' },
    aliases: ['boards.add-stickies', 'board.stickies.add'],
  },
  {
    name: 'board.add-section',
    description: 'Add a titled section around --ids (optionally laid out as a --grid), or at --frame',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--title': { type: 'string', required: true, description: 'Section title' },
      '--ids': { type: 'string', required: false, description: 'Comma-separated element ids to wrap' },
      '--grid': { type: 'boolean', required: false, description: 'Lay the --ids out as a grid in free space (or at --at) first, then wrap them' },
      '--at': { type: 'string', required: false, description: 'x,y top-left of the section (with --grid, or for an empty section)' },
      '--columns': { type: 'number', required: false, description: 'Grid columns (with --grid)' },
      '--frame': { type: 'string', required: false, description: 'x,y,w,h frame to fill instead of wrapping elements' },
      '--color': { type: 'string', required: false, description: 'gray | yellow | green | blue | pink | purple', default: 'gray' },
    },
    response: { id: 'string', frame: '{ x, y, w, h, rotation }', members: 'string[] (element ids inside it)', moved: 'string[] (ids the grid moved)' },
    aliases: ['boards.add-section', 'board.sections.add'],
  },
  {
    name: 'board.move',
    description: 'Move / resize elements from a JSON array of { id, x, y, w?, h? } (a moved section carries its contents)',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--file': { type: 'string', required: false, description: 'Local JSON file of moves (- for stdin)' },
      '--data': { type: 'string', required: false, description: 'The moves as a JSON string' },
    },
    response: { moved: 'string[]', carried: 'string[] (section members that moved with their section)' },
    aliases: ['boards.move', 'board.elements.move'],
  },
  {
    name: 'board.add-text',
    description: 'Add a text box (a summary, a heading) at --x/--y, beside --near, or beside the content',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--text': { type: 'string', required: false, description: 'The text; newlines become paragraphs' },
      '--file': { type: 'string', required: false, description: 'Local file holding the text (- for stdin)' },
      '--near': { type: 'string', required: false, description: 'Element id to place it beside' },
      '--side': { type: 'string', required: false, description: 'right | left | below | above (with --near)', default: 'right' },
      '--x': { type: 'number', required: false, description: 'Top-left x (with --y)' },
      '--y': { type: 'number', required: false, description: 'Top-left y (with --x)' },
      '--width': { type: 'number', required: false, description: 'Box width', default: '400' },
      '--font-size': { type: 'number', required: false, description: 'Font size', default: '18' },
      '--bold': { type: 'boolean', required: false, description: 'Bold text' },
    },
    response: { id: 'string', frame: '{ x, y, w, h, rotation }' },
    aliases: ['boards.add-text', 'board.text.add'],
  },

  // Forms (docs/design/forms/forms.md): the definition (read and replaced
  // whole), publication, the linked response sheet, responses, submitting.
  {
    name: 'forms.create',
    description: 'Create a form document; with --from-json, also store its definition (the file is read before anything is created)',
    safety: 'write',
    parameters: {
      '--title': { type: 'string', required: true, description: 'Form title; also the definition title when the file has none' },
      '--from-json': { type: 'string', required: false, description: 'Form definition JSON file (the shape `forms get` prints)' },
    },
    response: { id: 'string', title: 'string', type: "'form'", definition: 'FormDefinition (with --from-json)' },
    aliases: ['form.create'],
  },
  {
    name: 'forms.get',
    description: 'Print the form definition: title, description, items (questions and sections with ids), theme, settings',
    safety: 'read-only',
    parameters: {
      'document-id': { type: 'string', required: true, description: 'Form document ID' },
    },
    response: { title: 'string', description: 'string', items: 'Array<question | section>', theme: '{ preset, headerImage?, accent?, fonts?, background? }', settings: '{ audience, oneResponsePerMember, accepting, confirmationMessage, closedMessage }' },
    aliases: ['form.get'],
  },
  {
    name: 'forms.set',
    description: 'Replace the form definition from a JSON file (400 names the invalid path); respondents see it after the next publish. Keep question ids to keep their response columns',
    safety: 'destructive',
    parameters: {
      'document-id': { type: 'string', required: true, description: 'Form document ID' },
      '--from-json': { type: 'string', required: true, description: 'Form definition JSON file (the shape `forms get` prints)' },
    },
    response: { title: 'string', description: 'string', items: 'Array<question | section>', theme: 'object', settings: 'object' },
    aliases: ['form.set'],
  },
  {
    name: 'forms.status',
    description: 'Show a form’s publication, linked sheet, and pending/applied response counts',
    safety: 'read-only',
    parameters: {
      'document-id': { type: 'string', required: true, description: 'Form document ID' },
    },
    response: { documentId: 'string', publication: '{ publicId, version, publishedAt, accepting, audience } | null', link: '{ sheetId, tabId, sheetTitle } | null', respondUrl: 'string | null', counts: '{ pending, applied }' },
    aliases: ['form.status'],
  },
  {
    name: 'forms.publish',
    description: 'Publish the form’s current definition (re-publishing bumps the version); prints the respondent URL',
    safety: 'write',
    parameters: {
      'document-id': { type: 'string', required: true, description: 'Form document ID' },
    },
    response: { documentId: 'string', publication: '{ publicId, version, publishedAt, accepting, audience }', link: '{ sheetId, tabId, sheetTitle } | null', respondUrl: 'string | null (null without FRONTEND_URL on the server)', counts: '{ pending, applied }' },
    aliases: ['form.publish'],
  },
  {
    name: 'forms.link',
    description: 'Link a sheet for responses: adds a "Form responses" tab, in a new "<title> (Responses)" sheet unless --sheet is given',
    safety: 'write',
    parameters: {
      'document-id': { type: 'string', required: true, description: 'Form document ID' },
      '--sheet': { type: 'string', required: false, description: 'Existing sheet document ID', default: 'a new sheet' },
    },
    response: { documentId: 'string', publication: 'object | null', link: '{ sheetId, tabId, sheetTitle }', respondUrl: 'string | null', counts: '{ pending, applied }' },
    aliases: ['form.link'],
  },
  {
    name: 'forms.responses',
    description: 'Read responses from the linked response tab, oldest first (table/csv: one row per response keyed by column title)',
    safety: 'read-only',
    parameters: {
      'document-id': { type: 'string', required: true, description: 'Form document ID' },
      '--limit': { type: 'number', required: false, description: 'Responses per page' },
      '--offset': { type: 'number', required: false, description: 'Responses to skip', default: '0' },
    },
    response: { columns: 'Array<{ key, title }> (Timestamp first)', rows: 'string[][]', total: 'number' },
    aliases: ['form.responses'],
  },
  {
    name: 'forms.submit',
    description: 'Submit one response to a published form by its public id (422 answers are reported as INVALID_ANSWERS)',
    safety: 'write',
    parameters: {
      'public-id': { type: 'string', required: true, description: 'Publication public ID (from forms status)' },
      '--answers': { type: 'string', required: true, description: 'JSON object of question id → answer (option ids for choices; an array for checkboxes), or a path to a JSON file' },
    },
    response: { accepted: 'true', seq: 'number' },
    aliases: ['form.submit'],
  },

  // Comments — threads live in the CRDT, so these routes are the only way to
  // reach them without an editor session.
  {
    name: 'comments.list',
    description: 'List every comment thread on a document',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
    },
    response: { threads: 'array of { id, anchor, comments: [{ id, body, author, createdAt }], resolved, createdAt }' },
    aliases: ['comment.list'],
  },
  {
    name: 'comments.add',
    description: 'Open a comment thread on a sheet cell (--tab/--ref) or a PDF page region (--page/--rect)',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      body: { type: 'string', required: true, description: 'Comment text' },
      '--tab': { type: 'string', required: false, description: 'Sheet tab holding the cell', default: 'tab-1' },
      '--ref': { type: 'string', required: false, description: 'Anchor cell as an A1 reference (sheet documents)' },
      '--page': { type: 'number', required: false, description: 'Page index, 0-based (PDF documents)' },
      '--rect': { type: 'string', required: false, description: 'Page-relative rectangle "x,y,w,h" in 0..1 units (PDF documents)' },
    },
    response: { id: 'string', anchor: 'object', comments: 'array', resolved: 'boolean', createdAt: 'number' },
    aliases: ['comment.add', 'comments.create', 'comment.create'],
  },
  {
    name: 'comments.reply',
    description: 'Add a reply to an existing thread',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'thread-id': { type: 'string', required: true, description: 'Thread ID' },
      body: { type: 'string', required: true, description: 'Reply text' },
    },
    response: { threadId: 'string', comment: '{ id, body, author, createdAt }' },
    aliases: ['comment.reply'],
  },
  {
    name: 'comments.resolve',
    description: 'Mark a comment thread resolved',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'thread-id': { type: 'string', required: true, description: 'Thread ID' },
    },
    response: { id: 'string', resolved: 'boolean', resolvedBy: 'object', resolvedAt: 'number' },
    aliases: ['comment.resolve'],
  },
  {
    name: 'comments.unresolve',
    description: 'Reopen a resolved comment thread',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'thread-id': { type: 'string', required: true, description: 'Thread ID' },
    },
    response: { id: 'string', resolved: 'boolean' },
    aliases: ['comment.unresolve'],
  },
  {
    name: 'comments.delete',
    description: 'Delete a whole thread and every comment in it',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'thread-id': { type: 'string', required: true, description: 'Thread ID' },
    },
    response: { id: 'string', deleted: "'thread'" },
    aliases: ['comment.delete'],
  },
  {
    name: 'comments.delete-comment',
    description: 'Delete one comment; deleting the opening comment deletes the thread',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'thread-id': { type: 'string', required: true, description: 'Thread ID' },
      'comment-id': { type: 'string', required: true, description: 'Comment ID' },
    },
    response: { id: 'string', threadId: 'string', deleted: "'comment' | 'thread'" },
    aliases: ['comment.delete-comment'],
  },

  // Notes (markdown) namespace
  {
    name: 'notes.list',
    description: 'List notes in workspace',
    safety: 'read-only',
    parameters: {},
    response: { type: 'array', items: { id: 'string', title: 'string', type: 'string', createdAt: 'string' } },
    aliases: ['note.list'],
  },
  {
    name: 'notes.create',
    description: 'Create a new note',
    safety: 'write',
    parameters: {
      title: { type: 'string', required: true, description: 'Note title' },
    },
    response: { id: 'string', title: 'string', type: 'string' },
    aliases: ['note.create'],
  },
  {
    name: 'notes.get',
    description: 'Show note metadata',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
    },
    response: { id: 'string', title: 'string', type: 'string', createdAt: 'string' },
    aliases: ['note.get'],
  },
  {
    name: 'notes.rename',
    description: 'Rename a note',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      title: { type: 'string', required: true, description: 'New title' },
    },
    response: { id: 'string', title: 'string' },
    aliases: ['note.rename'],
  },
  {
    name: 'notes.delete',
    description: 'Delete a note',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
    },
    response: { id: 'string' },
    aliases: ['note.delete'],
  },
  {
    name: 'notes.content',
    description: 'Read note content as JSON or Markdown',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--format': { type: 'string', required: false, description: 'Output format (json|md|text)', default: 'json' },
      '--out': { type: 'string', required: false, description: 'Output file (- for stdout)' },
      '--force': { type: 'boolean', required: false, description: 'Overwrite existing output file', default: 'false' },
    },
    response: { type: 'object', description: 'Note JSON ({content}) or raw Markdown per --format' },
    aliases: ['note.content'],
  },
  {
    name: 'notes.import',
    description: 'Import a Markdown file as a new (or replacement) note',
    // Default safety is `write` (create new note); `--replace` flips it to
    // destructive, mirroring `docs.import` / `slides.import`.
    safety: 'write',
    parameters: {
      file: { type: 'string', required: true, description: 'Source .md path or - for stdin' },
      '--title': { type: 'string', required: false, description: 'Note title (default: file basename)' },
      '--replace': { type: 'string', required: false, description: 'Existing note ID to replace' },
      '--yes': { type: 'boolean', required: false, description: 'Skip --replace confirmation', default: 'false' },
    },
    response: { id: 'string', title: 'string', replaced: 'boolean' },
    variants: [
      { when: 'default', safety: 'write', creates: 'new note' },
      { when: '--replace given', safety: 'destructive', modifies: 'existing note content' },
    ],
    aliases: ['note.import'],
  },
  {
    name: 'notes.export',
    description: 'Export a note to Markdown',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      file: { type: 'string', required: true, description: 'Output path or - for stdout' },
      '--format': { type: 'string', required: false, description: 'Output format (md); default from extension' },
      '--force': { type: 'boolean', required: false, description: 'Overwrite existing output file', default: 'false' },
    },
    response: { type: 'string', description: 'Markdown text' },
    aliases: ['note.export'],
  },
  {
    name: 'notes.set-content',
    description: 'Replace note content from JSON (stdin or --data)',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--data': { type: 'string', required: false, description: 'Content as a JSON string (default: read stdin)' },
    },
    response: { type: 'object', description: 'The stored note JSON ({content}), echoed back by the server' },
    aliases: ['note.set-content'],
  },

  // Files (blob documents) namespace
  {
    name: 'files.upload',
    description:
      'Upload any file as a document (stored as bytes; never parsed)',
    safety: 'write',
    parameters: {
      file: { type: 'string', required: true, description: 'Source file path (no stdin: the type comes from the filename)' },
      '--title': { type: 'string', required: false, description: 'Document title (default: file basename)' },
    },
    response: { id: 'string', title: 'string', type: 'string', fileSize: 'number', mimeType: 'string' },
    aliases: ['file.upload'],
  },
  {
    name: 'files.download',
    description: 'Download the bytes of a file document',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      out: { type: 'string', required: false, description: 'Output path, - for stdout (default: the document filename)' },
      '--force': { type: 'boolean', required: false, description: 'Overwrite existing output file', default: 'false' },
    },
    response: { type: 'binary', description: 'Stored file bytes' },
    aliases: ['file.download'],
  },
  {
    name: 'files.list',
    description: 'List blob documents (file, pdf, image) in workspace',
    safety: 'read-only',
    parameters: {
      '--type': { type: 'string', required: false, description: 'Filter by a single type (file|pdf|image)' },
    },
    response: { type: 'array', items: { id: 'string', title: 'string', type: 'string', fileSize: 'number' } },
    aliases: ['file.list'],
  },
  {
    name: 'files.get',
    description: 'Show file document metadata',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
    },
    response: { id: 'string', title: 'string', type: 'string', fileSize: 'number', mimeType: 'string' },
    aliases: ['file.get'],
  },
  {
    name: 'files.rename',
    description: 'Rename a file document',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      title: { type: 'string', required: true, description: 'New title' },
    },
    response: { id: 'string', title: 'string' },
    aliases: ['file.rename'],
  },
  {
    name: 'files.delete',
    description: 'Delete a file document and its stored bytes',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
    },
    response: { id: 'string' },
    aliases: ['file.delete'],
  },

  // Images (workspace image bucket) namespace. Workspace-scoped, not
  // document-scoped: an image blob has no link back to the document that
  // embeds it, so there is no doc id and no --tab here.
  {
    name: 'images.upload',
    description: 'Upload an image (png, jpeg, gif, or webp) to the workspace image bucket',
    safety: 'write',
    parameters: {
      file: { type: 'string', required: true, description: 'Source image path (no stdin: the part name and content type come from the filename)' },
    },
    response: { id: 'string', url: 'string' },
    aliases: ['image.upload'],
  },
  {
    name: 'images.get',
    description: "Download a workspace image's bytes",
    safety: 'read-only',
    parameters: {
      'image-id': { type: 'string', required: true, description: 'Image ID' },
      out: { type: 'string', required: false, description: 'Output path, - for stdout (default: the image id; the read route sends no filename)' },
      '--force': { type: 'boolean', required: false, description: 'Overwrite existing output file', default: 'false' },
    },
    response: { type: 'binary', description: 'Stored image bytes' },
    aliases: ['image.get'],
  },
  {
    name: 'images.delete',
    description: 'Delete an image from the workspace image bucket',
    safety: 'destructive',
    parameters: {
      'image-id': { type: 'string', required: true, description: 'Image ID' },
    },
    response: { deleted: 'boolean' },
    aliases: ['image.delete'],
  },

  // Folders (workspace organizational tree) namespace. Workspace-scoped like
  // images. Folders are organizational only — they carry no permissions, so
  // moving a document into one never changes who can read it.
  {
    name: 'folders.list',
    description:
      'List folders in the workspace (flat; parentId builds the tree, null is the root)',
    safety: 'read-only',
    parameters: {},
    response: { type: 'array', items: { id: 'string', name: 'string', parentId: 'string | null', authorID: 'number', createdAt: 'string' } },
    aliases: ['folder.list'],
  },
  {
    name: 'folders.create',
    description: 'Create a folder (default: at the workspace root)',
    safety: 'write',
    parameters: {
      name: { type: 'string', required: true, description: 'Folder name (1-200 characters)' },
      '--parent': { type: 'string', required: false, description: 'Parent folder ID; omit to create at the workspace root' },
    },
    response: { id: 'string', name: 'string', parentId: 'string | null' },
    aliases: ['folder.create'],
  },
  {
    name: 'folders.rename',
    description: 'Rename a folder',
    safety: 'write',
    parameters: {
      'folder-id': { type: 'string', required: true, description: 'Folder ID' },
      name: { type: 'string', required: true, description: 'New name (1-200 characters)' },
    },
    response: { id: 'string', name: 'string' },
    aliases: ['folder.rename'],
  },
  {
    name: 'folders.move',
    description:
      'Move a folder under a new parent; omit the parent to move it to the workspace root',
    safety: 'write',
    parameters: {
      'folder-id': { type: 'string', required: true, description: 'Folder ID' },
      'parent-folder-id': { type: 'string', required: false, description: 'New parent folder ID (omit for the workspace root); a cycle is refused' },
    },
    response: { id: 'string', parentId: 'string | null' },
    aliases: ['folder.move'],
  },
  {
    name: 'folders.delete',
    description:
      'Delete a folder and its descendant folders; their documents return to the workspace root',
    safety: 'destructive',
    parameters: {
      'folder-id': { type: 'string', required: true, description: 'Folder ID' },
    },
    response: { id: 'string', name: 'string' },
    aliases: ['folder.delete'],
  },

  // Sheets namespace — canonical names live under sheets.*
  {
    name: 'sheets.tabs.list',
    description: 'List tabs in a spreadsheet document',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
    },
    response: { type: 'array', items: { id: 'string', name: 'string', type: 'string' } },
    aliases: ['tab.list', 'tabs.list', 'sheet.tabs.list', 'sheet.tab.list', 'sheets.tab.list'],
  },
  {
    name: 'sheets.tabs.create',
    description: 'Create a new sheet tab',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      name: {
        type: 'string',
        required: false,
        description: 'Tab name (omit for the next SheetN)',
      },
      '--type': {
        type: 'string',
        required: false,
        description: 'Tab type; only "sheet" is supported',
        default: 'sheet',
      },
    },
    response: { id: 'string', name: 'string', type: 'string' },
    aliases: ['tab.create', 'tabs.create', 'sheet.tabs.create', 'sheet.tab.create', 'sheets.tab.create'],
  },
  {
    name: 'sheets.tabs.rename',
    description: 'Rename a tab',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'tab-id': { type: 'string', required: true, description: 'Tab ID' },
      name: { type: 'string', required: true, description: 'New tab name' },
    },
    response: { id: 'string', name: 'string', type: 'string' },
    aliases: ['tab.rename', 'tabs.rename', 'sheet.tabs.rename', 'sheet.tab.rename', 'sheets.tab.rename'],
  },
  {
    name: 'sheets.tabs.delete',
    description: 'Delete a tab and its grid (refuses the last remaining tab)',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'tab-id': { type: 'string', required: true, description: 'Tab ID' },
    },
    response: { id: 'string', name: 'string', deleted: 'boolean' },
    aliases: ['tab.delete', 'tabs.delete', 'sheet.tabs.delete', 'sheet.tab.delete', 'sheets.tab.delete'],
  },
  {
    name: 'sheets.tabs.move',
    description: 'Move a tab to a 1-based position in the tab bar',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'tab-id': { type: 'string', required: true, description: 'Tab ID' },
      index: { type: 'number', required: true, description: '1-based target position (1 = first tab); clamped to the tab count' },
    },
    response: { id: 'string', index: 'number (1-based)' },
    aliases: ['tab.move', 'tabs.move', 'sheet.tabs.move', 'sheet.tab.move', 'sheets.tab.move'],
  },
  {
    name: 'sheets.tabs.duplicate',
    description: 'Copy a tab and its grid next to it (comments are not carried over)',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'tab-id': { type: 'string', required: true, description: 'Tab ID' },
      name: { type: 'string', required: false, description: 'Name for the copy (default: "<tab> (copy)", uniqued)' },
    },
    response: { id: 'string', name: 'string', type: 'string' },
    aliases: ['tab.duplicate', 'tabs.duplicate', 'sheet.tabs.duplicate', 'sheet.tab.duplicate', 'sheets.tab.duplicate'],
  },
  {
    name: 'sheets.images.get',
    description: 'Get the floating images on a spreadsheet tab',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { images: 'array of { id, src, anchor (A1), offsetX, offsetY, width, height, originalWidth, originalHeight, alt? }' },
    aliases: ['sheets.image.get', 'sheet.images.get', 'sheet.image.get'],
  },
  {
    name: 'sheets.images.set',
    description: 'Replace all floating images on a spreadsheet tab (JSON from stdin or --data; omitted images are deleted)',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Images as a JSON array, or { "images": [ ... ] } (or pipe from stdin)' },
    },
    response: { images: 'array of the stored images, echoed back' },
    aliases: ['sheets.image.set', 'sheet.images.set', 'sheet.image.set'],
  },
  {
    name: 'sheets.cells.get',
    description: 'Get cells from a spreadsheet tab',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      range: { type: 'string', required: false, description: 'Cell range (e.g. A1:C10)', default: 'all' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: {
      type: 'array',
      items: { ref: 'string', value: 'string | null', formula: 'string | null', style: 'object | null' },
    },
    aliases: ['cell.get', 'cells.get', 'sheet.cells.get', 'sheet.cell.get', 'sheets.cell.get'],
  },
  {
    name: 'sheets.cells.set',
    description: 'Set a single cell value',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      ref: { type: 'string', required: true, description: 'Cell reference (e.g. A1)' },
      value: { type: 'string', required: true, description: 'Cell value or formula' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { ref: 'string', value: 'string', formula: 'string | null' },
    aliases: ['cell.set', 'cells.set', 'sheet.cells.set', 'sheet.cell.set', 'sheets.cell.set'],
  },
  {
    name: 'sheets.cells.batch',
    description: 'Batch update cells',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'JSON data (or pipe from stdin)' },
    },
    response: { updated: 'number' },
    // A `null` entry deletes that cell — the same effect `cells delete`
    // (destructive) has, so a batch carrying one is destructive too.
    variants: [
      { when: 'default', safety: 'write', modifies: 'the given cells' },
      { when: 'a value is null', safety: 'destructive', removes: 'that cell' },
    ],
    aliases: ['cell.batch', 'cells.batch', 'sheet.cells.batch', 'sheet.cell.batch', 'sheets.cell.batch'],
  },
  {
    name: 'sheets.cells.delete',
    description: 'Delete a single cell',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      ref: { type: 'string', required: true, description: 'Cell reference' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { ref: 'string', deleted: 'boolean' },
    aliases: ['cell.delete', 'cells.delete', 'sheet.cells.delete', 'sheet.cell.delete', 'sheets.cell.delete'],
  },
  {
    name: 'sheets.import',
    description: 'Import CSV/JSON into a spreadsheet tab',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      file: { type: 'string', required: true, description: 'File path or - for stdin' },
      '--tab': { type: 'string', required: false, description: 'Target tab', default: 'tab-1' },
      '--file-format': { type: 'string', required: false, description: 'File format (csv, json)' },
      '--start': {
        type: 'string',
        required: false,
        description:
          "Top-left cell for a positional grid. Ignored when the input's first row is the per-cell header `ref,value,formula[,style]` that `sheets export` writes — those rows carry their own `ref`, so they land where they were exported from. The `mode` field in the response says which of the two ran",
        default: 'A1',
      },
    },
    response: {
      imported: 'number',
      mode: "'cells' when the input was an exported ref,value,formula table (--start ignored) | 'grid' when it was a positional grid placed at --start",
    },
    aliases: ['import', 'sheet.import'],
  },
  {
    name: 'sheets.export',
    description: 'Export spreadsheet tab data to CSV/JSON',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      file: { type: 'string', required: true, description: 'File path or - for stdout' },
      '--tab': { type: 'string', required: false, description: 'Source tab', default: 'tab-1' },
      '--range': { type: 'string', required: false, description: 'Cell range (e.g. A1:D100)' },
      '--file-format': { type: 'string', required: false, description: 'File format (csv, json)' },
      '--raw': {
        type: 'boolean',
        required: false,
        description:
          'CSV only: write cell text verbatim, without the leading-quote formula guard, so `sheets import` round-trips formulas',
        default: 'false',
      },
    },
    response: { type: 'string', description: 'Formatted cell data' },
    aliases: ['export', 'sheet.export'],
  },
  {
    name: 'sheets.clear',
    description: 'Empty a cell range on a spreadsheet tab, keeping rows and columns (JSON body from stdin or --data)',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Request body as JSON: { "range": "A1:C10" }. Read from stdin when omitted. A single reference ("A1") is a 1x1 range. The server caps one call at 1,000,000 cells', default: 'read from stdin' },
    },
    response: { cleared: 'number — how many non-empty cells were emptied' },
    aliases: ['clear', 'sheet.clear'],
  },
  {
    name: 'sheets.insert',
    description: 'Insert rows or columns into a spreadsheet tab (JSON body from stdin or --data)',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Request body as JSON: { "axis": "row" | "column", "index": number, "count": number }. Read from stdin when omitted. `index` is 1-based and names the position the new entries are inserted before; the server refuses a call that would materialize more than 10,000 axis entries (MaxAxisEntries), measured against the axis\'s current length so the cap is cumulative', default: 'read from stdin' },
    },
    response: { axis: "'row' | 'column'", index: 'number — echoed back', count: 'number — echoed back' },
    aliases: ['insert', 'sheet.insert'],
  },
  {
    name: 'sheets.delete',
    description: 'Delete rows or columns from a spreadsheet tab (JSON body from stdin or --data)',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Request body as JSON: { "axis": "row" | "column", "index": number, "count": number }. Read from stdin when omitted. `index` is 1-based and `count` is positive — the engine\'s negative-count convention is applied server-side. A delete materializes nothing, so it is not bounded by MaxAxisEntries: deleting every row is one legal call', default: 'read from stdin' },
    },
    response: { axis: "'row' | 'column'", index: 'number — echoed back', count: 'number — echoed back, positive' },
    aliases: ['sheet.delete'],
  },
  {
    name: 'sheets.move',
    description: 'Move rows or columns within a spreadsheet tab (JSON body from stdin or --data)',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Request body as JSON: { "axis": "row" | "column", "srcIndex": number, "count": number, "dstIndex": number }. Read from stdin when omitted. All indices are 1-based; `dstIndex` is the position the moved block lands before and may not fall inside the block. `count` is capped at 10,000 (MaxAxisEntries). Returns 409 when the move would split a merged range — move the whole merged block or unmerge it first', default: 'read from stdin' },
    },
    response: { axis: "'row' | 'column'", srcIndex: 'number — echoed back', count: 'number — echoed back', dstIndex: 'number — echoed back' },
    aliases: ['move', 'sheet.move'],
  },
  {
    name: 'sheets.styles.get',
    description: 'Get the range-style layer of a spreadsheet tab',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { type: 'array', items: { range: 'array of two { r, c } cell refs', style: 'object' } },
    aliases: ['style.get', 'styles.get', 'range-styles.get', 'sheet.styles.get', 'sheet.style.get', 'sheet.range-styles.get', 'sheets.style.get', 'sheets.range-styles.get'],
  },
  {
    name: 'sheets.styles.set',
    description: 'Replace the range-style layer of a spreadsheet tab (JSON array from stdin or --data); patches omitted from the payload are deleted',
    // The PUT replaces the whole collection, so an omitted patch is deleted.
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Range style patches as a JSON array of { range, style } (or the { rangeStyles: [...] } envelope `styles get` prints); pipe from stdin when omitted' },
    },
    response: { type: 'array', items: { range: 'array of two { r, c } cell refs', style: 'object' } },
    aliases: ['style.set', 'styles.set', 'range-styles.set', 'sheet.styles.set', 'sheet.style.set', 'sheet.range-styles.set', 'sheets.style.set', 'sheets.range-styles.set'],
  },
  {
    name: 'sheets.sheet-style.get',
    description: 'Get the sheet-wide style of a spreadsheet tab',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { style: 'object | null' },
    aliases: ['sheet-style.get', 'sheet.sheet-style.get'],
  },
  {
    name: 'sheets.sheet-style.set',
    description: 'Merge a style into the sheet-wide style of a tab (JSON from stdin or --data); an explicit null clears it',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Sheet style as a JSON object, `null` to clear, or the { style: ... } envelope `sheet-style get` prints; pipe from stdin when omitted' },
    },
    response: { style: 'object | null' },
    variants: [
      { when: 'default', safety: 'write', modifies: 'the sheet-wide style (merged onto the stored one)' },
      { when: 'payload is null', safety: 'destructive', removes: 'the sheet-wide style' },
    ],
    aliases: ['sheet-style.set', 'sheet.sheet-style.set'],
  },
  {
    name: 'sheets.column-styles.get',
    description: 'Get the whole-column styles of a spreadsheet tab',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { columnStyles: 'object map of 1-based column index (as a string) to style object' },
    aliases: ['column-styles.get', 'column-style.get', 'sheet.column-styles.get', 'sheet.column-style.get', 'sheets.column-style.get'],
  },
  {
    name: 'sheets.column-styles.set',
    description: 'Merge whole-column styles keyed by 1-based column index (JSON from stdin or --data); a null value clears that column',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Column styles as a JSON object map of 1-based column index to style or null (or the { columnStyles: {...} } envelope `column-styles get` prints); pipe from stdin when omitted' },
    },
    response: { columnStyles: 'object map of 1-based column index (as a string) to style object' },
    variants: [
      { when: 'default', safety: 'write', modifies: "the listed columns' styles (merged per index)" },
      { when: 'a value is null', safety: 'destructive', removes: "that column's stored style" },
    ],
    aliases: ['column-styles.set', 'column-style.set', 'sheet.column-styles.set', 'sheet.column-style.set', 'sheets.column-style.set'],
  },
  {
    name: 'sheets.row-styles.get',
    description: 'Get the whole-row styles of a spreadsheet tab',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { rowStyles: 'object map of 1-based row index (as a string) to style object' },
    aliases: ['row-styles.get', 'row-style.get', 'sheet.row-styles.get', 'sheet.row-style.get', 'sheets.row-style.get'],
  },
  {
    name: 'sheets.row-styles.set',
    description: 'Merge whole-row styles keyed by 1-based row index (JSON from stdin or --data); a null value clears that row',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Row styles as a JSON object map of 1-based row index to style or null (or the { rowStyles: {...} } envelope `row-styles get` prints); pipe from stdin when omitted' },
    },
    response: { rowStyles: 'object map of 1-based row index (as a string) to style object' },
    variants: [
      { when: 'default', safety: 'write', modifies: "the listed rows' styles (merged per index)" },
      { when: 'a value is null', safety: 'destructive', removes: "that row's stored style" },
    ],
    aliases: ['row-styles.set', 'row-style.set', 'sheet.row-styles.set', 'sheet.row-style.set', 'sheets.row-style.set'],
  },
  {
    name: 'sheets.column-widths.get',
    description: 'Get whole-column widths for a spreadsheet tab',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { columnWidths: 'object — map of 1-based column index (as a string, "1" = column A) to width; only sized columns appear' },
    aliases: ['column-widths.get', 'column-width.get', 'sheet.column-widths.get', 'sheet.column-width.get', 'sheets.column-width.get'],
  },
  {
    name: 'sheets.column-widths.set',
    description: 'Set whole-column widths (JSON map of 1-based column index to width, or null to clear; merges per index)',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'JSON map of 1-based column index to width, or null to clear that index (or pipe from stdin)' },
    },
    response: { columnWidths: "object — the tab's full column-width map after the merge" },
    variants: [
      { when: 'default', safety: 'write', modifies: "the listed columns' widths (merged per index)" },
      { when: 'a value is null', safety: 'destructive', removes: "that column's stored width" },
    ],
    aliases: ['column-widths.set', 'column-width.set', 'sheet.column-widths.set', 'sheet.column-width.set', 'sheets.column-width.set'],
  },
  {
    name: 'sheets.row-heights.get',
    description: 'Get whole-row heights for a spreadsheet tab',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { rowHeights: 'object — map of 1-based row index (as a string, "1" = the first row) to height; only sized rows appear' },
    aliases: ['row-heights.get', 'row-height.get', 'sheet.row-heights.get', 'sheet.row-height.get', 'sheets.row-height.get'],
  },
  {
    name: 'sheets.row-heights.set',
    description: 'Set whole-row heights (JSON map of 1-based row index to height, or null to clear; merges per index)',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'JSON map of 1-based row index to height, or null to clear that index (or pipe from stdin)' },
    },
    response: { rowHeights: "object — the tab's full row-height map after the merge" },
    variants: [
      { when: 'default', safety: 'write', modifies: "the listed rows' heights (merged per index)" },
      { when: 'a value is null', safety: 'destructive', removes: "that row's stored height" },
    ],
    aliases: ['row-heights.set', 'row-height.set', 'sheet.row-heights.set', 'sheet.row-height.set', 'sheets.row-height.set'],
  },
  {
    name: 'sheets.freeze.get',
    description: 'Get the frozen row/column counts for a spreadsheet tab',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { rows: 'number', cols: 'number' },
    aliases: ['freeze.get', 'sheet.freeze.get'],
  },
  {
    name: 'sheets.freeze.set',
    description: 'Set frozen rows/columns (JSON body { rows, cols }; an omitted key resets to 0)',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'JSON data (or pipe from stdin)' },
    },
    response: { rows: 'number', cols: 'number' },
    aliases: ['freeze.set', 'sheet.freeze.set'],
  },
  {
    name: 'sheets.hidden.get',
    description: 'Get the hidden row/column indices (1-based) for a spreadsheet tab',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { rows: 'number[]', columns: 'number[]' },
    aliases: ['hidden.get', 'sheet.hidden.get'],
  },
  {
    name: 'sheets.hidden.set',
    description: 'Set hidden rows/columns (JSON body { rows, columns }, 1-based; replaces the whole set)',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'JSON data (or pipe from stdin)' },
    },
    response: { rows: 'number[]', columns: 'number[]' },
    aliases: ['hidden.set', 'sheet.hidden.set'],
  },
  {
    name: 'sheets.merges.get',
    description: 'Get merged cells as a map of anchor ref to { rs, cs }',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { merges: 'object (cell ref -> { rs: number, cs: number })' },
    aliases: ['merge.get', 'merges.get', 'sheet.merges.get', 'sheet.merge.get', 'sheets.merge.get'],
  },
  {
    name: 'sheets.merges.set',
    description: 'Replace all merged cells (JSON map of anchor ref to { rs, cs }; omitted merges are removed)',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'JSON data (or pipe from stdin)' },
    },
    response: { merges: 'object (cell ref -> { rs: number, cs: number })' },
    aliases: ['merge.set', 'merges.set', 'sheet.merges.set', 'sheet.merge.set', 'sheets.merge.set'],
  },
  {
    name: 'sheets.conditional-formats.get',
    description: 'Get the conditional format rules of a spreadsheet tab',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { type: 'array', items: { id: 'string', ranges: 'array', op: 'string', value: 'string | undefined', value2: 'string | undefined', style: 'object' } },
    aliases: ['conditional-format.get', 'conditional-formats.get', 'sheet.conditional-formats.get', 'sheet.conditional-format.get', 'sheets.conditional-format.get'],
  },
  {
    name: 'sheets.conditional-formats.set',
    description: 'Replace the conditional format rules of a spreadsheet tab',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Rules as JSON (array or { rules: [...] }; or pipe from stdin)' },
    },
    response: { type: 'array', items: { id: 'string', ranges: 'array', op: 'string', value: 'string | undefined', value2: 'string | undefined', style: 'object' } },
    aliases: ['conditional-format.set', 'conditional-formats.set', 'sheet.conditional-formats.set', 'sheet.conditional-format.set', 'sheets.conditional-format.set'],
  },
  {
    name: 'sheets.data-validations.get',
    description: 'Get the data validation rules of a spreadsheet tab',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { type: 'array', items: { id: 'string', ranges: 'array', kind: 'string', onInvalid: 'string | undefined', list: 'string[] | undefined', operator: 'string | undefined', values: 'string[] | undefined' } },
    aliases: ['data-validation.get', 'data-validations.get', 'sheet.data-validations.get', 'sheet.data-validation.get', 'sheets.data-validation.get'],
  },
  {
    name: 'sheets.data-validations.set',
    description: 'Replace the data validation rules of a spreadsheet tab',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Rules as JSON (array or { rules: [...] }; or pipe from stdin)' },
    },
    response: { type: 'array', items: { id: 'string', ranges: 'array', kind: 'string', onInvalid: 'string | undefined', list: 'string[] | undefined', operator: 'string | undefined', values: 'string[] | undefined' } },
    aliases: ['data-validation.set', 'data-validations.set', 'sheet.data-validations.set', 'sheet.data-validation.set', 'sheets.data-validation.set'],
  },
  {
    name: 'sheets.charts.get',
    description: 'Get the charts on a spreadsheet tab',
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { type: 'array', items: { id: 'string', type: "'bar' | 'line' | 'area' | 'pie' | 'scatter'", sourceTabId: 'string', sourceRange: 'string', anchor: 'string (A1 reference)', offsetX: 'number', offsetY: 'number', width: 'number', height: 'number', title: 'string (optional)', xAxisColumn: 'string (optional)', seriesColumns: 'string[] (optional)', legendPosition: "'top' | 'bottom' | 'right' | 'left' | 'none' (optional)", colorPalette: 'string (optional)', showGridlines: 'boolean (optional)', stacking: "'none' | 'stacked' | 'percent' (optional, bar and area)", horizontal: 'boolean (optional, bar)', donut: 'boolean (optional, pie)', lineColumns: 'string[] (optional, bar)', rightAxisColumns: 'string[] (optional, bar and line)', showDataLabels: 'boolean (optional)', ...CHART_OPTIONS } },
    aliases: ['chart.get', 'charts.get', 'sheet.charts.get', 'sheet.chart.get', 'sheets.chart.get'],
  },
  {
    name: 'sheets.charts.set',
    description: 'Replace all charts on a spreadsheet tab (JSON from stdin or --data; omitted charts are deleted)',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Charts as a JSON array, or { "charts": [ ... ] } (or pipe from stdin)' },
    },
    response: { charts: 'array of charts, fields as in sheets.charts.get' },
    aliases: ['chart.set', 'charts.set', 'sheet.charts.set', 'sheet.chart.set', 'sheets.chart.set'],
  },
  {
    name: 'sheets.charts.update',
    description: 'Change fields of one chart (JSON from stdin or --data; other fields and charts are kept)',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'chart-id': { type: 'string', required: true, description: 'Chart ID, from sheets.charts.get' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Fields to change as a JSON object, named as in sheets.charts.get (or pipe from stdin). Nested objects are merged, lists are replaced, and null resets an optional field at any depth, e.g. { "title": null, "valueAxis": { "min": 0, "max": null } }' },
    },
    response: { chart: 'the chart after the change, fields as in sheets.charts.get' },
    variants: [
      { when: 'default', safety: 'write', modifies: 'the fields given' },
      { when: 'a field is null', safety: 'destructive', removes: "that field's value" },
    ],
    aliases: ['chart.update', 'charts.update', 'sheet.charts.update', 'sheet.chart.update', 'sheets.chart.update'],
  },
  {
    name: 'sheets.charts.delete',
    description: 'Delete one chart; its data stays',
    safety: 'destructive',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      'chart-id': { type: 'string', required: true, description: 'Chart ID, from sheets.charts.get' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { id: 'string', deleted: 'boolean' },
    aliases: ['chart.delete', 'charts.delete', 'sheet.charts.delete', 'sheet.chart.delete', 'sheets.chart.delete'],
  },
  {
    name: 'sheets.filter.get',
    description: "Get a spreadsheet tab's filter state",
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { filter: 'object | null — { startRow, endRow, startCol, endCol, columns, hiddenRows } as stored, or null when the tab has no filter' },
    aliases: ['filter.get', 'sheet.filter.get'],
  },
  {
    name: 'sheets.filter.set',
    description: "Set a spreadsheet tab's filter (JSON object from stdin or --data; null clears it)",
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Filter state as a JSON string — the filter object itself ({ startRow, endRow, startCol, endCol, columns, hiddenRows }), not wrapped in a `filter` key; `null` clears the filter. Read from stdin when omitted' },
    },
    response: { filter: 'object | null — the filter as stored after the write' },
    variants: [
      { when: 'default', safety: 'write', modifies: "the tab's filter" },
      { when: 'payload is null', safety: 'destructive', removes: "the tab's filter" },
    ],
    aliases: ['filter.set', 'sheet.filter.set'],
  },
  {
    name: 'sheets.pivot.get',
    description: "Get a spreadsheet tab's pivot table definition",
    safety: 'read-only',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
    },
    response: { pivot: 'object | null — { id, sourceTabId, sourceRange, rowFields, columnFields, valueFields, filterFields, showTotals } as stored, or null when the tab has no pivot table' },
    aliases: ['pivot.get', 'sheet.pivot.get'],
  },
  {
    name: 'sheets.pivot.set',
    description: "Set a spreadsheet tab's pivot table (JSON object from stdin or --data; null clears it)",
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID' },
      '--tab': { type: 'string', required: false, description: 'Tab ID', default: 'tab-1' },
      '--data': { type: 'string', required: false, description: 'Pivot table definition as a JSON string — the pivot object itself ({ id, sourceTabId, sourceRange, rowFields, columnFields, valueFields, filterFields, showTotals }), not wrapped in a `pivot` key; `null` clears it. Read from stdin when omitted' },
    },
    response: { pivot: 'object | null — the pivot table as stored after the write' },
    variants: [
      { when: 'default', safety: 'write', modifies: "the tab's pivot table" },
      { when: 'payload is null', safety: 'destructive', removes: "the tab's pivot table" },
    ],
    aliases: ['pivot.set', 'sheet.pivot.set'],
  },

  // API keys namespace
  {
    name: 'api-keys.create',
    description: 'Create a new API key',
    safety: 'write',
    parameters: {
      name: { type: 'string', required: true, description: 'Key name' },
    },
    response: { id: 'string', name: 'string', prefix: 'string', key: 'string' },
    aliases: ['api-key.create'],
  },
  {
    name: 'api-keys.list',
    description: 'List API keys in workspace',
    safety: 'read-only',
    parameters: {},
    response: { type: 'array', items: { id: 'string', name: 'string', prefix: 'string' } },
    aliases: ['api-key.list'],
  },
  {
    name: 'api-keys.revoke',
    description: 'Revoke an API key',
    safety: 'destructive',
    parameters: {
      'key-id': { type: 'string', required: true, description: 'API key ID' },
    },
    response: { id: 'string' },
    aliases: ['api-key.revoke'],
  },

  // Templates namespace — the gallery (docs/design/template-gallery.md).
  // `publish` and `use` need a JWT session (`wafflebase login`); an API key is
  // refused, as it is for `api-keys`. `list` takes optional auth: its public
  // scope answers an unauthenticated caller, its workspace scope does not.
  {
    name: 'templates.list',
    description:
      'List templates published to the active workspace, or the public gallery with --scope public (an unlisted listing is never in a collection: holding its id is that tier\'s whole access story)',
    safety: 'read-only',
    parameters: {
      '--scope': { type: 'string', required: false, description: 'workspace (the active workspace) or public', default: 'workspace' },
      '--type': { type: 'string', required: false, description: 'Document type facet (sheet|doc|slides|note|board)' },
      '--category': { type: 'string', required: false, description: 'Category slug; a top also matches its leaves' },
      '--tag': { type: 'string', required: false, description: 'Tag facet (a single tag)' },
      '--query': { type: 'string', required: false, description: 'Free text over title, description, and tags' },
      '--sort': { type: 'string', required: false, description: 'popular or recent' },
      '--limit': { type: 'number', required: false, description: 'Page size (1-50)', default: '24' },
      '--cursor': { type: 'string', required: false, description: 'Keyset cursor: the nextCursor of a prior page' },
    },
    // A browse row is a *card*: the server strips `documentId` (and
    // `previewToken`) from every one, since the public scope is anonymously
    // enumerable and a document id is a Yorkie doc key. `templates use` is how
    // a caller turns a listing into a document.
    response: { items: { type: 'array', items: { id: 'string', documentType: 'string', title: 'string', description: 'string | null', category: 'string | null', tags: 'string[]', visibility: 'string', status: 'string', useCount: 'number', publishedAt: 'string | null' } }, nextCursor: 'string | null' },
    aliases: ['template.list'],
  },
  {
    name: 'templates.publish',
    description:
      'Publish (or re-publish) a document as a template; only the options given are sent, so a re-publish leaves the rest of the listing alone',
    safety: 'write',
    parameters: {
      'doc-id': { type: 'string', required: true, description: 'Document ID (manager-gated: workspace owner or document author)' },
      '--title': { type: 'string', required: false, description: 'Listing title', default: 'the document title' },
      '--description': { type: 'string', required: false, description: 'Listing description' },
      '--category': { type: 'string', required: false, description: 'A category slug: a top (work, finance, education, marketing, people, personal, design, other) or top/leaf, e.g. work/meeting' },
      '--tag': { type: 'string', required: false, description: 'Add a tag (repeatable; at most 10, lowercased on write)' },
      '--visibility': { type: 'string', required: false, description: 'unlisted or workspace; public is reachable only through review', default: 'unlisted on a first publish, otherwise unchanged' },
    },
    response: { id: 'string', documentId: 'string', title: 'string', visibility: 'string', status: 'string', previewToken: 'string | null' },
    aliases: ['template.publish'],
  },
  {
    name: 'templates.use',
    description: 'Start a new document from a template',
    safety: 'write',
    parameters: {
      'template-id': { type: 'string', required: true, description: 'Template listing ID' },
      '--into': { type: 'string', required: false, description: 'Destination workspace id or slug; the caller must be a member', default: 'the active workspace' },
    },
    response: { id: 'string', title: 'string', type: 'string', workspaceId: 'string' },
    aliases: ['template.use'],
  },

  // Webhooks namespace (docs/design/webhooks.md). JWT-only workspace routes
  // like `api-keys`: a session from `wafflebase login`, never an API key.
  // Owner-only except `list`, which a member reads host-only.
  {
    name: 'webhooks.list',
    description: 'List webhooks in workspace (members see hosts only; enabled is false when the server has webhooks off)',
    safety: 'read-only',
    parameters: {},
    response: { enabled: 'boolean', canManage: 'boolean', webhooks: { type: 'array', items: { id: 'string', name: 'string', host: 'string', url: 'string (owners only)', status: "'active' | 'disabled'", disabledReason: 'string | null', events: 'string[]', lastDeliveryAt: 'string | null', lastDeliveryStatus: 'number | null', createdBy: '{ id, username } | null', createdAt: 'string' } } },
    aliases: ['webhook.list'],
  },
  {
    name: 'webhooks.get',
    description: 'Show a webhook (owner only; never includes the secret)',
    safety: 'read-only',
    parameters: {
      'webhook-id': { type: 'string', required: true, description: 'Webhook ID' },
    },
    response: { id: 'string', name: 'string', url: 'string', host: 'string', status: 'string', disabledReason: "'failing' | 'gone' | 'creator_removed' | 'creator_suspended' | 'manual' | null", events: 'string[]', documentTypes: 'string[]', folderIds: 'string[]', format: 'string', disabledAt: 'string | null', rotationExpiresAt: 'string | null', failingSince: 'string | null', createdBy: '{ id, username } | null' },
    aliases: ['webhook.get'],
  },
  {
    name: 'webhooks.create',
    description: 'Register a webhook; a signed webhook.test is sent at once and a failed test does not block saving',
    safety: 'write',
    parameters: {
      name: { type: 'string', required: true, description: 'Webhook name (1-100 characters)' },
      url: { type: 'string', required: true, description: 'HTTPS endpoint; private addresses are refused unless the server allows them' },
      '--event': { type: 'string', required: false, description: 'Subscribe to an event type (repeatable): document.created|renamed|moved|trashed|restored|deleted|content_updated, folder.created|updated|deleted, member.joined|removed', default: 'every event' },
      '--document-type': { type: 'string', required: false, description: 'Only documents of this type (repeatable)', default: 'every type' },
      '--folder': { type: 'string', required: false, description: 'Only documents filed directly in this folder (repeatable)', default: 'every folder' },
    },
    response: { webhook: { id: 'string', name: 'string', url: 'string', host: 'string', status: 'string', disabledReason: "'failing' | 'gone' | 'creator_removed' | 'creator_suspended' | 'manual' | null", events: 'string[]', documentTypes: 'string[]', folderIds: 'string[]', format: 'string', disabledAt: 'string | null', rotationExpiresAt: 'string | null', failingSince: 'string | null', createdBy: '{ id, username } | null' }, test: { ok: 'boolean', status: 'number | null', durationMs: 'number | null', error: 'string | null', errorCode: 'string | null', responseExcerpt: 'string | null' } },
    aliases: ['webhook.create'],
  },
  {
    name: 'webhooks.update',
    description: 'Change a webhook; only the options given are sent, and a changed URL is tested',
    safety: 'write',
    parameters: {
      'webhook-id': { type: 'string', required: true, description: 'Webhook ID' },
      '--name': { type: 'string', required: false, description: 'New name' },
      '--url': { type: 'string', required: false, description: 'New endpoint URL' },
      '--event': { type: 'string', required: false, description: 'Subscribe to an event type (repeatable): document.created|renamed|moved|trashed|restored|deleted|content_updated, folder.created|updated|deleted, member.joined|removed', default: 'every event' },
      '--document-type': { type: 'string', required: false, description: 'Only documents of this type (repeatable)', default: 'every type' },
      '--folder': { type: 'string', required: false, description: 'Only documents filed directly in this folder (repeatable)', default: 'every folder' },
      '--all-events': { type: 'boolean', required: false, description: 'Subscribe to every event again' },
      '--all-document-types': { type: 'boolean', required: false, description: 'Drop the document type filter' },
      '--all-folders': { type: 'boolean', required: false, description: 'Drop the folder filter' },
    },
    response: { webhook: 'webhook (as in webhooks.get)', test: 'test result (as in webhooks.test) | null — null unless the URL changed' },
    aliases: ['webhook.update'],
  },
  {
    name: 'webhooks.delete',
    description: 'Delete a webhook and its delivery log',
    safety: 'destructive',
    parameters: {
      'webhook-id': { type: 'string', required: true, description: 'Webhook ID' },
    },
    response: { ok: 'boolean' },
    aliases: ['webhook.delete'],
  },
  {
    name: 'webhooks.test',
    description: 'Send a signed webhook.test event to the endpoint and report the response',
    safety: 'write',
    parameters: {
      'webhook-id': { type: 'string', required: true, description: 'Webhook ID' },
    },
    response: { ok: 'boolean', status: 'number | null', durationMs: 'number | null', error: 'string | null', errorCode: 'string | null', responseExcerpt: 'string | null' },
    aliases: ['webhook.test'],
  },
  {
    name: 'webhooks.reveal-secret',
    description: 'Show the signing secret, and the previous one while a rotation overlap lasts',
    safety: 'write',
    parameters: {
      'webhook-id': { type: 'string', required: true, description: 'Webhook ID' },
    },
    response: { secret: 'string (whsec_…)', previousSecret: 'string | null', previousExpiresAt: 'string | null' },
    aliases: ['webhook.reveal-secret'],
  },
  {
    name: 'webhooks.rotate-secret',
    description: 'Issue a new signing secret; both are signed with until the overlap ends, and rotating again before then is refused (409 rotation_in_progress)',
    safety: 'write',
    parameters: {
      'webhook-id': { type: 'string', required: true, description: 'Webhook ID' },
      '--overlap-hours': { type: 'number', required: false, description: 'Hours the previous secret stays live (1-168)', default: '24' },
    },
    response: { secret: 'string (whsec_…)', previousExpiresAt: 'string' },
    aliases: ['webhook.rotate-secret'],
  },
  {
    name: 'webhooks.enable',
    description: 'Turn a webhook back on and record the caller as its creator; --recover-since re-queues failed deliveries',
    safety: 'write',
    parameters: {
      'webhook-id': { type: 'string', required: true, description: 'Webhook ID' },
      '--recover-since': { type: 'string', required: false, description: 'Re-queue failed deliveries created at or after this ISO 8601 instant', default: 'none' },
    },
    response: { id: 'string', name: 'string', url: 'string', host: 'string', status: 'string', disabledReason: "'failing' | 'gone' | 'creator_removed' | 'creator_suspended' | 'manual' | null", events: 'string[]', documentTypes: 'string[]', folderIds: 'string[]', format: 'string', disabledAt: 'string | null', rotationExpiresAt: 'string | null', failingSince: 'string | null', createdBy: '{ id, username } | null' },
    aliases: ['webhook.enable'],
  },
  {
    name: 'webhooks.disable',
    description: 'Turn a webhook off (reason manual); events are not queued while it is off',
    safety: 'write',
    parameters: {
      'webhook-id': { type: 'string', required: true, description: 'Webhook ID' },
    },
    response: { id: 'string', name: 'string', url: 'string', host: 'string', status: 'string', disabledReason: "'failing' | 'gone' | 'creator_removed' | 'creator_suspended' | 'manual' | null", events: 'string[]', documentTypes: 'string[]', folderIds: 'string[]', format: 'string', disabledAt: 'string | null', rotationExpiresAt: 'string | null', failingSince: 'string | null', createdBy: '{ id, username } | null' },
    aliases: ['webhook.disable'],
  },
  {
    name: 'webhooks.deliveries',
    description: 'List a webhook\'s deliveries newest first, or show one (payload and response excerpt) when delivery-id is given',
    safety: 'read-only',
    parameters: {
      'webhook-id': { type: 'string', required: true, description: 'Webhook ID' },
      'delivery-id': { type: 'string', required: false, description: 'Show this delivery instead of the list' },
      '--status': { type: 'string', required: false, description: 'failed or all', default: 'all' },
      '--limit': { type: 'number', required: false, description: 'Page size (1-50)', default: '50' },
      '--before': { type: 'string', required: false, description: 'Cursor: nextCursor.before of a prior page' },
      '--before-id': { type: 'string', required: false, description: 'Cursor: nextCursor.beforeId of a prior page' },
    },
    response: { deliveries: { type: 'array', items: { id: 'string (the webhook-id header)', eventType: 'string', status: "'pending' | 'in_flight' | 'delivered' | 'failed'", attempts: 'number', lastStatus: 'number | null', lastError: 'string | null', lastDurationMs: 'number | null', nextAttemptAt: 'string', deliveredAt: 'string | null', createdAt: 'string' } }, nextCursor: '{ before, beforeId } | null' },
    aliases: ['webhook.deliveries'],
  },
  {
    name: 'webhooks.redeliver',
    description: 'Pull a delivery\'s next attempt to now (same delivery id, so receivers deduplicate it as a retry)',
    safety: 'write',
    parameters: {
      'webhook-id': { type: 'string', required: true, description: 'Webhook ID' },
      'delivery-id': { type: 'string', required: true, description: 'Delivery ID' },
    },
    response: { id: 'string (the webhook-id header)', eventType: 'string', status: "'pending' | 'in_flight' | 'delivered' | 'failed'", attempts: 'number', lastStatus: 'number | null', lastError: 'string | null', lastDurationMs: 'number | null', nextAttemptAt: 'string', deliveredAt: 'string | null', createdAt: 'string' },
    aliases: ['webhook.redeliver'],
  },

  // Bots namespace (docs/design/chat.md § Bot Members). JWT workspace routes
  // like `api-keys`: a session from `wafflebase login`. Deleting and asking
  // for a pairing code are for the bot's owner or a workspace owner.
  {
    name: 'bots.list',
    description: 'List bots in workspace, with their owners and connected hosts',
    safety: 'read-only',
    parameters: {},
    response: { type: 'array', items: { id: 'number', username: 'string', photo: 'string | null', invokers: "'owner' | 'members'", owner: '{ id, username }', createdAt: 'string', lastSeenAt: 'string | null', hosts: 'Array<{ apiKeyId, name, lastUsedAt }>' } },
    aliases: ['bot.list'],
  },
  {
    name: 'bots.create',
    description: 'Create a bot you manage; only you can mention it for now',
    safety: 'write',
    parameters: {
      name: { type: 'string', required: true, description: 'Bot name: 2-32 lowercase letters, digits or hyphens, unique among the workspace\'s bots' },
    },
    response: { id: 'number', username: 'string', photo: 'string | null', invokers: "'owner' | 'members'", owner: '{ id, username }', createdAt: 'string', lastSeenAt: 'string | null', hosts: 'Array<{ apiKeyId, name, lastUsedAt }>' },
    aliases: ['bot.create'],
  },
  {
    name: 'bots.delete',
    description: 'Delete a bot: revokes its host keys and removes it from the workspace; its messages stay',
    safety: 'destructive',
    parameters: {
      'name-or-id': { type: 'string', required: true, description: 'Bot name or id' },
    },
    response: { ok: 'boolean' },
    aliases: ['bot.delete'],
  },
  {
    name: 'bots.pair-code',
    description: 'Get a single-use pairing code (valid 10 minutes) to connect a host with `agent pair`',
    safety: 'write',
    parameters: {
      'name-or-id': { type: 'string', required: true, description: 'Bot name or id' },
    },
    response: { code: 'string (XXXX-XXXX)', expiresAt: 'string' },
    aliases: ['bot.pair-code'],
  },

  // Agent namespace (docs/design/agent-runner.md § 4-5): this host acting as
  // a bot. `pair` is unauthenticated; the rest authenticate only with the key
  // in ~/.wafflebase/agents/<bot>.json and ignore --api-key, --server,
  // --workspace, WAFFLEBASE_API_KEY and the login session.
  {
    name: 'agent.pair',
    description: 'Redeem a pairing code and store the bot key in ~/.wafflebase/agents/<bot>.json (0600); the key is never printed',
    safety: 'write',
    parameters: {
      code: { type: 'string', required: true, description: 'Pairing code (XXXX-XXXX) from Settings → Bots or `bots pair-code`' },
      '--host-name': { type: 'string', required: false, description: 'Name this host shows under the bot', default: "this machine's hostname" },
      '--replace': { type: 'boolean', required: false, description: 'Replace a different bot of the same name (another workspace or server) already paired here; without it that pairing is refused', default: 'false' },
    },
    response: { botName: 'string', botId: 'number', workspaceId: 'string', server: 'string', pairedAt: 'string', file: 'string' },
  },
  {
    name: 'agent.list',
    description: 'List bots paired on this host (local; never shows keys)',
    safety: 'read-only',
    parameters: {},
    response: { type: 'array', items: { botName: 'string', botId: 'number', workspaceId: 'string', server: 'string', pairedAt: 'string' } },
  },
  {
    name: 'agent.next',
    description: "Claim the bot's oldest queued task (a 10-minute lease), waiting up to --wait seconds for one",
    safety: 'read-only',
    parameters: {
      bot: { type: 'string', required: true, description: 'Paired bot name' },
      '--wait': { type: 'number', required: false, description: 'Seconds to wait for a task (0-240)', default: '0' },
    },
    response: { task: '{ id, channelId, channelKind, channelName, threadRootId, triggerMessageId, invoker: { id, username }, body, createdAt } | null' },
  },
  {
    name: 'agent.thread',
    description: 'Read the chat thread a task came from (root and replies, oldest first)',
    safety: 'read-only',
    parameters: {
      bot: { type: 'string', required: true, description: 'Paired bot name' },
      'task-id': { type: 'string', required: true, description: 'Task id from agent.next' },
    },
    response: { type: 'array', items: 'ChatMessage (author carries kind)' },
  },
  {
    name: 'agent.reply',
    description: "Post a message as the bot in the task's thread",
    safety: 'write',
    parameters: {
      bot: { type: 'string', required: true, description: 'Paired bot name' },
      'task-id': { type: 'string', required: true, description: 'Task id from agent.next' },
      body: { type: 'string', required: false, description: 'Reply text; give this or --body-file' },
      '--body-file': { type: 'string', required: false, description: 'Read the reply from a file (- for stdin)' },
    },
    response: { type: 'ChatMessage' },
  },
  {
    name: 'agent.complete',
    description: 'Close a task as done, or as failed with --failed',
    safety: 'write',
    parameters: {
      bot: { type: 'string', required: true, description: 'Paired bot name' },
      'task-id': { type: 'string', required: true, description: 'Task id from agent.next' },
      '--failed': { type: 'boolean', required: false, description: 'Mark the task failed instead of done' },
    },
    response: { ok: 'boolean' },
  },
];

/**
 * Look up a schema entry by canonical name or any registered alias.
 * Aliases let scripts and skills written against the v0.3.x singular
 * names (`cell.get`, `doc.list`, `import`) keep working after the
 * v0.3.7 namespace shuffle.
 */
export function getCommandSchema(name: string): CommandSchema | undefined {
  const direct = registry.find((c) => c.name === name);
  if (direct) return direct;
  return registry.find((c) => c.aliases?.includes(name));
}

export function getAllCommandSchemas(): CommandSchema[] {
  return registry;
}
